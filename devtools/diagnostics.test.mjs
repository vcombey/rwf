import {test} from 'node:test';
import assert from 'node:assert/strict';
import {actions,cycle,finding} from '../browser/devtools-diagnostics.mjs';
function event(name,fields={}) {return {event_name:'rwf.'+name,...fields}}

test('group retries and HTMX settlement without attributing another write to this action',()=>{
  const stream=[
    event('route.start',{trace_id:'a',route:'/edit/{slug}'}),
    event('route.response',{trace_id:'a',status:200,source:'local'}),
    event('sync.start',{sync_id:'first',trace_id:'a',trigger:'settle'}),
    event('sync.retry',{sync_id:'first'}),
    event('sync.start',{sync_id:'second',trigger:'reconnect'}),
    event('outbox.accepted',{sync_id:'second',trace_id:'b'}),
    event('outbox.conflict',{sync_id:'second',trace_id:'a'}),
    event('sync.complete',{sync_id:'second'})
  ].map((e,seq)=>({...e,seq}));
  const [b,a]=actions(stream);
  assert.equal(a.outcome,'conflict');
  assert.deepEqual(a.sync_ids,['first','second']);
  assert.ok(a.steps.every(e=>e.trace_id!=='b'));
  assert.equal(b.partial,true);
  assert.equal(b.outcome,'accepted');
  assert.equal(cycle(stream).trigger,'reconnect');
  assert.equal(cycle(stream,'first').outcome,'rwf.sync.retry');
  assert.equal(cycle([]),null);
});

test('performance thresholds are derived from observed timings and sync cycles',()=>{
  const starts=[0,40,420].map(t=>event('sync.start',{at:new Date(t).toISOString()}));
  assert.equal(finding(starts)[0],'sync_burst');
  assert.equal(finding(starts.slice(0,2)),undefined);
  const delta=event('sync.apply',{endpoint:'delta',upserts:0,removals:0});
  assert.equal(finding(Array(8).fill(delta))[0],'empty_deltas');
  assert.equal(finding(Array(9).fill(delta)),undefined);
  assert.equal(finding([...Array(7).fill(delta),{...delta,removals:1}]),undefined);
  const accepted=event('outbox.response',{sync_id:'s',status:204});
  const snapshot=event('sync.apply',{sync_id:'s',reason:'after_replay',upserts:70});
  assert.equal(finding([accepted,snapshot])[0],'snapshot_after_write');
  assert.equal(finding([accepted,accepted,snapshot]),undefined);
  assert.equal(finding([event('replica.ready',{duration_ms:2000})]),undefined);
  assert.equal(finding([event('replica.ready',{duration_ms:2001})])[0],'slow_start');
  const get=event('route.response',{method:'GET',status:200,route:'/a',source:'network',duration_ms:20});
  const local={...get,source:'local',duration_ms:50};
  assert.equal(finding([get,local])[0],'slow_local');
  assert.equal(finding([get,{...local,route:'/b'}]),undefined);
});
