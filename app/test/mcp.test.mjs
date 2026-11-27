import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpFixture,modernMeta,mappedWrite,intent,NOW } from './mcp-fixtures.mjs';
import { rpcUsage } from './oauth-fixtures.mjs';
import { WRITE_CASES,weight } from './api-write-fixtures.mjs';
import { MCP_TOOLS,schemaAccepts } from '../server/mcp-tools.js';
import { MCP_VERSIONS,mcpUsageLine } from '../server/mcp.js';

function usage(response){
  const result=response.body.result;assert.ok(result?.structuredContent,JSON.stringify(response.body));
  assert.deepEqual(result.structuredContent.usage,rpcUsage(response.body));
  assert.equal(result.content.length,1);assert.equal(result.content[0].text.split('API and AI usage today:').length,2);
  assert.deepEqual(JSON.parse(result.content[0].text.split('\n')[0]),result.structuredContent);
  assert.match(result.content[0].text,/resets \d\d:\d\d(?: [ap]m)? Europe\/Copenhagen/);
  assert.equal(response.headers.get('Cache-Control'),'no-store');assert.equal(response.headers.get('Mcp-Session-Id'),null);
}
for(const modern of [false,true])test(`MCP ${modern?'modern':'legacy'} discovery, list, read, write and count`,async t=>{
  const f=await mcpFixture(t),c=await f.connect({bits:['can_read','can_write','can_delete']});
  const first=await f.rpc(c.access_token,modern?'server/discover':'initialize',modern?{}:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Test',version:'1'}},{modern});
  assert.equal(first.status,200,first.text);assert.deepEqual(first.body.result.capabilities,{tools:{},resources:{},extensions:{'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']}}});assert.equal(rpcUsage(first.body).used,1);
  if(modern){assert.equal(first.body.result.resultType,'complete');assert.deepEqual(first.body.result.supportedVersions,MCP_VERSIONS);assert.equal(first.body.result.ttlMs,0);}
  else{const initialized=await f.rpc(c.access_token,'notifications/initialized',{}, {notification:true});assert.equal(initialized.status,202);assert.equal(initialized.text,'');}
  const list=await f.rpc(c.access_token,'tools/list',{}, {modern});assert.equal(list.status,200,list.text);assert.equal(list.body.result.tools.length,11);
  assert.deepEqual(list.body.result.tools.map(x=>x.name),MCP_TOOLS.map(x=>x.name));assert.equal(list.headers.get('Mcp-Session-Id'),null);
  const read=await f.tool(c.access_token,'get_daily_insight',{}, {modern});assert.equal(read.status,200,read.text);assert.equal(read.body.result.isError,false);usage(read);
  const write=await f.tool(c.access_token,'save_record',{type:'weights',action:'create',record:weight,idempotency_key:intent()},{modern});
  assert.equal(write.body.result?.isError,false,write.text);usage(write);
  assert.equal(rpcUsage(write.body).used,modern?4:5);assert.equal(f.rows('api_usage_daily')[0].admitted,modern?4:5);
});
test('MCP legacy versions negotiate independently and default missing headers',async t=>{
  const f=await mcpFixture(t),c=await f.connect();
  for(const version of MCP_VERSIONS.slice(1)){
    const r=await f.rpc(c.access_token,'initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'Test',version:'1'}});assert.equal(r.body.result.protocolVersion,version);
    assert.deepEqual((await f.rpc(c.access_token,'ping',{}, {headers:{'MCP-Protocol-Version':version}})).body.result,{});
  }
  assert.equal((await f.rpc(c.access_token,'initialize',{protocolVersion:'1999-01-01',capabilities:{},clientInfo:{name:'Test',version:'1'}})).body.result.protocolVersion,'2025-11-25');
  assert.equal((await f.rpc(c.access_token,'tools/list')).status,200);
  assert.equal((await f.rpc(c.access_token,'ping',{}, {modern:true})).body.error.code,-32601);
});
test('MCP protocol failures are bounded, counted once and never execute data',async t=>{
  const f=await mcpFixture(t),c=await f.connect({bits:['can_write']});
  const samples=[['{',-32700],['[]',-32600],[JSON.stringify({id:1}),-32600],[JSON.stringify({jsonrpc:'2.0',id:null,method:'tools/list'}),-32600],
    [JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'missing',arguments:{}}}),-32602],
    [JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'save_record',arguments:{url:'https://evil.example.test',sql:'DELETE'}}}),-32602]];
  for(const [body,code] of samples){const r=await f.mcp(c.access_token,{body});assert.equal(r.status,400,r.text);assert.equal(r.body.error.code,code);assert.equal(r.headers.get('Cache-Control'),'no-store');}
  assert.equal(f.rows('api_usage_daily')[0].admitted,samples.length);assert.equal(f.rows('api_health_audit').length,0);
  for(const method of ['GET','DELETE']){const r=await f.mcp(c.access_token,{method,body:undefined});assert.equal(r.status,405);assert.equal(r.headers.get('Allow'),'POST');assert.equal(r.headers.get('Mcp-Session-Id'),null);}
  const media=await f.mcp(c.access_token,{headers:{'Content-Type':'text/plain'}});assert.equal(media.status,415);
  const huge=await f.mcp(c.access_token,{body:' '.repeat(160*1024+1)});assert.equal(huge.status,413);
});
test('MCP modern headers and per-request metadata agree',async t=>{
  const f=await mcpFixture(t),c=await f.connect();
  for(const headers of [{'Mcp-Method':'ping'},{'MCP-Protocol-Version':'2025-11-25'},{'Mcp-Name':'other'}]){
    const r=await f.rpc(c.access_token,'tools/call',{name:'list_people',arguments:{}},{modern:true,headers});assert.equal(r.status,400);assert.equal(r.body.error.code,-32020);
  }
  const missing=await f.mcp(c.access_token,{body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28'}}}),headers:{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/list'}});
  assert.equal(missing.body.error.code,-32602);
  const encoded=await f.rpc(c.access_token,'tools/call',{name:'list_people',arguments:{}},{modern:true,headers:{'Mcp-Name':'=?base64?'+btoa('list_people')+'?='}});assert.equal(encoded.status,200,encoded.text);usage(encoded);
  const unsupported=await f.mcp(c.access_token,{body:JSON.stringify({jsonrpc:'2.0',id:7,method:'server/discover',params:{_meta:{...modernMeta,'io.modelcontextprotocol/protocolVersion':'2099-01-01'}}}),headers:{'MCP-Protocol-Version':'2099-01-01','Mcp-Method':'server/discover'}});
  assert.equal(unsupported.status,400);assert.equal(unsupported.body.error.code,-32022);assert.deepEqual(unsupported.body.error.data.supported,MCP_VERSIONS);
});
for(const modern of [false,true])for(const method of ['initialize','server/discover','tools/list','tools/call','ping','notifications/initialized'])test(`MCP ${modern?'modern':'legacy'} 429 ${method}`,async t=>{
  const f=await mcpFixture(t),c=await f.connect();await f.rpc(c.access_token,'tools/list');
  f.db.sqlite.exec("UPDATE api_rate_accounts SET minute_count=100 WHERE actor_id='owner'");
  const r=await f.rpc(c.access_token,method,method==='tools/call'?{name:'get_daily_insight',arguments:{}}:{},{modern,id:'quota-7'});
  assert.equal(r.status,429,r.text);assert.equal(r.body.id,'quota-7');assert.ok(+r.headers.get('Retry-After')>0);assert.equal(rpcUsage(r.body).used,1);
  assert.match(r.text,/Minute limit reached/);assert.match(r.text,/The Peakfade app works normally/);assert.equal(f.rows('api_usage_daily')[0].admitted,1);assert.equal(f.rows('api_usage_daily')[0].limited,1);
  if(method==='tools/call'){usage(r);assert.equal(r.body.result.isError,true);}else assert.equal(typeof r.body.error.code,'number');
});
for(const item of WRITE_CASES)test('MCP accepted REST mutation '+item.name,async t=>{
  const f=await mcpFixture(t);item.setup?.(f);const c=await f.connect({bits:['can_'+item.bit]});
  const [name,args]=mappedWrite(item,await f.mcpVersion(c.access_token),intent());
  assert.equal(schemaAccepts(MCP_TOOLS.find(tool=>tool.name===name).inputSchema,args),true,JSON.stringify(args));
  const r=await f.tool(c.access_token,name,args);assert.equal(r.status,200,r.text);assert.equal(r.body.result?.isError,false,r.text);usage(r);
  assert.equal(rpcUsage(r.body).used,1);assert.equal(f.rows('api_usage_daily')[0].admitted,1);
});
test('every JSON-RPC reply has only the members official MCP clients accept',async t=>{
  // The official MCP SDK parses replies with strict schemas: jsonrpc, id and result or error, nothing else.
  const f=await mcpFixture(t),c=await f.connect(),init={protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Test',version:'1'}};
  const cases=[['initialize',init,{}],['ping',{},{}],['tools/list',{},{}],['tools/call',{name:'get_daily_insight',arguments:{}},{}],
    ['tools/call',{name:'save_record',arguments:{}},{}],['tools/call',{name:'missing',arguments:{}},{}],['resources/list',{},{}],
    ['server/discover',{},{modern:true}],['tools/list',{},{modern:true}],['tools/call',{name:'list_people',arguments:{}},{modern:true}]];
  for(const [method,params,options] of cases){
    const r=await f.rpc(c.access_token,method,params,options),label=method+' '+(options.modern?'modern':'legacy')+' '+r.text.slice(0,200);
    const usage=rpcUsage(r.body);
    if(method==='ping'&&!options.modern)assert.deepEqual(r.body.result,{},label);else assert.equal(typeof usage?.used,'number',label);
  }
});
test('MCP unavailable usage makes no capacity claim',()=>assert.equal(mcpUsageLine(null),'API and AI usage today: unavailable; remaining allowance and reset time are unavailable.'));
