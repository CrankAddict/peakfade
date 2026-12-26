import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { SUBSTANCES, MEDICATIONS, SUPPLIES_NAME, hasLevel, latestMedication } from '../public/lib/catalog.js';
import { validatePK, levelAt, DAY } from '../public/lib/engine.js';
import { renderJabForm, renderJabSite, renderJabPain, renderJabs, renderHome, renderSettings, rotation, orderedJabSites, engineJabs } from '../public/lib/render.js';
import { graphData, renderPlanEditor, renderDraftCurve, renderTextSettings, renderPlan } from '../public/lib/planner-ui.js';
import { renderLogForm, renderVials, renderAllLogs, logNavigation, fromOptions, penField, renderEffects } from '../public/lib/logs-ui.js';
import { vialFacts, allLogEntries, preferredVial, compatibleSupplies } from '../public/lib/logs.js';
import { logPayload, vialBody, zonePayload } from '../public/lib/logs-controller.js';
import { addition, bindSupplyManagement } from '../public/lib/jab-controller.js';
import { FUTURE_LOG_ERROR } from '../public/lib/jab-flow.js';
import { planDose } from './plan-intent.mjs';
import { referenceForm } from './reference-form-fixture.mjs';
import { medicationSelect, medicationOptions, medicationPayload, renderMedicationDialog, openMedicationDialog } from '../public/lib/medication-ui.js';
import { renderSources } from '../public/lib/sources.js';
import { oralFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { released, components } from '../server/combination.js';
import { lockSessionView, guardSessionEvent } from '../public/lib/session.js';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
const ORAL={occurred_at:'2030-03-14T09:00:00.000Z',medication_id:'rybelsus',dose:6,site_id:null,notes:'Oral note',timezone:'Europe/Copenhagen'};
function harness(t) {
  const DB=database();t.after(()=>DB.close());let time=FIXTURE_NOW;
  const apps=Object.fromEntries(['a','b'].map(user=>[user,createApp({authenticate:async()=>({email:`${user}@example.test`,verified:true}),now:()=>time})]));
  const raw=(user,path,method='GET',body)=>apps[user].fetch(new Request(`https://peakfade.test/api/${path}`,{method,...(body===undefined?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})}),{DB});
  return {DB,raw,setTime(value){time=value;},async call(...args){const response=await raw(...args);return {status:response.status,data:await response.json()};}};
}
function oldDatabase() {
  const db=new DatabaseSync(':memory:');
  for(const file of readdirSync(new URL(previewName('../migrations/'),import.meta.url)).filter(f=>f<'0012').sort())db.exec(read('../migrations/'+file));
  db.exec(`
    INSERT INTO users(user_id,email) VALUES('a','a@example.test'),('b','b@example.test');
    INSERT INTO settings(user_id,timezone,theme) VALUES('a','Europe/Copenhagen','dark'),('b','UTC','light');
    INSERT INTO sites(user_id,id,name,position) VALUES('a','s','Saved site',0),('b','s','Other site',0);
    INSERT INTO custom_medications VALUES('a','c','Existing custom',30,3,0.7);
    INSERT INTO pk_overrides VALUES('a','semaglutide',160,40,0.88);
    INSERT INTO vials(user_id,id,type,name,brand_id,total_mg,total_ml,active) VALUES('a','v','Pen','Saved pen','ozempic',20,2,0);
    INSERT INTO vials(user_id,id,type,name,custom_id,total_mg,total_ml) VALUES('a','vc','Vial','Custom vial','c',10,2);
    INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,notes,vial_id,pain,timezone) VALUES('a','j','2030-03-13T09:00:42.123Z','semaglutide','ozempic',0.8,'s','Kept note','v','Mild','Europe/Copenhagen');
    INSERT INTO jabs(user_id,id,occurred_at,custom_id,dose,site_id,vial_id) VALUES('a','jc','2030-03-12T10:00:00Z','c',2,'s','vc');
    INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES('a','p','semaglutide','ozempic','interval',7,'10:00','UTC','2030-03-13',0.8);
    INSERT INTO plans(user_id,id,custom_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES('a','pc','c','interval',7,'11:00','UTC','2030-03-12',2);
    INSERT INTO plan_steps VALUES('a','p','2030-03-20',0.9);
    INSERT INTO plan_weekdays VALUES('a','p',3,'10:00');
    INSERT INTO plan_dates VALUES('a','p','2030-03-13');
    INSERT INTO plan_jab_details VALUES('a','p','s','Plan note');
    INSERT INTO occurrence_overrides VALUES('a','p','2030-03-13',NULL,'done','j');
    INSERT INTO planned_jabs(user_id,id,plan_id,original_at,scheduled_at,substance_id,dose,status,logged_jab_id) VALUES('a','legacy','p','2030-03-13T09:00:42.123Z','2030-03-13T09:00:42.123Z','semaglutide',0.8,'done','j');
    INSERT INTO phase_text_overrides VALUES('a','c','Low','Saved Now','Saved Watch','Saved Tip');
    INSERT INTO effect_types VALUES('a','e','Saved effect',1,0);
    INSERT INTO side_effects(user_id,id,occurred_at,type,severity,effect_id,timezone) VALUES('a','effect','2030-03-13T10:00:00Z','Saved effect',1,'e','Europe/Copenhagen');
    INSERT INTO feelings VALUES('a','2030-03-13','OK','Europe/Copenhagen','2030-03-13T10:00:00Z');
    INSERT INTO weights(user_id,id,occurred_at,kg,timezone) VALUES('a','w','2030-03-13T10:00:00Z',84.9,'Europe/Copenhagen');
  `);
  return db;
}
const snapshot=db=>Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name})=>[name,db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all().map(r=>({...r}))]));
test('D11 migration preserves every pre-0012 row and reference, recreates triggers and rolls back transactionally',t=>{
  const db=oldDatabase();t.after(()=>db.close());const before=snapshot(db),schema=db.prepare('SELECT * FROM sqlite_master ORDER BY name').all();
  db.exec('BEGIN');db.exec(read('../migrations/0012_oral_usage.sql'));
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  db.exec('ROLLBACK');assert.deepEqual(snapshot(db),before);assert.deepEqual(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(),schema);
  db.exec('BEGIN');db.exec(read('../migrations/0012_oral_usage.sql'));db.exec('COMMIT');
  const after=snapshot(db);
  for(const [table,rows] of Object.entries(before)) {
    const oldColumns=Object.keys(rows[0]??{});
    assert.deepEqual(after[table].slice(0,rows.length).map(row=>Object.fromEntries(oldColumns.map(k=>[k,row[k]]))),rows,table);
  }
  for(const table of ['custom_medications','substances','brands'])assert.ok(after[table].slice(0,before[table].length).every(row=>row.route==='Injection'));
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
  for(const object of schema.filter(o=>['trigger','index'].includes(o.type)))assert.ok(db.prepare('SELECT name FROM sqlite_master WHERE name=?').get(object.name),object.name);
  assert.throws(()=>db.exec("UPDATE occurrence_overrides SET status='planned',logged_jab_id=NULL"),/already linked/);
  assert.throws(()=>db.exec("UPDATE vials SET brand_id='wegovy' WHERE id='v'"),/used in history/);
  assert.throws(()=>db.exec("DELETE FROM vials WHERE id='v'"),/used in history/);
  assert.throws(()=>db.exec("UPDATE jabs SET vial_id='vc' WHERE id='j'"),/medication mismatch/);
  db.exec("DELETE FROM planned_jabs; DELETE FROM jabs WHERE id='j'");
  assert.equal(db.prepare('SELECT status FROM occurrence_overrides').get().status,'planned');
  assert.equal(db.prepare('SELECT logged_jab_id FROM occurrence_overrides').get().logged_jab_id,null);
});
test('D1/D3 database and catalog include explicit routes, separate oral PK and checked US source lines',async t=>{
  const {call}=harness(t),data=(await call('a','bootstrap')).data;
  // dose-catalog-1: catalog.js lists CagriSema, Glemway and cagrilintide (0040's rows); with the switch off the
  // Worker still sends the same 6 substances and 13 choices, and none of those three. dose-enable-1: the switch is on, so
  // it sends all 7 and 15, a combination's choice with its components (test/combination.test.mjs reads them off).
  assert.equal(data.substances.length,7);assert.equal(data.choices.length,15);
  assert.equal(SUBSTANCES.length,7);assert.equal(MEDICATIONS.length,15);
  for(const id of ['cagrisema','glemway'])assert.ok(data.choices.find(m=>m.id===id),id);assert.ok(data.substances.find(s=>s.id==='cagrilintide'));
  for(const med of MEDICATIONS.filter(m=>released(m.id)))assert.deepEqual(data.choices.find(m=>m.id===med.id),{...med,dose_unit:'mg',...components(med.id)});
  for(const s of SUBSTANCES.filter(s=>released(s.id))){const actual=data.substances.find(v=>v.id===s.id);assert.equal(actual.route,s.route);assert.equal(actual.halfLife,s.halfLife);assert.equal(actual.tmax,s.tmax);assert.equal(actual.F,s.F);assert.doesNotThrow(()=>validatePK(s));
    if(s.route==='By mouth'){assert.equal(actual.source,s.source);assert.match(s.source,/Checked 12 Nov 2026/);assert.match(s.warning,/less certain, because how much is absorbed varies from dose to dose/);}
  }
  assert.equal(data.choices.find(m=>m.id==='wegovy').substance_id,'semaglutide');assert.equal(data.choices.find(m=>m.id==='wegovy-tablet').substance_id,'semaglutide-oral');
  const oral=data.substances.find(s=>s.id==='semaglutide-oral');assert.notEqual(oral.tmax,48);assert.match(renderSources(data),/Checked 12 Nov 2026/);
  const doses=[{at:FIXTURE_NOW-DAY,dose:6,substance:oral.id}];assert.ok(levelAt(doses,oral.id,FIXTURE_NOW,oral)>0);assert.equal(levelAt(doses,'semaglutide',FIXTURE_NOW,data.substances[0]),0);
});
test('D11 final integrity assertion refuses an unresolved foreign key and rollback preserves the old schema',t=>{
  const db=oldDatabase();t.after(()=>db.close());const before=snapshot(db);
  db.exec('BEGIN; PRAGMA defer_foreign_keys=ON;');
  db.exec("INSERT INTO jabs(user_id,id,occurred_at,custom_id,dose,site_id) VALUES('a','broken','2030-03-13T10:00:00Z','missing',1,'s')");
  assert.throws(()=>db.exec(read('../migrations/0012_oral_usage.sql')),/CHECK constraint failed/);
  db.exec('ROLLBACK');assert.deepEqual(snapshot(db),before);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('D2 normal logging, editing and exports take an optional injection site (484) and reject sites on oral doses',async t=>{
  const {call,raw,DB}=harness(t);
  for(const site_id of ['site-1','missing'])assert.equal((await call('a','jabs','POST',{...ORAL,site_id})).status,400);
  for(const site_id of [null,'']){
    const none=await call('a','jabs','POST',{...ORAL,medication_id:'ozempic',site_id});assert.equal(none.status,201);assert.equal(none.data.site_id,null);
    assert.equal((await call('a',`jabs/${none.data.id}`,'DELETE')).status,200);
  }
  assert.equal((await call('a','jabs','POST',{...ORAL,medication_id:'ozempic',site_id:'missing'})).status,400);
  const saved=await call('a','jabs','POST',ORAL);assert.equal(saved.status,201);assert.equal(saved.data.site_id,null);
  const id=saved.data.id;assert.equal((await call('a',`jabs/${id}`,'PUT',{...ORAL,dose:9})).status,200);
  assert.equal((await call('b',`jabs/${id}`,'PUT',ORAL)).status,404);
  assert.throws(()=>DB.sqlite.prepare('UPDATE jabs SET site_id=? WHERE id=?').run('site-1',id),/route/);
  const csv=await (await raw('a','export/jabs.csv')).text();assert.match(csv,/"site_id","site_name"/);assert.match(csv,/"9","","","","Oral note"/);
  const exported=(await call('a','export/data.json')).data;assert.equal(exported.tables.jabs[0].site_id,null);assert.equal(exported.catalog.brands.find(b=>b.id==='rybelsus').route,'By mouth');
  assert.equal((await call('a',`jabs/${id}`,'PUT',{...ORAL,medication_id:'ozempic',site_id:'site-1'})).status,200);
  assert.equal((await call('a',`jabs/${id}`,'PUT',ORAL)).status,200);
});
test('D2 oral Log dose, repeats, plan revisions and Mark as taken preserve notes without a site',async t=>{
  const h=harness(t);const future={...ORAL,occurred_at:'2030-03-15T09:00:00.000Z'};
  // 438a: the app refuses a dose a day ahead; the planned series comes from the plan action (plan-intent.mjs).
  assert.equal((await h.call('a','add-jab','POST',{jab:future,repeat_days:1})).data.error,FUTURE_LOG_ERROR);
  assert.equal((await planDose(h.DB,'a@example.test',{jab:{...future,site_id:'site-1'}},FIXTURE_NOW)).status,400);
  const saved=await planDose(h.DB,'a@example.test',{jab:future,repeat_days:1},FIXTURE_NOW);assert.equal(saved.status,201);
  const id=saved.data.plan_id,route=`occurrences/${id}:2030-03-15`,o=(await h.call('a',route)).data;assert.equal(o.site_id,null);assert.equal(o.notes,'Oral note');
  h.setTime(FIXTURE_NOW+DAY);
  assert.equal((await h.call('a',route,'POST',{jab:{...future,site_id:'site-1'}})).status,400);
  const taken=await h.call('a',route,'POST',{jab:future});assert.equal(taken.status,201);assert.equal((await h.call('a',route,'POST',{jab:future})).status,409);
  const plan=(await h.call('a',`plans/${id}`)).data;
  const revision=await h.call('a',`plans/${id}`,'PUT',{plan:{medication_id:'foundayo',rule:'interval',interval_days:1,start_date:'2030-03-16',local_time:'10:00',timezone:'UTC',dose:6}});
  assert.equal(revision.status,200);assert.equal(revision.data.jab_site_id,null);assert.equal(revision.data.jab_notes,'Oral note');assert.equal(plan.jab_site_id,null);
  const actual=await h.call('a','add-jab','POST',{jab:ORAL});assert.equal(actual.status,201);assert.equal((await h.call('a',`jabs/${actual.data.logged_jab_id}`)).data.site_id,null);
});
test('D4/D5 custom level fields accept all or none, with route defaults, clearing, invalid triples and ownership',async t=>{
  const {call,DB}=harness(t);
  for(const bits of [1,2,3,4,5,6]){const input={name:'Partial'};['halfLife','tmax','F'].forEach((key,i)=>{if(bits&(1<<i))input[key]=[30,3,.8][i];});assert.equal((await call('a','medications','POST',input)).status,400,JSON.stringify(input));}
  for(const input of [{halfLife:1,tmax:2,F:1},{halfLife:30,tmax:3,F:0},{halfLife:'30',tmax:3,F:1},{route:'Tablet'},{route:''}])assert.equal((await call('a','medications','POST',{name:'Invalid',...input})).status,400);
  const created=await call('a','medications','POST',{name:'Usage'});assert.equal(created.status,201);const id=created.data.id;
  const get=async()=> (await call('a','medications')).data.substances.find(s=>s.id===id);
  const stored=DB.sqlite.prepare('SELECT half_life,tmax,bioavailability FROM custom_medications WHERE id=?').get(id);
  assert.deepEqual(Object.values(stored),[null,null,null]);
  assert.equal((await get()).route,'Injection');assert.equal((await get()).warning,'');
  assert.equal((await call('a',`medications/${id}`,'PUT',{name:'Oral usage',route:'By mouth'})).status,200);
  assert.equal((await call('a',`medications/${id}`,'PUT',{name:'Model',route:'By mouth',halfLife:30,tmax:3,F:.8})).status,200);assert.equal(hasLevel(await get()),true);
  assert.equal((await call('a',`medications/${id}`,'PUT',{name:'Usage again',route:'By mouth',halfLife:null,tmax:null,F:null})).status,200);assert.equal(hasLevel(await get()),false);
  assert.equal((await call('b',`medications/${id}`,'PUT',{name:'Other'})).status,404);
  assert.equal((await call('b','jabs','POST',{...ORAL,medication_id:id})).status,400);
  assert.throws(()=>DB.sqlite.prepare('UPDATE custom_medications SET half_life=30 WHERE id=?').run(id),/CHECK/);
  assert.equal((await call('a','jabs','POST',{...ORAL,medication_id:id})).status,201);
  assert.equal((await call('a',`medications/${id}`,'PUT',{name:'Wrong route',route:'Injection'})).status,409);
  assert.equal((await call('a',`medications/${id}`,'DELETE')).status,409);
  assert.throws(()=>DB.sqlite.prepare("UPDATE custom_medications SET route='Injection' WHERE id=?").run(id),/route is used/);
});
test('D4 usage-only medicine logs, plans, supplies, exports and renders without entering any level calculation',async t=>{
  const {call}=harness(t),id=(await call('a','medications','POST',{name:'Usage only tablet',route:'By mouth'})).data.id;
  const pack=(await call('a','vials','POST',{type:'Pack',medication_id:id,tablets_per_pack:20,mg_per_tablet:3})).data;
  assert.equal((await call('a','add-jab','POST',{jab:{...ORAL,medication_id:id,vial_id:pack.id},repeat_days:1})).status,201);
  const data=(await call('a','bootstrap')).data,g=graphData(data,FIXTURE_NOW,FIXTURE_NOW+7*DAY);
  assert.deepEqual(g,{jabs:[],planned:[],substances:[]});assert.deepEqual(engineJabs(data),[]);
  const home=renderHome(data,{now:FIXTURE_NOW});assert.match(home,/Usage only, no level estimate/);assert.match(home,/Last dose: 6\u00a0mg/);assert.match(home,/Next dose: 6\u00a0mg/);assert.doesNotMatch(home,/Level graph|class="amount"|No doses logged|NaN|Infinity/);
  for(const view of [renderJabs(data),renderPlan(data,{now:FIXTURE_NOW}),renderVials(data,{now:FIXTURE_NOW}),renderAllLogs(data,{now:FIXTURE_NOW})])assert.doesNotMatch(view,/NaN|Infinity|undefined/);
  assert.equal(allLogEntries(data,{now:FIXTURE_NOW}).filter(r=>r.kind==='jab').length,1);assert.equal(vialFacts(data.vials[0],data,FIXTURE_NOW).tablets,18);
  assert.match(renderDraftCurve(data,data.plans[0],{now:FIXTURE_NOW}),/saved without a curve/);assert.doesNotMatch(renderTextSettings(data),/Usage only tablet/);
  const json=(await call('a','export/data.json')).data;assert.equal(json.tables.custom_medications[0].half_life,null);assert.equal(json.tables.vials[0].total_ml,null);
  const mixed=oralFixture(),withUsage=graphData(mixed,FIXTURE_NOW,FIXTURE_NOW+7*DAY);assert.ok(withUsage.substances.some(s=>s.id==='semaglutide'));assert.ok(withUsage.substances.some(s=>s.id==='semaglutide-oral'));assert.ok(!withUsage.jabs.some(j=>j.substance==='custom-oral-preview'));
});
test('D2/D5 oral forms, rows and Overview never show a site, and Settings keeps editable custom medicines',()=>{
  const data=oralFixture(),oral=data.jabs[0];
  for(const opts of [{},{jab:oral},{occurrence:{medication_id:'rybelsus',site_id:'site-1',at:FIXTURE_NOW,dose:6,notes:''}}]){
    const html=renderJabForm(data,{now:FIXTURE_NOW,...opts});assert.match(html,/By mouth/);assert.doesNotMatch(html,/name="site_id"|Manage sites|Injection site|No active sites/);
  }
  assert.match(renderJabSite(data,'ozempic','site-1',FIXTURE_NOW),/<select name="site_id"><option value="">No site</);
  const only={...data,jabs:[{...oral,site_id:'site-1'}],plans:[]};
  assert.equal(rotation(only,FIXTURE_NOW).next,null);assert.equal(orderedJabSites(only,FIXTURE_NOW).lastId,undefined);
  assert.doesNotMatch(renderJabs(only),/Abdomen/);assert.match(renderHome(only,{now:FIXTURE_NOW}),/last-jab-line[^]*By mouth/);
  const html=renderSettings(data,{now:FIXTURE_NOW});assert.match(html,/<h2 id="medicines-lists-title">Medicines and lists<\/h2>/);assert.doesNotMatch(html,/Medication models/);assert.match(html,/Usage only, no level estimate/);
  const custom=html.match(/<form data-form="medication" data-id="custom-oral-preview">(.*?)<\/form>/s)[1];assert.match(custom,/name="route"/);assert.match(custom,/Delete medicine/);for(const name of ['halfLife','tmax','F'])assert.doesNotMatch(custom.match(new RegExp(`<input name="${name}"[^>]*>`))[0],/required/);
  assert.deepEqual(medicationPayload({name:'Usage',route:'By mouth',halfLife:'',tmax:'',F:''}),{name:'Usage',route:'By mouth',halfLife:null,tmax:null,F:null});
  assert.throws(()=>medicationPayload({name:'Partial',halfLife:'30',tmax:'3',F:''}),/all three/);
});
test('D6/D7 every add/edit medication select has one adjacent link and groups only when routes differ',()=>{
  const data=oralFixture();
  for(const html of [renderJabForm(data),renderJabForm(data,{jab:data.jabs[0]}),renderLogForm('vial',data),...data.vials.map(item=>renderLogForm('vial',data,{item})),renderPlanEditor(data),renderPlanEditor(data,{plan:data.plans[0]})]){
    assert.match(html,/<\/select><\/label><p class="fine"><a href="#add-medication" data-add-medication>Add your own medicine<\/a>/);
    const select=html.match(/<select name="medication_id"[^>]*>(.*?)<\/select>/s)[1];assert.doesNotMatch(select,/Add your own/);assert.match(select,/<optgroup label="Injection">/);assert.match(select,/<optgroup label="By mouth">/);
  }
  const choices=[{id:'z',name:'Z custom',custom:true,route:'By mouth'},{id:'a',name:'A custom',custom:true,route:'By mouth'},...MEDICATIONS.filter(m=>m.route==='By mouth')];
  const html=medicationOptions(choices);assert.doesNotMatch(html,/optgroup/);assert.ok(html.indexOf('Rybelsus')<html.indexOf('A custom'));assert.ok(html.indexOf('A custom')<html.indexOf('Z custom'));
  assert.doesNotMatch(medicationOptions(MEDICATIONS.filter(m=>m.route==='Injection')),/optgroup/);
  assert.match(medicationSelect([{id:'x',name:'<unsafe>',route:'By mouth'}]),/&lt;unsafe&gt;/);
});
test('D8 new supplies and Add dose use the latest logged medication while edits retain theirs and empty history stays unselected',()=>{
  const data=oralFixture();assert.equal(latestMedication(data,FIXTURE_NOW),'rybelsus');
  for(const html of [renderJabForm(data,{now:FIXTURE_NOW}),renderLogForm('vial',data,{now:FIXTURE_NOW})])assert.match(html,/value="rybelsus" selected/);
  assert.match(renderLogForm('vial',data,{item:data.vials[1],now:FIXTURE_NOW}),/value="ozempic" selected/);
  const form=renderLogForm('vial',{...data,jabs:[]},{now:FIXTURE_NOW}).match(/<select name="medication_id"[^>]*>(.*?)<\/select>/s)[1];assert.doesNotMatch(form,/ selected/);
});
test('D9 packs validate integer count, finite totals and no mL; fractional doses, edits, relinks and deletion recalculate stock',async t=>{
  const {call,DB}=harness(t),body={type:'Pack',name:'Pack',medication_id:'rybelsus',tablets_per_pack:10,mg_per_tablet:3};
  for(const change of [{tablets_per_pack:0},{tablets_per_pack:1.5},{tablets_per_pack:100001},{mg_per_tablet:0},{mg_per_tablet:'3'},{total_ml:1},{total_mg:12}])assert.equal((await call('a','vials','POST',{...body,...change})).status,400,JSON.stringify(change));
  assert.equal((await call('a','vials','POST',{...body,tablets_per_pack:1,mg_per_tablet:.01})).status,201);
  const saved=await call('a','vials','POST',body);assert.equal(saved.status,201);const pack=saved.data;assert.equal(pack.total_mg,30);assert.equal(pack.total_ml,null);
  const j=(await call('a','jabs','POST',{...ORAL,dose:4.5,vial_id:pack.id})).data;
  const facts=async()=>vialFacts((await call('a',`vials/${pack.id}`)).data,(await call('a','bootstrap')).data,FIXTURE_NOW);
  assert.equal((await facts()).tablets,8.5);
  await call('a',`jabs/${j.id}`,'PUT',{...ORAL,dose:3,vial_id:pack.id});assert.equal((await facts()).tablets,9);
  await call('a',`jabs/${j.id}`,'PUT',{...ORAL,dose:3,vial_id:null});assert.equal((await facts()).tablets,10);
  await call('a',`jabs/${j.id}`,'PUT',{...ORAL,dose:3,vial_id:pack.id});
  assert.equal((await call('a',`vials/${pack.id}`,'PUT',{...body,medication_id:'foundayo'})).status,409);
  assert.equal((await call('b','jabs','POST',{...ORAL,vial_id:pack.id})).status,400);
  assert.throws(()=>DB.sqlite.prepare('UPDATE vials SET total_ml=1 WHERE id=?').run(pack.id),/CHECK/);
  assert.equal((await call('a',`vials/${pack.id}`,'PUT',{...vialBody(pack),active:0})).status,200);assert.equal((await facts()).tablets,9);
  assert.equal((await call('a','jabs','POST',{...ORAL,vial_id:pack.id})).status,400);
  assert.equal((await call('a',`vials/${pack.id}`,'PUT',{...vialBody(pack),active:1})).status,200);
  await call('a',`jabs/${j.id}`,'DELETE');assert.equal((await facts()).tablets,10);
});
test('D9/D10 pack forms have no mL, preserve mg doses, planned coverage and the single visible supply-section name',()=>{
  const data=oralFixture(),pack=data.vials[0],form=renderLogForm('vial',data,{item:pack});
  assert.match(form,/Tablets per pack/);assert.match(form,/mg per tablet/);assert.doesNotMatch(form,/total_ml|Total fluid|mg\/mL/);
  const page=renderVials({...data,vials:[pack]},{now:FIXTURE_NOW});assert.match(page,/29 tablets left/);assert.doesNotMatch(page,/mg\/mL| mL/);
  const facts=vialFacts(pack,data,FIXTURE_NOW);assert.equal(facts.tablets,29);assert.equal(facts.plannedCount>0,true);assert.ok(facts.until>FIXTURE_NOW);
  assert.deepEqual(logPayload('vial',{type:'Pack',name:'Edited',medication_id:'rybelsus',tablets_per_pack:'30',mg_per_tablet:'6',first_used_override:''},data,pack),{type:'Pack',name:'Edited',medication_id:'rybelsus',tablets_per_pack:30,mg_per_tablet:6,first_used_override:null,active:1});
  assert.equal(SUPPLIES_NAME,'Supplies');assert.match(logNavigation('vials'),/>Supplies</);
  const runtime=[...readdirSync(new URL(previewName('../public/lib/'),import.meta.url)).filter(f=>f.endsWith('.js')).map(f=>'../public/lib/'+f),'../public/app.js',...readdirSync(new URL(previewName('../server/'),import.meta.url)).filter(f=>f.endsWith('.js')).map(f=>'../server/'+f)];
  assert.equal(runtime.reduce((count,file)=>count+(read(file).match(/SUPPLIES_NAME = 'Supplies'/g)??[]).length,0),1);
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.ok(SHELL_PATHS.includes('/lib/medication-ui.js'));
  const fields={date:'2030-03-14',time:'10:00',timezone:'Europe/Copenhagen',medication_id:'rybelsus',dose:'6',site_id:'stale',notes:'Draft'};
  assert.equal(addition(fields,data,FIXTURE_NOW).body.jab.site_id,null);assert.equal(addition({...fields,medication_id:'ozempic'},data,FIXTURE_NOW).body.jab.site_id,'stale');
});
test('D6 dialog appends above an untouched caller, selects saved medicine, retries only catalog refresh and restores focus',async t=>{
  const OriginalFormData=globalThis.FormData;t.after(()=>{globalThis.FormData=OriginalFormData;});
  const data=oralFixture(),typed={dose:'6',notes:'Keep this',date:'2030-03-14',time:'10:00',vial_id:'preview-pack',site_id:''},before={...typed},events=[],calls=[];
  const select={value:'rybelsus',innerHTML:'original',isConnected:true,focus(){this.focused=true;},dispatchEvent(event){events.push(event.type);assert.deepEqual(typed,before);}};
  let dialog,failRefresh=true;
  const host={querySelector(){return dialog??null;},insertAdjacentHTML(where,html){assert.equal(where,'beforeend');assert.match(html,/name="route"/);const listeners={},button={disabled:false,textContent:''},error={textContent:''},close={};
    const form={fields:{name:'New medicine',route:'By mouth',halfLife:'',tmax:'',F:''},querySelector:s=>s==='[type="submit"]'?button:error,addEventListener(type,fn){listeners[type]=fn;}};
    const search=referenceForm(html).dialog.querySelector('[data-reference-search]');
    dialog={form,button,error,closeButton:close,querySelector:s=>s==='form'?form:s==='[data-reference-search]'?search:close,addEventListener(type,fn){listeners[type]=fn;},showModal(){this.open=true;},close(){listeners.close();},remove(){dialog=null;},submit:()=>listeners.submit({preventDefault(){},stopPropagation(){}})};
  }};
  globalThis.FormData=class{constructor(form){this.form=form;}*[Symbol.iterator](){yield* Object.entries(this.form.fields);}};
  const api=async(path,method='GET',body)=>{calls.push([path,method,body]);if(method==='POST')return {id:'new'};if(failRefresh){failRefresh=false;throw new Error('Catalog refresh failed');}return {substances:data.substances,choices:[...data.choices,{id:'new',name:'New medicine',route:'By mouth',substance_id:'new',custom:true}]};};
  openMedicationDialog({data,select,dialogRoot:host,api});const child=dialog;assert.equal(child.open,true);assert.deepEqual(typed,before);
  await child.submit();assert.equal(child.error.textContent,'Catalog refresh failed');assert.ok(dialog);assert.equal(select.value,'rybelsus');assert.deepEqual(typed,before);
  await child.submit();assert.equal(dialog,null);assert.equal(select.value,'new');assert.equal(select.focused,true);assert.deepEqual(events,['change','input']);assert.equal(calls.filter(c=>c[1]==='POST').length,1);assert.deepEqual(typed,before);
  openMedicationDialog({data,select,dialogRoot:host,api});dialog.closeButton.onclick();assert.equal(dialog,null);assert.deepEqual(typed,before);
});
test('D0/D6 six new previews are source-derived, standalone, script-free and include oral/pack states',()=>{
  const names=['add-jab-oral-phone','add-medication-dialog-phone','settings-medications-phone','settings-medications-desktop','supplies-pack-phone','supplies-pack-desktop'];
  for(const name of names){const html=read('../../preview/'+name+'.html');assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.doesNotMatch(html,/<script\b|<form\b|<link\b|\b(?:src|href)="(?:\/|#)/);assert.match(html,/By mouth/);if(name.startsWith('supplies'))assert.match(html,/29 tablets left/);}
  const oral=read('../../preview/add-jab-oral-phone.html');assert.doesNotMatch(oral,/name="site_id"|name="pain"|Manage sites|Unverified|Coach review/);assert.match(oral,/Taken by mouth, no injection site\./);assert.match(oral,/Manage supplies/);
  const add=read('../../preview/add-medication-dialog-phone.html');assert.match(add,/id="medication-dialog"/);assert.match(add,/name="dose" value="6"/);
  assert.match(renderMedicationDialog(),/Leave all three level fields empty/);
});
test('D6 expiry puts a sign-in action on both dialogs while retaining drafts and allowing close',()=>{
  const dialogs=Array.from({length:2},()=>({draft:'kept',querySelector(){return this.state;},append(node){this.state=node;}}));
  const controls=[{dataset:{},hasAttribute(){return false;}},{dataset:{action:'close'},hasAttribute(){return false;}}];
  const document={querySelector(){return null;},querySelectorAll(){return controls;},createElement(){return {dataset:{}};}};
  lockSessionView({document,root:{},dialogRoot:{querySelectorAll(){return dialogs;}},status:'signed-out',loaded:true});
  for(const dialog of dialogs){assert.equal(dialog.draft,'kept');assert.match(dialog.state.innerHTML,/Signed out\. Sign in again/);assert.match(dialog.state.innerHTML,/data-session-reload/);}
  assert.equal(controls[0].disabled,true);assert.notEqual(controls[1].disabled,true);
  guardSessionEvent({type:'click',target:{closest:s=>s==='[data-action="close"]'?{}:null},preventDefault(){assert.fail('Close must remain available');}},'signed-out',()=>{});
});

test('Follow-up D10/D14 Supplies appears throughout and Manage supplies follows the field',()=>{
  const data=oralFixture();
  assert.equal(SUPPLIES_NAME,'Supplies');
  for(const html of [logNavigation('vials'),renderVials(data),renderVials({...data,vials:[]}),renderJabForm(data,{now:FIXTURE_NOW})]){
    assert.match(html,/Supplies/);assert.doesNotMatch(html,/Pen &(?:amp;)? vials/);
  }
  const field=penField(data,'rybelsus',null,false,FIXTURE_NOW);
  assert.match(field,/<label>Supplies <span class="muted">optional<\/span>/);
  assert.match(field,/<\/select><\/label><p class="fine"><a href="#supplies" data-manage-supplies>Manage supplies<\/a>/);
  assert.match(field,/<option value="">None<\/option>/);
  const empty=penField({...data,vials:[]},'rybelsus');assert.match(empty,/data-add-pen>Add one/);assert.doesNotMatch(empty,/name="vial_id"/);
});
test('Follow-up D13 selects exact medicine and route by last used, sole active, then most recently started',()=>{
  const data=oralFixture(),supply=(id,start,extra={})=>({id,name:id,type:'Pack',brand_id:'rybelsus',active:1,first_used_override:start,...extra});
  data.vials=[supply('old','2030-01-01'),supply('recent','2030-03-10'),supply('undated',null),supply('wrong-type','2030-03-14',{type:'Pen'}),supply('wrong-brand','2030-03-14',{brand_id:'wegovy-tablet'}),supply('empty','2030-03-14',{active:0})];
  data.jabs=[];
  assert.equal(preferredVial(data,'rybelsus',FIXTURE_NOW),'recent');
  data.jabs=[{id:'j',brand_id:'rybelsus',vial_id:'old',occurred_at:'2030-03-12T09:00:00Z'}];
  assert.equal(preferredVial(data,'rybelsus',FIXTURE_NOW),'old','last used takes priority over later start');
  data.jabs.push({id:'ignored',brand_id:'rybelsus',vial_id:'wrong-type',occurred_at:'2030-03-13T09:00:00Z'});
  assert.equal(preferredVial(data,'rybelsus',FIXTURE_NOW),'old');
  data.vials[0].active=0;assert.equal(preferredVial(data,'rybelsus',FIXTURE_NOW),'recent');
  data.vials=data.vials.filter(v=>v.id!=='recent'&&v.id!=='old');assert.equal(preferredVial(data,'rybelsus',FIXTURE_NOW),'undated');
  assert.deepEqual(compatibleSupplies(data,'rybelsus').map(v=>v.id),['undated']);
  assert.doesNotMatch(fromOptions(data,'rybelsus',null,FIXTURE_NOW),/wrong-type|wrong-brand|empty/);
  data.vials=[supply('z',null),supply('a',null)];data.jabs=[];assert.equal(preferredVial(data,'rybelsus',FIXTURE_NOW),'a');
  data.vials=[supply('tablet',null,{brand_id:'wegovy-tablet'}),supply('pen',null,{brand_id:'wegovy',type:'Pen'}),supply('vial',null,{brand_id:'wegovy',type:'Vial'}),supply('wrong-pack',null,{brand_id:'wegovy'})];
  assert.deepEqual(compatibleSupplies(data,'wegovy').map(v=>v.id),['pen','vial']);assert.equal(preferredVial(data,'wegovy-tablet',FIXTURE_NOW),'tablet');
  data.choices.push({id:'custom-exact',substance_id:'custom-exact',route:'By mouth',custom:true});
  data.vials=[supply('custom-pack',null,{brand_id:null,custom_id:'custom-exact'})];assert.equal(preferredVial(data,'custom-exact',FIXTURE_NOW),'custom-pack');assert.equal(preferredVial(data,'rybelsus',FIXTURE_NOW),null);
});
test('Follow-up D13 initial and changed medicine choices select supplies, while edits retain None or saved empty supply',()=>{
  const data=oralFixture(),pack=data.vials.find(v=>v.type==='Pack');
  assert.match(renderJabForm(data,{now:FIXTURE_NOW}),new RegExp(`value="${pack.id}" selected`));
  assert.match(penField(data,'rybelsus',null,false,FIXTURE_NOW),new RegExp(`value="${pack.id}" selected`));
  const original={...data.jabs[0],vial_id:null};assert.doesNotMatch(fromOptions(data,'rybelsus',original,FIXTURE_NOW),/ selected/);
  pack.active=0;original.vial_id=pack.id;
  assert.match(fromOptions(data,'rybelsus',original,FIXTURE_NOW),new RegExp(`value="${pack.id}" selected[^]*Empty`));
  assert.doesNotMatch(fromOptions(data,'rybelsus',null,FIXTURE_NOW),new RegExp(pack.id));
  const app=read('../public/app.js');assert.match(app,/medication_id[^]*addEventListener\('change'[^]*logsUI\.penField\(data,event\.target\.value,original/);
});
test('Follow-up D14 Manage supplies preserves a modified draft on Cancel and navigates on approval',()=>{
  for(const changed of [false,true])for(const accept of [false,true]){
    const formEvents={},clicks=[],draft={dose:'7.25',notes:'Retain me',vial_id:''};let closed=0,navigated=0,asked=0;
    const form={addEventListener(type,fn){formEvents[type]=fn;},draft};
    const dialog={querySelector:()=>form,addEventListener(type,fn){if(type==='click')clicks.push(fn);},close(){closed++;}};
    bindSupplyManagement(dialog,{navigate(){navigated++;},confirmLeave(message){asked++;assert.equal(message,'Leave this unsaved dose to manage supplies?');return accept;}});
    if(changed)formEvents.input();
    clicks[0]({target:{closest:selector=>selector==='[data-manage-supplies]'?{}:null},preventDefault(){}});
    assert.equal(asked,Number(changed));assert.equal(closed,Number(!changed||accept));assert.equal(navigated,closed);
    assert.deepEqual(draft,{dose:'7.25',notes:'Retain me',vial_id:''});
  }
});
test('Follow-up US labels split oral formulations, use accepted PK and expose normal checked sources',async t=>{
  const {call,DB}=harness(t),data=(await call('a','bootstrap')).data;
  for(const [id,halfLife,tmax,F,setid] of [
    ['semaglutide-oral',168,1,.015,'ee06186f-2aa3-4990-a760-757579d8f77b'],
    ['semaglutide-oral-3-7-14',168,1,.007,'27f15fac-7d98-4114-a2ec-92494a91da98'],
    ['orforglipron',39,6,.77,'8ac446c5-feba-474f-a103-23facb9b5c62']]){
    const s=SUBSTANCES.find(s=>s.id===id),stored=data.substances.find(s=>s.id===id);
    assert.deepEqual([s.halfLife,s.tmax,s.F],[halfLife,tmax,F]);
    for(const key of ['name','route','halfLife','tmax','F','source','url','warning'])assert.equal(stored[key],s[key]);
    assert.equal(s.url,'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid='+setid);
    assert.equal(s.warning,"A pill's level estimate is less certain, because how much is absorbed varies from dose to dose.");
    assert.match(s.source,/US .*12\.3/);assert.match(s.source,/Checked 12 Nov 2026/);assert.match(s.source,/no EU verification/);assert.doesNotMatch(s.source,/Unverified|Coach review/);
  }
  assert.equal(data.choices.find(m=>m.id==='rybelsus').name,'Rybelsus 1.5/4/9 mg');assert.equal(data.choices.find(m=>m.id==='rybelsus-3-7-14').substance_id,'semaglutide-oral-3-7-14');
  assert.deepEqual(data.choices.filter(m=>m.substance_id==='semaglutide-oral-3-7-14').map(m=>m.id),['rybelsus-3-7-14']);
  const html=renderSources(data);for(const s of SUBSTANCES.filter(s=>s.route==='By mouth'))assert.ok(html.includes(s.url));
  assert.match(html,/Checked 12 Nov 2026/);assert.match(html,/HTTP 429/);assert.doesNotMatch(html,/Unverified|Coach review|Proposed product information/);
  // dose-catalog-1 r2 (Daniel 64221): with the switch off this account's Facts and sources names no step 11 product. The
  // Worker with the switch on sends the product, and the page then lists its entry with both models' catalog values.
  // dose-enable-1: the deployed switch is on, so the account's off page is read from a Worker with it off (a rollback).
  const offWorker=createApp({authenticate:async()=>({email:'a@example.test',verified:true}),now:()=>FIXTURE_NOW,combinationEnabled:false});
  assert.doesNotMatch(renderSources(await (await offWorker.fetch(new Request('https://peakfade.test/api/bootstrap'),{DB})).json()),/Glemway|CagriSema|cagrilintide/);
  const on=createApp({authenticate:async()=>({email:'a@example.test',verified:true}),now:()=>FIXTURE_NOW,combinationEnabled:true});
  const listed=renderSources(await (await on.fetch(new Request('https://peakfade.test/api/bootstrap'),{DB})).json());
  assert.match(listed,/<h3>Glemway \(CagriSema\)<\/h3>/);assert.match(listed,/Glemway US PI 2\.1, 3, 11, 12\.3, 16<\/a>[\s\S]*?Checked 18 Dec 2026/);
  assert.match(listed,/Semaglutide: [^<]*The model uses half-life 168 h, time to peak 48 h and bioavailability 89%\./);
  assert.match(listed,/Cagrilintide: [^<]*The model uses half-life 168 h, time to peak 48 h and bioavailability 82%\./);
});
test('Follow-up oral forms omit injection pain, route wording is clear and rows never expose stale oral pain',()=>{
  const data=oralFixture(),jab={...data.jabs[0],pain:'Severe'};
  for(const opts of [{now:FIXTURE_NOW},{jab},{occurrence:{medication_id:'rybelsus',at:FIXTURE_NOW,dose:6}}]){
    const html=renderJabForm(data,opts);assert.match(html,/Taken by mouth, no injection site\./);assert.doesNotMatch(html,/name="pain"|name="site_id"|>Pain /);
  }
  assert.equal(renderJabPain(data,'rybelsus','Severe'), '');assert.match(renderJabPain(data,'ozempic','Mild'),/selected>Mild/);
  const painOnly={...data,jabs:[jab],side_effects:[],feelings:[]};
  for(const html of [renderJabs(painOnly),renderAllLogs(painOnly,{now:FIXTURE_NOW}),renderEffects(painOnly,{now:FIXTURE_NOW})])assert.doesNotMatch(html,/Severe/);
  for(const html of [renderMedicationDialog(),renderSettings(data)])assert.match(html,/How it's taken<select name="route"/);
  const fields={date:'2030-03-14',time:'10:00',timezone:'Europe/Copenhagen',medication_id:'rybelsus',dose:'6',pain:'Severe'};
  assert.equal(Object.hasOwn(addition(fields,data,FIXTURE_NOW).body.jab,'pain'),false);
  assert.equal(Object.hasOwn(zonePayload('jab',jab,fields,data),'pain'),false);
  assert.match(read('../public/app.js'),/route==='By mouth'\?\{\}:\{pain:f\.pain\|\|null\}/);
});
test('Follow-up server rejects oral pain and wrong-route supplies on normal, Add dose and occurrence writes',async t=>{
  const {call}=harness(t);
  for(const pain of ['None','Mild','Severe',''])for(const [path,body] of [['jabs',{...ORAL,pain}],['add-jab',{jab:{...ORAL,pain}}]])assert.equal((await call('a',path,'POST',body)).status,400);
  const oralPen=(await call('a','vials','POST',{type:'Pen',medication_id:'rybelsus',total_mg:30,total_ml:2})).data;
  const rejected=await call('a','jabs','POST',{...ORAL,vial_id:oralPen.id});assert.equal(rejected.status,400);assert.match(rejected.data.error,/^Choose a pack for a medicine taken by mouth/);
  const injectionPack=(await call('a','vials','POST',{type:'Pack',medication_id:'ozempic',tablets_per_pack:10,mg_per_tablet:3})).data;
  assert.equal((await call('a','jabs','POST',{...ORAL,medication_id:'ozempic',site_id:'site-1',vial_id:injectionPack.id})).status,400);
  const pack=(await call('a','vials','POST',{type:'Pack',medication_id:'rybelsus',tablets_per_pack:10,mg_per_tablet:3})).data;
  const saved=await call('a','jabs','POST',{...ORAL,vial_id:pack.id});assert.equal(saved.status,201);assert.equal(saved.data.pain,null);
  assert.equal((await call('a',`jabs/${saved.data.id}`,'PUT',{...ORAL,pain:'Mild'})).status,400);
  const p=(await call('a','plans','POST',{medication_id:'rybelsus',rule:'interval',interval_days:1,start_date:'2030-03-14',local_time:'09:00',timezone:'UTC',dose:6})).data;
  assert.equal((await call('a',`occurrences/${p.id}:2030-03-14`,'POST',{jab:{...ORAL,pain:'Mild'}})).status,400);
  assert.equal((await call('a',`occurrences/${p.id}:2030-03-14`,'POST',{jab:ORAL})).status,201);
  assert.equal((await call('a','jabs','POST',{...ORAL,medication_id:'ozempic',site_id:'site-1',pain:'Mild'})).status,201);
});
test('Follow-up D1 fallback covers every declared FK, commits populated migration and refuses unresolved references',t=>{
  const doc=read('../DEPLOY.md'),fallback=doc.split('-- BEGIN 0012 ASSERTION FALLBACK\n')[1].split('-- END 0012 ASSERTION FALLBACK')[0];
  const variant=read('../migrations/0012_oral_usage.sql').replace('INSERT INTO oral_usage_fk_check SELECT count(*) FROM pragma_foreign_key_check;',fallback);
  assert.doesNotMatch(variant,/FROM pragma_foreign_key_check/);const db=oldDatabase();t.after(()=>db.close());const before=snapshot(db);
  db.exec('BEGIN');db.exec(variant);db.exec('COMMIT');
  for(const [table,rows] of Object.entries(before)){const cols=Object.keys(rows[0]??{});assert.deepEqual(snapshot(db)[table].slice(0,rows.length).map(row=>Object.fromEntries(cols.map(k=>[k,row[k]]))),rows,table);}
  const clauses=[];for(const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()){
    for(const group of Map.groupBy(db.prepare(`PRAGMA foreign_key_list(${name})`).all(),key=>key.id).values()){
      group.sort((a,b)=>a.seq-b.seq);clauses.push(`SELECT 1 FROM ${name} c WHERE ${group.map(k=>`c.${k.from} IS NOT NULL`).join(' AND ')} AND NOT EXISTS (SELECT 1 FROM ${group[0].table} p WHERE ${group.map(k=>`p.${k.to}=c.${k.from}`).join(' AND ')})`);
    }
  }
  assert.equal(clauses.length,36);for(const clause of clauses)assert.ok(fallback.includes(clause),clause);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  for(const corrupt of ["UPDATE pk_overrides SET substance_id='missing'", "UPDATE plan_jab_details SET site_id='missing'"]){
    db.exec('BEGIN; PRAGMA defer_foreign_keys=ON;');db.exec(corrupt);db.exec('CREATE TABLE oral_usage_fk_check(violations INTEGER CHECK(violations=0))');
    assert.throws(()=>db.exec(fallback),/CHECK constraint failed/);db.exec('ROLLBACK');assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  }
  assert.match(doc,/without client BEGIN\/COMMIT/);assert.match(doc,/delete the scratch D1 database/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
