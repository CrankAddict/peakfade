import test from 'node:test';
import assert from 'node:assert/strict';
import { renderWellness } from '../public/lib/wellness.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: the Plan calendar and Recap cells open the same shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now,staticOpen:options.staticOpen});
const planDay=recapDay;
import { renderHome } from '../public/lib/render.js';
import { renderWeight, renderAllLogs } from '../public/lib/logs-ui.js';
import { renderPlan } from '../public/lib/planner-ui.js';
import { renderMetricSettings } from '../public/lib/metric-ui.js';
import { renderGarminSettings, renderCyclePanel, ATTRIBUTION } from '../public/lib/garmin-ui.js';
import { detail } from '../public/lib/coach-view.js';
import { logbookData, GARMIN_NOW } from '../scripts/garmin-fixtures.mjs';

// Garmin label once (116c): one "Includes data from Garmin" line directly under
// the title of each screen or dialog with a Garmin value, raw or derived, and no
// other Garmin label there. Synthetic values only.
const LINE='<p class="source-attribution">Includes data from Garmin</p>';
const ZONE='Europe/Copenhagen',SAT=Date.parse('2026-11-21T12:00:00Z'),UNITS={resting_hr:'bpm',hrv:'ms',sleep_hours:'h'};
const value=(source,metric,day,v,extra={})=>({id:`${source}-${metric}-${day}${extra.hrv_type??''}`,source_id:source,source_kind:source==='garmin'?'provider':'manual',source_label:source==='garmin'?'Garmin':'Manual',
  metric,local_date:day,timezone:ZONE,value:v,unit:UNITS[metric],hrv_type:null,...extra});
const person=(values,extra={})=>({settings:{timezone:ZONE,time_format:'24',weight_unit:'kg'},check_ins:[],weights:[],jabs:[],choices:[],substances:[],sites:[],effect_types:[],plans:[],occurrence_overrides:[],
  api_enabled:true,garmin_enabled:true,daily_metric_values:values,metric_preferences:[],garmin_cycles:[],garmin_cycle_days:[],garmin_pregnancy:null,...extra});
