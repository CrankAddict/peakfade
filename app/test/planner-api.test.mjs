import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';
import { defaultPhaseTexts, phaseTexts } from '../public/lib/phases.js';
const NOW=Date.parse('2026-11-11T12:00:00Z');
const plan={medication_id:'mounjaro',rule:'interval',interval_days:7,local_time:'17:00',timezone:'Europe/Copenhagen',start_date:'2026-11-04',dose:2.5,weekdays:[],dates:[],steps:[],fold:'earlier'};
const jab={occurred_at:'2026-11-11T11:00:00.000Z',medication_id:'mounjaro',dose:2.5,site_id:'site-1',pain:null,notes:'Synthetic'};
function setup(t){
  const DB=database();t.after(()=>DB.close());
  return {DB,async call(user,path,method='GET',body){
    const app=createApp({authenticate:async()=>({email:`${user}@example.test`,verified:true}),now:()=>NOW});
    const response=await app.fetch(new Request(`https://peakfade.test/api/${path}`,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{DB});
    return {status:response.status,data:await response.json()};
  }};
}
test('planner migration preserves legacy rows, existing jabs, settings and all earlier migrations',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    for(const name of ['0001_init','0002_theme','0003_remove_dose_strengths'])db.exec(readFileSync(new URL(`../migrations/${name}.sql`,import.meta.url),'utf8'));
    db.exec("INSERT INTO users(user_id,email) VALUES('u','u@test'); INSERT INTO settings(user_id,theme) VALUES('u','dark'); INSERT INTO sites VALUES('u','s','Site',0,1); INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id) VALUES('u','j','2026-11-01T12:00:00.000Z','semaglutide','ozempic',0.8,'s');");
    const before=db.prepare('SELECT * FROM jabs').all(),settings=db.prepare('SELECT * FROM settings').all();
    db.exec(readFileSync(new URL('../migrations/0004_planner_phases.sql',import.meta.url),'utf8'));
    assert.deepEqual(db.prepare('SELECT * FROM jabs').all(),before);assert.deepEqual(db.prepare('SELECT * FROM settings').all(),settings);
  }finally{db.close();}
});
test('plan CRUD, brand mapping, weekday and single-date child rows round-trip',async t=>{
  const {call}=setup(t),created=await call('a','plans','POST',plan);assert.equal(created.status,201);assert.equal(created.data.substance_id,'tirzepatide');
  assert.equal((await call('a',`plans/${created.data.id}`)).data.medication_id,'mounjaro');
  const w=await call('a','plans','POST',{...plan,rule:'weekdays',weekdays:[1,3],steps:[{from_date:'2026-11-20',dose:1.7}]});assert.deepEqual(w.data.weekdays,[1,3]);assert.equal(w.data.steps[0].dose,1.7);
  const d=await call('a','plans','POST',{...plan,rule:'single',dates:['2026-11-12','2026-11-14']});assert.equal(d.data.dates.length,2);
  assert.equal((await call('a','plans')).data.length,3);
  assert.equal((await call('a',`plans/${created.data.id}`,'DELETE')).status,200);
  const data=(await call('a','bootstrap')).data;assert.equal(data.plans.find(p=>p.id===created.data.id).active,0);
  assert.equal((await call('a',`plans/${created.data.id}`,'PUT',{plan})).status,409);
});
test('move/skip/reset, past Not logged and lazy window expansion including moved-in dates',async t=>{
  const {call}=setup(t),p=(await call('a','plans','POST',plan)).data,key=`${p.id}:2026-11-18`;
  assert.equal((await call('a',`occurrences/${key}`,'PUT',{action:'move',date:'2026-12-01',time:'18:00'})).status,200);
  const dec=await call('a','occurrences?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z');assert.equal(dec.data[0].id,key);
  assert.equal((await call('a',`occurrences/${key}`,'PUT',{action:'skip'})).status,200);
  assert.equal((await call('a',`occurrences/${key}`)).data.status,'skipped');
  await call('a',`occurrences/${key}`,'PUT',{action:'reset'});assert.equal((await call('a',`occurrences/${key}`)).data.moved,false);
  const past=await call('a',`occurrences/${p.id}:2026-11-04`);assert.equal(past.data.status,'planned');assert.ok(past.data.at<NOW);
  assert.equal((await call('a','occurrences?from=bad&to=bad')).status,400);
});
test('mark as taken atomically links an editable normal jab and rejects duplicate or invalid logging',async t=>{
  const {call,DB}=setup(t),p=(await call('a','plans','POST',plan)).data,key=`${p.id}:2026-11-11`;
  assert.equal((await call('a',`occurrences/${key}`,'POST',{jab:{...jab,occurred_at:'2026-11-11T16:00:00.000Z'}})).status,400);
  assert.equal((await call('a','jabs')).data.length,0);
  const saved=await call('a',`occurrences/${key}`,'POST',{jab:{...jab,dose:1.9,medication_id:'ozempic'}});assert.equal(saved.status,201);
  const log=(await call('a',`jabs/${saved.data.logged_jab_id}`)).data;assert.equal(log.dose,1.9);assert.equal(log.substance_id,'semaglutide');
  assert.equal((await call('a',`occurrences/${key}`)).data.status,'done');
  assert.equal((await call('a',`occurrences/${key}`,'POST',{jab})).status,409);
  assert.equal((await call('a',`occurrences/${key}`,'PUT',{action:'skip'})).status,409);
  assert.equal(DB.sqlite.prepare('SELECT count(*) AS n FROM jabs').get().n,1);
  await call('a',`jabs/${saved.data.logged_jab_id}`,'PUT',{...jab,dose:1.2});assert.equal((await call('a',`occurrences/${key}`)).data.logged_jab_id,saved.data.logged_jab_id);
  await call('a',`jabs/${saved.data.logged_jab_id}`,'DELETE');assert.equal((await call('a',`occurrences/${key}`)).data.status,'planned');
});
test('database double-link guard rolls back the jab insert in an atomic batch',async t=>{
  const {call,DB}=setup(t),p=(await call('a','plans','POST',plan)).data,key=`${p.id}:2026-11-11`;
  const saved=await call('a',`occurrences/${key}`,'POST',{jab});assert.equal(saved.status,201);
  const uid=DB.sqlite.prepare('SELECT user_id FROM users').get().user_id;
  await assert.rejects(DB.batch([
    DB.prepare("INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id) VALUES(?,'duplicate',?,'tirzepatide','mounjaro',1,'site-1')").bind(uid,jab.occurred_at),
    DB.prepare("UPDATE occurrence_overrides SET logged_jab_id='duplicate' WHERE user_id=? AND plan_id=?").bind(uid,p.id),
  ]),/already linked/);
  assert.equal(DB.sqlite.prepare('SELECT count(*) AS n FROM jabs').get().n,1);
  assert.throws(()=>DB.sqlite.prepare("UPDATE occurrence_overrides SET status='skipped',logged_jab_id=NULL WHERE user_id=? AND plan_id=?").run(uid,p.id),/already linked/);
});
test('plan invalidated between read and atomic logging creates neither a jab nor a link',async t=>{
  const {call,DB}=setup(t),p=(await call('a','plans','POST',plan)).data,baseBatch=DB.batch.bind(DB);
  DB.batch=async statements=>{
    if(statements.length===4)DB.sqlite.prepare('UPDATE plans SET valid_until_at=? WHERE id=?').run(new Date(NOW).toISOString(),p.id);
    return baseBatch(statements);
  };
  assert.equal((await call('a',`occurrences/${p.id}:2026-11-11`,'POST',{jab})).status,409);
  assert.equal(DB.sqlite.prepare('SELECT count(*) AS n FROM jabs').get().n,0);
  assert.equal(DB.sqlite.prepare('SELECT count(*) AS n FROM occurrence_overrides').get().n,0);
});
test('edit and replace-from-date preserve earlier occurrences, links and logged-jab bytes',async t=>{
  const {call}=setup(t),p=(await call('a','plans','POST',plan)).data;
  await call('a',`occurrences/${p.id}:2026-11-04`,'POST',{jab});const before=(await call('a','jabs')).data;
  const replacement=await call('a',`plans/${p.id}`,'PUT',{plan:{...plan,dose:1.5,steps:[{from_date:'2026-11-25',dose:2}]},from_date:'2026-11-18'});assert.equal(replacement.status,200);
  const entries=(await call('a','occurrences?from=2026-11-01&to=2026-12-01')).data;
  assert.equal(entries.find(o=>o.original_date==='2026-11-11').plan_id,p.id);
  assert.equal(entries.find(o=>o.original_date==='2026-11-18').plan_id,replacement.data.id);
  assert.equal(entries.filter(o=>o.original_date==='2026-11-18').length,1);
  const edit=await call('a',`plans/${replacement.data.id}`,'PUT',{plan:{...plan,dose:1.8}});assert.equal(edit.status,200);
  const editedEntries=(await call('a','occurrences?from=2026-11-01&to=2026-12-01')).data;
  assert.equal(editedEntries.filter(o=>o.original_date==='2026-11-11').length,1,'Editing a not-yet-effective replacement cannot overlap its predecessor');
  assert.equal(editedEntries.find(o=>o.original_date==='2026-11-18').dose,1.8);
  await call('a',`plans/${edit.data.id}`,'DELETE');assert.deepEqual((await call('a','jabs')).data,before);
  assert.equal((await call('a',`occurrences/${p.id}:2026-11-04`)).data.status,'done');
  assert.equal((await call('a',`plans/${p.id}`,'PUT',{plan})).status,409);
});
test('every owned planner and occurrence route isolates users and rejects foreign custom medication',async t=>{
  const {call,DB}=setup(t),p=(await call('a','plans','POST',plan)).data,key=`${p.id}:2026-11-11`;
  const custom=(await call('a','medications','POST',{name:'Synthetic custom',halfLife:40,tmax:8,F:1})).data;
  for(const [path,method,body] of [[`plans/${p.id}`,'GET'],[`plans/${p.id}`,'PUT',{plan}],[`plans/${p.id}`,'DELETE'],[`occurrences/${key}`,'GET'],[`occurrences/${key}`,'PUT',{action:'move',date:'2026-11-12',time:'17:00'}],[`occurrences/${key}`,'PUT',{action:'skip'}],[`occurrences/${key}`,'PUT',{action:'reset'}],[`occurrences/${key}`,'POST',{jab}]])assert.equal((await call('b',path,method,body)).status,404,`${method} ${path}`);
  assert.deepEqual((await call('b','plans')).data,[]);assert.deepEqual((await call('b','occurrences?from=2026-11-01&to=2026-12-01')).data,[]);
  assert.equal((await call('b','plans','POST',{...plan,medication_id:custom.id})).status,400);
  const uid=DB.sqlite.prepare("SELECT user_id FROM users WHERE email='b@example.test'").get().user_id;
  assert.throws(()=>DB.sqlite.prepare("INSERT INTO occurrence_overrides VALUES(?,?,?,NULL,'planned',NULL)").run(uid,p.id,'2026-11-11'),/FOREIGN KEY/);
});
test('a taken future slot is not reintroduced by an edit or a later descendant revision',async t=>{
  const {call}=setup(t),p=(await call('a','plans','POST',plan)).data;
  await call('a',`occurrences/${p.id}:2026-11-18`,'POST',{jab});
  const one=(await call('a',`plans/${p.id}`,'PUT',{plan})).data;
  const two=(await call('a',`plans/${one.id}`,'PUT',{plan})).data;
  const entries=(await call('a','occurrences?from=2026-11-18&to=2026-11-19')).data;
  assert.equal(entries.length,1);assert.equal(entries[0].status,'done');assert.equal(entries[0].plan_id,p.id);
  assert.equal((await call('a',`occurrences/${two.id}:2026-11-18`,'POST',{jab})).status,404);
});
test('plan and occurrence validation returns 400 and accepts nearby valid limits',async t=>{
  const {call}=setup(t);
  for(const change of [{dose:0},{dose:-1},{interval_days:91},{interval_days:0},{interval_days:'7'},{local_time:'25:00'},{start_date:'2026-02-30'},{end_date:false},{max_count:10001},{unknown:true},{timezone:'x'.repeat(101)}])assert.equal((await call('a','plans','POST',{...plan,...change})).status,400);
  for(const interval_days of [1,90])assert.equal((await call('a','plans','POST',{...plan,interval_days,max_count:10000,dose:.001})).status,201);
  const p=(await call('a','plans','POST',plan)).data,key=`${p.id}:2026-11-11`;
  for(const change of [{action:'fly'},{action:'move',date:'2026-11-12',time:'24:00'},{action:'move',date:'2027-03-28',time:'02:30'},{action:'skip',extra:true}])assert.equal((await call('a',`occurrences/${key}`,'PUT',change)).status,400);
  assert.equal((await call('a',`plans/${p.id}`,'PUT',{plan,from_date:'2026-11-10'})).status,400);
  assert.equal((await call('a',`occurrences/${p.id}:2026-11-12`,'PUT',{action:'skip'})).status,404);
});
test('phase-text CRUD, reset, per-user isolation and custom ownership',async t=>{
  const {call}=setup(t),body={phase:'Rising',now_text:'My observation',watch_text:'My note',tip_text:'Fluids with meals'};
  assert.equal((await call('a','phase-texts/semaglutide','PUT',body)).status,200);
  assert.equal((await call('a','phase-texts/semaglutide')).data[0].now_text,body.now_text);
  assert.deepEqual((await call('b','phase-texts/semaglutide')).data,[]);
  await call('b','phase-texts/semaglutide?phase=Rising','DELETE');assert.equal((await call('a','phase-texts')).data.length,1);
  await call('b','phase-texts/semaglutide','PUT',{...body,now_text:'Other note'});assert.equal((await call('a','phase-texts')).data[0].now_text,body.now_text);
  for(const change of [{phase:'Invalid'},{tip_text:'x'.repeat(121)},{extra:true}])assert.equal((await call('a','phase-texts/semaglutide','PUT',{...body,...change})).status,400);
  // A person's own words are saved as written.
  for(const tip_text of ['Skip the jab','Take 1 mg!']){assert.equal((await call('a','phase-texts/semaglutide','PUT',{...body,tip_text})).status,200);assert.equal((await call('a','phase-texts/semaglutide')).data[0].tip_text,tip_text);}
  assert.equal((await call('a','phase-texts/retatrutide','PUT',{...body,tip_text:'x'.repeat(120)})).status,200);
  const custom=(await call('a','medications','POST',{name:'Test',halfLife:40,tmax:8,F:1})).data;
  for(const method of ['GET','PUT','DELETE'])assert.equal((await call('b',`phase-texts/${custom.id}?phase=Rising`,method,method==='PUT'?body:undefined)).status,404);
  assert.equal((await call('a',`phase-texts/${custom.id}`,'PUT',body)).status,200);
  assert.equal((await call('a','phase-texts/semaglutide?phase=Rising','DELETE')).status,200);assert.deepEqual((await call('a','phase-texts/semaglutide')).data,[]);
});
test('three-line Tip migration retains existing overrides and widens only the requested text storage',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    for(const name of ['0001_init','0002_theme','0003_remove_dose_strengths','0004_planner_phases'])db.exec(readFileSync(new URL(`../migrations/${name}.sql`,import.meta.url),'utf8'));
    db.exec("INSERT INTO users(user_id,email) VALUES('a','a@example.test');");
    db.prepare('INSERT INTO phase_text_overrides VALUES(?,?,?,?,?,?)').run('a','semaglutide','Rising','My Now','My Watch','First\nSecond\nThird\nFourth');
    const before=db.prepare('SELECT * FROM phase_text_overrides').all();
    db.exec(readFileSync(new URL('../migrations/0005_phase_tip_lines.sql',import.meta.url),'utf8'));
    assert.deepEqual(db.prepare('SELECT * FROM phase_text_overrides').all(),before);
    const state={phase:'Rising'},t=phaseTexts({phase_text_overrides:before},'semaglutide',state,NOW);assert.equal(t.tips.length,4);assert.equal(t.tips[3].text,'Fourth');
    assert.throws(()=>db.prepare('UPDATE phase_text_overrides SET tip_text=?').run('x'.repeat(363)),/CHECK/);
  }finally{db.close();}
});
test('five-line Tip and two-line Watch overrides, length limits, isolation and reset round-trip',async t=>{
  const {call}=setup(t),defaults=defaultPhaseTexts('tirzepatide','Rising',{medication_id:'mounjaro'}),body={phase:'Rising',now_text:'My note',watch_text:defaults.watch_text,tip_text:defaults.tip_text};
  assert.equal(body.watch_text.split('\n')[0],'The most common side effects include nausea, diarrhoea, vomiting, constipation, stomach pain, indigestion and tiredness.');assert.equal(body.watch_text.split('\n').length,2);assert.equal(body.tip_text.split('\n').length,5);
  assert.equal((await call('a','phase-texts/tirzepatide','PUT',body)).status,200);
  const saved=(await call('a','phase-texts/tirzepatide')).data[0];assert.equal(saved.tip_text,body.tip_text);assert.equal(saved.watch_text,body.watch_text);
  assert.deepEqual((await call('b','phase-texts/tirzepatide')).data,[]);
  assert.equal((await call('a','phase-texts/tirzepatide','PUT',{...body,watch_text:Array(2).fill('x'.repeat(120)).join('\n'),tip_text:Array(5).fill('x'.repeat(120)).join('\n')})).status,200);
  for(const change of [{tip_text:'a\nb\nc\nd\ne\nf'},{tip_text:'a\n'+'x'.repeat(121)},{watch_text:'a\nb\nc'},{watch_text:'x'.repeat(121)}])assert.equal((await call('a','phase-texts/tirzepatide','PUT',{...body,...change})).status,400);
  for(const change of [{watch_text:'Around 10%'},{tip_text:'Walk 3 times'},{tip_text:defaults.tip_text+' Skip a jab.'}])assert.equal((await call('a','phase-texts/tirzepatide','PUT',{...body,...change})).status,200);
  await call('a','phase-texts/tirzepatide?phase=Rising','DELETE');assert.deepEqual((await call('a','phase-texts/tirzepatide')).data,[]);
  const reset=phaseTexts({settings:{timezone:'UTC',time_format:'24'},phase_text_overrides:[]},'tirzepatide',{phase:'Rising',last:{brand_id:'mounjaro'}},NOW);assert.equal(reset.tip_text,'');assert.equal(reset.tips.length,0,'405c: after a reset, no default tip without a recent side effect');assert.equal(reset.watch_text,'');
});
test('four-line migration preserves round 2 overrides byte-for-byte and retains other column limits',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    for(const name of ['0001_init','0002_theme','0003_remove_dose_strengths','0004_planner_phases','0005_phase_tip_lines'])db.exec(readFileSync(new URL(`../migrations/${name}.sql`,import.meta.url),'utf8'));
    db.exec("INSERT INTO users(user_id,email) VALUES('a','a@example.test');");
    db.prepare('INSERT INTO phase_text_overrides VALUES(?,?,?,?,?,?)').run('a','semaglutide','Rising','x'.repeat(120),'x'.repeat(123),Array(3).fill('x'.repeat(120)).join('\n'));
    db.prepare('INSERT INTO phase_text_overrides VALUES(?,?,?,?,?,?)').run('a','semaglutide','Low','My Now','My Watch','First\nSecond\nThird\nFourth\nFifth');
    const before=db.prepare('SELECT * FROM phase_text_overrides ORDER BY phase').all();
    db.exec(readFileSync(new URL('../migrations/0006_four_phase_tips.sql',import.meta.url),'utf8'));
    assert.deepEqual(db.prepare('SELECT * FROM phase_text_overrides ORDER BY phase').all(),before);
    const t=phaseTexts({phase_text_overrides:before},'semaglutide',{phase:'Low'},NOW);assert.equal(t.tips.length,5);assert.equal(t.tips[3].text,'Fourth');assert.equal(t.tips[4].text,'Fifth');
    assert.doesNotThrow(()=>db.prepare('UPDATE phase_text_overrides SET tip_text=?').run(Array(4).fill('x'.repeat(120)).join('\n')));
    for(const [column,length] of [['tip_text',484],['watch_text',124],['now_text',121]])assert.throws(()=>db.prepare(`UPDATE phase_text_overrides SET ${column}=?`).run('x'.repeat(length)),/CHECK/);
  }finally{db.close();}
});
