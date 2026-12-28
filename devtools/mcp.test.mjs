import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const url=process.argv[2];
assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/);
const client=new Client({name:'rwf-integration',version:'1'});
const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('./mcp.mjs',import.meta.url)),url]});
try {
  await client.connect(transport);
  const list=await client.listTools();
  assert.equal(list.tools.length,7);
  const call=async(name,args={})=>{
    const result=await client.callTool({name,arguments:args});
    assert.ok(!result.isError,name);
    return JSON.parse(result.content[0].text);
  };
  assert.equal((await call('rwf_health')).replica,'Ready');
  assert.equal((await call('rwf_database')).tables.articles.rows,50);
  assert.deepEqual(await call('rwf_pending_writes'),[]);
  assert.equal(await call('rwf_explain_action'),null);
  assert.equal((await call('rwf_explain_sync')).outcome,'rwf.sync.complete');
  assert.equal((await call('rwf_explain_route',{path:'/article/test-window-60'})).available_locally,false);
  const trace=await call('rwf_trace');
  assert.ok(trace.events.some(e=>e.event_name==='rwf.replica.ready'));
  assert.ok(!JSON.stringify(trace).includes('test-window-60'));
  assert.ok((await client.callTool({name:'rwf_explain_route',arguments:{path:'https://example.test/'}})).isError);
  console.log('PASS real MCP stdio handshake, seven inspection tools and local-only route checks');
} finally { await client.close(); }
