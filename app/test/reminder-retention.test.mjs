import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { cleanupReminderLog,REMINDER_LOG_CLEANUP_ROWS } from '../server/reminder-retention.js';
import { createApp } from '../server/worker.js';
import { runReminders,CATCH_UP_MS } from '../server/reminders.js';
import { REMINDER_DEFAULTS } from '../public/lib/reminders.js';
const DAY=86400000,NOW=Date.parse('2030-06-14T12:00:00Z');
const finalStates=['claimed','sent','unknown','expired','capped','cancelled'];
const add=(db,{key,kind='coach',state='sent',expires=NOW-91*DAY,claimed=null,target='email'})=>db.sqlite.prepare('INSERT INTO reminder_deliveries(user_id,event_key,target,kind,due_at,expires_at,state,claimed_at) VALUES(?,?,?,?,?,?,?,?)').run('owner',key,target,kind,expires-900000,expires,state,claimed);
function basic(t){const db=database();t.after(()=>db.close());db.sqlite.exec("INSERT INTO users(user_id,email) VALUES('owner','owner@example.test')");return db;}
test('every terminal state/kind: 89 and exactly 90 days retained, 91 days deleted; pending and recent claims untouched',async t=>{
  const db=basic(t);
  for(const state of finalStates)for(const kind of ['reminder','again','coach','supply'])for(const age of [89,90,91])add(db,{key:`${kind}:${state}:${age}`,state,kind,expires:NOW-age*DAY});
  add(db,{key:'pending',state:'pending',expires:NOW-200*DAY});add(db,{key:'recent-claim',claimed:NOW-89*DAY});
  const result=await cleanupReminderLog(db,NOW);assert.equal(result.deleted,finalStates.length*4);
  const rows=db.sqlite.prepare('SELECT event_key FROM reminder_deliveries').all().map(r=>r.event_key);
  assert.equal(rows.filter(k=>k.endsWith(':91')).length,0);assert.equal(rows.filter(k=>k.endsWith(':90')).length,24);assert.ok(rows.includes('pending'));assert.ok(rows.includes('recent-claim'));
  assert.equal(db.sqlite.prepare('SELECT count(*) n FROM reminder_delivery_keys').get().n,12);
  // Transport failures in this schema are terminal unknown/expired outcomes,
  // not a stored failed state. Keep the existing state CHECK unchanged.
  assert.throws(()=>add(db,{key:'failed',state:'failed'}),/CHECK/);
});
test('cleanup is bounded, deterministic, repeatable and atomic if deletion fails',async t=>{
  const db=basic(t);for(let i=0;i<REMINDER_LOG_CLEANUP_ROWS+3;i++)add(db,{key:'old-'+String(i).padStart(3,'0'),kind:'reminder'});
  db.sqlite.exec("CREATE TEMP TRIGGER fail_cleanup BEFORE DELETE ON main.reminder_deliveries BEGIN SELECT RAISE(ABORT,'fixture rollback'); END");
  await assert.rejects(cleanupReminderLog(db,NOW),/fixture rollback/);assert.equal(db.sqlite.prepare('SELECT count(*) n FROM reminder_delivery_keys').get().n,0);
  db.sqlite.exec('DROP TRIGGER fail_cleanup');
  assert.equal((await cleanupReminderLog(db,NOW)).deleted,100);assert.equal((await cleanupReminderLog(db,NOW)).deleted,3);assert.equal((await cleanupReminderLog(db,NOW)).deleted,0);
  assert.equal(db.sqlite.prepare('SELECT count(*) n FROM reminder_delivery_keys').get().n,103);
});
async function scheduler(t){
  const DB=database();t.after(()=>DB.close());let at=NOW,sent=0;
  const fetcher=async()=>{sent++;return Response.json({data:{succeeded:1,failed:0,failures:[]}});};
  const env={DB,SMTP2GO_API_KEY:'synthetic-test',COACH_APP_ROOT:'https://app.peakfade.com/'};
  const app=createApp({authenticate:async()=>({email:'owner@example.test',verified:true}),now:()=>at,reminderFetch:fetcher});
  const call=async(path,method='GET',body)=>{const r=await app.fetch(new Request('https://app.peakfade.com/api/'+path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),env);const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;};
  await call('bootstrap');const uid=DB.sqlite.prepare('SELECT user_id FROM users').get().user_id;
  await call('reminders','PUT',{...REMINDER_DEFAULTS,enabled:1,channel:'email',coach_changes:1,supply_low:1});
  return {DB,call,uid,set:v=>at=v,sent:()=>sent,tick:()=>runReminders(env,{now:()=>at,fetcher,log(){}})};
}
test('a sent occurrence moved 91 days later cannot notify again after cleanup; a new occurrence still can',async t=>{
  const h=await scheduler(t);
  const input={medication_id:'ozempic',rule:'interval',interval_days:90,local_time:'12:00',timezone:'UTC',start_date:'2030-06-14',dose:1};
  const plan=await h.call('plans','POST',input);await h.tick();assert.equal(h.sent(),1);
  const later=NOW+91*DAY+CATCH_UP_MS+1;h.set(later);assert.equal((await cleanupReminderLog(h.DB,later)).deleted,1);
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM reminder_delivery_keys').get().n,1);
  const date=new Date(later).toISOString().slice(0,10);
  await h.call('occurrences/'+plan.id+':2030-06-14','PUT',{action:'move',date,time:'12:16'});
  h.set(Date.parse(date+'T12:16:00Z'));await h.tick();await h.tick();assert.equal(h.sent(),1);
  await h.call('plans','POST',{...input,start_date:date,local_time:'12:16'});await h.tick();assert.equal(h.sent(),2);
});
test('pruning old coach notices preserves the current day guard and permits only one new day notice',async t=>{
  const h=await scheduler(t),event=(id,at)=>h.DB.sqlite.prepare("INSERT INTO reminder_events(user_id,id,kind,occurred_at) VALUES(?,?,'coach',?)").run(h.uid,id,at);
  event('old',NOW);await h.tick();assert.equal(h.sent(),1);
  const later=NOW+91*DAY+CATCH_UP_MS+1;h.set(later);assert.equal((await cleanupReminderLog(h.DB,later)).deleted,1);
  event('new',later);await h.tick();assert.equal(h.sent(),2);await cleanupReminderLog(h.DB,later);
  event('same-day',later+1);h.set(later+1);await h.tick();await h.tick();assert.equal(h.sent(),2);
});
test('supply first-use marker survives log cleanup, deleting and relogging the dose cannot send again',async t=>{
  const h=await scheduler(t),supply=await h.call('vials','POST',{type:'Pen',name:'Test pen',medication_id:'ozempic',total_mg:4,total_ml:3});
  const dose={occurred_at:new Date(NOW).toISOString(),medication_id:'ozempic',dose:1,site_id:'site-1',vial_id:supply.id};
  const first=await h.call('jabs','POST',dose);
  // SQLite trigger uses wall-clock seconds; pin its synthetic event to our clock.
  h.DB.sqlite.prepare('UPDATE reminder_events SET occurred_at=?').run(NOW);
  await h.tick();assert.equal(h.sent(),1);
  const marker=h.DB.sqlite.prepare('SELECT * FROM reminder_supply_starts').all();
  const later=NOW+91*DAY+CATCH_UP_MS+1;h.set(later);assert.equal((await cleanupReminderLog(h.DB,later)).deleted,1);
  assert.deepEqual(h.DB.sqlite.prepare('SELECT * FROM reminder_supply_starts').all(),marker);
  await h.call('jabs/'+first.id,'DELETE');await h.call('jabs','POST',{...dose,occurred_at:new Date(later).toISOString()});await h.tick();assert.equal(h.sent(),1);
  await h.call('delete-entries','POST',{confirmation:'DELETE'});assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM reminder_delivery_keys').get().n,0);
});