const MANUAL_WEIGHT=Object.freeze({id:'manual-w',occurred_at:'2026-11-20T06:30:00Z',kg:81.4,timezone:ZONE,source:'manual',notes:'',date_only:0});
const wellnessOpts={now:SAT,periodNow:SAT},recapOpts={now:SAT,period:'week',anchor:''};
// What a reader sees: no tags, no attributes (accessible names) and no chart tooltips.
const visible=html=>html.replace(/<title>[\s\S]*?<\/title>/g,' ').replace(/<[^>]*>/g,' ');
const lines=html=>(html.match(/class="source-attribution"/g)??[]).length;
const garminWords=html=>(visible(html).match(/Garmin/g)??[]).length;
const underTitle=(html,title)=>assert.ok(html.startsWith(`<header class="page-heading${title==='Overview'?' overview-heading':''}"><div class="heading-title"><h1>${title}</h1>${LINE}</div>`),title);
const underDialogTitle=(html,name)=>assert.match(html,new RegExp(`^<dialog[^>]*>(?:(?!<div class="dialog-heading">)[\\s\\S])*<div class="dialog-heading"><h2[^>]*>[^<]*</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>${LINE}`),name);
// Exactly one line, and no section, card or row label, derived line or "· Garmin" suffix.
function once(html,name){
  assert.equal(lines(html),1,name);
  assert.doesNotMatch(html,/derived-attribution|device-sourced/,name);
  assert.doesNotMatch(visible(html),/· Garmin(?![\w'])/,name);
  assert.doesNotMatch(html,/class="measurement-source">Garmin</,name);
  assert.doesNotMatch(html,/<p class="fine">Garmin<\/p>|Garmin from \d/,name);
}
function none(html,name){
  assert.equal(lines(html),0,name);
  assert.doesNotMatch(html,/derived-attribution/,name);
}

test('one Garmin value: Wellness shows one line under its title instead of seven labels',()=>{
  const html=renderWellness(person([value('garmin','resting_hr','2026-11-21',47)],{weights:[{...MANUAL_WEIGHT}]}),wellnessOpts);
  assert.equal(ATTRIBUTION,'Includes data from Garmin');
  underTitle(html,'Wellness');once(html,'Wellness');
  assert.equal(garminWords(html),1);
  // The Measurements header no longer sits over the manual weight as if it were Garmin data.
  assert.match(html,/<h2 id="wellness-summary-title">Measurements<\/h2><ul class="wellness-tiles">/);
  assert.match(html,/data-wellness-tile="resting_hr"><h3>Resting heart rate<\/h3><p class="wellness-tile-value">47 bpm<\/p><p class="fine">21 Nov 2026<\/p>/);
  assert.match(html,/<h2 id="wellness-signals-title">Wellness signals<\/h2><p class="fine">The Recap day grid/);
  assert.match(html,/<h2 id="measurements-title">Measurements<\/h2><div class="measurement-metrics">/);
  assert.match(html,/Recorded on 1 of 7 days<\/p>/);
  assert.match(html,/<p class="entry-subject">47 bpm<\/p><p class="entry-date">21 Nov 2026<\/p>/);
  // Grid names keep the value and signal, with attribution at the title.
  assert.match(html,/aria-label="21 Nov: Resting heart rate, 47 bpm\./);
});

test('mixed Garmin and manual values: one line and clean rows for both sources',()=>{
  const data=person([value('garmin','resting_hr','2026-11-20',47),value('manual','resting_hr','2026-11-21',49),value('manual','sleep_hours','2026-11-21',7.5),value('garmin','sleep_hours','2026-11-20',7.25)],{weights:[{...MANUAL_WEIGHT}]});
  const wellness=renderWellness(data,wellnessOpts);
  underTitle(wellness,'Wellness');once(wellness,'Wellness');
  assert.match(wellness,/data-wellness-tile="sleep_hours"><h3>Sleep<\/h3><p class="wellness-tile-value">7 h 30 min<\/p><p class="fine">21 Nov 2026<\/p>/);
  assert.match(wellness,/<p class="entry-subject">49 bpm<\/p><p class="entry-date">21 Nov 2026<\/p>/);
  assert.match(wellness,/<p class="entry-subject">47 bpm<\/p><p class="entry-date">20 Nov 2026<\/p>/);
  assert.match(wellness,/Recorded on 2 of 7 days<\/p>/);
  assert.doesNotMatch(wellness,/<sup>|1: Garmin|2: Garmin/);
  const recap=renderRecap(data,recapOpts);
  underTitle(recap,'Recap');once(recap,'Recap');
  const day=recapDay(data,'2026-11-20',recapOpts);
  underDialogTitle(day,'day dialog');assert.equal(lines(day),1);
  // 418a: the Wellness signals line already has the value and its source, so Measurements leaves it out.
  assert.match(day,/<dt>Resting heart rate<\/dt><dd><span class="signal-badge[^"]*">(?:(?!<\/dd>)[\s\S])*47 bpm · Garmin\./);
  assert.doesNotMatch(day,/<span>47 bpm<\/span><span class="measurement-source">/);
});

test('derived-only Garmin influence: a signal colour from a Garmin value still gets the line',()=>{
  // Manual SDNN is the shown HRV each day; Section 11 reads the Garmin RMSSD for the colour.
  const days=['2026-11-15','2026-11-16','2026-11-17','2026-11-18','2026-11-19','2026-11-20','2026-11-21'];
  const manual=days.map((d,i)=>value('manual','hrv',d,40+i,{hrv_type:'SDNN'})),garmin=days.map((d,i)=>value('garmin','hrv',d,50+(i%3),{hrv_type:'RMSSD'}));
  const data=person([...manual,...garmin]),recap=renderRecap(data,recapOpts),day=recapDay(data,'2026-11-21',recapOpts);
  assert.match(recap,/data-recap-cell="measurement-hrv-2026-11-21"[^>]*aria-label="[^"]*HRV, 46 ms · SDNN\. Wellness signal from 50 ms · RMSSD:/);
  assert.doesNotMatch(visible(recap.replace(/<header[\s\S]*?<\/header>/,'')),/Garmin/);
  underTitle(recap,'Recap');once(recap,'Recap');
  underDialogTitle(day,'day dialog');assert.equal(lines(day),1);
  assert.match(day,/<dt>HRV<\/dt><dd><span>46 ms · SDNN<\/span><span class="measurement-source">Manual<\/span><\/dd>/);
  assert.match(day,/<dt>HRV<\/dt><dd><span class="signal-badge[^"]*">[\s\S]*?<\/span> 50 ms · RMSSD · Garmin\. 7-day normal/);
  // Nearby case: without the Garmin values the same views show no line.
  const plain=person(manual);
  none(renderRecap(plain,recapOpts),'Recap');none(recapDay(plain,'2026-11-21',recapOpts),'day dialog');
  assert.equal(garminWords(renderRecap(plain,recapOpts)),0);
});

test('no Garmin value: screens and dialogs show no line, and it follows the data',()=>{
  const manual=person([value('manual','resting_hr','2026-11-21',49)],{weights:[{...MANUAL_WEIGHT}]});
  const wellness=renderWellness(manual,wellnessOpts);
  none(wellness,'Wellness');assert.ok(wellness.startsWith('<header class="page-heading"><h1>Wellness</h1></header>'));assert.equal(garminWords(wellness),0);
  none(renderRecap(manual,recapOpts),'Recap');
  // A day without Garmin values: no line in its dialog, while the week has one.
  const week=person([value('garmin','resting_hr','2026-11-20',47),value('manual','sleep_hours','2026-11-21',7.5)]);
  underTitle(renderRecap(week,recapOpts),'Recap');
  underDialogTitle(recapDay(week,'2026-11-20',recapOpts),'Garmin day');
  none(recapDay(week,'2026-11-21',recapOpts),'manual day');
  // All entries: only while the list can show Garmin weights.
  const book=logbookData();
  underTitle(renderAllLogs(book,{now:GARMIN_NOW,month:'2026-11'}),'All entries');
  underTitle(renderAllLogs(book,{now:GARMIN_NOW,month:'2026-11',filter:'weight'}),'All entries');
  const doses=renderAllLogs(book,{now:GARMIN_NOW,month:'2026-11',filter:'jab'});
  none(doses,'All entries, Doses');assert.ok(doses.startsWith('<header class="page-heading"><h1>All entries</h1></header>'));
  // 410a: the Plan calendar opens the shared day view, which also shows the day's Garmin body values,
  // so a day with no Garmin weight still gets its one line; a manual-only day (above) gets none.
  const plan18=planDay(book,'2026-11-18',{now:GARMIN_NOW,staticOpen:true});underDialogTitle(plan18,'Plan day 18 Nov');assert.equal(lines(plan18),1);
  assert.doesNotMatch(plan18,/data-id="garmin-2026-11-18-weight"/,'no Garmin weight that day');
  // Overview with manual weights only and no Garmin wellness values: Body status 3 adds
  // today's Body status line, which counts as a Garmin-derived value when it uses one.
  const home=renderHome({...book,daily_metric_values:book.daily_metric_values.filter(r=>r.source_id!=='garmin'),weights:book.raw_weights},{now:GARMIN_NOW});
  none(home,'Overview');assert.ok(home.startsWith('<header class="page-heading overview-heading"><h1>Overview</h1>'));
  // Manual weights, but today's Body status from Garmin values: the one line under the title (116c).
  const derived=renderHome({...book,daily_metric_values:book.daily_metric_values.filter(r=>r.metric!=='weight'),weights:book.raw_weights},{now:GARMIN_NOW});
  underTitle(derived,'Overview');once(derived,'Overview, Body status from Garmin');assert.match(derived,/class="body-status-line"/);
  // Garmin switched off: no line anywhere, as before.
  const off=person([value('garmin','resting_hr','2026-11-21',47)],{garmin_enabled:false,api_enabled:true});
  for(const html of [renderWellness(off,wellnessOpts),renderRecap(off,recapOpts),recapDay(off,'2026-11-21',recapOpts)])none(html,'switch off');
});

test('every other view with Garmin values carries its own single line under its title',()=>{
  const opts={now:GARMIN_NOW,period:'week',anchor:'2026-11-15',periodNow:GARMIN_NOW};
  const pages={Wellness:renderWellness(logbookData(),opts),Recap:renderRecap(logbookData(),opts),Overview:renderHome(logbookData(),{now:GARMIN_NOW}),
    Weight:renderWeight(logbookData(),{now:GARMIN_NOW}),'All entries':renderAllLogs(logbookData(),{now:GARMIN_NOW,month:'2026-11'}),Plan:renderPlan(logbookData(),{now:GARMIN_NOW,month:'2026-11'})};
  for(const [title,html] of Object.entries(pages)){underTitle(html,title);once(html,title);}
  assert.equal(garminWords(pages.Overview),1);assert.equal(garminWords(pages.Weight),1);assert.equal(garminWords(pages.Plan),1);
  assert.match(pages.Weight,/<h2>Change<\/h2><dl class="weight-facts">/);
  assert.match(pages.Weight,/<p class="weight-latest" aria-label="Latest weight">82.6\u00a0kg<\/p><div id="weight-chart"/);
  assert.match(pages.Weight,/<section class="panel weight-entries"><h2>Entries<\/h2><div class="entry-list-container">/);
  assert.match(pages.Overview,/<p class="weight-now" aria-label="Latest weight">82.6\u00a0kg<\/p><p class="weight-context fine">[^<]* since start · [^<·]*<\/p><button/);
  assert.match(pages.Plan,/data-id="garmin-2026-11-19-weight"><span class="entry-heading"><span class="log-entry-title"><strong>Weight<\/strong> · <span class="entry-unit">82.6\u00a0kg<\/span><\/span>/);
  const dialogs={'day dialog':recapDay(logbookData(),'2026-11-15',{...opts,staticOpen:true}),'ovulation day':recapDay(logbookData(),'2026-10-30',{...opts,anchor:'2026-10-30',staticOpen:true}),
    'pregnancy day':recapDay(logbookData({pregnant:true}),'2026-11-19',{...opts,anchor:'',staticOpen:true}),'Plan day':planDay(logbookData(),'2026-11-19',{now:GARMIN_NOW,staticOpen:true})};
  for(const [name,html] of Object.entries(dialogs)){underDialogTitle(html,name);assert.equal(lines(html),1,name);}
  // Cycle and pregnancy displays keep their own wording, without a label of their own.
  const cycle=renderCyclePanel(logbookData(),{now:GARMIN_NOW});
  assert.equal(lines(cycle),0);assert.match(cycle,/Garmin's phase: Follicular/);assert.match(cycle,/Started 14 Nov 2026 · period 5 days<\/p>/);
  // A coach's view of one Garmin weight: the line and the entry source.
  const coach=logbookData({coach:true}),view=detail(coach,'weight','garmin-2026-11-19-weight',{staticOpen:true});
  assert.match(view,new RegExp(`<h2 id="view-detail-title">Weight</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>${LINE}<dl class="view-details">`));
  assert.equal(lines(view),1);assert.match(view,/<dt>Source<\/dt><dd class="notes">Garmin<\/dd>/);
  none(detail(coach,'weight','manual-w2',{staticOpen:true}),'manual weight detail');
  // "Since start" from a first Garmin weight to a later manual one is derived from Garmin too.
  const book=logbookData(),later=[{id:'manual-w3',occurred_at:'2026-11-19T18:00:00Z',kg:82.2,timezone:ZONE,source:'manual',notes:'',date_only:0}];
  const home=renderHome({...book,weights:later,raw_weights:later},{now:GARMIN_NOW});
  assert.match(home,/aria-label="Latest weight">82.2\u00a0kg<\/p><p class="weight-context fine">-2.4\u00a0kg since start · /);
  underTitle(home,'Overview');once(home,'Overview');
  none(renderHome({...book,weights:later,raw_weights:later,daily_metric_values:book.daily_metric_values.filter(r=>r.source_id!=='garmin')},{now:GARMIN_NOW}),'Overview, manual only');
});

test('Settings names Garmin as a source without repeated labels; Connect explains the single line',()=>{
  const data=logbookData(),sources=renderMetricSettings(data,{now:GARMIN_NOW});
  none(sources,'Measurements and sources');
  // 140a: one automatic source, so one rule line and no Main source choice.
  assert.match(sources,/<h2>Measurements and sources<\/h2><p>Your own entries always count first\.<\/p>/);
  assert.match(sources,/<li><strong>Garmin<\/strong><span>57 bpm · 19 Nov 2026<\/span><\/li>/);
  assert.doesNotMatch(sources,/data-form="main-source"|<option/);
  assert.match(sources,/Values from Garmin cannot be edited in Peakfade\. To correct one, add your own value for that day, or correct it in Garmin Connect\./);
  const connect=renderGarminSettings({...data,garmin:{state:'none'}},{now:GARMIN_NOW});
  assert.match(connect,/<dt>Shown as<\/dt><dd>Garmin, once under the title of each screen with Garmin values<\/dd>/);
  assert.doesNotMatch(connect,/next to every value/);none(connect,'Connect');
  // The permission-check state shows no Garmin value and keeps its wording, without a line.
  const checking=renderGarminSettings({...data,garmin:{state:'checking',connected_at:GARMIN_NOW-60000,last_received_at:null,shared_with:0,grants:1}},{now:GARMIN_NOW});
  assert.match(checking,/<p class="garmin-state">Checking what Garmin shares<\/p>/);none(checking,'Checking');
});
