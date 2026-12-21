import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { REMINDER_DEFAULTS,validateReminders } from '../public/lib/reminders.js';
import { reminderPlan,reminderCandidates,runReminders,CATCH_UP_MS,REMINDER_TABLES } from '../server/reminders.js';
import { occurrences } from '../public/lib/planner.js';
import { clearWallCache } from '../public/lib/planner.js';
import { hash,SESSION_COOKIE } from '../server/own-login.js';
import { REMINDER_PRIVATE_TABLES } from '../server/reminders.js';

const BASE=Date.parse('2030-03-14T12:00:00Z');
const pub='BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const priv='yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
const sub={endpoint:'https://web.push.apple.com/test',keys:{p256dh:'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',auth:'BTBZMqHH6r4Tts7J_aSIgg'}};
// app: further createApp options (dose-text-1 turns the combination switch on, as CP3's tests do).
async function harness(t,{time=BASE,transport,own=false,app:options={}}={}) {
  const DB=database();t.after(()=>DB.close());
  // D1 serializes whole transactions, unlike overlapping BEGIN calls on this
  // single SQLite connection. Keep real SQL/rollback while modeling that gate.
  const batch=DB.batch.bind(DB);let tail=Promise.resolve();DB.batch=ops=>{const result=tail.then(()=>batch(ops));tail=result.catch(()=>{});return result;};
  const calls=[],env={DB,SMTP2GO_API_KEY:'synthetic-test',COACH_APP_ROOT:'https://app.peakfade.com/',VAPID_PUBLIC_KEY:pub,VAPID_PRIVATE_KEY:priv,VAPID_SUBJECT:'mailto:support@peakfade.com'};
  const fetcher=async(url,init)=>{calls.push({url,init});return transport?transport(url,init):new Response(JSON.stringify({data:{succeeded:1,failed:0,failures:[]}}),{status:url.includes('smtp2go')?200:201});};
  const app=createApp({authenticate:async()=>({email:'owner@example.test',verified:true}),now:()=>time,reminderFetch:fetcher,...options});
  const api=async(path,method='GET',body,headers={})=>{
    // dose-enable-1: as the app calls (session.js), with its capability header.
    const response=await app.fetch(new Request('https://app.peakfade.com/api/'+path,{method,headers:{'Content-Type':'application/json','X-Peakfade-Capabilities':'combination-1',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
    return {status:response.status,data:await response.json()};
  };
  assert.equal((await api('bootstrap')).status,200);
  const uid=DB.sqlite.prepare('SELECT user_id FROM users').get().user_id;
  const prefs=async p=>{const r=await api('reminders','PUT',{...REMINDER_DEFAULTS,enabled:1,channel:'email',...p});assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
  const plan=async changes=>{const r=await api('plans','POST',{medication_id:'ozempic',rule:'interval',interval_days:1,local_time:'12:01',timezone:'UTC',start_date:'2030-03-14',dose:1,...changes});assert.equal(r.status,201,JSON.stringify(r.data));return r.data;};
  const tick=()=>app.scheduled({},env);
  return {DB,env,app,api,uid,prefs,plan,tick,calls,now:()=>time,setTime:value=>{time=typeof value==='string'?Date.parse(value):value;},fetcher};
}
test('new and existing accounts default off; channel, lead and preset options are closed sets',async t=>{
  const h=await harness(t),state=(await h.api('reminders')).data;assert.deepEqual(state.preferences,REMINDER_DEFAULTS);assert.equal(state.email_capped,false);
  await h.plan();await h.tick();assert.equal(h.calls.length,0);
  for(const channel of ['push','email','both'])for(const lead_minutes of [0,15,60])assert.equal((await h.prefs({channel,lead_minutes})).preferences.lead_minutes,lead_minutes);
  for(const bad of [{channel:'sms'},{lead_minutes:30},{lead_minutes:'15'},{text_index:3},{enabled:true},{own_text:'hello'}])assert.equal((await h.api('reminders','PUT',{...REMINDER_DEFAULTS,...bad})).status,400);
  assert.equal(validateReminders({}).lead_minutes,0);
});
for(const [channel,wantEmail,wantPush] of [['email',1,0],['push',0,1],['both',1,1]])test(`${channel}: only selected channels send once`,async t=>{
  const h=await harness(t);await h.prefs({channel});await h.plan();assert.equal((await h.api('push-subscriptions','POST',sub)).status,200);
  await h.tick();assert.equal(h.calls.length,0);h.setTime(BASE+60000);await h.tick();await h.tick();
  assert.equal(h.calls.filter(c=>c.url.includes('smtp2go')).length,wantEmail);assert.equal(h.calls.filter(c=>c.url.includes('apple')).length,wantPush);
});
for(const lead of [0,15,60])test(`lead ${lead}: planned instant matches existing expansion and fires at chosen offset`,async t=>{
  const h=await harness(t);await h.prefs({lead_minutes:lead});const p=await h.plan({local_time:'14:00'});
  await h.tick();const due=BASE+2*3600000-lead*60000;h.setTime(due-1);await h.tick();assert.equal(h.calls.length,0);
  h.setTime(due);await h.tick();assert.equal(h.calls.length,1);
  const row=h.DB.sqlite.prepare("SELECT * FROM reminder_deliveries WHERE state='sent'").get();assert.equal(row.scheduled_at,BASE+2*3600000);assert.equal(row.due_at,due);
});
test('per-plan switch suppresses only that plan and carries through a replacement',async t=>{
  const h=await harness(t);await h.prefs({});const a=await h.plan(),b=await h.plan();
  assert.equal((await h.api('plan-reminders/'+a.id,'PUT',{enabled:0})).status,200);
  const changed=await h.api('plans/'+a.id,'PUT',{plan:{medication_id:'ozempic',rule:'interval',interval_days:1,local_time:'12:01',timezone:'UTC',start_date:'2030-03-14',dose:2}});assert.equal(changed.status,200);
  assert.equal(h.DB.sqlite.prepare('SELECT enabled FROM reminder_plan_settings WHERE plan_id=?').get(changed.data.id).enabled,0);
  h.setTime(BASE+60000);for(let i=0;i<4;i++)await h.tick();assert.equal(h.calls.length,1);
  assert.match(h.DB.sqlite.prepare("SELECT event_key FROM reminder_deliveries WHERE state='sent'").get().event_key,new RegExp(b.id));
});
test('remind again is off by default, once at +2h, and cancelled by skip or linked answer',async t=>{
  const h=await harness(t);await h.prefs({again:1});const p=await h.plan();await h.tick();h.setTime(BASE+60000);await h.tick();assert.equal(h.calls.length,1);
  h.setTime(BASE+60000+2*3600000);await h.tick();await h.tick();assert.equal(h.calls.length,2);
  const next=h.DB.sqlite.prepare("SELECT count(*) AS n FROM reminder_deliveries WHERE kind='again' AND state='sent'").get();assert.equal(next.n,1);
  h.setTime(BASE);const b=await h.plan();await h.tick();await h.api('occurrences/'+b.id+':2030-03-14','PUT',{action:'skip'});
  h.setTime(BASE+60000+2*3600000);await h.tick();await h.tick();assert.equal(h.calls.length,2);
});
test('answered and linked slots never send, including parent revision links',async t=>{
  const h=await harness(t);await h.prefs({again:1});const p=await h.plan();
  h.setTime(BASE+60000);
  const result=await h.api('occurrences/'+p.id+':2030-03-14','POST',{jab:{occurred_at:new Date(h.now()).toISOString(),medication_id:'ozempic',dose:1,site_id:'site-1',notes:''}});assert.equal(result.status,201,JSON.stringify(result.data));
  await h.tick();h.setTime(BASE+60000+2*3600000);await h.tick();assert.equal(h.calls.length,0);
  const revised=await h.api('plans/'+p.id,'PUT',{plan:{medication_id:'ozempic',rule:'interval',interval_days:1,local_time:'15:00',timezone:'UTC',start_date:'2030-03-14',dose:1}});assert.equal(revised.status,200);
  h.setTime('2030-03-14T15:00:00Z');await h.tick();await h.tick();assert.equal(h.calls.length,0);
});
test('moved-in slots use new times, skipped and ended slots cancel pending work',async t=>{
  const h=await harness(t);await h.prefs({});const p=await h.plan({start_date:'2030-01-01',local_time:'12:01'});
  await h.tick();assert.equal((await h.api('occurrences/'+p.id+':2030-01-02','PUT',{action:'move',date:'2030-03-14',time:'12:02'})).status,200);
  assert.equal((await h.api('occurrences/'+p.id+':2030-03-14','PUT',{action:'skip'})).status,200);
  h.setTime(BASE+60000);await h.tick();assert.equal(h.calls.length,0);h.setTime(BASE+120000);await h.tick();assert.equal(h.calls.length,1);
  await h.api('plans/'+p.id,'PUT',{action:'end'});h.setTime(BASE+86400000+60000);await h.tick();assert.equal(h.calls.length,1);
});
test('DST fold and gap candidates are exactly the existing Plan occurrences',async t=>{
  const h=await harness(t,{time:Date.parse('2030-03-30T00:00:00Z')});await h.prefs({});
  const p=await h.plan({start_date:'2030-03-30',timezone:'Europe/Copenhagen',local_time:'02:30'});
  h.setTime('2030-03-31T00:00:00Z');const s=await reminderPlan(h.DB,h.uid,p.id);
  assert.equal(reminderCandidates(s,h.now()).some(e=>e.original_date==='2030-03-31'),false);
  for(const fold of ['earlier','later']){
    const q=await h.plan({start_date:'2030-10-27',timezone:'Europe/Copenhagen',local_time:'02:30',fold});h.setTime('2030-10-27T00:00:00Z');
    const snap=await reminderPlan(h.DB,h.uid,q.id),event=reminderCandidates(snap,h.now()).find(e=>e.original_date==='2030-10-27');
    assert.equal(event.scheduled_at,Date.parse(fold==='earlier'?'2030-10-27T00:30:00Z':'2030-10-27T01:30:00Z'));
    const same=occurrences({plans:[snap.plan],occurrence_overrides:snap.overrides},h.now(),h.now()+86400000).find(o=>o.original_date==='2030-10-27');assert.equal(event.scheduled_at,same.at);
  }
});
for(const offset of [CATCH_UP_MS,CATCH_UP_MS+1])test(`catch-up boundary +${offset}ms`,async t=>{
  const h=await harness(t);await h.prefs({});await h.plan();await h.tick();h.setTime(BASE+60000+offset);await h.tick();assert.equal(h.calls.length,offset===CATCH_UP_MS?1:0);
});
test('overlapping cron runs, retries and ambiguous failure never repeat an attempted email',async t=>{
  const h=await harness(t,{transport:async()=>{throw new Error('synthetic lost response');}});await h.prefs({});await h.plan();await h.tick();h.setTime(BASE+60000);
  await Promise.all([h.tick(),h.tick(),h.tick()]);await h.tick();assert.equal(h.calls.length,1);
  assert.equal(h.DB.sqlite.prepare("SELECT state FROM reminder_deliveries WHERE claimed_at IS NOT NULL").get().state,'unknown');
  assert.equal(h.DB.sqlite.prepare('SELECT count FROM reminder_email_days').get().count,1);
});
test('daily email cap spans all kinds and uses Settings-zone midnight; push continues',async t=>{
  const h=await harness(t,{time:Date.parse('2030-03-14T22:58:00Z')});await h.prefs({channel:'both',coach_changes:1,supply_low:1});
  h.DB.sqlite.prepare("UPDATE settings SET timezone='Europe/Copenhagen'").run();await h.api('push-subscriptions','POST',sub);
  h.DB.sqlite.prepare('INSERT INTO reminder_email_days VALUES(?,?,?)').run(h.uid,'2030-03-14',9);
  const p=await h.plan({local_time:'22:59'});await h.tick();h.setTime('2030-03-14T22:59:00Z');await h.tick();assert.equal(h.calls.length,2);
  assert.equal((await h.api('reminders')).data.email_capped,true);
  h.DB.sqlite.prepare("INSERT INTO reminder_events VALUES(?,?,'coach',NULL,?)").run(h.uid,'coach:test',h.now());await h.tick();
  assert.equal(h.calls.filter(c=>c.url.includes('smtp2go')).length,1);assert.equal(h.calls.filter(c=>c.url.includes('apple')).length,2);
  h.setTime('2030-03-14T23:00:00Z');assert.equal((await h.api('reminders')).data.email_capped,false);
  h.DB.sqlite.prepare("INSERT INTO reminder_events VALUES(?,?,'coach',NULL,?)").run(h.uid,'coach:next',h.now());await h.tick();assert.equal(h.calls.filter(c=>c.url.includes('smtp2go')).length,2);
});
for(const status of [404,410])test(`${status} removes only the expired device subscription`,async t=>{
  const h=await harness(t,{transport:async()=>new Response(null,{status})});await h.prefs({channel:'push'});await h.plan();await h.api('push-subscriptions','POST',sub);await h.api('push-subscriptions','POST',{...sub,endpoint:sub.endpoint+'2'});
  await h.tick();h.setTime(BASE+60000);await h.tick();assert.equal(h.DB.sqlite.prepare('SELECT count(*) AS n FROM push_subscriptions').get().n,0);await h.tick();assert.equal(h.calls.length,2);
});
test('How many creates separate identical supplies atomically; invalid counts and edits cannot duplicate',async t=>{
  const h=await harness(t),body={type:'Other',name:'Needles',pieces:10,how_many:3};
  const r=await h.api('vials','POST',body);assert.equal(r.status,201);
  const supplies=h.DB.sqlite.prepare('SELECT * FROM vials').all();assert.equal(supplies.length,3);assert.equal(new Set(supplies.map(v=>v.id)).size,3);assert.ok(supplies.every(v=>v.pieces===10&&v.active===1));
  for(const how_many of [0,-1,1.5,51,'2'])assert.equal((await h.api('vials','POST',{...body,how_many})).status,400);
  assert.equal((await h.api('vials/'+r.data.id,'PUT',body)).status,400);assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM vials').get().n,3);
});
test('medicine and Other alerts fire only on first use of the last unstarted supply, once even after Undo',async t=>{
  const h=await harness(t,{time:Date.now()});await h.prefs({enabled:0,supply_low:1});
  await h.api('vials','POST',{type:'Pen',name:'Test pen',medication_id:'ozempic',total_mg:10,total_ml:1,how_many:2});
  await h.api('vials','POST',{type:'Other',name:'Needles',pieces:10,how_many:2});
  const pens=h.DB.sqlite.prepare("SELECT id FROM vials WHERE type='Pen'").all(),others=h.DB.sqlite.prepare("SELECT id FROM vials WHERE type='Other'").all();
  const log=async(pen,other)=>h.api('jabs','POST',{occurred_at:new Date(h.now()).toISOString(),medication_id:'ozempic',dose:1,site_id:'site-1',vial_id:pen,used_supply_ids:[other]});
  assert.equal((await log(pens[0].id,others[0].id)).status,201);await h.tick();assert.equal(h.calls.length,0);
  const last=await log(pens[1].id,others[1].id);assert.equal(last.status,201);
  // SQLite's supply triggers use its real, second-resolution clock. The app
  // clock is frozen at harness creation and can lag those events after setup.
  // Exercise both sides of the actual due times without waiting on wall time.
  const events=h.DB.sqlite.prepare("SELECT supply_id,occurred_at FROM reminder_events WHERE kind='supply'").all();
  assert.deepEqual(events.map(e=>e.supply_id).sort(),[pens[1].id,others[1].id].sort());
  h.setTime(Math.min(...events.map(e=>e.occurred_at))-1);await h.tick();assert.equal(h.calls.length,0);
  h.setTime(Math.max(...events.map(e=>e.occurred_at)));await h.tick();await h.tick();assert.equal(h.calls.length,2);
  assert.ok(h.calls.every(c=>JSON.parse(c.init.body).text_body.startsWith("You've started your last one")));
  assert.equal((await h.api('jabs/'+last.data.id,'DELETE')).status,200);
  assert.equal((await log(pens[1].id,others[1].id)).status,201);
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM reminder_supply_starts').get().n,4);
  assert.equal(h.DB.sqlite.prepare("SELECT count(*) n FROM reminder_events WHERE kind='supply'").get().n,0);
  h.setTime(Math.max(h.now(),Date.now()));await h.tick();assert.equal(h.calls.length,2);
});
test('exports contain preferences, never private reminder records; delete entries removes every new row',async t=>{
  const h=await harness(t);await h.prefs({});await h.plan();await h.api('push-subscriptions','POST',sub);await h.tick();
  const exportResult=await h.api('export/data.json');assert.equal(exportResult.status,200);assert.equal(exportResult.data.format_version,10);assert.equal(exportResult.data.reminders.enabled,1);
  for(const name of REMINDER_PRIVATE_TABLES)assert.equal(Object.hasOwn(exportResult.data.tables,name),false,name);
  assert.doesNotMatch(JSON.stringify(exportResult.data),/web\.push\.apple|BTBZMqHH|session_hash|p256dh/);
  assert.equal((await h.api('delete-entries','POST',{confirmation:'DELETE'})).status,200);
  for(const table of REMINDER_TABLES)assert.equal(h.DB.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get().n,0,table);
});
test('sign-out deletes this session device subscriptions while preserving another session',async t=>{
  const h=await harness(t),token='a'.repeat(64),digest=await hash(token),other=await hash('b'.repeat(64));
  h.DB.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(digest,h.uid,BASE+86400000);
  h.env.AUTH_MODE='own';const headers={Cookie:`${SESSION_COOKIE}=${token}`};
  assert.equal((await h.api('push-subscriptions','POST',sub,headers)).status,200);
  h.DB.sqlite.prepare('INSERT INTO push_subscriptions VALUES(?,?,?,?,?,?,?)').run(h.uid,'other','https://web.push.apple.com/other',sub.keys.p256dh,sub.keys.auth,other,BASE);
  assert.equal((await h.api('auth/sign-out','POST',{},headers)).status,200);assert.deepEqual(h.DB.sqlite.prepare('SELECT id FROM push_subscriptions').all().map(r=>r.id),['other']);
});
test('a device enabled after plan preparation receives its next occurrence without waiting for the next scan',async t=>{
  const h=await harness(t);await h.prefs({channel:'push'});await h.plan();await h.tick();
  assert.equal(h.DB.sqlite.prepare('SELECT count(*) n FROM reminder_deliveries').get().n,0);
  await h.api('push-subscriptions','POST',sub);h.setTime(BASE+60000);await h.tick();assert.equal(h.calls.length,1);
  await h.tick();assert.equal(h.calls.length,1);
});
test('a concurrent answer or opt-out between validation and claim prevents sending',async t=>{
  for(const action of ['answer','opt-out']){
    const h=await harness(t);await h.prefs({});const p=await h.plan();await h.tick();h.setTime(BASE+60000);
    const prepare=h.DB.prepare.bind(h.DB),batch=h.DB.batch.bind(h.DB);let injected=false;
    h.DB.prepare=sql=>{const statement=prepare(sql),bind=statement.bind.bind(statement);statement.bind=(...args)=>{const bound=bind(...args);bound.testSQL=sql;return bound;};return statement;};
    h.DB.batch=async ops=>{
      if(!injected&&ops.some(s=>s.testSQL?.includes("SET state='claimed'"))){injected=true;
        if(action==='answer')assert.equal((await h.api('occurrences/'+p.id+':2030-03-14','PUT',{action:'skip'})).status,200);
        else await h.prefs({enabled:0});
      }
      return batch(ops);
    };
    await h.tick();assert.equal(injected,true);assert.equal(h.calls.length,0);await h.tick();assert.equal(h.calls.length,0);
  }
});
test('concurrent sends contend for the last email allowance atomically',async t=>{
  const h=await harness(t);await h.prefs({coach_changes:1,supply_low:1});await h.plan();await h.tick();h.setTime(BASE+60000);
  h.DB.sqlite.prepare('INSERT INTO reminder_email_days VALUES(?,?,9)').run(h.uid,'2030-03-14');
  h.DB.sqlite.prepare("INSERT INTO reminder_events VALUES(?,?,'coach',NULL,?)").run(h.uid,'coach:cap',h.now());
  await Promise.all([h.tick(),h.tick(),h.tick()]);assert.equal(h.calls.length,1);
  assert.equal(h.DB.sqlite.prepare('SELECT count FROM reminder_email_days').get().count,10);
});
test('a coach change delivered across midnight cannot produce a second notification on that delivery day',async t=>{
  const h=await harness(t,{time:Date.parse('2030-03-14T23:59:00Z')});await h.prefs({enabled:0,coach_changes:1});
  h.DB.sqlite.prepare("UPDATE settings SET timezone='UTC'").run();
  h.DB.sqlite.prepare("INSERT INTO reminder_events VALUES(?,?,'coach',NULL,?)").run(h.uid,'coach:before',h.now());
  delete h.env.SMTP2GO_API_KEY;await h.tick();assert.equal(h.calls.length,0);
  h.setTime('2030-03-15T00:00:00Z');h.env.SMTP2GO_API_KEY='synthetic';await h.tick();assert.equal(h.calls.length,1);
  h.DB.sqlite.prepare("INSERT INTO reminder_events VALUES(?,?,'coach',NULL,?)").run(h.uid,'coach:after',h.now());
  await h.tick();await h.tick();assert.equal(h.calls.length,1);
});

// dose-text-1 (Glemway/CagriSema step 4, PLAN CP5), with the switch on as in CP3's tests. A detailed push stays one line
// and states a combination dose as on its pen; neutral pushes and every email are exactly as before.
import { pushMessage,planPushDetails } from '../server/reminders.js';
import { REMINDER_TEXTS,pushBody } from '../public/lib/reminders.js';
import { reminderPreview } from '../public/lib/reminders-ui.js';
test('dose-text-1: a combination plan\'s detailed push says "Glemway 1.7 mg/1.7 mg"; neutral pushes and emails are unchanged',async t=>{
  const h=await harness(t,{app:{combinationEnabled:true}});await h.prefs({channel:'both',full_details:1});
  const glemway=await h.plan({medication_id:'glemway',dose:1.7}),ozempic=await h.plan({local_time:'13:00'});
  assert.equal((await h.api('push-subscriptions','POST',sub)).status,200);
  const job=(kind,dose)=>({kind,event_key:'r',scheduled_at:BASE+60000,dose});
  const snap=await reminderPlan(h.DB,h.uid,glemway.id),plain=await reminderPlan(h.DB,h.uid,ozempic.id);
  assert.equal(planPushDetails(snap).parts,2);assert.equal(planPushDetails(plain).parts,1);
  for(const kind of ['reminder','again']){
    assert.equal(pushMessage(job(kind,1.7),snap.prefs,planPushDetails(snap)).body,'Glemway 1.7 mg/1.7 mg at 12:01. Did you take it?');
    assert.equal(pushMessage({...job(kind,1),scheduled_at:BASE+3600000},plain.prefs,planPushDetails(plain)).body,'Ozempic 1 mg at 13:00. Did you take it?','another medicine is unchanged');
  }
  // Neutral texts never name the medicine or its dose, whatever it contains.
  for(const text_index of [0,1,2])for(const kind of ['reminder','again','coach','supply'])
    assert.equal(pushMessage(job(kind,1.7),{...snap.prefs,full_details:0,text_index},planPushDetails(snap)).body,pushMessage(job(kind,1.7),{...snap.prefs,full_details:0,text_index},{...planPushDetails(snap),parts:1}).body);
  assert.equal(pushBody(job('reminder',1.7),{full_details:0,text_index:0},{medicine:'Glemway',parts:2}),REMINDER_TEXTS[0]);
  // Settings' preview of the next reminder is the server's text.
  const data=(await h.api('bootstrap')).data;assert.equal(reminderPreview(data,snap.prefs,BASE).push,'Glemway 1.7 mg/1.7 mg at 12:01. Did you take it?');
  // The scheduler sends both plans' reminders (the push is encrypted; the email is neutral).
  await h.tick();h.setTime(BASE+60000);await h.tick();await h.tick();
  assert.equal(h.calls.filter(c=>c.url.includes('apple')).length,1);
  const email=h.calls.find(c=>c.url.includes('smtp2go'));assert.ok(email);assert.doesNotMatch(email.init.body,/Glemway|1\.7|mg/);
  assert.equal(h.DB.sqlite.prepare("SELECT count(*) AS n FROM reminder_deliveries WHERE state='sent' AND plan_id=?").get(glemway.id).n,2);
});
// dose-pens-1 (Glemway/CagriSema step 10): a spare is an unused supply of the same product (0041). Wegovy and Glemway share
// semaglutide but are not one product, so neither's unused supply hides the other's last one; CagriSema and Glemway are one.
test('dose-pens-1: a Glemway spare does not hide behind a Wegovy pen, nor the reverse; CagriSema and Glemway pens count for each other',async t=>{
  const h=await harness(t,{app:{combinationEnabled:true}});await h.prefs({enabled:0,supply_low:1});
  const add=async body=>{const r=await h.api('vials','POST',body);assert.equal(r.status,201,JSON.stringify(r.data));return r.data.id;};
  const carton=medication_id=>add({type:'Pen',name:medication_id+' carton',medication_id,pens:4,mg_per_pen:2.4});
  let minute=0;const log=async(medication_id,vial_id)=>{const r=await h.api('jabs','POST',{occurred_at:new Date(BASE-3600000+minute++*60000).toISOString(),medication_id,dose:2.4,site_id:'site-1',vial_id});assert.equal(r.status,201,JSON.stringify(r.data));};
  const alerted=()=>h.DB.sqlite.prepare("SELECT supply_id FROM reminder_events WHERE kind='supply'").all().map(r=>r.supply_id).sort();
  // A Glemway carton started beside an unused Wegovy pen is the last Glemway supply.
  const g1=await carton('glemway'),w1=await add({type:'Pen',name:'Wegovy pen',medication_id:'wegovy',total_mg:2.4,total_ml:.75});
  await log('glemway',g1);assert.deepEqual(alerted(),[g1]);
  // A Wegovy pen started beside an unused Glemway carton is the last Wegovy supply.
  const g2=await carton('glemway');await log('wegovy',w1);assert.deepEqual(alerted(),[g1,w1].sort());
  // An unused CagriSema carton is a spare for a started Glemway one, and then the last one itself.
  const c1=await carton('cagrisema');await log('glemway',g2);assert.deepEqual(alerted(),[g1,w1].sort());
  await log('cagrisema',c1);assert.deepEqual(alerted(),[g1,w1,c1].sort());
  // Existing products keep today's rule: an unused Ozempic pen is still a spare for a Wegovy pen (one substance).
  const w2=await add({type:'Pen',name:'Wegovy pen 2',medication_id:'wegovy',total_mg:2.4,total_ml:.75});await add({type:'Pen',name:'Ozempic pen',medication_id:'ozempic',total_mg:2,total_ml:1.5});
  await log('wegovy',w2);assert.deepEqual(alerted(),[g1,w1,c1].sort());
});
