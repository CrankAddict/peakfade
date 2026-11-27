import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { shell, renderHome, settingsView } from '../public/lib/render.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: the Plan calendar and Recap cells open the same shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now,staticOpen:options.staticOpen});
const planDay=recapDay;
import { renderWellness } from '../public/lib/wellness.js';
import { renderWeight, renderAllLogs, renderLogForm } from '../public/lib/logs-ui.js';
import { renderPlan } from '../public/lib/planner-ui.js';
import { renderMetricSettings } from '../public/lib/metric-ui.js';
import { followedShell, detail } from '../public/lib/coach-view.js';
import { renderIntervalsSettings, renderIntervalsDeleteDialog, callbackMessage, intervalsNote } from '../public/lib/intervals-ui.js';
import { ATTRIBUTION } from '../public/lib/garmin-ui.js';
import { INTERVALS_GARMIN_NOTE } from '../server/intervals/core.js';
import { mixedData, intervalsOnlyData, intervalsStatus, settingsData, GAP_DAY, INTERVALS_NOW, INTERVALS_VARIANTS, INTERVALS_SCREENS } from '../scripts/intervals-fixtures.mjs';
import { garminValues } from '../scripts/garmin-fixtures.mjs';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';

const NOW=INTERVALS_NOW,opts={now:NOW,period:'week',anchor:'',periodNow:NOW};
const LINE=`<p class="source-attribution">${INTERVALS_GARMIN_NOTE}</p>`,GARMIN=`<p class="source-attribution">${ATTRIBUTION}</p>`;
const count=(html,needle)=>html.split(needle).length-1;
const settings={timezone:'Europe/Copenhagen',time_format:'24'};
const section=(state,extra={},ui={},note=true)=>renderIntervalsSettings({intervals_enabled:true,intervals_note:note?INTERVALS_GARMIN_NOTE:null,settings,intervals:intervalsStatus(state,extra)},{now:NOW,ui});

