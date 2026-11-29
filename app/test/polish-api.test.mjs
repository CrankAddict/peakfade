import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { weightFacts } from '../public/lib/logs.js';

const NOW=Date.parse('2030-06-01T12:00:42.123Z');
const supply={type:'Pen',name:'Earlier pen',medication_id:'ozempic',total_mg:2,total_ml:1};
const jab={occurred_at:'2030-05-29T08:00:00.000Z',medication_id:'ozempic',dose:1.5,site_id:'site-1',notes:'Keep this note'};
async function fixture(t){
  const DB=database();t.after(()=>DB.close());let now=NOW;
  const clients=Object.fromEntries(['a','b'].map(u=>[u,createApp({authenticate:async()=>({email:`${u}@example.test`,verified:true}),now:()=>now})]));
  const raw=(user,path,method='GET',body,headers={})=>clients[user].fetch(new Request('https://journal.test/api/'+path,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},body:body===undefined?undefined:JSON.stringify(body)}),{DB});
  const call=async(...args)=>{const r=await raw(...args);return {status:r.status,data:await r.json(),headers:r.headers};};
  for(const u of ['a','b'])await call(u,'bootstrap');
  const v=(await call('a','vials','POST',supply)).data;
  const j1=(await call('a','jabs','POST',jab)).data,j2=(await call('a','jabs','POST',{...jab,occurred_at:'2030-05-30T08:00:00.000Z'})).data;
  const snapshot=()=>DB.sqlite.prepare('SELECT * FROM jabs ORDER BY user_id,id').all().map(row=>({...row}));
  const link=(ids=[j1.id,j2.id],vial=v.id,user='a')=>call(user,'link-jabs','POST',{vial_id:vial,jab_ids:ids});
  return {DB,call,raw,v,j1,j2,snapshot,link,setNow:n=>{now=n;}};
}
test('polish 9: one atomic scoped batch links jabs, allows overfill and returns shared remaining estimates',async t=>{
  const f=await fixture(t),before=f.snapshot(),schema=f.DB.sqlite.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all();
  let batches=0;const batch=f.DB.batch;f.DB.batch=async statements=>{batches++;assert.equal(statements.length,7);return batch(statements);};
  const r=await f.link();assert.equal(r.status,200);assert.equal(batches,1);
  assert.deepEqual(r.data,{linked:2,vial_id:f.v.id,remaining:{mg:0,ml:0,tablets:null}});
  assert.deepEqual(f.snapshot(),before.map(j=>({...j,vial_id:f.v.id})));
  assert.deepEqual(f.DB.sqlite.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all(),schema);
  assert.deepEqual(f.DB.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
  f.DB.batch=batch;
  const b=await f.call('b','bootstrap');assert.equal(b.data.jabs.length,0);assert.equal(b.data.vials.length,0);
  assert.equal(r.headers.get('Cache-Control'),'no-store');assert.equal(r.headers.get('X-Content-Type-Options'),'nosniff');
});
test('polish 9: the 50-jab boundary succeeds in the same batch including its feed event',async t=>{
  const f=await fixture(t),ids=[f.j1.id,f.j2.id];
  for(let i=2;i<50;i++)ids.push((await f.call('a','jabs','POST',jab)).data.id);
  let count=0;const batch=f.DB.batch;f.DB.batch=async statements=>{count++;assert.equal(statements.length,7);return batch(statements);};
  const r=await f.link(ids);assert.equal(r.status,200);assert.equal(r.data.linked,50);assert.equal(count,1);assert.equal(r.data.remaining.mg,0);
  assert.ok(f.snapshot().every(j=>j.vial_id===f.v.id));
});
test('polish 9: wrong exact medicine, already linked, foreign and missing jabs reject the whole selection',async t=>{
  const f=await fixture(t);
  const wrong=(await f.call('a','jabs','POST',{...jab,medication_id:'wegovy'})).data;
  const other=(await f.call('b','jabs','POST',jab)).data;
  const linked=(await f.call('a','jabs','POST',{...jab,vial_id:f.v.id})).data;
  for(const [id,status] of [[wrong.id,400],[other.id,404],[linked.id,409],['missing',404]]){
    const before=f.snapshot();assert.equal((await f.link([f.j1.id,id])).status,status);assert.deepEqual(f.snapshot(),before);
  }
  assert.equal((await f.link([f.j1.id],f.v.id,'b')).status,404);
  const otherSupply=(await f.call('b','vials','POST',supply)).data;
  assert.equal((await f.link([f.j1.id],otherSupply.id)).status,404);
  // An identical ID in two accounts cannot widen the update predicate.
  const buid=other.user_id;
  f.DB.sqlite.prepare('UPDATE jabs SET id=? WHERE user_id=? AND id=?').run(f.j1.id,buid,other.id);
  const bBefore=f.DB.sqlite.prepare('SELECT * FROM jabs WHERE user_id=?').all(buid);
  assert.equal((await f.link([f.j1.id])).status,200);
  assert.deepEqual(f.DB.sqlite.prepare('SELECT * FROM jabs WHERE user_id=?').all(buid),bBefore);
});
test('polish 9: inactive items require reopening, route rules and custom oral packs reuse the single-link validator',async t=>{
  const f=await fixture(t);
  await f.call('a',`vials/${f.v.id}`,'PUT',{...supply,active:0});
  const before=f.snapshot();assert.equal((await f.link()).status,400);assert.deepEqual(f.snapshot(),before);
  await f.call('a',`vials/${f.v.id}`,'PUT',{...supply,active:1});assert.equal((await f.link()).status,200);
  const med=(await f.call('a','medications','POST',{name:'Usage only',route:'By mouth'})).data.id;
  const oral=(await f.call('a','jabs','POST',{...jab,medication_id:med,site_id:null,dose:3})).data;
  const wrong=(await f.call('a','vials','POST',{...supply,medication_id:med})).data;
  assert.equal((await f.link([oral.id],wrong.id)).status,400);
  const pack=(await f.call('a','vials','POST',{type:'Pack',medication_id:med,tablets_per_pack:10,mg_per_tablet:2})).data;
  const r=await f.link([oral.id],pack.id);assert.equal(r.status,200);assert.deepEqual(r.data.remaining,{mg:17,ml:null,tablets:8.5});
});
test('polish 9: an actual late trigger failure rolls back earlier updates',async t=>{
  const f=await fixture(t),before=f.snapshot();
  f.DB.sqlite.exec("CREATE TRIGGER polish_reject BEFORE UPDATE OF vial_id ON jabs WHEN (SELECT count(*) FROM jabs WHERE user_id=NEW.user_id AND vial_id=NEW.vial_id)>0 BEGIN SELECT RAISE(ABORT,'Test late failure after an earlier linked row'); END");
  assert.equal((await f.link()).status,500);assert.deepEqual(f.snapshot(),before);
  f.DB.sqlite.exec('DROP TRIGGER polish_reject');assert.equal((await f.link()).status,200);
});
test('polish 9: missing, linked, changed-medicine, inactive and missing-supply races abort inside the batch',async t=>{
  for(const race of ['delete-jab','link-jab','medicine','inactive','delete-supply']){
    const f=await fixture(t),batch=f.DB.batch;let racedSnapshot;
    f.DB.batch=async statements=>{
      f.DB.batch=batch;
      if(race==='delete-jab')f.DB.sqlite.prepare('DELETE FROM jabs WHERE user_id=? AND id=?').run(f.j2.user_id,f.j2.id);
      if(race==='link-jab')f.DB.sqlite.prepare('UPDATE jabs SET vial_id=? WHERE user_id=? AND id=?').run(f.v.id,f.j2.user_id,f.j2.id);
      if(race==='medicine')f.DB.sqlite.prepare("UPDATE jabs SET brand_id='wegovy' WHERE user_id=? AND id=?").run(f.j2.user_id,f.j2.id);
      if(race==='inactive')f.DB.sqlite.prepare('UPDATE vials SET active=0 WHERE user_id=? AND id=?').run(f.v.user_id,f.v.id);
      if(race==='delete-supply')f.DB.sqlite.prepare('DELETE FROM vials WHERE user_id=? AND id=?').run(f.v.user_id,f.v.id);
      racedSnapshot=f.snapshot();return batch(statements);
    };
    const r=await f.link();assert.equal(r.status,409,race);assert.deepEqual(f.snapshot(),racedSnapshot,race);
  }
});
test('polish 9: 0012 link/route/history guards remain effective, occurrence links survive',async t=>{
  const f=await fixture(t),uid=f.j1.user_id;
  f.DB.sqlite.prepare("INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES(?,'p','semaglutide','ozempic','interval',7,'08:00','UTC','2030-05-29',1.5)").run(uid);
  f.DB.sqlite.prepare("INSERT INTO occurrence_overrides(user_id,plan_id,original_date,status,logged_jab_id) VALUES(?,'p','2030-05-29','done',?)").run(uid,f.j1.id);
  const occurrence=f.DB.sqlite.prepare('SELECT * FROM occurrence_overrides').all();
  const foreign=(await f.call('b','vials','POST',supply)).data;
  assert.throws(()=>f.DB.sqlite.prepare('UPDATE jabs SET vial_id=? WHERE user_id=? AND id=?').run(foreign.id,uid,f.j1.id),/ownership/);
  // 484 (0038): an injection may have no site; a dose by mouth still cannot have one.
  f.DB.sqlite.prepare('UPDATE jabs SET site_id=NULL WHERE user_id=? AND id=?').run(uid,f.j1.id);
  f.DB.sqlite.prepare('UPDATE jabs SET site_id=? WHERE user_id=? AND id=?').run(f.j1.site_id,uid,f.j1.id);
  assert.throws(()=>f.DB.sqlite.prepare("UPDATE jabs SET substance_id='semaglutide-oral',brand_id='rybelsus' WHERE user_id=? AND id=?").run(uid,f.j1.id),/route/);
  assert.equal((await f.link()).status,200);assert.deepEqual(f.DB.sqlite.prepare('SELECT * FROM occurrence_overrides').all(),occurrence);
  assert.throws(()=>f.DB.sqlite.prepare("UPDATE vials SET brand_id='wegovy' WHERE user_id=? AND id=?").run(uid,f.v.id),/history/);
  assert.throws(()=>f.DB.sqlite.prepare('DELETE FROM vials WHERE user_id=? AND id=?').run(uid,f.v.id),/history/);
  assert.deepEqual(f.DB.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('polish 9: input bounds and existing authentication, method, JSON and cross-origin guards remain',async t=>{
  const f=await fixture(t),before=f.snapshot();
  for(const body of [null,[],{vial_id:f.v.id,jab_ids:[]},{vial_id:f.v.id,jab_ids:[f.j1.id,f.j1.id]},{vial_id:f.v.id,jab_ids:Array.from({length:51},(_,i)=>'j'+i)},{vial_id:f.v.id,jab_ids:[f.j1.id],user_id:f.j1.user_id},{vial_id:f.v.id,jab_ids:[f.j1.id],email:'b@example.test'},{vial_id:f.v.id,jab_ids:[' x']},{vial_id:f.v.id,jab_ids:[1]}])assert.equal((await f.call('a','link-jabs','POST',body)).status,400);
  for(const method of ['GET','PUT','DELETE','PATCH'])assert.equal((await f.call('a','link-jabs',method,method==='PUT'?{}:undefined)).status,405);
  assert.equal((await f.call('a','link-jabs/x','POST',{})).status,404);
  assert.equal((await f.call('a','link-jabs','POST',{}, {Origin:'https://other.test'})).status,403);
  assert.equal((await f.call('a','link-jabs','POST',{}, {'Sec-Fetch-Site':'cross-site'})).status,403);
  assert.equal((await f.call('a','link-jabs','POST',{padding:'x'.repeat(17000)})).status,413);
  assert.equal((await f.call('a','link-jabs','POST',{}, {'Content-Type':'text/plain'})).status,415);
  const app=createApp({authenticate:async()=>null});
  assert.equal((await app.fetch(new Request('https://journal.test/api/link-jabs',{method:'POST'}),{DB:f.DB})).status,401);
  assert.deepEqual(f.snapshot(),before);
});
test('polish 8: today date-only ordering anchor wins over an earlier timed entry, stays date-only and survives edits',async t=>{
  const f=await fixture(t),base={date:'2030-06-01',kg:81,occurred_at:'2030-06-01T10:00:00.000Z',timezone:'UTC'};
  await f.call('a','settings','PUT',{timezone:'UTC',time_format:'24'});
  const timed=(await f.call('a','weights','POST',base)).data;
  const untimed=(await f.call('a','weights','POST',{...base,kg:80,occurred_at:null})).data;
  assert.equal(untimed.date_only,1);assert.equal(untimed.occurred_at,new Date(NOW).toISOString());
  assert.equal(weightFacts([untimed,timed],NOW,'UTC').last.id,untimed.id);
  f.setNow(NOW+86400000);
  const edit=(await f.call('a',`weights/${untimed.id}`,'PUT',{...base,kg:80.1,occurred_at:null,notes:'Correction'})).data;
  assert.equal(edit.occurred_at,untimed.occurred_at);assert.equal(edit.date_only,1);
  const csv=await (await f.raw('a','export/weights.csv')).text();
  assert.ok(csv.includes(`"${untimed.id}","","2030-06-01"`));
  const past=(await f.call('a','weights','POST',{...base,date:'2030-05-31',occurred_at:null})).data;
  assert.equal(past.occurred_at,'2030-05-31T00:00:00.000Z');
  const history=[timed,past,edit];assert.equal(weightFacts(history,NOW+86400000,'UTC').last.id,untimed.id);
});
test('polish 8: today is determined in the entry zone, existing historical anchors are preserved',async t=>{
  const f=await fixture(t);f.setNow(Date.parse('2030-06-01T00:30:00.000Z'));
  const body={date:'2030-05-31',kg:80,occurred_at:null,timezone:'America/New_York'};
  const r=await f.call('a','weights','POST',body);assert.equal(r.status,201);assert.equal(r.data.occurred_at,'2030-06-01T00:30:00.000Z');assert.equal(r.data.date_only,1);
  f.DB.sqlite.prepare('UPDATE weights SET occurred_at=? WHERE user_id=? AND id=?').run('2030-05-31T04:00:00.000Z',r.data.user_id,r.data.id);
  const edit=await f.call('a',`weights/${r.data.id}`,'PUT',body);assert.equal(edit.data.occurred_at,'2030-05-31T04:00:00.000Z');
});
