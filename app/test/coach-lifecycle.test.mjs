import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { populated0017, NOW, rows, snapshot, insert,currentRetention } from './coach-fixtures.mjs';
import { COACH_TABLE_POLICIES } from '../server/coach-lifecycle.js';
import { API_TABLE_POLICIES } from '../server/api-access-lifecycle.js';
import { OAUTH_GLOBAL_TABLES } from '../server/oauth-lifecycle.js';
import { GARMIN_TABLE_POLICIES } from '../server/garmin/data.js';
import { OWNED_TABLES, EXPORTED_TABLES, exportData } from '../server/export.js';
import { LOGIN_USER_TABLES, LOGIN_EMAIL_TABLES } from '../server/own-login.js';
import { deleteData } from '../server/delete-data.js';
import { released, brandComponents } from '../server/combination.js';
const sql=readFileSync(new URL('../migrations/0018_coach_access.sql',import.meta.url),'utf8');
function fixture(t){const DB=populated0017(t);DB.sqlite.exec(sql);DB.sqlite.exec(readFileSync(new URL('../migrations/0019_reminders.sql',import.meta.url),'utf8'));DB.sqlite.exec(readFileSync(new URL('../migrations/0020_account_email.sql',import.meta.url),'utf8'));currentRetention(DB);return DB;}
const remove=(DB,uid,account=true)=>deleteData({request:new Request('https://peakfade.test/api/delete-account',{method:'POST'}),db:DB,email:uid+'@example.test',body:{confirmation:'DELETE'},account,authenticatedUid:uid});
const download=(DB,uid,id='data.json')=>exportData({request:new Request('https://peakfade.test/api/export/'+id),db:DB,uid,id,now:()=>NOW});
function seed(db){
  insert(db,'users',{user_id:'c',email:'c@example.test'});
  for(const uid of ['a','b','c']){
    insert(db,'coach_owner_preferences',{user_id:uid,last_shared_name:'Shared '+uid});
    insert(db,'coach_subject_versions',{user_id:uid,revision:7});
  }
  for(const [owner,coach] of [['a','b'],['b','a'],['c','a'],['c','b']]){
    const id=owner+coach;
    insert(db,'coach_links',{id,owner_id:owner,coach_id:coach,shared_name:'Shared '+owner,private_label:'private-'+id,can_plan:1,picker_code:id+'12',actor_ref:id+'34',created_at:NOW});
    insert(db,'coach_link_preferences',{link_id:id,coach_rename:'rename-'+id});
    for(const state of ['pending','accepted','cancelled','declined','expired'])insert(db,'coach_invites',{
      id:id+state,create_digest:'PRIVATE-CREATE-DIGEST',owner_id:owner,invited_email:(coach+'@example.test').toUpperCase(),
      shared_name:'Shared '+owner,private_label:'private-'+id,can_plan:1,state,created_at:NOW-1000,expires_at:NOW+1000,
      closed_at:state==='pending'?null:NOW,accepted_by:state==='accepted'?coach:null,
      email_state:'unknown',attempt_count:2,last_attempt_at:NOW,
    });
    insert(db,'coach_invite_limits',{bucket:'pair',subject:id,inviter_id:owner,recipient_email:coach+'@example.test',count:2,expires_at:NOW+1000});
    for(const kind of ['plan','occurrence','custom_medication','site','effect'])insert(db,'coach_change_events',{
      user_id:owner,id:id+kind,request_id:'PRIVATE-REQUEST-'+id+kind,actor_id:coach,actor_kind:'coach',actor_email:coach+'@example.test',
      actor_label:'private-'+id,actor_ref:id+'34',link_ref:id,occurred_at:NOW,action:'edit',entity_kind:kind,entity_id:'entity',
      before_json:'{"name":"Old fact"}',after_json:'{"name":"New fact"}',request_digest:'PRIVATE-REQUEST-DIGEST',
    });
  }
  insert(db,'coach_invite_limits',{bucket:'recipient',subject:'a',recipient_email:'A@EXAMPLE.TEST',count:1,expires_at:NOW+1000});
  insert(db,'coach_invite_limits',{bucket:'global',subject:'untouched',count:1,expires_at:NOW+1000});
}
test('0018 preserves every populated 0017 value and schema object, adds only seven empty tables and indexes, and rolls back',t=>{
  const DB=populated0017(t),db=DB.sqlite,before=snapshot(db),schema=db.prepare('SELECT * FROM sqlite_master ORDER BY name').all();
  assert.ok(Object.values(before).every(value=>value.length),'Every pre-0018 table has data');
  db.exec('BEGIN');db.exec(sql);assert.throws(()=>db.exec("INSERT INTO coach_subject_versions VALUES('missing',0)"),/FOREIGN KEY/);db.exec('ROLLBACK');
  assert.deepEqual(snapshot(db),before);assert.deepEqual(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(),schema);
  db.exec('BEGIN');db.exec(sql);db.exec('COMMIT');
  for(const [name,data] of Object.entries(before))assert.deepEqual(rows(db,name),data,name);
  for(const object of schema)assert.deepEqual(db.prepare('SELECT * FROM sqlite_master WHERE name=?').get(object.name),object);
  const added=db.prepare('SELECT * FROM sqlite_master ORDER BY name').all().filter(o=>!schema.some(old=>old.name===o.name));
  assert.ok(added.every(o=>['table','index'].includes(o.type)));
  assert.deepEqual(added.filter(o=>o.type==='table').map(o=>o.name).sort(),Object.keys(COACH_TABLE_POLICIES).sort());
  for(const table of Object.keys(COACH_TABLE_POLICIES))assert.deepEqual(rows(db,table),[]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('0018 constraints reject direct violations beside valid lengths, states, references and reciprocal relationships',t=>{
  const DB=fixture(t),db=DB.sqlite;seed(db);
  const checks=[
    ['coach_owner_preferences','last_shared_name','', 'N'],['coach_owner_preferences','last_shared_name','x'.repeat(41),'x'.repeat(40)],
    ['coach_links','shared_name','', 'A'],['coach_links','private_label','x'.repeat(61),'x'.repeat(60)],
    ['coach_links','can_plan',2,0],['coach_links','version',0,2],['coach_links','picker_code','bad','GOOD'],['coach_links','actor_ref','bad','GOOD'],
    ['coach_invites','shared_name','', 'B'],['coach_invites','private_label','x'.repeat(61),'x'.repeat(60)],
    ['coach_invites','can_plan',-1,0],['coach_invites','version',0,2],['coach_invites','state','open','declined'],
    ['coach_invites','email_state','retry','unknown'],['coach_invites','attempt_count',-1,0],['coach_invites','expires_at',NOW-1000,NOW+2000],
    ['coach_link_preferences','coach_rename','', 'N'],['coach_link_preferences','coach_rename','x'.repeat(41),'x'.repeat(40)],
    ['coach_invite_limits','count',-1,0],['coach_subject_versions','revision',-1,0],
    ['coach_change_events','actor_kind','stranger','deleted_coach'],['coach_change_events','entity_kind','jab','site'],
    ['coach_change_events','before_json','bad','null'],['coach_change_events','after_json','bad','{"name":"valid"}'],
  ];
  for(const [table,column,bad,good] of checks){
    db.exec('SAVEPOINT neighbour');const q=db.prepare(`UPDATE ${table} SET ${column}=? WHERE rowid=(SELECT min(rowid) FROM ${table})`);
    assert.throws(()=>q.run(bad),/CHECK/,table+'.'+column);q.run(good);db.exec('ROLLBACK TO neighbour');db.exec('RELEASE neighbour');
  }
  for(const query of [
    "UPDATE coach_links SET coach_id=owner_id WHERE id='ab'",
    "UPDATE coach_links SET owner_id='missing' WHERE id='ab'",
    "UPDATE coach_links SET picker_code='ba12' WHERE id='ca'",
    "UPDATE coach_links SET actor_ref='ca34' WHERE id='cb'",
    "UPDATE coach_invites SET state='pending' WHERE id='abaccepted'",
    "UPDATE coach_invites SET accepted_by='missing' WHERE id='abaccepted'",
    "UPDATE coach_link_preferences SET link_id='missing' WHERE link_id='ab'",
    "UPDATE coach_invite_limits SET inviter_id='missing' WHERE subject='ab'",
    "UPDATE coach_subject_versions SET user_id='missing' WHERE user_id='a'",
    "UPDATE coach_change_events SET actor_id='missing' WHERE id='abplan'",
    "UPDATE coach_change_events SET request_id='PRIVATE-REQUEST-abplan' WHERE id='absite'",
  ])assert.throws(()=>db.exec(query),/CHECK|UNIQUE|FOREIGN KEY/,query);
  const link=rows(db,'coach_links')[0];assert.throws(()=>insert(db,'coach_links',{...link,id:'duplicate',picker_code:'NEW1',actor_ref:'NEW2'}),/UNIQUE/);
  const invite=rows(db,'coach_invites').find(r=>r.id==='abpending');assert.throws(()=>insert(db,'coach_invites',{...invite,id:'duplicate',invited_email:'b@example.test'}),/UNIQUE/);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
function coverage(db,policies=COACH_TABLE_POLICIES){
  // Garmin tables keep their own deletion policy (server/garmin/data.js); the outbox and stats tables have no user_id.
  // brand_components (0040) is global catalog data like substances and brands: no user_id, never deleted with an account.
  const expected=[...OWNED_TABLES,...LOGIN_USER_TABLES,...LOGIN_EMAIL_TABLES,'substances','brands','brand_components','retention_release',...Object.keys(policies),...Object.keys(API_TABLE_POLICIES),...OAUTH_GLOBAL_TABLES,...Object.keys(GARMIN_TABLE_POLICIES),'garmin_deregistrations','garmin_push_stats'];
  assert.equal(new Set(expected).size,expected.length);
  assert.deepEqual(Object.keys(snapshot(db)).filter(name=>name!=='sqlite_sequence').sort(),expected.sort());
  assert.deepEqual(policies,COACH_TABLE_POLICIES);
  for(const policy of Object.values(policies))assert.deepEqual(Object.keys(policy),['account','entries','export']);
}
test('schema coverage assigns all seven asymmetric policies and rejects missing or unclassified tables without user_id',t=>{
  const DB=fixture(t);coverage(DB.sqlite);
  for(const name of Object.keys(COACH_TABLE_POLICIES))assert.throws(()=>coverage(DB.sqlite,Object.fromEntries(Object.entries(COACH_TABLE_POLICIES).filter(([key])=>key!==name))));
  DB.sqlite.exec('CREATE TABLE future_relation(owner_id TEXT,coach_id TEXT)');assert.throws(()=>coverage(DB.sqlite));
});
for(const uid of ['a','b'])test(`${uid}: account deletion removes both directions and email receipts, counts every delete, scrubs only actor identity and preserves other facts`,async t=>{
  const DB=fixture(t),db=DB.sqlite;seed(db);const before=snapshot(db),result=await remove(DB,uid),after=snapshot(db);
  for(const [table,count] of Object.entries(result.counts)){
    if(['api_changes','api_subject_state'].includes(table)){
      assert.equal(count,before[table].filter(row=>row.user_id===uid).length);assert.ok(after[table].every(row=>row.user_id!==uid));
    }else assert.equal(count,before[table].length-after[table].length,table);
  }
  assert.ok(after.api_changes.every(row=>row.visibility==='owner'&&row.data_json===null),'Surviving owners get only value-free export invalidations');
  const retained=before.coach_change_events.filter(e=>e.user_id!==uid),scrubbed=retained.filter(e=>e.actor_id===uid);
  assert.equal(result.scrubbed.coach_change_events,scrubbed.length);assert.ok(scrubbed.length);
  assert.deepEqual(after.coach_change_events,retained.map(e=>e.actor_id===uid?{...e,actor_id:null,actor_kind:'deleted_coach',actor_email:null,actor_label:null,link_ref:null}:e));
  assert.ok(after.coach_links.every(l=>l.owner_id!==uid&&l.coach_id!==uid));
  assert.ok(after.coach_invites.every(i=>i.owner_id!==uid&&i.invited_email.toLowerCase()!==uid+'@example.test'&&i.accepted_by!==uid));
  assert.ok(after.coach_invite_limits.every(i=>i.inviter_id!==uid&&i.recipient_email?.toLowerCase()!==uid+'@example.test'));
  for(const table of [...OWNED_TABLES,...LOGIN_USER_TABLES])assert.deepEqual(after[table],before[table].filter(r=>r.user_id!==uid),table);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  const other=uid==='a'?'b':'a',exported=await (await download(DB,other)).json();
  assert.ok(exported.coaching.changes.every(e=>e.actor_kind!=='deleted_coach'||e.attribution.startsWith('Deleted coach ')));
  assert.doesNotMatch(JSON.stringify(exported.coaching.changes),new RegExp(uid+'@example.test'));
  const again=await remove(DB,uid);assert.ok(Object.values(again.counts).every(n=>n===0));assert.deepEqual(snapshot(db),after);
  insert(db,'users',{user_id:uid+'-new',email:uid+'@example.test'});
  assert.equal(rows(db,'coach_links').filter(l=>l.coach_id===uid+'-new'||l.owner_id===uid+'-new').length,0);
  const fresh=snapshot(db);await remove(DB,uid);assert.deepEqual(snapshot(db),fresh,'Stale authenticated uid cannot erase a recreated account');
});
test('Delete all entries erases every owned change kind, keeps relationships and custom medicines, and increments revision in the same batch',async t=>{
  const DB=fixture(t),db=DB.sqlite;seed(db);const before=snapshot(db);const result=await remove(DB,'a',false),after=snapshot(db);
  for(const [table,count] of Object.entries(result.counts))assert.equal(count,before[table].length-after[table].length,table);
  assert.equal(result.counts.coach_change_events,5);assert.equal(result.updated.coach_subject_versions,1);
  assert.equal(after.coach_subject_versions.find(r=>r.user_id==='a').revision,8);
  for(const table of ['coach_links','coach_link_preferences','coach_invites','coach_owner_preferences','coach_invite_limits','custom_medications','support_messages'])assert.deepEqual(after[table],before[table],table);
  assert.deepEqual(after.coach_change_events,before.coach_change_events.filter(e=>e.user_id!=='a'));
  db.exec("DELETE FROM coach_subject_versions WHERE user_id='a'");await remove(DB,'a',false);
  assert.equal(rows(db,'coach_subject_versions').find(r=>r.user_id==='a').revision,1,'Lazy revision starts from zero');
});
for(const account of [false,true])test(`${account?'account':'entries'} late failure rolls back relationships, scrubbing, revisions and ordinary rows`,async t=>{
  const DB=fixture(t),db=DB.sqlite;seed(db);const before=snapshot(db);
  db.exec(`CREATE TRIGGER fail_late BEFORE DELETE ON ${account?'users':'weights'} BEGIN SELECT RAISE(ABORT,'synthetic late failure'); END`);
  await assert.rejects(remove(DB,'a',account),/synthetic late failure/);assert.deepEqual(snapshot(db),before);
  db.exec('DROP TRIGGER fail_late');await remove(DB,'a',account);assert.notDeepEqual(snapshot(db),before);
});
test('v3 export preserves v2 health fields and applies exact asymmetric allowlists in one snapshot',async t=>{
  const DB=fixture(t),db=DB.sqlite;seed(db);const before=snapshot(db);let batches=0;const batch=DB.batch;DB.batch=items=>{batches++;return batch(items);};
  const exported=await (await download(DB,'a')).json();assert.equal(batches,1);assert.equal(exported.format_version,10);
  for(const table of EXPORTED_TABLES)assert.deepEqual(exported.tables[table],JSON.parse(JSON.stringify(db.prepare(`SELECT ${table==='users'?'user_id,email,created_at':['jabs','plans','plan_steps','planned_jabs'].includes(table)?"*,'mg' AS dose_unit":table==='vials'?"*,CASE WHEN type<>'Other' THEN 'mg' END AS dose_unit":'*'} FROM ${table} WHERE user_id=?`).all('a'))),table);
  // The catalog is every substance and brand row, but for the combination rows of 0040 while their switch is off (combination.js).
  // dose-enable-1: the switch is on, so it is every row, with 0040's brand_components (format 10).
  const brands=before.brands.filter(row=>released(row.id));
  assert.deepEqual(Object.keys(exported.tables),[...EXPORTED_TABLES,'coach_notes','account_consent']);assert.deepEqual(exported.catalog,{substances:before.substances.filter(row=>released(row.id)),brands,brand_components:brandComponents(brands)});
  const c=exported.coaching;assert.deepEqual(Object.keys(c),['outgoing_invites','active_coaches','following','last_shared_name','changes']);
  assert.equal(c.outgoing_invites.length,5);assert.equal(c.active_coaches.length,1);assert.equal(c.following.length,2);assert.equal(c.changes.length,5);
  const keys=(list,expected)=>list.forEach(row=>assert.deepEqual(Object.keys(row).sort(),expected.split(' ').sort()));
  keys(c.outgoing_invites,'id coach_email shared_name private_label can_plan state created_at expires_at closed_at');
  keys(c.active_coaches,'id coach_email shared_name private_label can_plan actor_ref created_at');
  keys(c.following,'id shared_name coach_rename picker_code can_plan created_at');
  keys(c.changes,'id actor_kind actor_email actor_label actor_ref occurred_at action entity_kind entity_id before_json after_json attribution purged');
  assert.equal(c.last_shared_name,'Shared a');assert.equal(c.following.find(l=>l.id==='ca').coach_rename,'rename-ca');
  assert.doesNotMatch(JSON.stringify(c),/c@example.test|private-ca|rename-ab|PRIVATE-|token_hash|attempt_count|email_state|revision|owner_id|coach_id|actor_id|link_ref/);
  assert.deepEqual(snapshot(db),before);
  const beforeCSV=[];
  for(const id of ['jabs.csv','weights.csv','side-effects.csv','feelings.csv','supplies.csv','appetite.csv'])beforeCSV.push([id,await (await download(DB,'a',id)).text()]);
  db.exec("UPDATE coach_links SET shared_name='Different'; UPDATE coach_change_events SET actor_label='Different'");
  for(const [id,content] of beforeCSV)assert.equal(await (await download(DB,'a',id)).text(),content,id);
});
