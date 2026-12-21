import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { logsApi } from '../server/logs-api.js';
import { hash } from '../server/own-login.js';
import { OWNED_TABLES } from '../server/export.js';
import { DELETE_ORDER, ENTRY_DELETE_TABLES } from '../server/delete-data.js';
const NOW=Date.parse('2030-03-14T23:30:00Z');
async function harness(t,mode='access') {
  const DB=database();t.after(()=>DB.close());let at=NOW;
  const apps={},cookies={};
  for(const uid of ['a','b']){
    DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,`${uid}@example.test`);
    const token=uid.repeat(64);cookies[uid]='__Host-peakfade='+token;
    DB.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(token),uid,NOW+86400000*100);
    apps[uid]=createApp({authenticate:async()=>({email:`${uid}@example.test`,verified:true}),now:()=>at});
  }
  apps.anonymous=createApp({authenticate:async()=>null,now:()=>at});
  const env={DB,AUTH_MODE:mode};
  const raw=(user,path='appetite',method='GET',body,headers={})=>apps[user].fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{'Content-Type':'application/json',...(mode==='own'&&cookies[user]?{Cookie:cookies[user]}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
  const call=async(...args)=>{const r=await raw(...args);return {status:r.status,headers:r.headers,data:await r.json()};};
  return {DB,raw,call,setNow:value=>{at=value;}};
}
for(const mode of ['access','own'])test(`${mode}: legacy appetite routes are retired and archive rows stay owned, exportable and deletable`,async t=>{
  const h=await harness(t,mode);
  for(const uid of ['a','b'])h.DB.sqlite.prepare('INSERT INTO daily_appetite VALUES(?,?,?,?,?,?)').run(uid,'2030-03-14','none','strong','UTC',new Date(NOW).toISOString());
  const before=h.DB.sqlite.prepare('SELECT * FROM daily_appetite').all();
  for(const method of ['GET','PUT','POST','DELETE'])assert.equal((await h.call('a','appetite/2030-03-14',method,method==='PUT'||method==='POST'?{hunger:'strong'}:undefined)).status,410);
  assert.deepEqual(h.DB.sqlite.prepare('SELECT * FROM daily_appetite').all(),before);
  assert.equal((await h.call('a','bootstrap')).data.daily_appetite,undefined);
  assert.equal((await h.call('a','export/data.json')).data.tables.daily_appetite.length,1);
  assert.equal((await h.call('a','delete-entries','POST',{confirmation:'DELETE'})).data.counts.daily_appetite,1);
  assert.equal(h.DB.sqlite.prepare("SELECT count(*) AS n FROM daily_appetite WHERE user_id='b'").get().n,1);
  assert.ok(OWNED_TABLES.includes('daily_appetite'));assert.ok(ENTRY_DELETE_TABLES.includes('daily_appetite'));assert.ok(DELETE_ORDER.indexOf('daily_appetite')<DELETE_ORDER.indexOf('users'));
});
test('retired appetite routes keep authentication, origin and body-type guards before refusing writes',async t=>{
  const {call,DB}=await harness(t),path='appetite/2030-03-14';
  assert.equal((await call('anonymous',path,'PUT',{hunger:'some'})).status,401);
  for(const headers of [{Origin:'https://other.test'},{'Sec-Fetch-Site':'cross-site'}])assert.equal((await call('a',path,'PUT',{hunger:'some'},headers)).status,403);
  assert.equal((await call('a',path,'PUT',{hunger:'some'},{'Content-Type':'text/plain'})).status,415);
  for(const body of [{},{hunger:'None'},{hunger:'some'},null,[]])assert.equal((await call('a',path,'PUT',body)).status,410);
  assert.equal(DB.sqlite.prepare('SELECT count(*) AS n FROM daily_appetite').get().n,0);
});
test('legacy local dates and zones are archival values, never reinterpreted or updated by a stale daily client',async t=>{
  const {call,DB}=await harness(t);
  DB.sqlite.prepare('INSERT INTO daily_appetite VALUES(?,?,?,?,?,?)').run('a','2030-03-15','some',null,'Europe/Copenhagen','2030-03-14T23:30:00Z');
  const before=DB.sqlite.prepare('SELECT * FROM daily_appetite').all();
  await call('a','settings','PUT',{timezone:'America/New_York',time_format:'24'});
  assert.equal((await call('a','appetite/2030-03-15','PUT',{cravings:'strong'})).status,410);
  assert.deepEqual(DB.sqlite.prepare('SELECT * FROM daily_appetite').all(),before);
});
test('direct legacy API dispatch refuses before reaching any database read or write',async()=>{
  const db={prepare(){assert.fail('Retired route accessed legacy table');},batch(){assert.fail('Retired route wrote legacy table');}};
  for(const resource of ['appetite','feelings'])await assert.rejects(logsApi({request:{method:'PUT'},db,uid:'a',resource,id:'2030-03-14',body:{hunger:'some'},now:()=>NOW}),e=>e.status===410);
});
test('archival appetite CSV and lossless version-3 JSON retain owned rows, nulls and the formula guard',async t=>{
  const {DB,call,raw}=await harness(t);
  const sql='INSERT INTO daily_appetite(user_id,local_date,hunger,cravings,timezone,updated_at) VALUES(?,?,?,?,?,?)';
  DB.sqlite.prepare(sql).run('a','2030-03-14','none','strong','UTC',new Date(NOW).toISOString());
  DB.sqlite.prepare(sql).run('b','2030-03-13','some',null,'UTC',new Date(NOW).toISOString());
  const response=await raw('a','export/appetite.csv');assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');assert.match(response.headers.get('Content-Disposition'),/peakfade-appetite.csv/);
  const csv=await response.text();assert.ok(csv.startsWith('"local_date","hunger","cravings","entry_timezone","updated_at_utc","updated_at_local","timezone"\r\n'));assert.match(csv,/"2030-03-14","none","strong"/);assert.doesNotMatch(csv,/2030-03-13/);
  assert.equal((await call('a','export/data.json')).data.format_version,10);
  const hazards=['=1+1',' +SUM(1)','-1','@SUM(1)','\ttext',' \rtext','\ntext'];
  for(const text of hazards)DB.sqlite.prepare(sql).run('a',text,'some',null,text,new Date(NOW).toISOString());
  DB.sqlite.prepare(sql).run('a','ordinary','none',null,'UTC',new Date(NOW).toISOString());
  const guarded=await (await raw('a','export/appetite.csv')).text();
  for(const text of hazards)assert.ok(guarded.includes('"\''+text+'"'),JSON.stringify(text));
  assert.ok(guarded.includes('"ordinary","none","","UTC"'));
  const tables=(await call('a','export/data.json')).data.tables;
  assert.deepEqual(tables.daily_appetite,DB.sqlite.prepare("SELECT * FROM daily_appetite WHERE user_id='a'").all().map(r=>({...r})));
  assert.ok(!Object.hasOwn(tables,'login_sessions'));assert.equal((await raw('a','export/appetite.csv','POST',{})).status,405);
});
