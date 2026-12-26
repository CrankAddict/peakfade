import test from 'node:test';
import { installCoachHarness } from './coach-client-harness.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createContext, runInContext } from 'node:vm';
import { database } from './d1.mjs';
import { workerRequest } from './worker-init.mjs';
import { english } from '../public/lib/i18n/translator.js';
import { createApp } from '../server/worker.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as setupUI from '../public/lib/setup.js';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import * as planner from '../public/lib/planner.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as sessionUI from '../public/lib/session.js';
import * as chart from '../public/lib/chart.js';
import { orderedMedications, MEDICATION_ORDER } from '../public/lib/catalog.js';
import { released } from '../server/combination.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { withLogs, plannerFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const NOW=Date.parse('2030-11-01T12:00:00Z'),zone='Europe/Copenhagen';
const settings={timezone:zone,time_format:'24'};
function harness(t) {
  const DB=database();t.after(()=>DB.close());
  const apps=Object.fromEntries(['a','b'].map(id=>[id,createApp({authenticate:async()=>({email:`${id}@example.test`,verified:true}),now:()=>NOW})]));
  const raw=(user,path,method='GET',body)=>apps[user].fetch(new Request(`https://peakfade.test/api/${path}`,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})}),{DB});
  return {DB,raw,async call(...args){const response=await raw(...args);return {status:response.status,data:await response.json()};}};
}
const jab={occurred_at:'2030-10-27T01:30:42.123Z',medication_id:'ozempic',dose:.8,site_id:'site-1',pain:'Mild',notes:'Kept'};
test('F0 Workers init guard rejects browser-only options and redirect error, accepts manual/follow',()=>{
  for(const init of [{redirect:'error'},{credentials:'omit'},{mode:'cors'},{referrer:'https://example.test'},{referrerPolicy:'no-referrer'}])assert.throws(()=>workerRequest('https://example.test',init));
  for(const redirect of ['manual','follow'])assert.equal(workerRequest('https://example.test',{redirect,cache:'no-store',signal:new AbortController().signal}).redirect,redirect);
  for(const file of readdirSync(new URL('../server/',import.meta.url)).filter(f=>f.endsWith('.js'))){const source=read('../server/'+file);assert.doesNotMatch(source,/\b(?:credentials|mode|referrer|referrerPolicy)\s*:|redirect\s*:\s*['"]error['"]/);}
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');for(const path of ['/lib/entry-time.js','/lib/setup.js','/lib/medication-ui.js'])assert.ok(SHELL_PATHS.includes(path));
  assert.match(read('../public/styles.css'),/#connection-state\[hidden\]\{display:none\}/);
});
test('F1 real grouped zone selects replace datalists and the plan editor has no zone field',()=>{
  const data=withLogs(plannerFixture());
  const html=render.renderSettings(data,{now:FIXTURE_NOW});assert.match(html,/>Time zone<select name="timezone">/);assert.match(html,/<optgroup label="UTC\+1">/);assert.match(html,/value="Europe\/Copenhagen" selected>Copenhagen, CET \(UTC\+1\)/);assert.doesNotMatch(html,/datalist|list="timezones"/);
  const p={...data.plans[0],timezone:'Asia/Tokyo'},editor=plannerUI.renderPlanEditor(data,{plan:p});assert.doesNotMatch(editor,/name="timezone"/);
  const form=new FormData();for(const [key,value] of Object.entries({...p,local_time:'17:00',dose:'0.8',weekdays:[],dates:[],step_date:[],step_dose:[]}))if(!Array.isArray(value))form.set(key,String(value??''));
  // plan-edit-zone-1: an edited plan keeps its own zone, not Settings'; a new plan, and one the person chose to move, has Settings'.
  const parsed=(...choice)=>plannerUI.readPlanFields(form,{...settings,timezone:plannerUI.editorZone(data,...choice)}).timezone;
  assert.deepEqual([parsed(p),parsed(p,true),parsed(null)],['Asia/Tokyo',zone,zone]);assert.equal(p.timezone,'Asia/Tokyo');
  for(const format of ['12','24'])assert.match(plannerUI.renderPlanEditor({...data,settings:{...settings,time_format:format}}),/name="local_time" type="time" required value=""/);
});
test('F2/F6 migration preserves existing rows, two Copenhagen jabs and schema objects',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const migrations=readdirSync(new URL('../migrations/',import.meta.url)).sort();for(const file of migrations.filter(f=>f<'0011'))db.exec(read('../migrations/'+file));
  db.exec("INSERT INTO users(user_id,email) VALUES('owner','owner@example.test'); INSERT INTO settings(user_id,timezone) VALUES('owner','Europe/Copenhagen'); INSERT INTO sites(user_id,id,name,position) VALUES('owner','s','Saved',0); INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,notes) VALUES('owner','j1','2026-11-10T14:00:42.123Z','semaglutide','ozempic',.8,'s','One'),('owner','j2','2026-11-11T14:00:10.000Z','semaglutide','ozempic',.7,'s','Two'); INSERT INTO weights(user_id,id,occurred_at,kg,date_only,entry_date,entry_timezone) VALUES('owner','w','2026-11-11T00:00:00Z',84.9,1,'2026-11-11','UTC'); INSERT INTO side_effects(user_id,id,occurred_at,type,severity,notes) VALUES('owner','e','2026-11-11T10:00:00Z','Legacy',1,'Saved')");
  const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name),before=Object.fromEntries(tables.map(table=>[table,db.prepare(`SELECT * FROM ${table}`).all().map(r=>({...r}))]));
  const objects=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE type IN ('index','trigger','view') ORDER BY type,name").all();
  db.exec(read('../migrations/0011_entry_timezones_setup.sql'));
  for(const table of tables){const rows=db.prepare(`SELECT * FROM ${table}`).all().map(row=>{const r={...row};if(['jabs','weights','side_effects'].includes(table)){assert.equal(r.timezone,zone);delete r.timezone;}if(table==='settings'){assert.match(r.setup_completed_at,/Z$/);assert.equal(setupUI.needsSetup(r),false);delete r.setup_completed_at;}return r;});assert.deepEqual(rows,before[table],table);}
  assert.deepEqual(db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE type IN ('index','trigger','view') ORDER BY type,name").all(),objects);
  db.exec("INSERT INTO users(user_id,email) VALUES('new','new@example.test'); INSERT INTO settings(user_id) VALUES('new')");assert.equal(db.prepare("SELECT setup_completed_at FROM settings WHERE user_id='new'").get().setup_completed_at,null);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('F2 per-entry zones persist on every save route, survive Settings changes and export by row',async t=>{
  const {call,raw}=harness(t);await call('a','settings','PUT',settings);
  const one=(await call('a','jabs','POST',{...jab,timezone:'Asia/Tokyo'}));assert.equal(one.status,201);assert.equal(one.data.timezone,'Asia/Tokyo');
  assert.equal((await call('a','jabs','POST',{...jab,timezone:'Mars/City'})).status,400);
  const weight=(await call('a','weights','POST',{date:'2030-10-27',occurred_at:jab.occurred_at,kg:84.9,timezone:'America/New_York'}));assert.equal(weight.status,400,'UTC instant is still the previous day in New York');
  const w=(await call('a','weights','POST',{date:'2030-10-26',occurred_at:jab.occurred_at,kg:84.9,timezone:'America/New_York'}));assert.equal(w.status,201);
  const effect=(await call('a','effects')).data[0],s=await call('a','side-effects','POST',{occurred_at:jab.occurred_at,effect_id:effect.id,severity:1,timezone:zone});assert.equal(s.status,201);
  await call('a','settings','PUT',{timezone:'UTC',time_format:'12'});
  assert.equal((await call('a',`jabs/${one.data.id}`,'PUT',{...jab,notes:'Edited'})).data.timezone,'Asia/Tokyo');
  assert.equal((await call('a',`weights/${w.data.id}`,'PUT',{date:'2030-10-26',occurred_at:jab.occurred_at,kg:84.9})).data.timezone,'America/New_York');
  assert.equal((await call('a',`side-effects/${s.data.id}`,'PUT',{occurred_at:jab.occurred_at,effect_id:effect.id,severity:2})).data.timezone,zone);
  for(const [file,value] of [['jabs','Asia/Tokyo'],['weights','America/New_York'],['side-effects',zone]])assert.ok((await (await raw('a',`export/${file}.csv`)).text()).includes(`"${value}"`));
  const exported=(await call('a','export/data.json')).data;assert.equal(exported.format_version,10);assert.equal(exported.tables.jabs[0].timezone,'Asia/Tokyo');
  assert.equal((await call('b',`jabs/${one.data.id}`,'PUT',{...jab,timezone:zone})).status,404);
  assert.equal((await call('a','add-jab','POST',{jab:{...jab,timezone:'Asia/Tokyo'}})).status,201);
  const p=(await call('a','plans','POST',{medication_id:'ozempic',rule:'single',start_date:'2030-10-27',dates:['2030-10-27'],local_time:'10:00',timezone:'UTC',dose:.8})).data;
  const linked=await call('a',`occurrences/${p.id}:2030-10-27`,'POST',{jab:{...jab,timezone:'Asia/Tokyo'}});assert.equal(linked.status,201);assert.equal((await call('a',`jabs/${linked.data.logged_jab_id}`)).data.timezone,'Asia/Tokyo');
});
test('F2 keep-local-time recalculation preserves other fields and seconds on unrelated edits',()=>{
  const data=withLogs(plannerFixture()),item={...data.jabs[0],occurred_at:'2030-01-10T14:00:42.123Z',timezone:zone};
  const f={date:'2030-01-10',time:'15:00',timezone:zone,fold:'reject'};
  assert.equal(logsController.zonePayload('jab',item,f,data).occurred_at,item.occurred_at);
  const changed=logsController.zonePayload('jab',item,{...f,timezone:'Asia/Tokyo'},data);assert.equal(changed.occurred_at,'2030-01-10T06:00:00.000Z');assert.equal(changed.dose,item.dose);assert.equal(changed.notes,item.notes);assert.equal(changed.timezone,'Asia/Tokyo');
  const w={id:'w',occurred_at:item.occurred_at,timezone:zone,kg:84.923456,notes:'Kept',date_only:0};assert.equal(logsController.zonePayload('weight',w,{...f,timezone:'Asia/Tokyo'},data).kg,w.kg);
  assert.equal(entryTime.shortZone(Date.parse('2030-01-10T10:00Z'),zone),'CET');assert.equal(entryTime.shortZone(Date.parse('2030-07-10T10:00Z'),zone),'CEST');assert.match(entryTime.shortZone(Date.parse('2030-01-10T10:00Z'),'Asia/Kathmandu'),/GMT\+5:45/);
  for(const kind of ['jab','weight','effect'])assert.match(entryTime.entryStamp(item,settings,kind),new RegExp(`data-entry-zone="${kind}"`));
});
test('F3/F4 native empty time fields, local gaps and explicit repeated-hour answers',()=>{
  const data=withLogs(plannerFixture());
  for(const html of [render.renderJabForm(data),logsUI.renderLogForm('weight',data),logsUI.renderLogForm('weight',data,{quick:true}),logsUI.renderLogForm('effect',data),plannerUI.renderPlanEditor(data)]){
    assert.match(html,/<input name="(?:time|local_time)" type="time"(?: required)? value=""/);assert.match(html,/data-time-now>Now/);assert.doesNotMatch(html,/<select name="fold"|When clocks go back|Ask if.*ambiguous/);
  }
  assert.throws(()=>entryTime.clockInstant('2030-10-27','02:30',zone),/02:30 happened twice.*Copenhagen \(Europe\)/);
  assert.equal(entryTime.clockInstant('2030-10-27','02:30',zone,'earlier'),'2030-10-27T00:30:00.000Z');assert.equal(entryTime.clockInstant('2030-10-27','02:30',zone,'later'),'2030-10-27T01:30:00.000Z');
  assert.throws(()=>entryTime.clockInstant('2030-03-31','02:30',zone),/02:30 did not exist.*Copenhagen \(Europe\)/);
  assert.equal(entryTime.clockInstant('2030-03-31','03:30',zone),'2030-03-31T01:30:00.000Z');assert.throws(()=>entryTime.clockInstant('2030-03-31','',zone),/Choose/);
});
function timeForm(values) {
  const listeners={},nodes=Object.fromEntries(Object.entries(values).map(([name,value])=>[name,{value,focus(){this.focused=true;}}]));
  const host={innerHTML:''},picker={hidden:true},toggle={textContent:'',attrs:{},setAttribute(k,v){this.attrs[k]=v;}};
  const form={querySelector:s=>s==='[data-clock-question]'?host:s==='[data-zone-picker]'?picker:s==='[data-zone-toggle]'?toggle:nodes[s.match(/name="([^"]+)"/)?.[1]]??null,querySelectorAll:()=>[],addEventListener(k,fn){(listeners[k]??=[]).push(fn);},dispatchEvent(event){for(const fn of listeners[event.type]??[])fn(event);}};
  const click=(attribute,answer)=>form.dispatchEvent({type:'click',target:{closest:()=>({hasAttribute:key=>key===attribute,setAttribute(k,v){toggle.setAttribute(k,v);},dataset:answer?{clockAnswer:answer}:{}})}});
  return {form,nodes,host,picker,toggle,click};
}
test('F3/F4 actual time handlers fill Now in the selected zone and reset stale fold answers',()=>{
  const h=timeForm({date:'2030-10-27',time:'',timezone:zone,fold:'reject'}),now=Date.parse('2030-10-27T01:30:42.123Z');
  entryTime.bindTimeFields(h.form,{settings,now:()=>now});assert.equal(h.nodes.time.value,'');assert.equal(h.host.innerHTML,'');
  h.click('data-time-now');assert.equal(h.nodes.date.value,'2030-10-27');assert.equal(h.nodes.time.value,'02:30');assert.equal(h.nodes.fold.value,'later');assert.match(h.host.innerHTML,/After<\/button>/);
  h.click('', 'earlier');assert.equal(h.nodes.fold.value,'earlier');
  h.nodes.time.value='02:31';h.form.dispatchEvent({type:'input'});assert.equal(h.nodes.fold.value,'reject');
  h.click('data-zone-toggle');assert.equal(h.picker.hidden,false);assert.equal(h.nodes.timezone.focused,true);
  h.nodes.timezone.value='Asia/Tokyo';h.form.dispatchEvent({type:'change'});assert.equal(h.nodes.time.value,'02:31');assert.equal(h.host.innerHTML,'');h.click('data-time-now');assert.equal(h.nodes.time.value,'10:30');
});
test('F5 all selectors use generic/brand/custom order and only last logged medication is preselected',()=>{
  const data=withLogs(plannerFixture());data.choices=[...data.choices].reverse();data.choices.unshift({id:'custom-x',name:'A custom',custom:true});
  // dose-catalog-1: the fixture is the switch-off catalog, without CagriSema and Glemway (medicine-reference.test.mjs
  // checks their places with the switch on).
  // dose-enable-1: the fixture follows the switch, which is on, so it lists them; custom medicines follow the injections.
  const ORDER=MEDICATION_ORDER.filter(id=>released(id)),INJECTIONS=ORDER.filter(id=>data.choices.find(m=>m.id===id)?.route==='Injection').length;
  assert.deepEqual(orderedMedications(data.choices).map(m=>m.id),[...ORDER,'custom-x']);
  for(const html of [render.renderJabForm(data),plannerUI.renderPlanEditor(data),logsUI.renderLogForm('vial',data)]){const select=html.match(/<select name="medication_id"[^>]*>(.*?)<\/select>/s)[1];const ids=[...select.matchAll(/<option value="([^"]+)"/g)].map(m=>m[1]);assert.deepEqual(ids,[...ORDER.slice(0,INJECTIONS),'custom-x',...ORDER.slice(INJECTIONS)]);}
  data.jabs=[{...data.jabs[0],brand_id:'zepbound',occurred_at:'2029-01-01T00:00Z'},{...data.jabs[0],brand_id:'mounjaro',occurred_at:'2030-01-01T00:00Z'}];
  assert.match(render.renderJabForm(data,{now:NOW}),/value="mounjaro" selected/);
  const select=render.renderJabForm({...data,jabs:[]},{now:NOW}).match(/<select name="medication_id"[^>]*>(.*?)<\/select>/s)[1];assert.doesNotMatch(select,/ selected/);assert.match(select,/value="">Choose medicine/);
});
test('F6 setup saves or skips once, stores zone and optional initial weight atomically, rejects invalid input',async t=>{
  const {call,DB}=harness(t);let state=(await call('a','bootstrap')).data;assert.equal(setupUI.needsSetup(state.settings),true);
  const body={timezone:zone,time_format:'12',weight_unit:'kg',height_cm:175,current_weight_kg:84.9,goal_weight_kg:80,skip:false};
  assert.equal((await call('a','setup','POST',{...body,current_weight_kg:1})).status,400);assert.equal((await call('a','weights')).data.length,0);assert.equal((await call('a','settings')).data.setup_completed_at,null);
  assert.equal((await call('a','setup','POST',body)).status,200);state=(await call('a','bootstrap')).data;assert.equal(setupUI.needsSetup(state.settings),false);assert.equal(state.settings.timezone,zone);assert.equal(state.weights.length,1);assert.equal(state.weights[0].occurred_at,new Date(NOW).toISOString());assert.equal(state.weights[0].timezone,zone);
  await call('a','setup','POST',{...body,current_weight_kg:90});assert.equal((await call('a','weights')).data.length,1);
  await call('b','setup','POST',{...body,timezone:'invalid',skip:true});state=(await call('b','bootstrap')).data;assert.equal(state.settings.timezone,'UTC');assert.equal(state.settings.height_cm,null);assert.equal(state.weights.length,0);assert.equal(setupUI.needsSetup(state.settings),false);
  assert.deepEqual(DB.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('F6 setup renderer and payload keep typed fields empty and convert lb and optional height',()=>{
  const html=setupUI.renderSetup({timezone:zone,time_format:'12',weight_unit:'kg'});assert.match(html,/<h1>Set up Peakfade/);assert.match(html,/value="12" selected/);assert.match(html,/>Skip for now/);
  for(const input of html.matchAll(/<input[^>]+>/g)){assert.doesNotMatch(input[0],/value=/);assert.match(input[0],/placeholder="e.g./);}
  const fields={timezone:zone,time_format:'12',weight_unit:'lb',height_feet:'5',height_inches:'9',current_weight:'187.2',goal_weight:''};const body=setupUI.setupPayload(fields);assert.equal(body.height_cm,175.26);assert.equal(body.current_weight_kg,187.2*.45359237);assert.equal(body.goal_weight_kg,null);
  assert.equal(setupUI.setupPayload(fields,true).skip,true);assert.equal(setupUI.setupPayload(fields,true).current_weight_kg,undefined);
});
test('F7 Settings latest weight is derived from history and F8 no-pen link retains unsaved-jab protection',()=>{
  const data=withLogs(plannerFixture());assert.match(logsUI.settingsWeight(data,FIXTURE_NOW),/Latest weight 84.9\u00a0kg/);assert.match(logsUI.settingsWeight({...data,weights:[]},FIXTURE_NOW),/No weight logged/);assert.match(logsUI.settingsWeight(data,FIXTURE_NOW),/data-log-new="weight">Log weight/);
  const withPen=render.renderJabForm(data,{now:FIXTURE_NOW});assert.match(withPen,/Supplies/);assert.match(withPen,/<option value="">None/);
  const noPen=render.renderJabForm({...data,vials:[]},{now:FIXTURE_NOW});assert.match(noPen,/Track how much is left in a pen, vial or pack\./);assert.match(noPen,/href="#supplies" data-add-pen>Add one/);assert.doesNotMatch(noPen,/name="vial_id"/);
  // i18n-4-1: the question is the catalog's (logbook.leave.addSupply), in the same words.
  assert.match(read('../public/app.js'),/confirm\(words\.t\('logbook\.leave\.addSupply'\)\)/);assert.equal(english.t('logbook.leave.addSupply'),'Leave this unsaved dose to add a pen, vial or pack?');
  assert.match(logsUI.renderVials(data),/<h1>Supplies/);assert.doesNotMatch(logsUI.logNavigation('vials'),/Vials and pens/);
});
test('F9 accessible calendar cells and day views cover past, today, future, planned and multiple logged doses',()=>{
  const data=withLogs(plannerFixture()),empty={...data,plans:[],jabs:[]};
  assert.equal([...plannerUI.renderPlan(data,{now:FIXTURE_NOW}).matchAll(/<button[^>]+data-calendar-day=/g)].length,42);assert.match(plannerUI.renderPlan(data,{now:FIXTURE_NOW}),/>Plan doses<\/button>/);
  // 410a: the shared day view keeps the Plan day menu's actions.
  const future=renderDayView(empty,'2030-03-20',{now:FIXTURE_NOW});assert.match(future,/Plan a dose on this day/);assert.match(future,/Start a plan from this day/);
  const today=renderDayView(empty,'2030-03-14',{now:FIXTURE_NOW});assert.match(today,/>Log dose/);assert.match(today,/Start a plan from today/);
  const past=renderDayView(empty,'2030-03-13',{now:FIXTURE_NOW});assert.match(past,/data-day-log="2030-03-13"/);assert.doesNotMatch(past,/Start a plan/);
  const planned=renderDayView(data,'2030-03-15',{now:FIXTURE_NOW});for(const label of ['Log as done','Move','Skip','Edit plan'])assert.ok(planned.includes(label));
  assert.doesNotMatch(planned,/Plan a dose on this day/,'a future day with a planned dose offers no new single dose');
  const logged={...empty,jabs:[{...data.jabs[0],id:'one',occurred_at:'2030-03-13T10:00Z'},{...data.jabs[0],id:'two',occurred_at:'2030-03-13T11:00Z'}]};
  const menu=renderDayView(logged,'2030-03-13',{now:FIXTURE_NOW});for(const id of ['one','two'])assert.ok(menu.includes(`data-edit="${id}"`));assert.match(menu,/Log another dose/);assert.match(plannerUI.renderPlan(logged,{now:FIXTURE_NOW}),/2 logged doses/);
  const editor=plannerUI.renderPlanEditor(data,{now:FIXTURE_NOW,date:'2030-03-20',rule:'single'});assert.match(editor,/name="start_date"[^>]+value="2030-03-20"/);assert.match(editor,/name="dates"[^>]+value="2030-03-20"/);assert.match(editor,/value="single" selected/);
  assert.match(render.renderJabForm(data,{now:FIXTURE_NOW,date:'2030-03-13'}),/name="date"[^>]*value="2030-03-13"/);
});
test('R2a every day-view state has a readable civil-date heading without a zone-induced day shift',()=>{
  const data=withLogs(plannerFixture()),empty={...data,plans:[],jabs:[]};
  const cases=[[empty,'2030-03-13','Wed 13 Mar 2030'],[empty,'2030-03-14','Thu 14 Mar 2030'],[empty,'2030-03-20','Wed 20 Mar 2030'],[data,'2030-03-15','Fri 15 Mar 2030'],[data,'2030-03-11','Mon 11 Mar 2030'],[empty,'2031-01-01','Wed 1 Jan 2031']];
  for(const timezone of [zone,'America/Los_Angeles','Pacific/Kiritimati'])for(const time_format of ['12','24'])for(const [fixture,date,heading] of cases){
    const html=renderDayView({...fixture,settings:{...fixture.settings,timezone,time_format}},date,{now:FIXTURE_NOW});
    assert.equal(html.match(/id="day-view-title">([^<]+)</)[1],heading);
    assert.doesNotMatch(html,/<h2[^>]*>\d{4}-\d{2}-\d{2}</);
  }
});
test('R2b plan summaries use seasonal short zones and GMT offsets without changing stored plans',()=>{
  const data=withLogs(plannerFixture()),before=structuredClone(data);
  for(const [now,label] of [[FIXTURE_NOW,'CET'],[Date.parse('2030-07-10T12:00Z'),'CEST']]){
    const html=plannerUI.renderPlan(data,{now});assert.ok(html.includes(`<span class="plan-time">17:00 <span class="plan-phone-zone">${label}</span>`));
    assert.match(html,/Calendar dates: Copenhagen \(Europe\)\. Times use each plan’s zone\./);
    assert.doesNotMatch(html,/Europe\/Copenhagen/);
  }
  const away={...data,plans:data.plans.map(p=>({...p,timezone:'Asia/Kathmandu'}))};
  assert.match(plannerUI.renderPlan(away,{now:FIXTURE_NOW}),/<span class="plan-time">17:00 <span class="plan-phone-zone">GMT\+5:45<\/span>/);
  assert.deepEqual(data,before);
});
test('R2b read-only and editable time labels follow selected dates, fold answers and Now',()=>{
  const winter=Date.parse('2030-01-10T12:00Z');
  for(const editableZone of [true,false])for(const [date,time,label] of [['2030-01-10','17:00','CET (UTC+1)'],['2030-07-10','17:00','CEST (UTC+2)'],['2030-07-10','','CEST (UTC+2)']]){
    const html=entryTime.timeFields({zone,date,time,editableZone,now:winter});
    assert.ok(html.includes(`>${label}</${editableZone?'button':'span'}>`));
    assert.doesNotMatch(html,/aria-label="[^"]*Europe\//);
  }
  const h=timeForm({start_date:'2030-07-10',local_time:'17:00',fold:'reject'}),label={textContent:''},query=h.form.querySelector;
  h.form.querySelector=s=>s==='[data-zone-toggle]'?null:s==='[data-zone-label]'?label:query(s);
  entryTime.bindTimeFields(h.form,{settings,dateName:'start_date',timeName:'local_time',now:()=>winter});assert.equal(label.textContent,'CEST (UTC+2)');
  h.nodes.start_date.value='2030-01-10';h.form.dispatchEvent({type:'change'});assert.equal(label.textContent,'CET (UTC+1)');
  h.nodes.start_date.value='2030-10-27';h.nodes.local_time.value='02:30';h.form.dispatchEvent({type:'input'});assert.equal(label.textContent,'CEST (UTC+2)');
  h.click('','later');assert.equal(label.textContent,'CET (UTC+1)');h.click('data-time-now');assert.equal(label.textContent,'CET (UTC+1)');assert.equal(h.nodes.local_time.value,'13:00');
});
const rawZone=/\b(?:Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc|US|Canada|Mexico|Brazil|Chile)\/[A-Za-z0-9_+\/-]+/;
const noRawZoneLabels=html=>assert.doesNotMatch(html.replace(/(<option\b[^>]*\bvalue=)"[^"]*"/g,'$1""'),rawZone);
test('R2b UI excludes raw IANA identifiers everywhere',()=>{
  assert.throws(()=>noRawZoneLabels('<p>Europe/Copenhagen</p>'));
  assert.throws(()=>noRawZoneLabels('<button aria-label="Europe/Copenhagen">CET</button>'));
  noRawZoneLabels('<option value="Europe/Copenhagen">Copenhagen (Europe)</option>');
  const data=withLogs(plannerFixture()),opts={now:FIXTURE_NOW};
  const settingsHTML=render.renderSettings(data,opts);
  const pages=[render.renderHome(data,opts),render.renderJabs(data,opts),settingsHTML,render.renderSettings({...data,api_enabled:true},opts),render.renderJabForm(data,opts),plannerUI.renderPlan(data,opts),plannerUI.renderPlanEditor(data,opts),renderDayView(data,'2030-03-11',opts),logsUI.renderWeight(data,opts),logsUI.renderEffects(data,opts),logsUI.renderVials(data,opts),setupUI.renderSetup({...settings,weight_unit:'kg'})];
  for(const kind of ['weight','effect','vial'])pages.push(logsUI.renderLogForm(kind,data,opts));
  for(const [kind,item] of [['jab',data.jabs[0]],['weight',data.weights[0]],['effect',data.side_effects[0]]])pages.push(logsUI.renderEntryZoneForm(kind,data,item,FIXTURE_NOW));
  for(const date of ['2030-03-31','2030-10-27'])pages.push(entryTime.clockQuestion(entryTime.clockState(date,'02:30',zone),'02:30',zone));
  // 438a: Log dose only logs, so the repeat is from a dose taken now (12:00); 17:00 would be refused.
  const fields={date:'2030-03-14',time:'12:00',medication_id:data.plans[0].medication_id,dose:'.8',repeat_days:'7'},away={...data,plans:data.plans.map(p=>({...p,timezone:'Asia/Tokyo'}))};
  const replacement=jabController.repeatPlanHTML(away,fields,jabController.addition(fields,away,FIXTURE_NOW).timing,FIXTURE_NOW);
  assert.match(replacement,/Tokyo \(Asia\)/);pages.push(replacement);
  for(const html of pages)noRawZoneLabels(html);
  for(const value of ['UTC',...Intl.supportedValuesOf('timeZone'),'US/Eastern','Etc/GMT+1']){
    const label=entryTime.zoneOptionLabel(value,FIXTURE_NOW),select=entryTime.zoneSelect(value,{at:FIXTURE_NOW});
    assert.ok(select.includes(` selected>${chart.escapeHTML(label)}</option>`),value);noRawZoneLabels(select);
  }
});
test('F10 graph range uses four shrinking columns at 360/390 with no fixed width requirement',()=>{
  const css=read('../public/styles.css'),rule=css.match(/\.range-buttons\{([^}]+)\}/)[1];
  const check=value=>/display:grid/.test(value)&&/repeat\(4,minmax\(0,1fr\)\)/.test(value)&&/max-width:100%/.test(value);
  assert.ok(check(rule));assert.equal(check(rule.replace('minmax(0,1fr)','100px')),false);
  for(const width of [360,390]){const available=width-40,cell=(available-12)/4;assert.ok(cell>=77);assert.ok(4*cell+12<=available);}
  assert.match(css,/\.range-buttons button\{[^}]*min-width:0;white-space:nowrap/);
});
test('F3 form audit keeps new typed inputs empty and saved values editable',()=>{
  const data=withLogs(plannerFixture());
  const newForms=[render.renderJabForm(data),logsUI.renderLogForm('weight',data),logsUI.renderLogForm('effect',data),logsUI.renderLogForm('vial',data),plannerUI.renderPlanEditor(data),setupUI.renderSetup({timezone:zone,time_format:'24',weight_unit:'kg'})];
  const settingsHTML=render.renderSettings(data);
  for(const kind of ['medication','site'])newForms.push(settingsHTML.match(new RegExp(`<form[^>]*data-form="${kind}"(?![^>]*data-id=)[^>]*>([\\s\\S]*?)<\\/form>`))[1]);
  for(const html of newForms)for(const match of html.matchAll(/<input\b[^>]*>/g)){
    if(/name="how_many"/.test(match[0])){assert.match(match[0],/value="1"/);continue;}
    if(/type="(?:date|time|hidden|radio|checkbox|range)"/.test(match[0]))continue;
    assert.doesNotMatch(match[0],/\bvalue="[^"]+"/);
  }
  const phase=plannerUI.renderTextSettings(data);for(const textarea of phase.matchAll(/<textarea\b[^>]*>(.*?)<\/textarea>/gs))assert.equal(textarea[1],'');assert.match(phase,/placeholder=/);
  const saved={...data,phase_text_overrides:[{substance_key:'semaglutide',phase:'Low',now_text:'My saved note',watch_text:'',tip_text:''}]};assert.match(plannerUI.renderTextSettings(saved),/>My saved note<\/textarea>/);
  const f={phase:'Low',now_text:'',watch_text:'',tip_text:''};assert.deepEqual(plannerUI.phaseTextPayload(data,'semaglutide',f),f);assert.deepEqual(plannerUI.phaseTextPayload(saved,'semaglutide',f),f);
});
test('F4 repeated chosen plan dates ask once and valid neighbouring dates retain planner behavior',()=>{
  const form=new FormData();for(const [key,value] of Object.entries({medication_id:'ozempic',rule:'single',start_date:'2030-10-26',local_time:'02:30',dose:'.8',fold:'reject'}))form.set(key,value);form.append('dates','2030-10-26');form.append('dates','2030-10-27');
  assert.throws(()=>plannerUI.readPlanFields(form,settings),/happened twice/);form.set('fold','later');assert.equal(plannerUI.readPlanFields(form,settings).fold,'later');
  form.set('dates','2030-03-31');assert.throws(()=>plannerUI.readPlanFields(form,settings),/did not exist/);
  const h=timeForm({start_date:'2030-10-26',local_time:'02:30',fold:'reject',rule:'single'});h.form.querySelectorAll=()=>[{value:'2030-10-26'},{value:'2030-10-27'}];entryTime.bindTimeFields(h.form,{settings,dateName:'start_date',timeName:'local_time',planDates:true});assert.match(h.host.innerHTML,/happened twice/);h.click('', 'later');assert.equal(h.nodes.fold.value,'later');
});
function controller(data,{hash='#doses',confirm=true}={}) {
  const requests=[],windows={},nodes={},dialogs={},location={hash};
  const element=()=>({innerHTML:'',textContent:'',dataset:{},hidden:false,listeners:{},contains(){return true;},addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);},async fire(type,event){for(const fn of this.listeners[type]??[])await fn(event);}});
  for(const id of ['#app','#dialog-root','#message'])nodes[id]=element();
  const dialog=id=>{const controls=Object.fromEntries(['[type="submit"]','.repeat-jab','#repeat-plan','#jab-error'].map(key=>[key,element()])),form={...element(),values:{date:'2030-03-11',time:'',repeat_days:''},querySelector:s=>controls[s]??null,querySelectorAll:()=>[]},close={};const node={...element(),form,showModal(){this.open=true;},close(){this.open=false;return this.fire('close');},querySelector:s=>s==='form'?form:s==='[data-action="close"]'?close:{...element(),setAttribute(){}}};nodes[id]=node;dialogs[id]=node;return node;};
  dialog('#day-view');dialog('#jab-dialog');
  // Containment is checked against the current serialized dialog, including
  // the delayed-close case when one dialog has already replaced another.
  nodes['#dialog-root'].contains=node=>Object.entries(dialogs).some(([id,d])=>d===node&&nodes['#dialog-root'].innerHTML.includes(`id="${id.slice(1)}"`));
  const context=createContext({...render,...dueUI,...chart,entryTime,setupUI,plannerUI,planner,logsUI,logsController,jabController,sessionUI,BRAND:{name:'Peakfade'},location,
    document:{querySelector:s=>s==='#jab-dialog'||s==='#day-view'?(nodes['#dialog-root'].innerHTML.includes(`id="${s.slice(1)}"`)?nodes[s]:null):nodes[s]??null,querySelectorAll:()=>[],addEventListener(){}},
    window:{PeakfadeTheme:{apply(){}},addEventListener(k,fn){windows[k]=fn;}},Date:class extends Date{static now(){return FIXTURE_NOW;}},setInterval(){},clearInterval(){},setTimeout(){},clearTimeout(){},confirm:()=>confirm,
    FormData:class{constructor(form){this.entries=Object.entries(form.values??{});}[Symbol.iterator](){return this.entries[Symbol.iterator]();}},
    fetch:async(path,options)=>{const body=options.body?JSON.parse(options.body):null;requests.push({path,body});if(path==='/api/setup')data.settings.setup_completed_at=new Date(FIXTURE_NOW).toISOString();return Response.json(path==='/api/bootstrap'?structuredClone(data):{saved:true});},
  });
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm,''),context);
  const click=async(dataset,inDialog=false)=>nodes[inDialog?'#dialog-root':'#app'].fire('click',{target:{closest:()=>({dataset,hasAttribute:()=>false})}});
  return {nodes,dialogs,requests,windows,location,click};
}
test('F6 real controller shows setup before the requested page, and Save/Skip submit only once per UI transition',async()=>{
  for(const skip of [false,true]){
    const data=withLogs(plannerFixture());data.settings.setup_completed_at=null;
    const h=controller(data);await new Promise(resolve=>setImmediate(resolve));assert.match(h.nodes['#app'].innerHTML,/<h1>Set up Peakfade/);
    const button={disabled:false},form={dataset:{form:'setup'},values:{timezone:zone,time_format:'24',weight_unit:'kg',height_cm:'',goal_weight:'',current_weight:skip?'bad':'84.9'},closest(){return this;},querySelector:()=>button};
    await h.nodes['#app'].fire('submit',{target:form,submitter:{name:skip?'skip':''},preventDefault(){}});
    const saved=h.requests.filter(r=>r.path==='/api/setup');assert.equal(saved.length,1);assert.equal(saved[0].body.skip,skip);assert.equal(saved[0].body.timezone,zone);assert.equal(saved[0].body.current_weight_kg,skip?undefined:84.9);assert.doesNotMatch(h.nodes['#app'].innerHTML,/<h1>Set up Peakfade/);
    h.windows.hashchange();assert.doesNotMatch(h.nodes['#app'].innerHTML,/<h1>Set up Peakfade/);
  }
  const h=controller(withLogs(plannerFixture()));await new Promise(resolve=>setImmediate(resolve));assert.match(h.nodes['#app'].innerHTML,/<h1>Doses/);
});
test('F8/F9 real controller routes day-view actions and confirms before discarding a jab for Supplies',async t=>{
  const previous=globalThis.FormData;t.after(()=>globalThis.FormData=previous);globalThis.FormData=class{constructor(form){this.entries=Object.entries(form.values);}[Symbol.iterator](){return this.entries[Symbol.iterator]();}};
  const data=withLogs(plannerFixture()),h=controller(data,{hash:'#plan'});await new Promise(resolve=>setImmediate(resolve));
  await h.click({calendarDay:'2030-03-20'});assert.equal(h.dialogs['#day-view'].open,true);assert.match(h.nodes['#dialog-root'].innerHTML,/Plan a dose on this day/);
  await h.click({dayPlan:'2030-03-20',dayRule:'single'},true);assert.match(h.nodes['#app'].innerHTML,/name="dates"[^>]+value="2030-03-20"/);assert.match(h.nodes['#app'].innerHTML,/value="single" selected/);
  await h.click({calendarDay:'2030-03-11'});assert.match(h.nodes['#dialog-root'].innerHTML,/Log another dose/);
  await h.click({dayLog:'2030-03-11'},true);assert.equal(h.dialogs['#jab-dialog'].open,true);assert.ok(h.dialogs['#jab-dialog'].form.listeners.submit.length);assert.match(h.nodes['#dialog-root'].innerHTML,/name="date"[^>]+value="2030-03-11"/);assert.match(h.nodes['#dialog-root'].innerHTML,/name="time" type="time" required value=""/);
  let prevented=false;await h.dialogs['#jab-dialog'].fire('click',{target:{closest:s=>s==='[data-add-pen]'?{}:null},preventDefault(){prevented=true;}});assert.equal(prevented,true);assert.equal(h.location.hash,'#supplies');assert.equal(h.dialogs['#jab-dialog'].open,false);
  const keep=controller(data,{confirm:false});await new Promise(resolve=>setImmediate(resolve));await keep.click({action:'log'});const before=keep.nodes['#dialog-root'].innerHTML;await keep.dialogs['#jab-dialog'].fire('click',{target:{closest:s=>s==='[data-add-pen]'?{}:null},preventDefault(){}});assert.equal(keep.dialogs['#jab-dialog'].open,true);assert.equal(keep.nodes['#dialog-root'].innerHTML,before);assert.equal(keep.location.hash,'#doses');
});
