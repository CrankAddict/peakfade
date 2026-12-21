import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { database } from './d1.mjs';
import { fixture,NOW } from './api-read-fixtures.mjs';
import { writeFixture,WRITE_CASES,dose,planned,checkIn } from './api-write-fixtures.mjs';
import { historyQuery,historyProjection } from '../server/change-history.js';
import { createApp } from '../server/worker.js';
import { cleanupFeed } from '../server/api-feed.js';
const prefix='/v1/subjects/self/';
const intent=(at=NOW)=>new Date(at).toISOString()+':'+crypto.randomUUID();
const weight={date:'2026-11-16',kg:81.4,notes:'PRIVATE_NOTE'};
async function save(f,key,path,body,{method='POST',id= intent(f.now()),version}={}){
  return f.call(prefix+path,key,{method,headers:{'Content-Type':'application/json','Idempotency-Key':id,...(version?{'If-Match':version}:{})},body:JSON.stringify(body??{})});
}
test('C creates through shared validators, atomically audits, replays value-free and counts each request',async t=>{
  const f=fixture(t),k=await f.key('owner',{can_read:false,can_write:true}),id=intent();
  const a=await save(f,k.key,'records/weights',weight,{id});assert.equal(a.status,200,JSON.stringify(a.body)+' '+f.db.lastError);
  assert.equal(a.body.entities[0].kind,'weights');assert.ok(a.body.expected_version);assert.doesNotMatch(JSON.stringify(a.body),/81\.4|PRIVATE_NOTE/);
  const b=await save(f,k.key,'records/weights',weight,{id});assert.equal(b.status,200);assert.equal(b.body.replayed,true);assert.deepEqual(b.body.entities,a.body.entities);assert.equal(b.body.usage.used,a.body.usage.used+1);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM weights').get().n,1);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_health_audit').get().n,1);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_write_context').get().n,0);
  const c=await save(f,k.key,'records/weights',{...weight,kg:82},{id});assert.equal(c.status,409);
});
test('C batch creation is atomic; update and deletion require fresh versions',async t=>{
  const f=fixture(t),k=await f.key('owner',{can_write:true,can_delete:true});
  const bad=await save(f,k.key,'records/weights',{records:[weight,{...weight,kg:1}]});assert.equal(bad.status,422,JSON.stringify(bad.body));
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM weights').get().n,0);
  const good=await save(f,k.key,'records/weights',{records:[weight,{...weight,kg:82}]});assert.equal(good.status,200,JSON.stringify(good.body)+' '+f.db.lastError);
  const id=good.body.entities[0].id;
  assert.equal((await save(f,k.key,'records/weights/'+id,{...weight,kg:83},{method:'PUT'})).status,428);
  const edit=await save(f,k.key,'records/weights/'+id,{...weight,kg:83},{method:'PUT',version:good.body.expected_version});assert.equal(edit.status,200,JSON.stringify(edit.body));
  assert.equal((await save(f,k.key,'records/weights/'+id,{}, {method:'DELETE',version:good.body.expected_version})).status,409);
  const removed=await save(f,k.key,'records/weights/'+id,{}, {method:'DELETE',version:edit.body.expected_version});assert.equal(removed.status,200,JSON.stringify(removed.body));
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM weights').get().n,1);
});
for(const row of WRITE_CASES)for(let bits=0;bits<8;bits++)test(`C permissions ${bits.toString(2).padStart(3,'0')} ${row.name}`,async t=>{
  const f=writeFixture(t);row.setup?.(f);const k=await f.key('owner',{can_read:true,can_write:!!(bits&2),can_delete:!!(bits&1)});
  f.db.sqlite.prepare('UPDATE api_grants SET can_read=? WHERE id=?').run(+(!!(bits&4)),k.id);
  const token=await f.version(k.key),result=await f.save(k.key,row.path,row.body,{method:row.method??'POST',token});
  const accepted=!!(bits&(row.bit==='write'?2:1));assert.equal(result.status,accepted?200:403,JSON.stringify(result.body)+' '+f.db.lastError);
  assert.doesNotMatch(JSON.stringify(result.body),/PRIVATE_|OLD_DOSE|OLD_WEIGHT|OLD_TEXT/);
  if(accepted)assert.ok(result.body.change_ids.length,row.name+' must audit the change');
  else assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_health_audit').get().n,0);
});
test('C rejects old/future keys, audit failure rolls back every business and receipt row',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true});
  for(const at of [NOW-86400000,NOW+300001])assert.equal((await f.save(k.key,'records/weights',weight,{id:intent(at)})).status,409);
  f.db.sqlite.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON api_health_audit BEGIN SELECT RAISE(ABORT,'audit unavailable'); END");
  const before=f.db.sqlite.prepare('SELECT count(*) n FROM weights').get().n;
  const r=await f.save(k.key,'records/weights',weight);assert.equal(r.status,503);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM weights').get().n,before);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_write_receipts').get().n,0);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_write_context').get().n,0);
});
test('C concurrent identical requests commit once; concurrent taken/skip/link has one winner',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true}),id=intent(),body={...weight,notes:'CONCURRENT'};
  const copies=await Promise.all([f.save(k.key,'records/weights',body,{id}),f.save(k.key,'records/weights',body,{id})]);
  assert.deepEqual(copies.map(r=>r.status),[200,200]);assert.equal(copies.filter(r=>r.body.replayed).length,1);
  const token=await f.version(k.key),path='waiting-doses/plan:2026-11-16/answer';
  const race=await Promise.all([{answer:'taken',site_id:'site',confirm_new:true},{answer:'not_taken'},{answer:'taken',existing_dose_id:'dose'}].map(body=>f.save(k.key,path,body,{token})));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409,409]);
});
test('C revocation before commit prevents changes and revoked receipts do not replay',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true}),batch=f.db.batch;
  f.db.batch=async statements=>{
    if(statements.some(s=>s.sql.startsWith('INSERT INTO api_write_receipts')))f.db.sqlite.prepare('UPDATE api_grants SET revoked_at=? WHERE id=?').run(NOW,k.id);
    return batch(statements);
  };
  const r=await f.save(k.key,'records/weights',weight);assert.equal(r.status,401,JSON.stringify(r.body));assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_health_audit').get().n,0);
});
test('C deletion values expire on owner history and exports before physical cleanup',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true,can_delete:true});
  const first=await f.save(k.key,'records/weights',{...weight,notes:'ERASE_ME'}),id=first.body.entities[0].id;
  const edit=await f.save(k.key,'records/weights/'+id,{...weight,kg:83,notes:'ERASE_ME_TOO'},{method:'PUT',token:first.body.expected_version});
  assert.equal(edit.status,200);assert.deepEqual(Object.keys(JSON.parse(f.db.sqlite.prepare("SELECT before_json FROM api_health_audit WHERE action='edited'").get().before_json)).sort(),['kg','notes']);
  const deleted=await f.save(k.key,'records/weights/'+id,{}, {method:'DELETE',token:edit.body.expected_version});assert.equal(deleted.status,200);
  const query=at=>historyQuery(f.db,{subject:'?',args:['owner']},new URL('https://app.peakfade.com/api/coach-changes'),at).statement.all();
  assert.match(JSON.stringify((await query(NOW+86400000*30-1)).results),/ERASE_ME/);
  const at=NOW+86400000*30;assert.doesNotMatch(JSON.stringify((await query(at)).results),/ERASE_ME/);
  f.set(at);const exported=await f.mutate('export/data.json','GET');assert.equal(exported.status,200,JSON.stringify(exported.body));assert.doesNotMatch(JSON.stringify(exported.body),/ERASE_ME/);
  assert.match(JSON.stringify(f.db.sqlite.prepare('SELECT * FROM api_health_audit').all()),/ERASE_ME/);
  await cleanupFeed(f.db,at);assert.doesNotMatch(JSON.stringify(f.db.sqlite.prepare('SELECT * FROM api_health_audit').all()),/ERASE_ME/);
});
test('C 100-entry batches for each entry kind are one request; oversized and failing batches change nothing',async t=>{
  for(const [kind,record] of [['weights',weight],['doses',dose],['side-effects',{occurred_at:dose.occurred_at,effect_id:'effect',severity:1}],['check-ins',checkIn]]){
    const f=writeFixture(t),k=await f.key('owner',{can_read:false,can_write:true}),body={records:Array.from({length:100},()=>({...record}))};
    const r=await f.save(k.key,'records/'+kind,body);assert.equal(r.status,200,JSON.stringify(r.body)+' '+f.db.lastError);assert.equal(r.body.usage.used,1);assert.equal(r.body.entities.length,100);
    const before=f.db.sqlite.prepare('SELECT count(*) n FROM api_health_audit').get().n;
    assert.equal((await f.save(k.key,'records/'+kind,{records:[...body.records,record]})).status,400);
    assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_health_audit').get().n,before);
  }
});
test('C coach planning rights intersect the key and current API access; safe history labels',async t=>{
  const f=writeFixture(t),link=f.link(),context='coach:'+link,k=await f.key('coach',{can_write:true,can_delete:true,people:[context],name:'PRIVATE_COACH_KEY'});
  for(const [path,body] of [['records/plans',planned],['records/medications',{name:'New custom',route:'By mouth'}],['records/sites',{name:'New site'}],['records/effects',{name:'New effect'}]]){
    const r=await f.save(k.key,path,body,{context});assert.equal(r.status,200,JSON.stringify(r.body)+' '+f.db.lastError);
  }
  const token=await f.version(k.key,context);
  for(const [path,body,method] of [['records/weights',weight,'POST'],['waiting-doses/plan:2026-11-16/answer',{answer:'not_taken'},'POST'],['records/weights/weight',{},'DELETE'],['records/sites/site',{name:'Edited',position:1},'PUT']])assert.equal((await f.save(k.key,path,body,{method,token,context})).status,403);
  const history=await historyQuery(f.db,{subject:'?',args:['owner']},new URL('https://app.peakfade.com/api/coach-changes'),NOW).statement.all();
  assert.match(JSON.stringify(historyProjection(history.results,50)),/via PRIVATE_COACH_KEY/);
  assert.doesNotMatch(JSON.stringify(historyProjection(history.results,50,{actorId:'coach',sharedName:'Shared'})),/PRIVATE_COACH_KEY|PRIVATE_NICKNAME|example.test/);
  f.db.sqlite.prepare('UPDATE coach_links SET can_plan=0,version=version+1 WHERE id=?').run(link);
  assert.equal((await f.save(k.key,'records/plans',planned,{context})).status,403);
  f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0 WHERE link_id=?').run(link);
  assert.equal((await f.save(k.key,'records/plans',planned,{context})).status,404);
});
test('C optional injection site (484), matching choice and folded planned time are enforced',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true}),path='waiting-doses/plan:2026-11-16/answer';
  let token=await f.version(k.key);
  assert.equal((await f.save(k.key,path,{answer:'taken',site_id:'missing',confirm_new:true},{token})).status,422);
  {const g=writeFixture(t),key=await g.key('owner',{can_write:true}),r=await g.save(key.key,path,{answer:'taken',confirm_new:true},{token:await g.version(key.key)});
    assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(g.db.sqlite.prepare("SELECT site_id FROM jabs WHERE id<>'dose'").get().site_id,null);}
  assert.equal((await f.save(k.key,path,{answer:'taken',site_id:'site'},{token})).status,409);
  assert.equal((await f.save(k.key,path,{answer:'taken',site_id:'site',confirm_new:true,dose:10},{token})).status,400);
  for(const fold of ['earlier','later']){
    const g=writeFixture(t);g.set(Date.parse('2026-10-25T04:00:00Z'));
    g.db.sqlite.prepare("UPDATE plans SET start_date='2026-10-25',local_time='02:30',fold=? WHERE id='plan'").run(fold);
    const key=await g.key('owner',{can_write:true}),version=await g.version(key.key);
    const r=await g.save(key.key,'waiting-doses/plan:2026-10-25/answer',{answer:'taken',site_id:'site'},{token:version});assert.equal(r.status,200,JSON.stringify(r.body));
    const saved=g.db.sqlite.prepare("SELECT occurred_at,dose FROM jabs WHERE id<>'dose'").get();assert.equal(saved.occurred_at,fold==='earlier'?'2026-10-25T00:30:00.000Z':'2026-10-25T01:30:00.000Z');assert.equal(saved.dose,1);
  }
});
test('C used supplies, foreign IDs, unknown fields, bulk/account routes and retired routes fail closed',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true,can_delete:true});
  f.db.sqlite.exec("UPDATE jabs SET vial_id='vial' WHERE user_id='owner' AND id='dose'");
  const token=await f.version(k.key);
  assert.equal((await f.save(k.key,'records/supplies/vial',{}, {method:'DELETE',token})).status,409);
  assert.equal((await f.save(k.key,'records/weights/not-owned',{}, {method:'DELETE',token})).status,404);
  for(const path of ['delete-entries','delete-account','access-grants','records/feelings','imports/daily','metric-preferences/weight'])assert.ok([404,405].includes((await f.save(k.key,path,{confirmation:'DELETE'},{token})).status));
  assert.equal((await f.save(k.key,'records/weights',{...weight,owner_id:'other'})).status,400);
  assert.equal((await f.save(k.key,'records/check-ins/check-in',{...checkIn,feeling:null,unknown:'bad'},{method:'PUT',token})).status,400);
  const d=await f.key('owner',{can_read:false,can_delete:true});
  assert.equal((await f.call('/v1/subjects/self/records/weights',d.key)).status,403);
  const metadata=await f.call('/v1/contexts',d.key);assert.equal(metadata.status,200);assert.ok(metadata.body.data.contexts[0].expected_version);assert.doesNotMatch(JSON.stringify(metadata.body),/OLD_WEIGHT|PRIVATE_/);
});
test('C existing coach history expires across all copies and cleanup runs for idle accounts',async t=>{
  const f=writeFixture(t),key=await f.key('owner',{can_delete:true});
  for(const [id,action,at] of [['11111111-1111-4111-8111-111111111111','created',NOW-86400000],['22222222-2222-4222-8222-222222222222','edited',NOW]])f.db.sqlite.prepare("INSERT INTO coach_change_events(user_id,id,request_id,actor_id,actor_kind,actor_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,request_digest) VALUES('owner',?,?,'owner','owner','',?,?,'custom_medication','custom',?,?, '')").run(id,id,at,action,JSON.stringify({name:'ERASE_LEGACY'}),JSON.stringify({name:'ERASE_LEGACY'}));
  const token=await f.version(key.key),r=await f.save(key.key,'records/medications/custom',{}, {method:'DELETE',token});assert.equal(r.status,200);
  f.set(NOW+30*86400000);const history=await f.mutate('coach-changes','GET');assert.doesNotMatch(JSON.stringify(history.body),/ERASE_LEGACY/);
  const app=createApp({now:f.now});await app.scheduled({cron:'*/1 * * * *'},{DB:f.db},{});
  assert.doesNotMatch(JSON.stringify(f.db.sqlite.prepare('SELECT * FROM coach_change_events').all()),/ERASE_LEGACY/);
});
test('C bulk deletion immediately erases owned audit and receipts without refilling usage; actor deletion scrubs other history',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true}),requestId=intent();await f.save(k.key,'records/weights',weight,{id:requestId});
  const used=f.db.sqlite.prepare("SELECT day_count FROM api_rate_accounts WHERE actor_id='owner'").get().day_count;
  const deleted=await f.mutate('delete-entries','POST',{confirmation:'DELETE'});assert.equal(deleted.status,200,JSON.stringify(deleted.body));
  for(const table of ['api_health_audit','coach_change_events'])assert.equal(f.db.sqlite.prepare(`SELECT count(*) n FROM ${table} WHERE user_id='owner'`).get().n,0);
  assert.equal(f.db.sqlite.prepare('SELECT outcome_json FROM api_write_receipts').get().outcome_json,'{"erased":true}');
  assert.equal((await f.save(k.key,'records/weights',weight,{id:requestId})).status,409);
  assert.equal(f.db.sqlite.prepare("SELECT day_count FROM api_rate_accounts WHERE actor_id='owner'").get().day_count,used+1);
  const g=writeFixture(t),context='coach:'+g.link(),ck=await g.key('coach',{can_write:true,people:[context],name:'SCRUB_KEY'});
  assert.equal((await g.save(ck.key,'records/plans',planned,{context})).status,200);
  const app=createApp({authenticate:async()=>({email:'coach@example.test',verified:true}),now:g.now});
  const result=await app.fetch(new Request('https://app.peakfade.com/api/delete-account',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmation:'DELETE'})}),{DB:g.db});assert.equal(result.status,200);
  assert.doesNotMatch(JSON.stringify(g.db.sqlite.prepare('SELECT * FROM api_health_audit').all()),/SCRUB_KEY/);
  assert.ok(g.db.sqlite.prepare("SELECT count(*) n FROM plans WHERE user_id='owner'").get().n>0);
});
test('C late batch audit failure and coach-access withdrawal roll back the complete transaction',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true});
  f.db.sqlite.exec("CREATE TRIGGER fail_second BEFORE INSERT ON api_health_audit WHEN json_extract(NEW.after_json,'$.kg')=84 BEGIN SELECT RAISE(ABORT,'second audit unavailable'); END");
  assert.equal((await f.save(k.key,'records/weights',{records:[{...weight,kg:83},{...weight,kg:84}]})).status,503);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM weights').get().n,1);assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_health_audit').get().n,0);
  const g=writeFixture(t),link=g.link(),context='coach:'+link,ck=await g.key('coach',{can_write:true,people:[context]}),batch=g.db.batch;
  g.db.batch=async statements=>{if(statements.some(s=>s.sql.startsWith('INSERT INTO api_write_receipts')))g.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0,updated_at=updated_at+1 WHERE link_id=?').run(link);return batch(statements);};
  assert.equal((await g.save(ck.key,'records/plans',planned,{context})).status,404);assert.equal(g.db.sqlite.prepare('SELECT count(*) n FROM plans').get().n,1);
});
test('C quick clearing requires Delete, preserves neighbours, and deleted creates never resurrect on replay',async t=>{
  const f=writeFixture(t),w=await f.key('owner',{can_read:false,can_write:true}),d=await f.key('owner',{can_read:false,can_delete:true});
  const add=await f.save(w.key,'records/check-ins',{mode:'quick',feeling:'OK'});assert.equal(add.status,200);
  assert.equal((await f.save(w.key,'records/check-ins',{mode:'quick',feeling:null},{token:add.body.expected_version})).status,403);
  const cleared=await f.save(d.key,'records/check-ins',{mode:'quick',feeling:null},{token:await f.version(d.key)});assert.equal(cleared.status,200);
  assert.equal(f.db.sqlite.prepare("SELECT count(*) n FROM check_ins WHERE id='check-in'").get().n,1);
  const requestId=intent(),created=await f.save(w.key,'records/weights',weight,{id:requestId}),id=created.body.entities[0].id;
  assert.equal((await f.save(d.key,'records/weights/'+id,{}, {method:'DELETE',token:await f.version(d.key)})).status,200);
  const replay=await f.save(w.key,'records/weights',weight,{id:requestId});assert.equal(replay.status,200);assert.equal(replay.body.replayed,true);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM weights WHERE id=?').get(id).n,0);
  f.set(NOW+86400000);await cleanupFeed(f.db,f.now());assert.equal((await f.save(w.key,'records/weights',weight,{id:requestId})).status,409);
});
test('C API coach plan changes retain one existing reminder notice per request',async t=>{
  const f=writeFixture(t),context='coach:'+f.link(),k=await f.key('coach',{can_write:true,people:[context]});
  f.db.sqlite.exec("INSERT INTO reminder_preferences(user_id,coach_changes) VALUES('owner',1)");
  const r=await f.save(k.key,'records/plans',{...planned,rule:'weekdays',weekdays:[1,3],steps:[{from_date:'2026-11-17',dose:2}]},{context});assert.equal(r.status,200,JSON.stringify(r.body));
  assert.equal(f.db.sqlite.prepare("SELECT count(*) n FROM reminder_events WHERE kind='coach'").get().n,1);
});
test('C additive migration preserves old rows and normalizes changed fields, arrays and deletion deadlines',()=>{
  const db=database({apiWrites:false}),sql=db.sqlite;
  try{
    sql.exec("INSERT INTO users(user_id,email) VALUES('owner','owner@example.test'); INSERT INTO settings(user_id) VALUES('owner')");
    const put=sql.prepare("INSERT INTO coach_change_events(user_id,id,request_id,actor_id,actor_kind,actor_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,request_digest) VALUES('owner',?,?,'owner','owner','',?,?,'custom_medication','old',?,?,'')");
    put.run('edit','edit',NOW-1,'edited',JSON.stringify({name:'old',route:'By mouth',dates:['a'],moved:false}),JSON.stringify({name:'new',route:'By mouth',dates:['b'],moved:true}));
    put.run('delete','delete',NOW,'deleted',JSON.stringify({name:'new',route:'By mouth'}),null);
    const settings=sql.prepare('SELECT * FROM settings').all();
    sql.exec(readFileSync(new URL('../migrations/0024_api_writes.sql',import.meta.url),'utf8'));
    assert.deepEqual(sql.prepare('SELECT * FROM settings').all(),settings);assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
    const edit=sql.prepare("SELECT * FROM coach_change_events WHERE id='edit'").get();
    assert.deepEqual(JSON.parse(edit.before_json),{name:'old',dates:['a'],moved:false});assert.deepEqual(JSON.parse(edit.after_json),{name:'new',dates:['b'],moved:true});
    assert.equal(edit.deleted_values_expire_at,NOW+30*86400000);assert.equal(sql.prepare('SELECT count(*) n FROM api_health_audit').get().n,0);
  }finally{db.close();}
});
test('C deleted-use supply history stays protected and DELETE rejects ignored fields',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_delete:true});
  f.db.sqlite.exec("UPDATE jabs SET vial_id='vial' WHERE id='dose'; DELETE FROM jabs WHERE id='dose'");
  const token=await f.version(k.key);
  assert.equal((await f.save(k.key,'records/supplies/vial',{}, {method:'DELETE',token})).status,409);
  assert.equal((await f.save(k.key,'records/weights/weight',{unknown:true}, {method:'DELETE',token})).status,400);
  assert.equal((await f.save(k.key,'records/supplies/supply',{}, {method:'DELETE',token})).status,200);
});
test('C settings reports the newly committed reset with no refill and body/header parity',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true});
  await f.save(k.key,'records/weights',weight);
  const r=await f.save(k.key,'settings',{timezone:'Pacific/Auckland',time_format:'24'},{method:'PUT',token:await f.version(k.key)});
  assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.usage.used,2);assert.equal(r.body.usage.timezone,'Pacific/Auckland');
  assert.equal(r.body.usage.reset_at,'2026-11-17T11:00:00.000Z');assert.equal(r.body.usage.remaining,1998);assert.match(r.headers.get('RateLimit'),/r=1998/);
});
test('C app history records changed fields and migration does not change app-save semantics',async t=>{
  const f=writeFixture(t);assert.equal((await f.mutate('medications/custom','PUT',{name:'Changed name',route:'By mouth'})).status,200);
  const row=f.db.sqlite.prepare("SELECT before_json,after_json FROM coach_change_events WHERE entity_kind='custom_medication'").get();
  assert.deepEqual(JSON.parse(row.before_json),{name:'PRIVATE_MED'});assert.deepEqual(JSON.parse(row.after_json),{name:'Changed name'});
});
test('C committed mutation survives subsequent revocation but its receipt cannot be replayed',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true}),id=intent();
  assert.equal((await f.save(k.key,'records/weights',weight,{id})).status,200);
  f.db.sqlite.prepare('UPDATE api_grants SET revoked_at=? WHERE id=?').run(NOW,k.id);
  assert.equal((await f.save(k.key,'records/weights',weight,{id})).status,401);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_health_audit').get().n,1);
});
test('C deleted values are owner-only during review and masked in feed/history at the deadline',async t=>{
  const f=writeFixture(t),link=f.link(),k=await f.key('owner',{can_write:true,can_delete:true}),coach=await f.key('coach',{people:['coach:'+link]});
  const ownerStart=await f.call('/v1/changes',k.key),coachStart=await f.call('/v1/changes',coach.key);
  const created=await f.save(k.key,'records/weights',{...weight,notes:'REVIEW_ONLY'}),id=created.body.entities[0].id;
  assert.equal((await f.save(k.key,'records/weights/'+id,{}, {method:'DELETE',token:created.body.expected_version})).status,200);
  const ownerFeed=await f.call('/v1/changes?cursor='+encodeURIComponent(ownerStart.body.next_cursor),k.key);
  const coachFeed=await f.call('/v1/changes?cursor='+encodeURIComponent(coachStart.body.next_cursor),coach.key);
  assert.match(JSON.stringify(ownerFeed.body),/REVIEW_ONLY/);assert.doesNotMatch(JSON.stringify(coachFeed.body),/REVIEW_ONLY/);
  const coachHistory=await historyQuery(f.db,{subject:'(SELECT owner_id FROM coach_links WHERE id=?)',args:[link]},new URL('https://app.peakfade.com/api/coach-changes'),NOW).statement.all();
  assert.doesNotMatch(JSON.stringify(coachHistory.results),/REVIEW_ONLY/);
  // Simulate cleanup backlog independently of feed age/cursor expiry.
  f.db.sqlite.prepare('UPDATE api_changes SET deleted_values_expire_at=? WHERE entity_id=?').run(NOW,id);
  const masked=await f.call('/v1/changes?cursor='+encodeURIComponent(ownerStart.body.next_cursor),k.key);assert.doesNotMatch(JSON.stringify(masked.body),/REVIEW_ONLY/);
  await cleanupFeed(f.db,NOW);assert.doesNotMatch(JSON.stringify(f.db.sqlite.prepare('SELECT data_json FROM api_changes').all()),/REVIEW_ONLY/);
});
test('C combined log, repeating plan and supplies commit or roll back as one audited operation',async t=>{
  for(const failing of [false,true]){
    const f=writeFixture(t),k=await f.key('owner',{can_write:true});
    if(failing)f.db.sqlite.exec("CREATE TRIGGER fail_plan_audit BEFORE INSERT ON api_health_audit WHEN NEW.entity_kind='plans' BEGIN SELECT RAISE(ABORT,'plan audit unavailable'); END");
    const before=f.db.sqlite.prepare('SELECT count(*) n FROM jabs').get().n;
    const r=await f.save(k.key,'dose-actions',{action:'log_and_plan',jab:{...dose,vial_id:'vial',used_supply_ids:['supply']},repeat_days:7});
    assert.equal(r.status,failing?503:200,JSON.stringify(r.body));
    assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM jabs').get().n,before+(failing?0:1));
    assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM jab_supply_uses').get().n,failing?0:1);
    assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_write_receipts').get().n,failing?0:1);
    if(!failing){assert.ok(r.body.entities.some(e=>e.kind==='plans'));assert.ok(r.body.entities.some(e=>e.kind==='doses'));}
    assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_write_context').get().n,0);
  }
});
test('C moved oral waiting doses retain saved time and amount; Not taken preserves the moved instant',async t=>{
  for(const answer of ['taken','not_taken']){
    const f=writeFixture(t),k=await f.key('owner',{can_write:true});
    f.db.sqlite.exec("UPDATE plans SET substance_id=NULL,brand_id=NULL,custom_id='custom' WHERE id='plan'; INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status) VALUES('owner','plan','2026-11-16','2026-11-16T11:00:00.000Z','planned')");
    const r=await f.save(k.key,'waiting-doses/plan:2026-11-16/answer',{answer},{token:await f.version(k.key)});assert.equal(r.status,200,JSON.stringify(r.body));
    const override=f.db.sqlite.prepare("SELECT * FROM occurrence_overrides WHERE plan_id='plan'").get();assert.equal(override.scheduled_at,'2026-11-16T11:00:00.000Z');
    if(answer==='taken'){const jab=f.db.sqlite.prepare('SELECT * FROM jabs WHERE id=?').get(override.logged_jab_id);assert.equal(jab.occurred_at,override.scheduled_at);assert.equal(jab.dose,1);assert.equal(jab.site_id,null);}
    else assert.equal(override.status,'skipped');
  }
});
test('C API planning invalidates stale app coach saves while a fresh app save still succeeds',async t=>{
  const f=writeFixture(t),link=f.link(),context='coach:'+link,k=await f.key('coach',{can_write:true,people:[context]});
  const old=f.db.sqlite.prepare("SELECT revision FROM coach_subject_versions WHERE user_id='owner'").get()?.revision??0;
  assert.equal((await f.save(k.key,'records/plans',planned,{context})).status,200);
  const current=f.db.sqlite.prepare("SELECT revision FROM coach_subject_versions WHERE user_id='owner'").get().revision;assert.ok(current>old);
  const app=createApp({authenticate:async()=>({email:'coach@example.test',verified:true}),now:f.now});
  const call=revision=>app.fetch(new Request('https://app.peakfade.com/api/plans',{method:'POST',headers:{'Content-Type':'application/json','X-Peakfade-Context':context,'X-Peakfade-Request':crypto.randomUUID(),'X-Peakfade-Link-Version':'1','X-Peakfade-Revision':String(revision)},body:JSON.stringify(planned)}),{DB:f.db});
  assert.equal((await call(old)).status,409);assert.equal((await call(current)).status,201);
});

