// Offline synthetic Garmin measurements with the existing native-SQLite CPU
// subtraction (api-benchmark-support.mjs). Dense deliveries for 1 and 1,000
// users; every Garmin call is stubbed. Not Cloudflare CPU telemetry or D1 billing.
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { database } from '../test/d1.mjs';
import { sqliteCpuMeter } from './api-benchmark-support.mjs';
import { handleGarminPush, processUsers } from '../server/garmin/push.js';
import { runGarminMaintenance } from '../server/garmin/maintenance.js';
const output=process.argv[2];if(!output)throw Error('Supply the job-local evidence path.');
const NOW=Date.parse('2026-11-20T12:00:00Z');
// Obviously fake test configuration. 192.0.2.0/24 is a documentation range.
const ENV={GARMIN_CLIENT_ID:'test-client',GARMIN_CLIENT_SECRET:'test-client-secret',GARMIN_TOKEN_KEY:btoa('peakfade-test-only-key-32-bytes!'),GARMIN_TOKEN_KEY_ID:'test-1',GARMIN_PUSH_IP_RANGES:'192.0.2.0/24'};
const date=i=>new Date(NOW-i*86400000).toISOString().slice(0,10);
const bodies={
  dailies:(g,i)=>({dailies:[{userId:g,summaryId:`d-${g}-${i}`,calendarDate:date(i),restingHeartRateInBeatsPerMinute:55+i%5,steps:9000,activeKilocalories:400}]}),
  sleeps:(g,i)=>({sleeps:[{userId:g,summaryId:`s-${g}-${i}`,calendarDate:date(i),durationInSeconds:27000+i*60,startTimeInSeconds:Math.floor((NOW-i*86400000)/1000)-30000,startTimeOffsetInSeconds:3600,validation:'ENHANCED_FINAL'}]}),
  hrv:(g,i)=>({hrv:[{userId:g,summaryId:`h-${g}-${i}`,calendarDate:date(i),lastNightAvg:40+i%7,lastNight5MinHigh:70}]}),
  bodyComps:(g,i)=>({bodyComps:[{userId:g,summaryId:`b-${g}-${i}`,measurementTimeInSeconds:Math.floor((NOW-i*86400000)/1000)-40000,measurementTimeOffsetInSeconds:3600,weightInGrams:82000-i*10,bodyFatInPercent:22}]}),
  mct:(g,i)=>({mct:[{userId:g,summaryId:`m-${g}-${i}`,periodStartDate:'2026-11-14',dayInCycle:7-i%7||1,periodLength:5,currentPhaseType:'FOLLICULAR',isPredictedCycle:false,pregnancySnapshot:{}}]}),
};
function fixture(users){
  const db=database(),sql=db.sqlite;
  sql.exec('BEGIN');
  const user=sql.prepare('INSERT INTO users(user_id,email) VALUES(?,?)'),settings=sql.prepare("INSERT INTO settings(user_id,timezone) VALUES(?,'Europe/Copenhagen')");
  const connection=sql.prepare(`INSERT INTO garmin_connections(user_id,garmin_user_id,status,permissions_json,consent_at,consent_policy_version,consent_terms_version,connected_at,updated_at)
    VALUES(?,?,'active','["HEALTH_EXPORT","MCT_EXPORT"]',?,'p','t',?,?)`);
  for(let u=0;u<users;u++){const uid='user-'+u;user.run(uid,uid+'@example.test');settings.run(uid);connection.run(uid,'garmin-'+u,NOW,NOW,NOW);}
  sql.exec('COMMIT');
  return db;
}
// Counts D1 calls as the Worker makes them: each first/all/run and each batch is one call.
// A gate holds the deferred processing (its due-user read and claim batch) until
// release(), so receiver and processing are measured apart.
const PROCESSING=/^(SELECT DISTINCT user_id FROM garmin_pending WHERE next_attempt_at<=\? AND user_id NOT IN|UPDATE garmin_pending SET next_attempt_at=\? WHERE id IN)/;
function counted(raw){
  const counts={d1_calls:0,batches:0,batch_statements:0};let release;const gate=new Promise(resolve=>release=resolve);
  const call=async(s,method,args)=>{if(PROCESSING.test(s.sql))await gate;counts.d1_calls++;return s[method](...args);};
  const wrap=s=>({raw:s,sql:s.sql,bind:(...a)=>wrap(s.bind(...a)),first:(...a)=>call(s,'first',a),all:(...a)=>call(s,'all',a),run:(...a)=>call(s,'run',a)});
  const db={prepare:query=>wrap(raw.prepare(query)),batch:async statements=>{
    if(PROCESSING.test(statements[0]?.sql??''))await gate;
    counts.d1_calls++;counts.batches++;counts.batch_statements+=statements.length;return raw.batch(statements.map(s=>s.raw??s));}};
  return {db,counts,release,reset(){counts.d1_calls=0;counts.batches=0;counts.batch_statements=0;}};
}
const push=(type,body,env,defer)=>handleGarminPush(new Request('https://api.peakfade.com/garmin/push/'+type,{method:'POST',headers:{'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.10'},body:JSON.stringify(body)}),env,{now:()=>NOW,defer});
async function measure(work,raw,c){
  c.reset();const meter=sqliteCpuMeter(raw.sqlite),before=raw.sqlite.prepare('SELECT total_changes() n').get().n;
  meter.reset();const cpu=process.cpuUsage(),wall=performance.now();
  const result=await work();
  const delta=process.cpuUsage(cpu),sqlite=meter.read(),total=(delta.user+delta.system)/1000;
  return {result,cpu_ms:total,worker_cpu_estimate_ms:Math.max(0,total-sqlite.sqlite_cpu_ms),...sqlite,wall_ms:performance.now()-wall,
    ...c.counts,logical_rows_written:raw.sqlite.prepare('SELECT total_changes() n').get().n-before};
}
const strip=({result,...sample})=>sample;
const measurements=[];
// 1. One user: receiver and processing per delivery, for each summary type, after 30 days of history.
for(const type of Object.keys(bodies)){
  const receiver=[],processing=[];
  for(let run=0;run<5;run++){
    const raw=fixture(1);
    for(let i=30;i>0;i--){const work=[];await push(type,bodies[type]('garmin-0',i),{DB:raw,...ENV},w=>work.push(w));await Promise.all(work);}
    const c=counted(raw),env={DB:c.db,...ENV};let deferred=null;
    const r=await measure(async()=>{const response=await push(type,bodies[type]('garmin-0',0),env,work=>{deferred=work;});return {status:response.status,deferred:!!deferred};},raw,c);
    // 200 is returned with processing handed to the deferred work, not awaited.
    assert.equal(r.result.status,200);assert.equal(r.result.deferred,true);
    const p=await measure(async()=>{c.release();return (await deferred)[0];},raw,c);
    assert.equal(p.result.processed,1);assert.equal(raw.sqlite.prepare('SELECT COUNT(*) n FROM garmin_pending').get().n,0);
    if(run){receiver.push(strip(r));processing.push({...strip(p),changed:p.result.changed});}
    raw.close();
  }
  measurements.push({name:`1 user, ${type}: receiver`,samples:receiver});
  measurements.push({name:`1 user, ${type}: processing`,samples:processing});
}
// 2. 1,000 users: one delivery of each type holding all users' summaries, then processing.
{
  const receiver=[],processing=[],drain=[];
  for(let run=0;run<3;run++){
    const raw=fixture(1000),c=counted(raw),env={DB:c.db,...ENV},pending=[];
    const r=await measure(async()=>{
      for(const type of Object.keys(bodies)){
        const key=Object.keys(bodies[type]('x',0))[0],list=Array.from({length:1000},(_,u)=>bodies[type]('garmin-'+u,0)[key][0]);
        const response=await push(type,{[key]:list},env,work=>pending.push(work));assert.equal(response.status,200);
      }
      return {pending:raw.sqlite.prepare('SELECT COUNT(*) n FROM garmin_pending').get().n};
    },raw,c);
    assert.equal(r.result.pending,5000);
    // The five deferred runs share the 100-user cap: the first processes users 0-99 (all five types).
    const p=await measure(async()=>{c.release();return (await Promise.all(pending)).flat();},raw,c);
    const left=raw.sqlite.prepare('SELECT COUNT(DISTINCT user_id) n FROM garmin_pending').get().n;assert.equal(left,900);
    // Later deliveries (or maintenance) take the backlog, 100 users per invocation.
    const drains=[];
    while(raw.sqlite.prepare('SELECT COUNT(*) n FROM garmin_pending').get().n){
      const d=await measure(()=>processUsers(c.db,[],{now:()=>NOW}),raw,c);
      assert.equal(d.result.length,100);drains.push(strip(d));
    }
    const values=raw.sqlite.prepare("SELECT COUNT(*) n FROM daily_metric_values WHERE source_id='garmin'").get().n;assert.equal(values,4000);
    receiver.push(strip(r));
    processing.push({...strip(p),user_runs:p.result.length,summaries:p.result.reduce((n,x)=>n+x.processed,0),users_left:left});
    drain.push({invocations:drains.length,max_cpu_ms:Math.max(...drains.map(d=>d.cpu_ms)),max_worker_cpu_estimate_ms:Math.max(...drains.map(d=>d.worker_cpu_estimate_ms)),
      cpu_ms:drains.reduce((n,d)=>n+d.cpu_ms,0),worker_cpu_estimate_ms:drains.reduce((n,d)=>n+d.worker_cpu_estimate_ms,0),
      d1_calls:Math.max(...drains.map(d=>d.d1_calls)),batch_statements:Math.max(...drains.map(d=>d.batch_statements)),logical_rows_written:drains.reduce((n,d)=>n+d.logical_rows_written,0),values_written:values});
    raw.close();
  }
  measurements.push({name:'1,000 users: five receiver requests, one per type, 1,000 summaries each',samples:receiver});
  measurements.push({name:'1,000 users: the five deferred runs (first 100 users, all types)',samples:processing});
  measurements.push({name:'1,000 users: backlog drain, 9 invocations of 100 users (cpu and rows summed; D1 calls per invocation, max)',samples:drain});
}
// 3. Maintenance with nothing due (no Garmin call may happen).
{
  const raw=fixture(1),c=counted(raw);c.release();
  const idle=await measure(()=>runGarminMaintenance({DB:c.db,...ENV},{now:()=>NOW,fetcher:async()=>assert.fail('No Garmin call is due')}),raw,c);
  measurements.push({name:'maintenance, idle',samples:[{...strip(idle),report:idle.result}]});
  raw.close();
}
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const summary=measurements.map(m=>({name:m.name,median_cpu_ms:+median(m.samples.map(s=>s.cpu_ms)).toFixed(3),
  median_worker_cpu_estimate_ms:+median(m.samples.map(s=>s.worker_cpu_estimate_ms)).toFixed(3),d1_calls:m.samples[0].d1_calls,
  batch_statements:m.samples[0].batch_statements,logical_rows_written:m.samples[0].logical_rows_written}));
writeFileSync(output,JSON.stringify({generated_at:new Date().toISOString(),node:process.version,method:'Synthetic Node/SQLite, native SQLite CPU subtracted (api-benchmark-support.mjs). Not Cloudflare CPU telemetry or D1 billing.',summary,measurements},null,2)+'\n');
for(const s of summary)console.log(`${s.name}: ${s.median_cpu_ms} ms total, ${s.median_worker_cpu_estimate_ms} ms Worker estimate, ${s.d1_calls} D1 calls (${s.batch_statements} batch statements), ${s.logical_rows_written} rows`);
