import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { OWNED_TABLES } from '../server/export.js';
import { LOGIN_USER_TABLES, LOGIN_EMAIL_TABLES } from '../server/own-login.js';
import { COACH_TABLE_POLICIES } from '../server/coach-lifecycle.js';
import { API_TABLE_POLICIES } from '../server/api-access-lifecycle.js';
import { ACCOUNT_DELETE_TABLES, ENTRY_DELETE_TABLES, ENTRY_KEEP_TABLES, DELETE_ORDER } from '../server/delete-data.js';
import { runInactiveAccounts } from '../server/inactive-accounts.js';
import { GARMIN_TABLE_POLICIES } from '../server/garmin/data.js';
import { INTERVALS_TABLE_POLICIES } from '../server/intervals/data.js';
import { subrequestBudget } from '../server/reminders.js';

const NOW=Date.parse('2030-03-14T12:00:00Z');
// sqlite_sequence is SQLite's monotonic ledger allocator, not an account row.
const tables=db=>db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name<>'sqlite_sequence' ORDER BY name").all().map(r=>r.name);
const snapshot=db=>Object.fromEntries(tables(db).map(name=>[name,db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all().map(r=>({...r}))]));
function coverage(db,{owned=OWNED_TABLES,account=ACCOUNT_DELETE_TABLES,entries=ENTRY_DELETE_TABLES,keep=ENTRY_KEEP_TABLES,order=DELETE_ORDER}={}) {
  // Garmin and Intervals.icu tables have their own deletion policies (server/garmin/data.js,
  // server/intervals/data.js), outside OWNED_TABLES.
  const actual=tables(db).filter(name=>!Object.hasOwn(COACH_TABLE_POLICIES,name)&&!Object.hasOwn(API_TABLE_POLICIES,name)&&!Object.hasOwn(GARMIN_TABLE_POLICIES,name)&&!Object.hasOwn(INTERVALS_TABLE_POLICIES,name)&&db.prepare(`PRAGMA table_info(${name})`).all().some(c=>c.name==='user_id'));
  const sorted=values=>[...values].sort();
  for(const list of [[...owned,...LOGIN_USER_TABLES],account,order,[...entries,...keep]]){assert.equal(new Set(list).size,list.length);assert.deepEqual(sorted(list),actual);}
  assert.deepEqual(keep,['users','settings','pk_overrides','custom_medications','sites','phase_text_overrides','effect_types','support_messages','metric_sources','metric_preferences','login_sessions','account_consent']);
  assert.deepEqual(tables(db).filter(name=>db.prepare(`PRAGMA table_info(${name})`).all().some(c=>c.name==='email')&&!actual.includes(name)).sort(),[...LOGIN_EMAIL_TABLES].sort());
  assert.deepEqual(account.filter(name=>!keep.includes(name)),entries);
}
function harness(t) {
  const DB=database();t.after(()=>DB.close());
  const apps=Object.fromEntries(['a','b','new'].map(who=>[who,createApp({authenticate:async()=>({email:`${who}@example.test`,verified:true}),now:()=>NOW})]));
  async function call(who,path,method='POST',body={confirmation:'DELETE'},headers={}) {
    const response=await apps[who].fetch(new Request(`https://peakfade.test/api/${path}`,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},...(['GET','HEAD'].includes(method)||body===undefined?{}:{body:JSON.stringify(body)})}),{DB});
    return {response,status:response.status,data:await response.json()};
  }
  return {DB,call};
}
async function populate(h) {
  for(const who of ['a','b']){
    assert.equal((await h.call(who,'bootstrap','GET')).status,200);
    const uid=h.DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(`${who}@example.test`).user_id;
    const insert=(table,values)=>h.DB.sqlite.prepare(`INSERT INTO ${table}(${Object.keys(values).join(',')}) VALUES(${Object.keys(values).map(()=>'?').join(',')})`).run(...Object.values(values));
    h.DB.sqlite.prepare("UPDATE settings SET timezone='Europe/Copenhagen',theme='dark',height_cm=175,goal_weight_kg=75,setup_completed_at='2030-03-01' WHERE user_id=?").run(uid);
    insert('custom_medications',{user_id:uid,id:'custom',name:'Custom injection',half_life:30,tmax:3,bioavailability:0.7});
    insert('custom_medications',{user_id:uid,id:'oral',name:'Usage only oral',route:'By mouth'});
    insert('pk_overrides',{user_id:uid,substance_id:'semaglutide',half_life:160,tmax:40,bioavailability:0.88});
    insert('sites',{user_id:uid,id:'archived',name:'Archived site',position:99,active:0});
    for(const [id,type,brand,custom]of [['pen','Pen','ozempic',null],['vial','Vial',null,'custom'],['pack','Pack','rybelsus',null],['oral-pack','Pack',null,'oral']]){
      insert('vials',{user_id:uid,id,type,name:'Saved supply',brand_id:brand,custom_id:custom,total_mg:20,total_ml:type==='Pack'?null:2,tablets_per_pack:type==='Pack'?10:null,mg_per_tablet:type==='Pack'?2:null,active:0});
      insert('jabs',{user_id:uid,id,occurred_at:'2030-03-13T09:00:00Z',substance_id:brand?(type==='Pack'?'semaglutide-oral':'semaglutide'):null,brand_id:brand,custom_id:custom,dose:1,site_id:type==='Pack'?null:'archived',vial_id:id,notes:'Saved dose'});
    }
    for(const [id,custom,brand,replaces]of [['plan',null,'ozempic',null],['revision',null,'ozempic','plan'],['custom-plan','custom',null,null],['oral-plan','oral',null,null]]){
      insert('plans',{user_id:uid,id,substance_id:brand?'semaglutide':null,brand_id:brand,custom_id:custom,rule:'interval',interval_days:7,local_time:'10:00',timezone:'UTC',start_date:'2030-03-01',dose:1,replaces_id:replaces,active:id==='plan'?0:1});
      insert('plan_jab_details',{user_id:uid,plan_id:id,site_id:custom==='oral'?null:'archived',notes:'Saved plan note'});
    }
    insert('plan_steps',{user_id:uid,plan_id:'plan',from_date:'2030-03-08',dose:2});
    insert('plan_weekdays',{user_id:uid,plan_id:'plan',weekday:3,local_time:'10:00'});
    insert('plan_dates',{user_id:uid,plan_id:'plan',local_date:'2030-03-13'});
    insert('occurrence_overrides',{user_id:uid,plan_id:'plan',original_date:'2030-03-13',status:'done',logged_jab_id:'pen'});
    insert('occurrence_overrides',{user_id:uid,plan_id:'revision',original_date:'2030-03-20',status:'skipped'});
    insert('kept_doses',{user_id:uid,jab_id:'pen',jab_at:'2030-03-13T09:00:00Z',plan_id:'revision',original_date:'2030-03-15',expires_at:Date.parse('2030-03-22T10:00:00Z')});
    insert('planned_jabs',{user_id:uid,id:'legacy',plan_id:'plan',original_at:'2030-03-13T09:00:00Z',scheduled_at:'2030-03-13T09:00:00Z',custom_id:'custom',dose:1,status:'done',logged_jab_id:'vial'});
    insert('phase_text_overrides',{user_id:uid,substance_key:'custom',phase:'Low',now_text:'Saved Now',watch_text:'Saved Watch',tip_text:'Saved Tip'});
    insert('effect_types',{user_id:uid,id:'custom-effect',name:'Saved effect',active:0,builtin:0});
    insert('side_effects',{user_id:uid,id:'effect',occurred_at:'2030-03-13T10:00:00Z',type:'Saved effect',severity:1,effect_id:'custom-effect'});
    insert('feelings',{user_id:uid,local_date:'2030-03-13',feeling:'OK',timezone:'UTC',updated_at:'2030-03-13T10:00:00Z'});
    insert('daily_appetite',{user_id:uid,local_date:'2030-03-13',hunger:'strong',cravings:'none',timezone:'UTC',updated_at:'2030-03-13T10:00:00Z'});
    insert('weights',{user_id:uid,id:'weight',occurred_at:'2030-03-13T10:00:00Z',kg:85});
  }
  assert.deepEqual(h.DB.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
}
test('deletion inventory covers every user_id table in SQLite metadata, with explicit entries retention',t=>{
  const {DB}=harness(t);coverage(DB.sqlite);
  assert.throws(()=>coverage(DB.sqlite,{entries:ENTRY_DELETE_TABLES.filter(t=>t!=='planned_jabs')}));
  assert.throws(()=>coverage(DB.sqlite,{entries:ENTRY_DELETE_TABLES.filter(t=>t!=='daily_appetite')}));
  assert.throws(()=>coverage(DB.sqlite,{account:ACCOUNT_DELETE_TABLES.filter(t=>t!=='users')}));
  for(const table of ['phase_text_overrides','effect_types','support_messages'])assert.throws(()=>coverage(DB.sqlite,{entries:[...ENTRY_DELETE_TABLES,table],keep:ENTRY_KEEP_TABLES.filter(t=>t!==table)}),'Retained setup and correspondence cannot move into entry deletion');
  DB.sqlite.exec('CREATE TABLE future_global(id TEXT)');coverage(DB.sqlite);
  DB.sqlite.exec('CREATE TABLE future_owned(user_id TEXT, detail TEXT)');assert.throws(()=>coverage(DB.sqlite));
  assert.throws(()=>coverage(DB.sqlite,{owned:[...OWNED_TABLES,'future_owned']}),'Adding export alone is insufficient');
});
for(const account of [false,true])test(`${account?'account':'entries'} deletion returns exact per-table counts and preserves every other-user/global byte`,async t=>{
  const h=harness(t);await populate(h);const db=h.DB.sqlite,before=snapshot(db),schema=db.prepare('SELECT * FROM sqlite_master ORDER BY name').all();
  const uid=before.users.find(u=>u.email==='a@example.test').user_id,removed=account?ACCOUNT_DELETE_TABLES:ENTRY_DELETE_TABLES;
  let batches=0,statements=0;const batch=h.DB.batch;h.DB.batch=async items=>{batches++;statements=items.length;return batch(items);};
  const r=await h.call('a',account?'delete-account':'delete-entries');assert.equal(r.status,200);assert.equal(r.data.deleted,account?'account':'entries');
  assert.equal(batches,1);assert.equal(statements,removed.length+(account?LOGIN_EMAIL_TABLES.length+28:9));assert.equal(r.response.headers.get('Cache-Control'),'no-store');
  assert.equal(statements,account?77:43);assert.equal(r.data.counts.kept_doses,1);
  assert.deepEqual(r.data.counts,Object.fromEntries([...removed,...(account?[...LOGIN_EMAIL_TABLES,...Object.keys(COACH_TABLE_POLICIES),...Object.keys(API_TABLE_POLICIES)]:['coach_change_events','api_write_context','api_health_audit'])].map(table=>[table,before[table].filter(row=>row.user_id===uid).length])));
  const after=snapshot(db);for(const [table,rows]of Object.entries(before))if(!['coach_subject_versions','api_changes','api_subject_state'].includes(table))assert.deepEqual(after[table],removed.includes(table)?rows.filter(row=>row.user_id!==uid):rows,table);
  for(const table of ['api_changes','api_subject_state'])assert.deepEqual(after[table].filter(row=>row.user_id!==uid),before[table].filter(row=>row.user_id!==uid));
  if(account){assert.ok(after.api_changes.every(row=>row.user_id!==uid));assert.ok(after.api_subject_state.every(row=>row.user_id!==uid));}
  else {const reset=after.api_changes.filter(row=>row.user_id===uid);assert.equal(reset.length,1);assert.equal(reset[0].action,'reset');assert.equal(reset[0].data_json,null);assert.equal(after.api_subject_state.find(row=>row.user_id===uid).revision,1);}
  assert.deepEqual(after.coach_subject_versions,account?[]:[{user_id:uid,revision:1}]);
  for(const table of ['phase_text_overrides','effect_types']){
    if(account){assert.ok(r.data.counts[table]>0);assert.deepEqual(after[table].filter(row=>row.user_id===uid),[]);}
    else{assert.equal(Object.hasOwn(r.data.counts,table),false);assert.deepEqual(after[table],before[table],table+' retained in full');}
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);assert.deepEqual(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(),schema);
  const again=await h.call('a',account?'delete-account':'delete-entries');assert.equal(again.status,200);assert.ok(Object.values(again.data.counts).every(n=>n===0));
  const repeated=snapshot(db),withoutFeed=value=>Object.fromEntries(Object.entries(value).filter(([key])=>!['api_changes','api_subject_state'].includes(key)));
  assert.deepEqual(withoutFeed(repeated),withoutFeed({...after,coach_subject_versions:account?[]:[{user_id:uid,revision:2}]}),'No provisioning or reseeding; repeated entry deletion advances revision');
  if(!account){assert.equal(repeated.api_changes.length,1);assert.ok(repeated.api_changes[0].seq>after.api_changes[0].seq);assert.equal(repeated.api_changes[0].data_json,null);assert.equal(repeated.api_subject_state[0].revision,2);assert.notEqual(repeated.api_subject_state[0].epoch,after.api_subject_state[0].epoch);}
  const boot=await h.call('a','bootstrap','GET');assert.equal(boot.status,200);
  for(const key of ['jabs','plans','occurrence_overrides','weights','side_effects','check_ins','vials'])assert.deepEqual(boot.data[key],[],key);
  if(account){assert.deepEqual(boot.data.phase_text_overrides,[]);assert.ok(boot.data.effect_types.every(e=>e.builtin));}
  else{
    assert.deepEqual(boot.data.phase_text_overrides,before.phase_text_overrides.filter(row=>row.user_id===uid));
    const refreshed=snapshot(db);for(const table of ['phase_text_overrides','effect_types'])assert.deepEqual(refreshed[table],before[table],table+' survives normal bootstrap');
  }
  if(account){assert.equal(boot.data.settings.setup_completed_at,null);assert.equal(boot.data.settings.height_cm,null);assert.ok(boot.data.substances.every(s=>!s.custom&&!s.overridden));assert.notEqual(db.prepare("SELECT user_id FROM users WHERE email='a@example.test'").get().user_id,uid);}
  else{assert.equal(boot.data.settings.setup_completed_at,'2030-03-01');assert.equal(boot.data.settings.height_cm,175);assert.ok(boot.data.sites.some(s=>s.id==='archived'));assert.ok(boot.data.substances.some(s=>s.custom));assert.ok(boot.data.substances.some(s=>s.overridden));}
});
for(const route of ['delete-entries','delete-account'])test(`${route} rejects methods, malformed confirmation, body ownership and cross-origin writes without changing rows`,async t=>{
  const h=harness(t);await populate(h);const before=snapshot(h.DB.sqlite);
  for(const method of ['GET','PUT','DELETE','PATCH'])assert.equal((await h.call('a',route,method)).status,405);
  for(const body of [{},{confirmation:'delete'},{confirmation:' DELETE'},{confirmation:'DELETE '},{confirmation:123},null,[],{confirmation:'DELETE',user_id:'b'},{confirmation:'DELETE',email:'b@example.test'}])assert.equal((await h.call('a',route,'POST',body)).status,400);
  assert.equal((await h.call('a',route,'POST',{confirmation:'DELETE'},{Origin:'https://other.test'})).status,403);
  assert.equal((await h.call('a',route,'POST',{confirmation:'DELETE'},{'Sec-Fetch-Site':'cross-site'})).status,403);
  assert.equal((await h.call('a',route+'/b')).status,404);assert.deepEqual(snapshot(h.DB.sqlite),before);
  assert.equal((await h.call('new',route,'POST',{})).status,route==='delete-entries'?403:400);assert.deepEqual(snapshot(h.DB.sqlite),before);
  assert.equal((await h.call('new',route)).status,route==='delete-entries'?403:200);assert.deepEqual(snapshot(h.DB.sqlite),before);
});
for(const route of ['delete-entries','delete-account'])test(`${route} rolls back earlier deletes when a late trigger aborts`,async t=>{
  const h=harness(t);await populate(h);const db=h.DB.sqlite,before=snapshot(db);
  db.exec("CREATE TRIGGER synthetic_delete_failure BEFORE DELETE ON weights BEGIN SELECT RAISE(ABORT,'Synthetic late failure'); END");
  assert.equal((await h.call('a',route)).status,500);assert.deepEqual(snapshot(db),before);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  db.exec('DROP TRIGGER synthetic_delete_failure');assert.equal((await h.call('a',route)).status,200);
});
test('missing identity is rejected before deletion or account provisioning',async t=>{
  const h=harness(t);await populate(h);const before=snapshot(h.DB.sqlite),app=createApp({authenticate:async()=>null});
  for(const route of ['delete-entries','delete-account']){
    const response=await app.fetch(new Request('https://peakfade.test/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:'{"confirmation":"DELETE"}'}),{DB:h.DB});
    assert.equal(response.status,401);
  }
  assert.deepEqual(snapshot(h.DB.sqlite),before);
});
test('automatic deletion uses the complete Delete account inventory, preserves other accounts and rolls back on a late failure',async t=>{
  const h=harness(t);await populate(h);const db=h.DB.sqlite,uid=db.prepare("SELECT user_id FROM users WHERE email='a@example.test'").get().user_id;
  db.prepare('UPDATE retention_release SET activated_at=?').run(Date.parse('2026-11-16T00:00Z'));
  db.prepare('UPDATE users SET last_active_at=?,inactive_after=?,retention_check_at=? WHERE user_id=?').run(Date.parse('2026-11-16T00:00Z'),NOW,NOW,uid);
  db.prepare('INSERT INTO account_retention(user_id,cycle_id,deletion_at,stage) VALUES(?,?,?,0)').run(uid,'complete',NOW);
  db.prepare("INSERT INTO account_retention_mail(user_id,stage,recipient,state,attempts) VALUES(?,7,'primary','sent',1)").run(uid);
  db.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run('synthetic',uid,NOW+1000);
  db.prepare('INSERT INTO account_backup_emails(user_id,email,confirmed_at) VALUES(?,?,?)').run(uid,'backup@example.test',NOW-1000);
  db.prepare('INSERT INTO account_email_undo(token_hash,user_id,old_email,new_email,created_at,expires_at) VALUES(?,?,?,?,?,?)').run('undo',uid,'old@example.test','a@example.test',NOW-1000,NOW+1000);
  db.prepare('INSERT INTO login_codes(email,code_id,code_hash,expires_at) VALUES(?,?,?,?)').run('backup@example.test','code','digest',NOW+1000);
  db.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('link',uid,db.prepare("SELECT user_id FROM users WHERE email='b@example.test'").get().user_id,'Alex','AA11','BB22',NOW);
  const before=snapshot(db);
  db.exec("CREATE TRIGGER synthetic_auto_failure BEFORE DELETE ON weights BEGIN SELECT RAISE(ABORT,'Synthetic late failure'); END");
  const run=()=>runInactiveAccounts({DB:h.DB},{budget:subrequestBudget(h.DB,()=>assert.fail('No mail after deletion'),45),now:()=>NOW,log:()=>{}});
  assert.equal((await run()).errors,1);assert.deepEqual(snapshot(db),before);
  db.exec('DROP TRIGGER synthetic_auto_failure');assert.equal((await run()).deleted,1);
  for(const table of ACCOUNT_DELETE_TABLES)assert.equal(db.prepare(`SELECT count(*) n FROM ${table} WHERE user_id=?`).get(uid).n,0,table);
  assert.equal(db.prepare("SELECT count(*) n FROM login_codes WHERE email='backup@example.test'").get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM coach_links WHERE owner_id=? OR coach_id=?').get(uid,uid).n,0);
  for(const table of ACCOUNT_DELETE_TABLES)assert.deepEqual(snapshot(db)[table],before[table].filter(row=>row.user_id!==uid),table+' retains every other account');
  for(const table of ['substances','brands'])assert.deepEqual(snapshot(db)[table],before[table]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
// dose-export-1 (Glemway/CagriSema step 9, PLAN CP10), with the switch on: deleting entries removes a person's CagriSema
// and Glemway doses, plans and supplies like any other, and their downloads then lose the combination columns. The global
// composition (brand_components) and every other account stay byte for byte; deleting the account changes neither either.
test('dose-export-1: deletion removes combination records; brand_components and other accounts stay, and downloads follow',async t=>{
  const DB=database();t.after(()=>DB.close());
  const app=who=>createApp({authenticate:async()=>({email:`${who}@example.test`,verified:true}),now:()=>NOW,combinationEnabled:true});
  // dose-enable-1: as the app calls (session.js), with its capability header.
  const call=async(who,path,method='GET',body)=>{const r=await app(who).fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),'X-Peakfade-Capabilities':'combination-1'},...(body?{body:JSON.stringify(body)}:{})}),{DB});return {status:r.status,text:await r.text()};};
  for(const who of ['a','b']){
    assert.equal((await call(who,'bootstrap')).status,200);
    const uid=DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(`${who}@example.test`).user_id;
    DB.sqlite.prepare("INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose) VALUES(?,'g1','2030-03-10T09:00:00Z','semaglutide','glemway',1.7)").run(uid);
    DB.sqlite.prepare("INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES(?,'plan','semaglutide','glemway','interval',7,'10:00','UTC','2030-03-17',1.7)").run(uid);
    // dose-pens-1: since 0041 a Glemway supply states its pens (one pen of 1.7 mg/1.7 mg, 0.75 mL).
    DB.sqlite.prepare("INSERT INTO vials(user_id,id,type,name,brand_id,total_mg,total_ml,pens,mg_per_pen,active) VALUES(?,'pen','Pen','Glemway pen','glemway',1.7,0.75,1,1.7,1)").run(uid);
  }
  const composition=()=>DB.sqlite.prepare('SELECT * FROM brand_components ORDER BY brand_id,position').all().map(row=>({...row}));
  const before={composition:composition(),b:{csv:(await call('b','export/jabs.csv')).text,data:(await call('b','export/data.json')).text}};
  assert.match(before.b.csv,/"dose_basis","components"/);
  assert.equal((await call('a','delete-entries','POST',{confirmation:'DELETE'})).status,200);
  const uid=DB.sqlite.prepare("SELECT user_id FROM users WHERE email='a@example.test'").get().user_id;
  for(const table of ['jabs','plans','vials'])assert.equal(DB.sqlite.prepare(`SELECT count(*) n FROM ${table} WHERE user_id=?`).get(uid).n,0,table);
  assert.deepEqual(composition(),before.composition);
  // The person's downloads now have no combination record: the CSV loses the columns; data.json keeps format 10 (switch on).
  const csv=(await call('a','export/jabs.csv')).text;assert.doesNotMatch(csv,/dose_basis/);
  const data=JSON.parse((await call('a','export/data.json')).text);assert.equal(data.format_version,10);assert.deepEqual(data.catalog.brand_components,before.composition);
  assert.equal((await call('b','export/jabs.csv')).text,before.b.csv);assert.equal((await call('b','export/data.json')).text,before.b.data,'the other account is untouched');
  assert.equal((await call('a','delete-account','POST',{confirmation:'DELETE'})).status,200);assert.deepEqual(composition(),before.composition);
  assert.equal((await call('b','export/jabs.csv')).text,before.b.csv);
});
test('wrong deletion order fails with the existing supply, site and occurrence guards',async t=>{
  const h=harness(t);await populate(h);const db=h.DB.sqlite,before=snapshot(db);
  assert.throws(()=>db.exec('DELETE FROM vials'),/used in history/);
  assert.throws(()=>db.exec('DELETE FROM sites'),/FOREIGN KEY/);
  assert.throws(()=>db.exec("UPDATE occurrence_overrides SET status='planned',logged_jab_id=NULL WHERE status='done'"),/already linked/);
  assert.deepEqual(snapshot(db),before);assert.equal((await h.call('a','delete-account')).status,200);
});
