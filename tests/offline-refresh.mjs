// Run with the routes.wasm produced by rwf generate for Journal.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {render} from '../browser/offline-sql.mjs';

const wasm = (await WebAssembly.instantiate(readFileSync(process.argv[2]))).instance.exports;
const a = '00000000-0000-4000-8000-000000000001';
const b = '00000000-0000-4000-8000-000000000002';
const author = '00000000-0000-4000-8000-000000000003';
const event = article_id => ({table:'article_comments',op:'insert',old:null,
  new:{article_id,author_id:author,id:1,body:'local comment',created_at:'2026-01-02T03:04:05Z'}});
let id = a, reads = 0, comments = [];
const tx = {async query(sql) {
  reads++;
  if (sql.includes('FROM article_comments')) return {rows:comments};
  assert.match(sql,/FROM articles/);
  return {rows:[[id,author,'story','Story','Description','Text','{}','reader','f','0','f','f','Jan 2']]};
}};
async function get(document,events,expectedReads) {
  reads = 0;
  const result = await render(wasm,tx,{document,method:'GET',path:'/article/story',locale:'en',events});
  assert.equal(reads,expectedReads);
  assert.equal(result.status,expectedReads ? 200 : 204);
  assert.equal(result.kind,expectedReads ? 'html' : 'unchanged');
  return result.body;
}
await get('first',undefined,2);
await get('first',[event(b)],0);
comments = [['1','local comment','reader','Jan 2','f']];
assert.match(await get('first',[event(a)],2),/local comment/);
// Another tab without a local render must recover independently.
id = b;
await get('second',[event(b)],2);
await get('first',[event(b)],0);
await get('second',[event(a)],0);
// An undecodable watched row forces a full render and replaces the keys.
await get('first',[{table:'article_comments'}],2);
await get('first',[event(a)],0);
await get('first',[event(b)],2);
await get('first',Array(512).fill(event(a)),2);
await get('first',undefined,2);
console.log('PASS Wasm pre-dispatch filtering, per-document keys, refresh and recovery');
