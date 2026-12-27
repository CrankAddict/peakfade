import test from 'node:test';
import { renderWellness,loadWellness } from '../public/lib/wellness.js';
import { hasAppMeasurements } from '../public/lib/metric-ui.js';
import { installCoachHarness } from './coach-client-harness.mjs';
import { parseDecimal } from '../public/lib/decimal.js';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createContext, runInContext } from 'node:vm';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { planDose } from './plan-intent.mjs';
import { DAY } from '../public/lib/engine.js';
import { editedInstant } from '../public/lib/time.js';
import { jabFlow, LOG_AHEAD_MS, FUTURE_LOG_ERROR } from '../public/lib/jab-flow.js';
import { attributeEffect, cycleGrid, yourLogs, feelingAt } from '../public/lib/logs.js';
import { defaultPhaseTexts } from '../public/lib/phases.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as chart from '../public/lib/chart.js';
import * as planner from '../public/lib/planner.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as sessionUI from '../public/lib/session.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as setupUI from '../public/lib/setup.js';
import { logsFixture, plannerFixture, withLogs, FIXTURE_NOW } from '../scripts/fixtures.mjs';

const NOW=FIXTURE_NOW,zone='Europe/Copenhagen',settings={timezone:zone,time_format:'24'};
const jab={occurred_at:new Date(NOW).toISOString(),medication_id:'ozempic',dose:.8,site_id:'site-1',pain:null,notes:'My note',vial_id:null};
function harness(t) {
  const DB=database();t.after(()=>DB.close());let time=NOW;
  const apps=Object.fromEntries(['a','b'].map(u=>[u,createApp({authenticate:async()=>({email:`${u}@example.test`,verified:true}),now:()=>time})]));
  async function raw(user,path,method='GET',body){return apps[user].fetch(new Request('https://journal.test/api/'+path,{method,headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),{DB});}
  async function call(...args){const r=await raw(...args);return {status:r.status,data:await r.json()};}
  // 438a: the planned branch of add-jab, as the API and MCP plan action reaches it (plan-intent.mjs).
  async function plan(user,body){await call(user,'bootstrap');return planDose(DB,`${user}@example.test`,body,time);}
  return {DB,raw,call,plan,setTime:value=>time=value};
}
const expectStatus=(r,status)=>{assert.equal(r.status,status,JSON.stringify(r.data));return r.data;};
test('438a Log dose logs up to an hour after now and refuses later; the plan action plans after now; both repeat branches keep dose and local clock across DST',()=>{
  for(const delta of [-1,0,1,LOG_AHEAD_MS]) {
    const flow=jabFlow({...jab,occurred_at:new Date(NOW+delta).toISOString()},null,settings,NOW);
    assert.equal(flow.planned,false);assert.equal(flow.plan,null);assert.equal(Object.hasOwn(flow,'button'),false);
  }
  assert.equal(LOG_AHEAD_MS,3600000);
  assert.throws(()=>jabFlow({...jab,occurred_at:new Date(NOW+LOG_AHEAD_MS+1).toISOString()},null,settings,NOW),{name:'RangeError',message:FUTURE_LOG_ERROR});
  assert.throws(()=>jabFlow({...jab,occurred_at:new Date(NOW+LOG_AHEAD_MS+1).toISOString()},7,settings,NOW),{message:FUTURE_LOG_ERROR},'Repeat: the same rule for the first dose');
  for(const delta of [-1,0])assert.throws(()=>jabFlow({...jab,occurred_at:new Date(NOW+delta).toISOString()},null,settings,NOW,{plan:true}),/time after now/);
  for(const delta of [1,DAY])assert.equal(jabFlow({...jab,occurred_at:new Date(NOW+delta).toISOString()},null,settings,NOW,{plan:true}).planned,true);
  for(const planned of [false,true]){
    const at=Date.parse('2030-03-24T11:00:00Z'),flow=jabFlow({...jab,occurred_at:new Date(at).toISOString()},7,settings,at+(planned?-1:0),{plan:planned});
    assert.equal(flow.plan.start_date,planned?'2030-03-24':'2030-03-31');assert.equal(flow.plan.local_time,'12:00');assert.equal(flow.plan.dose,.8);
    const next=planner.occurrence({...flow.plan,id:'p'},'2030-03-31');assert.equal(next.at,Date.parse('2030-03-31T10:00:00Z'));
  }
  for(const repeat of [0,91,1.5,'7'])assert.throws(()=>jabFlow(jab,repeat,settings,NOW),/1 to 90/);
  for(const repeat of [1,90])assert.equal(jabFlow(jab,repeat,settings,NOW).repeat,repeat);
});
test('438a add-jab boundary: the app logs up to an hour ahead and saves nothing later; only the plan intent plans, including subminute future instants',async t=>{
  const {call,plan,DB}=harness(t);
  for(const delta of [-1,0,1,LOG_AHEAD_MS]) {
    const r=expectStatus(await call('a','add-jab','POST',{jab:{...jab,occurred_at:new Date(NOW+delta).toISOString()}}),201);
    assert.equal(r.kind,'logged');assert.equal(typeof r.logged_jab_id,'string');assert.equal(r.plan_id,null);
  }
  for(const body of [{jab:{...jab,occurred_at:new Date(NOW+LOG_AHEAD_MS+1).toISOString()}},{jab:{...jab,occurred_at:new Date(NOW+DAY).toISOString()},repeat_days:7}]){
    const refused=await call('a','add-jab','POST',body);assert.equal(refused.status,400);assert.equal(refused.data.error,FUTURE_LOG_ERROR);
  }
  const r=expectStatus(await plan('a',{jab:{...jab,occurred_at:new Date(NOW+1).toISOString()}}),201);
  assert.equal(r.kind,'planned');assert.equal(r.logged_jab_id,null);
  const o=expectStatus(await call('a',`occurrences/${r.plan_id}:2030-03-14`),200);assert.equal(o.at,NOW+1);assert.equal(o.notes,jab.notes);assert.equal(o.site_id,jab.site_id);
  assert.equal((await plan('a',{jab})).data.error,'A planned dose needs a time after now.');
  const d=(await call('a','bootstrap')).data;assert.equal(d.jabs.length,4);assert.equal(d.plans.length,1);assert.equal(d.plans[0].rule,'single');
  assert.deepEqual(DB.sqlite.prepare('SELECT occurred_at FROM jabs ORDER BY occurred_at').all().map(row=>row.occurred_at),[-1,0,1,LOG_AHEAD_MS].map(delta=>new Date(NOW+delta).toISOString()));
});
test('repeat after a logged dose starts N days later; a planned series includes its first chosen date',async t=>{
  const {call,plan}=harness(t);await call('a','settings','PUT',settings);await call('b','settings','PUT',settings);
  for(const [user,offset,start] of [['a',0,'2030-03-21'],['b',DAY,'2030-03-15']]){
    const body={jab:{...jab,occurred_at:new Date(NOW+offset).toISOString()},repeat_days:7};
    // 438a: a planned series comes from the plan action only; the app refuses that first dose.
    if(offset)assert.equal((await call(user,'add-jab','POST',body)).data.error,FUTURE_LOG_ERROR);
    const r=expectStatus(await (offset?plan(user,body):call(user,'add-jab','POST',body)),201);
    const d=(await call(user,'bootstrap')).data,p=d.plans.find(p=>p.id===r.plan_id);
    assert.equal(d.jabs.length,user==='a'?1:0);assert.equal(p.start_date,start);assert.equal(p.local_time,'12:00');assert.equal(p.dose,.8);assert.equal(p.interval_days,7);
    assert.equal(planner.occurrence(p,start).dose,.8);
  }
});
test('repeat replaces only the chosen medication from its start date and preserves earlier occurrences',async t=>{
  const {call,plan:planDose}=harness(t);await call('a','settings','PUT',settings);
  const plan={medication_id:'ozempic',rule:'interval',interval_days:7,start_date:'2030-03-01',local_time:'12:00',timezone:zone,dose:.7};
  const old=expectStatus(await call('a','plans','POST',plan),201),other=expectStatus(await call('a','plans','POST',{...plan,medication_id:'wegovy'}),201);
  const r=expectStatus(await call('a','add-jab','POST',{jab,repeat_days:7}),201),state=(await call('a','bootstrap')).data;
  const prior=state.plans.find(p=>p.id===old.id),next=state.plans.find(p=>p.id===r.plan_id);
  assert.equal(prior.valid_until_at,'2030-03-20T23:00:00.000Z');assert.equal(next.replaces_id,old.id);assert.equal(next.valid_from_at,prior.valid_until_at);
  assert.ok(planner.occurrence(prior,'2030-03-15'));assert.equal(planner.occurrence(prior,'2030-03-22'),null);assert.ok(planner.occurrence(next,'2030-03-21'));
  assert.equal(state.plans.find(p=>p.id===other.id).valid_until_at,null);
  // A single planned dose (the plan action, 438a) does not silently end an existing recurrence.
  expectStatus(await planDose('a',{jab:{...jab,occurred_at:new Date(NOW+DAY).toISOString()}}),201);
  assert.equal((await call('a',`plans/${r.plan_id}`)).data.valid_until_at,null);
});
test('multiple current plans require selection, stale/foreign replacements cannot create a partial jab',async t=>{
  const {call}=harness(t),plan={medication_id:'ozempic',rule:'interval',interval_days:7,start_date:'2030-03-14',local_time:'12:00',timezone:'UTC',dose:.8};
  const p=expectStatus(await call('a','plans','POST',plan),201);await call('a','plans','POST',plan);
  assert.equal((await call('a','add-jab','POST',{jab,repeat_days:7})).status,400);
  assert.equal((await call('b','add-jab','POST',{jab,repeat_days:7,replace_plan_id:p.id})).status,409);
  expectStatus(await call('a','add-jab','POST',{jab,repeat_days:7,replace_plan_id:p.id}),201);
  assert.equal((await call('a','add-jab','POST',{jab,repeat_days:7,replace_plan_id:p.id})).status,409);
  assert.equal((await call('a','jabs')).data.length,1);assert.equal((await call('b','jabs')).data.length,0);
});
test('replacement after a timezone change keeps the chosen first future instant',async t=>{
  const {call,plan}=harness(t);await call('a','settings','PUT',{timezone:'Asia/Tokyo',time_format:'24'});
  const p=expectStatus(await call('a','plans','POST',{medication_id:'ozempic',rule:'interval',interval_days:7,start_date:'2030-03-01',local_time:'12:00',timezone:'America/Los_Angeles',dose:.8}),201);
  const first='2030-03-14T15:10:00.000Z'; // 15 Mar in Tokyo, 14 Mar in the old plan zone.
  // 438a: four hours ahead is a planned series (the plan action); the app refuses it.
  assert.equal((await call('a','add-jab','POST',{jab:{...jab,occurred_at:first},repeat_days:7})).data.error,FUTURE_LOG_ERROR);
  const saved=expectStatus(await plan('a',{jab:{...jab,occurred_at:first},repeat_days:7}),201);
  // repeat-zone-1: the new plan keeps the old plan's zone, so its first dose has that zone's date.
  const o=expectStatus(await call('a',`occurrences/${saved.plan_id}:2030-03-14`),200);assert.equal(o.at,Date.parse(first));
  assert.equal((await call('a',`plans/${saved.plan_id}`)).data.timezone,'America/Los_Angeles');
  assert.equal((await call('a',`plans/${p.id}`)).data.valid_until_at,new Date(NOW).toISOString());
});
test('invalid repeat/real-only fields and cross-account site/vial references fail without writes',async t=>{
  const {call,plan}=harness(t),future={...jab,occurred_at:new Date(NOW+DAY).toISOString()};
  const site=expectStatus(await call('a','sites','POST',{name:'Private site',position:20,active:1}),201);
  const vial=expectStatus(await call('a','vials','POST',{type:'Pen',name:'A',medication_id:'ozempic',total_mg:6.4,total_ml:1.2,active:1}),201);
  for(const body of [{jab,repeat_days:0},{jab,repeat_days:91},{jab:{...future,pain:'None'}},{jab:{...future,vial_id:vial.id}},{jab:{...jab,pain:'No pain'}},{jab:{...jab,pain:'Unbearable'}},{jab:{...jab,dose:0}}])assert.equal((await call('a','add-jab','POST',body)).status,400,JSON.stringify(body));
  // The planned branch (the plan action since 438a) still refuses fields of actual doses.
  // Round 5 part 2a (129a): the server's sentence is the app's.
  for(const body of [{jab:{...future,pain:'None'}},{jab:{...future,vial_id:vial.id}}])assert.equal((await plan('a',body)).data.error,'Pain and supplies can only be added to a logged dose, not a planned one.',JSON.stringify(body));
  for(const change of [{site_id:site.id},{vial_id:vial.id}])assert.equal((await call('b','add-jab','POST',{jab:{...jab,...change},repeat_days:7})).status,400);
  const state=(await call('a','bootstrap')).data;assert.equal(state.jabs.length,0);assert.equal(state.plans.length,0);
});
test('existing replace-from-date rejection and a raced plan deletion roll back the entire addition',async t=>{
  const {call,DB}=harness(t),plan={medication_id:'ozempic',rule:'interval',interval_days:7,start_date:'2030-03-01',local_time:'12:00',timezone:'UTC',dose:.8};
  const p=expectStatus(await call('a','plans','POST',plan),201);
  const rejected=await call('a','add-jab','POST',{jab:{...jab,occurred_at:'2030-03-01T11:00:00Z'},repeat_days:7});
  assert.equal(rejected.status,400);assert.match(rejected.data.error,/today or a later date/);assert.equal((await call('a','jabs')).data.length,0);
  const batch=DB.batch,prepare=DB.prepare;let ready=false;
  DB.prepare=sql=>{if(sql.startsWith('UPDATE plans SET valid_until_at=')&&sql.includes('active=1'))ready=true;return prepare(sql);};
  DB.batch=async statements=>{if(ready){ready=false;DB.sqlite.prepare('UPDATE plans SET active=0 WHERE id=?').run(p.id);}return batch(statements);};
  assert.equal((await call('a','add-jab','POST',{jab,repeat_days:7})).status,409);
  assert.equal((await call('a','jabs')).data.length,0);assert.equal((await call('a','plans')).data.length,1);
});
test('planned site and notes survive editing and Mark as taken with new pain choices',async t=>{
  const {call,plan,setTime}=harness(t),future={...jab,occurred_at:new Date(NOW+DAY).toISOString()};
  const saved=expectStatus(await plan('a',{jab:future}),201);
  const p=(await call('a',`plans/${saved.plan_id}`)).data;
  const revised=expectStatus(await call('a',`plans/${p.id}`,'PUT',{plan:{medication_id:'ozempic',rule:'single',dates:['2030-03-15'],start_date:'2030-03-15',local_time:'11:00',timezone:'UTC',dose:.9}}),200);
  const route=`occurrences/${revised.id}:2030-03-15`,o=expectStatus(await call('a',route),200);
  assert.equal(o.site_id,'site-1');assert.equal(o.notes,'My note');assert.equal(o.dose,.9);
  const view=withLogs(plannerFixture());view.sites[0].active=0;
  assert.match(render.renderJabForm(view,{now:NOW+DAY,occurrence:o}),/<option value="site-1" selected>/);
  assert.match(render.renderJabForm(view,{now:NOW+DAY,occurrence:o}),/>My note<\/textarea>/);
  setTime(NOW+DAY);const result=expectStatus(await call('a',route,'POST',{jab:{...future,dose:o.dose,site_id:o.site_id,notes:o.notes,pain:'None'}}),201);
  const actual=(await call('a',`jabs/${result.logged_jab_id}`)).data;assert.equal(actual.pain,'None');assert.equal(actual.notes,'My note');
  assert.equal((await call('a',route,'POST',{jab:future})).status,409);assert.equal((await call('b',route)).status,404);
});
test('retired feelings routes refuse stale daily clients for today, history, future dates and other users',async t=>{
  const {call,setTime}=harness(t);await call('a','settings','PUT',settings);
  for(const feeling of ['Good','OK','Poor'])expectStatus(await call('a','feelings/2030-03-14','PUT',{feeling}),410);
  assert.equal((await call('a','feelings')).status,410);assert.equal((await call('b','feelings/2030-03-14')).status,410);
  for(const date of ['2029-12-31','2030-03-15','2030-02-30','1899-12-31','2200-01-01'])assert.equal((await call('a',`feelings/${date}`,'PUT',{feeling:'Poor'})).status,410);
  for(const body of [{feeling:'Bad'},{feeling:null}])assert.equal((await call('a','feelings/2030-03-14','PUT',body)).status,410);
  assert.equal((await call('a','feelings/2030-03-14','PUT',{feeling:'Poor',user_id:'other'})).status,400,'Central selector rejection precedes the retired handler');
  setTime(Date.parse('2030-03-14T23:00:00Z'));expectStatus(await call('a','feelings/2030-03-15','PUT',{feeling:'Good'}),410);
});
test('feelings JSON and CSV export retain dates, isolation and download headers',async t=>{
  const {call,raw,DB}=harness(t);await call('a','settings','PUT',settings);await call('b','bootstrap');
  for(const [who,date,feeling]of [['a','2030-03-14','Poor'],['b','2030-03-13','Good']])DB.sqlite.prepare('INSERT INTO feelings SELECT user_id,?,?,?,? FROM users WHERE email=?').run(date,feeling,zone,new Date(NOW).toISOString(),who+'@example.test');
  const json=(await call('a','export/data.json')).data;assert.equal(json.tables.feelings.length,1);assert.equal(json.tables.feelings[0].feeling,'Poor');assert.ok('plan_jab_details' in json.tables);
  const r=await raw('a','export/feelings.csv'),text=await r.text();
  assert.equal(r.status,200);assert.equal(r.headers.get('Content-Disposition'),'attachment; filename="peakfade-feel.csv"');assert.equal(r.headers.get('Cache-Control'),'no-store');assert.equal(r.headers.get('X-Frame-Options'),'DENY');
  assert.match(text,/"local_date","feeling","entry_timezone","updated_at_utc","updated_at_local","timezone"/);
  assert.match(text,/"2030-03-14","Poor","Europe\/Copenhagen"/);assert.match(text,/2030-03-14T12:00:00.000\+01:00/);assert.doesNotMatch(text,/2030-03-13|Good/);
});
test('Felt poor uses copied untimed check-ins, completed cycles and exact all/partial wording',()=>{
  const data=logsFixture();data.side_effects=[];
  const row=cycleGrid(data,'semaglutide',{now:NOW}).rows.find(r=>r.id==='feeling-poor');assert.equal(row.exact.get(1).cycles.size,4);
  assert.equal(yourLogs(data,'semaglutide',1,NOW)[0].text,'Your logs: felt poor on day 1 after each of your last 4 doses.');
  data.check_ins.pop();assert.equal(yourLogs(data,'semaglutide',1,NOW)[0].text,'Your logs: felt poor on day 1 after 3 of your last 4 doses.');
  data.check_ins=data.check_ins.map(f=>({...f,feeling:'Good'}));assert.deepEqual(yourLogs(data,'semaglutide',1,NOW),[]);
  assert.equal(cycleGrid(data,'semaglutide',{now:NOW}).rows.find(r=>r.id==='feeling-poor').exact.size,0);
  assert.equal(feelingAt({local_date:'2030-03-14'},zone,NOW),NOW);assert.equal(feelingAt({local_date:'2030-03-15'},zone,NOW),null);
  assert.equal(feelingAt({local_date:'2030-03-13'},zone,NOW),Date.parse('2030-03-13T22:59:59.999Z'));
});
test('attribution includes the 14-day boundary, extends to twice the preceding gap and ignores future jabs',()=>{
  const at=Date.parse('2030-03-01T12:00:00Z'),j={id:'last',occurred_at:new Date(at).toISOString(),substance_id:'semaglutide'};
  const entry=delta=>({occurred_at:new Date(at+delta).toISOString()});
  assert.equal(attributeEffect(entry(14*DAY),[j],zone).length,1);assert.equal(attributeEffect(entry(14*DAY+1),[j],zone).length,0);
  const previous={...j,id:'previous',occurred_at:new Date(at-10*DAY).toISOString()},future={...j,id:'future',occurred_at:new Date(at+50*DAY).toISOString()};
  assert.equal(attributeEffect(entry(20*DAY),[previous,j,future],zone).length,1);assert.equal(attributeEffect(entry(20*DAY+1),[previous,j,future],zone).length,0);
  const switched=logsFixture(true),latest=switched.side_effects[0];assert.deepEqual(attributeEffect(latest,switched.jabs,zone).map(a=>a.substance),['tirzepatide']);
  const view=logsUI.renderEffects(switched,{now:NOW}),entries=view.split('class="effect-row"');assert.doesNotMatch(view,/Semaglutide · Day 26 since dose/);
});
test('quick effects stay in fixed order; all remaining and user effects belong under Show all',()=>{
  const data=logsFixture();data.effect_types.reverse();data.effect_types.push({id:'custom',name:'My effect',active:1,builtin:0});
  const html=logsUI.effectPicker(data),[quick,more]=html.split('<div class="list-remainder"');
  assert.deepEqual([...quick.matchAll(/name="effect_id" value="([^"]+)"/g)].map(m=>m[1]),['effect-4','effect-1','effect-3','effect-2','effect-5','effect-10']);
  assert.match(more,/<button[^>]*data-list-toggle="\d+"[^>]*aria-expanded="false">Show all \d+<\/button>/);for(const name of ['Less appetite','Burping','Heartburn','Injection site reaction','My effect'])assert.ok(more.includes(name));
  assert.doesNotMatch(quick,/Less appetite|My effect/);assert.match(logsUI.effectPicker(data,{effect_id:'custom'}),/id="effect-options-more">/);
});
test('round 2 retains effect severity, short dates, rounded strength and collapsed sites',()=>{
  const data=logsFixture(),html=logsUI.renderEffects(data,{now:NOW});
  assert.doesNotMatch(html,/Day \d+ since dose|cycle-table/);assert.match(html,/Severe/);
  const vials=logsUI.renderVials(data,{now:NOW});assert.match(vials,/5.33\u00a0mg\/mL/);assert.doesNotMatch(vials,/5.333|Uses all plans|estimate subtracts linked doses|First used [^<]*2030/);assert.match(vials,/Pens hold a little extra for priming/);
  assert.equal(logsUI.calendarLabel('2030-03-13',settings,NOW),'13 Mar');assert.equal(logsUI.calendarLabel('2029-03-13',settings,NOW),'13 Mar 2029');
  assert.doesNotMatch(logsUI.logStamp(NOW,settings,NOW),/2030/);assert.match(logsUI.logStamp(NOW-DAY*366,settings,NOW),/2029/);
  assert.doesNotMatch(logsUI.renderWeight(data,{now:NOW}),/>manual</);data.weights[0].source='import';assert.match(logsUI.renderWeight(data,{now:NOW}),/import/);
  assert.match(render.renderSettings(data),/<details id="injection-sites"><summary class="disclosure-toggle">Injection sites \(14\)<\/summary>/);
  assert.match(render.renderHome(data,{now:NOW}),/How do you feel right now\?/);assert.match(renderWellness(data,{now:NOW}),/<h3>Check-ins<\/h3>/);
});
test('Watch has an explicit starting and increasing line for both semaglutide brands',()=>{
  for(const medication_id of ['ozempic','wegovy']){
    const t=defaultPhaseTexts('semaglutide','Rising',{medication_id,increased:true});
    assert.equal(t.watch_text.split('\n').length,2);assert.match(t.watch_text,/starting the medicine or increasing the dose/);
  }
});
test('migration 0008 maps all legacy pains and preserves jab bytes, links, constraints and triggers',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const files=readdirSync(new URL('../migrations/',import.meta.url)).sort();
  for(const file of files.filter(f=>f<'0008'))db.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
  db.exec("INSERT INTO users(user_id,email) VALUES('u','u@example.test'); INSERT INTO sites(user_id,id,name,position) VALUES('u','s','Site',0); INSERT INTO vials(user_id,id,type,brand_id,total_mg,total_ml) VALUES('u','v','Pen','ozempic',6.4,1.2); INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES('u','p','semaglutide','ozempic','interval',7,'11:00','UTC','2030-03-01',0.8)");
  const pains=['No pain','Mild','Moderate','Distressing','Severe','Unbearable',null],mapped=['None','Mild','Moderate','Severe','Severe','Severe',null];
  for(const [i,pain] of pains.entries())db.prepare('INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,pain,notes,vial_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run('u',String(i),'2030-03-01T11:00:42.123Z','semaglutide','ozempic',.8,'s',pain,'Saved notes','v');
  db.exec("INSERT INTO occurrence_overrides(user_id,plan_id,original_date,status,logged_jab_id) VALUES('u','p','2030-03-01','done','0')");
  const before=db.prepare('SELECT * FROM jabs ORDER BY id').all().map(r=>({...r})),link={...db.prepare('SELECT * FROM occurrence_overrides').get()};
  const triggers=db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").all().map(r=>({...r}));
  db.exec(readFileSync(new URL('../migrations/0008_feelings_pain_jab_details.sql',import.meta.url),'utf8'));
  assert.deepEqual(db.prepare('SELECT * FROM jabs ORDER BY id').all().map(r=>({...r})),before.map((r,i)=>({...r,pain:mapped[i]})));
  assert.deepEqual({...db.prepare('SELECT * FROM occurrence_overrides').get()},link);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").all().map(r=>({...r})),triggers);
  for(const pain of ['No pain','Distressing','Unbearable'])assert.throws(()=>db.prepare("UPDATE jabs SET pain=? WHERE id='1'").run(pain),/CHECK/);
  assert.throws(()=>db.exec("UPDATE jabs SET vial_id='foreign' WHERE id='1'"),/ownership/);
  db.exec("DELETE FROM jabs WHERE id='0'");assert.equal(db.prepare('SELECT status FROM occurrence_overrides').get().status,'planned');assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('real Log dose controller keeps one mode, logs up to an hour ahead, refuses later on the time field, replaces disclosure and records timed check-ins',async t=>{
  // Bounded DOM/event doubles exercise the shipped handlers. They do not
  // claim native dialog layout, focus or browser interaction validation.
  const previous=globalThis.FormData;t.after(()=>{globalThis.FormData=previous;});
  const Form=class{constructor(form){this.values=Object.entries(form.values??{});}[Symbol.iterator](){return this.values[Symbol.iterator]();}};
  globalThis.FormData=Form;
  const data=withLogs(plannerFixture()),calls=[],intervals=new Map();let clock=NOW,sequence=0;
  // due-match-1: insertAdjacentHTML records the planned-dose checkbox Log dose adds before Repeat
  // (this fixture has one due Ozempic slot, so it is added, unticked, and the requests stay the same).
  const el=()=>({contains(){return true;},innerHTML:'',textContent:'',hidden:false,dataset:{},listeners:{},added:[],insertAdjacentHTML(position,html){this.added.push([position,html]);},addEventListener(name,fn){this.listeners[name]=fn;}});
  const nodes={'#app':el(),'#dialog-root':el(),'#message':el()},button=el(),repeatJab=el(),replace=el(),error=el(),med=el(),from=el(),pain=el(),close=el(),clockQuestion=el();
  // 438a: the time error is added after the clock question and removed again; the visible time input carries aria-invalid.
  let timeError=null;clockQuestion.insertAdjacentHTML=(position,html)=>{clockQuestion.added.push([position,html]);timeError={html,remove(){timeError=null;}};};
  const attributes=new Map([['aria-describedby','jab-time-example']]),timeInput={getAttribute:name=>attributes.get(name)??null,setAttribute:(name,value)=>attributes.set(name,value),removeAttribute:name=>attributes.delete(name)};
  const labels=[from,pain].map(select=>({...el(),querySelector:()=>select}));
  // The form runs every listener of an event in order, as the DOM does (the time error clears beside the refresh).
  const form={...el(),handlers:{},addEventListener(name,fn){const list=this.handlers[name]??=[];list.push(fn);this.listeners[name]=event=>{let result;for(const handler of list)result=handler(event);return result;};},
    values:{date:'2030-03-14',time:'12:00',fold:'reject',medication_id:'ozempic',dose:'.8',site_id:'site-1',pain:'Mild',notes:'From form',vial_id:'synthetic-pen',repeat_days:''},
    querySelector:s=>({'[type="submit"]':button,'.repeat-jab':repeatJab,'#repeat-plan':replace,'#jab-error':error,'[data-clock-question]':clockQuestion,'#jab-time-error':timeError,'.time-input input':timeInput}[s]),querySelectorAll:()=>labels};
  // Each opening renders a new form, so the previous opening's form listeners are gone.
  const dialog={...el(),showModal(){this.open=true;button.disabled=false;form.handlers={};},close(){this.open=false;this.listeners.close();},querySelector:s=>({'form':form,'[data-action="close"]':close,'[name="medication_id"]':med,'[name="dose"]':el(),'[name="vial_id"]':from,'#med-warning':el()}[s])};
  nodes['#jab-dialog']=dialog;
  const location={hash:'#doses'},windowHandlers={};
  const context=createContext({renderWellness,loadWellness,hasAppMeasurements,parseDecimal,...render,...dueUI,...chart,planner,plannerUI,logsUI,logsController,jabController,sessionUI,entryTime,setupUI,editedInstant,DAY,BRAND:{name:'Peakfade'},FormData:Form,
    document:{querySelector:s=>nodes[s]??null,querySelectorAll:()=>[],addEventListener(){}},location,Date:class extends Date{static now(){return clock;}},
    window:{PeakfadeTheme:{apply(){}},addEventListener(k,v){windowHandlers[k]=v;}},setTimeout(){},clearTimeout(){},setInterval(fn){intervals.set(++sequence,fn);return sequence;},clearInterval(id){intervals.delete(id);},
    fetch:async(url,options)=>{const body=options.body?JSON.parse(options.body):null;calls.push({url,body});return Response.json(url==='/api/bootstrap'?structuredClone(data):{kind:Date.parse(body?.jab?.occurred_at)>clock?'planned':'logged'});},
  });
  installCoachHarness(context);
  runInContext(readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,''),context);await new Promise(resolve=>setImmediate(resolve));
  const click=dataset=>nodes['#app'].listeners.click({target:{closest:()=>({dataset,hasAttribute:()=>false})}});
  const unchanged=()=>{assert.equal(button.textContent,'');assert.ok(labels.every(l=>!l.hidden&&!l.querySelector().disabled));};
  await click({action:'log'});unchanged();assert.equal(repeatJab.added.length,1,'the planned-dose checkbox goes before Repeat');assert.equal(repeatJab.added[0][0],'beforebegin');
  // 12:01 with Repeat: one minute ahead is a logged dose; its series starts 7 days later. Pain and supplies stay.
  form.values.time='12:01';form.values.repeat_days='7';form.listeners.input();unchanged();
  assert.match(replace.innerHTML,/Replaces your current plan for this medicine from 21 Mar/);assert.doesNotMatch(replace.innerHTML,/2030/);
  // 13:01 is more than an hour ahead: no replacement line, and saving is refused on the time field without a request.
  form.values.time='13:01';form.listeners.input();assert.equal(replace.innerHTML,'');unchanged();
  await form.listeners.submit({preventDefault(){},currentTarget:form});
  assert.equal(calls.filter(c=>c.url==='/api/add-jab').length,0);assert.equal(dialog.open,true);assert.equal(button.disabled,false);assert.equal(error.textContent,'');
  assert.deepEqual(clockQuestion.added,[['afterend',jabController.futureErrorHTML()]]);
  assert.equal(timeError.html,'<p class="form-error" id="jab-time-error" role="alert">That&#39;s in the future. Log a dose once you&#39;ve taken it. To plan one, use <a href="#plan" data-plan-link>Plan</a>.</p>');
  assert.equal(attributes.get('aria-invalid'),'true');assert.equal(attributes.get('aria-describedby'),'jab-time-example jab-time-error');
  // At 12:01 the timed refresh finds 13:01 exactly an hour ahead, which may be logged. Editing the time clears the error.
  clock=NOW+60000;for(const fn of intervals.values())fn();assert.match(replace.innerHTML,/from 21 Mar/);assert.ok(timeError,'the error stays until the time is edited');
  clock=NOW;form.values.time='12:01';form.listeners.input({target:form});assert.equal(timeError,null);assert.equal(attributes.has('aria-invalid'),false);assert.equal(attributes.get('aria-describedby'),'jab-time-example');
  assert.match(replace.innerHTML,/from 21 Mar/);
  clock=NOW;form.listeners.change();await form.listeners.submit({preventDefault(){},currentTarget:form});
  let saved=calls.find(c=>c.url==='/api/add-jab');assert.equal(saved.body.jab.pain,'Mild');assert.equal(saved.body.jab.vial_id,'synthetic-pen');assert.equal(saved.body.repeat_days,7);assert.equal(saved.body.jab.dose,.8);
  assert.equal(saved.body.jab.occurred_at,'2030-03-14T11:01:00.000Z');assert.equal(dialog.open,false);
  await click({action:'log'});form.values.time='12:00';form.values.repeat_days='';form.listeners.input();await form.listeners.submit({preventDefault(){},currentTarget:form});
  saved=calls.filter(c=>c.url==='/api/add-jab').at(-1);assert.equal(saved.body.jab.pain,'Mild');assert.equal(saved.body.jab.vial_id,'synthetic-pen');assert.equal(saved.body.repeat_days,null);
  location.hash='#wellness';windowHandlers.hashchange();
  await click({checkin:'feeling',rating:'Poor'});const checkin=calls.find(c=>c.url==='/api/check-ins');assert.equal(checkin.body.feeling,'Poor');assert.equal(checkin.body.mode,'quick');assert.match(checkin.body.request_id,/^[0-9a-f-]{36}$/);
  assert.match(nodes['#app'].innerHTML,/data-log-new="checkin"/);assert.doesNotMatch(nodes['#app'].innerHTML,/data-feeling-date|name="feeling_date"/);
});
