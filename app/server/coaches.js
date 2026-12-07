import { HttpError, signedOut } from './auth.js';
import { REVIEWER_ID, refuseDemo } from './reviewer.js';
import { feedStatements } from './api-feed.js';
import { normalizeEmail } from './email-identity.js';
import { hash } from './own-login.js';
import { sendCoachInviteEmail } from './email.js';
import { coachApiPermission,removeCoachApi } from './api-access-lifecycle.js';

export const COACH_RESOURCES = Object.freeze(['coaches','coach-invites','coach-invite-send','coach-inbox','coach-accept','coach-decline','coach-links','following']);
export const INVITE_MS = 14 * 86400000;
export const SEND_LIMITS = Object.freeze([['inviter-hour',5,3600000],['inviter-day',20,86400000],['pair-day',3,86400000],['recipient-day',10,86400000]]);
const stmt = (db,sql,...args) => db.prepare(sql).bind(...args);
// Round 4 part 2b: every refusal here keeps its English and gains a stable code, which Settings > Coaching says from the catalog.
const fail = (status,message,code) => { throw new HttpError(status,message,code); };
const conflict = () => fail(409,'This relationship changed or is unavailable. Reload and review it again.','relationship_changed');
const unavailable = () => fail(404,'Relationship not found.','relationship_not_found');
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
function fields(body,allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k=>!allowed.includes(k))) fail(400,'Unknown or invalid fields.','unknown_fields');
}
function version(body) {
  if (!Number.isSafeInteger(body.version) || body.version < 1) fail(400,'Reload to get the current version.','reload_version');
  return body.version;
}
// A field's two refusals are code+'_plain' and code+'_length'; each field and limit has its own whole sentence.
// lengthLabel: the length sentence's own subject where it differs (none since 116a: Rename's label is 'The private name').
export function coachText(value,label,max,required=true,code,lengthLabel=label) {
  if (typeof value !== 'string' || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}<>]/u.test(value) || /@|\b[a-z][a-z0-9+.-]*:[^\s]|www\.|\b[\p{L}\p{N}-]+\.[\p{L}]{2,}(?:\b|\/)|\]\s*\(/iu.test(value)) fail(400,`${label} must be plain, single-line text without links or email addresses.`,code&&code+'_plain');
  const clean=value.trim().normalize('NFC');
  if ((required&&!clean) || Array.from(clean).length > max) fail(400,`${lengthLabel} must be ${required?'1-':''}${max} characters${required?'':' or fewer'}.`,code&&code+'_length');
  return clean;
}
function names(body) {
  if (typeof body.can_plan !== 'boolean') fail(400,'Choose whether to allow planning edits.','coach_planning_choice');
  return {shared_name:coachText(body.shared_name,'Your name',40,true,'coach_name'),private_label:coachText(body.private_label===undefined?'':body.private_label,'Private coach nickname',60,false,'coach_nickname'),can_plan:Number(body.can_plan)};
}
function selfContext(request) {
  const url=new URL(request.url),context=request.headers.get('X-Peakfade-Context');
  if ((context!==null&&context!=='self') || url.search) fail(400,'Switch back to your own data to manage coaching.','relationship_self');
}
// A failed guard raises inside the batch, rolling back every earlier statement.
// No ignored zero-row "guard" is treated as authorization.
const guard = (db,condition,...args) => stmt(db,`SELECT CASE WHEN (${condition}) THEN 1 ELSE json('COACH_CONFLICT') END AS ok`,...args);
async function transaction(db,statements,onConflict=conflict) {
  try { return await db.batch(statements); }
  catch(error) { if (/malformed JSON|COACH_CONFLICT/.test(error.message)) return onConflict(); throw error; }
}
const actorGuard=(db,uid,email)=>guard(db,'EXISTS(SELECT 1 FROM users WHERE user_id=? AND email=?)',uid,email);
async function cleanup(db,uid,email,at) {
  // Bounded, actor-related lazy cleanup; authorization never relies on it.
  await transaction(db,[actorGuard(db,uid,email),
    stmt(db,`DELETE FROM coach_invite_limits WHERE rowid IN (SELECT rowid FROM coach_invite_limits WHERE expires_at<=?
      AND (inviter_id=? OR recipient_email=? OR (bucket='recipient-day' AND recipient_email IN (SELECT invited_email FROM coach_invites WHERE owner_id=?))) LIMIT 100)`,at,uid,email,uid),
    stmt(db,`DELETE FROM coach_invites WHERE rowid IN (SELECT rowid FROM coach_invites WHERE (owner_id=? OR invited_email=?)
      AND ((state IN ('cancelled','declined','expired') AND COALESCE(closed_at,expires_at)<=?) OR (state='pending' AND expires_at<=?)) LIMIT 100)`,uid,email,at-30*86400000,at-30*86400000),
  ]);
}
const capSQL='((SELECT count(*) FROM coach_links WHERE owner_id=?) + (SELECT count(*) FROM coach_invites WHERE owner_id=? AND state=\'pending\' AND expires_at>?))';
function ownerInvite(row,at) {
  return {id:row.id,email:row.invited_email,shared_name:row.shared_name,private_label:row.private_label,can_plan:!!row.can_plan,
    state:row.state==='pending'&&row.expires_at<=at?'expired':row.state,created_at:row.created_at,expires_at:row.expires_at,version:row.version,
    email_state:row.email_state==='sending'&&row.last_attempt_at<=at-60000?'unknown':row.email_state,attempt_count:row.attempt_count,last_attempt_at:row.last_attempt_at};
}
const followColumns='l.id,l.shared_name,l.picker_code,l.can_plan,l.version,l.created_at,p.coach_rename';
const followQuery=`SELECT ${followColumns} FROM coach_links l LEFT JOIN coach_link_preferences p ON p.link_id=l.id WHERE l.coach_id=?`;
const boolRow=row=>({...row,can_plan:!!row.can_plan});
const inviteRead=(db,id,uid)=>stmt(db,'SELECT * FROM coach_invites WHERE id=? AND owner_id=?',id,uid).first();
const followRead=(db,id,uid)=>stmt(db,followQuery+' AND l.id=?',uid,id).first();
function codes() {
  return Array.from({length:32},()=>Array.from(crypto.getRandomValues(new Uint8Array(4)),n=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[n%36]).join(''));
}
async function lists(db,uid,email,resource,at) {
  const queries=resource==='coaches'?[
    stmt(db,'SELECT * FROM coach_invites WHERE owner_id=? ORDER BY created_at DESC,id',uid),
    stmt(db,'SELECT l.id,u.email,l.shared_name,l.private_label,l.can_plan,l.version,l.created_at,COALESCE(p.allow_api,0) AS allow_api FROM coach_links l JOIN users u ON u.user_id=l.coach_id LEFT JOIN coach_api_permissions p ON p.link_id=l.id WHERE l.owner_id=? ORDER BY l.created_at,l.id',uid),
    stmt(db,'SELECT last_shared_name FROM coach_owner_preferences WHERE user_id=?',uid),
    stmt(db,"SELECT id,label,action,before_json,after_json,occurred_at FROM api_access_events WHERE user_id=? AND action IN ('coach_permission','coach_removed') ORDER BY occurred_at DESC,id DESC LIMIT 100",uid),
  ]:resource==='coach-inbox'?[
    stmt(db,"SELECT id,shared_name,can_plan,expires_at,version FROM coach_invites WHERE invited_email=? AND state='pending' AND expires_at>? AND owner_id<>? ORDER BY created_at,id",email,at,uid),
  ]:[stmt(db,followQuery+' ORDER BY COALESCE(p.coach_rename,l.shared_name),l.picker_code',uid)];
  if (resource === 'coach-inbox' && uid === REVIEWER_ID) return {invitations:[]};
  const result=await transaction(db,[actorGuard(db,uid,email),...queries]);
  return resource==='coaches'?{invites:result[1].results.map(r=>ownerInvite(r,at)),links:result[2].results.map(r=>({...boolRow(r),allow_api:!!r.allow_api})),last_shared_name:result[3].results[0]?.last_shared_name??'',access_events:result[4].results}:
    resource==='coach-inbox'?{invitations:result[1].results.map(boolRow)}:{following:result[1].results.map(boolRow)};
}
async function sendInvite({db,uid,email,id,env,now,fetcher}) {
  const row=await inviteRead(db,id,uid);if(!row)unavailable();
  if (await stmt(db,'SELECT 1 FROM users WHERE user_id=? AND email=?',REVIEWER_ID,row.invited_email).first())
    refuseDemo('The demo account cannot receive coach invitations.','demo_invited');
  const at=now();
  if(row.state!=='pending'||row.expires_at<=at)conflict();
  if(row.last_attempt_at!==null&&row.last_attempt_at>at-60000)fail(429,'Wait 60 seconds before sending again.','invite_wait');
  const buckets=SEND_LIMITS.map(([bucket,max,window])=>({bucket,max,window,
    subject:bucket==='recipient-day'?row.invited_email:bucket==='pair-day'?JSON.stringify([uid,row.invited_email]):uid,
    inviter:bucket==='recipient-day'?null:uid,recipient:bucket.includes('day')&&['pair-day','recipient-day'].includes(bucket)?row.invited_email:null}));
  const claimed=await transaction(db,[actorGuard(db,uid,email),
    guard(db,"EXISTS(SELECT 1 FROM coach_invites WHERE id=? AND owner_id=? AND create_digest=? AND created_at=? AND state='pending' AND expires_at>? AND attempt_count=? AND (last_attempt_at IS NULL OR last_attempt_at<=?))",id,uid,row.create_digest,row.created_at,at,row.attempt_count,at-60000),
    ...buckets.map(b=>guard(db,'NOT EXISTS(SELECT 1 FROM coach_invite_limits WHERE bucket=? AND subject=? AND expires_at>? AND count>=?)',b.bucket,b.subject,at,b.max)),
    ...buckets.map(b=>stmt(db,`INSERT INTO coach_invite_limits(bucket,subject,inviter_id,recipient_email,count,expires_at) VALUES(?,?,?,?,1,?)
      ON CONFLICT(bucket,subject) DO UPDATE SET count=CASE WHEN expires_at<=? THEN 1 ELSE count+1 END,
      expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END`,b.bucket,b.subject,b.inviter,b.recipient,at+b.window,at,at)),
    stmt(db,"UPDATE coach_invites SET email_state='sending',attempt_count=attempt_count+1,last_attempt_at=? WHERE id=? AND owner_id=? RETURNING *",at,id,uid),
  ],()=>fail(429,'Email delivery is unavailable. Please try again later.','email_delivery_unavailable'));
  const attempt=claimed.at(-1).results[0];
  // Round 4 part 3: in the inviting account's saved language (the invited person may have no account yet).
  const language=(await stmt(db,'SELECT language FROM settings WHERE user_id=?',uid).first())?.language??null;
  const state=await sendCoachInviteEmail(env,attempt.invited_email,attempt,fetcher,language);
  await stmt(db,"UPDATE coach_invites SET email_state=?,emailed_at=? WHERE id=? AND owner_id=? AND state='pending' AND email_state='sending' AND attempt_count=? AND last_attempt_at=?",
    state,state==='sent'?now():null,id,uid,attempt.attempt_count,at).run();
  const final=await inviteRead(db,id,uid);if(!final)unavailable();
  return ownerInvite(final,now());
}
async function createInvite(args) {
  const {db,uid,email,body,now}=args;
  fields(body,['request_id','email','shared_name','private_label','can_plan']);
  if(!uuid(body.request_id))fail(400,'Invalid invitation reference.','invitation_reference');
  const recipient=normalizeEmail(body.email),values=names(body),id=body.request_id;
  if(recipient===email)fail(400,'You cannot invite yourself.','invite_self');
  if (await stmt(db,'SELECT 1 FROM users WHERE user_id=? AND email=?',REVIEWER_ID,recipient).first())
    refuseDemo('The demo account cannot receive coach invitations.','demo_invited');
  const digest=await hash(JSON.stringify([recipient,values.shared_name,values.private_label,values.can_plan]));
  const replay=async()=>{
    const row=await inviteRead(db,id,uid);
    if(!row||row.create_digest!==digest)conflict();
    return ownerInvite(row,now());
  };
  const existing=await stmt(db,'SELECT id FROM coach_invites WHERE id=?',id).first();
  if(existing)return replay();
  const at=now();
  if((await stmt(db,`SELECT ${capSQL} AS n`,uid,uid,at).first()).n>=10)fail(409,'You can have at most 10 pending or active coaches.','coach_limit');
  const result=await transaction(db,[actorGuard(db,uid,email),
    stmt(db,"UPDATE coach_invites SET state='expired',closed_at=?,version=version+1 WHERE owner_id=? AND state='pending' AND expires_at<=?",at,uid,at),
    guard(db,'NOT EXISTS(SELECT 1 FROM users WHERE user_id=? AND email=?)',REVIEWER_ID,recipient),
    guard(db,`NOT EXISTS(SELECT 1 FROM coach_invites WHERE id=?) AND ${capSQL}<10
      AND NOT EXISTS(SELECT 1 FROM coach_invites WHERE owner_id=? AND invited_email=? AND state='pending')
      AND NOT EXISTS(SELECT 1 FROM coach_links l JOIN users u ON u.user_id=l.coach_id WHERE l.owner_id=? AND u.email=?)`,id,uid,uid,at,uid,recipient,uid,recipient),
    stmt(db,"INSERT INTO coach_invites(id,create_digest,owner_id,invited_email,shared_name,private_label,can_plan,state,created_at,expires_at) VALUES(?,?,?,?,?,?,?,'pending',?,?)",id,digest,uid,recipient,values.shared_name,values.private_label,values.can_plan,at,at+INVITE_MS),
    stmt(db,'INSERT INTO coach_owner_preferences(user_id,last_shared_name) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET last_shared_name=excluded.last_shared_name',uid,values.shared_name),
    ...feedStatements(db,uid,{kind:'coaching',at,visibility:'owner'}),
  ],async()=>({replay:await replay()}));
  if(result.replay)return result.replay;
  // Saving is independent of delivery. Quota failures preserve the pending row.
  try {return await sendInvite({...args,id});}
  // The saved invitation's delivery notice carries its code too (delivery_notice_code), as its refusal does.
  catch(error) {if(error instanceof HttpError&&error.status===429)return {...ownerInvite(await inviteRead(db,id,uid),now()),delivery_notice:'Email delivery is unavailable. Please try again later.',delivery_notice_code:'email_delivery_unavailable'};throw error;}
}
async function acceptInvite({db,uid,email,id,body,now}) {
  fields(body,['version']);const expected=version(body);
  const row=await stmt(db,'SELECT * FROM coach_invites WHERE id=? AND invited_email=?',id,email).first();
  if(!row)unavailable();
  const replay=async()=>{
    const results=await transaction(db,[actorGuard(db,uid,email),
      stmt(db,`${followQuery} AND l.id=(SELECT accepted_link_id FROM coach_invites WHERE id=? AND invited_email=? AND accepted_by=? AND state='accepted' AND version=?)`,uid,id,email,uid,expected+1)]);
    const link=results[1].results[0];if(!link)conflict();return boolRow(link);
  };
  if(row.state==='accepted')return replay();
  const at=now(),linkId=crypto.randomUUID(),picker=codes(),actor=codes();
  const pool='(VALUES '+picker.map(()=>'(?)').join(',')+')';
  const result=await transaction(db,[actorGuard(db,uid,email),
    guard(db,`EXISTS(SELECT 1 FROM coach_invites WHERE id=? AND invited_email=? AND owner_id=? AND create_digest=? AND created_at=? AND state='pending' AND version=? AND expires_at>? AND owner_id<>?)
      AND ${capSQL}<=10 AND NOT EXISTS(SELECT 1 FROM coach_links WHERE owner_id=? AND coach_id=?)`,id,email,row.owner_id,row.create_digest,row.created_at,expected,at,uid,row.owner_id,row.owner_id,at,row.owner_id,uid),
    stmt(db,`INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at)
      SELECT ?,owner_id,?,shared_name,private_label,can_plan,
      (SELECT column1 FROM ${pool} WHERE NOT EXISTS(SELECT 1 FROM coach_links WHERE coach_id=? AND picker_code=column1) LIMIT 1),
      (SELECT column1 FROM ${pool} WHERE NOT EXISTS(SELECT 1 FROM coach_links WHERE owner_id=? AND actor_ref=column1)
        AND NOT EXISTS(SELECT 1 FROM coach_change_events WHERE user_id=? AND actor_ref=column1) LIMIT 1),?
      FROM coach_invites WHERE id=?`,linkId,uid,...picker,uid,...actor,row.owner_id,row.owner_id,at,id),
    stmt(db,"UPDATE coach_invites SET state='accepted',closed_at=?,accepted_by=?,accepted_link_id=?,version=version+1 WHERE id=?",at,uid,linkId,id),
    ...feedStatements(db,uid,{kind:'coaching',at,visibility:'owner'}),
    ...feedStatements(db,row.owner_id,{kind:'coaching',at,visibility:'owner'}),
    stmt(db,followQuery+' AND l.id=?',uid,linkId),
  ],async()=>({replay:await replay()}));
  return result.replay??boolRow(result.at(-1).results[0]);
}
export async function coachApi({request,db,email,authenticatedUid,resource,id,body,env,now,fetcher}) {
  selfContext(request);email=normalizeEmail(email);
  const user=await stmt(db,'SELECT user_id FROM users WHERE email=?'+(authenticatedUid?' AND user_id=?':''),email,...(authenticatedUid?[authenticatedUid]:[])).first();
  if(!user)throw signedOut();
  const uid=user.user_id,method=request.method,args={request,db,uid,email,id,body,env,now,fetcher};
  await cleanup(db,uid,email,now());
  if(['coaches','coach-inbox'].includes(resource)||(resource==='following'&&!id)){
    if(id)unavailable();if(method!=='GET')fail(405,'Method not allowed.','method_not_allowed');
    return lists(db,uid,email,resource,now());
  }
  if(resource==='coach-invites'&&!id){if(method!=='POST')fail(405,'Method not allowed.','method_not_allowed');return createInvite(args);}
  if(!uuid(id))unavailable();
  if(resource==='coach-invite-send'){if(method!=='POST')fail(405,'Method not allowed.','method_not_allowed');fields(body,[]);return sendInvite(args);}
  if(resource==='coach-accept'){if(method!=='POST')fail(405,'Method not allowed.','method_not_allowed');return acceptInvite(args);}
  if(resource==='coach-decline'){
    if(method!=='POST')fail(405,'Method not allowed.','method_not_allowed');fields(body,['version']);const expected=version(body),at=now();
    await transaction(db,[actorGuard(db,uid,email),guard(db,"EXISTS(SELECT 1 FROM coach_invites WHERE id=? AND invited_email=? AND state='pending' AND version=? AND expires_at>?)",id,email,expected,at),
      ...feedStatements(db,(await stmt(db,'SELECT owner_id FROM coach_invites WHERE id=? AND invited_email=?',id,email).first())?.owner_id??null,{kind:'coaching',at,visibility:'owner'}),
      stmt(db,"UPDATE coach_invites SET state='declined',closed_at=?,version=version+1 WHERE id=? AND invited_email=?",at,id,email)]);
    return {declined:true};
  }
  if(!['PUT','DELETE'].includes(method))fail(405,'Method not allowed.','method_not_allowed');
  const following=resource==='following',invite=resource==='coach-invites';
  fields(body,method==='DELETE'?['version']:following?['version','rename']:['version','shared_name','private_label','can_plan',...(!invite?['allow_api']:[])]);
  if(Object.hasOwn(body,'allow_api')&&typeof body.allow_api!=='boolean')fail(400,'Choose whether to allow API/AI access.','coach_api_choice');
  const expected=version(body),at=now(),table=invite?'coach_invites':'coach_links',side=following?'coach_id':'owner_id';
  const condition=`id=? AND ${side}=? AND version=?`+(invite?" AND state='pending' AND expires_at>?":'');
  const bindings=[id,uid,expected,...(invite?[at]:[])];
  const statements=[actorGuard(db,uid,email),guard(db,`EXISTS(SELECT 1 FROM ${table} WHERE ${condition})`,...bindings)];
  const relationship=invite?null:await stmt(db,`SELECT owner_id,coach_id FROM coach_links WHERE id=? AND ${side}=?`,id,uid).first();
  statements.push(...feedStatements(db,uid,{kind:'coaching',at,visibility:'owner'}));
  if(relationship)statements.push(...feedStatements(db,following?relationship.owner_id:relationship.coach_id,{kind:'coaching',at,visibility:'owner'}));
  if(method==='DELETE') {
    if(invite)statements.push(stmt(db,"UPDATE coach_invites SET state='cancelled',closed_at=?,version=version+1 WHERE id=? AND owner_id=?",at,id,uid));
    else statements.push(...removeCoachApi(db,id,at),stmt(db,'DELETE FROM coach_link_preferences WHERE link_id=?',id),stmt(db,`DELETE FROM coach_links WHERE id=? AND ${side}=?`,id,uid));
  } else if(following) {
    const rename=body.rename===null?null:coachText(body.rename,'The private name',40,true,'coach_rename');
    statements.push(rename===null?stmt(db,'DELETE FROM coach_link_preferences WHERE link_id=?',id):
      stmt(db,'INSERT INTO coach_link_preferences(link_id,coach_rename) VALUES(?,?) ON CONFLICT(link_id) DO UPDATE SET coach_rename=excluded.coach_rename',id,rename),
      stmt(db,'UPDATE coach_links SET version=version+1 WHERE id=? AND coach_id=?',id,uid));
  } else {
    const value=names(body);
    if(!invite&&Object.hasOwn(body,'allow_api'))statements.push(...coachApiPermission(db,id,body.allow_api,at));
    statements.push(stmt(db,`UPDATE ${table} SET shared_name=?,private_label=?,can_plan=?,version=version+1 WHERE id=? AND owner_id=?`,value.shared_name,value.private_label,value.can_plan,id,uid));
  }
  await transaction(db,statements);
  if(method==='DELETE')return {removed:true};
  if(following){const link=await followRead(db,id,uid);if(!link)unavailable();return boolRow(link);}
  return lists(db,uid,email,'coaches',now());
}
