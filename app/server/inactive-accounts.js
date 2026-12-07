import { DAY_MS,inactiveAfter } from './activity.js';
import { deleteData } from './delete-data.js';
import { sendInactiveEmail } from './email.js';
import { REVIEWER_ID } from './reviewer.js';

export const RETENTION_RUN_BUDGET=8,MAIL_LEASE_MS=10*60000,MAX_MAIL_ATTEMPTS=3;
const MINUTE_MS=60000;
export const RETENTION_CRON='*/1 * * * *',RETENTION_FALLBACK_CRON='0-59 * * * *';
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const guard=(db,sql,...args)=>stmt(db,`SELECT CASE WHEN (${sql}) THEN 1 ELSE json('RETENTION_CHANGED') END`,...args);
const dueUser='SELECT user_id FROM users WHERE retention_check_at<=? AND user_id<>? ORDER BY retention_check_at,user_id LIMIT 1';
const terminal="state IN ('sent','unknown') OR (state='failed' AND attempts>=3)";
function configured(env) {
  if(typeof env.SMTP2GO_API_KEY!=='string'||!env.SMTP2GO_API_KEY||/REPLACE_/i.test(env.SMTP2GO_API_KEY))return false;
  try{const u=new URL(env.COACH_APP_ROOT);return u.protocol==='https:'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash&&!/REPLACE_/i.test(u.href);}catch{return false;}
}
// A single account per minute invocation, at most two external sends, with the entire
// operation reserved before selection. No all-account scan or in-memory cursor.
export async function runInactiveAccounts(env,{budget,now=Date.now,fetcher=fetch,log=line=>console.log(line)}={}) {
  const counts={event:'inactive_account_run',selected:0,sent:0,failed:0,unknown:0,deleted:0,errors:0,deferred:0,budget_used:0};
  if(!env.DB)return counts;
  const work=budget.reserve(RETENTION_RUN_BUDGET,{fetcher});
  if(!work){counts.deferred=1;log(JSON.stringify(counts));return counts;}
  const before=budget.used,db=work.db;
  try {
    const at=now();
    const activation=await db.batch([
      stmt(db,'UPDATE retention_release SET activated_at=? WHERE id=1 AND activated_at IS NULL',at),
      stmt(db,'SELECT activated_at FROM retention_release WHERE id=1'),
    ]);
    const floor=inactiveAfter(activation[1].results[0].activated_at);
    // Lazy backfill is bounded and never rewrites old application columns.
    const selected=await db.batch([
      stmt(db,`UPDATE users SET inactive_after=?,retention_check_at=? WHERE user_id IN
        (SELECT user_id FROM users WHERE retention_check_at IS NULL AND user_id<>? LIMIT 100)`,floor,floor-30*DAY_MS,REVIEWER_ID),
      stmt(db,`SELECT u.*,r.cycle_id,r.deletion_at,r.stage,r.lease,r.lease_until,
        COALESCE(s.timezone,'UTC') timezone,COALESCE(s.time_format,'24') time_format,s.language,b.email backup_email
        FROM users u LEFT JOIN account_retention r USING(user_id) LEFT JOIN settings s USING(user_id)
        LEFT JOIN account_backup_emails b USING(user_id) WHERE u.user_id=(${dueUser}) AND ?>=?`,at,REVIEWER_ID,at+30*DAY_MS,floor),
      stmt(db,`SELECT * FROM account_retention_mail WHERE user_id=(${dueUser}) ORDER BY stage DESC,recipient`,at,REVIEWER_ID),
    ]);
    const user=selected[1].results[0];if(!user)return counts;
    counts.selected=1;
    if(user.stage===0){
      const result=await deleteData({request:{method:'POST'},db,email:user.email,authenticatedUid:user.user_id,
        body:{confirmation:'DELETE'},account:true,garminReason:'inactive_account',at,
        transactionGuard:guard(db,`EXISTS(SELECT 1 FROM users u JOIN account_retention r USING(user_id)
          WHERE u.user_id=? AND u.last_active_at IS ? AND r.cycle_id=? AND r.stage=0 AND r.deletion_at<=? AND r.deletion_at>=?)`,
          user.user_id,user.last_active_at,user.cycle_id,at,floor)});
      counts.deleted=result.counts.users;return counts;
    }
    // A globally broken mail configuration is an operator fault, not evidence
    // that each address is dead. It pauses warnings and therefore deletion.
    if(!configured(env)){counts.errors++;return counts;}
    const stage=user.stage??30,cycle=user.cycle_id??crypto.randomUUID(),lease=crypto.randomUUID();
    const mail=selected[2].results.filter(r=>r.stage===stage);
    const recipients=[['primary',user.email],...(user.backup_email?[['backup',user.backup_email]]:[])];
    const eligible=recipients.filter(([key])=>{const row=mail.find(r=>r.recipient===key);return !row||row.state==='pending'||row.state==='failed'&&row.attempts<MAX_MAIL_ATTEMPTS&&row.retry_at<=at;});
    // Include the full send lease and round UP to a displayed minute. A late
    // retry or crash recovery can only move the promised date later.
    const deletionAt=Math.max(user.deletion_at??0,user.inactive_after,floor,Math.ceil((at+stage*DAY_MS+MAIL_LEASE_MS)/60000)*60000);
    const claims=await db.batch([
      guard(db,`EXISTS(SELECT 1 FROM users WHERE user_id=? AND last_active_at IS ? AND retention_check_at=?)
        AND NOT EXISTS(SELECT 1 FROM account_retention WHERE user_id=? AND lease_until>?)`,user.user_id,user.last_active_at,user.retention_check_at,user.user_id,at),
      stmt(db,`INSERT INTO account_retention(user_id,cycle_id,deletion_at,stage,lease,lease_until) VALUES(?,?,?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET deletion_at=excluded.deletion_at,lease=excluded.lease,lease_until=excluded.lease_until`,user.user_id,cycle,deletionAt,stage,lease,at+MAIL_LEASE_MS),
      stmt(db,"UPDATE account_retention_mail SET state='unknown' WHERE user_id=? AND stage=? AND state='claimed' AND attempted_at<=?",user.user_id,stage,at-MAIL_LEASE_MS),
      ...eligible.map(([key])=>stmt(db,`INSERT INTO account_retention_mail(user_id,stage,recipient) VALUES(?,?,?) ON CONFLICT DO NOTHING`,user.user_id,stage,key)),
      stmt(db,`UPDATE account_retention_mail SET state='claimed',claim=?,attempts=attempts+1,attempted_at=?,retry_at=?
        WHERE user_id=? AND stage=? AND (state='pending' OR (state='failed' AND attempts<3 AND retry_at<=?)) RETURNING recipient`,lease,at,at+DAY_MS,user.user_id,stage,at),
      stmt(db,'UPDATE users SET retention_check_at=? WHERE user_id=?',at+MAIL_LEASE_MS,user.user_id),
    ]);
    const claimed=claims.at(-2).results;
    counts.unknown+=mail.filter(row=>row.state==='claimed'&&row.attempted_at<=at-MAIL_LEASE_MS).length;
    // Check cancellation/deletion again after the durable claim and immediately
    // before dispatch. A vanished cycle never creates another mail attempt.
    const live=await stmt(db,`SELECT 1 ok FROM account_retention r JOIN users u USING(user_id)
      WHERE r.user_id=? AND r.cycle_id=? AND r.lease=? AND r.lease_until>? AND u.last_active_at IS ?`,user.user_id,cycle,lease,now(),user.last_active_at).first();
    if(!live)return counts;
    const outcomes=await Promise.all(claimed.map(async row=>{
      const to=recipients.find(([key])=>key===row.recipient)?.[1];
      const state=to?await sendInactiveEmail(env,to,{days:stage,deletionAt,settings:user},work.fetcher):'failed';
      counts[state]++;return {...row,state};
    }));
    const finished=now();
    await db.batch([
      ...outcomes.map(row=>stmt(db,'UPDATE account_retention_mail SET state=? WHERE user_id=? AND stage=? AND recipient=? AND claim=?',row.state,user.user_id,stage,row.recipient,lease)),
      // Sending beyond the lease is not expected (transport timeout is 10 s),
      // but the actual completion time still cannot shorten the warning lead.
      stmt(db,`UPDATE account_retention SET deletion_at=MAX(deletion_at,?),stage=CASE WHEN NOT EXISTS
        (SELECT 1 FROM account_retention_mail m WHERE m.user_id=account_retention.user_id AND m.stage=? AND NOT (${terminal}))
        THEN ? ELSE stage END WHERE user_id=? AND cycle_id=? AND lease=?`,Math.ceil((finished+stage*DAY_MS)/60000)*60000,stage,stage===30?7:0,user.user_id,cycle,lease),
      // Check one complete minute before the latest start that fits the full
      // send lease. Dispatch anywhere in that minute preserves the promised
      // date; late runs can only extend it. Deletion eligibility stays exact.
      stmt(db,`UPDATE users SET retention_check_at=(SELECT CASE WHEN r.stage=? THEN
        COALESCE((SELECT MIN(CASE WHEN m.state='claimed' THEN m.attempted_at+? ELSE m.retry_at END)
          FROM account_retention_mail m WHERE m.user_id=r.user_id AND m.stage=? AND NOT (${terminal})),?)
        WHEN r.stage=7 THEN r.deletion_at-7*${DAY_MS}-${MAIL_LEASE_MS}-${MINUTE_MS}
        ELSE r.deletion_at END FROM account_retention r WHERE r.user_id=users.user_id)
        WHERE user_id=? AND EXISTS(SELECT 1 FROM account_retention WHERE user_id=? AND cycle_id=? AND lease=?)`,
        stage,MAIL_LEASE_MS,stage,finished+DAY_MS,user.user_id,user.user_id,cycle,lease),
      stmt(db,'UPDATE account_retention SET lease=NULL,lease_until=NULL WHERE user_id=? AND cycle_id=? AND lease=?',user.user_id,cycle,lease),
    ]);
    return counts;
  } catch(error) {
    // A stale snapshot loses the race without sending or deleting anything.
    if(!/RETENTION_CHANGED|malformed JSON/.test(error.message))counts.errors++;
    return counts;
  } finally {
    work.release();counts.budget_used=budget.used-before;log(JSON.stringify(counts));
  }
}
