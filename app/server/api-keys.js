import { HttpError, signedOut } from './auth.js';
import { DEVICE_APP } from '../public/lib/oauth-consent.js';
import { feedStatements } from './api-feed.js';
import { hash } from './own-login.js';
import { coachText } from './coaches.js';
import { expiryAt, dayBoundary } from './api-days.js';
import { stmt, accessGuard, actorGuard, accessBatch, accessEvent } from './api-access-db.js';
import { rolloverStatement, usageBody } from './api-usage.js';
import { oauthCredentialGuard,revokeConnection } from './oauth-credential.js';
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};
// The stored label of an app on this device (oauth-redirects.js), known by its unverified connection rather than by
// its words: an access event or the limit line that names one gives the code device_app with the label.
const deviceLabel=grant=>`EXISTS(SELECT 1 FROM api_oauth_connections c WHERE c.grant_id=${grant} AND c.unverified=1)`;
const columns='g.id,g.kind,g.name,g.can_read,g.can_write,g.can_delete,g.version,g.created_at,g.expires_at,g.revoked_at,g.last_used_at';
export const KEY_PATTERN=/^pfk_([0-9a-f]{32})_([A-Za-z0-9_-]{42}[AEIMQUYcgkosw048])$/;
export function parseKey(request) {
  const raw=request.headers.get('Authorization');
  if(typeof raw!=='string'||raw.length>128||!/^Bearer pfk_/.test(raw))return null;
  const key=raw.slice(7);return KEY_PATTERN.test(key)?key:null;
}
export async function lookupKey(db,key,at) {
  if(typeof key!=='string'||!KEY_PATTERN.test(key))return null;
  const digest=await hash(key);
  const grant=await stmt(db,`SELECT g.*,s.timezone FROM api_key_secrets k JOIN api_grants g ON g.id=k.grant_id
    JOIN users u ON u.user_id=g.actor_id JOIN settings s ON s.user_id=u.user_id
    WHERE k.public_id=? AND k.key_hash=? AND g.kind='key' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?)`,key.match(KEY_PATTERN)[1],digest,at).first();
  return grant?{grant,digest}:null;
}
export function credentialGuard(db,credential,at) {
  if(credential.type==='oauth')return oauthCredentialGuard(db,credential,at);
  return accessGuard(db,`EXISTS(SELECT 1 FROM api_key_secrets k JOIN api_grants g ON g.id=k.grant_id
    JOIN users u ON u.user_id=g.actor_id JOIN settings s ON s.user_id=u.user_id
    WHERE g.id=? AND g.actor_id=? AND g.version=? AND k.key_hash=? AND s.timezone=?
    AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?))`,credential.grant.id,credential.grant.actor_id,credential.grant.version,credential.digest,credential.grant.timezone,at);
}
export const selectedPeopleSQL=`SELECT a.grant_id,a.context,l.shared_name FROM api_grant_subjects a
  JOIN api_grants g ON g.id=a.grant_id LEFT JOIN coach_links l ON l.id=a.coach_link_id
  LEFT JOIN coach_api_permissions p ON p.link_id=l.id WHERE g.actor_id=?
  AND (a.context='self' OR (l.coach_id=g.actor_id AND p.allow_api=1)) ORDER BY a.grant_id,a.context`;
