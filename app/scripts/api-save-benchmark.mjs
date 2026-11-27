// Offline comparison: pass an ordinary staged baseline copy and evidence path.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
import { database as afterDatabase } from '../test/d1.mjs';
import { createApp as afterApp } from '../server/worker.js';
import { populateDense,sqliteCpuMeter } from './api-benchmark-support.mjs';

if(!process.argv[2]||!process.argv[3])throw Error('Supply the staged baseline copy and authorized output path.');
const {database:beforeDatabase}=await import(pathToFileURL(resolve(process.argv[2],'test/d1.mjs')));
const {createApp:beforeApp}=await import(pathToFileURL(resolve(process.argv[2],'server/worker.js')));
const NOW=Date.parse('2026-11-16T12:00:00Z'),LINK='11111111-1111-4111-8111-111111111111';
const revised={medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'08:00',timezone:'Europe/Copenhagen',start_date:'2026-11-17',dose:1};
const cases=[
  ['add dose','jabs','POST',()=>({occurred_at:'2026-11-16T12:00:00Z',timezone:'Europe/Copenhagen',medication_id:'ozempic',dose:1,site_id:'site'}),201],
  ['add weight','weights','POST',()=>({date:'2026-11-16',kg:81}),201],
  ['check-in','check-ins','POST',()=>({request_id:crypto.randomUUID(),mode:'manual',date:'2026-11-16',occurred_at:'2026-11-16T12:00:00Z',timezone:'Europe/Copenhagen',feeling:'OK',hunger:'some',cravings:'none',readiness:'ok'}),200],
  ['plan edit','plans/p-semaglutide','PUT',()=>({plan:revised,from_date:'2026-11-17'}),200],
  ['coach planning edit','plans/p-semaglutide','PUT',()=>({plan:revised,from_date:'2026-11-17'}),200],
  ['delete one entry','weights/w0000','DELETE',()=>undefined,200],
  ['delete all entries','delete-entries','POST',()=>({confirmation:'DELETE'}),200],
];
const results=[];
for(const [label,database,createApp] of [['before D',beforeDatabase,beforeApp],['after D',afterDatabase,afterApp]])for(const [name,path,method,body,status] of cases){
  const samples=[];let warmup;
  for(let run=0;run<4;run++){
    const db=database(),sql=db.sqlite;
    for(const uid of ['owner','coach']){
      sql.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,uid+'@example.test');sql.prepare("INSERT INTO settings(user_id,timezone) VALUES(?,'Europe/Copenhagen')").run(uid);
    }
    populateDense(sql,'owner',NOW);
    sql.prepare("INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,'owner','coach','Shared person','Private',1,'ABCD','EFGH',?)").run(LINK,NOW);
    // Both versions already include B. Seed identical retained feed history.
    {
      const insert=sql.prepare("INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,entity_id,data_json,invalidate_json,visibility) VALUES('owner',?,?,'invalidate','weights',?,NULL,'[\"weights\"]','shared')");
      for(let i=0;i<1775;i++)insert.run('fixture-'+i,NOW-i*1000,'fixture-'+i);
      sql.prepare("INSERT INTO api_subject_state SELECT 'owner','initial',1775,MAX(seq) FROM api_changes").run();
    }
    const coach=name==='coach planning edit',app=createApp({authenticate:async()=>({email:(coach?'coach':'owner')+'@example.test',verified:true}),now:()=>NOW});
    const headers={'Content-Type':'application/json',...(coach?{'X-Peakfade-Context':'coach:'+LINK,'X-Peakfade-Request':crypto.randomUUID(),'X-Peakfade-Link-Version':'1','X-Peakfade-Revision':String(sql.prepare("SELECT revision FROM coach_subject_versions WHERE user_id='owner'").get()?.revision??0)}:{})};
    const value=body(),request=new Request('https://app.peakfade.com/api/'+path,{method,headers,...(value===undefined?{}:{body:JSON.stringify(value)})});
    let queries=0,batches=0,batch_statements=0,returned_rows=0;
    const prepare=db.prepare,batch=db.batch;
    db.prepare=query=>{const s=prepare(query);for(const method of ['first','all','run']){const original=s[method];s[method]=async()=>{queries++;const r=await original();returned_rows+=method==='first'?(r?1:0):r.results?.length??0;return r;};}return s;};
    db.batch=async statements=>{batches++;batch_statements+=statements.length;return batch(statements);};
    const before=sql.prepare('SELECT total_changes() n').get().n,meter=sqliteCpuMeter(sql);
    const cpu=process.cpuUsage(),wall=performance.now();
    const response=await app.fetch(request,{DB:db}),data=await response.json();
    const diff=process.cpuUsage(cpu),elapsed=performance.now()-wall,sqlite=meter.read(),total=(diff.user+diff.system)/1000;
    assert.equal(response.status,status,name+': '+JSON.stringify(data));
    const sample={status:response.status,cpu_ms:total,worker_cpu_estimate_ms:Math.max(0,total-sqlite.sqlite_cpu_ms),...sqlite,wall_ms:elapsed,
      queries,batches,batch_statements,binding_calls:batches+queries-batch_statements,returned_rows,logical_rows_written:sql.prepare('SELECT total_changes() n').get().n-before,bytes:Buffer.byteLength(JSON.stringify(data))};
    if(run)samples.push(sample);else warmup=sample;db.close();
  }
  results.push({version:label,name,warmup,samples});
  console.log(label+' / '+name+': '+samples.map(s=>s.cpu_ms.toFixed(2)+' total, '+s.worker_cpu_estimate_ms.toFixed(2)+' JS estimate').join(' | '));
}
writeFileSync(process.argv[3],JSON.stringify({runtime:process.version,fixture:{weights:730,check_ins:730,doses:315,plans:3,after_b_feed_events:1775},
  note:'Fresh in-memory database per request, one warmup and three samples. API is off. Total process CPU minus timed native SQLite prepare/exec/get/all/run/columns calls estimates Worker-side CPU. Native row materialization is subtracted too; fixture response decoding and instrumentation remain. No live D1/Worker proof.',results},null,2)+'\n');
