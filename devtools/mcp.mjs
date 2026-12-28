// A stdio server with its own ephemeral browser. No debugging port, cookies
// from other profiles, raw SQL, arbitrary evaluation or mutation tools.
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {chromium} from 'playwright';
import {z} from 'zod';

const url=new URL(process.argv[2] || 'http://127.0.0.1:8000/');
if (url.protocol!=='http:' || !['127.0.0.1','localhost','[::1]'].includes(url.hostname) ||
    url.username || url.password || url.search || url.hash)
  throw Error('Expected a local HTTP dev URL without credentials, query or fragment');

const server=new McpServer({name:'rwf-devtools',version:'1.0.0'});
let browser,page,starting;
async function start() {
  browser=await chromium.launch({headless:!process.argv.includes('--headed')});
  page=await browser.newPage();
  await page.route('**/*',route=>new URL(route.request().url()).origin===url.origin?route.continue():route.abort());
  await page.goto(url.href);
  await page.waitForFunction(()=>window.rwfDevtools && window.rwfDevtools.health().replica!=='Loading',null,{timeout:30000});
}
const id=z.string().regex(/^[a-f0-9-]{32,36}$/).optional();
function register(name,description,method,inputSchema={},argument) {
  server.registerTool(name,{description,inputSchema,annotations:{readOnlyHint:true,destructiveHint:false}},async args=>{
    try {
      if (!starting && (!page || page.isClosed())) {
        starting=start().catch(async error=>{
          await browser?.close();
          page=undefined;
          throw error;
        }).finally(()=>{starting=undefined});
      }
      if (starting) await starting;
      const result=await page.evaluate(({origin,method,input})=>{
        if (location.origin!==origin) throw Error('Left the development origin');
        return window.rwfDevtools[method](input);
      },{origin:url.origin,method,input:args[argument]});
      return {content:[{type:'text',text:JSON.stringify(result)}]};
    } catch {
      return {isError:true,content:[{type:'text',text:'Inspection failed. Check rwf dev, the local origin, replica state and browser installation.'}]};
    }
  });
}
register('rwf_health','Browser network, PGlite, outbox, sync state and performance warnings.','health');
register('rwf_database','Projected columns, row counts, subscription usage and offline.rt rules.','database');
register('rwf_pending_writes','Queued writes and conflicts without request values.','pendingWrites');
register('rwf_explain_action','Inspect one action and its replay, defaulting to the latest.','explainLastAction',{trace_id:id},'trace_id');
register('rwf_explain_sync','Explain a reconciliation cycle, defaulting to the latest.','explainSync',{sync_id:id},'sync_id');
register('rwf_explain_route','Probe a GET against local Wasm and PGlite without subscribing or navigating.','explainRoute',
  {path:z.string().max(2048).regex(/^\/(?!\/)/)},'path');
register('rwf_trace','Read the last 250 redacted events for this document.','snapshot');
const transport=new StdioServerTransport();
await server.connect(transport);
server.server.onclose=()=>browser?.close();
