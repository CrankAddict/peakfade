import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { runReminders,reminderLimits,RUN_LIMITS,LIMIT_VARS,CATCH_UP_MS } from '../server/reminders.js';
import { createVapidCache,signVapidAuthorization,VAPID_CACHE_MS,decode64,sendPush } from '../server/web-push.js';

const NOW=Date.parse('2030-03-14T08:00:00Z');
const PUBLIC='BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const PRIVATE='yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
const keys={p256dh:'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',auth:'BTBZMqHH6r4Tts7J_aSIgg'};
const vapid={VAPID_PUBLIC_KEY:PUBLIC,VAPID_PRIVATE_KEY:PRIVATE,VAPID_SUBJECT:'mailto:synthetic@example.test'};
function insert(db,table,values){const cols=Object.keys(values);db.prepare(`INSERT INTO ${table}(${cols}) VALUES(${cols.map(()=>'?')})`).run(...Object.values(values));}
function fixture(t,{people=40,channel='email',devices=1}={}){
  const DB=database();t.after(()=>DB.close());
  // SQLite double models D1's serialized atomic batch transactions.
  const batch=DB.batch.bind(DB);let tail=Promise.resolve();DB.batch=ops=>{const next=tail.then(()=>batch(ops));tail=next.catch(()=>{});return next;};
  for(let i=0;i<people;i++){
    const uid='person-'+String(i).padStart(3,'0');
    insert(DB.sqlite,'users',{user_id:uid,email:uid+'@example.test'});insert(DB.sqlite,'settings',{user_id:uid});
    insert(DB.sqlite,'reminder_preferences',{user_id:uid,enabled:1,channel,coach_changes:1,enabled_at:NOW-60000});
    insert(DB.sqlite,'plans',{user_id:uid,id:'plan-'+i,substance_id:'semaglutide',brand_id:'ozempic',rule:'interval',interval_days:1,local_time:'08:00',timezone:'UTC',start_date:'2030-03-14',dose:1});
    for(let d=0;d<devices;d++)insert(DB.sqlite,'push_subscriptions',{user_id:uid,id:'device-'+i+'-'+d,endpoint:'https://web.push.apple.com/'+i+'/'+d,...keys,created_at:NOW});
  }
  const env={DB,...vapid,SMTP2GO_API_KEY:'synthetic',COACH_APP_ROOT:'https://app.peakfade.com/'};
  let at=NOW;const calls=[],logs=[],active={email:0,push:0},peak={email:0,push:0};let mixed=false;
  const fetcher=async(url,init)=>{
    const channel=url.includes('smtp2go')?'email':'push';calls.push({channel,at,url,init});active[channel]++;peak[channel]=Math.max(peak[channel],active[channel]);mixed ||= active.email>0&&active.push>0;
    await new Promise(resolve=>setTimeout(resolve,10));active[channel]--;
    return channel==='email'?Response.json({data:{succeeded:1,failed:0,failures:[]}}):new Response(null,{status:201});
  };
  return {DB,env,calls,logs,peak,mixed:()=>mixed,setTime:v=>{at=v;},tick:(extra={})=>runReminders(env,{now:()=>at,fetcher,log:s=>logs.push(JSON.parse(s)),...extra})};
}
for(const [channel,people,devices,targets] of [['email',40,1,40],['push',40,1,40],['both',20,1,40],['both',14,2,42]])test(`C1 ${targets} clustered ${channel} targets (${devices} devices) drain under defaults`,{timeout:10000},async t=>{
  const h=fixture(t,{people,channel,devices});let finishedAt;
  for(let minute=0;minute<=CATCH_UP_MS/60000;minute++){
    h.setTime(NOW+minute*60000);const run=await h.tick();
    assert.ok(run.plans<=RUN_LIMITS.plans);assert.ok(run.events<=RUN_LIMITS.events);assert.ok(run.email_deliveries<=RUN_LIMITS.email);assert.ok(run.push_deliveries<=RUN_LIMITS.push);
    assert.equal(run.expired_unsent,0);assert.equal(run.run_errors,0);
    if(h.calls.length===targets){finishedAt=minute;break;}
  }
  assert.ok(finishedAt<=CATCH_UP_MS/60000,`burst took ${finishedAt} minutes`);assert.equal(h.calls.length,targets);
  assert.equal(h.DB.sqlite.prepare("SELECT count(*) n FROM reminder_deliveries WHERE state='sent'").get().n,targets);
  const before=h.calls.length;await Promise.all([h.tick(),h.tick()]);assert.equal(h.calls.length,before);
  if(channel!=='push')assert.ok(h.peak.email>1&&h.peak.email<=RUN_LIMITS.email);
  if(channel!=='email')assert.ok(h.peak.push>1&&h.peak.push<=RUN_LIMITS.push);
  if(channel==='both')assert.equal(h.mixed(),true);
  assert.equal(h.logs.at(-1).backlog_due_now,0);
  for(const call of h.calls.filter(c=>c.channel==='push'))assert.equal(Number(call.init.headers.TTL),900-(call.at-NOW)/1000);
});
test('C1 every bound validates overrides and enforces a hard ceiling',()=>{
  assert.deepEqual(reminderLimits(),{plans:10,events:25,push:10,email:25,cleanup:100});
  for(const [key,[name,max]] of Object.entries(LIMIT_VARS)){
    for(const value of [1,'2',max,String(max+1)])assert.equal(reminderLimits({[name]:value})[key],Math.min(Number(value),max));
    for(const value of [0,'0',-1,'-1',1.5,'1.5','',null,true,'NaN','Infinity',' 2','2x',{},Number.MAX_SAFE_INTEGER+1])assert.equal(reminderLimits({[name]:value})[key],RUN_LIMITS[key]);
  }
});
test('C1 a prepared burst uses the full independent channel bounds when the Paid budget admits them',async t=>{
  const h=fixture(t,{people:40,channel:'both'});h.env.REMINDER_SUBREQUEST_BUDGET='1000';h.setTime(NOW-60000);
  for(let i=0;i<4;i++)await h.tick();assert.equal(h.calls.length,0);
  h.setTime(NOW);const run=await h.tick();assert.equal(run.email_deliveries,25);assert.equal(run.push_deliveries,10);assert.equal(run.sent,35);assert.equal(run.backlog_due_now,45);
  assert.equal(h.DB.sqlite.prepare("SELECT count(*) n FROM reminder_deliveries WHERE state='sent' AND target='email'").get().n,25);
});
test('C1 override bounds actually constrain preparation, both channels and expiry cleanup',async t=>{
  const h=fixture(t,{channel:'both'});Object.assign(h.env,{REMINDER_PLAN_LIMIT:'3',REMINDER_EVENT_LIMIT:'2',REMINDER_EMAIL_LIMIT:'4',REMINDER_PUSH_LIMIT:'2',REMINDER_CLEANUP_LIMIT:'2'});
  for(let i=0;i<5;i++){
    insert(h.DB.sqlite,'reminder_events',{user_id:'person-000',id:'change-'+i,kind:'coach',occurred_at:NOW});
    insert(h.DB.sqlite,'reminder_deliveries',{user_id:'person-000',event_key:'expired-'+i,target:'email',kind:'coach',due_at:NOW-CATCH_UP_MS-1,expires_at:NOW-1});
  }
  const run=await h.tick();assert.equal(run.plans,3);assert.equal(run.events,2);assert.equal(run.email_deliveries,4);assert.equal(run.push_deliveries,2);assert.equal(run.expired_unsent,2);assert.equal(run.backlog_expired,3);assert.equal(run.backlog_events,3);assert.equal(run.backlog_plans,37);
  assert.equal(h.logs.length,1);assert.deepEqual(h.logs[0],run);
  assert.doesNotMatch(JSON.stringify(run),/person-|example\.test|plan-|device-|p256dh|auth|smtp2go|medicine|dose/i);
});
test('C1 one aggregate log distinguishes rejection, uncertainty and unsent expiry without identities',async t=>{
  const h=fixture(t,{people:3});await h.tick({fetcher:async()=>new Response(null,{status:429})});assert.equal(h.logs[0].failed,3);assert.equal(h.logs[0].unknown,0);
  h.setTime(NOW+86400000);await h.tick({fetcher:async()=>{throw new Error('synthetic private endpoint/person error');}});
  assert.equal(h.logs[1].unknown,3);assert.equal(h.logs[1].sent,0);
  insert(h.DB.sqlite,'reminder_events',{user_id:'person-000',id:'late-event',kind:'coach',occurred_at:NOW});
  insert(h.DB.sqlite,'reminder_deliveries',{user_id:'person-000',event_key:'late-target',target:'email',kind:'coach',due_at:NOW,expires_at:NOW+CATCH_UP_MS});
  await h.tick();assert.equal(h.logs[2].expired_unsent,1);assert.equal(h.logs[2].expired_events,1);assert.equal(h.logs.length,3);
  for(const record of h.logs)assert.doesNotMatch(JSON.stringify(record),/private|person-|endpoint|example\.test|@/);
  const logs=[];await assert.rejects(runReminders({DB:{prepare(){throw new Error('private data');}}},{log:line=>logs.push(line)}),/Reminder scheduler failed/);
  assert.equal(logs.length,1);assert.ok(JSON.parse(logs[0]).run_errors>0);assert.doesNotMatch(logs[0],/private data/);
});
test('C1 simultaneous email batch and overlapping runs keep the ten/day cap atomic',async t=>{
  const h=fixture(t,{people:1});h.DB.sqlite.prepare('UPDATE reminder_preferences SET enabled=0').run();
  for(let i=0;i<30;i++)insert(h.DB.sqlite,'reminder_deliveries',{user_id:'person-000',event_key:'coach:'+i,target:'email',kind:'supply',supply_id:'supply-'+i,due_at:NOW,expires_at:NOW+CATCH_UP_MS});
  for(let i=0;i<30;i++)insert(h.DB.sqlite,'vials',{user_id:'person-000',id:'supply-'+i,type:'Other',name:'Synthetic',pieces:10});
  h.DB.sqlite.prepare('UPDATE reminder_preferences SET supply_low=1').run();
  // Preference invalidation deleted pending rows; requeue the synthetic events.
  for(let i=0;i<30;i++)insert(h.DB.sqlite,'reminder_deliveries',{user_id:'person-000',event_key:'supply:'+i,target:'email',kind:'supply',supply_id:'supply-'+i,due_at:NOW,expires_at:NOW+CATCH_UP_MS});
  await Promise.all([h.tick(),h.tick()]);assert.equal(h.calls.length,10);assert.equal(h.DB.sqlite.prepare('SELECT count FROM reminder_email_days').get().count,10);
});
test('C1 VAPID shares signing per origin, refreshes at 50 minutes and never reuses beyond expiry',async()=>{
  let signed=0;const cached=createVapidCache((...args)=>{signed++;return signVapidAuthorization(...args);});
  const values=await Promise.all(Array.from({length:25},(_,i)=>cached('https://web.push.apple.com/'+i,vapid,NOW)));
  assert.equal(new Set(values).size,1);assert.equal(signed,1);
  assert.equal(await cached('https://web.push.apple.com/other',vapid,NOW+VAPID_CACHE_MS-1),values[0]);assert.equal(signed,1);
  const renewed=await cached('https://web.push.apple.com/other',vapid,NOW+VAPID_CACHE_MS);assert.notEqual(renewed,values[0]);assert.equal(signed,2);
  const jwt=value=>JSON.parse(new TextDecoder().decode(decode64(value.match(/t=([^,]+)/)[1].split('.')[1])));
  assert.equal(jwt(renewed).exp,(NOW+VAPID_CACHE_MS)/1000+3600);
  await cached('https://fcm.googleapis.com/a',vapid,NOW+VAPID_CACHE_MS);assert.equal(signed,3);
  await cached('https://web.push.apple.com/a',{...vapid,VAPID_SUBJECT:'mailto:changed@example.test'},NOW+VAPID_CACHE_MS);assert.equal(signed,4);
  await cached('https://web.push.apple.com/a',vapid,NOW);assert.equal(signed,5,'backwards clock or changed identity cannot reuse');
  const later=await cached('https://web.push.apple.com/a',vapid,NOW+3600000);assert.equal(signed,6);assert.ok(jwt(later).exp>NOW/1000+3600);
});
test('C1 failed signatures are evicted and cache storage is bounded',async()=>{
  let tries=0;const retry=createVapidCache(async()=>{if(++tries===1)throw new Error('synthetic signing failure');return 'ok';});
  await assert.rejects(retry('https://web.push.apple.com/a',vapid,NOW));assert.equal(await retry('https://web.push.apple.com/b',vapid,NOW),'ok');assert.equal(tries,2);
  let calls=0;const cached=createVapidCache(async()=>String(++calls));
  for(let i=0;i<17;i++)await cached('https://a'+i+'.push.services.mozilla.com/a',vapid,NOW);
  await cached('https://a0.push.services.mozilla.com/a',vapid,NOW);assert.equal(calls,18);
  const identity=createVapidCache(async()=>String(++calls));await identity('https://web.push.apple.com/a',vapid,NOW);
  await identity('https://web.push.apple.com/b',{...vapid,VAPID_PUBLIC_KEY:'different-public'},NOW);
  await identity('https://web.push.apple.com/b',{...vapid,VAPID_PRIVATE_KEY:'different-private'},NOW);assert.equal(calls,21);
});
test('C1 push TTL is bounded by the fifteen-minute window',async()=>{
  for(const [ttl,want] of [[900,900],[899.9,899],[10000,900],[-1,0]])await sendPush(vapid,{...keys,endpoint:'https://web.push.apple.com/a'},{body:'neutral'},{now:NOW,ttl,fetcher:async(_,init)=>{assert.equal(Number(init.headers.TTL),want);return new Response(null,{status:201});}});
});
