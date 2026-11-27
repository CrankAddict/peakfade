import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { hash } from '../server/own-login.js';
const NOW=Date.parse('2030-03-14T11:00:12.345Z');
const quick=values=>({request_id:crypto.randomUUID(),mode:'quick',...values});
const manual=(values={})=>({request_id:crypto.randomUUID(),mode:'manual',date:'2030-03-13',occurred_at:'2030-03-13T10:15:24.123Z',timezone:'Europe/Copenhagen',feeling:null,hunger:null,cravings:null,readiness:'ok',...values});
async function harness(t,mode='access'){
  const DB=database();t.after(()=>DB.close());let at=NOW;
  const apps={},cookies={};
  for(const uid of ['a','b']){
    DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,`${uid}@example.test`);
    cookies[uid]='__Host-peakfade='+uid.repeat(64);
    DB.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(uid.repeat(64)),uid,NOW+100*86400000);
    apps[uid]=createApp({authenticate:async()=>({email:`${uid}@example.test`,verified:true}),now:()=>at});
  }
  apps.anonymous=createApp({authenticate:async()=>null,now:()=>at});
  const raw=(user,path='check-ins',method='GET',body,headers={})=>apps[user].fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{'Content-Type':'application/json',...(mode==='own'&&cookies[user]?{Cookie:cookies[user]}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB,AUTH_MODE:mode});
  const call=async(...args)=>{const r=await raw(...args);return {status:r.status,data:await r.json()};};
  return {DB,raw,call,setNow:value=>{at=value;}};
}
for(const mode of ['access','own'])test(`${mode}: exact quick time, fixed inclusive 15-minute window, independent merge, new rows and ownership`,async t=>{
  const h=await harness(t,mode),a=await h.call('a','check-ins','POST',quick({feeling:'Good'}));assert.equal(a.status,200);
  let row=(await h.call('a','check-ins/'+a.data.id)).data;
  assert.equal(row.occurred_at,new Date(NOW).toISOString());assert.equal(row.first_saved_at,row.occurred_at);assert.equal(row.hunger,null);
  h.setNow(NOW+14*60000);assert.equal((await h.call('a','check-ins','POST',quick({hunger:'none'}))).data.id,row.id);
  h.setNow(NOW+15*60000);assert.equal((await h.call('a','check-ins','POST',quick({readiness:'high'}))).data.id,row.id);
  row=(await h.call('a','check-ins/'+row.id)).data;assert.equal(row.feeling,'Good');assert.equal(row.hunger,'none');assert.equal(row.readiness,'high');assert.equal(row.first_saved_at,new Date(NOW).toISOString());assert.equal(row.occurred_at,new Date(NOW+15*60000).toISOString());
  h.setNow(NOW+15*60000+1);const next=await h.call('a','check-ins','POST',quick({cravings:'strong'}));assert.notEqual(next.data.id,row.id);
  assert.equal((await h.call('a')).data.length,2);assert.equal((await h.call('b','check-ins/'+row.id)).status,404);assert.deepEqual((await h.call('b')).data,[]);
  await h.call('b','check-ins/'+row.id,'DELETE');assert.equal((await h.call('a','check-ins/'+row.id)).status,200);
  assert.equal((await h.call('b','check-ins/'+row.id,'PUT',manual())).status,404);
  const state=(await h.call('a','bootstrap')).data;assert.equal(state.check_ins.length,2);assert.equal(state.feelings,undefined);assert.equal(state.daily_appetite,undefined);
});
test('quick retries are durable, payload reuse conflicts, clearing is optional and deleted rows stay deleted',async t=>{
  const h=await harness(t),body=quick({hunger:'none'}),saved=await h.call('a','check-ins','POST',body);
  h.setNow(NOW+3600000);assert.deepEqual(await h.call('a','check-ins','POST',body),saved);assert.equal((await h.call('a')).data.length,1);
  assert.equal((await h.call('a','check-ins','POST',{...body,hunger:'strong'})).status,409);
  await h.call('a','check-ins/'+saved.data.id,'DELETE');assert.deepEqual(await h.call('a','check-ins','POST',body),saved);assert.deepEqual((await h.call('a')).data,[]);
  const one=await h.call('a','check-ins','POST',quick({feeling:'OK',hunger:'none'}));
  await h.call('a','check-ins','POST',quick({feeling:null}));assert.equal((await h.call('a','check-ins/'+one.data.id)).data.hunger,'none');
  const clear=quick({hunger:null}),gone=await h.call('a','check-ins','POST',clear);assert.equal(gone.data.deleted,true);assert.deepEqual((await h.call('a')).data,[]);
  assert.deepEqual(await h.call('a','check-ins','POST',clear),gone);
});
test('manual creation and edits preserve seconds, allow copied unknown time, close quick coalescing and delete idempotently',async t=>{
  const h=await harness(t),body=manual(),created=await h.call('a','check-ins','POST',body);assert.equal(created.status,200);
  assert.deepEqual(await h.call('a','check-ins','POST',body),created);
  const path='check-ins/'+created.data.id,first=(await h.call('a',path)).data;
  const edit=manual({date:'2030-03-12',occurred_at:'2030-03-12T10:15:24.123Z',feeling:'Poor',readiness:null});
  assert.equal((await h.call('a',path,'PUT',edit)).status,200);
  const after=(await h.call('a',path)).data;assert.equal(after.local_date,'2030-03-12');assert.equal(after.occurred_at,edit.occurred_at);assert.equal(after.feeling,'Poor');assert.equal(after.readiness,null);assert.equal(after.first_saved_at,first.first_saved_at);
  assert.equal((await h.call('a',path,'PUT',manual({occurred_at:null}))).status,400);
  h.DB.sqlite.prepare('UPDATE check_ins SET occurred_at=NULL,time_not_set=1,first_saved_at=NULL WHERE id=?').run(created.data.id);
  assert.equal((await h.call('a',path,'PUT',manual({occurred_at:null}))).status,200);
  assert.equal((await h.call('a',path)).data.occurred_at,null);
  assert.equal((await h.call('a',path,'PUT',manual())).status,200);
  const q=await h.call('a','check-ins','POST',quick({hunger:'some'}));
  await h.call('a','check-ins/'+q.data.id,'PUT',manual());
  assert.notEqual((await h.call('a','check-ins','POST',quick({cravings:'some'}))).data.id,q.data.id);
  await h.call('a',path,'DELETE');assert.equal((await h.call('a',path,'DELETE')).status,200);assert.equal((await h.call('a',path,'PUT',manual())).status,404);
});
test('new check-ins reject invalid ratings, blank manual entries, dates, zones, future times and extra fields',async t=>{
  const {call}=await harness(t);
  for(const body of [quick({hunger:'None'}),quick({readiness:'powerful'}),quick({feeling:'OK',time:'12:00'}),quick({hunger:0}),quick({}),quick({hunger:'none',occurred_at:new Date(NOW).toISOString()}),manual({readiness:null}),manual({date:'2030-02-30'}),manual({timezone:'bad/zone'}),manual({occurred_at:'2031-01-01T00:00:00Z'}),manual({date:'2030-03-14'}),manual({occurred_at:null}),{...quick({readiness:'low'}),request_id:'bad'},null,[]])assert.equal((await call('a','check-ins','POST',body)).status,400,JSON.stringify(body));
  assert.equal((await call('anonymous','check-ins','POST',quick({feeling:'OK'}))).status,401);
  assert.equal((await call('a','check-ins','POST',quick({feeling:'OK'}),{Origin:'https://other.test'})).status,403);
  assert.equal((await call('a','check-ins','POST',quick({feeling:'OK'}),{'Content-Type':'text/plain'})).status,415);
  assert.deepEqual((await call('a')).data,[]);
});
test('fixed quick windows cross midnight and zone changes; entry-zone edits retain exact DST-fold identity',async t=>{
  const h=await harness(t);await h.call('a','settings','PUT',{timezone:'Europe/Copenhagen',time_format:'24'});
  h.setNow(Date.parse('2030-03-14T22:59:59.999Z'));const a=await h.call('a','check-ins','POST',quick({feeling:'OK'}));
  h.setNow(Date.parse('2030-03-14T23:00:00Z'));const b=await h.call('a','check-ins','POST',quick({feeling:'Good'}));assert.equal(a.data.id,b.data.id);
  assert.equal((await h.call('a','check-ins/'+b.data.id)).data.local_date,'2030-03-15');
  await h.call('a','settings','PUT',{timezone:'America/New_York',time_format:'24'});
  h.setNow(Date.parse('2030-03-14T23:00:01Z'));const c=await h.call('a','check-ins','POST',quick({hunger:'none'}));assert.equal(c.data.id,a.data.id);
  const current=(await h.call('a','check-ins/'+c.data.id)).data;assert.equal(current.local_date,'2030-03-14');assert.equal(current.timezone,'America/New_York');assert.equal(current.first_saved_at,'2030-03-14T22:59:59.999Z');
  const fold=manual({timezone:'America/New_York',date:'2029-11-04',occurred_at:'2029-11-04T06:30:31.456Z'});
  const f=await h.call('a','check-ins','POST',fold);assert.equal(f.status,200);assert.equal((await h.call('a','check-ins/'+f.data.id)).data.occurred_at,fold.occurred_at);
});
test('partial quick merges happen inside the transaction and failures roll back receipt and entry',async t=>{
  const h=await harness(t),first=await h.call('a','check-ins','POST',quick({hunger:'none'}));
  const batch=h.DB.batch;h.DB.batch=async statements=>{h.DB.sqlite.prepare('UPDATE check_ins SET cravings=? WHERE id=?').run('strong',first.data.id);h.DB.batch=batch;return batch(statements);};
  await h.call('a','check-ins','POST',quick({hunger:'some'}));assert.equal((await h.call('a','check-ins/'+first.data.id)).data.cravings,'strong');
  const before=h.DB.sqlite.prepare('SELECT * FROM check_ins').all(),receipts=h.DB.sqlite.prepare('SELECT * FROM check_in_saves').all();
  h.DB.sqlite.exec("CREATE TRIGGER fail_checkin_save BEFORE UPDATE ON check_in_saves BEGIN SELECT RAISE(ABORT,'synthetic late failure'); END");
  assert.equal((await h.call('a','check-ins','POST',quick({readiness:'high'}))).status,500);
  assert.deepEqual(h.DB.sqlite.prepare('SELECT * FROM check_ins').all(),before);assert.deepEqual(h.DB.sqlite.prepare('SELECT * FROM check_in_saves').all(),receipts);
});
test('0017 reconciles the union of legacy dates and every value without touching old rows or inventing observation times',t=>{
  const db=database({checkIns:false});t.after(()=>db.close());
  for(const uid of ['a','b'])db.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,uid+'@example.test');
  const feeling=[['a','2030-03-10','Good','Europe/Copenhagen','2030-03-10T09:00:00Z'],['a','2030-03-11','Poor','UTC','2030-03-11T09:00:00Z'],['b','2030-03-10','OK','UTC','2030-03-10T08:00:00Z']];
  const appetite=[['a','2030-03-10','none','strong','America/New_York','2030-03-10T10:00:00Z'],['a','2030-03-12',null,'some','UTC','2030-03-12T09:00:00Z'],['b','2030-03-10','strong',null,'UTC','2030-03-10T09:00:00Z']];
  for(const row of feeling)db.sqlite.prepare('INSERT INTO feelings VALUES(?,?,?,?,?)').run(...row);
  for(const row of appetite)db.sqlite.prepare('INSERT INTO daily_appetite VALUES(?,?,?,?,?,?)').run(...row);
  const tables=db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
  const before=Object.fromEntries(tables.map(name=>[name,db.sqlite.prepare('SELECT * FROM '+name).all()]));
  const schema=db.sqlite.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const sql=readFileSync(new URL('../migrations/0017_check_ins.sql',import.meta.url),'utf8');
  db.sqlite.exec('BEGIN');db.sqlite.exec(sql);db.sqlite.exec('ROLLBACK');assert.equal(db.sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='check_ins'").get().n,0);
  db.sqlite.exec('BEGIN');db.sqlite.exec(sql);db.sqlite.exec('COMMIT');
  for(const name of tables)assert.deepEqual(db.sqlite.prepare('SELECT * FROM '+name).all(),before[name],name);
  for(const object of schema)assert.deepEqual(db.sqlite.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name=?').get(object.name),object);
  const rows=db.sqlite.prepare('SELECT * FROM check_ins ORDER BY user_id,local_date').all();assert.equal(rows.length,4);
  for(const row of rows){const f=feeling.find(x=>x[0]===row.user_id&&x[1]===row.local_date),a=appetite.find(x=>x[0]===row.user_id&&x[1]===row.local_date);assert.equal(row.feeling,f?.[2]??null);assert.equal(row.hunger,a?.[2]??null);assert.equal(row.cravings,a?.[3]??null);assert.equal(row.readiness,null);assert.equal(row.time_not_set,1);assert.equal(row.occurred_at,null);assert.equal(row.first_saved_at,null);assert.equal(row.timezone,f?.[3]??a[4]);}
  assert.equal(rows.filter(r=>r.feeling!==null).length,feeling.length);assert.equal(rows.filter(r=>r.hunger!==null||r.cravings!==null).length,appetite.length);
  assert.throws(()=>db.sqlite.exec("UPDATE check_ins SET feeling=NULL,hunger=NULL,cravings=NULL,readiness=NULL"),/CHECK/);
  db.sqlite.exec("DELETE FROM users WHERE user_id='a'");assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM check_ins').get().n,1);assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('check-in CSV/JSON, legacy archive, spreadsheet guard and both deletion policies cover all owned data',async t=>{
  const h=await harness(t),a=await h.call('a','check-ins','POST',manual({hunger:'none'}));await h.call('b','check-ins','POST',quick({feeling:'Good'}));
  const archive=['a','2030-01-01','Poor','UTC','2030-01-01T12:00:00Z'];h.DB.sqlite.prepare('INSERT INTO feelings VALUES(?,?,?,?,?)').run(...archive);
  for(const resource of ['feelings','appetite'])for(const method of ['GET','PUT'])assert.equal((await h.call('a',resource+'/2030-01-01',method,method==='PUT'?{feeling:'Good',hunger:'none'}:undefined)).status,410);
  assert.deepEqual(Object.values(h.DB.sqlite.prepare('SELECT * FROM feelings').get()),archive);
  let response=await h.raw('a','export/check-ins.csv');assert.equal(response.status,200);assert.match(response.headers.get('Content-Disposition'),/peakfade-check-ins.csv/);
  const text=await response.text();assert.match(text,/"time_not_set","feeling","hunger","cravings","readiness"/);assert.match(text,/"0","","none","","ok"/);assert.doesNotMatch(text,/Good/);
  h.DB.sqlite.prepare('UPDATE check_ins SET occurred_at=NULL,time_not_set=1,id=? WHERE id=?').run('=1+1',a.data.id);
  const untimed=await (await h.raw('a','export/check-ins.csv')).text();assert.match(untimed,/"'=1\+1","",""/);
  const tables=(await h.call('a','export/data.json')).data.tables;assert.equal(tables.check_ins[0].id,'=1+1');assert.equal(tables.check_ins[0].occurred_at,null);assert.equal(tables.check_in_saves.length,1);assert.equal(tables.feelings.length,1);assert.equal(tables.login_sessions,undefined);
  const removed=await h.call('a','delete-entries','POST',{confirmation:'DELETE'});assert.equal(removed.data.counts.check_ins,1);assert.equal(removed.data.counts.check_in_saves,1);assert.equal((await h.call('b')).data.length,1);
  await h.call('a','check-ins','POST',quick({readiness:'low'}));const account=await h.call('a','delete-account','POST',{confirmation:'DELETE'});assert.equal(account.data.counts.check_ins,1);assert.equal(account.data.counts.check_in_saves,1);assert.equal((await h.call('b')).data.length,1);
});
