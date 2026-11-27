import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { writeFixture,NOW } from '../test/api-write-fixtures.mjs';
import { seedDailyHistory } from '../test/api-import-round2-fixtures.mjs';
import { createApp,api } from '../server/worker.js';
import { populateDense,sqliteCpuMeter } from './api-benchmark-support.mjs';
import { loadMetricWeights } from '../public/lib/daily-metrics.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderMetricSettings } from '../public/lib/metric-ui.js';
const [beforeRoot,output]=process.argv.slice(2);assert.ok(beforeRoot&&output);
const {createApp:beforeApp}=await import(pathToFileURL(resolve(beforeRoot,'server/worker.js')));
const cases=[
  {name:'bootstrap before round 2',before:true,path:'bootstrap'},
  {name:'owner bootstrap',path:'bootstrap'},{name:'coach bootstrap',path:'bootstrap',coach:true},
  {name:'owner weight page',weights:true},{name:'coach weight page',weights:true,coach:true},
  {name:'owner Recap week',path:'measurements?from=2026-10-26&to=2026-11-01'},
  {name:'owner Recap month',path:'measurements?from=2026-10-01&to=2026-10-31'},
  {name:'coach Recap week',path:'measurements?from=2026-10-26&to=2026-11-01',coach:true},
  {name:'coach Recap month',path:'measurements?from=2026-10-01&to=2026-10-31',coach:true}
];
const measurements=[],client=[];let finalData;
for(const years of [1,3])for(const row of cases){
  const samples=[];let warmup;
  for(let run=0;run<4;run++){
    const f=writeFixture(),sql=f.db.sqlite;populateDense(sql,'owner',NOW);seedDailyHistory(f.db,{days:365*years});
    const insert=sql.prepare("INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility) VALUES('owner',?,?,'invalidate','weights','[\"weights\"]','shared')");
    for(let i=0;i<1775;i++)insert.run('retained-'+i,NOW-i*1000);
    const link=f.link(),actor=row.coach?'coach':'owner';
    // The production factory's default dispatch and API switch are unchanged.
    // This injected app dispatcher enables only synthetic measurement reads.
    const app=(row.before?beforeApp:createApp)({authenticate:async()=>({email:actor+'@example.test',verified:true}),now:()=>NOW,appHandler:(...args)=>api(...args,true)});
    const headers=row.coach?{'X-Peakfade-Context':'coach:'+link}:{};
    let path=row.path;
    if(row.weights){const boot=await (await app.fetch(new Request('https://app.peakfade.com/api/bootstrap',{headers}),{DB:f.db})).json();path='measurements?cursor='+encodeURIComponent(boot.metric_weights_cursor);}
    let queries=0,batches=0,batch_statements=0,returned_rows=0;const prepare=f.db.prepare,batch=f.db.batch;
    f.db.prepare=query=>{const s=prepare(query);for(const method of ['first','all','run']){const original=s[method];s[method]=async()=>{queries++;const result=await original();returned_rows+=method==='first'?(result?1:0):result.results?.length??0;return result;};}return s;};
    f.db.batch=async statements=>{batches++;batch_statements+=statements.length;return batch(statements);};
    const before=sql.prepare('SELECT total_changes() n').get().n,meter=sqliteCpuMeter(sql),cpu=process.cpuUsage(),wall=performance.now();
    const response=await app.fetch(new Request('https://app.peakfade.com/api/'+path,{headers}),{DB:f.db}),body=await response.json();
    const delta=process.cpuUsage(cpu),sqlite=meter.read(),total=(delta.user+delta.system)/1000;
    assert.equal(response.status,200,row.name+': '+JSON.stringify(body));
    const sample={cpu_ms:total,worker_cpu_estimate_ms:Math.max(0,total-sqlite.sqlite_cpu_ms),...sqlite,wall_ms:performance.now()-wall,queries,batches,batch_statements,binding_calls:batches+queries-batch_statements,returned_rows,logical_rows_written:sql.prepare('SELECT total_changes() n').get().n-before,bytes:Buffer.byteLength(JSON.stringify(body))};
    if(run)samples.push(sample);else warmup=sample;
    if(row.name==='owner bootstrap'&&run===3){
      const full=await loadMetricWeights(body,async path=>(await app.fetch(new Request('https://app.peakfade.com/api/'+path),{DB:f.db})).json());
      const period=await (await app.fetch(new Request('https://app.peakfade.com/api/measurements?from=2026-10-01&to=2026-10-31'),{DB:f.db})).json();finalData={...full,...period};
    }
    f.db.close();
  }
  measurements.push({years,name:row.name,warmup,samples});console.log(years+'y '+row.name+': '+samples.map(s=>s.worker_cpu_estimate_ms.toFixed(2)).join(', ')+' Worker ms');
}
for(const [name,fn] of [['Recap month',()=>renderRecap(finalData,{now:NOW,period:'month',anchor:'2026-10-15'})],['Recap day',()=>renderDayView(finalData,'2026-10-15',{now:NOW,period:'month',anchor:'2026-10-15'})],['Settings sources',()=>renderMetricSettings(finalData,{now:NOW})]]){
  const samples=[];for(let i=0;i<4;i++){const cpu=process.cpuUsage(),value=fn(),delta=process.cpuUsage(cpu);if(i)samples.push({cpu_ms:(delta.user+delta.system)/1000,bytes:Buffer.byteLength(value)});}client.push({name,samples});
}
writeFileSync(output,JSON.stringify({runtime:process.version,fixture:{dense_days:730,manual_weights:731,check_ins:731,doses:316,plans:4,retained_feed:1775,imported_years:[1,3],metrics_per_day:5,per_value_audit:true},note:'One warmup and three fresh-fixture samples. Full createApp fetch path with synthetic authenticated identities and injected app read dispatcher; production API constant remains false. Native SQLite CPU and materialization subtracted, as in C. No live CPU or billed-row proof. Client functions run under Node, not a browser.',measurements,client},null,2)+'\n');
