import { expandPlan, localDate } from '../public/lib/planner.js';
import { reminderPreferences, pushBody } from '../public/lib/reminders.js';
import { COMBINATION_PRODUCTS } from './combination.js';
import { sendPush,pushServiceKind } from './web-push.js';
import { sendReminderEmail } from './email.js';
import { REVIEWER_ID } from './reviewer.js';

export const CATCH_UP_MS=15*60*1000;
export const AGAIN_MS=2*60*60*1000;
export const RUN_LIMITS=Object.freeze({plans:10,events:25,push:10,email:25,devices:5,cleanup:100});
export const LIMIT_VARS=Object.freeze({plans:['REMINDER_PLAN_LIMIT',50],events:['REMINDER_EVENT_LIMIT',100],push:['REMINDER_PUSH_LIMIT',50],email:['REMINDER_EMAIL_LIMIT',100],cleanup:['REMINDER_CLEANUP_LIMIT',1000]});
export function reminderLimits(env={}) {
  return Object.fromEntries(Object.entries(LIMIT_VARS).map(([key,[name,max]])=>{
    const raw=env[name],n=Number(raw),valid=(typeof raw==='number'||typeof raw==='string'&&/^\d+$/.test(raw))&&Number.isSafeInteger(n)&&n>0;
    return [key,valid?Math.min(n,max):RUN_LIMITS[key]];
  }));
}
export function reminderSubrequestBudget(env={}) {
  const raw=env.REMINDER_SUBREQUEST_BUDGET,n=Number(raw);
  return (typeof raw==='number'||typeof raw==='string'&&/^\d+$/.test(raw))&&Number.isSafeInteger(n)&&n>0?Math.min(n,1000):45;
}
// Reserve complete work before starting it. A D1 batch is one request;
// prepare/bind are local, while first/all/run and fetch each spend one slot.
export function subrequestBudget(rawDb,fetcher,limit) {
  let used=0,reserved=0;const originals=new WeakMap();
  return {get used(){return used;},get available(){return limit-used-reserved;},reserve(size,{fetcher:transport=fetcher}={}){
    if(size>limit-used-reserved)return null;
    reserved+=size;let left=size;
    const spend=()=>{if(!left)throw new Error('Reminder reservation exhausted');left--;reserved--;used++;};
    const wrap=original=>{
      const wrapped={bind:(...args)=>wrap(original.bind(...args))};originals.set(wrapped,original);
      for(const method of ['first','all','run'])wrapped[method]=(...args)=>{spend();return original[method](...args);};
      return wrapped;
    };
    return {db:{prepare:sql=>wrap(rawDb.prepare(sql)),batch:statements=>{spend();return rawDb.batch(statements.map(s=>originals.get(s)??s));}},
      fetcher:(...args)=>{spend();return transport(...args);},release(){reserved-=left;left=0;}};
  }};
}
export const REMINDER_TABLES=Object.freeze(['reminder_preferences','reminder_plan_settings','push_subscriptions','reminder_schedule','reminder_events','reminder_deliveries','reminder_email_days','reminder_supply_starts','reminder_delivery_keys']);
export const REMINDER_PRIVATE_TABLES=Object.freeze(REMINDER_TABLES.filter(t=>!['reminder_preferences','reminder_plan_settings'].includes(t)));
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>stmt(db,sql,...args).first();
const rows=async(db,sql,...args)=>(await stmt(db,sql,...args).all()).results;
const chain=`WITH RECURSIVE chain(id,replaces_id) AS (SELECT id,replaces_id FROM plans WHERE user_id=? AND id=? UNION SELECT p.id,p.replaces_id FROM plans p JOIN chain c ON c.replaces_id=p.id WHERE p.user_id=?)`;
export async function reminderState(db,uid,now,env={}) {
  const results=await db.batch([
    stmt(db,'SELECT * FROM reminder_preferences WHERE user_id=?',uid),
    stmt(db,'SELECT plan_id,enabled FROM reminder_plan_settings WHERE user_id=?',uid),
    stmt(db,'SELECT timezone FROM settings WHERE user_id=?',uid),
    stmt(db,'SELECT id,endpoint,created_at FROM push_subscriptions WHERE user_id=? ORDER BY created_at,id',uid),
  ]);
  const day=localDate(now,results[2].results[0]?.timezone??'UTC');
  const count=(await first(db,'SELECT count FROM reminder_email_days WHERE user_id=? AND day=?',uid,day))?.count??0;
  // device_list (additive) lets Settings name each device: its browser family
  // from the push service host and the date added. Endpoints and keys stay here.
  return {preferences:reminderPreferences(results[0].results[0]),plans:results[1].results,devices:results[3].results.map(r=>r.id),
    device_list:results[3].results.map(r=>({id:r.id,kind:pushServiceKind(r.endpoint),created_at:r.created_at})),
    email_capped:count>=10,vapid_public_key:env.VAPID_PUBLIC_KEY??null};
}
// Read only one indexed due plan and its recurrence/lineage, never bootstrap
// every account or expand years of projected history in a cron invocation.
function planReadStatements(db,uid,id) {
  return [
    stmt(db,`SELECT p.*,c.dose_unit,COALESCE(b.name,c.name,s.name) AS medicine FROM plans p
      LEFT JOIN brands b ON b.id=p.brand_id LEFT JOIN custom_medications c ON c.user_id=p.user_id AND c.id=p.custom_id
      LEFT JOIN substances s ON s.id=p.substance_id WHERE p.user_id=? AND p.id=?`,uid,id),
    stmt(db,'SELECT * FROM plan_weekdays WHERE user_id=? AND plan_id=?',uid,id),
    stmt(db,'SELECT * FROM plan_dates WHERE user_id=? AND plan_id=? ORDER BY local_date',uid,id),
    stmt(db,'SELECT * FROM plan_steps WHERE user_id=? AND plan_id=? ORDER BY from_date',uid,id),
    stmt(db,'SELECT * FROM occurrence_overrides WHERE user_id=? AND plan_id=?',uid,id),
    stmt(db,`${chain} SELECT o.original_date FROM occurrence_overrides o JOIN chain c ON c.id=o.plan_id WHERE o.user_id=? AND o.plan_id<>? AND o.status='done'`,uid,id,uid,uid,id),
    stmt(db,`${chain} SELECT id FROM chain WHERE replaces_id IS NULL`,uid,id,uid),
    stmt(db,`${chain} SELECT original_at FROM planned_jabs j JOIN chain c ON c.id=j.plan_id WHERE j.user_id=? AND j.logged_jab_id IS NOT NULL`,uid,id,uid,uid),
    // Round 4 part 3: with the saved language, which the push and email words follow.
    stmt(db,'SELECT p.*,s.timezone AS settings_zone,s.time_format,s.language FROM reminder_preferences p JOIN settings s ON s.user_id=p.user_id WHERE p.user_id=?',uid),
    stmt(db,'SELECT s.version,p.enabled FROM reminder_schedule s JOIN reminder_plan_settings p USING(user_id,plan_id) WHERE s.user_id=? AND s.plan_id=?',uid,id),
    // plan-tidy-1 (398a item 2): the switch of the plan's current revision, the
    // newest revision that replaced this one (this one itself when none did).
    stmt(db,`WITH RECURSIVE later(id) AS (SELECT id FROM plans WHERE user_id=? AND id=? UNION SELECT p.id FROM plans p JOIN later l ON p.replaces_id=l.id WHERE p.user_id=?)
      SELECT l.id,x.enabled FROM later l JOIN reminder_plan_settings x ON x.user_id=? AND x.plan_id=l.id
      WHERE NOT EXISTS(SELECT 1 FROM plans q WHERE q.user_id=? AND q.replaces_id=l.id)`,uid,id,uid,uid,uid),
  ];
}
function planSnapshot(result,id) {
  const r=result.map(x=>x.results),p=r[0][0];if(!p||!r[8][0]||!r[9][0])return null;
  return {plan:{...p,medication_id:p.brand_id??p.custom_id??p.substance_id,weekdays:r[1].map(w=>w.weekday),dates:r[2].map(d=>d.local_date),steps:r[3],
    fulfilled_dates:[...r[5].map(o=>o.original_date),...r[7].map(j=>localDate(Date.parse(j.original_at),p.timezone))]},
    overrides:r[4],root:r[6][0]?.id??id,prefs:r[8][0],schedule:r[9][0],current:r[10][0]??{id,enabled:r[9][0].enabled}};
}
export async function reminderPlan(db,uid,id) {
  return planSnapshot(await db.batch(planReadStatements(db,uid,id)),id);
}
// plan-tidy-1 (398a item 2): a dose this revision keeps past its end (391a, a move
// across an edit) follows the switch of the plan's current revision, so the plan's
// one switch in Settings covers it; this revision's other slots keep its own switch.
const switchOn=snapshot=>snapshot.schedule.enabled||(snapshot.current?.enabled??snapshot.schedule.enabled);
export function reminderCandidates(snapshot,now) {
  if(!snapshot||!snapshot.prefs.enabled||!switchOn(snapshot))return [];
  const {plan,prefs,overrides,root,schedule}=snapshot;
  if(!plan.active&&!plan.valid_until_at)return [];
  const start=now-CATCH_UP_MS-AGAIN_MS,end=now+86400000+3600000,until=plan.valid_until_at?Date.parse(plan.valid_until_at):Infinity;
  const on=o=>o.at>=until?snapshot.current?.enabled??schedule.enabled:schedule.enabled;
  return expandPlan(plan,start,end,overrides).filter(o=>o.status==='planned'&&!o.logged_jab_id&&o.at!=null&&on(o)).flatMap(o=>[
    {kind:'reminder',due_at:o.at-prefs.lead_minutes*60000},...(prefs.again?[{kind:'again',due_at:o.at+AGAIN_MS}]:[]),
  ].map(event=>({...event,user_id:plan.user_id,event_key:`${event.kind}:${root}:${o.original_date}`,plan_id:plan.id,original_date:o.original_date,scheduled_at:o.at,supply_id:null,
    expires_at:event.due_at+CATCH_UP_MS}))).filter(e=>e.due_at>=Math.max(now-CATCH_UP_MS,prefs.enabled_at)&&e.due_at<=now+86400000)
    .sort((a,b)=>a.due_at-b.due_at||a.event_key.localeCompare(b.event_key));
}
// The schedule version changes with every switch or plan change, so a switch that
// is on (this revision's or its current revision's, as read) still holds at claim.
const snapshotGuard=(db,s)=>stmt(db,`SELECT CASE WHEN EXISTS(SELECT 1 FROM reminder_preferences p JOIN reminder_schedule s USING(user_id)
 JOIN reminder_plan_settings x ON x.user_id=s.user_id AND x.plan_id IN (s.plan_id,?)
 WHERE p.user_id=? AND p.version=? AND p.enabled=1 AND s.plan_id=? AND s.version=? AND x.enabled=1)
 THEN 1 ELSE json('REMINDER_CHANGED') END`,s.current?.id??s.plan.id,s.plan.user_id,s.prefs.version,s.plan.id,s.schedule.version);