test('Settings > Connections: not connected, connecting, importing, connected, needs reconnect, disconnect and disconnected',()=>{
  const none=section('none');
  assert.match(none,/<h2 id="intervals-title">Intervals.icu<\/h2>/);assert.match(none,/name="intervals_consent"/);assert.match(none,/<button class="primary" type="submit" disabled>Connect Intervals.icu<\/button>/);
  assert.match(none,/No activities, sleep score or sleep stages\./);assert.match(none,/rMSSD and SDNN are never mixed/);assert.match(none,/The last 90 days when you connect/);
  // 179a: the Shown as text quotes the note from the constant (via intervals_note).
  assert.match(none,/<dt>Shown as<\/dt><dd>Intervals.icu, with &ldquo;May include data from Garmin devices&rdquo; once under the title of each screen with Intervals.icu values<\/dd>/);
  assert.match(section('none',{},{},false),/<dt>Shown as<\/dt><dd>Intervals.icu<\/dd>/);
  assert.match(none,/privacy#intervals/);assert.match(none,/within the permissions you gave each one/);
  assert.match(section('none',{},{consent:true}),/<button class="primary" type="submit">Connect Intervals.icu<\/button>/);
  assert.match(section('none',{},{mode:'connecting',consent:true}),/Opening Intervals.icu…/);
  assert.match(section('importing',{imported_at:null}),/<p class="garmin-state">Importing<\/p>/);
  const active=section('active');
  assert.match(active,/<p class="garmin-state">Connected<\/p>/);assert.match(active,/Imported so far<\/dt><dd>\d+ days of sleep, HRV and resting heart rate · \d+ weights/);
  // 193a: webhooks bring new values; the check is a daily backup. No screen says "about every 2 hours" any more.
  assert.match(active,/New values arrive within minutes, and Peakfade checks Intervals.icu once a day as a backup\./);
  assert.match(none,/<dt>From<\/dt><dd>The last 90 days when you connect\. After that, new values arrive within minutes, and Peakfade checks once a day as a backup\.<\/dd>/);
  for(const html of [none,active,section('importing',{imported_at:null}),section('needs_reconnect'),section('disconnected')])assert.doesNotMatch(html,/2 hours/);
  assert.match(active,/data-intervals-disconnect/);assert.match(active,/data-intervals-delete/);
  assert.match(section('needs_reconnect',{reconnect_reason:'token'}),/can no longer read your Intervals.icu account/);
  assert.match(section('needs_reconnect',{reconnect_reason:'scope'}),/no longer lets Peakfade read your wellness data/);
  assert.match(section('needs_reconnect'),/data-intervals-again/);
  const confirm=section('active',{},{mode:'disconnect'});
  assert.match(confirm,/<strong>Disconnect Intervals.icu\?<\/strong>/);assert.match(confirm,/ends its access at Intervals.icu/);assert.match(confirm,/data-intervals-confirm-disconnect/);
  const gone=section('disconnected',{disconnected_at:NOW-3600000,disconnected_by:'delete_entries'});
  assert.match(gone,/Not connected/);assert.match(gone,/with Delete all entries/);assert.match(gone,/all marked Intervals.icu/);
  assert.match(section('active',{import_floor:'2026-11-20'}),/Days before 20 Nov 2026 are not imported again/);
  // The section never shows a token, the athlete ID or the scope list.
  for(const html of [none,active,confirm,gone])assert.doesNotMatch(html,/test-access|athlete|WELLNESS:READ/);
  // Off, or in coach view: nothing.
  assert.equal(renderIntervalsSettings({settings,intervals:intervalsStatus('active')}),'');
  assert.equal(renderIntervalsSettings({intervals_enabled:true,settings,intervals:intervalsStatus('active'),view_context:{id:'coach:x'}}),'');
});

test('190a, switched on but not configured: one calm line and no Connect button; configured shows the normal connect screen',()=>{
  const LINE_NOT_YET='<p>Intervals.icu is not available yet.</p>',connectButton=/Connect Intervals.icu(?: again)?<\/button>/;
  const off=section('none',{configured:false},{consent:true});
  assert.equal(off,'<section class="panel garmin-settings intervals-settings" id="intervals" aria-labelledby="intervals-title"><h2 id="intervals-title">Intervals.icu</h2>'+LINE_NOT_YET+'</section>');
  assert.doesNotMatch(off,connectButton);assert.doesNotMatch(off,/intervals_consent|data-form/);
  // Configured (true) and unknown (undefined, as in the earlier rounds) keep the normal connect screen.
  for(const configured of [true,undefined]){const html=section('none',{configured});assert.match(html,/name="intervals_consent"/);assert.match(html,connectButton);assert.doesNotMatch(html,/not available yet/);}
  // Values kept after a disconnect stay deletable; Connect again is not offered while it could only fail.
  const gone=section('disconnected',{configured:false,disconnected_at:NOW-3600000,disconnected_by:'user'});
  assert.match(gone,/Not connected/);assert.match(gone,/data-intervals-delete/);assert.ok(gone.includes(LINE_NOT_YET));
  assert.doesNotMatch(gone,connectButton);assert.doesNotMatch(gone,/intervals_consent|tick the box/);
  const again=section('needs_reconnect',{configured:false});
  assert.doesNotMatch(again,/data-intervals-again|Connect again to continue/);assert.match(again,/Intervals.icu is not available yet\. Values already imported stay\./);
  assert.match(again,/data-intervals-disconnect/);assert.match(again,/data-intervals-delete/);
  // A live connection keeps its screen (its pulls simply wait for the secrets).
  assert.equal(section('active',{configured:false}),section('active'));
  // The whole Connections tab: Garmin and the other sections stay; only the Intervals.icu section changes.
  const tab=configured=>settingsView({...settingsData(intervalsStatus('none',{configured,connected_at:null,days:0,weights:0}),{values:false}),garmin_ui:{},intervals_ui:{}},{tab:'connections',now:NOW}).html;
  const notConfigured=tab(false),configured=tab(true);
  assert.ok(notConfigured.includes(LINE_NOT_YET));assert.doesNotMatch(notConfigured,/Connect Intervals.icu<\/button>/);
  assert.match(configured,/Connect Intervals.icu<\/button>/);
  const outside=html=>html.replace(/<section class="panel garmin-settings intervals-settings"[\s\S]*?<\/section>/,'');
  assert.equal(outside(notConfigured),outside(configured));assert.match(outside(configured),/id="garmin"/);
});

test('delete dialog and redirect messages',()=>{
  const status=intervalsStatus('active');
  const connected=renderIntervalsDeleteDialog(status,{staticOpen:true}),gone=renderIntervalsDeleteDialog(status,{connected:false});
  assert.match(connected,/Delete my Intervals.icu data<\/h2>/);assert.match(connected,/imports new days from tomorrow; earlier days are not imported again/);
  assert.doesNotMatch(gone,/imports new days from tomorrow/);assert.match(gone,/Type DELETE to confirm/);
  assert.match(callbackMessage('#settings/intervals-scope'),/without permission to read wellness data/);
  assert.match(callbackMessage('#settings/intervals-error'),/Nothing was saved/);assert.match(callbackMessage('#settings/intervals-linked'),/another Peakfade account/);
  assert.equal(callbackMessage('#settings/garmin-error'),'');
});

test('Settings > Connections places Intervals.icu after Garmin and before Measurements and sources',()=>{
  const html=settingsView(settingsData(intervalsStatus('active')),{tab:'connections',now:NOW}).html;
  assert.ok(html.indexOf('id="garmin"')<html.indexOf('id="intervals"')&&html.indexOf('id="intervals"')<html.indexOf('id="measurements"'));
});

// Independent lines under the title for the external sources shown.
const INTERVALS='<p class="source-attribution">Includes data from Intervals.icu</p>';
const ANY_LINE='<p class="source-attribution">';
const garminOnlyData=note=>{const d=mixedData({note});return withEffectiveWeights({...d,daily_metric_values:garminValues(),weights:[],raw_weights:[]});};
// Both sources, weights too: every other Garmin weight becomes an Intervals.icu weight.
const bothData=note=>{const d=mixedData({note});let n=0;
  const rows=d.daily_metric_values.map(r=>r.metric==='weight'&&n++%2?{...r,id:r.id.replace(/^garmin-/,'intervals-'),source_id:'intervals',source_label:'Intervals.icu'}:r);
  return withEffectiveWeights({...d,daily_metric_values:rows,weights:[],raw_weights:[]});};
const MODES={garmin:garminOnlyData,intervals:note=>intervalsOnlyData({note}),both:bothData};
const SCREENS=[
  ['Wellness',d=>shell(renderWellness(d,opts),'wellness'),'<h1>Wellness</h1>'],
  ['Recap',d=>shell(renderRecap(d,opts),'recap'),'<h1>Recap</h1>'],
  ['day dialog',d=>recapDay(d,GAP_DAY,{...opts,staticOpen:true}),'aria-label="Close dialog">×</button></div>'],
  ['Overview',d=>shell(renderHome(d,{now:NOW}),'home'),'<h1>Overview</h1>'],
  ['Weight',d=>shell(renderWeight(d,{now:NOW}),'weight'),'<h1>Weight</h1>'],
  ['All entries',d=>renderAllLogs(d,{now:NOW,month:'2026-11'}),'<h1>All entries</h1>'],
  ['Plan',d=>renderPlan(d,{now:NOW,month:'2026-11'}),'<h1>Plan</h1>'],
  ['Plan day',d=>planDay(d,'2026-11-19',{now:NOW,staticOpen:true}),'aria-label="Close dialog">×</button></div>'],
  ['quick weight',d=>renderLogForm('weight',d,{now:NOW,quick:true,staticOpen:true}),'aria-label="Close dialog">×</button></div>'],
];
for(const [name,render,title] of SCREENS)test(`179a on ${name}: each displayed source has one title line; the Intervals.icu note can be off`,()=>{
  for(const [mode,make] of Object.entries(MODES))for(const note of [true,false]){
    const html=render(make(note)),label=`${name}, ${mode}, note ${note?'on':'off'}`;
    assert.ok(count(html,GARMIN)<=1&&count(html,LINE)<=1,label);
    if(mode==='garmin'){assert.equal(count(html,GARMIN),1,label);assert.equal(count(html,LINE),0,label);}
    if(mode==='intervals'){assert.equal(count(html,INTERVALS),1,label);assert.equal(count(html,GARMIN),0,label);assert.equal(count(html,LINE),note?1:0,label);}
    if(mode==='both'&&note){
      assert.ok(count(html,ANY_LINE)>=1,label);
      if(count(html,GARMIN))assert.equal(count(html,LINE),0,label);
      if(count(html,GARMIN)&&count(html,INTERVALS))assert.ok(html.includes(GARMIN+INTERVALS),label);
    }
    if(!note)assert.equal(count(html,INTERVALS_GARMIN_NOTE),0,label);
  }
  // Intervals.icu only: the line sits directly under the title; switched off, the same page without it.
  const on=render(MODES.intervals(true)),off=render(MODES.intervals(false)),at=on.indexOf(INTERVALS),head=on.indexOf(title);
  assert.ok(head>=0&&at>head,name+': after the title');
  assert.equal(on.slice(head+title.length,at).replace(/<\/h1>|<\/div>/g,''),'',name+': directly under the title');
  assert.equal(off,on.replace(LINE,''),name);
});
test('179a: with Garmin and Intervals.icu values on one screen, both source names appear together without the note',()=>{
  for(const [name,render] of SCREENS.slice(0,3)){
    const on=render(mixedData({note:true})),off=render(mixedData({note:false}));
    assert.ok(on.includes(GARMIN+INTERVALS),name);assert.equal(count(on,LINE),0,name);assert.equal(on,off,name);
  }
});
test('179a in Settings: the short line stays under Measurements and sources while it lists an Intervals.icu value; Settings has no Garmin line',()=>{
  for(const [mode,make] of Object.entries(MODES))for(const note of [true,false]){
    const html=renderMetricSettings({...make(note),api_enabled:true}),label=`${mode}, note ${note?'on':'off'}`;
    assert.equal(count(html,GARMIN),0,label);assert.equal(count(html,LINE),note&&mode!=='garmin'?1:0,label);
    if(note&&mode!=='garmin')assert.ok(html.startsWith(`<section class="panel measurement-settings" id="measurements"><h2>Measurements and sources</h2>${LINE}`),label);
  }
});

test('179: Intervals.icu list values stay clean, with the line on or off',()=>{
  for(const note of [true,false]){
    const html=renderWellness(mixedData({note}),opts);
    assert.doesNotMatch(html,/· Intervals.icu<\/p>/);
    assert.doesNotMatch(html,/\d+: (Intervals\.icu|Garmin)|<sup>/);
  }
});

test('179: no Intervals.icu values on the screen, no line; Intervals.icu enabled without values changes nothing',()=>{
  const garminOnly=mixedData();garminOnly.daily_metric_values=garminValues();
  const html=renderWellness(garminOnly,opts);assert.equal(count(html,LINE),0);assert.equal(count(html,GARMIN),1);
  const off={...garminOnly,intervals_enabled:undefined,intervals:undefined,intervals_note:undefined};
  assert.equal(renderWellness(garminOnly,opts),renderWellness(off,opts));
  assert.equal(intervalsNote({intervals_enabled:true,intervals_note:''}),'');assert.equal(intervalsNote({intervals_note:INTERVALS_GARMIN_NOTE}),'');
});

test('179a for coaches: the followed person\'s screens follow the same title lines',()=>{
  const coach=mixedData({coach:true}).view_context;
  const mixed=mixedData({coach:true}),mixedHtml=followedShell(shell(renderWellness(mixed,opts),'wellness'),coach,[]);
  assert.ok(mixedHtml.includes(GARMIN+INTERVALS));assert.equal(count(mixedHtml,LINE),0);
  const only=intervalsOnlyData();only.view_context=coach;
  assert.equal(count(followedShell(shell(renderWellness(only,opts),'wellness'),coach,[]),LINE),1);
  const row=only.weights.find(w=>w.source_id==='intervals');
  const dialog=detail(only,'weight',row.id,{staticOpen:true});assert.equal(count(dialog,LINE),1);assert.ok(dialog.includes(INTERVALS+LINE));assert.equal(count(dialog,ANY_LINE),2);
});

test('Measurements and sources: Intervals.icu listed with its values; its SDNN source is not offered as a main source',()=>{
  const data=mixedData();data.metric_sources=[...data.metric_sources,{id:'intervals-sdnn',kind:'provider',label:'Intervals.icu',hrv_type:'SDNN',created_at:data.metric_sources[1].created_at}];
  data.daily_metric_values=[...data.daily_metric_values,{...data.daily_metric_values.find(r=>r.source_id==='intervals'&&r.metric==='hrv'),id:'sdnn-1',source_id:'intervals-sdnn',hrv_type:'SDNN',value:77,original_value:77}];
  const html=renderMetricSettings({...data,api_enabled:true});
  assert.match(html,/<select name="source_id"><option value="garmin">Garmin<\/option><option value="intervals" selected>Intervals.icu<\/option><\/select>/);
  assert.match(html,/77 ms · SDNN/);assert.match(html,/Values from Intervals.icu cannot be edited in Peakfade/);
});

test('previews: every requested Intervals.icu state at 390 and 1440 px, light and dark, with the 179a line in each combination',()=>{
  const kinds=INTERVALS_SCREENS.map(([kind])=>kind);
  for(const kind of ['connect','connecting','connected','reconnect','disconnect','sources','sources-note-off','wellness','wellness-intervals','wellness-intervals-note-off','day','day-intervals','wellness-normal','day-normal','connections-not-configured','connections-configured'])assert.ok(kinds.includes(kind),kind);
  assert.equal(INTERVALS_VARIANTS.length,(kinds.length-4)*4+2+2*2,'the two mixed-normal previews at 390 px light only, the two Connections tabs at 390 px light and 1440 px dark');
  for(const kind of ['connections-not-configured','connections-configured'])assert.deepEqual(INTERVALS_VARIANTS.filter(v=>v.kind===kind).map(v=>[v.width,v.theme]),[[390,'light'],[1440,'dark']],kind);
  for(const v of INTERVALS_VARIANTS){
    const path=new URL(`../../preview/${v.name}.html`,import.meta.url);assert.ok(existsSync(path),v.name);
    const html=readFileSync(path,'utf8');
    assert.match(html,new RegExp(`data-theme="${v.theme}"`));assert.match(html,new RegExp(`--preview-width:${v.width}px`));
    assert.doesNotMatch(html,/<script|<form|href="#/);
    // The day dialog previews show the Recap page under the dialog: at most one line on each.
    // The connect screens quote the note once in "Shown as" (not an attribution line).
    const notes={'wellness-intervals':1,'day-intervals':2,sources:1,connected:1,weight:1,overview:1,connect:1,'connect-scope':1,'connections-configured':1}[v.kind]??0;
    assert.equal(count(html,INTERVALS_GARMIN_NOTE),notes,v.name);
    const garmin={wellness:1,recap:1,day:2,'wellness-normal':1,'day-normal':2}[v.kind]??0;
    assert.equal(count(html,GARMIN),garmin,v.name);
    assert.equal(count(html,ANY_LINE),count(html,LINE)+count(html,GARMIN)+count(html,INTERVALS),v.name);
  }
});

test('193a previews: the connect and connected screens say new values arrive within minutes with a daily backup check; no preview says "2 hours"',()=>{
  const page=name=>readFileSync(new URL(`../../preview/intervals-${name}.html`,import.meta.url),'utf8');
  for(const v of INTERVALS_VARIANTS)assert.doesNotMatch(page(`${v.kind}-${v.width}-${v.theme}`),/every 2 hours/,v.name);
  for(const name of ['connect-390-light','connect-1440-dark','connections-configured-390-light'])
    assert.match(page(name),/The last 90 days when you connect\. After that, new values arrive within minutes, and Peakfade checks once a day as a backup\./,name);
  for(const name of ['connected-390-light','connected-1440-dark'])
    assert.match(page(name),/New values arrive within minutes, and Peakfade checks Intervals\.icu once a day as a backup\./,name);
});

test('191a preview: the mixed-source day shows an assessed sleep pattern, no longer "16 of 28 recorded"',()=>{
  const html=readFileSync(new URL('../../preview/intervals-day-normal-390-light.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/of 28 recorded|Not assessed/);
  assert.match(html,/Repeated short sleep was not seen in the last three nights \(your usual: 7 h \d+ min, the middle of 28 earlier nights\)\./);
});
