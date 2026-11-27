import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext,runInContext } from 'node:vm';
import { writeFixture,NOW } from './api-write-fixtures.mjs';
import { seedDailyHistory } from './api-import-round2-fixtures.mjs';
import { api,createApp } from '../server/worker.js';
import { APP_METRIC_LIMITS } from '../server/metric-data.js';
import { loadMetricWeights,withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { importsFixture,IMPORT_NOW } from '../scripts/api-imports-fixtures.mjs';
import { renderRecap,recapNavigation } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: Recap's day cells open the shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now});
import { renderMetricSettings,hasAppMeasurements } from '../public/lib/metric-ui.js';
const call=async(f,path,{actor='owner',context='self',enabled=true,method='GET'}={})=>{
  const request=new Request('https://app.peakfade.com/api/'+path,{method,headers:{'X-Peakfade-Context':context}});
  return (await api(request,{DB:f.db},actor+'@example.test',()=>NOW,null,undefined,undefined,undefined,undefined,enabled)).json();
};
test('measurements accepts only GET before parsing unsupported-method bodies, for owner and coach',async t=>{
  const f=writeFixture(t);seedDailyHistory(f.db,{days:10});const link=f.link(),saved=f.db.sqlite.prepare('SELECT * FROM daily_metric_values ORDER BY id').all();
  for(const actor of ['owner','coach'])for(const enabled of [false,true]){
    const context=actor==='coach'?'coach:'+link:'self',app=createApp({authenticate:async()=>({email:actor+'@example.test',verified:true}),now:()=>NOW,appHandler:(...args)=>api(...args,enabled)});
    for(const suffix of ['', '/']){
      const url='https://app.peakfade.com/api/measurements'+suffix+'?from=2026-11-09&to=2026-11-15',headers={'X-Peakfade-Context':context};
      const read=await app.fetch(new Request(url,{headers}),{DB:f.db});assert.equal(read.status,200);
      assert.equal((await read.json()).recap_metric_values.length,7*3);
      for(const method of ['POST','PUT','DELETE','PATCH','HEAD','OPTIONS']){
        const bodies=['POST','PUT'].includes(method)?[{}, {body:'{',headers:{'Content-Type':'application/json'}}, {body:'{}',headers:{'Content-Type':'application/json'}}]:[{}];
        for(const input of bodies){
          const response=await app.fetch(new Request(url,{...input,method,headers:{...headers,...input.headers}}),{DB:f.db});
          assert.equal(response.status,405,actor+' '+enabled+' '+method+' '+suffix);assert.equal(response.headers.get('Cache-Control'),'no-store');
        }
      }
    }
  }
  assert.deepEqual(f.db.sqlite.prepare('SELECT * FROM daily_metric_values ORDER BY id').all(),saved);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_usage_daily').get().n,0);
});
for(const years of [1,3])test(years+' years: bootstrap stays bounded and pages preserve every imported weight',async t=>{
  const f=writeFixture(t);seedDailyHistory(f.db,{days:365*years});const manual=f.db.sqlite.prepare('SELECT * FROM weights').all();
  const boot=await call(f,'bootstrap');assert.equal(boot.daily_metric_values.length,APP_METRIC_LIMITS.weights);assert.ok(boot.daily_metric_values.every(r=>r.metric==='weight'));
  assert.equal(boot.metric_summary.latest.length,4);assert.equal(boot.metric_summary.has_imports,1);assert.ok(boot.metric_weights_cursor);
  const full=await loadMetricWeights(boot,path=>call(f,path));assert.equal(full.daily_metric_values.length,365*years);assert.equal(new Set(full.daily_metric_values.map(r=>r.id)).size,365*years);
  assert.deepEqual(f.db.sqlite.prepare('SELECT * FROM weights').all(),manual);assert.equal(full.metric_weights_cursor,null);
  const month=await call(f,'measurements?from=2026-11-01&to=2026-11-30&version='+boot.metric_version);
  assert.equal(month.recap_metric_values.length,16*3);assert.ok(month.recap_metric_values.every(r=>r.metric!=='weight'&&r.local_date>='2026-11-01'&&r.local_date<='2026-11-30'));
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_usage_daily').get().n,0);
});
test('period range, row ceiling, stale cursor and arbitrary filters fail without partial data',async t=>{
  const f=writeFixture(t);seedDailyHistory(f.db,{days:365});
  for(const query of ['from=2026-10-01&to=2026-11-01','from=bad&to=2026-11-01','from=2026-11-01&to=2026-11-30&metric=hrv','cursor=bad'])
    await assert.rejects(call(f,'measurements?'+query),e=>e.status===400);
  const valid=await call(f,'measurements?from=2026-10-01&to=2026-10-31');assert.equal(valid.recap_metric_values.length,31*3);
  const boot=await call(f,'bootstrap');f.db.sqlite.prepare("INSERT INTO api_subject_state(user_id,epoch,revision,position) VALUES('owner','changed',1,0) ON CONFLICT(user_id) DO UPDATE SET revision=revision+1").run();
  await assert.rejects(call(f,'measurements?cursor='+encodeURIComponent(boot.metric_weights_cursor)),e=>e.status===409);
  await assert.rejects(call(f,'measurements?from=2026-11-01&to=2026-11-30&version='+boot.metric_version),e=>e.status===409);
  const near=writeFixture(t);seedDailyHistory(near.db,{days:31,sources:22,audit:false});
  assert.equal((await call(near,'measurements?from=2026-10-17&to=2026-11-16')).recap_metric_values.length,31*3*22);
  const dense=writeFixture(t);seedDailyHistory(dense.db,{days:31,sources:23,audit:false});
  await assert.rejects(call(dense,'measurements?from=2026-10-17&to=2026-11-16'),e=>e.status===503);
});
test('owner/coach period reads share scope guards and stay app-unmetered with the injected switch off',async t=>{
  const f=writeFixture(t);seedDailyHistory(f.db,{days:40});const link=f.link(),options={actor:'coach',context:'coach:'+link};
  const own=await call(f,'measurements?from=2026-11-09&to=2026-11-15'),coach=await call(f,'measurements?from=2026-11-09&to=2026-11-15',options);
  assert.deepEqual(coach.recap_metric_values,own.recap_metric_values);assert.equal(coach.view_context.id,options.context);
  assert.equal((await call(f,'measurements?from=2026-11-09&to=2026-11-15',{actor:'other'})).recap_metric_values.length,0);
  for(const opts of [{},options])assert.deepEqual((await call(f,'measurements?from=2026-11-09&to=2026-11-15',{...opts,enabled:false})).recap_metric_values,own.recap_metric_values);
  await assert.rejects(call(f,'measurements',{...options,method:'DELETE'}),e=>e.status===405);
  const app=createApp({apiEnabled:false,authenticate:async()=>({email:'owner@example.test',verified:true}),now:()=>NOW});
  assert.equal((await app.fetch(new Request('https://app.peakfade.com/api/measurements?from=2026-11-09&to=2026-11-15'),{DB:f.db})).status,200);
  const batch=f.db.batch.bind(f.db);let removed=false;
  f.db.batch=async statements=>{if(!removed&&statements.some(s=>s.sql.includes('FROM daily_metric_values')&&s.sql.includes('local_date>='))){removed=true;f.db.sqlite.prepare('DELETE FROM coach_links WHERE id=?').run(link);}return batch(statements);};
  await assert.rejects(call(f,'measurements?from=2026-11-09&to=2026-11-15',options),e=>e.status===404);
  assert.equal(removed,true);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_usage_daily').get().n,0);
});
test('client pagination ignores a switched context and refuses a changed import revision',async t=>{
  const f=writeFixture(t);seedDailyHistory(f.db);const boot=await call(f,'bootstrap');let current=true;
  await assert.rejects(loadMetricWeights(boot,async path=>{const result=await call(f,path);current=false;return result;},()=>current),e=>e.stale===true);
  await assert.rejects(loadMetricWeights(boot,async path=>({...await call(f,path),metric_version:'different'})),/Measurements changed/);
  assert.equal(boot.daily_metric_values.length,256);
});
test('Settings summary reproduces full-history latest/source/ambiguity behavior',async t=>{
  const f=writeFixture(t);seedDailyHistory(f.db,{days:10,sources:2});const boot=await call(f,'bootstrap'),full=await loadMetricWeights(boot,path=>call(f,path));
  const common={...importsFixture(),...full,api_enabled:true},raw={...common,daily_metric_values:f.db.sqlite.prepare('SELECT * FROM daily_metric_values').all()};delete raw.metric_summary;
  assert.equal(renderMetricSettings(common,{now:NOW}),renderMetricSettings(raw,{now:NOW}));
});
test('compact Recap keeps three metric grids, labeled empty days, HRV type headers and source-free weight summaries',()=>{
  const data=importsFixture(),options={now:IMPORT_NOW,anchor:'2026-11-15'};
  const html=renderRecap(data,options),part=html.slice(html.indexOf('recap-measurements'));
  // Body status 1 adds its own row first (one more grid of 7 cells) before the three metric grids.
  assert.equal((part.match(/class="measurement-grid"/g)??[]).length,4);assert.equal((part.match(/class="measurement-day/g)??[]).length,28);
  assert.equal((part.match(/data-recap-cell="measurement-(sleep_hours|hrv|resting_hr)-/g)??[]).length,21);assert.equal((part.match(/data-recap-cell="measurement-body_status-/g)??[]).length,7);
  assert.doesNotMatch(part,/measurement-weight-|<h3>Weight/);assert.match(part,/ms · SDNN/);assert.match(part,/Not recorded\. View day details/);
  const visible=part.replace(/aria-label="[^"]*"/g,'');assert.doesNotMatch(visible,/Morning Shortcut/);
  const varied=structuredClone(data),other=varied.daily_metric_values.find(r=>r.metric==='hrv'&&r.local_date==='2026-11-15');other.source_id='another';other.source_label='Other source';
  const variedPart=renderRecap(varied,options).split('recap-measurements')[1].replace(/aria-label="[^"]*"/g,'');
  // Body status 4 (143a): SDNN signals are labelled once, in the HRV row; the key help adds no SDNN sentence; the type header stays single.
  assert.equal((variedPart.match(/<p class="fine signal-rule">Signals: Peakfade&#39;s SDNN rule, not Section 11&#39;s\.<\/p>/g)??[]).length,1);
  assert.doesNotMatch(variedPart.match(/<p class="fine signal-help">[^<]*<\/p>/)[0],/SDNN/);
  const header=variedPart.replace(/<p class="fine signal-(?:rule|help)">[^<]*<\/p>/g,'');
  assert.equal((header.match(/SDNN/g)??[]).length,1);assert.doesNotMatch(variedPart,/Other source|<sup>/);assert.match(renderRecap(varied,options),/Includes data from [^<]*Other source/);
  assert.match(html,/Weight: 84.3\u00a0kg.*83.7\u00a0kg \(/);
  const day=recapDay(data,'2026-11-15',options);assert.match(day,/<h3>Weight<\/h3>.*83.7\u00a0kg<\/span> · Morning Shortcut/,'410a: the day view lists the All entries weight row: value, then source');assert.doesNotMatch(day,/<dt>Weight<\/dt>/);
  // 146a: SDNN values from a Shortcut: the pop-up's SDNN sentence names no device.
  assert.match(day,/<dt>HRV<\/dt><dd><span class="signal-badge signal-[a-z]+">(?:(?!<\/dd>)[\s\S])*SDNN HRV is compared only with SDNN values: Peakfade&#39;s rule, not Section 11&#39;s\.<\/dd>/);assert.doesNotMatch(day,/Apple/);
  const manual=recapDay(data,'2026-11-09',options);assert.match(manual,/84.3\u00a0kg<\/span> · Manual<\/span>/);assert.match(manual,/84.1\u00a0kg<\/span> · Manual<\/span>/);
  const pending={...data,metric_summary:{has_imports:true,first_date:'2026-11-09'}};
  assert.match(renderRecap(pending,options),/Loading measurements/);assert.doesNotMatch(recapDay(pending,'2026-11-15',options),/<dt>HRV<\/dt>/);
});
test('period loader rejects late periods and contexts, keeps failed data explicit, and restores a focused cell',async()=>{
  const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8'),code=source.slice(source.indexOf('function ensureRecapMeasurements('),source.indexOf('\nfunction draw()'));
  const pending=[],draws=[],focused=[],data={...importsFixture(),metric_summary:{has_imports:true,first_date:'2026-11-09'},metric_version:'initial:1'};
  const context=createContext({hasAppMeasurements,data,dataGeneration:0,measurementRequest:0,measurementPending:null,deletionComplete:false,recapPeriod:'week',recapAnchor:'2026-11-15',tab:'recap',recapUI:{recapNavigation},
    Date:class extends Date{static now(){return IMPORT_NOW;}},api:(path,method,body,options)=>new Promise((resolve,reject)=>pending.push({path,resolve,reject,options})),
    dialogRoot:{querySelector:()=>null},document:{activeElement:{dataset:{recapCell:'measurement-hrv-2026-11-15'}}},root:{querySelector:selector=>({focus:()=>focused.push(selector)})},
    draw:()=>draws.push(true),viewer:{unavailable:()=>assert.fail('Unexpected context failure')}});
  runInContext(code,context);
  runInContext("recapAnchor='';",context);
  const rolling=runInContext('ensureRecapMeasurements()',context);
  assert.match(pending[0].path,/^measurements\?from=2026-11-10&to=2026-11-16&version=/);
  pending.shift().resolve({recap_metric_values:[],metric_period:{from:'2026-11-10',to:'2026-11-16',status:'ready'}});await rolling;
  runInContext("recapPeriod='month';",context);
  const fourWeeks=runInContext('ensureRecapMeasurements()',context);
  assert.match(pending[0].path,/^measurements\?from=2026-10-20&to=2026-11-16&version=/);
  pending.shift().resolve({recap_metric_values:[],metric_period:{from:'2026-10-20',to:'2026-11-16',status:'ready'}});await fourWeeks;
  focused.length=0;
  runInContext("recapPeriod='week';recapAnchor='2026-11-15';",context);
  const week=runInContext('ensureRecapMeasurements()',context);
  runInContext("recapPeriod='month';",context);const month=runInContext('ensureRecapMeasurements()',context);
  pending[0].resolve({recap_metric_values:[{id:'old'}],metric_period:{from:'2026-11-09',to:'2026-11-15',status:'ready'}});await week;
  assert.equal(context.data.metric_period.status,'loading');assert.equal(context.data.recap_metric_values.length,0);
  pending[1].resolve({recap_metric_values:[{id:'current'}],metric_period:{from:'2026-11-01',to:'2026-11-30',status:'ready'}});await month;
  assert.equal(context.data.recap_metric_values[0].id,'current');assert.equal(focused[0],'[data-recap-cell="measurement-hrv-2026-11-15"]');
  runInContext("data={...data,metric_period:null};",context);const failed=runInContext('ensureRecapMeasurements()',context);pending[2].reject(new Error('offline'));await failed;
  assert.equal(context.data.metric_period.status,'error');assert.equal(context.data.recap_metric_values.length,0);
  runInContext("data={...data,metric_period:null};",context);const changed=runInContext('ensureRecapMeasurements()',context);pending[3].reject(Object.assign(new Error('changed'),{status:409}));await changed;
  assert.equal(context.data.metric_period.reload,true);assert.match(renderRecap(context.data,{now:IMPORT_NOW,period:'month',anchor:'2026-11-15'}),/Reload measurements/);
  runInContext("data={...data,metric_period:null};",context);const switched=runInContext('ensureRecapMeasurements()',context);runInContext('dataGeneration++;data=null;',context);
  pending[4].resolve({recap_metric_values:[{id:'private'}]});await switched;assert.equal(context.data,null);
});