async function deliveryStatements(db,event,prefs) {
  const events=Array.isArray(event)?event:[event];if(!events.length)return [];
  // One D1 statement materializes all selected targets, avoiding one query
  // per occurrence/device. No push endpoint or key crosses this query boundary.
  return [stmt(db,`WITH targets(target) AS (
    SELECT 'email' WHERE ? IN ('email','both') UNION ALL
    SELECT 'push:'||id FROM (SELECT id FROM push_subscriptions WHERE user_id=? ORDER BY created_at,id LIMIT ?) WHERE ? IN ('push','both'))
    INSERT INTO reminder_deliveries(user_id,event_key,target,kind,plan_id,original_date,scheduled_at,supply_id,due_at,expires_at)
    SELECT json_extract(e.value,'$.user_id'),json_extract(e.value,'$.event_key'),target,json_extract(e.value,'$.kind'),
      json_extract(e.value,'$.plan_id'),json_extract(e.value,'$.original_date'),json_extract(e.value,'$.scheduled_at'),
      json_extract(e.value,'$.supply_id'),json_extract(e.value,'$.due_at'),json_extract(e.value,'$.expires_at')
    FROM json_each(?) e CROSS JOIN targets WHERE NOT EXISTS(SELECT 1 FROM reminder_delivery_keys k
      WHERE k.user_id=json_extract(e.value,'$.user_id') AND k.event_key=json_extract(e.value,'$.event_key') AND k.target=targets.target)
    ON CONFLICT(user_id,event_key,target) DO NOTHING RETURNING event_key`,
    prefs.channel,events[0].user_id,RUN_LIMITS.devices,prefs.channel,JSON.stringify(events))];
}
async function preparePlan(db,row,now) {
  const snap=await reminderPlan(db,row.user_id,row.plan_id);
  if(!snap||!snap.prefs.enabled||!switchOn(snap)){await stmt(db,`DELETE FROM reminder_schedule WHERE user_id=? AND plan_id=?
    AND NOT EXISTS(SELECT 1 FROM reminder_preferences p JOIN reminder_plan_settings x USING(user_id) WHERE p.user_id=? AND x.plan_id=? AND p.enabled=1 AND x.enabled=1)`,row.user_id,row.plan_id,row.user_id,row.plan_id).run();return;}
  const events=reminderCandidates(snap,now),next=now+12*3600000;
  const inserts=await deliveryStatements(db,events,snap.prefs);
  try{const result=await db.batch([snapshotGuard(db,snap),...inserts,stmt(db,'UPDATE reminder_schedule SET next_at=? WHERE user_id=? AND plan_id=?',next,row.user_id,row.plan_id)]);return inserts.length?result[1].results.length:0;}
  catch(error){if(!/malformed JSON|REMINDER_CHANGED/.test(error.message))throw error;}
}
async function prepareEvent(db,event,now) {
  const prefs=await first(db,'SELECT p.*,s.timezone FROM reminder_preferences p JOIN settings s USING(user_id) WHERE p.user_id=?',event.user_id);
  const enabled=prefs&&(event.kind==='coach'?prefs.coach_changes:prefs.supply_low);
  const statements=[];
  if(enabled&&event.occurred_at>=now-CATCH_UP_MS){
    const event_key=event.kind==='coach'?'coach:'+localDate(event.occurred_at,prefs.timezone):event.id;
    statements.push(...await deliveryStatements(db,{...event,event_key,due_at:event.occurred_at,expires_at:event.occurred_at+CATCH_UP_MS},prefs));
  }
  // Preference guard stops a concurrent opt-out from recreating pending work.
  if(prefs)statements.unshift(stmt(db,"SELECT CASE WHEN EXISTS(SELECT 1 FROM reminder_preferences WHERE user_id=? AND version=?) THEN 1 ELSE json('REMINDER_CHANGED') END",event.user_id,prefs.version));
  statements.push(stmt(db,'DELETE FROM reminder_events WHERE user_id=? AND id=?',event.user_id,event.id));
  try{const result=await db.batch(statements);return {prepared:enabled&&event.occurred_at>=now-CATCH_UP_MS?result[prefs?1:0].results.length:0,expired:enabled&&event.occurred_at<now-CATCH_UP_MS?1:0};}catch(error){if(!/malformed JSON|REMINDER_CHANGED/.test(error.message))throw error;}
}
// What a planned dose's push may state (public/lib/reminders.js pushBody, with full details on): its medicine, unit,
// clock and language. dose-text-1: and how many substances it has, so a combination's push states its pen's pair
// ("Glemway 1.7 mg/1.7 mg"). The composition is server/combination.js's: this reads no table migration 0040 adds.
export function planPushDetails(snap) {
  const {plan,prefs}=snap;
  return {medicine:plan.medicine,dose_unit:plan.dose_unit,time_format:prefs.time_format,timezone:plan.timezone,language:prefs.language??null,
    parts:Object.hasOwn(COMBINATION_PRODUCTS,plan.brand_id??'')?COMBINATION_PRODUCTS[plan.brand_id].length:1};
}
export function pushMessage(job,prefs,details={}) {
  // The text format lives in public/lib/reminders.js, shared with the Settings preview.
  return {title:'Peakfade',body:pushBody(job,prefs,details),tag:job.event_key,url:'/#overview'};
}
// One read/claim/final batch per person and plan (or notification group).
// The caller has already reserved 3 + target count subrequests for this group.
async function deliverGroup(db,env,jobs,now,fetcher) {
  const uid=jobs[0].user_id,planId=jobs[0].plan_id,planned=['reminder','again'].includes(jobs[0].kind);
  const reads=planned?planReadStatements(db,uid,planId):[
    stmt(db,'SELECT p.*,s.timezone AS settings_zone,s.time_format,s.language FROM reminder_preferences p JOIN settings s USING(user_id) WHERE p.user_id=?',uid)];
  const offset=reads.length;
  const result=await db.batch([...reads,
    stmt(db,'SELECT email FROM users WHERE user_id=?',uid),
    stmt(db,'SELECT * FROM push_subscriptions WHERE user_id=? AND id IN (SELECT value FROM json_each(?))',uid,JSON.stringify(jobs.filter(j=>j.target!=='email').map(j=>j.target.slice(5)))),
    stmt(db,`SELECT v.id,v.type,v.name,COALESCE(b.name,c.name) AS medicine FROM vials v LEFT JOIN brands b ON b.id=v.brand_id
      LEFT JOIN custom_medications c ON c.user_id=v.user_id AND c.id=v.custom_id WHERE v.user_id=? AND v.id IN (SELECT value FROM json_each(?))`,uid,JSON.stringify(jobs.filter(j=>j.kind==='supply').map(j=>j.supply_id))),
  ]);
  const snap=planned?planSnapshot(result,planId):null,prefs=planned?snap?.prefs:result[0].results[0];
  const user=result[offset].results[0],subscriptions=new Map(result[offset+1].results.map(s=>[s.id,s])),supplies=new Map(result[offset+2].results.map(s=>[s.id,s]));
  const candidates=planned?reminderCandidates(snap,now):[],statements=[],sends=[],expiredIndexes=[];
  const cancel=(job,state)=>{
    if(state==='expired')expiredIndexes.push(statements.length);
    statements.push(stmt(db,"UPDATE reminder_deliveries SET state=? WHERE user_id=? AND event_key=? AND target=? AND state='pending' RETURNING event_key",state,job.user_id,job.event_key,job.target));
  };
  for(let job of jobs){
    const key=[job.user_id,job.event_key,job.target],email=job.target==='email';
    if (email && uid === REVIEWER_ID) { cancel(job,'cancelled'); continue; }
    let details={language:prefs?.language??null};
    if(job.expires_at<now){cancel(job,'expired');continue;}
    if(planned){
      const current=candidates.find(e=>e.event_key===job.event_key&&e.due_at===job.due_at&&e.scheduled_at===job.scheduled_at);
      if(!current){cancel(job,'cancelled');continue;}
      const occurrence=expandPlan(snap.plan,job.scheduled_at,job.scheduled_at,snap.overrides).find(o=>o.original_date===job.original_date);
      details=planPushDetails(snap);job={...job,dose:occurrence?.dose};
    }else{
      if(!prefs||!(job.kind==='coach'?prefs.coach_changes:prefs.supply_low)){cancel(job,'cancelled');continue;}
      if(job.kind==='supply'){
        const v=supplies.get(job.supply_id);if(!v){cancel(job,'cancelled');continue;}
        details.item=v.type==='Other'?v.name:v.medicine;
      }
    }
    if(!(email?['email','both']:['push','both']).includes(prefs.channel)){cancel(job,'cancelled');continue;}
    const subscription=email?null:subscriptions.get(job.target.slice(5));
    if(!email&&!subscription||email&&!user){cancel(job,'cancelled');continue;}
    if(email?!env.SMTP2GO_API_KEY:!env.VAPID_PUBLIC_KEY||!env.VAPID_PRIVATE_KEY||!env.VAPID_SUBJECT)continue;
    const day=localDate(now,prefs.settings_zone),token=crypto.randomUUID();
    if(planned)statements.push(snapshotGuard(db,snap));
    const claimIndex=statements.length;
    statements.push(stmt(db,`UPDATE reminder_deliveries SET state='claimed',claimed_at=?,claim_token=?,delivery_day=?
      WHERE user_id=? AND event_key=? AND target=? AND state='pending' AND due_at<=? AND expires_at>=?
      AND EXISTS(SELECT 1 FROM reminder_preferences WHERE user_id=? AND version=?)
      AND EXISTS(SELECT 1 FROM settings WHERE user_id=? AND timezone=?)
      AND (?<>'coach' OR NOT EXISTS(SELECT 1 FROM reminder_deliveries WHERE user_id=? AND kind='coach' AND target=? AND delivery_day=? AND claimed_at IS NOT NULL))
      ${email?'AND COALESCE((SELECT count FROM reminder_email_days WHERE user_id=? AND day=?),0)<10':"AND EXISTS(SELECT 1 FROM push_subscriptions WHERE user_id=? AND id=?)"} RETURNING event_key`,
      now,token,day,...key,now,now,uid,prefs.version,uid,prefs.settings_zone,job.kind,uid,job.target,day,...(email?[uid,day]:[uid,subscription.id])));
    if(email)statements.push(stmt(db,`INSERT INTO reminder_email_days(user_id,day,count) SELECT ?,?,1 WHERE EXISTS(
      SELECT 1 FROM reminder_deliveries WHERE user_id=? AND event_key=? AND target=? AND claim_token=?)
      ON CONFLICT(user_id,day) DO UPDATE SET count=count+1`,uid,day,...key,token));
    // These predicates act only on unclaimed rows, in the same transaction.
    // No extra read/cancel request is needed when the cap/day guard wins.
    if(job.kind==='coach')cancel(job,'cancelled');
    else if(email)statements.push(stmt(db,`UPDATE reminder_deliveries SET state='capped' WHERE user_id=? AND event_key=? AND target=?
      AND state='pending' AND COALESCE((SELECT count FROM reminder_email_days WHERE user_id=? AND day=?),0)>=10`,...key,uid,day));
    sends.push({job,email,subscription,details,token,claimIndex,key});
  }
  if(!statements.length)return [];
  let claimed;
  try{claimed=await db.batch(statements);}
  catch(error){if(/malformed JSON|REMINDER_CHANGED/.test(error.message))return [];throw error;}
  const outcomes=expiredIndexes.flatMap(i=>claimed[i].results.map(()=>'expired_unsent'));
  const finals=[];
  await Promise.all(sends.filter(s=>claimed[s.claimIndex].results.length).map(async({job,email,subscription,details,token,key})=>{
    // Never retry a claimed delivery, including a crash or uncertain response.
    let state='unknown',rejected=false;
    const transport=async(...args)=>{const response=await fetcher(...args);rejected=!response.ok;return response;};
    try{state=email?await sendReminderEmail(env,user.email,job.kind,prefs,transport):await sendPush(env,subscription,pushMessage(job,prefs,details),{now,ttl:(job.expires_at-now)/1000,fetcher:transport});}
    catch{/* Ambiguous: preserve the durable claim and never send again. */}
    finals.push(stmt(db,'UPDATE reminder_deliveries SET state=? WHERE user_id=? AND event_key=? AND target=? AND claim_token=?',state,...key,token));
    if(!email&&state==='expired')finals.push(stmt(db,'DELETE FROM push_subscriptions WHERE user_id=? AND id=? AND endpoint=?',uid,subscription.id,subscription.endpoint));
    outcomes.push(rejected?'failed':state);
  }));
  if(finals.length)await db.batch(finals);
  return outcomes;
}
export async function runReminders(env,{now=Date.now,fetcher=fetch,log=line=>console.log(line),sharedBudget=null}={}) {
  const counts={event:'reminder_run',configured:Boolean(env.DB),prepared:0,sent:0,failed:0,unknown:0,expired_unsent:0,backlog_due_now:null,
    plans:0,events:0,email_deliveries:0,push_deliveries:0,expired_events:0,backlog_expired:null,backlog_plans:null,backlog_events:null,run_errors:0,budget_used:0,deferred:0};
  const limits=reminderLimits(env),budget=sharedBudget??subrequestBudget(env.DB,fetcher,reminderSubrequestBudget(env));
  const startedWith=budget.used;
  // Closing metrics cannot be crowded out by preparation or concurrent sends.
  const closing=env.DB?budget.reserve(1):null,deferred=[];
  let selectionSkippedForBudget=false;
  try{
    if(!env.DB)return counts;
    const setup=budget.reserve(3);
    if(!setup){selectionSkippedForBudget=true;return counts;}
    try{
      const db=setup.db,at=now();
      const expired=await rows(db,`UPDATE reminder_deliveries SET state='expired' WHERE rowid IN
        (SELECT rowid FROM reminder_deliveries WHERE state='pending' AND expires_at<? LIMIT ?) RETURNING event_key`,at,limits.cleanup);
      counts.expired_unsent=expired.length;
      const queues=await db.batch([
        stmt(db,'SELECT user_id,plan_id FROM reminder_schedule WHERE next_at<=? ORDER BY next_at,user_id,plan_id LIMIT ?',at,limits.plans),
        stmt(db,'SELECT * FROM reminder_events WHERE occurred_at<=? ORDER BY occurred_at,user_id,id LIMIT ?',at,limits.events),
      ]);
      // At most a third of remaining capacity prepares work. Interleave queues,
      // leaving room to deliver, even when both queues are continuously busy.
      let preparation=Math.floor(budget.available/3);
      const plans=queues[0].results,events=queues[1].results;
      for(let i=0;i<Math.max(plans.length,events.length)&&preparation>=2;i++){
        for(const [kind,row] of [['plans',plans[i]],['events',events[i]]]){
          if(!row||preparation<2)continue;
          const work=budget.reserve(2);if(!work)break;
          preparation-=2;
          try{
            if(kind==='plans')counts.prepared+=await preparePlan(work.db,row,now())??0;
            else{const r=await prepareEvent(work.db,row,now());counts.prepared+=r?.prepared??0;counts.expired_events+=r?.expired??0;}
            counts[kind]++;
          }finally{work.release();}
        }
      }
      const due=await db.batch(['email','push'].map(channel=>stmt(db,`SELECT * FROM reminder_deliveries WHERE state='pending' AND target${channel==='email'?"='email'":"<>'email'"}
        AND due_at<=? AND expires_at>=? ORDER BY due_at,user_id,event_key,target LIMIT ?`,now(),now(),limits[channel])));
      const groups=new Map();
      for(const job of due.flatMap(r=>r.results).sort((a,b)=>a.due_at-b.due_at||a.user_id.localeCompare(b.user_id)||a.event_key.localeCompare(b.event_key)||a.target.localeCompare(b.target))){
        const key=JSON.stringify([job.user_id,['reminder','again'].includes(job.kind)?job.plan_id:null]);
        if(!groups.has(key))groups.set(key,[]);groups.get(key).push(job);
      }
      const admitted=[];
      for(const jobs of groups.values()){
        const size=Math.min(jobs.length,Math.max(0,budget.available-3)),work=size?budget.reserve(3+size):null;
        if(work){
          const targets=jobs.slice(0,size);
          counts.email_deliveries+=targets.filter(j=>j.target==='email').length;counts.push_deliveries+=targets.filter(j=>j.target!=='email').length;
          admitted.push({targets,work});
        }
        deferred.push(...jobs.slice(size).map(j=>[j.user_id,j.event_key,j.target]));
      }
      // Reservations are all held before any asynchronous claim begins.
      await Promise.all(admitted.map(async({targets,work})=>{
        try{for(const outcome of await deliverGroup(work.db,env,targets,now(),work.fetcher))if(['sent','failed','unknown','expired_unsent'].includes(outcome))counts[outcome]++;}
        catch{counts.failed+=targets.length;counts.run_errors++;}
        finally{work.release();}
      }));
    }finally{setup.release();}
    return counts;
  }catch{
    counts.run_errors++;throw new Error('Reminder scheduler failed');
  }finally{
    if(closing)try{
      const db=closing.db,at=now(),r=await db.batch([
        stmt(db,"SELECT count(*) n FROM reminder_deliveries WHERE state='pending' AND due_at<=? AND expires_at>=?",at,at),
        stmt(db,"SELECT count(*) n FROM reminder_deliveries WHERE state='pending' AND expires_at<?",at),
        stmt(db,'SELECT count(*) n FROM reminder_schedule WHERE next_at<=?',at),
        stmt(db,'SELECT count(*) n FROM reminder_events WHERE occurred_at<=?',at),
        stmt(db,`SELECT count(*) n FROM reminder_deliveries d JOIN json_each(?) x
          ON d.user_id=json_extract(x.value,'$[0]') AND d.event_key=json_extract(x.value,'$[1]') AND d.target=json_extract(x.value,'$[2]')
          WHERE d.state='pending' AND d.due_at<=? AND d.expires_at>=?`,JSON.stringify(deferred),at,at),
      ]);
      [counts.backlog_due_now,counts.backlog_expired,counts.backlog_plans,counts.backlog_events]=r.slice(0,4).map(x=>x.results[0].n);
      counts.deferred=selectionSkippedForBudget?counts.backlog_due_now:r[4].results[0].n;
    }catch{counts.run_errors++;counts.deferred=null;}
    finally{closing.release();}
    counts.budget_used=budget.used-startedWith;
    // Only fixed labels, booleans and aggregate counts: no identities or errors.
    log(JSON.stringify(counts));
  }
}
