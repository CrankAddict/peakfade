// Offline Node/SQLite estimates only; no Cloudflare telemetry or real data.
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { writeFixture,WRITE_CASES,weight,dose,checkIn,NOW } from '../test/api-write-fixtures.mjs';
import { populateDense,sqliteCpuMeter } from './api-benchmark-support.mjs';
const output=process.argv[2];if(!output)throw Error('Supply an authorized evidence output path.');
const measurements=[];
const cases=[...WRITE_CASES,...[['weights',weight],['doses',dose],['side-effects',{occurred_at:dose.occurred_at,effect_id:'effect',severity:2}],['check-ins',checkIn]].map(([kind,record])=>({name:'W1 100-record '+kind+' batch',path:'records/'+kind,body:{records:Array.from({length:100},()=>({...record}))}}))];
for(const row of cases){
  const samples=[];let example,warmup;
  // The dense fixture has two active semaglutide plans. Select explicitly,
  // just as the shared app validator requires for this combined operation.
  const body=row.name==='W4 log and plan'?{...row.body,replace_plan_id:'plan'}:row.body;
  for(let run=0;run<4;run++){
    const f=writeFixture();populateDense(f.db.sqlite,'owner',NOW);row.setup?.(f);
    const k=await f.key('owner',{can_write:true,can_delete:true}),token=await f.version(k.key),sql=f.db.sqlite;
    const insert=sql.prepare("INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility) VALUES('owner',?,?,'invalidate','weights','[\"weights\"]','shared')");
    for(let i=0;i<1775;i++)insert.run('fixture-'+i,NOW-i*1000);
    let queries=0,batches=0,batch_statements=0,returned_rows=0;
    const prepare=f.db.prepare,batch=f.db.batch;
    f.db.prepare=query=>{const s=prepare(query);for(const method of ['first','all','run']){const original=s[method];s[method]=async()=>{queries++;const r=await original();returned_rows+=method==='first'?(r?1:0):r.results?.length??0;return r;};}return s;};
    f.db.batch=async statements=>{batches++;batch_statements+=statements.length;return batch(statements);};
    const before=sql.prepare('SELECT total_changes() n').get().n,meter=sqliteCpuMeter(sql),cpu=process.cpuUsage(),wall=performance.now();
    const r=await f.save(k.key,row.path,body,{method:row.method??'POST',token});
    const delta=process.cpuUsage(cpu),sqlite=meter.read(),total=(delta.user+delta.system)/1000;
    assert.equal(r.status,200,row.name+': '+JSON.stringify(r.body)+' '+f.db.lastError);
    const sample={status:r.status,cpu_ms:total,worker_cpu_estimate_ms:Math.max(0,total-sqlite.sqlite_cpu_ms),...sqlite,wall_ms:performance.now()-wall,
      queries,batches,batch_statements,binding_calls:batches+queries-batch_statements,returned_rows,logical_rows_written:sql.prepare('SELECT total_changes() n').get().n-before,bytes:Buffer.byteLength(JSON.stringify(r.body))};
    if(run)samples.push(sample);else warmup=sample;example={request:{method:row.method??'POST',path:'/v1/subjects/self/'+row.path,body},response:r.body};f.db.close();
  }
  measurements.push({name:row.name,warmup,samples,example});
  console.log(row.name+': '+samples.map(s=>s.cpu_ms.toFixed(2)+' total / '+s.worker_cpu_estimate_ms.toFixed(2)+' SQLite-excluded').join(', '));
}
writeFileSync(output,JSON.stringify({runtime:process.version,fixture:{dense_days:730,weights:731,check_ins:731,doses:316,plans:4,retained_feed:1775},
  note:'One warmup plus three fresh-fixture samples per route. Total process CPU minus timed native SQLite prepare/exec/get/all/run/columns is an estimate, including instrumentation and fixture response decoding and excluding native row materialization. Not live Worker CPU or D1 billed row cost. Statements differ from batch/network calls; logical changes exclude index maintenance.',measurements},null,2)+'\n');
