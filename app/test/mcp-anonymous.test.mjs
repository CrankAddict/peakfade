import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpFixture,modernMeta,NOW } from './mcp-fixtures.mjs';
import { MCP_TOOLS,MCP_TOOLS_GARMIN,MCP_TOOLS_COMBINATION,MCP_TOOLS_GARMIN_COMBINATION } from '../server/mcp-tools.js';
import { MCP_BODY_BYTES,MCP_VERSIONS } from '../server/mcp.js';
import { usageBody } from '../server/api-usage.js';
import { createApp } from '../server/worker.js';
import { ISSUER,METADATA } from '../server/oauth-common.js';

// 502a: a legacy tools/list is the only MCP message answered without sign-in.
const USAGE={used:null,limit:2000,remaining:null,reset_at:null,timezone:null,window_start:null,status:'unavailable'};
const HEADERS={'cache-control':'no-store','content-type':'application/json; charset=utf-8',date:'Mon, 16 Nov 2026 12:00:00 GMT',pragma:'no-cache',
  'ratelimit-policy':'"minute";q=100;w=60, "hour";q=1000;w=3600, "day";q=2000','referrer-policy':'no-referrer','x-content-type-options':'nosniff'};
// The replies of the release before 502a, written out in full.
const refused=error=>({status:401,headers:{...HEADERS,'www-authenticate':`Bearer resource_metadata="${METADATA}"${error?', error="invalid_token"':''}`},text:JSON.stringify({error:'invalid_token',usage:USAGE})});
const whole=r=>({status:r.status,headers:Object.fromEntries(r.headers),text:r.text});
const reply=async response=>({status:response.status,headers:response.headers,text:await response.text()});
const mime='text/html;profile=mcp-app',ui={'io.modelcontextprotocol/ui':{mimeTypes:[mime]}};
const modernHeaders={'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/list'};
const meta=(capabilities={})=>({...modernMeta,'io.modelcontextprotocol/clientCapabilities':capabilities});
const listBody=(extra={})=>JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',...extra});
const LIST=listBody();
const initialize={jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Test',version:'1'}}};
const counts=f=>f.rows('api_oauth_ingress').sort((a,b)=>a.bucket-b.bucket).map(row=>row.count);
const forget=f=>f.db.sqlite.exec('DELETE FROM api_oauth_ingress');
// Every table except the anonymous ingress counter, and all SQL a request prepares.
const snapshot=f=>JSON.stringify(f.db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'api_oauth_ingress' ORDER BY name").all().map(({name})=>[name,f.db.sqlite.prepare('SELECT * FROM '+name).all()]));
async function watched(f,work){
  const queries=[],prepare=f.db.prepare;f.db.prepare=sql=>{queries.push(sql);return prepare(sql);};
  try{return {result:await work(),queries};}finally{f.db.prepare=prepare;}
}
const SHAPES=[
  ['legacy without params',{body:LIST}],
  ['legacy empty params',{body:listBody({params:{}})}],
  ['legacy progress token and text id',{body:listBody({id:'list-1',params:{_meta:{progressToken:7}}})}],
  ['legacy id 0',{body:listBody({id:0})}],
  ['charset parameter',{body:LIST,headers:{'Content-Type':'application/json; charset=utf-8'}}],
  ['same Origin',{body:LIST,headers:{Origin:ISSUER}}],
  ...MCP_VERSIONS.slice(1).map(version=>['legacy '+version,{body:LIST,headers:{'MCP-Protocol-Version':version,Accept:'application/json, text/event-stream'}}]),
  ['legacy with client capabilities',{body:listBody({params:{_meta:{'io.modelcontextprotocol/clientCapabilities':{extensions:ui}}}})}],
];
const MODERN=[
  ['modern text-only',{body:listBody({params:{_meta:meta()}}),headers:modernHeaders,textOnly:true}],
  ['modern other extension',{body:listBody({params:{_meta:meta({extensions:{'io.modelcontextprotocol/ui':{mimeTypes:['text/html']}}})}}),headers:modernHeaders,textOnly:true}],
  ['modern UI-capable',{body:listBody({id:'ui',params:{_meta:meta({extensions:ui})}}),headers:modernHeaders}],
  ['modern without client information',{body:listBody({id:0,params:{_meta:{...meta(),'io.modelcontextprotocol/clientInfo':undefined,progressToken:7}}}),headers:modernHeaders,textOnly:true}],
];
const listed=(tools,textOnly)=>JSON.parse(JSON.stringify(tools.map(tool=>{if(!textOnly||!tool._meta)return tool;const {_meta,...plain}=tool;return plain;})));

for(const garminEnabled of [false,true])test('anonymous legacy tools/list equals the signed-in list, Garmin '+(garminEnabled?'on':'off'),async t=>{
  const f=await mcpFixture(t,{garminEnabled}),c=await f.connect(),k=await f.key(),tools=garminEnabled?MCP_TOOLS_GARMIN:MCP_TOOLS;
  for(const [label,options] of SHAPES){
    const anonymous=await f.mcp(null,options);
    assert.equal(anonymous.status,200,label+' '+anonymous.text);
    const {result}=anonymous.body;
    assert.deepEqual(Object.keys(result),['tools','usage'],label);
    assert.deepEqual(result.tools,listed(tools,false),label);
    assert.deepEqual(result.usage,USAGE);assert.deepEqual(USAGE,usageBody(null));
    // Anonymous usage headers: no RateLimit, no challenge, never cached or shared.
    assert.deepEqual(Object.fromEntries(anonymous.headers),HEADERS,label);
    for(const credential of [c.access_token,k.key]){
      const signedIn=await f.mcp(credential,options);assert.equal(signedIn.status,200,label+' '+signedIn.text);
      assert.deepEqual(signedIn.body.result.tools,result.tools,label);
      // Byte for byte, member order included, once the caller's own usage is replaced.
      const same={...signedIn.body,result:{...signedIn.body.result,usage:USAGE}};
      assert.equal(anonymous.text,JSON.stringify(same),label);assert.equal(typeof signedIn.body.result.usage.used,'number');
      const {ratelimit,...headers}=Object.fromEntries(signedIn.headers);assert.ok(ratelimit);assert.deepEqual(Object.keys(headers),Object.keys(HEADERS),label);
      assert.equal(headers['cache-control'],'no-store');
    }
  }
});
// A modern client has no initialize and may start here, so its 401 is what starts sign-in.
for(const garminEnabled of [false,true])test('a modern tools/list still needs sign-in, Garmin '+(garminEnabled?'on':'off'),async t=>{
  const f=await mcpFixture(t,{garminEnabled}),c=await f.connect(),k=await f.key(),tools=garminEnabled?MCP_TOOLS_GARMIN:MCP_TOOLS,before=snapshot(f);
  for(const [label,{textOnly,...options}] of MODERN){
    forget(f);const {result:anonymous,queries}=await watched(f,()=>f.mcp(null,options));
    assert.deepEqual(whole(anonymous),refused(),label);assert.deepEqual(counts(f),[1,1],label);
    assert.equal(queries.length,2,label);assert.ok(queries.every(sql=>sql.includes('INTO api_oauth_ingress(')),label);
  }
  assert.equal(snapshot(f),before);
  for(const [label,{textOnly=false,...options}] of MODERN)for(const credential of [c.access_token,k.key]){
    const signedIn=await f.mcp(credential,options);assert.equal(signedIn.status,200,label+' '+signedIn.text);
    const {result}=signedIn.body;assert.deepEqual(Object.keys(result),['resultType','_meta','tools','ttlMs','cacheScope','usage'],label);
    assert.deepEqual(result.tools,listed(tools,textOnly),label);assert.equal(typeof result.usage.used,'number');
  }
});
test('the mcptry sequence: initialize is refused with a challenge, then tools/list alone lists the tools',async t=>{
  const f=await mcpFixture(t);
  for(const version of MCP_VERSIONS.slice(1)){
    const first=await f.mcp(null,{body:JSON.stringify({...initialize,params:{...initialize.params,protocolVersion:version}})});
    assert.deepEqual(whole(first),refused(),version);
    const list=await f.mcp(null,{body:listBody({id:2}),headers:{'MCP-Protocol-Version':version}});
    assert.equal(list.status,200,list.text);assert.equal(list.body.id,2);assert.equal(list.body.result.tools.length,11);
    assert.ok(list.body.result.tools.every(tool=>tool.description&&tool.annotations));
    // Nothing is unlocked by the list: the next message is refused as before.
    assert.deepEqual(whole(await f.rpc(null,'tools/call',{name:'list_people',arguments:{}})),refused());
  }
});
test('the route and the off switch use the deployed app wiring',async t=>{
  const f=await mcpFixture(t),request=()=>new Request(ISSUER+'/mcp',{method:'POST',headers:{'CF-Connecting-IP':'192.0.2.1','Content-Type':'application/json'},body:LIST});
  for(const garminEnabled of [false,true]){
    const r=await reply(await createApp({now:f.now,garminEnabled}).fetch(request(),f.env));assert.equal(r.status,200,r.text);
    // dose-enable-1: the deployed combination switch is on, so the deployed wiring serves the switch-on lists.
    assert.deepEqual(JSON.parse(r.text).result.tools,JSON.parse(JSON.stringify(garminEnabled?MCP_TOOLS_GARMIN_COMBINATION:MCP_TOOLS_COMBINATION)));
    assert.notDeepEqual(JSON.parse(r.text).result.tools,JSON.parse(JSON.stringify(garminEnabled?MCP_TOOLS_GARMIN:MCP_TOOLS)));
  }
  assert.equal((await createApp({apiEnabled:false}).fetch(request(),f.env)).status,404);
});

const call=(method,params,extra={})=>JSON.stringify({jsonrpc:'2.0',id:1,method,...(params?{params}:{}),...extra});
const modernCall=(method,params={},name)=>[{body:call(method,{...params,_meta:meta()}),headers:{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':method,...(name?{'Mcp-Name':name}:{})}}];
const OTHERS=[
  ['initialize',{body:JSON.stringify(initialize)}],['modern initialize',...modernCall('initialize',initialize.params)],['bare initialize',{body:call('initialize')}],
  ['ping',{body:call('ping')}],['modern ping',...modernCall('ping')],['server/discover',...modernCall('server/discover')],['legacy server/discover',{body:call('server/discover')}],
  ...['resources/list','resources/templates/list','prompts/list','prompts/get','logging/setLevel','completion/complete','tasks/list','unknown','tools/List','tools/list ','tools/list/','/tools/list','tools'].map(method=>[method,{body:call(method)}]),
  ['modern resources/list',...modernCall('resources/list')],
  ['resources/read',{body:call('resources/read',{uri:'ui://peakfade/level-chart'})}],['modern resources/read',...modernCall('resources/read',{uri:'ui://peakfade/level-chart'})],
  ...MCP_TOOLS.map(({name})=>['tools/call '+name,{body:call('tools/call',{name,arguments:{}})}]),
  ['tools/call naming tools/list',{body:call('tools/call',{name:'tools/list',arguments:{}})}],
  ['modern tools/call',...modernCall('tools/call',{name:'list_people',arguments:{}},'list_people')],
  ['tools/call under a tools/list header',{body:call('tools/call',{name:'list_people',arguments:{},_meta:meta()}),headers:modernHeaders}],
  ['notifications/initialized',{body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})}],
  ['tools/list notification',{body:JSON.stringify({jsonrpc:'2.0',method:'tools/list'})}],
  ['modern tools/list notification',{body:JSON.stringify({jsonrpc:'2.0',method:'tools/list',params:{_meta:meta()}}),headers:modernHeaders}],
  ['a JSON-RPC response',{body:JSON.stringify({jsonrpc:'2.0',id:1,result:{}})}],
  ['batch of one',{body:'['+LIST+']'}],['batch of two',{body:'['+LIST+','+call('tools/call',{name:'list_people'})+']'}],['empty batch',{body:'[]'}],
  ['malformed',{body:'{'}],['two messages',{body:LIST+LIST}],['trailing text',{body:LIST+'x'}],['empty body',{body:''}],['no body',{body:undefined}],['null',{body:'null'}],['string',{body:'"tools/list"'}],
  ['not UTF-8',{body:new Uint8Array([0x7b,0xff,0xfe,0x7d])}],
  ['no jsonrpc',{body:'{"id":1,"method":"tools/list"}'}],['jsonrpc 1.0',{body:listBody({jsonrpc:'1.0'})}],['extra member',{body:listBody({access_token:'x'})}],
  ...[['null',null],['fraction',1.5],['unsafe',2**53],['object',{}],['array',[1]],['true',true],['long','x'.repeat(129)]].map(([label,id])=>['id '+label,{body:listBody({id})}]),
  ['method is not text',{body:listBody({method:['tools/list']})}],['empty method',{body:listBody({method:''})}],
  ...[['null',null],['array',[]],['text','x'],['cursor',{cursor:'next'}],['null cursor',{cursor:null}],['name',{name:'list_people'}],['context',{context:'self'}],['null _meta',{_meta:null}],['array _meta',{_meta:[]}]].map(([label,params])=>['params '+label,{body:listBody({params})}]),
  ['modern cursor',{body:listBody({params:{cursor:'next',_meta:meta()}}),headers:modernHeaders}],
  ...['1999-01-01','2024-11-05',''].map(version=>['version header '+(version||'empty'),{body:LIST,headers:{'MCP-Protocol-Version':version}}]),
  ['modern header without meta',{body:LIST,headers:modernHeaders}],['modern meta without headers',{body:listBody({params:{_meta:meta()}})}],
  ['modern method header differs',{body:listBody({params:{_meta:meta()}}),headers:{...modernHeaders,'Mcp-Method':'tools/call'}}],
  ['modern name header',{body:listBody({params:{_meta:meta()}}),headers:{...modernHeaders,'Mcp-Name':'list_people'}}],
  ['modern without capabilities',{body:listBody({params:{_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28'}}}),headers:modernHeaders}],
  ['modern bad client information',{body:listBody({params:{_meta:{...meta(),'io.modelcontextprotocol/clientInfo':{name:1}}}}),headers:modernHeaders}],
  ['unsupported meta version',{body:listBody({params:{_meta:{...meta(),'io.modelcontextprotocol/protocolVersion':'2099-01-01'}}}),headers:{...modernHeaders,'MCP-Protocol-Version':'2099-01-01'}}],
  ...['text/plain','application/x-www-form-urlencoded','application/json-rpc','application/json; charset=utf-16','text/event-stream',''].map(type=>['content type '+(type||'empty'),{body:LIST,headers:{'Content-Type':type}}]),
  ['oversized',{body:LIST+' '.repeat(MCP_BODY_BYTES)}],['declared oversized',{body:LIST,headers:{'Content-Length':String(MCP_BODY_BYTES+1)}}],['bad length',{body:LIST,headers:{'Content-Length':'-1'}}],
  ...['GET','HEAD','DELETE','OPTIONS'].map(method=>[method,{method,body:undefined}]),...['PUT','PATCH','DELETE'].map(method=>[method+' with a tools/list body',{method,body:LIST}]),
];
test('every other anonymous request keeps its exact reply and is counted once',async t=>{
  const f=await mcpFixture(t);await f.connect();await f.key();const before=snapshot(f);
  for(const [label,options] of OTHERS){
    forget(f);const {result,queries}=await watched(f,()=>f.mcp(null,options));
    assert.deepEqual(whole(result),refused(),label);
    assert.deepEqual(counts(f),[1,1],label);assert.equal(queries.length,2,label);assert.ok(queries.every(sql=>sql.includes('INTO api_oauth_ingress(')),label);
  }
  assert.equal(snapshot(f),before);
});
test('a body is read up to the limit; a longer or failing one keeps the 401',async t=>{
  const f=await mcpFixture(t),app=createApp({now:f.now});
  assert.equal((await f.mcp(null,{body:LIST+' '.repeat(MCP_BODY_BYTES-LIST.length)})).status,200);
  const send=async(stream,headers={})=>reply(await app.fetch(new Request(ISSUER+'/mcp',{method:'POST',duplex:'half',headers:{'CF-Connecting-IP':'192.0.2.1','Content-Type':'application/json',...headers},body:stream}),f.env));
  let chunks=0;const endless=()=>new ReadableStream({pull(controller){chunks++;controller.enqueue(new Uint8Array(16384).fill(32));}},{highWaterMark:0});
  assert.deepEqual(whole(await send(endless())),refused());assert.ok(chunks>=11&&chunks<=13,String(chunks));
  assert.deepEqual(whole(await send(new ReadableStream({pull(controller){controller.error(new Error('Synthetic disconnect'));}},{highWaterMark:0}))),refused());
  // Refused before the body is touched: media type, conflicting header, credential, Origin and ingress.
  for(const [headers,status] of [[{'Content-Type':'text/plain'},401],[{Cookie:'a=b'},401],[{Authorization:'Bearer bad'},401],[{Origin:'https://chatgpt.com'},403]]){
    chunks=0;assert.equal((await send(endless(),headers)).status,status);assert.equal(chunks,0,JSON.stringify(headers));
  }
  f.db.sqlite.exec('UPDATE api_oauth_ingress SET count=61');chunks=0;assert.equal((await send(endless())).status,429);assert.equal(chunks,0);
});
test('an unusable credential on tools/list keeps its 401 invalid_token; a valid one is unchanged',async t=>{
  const f=await mcpFixture(t),c=await f.connect(),k=await f.key(),revoked=await f.key(),expired=await f.key(),gone=await f.connect();
  const modern={body:listBody({params:{_meta:meta()}}),headers:modernHeaders};
  f.db.sqlite.prepare('UPDATE api_grants SET revoked_at=? WHERE id=?').run(NOW,revoked.id);
  f.db.sqlite.prepare('UPDATE api_grants SET created_at=?,expires_at=? WHERE id=?').run(NOW-1000,NOW,expired.id);
  await f.send('/oauth/revoke',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:gone.refresh_token,client_id:'https://chatgpt.com/oauth/client.json'})});
  for(const credential of [revoked.key,expired.key,gone.access_token,'pfa_'+'0'.repeat(64),'pfk_'+'0'.repeat(32)+'_'+'A'.repeat(43),'pfa_bad','pfk_bad','pfr_'+'a'.repeat(64),'unknown',c.access_token+'x',k.key+', Bearer '+k.key])for(const options of [{body:LIST},modern]){
    // A well-formed OAuth token that is no longer live names invalid_credential in the body, invalid_token in the challenge.
    const known=refused(true);if(/^pfa_[a-f0-9]{64}$/.test(credential))known.text=known.text.replace('invalid_token','invalid_credential');
    forget(f);assert.deepEqual(whole(await f.mcp(credential,options)),known,credential.slice(0,8));assert.deepEqual(counts(f),[1,1]);
  }
  for(const Authorization of ['','Bearer','Bearer ','Basic abc','bearer '+c.access_token,'Digest x'])assert.deepEqual(whole(await f.mcp(null,{body:LIST,headers:{Authorization}})),refused(true),Authorization);
  forget(f);for(const credential of [c.access_token,k.key]){const r=await f.mcp(credential,{body:LIST});assert.equal(r.status,200);assert.equal(typeof r.body.result.usage.used,'number');assert.ok(r.headers.get('RateLimit'));}
  assert.deepEqual(counts(f),[],'a valid credential never spends ingress');
  f.set(NOW+900000);const late=await f.mcp(c.access_token,{body:LIST});assert.equal(late.status,401);assert.equal(late.headers.get('WWW-Authenticate'),refused(true).headers['www-authenticate']);
  // The client refreshes as before, and the new token lists its tools with the account's own usage.
  const next=await f.refresh(c.refresh_token);assert.equal(next.status,200,next.text);assert.equal((await f.mcp(next.body.access_token,{body:LIST})).body.result.usage.used,3);
});
test('conflicting headers, a foreign Origin, another host and a query are refused as before',async t=>{
  const f=await mcpFixture(t);
  for(const name of ['Cookie','X-API-Key','Proxy-Authorization','X-Peakfade-Context','Cf-Access-Jwt-Assertion','Cf-Access-Client-Id','Cf-Access-Client-Secret'])for(const value of ['x',''])
    assert.deepEqual(whole(await f.mcp(null,{body:LIST,headers:{[name]:value}})),refused(),name);
  forget(f);
  for(const Origin of ['null','https://app.peakfade.com','https://chatgpt.com','https://api.peakfade.com.evil.test','']){
    const r=await f.mcp(null,{body:LIST,headers:{Origin}});assert.deepEqual(whole(r),{status:403,headers:HEADERS,text:JSON.stringify({error:'invalid_origin',usage:USAGE})},Origin);
  }
  assert.equal((await f.mcp(null,{body:LIST,origin:'https://app.peakfade.com'})).status,404);assert.equal((await f.mcp(null,{body:LIST,headers:{Host:'app.peakfade.com'}})).status,404);
  assert.equal((await f.send('/mcp?x=1',{method:'POST',body:LIST,headers:{'Content-Type':'application/json'}})).status,400);
  assert.deepEqual(counts(f),[],'refused before ingress, as before');
});
test('anonymous tools/list touches only the ingress counter, once, and 429s over its limit',async t=>{
  const f=await mcpFixture(t);await f.connect();await f.key();forget(f);const before=snapshot(f);
  const slow={status:429,headers:{...HEADERS,'retry-after':'60'},text:JSON.stringify({error:'slow_down',usage:USAGE})};
  for(let i=1;i<=60;i++){
    const {result,queries}=await watched(f,()=>f.mcp(null,{body:LIST}));
    assert.equal(result.status,200);assert.deepEqual(counts(f),[i,i]);assert.equal(queries.length,2);assert.ok(queries.every(sql=>sql.includes('INTO api_oauth_ingress(')));
  }
  assert.deepEqual(whole(await f.mcp(null,{body:LIST})),slow);assert.deepEqual(whole(await f.mcp(null,{body:JSON.stringify(initialize)})),slow,'one budget for every anonymous message');
  f.set(NOW+60000);assert.equal((await f.mcp(null,{body:LIST})).status,200);f.set(NOW);
  forget(f);f.db.sqlite.prepare('INSERT INTO api_oauth_ingress(bucket,count,reset_at) VALUES(0,600,?)').run(NOW+60000);
  assert.deepEqual(whole(await f.mcp(null,{body:LIST})),slow,'600 a minute overall');
  forget(f);const unknown=await f.mcp(null,{body:LIST,headers:{'CF-Connecting-IP':''}});assert.equal(unknown.status,503);assert.equal(unknown.body.error,'temporarily_unavailable');
  assert.equal(snapshot(f),before);assert.equal(f.rows('api_usage_daily').length,0);assert.equal(f.rows('api_rate_accounts').length,0);
});
