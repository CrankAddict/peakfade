// C/D offline method: process CPU less timed native SQLite calls.
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { mcpFixture,intent,NOW } from '../test/mcp-fixtures.mjs';
import { weight } from '../test/api-write-fixtures.mjs';
import { seedDailyHistory } from '../test/api-import-round2-fixtures.mjs';
import { populateDense,sqliteCpuMeter } from './api-benchmark-support.mjs';
import { MCP_RESULT_BYTES } from '../server/mcp.js';
const output=process.argv[2];if(!output)throw Error('Supply an authorized evidence output path.');
const fullRead=(name,args)=>async(f,c)=>async()=>{
  let result,cursor,call_count=0,max_response_bytes=0,total_response_bytes=0;
  do{
    result=await f.tool(c,name,{...args,...(cursor?{cursor}:{})},{modern:true});
    assert.equal(result.status,200);assert.equal(result.body.result.isError,false);
    const bytes=Buffer.byteLength(result.text);assert.ok(bytes<=MCP_RESULT_BYTES);
    call_count++;max_response_bytes=Math.max(max_response_bytes,bytes);total_response_bytes+=bytes;
    cursor=result.body.result.structuredContent.next_cursor;
    if(call_count%70===0)f.set(f.now()+60000);
  }while(cursor);
  return {...result,call_count,max_response_bytes,total_response_bytes};
};
const cases=[
  ['initialize',async(f,c)=>()=>f.rpc(c,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Offline measurement',version:'1'}})],
  ['server/discover',async(f,c)=>()=>f.rpc(c,'server/discover',{}, {modern:true})],
  ['tools/list',async(f,c)=>()=>f.rpc(c,'tools/list',{}, {modern:true})],
  ...[['list_people',{}],['get_daily_insight',{context_days:31}],['get_period_insight',{from:'2024-11-17',to:'2026-11-16'}],['get_changes',{}],['get_waiting_doses',{}],['export_records',{format:'json'}]].map(([name,args])=>[name,async(f,c)=>()=>f.tool(c,name,args,{modern:true})]),
  ['answer_waiting_dose',async(f,c)=>{const expected_version=await f.mcpVersion(c);return ()=>f.tool(c,'answer_waiting_dose',{id:'plan:2026-11-16',answer:{answer:'not_taken'},idempotency_key:intent(),expected_version},{modern:true});}],
  ['save_record (100 entries)',async(f,c)=>()=>f.tool(c,'save_record',{type:'weights',action:'create',record:{records:Array.from({length:100},()=>weight)},idempotency_key:intent()},{modern:true})],
  ['import_daily_metrics (90 days)',async(f,c)=>()=>f.tool(c,'import_daily_metrics',{record:{days:Array.from({length:90},(_,i)=>({date:new Date(NOW-i*86400000).toISOString().slice(0,10),timezone:'Europe/Copenhagen',metrics:{weight:{value:81,unit:'kg'},sleep_hours:{value:7.25,unit:'h'},hrv:{value:42,unit:'ms',type:'SDNN'},resting_hr:{value:58,unit:'bpm'}}}))}},{modern:true})],
  ['delete_item',async(f,c)=>{const expected_version=await f.mcpVersion(c);return ()=>f.tool(c,'delete_item',{type:'record',kind:'weights',id:'weight',idempotency_key:intent(),expected_version},{modern:true});}],
  ['429 tools/call',async(f,c)=>{await f.rpc(c,'tools/list');f.db.sqlite.exec('UPDATE api_rate_accounts SET minute_count=100');return ()=>f.tool(c,'get_daily_insight',{}, {modern:true});},429],
  ['get_daily_insight full 31 days',fullRead('get_daily_insight',{context_days:31})],
  ['get_period_insight full dense month',fullRead('get_period_insight',{from:'2026-10-01',to:'2026-10-31'})],
  ['export_records full JSON export',fullRead('export_records',{format:'json'})],
];
const measurements=[];
for(const [name,setup,status=200] of cases){const samples=[];let warmup;
  for(let run=0;run<4;run++){
    const f=await mcpFixture(),sql=f.db.sqlite;populateDense(sql,'owner',NOW);seedDailyHistory(f.db,{days:365});
    const insert=sql.prepare("INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility) VALUES('owner',?,?,'invalidate','weights','[\"weights\"]','shared')");for(let i=0;i<1775;i++)insert.run('retained-'+i,NOW-i*1000);
    const c=await f.connect({bits:['can_read','can_write','can_delete']}),execute=await setup(f,c.access_token);
    let queries=0,batches=0,batch_statements=0,returned_rows=0;const prepare=f.db.prepare,batch=f.db.batch;
    f.db.prepare=query=>{const s=prepare(query);for(const method of ['first','all','run']){const original=s[method];s[method]=async()=>{queries++;const result=await original();returned_rows+=method==='first'?(result?1:0):result.results?.length??0;return result;};}return s;};
    f.db.batch=async statements=>{batches++;batch_statements+=statements.length;return batch(statements);};
    const before=sql.prepare('SELECT total_changes() n').get().n,meter=sqliteCpuMeter(sql),cpu=process.cpuUsage(),wall=performance.now();
    const result=await execute(),delta=process.cpuUsage(cpu),sqlite=meter.read(),total=(delta.user+delta.system)/1000;
    assert.equal(result.status,status,name+': '+JSON.stringify(result.body));if(status===200){assert.ok(!result.body.error,name+': '+JSON.stringify(result.body));assert.ok(!result.body.result?.isError,name+': '+JSON.stringify(result.body));}
    const sample={status:result.status,cpu_ms:total,worker_cpu_estimate_ms:Math.max(0,total-sqlite.sqlite_cpu_ms),...sqlite,wall_ms:performance.now()-wall,queries,batches,batch_statements,binding_calls:batches+queries-batch_statements,returned_rows,logical_rows_written:sql.prepare('SELECT total_changes() n').get().n-before,bytes:Buffer.byteLength(JSON.stringify(result.body)),call_count:result.call_count??1,max_response_bytes:result.max_response_bytes??Buffer.byteLength(result.text),total_response_bytes:result.total_response_bytes??Buffer.byteLength(result.text)};
    if(run)samples.push(sample);else warmup=sample;f.db.close();
  }
  measurements.push({name,warmup,samples});console.log(name+': '+samples.map(s=>s.worker_cpu_estimate_ms.toFixed(2)).join(', ')+' estimated Worker ms');
}
writeFileSync(output,JSON.stringify({runtime:process.version,fixture:{dense_days:730,manual_weights:731,check_ins:731,doses:316,plans:4,retained_feed:1775,imported_days:365,metrics_per_day:5,retained_metric_audit:1825},note:'One warmup and three fresh-fixture samples. C/D generators unchanged. Process CPU minus native SQLite including inseparable native row materialization; includes JS D1 shim, JSON and crypto. Not live Worker CPU, network latency, scanned or billed D1 rows. Modern tool calls; largest first pages and bounded write batches. No 10 ms assertion: report overruns.',measurements},null,2)+'\n');