export async function keySettings(db,uid,at,{garmin=false}={}) {
  const settings=await stmt(db,'SELECT timezone FROM settings WHERE user_id=?',uid).first();if(!settings)throw signedOut();
  const result=await accessBatch(db,[actorGuard(db,uid),accessGuard(db,'EXISTS(SELECT 1 FROM settings WHERE user_id=? AND timezone=?)',uid,settings.timezone),rolloverStatement(db,uid,settings.timezone,at),
    stmt(db,`SELECT ${columns}${garmin?',g.share_garmin,g.share_garmin_at':''},k.display_suffix,c.client_host,c.unverified,c.ceiling_read,c.ceiling_write,c.ceiling_delete,COALESCE(d.admitted,0) AS used,COALESCE(d.limited,0) AS limited,COALESCE(d.attempted,0) AS attempted
      FROM api_grants g LEFT JOIN api_key_secrets k ON k.grant_id=g.id
      LEFT JOIN api_oauth_connections c ON c.grant_id=g.id
      LEFT JOIN api_rate_accounts r ON r.actor_id=g.actor_id LEFT JOIN api_usage_daily d ON d.grant_id=g.id AND d.day_start=r.day_start
      WHERE g.actor_id=? ORDER BY g.created_at,g.id`,uid),
    stmt(db,selectedPeopleSQL,uid),
    stmt(db,`SELECT 'coach:' || l.id AS context,l.shared_name AS label,l.can_plan FROM coach_links l
      JOIN coach_api_permissions p ON p.link_id=l.id JOIN users u ON u.user_id=l.owner_id
      WHERE l.coach_id=? AND p.allow_api=1 ORDER BY l.shared_name,l.id`,uid),
    stmt(db,`SELECT r.*,g.name AS last_limited_name,g.name=? AND ${deviceLabel('g.id')} AS last_limited_device FROM api_rate_accounts r LEFT JOIN api_grants g ON g.id=r.last_limited_grant WHERE r.actor_id=?`,DEVICE_APP,uid),
    stmt(db,`SELECT e.id,e.label,e.action,e.before_json,e.after_json,e.occurred_at,e.label=? AND ${deviceLabel('e.grant_id')} AS device FROM api_access_events e WHERE e.user_id=? ORDER BY e.occurred_at DESC,e.id DESC LIMIT 100`,DEVICE_APP,uid)]);
  const rows=result[3].results,people=result[4].results,rate=result[6].results[0];
  // The limit line names a removed key, or an app on this device, by its code too.
  const limitCode=rate.last_limited_name==null?{name_code:'removed_key'}:rate.last_limited_device?{name_code:'device_app'}:{};
  return {grants:rows.filter(r=>r.revoked_at===null).map(({unverified,...row})=>({...row,...(unverified?{unverified:true}:{}),kind:row.client_host?'oauth':row.kind,...(row.client_host?{can_read:row.can_read&row.ceiling_read,can_write:row.can_write&row.ceiling_write,can_delete:row.can_delete&row.ceiling_delete}:{}),people:people.filter(p=>p.grant_id===row.id).map(p=>({context:p.context,label:p.context==='self'?'Your data':p.shared_name})),expired:row.expires_at!==null&&row.expires_at<=at})),
    removed_usage:rows.filter(r=>r.revoked_at!==null).reduce((a,r)=>({used:a.used+r.used,limited:a.limited+r.limited}),{used:0,limited:0}),
    available_people:[{context:'self',label:'Your data'},...result[5].results],usage:usageBody(rate),
    counters:{minute:rate.minute_count,hour:rate.hour_count},zone_transition:!!rate.zone_transition,
    last_limit:rate.last_limited_at===null?null:{at:rate.last_limited_at,windows:rate.limiting_windows,name:rate.last_limited_name??'Removed key',...limitCode},events:result[7].results.map(({device,...event})=>device?{...event,label_code:'device_app'}:event)};
}
// Round 4 part 2b: every refusal here keeps its English and gains a stable code, which Settings > Keys says from the catalog.
function fields(body,keys) {
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!keys.includes(k)))fail(400,'Unknown or invalid key fields.','unknown_key_fields');
}
function rights(body) {
  for(const k of ['can_read','can_write','can_delete'])if(typeof body[k]!=='boolean')fail(400,'Choose each key permission.','key_permissions');
  return ['can_read','can_write','can_delete'].map(k=>Number(body[k]));
}
async function newSecret() {
  const publicId=crypto.randomUUID().replaceAll('-',''),bytes=crypto.getRandomValues(new Uint8Array(32));
  const secret=btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
  const key=`pfk_${publicId}_${secret}`;
  return {publicId,key,digest:await hash(key)};
}
// A coaching client the key's owner may still reach: the same rule as key creation and every API request.
const allowedSubject=`(a.context='self' OR EXISTS(SELECT 1 FROM coach_links l JOIN coach_api_permissions p ON p.link_id=l.id
  JOIN users u ON u.user_id=l.owner_id WHERE l.id=a.coach_link_id AND l.coach_id=? AND p.allow_api=1))`;
