import { HttpError } from './auth.js';
import { normalizeEmail } from './email-identity.js';
import { CODE_MS, codeHash, randomCode, randomToken, hash, sessionDigest } from './own-login.js';
import { sendAccountEmail } from './email.js';
import { ACTIVE_EMAIL_RESERVATION } from './account-email-data.js';
import { activityStatement } from './activity.js';
import { feedStatements } from './api-feed.js';

export const UNDO_MS=7*86400000,COOLDOWN_MS=86400000;
export const ACCOUNT_REQUEST_MESSAGE="If this address can be used, we've sent a code.";
const invalid=()=>{throw new HttpError(400,'That code is invalid or expired. Try again or request a new code.','code_invalid');};
// Each refusal keeps its English and gives its code (auth.js), which Settings > Account reads.
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const guard=(db,sql,...args)=>stmt(db,`SELECT CASE WHEN (${sql}) THEN 1 ELSE json('ACCOUNT_EMAIL_GUARD') END`,...args);
const fields=(body,keys)=>{if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!keys.includes(k)))fail(400,'Invalid fields.','invalid_fields');};
const addressFree=`NOT EXISTS(SELECT 1 FROM users WHERE email=?) AND NOT EXISTS(SELECT 1 FROM account_backup_emails WHERE email=? AND NOT(user_id=? AND ?='change')) AND NOT EXISTS(SELECT 1 FROM account_email_undo r WHERE r.old_email=? AND ${ACTIVE_EMAIL_RESERVATION} AND NOT(r.user_id=? AND ?='change'))`;
export function allowedAccountEmail(env,email) {
  if(env.ALLOWED_EMAILS===undefined||env.ALLOWED_EMAILS==='')return;
  let allowed;
  try {
    if(typeof env.ALLOWED_EMAILS!=='string'||env.ALLOWED_EMAILS.length>25400)throw new Error();
    const entries=env.ALLOWED_EMAILS.split(',');if(entries.length>100||entries.some(e=>/REPLACE_/i.test(e)))throw new Error();
    allowed=new Set(entries.map(normalizeEmail));
  } catch { fail(503,'Email authentication is not configured.','email_auth_unconfigured'); }
  if(!allowed.has(email))fail(403,'During the private test, this email must be approved first. Write to support@peakfade.com.','email_not_approved');
}
function configured(env) {
  if(![env.TURNSTILE_SECRET,env.SMTP2GO_API_KEY].every(v=>typeof v==='string'&&v&&!/REPLACE_/i.test(v)))fail(503,'Account email is not configured.','account_email_unconfigured');
  let root;try{root=new URL(env.COACH_APP_ROOT);}catch{fail(503,'Account email is not configured.','account_email_unconfigured');}
  if(root.protocol!=='https:'||root.username||root.password||root.pathname!=='/'||root.search||root.hash||/REPLACE_/i.test(root.href))fail(503,'Account email is not configured.','account_email_unconfigured');
  return root;
}
async function limited(db,uid,address,at,verify=false) {
  // Quotas are shared across change/backup requests, including unavailable
  // addresses. Address subjects are hashed and never exposed in API responses.
  const windows=verify?[['try',20,900000]]:[['minute',1,60000],['hour',5,3600000],['day',10,86400000]];
  const scopes=verify?[['account',uid]]:[['account',uid],['address',await hash(address)]];
  const buckets=scopes.flatMap(([scope,subject])=>windows.map(([name,max,ms])=>({bucket:`${scope}-${name}`,subject,max,ms})));
  const result=await db.batch(buckets.map(b=>stmt(db,`INSERT INTO account_email_limits(user_id,bucket,subject,count,expires_at) VALUES(?,?,?,1,?)
    ON CONFLICT(bucket,subject) DO UPDATE SET count=CASE WHEN expires_at<=? THEN 1 ELSE MIN(count+1,?) END,
    expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END RETURNING count`,uid,b.bucket,b.subject,at+b.ms,at,b.max+1,at)));
  if(result.some((r,i)=>r.results[0].count>buckets[i].max))fail(429,'Too many attempts. Wait before requesting or entering another code.','account_too_many');
}
function cancelInvites(db,email,at) {
  // Invitation grants belong to the address the inviter chose. Never silently
  // redirect them to a new address, or let a later owner of the old email accept.
  return stmt(db,"UPDATE coach_invites SET state='cancelled',closed_at=?,version=version+1 WHERE invited_email=? AND state='pending'",at,email);
}
function clearLoginCodes(db,...emails) {
  return stmt(db,`DELETE FROM login_codes WHERE email IN (${emails.map(()=>'?').join(',')})`,...emails);
}
export async function accountEmailState(db,uid,digest,at) {
  const result=await db.batch([
    stmt(db,'SELECT email,email_cooldown_until FROM users WHERE user_id=?',uid),
    stmt(db,'SELECT email FROM account_backup_emails WHERE user_id=?',uid),
    stmt(db,'SELECT purpose,email,expires_at FROM account_email_codes WHERE user_id=? AND expires_at>?',uid,at),
    stmt(db,'SELECT backup_login FROM login_sessions WHERE user_id=? AND token_hash=?',uid,digest),
  ]);
  return {email:result[0].results[0]?.email,backup_email:result[1].results[0]?.email??null,
    pending:result[2].results,cooldown_until:result[0].results[0]?.email_cooldown_until??0,backup_login:!!result[3].results[0]?.backup_login};
}
export async function accountEmailApi({request,db,uid,email,id,body,env,now,fetcher=fetch,defer=work=>work}) {
  const digest=await sessionDigest(request),at=now(),method=request.method;
  // Account email changes require Peakfade's own session. Access-only identity
  // cannot follow an email rename safely without an operator-managed mapping.
  if(env.AUTH_MODE!=='own'||!digest)fail(409,'Sign in with a Peakfade email code to manage your account email.','account_own_sign_in');
  const actor=()=>guard(db,'EXISTS(SELECT 1 FROM users u JOIN login_sessions s ON s.user_id=u.user_id WHERE u.user_id=? AND u.email=? AND s.token_hash=? AND s.expires_at>?)',uid,email,digest,at);
  if(method==='GET')return accountEmailState(db,uid,digest,at);
  const root=configured(env),purpose=id;
  if(!['change','backup'].includes(purpose))fail(404,'Not found.','not_found');
  fields(body,['action','email','code','code_id']);
  if(!['request','confirm','cancel','remove'].includes(body.action)||(body.action==='remove'&&purpose!=='backup'))fail(400,'Invalid account action.','invalid_account_action');
  const state=await accountEmailState(db,uid,digest,at),backup=state.backup_email;
  if(['request','confirm','remove'].includes(body.action)&&state.cooldown_until>at)fail(409,'Email changes are paused for 24 hours after an undo. Try again later.','account_paused');
  const snapshot=()=>guard(db,'EXISTS(SELECT 1 FROM users WHERE user_id=? AND email=? AND email_cooldown_until<=?) AND (SELECT email FROM account_backup_emails WHERE user_id=?) IS ?',uid,email,at,uid,backup);
  if(body.action==='cancel'){
    await db.batch([actor(),stmt(db,'DELETE FROM account_email_codes WHERE user_id=? AND purpose=?',uid,purpose)]);
    return {cancelled:true};
  }
  if(body.action==='request'){
    const target=normalizeEmail(body.email);allowedAccountEmail(env,target);
    await limited(db,uid,target,at);
    const code=randomCode(),codeId=randomToken(),codeDigest=await codeHash(env,target,codeId,code,purpose);
    const result=await db.batch([actor(),snapshot(),
      stmt(db,'DELETE FROM account_email_limits WHERE rowid IN (SELECT rowid FROM account_email_limits WHERE expires_at<=? LIMIT 100)',at),
      stmt(db,'DELETE FROM account_email_undo WHERE user_id=? AND expires_at<=?',uid,at),
      stmt(db,`INSERT INTO account_email_codes(user_id,purpose,email,base_email,base_backup,code_id,code_hash,eligible,expires_at)
        VALUES(?,?,?,?,?,?,?,CASE WHEN ${addressFree} THEN 1 ELSE 0 END,?)
        ON CONFLICT(user_id,purpose) DO UPDATE SET email=excluded.email,base_email=excluded.base_email,base_backup=excluded.base_backup,
        code_id=excluded.code_id,code_hash=excluded.code_hash,eligible=excluded.eligible,expires_at=excluded.expires_at,attempts=0,claim=NULL RETURNING eligible`,
        uid,purpose,target,email,backup,codeId,codeDigest,target,target,uid,purpose,target,at,uid,purpose,at+CODE_MS),
      // Round 4 part 3: the code email is worded in the account's saved language.
      stmt(db,'SELECT language FROM settings WHERE user_id=?',uid)]);
    // In production waitUntil detaches provider latency from the identical
    // used/unused HTTP response. Neither delivery status nor eligibility leaks.
    await defer(result[4].results[0].eligible?sendAccountEmail(env,target,{kind:purpose+'_code',code,language:result[5].results[0]?.language??null},fetcher):Promise.resolve());
    return {message:ACCOUNT_REQUEST_MESSAGE,code:'code_requested'};
  }
  const {language=null,...settings}=await stmt(db,'SELECT timezone,time_format,language FROM settings WHERE user_id=?',uid).first()??{timezone:'UTC',time_format:'24'};
  if(body.action==='remove'){
    await db.batch([actor(),snapshot(),stmt(db,'DELETE FROM account_email_codes WHERE user_id=?',uid),
      clearLoginCodes(db,backup),stmt(db,'DELETE FROM account_backup_emails WHERE user_id=?',uid),
      ...feedStatements(db,uid,{kind:'account',at,visibility:'owner'})]);
    if(backup)await defer(Promise.all([email,backup].map(to=>sendAccountEmail(env,to,{kind:'backup_removed',address:backup,at,settings,language},fetcher))));
    return {removed:true};
  }
  await limited(db,uid,'',at,true);
  const row=await stmt(db,'SELECT * FROM account_email_codes WHERE user_id=? AND purpose=?',uid,purpose).first();
  const code=typeof body.code==='string'&&/^\d{6}$/.test(body.code)?body.code:'';
  const codeDigest=await codeHash(env,row?.email??'',row?.code_id??'',code,purpose),claim=randomToken();
  const attempt=await db.batch([actor(),stmt(db,`UPDATE account_email_codes SET attempts=attempts+1,
    claim=CASE WHEN code_hash=? AND eligible=1 THEN ? ELSE NULL END WHERE user_id=? AND purpose=? AND code_id=? AND expires_at>? AND attempts<5 AND claim IS NULL RETURNING claim`,
    codeDigest,claim,uid,purpose,row?.code_id??'',at)]);
  if(attempt[1].results[0]?.claim!==claim)invalid();
  allowedAccountEmail(env,row.email);
  const token=randomToken(),undoDigest=await hash(token),undoURL=new URL('account-undo',root);undoURL.hash=token;
  const changes=purpose==='change'?[
    stmt(db,'DELETE FROM account_backup_emails WHERE user_id=? AND email=?',uid,row.email),
    stmt(db,'UPDATE users SET email=? WHERE user_id=?',row.email,uid),
    stmt(db,'UPDATE login_sessions SET backup_login=0 WHERE user_id=?',uid),
    stmt(db,'INSERT INTO account_email_undo(token_hash,user_id,old_email,new_email,created_at,expires_at) VALUES(?,?,?,?,?,?)',undoDigest,uid,email,row.email,at,at+UNDO_MS),
    cancelInvites(db,email,at),
  ]:[stmt(db,`INSERT INTO account_backup_emails(user_id,email,confirmed_at) VALUES(?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,confirmed_at=excluded.confirmed_at`,uid,row.email,at)];
  try {
    await db.batch([actor(),snapshot(),guard(db,`EXISTS(SELECT 1 FROM account_email_codes WHERE user_id=? AND purpose=? AND claim=? AND base_email=? AND base_backup IS ?) AND ${addressFree}`,uid,purpose,claim,email,backup,row.email,row.email,uid,purpose,row.email,at,uid,purpose),
      ...changes,clearLoginCodes(db,email,row.email,backup),stmt(db,'DELETE FROM account_email_codes WHERE user_id=?',uid),
      ...feedStatements(db,uid,{kind:'account',at,visibility:'owner'})]);
  } catch(error) {
    if(/ACCOUNT_EMAIL|UNIQUE|malformed JSON/i.test(error.message))invalid();
    throw error;
  }
  const details={kind:purpose==='change'?'changed':backup?'backup_changed':'backup_added',address:row.email,at,settings,language,...(purpose==='change'?{undoURL:undoURL.href}:{})};
  await defer(Promise.all([...new Set([email,backup].filter(Boolean))].map(to=>sendAccountEmail(env,to,details,fetcher))));
  return {saved:true};
}
export async function undoEmailApi({request,db,body,now}) {
  fields(body,['token','action']);
  if(!['inspect','restore'].includes(body.action))fail(400,'Invalid action.','invalid_action');
  const at=now(),token=typeof body.token==='string'&&/^[a-f0-9]{64}$/.test(body.token)?body.token:'',digest=await hash(token);
  const row=token?await stmt(db,'SELECT * FROM account_email_undo WHERE token_hash=? AND expires_at>?',digest,at).first():null;
  if(!row)return {state:'expired'};
  const unavailable=await stmt(db,`SELECT user_id FROM users WHERE email=? AND user_id<>?
    UNION ALL SELECT user_id FROM account_backup_emails WHERE email=? AND user_id<>?`,row.old_email,row.user_id,row.old_email,row.user_id).first();
  if(unavailable)return {state:'taken'};
  if(body.action==='inspect'){
    await activityStatement(db,at,'user_id IN (SELECT user_id FROM account_email_undo WHERE token_hash=? AND expires_at>?)',digest,at).run();
    return {state:'valid'};
  }
  try {
    await db.batch([
      guard(db,'EXISTS(SELECT 1 FROM account_email_undo WHERE token_hash=? AND expires_at>?)',digest,at),
      activityStatement(db,at,'user_id=?',row.user_id),
      // Invalidate codes at all current and restored addresses before releasing
      // any address. All earlier undo links die in this same transaction.
      stmt(db,`DELETE FROM login_codes WHERE email=? OR email IN (SELECT email FROM users WHERE user_id=? UNION ALL SELECT email FROM account_backup_emails WHERE user_id=?)`,row.old_email,row.user_id,row.user_id),
      stmt(db,"UPDATE coach_invites SET state='cancelled',closed_at=?,version=version+1 WHERE state='pending' AND invited_email IN (SELECT email FROM users WHERE user_id=?)",at,row.user_id),
      stmt(db,'DELETE FROM account_backup_emails WHERE user_id=?',row.user_id),
      stmt(db,'UPDATE users SET email=?,email_cooldown_until=? WHERE user_id=?',row.old_email,at+COOLDOWN_MS,row.user_id),
      stmt(db,'DELETE FROM push_subscriptions WHERE user_id=?',row.user_id),
      stmt(db,'DELETE FROM login_sessions WHERE user_id=?',row.user_id),
      ...revokeAccountKeys(db,row.user_id,at),
      stmt(db,'DELETE FROM account_email_codes WHERE user_id=?',row.user_id),
      stmt(db,'DELETE FROM account_email_undo WHERE user_id=?',row.user_id),
    ]);
  } catch(error) {
    if(/ACCOUNT_EMAIL_UNAVAILABLE|UNIQUE/i.test(error.message))return {state:'taken'};
    if(/malformed JSON/i.test(error.message))return {state:'expired'};
    throw error;
  }
  return {state:'restored'};
}
import { revokeAccountKeys } from './api-access-lifecycle.js';
