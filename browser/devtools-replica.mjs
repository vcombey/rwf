// Never forward whole requests or rows to the trace stream. Row values are
// returned only to an explicit query in the local inspector.
import {render} from './offline-sql.mjs';
export {simulatedFetch} from './devtools-network.mjs';

function key(table) {
  return 'jsonb_build_array('+table.pk.map(k=>k+'::text').join(',')+')::text';
}
function reasons(state,name,table,id) {
  return (state.origins?.[name]?.[id] || []).map(index=>table.rules[index]).filter(Boolean);
}
async function database(tx,plan,state) {
  const tables={};
  let bytes=0;
  for (const [name,table] of Object.entries(plan.tables)) {
    const {rows}=await tx.query('SELECT '+key(table)+' AS id FROM replica.'+name);
    const size=await tx.query('SELECT pg_total_relation_size($1::regclass)::text AS bytes',['replica.'+name]);
    const rules=table.rules.map(rule=>({...rule,rows:0,matches:0}));
    let local=0;
    for (const {id} of rows) {
      const match=reasons(state,name,table,id);
      if (!match.length) local++;
      for (const [i,rule] of match.entries()) {
        const summary=rules[table.rules.indexOf(rule)];
        if (!i) summary.rows++;
        summary.matches++;
      }
    }
    tables[name]={rows:rows.length,bytes:Number(size.rows[0].bytes),columns:table.columns,pk:table.pk,local,rules};
    bytes+=tables[name].bytes;
  }
  const pins=Object.fromEntries(plan.pins.map(arg=>[arg,{used:state.pins[arg]?.length||0,limit:plan.pinLimit}]));
  return {bytes,pins,tables};
}

// Compile a small SELECT grammar to bound parameters and known identifiers.
// No SQL supplied by a user is sent directly to PGlite.
export function compileSelect(text,plan) {
  const invalid=()=>{throw Error('Use SELECT on one projected table with optional WHERE, ORDER BY and LIMIT (1–100).')};
  if (typeof text!=='string' || text.length>4096) invalid();
  const match=/^select\s+(\*|count\(\*\)|[\w]+(?:\s*,\s*\w+)*)\s+from\s+(?:replica\.)?(\w+)(?:\s+where\s+(\w+)\s*=\s*('(?:[^']|'')*'|-?\d+|true|false))?(?:\s+order\s+by\s+(\w+)(?:\s+(asc|desc))?)?(?:\s+limit\s+(\d+))?;?$/i.exec(text.trim());
  if (!match) invalid();
  const [,fields,name,where,value,order,direction,limit='25']=match;
  if (!Object.hasOwn(plan.tables,name) || +limit<1 || +limit>100) invalid();
  const table=plan.tables[name];
  const count=fields.toLowerCase()==='count(*)';
  const columns=count?[]:fields==='*'?table.columns:fields.split(/\s*,\s*/);
  for (const col of [...columns,where,order]) if (col && !table.columns.includes(col)) invalid();
  if (count && order) invalid();
  const args=[];
  let sql='SELECT '+(count?'count(*)::int AS count':columns.join(',')+', '+key(table)+' AS _rwf_id')+' FROM replica.'+name;
  if (where) {
    sql+=' WHERE '+where+'=$1';
    args.push(value.startsWith("'")?value.slice(1,-1).replaceAll("''","'"):value);
  }
  if (!count) sql+=' ORDER BY '+(order?order+(direction?.toLowerCase()==='desc'?' DESC':''):table.pk.join(','));
  return {name,sql:sql+' LIMIT '+Number(limit),args,count};
}

async function explainRoute(tx,plan,viewer,wasm,state,path) {
  const url=new URL(path,self.location.origin);
  if (url.origin!==self.location.origin) throw Error('Expected same-origin path');
  const parts=url.pathname.split('/');
  const route=plan.routes.find(r=>r.method==='GET' && r.path.split('/').length===parts.length &&
    r.path.split('/').every((s,i)=>s.startsWith('{')?!!parts[i]:s===parts[i]));
  if (!route) return {offline_capable:false,available_locally:false,reason:'server_only'};
  const pins=[];
  route.path.split('/').forEach((part,i)=>{
    const arg=part.slice(1,-1);
    if (!plan.pins.includes(arg)) return;
    for (const [name,table] of Object.entries(plan.tables)) {
      for (const rule of table.rules.filter(r=>r.pin===arg)) {
        pins.push({table:name,rule:rule.name,line:rule.line,pinned:!!state.pins[arg]?.includes(decodeURIComponent(parts[i])),
          windows:table.rules.filter(r=>r.kind==='eager' && r.limit)});
      }
    }
  });
  const result=await render(wasm,tx,{method:'GET',path:url.pathname,query:url.search.slice(1),user:viewer.user,locale:viewer.locale,csrf:''});
  const available=result.status===200 && result.kind==='html';
  return {route:route.path,offline_capable:true,available_locally:available,status:result.status,pins,
    reason:available?'rendered':result.status===401?'sign_in_required':result.status===404?'not_in_replica':'unavailable',
    suggestion:!available && pins.some(p=>!p.pinned)?'Open online to request this subscription. The row may also be absent or inaccessible.':undefined};
}

export async function inspect({op,input},{db,plan,state,viewer,wasm,action}) {
  return db.transaction(async tx=>{
    await tx.exec('SET TRANSACTION READ ONLY');
    if (op==='database') return database(tx,plan,state);
    if (op==='route') return explainRoute(tx,plan,viewer,wasm,state,input);
    if (op==='writes') {
      const {rows}=await tx.query('SELECT seq,request,failure FROM public._rwf_outbox ORDER BY seq');
      return rows.map(({seq,request,failure})=>{
        const {method,path,trace_id}=action(request);
        return {outbox_id:Number(seq),method,route:path,trace_id,status:failure,
          outcome:failure==null?'pending':[409,412].includes(failure)?'conflict':'rejected'};
      });
    }
    if (op==='query') {
      const {name,sql,args,count}=compileSelect(input,plan);
      const {rows}=await tx.query(sql,args);
      return rows.map(({_rwf_id,...values})=>({values,rules:count?[]:reasons(state,name,plan.tables[name],_rwf_id)}));
    }
    throw Error('Unknown inspection command');
  });
}
