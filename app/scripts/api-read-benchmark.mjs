// Offline synthetic fixture only. Node/SQLite CPU is not Workers/D1 CPU proof.
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { fixture,NOW } from '../test/api-read-fixtures.mjs';
import { feedBatch } from '../server/api-feed.js';
import { localDate,addDays } from '../public/lib/planner.js';
import { populateDense,sqliteCpuMeter } from './api-benchmark-support.mjs';

const f=fixture(),sql=f.db.sqlite,zone='Europe/Copenhagen',today=localDate(NOW,zone);
const populate=uid=>populateDense(sql,uid,NOW,zone);
populate('owner');const contexts=[];
for(let i=0;i<30;i++){
  const uid='person'+i;sql.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,uid+'@example.test');sql.prepare('INSERT INTO settings(user_id,timezone) VALUES(?,?)').run(uid,zone);
  populate(uid);contexts.push('coach:'+f.link(uid));
}
const owner=await f.key(),coach=await f.key('coach',{people:contexts});
const meter=sqliteCpuMeter(sql);
let counters={queries:0,batches:0,returned_rows:0},planQueries=new Map();
const prepare=f.db.prepare,batch=f.db.batch;
f.db.prepare=query=>{
  const statement=prepare(query);
  for(const method of ['first','all','run']){
    const original=statement[method];statement[method]=async()=>{
      counters.queries++;const value=await original();counters.returned_rows+=method==='first'?(value?1:0):value.results?.length??0;
      if(/^SELECT/.test(query)&&!planQueries.has(query))planQueries.set(query,{sql:query,args:[...statement.params]});return value;
    };
  }return statement;
};
f.db.batch=async statements=>{counters.batches++;return batch(statements);};
const bootstrap=await f.call('/v1/changes',coach.key),snapshot=await f.call('/v1/subjects/self/snapshot',owner.key);
if(snapshot.status!==200)throw Error(JSON.stringify(snapshot.body));
const cases=[
  ['R0 contexts','/v1/contexts',owner.key],['R1 snapshot','/v1/subjects/self/snapshot',owner.key],
  ['R2 period 31 days','/v1/subjects/self/period',owner.key],
  ['R2 period 366 days','/v1/subjects/self/period?from='+addDays(today,-365)+'&to='+today,owner.key],
  ['R3 unchanged','/v1/subjects/self/changes?cursor='+snapshot.body.changes_cursor,owner.key],
  ['R3a 30 unchanged','/v1/changes?cursor='+bootstrap.body.next_cursor,coach.key],
  ['R3a 30 bootstrap','/v1/changes',coach.key],
  ['R4 waiting doses','/v1/subjects/self/waiting-doses',owner.key],
  ['R5 weights','/v1/subjects/self/records/weights',owner.key],
  ['R6 JSON','/v1/subjects/self/exports/json',owner.key],['R6 CSV weights','/v1/subjects/self/exports/weights.csv',owner.key],
];
for(const kind of ['doses','side-effects','check-ins','supplies','sites','effects','medications','plans','occurrences','phase-texts','settings','reminders','metrics'])cases.push(['R5 '+kind,'/v1/subjects/self/records/'+kind,owner.key]);
for(const format of ['jabs.csv','side-effects.csv','feelings.csv','supplies.csv','appetite.csv','check-ins.csv','daily-metrics.csv'])cases.push(['R6 '+format,'/v1/subjects/self/exports/'+format,owner.key]);
const measurements=[],examples={};
async function measure(name,path,key){
  // Fixture-only reset between cases; requests still execute real admission.
  sql.prepare('UPDATE api_rate_accounts SET minute_count=0').run();
  const samples=[];
  for(let run=0;run<4;run++){
    counters={queries:0,batches:0,returned_rows:0};const before=sql.prepare('SELECT total_changes() n').get().n;meter.reset();const cpu=process.cpuUsage(),wall=performance.now();
    const r=await f.call(path,key),elapsed=performance.now()-wall,diff=process.cpuUsage(cpu),bytes=Buffer.byteLength(JSON.stringify(r.body));
    if(![200,503].includes(r.status))throw Error(name+': '+JSON.stringify(r.body));
    const sqlite=meter.read(),total=(diff.user+diff.system)/1000;
    const sample={status:r.status,error:r.body.error?.code??null,cpu_ms:total,worker_cpu_estimate_ms:Math.max(0,total-sqlite.sqlite_cpu_ms),...sqlite,wall_ms:elapsed,bytes,
      ...counters,logical_rows_written:sql.prepare('SELECT total_changes() n').get().n-before,complete:r.body.complete??null};
    if(run)samples.push(sample);examples[name]=r.body;
  }
  measurements.push({name,samples});
}
for(const row of cases)await measure(...row);
for(let i=0;i<30;i++)await feedBatch(f.db,'person'+i,[],{kind:'plans',at:NOW});
await measure('R3a 30 changed','/v1/changes?cursor='+bootstrap.body.next_cursor,coach.key);
sql.prepare("UPDATE plans SET start_date='2026-11-16',local_time='13:05' WHERE user_id='person0' AND id='p-semaglutide'").run();
const timed=await f.call('/v1/changes',coach.key);
f.set(NOW+300000);await measure('R3a one due of 30','/v1/changes?cursor='+timed.body.next_cursor,coach.key);
f.set(Date.parse('2026-11-16T23:00:00Z'));await measure('R3a 30 at midnight','/v1/changes?cursor='+timed.body.next_cursor,coach.key);
const query_plans=[...planQueries.values()].map(({sql:query,args})=>({sql:query,plan:sql.prepare('EXPLAIN QUERY PLAN '+query).all(...args).map(r=>r.detail)}));
const output={runtime:process.version,fixture:{people:31,days_per_person:730,weights_per_person:730,check_ins_per_person:730,doses_per_person:315,plans_per_person:3},
  note:'Node process CPU includes SQLite, crypto and serialization. Worker-side estimate subtracts timed native SQLite prepare/exec/get/all/run/columns CPU, including inseparable native row materialization; application result handling, fixture response decoding and instrumentation remain. This is not Cloudflare CPU telemetry. Returned rows are not D1 billed scanned rows. Index maintenance is excluded from logical rows written. Three measured repeats after one warmup; no network or live D1.',measurements,query_plans,examples};
if(!process.argv[2])throw Error('Supply an authorized evidence output path.');
writeFileSync(process.argv[2],JSON.stringify(output,null,2)+'\n');
for(const {name,samples} of measurements)console.log(name+': '+samples.map(s=>s.cpu_ms.toFixed(2)+' total / '+s.worker_cpu_estimate_ms.toFixed(2)+' JS estimate / '+s.status).join(', '));
f.db.close();
