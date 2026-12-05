import { HttpError } from './auth.js';
import { feedBatch } from './api-feed.js';
import { validateReminders,REMINDER_FIELDS } from '../public/lib/reminders.js';
import { reminderState,RUN_LIMITS } from './reminders.js';
import { validateSubscription } from './web-push.js';
import { sessionDigest } from './own-login.js';
import { REVIEWER_ID, refuseDemo } from './reviewer.js';
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
// Round 4 part 2b: every refusal keeps its English and gains a stable code (validateReminders gives its own), which Settings >
// Reminders says from the catalog.
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};
export async function remindersApi({request,db,uid,resource,id,body,env,now}) {
  const method=request.method;
  if(resource==='reminders'&&!id){
    if(method==='PUT'){
      let p;try{p=validateReminders(body);}catch(e){fail(400,e.message,e.code);}
      if (uid === REVIEWER_ID && p.channel !== 'push') refuseDemo('The demo account can use push reminders only.','demo_push_only');
      await feedBatch(db,uid,[stmt(db,`INSERT INTO reminder_preferences(user_id,${REMINDER_FIELDS.join(',')},enabled_at) VALUES(${Array(REMINDER_FIELDS.length+2).fill('?')})
        ON CONFLICT(user_id) DO UPDATE SET ${REMINDER_FIELDS.map(k=>`${k}=excluded.${k}`).join(',')},
        enabled_at=CASE WHEN reminder_preferences.enabled=0 AND excluded.enabled=1 THEN excluded.enabled_at ELSE reminder_preferences.enabled_at END,
        version=reminder_preferences.version+1`,uid,...REMINDER_FIELDS.map(k=>p[k]),now())],{kind:'reminders',at:now(),visibility:'owner'});
    }else if(method!=='GET')fail(405,'Method not allowed.','method_not_allowed');
    return reminderState(db,uid,now(),env);
  }
  if(resource==='plan-reminders'&&id&&method==='PUT'){
    if(!body||Object.keys(body).length!==1||![0,1].includes(body.enabled))fail(400,'Choose on or off.','choose_on_off');
    // plan-tidy-1 (398a item 2): a run while the switch was off removed this plan's
    // scheduler rows, so switching on restores them for this revision and the earlier
    // revisions it replaced (a dose kept there follows this switch). Nothing else changes.
    const restore=stmt(db,`WITH RECURSIVE chain(id,replaces_id) AS (SELECT id,replaces_id FROM plans WHERE user_id=? AND id=? UNION SELECT p.id,p.replaces_id FROM plans p JOIN chain c ON c.replaces_id=p.id WHERE p.user_id=?)
      INSERT OR IGNORE INTO reminder_schedule(user_id,plan_id) SELECT ?,id FROM chain WHERE EXISTS(SELECT 1 FROM reminder_preferences WHERE user_id=? AND enabled=1)`,uid,id,uid,uid,uid);
    const batch=await feedBatch(db,uid,[stmt(db,'UPDATE reminder_plan_settings SET enabled=? WHERE user_id=? AND plan_id=? RETURNING plan_id',body.enabled,uid,id),...(body.enabled?[restore]:[])],{kind:'reminders',id,at:now(),visibility:'owner'}),r=batch[0].results[0];
    if(!r)fail(404,'Plan not found.','plan_not_found');return {saved:true};
  }
  if(resource==='push-subscriptions'){
    if(method==='DELETE'&&id){await stmt(db,'DELETE FROM push_subscriptions WHERE user_id=? AND id=?',uid,id).run();return {deleted:true};}
    if(method==='POST'&&!id){
      if(!env.VAPID_PUBLIC_KEY||!env.VAPID_PRIVATE_KEY||!env.VAPID_SUBJECT)fail(503,'Push is not configured yet.','push_unconfigured');
      let s;try{s=await validateSubscription(body);}catch{fail(400,'Invalid or unsupported push subscription.','push_subscription_invalid');}
      const id=crypto.randomUUID(),session=await sessionDigest(request);
      // The same endpoint cannot remain attached to a previous signed-in user.
      // One transaction transfers it and enforces the device bound.
      try{
        const result=await db.batch([
          stmt(db,'DELETE FROM push_subscriptions WHERE user_id=? AND session_hash=? AND endpoint<>?',uid,session,s.endpoint),
          stmt(db,'DELETE FROM push_subscriptions WHERE endpoint=? AND user_id<>? AND (SELECT count(*) FROM push_subscriptions WHERE user_id=?)<?',s.endpoint,uid,uid,RUN_LIMITS.devices),
          stmt(db,`INSERT INTO push_subscriptions(user_id,id,endpoint,p256dh,auth,session_hash,created_at)
            SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM push_subscriptions WHERE user_id=?)<?
            OR EXISTS(SELECT 1 FROM push_subscriptions WHERE user_id=? AND endpoint=?)
            ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth=excluded.auth,session_hash=excluded.session_hash RETURNING id`,
          uid,id,s.endpoint,s.p256dh,s.auth,session,now(),uid,RUN_LIMITS.devices,uid,s.endpoint),
        ]);
        if(!result[2].results.length)fail(409,`Push supports up to ${RUN_LIMITS.devices} devices. Turn it off on another device first.`,'push_devices');
        return {id:result[2].results[0].id};
      }catch(e){throw e;}
    }
  }
  fail(405,'Method not allowed.','method_not_allowed');
}
