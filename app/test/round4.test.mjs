import test from 'node:test';
import { installCoachHarness } from './coach-client-harness.mjs';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createContext,runInContext} from 'node:vm';
import {database} from './d1.mjs';
import {createApp} from '../server/worker.js';
import {EXPORTED_TABLES as OWNED_TABLES} from '../server/export.js';
import {bmi,cmToFeetInches,feetInchesToCm,validateProfile,weightFacts,kgToUnit,unitToKg} from '../public/lib/logs.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as sourcesUI from '../public/lib/sources.js';
import * as sessionUI from '../public/lib/session.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as setupUI from '../public/lib/setup.js';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import {plannerFixture,withLogs,FIXTURE_NOW} from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);
const entry=(id,date,kg)=>({id,kg,occurred_at:date+'T12:00:00.000Z',date_only:1,entry_date:date,source:'manual'});
function harness(t) {
  const DB=database();t.after(()=>DB.close());
  const clients=Object.fromEntries(['a','b'].map(user=>[user,createApp({authenticate:async()=>({email:user+'@example.test',verified:true}),now:()=>FIXTURE_NOW})]));
  const raw=(user,path,method='GET',body)=>clients[user].fetch(new Request('https://journal.test/api/'+path,{method,headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),{DB});
  const call=async(...args)=>{const r=await raw(...args);return {status:r.status,data:await r.json(),headers:r.headers};};
  return {DB,raw,call};
}
test('height converts cm and ft/in without changing canonical units and enforces numeric bounds',()=>{
  for(const cm of [100,152.4,175,180.123456,250]){const f=cmToFeetInches(cm);close(feetInchesToCm(f.feet,f.inches),cm);}
  assert.deepEqual(cmToFeetInches(null),{feet:'',inches:''});close(feetInchesToCm(5,6),167.64);
  for(const height_cm of [99.999,250.001,NaN,Infinity,-Infinity,'180',undefined])assert.throws(()=>validateProfile({height_cm,goal_weight_kg:null}));
  for(const goal_weight_kg of [19.99,400.01,NaN,Infinity,'80',undefined])assert.throws(()=>validateProfile({height_cm:null,goal_weight_kg}));
  for(const [feet,inches] of [[5.5,0],[5,-.01],[5,12],[5,Infinity],[9,0],[-1,0],['5',6]])assert.throws(()=>feetInchesToCm(feet,inches));
  for(const height_cm of [null,100,250])for(const goal_weight_kg of [null,20,400])assert.deepEqual(validateProfile({height_cm,goal_weight_kg}),{height_cm,goal_weight_kg});
});
test('profile entry follows the weight unit, preserves unchanged precision and clears optional values',()=>{
  const settings={weight_unit:'lb',height_cm:180.123456,goal_weight_kg:80.123456};
  const f=cmToFeetInches(settings.height_cm),fields={height_feet:String(f.feet),height_inches:String(Number(f.inches.toFixed(2))),goal_weight:String(Number(kgToUnit(settings.goal_weight_kg,'lb').toFixed(1)))};
  assert.deepEqual(logsController.profilePayload(fields,settings),{height_cm:settings.height_cm,goal_weight_kg:settings.goal_weight_kg});
  const nearFoot={...settings,height_cm:182.8799};assert.deepEqual(cmToFeetInches(nearFoot.height_cm,2),{feet:6,inches:0});
  assert.equal(logsController.profilePayload({...fields,height_feet:'6',height_inches:'0'},nearFoot).height_cm,nearFoot.height_cm);
  assert.match(logsUI.profileSettings({settings:nearFoot}),/name="height_feet"[^>]*value="6"/);assert.match(logsUI.profileSettings({settings:nearFoot}),/name="height_inches"[^>]*value="0"/);
  const changed=logsController.profilePayload({height_feet:'5',height_inches:'6',goal_weight:'150'},settings);close(changed.height_cm,167.64);close(changed.goal_weight_kg,68.0388555);
  assert.deepEqual(logsController.profilePayload({height_feet:'',height_inches:'',goal_weight:''},settings),{height_cm:null,goal_weight_kg:null});
  for(const fields of [{height_feet:'5',height_inches:'',goal_weight:''},{height_feet:'',height_inches:'6',goal_weight:''}])assert.throws(()=>logsController.profilePayload(fields,settings),/both/);
  assert.deepEqual(logsController.profilePayload({height_cm:'180',goal_weight:'80'},{weight_unit:'kg'}),{height_cm:180,goal_weight_kg:80});
  assert.throws(()=>logsController.profilePayload({height_cm:'99',goal_weight:''},{weight_unit:'kg'}),/height/);
  const data=withLogs(plannerFixture());data.settings={...data.settings,height_cm:null,goal_weight_kg:null};
  const metric=logsUI.profileSettings(data),imperial=logsUI.profileSettings({...data,settings:{...settings}});
  assert.match(metric,/Height \(cm\)/);assert.match(metric,/name="height_cm"[^>]*value=""/);assert.match(metric,/name="goal_weight"[^>]*value=""/);
  assert.match(imperial,/Height \(ft\)/);assert.match(imperial,/Height \(in\)/);assert.match(imperial,/Goal weight \(lb\)/);
  assert.doesNotMatch(metric+imperial,/name="(?:sex|birth_date|current_weight|start_weight)"/);
});
test('BMI uses stored kg and one height for both endpoints; changing display units does not change BMI',()=>{
  close(bmi(60,150),26.666666666666668);assert.equal(bmi(60,null),null);assert.equal(bmi(null,180),null);
  const weights=[entry('a','2030-02-01',100),entry('b','2030-03-01',90)];
  const f=weightFacts(weights,FIXTURE_NOW,'UTC',{height_cm:200});assert.equal(f.startBMI,25);assert.equal(f.currentBMI,22.5);assert.equal(f.bmiChange,-2.5);
  const noHeight=weightFacts(weights,FIXTURE_NOW,'UTC');assert.equal(noHeight.startBMI,null);assert.equal(noHeight.currentBMI,null);assert.equal(noHeight.bmiChange,null);
  const one=weightFacts([weights[0]],FIXTURE_NOW,'UTC',{height_cm:200});assert.equal(one.currentBMI,25);assert.equal(one.startBMI,25);assert.equal(one.bmiChange,null);
  const data={...withLogs(plannerFixture()),weights,settings:{timezone:'UTC',time_format:'24',weight_unit:'kg',height_cm:200}};
  for(const unit of ['kg','lb']){const html=logsUI.renderWeight({...data,settings:{...data.settings,weight_unit:unit}},{now:FIXTURE_NOW});assert.match(html,/>22.5<\/a>/);assert.match(html,/>25.0<\/a>/);assert.match(html,/>-2.5<\/a>/);assert.doesNotMatch(html,/overweight|obesity|underweight|normal weight|healthy|ideal/i);}
});
test('percent and average use first and latest local dates, with a seven-day minimum for average',()=>{
  const first=entry('a','2030-03-01',100),last=entry('b','2030-03-14',90);
  const f=weightFacts([last,first],FIXTURE_NOW,'UTC');close(f.percent,-10);close(f.perWeek,-10/(13/7));assert.equal(f.days,13);
  for(const [date,expected] of [['2030-03-01',null],['2030-03-07',null],['2030-03-08',-10]])assert.equal(weightFacts([first,entry('b',date,90)],FIXTURE_NOW,'UTC').perWeek,expected);
  assert.equal(weightFacts([],FIXTURE_NOW,'UTC').percent,null);assert.equal(weightFacts([first],FIXTURE_NOW,'UTC').perWeek,null);
  assert.equal(weightFacts([first,entry('b','2030-03-08',110)],FIXTURE_NOW,'UTC').percent,10);
  const dst=[{...entry('a','2026-03-28',100),date_only:0,occurred_at:'2026-03-28T11:00:00Z'},{...entry('b','2026-04-04',93),date_only:0,occurred_at:'2026-04-04T10:00:00Z'}];
  assert.equal(weightFacts(dst,FIXTURE_NOW,'Europe/Copenhagen').perWeek,-7,'Seven local days, despite 167 elapsed hours');
});
test('goal facts are optional, use the latest entry, reach at or below the goal, and disappear on clear',()=>{
  const data=withLogs(plannerFixture()),make=goal=>({...data,settings:{...data.settings,goal_weight_kg:goal}});
  // 166a: the goal value is the number with a smaller unit; the small "to go" line is unchanged.
  let html=logsUI.renderWeight(make(80),{now:FIXTURE_NOW});assert.match(html,/>80\.0<span class="weight-unit">\u00a0kg<\/span><\/span><\/a>/);assert.match(html,/>4.9\u00a0kg to go<\/a>/);
  for(const goal of [84.9,90]){html=logsUI.renderWeight(make(goal),{now:FIXTURE_NOW});assert.match(html,/>Goal reached<\/a>/);assert.doesNotMatch(html,/to go<\/a>/);}
  assert.doesNotMatch(logsUI.renderWeight(make(null),{now:FIXTURE_NOW}),/class="goal-fact"|weight-goal/);
  assert.doesNotMatch(render.renderHome(make(80),{now:FIXTURE_NOW}),/goal-fact|Goal reached|to go|Goal weight/);
  const lb=logsUI.renderWeight({...make(80),settings:{...make(80).settings,weight_unit:'lb'}},{now:FIXTURE_NOW});assert.match(lb,/>10.8\u00a0lb to go<\/a>/);
  const noEntries=weightFacts([],FIXTURE_NOW,'UTC',{goal_weight_kg:80});assert.equal(noEntries.goal,80);assert.equal(noEntries.toGoal,null);
});
test('every weight result links to its exact formula, with accessible names and WHO facts only on Facts and sources',()=>{
  const data=withLogs(plannerFixture()),html=logsUI.renderWeight(data,{now:FIXTURE_NOW}),facts=sourcesUI.renderSources(data);
  // 166a: a value with a unit holds spans, so its text is read without tags; 165a: Change order.
  const results=[...html.matchAll(/<a class="weight-result" href="([^"]+)" aria-label="([^"]+)">([\s\S]*?)<\/a>/g)].map(([all,href,label,inner])=>[all,href,label,inner.replace(/<[^>]+>/g,'')]);assert.equal(results.length,9);
  const keys=['weight-since-first','weight-percent','weight-weekly','weight-four-weeks','weight-bmi','weight-bmi','weight-bmi','weight-goal','weight-goal'];
  assert.deepEqual(results.map(m=>m[1].split('/')[1]),keys);
  for(const [,href,label,text] of results){assert.ok(label.length>text.length);assert.ok(label.endsWith('Facts and sources'));assert.ok(facts.includes(`id="${sourcesUI.sourceTarget(href)}"`));}
  const bmiFact=facts.split('id="source-weight-bmi"')[1].split('</article>')[0];assert.match(bmiFact,/adults only/);assert.match(bmiFact,/overweight is a BMI of 25 or more and obesity is 30 or more/);assert.match(bmiFact,/Children need age-specific references/);assert.match(bmiFact,/https:\/\/www.who.int\/news-room\/fact-sheets\/detail\/obesity-and-overweight/);assert.match(bmiFact,/rel="noopener noreferrer"/);assert.match(bmiFact,/Checked 11 Nov 2026/);
  assert.doesNotMatch(bmiFact,/18\.5|35|40|underweight/);assert.doesNotMatch(html,/WHO|overweight|obesity/);
  const noHeight=logsUI.renderWeight({...data,settings:{...data.settings,height_cm:null}},{now:FIXTURE_NOW});assert.match(noHeight,/<a class="source-link" href="#settings">Add your height in Settings to see BMI<\/a>/);assert.doesNotMatch(noHeight,/href="#sources\/weight-bmi"/);
  assert.match(html,/From 18 Feb 2030 to 13 Mar 2030/);
  for(const variant of [data,{...data,settings:{...data.settings,height_cm:null}},{...data,weights:[data.weights[0]]},{...data,weights:[]}]){
    const page=logsUI.renderWeight(variant,{now:FIXTURE_NOW}),entries=page.match(/<section class="panel weight-entries">([\s\S]*?)<\/section>/);
    assert.ok(entries,'Logged weights have an Entries section');assert.doesNotMatch(entries[1],/<details[^>]*\bopen\b/);
    // 167a: the chart legend's decorative key symbols are aria-hidden, as in the Level graph; no result is hidden.
    const visible=page.replace(entries[0],'');assert.doesNotMatch(visible,/<details\b|(?<!aria-)\bhidden\b|More results/);
    assert.match(visible,/<button class="primary" data-log-new="weight">Log weight<\/button>/);
    for(const title of ['Since start','Over the last 4 weeks','Percent since start','Average per week'])assert.ok(visible.includes('<dt>'+title+'</dt>'));
    assert.equal((visible.match(/class="weight-result"/g)??[]).length,(page.match(/class="weight-result"/g)??[]).length);
    assert.equal((entries[1].match(/data-log-edit="weight"/g)??[]).length,variant.weights.length);
    assert.equal((entries[1].match(/data-log-delete="weight"/g)??[]).length,variant.weights.length);
    assert.doesNotMatch(entries[1],/data-log-new/);
    if(variant.settings.height_cm==null)assert.match(visible,/Add your height in Settings to see BMI/);
    else for(const title of ['Current BMI','Start BMI','BMI change'])assert.ok(visible.includes('<dt>'+title+'</dt>'));
    assert.match(visible,/class="weight-goal"/);
    if(variant.weights.length<2)assert.match(visible,/Not enough entries/);
    if(!variant.weights.length)assert.match(entries[1],/No weights logged/);
  }
});
test('migration 0010 only adds nullable columns and preserves prior rows, schema objects and references',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  for(const file of readdirSync(new URL(previewName('../migrations/'),import.meta.url)).filter(f=>f<'0010').sort())db.exec(read('../migrations/'+file));
  db.exec("INSERT INTO users(user_id,email) VALUES('a','a@example.test'),('b','b@example.test'); INSERT INTO settings(user_id,theme,weight_unit) VALUES('a','dark','lb'),('b','system','kg'); INSERT INTO sites(user_id,id,name,position) VALUES('a','s','Saved site',1); INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,pain,notes) VALUES('a','j','2030-01-01T12:00:00Z','semaglutide','ozempic',0.8,'s','None','Saved jab'); INSERT INTO weights(user_id,id,occurred_at,kg,notes,date_only,entry_date,entry_timezone) VALUES('a','w','2030-01-01T12:00:00Z',80,'Saved weight',1,'2030-01-01','UTC'); INSERT INTO feelings VALUES('a','2030-01-01','Poor','UTC','2030-01-01T12:00:00Z'); INSERT INTO pk_overrides VALUES('a','tirzepatide',120,20,0.75); INSERT INTO phase_text_overrides VALUES('a','semaglutide','Low','Saved Now','Saved Watch','Saved Tip')");
  const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r=>r.name),before=Object.fromEntries(tables.map(name=>[name,db.prepare(`SELECT * FROM ${name}`).all()]));
  const objects=db.prepare("SELECT type,name,sql FROM sqlite_master WHERE type!='table' ORDER BY type,name").all();
  db.exec(read('../migrations/0010_profile.sql'));
  for(const table of tables)assert.deepEqual(db.prepare(`SELECT * FROM ${table}`).all().map(r=>{const row={...r};if(table==='settings'){assert.equal(row.height_cm,null);assert.equal(row.goal_weight_kg,null);delete row.height_cm;delete row.goal_weight_kg;}return row;}),before[table].map(r=>({...r})),table);
  assert.deepEqual(db.prepare("SELECT type,name,sql FROM sqlite_master WHERE type!='table' ORDER BY type,name").all(),objects);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  for(const [column,value] of [['height_cm',99.9],['height_cm',250.1],['goal_weight_kg',19.9],['goal_weight_kg',400.1],['height_cm',Infinity],['goal_weight_kg','bad']])assert.throws(()=>db.prepare(`UPDATE settings SET ${column}=? WHERE user_id='a'`).run(value),/CHECK/);
  db.exec("UPDATE settings SET height_cm=100,goal_weight_kg=20 WHERE user_id='a'; UPDATE settings SET height_cm=250,goal_weight_kg=400 WHERE user_id='b'");
});
test('profile API rejects invalid values, preserves fields for old clients, clears them and isolates users and exports',async t=>{
  const {call,raw}=harness(t),base={timezone:'UTC',time_format:'24'};
  let a=(await call('a','bootstrap')).data;assert.equal(a.settings.height_cm,null);assert.equal(a.settings.goal_weight_kg,null);
  assert.equal((await call('a','settings','PUT',{...base,height_cm:180.25,goal_weight_kg:80.125})).status,200);
  await call('b','settings','PUT',{...base,height_cm:155.75,goal_weight_kg:62.75});
  for(const bad of [{height_cm:99.99},{height_cm:250.01},{height_cm:'180'},{height_cm:true},{goal_weight_kg:19.9},{goal_weight_kg:400.1},{goal_weight_kg:'80'},{user_id:'b'},{sex:'x'},{birth_date:'2000-01-01'}])assert.equal((await call('a','settings','PUT',{...base,...bad})).status,400,JSON.stringify(bad));
  a=(await call('a','settings','PUT',{...base,weight_unit:'lb'})).data;assert.equal(a.height_cm,180.25);assert.equal(a.goal_weight_kg,80.125);
  assert.equal((await call('b','bootstrap')).data.settings.height_cm,155.75);
  assert.equal((await raw('a','export/data.json?user_id=b')).status,400);
  const r=await raw('a','export/data.json'),exported=await r.json();assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.match(r.headers.get('Content-Disposition'),/attachment/);
  assert.equal(exported.format_version,10);assert.equal(exported.tables.settings[0].height_cm,180.25);assert.equal(exported.tables.settings[0].goal_weight_kg,80.125);assert.equal(exported.tables.settings.length,1);assert.deepEqual(Object.keys(exported.tables).sort(),[...OWNED_TABLES,'coach_notes','account_consent'].sort());
  assert.doesNotMatch(JSON.stringify(exported),/155\.75|62\.75|b@example/);
  a=(await call('a','settings','PUT',{...base,height_cm:null,goal_weight_kg:null})).data;assert.equal(a.height_cm,null);assert.equal(a.goal_weight_kg,null);
  assert.equal((await call('a','export/data.json')).data.tables.settings[0].goal_weight_kg,null);assert.equal((await call('b','settings')).data.goal_weight_kg,62.75);
  for(const height_cm of [100,250])for(const goal_weight_kg of [20,400])assert.equal((await call('a','settings','PUT',{...base,height_cm,goal_weight_kg})).status,200);
});
test('Overview has one weight action inside Now, with a blank quick field and empty native time and explicit Now',()=>{
  const data=withLogs(plannerFixture()),home=render.renderHome(data,{now:FIXTURE_NOW});
  assert.match(home,/<p[^>]*>84.9\u00a0kg<\/p><p class="weight-context fine">[^<]+<\/p><button[^>]*>Log weight<\/button>/);assert.equal([...home.matchAll(/data-quick-weight=/g)].length,1);assert.ok(home.indexOf('id="level-now"')<home.indexOf('data-quick-weight='));assert.doesNotMatch(home,/<dialog/);
  assert.match(logsUI.renderHomeWeight({...data,weights:[]},{now:FIXTURE_NOW}),/>Log weight<\/button>/);
  assert.match(logsUI.renderHomeWeight({...data,settings:{...data.settings,weight_unit:'lb'}},{now:FIXTURE_NOW}),/>187.2\u00a0lb<\/p>/);
  const form=logsUI.renderLogForm('weight',data,{now:FIXTURE_NOW,quick:true});
  assert.match(form,/name="weight"[^>]*value="" placeholder="e.g. 84.9"/);assert.equal([...form.matchAll(/name="weight"/g)].length,1);assert.doesNotMatch(form,/name="notes"/);
  assert.match(form,/data-time-now>Now/);assert.match(form,/name="date"[^>]*value="2030-03-14"/);assert.match(form,/name="time" type="time" required value=""/);assert.match(form,/>Save<\/button>/);
  const empty=logsUI.renderLogForm('weight',{...data,weights:[]},{now:FIXTURE_NOW,quick:true});assert.match(empty,/placeholder="e.g. 84.9"/);
});
test('quick weight controller uses existing storage validation, keeps a rejected entry open and then saves in kg',async t=>{
  const {call}=harness(t),data=(await call('a','bootstrap')).data;data.settings.weight_unit='lb';
  const old={document:globalThis.document,FormData:globalThis.FormData};t.after(()=>Object.assign(globalThis,old));t.mock.method(Date,'now',()=>FIXTURE_NOW);
  const button={disabled:false},error={textContent:''},form={values:{},listeners:{},addEventListener(k,fn){this.listeners[k]=fn;},querySelector:s=>s.startsWith('[name=')?null:s==='[role="alert"]'?error:button};
  const dialog={listeners:{},showModal(){this.open=true;},close(){this.open=false;this.listeners.close?.();},addEventListener(k,fn){this.listeners[k]=fn;},querySelector:s=>s==='form'?form:{}};
  globalThis.document={querySelector:()=>dialog};globalThis.FormData=class{constructor(f){this.values=Object.entries(f.values);}[Symbol.iterator](){return this.values[Symbol.iterator]();}};
  let loaded=0;const context={data,dialogRoot:{contains(){return true;},innerHTML:''},api:async(path,method,body)=>{const r=await call('a',path,method,body);if(r.status>=400)throw new Error(r.data.error);return r.data;},load:async()=>{loaded++;},message(){}};
  assert.equal(await logsController.logClick({dataset:{quickWeight:'true'}},context),true);assert.equal(dialog.open,true);
  form.values={weight:'20',date:'2030-03-14',time:'11:00',fold:'reject'};await form.listeners.submit({preventDefault(){}});assert.equal(dialog.open,true);assert.equal(button.disabled,false);assert.match(error.textContent,/400\u00a0kg/);assert.equal((await call('a','weights')).data.length,0);
  form.values.weight='180';await form.listeners.submit({preventDefault(){}});assert.equal(dialog.open,false);assert.equal(loaded,1);
  const saved=(await call('a','weights')).data[0];close(saved.kg,81.6466266);assert.equal(saved.date_only,0);assert.equal(saved.occurred_at,'2030-03-14T11:00:00.000Z');assert.equal(saved.notes,'');assert.equal((await call('b','weights')).data.length,0);
});
test('quick weight no longer infers current time and requires an answer for a typed repeated hour',()=>{
  const data=withLogs(plannerFixture()),now=Date.parse('2026-10-25T01:30:42.123Z'),fields={date:'2026-10-25',time:'02:30',fold:'reject',weight:'84.9'};
  assert.throws(()=>logsController.logPayload('weight',fields,data,null,now),/twice/);assert.equal(logsController.logPayload('weight',{...fields,fold:'later'},data,null,now).occurred_at,'2026-10-25T01:30:00.000Z');
  assert.throws(()=>logsController.logPayload('weight',{...fields,time:'02:31'},data,null,now),/twice/);
  assert.equal(logsController.logPayload('weight',{...fields,time:'02:31',fold:'earlier'},data,null,now).occurred_at,'2026-10-25T00:31:00.000Z');
  assert.throws(()=>logsController.logPayload('weight',{...fields,date:'2026-03-29'},data,null,now),/did not exist/);
});
test('real profile form saves canonical values and real Facts route focuses every weight formula',async()=>{
  const data=withLogs(plannerFixture()),nodes={},handlers={},targets=[],requests=[];
  const el=()=>({contains(){return true;},innerHTML:'',listeners:{},addEventListener(k,v){this.listeners[k]=v;}});for(const id of ['#app','#dialog-root','#message'])nodes[id]=el();
  const location={hash:'#settings'},context=createContext({...render,...dueUI,plannerUI,logsUI,logsController,sourcesUI,sessionUI,entryTime,setupUI,BRAND:{name:'Peakfade'},location,
    planner:{localDate:()=> '2030-03-14'},rangeFor:()=>({start:0,end:1}),
    document:{querySelector:s=>nodes[s]??null,getElementById:id=>({scrollIntoView(){targets.push(id);},focus(){}}),addEventListener(){}},window:{PeakfadeTheme:{apply(){}},addEventListener(k,v){handlers[k]=v;}},setInterval(){},setTimeout(){},clearTimeout(){},
    FormData:class{constructor(form){this.values=Object.entries(form.values);}[Symbol.iterator](){return this.values[Symbol.iterator]();}},
    fetch:async(path,options)=>{requests.push({path,options});return Response.json(structuredClone(data));},
  });
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm,''),context);await new Promise(resolve=>setImmediate(resolve));
  const button={disabled:false},form={dataset:{form:'profile'},values:{height_cm:'175',goal_weight:''},closest(){return this;},querySelector(){return button;}};
  await nodes['#app'].listeners.submit({target:form,preventDefault(){}});
  const saved=JSON.parse(requests.find(r=>r.options.method==='PUT').options.body);assert.equal(saved.height_cm,175);assert.equal(saved.goal_weight_kg,null);
  assert.deepEqual(requests.filter(r=>r.options.method==='PUT'||r.options.method==='POST').map(r=>[r.path,r.options.method]),[['/api/settings','PUT']],'Saving Profile must never save a weight');
  for(const key of Object.keys(sourcesUI.WEIGHT_FACTS)){location.hash='#sources/'+key;handlers.hashchange();assert.equal(targets.at(-1),'source-'+key);assert.match(nodes['#app'].innerHTML,/<h1[^>]*>Facts and sources<\/h1>/);}
});
test('all previews have one h1, settings composes full facts, and the opaque stack contains three dialogs',()=>{
  // 155a adds the eight weight-trend- previews to the 2,212; 166a adds the eight weight-trend-*-text130- ones;
  // 167a/172a add 14 chart previews (360 px, one weigh-in) and the two overview-text130- ones;
  // 175a adds overview-text130-390- (two) and 174a the six wellness-weight-gated- ones.
  const names=readdirSync(new URL(previewName('../../preview/'),import.meta.url));assert.equal(names.length,2430);
  for(const name of names){const html=read('../../preview/'+name);assert.equal([...html.matchAll(/<h1(?:\s[^>]*)?>/g)].length,1,name);assert.doesNotMatch(html,/<form\b|<script|href="[#/]/);const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name);}
  const settings=read('../../preview/settings-phone.html');assert.match(settings,/<h1>Settings<\/h1>/);assert.match(settings,/<h2 id="source-top"[^>]*>Facts and sources<\/h2>/);assert.match(settings,/Height \(cm\)/);assert.match(settings,/Goal weight \(kg\)/);
  for(const key of Object.keys(sourcesUI.WEIGHT_FACTS))assert.ok(settings.includes(`id="source-${key}"`));
  const jab=read('../../preview/log-jab.html'),dialogs=[...jab.matchAll(/<dialog\b[\s\S]*?<\/dialog>/g)].map(m=>m[0]);assert.equal(dialogs.length,3);assert.match(dialogs[2],/<h2 id="log-title">Log weight<\/h2>/);assert.match(dialogs[2],/name="weight"[^>]*value="" placeholder="e.g. 84.9"/);
  assert.match(jab,/\.preview-frame \.static-overlay\{[^}]*background:var\(--paper\)/);assert.doesNotMatch(jab,/static-overlay::before/);
  const weight=read('../../preview/weight-phone.html'),entries=weight.match(/<section class="panel weight-entries">([\s\S]*?)<\/section>/);assert.ok(entries);assert.doesNotMatch(entries[1],/<details[^>]*\bopen\b/);assert.equal((entries[1].split('<div class="list-remainder"')[0].match(/data-log-edit="weight"/g)||[]).length,3);
  const visibleWeight=weight.replace(entries[0],'');assert.doesNotMatch(visibleWeight,/<details\b|More results/);assert.match(visibleWeight,/data-log-new="weight"/);assert.match(visibleWeight,/Current BMI/);assert.match(visibleWeight,/Percent since start/);assert.match(visibleWeight,/Average per week/);assert.match(visibleWeight,/4.9\u00a0kg to go/);assert.match(visibleWeight,/Without height, BMI shows:/);
  const home=read('../../preview/home-phone.html');assert.match(home,/<p[^>]*>84.9\u00a0kg<\/p><p class="weight-context fine">[^<]+<\/p><button[^>]*>Log weight<\/button>/);assert.doesNotMatch(home,/<dialog/);
  for(const html of [render.renderSettings(withLogs(plannerFixture())),sourcesUI.renderSources(withLogs(plannerFixture()))])assert.equal([...html.matchAll(/<h1(?:\s[^>]*)?>/g)].length,1,'Real app page');
});
import { previewName } from '../scripts/recap-fixtures.mjs';
