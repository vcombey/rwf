// PostgreSQL has already resolved names, overloads and types. Read its analyzed
// _RETURN rule, never infer column lineage from the spelling of a SELECT.
import {readFileSync, readdirSync, existsSync} from 'node:fs';

function requireView(ok, message) {
  if (!ok) throw Error('offline views — ' + message);
}

// nodeToString is a versioned backend representation. Unknown projection
// nodes are rejected. Only walk target lists, not expressions in filters.
function readTree(text) {
  const tokens = text.match(/(?:\\.|[^\s{}()[\]\\])+|[{}()[\]]/g);
  let at = 0;
  function read() {
    const t = tokens[at++];
    requireView(t !== undefined, 'malformed PostgreSQL rewrite tree');
    if (t === '(' || t === '[') {
      const items = [];
      while (tokens[at] !== (t === '(' ? ')' : ']')) items.push(read());
      at++;
      return items;
    }
    if (t !== '{') return t;
    const node = {kind:tokens[at++]};
    while (tokens[at] !== '}') {
      const key = tokens[at++];
      requireView(key?.startsWith(':'), 'unsupported PostgreSQL rule field ' + key);
      node[key.slice(1)] = read();
      if (key === ':constvalue' && tokens[at] === '[') read();
    }
    at++;
    return node;
  }
  const tree = read();
  requireView(at === tokens.length && tree.length === 1, 'unexpected rewrite rules');
  return tree[0];
}

function projection(view, query, expected) {
  const label = 'offline.' + view.name;
  requireView(query?.kind === 'QUERY', label + ' has no SELECT');
  if (query.setOperations !== '<>') {
    function branch(set) {
      if (set.kind === 'RANGETBLREF') {
        return projection(view, query.rtable[set.rtindex - 1].subquery, expected);
      }
      requireView(set.kind === 'SETOPERATIONSTMT', label + ' unknown set operation');
      branch(set.larg);
      branch(set.rarg);
    }
    branch(query.setOperations);
    return;
  }
  let source;
  const nested = [];
  for (const [index, column] of expected.entries()) {
    if (!column) continue;
    const expr = query.targetList[index]?.expr;
    const error = label + '.' + column + ' must project the original public.' + view.name + '.' + column;
    requireView(expr?.kind === 'VAR' && expr.varlevelsup === '0', error);
    const relation = query.rtable[expr.varno - 1];
    // Two aliases of the same table can supply different rows.
    source ??= relation;
    requireView(relation && relation === source, error);
    if (relation.rtekind === '1') {
      const pos = Number(expr.varattno) - 1;
      requireView(Number.isInteger(pos) && pos >= 0 && !nested[pos], error);
      nested[pos] = column;
    } else {
      requireView(relation.rtekind === '0' && relation.relid === view.base &&
        view.attrs[column] === Number(expr.varattno), error);
    }
  }
  if (nested.length) projection(view, source.subquery, nested);
}

const catalogSQL = `
SELECT coalesce(json_agg(json_build_object(
  'name', v.relname, 'kind', v.relkind, 'base', b.oid::text,
  'invoker', 'security_invoker=true' = ANY(v.reloptions),
  'columns', (SELECT json_agg(a.attname ORDER BY a.attnum) FROM pg_attribute a
      WHERE a.attrelid=v.oid AND a.attnum>0 AND NOT a.attisdropped),
  'attrs', (SELECT json_object_agg(a.attname,a.attnum) FROM pg_attribute a
      WHERE a.attrelid=b.oid AND a.attnum>0 AND NOT a.attisdropped),
  'tree', r.ev_action::text, 'definition', pg_get_viewdef(v.oid),
  'digest', md5(pg_get_viewdef(v.oid)),
  'deps', (SELECT json_agg(DISTINCT n.nspname||'.'||c.relname)
      FROM pg_depend d JOIN pg_class c ON c.oid=d.refobjid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE d.classid='pg_rewrite'::regclass AND d.objid=r.oid
        AND d.refclassid='pg_class'::regclass AND c.oid<>v.oid)
) ORDER BY v.relname),'[]')
FROM pg_class v JOIN pg_namespace ns ON ns.oid=v.relnamespace
LEFT JOIN pg_class b ON b.relnamespace='public'::regnamespace AND b.relname=v.relname AND b.relkind='r'
LEFT JOIN pg_rewrite r ON r.ev_class=v.oid AND r.rulename='_RETURN'
WHERE ns.nspname='offline' AND v.relkind IN ('v','m','r','p','f');`;

