import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/worker.js';
import { writeFixture,NOW } from './api-write-fixtures.mjs';
import { renderWellness,renderWellnessForm,wellnessPayload,loadWellness,wellnessValues,wellnessClick,HRV_HELP } from '../public/lib/wellness.js';
import { wellnessFixture,WELLNESS_NOW } from '../scripts/wellness-fixtures.mjs';
import { renderHome,renderJabs,renderSettings,shell } from '../public/lib/render.js';
import { renderCheckIns } from '../public/lib/check-ins-ui.js';
import { canonicalLogHash,logNavigation } from '../public/lib/logs-ui.js';
import { followedShell,readPage } from '../public/lib/coach-view.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: Recap's day cells open the shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now});
import { recapHistoryStart } from '../public/lib/recap.js';
import { metricIndex,selectMetric } from '../public/lib/daily-metrics.js';
import { sleepParts,sleepText,metricText,renderMetricSettings } from '../public/lib/metric-ui.js';
import { logClick } from '../public/lib/logs-controller.js';
import { historyPanel } from '../public/lib/coach-history.js';
const body=(metric='resting_hr',extra={})=>({metric,date:'2026-11-16',timezone:'Europe/Copenhagen',value:metric==='resting_hr'?60:metric==='hrv'?42:7.25,unit:metric==='resting_hr'?'bpm':metric==='hrv'?'ms':'h',...(metric==='hrv'?{type:'SDNN'}:{}),...extra});
const rows=f=>f.db.sqlite.prepare('SELECT * FROM daily_metric_values ORDER BY local_date,id').all();
function client(f,email='owner@example.test',options={}){
  const app=createApp({authenticate:async()=>({email,verified:true}),now:()=>f.now(),...options});
  return async(path,method='GET',value,context)=>{
    const response=await app.fetch(new Request('https://app.peakfade.com/api/'+path,{method,headers:{...(value?{'Content-Type':'application/json'}:{}),...(context?{'X-Peakfade-Context':context}:{})},...(value?{body:JSON.stringify(value)}:{})}),{DB:f.db});
    const text=await response.text();return {status:response.status,text,body:response.headers.get('Content-Type')?.includes('json')?JSON.parse(text):null};
  };
}
test('Wellness tab order and canonical legacy hashes preserve every suffix',()=>{
  const nav=logNavigation('wellness');assert.deepEqual([...nav.matchAll(/href="#([^"]+)"/g)].map(m=>m[1]),['doses','wellness','supplies','recap','all-entries']);
  assert.match(nav,/href="#wellness" aria-current="page">Wellness/);
  for(const suffix of ['','/entries','/2026-11-15','/entries/one'])assert.equal(canonicalLogHash('#weight'+suffix),'#wellness'+suffix);
  assert.equal(canonicalLogHash('#weights'),'#weights');assert.equal(canonicalLogHash('#effects/a'),'#recap/a');assert.ok(readPage('wellness'));
});
test('Overview keeps its panel, Doses keeps effects and entries, Wellness has the ordered sections',()=>{
  const data=wellnessFixture(),options={now:WELLNESS_NOW},page=renderWellness(data,options),home=renderHome(data,options),doses=renderJabs(data,options);
  assert.ok(home.includes(renderCheckIns(data,{...options,overview:true})));
  assert.doesNotMatch(doses,/checkin-panel|checkin-history|data-checkin=/);assert.match(doses,/Dose entries/);assert.match(doses,/Side effects/);
  // Wellness layout 1: check-in, Measurements tiles, Weight, then History in tile order after Check-ins.
  const headings=['How do you feel right now?','>Measurements</h2>','data-wellness-tile="weight"','data-wellness-tile="resting_hr"','data-wellness-tile="hrv"','data-wellness-tile="sleep_hours"','>Weight</h2>','>History</h2>','<h3>Check-ins</h3>','id="wellness-weight-entries-title">Weight <span class="measurement-unit">kg</span>','id="wellness-resting_hr-title">Resting heart rate','id="wellness-hrv-title">HRV ','id="wellness-sleep_hours-title">Sleep</h3>'];let last=-1;
  for(const text of headings){const at=page.indexOf(text);assert.ok(at>last,text);last=at;}
  assert.match(page,/Latest check-in today/);assert.match(page,/checkin-history/);assert.match(page,/data-log-new="weight"/);assert.match(page,/id="weight-chart"/);
  assert.match(page,/>Show all 5</);assert.doesNotMatch(page,/Show more/);assert.equal((page.match(/class="list-remainder"/g)??[]).length,4);
  assert.equal((page.match(/<h1>/g)??[]).length,1);
});
for(const kind of ['empty','watch','planning'])test('Wellness renders '+kind+' with existing read rules',()=>{
  const data=wellnessFixture(kind),content=renderWellness(data,{now:WELLNESS_NOW}),html=data.view_context?followedShell(shell(content,'wellness'),data.view_context,[]):content;
  assert.match(html,/Wellness/);
  if(kind==='empty'){assert.match(html,/Nothing logged yet/);assert.match(html,/data-wellness-new="hrv"/);}
  else {assert.match(html,/42 ms · SDNN/);assert.match(html,/data-view-entry="checkin"/);assert.doesNotMatch(html,/data-wellness-(?:new|edit|correct)|data-metric-delete|data-log-edit|data-checkin=/);}
});
test('date-only forms default to the person zone and ask for HRV type only once',()=>{
  const data=wellnessFixture('empty');data.settings.timezone='Pacific/Kiritimati';
  const form=renderWellnessForm(data,{metric:'hrv',now:Date.parse('2026-11-18T12:30Z')});assert.match(form,/name="date" value="2026-11-19"/);assert.match(form,/name="type" required/);assert.ok(form.includes(HRV_HELP));assert.doesNotMatch(form,/name="time"|datetime-local/);
  data.metric_sources=[{id:'manual',hrv_type:'RMSSD'}];assert.doesNotMatch(renderWellnessForm(data,{metric:'hrv'}),/name="type"/);
  assert.deepEqual(wellnessPayload(data,'hrv',{date:'2026-11-18',value:'42,5',type:'SDNN'},null,WELLNESS_NOW),{metric:'hrv',date:'2026-11-18',timezone:'Pacific/Kiritimati',value:42.5,unit:'ms',type:'RMSSD'});
});
for(const [metric,value] of [['resting_hr','1'],['resting_hr','300'],['hrv','0'],['hrv','1000'],['sleep_hours','0'],['sleep_hours','24']])test('UI accepts boundary '+metric+' '+value,()=>{
  assert.equal(wellnessPayload(wellnessFixture(),metric,{date:'2026-11-18',...(metric==='sleep_hours'?{hours:value,minutes:'0'}:{value})},null,WELLNESS_NOW).value,Number(value));
});
for(const [metric,value] of [['resting_hr','0'],['resting_hr','301'],['resting_hr','60.5'],['hrv','-1'],['hrv','1001'],['sleep_hours','-0.1'],['sleep_hours','24.1'],['sleep_hours',''],['hrv','NaN']])test('UI rejects '+metric+' '+JSON.stringify(value),()=>{
  assert.throws(()=>wellnessPayload(wellnessFixture(),metric,{date:'2026-11-18',...(metric==='sleep_hours'?{hours:value,minutes:'0'}:{value})},null,WELLNESS_NOW));
});
for(const metric of ['resting_hr','hrv','sleep_hours'])test('app add/edit/delete, history and both exports for '+metric+' while API is off',async t=>{
  const f=writeFixture(t),call=client(f,'owner@example.test',{apiEnabled:false}),value=body(metric);
  assert.equal((await call('daily-metrics','POST',value)).status,200);
  const row=rows(f)[0];assert.equal(row.source_id,'manual');assert.equal(row.observed_at,null);assert.equal(row.value,value.value);
  assert.equal((await call('daily-metrics','POST',value)).status,409);
  assert.equal((await call('daily-metrics/'+row.id,'PUT',{...value,value:value.value+1})).status,200);assert.equal(rows(f)[0].id,row.id);
  const boot=await call('bootstrap');assert.equal(boot.body.api_enabled,false);assert.equal(boot.body.wellness_values[0].id,row.id);assert.equal(boot.body.metric_summary.has_manual_wellness,true);
  const period=await call('measurements?from=2026-11-01&to=2026-11-30');assert.equal(period.status,200);assert.equal(period.body.recap_metric_values[0].id,row.id);
  const exported=await call('export/data.json');assert.match(exported.text,new RegExp(row.id));assert.match(exported.text,/daily_metric_values/);
  const csv=await call('export/daily-metrics.csv');assert.equal(csv.status,200);assert.match(csv.text,new RegExp(row.id));assert.match(csv.text,/manual/);
  const history=await call('coach-changes');const events=history.body.events.filter(e=>e.entity_id===row.id);assert.equal(events.length,2);assert.ok(events.every(e=>e.attribution==='You'));
  assert.equal((await call('daily-metrics/'+row.id,'DELETE')).status,200);assert.equal(rows(f).length,0);
  const deleted=(await call('coach-changes')).body.events.find(e=>e.entity_id===row.id&&e.action==='deleted');assert.ok(deleted);
});
for(const [metric,value] of [['resting_hr',0],['resting_hr',301],['resting_hr',60.5],['hrv',-1],['hrv',1001],['sleep_hours',-1],['sleep_hours',25],['sleep_hours',null]])test('app server rejects '+metric+' '+value+' without any value write',async t=>{
  const f=writeFixture(t),call=client(f);assert.equal((await call('daily-metrics','POST',body(metric,{value}))).status,422);assert.equal(rows(f).length,0);
});
test('HRV type is required, remembered, and locked even after deleting the last HRV value',async t=>{
  const f=writeFixture(t),call=client(f),value=body('hrv');delete value.type;
  assert.equal((await call('daily-metrics','POST',value)).status,422);
  assert.equal((await call('daily-metrics','POST',{...value,type:'RMSSD'})).status,200);
  assert.equal((await call('daily-metrics','POST',{...value,date:'2026-11-15',type:'SDNN'})).status,409);
  assert.equal((await call('daily-metrics/'+rows(f)[0].id,'DELETE')).status,200);
  assert.equal((await call('daily-metrics','POST',{...value,type:'SDNN'})).status,409);
  assert.equal((await call('daily-metrics','POST',{...value,type:'RMSSD'})).status,200);
});
test('app refuses sleep score, future dates, time of day, identity edits and cross-owner edits',async t=>{
  const f=writeFixture(t),call=client(f);
  for(const [value,status] of [[body('sleep_hours',{metric:'sleep_score',unit:'score',scale_max:100}),400],[body('sleep_hours',{date:'2026-11-17'}),422],[body('sleep_hours',{observed_at:'2026-11-16T10:00:00Z'}),400]])assert.equal((await call('daily-metrics','POST',value)).status,status);
  await call('daily-metrics','POST',body());const row=rows(f)[0];
  assert.equal((await call('daily-metrics/'+row.id,'PUT',body('resting_hr',{date:'2026-11-15'}))).status,409);
  assert.equal((await call('daily-metrics/'+row.id,'PUT',body('resting_hr',{timezone:'UTC'}))).status,409);
  const other=client(f,'other@example.test');assert.equal((await other('daily-metrics/'+row.id,'PUT',body())).status,404);assert.equal((await other('daily-metrics/'+row.id,'DELETE')).status,404);assert.equal(rows(f)[0].value,60);
});
for(const role of ['watch','planning'])test(role+' coach reads Manual values and cannot create, edit or delete them',async t=>{
  const f=writeFixture(t),owner=client(f);await owner('daily-metrics','POST',body('hrv'));const id=rows(f)[0].id,link=f.link();
  f.db.sqlite.prepare('UPDATE coach_links SET can_plan=? WHERE id=?').run(role==='planning'?1:0,link);
  const call=client(f,'coach@example.test'),context='coach:'+link;
  const boot=await call('bootstrap','GET',undefined,context);assert.equal(boot.status,200);assert.equal(boot.body.wellness_values[0].id,id);assert.equal(boot.body.view_context.role,role);
  assert.equal((await call('measurements?from=2026-11-01&to=2026-11-30','GET',undefined,context)).status,200);
  for(const [path,method,value] of [['daily-metrics','POST',body()],['daily-metrics/'+id,'PUT',body('hrv')],['daily-metrics/'+id,'DELETE',undefined]])assert.equal((await call(path,method,value,context)).status,403);
  assert.equal(rows(f).length,1);
});
for(const action of ['delete-entries','delete-account'])test(action+' removes Manual values and retained value history',async t=>{
  const f=writeFixture(t),call=client(f);for(const metric of ['resting_hr','hrv','sleep_hours'])await call('daily-metrics','POST',body(metric));
  assert.equal((await call(action,'POST',{confirmation:'DELETE'})).status,200);assert.equal(rows(f).length,0);assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_health_audit WHERE user_id=?').get('owner').n,0);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM metric_sources WHERE user_id=?').get('owner').n,action==='delete-entries'?1:0);
});
test('manual Recap works with API off; Manual counts first even before a main source, and source settings stay hidden',()=>{
  const data=wellnessFixture(),options={now:WELLNESS_NOW,anchor:'2026-11-18'};
  data.daily_metric_values=data.wellness_values;
  assert.match(renderRecap(data,options),/recap-measurements/);assert.match(recapDay(data,'2026-11-18',options),/42 ms · SDNN/);
  assert.doesNotMatch(renderSettings(data,options),/Measurements and sources/);
  data.jabs=[];data.weights=[];data.check_ins=[];assert.equal(recapHistoryStart(data,WELLNESS_NOW),'2026-11-14');
  const row=data.daily_metric_values[0];data.daily_metric_values.push({...row,id:'connected',source_id:'connected',source_kind:'api_key',value:99});
  assert.equal(selectMetric(metricIndex(data),row.local_date,row.metric).effective.source_id,'manual');
  data.metric_sources=[...data.metric_sources,{id:'connected',kind:'api_key',label:'Connected',created_at:1}];
  data.metric_preferences=['weight','sleep_hours','hrv','resting_hr'].map(metric=>({metric,source_id:'connected'}));assert.equal(selectMetric(metricIndex(data),row.local_date,row.metric).effective.source_id,'manual');
});
test('sleep score is absent from all app measurement surfaces even when supplied',()=>{
  const data=wellnessFixture();data.api_enabled=true;data.daily_metric_values=[{id:'score',metric:'sleep_score',source_id:'device',source_kind:'api_key',source_label:'Device',value:81,scale_max:100,unit:'score',local_date:'2026-11-18'}];
  data.daily_metric_values.push(...data.wellness_values);
  for(const html of [renderWellness(data,{now:WELLNESS_NOW}),renderSettings(data),renderRecap(data,{now:WELLNESS_NOW}),recapDay(data,'2026-11-18',{now:WELLNESS_NOW})])assert.doesNotMatch(html,/sleep.?score|81 \/ 100/i);
  assert.throws(()=>renderWellnessForm(data,{metric:'sleep_score'}));assert.throws(()=>wellnessPayload(data,'sleep_score',{}));
});
test('Wellness paging rechecks version and selection and never mutates the input',async()=>{
  const data={metric_version:'v',wellness_values:[{id:'a'}],wellness_cursor:'first'};
  const loaded=await loadWellness(data,async path=>{assert.match(path,/measurements\?wellness_cursor=/);return {metric_version:'v',wellness_values:[{id:'b'}],wellness_cursor:null};});
  assert.deepEqual(loaded.wellness_values.map(r=>r.id),['a','b']);assert.equal(data.wellness_values.length,1);
  await assert.rejects(loadWellness(data,async()=>({metric_version:'changed'})),/Measurements changed/);
  await assert.rejects(loadWellness(data,async()=>{throw Error('must not call');},()=>false),e=>e.stale);
  assert.equal(wellnessClick({dataset:{wellnessNew:'hrv'}},{data:{view_context:{}},canSubmit:()=>true}),true);
});
test('manual server boundary values and concurrent same-day creation retain one value',async t=>{
  const f=writeFixture(t),call=client(f);
  for(const [metric,values] of [['resting_hr',[1,300]],['hrv',[0,1000]],['sleep_hours',[0,24]]]){
    for(let i=0;i<values.length;i++)assert.equal((await call('daily-metrics','POST',body(metric,{value:values[i],date:'2026-11-'+(15-i)}))).status,200);
  }
  const results=await Promise.all([call('daily-metrics','POST',body()),call('daily-metrics','POST',body())]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.equal(rows(f).length,7);
});
test('more than one bounded Wellness page retains every older value and rejects stale cursors',async t=>{
  const f=writeFixture(t),call=client(f);await call('daily-metrics','POST',body());const original=rows(f)[0];
  for(let i=1;i<260;i++){
    const row={...original,id:'older-'+i,local_date:new Date(NOW-i*86400000).toISOString().slice(0,10)};
    f.db.sqlite.prepare(`INSERT INTO daily_metric_values(${Object.keys(row)}) VALUES(${Object.keys(row).map(()=>'?')})`).run(...Object.values(row));
  }
  const boot=(await call('bootstrap')).body;assert.equal(boot.wellness_values.length,256);assert.ok(boot.wellness_cursor);
  const loaded=await loadWellness(boot,async path=>{const result=await call(path);assert.equal(result.status,200);return result.body;});
  assert.equal(loaded.wellness_values.length,260);assert.equal(new Set(loaded.wellness_values.map(r=>r.id)).size,260);assert.equal(loaded.wellness_values[0].local_date,'2026-11-16');
  await call('daily-metrics','POST',body('sleep_hours'));
  assert.equal((await call('measurements?wellness_cursor='+encodeURIComponent(boot.wellness_cursor))).status,409);
});
test('real Wellness form handlers save, edit, preserve failed drafts, guard stale context and confirm deletion',async t=>{
  const previous={FormData:globalThis.FormData,confirm:globalThis.confirm};t.after(()=>Object.assign(globalThis,previous));
  const data=wellnessFixture(),calls=[],submit={disabled:false},error={textContent:''},form={listeners:{},values:{date:'2026-11-15',value:'65'},addEventListener(n,fn){this.listeners[n]=fn;},querySelector:s=>s==='[role="alert"]'?error:submit};
  const close={},dialog={listeners:{},showModal(){this.open=true;},close(){this.open=false;this.listeners.close?.();},addEventListener(n,fn){this.listeners[n]=fn;},querySelector:s=>s==='form'?form:close};
  globalThis.FormData=class{constructor(form){this.values=Object.entries(form.values);}[Symbol.iterator](){return this.values[Symbol.iterator]();}};
  let active=true,fail=false,loaded=0;const context={data,dialogRoot:{innerHTML:'',querySelector:()=>dialog,contains:()=>true},canSubmit:()=>active,api:async(...args)=>{calls.push(args);if(fail)throw Error('manual metric exists');},load:async()=>loaded++,message:()=>{}};
  await logClick({dataset:{wellnessNew:'resting_hr'}},context);assert.equal(dialog.open,true);
  fail=true;await form.listeners.submit({preventDefault(){}});assert.equal(dialog.open,true);assert.match(error.textContent,/already saved/);assert.equal(form.values.value,'65');assert.equal(submit.disabled,false);
  active=false;const before=calls.length;await form.listeners.submit({preventDefault(){}});assert.equal(calls.length,before);
  active=true;fail=false;await form.listeners.submit({preventDefault(){}});assert.equal(dialog.open,false);assert.equal(loaded,1);assert.equal(calls.at(-1)[0],'daily-metrics');assert.equal(calls.at(-1)[1],'POST');assert.equal(calls.at(-1)[2].value,65);
  const item=data.wellness_values.find(row=>row.metric==='resting_hr');
  await logClick({dataset:{wellnessEdit:item.id}},context);await form.listeners.submit({preventDefault(){}});assert.equal(calls.at(-1)[0],'daily-metrics/'+item.id);assert.equal(calls.at(-1)[1],'PUT');assert.equal(calls.at(-1)[2].date,item.local_date);
  globalThis.confirm=()=>false;const count=calls.length;await logClick({dataset:{metricDelete:item.id}},context);assert.equal(calls.length,count);
  globalThis.confirm=()=>true;await logClick({dataset:{metricDelete:item.id}},context);assert.deepEqual(calls.at(-1),['daily-metrics/'+item.id,'DELETE']);
});
test('app Change history hides paused sleep-score events and preserves nearby Manual HRV history',()=>{
  const data=wellnessFixture();data.change_history={events:[
    {entity_kind:'metrics',entity_id:'score',action:'created',after_json:JSON.stringify({metric:'sleep_score',value:81,unit:'score'}),occurred_at:WELLNESS_NOW,attribution:'You'},
    {entity_kind:'metrics',entity_id:'hrv',action:'created',after_json:JSON.stringify({metric:'hrv',value:42,unit:'ms'}),occurred_at:WELLNESS_NOW,attribution:'You'},
    {entity_kind:'imports',entity_id:'import',action:'imported',after_json:JSON.stringify({metrics:['sleep_score','hrv'],days:1,counts:{hrv:{created:1},sleep_score:{created:1}}}),occurred_at:WELLNESS_NOW,attribution:'Device'}
  ]};
  const html=historyPanel(data);assert.doesNotMatch(html,/sleep.?score|81/i);assert.match(html,/HRV/);assert.match(html,/>42</);
});
test('sleep hours and minutes convert to decimal storage and round-trip every allowed minute',()=>{
  const data=wellnessFixture();
  for(const [hours,minutes,value,text] of [[0,0,0,'0 h'],[0,1,1/60,'0 h 1 min'],[7,15,7.25,'7 h 15 min'],[7,30,7.5,'7 h 30 min'],[8,0,8,'8 h'],[23,59,1439/60,'23 h 59 min'],[24,0,24,'24 h']]){
    const payload=wellnessPayload(data,'sleep_hours',{date:'2026-11-18',hours:String(hours),minutes:String(minutes)},null,WELLNESS_NOW);
    assert.equal(payload.value,value);assert.equal(payload.unit,'h');assert.equal(sleepText(payload.value),text);assert.deepEqual(sleepParts(payload.value),{hours,minutes});
    assert.equal(Object.hasOwn(payload,'hours'),false);assert.equal(Object.hasOwn(payload,'minutes'),false);
  }
  for(let total=0;total<=1440;total++){
    const fields={date:'2026-11-18',hours:String(Math.floor(total/60)),minutes:String(total%60)};
    const value=wellnessPayload(data,'sleep_hours',fields,null,WELLNESS_NOW).value,restored=sleepParts(JSON.parse(JSON.stringify(value)));
    assert.equal(restored.hours,Number(fields.hours));assert.equal(restored.minutes,Number(fields.minutes));
  }
});
test('sleep entry rejects invalid whole fields and totals without interpreting decimal hours',()=>{
  const data=wellnessFixture();
  for(const [hours,minutes] of [[24,1],[7,60],[25,0],[-1,0],[0,-1],['7.30',0],[7,'30.5'],['7,30',0],['7e0',0],['',0],[7,''],[null,0],[0,undefined]])
    assert.throws(()=>wellnessPayload(data,'sleep_hours',{date:'2026-11-18',hours,minutes},null,WELLNESS_NOW),/whole hours|more than 24/);
  assert.throws(()=>wellnessPayload(data,'sleep_hours',{date:'2026-11-18',value:'7.30'},null,WELLNESS_NOW),/whole hours/);
  assert.equal(wellnessPayload(data,'sleep_hours',{date:'2026-11-18',hours:'7',minutes:'30',value:'7.30'},null,WELLNESS_NOW).value,7.5);
});
test('sleep dialogs have two whole-number fields and edits restore rounded minutes',()=>{
  const data=wellnessFixture(),options={metric:'sleep_hours',now:WELLNESS_NOW};
  const form=renderWellnessForm(data,options);
  assert.match(form,/<label>Hours<input name="hours" type="number" inputmode="numeric" min="0" max="24" step="1"/);
  assert.match(form,/<label>Minutes<input name="minutes" type="number" inputmode="numeric" min="0" max="59" step="1"/);
  assert.doesNotMatch(form,/name="value"|Sleep \(hours\)/);assert.match(form,/Use the date you woke up\./);assert.match(form,/up to 24 hours in total/);
  for(const [value,hours,minutes] of [[7.35,7,21],[7.999,8,0],[7+1/60,7,1],[24,24,0]]){
    const item={...data.wellness_values.find(row=>row.metric==='sleep_hours'),value},edit=renderWellnessForm(data,{...options,item});
    const fields=Object.fromEntries([...edit.matchAll(/name="(hours|minutes)"[^>]*value="([^"]*)"/g)].map(match=>[match[1],match[2]]));
    assert.deepEqual(fields,{hours:String(hours),minutes:String(minutes)});
    assert.equal(sleepText(wellnessPayload(data,'sleep_hours',fields,item,WELLNESS_NOW).value),sleepText(value));
  }
});
test('imported decimal sleep values round to the nearest minute with hour carry',()=>{
  for(const [value,text] of [[7.25,'7 h 15 min'],[7.30,'7 h 18 min'],[7.35,'7 h 21 min'],[7.508,'7 h 30 min'],[7.509,'7 h 31 min'],[7.999,'8 h'],[23.999,'24 h'],[0.008,'0 h'],[0.009,'0 h 1 min']])
    assert.equal(metricText({metric:'sleep_hours',value,unit:'h'},{}),text);
  assert.equal(metricText({metric:'hrv',value:42,unit:'ms',hrv_type:'SDNN'},{}),'42 ms · SDNN');
  assert.equal(metricText({metric:'resting_hr',value:58,unit:'bpm'},{}),'58 bpm');
});
test('all owner and coach sleep surfaces use duration text without a redundant heading unit',()=>{
  for(const role of ['owner','watch','planning']){
    const data=wellnessFixture(role);data.api_enabled=true;
    const row={...data.wellness_values.find(row=>row.metric==='sleep_hours'),id:'imported-sleep',source_id:'device',source_kind:'api_key',source_label:'Device',value:7.35};
    data.wellness_values=[];data.daily_metric_values=[row];data.metric_sources=[{id:'device',kind:'api_key',label:'Device'}];
    const before=structuredClone(data),options={now:WELLNESS_NOW,anchor:'2026-11-18'};
    const wellness=renderWellness(data,options),week=renderRecap(data,options),month=renderRecap(data,{...options,period:'month'}),day=recapDay(data,'2026-11-18',options);
    for(const html of [wellness,week,month,day]){assert.match(html,/7 h 21 min/);assert.doesNotMatch(html,/7\.35|Sleep <span class="measurement-unit">/);}
    // Tile and History, plus the shared Recap day grid (its cell and spoken cell name).
    const grid=wellness.slice(wellness.indexOf('<section class="panel recap-panel wellness-signals"'),wellness.indexOf('<section class="wellness-history"'));
    assert.equal((wellness.replace(grid,'').match(/7 h 21 min/g)??[]).length,2);assert.equal((grid.match(/7 h 21 min/g)??[]).length,2);
    assert.match(week,/aria-hidden="true">7 h 21 min<\/span>/);assert.match(week,/Sleep, 7 h 21 min\./);
    if(role==='owner')assert.match(renderMetricSettings(data,options),/7 h 21 min/);
    else assert.doesNotMatch(followedShell(shell(wellness,'wellness'),data.view_context,[]),/data-wellness-(new|edit)|data-metric-delete/);
    assert.deepEqual(data,before);
  }
});
test('Change history formats sleep before/after and original values including partial edits',()=>{
  const data=wellnessFixture(),event={entity_kind:'metrics',entity_id:'sleep',action:'edited',occurred_at:WELLNESS_NOW,attribution:'You',identity_json:JSON.stringify({metric:'sleep_hours',local_date:'2026-11-18'}),before_json:JSON.stringify({value:7.35,original_value:7.35,unit:'h',original_unit:'h'}),after_json:JSON.stringify({value:8,original_value:8,unit:'h',original_unit:'h'})};
  for(const role of ['owner','watch','planning']){
    data.view_context=role==='owner'?undefined:{role};data.change_history={events:[event]};
    const html=historyPanel(data);assert.equal((html.match(/7 h 21 min/g)??[]).length,2);assert.equal((html.match(/>8 h</g)??[]).length,2);
    assert.doesNotMatch(html,/7\.35|<dt>Unit<|<dt>Original unit</);
  }
  data.view_context=undefined;data.change_history={events:[{...event,identity_json:null,before_json:JSON.stringify({metric:'sleep_hours',value:7.25,unit:'h'}),after_json:null,action:'deleted'}]};
  assert.match(historyPanel(data),/7 h 15 min/);
});
test('sleep add/edit round-trip retains decimal storage, exports and readable actual history',async t=>{
  const f=writeFixture(t),call=client(f),data=wellnessFixture(),fields={date:'2026-11-16',hours:'7',minutes:'30'};
  const added=wellnessPayload(data,'sleep_hours',fields,null,NOW);assert.equal((await call('daily-metrics','POST',added)).status,200);
  const row=rows(f)[0];assert.equal(row.value,7.5);assert.equal(row.original_value,7.5);assert.equal(row.unit,'h');
  const edit=renderWellnessForm(data,{metric:'sleep_hours',item:row,now:NOW});assert.match(edit,/name="hours"[^>]*value="7"/);assert.match(edit,/name="minutes"[^>]*value="30"/);
  const changed=wellnessPayload(data,'sleep_hours',{hours:'8',minutes:'1'},row,NOW);assert.equal((await call('daily-metrics/'+row.id,'PUT',changed)).status,200);
  const saved=rows(f)[0];assert.deepEqual(sleepParts(saved.value),{hours:8,minutes:1});assert.equal(saved.value,481/60);
  const exported=await call('export/data.json'),csv=await call('export/daily-metrics.csv');assert.ok(exported.text.includes(String(481/60)));assert.ok(csv.text.includes(String(481/60)));
  data.change_history=(await call('coach-changes')).body;const html=historyPanel(data);assert.match(html,/7 h 30 min/);assert.match(html,/8 h 1 min/);assert.doesNotMatch(html,/8\.0166/);
});
test('real sleep submit handler sends decimal hours and preserves invalid whole-field drafts',async t=>{
  const previous=globalThis.FormData;t.after(()=>{globalThis.FormData=previous;});
  const calls=[],submit={disabled:false},error={textContent:''},form={listeners:{},values:{date:'2026-11-16',hours:'24',minutes:'1'},addEventListener(n,fn){this.listeners[n]=fn;},querySelector:s=>s==='[role="alert"]'?error:submit};
  const dialog={listeners:{},showModal(){this.open=true;},close(){this.open=false;this.listeners.close?.();},addEventListener(n,fn){this.listeners[n]=fn;},querySelector:s=>s==='form'?form:{}};
  globalThis.FormData=class{constructor(form){this.values=Object.entries(form.values);}[Symbol.iterator](){return this.values[Symbol.iterator]();}};
  const context={data:wellnessFixture(),dialogRoot:{innerHTML:'',querySelector:()=>dialog,contains:()=>true},api:async(...args)=>calls.push(args),load:async()=>{},message:()=>{}};
  await logClick({dataset:{wellnessNew:'sleep_hours'}},context);await form.listeners.submit({preventDefault(){}});
  assert.equal(calls.length,0);assert.match(error.textContent,/more than 24/);assert.equal(dialog.open,true);assert.equal(form.values.minutes,'1');assert.equal(submit.disabled,false);
  form.values.hours='7';form.values.minutes='30';await form.listeners.submit({preventDefault(){}});
  assert.equal(calls.length,1);assert.equal(calls[0][1],'POST');assert.equal(calls[0][2].value,7.5);assert.equal(dialog.open,false);
});
