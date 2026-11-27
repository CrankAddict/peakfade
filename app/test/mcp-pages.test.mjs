import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpFixture,NOW,intent } from './mcp-fixtures.mjs';
import { weight,WRITE_CASES } from './api-write-fixtures.mjs';
import { mappedWrite } from './mcp-fixtures.mjs';
import { populateDense } from '../scripts/api-benchmark-support.mjs';
import { seedDailyHistory } from './api-import-round2-fixtures.mjs';
import { MCP_TOOLS,MCP_VALIDATION_TOOLS,schemaAccepts,toolRequest } from '../server/mcp-tools.js';
import { allPages,mergePages,mergeValues } from './mcp-page-fixtures.mjs';
import { decodeCompact,assertRecord,assertInsightMapping,assertExportMapping } from './mcp-compact-fixtures.mjs';
const rights=['can_read','can_write','can_delete'];
// Compare business records including their IDs. Only opaque capability tokens,
// per-page markers and operational export usage metadata are excluded.
const normalize=value=>JSON.parse(JSON.stringify(value,(k,v)=>['answer_version','expected_version','completeness','day_complete','references_scope','exported_at','api_access'].includes(k)?undefined:v));
async function restPages(f,key,name,args){
  const pages=[];let cursor=args.cursor;
  do{
    const url=new URL(toolRequest(name,{...args,...(cursor?{cursor}:{})}).url),r=await f.call(url.pathname+url.search,key);
    assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.partial_page,undefined);
    pages.push(r.body);cursor=name==='get_changes'?!r.body.has_more?null:r.body.next_cursor:r.body.next_cursor;
    assert.ok(pages.length<100);
  }while(cursor);
  return pages;
}
const cases=[['list_people',{}],['get_daily_insight',{context_days:31}],['get_period_insight',{from:'2026-10-01',to:'2026-10-31'}],['get_waiting_doses',{}],
  ...['json','jabs.csv','weights.csv','side-effects.csv','feelings.csv','supplies.csv','appetite.csv','check-ins.csv','daily-metrics.csv'].map(format=>['export_records',{format}])];