// dose-api-1 (Glemway/CagriSema step 8, PLAN section 4): with the switch on, a CagriSema or Glemway dose says what its one
// amount means. Without dose_basis per_component it is refused (400 dose_basis_required) and nothing is written; with it
// the amount is stored exactly as sent, never halved, through the same app handler as the app's own write.
const glemway={...dose,medication_id:'glemway',dose:2.4},basis={dose_basis:'per_component'};
const glemwayRows=f=>f.db.sqlite.prepare("SELECT brand_id,substance_id,dose FROM jabs WHERE brand_id='glemway' ORDER BY dose,occurred_at").all().map(row=>({...row}));
const failure=r=>[r.status,r.body.error?.code??null];
test('dose-api-1: a combination write without dose_basis is refused, and the server never halves a dose',async t=>{
  const f=writeFixture(t,{combinationEnabled:true}),k=await f.key('owner',{can_write:true});
  // Refused before any write: a dose, a batch with one such record, a plan, both dose actions and a planned dose's log.
  for(const [path,body] of [['records/doses',glemway],['records/doses',{records:[{...glemway,...basis},glemway]}],['records/plans',{...planned,medication_id:'glemway',dose:2.4}],
    ['dose-actions',{action:'log',jab:glemway}],['dose-actions',{action:'log_and_plan',jab:glemway,repeat_days:7}],['occurrences/plan:2026-11-16/actions',{action:'log',jab:glemway}]]){
    const r=await f.save(k.key,path,body,{token:path.startsWith('occurrences')?await f.version(k.key):undefined});assert.deepEqual(failure(r),[400,'dose_basis_required'],path);
  }
  assert.deepEqual(failure(await f.save(k.key,'records/doses',{...glemway,dose_basis:'total'})),[400,'invalid_dose_basis']);
  assert.deepEqual(failure(await f.save(k.key,'records/doses',{...dose,dose_basis:'sum'})),[400,'invalid_dose_basis'],'any medicine: only per_component');
  assert.deepEqual(glemwayRows(f),[]);assert.equal(f.db.sqlite.prepare("SELECT count(*) n FROM plans WHERE brand_id='glemway'").get().n,0);
  // Accepted: each amount stored as sent, the anchor kept as before.
  assert.equal((await f.save(k.key,'records/doses',{...glemway,...basis})).status,200);
  assert.equal((await f.save(k.key,'records/doses',{records:[{...glemway,...basis,occurred_at:'2026-11-15T08:00:00.000Z'},{...glemway,...basis,dose:1.7,occurred_at:'2026-11-14T08:00:00.000Z'}]})).status,200);
  assert.equal((await f.save(k.key,'dose-actions',{action:'log',jab:{...glemway,...basis,dose:0.5,occurred_at:'2026-11-13T08:00:00.000Z'}})).status,200);
  assert.deepEqual(glemwayRows(f).map(r=>[r.substance_id,r.dose]),[['semaglutide',0.5],['semaglutide',1.7],['semaglutide',2.4],['semaglutide',2.4]]);
  const plan=await f.save(k.key,'records/plans',{...planned,medication_id:'glemway',dose:2.4,steps:[{from_date:'2026-12-01',dose:1.7}],...basis});assert.equal(plan.status,200,JSON.stringify(plan.body));
  const saved=f.db.sqlite.prepare("SELECT id,dose FROM plans WHERE brand_id='glemway'").get();assert.equal(saved.dose,2.4);
  assert.deepEqual(f.db.sqlite.prepare('SELECT dose FROM plan_steps WHERE plan_id=?').all(saved.id).map(s=>s.dose),[1.7]);
  // An update needs the basis too, and stores its amount as sent.
  const id=f.db.sqlite.prepare("SELECT id FROM jabs WHERE brand_id='glemway' AND dose=1.7").get().id,edit={...glemway,occurred_at:'2026-11-14T08:00:00.000Z',dose:2};
  assert.deepEqual(failure(await f.save(k.key,'records/doses/'+id,edit,{method:'PUT',token:await f.version(k.key)})),[400,'dose_basis_required']);
  assert.equal((await f.save(k.key,'records/doses/'+id,{...edit,...basis},{method:'PUT',token:await f.version(k.key)})).status,200);
  assert.equal(f.db.sqlite.prepare('SELECT dose FROM jabs WHERE id=?').get(id).dose,2);
  // A medicine of one substance needs no basis and may send it; the stored row is the same either way.
  for(const body of [{...dose,occurred_at:'2026-11-12T08:00:00.000Z'},{...dose,...basis,occurred_at:'2026-11-11T08:00:00.000Z'}])assert.equal((await f.save(k.key,'records/doses',body)).status,200);
  assert.deepEqual(f.db.sqlite.prepare("SELECT brand_id,substance_id,dose FROM jabs WHERE occurred_at IN ('2026-11-12T08:00:00.000Z','2026-11-11T08:00:00.000Z')").all().map(row=>({...row})),Array(2).fill({brand_id:'ozempic',substance_id:'semaglutide',dose:1}));
});
test('dose-api-1: with the switch off a dose write is as before; dose_basis stays an unknown field and Glemway an unknown medicine',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true});
  assert.equal((await f.save(k.key,'records/doses',dose)).status,200);
  assert.deepEqual(failure(await f.save(k.key,'records/doses',{...dose,...basis})),[422,'invalid_value']);
  assert.deepEqual(failure(await f.save(k.key,'records/doses',{...glemway,...basis})),[422,'invalid_value']);
  assert.deepEqual(failure(await f.save(k.key,'records/doses',glemway)),[422,'invalid_value']);
  assert.deepEqual(glemwayRows(f),[]);
});
