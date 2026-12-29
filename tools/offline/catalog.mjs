import {discover,viewPlan,emitViews} from './views.mjs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';

export function psql(input) {
  return execFileSync('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1'], {
    input, encoding: 'utf8', maxBuffer: 16 << 20,
  }).trim();
}

function check(ok, message) {
  if (!ok) throw new Error('offline.rt — ' + message);
}

// A closed grammar. Unknown declarations, ignored suffixes and malformed SQL
// must never silently broaden the replica.
function parse(text) {
  const tables = new Map(), slices = new Map(), links = new Map(), functions = [];
  let pinLimit, line;
  function take(pattern, declaration=false) {
    text = text.replace(/^(?:\s|\/\/[^\n]*\n)*/, '');
    if (declaration) line = source.slice(0,source.length-text.length).split('\n').length;
    const match = pattern.exec(text);
    check(match, 'unexpected input near ' + text.slice(0, 60));
    text = text.slice(match[0].length);
    return match.slice(1);
  }
  take(/^#!\[dialect\(Rattle\)\]\s*use crate::generated::OfflineRoute;/);
  const [list] = take(/^pub fn routes\(\)\s*->\s*Vec<OfflineRoute>\s*\{\s*vec!\[([^\]]+)\]\s*\}/);
  const routes = list.trim().replace(/,$/, '').split(',').map(item => {
    const name = item.trim().match(/^OfflineRoute::([A-Z]\w*)$/)?.[1];
    check(name, 'invalid route ' + item);
    return name[0].toLowerCase() + name.slice(1);
  });
  check(new Set(routes).size === routes.length, 'duplicate route');
  while (text.trim()) {
    if (/^(?:\s|\/\/[^\n]*\n?)*$/.test(text)) break;
    const [kind] = take(/^(sync_table|sync_slice|follow_fk|covered_fk|sync_function|sync_budget)!\(\s*/,true);
    if (kind === 'sync_budget') {
      const [limit] = take(/^pins\s*=\s*([1-9]\d*)/);
      check(pinLimit === undefined && Number(limit) <= 100, 'expected a single pin limit from 1 to 100');
      pinLimit = Number(limit);
    } else if (kind === 'sync_table') {
      const [name, fields, all] = take(/^([a-z]\w*)\(([\w,\s]+)\)\s*(,\s*eager\s*=\s*all)?/);
      const columns = fields.split(',').map(s => s.trim());
      check(!tables.has(name) && new Set(columns).size === columns.length &&
        columns.every(c => /^[a-z][a-z0-9_]*$/.test(c)), 'invalid projection ' + name);
      check(!/^(journal_logins|rwf_.*)$/.test(name) &&
        !columns.some(c => /(^|_)(password|secret|token)(_|$)/.test(c)), 'secret projection ' + name);
      tables.set(name, {name, columns, line, all: !!all});
    } else if (kind === 'sync_function') {
      const [signature] = take(/^([a-z]\w*\([a-z, \[\]]*\))/);
      functions.push(signature);
    } else if (kind === 'sync_slice') {
      const [mode, name, arg, type, table, sql] = take(/^(eager|on_demand)\s+([a-z]\w*)\(\s*(?:([a-z]\w*)\s*:\s*(\w+))?\s*\)\s*->\s*([a-z]\w*)\s*:\s*"([^"]+)"/);
      check(!slices.has(name) && /^\s*select\b/i.test(sql) && !/;|\\|--|\/\*|\$\d/i.test(sql), 'invalid slice ' + name);
      check(!/\b(?:public|pg_catalog|information_schema|rwf_runtime)\s*\.|\bset_config\s*\(/i.test(sql),
        'slice must use the projected search path ' + name);
      const demand = mode === 'on_demand';
      check(demand ? arg && type !== 'Visitor' : !arg || type === 'Visitor', 'invalid parameter ' + name);
      slices.set(name, {name, table, sql, arg, type, demand, line});
    } else {
      const [child, column, parent] = take(/^([a-z]\w*)\.([a-z]\w*)\s*->\s*([a-z]\w*)/);
      const key = child + '.' + column;
      check(!links.has(key), 'duplicate FK ' + key);
      links.set(key, {child, column, parent, line, follow: kind === 'follow_fk'});
    }
    take(/^\s*\);/);
  }

  return {routes, tables, slices, links, functions, pinLimit: pinLimit ?? 20};
}

