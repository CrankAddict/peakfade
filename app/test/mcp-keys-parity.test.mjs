import test from 'node:test';
import assert from 'node:assert/strict';
import { mappedWrite,intent } from './mcp-fixtures.mjs';
import { WRITE_CASES,weight,dose } from './api-write-fixtures.mjs';
import { toolRequest } from '../server/mcp-tools.js';
import { allPages,mergePages } from './mcp-page-fixtures.mjs';
import { decodeCompact,assertRecord,assertInsightMapping,assertExportMapping } from './mcp-compact-fixtures.mjs';
import { bitsFor,keyPair,deterministic,keyContent,keyError,sameStoredRecords,receiptIdentity } from './mcp-key-fixtures.mjs';

for(const row of WRITE_CASES)for(let mask=0;mask<8;mask++)test(`key MCP/REST rights ${mask}: ${row.name}`,async t=>{
  const {f,g,key}=await keyPair(t,row.setup);
  for(const x of [f,g])x.db.sqlite.prepare('UPDATE api_grants SET can_read=?,can_write=?,can_delete=?').run(...Object.values(bitsFor(mask)).map(Number));
  const version=await f.version(key.key),id=intent(),[name,args]=mappedWrite(row,version,id);
  const mcp=await deterministic(()=>f.tool(key.key,name,args)),rest=await deterministic(()=>g.save(key.key,row.path,row.body,{method:row.method??'POST',id,token:version}),true);
  const allowed=!!(mask&(row.bit==='write'?2:4));assert.equal(rest.status,allowed?200:403,JSON.stringify(rest.body));
  if(!mask)assert.equal(mcp.status,403,mcp.text);
  else if(allowed){const data=keyContent(mcp);assert.equal(mcp.body.result.isError,false,mcp.text);assert.deepEqual(receiptIdentity(data),receiptIdentity(rest.body));}
  else{const data=keyError(mcp,'insufficient_permission');assert.equal(data.error.code,rest.body.error.code);assert.match(data.error.message,/key's permissions in Peakfade Settings/);assert.doesNotMatch(data.error.message,/reconnect/i);}
  sameStoredRecords(f,g);assert.equal(f.rows('api_health_audit').length>0,allowed);
});
const readCases=[['list_people',{}],['get_daily_insight',{context_days:31}],['get_period_insight',{from:'2026-11-01',to:'2026-11-16'}],['get_changes',{}],['get_waiting_doses',{}],['export_records',{format:'json'}]];
for(const [name,args] of readCases)for(let mask=0;mask<8;mask++)test(`key MCP/REST read ${mask}: ${name}`,async t=>{
  const {f,g,key}=await keyPair(t);
  for(const x of [f,g])x.db.sqlite.prepare('UPDATE api_grants SET can_read=?,can_write=?,can_delete=?').run(...Object.values(bitsFor(mask)).map(Number));
  const request=toolRequest(name,args),url=new URL(request.url),rest=await deterministic(()=>g.call(url.pathname+url.search,key.key)),allowed=name==='list_people'?mask>0:!!(mask&1);
  assert.equal(rest.status,allowed?200:403,JSON.stringify(rest.body));
  if(!mask)assert.equal((await f.tool(key.key,name,args)).status,403);
  else if(!allowed)keyError(await f.tool(key.key,name,args),'insufficient_permission');
  else{
    const pages=await deterministic(()=>allPages(f,key.key,name,args)),data=mergePages(name,pages),write=!!(mask&6);
    if(['get_daily_insight','get_period_insight'].includes(name))assertInsightMapping([rest.body],pages,{write});
    else if(name==='export_records')assertExportMapping([rest.body],pages,{write});
    else if(name==='get_changes')assert.deepEqual(decodeCompact(data).events,rest.body.events);
    else if(name==='get_waiting_doses')rest.body.data.forEach((row,i)=>assertRecord(row,data.data[i],{zone:rest.body.timezone,write}));
    else assert.deepEqual(data.data.contexts,rest.body.data.contexts);
    assert.equal((await f.tool(key.key,name,{...args,unknown:true})).body.error.code,-32602);
  }
  sameStoredRecords(f,g);
});
const metric={date:'2026-11-15',timezone:'Europe/Copenhagen',metrics:{sleep_hours:{value:7,unit:'h'},hrv:{value:42,unit:'ms',type:'SDNN'}}};
for(let mask=0;mask<8;mask++)test('key MCP/REST import rights '+mask,async t=>{
  const {f,g,key}=await keyPair(t);
  for(const x of [f,g])x.db.sqlite.prepare('UPDATE api_grants SET can_read=?,can_write=?,can_delete=?').run(...Object.values(bitsFor(mask)).map(Number));
  const id=intent(),mcp=await deterministic(()=>f.tool(key.key,'import_daily_metrics',{record:metric,idempotency_key:id})),rest=await deterministic(()=>g.save(key.key,'imports/daily',metric,{method:'PUT',id}),true);
  assert.equal(rest.status,mask&2?200:403);
  if(!mask)assert.equal(mcp.status,403);else if(mask&2)assert.deepEqual(receiptIdentity(keyContent(mcp)),receiptIdentity(rest.body));else keyError(mcp,rest.body.error.code);
  sameStoredRecords(f,g);
});
test('key MCP/REST accepted and rejected domain inputs preserve records and audit',async t=>{
  for(const record of [{...dose,site_id:'missing'},{...dose,timezone:'Invalid/Zone'},{...dose,medication_id:'unknown'}]){
    const {f,g,key}=await keyPair(t),id=intent(),mcp=await f.tool(key.key,'save_record',{type:'doses',action:'create',record,idempotency_key:id}),rest=await g.save(key.key,'records/doses',record,{id});
    assert.equal(rest.status,422);keyError(mcp,rest.body.error.code);sameStoredRecords(f,g);
  }
  for(const record of [{...weight,kg:'81'},{...weight,kg:19},{...weight,owner_id:'other'}]){
    const {f,g,key}=await keyPair(t),mcp=await f.tool(key.key,'save_record',{type:'weights',action:'create',record,idempotency_key:intent()}),rest=await g.save(key.key,'records/weights',record);
    assert.equal(mcp.body.error.code,-32602);assert.ok(rest.status>=400);sameStoredRecords(f,g);
  }
});
