import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { importsFixture,IMPORT_NOW,IMPORT_VARIANTS,renderImportPreview } from '../scripts/api-imports-fixtures.mjs';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: Recap's day cells open the shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now});
import { renderSettings } from '../public/lib/render.js';
import { renderWeight,renderHomeWeight,renderWeightReadout,renderLogForm,renderAllLogs } from '../public/lib/logs-ui.js';
import { metricIndex,selectMetric,withEffectiveWeights,weightEntries } from '../public/lib/daily-metrics.js';
import { historyPanel } from '../public/lib/coach-history.js';
import { SHELL_VERSION,SHELL_PATHS } from '../public/lib/shell-cache.js';
import { writeFixture,NOW } from './api-write-fixtures.mjs';
import { appMetricMutation } from '../server/daily-metrics.js';
import { createApp } from '../server/worker.js';
import { historyQuery,historyProjection } from '../server/change-history.js';
const options={now:IMPORT_NOW,anchor:'2026-11-15'};
for(const period of ['week','month'])for(const coach of [false,true])test(`${coach?'coach':'owner'} ${period} attributes daily measurements at the title and explicit missing days`,()=>{
  const data=importsFixture(coach?'coach-'+period:'recap-'+period),html=renderRecap(data,{...options,period});
  assert.match(html,/Measurements/);assert.match(html,/7 h 15 min/);assert.match(html,/42 ms · SDNN/);assert.match(html,/58 bpm/);assert.doesNotMatch(html,/81 \/ 100|Sleep score/);assert.match(html,/Not recorded/);assert.match(html,/Morning Shortcut/);assert.match(html,/Recorded on 5 of/);
  const part=html.slice(html.indexOf('recap-measurements'));
  const focusKeys=[...part.matchAll(/data-recap-cell="([^"]+)"/g)].map(m=>m[1]);assert.ok(focusKeys.length>=21);assert.equal(new Set(focusKeys).size,focusKeys.length);
  // Wellness signals 1 (owner decision): only the Section 11 signal key, help and spoken signal state interpret values.
  assert.match(part,/<h3 class="signal-key-title">Wellness signals<\/h3>/);
  const plain=part.replace(/<h3 class="signal-key-title">[\s\S]*?<p class="fine signal-help">[^<]*<\/p>/,'').replace(/ Wellness signal[^."]*\./g,'');
  assert.doesNotMatch(plain,/average|baseline|normal|abnormal|better|worse|trend|data-form|data-log-new|data-metric-delete/i);
  const day=recapDay(data,'2026-11-15',{...options,period});assert.match(day,/42 ms · SDNN/);assert.match(day,/Morning Shortcut/);
});
test('two automatic sources on one day: the first connected counts, never Choose source, for owner and coach (140a)',()=>{
  const data=importsFixture('choose'),html=renderRecap(data,options);assert.doesNotMatch(html,/Choose source|settings\/measurements/);
  data.view_context={shared_name:'Morgan'};const coach=renderRecap(data,options);assert.doesNotMatch(coach,/Choose source|The owner chooses in Settings/);
  assert.equal(selectMetric(metricIndex(data),'2026-11-15','hrv').effective.source_id,'key:morning');
  data.metric_preferences=['weight','sleep_hours','hrv','resting_hr'].map(metric=>({metric,source_id:'key:second'}));assert.equal(selectMetric(metricIndex(data),'2026-11-15','hrv').effective.value,51);
});
test('off switch and absence of imported values hide new controls and Recap section',()=>{
  const data=importsFixture();data.api_enabled=false;assert.doesNotMatch(renderSettings(data,options),/Measurements and sources|data-form="main-source"/);assert.doesNotMatch(renderRecap(data,options),/recap-measurements/);assert.equal(withEffectiveWeights(data).weights,data.weights);
  data.api_enabled=true;data.daily_metric_values=[];assert.doesNotMatch(renderRecap(data,options),/recap-measurements/);
});
test('Settings lists latest per source; a Main source choice only with two automatic sources; owner only (140a)',()=>{
  for(const kind of ['settings-one','settings-two','settings-missing']){
    const data=importsFixture(kind),html=renderSettings(data,options);assert.match(html,/Measurements and sources/);assert.match(html,/Morning Shortcut/);assert.match(html,/15 Nov 2026/);
    if(kind==='settings-two')assert.match(html,/<form data-form="main-source"><label>Main source<select name="source_id"><option value="key:morning" selected>Morning Shortcut<\/option><option value="key:second">Second device<\/option><\/select><\/label><button>Save main source<\/button><\/form>/);
    else{assert.match(html,/<p>Your own entries always count first\.<\/p>/);assert.doesNotMatch(html,/data-form="main-source"/);}
    assert.doesNotMatch(html,/data-form="metric-preference"|Preferred source|preferred source|No value today|Choose source|stays selected on days/);
    data.view_context={shared_name:'Morgan'};assert.doesNotMatch(renderSettings(data,options),/Measurements and sources|data-form="main-source"/);
  }
});
test('all manual weigh-ins remain editable; selected imports reach owner/coach weight, Overview, graph readout and Entries',()=>{
  const raw=importsFixture('weight'),saved=structuredClone(raw.weights),data=withEffectiveWeights(raw);
  assert.deepEqual(raw.weights,saved);assert.equal(data.weights.filter(w=>w.entry_date==='2026-11-09').length,0);assert.equal(data.weights.filter(w=>w.id.startsWith('manual-')).length,2);
  // 140a: the Manual weigh-ins count on their day even with Morning Shortcut as the main source.
  raw.metric_preferences=['weight','sleep_hours','hrv','resting_hr'].map(metric=>({metric,source_id:'key:morning'}));const selected=withEffectiveWeights(raw);assert.equal(selected.weights.some(w=>w.id==='manual-1'),true);
  assert.equal(selected.weights.filter(w=>w.entry_date==='2026-11-09').length,0,'no imported weight on the Manual day');
  assert.equal(weightEntries(selected).filter(w=>w.id.startsWith('manual-')).length,2);
  for(const html of [renderWeight(selected,options),renderAllLogs(selected,options)])assert.match(html,/Includes data from Morning Shortcut/);
  for(const html of [renderHomeWeight(selected,options),renderWeightReadout(selected)])assert.doesNotMatch(html,/Morning Shortcut/);
  const page=renderWeight(selected,options);assert.match(page,/data-id="manual-1"/);assert.match(page,/data-id="manual-2"/);assert.match(page,/Manual correction/);assert.match(page,/data-metric-delete/);
  const item=selected.weights.find(w=>w.imported);assert.equal(item.occurred_at,'');const form=renderLogForm('weight',selected,{item,now:IMPORT_NOW});assert.match(form,/Manual correction/);assert.match(form,/<p>Your own entry counts for this day\. The imported value is kept\.<\/p>/);assert.doesNotMatch(form,/preferred source/);
  const coach=renderImportPreview({kind:'coach-weight',width:390});assert.match(coach,/Morning Shortcut/);assert.doesNotMatch(coach,/data-metric-delete|data-log-edit|data-log-delete/);
});
test('history has one readable import summary and friendly time zones in retained details',()=>{
  const html=historyPanel(importsFixture('history'));assert.match(html,/Weight, Sleep, HRV for 3 days/);assert.doesNotMatch(html.replace(/<details>[\s\S]*?<\/details>/g,''),/via Morning Shortcut/);
  assert.match(html,/<details><summary>Change details<\/summary><p class="fine">Imported via Morning Shortcut/);assert.match(html,/2 created, 1 updated, 0 unchanged/);assert.match(html,/Copenhagen \(Europe\)/);assert.doesNotMatch(html,/Europe\/Copenhagen/);
});
test('owner app source/deletion operations are unmetered and transactional; off routes and coaches cannot mutate',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true});
  const payload={date:'2026-11-15',timezone:'Europe/Copenhagen',metrics:{weight:{value:81,unit:'kg'}}};
  const pushed=await f.call('/v1/subjects/self/imports/daily',k.key,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});assert.equal(pushed.status,200);
  const usage=f.db.sqlite.prepare('SELECT * FROM api_usage_daily').all(),row=f.db.sqlite.prepare('SELECT * FROM daily_metric_values').get();
  await appMetricMutation({db:f.db,uid:'owner',resource:'metric-preferences',id:'main',method:'PUT',body:{source_id:row.source_id},at:NOW});
  assert.deepEqual(f.db.sqlite.prepare('SELECT * FROM api_usage_daily').all(),usage);
  const off=createApp({apiEnabled:false,authenticate:async()=>({email:'owner@example.test',verified:true}),now:f.now});
  assert.equal((await off.fetch(new Request('https://app.peakfade.com/api/metric-preferences/main',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({source_id:row.source_id})}),f.env)).status,404);
  await assert.rejects(appMetricMutation({db:f.db,uid:'coach',resource:'daily-metrics',id:row.id,method:'DELETE',at:NOW}),e=>e.status===404);
  await appMetricMutation({db:f.db,uid:'owner',resource:'daily-metrics',id:row.id,method:'DELETE',at:NOW});
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM daily_metric_values').get().n,0);assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM metric_preferences').get().n,4);
  const query=historyQuery(f.db,{subject:'?',args:['owner']},new URL('https://example.test/changes'),NOW),history=historyProjection((await query.statement.all()).results,50);
  assert.equal(history.events.filter(e=>e.entity_kind==='imports').length,1);assert.equal(history.events.filter(e=>e.entity_kind==='metric-values').length,0);assert.equal(history.events.find(e=>e.entity_kind==='metrics').attribution,'You');
});
test('72 inert import previews cover both widths/themes, and new public modules are shell allowlisted',()=>{
  assert.equal(IMPORT_VARIANTS.length,72);assert.equal(readdirSync(new URL('../../preview/',import.meta.url)).length,2430);
  for(const variant of IMPORT_VARIANTS){const html=readFileSync(new URL('../../preview/'+variant.name+'.html',import.meta.url),'utf8');assert.match(html,new RegExp('--preview-width:'+variant.width+'px'));assert.match(html,new RegExp('data-theme="'+variant.theme+'"'));assert.doesNotMatch(html,/<script|<form|<iframe|\shref="[#/]/);}
  assert.equal(SHELL_VERSION,'intervals-brands-3');assert.equal(SHELL_PATHS.length,64);for(const file of ['daily-metrics.js','metric-ui.js','wellness-signals.js'])assert.ok(SHELL_PATHS.includes('/lib/'+file));
});
test('every generated preview is free of invalid-value text and imported coach previews have complete banners',()=>{
  const root=new URL('../../preview/',import.meta.url),names=readdirSync(root).filter(name=>name.endsWith('.html'));
  assert.equal(names.length,2430);let coaches=0;
  for(const name of names){
    const html=readFileSync(new URL(name,root),'utf8');
    assert.equal(/undefined|NaN|\[object Object\]/.exec(html)?.[0],undefined,name);
    if(name.startsWith('imports-coach-')){coaches++;assert.match(html,/Viewing Morgan · R9M3/,name);assert.match(html,/Shared as Morgan · Watch only/,name);}
  }
  assert.equal(coaches,20);
});
