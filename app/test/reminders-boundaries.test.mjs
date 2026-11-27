import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { populated0017,insert,snapshot,NOW,currentRetention } from './coach-fixtures.mjs';
import { createApp } from '../server/worker.js';
import { runReminders,pushMessage,REMINDER_TABLES } from '../server/reminders.js';
import { REMINDER_DEFAULTS } from '../public/lib/reminders.js';
import { OPERATION_INVENTORY } from '../server/operation-inventory.js';
const sql=name=>readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8');
const LINK='11111111-1111-4111-8111-111111111111';
function fixture(t){
  const DB=populated0017(t);DB.sqlite.exec(sql('0018_coach_access.sql'));DB.sqlite.exec(sql('0019_reminders.sql'));DB.sqlite.exec(sql('0020_account_email.sql'));
  insert(DB.sqlite,'users',{user_id:'coach',email:'coach@example.test'});
  currentRetention(DB);
  insert(DB.sqlite,'coach_links',{id:LINK,owner_id:'a',coach_id:'coach',shared_name:'Alex',private_label:'Trainer',can_plan:1,picker_code:'K4P8',actor_ref:'C7Q2',created_at:NOW});
  const calls=[],env={DB,SMTP2GO_API_KEY:'synthetic',COACH_APP_ROOT:'https://app.peakfade.com/'};
  let at=NOW;
  const app=createApp({authenticate:async r=>({email:r.headers.get('Test-Actor')??'a@example.test',verified:true}),now:()=>at,reminderFetch:async(url,init)=>{calls.push({url,init});return Response.json({data:{succeeded:1,failed:0,failures:[]}});}});
  const call=async(path,method='GET',body,{coach=false,actor}={})=>{
    const revision=DB.sqlite.prepare("SELECT revision FROM coach_subject_versions WHERE user_id='a'").get()?.revision??0;
    const response=await app.fetch(new Request('https://app.peakfade.com/api/'+path,{method,headers:{'Content-Type':'application/json','Test-Actor':actor??(coach?'coach@example.test':'a@example.test'),...(coach?{'X-Peakfade-Context':'coach:'+LINK,'X-Peakfade-Request':crypto.randomUUID(),'X-Peakfade-Link-Version':'1','X-Peakfade-Revision':String(revision)}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
    return {status:response.status,data:await response.json()};
  };
  return {DB,call,calls,tick:()=>app.scheduled({},env),setTime:value=>{at=value;}};
}
test('0019 preserves every old value and schema object, and transactional rollback restores the baseline',t=>{
  const DB=populated0017(t),db=DB.sqlite;db.exec(sql('0018_coach_access.sql'));
  db.exec('UPDATE settings SET reminder_email=1,reminder_lead_minutes=60');
  const before=snapshot(db),schema=db.prepare('SELECT * FROM sqlite_master ORDER BY name').all();
  db.exec('BEGIN');db.exec(sql('0019_reminders.sql'));db.exec('ROLLBACK');assert.deepEqual(snapshot(db),before);
  db.exec('BEGIN');db.exec(sql('0019_reminders.sql'));db.exec('COMMIT');
  for(const [table,rows] of Object.entries(before))assert.deepEqual(snapshot(db)[table],rows,table);
  for(const object of schema)assert.deepEqual(db.prepare('SELECT * FROM sqlite_master WHERE name=?').get(object.name),object,object.name);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);assert.equal(db.prepare('SELECT count(*) n FROM reminder_preferences').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM reminder_supply_starts').get().n,8);
  const additions=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name).filter(name=>!Object.hasOwn(before,name));assert.deepEqual(additions.sort(),REMINDER_TABLES.filter(name=>name!=='reminder_delivery_keys').sort());
  assert.doesNotMatch(sql('0019_reminders.sql'),/\b(?:DROP|ALTER)\s+(?:TABLE|TRIGGER|INDEX)\b/i);
});
test('coaches cannot read or write any followed reminder operation; previous classifications stay unchanged',async t=>{
  const h=fixture(t);
  assert.equal((await h.call('reminders','PUT',{...REMINDER_DEFAULTS,channel:'email',coach_changes:1})).status,200);
  for(const can_plan of [0,1]){
    h.DB.sqlite.prepare('UPDATE coach_links SET can_plan=?').run(can_plan);
    const before=snapshot(h.DB.sqlite);
    for(const [path,method,body] of [['reminders','GET'],['reminders','PUT',{}],['plan-reminders/plan','PUT',{enabled:0}],['push-subscriptions','POST',{}],['push-subscriptions/other','DELETE']]){
      const r=await h.call(path,method,body,{coach:true});assert.equal(r.status,403,path);assert.equal(r.data.code,'COACH_ACTION_DENIED');
    }
    assert.deepEqual(snapshot(h.DB.sqlite),before);
  }
  const classifications=Object.fromEntries(OPERATION_INVENTORY.filter(r=>r.id.startsWith('reminders.')||r.id.startsWith('plan-reminders.')||r.id.startsWith('push-subscriptions.')).map(r=>[r.id,r.operationClass]));
  assert.deepEqual(classifications,{'reminders.read':'self_read','reminders.write':'owner_write','plan-reminders.write':'owner_write','push-subscriptions.create':'owner_write','push-subscriptions.delete':'owner_write'});
  assert.equal((await h.call('plan-reminders/plan','PUT',{enabled:0},{actor:'coach@example.test'})).status,404);
  assert.equal(h.DB.sqlite.prepare("SELECT enabled FROM reminder_plan_settings WHERE user_id='a' AND plan_id='plan'").get().enabled,1);
});
test('only Planning coach plan/occurrence changes enqueue, one neutral notification per Settings day',async t=>{
  const h=fixture(t);await h.call('reminders','PUT',{...REMINDER_DEFAULTS,channel:'email',coach_changes:1});
  const p={medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'10:00',timezone:'Europe/Copenhagen',start_date:'2030-03-20',dose:1};
  await h.call('plans','POST',p);assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM reminder_events').get().n,0);
  h.DB.sqlite.prepare('UPDATE coach_links SET can_plan=0').run();assert.equal((await h.call('plans','POST',p,{coach:true})).status,403);
  h.DB.sqlite.prepare('UPDATE coach_links SET can_plan=1').run();
  const created=await h.call('plans','POST',p,{coach:true});assert.equal(created.status,201);
  const revised=await h.call('plans/'+created.data.id,'PUT',{plan:{...p,dose:2}},{coach:true});assert.equal(revised.status,200);
  for(const body of [{action:'move',date:'2030-03-21',time:'10:00'},{action:'skip'},{action:'reset'}])assert.equal((await h.call('occurrences/'+revised.data.id+':2030-03-20','PUT',body,{coach:true})).status,200);
  assert.equal((await h.call('plans/'+revised.data.id,'PUT',{action:'end'},{coach:true})).status,200);
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM reminder_events').get().n,6);
  for(let i=0;i<6;i++)await h.tick();assert.equal(h.calls.length,1);assert.equal(JSON.parse(h.calls[0].init.body).to[0],'a@example.test');assert.match(h.calls[0].init.body,/A coach changed your plan/);
  h.setTime(NOW+86400000);await h.call('plans','POST',p,{coach:true});await h.tick();assert.equal(h.calls.length,2);
});
test('push details are opt-in, coach text stays fixed, and each kind has neutral fallback',()=>{
  const job={kind:'reminder',event_key:'r',scheduled_at:Date.parse('2030-03-14T08:00:00Z'),dose:25};
  const details={medicine:'Enclomiphene',timezone:'UTC',item:'Needles'};
  assert.equal(pushMessage(job,REMINDER_DEFAULTS,details).body,'Something you planned is due');
  assert.equal(pushMessage(job,{...REMINDER_DEFAULTS,full_details:1},details).body,'Enclomiphene 25 mg at 08:00. Did you take it?');
  assert.equal(pushMessage({...job,kind:'again'},{...REMINDER_DEFAULTS,text_index:2},details).body,'Time to check Peakfade');
  assert.equal(pushMessage({...job,kind:'coach'},{...REMINDER_DEFAULTS,full_details:1},details).body,'A coach changed your plan');
  assert.equal(pushMessage({...job,kind:'supply'},REMINDER_DEFAULTS,details).body,"You've started your last one");
  assert.equal(pushMessage({...job,kind:'supply'},{...REMINDER_DEFAULTS,full_details:1},details).body,"You've started your last one: Needles");
});
test('detailed pushes name the medicine without its catalog strength list',()=>{
  const job={kind:'reminder',event_key:'r',scheduled_at:Date.parse('2030-03-14T08:00:00Z'),dose:6},on={...REMINDER_DEFAULTS,full_details:1};
  for(const [medicine,name] of [['Rybelsus 1.5/4/9 mg','Rybelsus'],['Rybelsus 3/7/14 mg','Rybelsus'],['Oral semaglutide (3/7/14 mg tablets)','Oral semaglutide'],['Ozempic','Ozempic'],['Wegovy 2.4 mg','Wegovy 2.4 mg'],['Needles 4/5 mm','Needles 4/5 mm']])
    assert.equal(pushMessage(job,on,{medicine,timezone:'UTC'}).body,`${name} 6 mg at 08:00. Did you take it?`,medicine);
  assert.equal(pushMessage({...job,kind:'supply'},on,{item:'Rybelsus 3/7/14 mg'}).body,"You've started your last one: Rybelsus");
  assert.equal(pushMessage({...job,kind:'supply'},on,{item:'Pen 0.5/1 mg'}).body,"You've started your last one: Pen");
  assert.equal(pushMessage(job,REMINDER_DEFAULTS,{medicine:'Rybelsus 1.5/4/9 mg'}).body,'Something you planned is due');
});
test('failed multi-supply creation rolls back every insert',async t=>{
  const h=fixture(t);await h.call('reminders');const before=snapshot(h.DB.sqlite);
  h.DB.sqlite.exec("CREATE TRIGGER synthetic_supply_failure BEFORE INSERT ON vials WHEN (SELECT count(*) FROM vials WHERE name='Atomic test')=1 BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
  const r=await h.call('vials','POST',{type:'Other',name:'Atomic test',pieces:10,how_many:3});assert.equal(r.status,500);assert.deepEqual(snapshot(h.DB.sqlite),before);
});