export function discover(psql, app, config) {
  const views = JSON.parse(psql(catalogSQL));
  if (!views.length) return;
  const {tables,slices,links} = config;
  requireView(!tables.size && !links.size && [...slices.values()].every(s=>s.demand),
    'use offline views instead of eager declarations, sync_table! and FK macros');
  const migrations = app + '/migrations';
  const files = existsSync(migrations) ? readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort().reverse() : [];
  for (const v of views) {
    const name = v.name, label = 'offline.' + name;
    requireView(/^[a-z][a-z0-9_]*$/.test(name) && v.kind === 'v' && v.base, label + ' requires matching public table');
    requireView(v.invoker, label + ' requires security_invoker=true (PostgreSQL 15+)');
    requireView(!/^(journal_logins|rwf_.*)$/.test(name) && v.columns?.every(c=>
      /^[a-z][a-z0-9_]*$/.test(c) && !/(^|_)(password|secret|token)(_|$)/.test(c)), 'secret projection or invalid column in '+label);
    projection(v, readTree(v.tree), v.columns);
    const path = app + '/eager/' + name + '.rt';
    const code = existsSync(path) ? readFileSync(path,'utf8') : '';
    const clean = code.replace(/\/\/[^\n]*|\/\*[^]*?\*\//g,'');
    const type = name.split('_').filter(Boolean).map(s=>s[0].toUpperCase()+s.slice(1)).join('');
    requireView(clean.startsWith('#![dialect(Rattle)]') &&
      /\bpub\s+fn\s+should_refresh\s*\(\s*\w+\s*:\s*&SyncContext\s*,\s*\w+\s*:\s*&\[Change<db::(\w+)>\]\s*,?\s*\)\s*->\s*bool\s*\{/.exec(clean)?.[1] === type,
      label + ' requires pub fn should_refresh(previous: &SyncContext, changes: &[Change<db::'+type+'>]) -> bool in '+path);
    requireView(!/\b(sql|auto_refresh|async|await|unsafe|transaction|request_uuid|channel|http_client|std::(fs|env|net|time|process))\b/.test(clean),
      path + ' requires a pure synchronous predicate');
    const rule = {kind:'eager', name:label};
    for (const f of files) {
      const index = readFileSync(migrations+'/'+f,'utf8').split('\n').findIndex(line=>
        new RegExp('create\\s+(?:or\\s+replace\\s+)?view\\s+offline\\.'+name+'\\b','i').test(line));
      if (index >= 0) { rule.file='migrations/'+f; rule.line=index+1; break; }
    }
    tables.set(name,{name, columns:v.columns, view:v, rule, code, type});
  }
  const sorted = new Map(), pending = new Set();
  function visit(name) {
    if (sorted.has(name)) return;
    requireView(!pending.has(name),'cyclic dependency at offline.'+name);
    pending.add(name);
    const table = tables.get(name);
    table.parents = [];
    table.sources = [];
    table.pinSources = [];
    for (const dep of table.view.deps || []) {
      const [schema, key] = dep.split('.');
      requireView(['offline','public'].includes(schema) && tables.has(key), 'unsupported dependency '+dep+' in offline.'+name);
      if (schema==='offline') { visit(key); table.parents.push(key); }
      else if (key!==name) table.sources.push(key);
    }
    sorted.set(name,table);
    pending.delete(name);
  }
  for (const name of tables.keys()) visit(name);
  config.tables=sorted;
  config.views=true;
}

// Resolve the existing, bounded on-demand selectors under the same role as
// the views. The transaction contains only their keys, never client-supplied SQL.
function requests(config, ctes, psql) {
  if (!ctes.size) return '';
  const groups = [];
  for (const {name,pk} of config.tables.values()) {
    const queries = [];
    for (const slice of config.slices.values()) {
      if (slice.table !== name) continue;
      const sql = ctes.get(slice.name);
      requireView(!sql.includes('_rwf_'), 'on-demand keys must be independent of eager views');
      // A pinned profile looks up articles through users. A username change
      // can therefore change article membership without touching an article.
      const refs = psql(`BEGIN; SET LOCAL search_path=pg_catalog,public;
        CREATE TEMP VIEW requested_keys AS ${sql.replaceAll('$1', "'{}'::jsonb")};
        SELECT DISTINCT c.oid::regclass::text FROM pg_depend d
        JOIN pg_rewrite r ON r.oid=d.objid JOIN pg_class c ON c.oid=d.refobjid
        WHERE r.ev_class='pg_temp.requested_keys'::regclass AND r.ev_class<>c.oid
          AND d.classid='pg_rewrite'::regclass AND d.refclassid='pg_class'::regclass;
        ROLLBACK;`);
      for (const ref of refs.split('\n').filter(Boolean)) {
        requireView(config.tables.has(ref), 'unknown on-demand source '+ref);
        if (ref !== name) config.tables.get(name).pinSources.push([slice.arg,ref]);
      }
      queries.push("SELECT "+pk+", '"+slice.name+"' AS _rule FROM ("+sql+") picked");
    }
    if (queries.length) groups.push("'"+name+"', (SELECT coalesce(jsonb_agg(t),'[]') FROM ("+queries.join(' UNION ALL ')+") t)");
  }
  return "SELECT set_config('rwf.requested',jsonb_build_object("+groups.join(',')+")::text,true)";
}

function delta(table, slices, dev) {
  const {name, pk, columns, rule} = table;
  const known = "coalesce($1::jsonb->'known'->'"+name+"','{}'::jsonb)";
  const array = cols => 'jsonb_build_array('+cols.map(c=>'t.'+c+'::text').join(',')+')';
  let origins = '';
  if (dev) {
    table.rules = [rule];
    const indexes = ['0'];
    for (const slice of slices.values()) {
      if (slice.table !== name) continue;
      table.rules.push({name:slice.name, kind:'on_demand', pin:slice.arg, line:slice.line});
      const match = pk.map(k=>"a->>'"+k+"' = t."+k+"::text").join(' AND ');
      indexes.push("CASE WHEN EXISTS (SELECT FROM jsonb_array_elements(current_setting('rwf.requested',true)::jsonb->'"+
        name+"') a WHERE a->>'_rule'='"+slice.name+"' AND "+match+") THEN "+(table.rules.length-1)+" END");
    }
    origins = ', array_remove(ARRAY['+indexes.join(',')+'],NULL) AS origins';
  }
  // Check for duplicates before filtering known revisions. Never pick an
  // arbitrary winner for a primary key returned twice by a join.
  return `WITH picked AS MATERIALIZED (
    SELECT ${array(pk)}::text AS k, ${array(columns)} AS v${origins}
    FROM offline.${name} t
  ), rows AS (
    SELECT *, encode(sha256(convert_to(${dev?'jsonb_build_array(v,origins)':'v'}::text,'UTF8')),'hex') AS revision FROM picked
  )
  SELECT EXISTS(SELECT FROM picked GROUP BY k HAVING count(*)>1),
    coalesce(json_agg(d),'[]'::json) FROM (
      SELECT '${name}' AS tbl,k,v,revision${dev?',origins':''} FROM rows
      WHERE (${known}->>k) IS DISTINCT FROM revision
      UNION ALL SELECT '${name}',key,NULL,NULL${dev?',NULL':''}
      FROM jsonb_object_keys(${known}) key WHERE NOT EXISTS (SELECT FROM picked WHERE k=key)
    ) d`;
}

export function viewPlan(config, ddl, ctes, dev, psql) {
  const tables = [...config.tables.values()];
  const setup = requests(config,ctes,psql);
  const guard = tables.map(t=>'('+t.guard+')').join(' AND ');
  for (const t of tables) t.delta = delta(t,config.slices,dev);
  const role = "SET LOCAL ROLE rwf_sync; SET LOCAL search_path=pg_catalog,public; SET LOCAL rwf.user_id='';";
  const prepare = setup ? "PREPARE requested(jsonb) AS "+setup+"; EXECUTE requested('{}');" : '';
  const checks = tables.map(t=>"PREPARE check_"+t.name+"(jsonb) AS "+t.delta+";").join('\n');
  requireView(psql('BEGIN READ ONLY; '+role+' SELECT '+guard+'; ROLLBACK;')==='t','unsafe view, policy or grant');
  const plans = tables.map(t=>"EXPLAIN EXECUTE check_"+t.name+"('{}');").join('\n');
  psql('BEGIN READ ONLY; '+role+prepare+checks+plans+' ROLLBACK;');
  // Exercise the replica constraints with anonymous fixture data in db check.
  // Never run fixture-sized reads during an application build on a live DB.
  const schema = 'rwf_projected_'+process.pid;
  const trial = tables.map(t=>'INSERT INTO '+schema+'.'+t.name+' ('+t.columns+') SELECT '+t.columns+' FROM offline.'+t.name+';').join('\n');
  psql(`BEGIN; CREATE SCHEMA ${schema}; SET LOCAL search_path=${schema},pg_catalog;
    ${ddl}
    ${setup ? 'PREPARE projected(jsonb) AS '+setup+';' : ''}
    GRANT USAGE ON SCHEMA ${schema} TO rwf_sync;
    GRANT INSERT ON ALL TABLES IN SCHEMA ${schema} TO rwf_sync;
    ${role}
    ${config.checkFixtures ? prepare+'\n'+trial+'\nSET CONSTRAINTS ALL IMMEDIATE;' : ''}
    ROLLBACK;`);
  return {ddl,query:setup,guard};
}

export function emitViews(config) {
  const tables = config.views ? [...config.tables.values()] : [];
  const lines = tables.map(t=>{
    const strings = items => '&['+items.map(s=>JSON.stringify(s)).join(',')+']';
    return `    {
        let previous = context.clone();
        let watch = crate::rwf::watch_1::<crate::generated::db::${t.type},_>(move |changes| {
            crate::eager::${t.name}::should_refresh(&previous, changes)
        });
        result.push(crate::eager_sync::View {
            name: "${t.name}", parents: ${strings(t.parents)}, sources: ${strings(t.sources)},
            pin_sources: &[${t.pinSources.map(([arg,ref])=>'("'+arg+'","'+ref+'")').join(',')}],
            sql: ${JSON.stringify(t.delta)}, watch,
        });
    }`;
  });
  return `pub const HAS_VIEWS: bool = ${!!config.views};
pub fn views(context: crate::rwf::SyncContext) -> Vec<crate::eager_sync::View> {
    let mut result = Vec::new();
${lines.join('\n')}
    result
}
`;
}
