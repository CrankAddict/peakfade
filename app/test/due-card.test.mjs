import test from 'node:test';
import * as logsController from '../public/lib/logs-controller.js';
import * as logsUI from '../public/lib/logs-ui.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { dueOccurrences, isDue, nextDueDelay } from '../public/lib/due.js';
import { renderDueCard, oralLogPayload, restoreSkipped, createDueController, watchDue } from '../public/lib/due-ui.js';
import { renderHome, renderJabForm } from '../public/lib/render.js';
import { renderMoveForm } from '../public/lib/planner-ui.js';
import { occurrence, occurrenceStatus, wallInstant } from '../public/lib/planner.js';
import { SHELL_PATHS, SHELL_VERSION, shellPath, cacheable } from '../public/lib/shell-cache.js';
import { createApiClient } from '../public/lib/session.js';
import { dueFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';

const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
const dueAt=(date,time='08:00',zone='Europe/Copenhagen',extra={})=>({id:'p:'+date,at:wallInstant(date,time,zone),timezone:zone,status:'planned',clock_gap:false,...extra});
test('due includes the exact instant and seven-local-day edge, excludes either adjacent millisecond',()=>{
  const o=dueAt('2030-03-14'),now=o.at;
  assert.equal(isDue(o,now-1),false);assert.equal(isDue(o,now),true);
  const edge=dueAt('2030-03-07');assert.equal(isDue(edge,now),true);assert.equal(isDue({...edge,at:edge.at-1},now),false);
  assert.equal(isDue(edge,now+1),false);
  assert.equal(occurrenceStatus({...edge,at:edge.at-1},now),'Not logged');
});
test('seven-day window follows each plan zone across spring/fall DST and fractional offsets',()=>{
  for(const [zone,date,old] of [['Europe/Copenhagen','2030-04-01','2030-03-25'],['Europe/Copenhagen','2030-10-28','2030-10-21'],['America/New_York','2030-03-12','2030-03-05'],['Asia/Kathmandu','2030-03-14','2030-03-07'],['Pacific/Kiritimati','2030-03-14','2030-03-07']]){
    const now=wallInstant(date,'08:00',zone),edge=dueAt(old,'08:00',zone);
    assert.equal(isDue(edge,now),true,zone);assert.equal(isDue({...edge,at:edge.at-1},now),false,zone);
  }
  const data=dueFixture();data.settings.timezone='Pacific/Honolulu';assert.equal(dueOccurrences(data,FIXTURE_NOW).length,1);
});
test('both lower-bound folds qualify; a future fold and clock gaps do not',()=>{
  const zone='Europe/Copenhagen',now=wallInstant('2030-11-03','02:30',zone);
  for(const fold of ['earlier','later'])assert.equal(isDue(dueAt('2030-10-27','02:30',zone,{at:wallInstant('2030-10-27','02:30',zone,fold)}),now),true);
  const later=dueAt('2030-10-27','02:30',zone,{at:wallInstant('2030-10-27','02:30',zone,'later')});
  assert.equal(isDue(later,wallInstant('2030-10-27','02:30',zone,'earlier')),false);
  const data=dueFixture();data.plans[0]={...data.plans[0],start_date:'2030-03-31',local_time:'02:30'};
  assert.equal(occurrence(data.plans[0],'2030-03-31').clock_gap,true);
  assert.deepEqual(dueOccurrences(data,wallInstant('2030-04-01','12:00',zone)),[]);
});
test('due expansion handles moved-in/out, skipped, done, linked, steps and deterministic oldest order',()=>{
  const data=dueFixture('group'),before=structuredClone(data),rows=dueOccurrences(data,FIXTURE_NOW);
  assert.equal(rows.length,6);assert.ok(rows.every((o,i)=>!i||o.at>=rows[i-1].at));assert.deepEqual(data,before);
  const p=data.plans[0];p.start_date='2030-02-01';p.max_count=1;p.steps=[{from_date:'2030-02-01',dose:4}];
  data.occurrence_overrides=[{plan_id:p.id,original_date:p.start_date,scheduled_at:'2030-03-13T07:00:00.000Z',status:'planned'}];
  let moved=dueOccurrences(data,FIXTURE_NOW)[0];assert.equal(moved.original_date,'2030-02-01');assert.equal(moved.dose,4);
  for(const change of [{status:'skipped'},{status:'done'},{logged_jab_id:'j'},{scheduled_at:'2030-03-15T07:00:00.000Z'}]){
    const copy=structuredClone(data);Object.assign(copy.occurrence_overrides[0],change);assert.ok(!dueOccurrences(copy,FIXTURE_NOW).some(o=>o.plan_id===p.id));
  }
  data.plans.push({...data.plans[1],id:'a-tie'});const tied=dueOccurrences(data,FIXTURE_NOW).slice(1);assert.deepEqual(tied.map(o=>o.plan_id),['a-tie','due-injection']);
});
test('ended/replaced plans retain eligible history without duplicating fulfilled descendants',()=>{
  const data=dueFixture();const p=data.plans[0];p.valid_until_at='2030-03-14T08:00:00.000Z';p.active=0;
  assert.equal(dueOccurrences(data,FIXTURE_NOW).length,1);
  p.valid_until_at='2030-03-14T06:00:00.000Z';assert.deepEqual(dueOccurrences(data,FIXTURE_NOW),[]);
  data.plans.push({...p,id:'replacement',active:1,valid_until_at:null,replaces_id:p.id});
  data.occurrence_overrides=[{plan_id:p.id,original_date:p.start_date,status:'done',logged_jab_id:'early'}];
  assert.deepEqual(dueOccurrences(data,FIXTURE_NOW),[]);
});
test('one card above Level, three oldest rows, expansion, app dates and no added visible dose label',()=>{
  const data=dueFixture('group'),html=renderDueCard(data,{now:FIXTURE_NOW});
  assert.equal((html.match(/class="due-row"/g)||[]).length,3);assert.match(html,/>Show all 6</);
  assert.equal((html.match(/Did you take it\?/g)||[]).length,1);
  assert.equal((html.match(/class="primary"/g)||[]).length,3);assert.doesNotMatch(html.replace(/<[^>]+>/g,''),/dose/i);
  assert.match(html,/Sun 10 Mar · 08:00/);
  assert.equal((renderDueCard(data,{now:FIXTURE_NOW,expanded:true}).match(/class="due-row"/g)||[]).length,6);
  assert.doesNotMatch(renderDueCard(data,{now:FIXTURE_NOW,expanded:true}),/Show \d+ more/);
  const home=renderHome(data,{now:FIXTURE_NOW});assert.ok(home.indexOf('id="due-title"')<home.indexOf('id="level-now"'));
  assert.equal(renderDueCard({...data,plans:[]},{now:FIXTURE_NOW}),'');
  data.settings.time_format='12';assert.match(renderDueCard(data,{now:FIXTURE_NOW}),/8:00 am/);
  data.choices.find(m=>m.id==='rybelsus').name='<Medicine & name>';assert.match(renderDueCard(data,{now:FIXTURE_NOW}),/&lt;Medicine &amp; name&gt;/);
});
test('oral payload preserves planned instant, amount, zone, notes and the shared supply defaults',()=>{
  const data=dueFixture(),o={...dueOccurrences(data,FIXTURE_NOW)[0],notes:'Saved plan note'};
  data.vials.push({id:'other',type:'Other',active:1,name:'Other item',pieces:20});
  data.jab_supply_uses=[{jab_id:'oral-preview',supply_id:'other'}];
  const body=oralLogPayload(data,o,FIXTURE_NOW),form=renderJabForm(data,{occurrence:o,now:FIXTURE_NOW});
  assert.deepEqual(body.jab,{occurred_at:'2030-03-14T07:00:00.000Z',timezone:'Europe/Copenhagen',medication_id:'rybelsus',dose:6,site_id:null,notes:'Saved plan note',vial_id:'preview-pack',used_supply_ids:['other']});
  assert.match(form,/value="preview-pack" selected/);assert.match(form,/value="other" checked/);assert.match(form,/name="dose"[^>]*value="6"/);
  data.jabs.unshift({...data.jabs[0],id:'newer-empty',occurred_at:'2030-03-14T10:00:00Z'});
  assert.deepEqual(oralLogPayload(data,o,FIXTURE_NOW).jab.used_supply_ids,[]);
});

function localController(data=dueFixture(),overrides={}) {
  const calls=[],dialogs=[];let changes=0;
  const o=dueOccurrences(data,FIXTURE_NOW)[0];
  const controller=createDueController({getData:()=>data,now:()=>FIXTURE_NOW,changed:()=>changes++,openJab:(...args)=>dialogs.push(args),refresh:async()=>{},
    api:async(...args)=>{calls.push(args);return args[1]==='POST'?{logged_jab_id:'saved'}:o;},...overrides});
  return {controller,data,o,calls,dialogs,changes:()=>changes};
}
test('injection Taken and every Other time open the existing prefilled dialog without a write',async()=>{
  for(const [kind,action] of [['jab','taken'],['jab','other'],['pill','other']]){
    const h=localController(dueFixture(kind));await h.controller.answer(h.o.id,action);
    assert.equal(h.dialogs.length,1);assert.deepEqual(h.dialogs[0],[null,h.o]);assert.equal(h.calls.length,1);assert.equal(h.calls[0][1],undefined);
    const form=renderJabForm(h.data,{occurrence:h.o,now:FIXTURE_NOW});assert.match(form,/Mark as taken/);
    // 484: the site is offered and optional.
    if(kind==='jab'){assert.match(form,/<select name="site_id"><option value="" selected>No site</);assert.match(form,/name="pain"/);}
  }
});
test('busy starts before fresh read, disables every card action and rejects rapid or delayed double taps',async()=>{
  let release;const gate=new Promise(r=>release=r),h=localController(undefined,{api:async(...args)=>{h.calls.push(args);if(!args[1]){await gate;return h.o;}return {logged_jab_id:'saved'};}});
  const first=h.controller.answer(h.o.id,'taken');assert.equal(h.controller.state.busy,true);
  const html=renderDueCard(h.data,{now:FIXTURE_NOW,...h.controller.state});assert.equal((html.match(/ disabled/g)||[]).length,3);
  await h.controller.answer(h.o.id,'taken');assert.equal(h.calls.length,1);release();await first;
  await h.controller.answer(h.o.id,'taken');assert.equal(h.calls.filter(c=>c[1]==='POST').length,1);
  assert.equal(h.controller.state.busy,false);assert.match(renderDueCard(h.data,{now:FIXTURE_NOW,...h.controller.state}),/Logged · 08:00/);
  assert.doesNotMatch(renderDueCard(h.data,{now:FIXTURE_NOW,...h.controller.state}),/data-due-action/);
});
test('stale changed or answered occurrence requires review and cannot log different values',async()=>{
  for(const change of [{status:'done'},{status:'skipped'},{dose:99},{medication_id:'ozempic'},{scheduled_at:'2030-03-13T07:00:00Z'}]){
    let refreshed=0;const h=localController(undefined,{api:async(...args)=>{h.calls.push(args);return {...h.o,...change};},refresh:async()=>refreshed++});
    await h.controller.answer(h.o.id,'taken');assert.equal(refreshed,1);assert.equal(h.calls.length,1);assert.match(h.controller.state.error,/Plan changed/);
  }
});
test('offline read/write failures keep the row, report Offline, lock further actions and never queue',async()=>{
  for(const failOn of ['read','write']){
    let fetches=0;
    const session=createApiClient({fetch:async(_path,options)=>{fetches++;if(failOn==='read'||options.method==='POST')throw new TypeError('offline');return Response.json(h.o);}});
    const h=localController(undefined,{api:session.api,canSubmit:()=>session.status==='ready'});
    await h.controller.answer(h.o.id,'taken');assert.equal(session.status,'offline');assert.equal(h.controller.state.error,'Offline');assert.equal(h.controller.state.receipts.length,0);
    assert.match(renderDueCard(h.data,{now:FIXTURE_NOW,...h.controller.state}),/class="due-row"/);
    const count=fetches;await h.controller.answer(h.o.id,'taken');assert.equal(fetches,count);
  }
});

async function apiHarness(t){
  const DB=database();t.after(()=>DB.close());let data;
  const app=createApp({authenticate:async()=>({email:'due@example.test',verified:true}),now:()=>FIXTURE_NOW}),calls=[];
  async function api(path,method='GET',body){
    calls.push({path,method,body});const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{DB});
    const result=await response.json();if(!response.ok)throw Object.assign(new Error(result.error),{status:response.status});return result;
  }
  await api('bootstrap');
  const p=await api('plans','POST',{medication_id:'rybelsus',rule:'single',start_date:'2030-03-14',dates:['2030-03-14'],local_time:'08:00',timezone:'Europe/Copenhagen',dose:6});
  const refresh=async()=>{data=await api('bootstrap');controller.reconcile();};
  const controller=createDueController({getData:()=>data,api,refresh,openJab:()=>assert.fail('oral should log'),changed:()=>{},now:()=>FIXTURE_NOW});await refresh();
  return {DB,api,controller,refresh,calls,id:p.id+':2030-03-14',get data(){return data;}};
}
test('real existing routes: Taken logs exact values, duplicate conflicts, Undo deletes and restores due',async t=>{
  const h=await apiHarness(t),expected=dueOccurrences(h.data,FIXTURE_NOW)[0];
  await h.controller.answer(h.id,'taken');assert.equal(h.controller.state.error,'');assert.equal(h.data.jabs.length,1);
  const j=h.data.jabs[0];assert.equal(j.occurred_at,expected.scheduled_at);assert.equal(j.dose,expected.dose);assert.equal(j.brand_id,'rybelsus');assert.equal(j.timezone,expected.timezone);assert.equal(j.site_id,null);
  assert.deepEqual(dueOccurrences(h.data,FIXTURE_NOW),[]);
  await assert.rejects(h.api('occurrences/'+h.id,'POST',oralLogPayload(h.data,expected,FIXTURE_NOW)),error=>error.status===409);
  await h.controller.undo(h.id);assert.equal(h.controller.state.error,'');assert.equal(h.data.jabs.length,0);assert.equal(dueOccurrences(h.data,FIXTURE_NOW).length,1);
});
test('real existing routes: Not taken Undo restores original and moved time without logging',async t=>{
  const h=await apiHarness(t);
  for(const moved of [false,true]){
    if(moved){await h.api('occurrences/'+h.id,'PUT',{action:'move',date:'2030-03-13',time:'11:15'});await h.refresh();}
    const before=dueOccurrences(h.data,FIXTURE_NOW)[0];await h.controller.answer(h.id,'skip');assert.equal(h.controller.state.error,'');assert.equal(dueOccurrences(h.data,FIXTURE_NOW).length,0);
    assert.match(renderDueCard(h.data,{now:FIXTURE_NOW,...h.controller.state}),/Not taken/);
    await h.controller.undo(h.id);assert.equal(h.controller.state.error,'');assert.deepEqual(dueOccurrences(h.data,FIXTURE_NOW)[0],before);assert.equal(h.data.jabs.length,0);
  }
  const at=wallInstant('2030-10-27','02:30','Europe/Copenhagen','later');assert.deepEqual(restoreSkipped({moved:true,at,timezone:'Europe/Copenhagen'}),{action:'move',date:'2030-10-27',time:'02:30',fold:'later'});
});
test('answers from Plan/Logs/other window disappear on refresh, external Undo returns them',async t=>{
  const h=await apiHarness(t),o=dueOccurrences(h.data,FIXTURE_NOW)[0];
  await h.api('occurrences/'+h.id,'PUT',{action:'skip'});await h.refresh();assert.equal(renderDueCard(h.data,{now:FIXTURE_NOW}),'');
  await h.api('occurrences/'+h.id,'PUT',{action:'reset'});await h.refresh();assert.equal(dueOccurrences(h.data,FIXTURE_NOW).length,1);
  const saved=await h.api('occurrences/'+h.id,'POST',oralLogPayload(h.data,o,FIXTURE_NOW));await h.refresh();assert.equal(renderDueCard(h.data,{now:FIXTURE_NOW}),'');
  await h.api('jabs/'+saved.logged_jab_id,'DELETE');await h.refresh();assert.equal(dueOccurrences(h.data,FIXTURE_NOW).length,1);
});
test('Undo does not delete a different linked dose or overwrite a moved skip observed elsewhere',async()=>{
  const h=localController();h.controller.state.receipts=[{kind:'logged',o:h.o,jabId:'different'}];await h.controller.undo(h.o.id);assert.equal(h.calls.length,1);assert.match(h.controller.state.error,/entry changed/);
});
test('clock refreshes at planned instant; focus, visibility and data-free signals reload without a write',async()=>{
  let now=wallInstant('2030-03-14','07:59','Europe/Copenhagen')+59000,painted=0,reads=0,active=true,closed=false;
  const data=dueFixture(),windows={},events={},timers=new Map();let next=0;
  const document={visibilityState:'visible',addEventListener:(k,v)=>events[k]=v,removeEventListener:k=>delete events[k]},channel={close:()=>closed=true};
  const watcher=watchDue({window:{addEventListener:(k,v)=>windows[k]=v,removeEventListener:k=>delete windows[k]},document,channel,getData:()=>data,active:()=>active,now:()=>now,paint:()=>painted++,refresh:async()=>reads++,setTimer:(fn,delay)=>{timers.set(++next,{fn,delay});return next;},clearTimer:id=>timers.delete(id)});
  assert.equal(nextDueDelay(data,now),1000);watcher.schedule();const timer=[...timers.values()][0];assert.equal(timer.delay,1000);
  now+=1000;timer.fn();assert.equal(painted,1);assert.equal(dueOccurrences(data,now).length,1);
  await windows.focus();assert.equal(reads,1);
  document.visibilityState='hidden';events.visibilitychange();await windows.focus();assert.equal(reads,1);
  document.visibilityState='visible';events.visibilitychange();await new Promise(setImmediate);assert.equal(reads,2);
  channel.onmessage({data:'changed'});await new Promise(setImmediate);assert.equal(reads,3);
  channel.onmessage({data:'private contents'});await new Promise(setImmediate);assert.equal(reads,3);
  active=false;await windows.focus();assert.equal(reads,3);watcher.stop();assert.equal(timers.size,0);assert.equal(closed,true);
});
test('shipped card refresh ignores out-of-order/deleted state and preserves unrelated editor nodes',async()=>{
  const original=dueFixture(),answered=structuredClone(original),o=dueOccurrences(original,FIXTURE_NOW)[0];
  answered.occurrence_overrides=[{plan_id:o.plan_id,original_date:o.original_date,status:'skipped'}];
  const pending=[],host={innerHTML:'',contains:()=>false,querySelectorAll:()=>[]},editor={value:'Unsaved check-in/editor'},app={innerHTML:'Existing graph and check-ins'};
  const context=createContext({logsController,logsUI,root:{querySelector:()=>null},viewer:{followed:false,interactive:true},data:original,dataRequest:0,dataGeneration:0,measurementRequest:0,measurementPending:null,deletionComplete:false,session:{status:'ready'},renderDueCard,
    wakeReading:false,refreshWanted:false,lastWakeRead:-Infinity,loadedAt:FIXTURE_NOW,STALE_VIEW_MS:30*60*1000,
    averageRevision:0,averageSave:null,lastAverage:'off',paintAverage(){assert.fail('An unchanged display preference must preserve the graph.');},
    dueController:{state:{},reconcile(){}},Date:class extends Date{static now(){return FIXTURE_NOW;}},
    document:{querySelector:s=>s==='#due-card-slot'?host:s==='#app'?app:editor},api:()=>new Promise(resolve=>pending.push(resolve))});
  const source=read('../public/app.js');
  runInContext(source.slice(source.indexOf('function paintDue('),source.indexOf('\nfunction message(')),context);
  const first=runInContext('refreshDue()',context),second=runInContext('refreshDue()',context);
  pending[1](answered);await second;pending[0](original);await first;
  runInContext('paintDue()',context);assert.equal(host.innerHTML,'');assert.equal(editor.value,'Unsaved check-in/editor');assert.equal(app.innerHTML,'Existing graph and check-ins');
  const third=runInContext('refreshDue()',context);runInContext('dataGeneration++;deletionComplete=true;data=null;',context);pending[2](original);await third;assert.equal(context.data,null);
});
test('shipped click handler routes Taken, Other time, Not taken, Undo and expansion to the controller',async()=>{
  const calls=[],context=createContext({logsController,root:{querySelector:()=>null},viewer:{followed:false,interactive:true},dataGeneration:0,data:dueFixture(),dueController:{answer:(...args)=>calls.push(['answer',...args]),undo:(...args)=>calls.push(['undo',...args]),expand:()=>calls.push(['expand'])},message:message=>assert.fail(message)});
  const source=read('../public/app.js'),start=source.indexOf('async function pageClick('),end=source.indexOf('\nroot.addEventListener',start);
  runInContext(source.slice(start,end),context);
  for(const dataset of [{dueId:'p:day',dueAction:'taken'},{dueId:'p:day',dueAction:'skip'},{dueId:'p:day',dueAction:'other'},{dueId:'p:day',dueAction:'link',dueJab:'j'},{dueUndo:'p:day'},{dueMore:''}]){
    context.event={target:{closest:selector=>selector==='button'?{dataset,hasAttribute:()=>false}:null}};await runInContext('pageClick(event)',context);
  }
  assert.deepEqual(calls,[['answer','p:day','taken',undefined],['answer','p:day','skip',undefined],['answer','p:day','other',undefined],['answer','p:day','link','j'],['undo','p:day'],['expand']]);
});
test('card modules are shell-only, Move title shared, previews cover width/theme/group/Undo states',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);
  for(const path of ['/lib/due.js','/lib/due-ui.js']){
    assert.equal(shellPath(path,'https://peakfade.test'),path);assert.equal(shellPath(path+'?private=1','https://peakfade.test'),null);
    const url='https://peakfade.test'+path,response={status:200,type:'basic',redirected:false,url,headers:new Headers({'Content-Type':'text/javascript','X-Peakfade-Shell':SHELL_VERSION})};
    assert.equal(cacheable({url,method:'GET'},response,'https://peakfade.test'),true);response.headers.delete('X-Peakfade-Shell');assert.equal(cacheable({url,method:'GET'},response,'https://peakfade.test'),false);
  }
  const data=dueFixture('jab'),o=dueOccurrences(data,FIXTURE_NOW)[0];assert.match(renderMoveForm(data,o),/<h2 id="move-title">Move planned dose<\/h2>/);
  for(const name of ['due-pill-phone-360','due-jab-phone-390','due-group-phone-360','due-group-phone-390','due-group-desktop','due-expanded-phone-390','due-undo-phone-dark','move-planned-jab-phone']){
    const html=read('../../preview/'+name+'.html');assert.doesNotMatch(html,/<script|<form\b|\bNaN\b|\bundefined\b/);assert.equal((html.match(/<h1\b/g)||[]).length,1);
    assert.match(html,new RegExp('--preview-width:'+(name.includes('desktop')?1280:name.endsWith('360')?360:390)+'px'));
    if(name==='due-undo-phone-dark'){assert.match(html,/data-theme="dark"/);assert.match(html,/Logged · 08:00/);assert.match(html,/>Undo</);}
    if(name.startsWith('due-group'))assert.match(html,/>Show all 6</);
    if(name.includes('expanded'))assert.equal((html.match(/class="due-row"/g)||[]).length,6);
  }
  const app=read('../public/app.js');assert.match(app,/dueController\.answer\(button\.dataset\.dueId/);assert.match(app,/dueController\.undo\(button\.dataset\.dueUndo/);
  assert.match(app,/postMessage\('changed'\)/);assert.match(app,/if\(button\.disabled\|\|session\.status!=='ready'\)return/);
  const css=read('../public/styles.css');assert.match(css,/\.due-row\+\.due-row\{border-top:1px solid var\(--border\)/);assert.doesNotMatch(css,/\.due-row[^}]*border-bottom/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';

// dose-text-1 (Glemway/CagriSema step 4, PLAN CP5), with the switch on as in CP3 and CP4 (test/combination-fixture.mjs).
import { combinationAccount, COMBO_NOW, NBSP } from './combination-fixture.mjs';
test('dose-text-1: the due card names a combination dose on one line as on the pen; Taken records the one stored amount',async t=>{
  const a=await combinationAccount(t),{data}=a,now=COMBO_NOW,html=renderDueCard(data,{now});
  assert.ok(html.includes(`<h3>Glemway <span class="muted">· 1.7${NBSP}mg/1.7${NBSP}mg</span></h3>`));
  assert.ok(html.includes(`<h3>Wegovy <span class="muted">· 2.4${NBSP}mg</span></h3>`),'another medicine is unchanged');
  assert.equal((html.match(/class="due-row"/g)??[]).length,2,'one row per planned injection');
  assert.doesNotMatch(html,/dose-parts|Semaglutide|Cagrilintide|(?<![\d.])3[.,]4(?!\d)/,'one line, never a sum');
  const o=dueOccurrences(data,now).find(o=>o.medication_id==='glemway');assert.equal(o.dose,1.7);
  assert.equal(oralLogPayload(data,o,now).jab.dose,1.7,'one amount per injection, the dose of each ingredient');
  // With the switch off the card is the one it always was.
  const off=await combinationAccount(t,{enabled:false,doses:[],plans:[{medication_id:'wegovy',rule:'interval',interval_days:7,local_time:'12:45',timezone:'Europe/Copenhagen',start_date:'2026-12-01',end_date:null,max_count:null,dose:2.4,fold:'earlier',weekdays:[],dates:[],steps:[]}]});
  const plain=renderDueCard(off.data,{now});assert.ok(plain.includes(`<h3>Wegovy <span class="muted">· 2.4${NBSP}mg</span></h3>`));assert.doesNotMatch(plain,/Glemway|\/2\.4/);
});