// Replace swaps only the secret of an API key. The record keeps its id, name, rights (a paused key stays
// paused), expiry, usage and measurement source; withdrawn coaching clients are dropped. One batch: the
// old key stops when the new one starts, and any guard failure leaves the old key unchanged.
async function replaceKey({db,uid,id,body,at}) {
  fields(body,['action','version']);
  if(body.action!=='replace')fail(400,'Unknown key action.','unknown_key_action');
  if(!Number.isSafeInteger(body.version)||body.version<1)fail(400,'Reload to get the current version.','reload_version');
  const old=await stmt(db,`SELECT ${columns},k.display_suffix,c.grant_id AS connection FROM api_grants g
    LEFT JOIN api_key_secrets k ON k.grant_id=g.id LEFT JOIN api_oauth_connections c ON c.grant_id=g.id
    WHERE g.id=? AND g.actor_id=? AND g.revoked_at IS NULL`,id,uid).first();
  if(!old)fail(404,'Key not found.','key_not_found');
  if(old.connection||!old.display_suffix)fail(400,'Only API keys can be replaced. AI connections reconnect in the AI service.','key_not_replaceable');
  if(old.expires_at!==null&&old.expires_at<=at)fail(409,'This key has expired. Remove it and create a new one.','key_expired');
  const subjects=(await stmt(db,`SELECT a.context,l.shared_name,CASE WHEN ${allowedSubject} THEN 1 ELSE 0 END AS allowed
    FROM api_grant_subjects a LEFT JOIN coach_links l ON l.id=a.coach_link_id WHERE a.grant_id=? ORDER BY a.context`,uid,id).all()).results;
  const kept=subjects.filter(s=>s.allowed),dropped=subjects.filter(s=>!s.allowed);
  if(!kept.length)fail(409,'No one this key could reach still allows access. Remove this key instead.','key_no_people');
  const {publicId,key,digest}=await newSecret(),subject=`EXISTS(SELECT 1 FROM api_grant_subjects a WHERE a.grant_id=? AND a.context=? AND ${allowedSubject})`;
  await accessBatch(db,[actorGuard(db,uid),
    accessGuard(db,`EXISTS(SELECT 1 FROM api_grants g JOIN api_key_secrets k ON k.grant_id=g.id WHERE g.id=? AND g.actor_id=? AND g.version=?
      AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?) AND NOT EXISTS(SELECT 1 FROM api_oauth_connections c WHERE c.grant_id=g.id))`,id,uid,body.version,at),
    accessGuard(db,'(SELECT count(*) FROM api_grant_subjects WHERE grant_id=?)=?',id,subjects.length),
    ...kept.map(s=>accessGuard(db,subject,id,s.context,uid)),...dropped.map(s=>accessGuard(db,'NOT '+subject,id,s.context,uid)),
    ...(dropped.length?[stmt(db,`DELETE FROM api_grant_subjects WHERE grant_id=? AND context IN (${dropped.map(()=>'?').join(',')})`,id,...dropped.map(s=>s.context))]:[]),
    stmt(db,'UPDATE api_key_secrets SET public_id=?,key_hash=?,display_suffix=? WHERE grant_id=?',publicId,digest,publicId.slice(-6),id),
    stmt(db,'UPDATE api_grants SET version=version+1,last_used_at=NULL WHERE id=?',id),
    // The access event table allows six actions; a replacement is a new key for the same record.
    accessEvent(db,{uid,grant:id,label:old.name,action:'created',before:{key_ending:old.display_suffix,last_used_at:old.last_used_at},
      after:{replaced:true,key_ending:publicId.slice(-6),can_read:!!old.can_read,can_write:!!old.can_write,can_delete:!!old.can_delete,people:kept.map(s=>s.context),dropped:dropped.map(s=>s.context),expires_at:old.expires_at},at}),
    ...feedStatements(db,uid,{kind:'api_access',at,visibility:'owner'})]);
  // Round 4 part 2b: a dropped client without a shared name is named by the app (label_code coaching_client); the label stays.
  return {id,key,dropped:dropped.map(s=>({context:s.context,label:s.shared_name??'Coaching client',...(s.shared_name==null?{label_code:'coaching_client'}:{})}))};
}
// One "Share Garmin data" switch per key or AI connection: off by default,
// needs Read, explicit owner action, versioned and logged (Garmin's AI rule).
async function shareGarmin({db,uid,id,body,at}) {
  if(typeof body.share_garmin!=='boolean')fail(400,'Choose whether to share Garmin data.','garmin_share_choice');
  const old=await stmt(db,`SELECT ${columns},g.share_garmin,c.ceiling_read FROM api_grants g LEFT JOIN api_oauth_connections c ON c.grant_id=g.id
    WHERE g.id=? AND g.actor_id=? AND g.revoked_at IS NULL`,id,uid).first();
  if(!old)fail(404,'Key not found.','key_not_found');
  if(old.expires_at!==null&&old.expires_at<=at)fail(409,'This key has expired. Remove it and create a new one.','key_expired');
  if(body.share_garmin&&(!old.can_read||old.ceiling_read===0))fail(400,'Garmin data needs Read.','garmin_needs_read');
  await accessBatch(db,[actorGuard(db,uid),accessGuard(db,'EXISTS(SELECT 1 FROM api_grants WHERE id=? AND actor_id=? AND version=? AND revoked_at IS NULL)',id,uid,body.version),
    stmt(db,'UPDATE api_grants SET share_garmin=?,share_garmin_at=?,version=version+1 WHERE id=?',Number(body.share_garmin),body.share_garmin?at:null,id),
    accessEvent(db,{uid,grant:id,label:old.name,action:'rights_changed',before:{share_garmin:!!old.share_garmin},after:{share_garmin:body.share_garmin},at}),
    ...feedStatements(db,uid,{kind:'api_access',at,visibility:'owner'})]);
  return keySettings(db,uid,at,{garmin:true});
}
export async function manageKeys({request,db,uid,id,body,at,garmin=false}) {
  const url=new URL(request.url),context=request.headers.get('X-Peakfade-Context');
  if(url.search||(context!==null&&context!=='self')||request.headers.has('Authorization'))fail(403,'Key management requires your signed-in owner session.','key_owner_session');
  if(request.method==='GET'&&!id)return keySettings(db,uid,at,{garmin});
  if(request.method==='POST'&&!id) {
    fields(body,['name','can_read','can_write','can_delete','people','expiry_date',...(garmin?['share_garmin']:[])]);
    const name=coachText(body.name,'Name',60,true,'key_name'),bits=rights({...body,can_delete:body.can_delete??false});
    if(!bits.some(Boolean))fail(400,'Choose at least one permission.','no_permission');
    if(body.share_garmin!==undefined&&typeof body.share_garmin!=='boolean')fail(400,'Choose whether to share Garmin data.','garmin_share_choice');
    if(body.share_garmin&&!bits[0])fail(400,'Garmin data needs Read.','garmin_needs_read');
    if(!Array.isArray(body.people)||!body.people.length||body.people.length>100||new Set(body.people).size!==body.people.length||body.people.some(c=>typeof c!=='string'||!/^self$|^coach:[0-9a-f-]{36}$/.test(c)))fail(400,'Choose your data and/or allowed coaching clients.','key_people');
    const settings=await stmt(db,'SELECT timezone FROM settings WHERE user_id=?',uid).first();if(!settings)throw signedOut();
    let expires=null;try{if(body.expiry_date){dayBoundary(body.expiry_date,settings.timezone);expires=expiryAt(body.expiry_date,settings.timezone);}}catch{fail(400,'Choose a valid expiry date.','key_expiry_date');}
    if(expires!==null&&expires<=at)fail(400,'Choose today or a future expiry date.','key_expiry_past');
    const id=crypto.randomUUID(),{publicId,key,digest}=await newSecret();
    await accessBatch(db,[actorGuard(db,uid),accessGuard(db,'(SELECT count(*) FROM api_grants WHERE actor_id=? AND revoked_at IS NULL)<100',uid),
      accessGuard(db,'EXISTS(SELECT 1 FROM settings WHERE user_id=? AND timezone=?)',uid,settings.timezone),
      ...body.people.filter(c=>c!=='self').map(c=>accessGuard(db,`EXISTS(SELECT 1 FROM coach_links l JOIN coach_api_permissions p ON p.link_id=l.id
        JOIN users u ON u.user_id=l.owner_id WHERE l.id=? AND l.coach_id=? AND p.allow_api=1)`,c.slice(6),uid)),
      stmt(db,'INSERT INTO api_grants(id,actor_id,name,can_read,can_write,can_delete,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)',id,uid,name,...bits,at,expires),
      ...body.people.map(c=>stmt(db,'INSERT INTO api_grant_subjects(grant_id,context,coach_link_id) VALUES(?,?,?)',id,c,c==='self'?null:c.slice(6))),
      stmt(db,'INSERT INTO api_key_secrets(grant_id,public_id,key_hash,display_suffix) VALUES(?,?,?,?)',id,publicId,digest,publicId.slice(-6)),
      ...(body.share_garmin?[stmt(db,'UPDATE api_grants SET share_garmin=1,share_garmin_at=? WHERE id=?',at,id)]:[]),
      accessEvent(db,{uid,grant:id,label:name,action:'created',after:{can_read:!!bits[0],can_write:!!bits[1],can_delete:!!bits[2],people:body.people,expires_at:expires,...(body.share_garmin?{share_garmin:true}:{})},at}),
      ...feedStatements(db,uid,{kind:'api_access',at,visibility:'owner'})]);
    return {id,key};
  }
  if(request.method==='POST'&&id)return replaceKey({db,uid,id,body,at});
  if(!id||!['PUT','DELETE'].includes(request.method))fail(405,'Method not allowed.','method_not_allowed');
  const garminSwitch=garmin&&request.method==='PUT'&&body&&typeof body==='object'&&Object.hasOwn(body,'share_garmin');
  fields(body,request.method==='PUT'?(garminSwitch?['version','share_garmin']:['version','can_read','can_write','can_delete']):['version']);
  if(!Number.isSafeInteger(body.version)||body.version<1)fail(400,'Reload to get the current version.','reload_version');
  if(garminSwitch)return shareGarmin({db,uid,id,body,at});
  const old=await stmt(db,`SELECT ${columns},c.ceiling_read,c.ceiling_write,c.ceiling_delete,c.client_host FROM api_grants g
    LEFT JOIN api_oauth_connections c ON c.grant_id=g.id WHERE g.id=? AND g.actor_id=? AND g.revoked_at IS NULL`,id,uid).first();
  if(!old)fail(404,'Key not found.','key_not_found');
  const guard=accessGuard(db,'EXISTS(SELECT 1 FROM api_grants WHERE id=? AND actor_id=? AND version=? AND revoked_at IS NULL)',id,uid,body.version);
  if(request.method==='PUT') {
    const bits=rights(body);if(old.expires_at!==null&&old.expires_at<=at)fail(409,'This key has expired. Remove it and create a new one.','key_expired');
    if(old.client_host&&bits.some((v,i)=>v>old[['ceiling_read','ceiling_write','ceiling_delete'][i]]))fail(403,'Reconnect in the AI service to allow this permission.','reconnect_ai');
    await accessBatch(db,[actorGuard(db,uid),guard,stmt(db,'UPDATE api_grants SET can_read=?,can_write=?,can_delete=?,version=version+1 WHERE id=?',...bits,id),
      // Without Read the Garmin switch turns off too; turning Read on again needs a fresh confirmation.
      ...(garmin&&!bits[0]?[stmt(db,'UPDATE api_grants SET share_garmin=0,share_garmin_at=NULL WHERE id=?',id)]:[]),
      accessEvent(db,{uid,grant:id,label:old.name,action:'rights_changed',before:{can_read:!!old.can_read,can_write:!!old.can_write,can_delete:!!old.can_delete},after:{can_read:!!bits[0],can_write:!!bits[1],can_delete:!!bits[2]},at}),
      ...feedStatements(db,uid,{kind:'api_access',at,visibility:'owner'})]);
  } else await accessBatch(db,[actorGuard(db,uid),guard,stmt(db,'UPDATE api_grants SET revoked_at=?,version=version+1 WHERE id=?',at,id),
    ...revokeConnection(db,id,at),
    stmt(db,'DELETE FROM api_key_secrets WHERE grant_id=?',id),stmt(db,'DELETE FROM api_grant_subjects WHERE grant_id=?',id),accessEvent(db,{uid,grant:id,label:old.name,action:'removed',at}),
    ...feedStatements(db,uid,{kind:'api_access',at,visibility:'owner'})]);
  return keySettings(db,uid,at,{garmin});
}
