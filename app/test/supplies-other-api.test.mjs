import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { hash } from '../server/own-login.js';
import { OWNED_TABLES } from '../server/export.js';
import { supplyUseStatements, saveWithSupplyUses } from '../server/supply-uses.js';
import { ACCOUNT_DELETE_TABLES, ENTRY_DELETE_TABLES, DELETE_ORDER } from '../server/delete-data.js';
import { otherSupplyFacts, vialFacts } from '../public/lib/logs.js';
const NOW=Date.parse('2030-03-14T12:00:00Z');
const OTHER={type:'Other',name:'Pen needles',pieces:100,first_used_override:null,active:1};
const JAB={occurred_at:'2030-03-13T09:00:00.000Z',medication_id:'ozempic',dose:.8,site_id:'site-1',notes:'Saved note',timezone:'Europe/Copenhagen'};
const migration=readFileSync(new URL('../migrations/0014_supplies_other.sql',import.meta.url),'utf8');
const rows=(db,table)=>db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map(row=>({...row}));
const snapshot=db=>Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name})=>[name,rows(db,name)]));
async function harness(t,mode='access') {
  const DB=database();t.after(()=>DB.close());const cookies={};
  if(mode==='own')for(const user of ['a','b']){
    DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(user,`${user}@example.test`);
    const token=user.repeat(64);cookies[user]='__Host-peakfade='+token;
    DB.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(token),user,NOW+86400000);
  }
  const apps=Object.fromEntries(['a','b'].map(user=>[user,createApp({authenticate:async()=>({email:`${user}@example.test`,verified:true}),now:()=>NOW})]));
  const raw=(user,path,method='GET',body)=>apps[user].fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(cookies[user]?{Cookie:cookies[user]}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB,AUTH_MODE:mode});
  const call=async(...args)=>{const r=await raw(...args);assert.ok(r.ok,await r.clone().text());return r.json();};
  return {DB,raw,call};
}
function populated0013(t) {
  const DB=database({otherSupplies:false,optionalSite:false});t.after(()=>DB.close());const db=DB.sqlite;
  const insert=(table,values)=>db.prepare(`INSERT INTO ${table}(${Object.keys(values)}) VALUES(${Object.keys(values).map(()=>'?')})`).run(...Object.values(values));
  for(const uid of ['a','b']){
    insert('users',{user_id:uid,email:uid+'@example.test'});
    insert('settings',{user_id:uid,timezone:'Europe/Copenhagen',theme:'dark',setup_completed_at:'2030-03-01',height_cm:175,goal_weight_kg:75});
    insert('sites',{user_id:uid,id:'s',name:'Retained site',position:1,active:0});
    insert('custom_medications',{user_id:uid,id:'c',name:'My medicine',route:'Injection',half_life:30,tmax:3,bioavailability:.7});
    insert('custom_medications',{user_id:uid,id:'oral',name:'Usage only oral',route:'By mouth'});
    insert('pk_overrides',{user_id:uid,substance_id:'semaglutide',half_life:160,tmax:40,bioavailability:.88});
    for(const [id,type,brand,custom] of [['pen','Pen','ozempic',null],['vial','Vial',null,'c'],['pack','Pack','rybelsus',null],['custom-pack','Pack',null,'oral']]){
      insert('vials',{user_id:uid,id,type,name:'Retained '+type,brand_id:brand,custom_id:custom,total_mg:20,total_ml:type==='Pack'?null:2,tablets_per_pack:type==='Pack'?10:null,mg_per_tablet:type==='Pack'?2:null,active:0,first_used_override:'2030-03-01'});
      insert('jabs',{user_id:uid,id,occurred_at:'2030-03-13T09:00:42.123Z',substance_id:brand?(type==='Pack'?'semaglutide-oral':'semaglutide'):null,brand_id:brand,custom_id:custom,dose:.8,site_id:type==='Pack'?null:'s',notes:'Kept exactly',vial_id:id,timezone:'Europe/Copenhagen'});
    }
    insert('plans',{user_id:uid,id:'plan',substance_id:'semaglutide',brand_id:'ozempic',rule:'interval',interval_days:7,local_time:'10:00',timezone:'UTC',start_date:'2030-03-13',dose:.8});
    insert('plan_jab_details',{user_id:uid,plan_id:'plan',site_id:'s',notes:'Kept plan notes'});
    insert('plan_steps',{user_id:uid,plan_id:'plan',from_date:'2030-03-20',dose:.9});
    insert('plan_weekdays',{user_id:uid,plan_id:'plan',weekday:3,local_time:'10:00'});
    insert('plan_dates',{user_id:uid,plan_id:'plan',local_date:'2030-03-13'});
    insert('occurrence_overrides',{user_id:uid,plan_id:'plan',original_date:'2030-03-13',status:'done',logged_jab_id:'pen'});
    insert('planned_jabs',{user_id:uid,id:'legacy',plan_id:'plan',original_at:'2030-03-13T09:00:42.123Z',scheduled_at:'2030-03-13T09:00:42.123Z',substance_id:'semaglutide',dose:.8,status:'done',logged_jab_id:'pen'});
    insert('phase_text_overrides',{user_id:uid,substance_key:'c',phase:'Low',now_text:'Saved Now',watch_text:'Saved Watch',tip_text:'Saved Tip'});
    insert('effect_types',{user_id:uid,id:'e',name:'Saved effect',builtin:0,active:0});
    insert('side_effects',{user_id:uid,id:'e',occurred_at:'2030-03-13T09:00:00Z',type:'Saved effect',effect_id:'e',severity:1});
    insert('weights',{user_id:uid,id:'w',occurred_at:'2030-03-13T09:00:00Z',kg:85});
    insert('feelings',{user_id:uid,local_date:'2030-03-13',feeling:'OK',timezone:'UTC',updated_at:'2030-03-13T09:00:00Z'});
    insert('login_sessions',{user_id:uid,token_hash:uid,expires_at:NOW+86400000});
  }
  return DB;
}
function medicineChecks(db) {
  for(const sql of ["UPDATE vials SET total_mg=NULL WHERE type='Pen'","UPDATE vials SET total_mg=0 WHERE type='Pen'","UPDATE vials SET total_ml=0 WHERE type='Vial'","UPDATE vials SET total_ml=1001 WHERE type='Vial'","UPDATE vials SET total_mg=100001 WHERE type='Pen'","UPDATE vials SET brand_id=NULL WHERE type='Pen'","UPDATE vials SET custom_id='c' WHERE type='Pen'","UPDATE vials SET tablets_per_pack=1.5 WHERE type='Pack'","UPDATE vials SET total_mg=19 WHERE type='Pack'","UPDATE vials SET total_ml=1 WHERE type='Pack'","UPDATE vials SET mg_per_tablet=NULL WHERE type='Pack'","DELETE FROM vials WHERE id='pen'","UPDATE vials SET brand_id='wegovy' WHERE id='pen'","UPDATE jabs SET vial_id='vial' WHERE id='pen'","UPDATE jabs SET site_id=NULL WHERE id='pen'","UPDATE occurrence_overrides SET status='planned',logged_jab_id=NULL"])
    assert.throws(()=>db.exec(sql),undefined,sql);
  db.exec('SAVEPOINT valid');
  db.exec("UPDATE vials SET total_mg=21,total_ml=2.5 WHERE type='Pen'; UPDATE vials SET tablets_per_pack=11,total_mg=22 WHERE type='Pack'; UPDATE vials SET name='Updated',active=1 WHERE type='Vial'");
  db.exec('ROLLBACK TO valid; RELEASE valid');
}
test('0014 populated 0013 rehearsal preserves every old row, index and unrelated trigger, and medicine checks',t=>{
  const DB=populated0013(t),db=DB.sqlite,before=snapshot(db),schema=db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY name').all();
  medicineChecks(db);
  db.exec('BEGIN');db.exec(migration);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  db.exec('ROLLBACK');assert.deepEqual(snapshot(db),before);assert.deepEqual(db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY name').all(),schema);
  db.exec('BEGIN');db.exec(migration);db.exec('COMMIT');
  const after=snapshot(db);
  for(const [table,oldRows] of Object.entries(before))assert.deepEqual(after[table].map(row=>Object.fromEntries(Object.keys(oldRows[0]??{}).map(key=>[key,row[key]]))),oldRows,table);
  assert.ok(after.vials.every(v=>v.pieces===null));assert.deepEqual(after.jab_supply_uses,[]);
  for(const object of schema.filter(o=>['index','trigger'].includes(o.type))){
    const saved=db.prepare('SELECT type,name,sql FROM sqlite_master WHERE name=?').get(object.name);assert.ok(saved,object.name);
    if(!['vial_jab_insert','vial_jab_update','vial_history_update','vial_history_delete'].includes(object.name))assert.deepEqual(saved,object);
  }
  medicineChecks(db);assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name LIKE '%_next' OR name='supplies_other_fk_check'").get().n,0);
  db.exec("DELETE FROM planned_jabs; DELETE FROM jabs WHERE id='pen'");assert.ok(rows(db,'occurrence_overrides').every(o=>o.logged_jab_id===null&&o.status==='planned'));
});
test('0014 integrity assertion rejects a broken reference and restores the exact populated baseline on rollback',t=>{
  const DB=populated0013(t),db=DB.sqlite,before=snapshot(db),schema=db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY name').all();
  db.exec("BEGIN; PRAGMA defer_foreign_keys=ON; INSERT INTO vials(user_id,id,type,name,custom_id,total_mg,total_ml) VALUES('a','broken','Vial','Broken','missing',5,1)");
  assert.throws(()=>db.exec(migration),/CHECK constraint failed/);db.exec('ROLLBACK');
  assert.deepEqual(snapshot(db),before);assert.deepEqual(db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY name').all(),schema);
});
test('Other validates required name, integer pieces and no medicine fields, including direct database constraints',async t=>{
  const {DB,call,raw}=await harness(t);
  for(const change of [{name:''},{name:' \t '},{name:'x'.repeat(81)},{pieces:-1},{pieces:.5},{pieces:'10'},{pieces:null},{pieces:100001},{medication_id:'ozempic'},{total_mg:1},{total_ml:1},{mg_per_tablet:1},{tablets_per_pack:1},{active:2},{first_used_override:'2030-03-15'},{first_used_override:'2030-02-30'},{one_per_jab:true}])
    assert.equal((await raw('a','vials','POST',{...OTHER,...change})).status,400,JSON.stringify(change));
  for(const pieces of [0,1,100000])assert.equal((await call('a','vials','POST',{...OTHER,pieces})).pieces,pieces);
  const v=await call('a','vials','POST',OTHER);
  for(const field of ['brand_id','custom_id','total_mg','total_ml','tablets_per_pack','mg_per_tablet'])assert.equal(v[field],null);
  for(const sql of ["pieces=1.5","pieces=NULL","pieces=-1","pieces=100001","name=''","brand_id='ozempic'","total_mg=1","total_ml=1","tablets_per_pack=1","mg_per_tablet=1"])
    assert.throws(()=>DB.sqlite.prepare(`UPDATE vials SET ${sql} WHERE id=?`).run(v.id),/CHECK/,sql);
  assert.equal((await raw('b',`vials/${v.id}`,'PUT',OTHER)).status,404);
  assert.equal((await raw('a','vials','POST',{type:'Pen',medication_id:'ozempic',total_mg:10,total_ml:1,pieces:2})).status,400);
});
for(const mode of ['access','own'])test(`${mode}: multiple uses, historical empty edit, explicit clearing, omission preservation and isolation`,async t=>{
  const h=await harness(t,mode),{DB,call,raw}=h;
  const needle=await call('a','vials','POST',OTHER),swab=await call('a','vials','POST',{...OTHER,name:'Swabs'}),foreign=await call('b','vials','POST',OTHER);
  const pen=await call('a','vials','POST',{type:'Pen',medication_id:'ozempic',total_mg:20,total_ml:2});
  const old=await call('a','jabs','POST',{...JAB,vial_id:pen.id,used_supply_ids:[needle.id,swab.id]});
  const boot=await call('a','bootstrap');assert.equal(boot.jab_supply_uses.length,2);
  assert.equal(otherSupplyFacts(needle,boot,NOW).piecesLeft,99);assert.equal(vialFacts(pen,boot,NOW).mg,19.2);
  for(const ids of [[needle.id,needle.id],[foreign.id],['missing'],[pen.id],null,'bad',[1]])assert.equal((await raw('a','jabs','POST',{...JAB,used_supply_ids:ids})).status,400,JSON.stringify(ids));
  assert.equal((await raw('a','jabs','POST',{...JAB,vial_id:needle.id})).status,400);
  assert.equal((await raw('a','link-jabs','POST',{vial_id:needle.id,jab_ids:[old.id]})).status,409,'Already linked guard remains first');
  const unlinked=await call('a','jabs','POST',JAB);
  assert.equal((await raw('a','link-jabs','POST',{vial_id:needle.id,jab_ids:[unlinked.id]})).status,400,'Other cannot be a medicine link');
  await call('a',`vials/${needle.id}`,'PUT',{...OTHER,active:0});
  assert.equal((await raw('a','jabs','POST',{...JAB,used_supply_ids:[needle.id]})).status,400);
  await call('a',`jabs/${old.id}`,'PUT',{...JAB,dose:1,notes:'Changed note',used_supply_ids:[needle.id,swab.id]});
  await call('a',`jabs/${old.id}`,'PUT',{...JAB,dose:2,timezone:'UTC'});
  assert.equal((await call('a','bootstrap')).jab_supply_uses.length,2,'Omitted uses preserve history');
  assert.equal((await raw('b',`jabs/${old.id}`,'PUT',{...JAB,used_supply_ids:[]})).status,404);
  assert.deepEqual((await call('b','bootstrap')).jab_supply_uses,[]);
  assert.equal((await raw('a',`vials/${needle.id}`,'DELETE')).status,405);
  assert.throws(()=>DB.sqlite.prepare('DELETE FROM vials WHERE id=?').run(needle.id),/used in history/);
  assert.equal((await raw('a',`vials/${needle.id}`,'PUT',{type:'Pen',name:'Converted',medication_id:'ozempic',total_mg:20,total_ml:2})).status,409);
  assert.throws(()=>DB.sqlite.prepare("UPDATE vials SET type='Pen',pieces=NULL,brand_id='ozempic',total_mg=20,total_ml=2 WHERE id=?").run(needle.id),/used in history/);
  await call('a',`jabs/${old.id}`,'PUT',{...JAB,used_supply_ids:[swab.id]});
  assert.equal(otherSupplyFacts(needle,await call('a','bootstrap'),NOW).piecesLeft,100);
  await call('a',`jabs/${old.id}`,'PUT',{...JAB,used_supply_ids:[]});assert.deepEqual((await call('a','bootstrap')).jab_supply_uses,[]);
  await call('a',`jabs/${old.id}`,'PUT',{...JAB,used_supply_ids:[swab.id]});
  await call('a',`jabs/${old.id}`,'DELETE');assert.deepEqual((await call('a','bootstrap')).jab_supply_uses,[]);
  assert.deepEqual(DB.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('per-jab use table enforces owner, Other type, active new links and composite uniqueness at the database boundary',async t=>{
  const {DB,call}=await harness(t),v=await call('a','vials','POST',OTHER),other=await call('b','vials','POST',OTHER);
  const jab=await call('a','jabs','POST',JAB),uid=jab.user_id;
  const add=(owner,jabId,supply)=>DB.sqlite.prepare('INSERT INTO jab_supply_uses VALUES(?,?,?)').run(owner,jabId,supply);
  assert.throws(()=>add(uid,jab.id,other.id),/active Other/);
  assert.throws(()=>add(other.user_id,jab.id,other.id),/FOREIGN KEY/);
  add(uid,jab.id,v.id);assert.throws(()=>add(uid,jab.id,v.id),/UNIQUE/);
  await call('a',`vials/${v.id}`,'PUT',{...OTHER,active:0});
  DB.sqlite.prepare('UPDATE jab_supply_uses SET supply_id=supply_id WHERE user_id=?').run(uid);
  const second=await call('a','jabs','POST',JAB);
  assert.throws(()=>DB.sqlite.prepare('UPDATE jab_supply_uses SET jab_id=? WHERE user_id=?').run(second.id,uid),/active Other/);
  assert.throws(()=>add(uid,second.id,v.id),/active Other/);
  assert.throws(()=>DB.sqlite.prepare('UPDATE jab_supply_uses SET user_id=?,supply_id=? WHERE user_id=?').run(other.user_id,other.id,uid),/FOREIGN KEY/);
});
test('transaction guards reject a concurrent use-set or active-status change and roll back the jab edit',async t=>{
  const {DB,call}=await harness(t),a=await call('a','vials','POST',OTHER),b=await call('a','vials','POST',{...OTHER,name:'Swabs'});
  const jab=await call('a','jabs','POST',{...JAB,used_supply_ids:[a.id]}),uid=jab.user_id;
  const edit=()=>DB.prepare('UPDATE jabs SET dose=2 WHERE user_id=? AND id=?').bind(uid,jab.id);
  const changes=await supplyUseStatements(DB,uid,jab.id,[],true);
  DB.sqlite.prepare('UPDATE jab_supply_uses SET supply_id=? WHERE user_id=? AND jab_id=?').run(b.id,uid,jab.id);
  const before=snapshot(DB.sqlite);
  await assert.rejects(()=>saveWithSupplyUses(DB,[edit(),...changes]),error=>error.status===409&&/Reload/.test(error.message));assert.deepEqual(snapshot(DB.sqlite),before);
  const valid=await supplyUseStatements(DB,uid,jab.id,[b.id],true);await saveWithSupplyUses(DB,[edit(),...valid]);assert.equal(rows(DB.sqlite,'jabs')[0].dose,2);
  const add=await supplyUseStatements(DB,uid,jab.id,[a.id,b.id],true);
  DB.sqlite.prepare('UPDATE vials SET active=0 WHERE id=?').run(a.id);const inactive=snapshot(DB.sqlite);
  await assert.rejects(()=>saveWithSupplyUses(DB,[DB.prepare('UPDATE jabs SET dose=3 WHERE id=?').bind(jab.id),...add]),error=>error.status===409);assert.deepEqual(snapshot(DB.sqlite),inactive);
  const clear=await supplyUseStatements(DB,uid,jab.id,[],true);
  DB.sqlite.prepare('UPDATE vials SET active=1 WHERE id=?').run(a.id);DB.sqlite.prepare('INSERT INTO jab_supply_uses VALUES(?,?,?)').run(uid,jab.id,a.id);
  const added=snapshot(DB.sqlite);await assert.rejects(()=>saveWithSupplyUses(DB,clear),error=>error.status===409);assert.deepEqual(snapshot(DB.sqlite),added);
});
test('add/repeat and occurrence logging save uses atomically; future plans reject uses and failed batches leave neither jab nor uses',async t=>{
  const {DB,call,raw}=await harness(t),v=await call('a','vials','POST',OTHER);
  const added=await call('a','add-jab','POST',{jab:{...JAB,used_supply_ids:[v.id]},repeat_days:7});
  let boot=await call('a','bootstrap');assert.equal(boot.jab_supply_uses[0].jab_id,added.logged_jab_id);
  assert.equal(rows(DB.sqlite,'plans').length,1);assert.ok(!Object.keys(rows(DB.sqlite,'plans')[0]).some(k=>/suppl/.test(k)));
  for(const ids of [[v.id],[]])assert.equal((await raw('a','add-jab','POST',{jab:{...JAB,occurred_at:'2030-03-15T09:00:00Z',used_supply_ids:ids}})).status,400);
  const plan=await call('a','plans','POST',{medication_id:'ozempic',rule:'single',start_date:'2030-03-13',dates:['2030-03-13','2030-03-14'],local_time:'09:00',timezone:'UTC',dose:.8});
  const saved=await call('a',`occurrences/${plan.id}:2030-03-14`,'POST',{jab:{...JAB,occurred_at:'2030-03-14T09:00:00Z',used_supply_ids:[v.id]}});
  boot=await call('a','bootstrap');assert.ok(boot.jab_supply_uses.some(u=>u.jab_id===saved.logged_jab_id));
  const plain=await call('a','jabs','POST',JAB),before=snapshot(DB.sqlite);
  DB.sqlite.exec("CREATE TRIGGER reject_other_use BEFORE INSERT ON jab_supply_uses BEGIN SELECT RAISE(ABORT,'Synthetic late failure'); END");
  for(const [path,method,body] of [['jabs','POST',{...JAB,used_supply_ids:[v.id]}],[`jabs/${plain.id}`,'PUT',{...JAB,dose:2,used_supply_ids:[v.id]}],['add-jab','POST',{jab:{...JAB,used_supply_ids:[v.id]},repeat_days:7,replace_plan_id:added.plan_id}],[`occurrences/${plan.id}:2030-03-13`,'POST',{jab:{...JAB,used_supply_ids:[v.id]}}]]){
    const response=await raw('a',path,method,body);assert.equal(response.status,500,await response.clone().text());assert.deepEqual(snapshot(DB.sqlite),before);
  }
});
for(const account of [false,true])test(`Other uses are exported losslessly and removed before parents by ${account?'account':'entries'} deletion`,async t=>{
  const {DB,call,raw}=await harness(t,'own');
  for(const who of ['a','b']){
    const v=await call(who,'vials','POST',{...OTHER,name:'=Needles, "special"\næ'});
    await call(who,'jabs','POST',{...JAB,used_supply_ids:[v.id]});
    await call(who,`vials/${v.id}`,'PUT',{...OTHER,name:'=Needles, "special"\næ',active:0});
  }
  const json=await call('a','export/data.json');assert.equal(json.format_version,10);assert.equal(json.tables.jab_supply_uses.length,1);
  assert.equal(json.tables.vials[0].pieces,100);assert.equal(json.tables.vials[0].brand_id,null);
  assert.equal(json.tables.jab_supply_uses[0].supply_id,json.tables.vials[0].id);
  const csv=await (await raw('a','export/supplies.csv')).text();assert.match(csv,/"active","pieces","price","currency","price_order"\r\n/);assert.match(csv,/"Other"/);assert.ok(csv.includes('"\'=Needles, ""special""\næ"'));assert.match(csv,/,"0","100","","",""\r\n/);
  const table='jab_supply_uses';for(const inventory of [OWNED_TABLES,ACCOUNT_DELETE_TABLES,ENTRY_DELETE_TABLES,DELETE_ORDER])assert.ok(inventory.includes(table));
  assert.ok(DELETE_ORDER.indexOf(table)<DELETE_ORDER.indexOf('jabs'));assert.ok(DELETE_ORDER.indexOf(table)<DELETE_ORDER.indexOf('vials'));
  const foreign=await call('b','export/data.json');
  const deleted=await call('a',account?'delete-account':'delete-entries','POST',{confirmation:'DELETE'});assert.equal(deleted.counts[table],1);assert.equal(deleted.counts.vials,1);
  assert.equal(rows(DB.sqlite,table).length,1);assert.deepEqual((await call('b','export/data.json')).tables,foreign.tables);
  assert.equal((await raw('a','bootstrap')).status,account?401:200);
  assert.deepEqual(DB.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
// dose-pens-1 (Glemway/CagriSema step 10): pieces and pens are separate counts. An Other supply never has pens, and a
// CagriSema or Glemway dose uses one pen and one piece of each Other supply it names; a refused pen saves neither.
test('dose-pens-1: an Other supply has pieces, never pens; a Glemway dose uses one pen and its Other pieces together',async t=>{
  const DB=database();t.after(()=>DB.close());
  const app=createApp({authenticate:async()=>({email:'a@example.test',verified:true}),now:()=>NOW,combinationEnabled:true});
  // dose-enable-1: as the app calls (session.js), with its capability header.
  const call=async(path,method='GET',body)=>{const r=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),'X-Peakfade-Capabilities':'combination-1'},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB,AUTH_MODE:'access'});return {status:r.status,body:await r.json()};};
  assert.equal((await call('bootstrap')).status,200);
  const refused=await call('vials','POST',{...OTHER,pens:4,mg_per_pen:2.4});assert.deepEqual([refused.status,refused.body.code],[400,'pens_combination_only']);
  const carton=(await call('vials','POST',{type:'Pen',name:'Glemway carton',medication_id:'glemway',pens:4,mg_per_pen:2.4})).body,needles=(await call('vials','POST',OTHER)).body;
  const dose=await call('jabs','POST',{...JAB,medication_id:'glemway',dose:2.4,vial_id:carton.id,used_supply_ids:[needles.id]});assert.equal(dose.status,201,JSON.stringify(dose.body));
  const data=(await call('bootstrap')).body;
  assert.equal(otherSupplyFacts(data.vials.find(v=>v.id===needles.id),data,NOW).piecesLeft,99);assert.equal(vialFacts(data.vials.find(v=>v.id===carton.id),data,NOW).pensLeft,3);
  const uses=rows(DB.sqlite,'jab_supply_uses').length,jabs=rows(DB.sqlite,'jabs').length;
  const split=await call('jabs','POST',{...JAB,medication_id:'glemway',dose:1.7,vial_id:carton.id,used_supply_ids:[needles.id]});
  assert.deepEqual([split.status,split.body.code],[400,'supply_strength_mismatch']);
  assert.deepEqual([rows(DB.sqlite,'jab_supply_uses').length,rows(DB.sqlite,'jabs').length],[uses,jabs]);
});
