// Same C/D process-CPU minus native-SQLite method as mcp-benchmark.mjs.
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { mcpFixture,intent,NOW } from '../test/mcp-fixtures.mjs';
import { weight } from '../test/api-write-fixtures.mjs';
import { seedDailyHistory } from '../test/api-import-round2-fixtures.mjs';
import { populateDense,sqliteCpuMeter } from './api-benchmark-support.mjs';
const output=process.argv[2];if(!output)throw Error('Supply an authorized evidence output path.');
const cases=[
  ['initialize',(f,c)=>f.rpc(c,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Offline measurement',version:'1'}})],
  ['tools/list',(f,c)=>f.rpc(c,'tools/list',{}, {modern:true})],
  ['get_daily_insight',(f,c)=>f.tool(c,'get_daily_insight',{}, {modern:true})],
  ['save_record (one weight)',(f,c)=>f.tool(c,'save_record',{type:'weights',action:'create',record:weight,idempotency_key:intent()},{modern:true})],
];
const measurements=[];
for(const [name,execute] of cases)for(const kind of ['key','oauth']){
  const samples=[];
  for(let run=0;run<4;run++){
    const f=await mcpFixture(),sql=f.db.sqlite;populateDense(sql,'owner',NOW);seedDailyHistory(f.db,{days:365});
    const insert=sql.prepare("INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility) VALUES('owner',?,?,'invalidate','weights','[\"weights\"]','shared')");
    for(let i=0;i<1775;i++)insert.run('retained-'+i,NOW-i*1000);
    const c=kind==='key'?(await f.key('owner',{can_read:true,can_write:true,can_delete:true})).key:(await f.connect({bits:['can_read','can_write','can_delete']})).access_token;
    let queries=0,batches=0,batch_statements=0,returned_rows=0;const prepare=f.db.prepare,batch=f.db.batch;
    f.db.prepare=query=>{const s=prepare(query);for(const method of ['first','all','run']){const original=s[method];s[method]=async()=>{queries++;const result=await original();returned_rows+=method==='first'?(result?1:0):result.results?.length??0;return result;};}return s;};
    f.db.batch=async statements=>{batches++;batch_statements+=statements.length;return batch(statements);};
    const before=sql.prepare('SELECT total_changes() n').get().n,meter=sqliteCpuMeter(sql),cpu=process.cpuUsage(),wall=performance.now();
    const result=await execute(f,c),delta=process.cpuUsage(cpu),sqlite=meter.read(),total=(delta.user+delta.system)/1000;
    assert.equal(result.status,200);assert.ok(!result.body.error);assert.ok(!result.body.result?.isError);assert.equal(result.body.usage.used,1);
    const sample={warmup:run===0,cpu_ms:total,worker_cpu_estimate_ms:Math.max(0,total-sqlite.sqlite_cpu_ms),...sqlite,wall_ms:performance.now()-wall,queries,batches,batch_statements,binding_calls:batches+queries-batch_statements,returned_rows,logical_rows_written:sql.prepare('SELECT total_changes() n').get().n-before,bytes:Buffer.byteLength(result.text)};
    samples.push(sample);f.db.close();
  }
  measurements.push({name,kind,samples});console.log(name+' '+kind+': '+samples.slice(1).map(s=>s.worker_cpu_estimate_ms.toFixed(2)).join(', ')+' estimated Worker ms');
}
writeFileSync(output,JSON.stringify({runtime:process.version,fixture:{dense_days:730,manual_weights:731,check_ins:731,doses:316,plans:4,retained_feed:1775,imported_days:365,metrics_per_day:5,retained_metric_audit:1825},note:'One warmup and three fresh-fixture samples per credential and route. Process CPU minus timed native SQLite including inseparable row materialization. Local estimates, not Worker telemetry, network latency or scanned/billed D1 rows.',measurements},null,2)+'\n');
