import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpFixture,intent,NOW } from './mcp-fixtures.mjs';
import { weight,checkIn,planned,dose } from './api-write-fixtures.mjs';
import { handleMcp } from '../server/mcp.js';
import { admitMcpRequest,resolveMcpAuthority } from '../server/oauth.js';
import { mutateRecord } from '../server/worker.js';
import { usageBody } from '../server/api-usage.js';
const all=['can_read','can_write','can_delete'];
const success=r=>{assert.equal(r.status,200,r.text);assert.equal(r.body.result?.isError,false,r.text);return r.body.result.structuredContent;};
test('MCP committed Settings timezone and format determine the usage line and replay',async t=>{
  const f=await mcpFixture(t),c=await f.connect({bits:all}),args={type:'settings',record:{timezone:'America/New_York',time_format:'12'},idempotency_key:intent(),expected_version:await f.mcpVersion(c.access_token)};
  const r=await f.tool(c.access_token,'save_record',args),data=success(r);assert.equal(data.usage.timezone,'America/New_York');assert.match(r.body.result.content[0].text,/12:00 am America\/New_York/);assert.equal(data.usage.used,1);
  const replay=await f.tool(c.access_token,'save_record',args);success(replay);assert.equal(replay.body.result.structuredContent.replayed,true);assert.equal(f.rows('api_health_audit').length,1);
});
test('MCP 100-entry batches, 90-day import and late invalid input are atomic',async t=>{
  for(const [type,record] of [['weights',weight],['doses',dose],['check-ins',checkIn]]){
    const f=await mcpFixture(t),c=await f.connect({bits:all}),args={type,action:'create',record:{records:Array.from({length:100},()=>record)},idempotency_key:intent()};
    assert.equal(success(await f.tool(c.access_token,'save_record',args)).entities.length,100);
    const before=f.rows('api_health_audit').length;
    assert.equal((await f.tool(c.access_token,'save_record',{...args,record:{records:[...args.record.records,record]}})).body.error.code,-32602);assert.equal(f.rows('api_health_audit').length,before);
  }
  const f=await mcpFixture(t),c=await f.connect({bits:all}),days=Array.from({length:90},(_,i)=>({date:new Date(NOW-i*86400000).toISOString().slice(0,10),timezone:'UTC',metrics:{sleep_hours:{value:7,unit:'h'}}}));
  const bad=structuredClone(days);bad.at(-1).metrics.sleep_hours.value=25;const rejected=await f.tool(c.access_token,'import_daily_metrics',{record:{days:bad}});assert.equal(rejected.body.result.isError,true);assert.equal(f.rows('daily_metric_values').length,0);
  success(await f.tool(c.access_token,'import_daily_metrics',{record:{days}}));assert.equal(f.rows('daily_metric_values').length,90);
  assert.equal((await f.tool(c.access_token,'import_daily_metrics',{record:{days:[...days,days[0]]}})).body.error.code,-32602);
});
test('MCP valid plan replacement can omit from_date and empty optional values match REST',async t=>{
  const f=await mcpFixture(t),c=await f.connect({bits:all});
  success(await f.tool(c.access_token,'save_record',{type:'plans',action:'update',id:'plan',record:{plan:{...planned,end_date:'',weekdays:null,dates:null,steps:null}},idempotency_key:intent(),expected_version:await f.mcpVersion(c.access_token)}));
});
for(const [column,count,label] of [['minute_count',100,'Minute'],['hour_count',1000,'Hourly'],['day_count',2000,'Daily']])test('MCP '+label+' pause survives a malformed body and a get_changes call',async t=>{
  const f=await mcpFixture(t),c=await f.connect();await f.rpc(c.access_token,'tools/list');f.db.sqlite.exec('UPDATE api_rate_accounts SET '+column+'='+count);
  const r=await f.tool(c.access_token,'get_changes',{});assert.equal(r.status,429);assert.equal(r.body.result.isError,true);assert.match(r.body.result.content[0].text,new RegExp(label+' limit'));assert.ok(r.body.result.structuredContent.suggested_check_after_seconds>=Math.max(300,+r.headers.get('Retry-After')));assert.ok(+r.headers.get('Retry-After')>0);
  const bad=await f.mcp(c.access_token,{body:'['});assert.equal(bad.status,429);assert.equal(bad.body.id,null);assert.match(bad.body.error.message,/API and AI usage today:/);assert.equal(f.rows('api_usage_daily')[0].admitted,1);
});
test('MCP unavailable counter display remains explicit inside a tool result',async t=>{
  const f=await mcpFixture(t),c=await f.connect(),request=new Request('https://api.peakfade.com/mcp',{method:'POST',headers:{Authorization:'Bearer '+c.access_token,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_people',arguments:{}}})});
  const admission=await admitMcpRequest({db:f.db,request,now:f.now});admission.body.usage=usageBody(null);
  const response=await handleMcp({request,env:f.env,db:f.db,admission,at:NOW,mutate:mutateRecord,resolveAuthority:resolveMcpAuthority}),body=await response.json();
  assert.equal(body.result.structuredContent.usage.status,'unavailable');assert.match(body.result.content[0].text,/remaining allowance and reset time are unavailable/);assert.equal(body.result.content[0].text.split('API and AI usage today:').length,2);
});
for(const modern of [false,true])test('MCP actual admission storage failure has an unavailable usage result '+modern,async t=>{
  const f=await mcpFixture(t),c=await f.connect(),batch=f.db.batch;
  f.db.batch=async statements=>{if(statements.some(s=>s.sql.includes('UPDATE api_rate_accounts SET')))throw Error('Synthetic storage unavailable');return batch(statements);};
  const r=await f.tool(c.access_token,'list_people',{}, {modern});assert.equal(r.status,503,r.text);assert.equal(r.body.result.isError,true);
  assert.equal(r.body.result.structuredContent.usage.status,'unavailable');assert.equal(r.body.result.content[0].text.split('API and AI usage today:').length,2);assert.match(r.body.result.content[0].text,/remaining allowance and reset time are unavailable/);
  assert.equal(r.headers.get('Retry-After'),null);assert.equal(f.rows('api_usage_daily').length,0);assert.equal(f.rows('api_health_audit').length,0);
  const protocol=await f.rpc(c.access_token,'tools/list',{}, {modern});assert.equal(protocol.status,503);assert.equal(protocol.body.error.code,-32603);assert.match(protocol.body.error.message,/usage today: unavailable/);
});
for(const changed of ['right','selection','coach'])test('MCP final data batch blocks changed '+changed,async t=>{
  const f=await mcpFixture(t),link=f.link(),context=changed==='coach'?'coach:'+link:'self',c=await f.connect({uid:changed==='coach'?'coach':'owner',bits:all,people:changed==='coach'?['self',context]:['self']}),batch=f.db.batch;
  f.db.batch=async statements=>{if(statements.some(s=>s.sql.startsWith('INSERT INTO api_write_receipts'))){
    if(changed==='right')f.db.sqlite.exec('UPDATE api_grants SET can_write=0');
    if(changed==='selection')f.db.sqlite.exec("DELETE FROM api_oauth_people WHERE context='self'");
    if(changed==='coach')f.db.sqlite.exec('UPDATE coach_api_permissions SET allow_api=0');
  }return batch(statements);};
  const r=await f.tool(c.access_token,'save_record',{context,type:changed==='coach'?'plans':'weights',action:'create',record:changed==='coach'?planned:weight,idempotency_key:intent()});
  assert.equal(r.body.result.isError,true,r.text);assert.equal(f.rows('api_health_audit').length,0);assert.equal(f.rows('weights').length,1);assert.equal(f.rows('plans').length,1);
});
test('MCP read batch rechecks revocation after operation authorization',async t=>{
  const f=await mcpFixture(t),c=await f.connect(),batch=f.db.batch;
  f.db.batch=async statements=>{if(statements.some(s=>s.sql.includes('FROM weights')&&s.sql.includes('api_sort_time')))f.db.sqlite.exec('UPDATE api_grants SET revoked_at='+NOW);return batch(statements);};
  const r=await f.tool(c.access_token,'get_daily_insight',{});assert.equal(r.body.result.isError,true,r.text);assert.doesNotMatch(r.text,/OLD_WEIGHT|PRIVATE_/);
});
