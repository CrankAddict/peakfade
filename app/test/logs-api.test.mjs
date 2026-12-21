import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { database } from './d1.mjs';
import worker,{createApp} from '../server/worker.js';
import { COACH_TABLE_POLICIES } from '../server/coach-lifecycle.js';
import { API_TABLE_POLICIES } from '../server/api-access-lifecycle.js';
import { OWNED_TABLES,EXPORTED_TABLES, csv, localISO } from '../server/export.js';
import { LOGIN_USER_TABLES } from '../server/own-login.js';
import { vialFacts } from '../public/lib/logs.js';
import { supplyRow } from '../server/combination.js';
import { GARMIN_TABLE_POLICIES } from '../server/garmin/data.js';
import { INTERVALS_TABLE_POLICIES } from '../server/intervals/data.js';
const NOW=Date.parse('2030-06-01T12:00:00Z');
const weight={date:'2030-05-29',occurred_at:null,kg:80.2,notes:'Synthetic weight',source:'manual'};
const effect={occurred_at:'2030-05-29T08:00:00.000Z',effect_id:'effect-1',severity:2,notes:'Synthetic effect'};
const vial={type:'Pen',name:'Owned pen',medication_id:'ozempic',total_mg:6.4,total_ml:1.2,active:1,first_used_override:null};
const jab={occurred_at:'2030-05-29T08:00:00.000Z',medication_id:'ozempic',dose:.8,site_id:'site-1',notes:''};
function harness(t) {
  const DB=database();t.after(()=>DB.close());
  // dose-enable-1: this harness is the switch-off Worker (format 9, no pen columns); the deployed switch is on, so it says so.
  // Its calls carry the app's capability header (session.js), as every app call does.
  const clients=Object.fromEntries(['a','b'].map(user=>[user,createApp({authenticate:async()=>({email:`${user}@example.test`,verified:true}),now:()=>NOW,combinationEnabled:false})]));
  async function raw(user,path,method='GET',body) {return clients[user].fetch(new Request('https://journal.test/api/'+path,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),'X-Peakfade-Capabilities':'combination-1'},body:body===undefined?undefined:JSON.stringify(body)}),{DB});}
  async function call(...args){const r=await raw(...args);return {status:r.status,data:await r.json(),headers:r.headers};}
  return {DB,raw,call};
}
test('new migration preserves saved data and only extends earlier schemas',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  for(const name of ['0001_init','0002_theme','0003_remove_dose_strengths','0004_planner_phases','0005_phase_tip_lines','0006_four_phase_tips'])db.exec(readFileSync(new URL(`../migrations/${name}.sql`,import.meta.url),'utf8'));
  db.exec("INSERT INTO users(user_id,email) VALUES('u','u@example.test'); INSERT INTO settings(user_id,theme) VALUES('u','dark'); INSERT INTO weights(user_id,id,occurred_at,kg,notes) VALUES('u','w','2030-01-01T12:00:00Z',80,'Saved'); INSERT INTO side_effects(user_id,id,occurred_at,type,severity,notes) VALUES('u','e','2030-01-01T12:00:00Z','Legacy',5,'Kept')");
  const w={...db.prepare('SELECT * FROM weights').get()},s={...db.prepare('SELECT * FROM side_effects').get()};
  db.exec(readFileSync(new URL('../migrations/0007_logs_vials.sql',import.meta.url),'utf8'));
  assert.deepEqual({...db.prepare('SELECT * FROM weights').get()},{...w,date_only:0,entry_date:null,entry_timezone:null});
  assert.deepEqual({...db.prepare('SELECT * FROM side_effects').get()},{...s,effect_id:null});
  assert.equal(db.prepare('SELECT weight_unit FROM settings').get().weight_unit,'kg');assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('weights CRUD, date-only semantics, validation and old settings preservation',async t=>{
  const {call}=harness(t);
  await call('a','settings','PUT',{timezone:'Europe/Copenhagen',time_format:'24',weight_unit:'lb'});
  const w=await call('a','weights','POST',weight);assert.equal(w.status,201);assert.equal(w.data.date_only,1);assert.equal(w.data.occurred_at,'2030-05-28T22:00:00.000Z');assert.equal(w.data.entry_date,weight.date);
  assert.equal((await call('a',`weights/${w.data.id}`,'PUT',{...weight,occurred_at:'2030-05-29T08:00:42.123Z',kg:20})).status,200);
  assert.equal((await call('a',`weights/${w.data.id}`)).data.date_only,0);
  for(const change of [{kg:19.999},{kg:400.001},{kg:'80'},{kg:null},{date:'2030-02-30'},{date:'2030-06-02'},{occurred_at:'2030-05-30T00:00:00Z'},{notes:'x'.repeat(501)},{source:'scale'},{user_id:'b'}])assert.equal((await call('a','weights','POST',{...weight,...change})).status,400,JSON.stringify(change));
  assert.equal((await call('a','weights','POST',{...weight,kg:400,notes:'x'.repeat(500)})).status,201);
  await call('a','settings','PUT',{timezone:'UTC',time_format:'12'});assert.equal((await call('a','settings')).data.weight_unit,'lb');assert.equal((await call('b','settings')).data.weight_unit,'kg');
  assert.equal((await call('a','settings','PUT',{timezone:'UTC',time_format:'12',weight_unit:'stone'})).status,400);
  await call('a',`weights/${w.data.id}`,'DELETE');assert.equal((await call('a',`weights/${w.data.id}`)).status,404);
});
test('side effects validate severities/times and custom effects archive without losing history',async t=>{
  const {call}=harness(t);const types=(await call('a','effects')).data;assert.equal(types.length,12);
  const c=(await call('a','effects','POST',{name:'Custom effect'})).data;
  const s=await call('a','side-effects','POST',{...effect,effect_id:c.id});assert.equal(s.status,201);
  for(const change of [{severity:0},{severity:4},{severity:1.5},{severity:'2'},{occurred_at:'2030-06-01T12:00:00.001Z'},{occurred_at:'2030-02-30T08:00:00Z'},{occurred_at:'2030-05-29'},{notes:'x'.repeat(501)},{effect_id:'missing'}])assert.equal((await call('a','side-effects','POST',{...effect,...change})).status,400,JSON.stringify(change));
  assert.equal((await call('a','side-effects','POST',{...effect,severity:3,occurred_at:new Date(NOW).toISOString(),notes:'x'.repeat(500)})).status,201);
  await call('a',`effects/${c.id}`,'PUT',{name:'Renamed',active:1});await call('a',`effects/${c.id}`,'DELETE');
  assert.equal((await call('a',`effects/${c.id}`)).data.active,0);assert.equal((await call('a',`side-effects/${s.data.id}`)).data.effect_id,c.id);
  assert.equal((await call('a','side-effects','POST',{...effect,effect_id:c.id})).status,400);
  assert.equal((await call('a',`side-effects/${s.data.id}`,'PUT',{...effect,effect_id:c.id,notes:'Edit retained link'})).status,200);
  await call('a',`effects/${c.id}`,'PUT',{name:'Renamed',active:1});assert.equal((await call('a','side-effects','POST',{...effect,effect_id:c.id})).status,201);
  assert.equal((await call('a','effects/effect-1','PUT',{name:'Other'})).status,400);
  assert.equal((await call('a','effects','POST',{name:'x'.repeat(81)})).status,400);
  await call('a',`side-effects/${s.data.id}`,'DELETE');assert.equal((await call('a',`side-effects/${s.data.id}`)).status,404);
});
test('date-only weight survives a midnight DST gap without inventing a recorded time',async t=>{
  const {call}=harness(t);await call('a','settings','PUT',{timezone:'America/Sao_Paulo',time_format:'24'});
  const r=await call('a','weights','POST',{...weight,date:'2018-11-04'});assert.equal(r.status,201);assert.equal(r.data.date_only,1);assert.equal(r.data.entry_date,'2018-11-04');
});
test('every new route and cross-resource reference is isolated to the authenticated user',async t=>{
  const {call,DB}=harness(t);
  const items=[['weights',weight],['effects',{name:'Private custom'}],['side-effects',effect],['vials',vial]];
  for(const [route,body] of items){
    const created=await call('a',route,'POST',body);assert.equal(created.status,201);const id=created.data.id;
    for(const method of ['GET','PUT','DELETE'])assert.equal((await call('b',`${route}/${id}`,method,method==='PUT'?body:undefined)).status,404);
    assert.ok(!(await call('b',route)).data.some(r=>r.id===id));
    assert.equal((await call('a',`${route}/${id}`)).status,200);
  }
  const a=(await call('a','bootstrap')).data,b=(await call('b','bootstrap')).data;
  assert.equal(b.weights.length,0);assert.equal(b.side_effects.length,0);assert.equal(b.vials.length,0);
  const custom=a.effect_types.find(e=>!e.builtin);assert.equal((await call('b','side-effects','POST',{...effect,effect_id:custom.id})).status,400);
  assert.equal((await call('b','jabs','POST',{...jab,vial_id:a.vials[0].id})).status,400);
  const buid=DB.sqlite.prepare("SELECT user_id FROM users WHERE email='b@example.test'").get().user_id;
  assert.throws(()=>DB.sqlite.prepare('INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,vial_id) VALUES(?,?,?,?,?,?,?,?)').run(buid,'bad',jab.occurred_at,'semaglutide','ozempic',1,'site-1',a.vials[0].id),/ownership/);
  assert.throws(()=>DB.sqlite.prepare('INSERT INTO side_effects(user_id,id,occurred_at,type,severity,effect_id) VALUES(?,?,?,?,?,?)').run(buid,'bad',effect.occurred_at,'Forged',2,custom.id),/ownership/);
  const c=(await call('a','medications','POST',{name:'Private medication',halfLife:30,tmax:3,F:1})).data;
  assert.equal((await call('b','vials','POST',{...vial,medication_id:c.id})).status,400);
});
test('vial edits/deletions reconcile estimates, empty/reopen preserves historical links',async t=>{
  const {call}=harness(t),v=(await call('a','vials','POST',vial)).data;
  const j=(await call('a','jabs','POST',{...jab,vial_id:v.id})).data;
  const facts=async()=>{const d=(await call('a','bootstrap')).data;return vialFacts(d.vials.find(x=>x.id===v.id),d,NOW);};
  assert.ok(Math.abs((await facts()).mg-5.6)<1e-12);assert.equal((await facts()).firstUsed,'2030-05-29');
  await call('a',`jabs/${j.id}`,'PUT',{...jab,dose:1.1,vial_id:v.id});assert.ok(Math.abs((await facts()).mg-5.3)<1e-12);
  await call('a',`vials/${v.id}`,'PUT',{...vial,active:0,first_used_override:'2030-05-20'});assert.equal((await facts()).firstUsed,'2030-05-20');
  assert.equal((await call('a','jabs','POST',{...jab,vial_id:v.id})).status,400);
  assert.equal((await call('a',`jabs/${j.id}`,'PUT',{...jab,dose:100,vial_id:v.id})).status,200);assert.equal((await facts()).mg,0);
  await call('a',`vials/${v.id}`,'PUT',{...vial,active:1});assert.equal((await call('a','jabs','POST',{...jab,vial_id:v.id})).status,201);
  assert.equal((await call('a',`vials/${v.id}`,'PUT',{...vial,medication_id:'wegovy'})).status,409);
  assert.equal((await call('a','jabs','POST',{...jab,medication_id:'wegovy',vial_id:v.id})).status,400);
  await call('a',`jabs/${j.id}`,'DELETE');assert.ok(Math.abs((await facts()).mg-5.6)<1e-12);
  const last=(await call('a','jabs')).data[0];await call('a',`jabs/${last.id}`,'DELETE');assert.equal((await facts()).mg,6.4);assert.equal((await facts()).firstUsed,null);
});
test('vial bounds, dates and unknown fields reject violations and accept neighbouring values',async t=>{
  const {call}=harness(t);
  for(const change of [{type:'Syringe'},{total_mg:0},{total_ml:0},{total_mg:100001},{total_ml:1001},{total_mg:'5'},{name:'x'.repeat(81)},{first_used_override:'2030-06-02'},{first_used_override:'2030-02-30'},{active:2},{units:50}])assert.equal((await call('a','vials','POST',{...vial,...change})).status,400,JSON.stringify(change));
  assert.equal((await call('a','vials','POST',{...vial,total_mg:100000,total_ml:1000})).status,201);
  assert.equal((await call('a','vials','POST',{...vial,total_mg:.0001,total_ml:.0001})).status,201);
  const c=(await call('a','medications','POST',{name:'Custom',halfLife:30,tmax:3,F:1})).data;
  await call('a','vials','POST',{...vial,medication_id:c.id});assert.equal((await call('a',`medications/${c.id}`,'DELETE')).status,409);
});
test('Mark as taken atomically links a vial and occurrence, with no double deduction',async t=>{
  const {call}=harness(t),v=(await call('a','vials','POST',vial)).data;
  const p=(await call('a','plans','POST',{medication_id:'ozempic',rule:'interval',interval_days:7,start_date:'2030-05-29',local_time:'08:00',timezone:'UTC',dose:.8})).data;
  const route=`occurrences/${p.id}:2030-05-29`;
  assert.equal((await call('a',route,'POST',{jab:{...jab,vial_id:'missing'}})).status,400);assert.equal((await call('a','jabs')).data.length,0);
  const r=await call('a',route,'POST',{jab:{...jab,vial_id:v.id}});assert.equal(r.status,201);
  assert.equal((await call('a',route,'POST',{jab:{...jab,vial_id:v.id}})).status,409);
  assert.equal((await call('a','jabs')).data.length,1);assert.equal((await call('a',`jabs/${r.data.logged_jab_id}`)).data.vial_id,v.id);
  await call('a',`jabs/${r.data.logged_jab_id}`,'DELETE');assert.equal((await call('a',route)).data.status,'planned');
});
test('JSON export covers every owned table, preserves references and excludes the other tenant',async t=>{
  const {call,raw,DB}=harness(t);
  for(const user of ['a','b']){
    const v=(await call(user,'vials','POST',{...vial,name:`Private ${user}`})).data;
    await call(user,'jabs','POST',{...jab,vial_id:v.id,notes:`only-${user}`});await call(user,'weights','POST',{...weight,notes:`only-${user}`});await call(user,'side-effects','POST',{...effect,notes:`only-${user}`});
    await call(user,'effects','POST',{name:`Private effect ${user}`});
    await call(user,'medications','POST',{name:`Private med ${user}`,halfLife:20,tmax:2,F:1});
    await call(user,'medications/semaglutide','PUT',{halfLife:160,tmax:40,F:.9});
    await call(user,'phase-texts/semaglutide','PUT',{phase:'Rising',now_text:'My note',watch_text:'My observation',tip_text:'My text'});
    const p=(await call(user,'plans','POST',{medication_id:'ozempic',rule:'weekdays',weekdays:[1,4],start_date:'2030-06-01',local_time:'08:00',timezone:'UTC',dose:.8,steps:[{from_date:'2030-06-20',dose:.9}]})).data;
    await call(user,`occurrences/${p.id}:2030-06-03`,'PUT',{action:'skip'});
    await call(user,'plans','POST',{medication_id:'ozempic',rule:'single',dates:['2030-06-07'],start_date:'2030-06-01',local_time:'08:00',timezone:'UTC',dose:.8});
  }
  assert.equal((await raw('a','export/data.json?user_id=b')).status,400);
  const response=await raw('a','export/data.json'),body=await response.text(),x=JSON.parse(body);
  assert.equal(response.status,200);assert.equal(x.format_version,9);assert.equal(x.exported_at,new Date(NOW).toISOString());assert.doesNotMatch(body,/only-b|Private b|b@example.test|Private effect b|Private med b/);
  // Garmin and Intervals.icu tables export through their optional sections (absent here), not OWNED_TABLES.
  const tables=DB.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name).filter(table=>!Object.hasOwn(COACH_TABLE_POLICIES,table)&&!Object.hasOwn(API_TABLE_POLICIES,table)&&!Object.hasOwn(GARMIN_TABLE_POLICIES,table)&&!Object.hasOwn(INTERVALS_TABLE_POLICIES,table)&&DB.sqlite.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name==='user_id'));
  assert.deepEqual([...OWNED_TABLES,...LOGIN_USER_TABLES].sort(),tables.sort());assert.deepEqual(Object.keys(x.tables).sort(),[...EXPORTED_TABLES,'coach_notes','account_consent'].sort());
  const uid=x.tables.users[0].user_id;
  // dose-pens-1: format 9 never lists 0041's pens and mg_per_pen (combination.js supplyRow, switch off).
  for(const table of EXPORTED_TABLES){assert.ok(x.tables[table].every(row=>row.user_id===uid));assert.deepEqual(x.tables[table],JSON.parse(JSON.stringify(DB.sqlite.prepare(`SELECT ${table==='users'?'user_id,email,created_at':['jabs','plans','plan_steps','planned_jabs'].includes(table)?"*,'mg' AS dose_unit":table==='vials'?"*,CASE WHEN type<>'Other' THEN 'mg' END AS dose_unit":'*'} FROM ${table} WHERE user_id=?`).all(uid).map(row=>table==='vials'?supplyRow(row,false):row))));}
  assert.ok(x.tables.vials.length>0&&x.tables.vials.every(row=>!Object.hasOwn(row,'pens')&&!Object.hasOwn(row,'mg_per_pen')),'format 9 has no pen columns');
  assert.equal(x.catalog.substances.length,6);assert.equal(x.tables.jabs[0].vial_id,x.tables.vials[0].id);assert.equal(x.tables.phase_text_overrides.length,1);
});
test('CSV escaping round trips commas, quotes, newlines, Unicode and exact local/UTC times',async t=>{
  assert.equal(csv(['notes'],[['Comma, "quote"\nand æ']]),'"notes"\r\n"Comma, ""quote""\nand æ"\r\n');
  assert.equal(localISO('2026-10-25T01:30:42.123Z','Europe/Copenhagen'),'2026-10-25T02:30:42.123+01:00');
  const {call,raw}=harness(t);await call('a','settings','PUT',{timezone:'Europe/Copenhagen',time_format:'12'});
  const note='Comma, "quote"\nand æ';await call('a','jabs','POST',{...jab,notes:note});await call('a','weights','POST',{...weight,notes:note});await call('a','side-effects','POST',{...effect,notes:note});
  for(const file of ['jabs.csv','weights.csv','side-effects.csv']) {
    const r=await raw('a',`export/${file}`),text=await r.text();assert.equal(r.status,200);assert.match(text,/"Comma, ""quote""\nand æ"/);assert.match(text,/"occurred_at_utc","occurred_at_local"/);
    if(file!=='weights.csv'){assert.match(text,/2030-05-29T08:00:00.000Z/);assert.match(text,/2030-05-29T10:00:00.000\+02:00/);}else assert.match(text,/"","2030-05-29"/);
    assert.doesNotMatch(await (await raw('b',`export/${file}`)).text(),/Comma|Synthetic/);
  }
});
test('downloads require authentication and retain attachment, no-store and security headers',async t=>{
  const {raw,DB}=harness(t);
  for(const file of ['data.json','jabs.csv','weights.csv','side-effects.csv','feelings.csv','supplies.csv']) {
    const r=await raw('a',`export/${file}`);assert.equal(r.headers.get('Content-Disposition'),`attachment; filename="peakfade-${file==='feelings.csv'?'feel.csv':file}"`);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.match(r.headers.get('Content-Type'),/charset=utf-8/);
    assert.equal(r.headers.get('X-Frame-Options'),'DENY');assert.equal(r.headers.get('X-Robots-Tag'),'noindex, nofollow');assert.match(r.headers.get('Content-Security-Policy'),/worker-src 'self'/);
    assert.equal((await worker.fetch(new Request(`https://journal.test/api/export/${file}`),{DB})).status,503);
  }
  assert.equal((await raw('a','export/missing')).status,404);assert.equal((await raw('a','export/data.json','POST',{})).status,405);
});
// dose-pens-1 (Glemway/CagriSema step 10): the Supplies API reads 0041's columns only with the switch on, and only for a
// CagriSema or Glemway supply; every other supply reads as before. The pens are written as given and the totals worked out.
test('dose-pens-1: Supplies names pens and mg_per_pen only for a combination supply, only with the switch on',async t=>{
  const h=harness(t),{DB}=h;
  const on=createApp({authenticate:async()=>({email:'a@example.test',verified:true}),now:()=>NOW,combinationEnabled:true});
  // dose-enable-1: as the app calls (session.js), with its capability header.
  const call=async(path,method='GET',body)=>{const r=await on.fetch(new Request('https://journal.test/api/'+path,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),'X-Peakfade-Capabilities':'combination-1'},body:body===undefined?undefined:JSON.stringify(body)}),{DB});return {status:r.status,data:await r.json()};};
  const pen=await h.call('a','vials','POST',vial);assert.equal(pen.status,201);assert.ok(!('pens' in pen.data));
  const carton=await call('vials','POST',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:4,mg_per_pen:2.4,first_used_override:null});
  assert.equal(carton.status,201,JSON.stringify(carton.data));assert.deepEqual([carton.data.pens,carton.data.mg_per_pen,carton.data.total_mg,carton.data.total_ml],[4,2.4,9.6,3]);
  const listed=(await call('vials')).data,boot=(await call('bootstrap')).data;
  for(const rows of [listed,boot.vials]){
    assert.ok(!('pens' in rows.find(v=>v.id===pen.data.id))&&!('mg_per_pen' in rows.find(v=>v.id===pen.data.id)),'an Ozempic pen reads as before');
    assert.equal(rows.find(v=>v.id===carton.data.id).pens,4);
  }
  // The switch-off app (the same Worker before the enable step) never shows or accepts them.
  for(const rows of [(await h.call('a','vials')).data,(await h.call('a','bootstrap')).data.vials])assert.ok(rows.every(v=>!('pens' in v)&&!('mg_per_pen' in v)));
  assert.equal((await h.call('a','vials/'+pen.data.id,'PUT',{...vial,pens:1})).status,400);
  // A logged dose of the carton's strength uses one pen; the dose stays the amount of each ingredient (2.4), never a sum.
  const dose=await call('jabs','POST',{...jab,medication_id:'glemway',dose:2.4,vial_id:carton.data.id});assert.equal(dose.status,201,JSON.stringify(dose.data));
  assert.deepEqual({...DB.sqlite.prepare('SELECT dose,brand_id,vial_id FROM jabs WHERE id=?').get(dose.data.id)},{dose:2.4,brand_id:'glemway',vial_id:carton.data.id});
  assert.equal(vialFacts((await call('bootstrap')).data.vials.find(v=>v.id===carton.data.id),(await call('bootstrap')).data,NOW).pensLeft,3);
});