for(const [name,args] of cases)test('MCP dense budget and complete REST record parity '+name+' '+JSON.stringify(args),async t=>{
  const f=await mcpFixture(t);populateDense(f.db.sqlite,'owner',NOW);seedDailyHistory(f.db,{days:365});
  const c=await f.connect({bits:rights}),k=await f.key('owner',{can_write:true,can_delete:true});let maximum=0,calls=0;
  const pages=await allPages(f,c.access_token,name,args,{onPage:r=>{
    maximum=Math.max(maximum,Buffer.byteLength(r.text));calls++;
    assert.equal(r.body.result.structuredContent.oversized_items,undefined);
    // Simulate normal paced clients without changing the real quota gate.
    if(calls%70===0)f.set(f.now()+60000);
  }});
  const rest=await restPages(f,k.key,name,args);
  if(name==='export_records'){
    if(args.format==='json')assertExportMapping(rest,pages);
    else{
      const join=values=>values.map((p,i)=>i?p.data.content.slice(p.data.content.indexOf('\r\n')+2):p.data.content).join('');
      assert.equal(join(pages),join(rest));
    }
  }else{
    const actual=mergePages(name,pages),expected=mergePages(name,rest);
    if(['get_daily_insight','get_period_insight'].includes(name))assertInsightMapping(rest,pages);
    else if(name==='get_waiting_doses'){for(const row of expected.data)assertRecord(row,actual.data.find(x=>x.id===row.id),{zone:rest[0].timezone});assert.deepEqual(actual.sites,expected.sites);}
    else assert.deepEqual(normalize(actual.data),normalize(expected.data));
  }
  assert.ok(pages.length>=1);
  t.diagnostic(JSON.stringify({name,args,calls,rest_calls:rest.length,maximum_response_bytes:maximum}));
});
for(const varied of [false,true])test('MCP dense changed feed pages match REST events and show immediate continuation; varied times '+varied,async t=>{
  const f=await mcpFixture(t),c=await f.connect(),k=await f.key();
  const start=(await allPages(f,c.access_token,'get_changes',{}))[0],restStart=(await restPages(f,k.key,'get_changes',{}))[0];
  const insert=f.db.sqlite.prepare("INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility) VALUES('owner',?,?,'invalidate','weights','[\"weights\"]','shared')");
  for(let i=0;i<1775;i++)insert.run('retained-'+i,NOW-(varied?i*1000:0));
  f.db.sqlite.exec("UPDATE api_subject_state SET position=(SELECT MAX(seq) FROM api_changes WHERE user_id='owner'),revision=revision+1 WHERE user_id='owner'");
  let max=0;const pages=await allPages(f,c.access_token,'get_changes',{cursor:start.next_cursor},{onPage:r=>max=Math.max(max,Buffer.byteLength(r.text))});
  const rest=await restPages(f,k.key,'get_changes',{cursor:restStart.next_cursor});
  const events=pages=>pages.flatMap(p=>decodeCompact(p).events).map(({sequence,...event})=>event);
  assert.equal(events(pages).length,1775);assert.deepEqual(events(pages),events(rest));assert.ok(pages.length<=5);
  assert.equal(pages.at(-1).partial_page,false);t.diagnostic(JSON.stringify({name:'get_changes',calls:pages.length,rest_calls:rest.length,maximum_response_bytes:max}));
});
test('MCP oversized indivisible record is returned and cursor still makes progress',async t=>{
  const f=await mcpFixture(t),c=await f.connect();
  const note='Oversized historic data '+ 'x'.repeat(60000);
  f.db.sqlite.prepare("UPDATE weights SET notes=? WHERE id='weight'").run(note);
  for(const [name,args] of [['get_daily_insight',{context_days:1}],['export_records',{format:'json'}]]){
    const pages=await allPages(f,c.access_token,name,args);
    const flagged=pages.filter(p=>p.oversized_items?.length);assert.ok(flagged.length,name);
    assert.ok(JSON.stringify(flagged).includes(note));assert.ok(flagged.some(p=>p.oversized_items.some(x=>x.bytes>50000)));
  }
});
test('MCP waiting and manifest continuations preserve all items and bind current authority',async t=>{
  const f=await mcpFixture(t),people=[];
  for(let i=0;i<60;i++){
    const uid='person-'+i;f.db.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,uid+'@example.test');
    f.db.sqlite.prepare("INSERT INTO settings(user_id,timezone) VALUES(?,'UTC')").run(uid);people.push('coach:'+f.link(uid));
  }
  const c=await f.connect({uid:'coach',bits:rights,people}),k=await f.key('coach',{can_write:true,can_delete:true,people});
  const pages=await allPages(f,c.access_token,'list_people',{}),rest=await restPages(f,k.key,'list_people',{});
  assert.ok(pages.length>1);assert.deepEqual(normalize(mergePages('list_people',pages).data),normalize(rest[0].data));
  f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0 WHERE link_id=?').run(people[0].slice(6));
  const stale=await f.tool(c.access_token,'list_people',{cursor:pages[0].next_cursor});assert.equal(stale.body.result.structuredContent.error.code,'context_set_changed');
  const owner=await f.connect({bits:rights}),key=await f.key('owner',{can_write:true,can_delete:true});
  for(let i=0;i<300;i++)f.db.sqlite.prepare("INSERT INTO sites(user_id,id,name,position) VALUES('owner',?,?,?)").run('site-'+i,'Saved site '+i+'x'.repeat(60),i);
  const waiting=await allPages(f,owner.access_token,'get_waiting_doses',{}),waitingRest=await restPages(f,key.key,'get_waiting_doses',{});
  for(const row of waitingRest[0].data)assertRecord(row,mergePages('get_waiting_doses',waiting).data.find(x=>x.id===row.id),{zone:waitingRest[0].timezone});
  assert.deepEqual(mergePages('get_waiting_doses',waiting).sites,waitingRest[0].sites);
});
test('MCP section cursors cross the REST query row window without dropping records',async t=>{
  const f=await mcpFixture(t),c=await f.connect({bits:rights}),key=await f.key();
  const insert=f.db.sqlite.prepare("INSERT INTO weights(user_id,id,occurred_at,kg) VALUES('owner',?,'2026-11-16T08:00:00.000Z',81)");
  for(let i=0;i<2005;i++)insert.run('extra-'+String(i).padStart(4,'0'));
  const args={from:'2026-11-16',to:'2026-11-16'},pages=await allPages(f,c.access_token,'get_period_insight',args),rest=await restPages(f,key.key,'get_period_insight',args);
  const rows=pages=>pages.flatMap(p=>decodeCompact(p).data.days.flatMap(d=>[...(d.weights??[]),...(d.metrics?.weight?[d.metrics.weight]:[])]));assert.equal(new Set(rows(pages).map(r=>r.id)).size,2006);assertInsightMapping(rest,pages);
  assert.ok(pages.some(p=>p.oversized_items?.some(item=>item.section==='days')),'one day with 2,006 weights is indivisible');
});
test('MCP advertised schemas are compact inline structures; server scalar bounds remain authoritative',async t=>{
  const f=await mcpFixture(t),c=await f.connect({bits:rights}),list=await f.rpc(c.access_token,'tools/list',{}, {modern:true});
  assert.ok(Buffer.byteLength(list.text)<=25000,'tools/list bytes '+Buffer.byteLength(list.text));assert.ok(!list.text.includes('"$ref"'));
  const advertised=MCP_TOOLS.find(t=>t.name==='save_record').inputSchema,full=MCP_VALIDATION_TOOLS.find(t=>t.name==='save_record').inputSchema;
  for(const row of WRITE_CASES){const [name,args]=mappedWrite(row,'version',intent());assert.equal(schemaAccepts(MCP_TOOLS.find(t=>t.name===name).inputSchema,args),schemaAccepts(MCP_VALIDATION_TOOLS.find(t=>t.name===name).inputSchema,args),row.name);}
  const valid={type:'weights',action:'create',record:weight,idempotency_key:intent()};
  for(const bad of [{...valid,id:'not-allowed'},{...valid,action:'update'},{...valid,action:'update',id:'weight',expected_version:'version',record:{records:[weight]}},{...valid,record:{...weight,foreign:true}},{...valid,record:{date:weight.date}},{...valid,record:{...weight,kg:'81'}}]){
    assert.equal(schemaAccepts(advertised,bad),false,JSON.stringify(bad));assert.equal(schemaAccepts(full,bad),false);
  }
  const scalar={...valid,record:{...weight,kg:19}};assert.equal(schemaAccepts(advertised,scalar),true);assert.equal(schemaAccepts(full,scalar),false);
  assert.equal((await f.tool(c.access_token,'save_record',scalar)).body.error.code,-32602);
  assert.equal((await f.tool(c.access_token,'save_record',valid)).body.result.isError,false);
  t.diagnostic('tools/list response bytes '+Buffer.byteLength(list.text));
});