function catalog(table) {
  const {name, columns} = table;
  const fields = columns.map(c => "'" + c + "'").join(',');
  const rel = "'public." + name + "'::regclass";
  const guard = "EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND NOT (rolsuper OR rolcanlogin OR rolbypassrls OR rolcreaterole OR rolreplication)) AND " +
    "row_security_active(" + rel + ") AND NOT has_table_privilege(" + rel + ", 'SELECT') AND " +
    "NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=" + rel + " AND attnum>0 AND NOT attisdropped AND " +
    "has_column_privilege(attrelid,attnum,'SELECT') <> (attname IN (" + fields + ")))";
  const result = JSON.parse(psql(
    "SELECT json_build_object('safe',c.relkind='r' AND c.relrowsecurity AND c.relowner<>r.oid AND " +
    "NOT (r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolreplication) AND " +
    "NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid) AND " +
    "EXISTS (SELECT FROM pg_policy WHERE polrelid=c.oid AND polpermissive AND polcmd IN ('r','*') " +
    "AND (0=ANY(polroles) OR r.oid=ANY(polroles)))," +
    "'cols',(SELECT json_object_agg(attname,json_build_object('type',format_type(atttypid,atttypmod)," +
    "'nn',attnotnull,'identity',attidentity,'default',pg_get_expr(d.adbin,d.adrelid))) " +
    "FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum " +
    "WHERE a.attrelid=c.oid AND attname IN (" + fields + ") AND attnum>0 AND NOT attisdropped)," +
    "'constraints',(SELECT json_agg(json_build_object('kind',contype,'def',pg_get_constraintdef(oid)," +
    "'cols',ARRAY(SELECT attname FROM unnest(conkey) WITH ORDINALITY AS keys(k,ord) JOIN pg_attribute ON attrelid=c.oid AND attnum=k ORDER BY ord)," +
    "'parent',confrelid::regclass::text)) FROM pg_constraint WHERE conrelid=c.oid AND contype IN ('c','p','u','f'))) " +
    "FROM pg_class c,pg_roles r WHERE c.oid=" + rel + " AND r.rolname='rwf_sync';") || '{}');
  check(result.safe, name + ' requires RLS, a SELECT policy and a restricted non-owner rwf_sync');
  const constraints = result.constraints || [];
  table.pk = constraints.find(c => c.kind === 'p')?.cols;
  check(table.pk?.every(c => columns.includes(c)), name + ' must project its primary key');
  check(psql('BEGIN; SET LOCAL ROLE rwf_sync; SELECT ' + guard + '; ROLLBACK;') === 't',
    name + ' requires exactly GRANT SELECT (' + columns + ')');
  const defs = columns.map(column => {
    const c = result.cols?.[column];
    check(c, 'unknown column ' + name + '.' + column);
    let value = '';
    if (c.identity) value = ' GENERATED BY DEFAULT AS IDENTITY (START WITH 2000000000)';
    else if (/^(now\(\)|gen_random_uuid\(\)|'[^']*'::text(\[\])?|true|false|-?\d+)$/.test(c.default)) value = ' DEFAULT ' + c.default;
    return column + ' ' + c.type + (c.nn ? ' NOT NULL' : '') + value;
  });
  for (const c of constraints) {
    if (c.kind !== 'f' && c.cols.every(k => columns.includes(k))) defs.push(c.def);
  }
  table.guard = guard;
  table.ddl = 'CREATE TABLE ' + name + ' (' + defs.join(', ') + ');';
  table.foreign = constraints.filter(c => c.kind === 'f' && c.cols.every(k => columns.includes(k)));
}

function compile(config) {
  const {tables, slices, links, functions} = config;
  const ddl = [], constraints = [], ctes = new Map(), changes = [];
  for (const table of tables.values()) {
    catalog(table);
    if (table.view) {
      const rel = "'offline." + table.name + "'::regclass";
      const policies = "(SELECT md5(jsonb_agg(to_jsonb(p) ORDER BY policyname)::text) FROM pg_policies p " +
        "WHERE schemaname='public' AND tablename='"+table.name+"')";
      const policyDigest = psql("SET search_path=pg_catalog,public; SELECT "+policies+";");
      table.guard += " AND "+policies+"='"+policyDigest+"' AND has_table_privilege("+rel+",'SELECT') AND EXISTS (SELECT FROM pg_class WHERE oid="+rel+
        " AND 'security_invoker=true'=ANY(reloptions) AND md5(pg_get_viewdef(oid))='"+table.view.digest+"')";
    }
    ddl.push(table.ddl);
  }
  for (const table of tables.values()) {
    for (const fk of table.foreign) {
      const key = table.name + '.' + fk.cols[0], link = links.get(key);
      check(tables.has(fk.parent) && (config.views || (fk.cols.length === 1 && link?.parent === fk.parent)), 'uncovered FK ' + key);
      if (link) link.used = true;
      constraints.push('ALTER TABLE ' + table.name + ' ADD ' + fk.def.replace(/(?: DEFERRABLE(?: INITIALLY DEFERRED)?)?(?: NOT VALID)?$/, '') + ' DEFERRABLE INITIALLY DEFERRED;');
    }
  }
  for (const [key, link] of links) check(link.used, 'unknown FK ' + key);
  for (const signature of functions) {
    const fn = psql("SELECT pg_get_functiondef(oid) FROM pg_proc WHERE oid='public." + signature +
      "'::regprocedure AND provolatile='i' AND NOT prosecdef AND prolang=(SELECT oid FROM pg_language WHERE lanname='sql');");
    check(fn, 'expected immutable SQL function ' + signature);
    ddl.push(fn.replace('FUNCTION public.', 'FUNCTION ') + ';');
  }
  for (const {name, table, sql, demand, arg} of slices.values()) {
    check(tables.has(table) && !tables.has(name), 'unknown target or ambiguous slice ' + name);
    let query = sql.replace(/@(\w+)/g, (_, key) => {
      check(tables.has(key) || slices.has(key), 'unknown dependency ' + key);
      return '_rwf_' + key;
    });
    if (demand) {
      check(query.includes('{' + arg + '}'), 'missing parameter ' + arg);
      query = "SELECT picked.* FROM (SELECT value FROM jsonb_array_elements_text($1::jsonb->'pins'->'" + arg +
        "') LIMIT " + config.pinLimit + ") AS pin(value) CROSS JOIN LATERAL (" + query.replaceAll('{' + arg + '}', 'pin.value') + ') picked';
    } else if (arg) {
      query = query.replaceAll('{' + arg + '.user}', "nullif(current_setting('rwf.user_id',true),'')::uuid");
    }
    ctes.set(name, query);
  }
  if (config.views) return viewPlan(config, ddl.concat(constraints).join('\n'), ctes, dev, psql);
  for (const table of tables.values()) {
    const {name, pk, columns, all} = table;
    const keys = [], rules = [];
    function select(sql, rule) {
      keys.push(sql);
      rules.push(rule);
    }
    if (all) select('SELECT ' + pk + ' FROM ' + name,{name:'eager = all',kind:'all',line:table.line});
    for (const slice of slices.values()) {
      if (slice.table !== name) continue;
      const {demand,arg,sql}=slice;
      select('SELECT ' + pk + ' FROM _rwf_' + slice.name, {
        name:slice.name,kind:demand?'on_demand':'eager',pin:demand?arg:undefined,
        limit:Number(sql.match(/\blimit\s+(\d+)\s*$/i)?.[1]) || undefined,
        line:slice.line
      });
    }
    for (const {parent, child, column, follow} of links.values()) {
      if (parent !== name || !follow) continue;
      check(pk.length === 1, 'follow_fk requires a single parent key');
      select('SELECT ' + column + ' AS ' + pk + ' FROM ' + child + ' JOIN _rwf_' + child +
        ' USING (' + tables.get(child).pk + ') WHERE ' + column + ' IS NOT NULL',
        {name:child+'.'+column,kind:'follow_fk',line:links.get(child+"."+column).line});
    }
    check(keys.length, 'no rows selected for ' + name);
    if (dev) {
      // Tag the exact key sets before deduplication. Never project these
      // reasons without the final join against the RLS-protected table.
      table.rules = rules;
      const tagged = keys.map((q,i) => 'SELECT '+pk+', '+i+' AS _reason FROM ('+q+') picked');
      ctes.set('_why_'+name,'SELECT '+pk+', array_agg(DISTINCT _reason ORDER BY _reason) AS _rules FROM ('+
        tagged.join(' UNION ALL ')+') sources GROUP BY '+pk);
      ctes.set(name,'SELECT '+pk+' FROM _rwf__why_'+name);
    } else ctes.set(name, keys.map(q => '(' + q + ')').join(' UNION '));
    // Keep PG text format even for int8, timestamps and arrays. Only the
    // previously authorised keys supplied by this client can be removed.
    const allRows = '_rows_' + name;
    ctes.set(allRows, 'SELECT jsonb_build_array(' + pk.map(k => 't.' + k + '::text') +
      ')::text AS k, jsonb_build_array(' + columns.map(k => 't.' + k + '::text') +
      ') AS v' + (dev?', picked._rules AS origins':'') + ' FROM ' + name +
      ' t JOIN _rwf_' + (dev?'_why_':'') + name + ' picked USING (' + pk + ')');
    const known = "coalesce($1::jsonb->'known'->'" + name + "','{}'::jsonb)";
    const revision = "encode(sha256(convert_to(" + (dev?'jsonb_build_array(v,origins)':'v') + "::text,'UTF8')),'hex')";
    changes.push("SELECT '" + name + "' AS tbl,k,v," + revision + " AS revision" + (dev?',origins':'') + " FROM _rwf_" +
      allRows + " WHERE (" + known + "->>k) IS DISTINCT FROM " + revision + " UNION ALL " +
      "SELECT '" + name + "',key,NULL,NULL" + (dev?',NULL':'') + " FROM jsonb_object_keys(" + known + ") key WHERE NOT EXISTS (SELECT FROM _rwf_" + allRows + ' WHERE k=key)');
  }
  const sorted = [], visiting = new Set();
  function visit(key) {
    if (!ctes.has(key)) return;
    check(!visiting.has(key), 'cyclic slice ' + key);
    visiting.add(key);
    const sql = ctes.get(key);
    for (const [,dep] of sql.matchAll(/\b_rwf_(\w+)/g)) visit(dep);
    sorted.push('_rwf_' + key + ' AS MATERIALIZED (' + sql + ')');
    ctes.delete(key);
    visiting.delete(key);
  }
  for (const key of ctes.keys()) visit(key);
  const query = 'WITH ' + sorted.join(',\n') + ' SELECT coalesce(json_agg(d),\'[]\'::json) FROM (' + changes.join(' UNION ALL ') + ') d';
  psql("BEGIN READ ONLY; SET LOCAL ROLE rwf_sync; SET LOCAL rwf.user_id=''; PREPARE snapshot(jsonb) AS " +
    query + "; EXPLAIN EXECUTE snapshot('{}'); ROLLBACK;");
  const schema = 'rwf_slices_' + process.pid;
  psql('BEGIN; CREATE SCHEMA ' + schema + '; SET LOCAL search_path=' + schema + ',pg_catalog;\n' +
    [...ddl, ...constraints].join('\n') + '\nPREPARE projected(jsonb) AS ' + query + '; ROLLBACK;');
  const guard = [...tables.values()].map(t => '(' + t.guard + ')').join(' AND ');
  return {ddl: [...ddl, ...constraints].join('\n'), query, guard};
}

const [app, dest, mode] = process.argv.slice(2);
const dev = mode==='dev';
const source = readFileSync(app + '/offline.rt', 'utf8');
const config = parse(source);
discover(psql, app, config);
config.checkFixtures = !dest;
check(config.tables.size, 'no tables or offline views');
const {ddl, query, guard} = compile(config);
if (dest) {
  const contract = JSON.parse(readFileSync(dest + '/openapi.input.json'));
  const routes = config.routes.map(name => {
    for (const [path, methods] of Object.entries(contract.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        if (op.operationId !== name) continue;
        check(!op['x-rwf-stream'] && ['get','post','delete','put'].includes(method), 'unsupported operation ' + name);
        return {name, method: method.toUpperCase(), path};
      }
    }
    check(false, 'unknown operation ' + name);
  });
  const tables = Object.fromEntries([...config.tables].map(([key,{columns,pk,rules}]) => [key,{columns,pk,rules}]));
  const pins = [...new Set([...config.slices.values()].filter(s => s.demand).map(s => s.arg))];
  for (const slice of config.slices.values()) {
    if (!slice.demand) continue;
    check(routes.some(r => r.method==='GET' && r.path.includes('{'+slice.arg+'}')),
      'no offline GET path parameter for ' + slice.name);
  }
  const definitions = [...config.tables.values()].map(t=>[t.view?.definition,t.code]);
  const schema = createHash('sha256').update('replica-v3').update(source).update(ddl)
    .update(JSON.stringify(definitions)).update(String(dev)).digest('hex');
  writeFileSync(dest + '/offline.json', JSON.stringify({schema, routes, tables, pins, pinLimit:config.pinLimit, ddl}));
  writeFileSync(dest + '/offline.routes.json', JSON.stringify(Object.fromEntries(config.routes.map(name => [name,true]))));
  writeFileSync(dest + '/offline_plan.rt', '#![dialect(Rust)]\n' +
    'pub const SCHEMA:&str="' + schema + '";\npub const GUARD:&str=' + JSON.stringify('SELECT ' + guard) +
    ';\npub const QUERY:&str=' + JSON.stringify(query) + ';\npub const ROUTES:&[&str]=&' + JSON.stringify(config.routes) + ';\n' + emitViews(config));
}
