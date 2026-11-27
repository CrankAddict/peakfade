// Offline synthetic measurements, using C's native-SQLite CPU subtraction.
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { writeFixture,NOW } from '../test/api-write-fixtures.mjs';
import { populateDense,sqliteCpuMeter } from './api-benchmark-support.mjs';
import { IMPORT_DAYS } from '../server/daily-metrics.js';
import { createApp } from '../server/worker.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { renderWeight,renderHomeWeight,renderWeightChart } from '../public/lib/logs-ui.js';
const output=process.argv[2];if(!output)throw Error('Supply the job-local evidence path.');
const day=(date='2026-11-15')=>({date,timezone:'Europe/Copenhagen',metrics:{weight:{value:81,unit:'kg'},sleep_hours:{value:7.5,unit:'h'},hrv:{value:42,unit:'ms',type:'SDNN'},resting_hr:{value:58,unit:'bpm'}}});
function populateImports(sql,uid,now,{weightOnly=false}={}){
  sql.prepare("INSERT INTO metric_sources(user_id,id,kind,label,hrv_type,created_at) VALUES(?,'fixture-source','api_key','Morning Shortcut','SDNN',?)").run(uid,now);
  const insert=sql.prepare(`INSERT INTO daily_metric_values(user_id,id,source_id,metric,local_date,timezone,value,unit,original_value,original_unit,hrv_type,scale_max,source_label,source_kind,created_at,updated_at)
    VALUES(?,?,'fixture-source',?,?,'Europe/Copenhagen',?,?,?,?,?,?,'Morning Shortcut','api_key',?,?)`);
  sql.exec('BEGIN');
  for(let i=0;i<365;i++){const date=new Date(now-i*86400000).toISOString().slice(0,10);for(const [metric,row] of Object.entries(day(date).metrics)){if(weightOnly&&metric!=='weight')continue;insert.run(uid,'import-'+i+'-'+metric,metric,date,row.value,row.unit,row.value,row.unit,row.type??null,row.scale_max??null,now,now);}}
  sql.prepare(`INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,occurred_at,action,entity_kind,entity_id,after_json,visibility)
    SELECT user_id,'audit-'||id,'fixture-import',user_id,'api_key','Morning Shortcut',updated_at,'created','metric-values',id,
      json_object('id',id,'source_id',source_id,'metric',metric,'local_date',local_date,'timezone',timezone,'value',value,'unit',unit,'original_value',original_value,'original_unit',original_unit,'hrv_type',hrv_type,'scale_max',scale_max,'source_label',source_label,'source_kind',source_kind),'owner'
    FROM daily_metric_values WHERE user_id=?`).run(uid);
  for(let i=0;i<5;i++)sql.prepare(`INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,occurred_at,action,entity_kind,entity_id,after_json,visibility)
    VALUES(?,?,?,?,'api_key','Morning Shortcut',?,'imported','imports',?,'{"days":90,"source_label":"Morning Shortcut"}','owner')`).run(uid,'summary-'+i,'batch-'+i,uid,now,'batch-'+i);
  sql.prepare("INSERT INTO metric_preferences(user_id,metric,source_id,updated_at) VALUES(?,'weight','fixture-source',?)").run(uid,now);sql.exec('COMMIT');
}
const cases=[
  {name:'W7 scalar',method:'PUT',path:'imports/daily',body:day()},
  {name:'W7 90 days, four metrics',method:'PUT',path:'imports/daily',body:{days:Array.from({length:IMPORT_DAYS},(_,i)=>day(new Date(NOW-i*86400000).toISOString().slice(0,10))) }},
  {name:'W8 main source',method:'PUT',path:'metric-preferences/main',body:{source_id:'fixture-source'}},
  {name:'D2 one daily value',method:'DELETE',path:'metrics/fixture-source/weight/2026-11-15',body:{}},
  {name:'R1 snapshot',path:'snapshot?date=2026-11-16&context_days=14'},
  {name:'R2 month',path:'period?from=2026-11-01&to=2026-11-16'},
  {name:'app bootstrap',app:true,path:'bootstrap'},
  {name:'app weight records',app:true,path:'weights'},
];
const measurements=[];let clientData;
for(const row of cases){const samples=[];let warmup,example;
  for(let run=0;run<4;run++){
    const f=writeFixture(),sql=f.db.sqlite;populateDense(sql,'owner',NOW);populateImports(sql,'owner',NOW,{weightOnly:row.app===true});
    const insert=sql.prepare("INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility) VALUES('owner',?,?,'invalidate','weights','[\"weights\"]','shared')");for(let i=0;i<1775;i++)insert.run('fixture-'+i,NOW-i*1000);
    const k=await f.key('owner',{can_write:true,can_delete:true}),token=await f.version(k.key);
    const app=createApp({authenticate:async()=>({email:'owner@example.test',verified:true}),now:()=>NOW});
    let queries=0,batches=0,batch_statements=0,returned_rows=0;const prepare=f.db.prepare,batch=f.db.batch;
    f.db.prepare=query=>{const s=prepare(query);for(const method of ['first','all','run']){const original=s[method];s[method]=async()=>{queries++;const r=await original();returned_rows+=method==='first'?(r?1:0):r.results?.length??0;return r;};}return s;};
    f.db.batch=async statements=>{batches++;batch_statements+=statements.length;return batch(statements);};
    const before=sql.prepare('SELECT total_changes() n').get().n,meter=sqliteCpuMeter(sql),cpu=process.cpuUsage(),wall=performance.now();
    let result;
    if(row.app){const response=await app.fetch(new Request('https://app.peakfade.com/api/'+row.path),{DB:f.db});result={status:response.status,body:await response.json()};}
    else result=row.method?await f.save(k.key,row.path,row.body,{method:row.method,token:row.path==='imports/daily'?undefined:token}):await f.call('/v1/subjects/self/'+row.path,k.key);
    const delta=process.cpuUsage(cpu),sqlite=meter.read(),total=(delta.user+delta.system)/1000;
    assert.equal(result.status,200,row.name+': '+JSON.stringify(result.body));
    const sample={status:result.status,cpu_ms:total,worker_cpu_estimate_ms:Math.max(0,total-sqlite.sqlite_cpu_ms),...sqlite,wall_ms:performance.now()-wall,queries,batches,batch_statements,binding_calls:batches+queries-batch_statements,returned_rows,logical_rows_written:sql.prepare('SELECT total_changes() n').get().n-before,bytes:Buffer.byteLength(JSON.stringify(result.body))};
    if(run)samples.push(sample);else warmup=sample;
    if(row.app&&row.path==='bootstrap')clientData={...result.body,api_enabled:true};
    example={request:{method:row.method??'GET',path:(row.app?'/api/':'/v1/subjects/self/')+row.path,...(row.body?{body:row.body}:{})},response:row.method?result.body:{status:result.status}};f.db.close();
  }
  measurements.push({name:row.name,warmup,samples,example});console.log(row.name+': '+samples.map(s=>s.cpu_ms.toFixed(2)+' total / '+s.worker_cpu_estimate_ms.toFixed(2)+' Worker estimate').join(', '));
}
const client=[];
for(const [name,render] of [['effective weight adapter',data=>withEffectiveWeights(data)],['Overview weight',data=>renderHomeWeight(data,{now:NOW})],['Weight chart',data=>renderWeightChart(data,{now:NOW,width:600})],['Weight page',data=>renderWeight(data,{now:NOW,chartWidth:600})]]){
  const samples=[];for(let i=0;i<4;i++){const cpu=process.cpuUsage(),wall=performance.now(),value=render(clientData),delta=process.cpuUsage(cpu);if(i)samples.push({cpu_ms:(delta.user+delta.system)/1000,wall_ms:performance.now()-wall,bytes:typeof value==='string'?Buffer.byteLength(value):null});}
  client.push({name,samples});console.log('Client '+name+': '+samples.map(s=>s.cpu_ms.toFixed(2)).join(', '));
}
writeFileSync(output,JSON.stringify({runtime:process.version,fixture:{dense_days:730,manual_weights:731,imported_days:365,api_imported_values:1460,app_imported_weight_values:365,per_value_import_audit:true,import_summaries:5,check_ins:731,doses:316,plans:4,retained_feed:1775},note:'One warmup plus three fresh-fixture samples per server route. Total process CPU minus native SQLite calls estimates Worker-side CPU, as in C; instrumentation and JSON response decoding remain. Client render timings do not execute on Workers. No live D1/Worker limit or billed-row proof.',measurements,client},null,2)+'\n');
