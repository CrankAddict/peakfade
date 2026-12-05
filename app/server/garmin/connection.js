// Connect, callback, tokens, disconnect and deletion for one Peakfade account.
import { HttpError } from '../auth.js';
import { feedStatements } from '../api-feed.js';
import { CONSENT_VERSIONS } from '../../public/lib/consent.js';
import { GARMIN_LIMITS, GARMIN_SOURCE_ID, GARMIN_AUDIT_REF, garminConfig, tokensConfigured, permissionState } from './core.js';
import { GARMIN_URLS, GARMIN_REDIRECT_URI, PERMISSION } from './constants.js';
import { pkcePair, randomToken, sha256hex, seal, open, tokenAad, verifierAad } from './tokens.js';
import { permissionStatus } from './push.js';
import { outboxStatement } from './outbox.js';

const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
// Round 4 part 2b: every refusal keeps its English and gains a stable code, which Settings > Connections says from the catalog.
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};
const LIVE=['active','paused','needs_reconnect'];
const json=async response=>{try{return await response.json();}catch{return null;}};

// Settings status. No tokens and no Garmin user ID leave the server.
export async function garminStatus(db,uid,at,{config=null}={}){
  const results=await db.batch([
    stmt(db,'SELECT status,permissions_json,connected_at,disconnected_at,disconnected_by,last_received_at,cycle_received_at,version FROM garmin_connections WHERE user_id=?',uid),
    stmt(db,`SELECT (SELECT COUNT(DISTINCT local_date) FROM daily_metric_values WHERE user_id=? AND source_id=? AND metric IN ('sleep_hours','hrv','resting_hr')) AS days,
      (SELECT COUNT(*) FROM daily_metric_values WHERE user_id=? AND source_id=? AND metric='weight') AS weights,
      (SELECT COUNT(*) FROM cycle_records WHERE user_id=?) AS cycles,(SELECT COUNT(*) FROM cycle_days WHERE user_id=?) AS cycle_days,
      (SELECT COUNT(*) FROM pregnancy_records WHERE user_id=?) AS pregnancy,
      (SELECT COUNT(*) FROM api_grants WHERE actor_id=? AND revoked_at IS NULL) AS grants,
      (SELECT COUNT(*) FROM api_grants WHERE actor_id=? AND revoked_at IS NULL AND share_garmin=1) AS shared_with`,uid,GARMIN_SOURCE_ID,uid,GARMIN_SOURCE_ID,uid,uid,uid,uid,uid),
    stmt(db,`SELECT metric,MAX(local_date) AS day FROM daily_metric_values WHERE user_id=? AND source_id=? GROUP BY metric`,uid,GARMIN_SOURCE_ID)]);
  const c=results[0].results[0]??null,n=results[1].results[0],{permissions,unconfirmed}=permissionState(c?.permissions_json);
  // Unconfirmed permissions are shown as 'checking', never as Paused.
  const checking=!!c&&!!unconfirmed&&['active','paused'].includes(c.status);
  const state=!c?'none':c.status==='disconnecting'?'disconnected':checking?'checking':c.status;
  const lastDay=results[2].results.reduce((d,r)=>r.day>d?r.day:d,'');
  return {enabled:true,state,version:c?.version??0,configured:config?tokensConfigured(config):undefined,
    connected_at:c?.connected_at??null,disconnected_at:c?.disconnected_at??null,disconnected_by:c?.disconnected_by??null,
    last_received_at:c?.last_received_at??null,last_received:results[2].results.filter(r=>r.day===lastDay).map(r=>r.metric),
    cycle:!c||!LIVE.includes(c.status)?'none':checking?'checking':permissions.includes(PERMISSION.cycle)?'on':n.cycle_days||n.cycles||c.cycle_received_at?'paused':'not-shared',
    cycle_received_at:c?.cycle_received_at??null,
    days:n.days,weights:n.weights,cycles:n.cycles,cycle_days:n.cycle_days,pregnancy:!!n.pregnancy,grants:n.grants,shared_with:n.shared_with,at};
}

async function garminFetch(fetcher,url,init,timeoutMs=10000){
  try{return await fetcher(url,{...init,redirect:'manual',signal:AbortSignal.timeout?.(timeoutMs)});}catch{return null;}
}
async function tokenRequest(fetcher,config,params){
  const response=await garminFetch(fetcher,GARMIN_URLS.token,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},
    body:new URLSearchParams({...params,client_id:config.clientId,client_secret:config.clientSecret}).toString()});
  if(!response)return {ok:false,retry:true};
  const body=await json(response);
  if(!response.ok)return {ok:false,retry:response.status>=500||response.status===429,invalid:response.status===400||response.status===401};
  if(!body||typeof body.access_token!=='string'||typeof body.refresh_token!=='string'||!Number.isFinite(body.expires_in))return {ok:false,retry:true};
  return {ok:true,access:body.access_token,refresh:body.refresh_token,expiresIn:body.expires_in,refreshExpiresIn:Number.isFinite(body.refresh_token_expires_in)?body.refresh_token_expires_in:7776000};
}
const bearer=token=>({Authorization:`Bearer ${token}`,Accept:'application/json'});
// One user-permissions check. No reply, a non-OK reply or a body without the
// permissions list is 'failed' (never read as an empty list); a valid list without
// HEALTH_EXPORT or MCT_EXPORT is 'empty'; otherwise 'ok'.
export async function checkPermissions(fetcher,token,timeoutMs){
  const response=await garminFetch(fetcher,GARMIN_URLS.permissions,{headers:bearer(token)},timeoutMs);
  const http=response?`${Math.floor(response.status/100)}xx`:'none',body=response?.ok?await json(response):null;
  if(!Array.isArray(body?.permissions))return {outcome:'failed',http,permissions:[]};
  const permissions=body.permissions.filter(v=>typeof v==='string'&&/^[A-Z0-9_]{1,40}$/.test(v));
  return {outcome:Object.values(PERMISSION).some(p=>permissions.includes(p))?'ok':'empty',http,permissions};
}
// One structured line per check: no tokens, no Garmin or Peakfade user IDs.
export const CALLBACK_CHECKS=2;
export const logLine=line=>console.log(line);
export function logPermissionCheck(log,where,attempt,check,result){
  try{log(JSON.stringify({event:'garmin_permission_check',where,attempt,outcome:check.outcome,http:check.http,permissions:check.permissions.length,result}));}catch{/* Logging never changes a reply. */}
}
async function sealedTokens(config,garminUserId,tokens,at){
  const [access,refresh]=await Promise.all([seal(config,tokens.access,tokenAad(garminUserId,'access')),seal(config,tokens.refresh,tokenAad(garminUserId,'refresh'))]);
  return {key_id:access.key_id,access_ct:access.ct,access_iv:access.iv,access_expires_at:at+tokens.expiresIn*1000,refresh_ct:refresh.ct,refresh_iv:refresh.iv,refresh_expires_at:at+tokens.refreshExpiresIn*1000};
}

// Connect: explicit consent, capacity, PKCE and state. Returns Garmin's URL.
export async function startConnect({db,uid,body,env,at,sessionHash}){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||body.consent!==true)fail(400,'Tick the box to consent before connecting Garmin.','garmin_consent');
  const config=garminConfig(env);
  if(!tokensConfigured(config))fail(503,'Garmin is not available right now.','garmin_unavailable');
  const existing=await stmt(db,'SELECT status FROM garmin_connections WHERE user_id=?',uid).first();
  if(existing&&['active','paused','disconnecting'].includes(existing.status))fail(409,'Garmin is already connected.','garmin_connected');
  const live=await stmt(db,`SELECT COUNT(*) AS n FROM garmin_connections WHERE status IN ('active','paused','needs_reconnect') AND user_id<>?`,uid).first();
  if(live.n>=config.maxConnections)fail(503,'Garmin connections are full for now. Try again later.','garmin_full');
  const id=crypto.randomUUID(),state=randomToken(32),{verifier,challenge}=await pkcePair(),sealed=await seal(config,verifier,verifierAad(id));
  await db.batch([
    stmt(db,'DELETE FROM garmin_oauth_requests WHERE user_id=? AND (expires_at<=? OR id NOT IN (SELECT id FROM garmin_oauth_requests WHERE user_id=? ORDER BY expires_at DESC LIMIT 4))',uid,at,uid),
    stmt(db,`INSERT INTO garmin_oauth_requests(id,user_id,session_hash,state_hash,key_id,verifier_ct,verifier_iv,consent_at,policy_version,terms_version,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      id,uid,sessionHash,await sha256hex(state),sealed.key_id,sealed.ct,sealed.iv,at,CONSENT_VERSIONS.policy_version,CONSENT_VERSIONS.terms_version,at+GARMIN_LIMITS.requestMs)]);
  const url=new URL(GARMIN_URLS.authorize);
  for(const [k,v] of Object.entries({response_type:'code',client_id:config.clientId,code_challenge:challenge,code_challenge_method:'S256',redirect_uri:GARMIN_REDIRECT_URI,state}))url.searchParams.set(k,v);
  return {authorize_url:url.href};
}

const settingsRedirect=hash=>new Response(null,{status:303,headers:{Location:'/#settings/'+hash,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
// Callback: same signed-in session, single-use state, server-side code exchange.
export async function finishConnect({request,db,uid,env,at,sessionHash,fetcher,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),log=logLine}){
  if(request.method!=='GET')fail(405,'Method not allowed.','method_not_allowed');
  const p=new URL(request.url).searchParams,state=p.get('state');
  if(!state||state.length>200)return settingsRedirect('garmin-error');
  const row=(await stmt(db,'DELETE FROM garmin_oauth_requests WHERE state_hash=? RETURNING *',await sha256hex(state)).all()).results[0];
  if(!row||row.user_id!==uid||row.session_hash!==sessionHash||row.expires_at<=at)return settingsRedirect('garmin-error');
  if(p.has('error')||!p.get('code'))return settingsRedirect('garmin-error');
  const config=garminConfig(env);if(!tokensConfigured(config))return settingsRedirect('garmin-error');
  let verifier;try{verifier=await open(config,{ct:row.verifier_ct,iv:row.verifier_iv,key_id:row.key_id},verifierAad(row.id));}catch{return settingsRedirect('garmin-error');}
  const tokens=await tokenRequest(fetcher,config,{grant_type:'authorization_code',code:p.get('code'),code_verifier:verifier,redirect_uri:GARMIN_REDIRECT_URI});
  if(!tokens.ok)return settingsRedirect('garmin-error');
  const idResponse=await garminFetch(fetcher,GARMIN_URLS.userId,{headers:bearer(tokens.access)}),idBody=idResponse?.ok?await json(idResponse):null;
  const garminUserId=typeof idBody?.userId==='string'&&idBody.userId&&idBody.userId.length<=200?idBody.userId:null;
  if(!garminUserId)return settingsRedirect('garmin-error');
  const other=await stmt(db,`SELECT user_id,status FROM garmin_connections WHERE garmin_user_id=? AND user_id<>?`,garminUserId,uid).first();
  if(other&&['active','paused','needs_reconnect','disconnecting'].includes(other.status)){
    // One Garmin account maps to one Peakfade account. End the new grant straight away.
    await garminFetch(fetcher,GARMIN_URLS.registration,{method:'DELETE',headers:bearer(tokens.access)});
    return settingsRedirect('garmin-linked');
  }
  // Garmin may not have registered the consent yet: a failed or empty answer gets
  // one short retry, then stays unconfirmed for the maintenance rechecks.
  let check=await checkPermissions(fetcher,tokens.access);
  logPermissionCheck(log,'callback',1,check,check.outcome==='ok'?'settled':'retry');
  if(check.outcome!=='ok'){
    await wait(GARMIN_LIMITS.permissionRetryMs);
    check=await checkPermissions(fetcher,tokens.access,GARMIN_LIMITS.permissionRetryTimeoutMs);
    logPermissionCheck(log,'callback',CALLBACK_CHECKS,check,check.outcome==='ok'?'settled':'recheck');
  }
  const permissions=check.outcome==='ok'?check.permissions:{unconfirmed:{attempts:CALLBACK_CHECKS,next_check_at:at+GARMIN_LIMITS.permissionRecheckMs[0]}};
  const sealed=await sealedTokens(config,garminUserId,tokens,at),status=check.outcome==='ok'?permissionStatus(permissions,'active'):'paused';
  await db.batch([
    ...(other?[stmt(db,'UPDATE garmin_connections SET garmin_user_id=NULL WHERE user_id=?',other.user_id)]:[]),
    stmt(db,`INSERT INTO garmin_connections(user_id,garmin_user_id,status,permissions_json,consent_at,consent_policy_version,consent_terms_version,connected_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET garmin_user_id=excluded.garmin_user_id,status=excluded.status,permissions_json=excluded.permissions_json,
      consent_at=excluded.consent_at,consent_policy_version=excluded.consent_policy_version,consent_terms_version=excluded.consent_terms_version,connected_at=excluded.connected_at,
      disconnected_at=NULL,disconnected_by=NULL,version=garmin_connections.version+1,updated_at=excluded.updated_at`,
      uid,garminUserId,status,JSON.stringify(permissions),row.consent_at,row.policy_version,row.terms_version,at,at),
    stmt(db,`INSERT INTO garmin_tokens(user_id,key_id,access_ct,access_iv,access_expires_at,refresh_ct,refresh_iv,refresh_expires_at) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET key_id=excluded.key_id,access_ct=excluded.access_ct,access_iv=excluded.access_iv,access_expires_at=excluded.access_expires_at,
      refresh_ct=excluded.refresh_ct,refresh_iv=excluded.refresh_iv,refresh_expires_at=excluded.refresh_expires_at,token_version=garmin_tokens.token_version+1,refresh_lease_until=NULL`,
      uid,sealed.key_id,sealed.access_ct,sealed.access_iv,sealed.access_expires_at,sealed.refresh_ct,sealed.refresh_iv,sealed.refresh_expires_at)]);
  return settingsRedirect('garmin');
}

// A usable access token, refreshing first when it expires within 10 minutes
// (or when forced by the keep-alive). The lease lets only one Worker refresh;
// every refresh stores the NEW refresh token in the same conditional update.
export async function accessToken(db,config,uid,{fetcher,at,force=false}){
  const t=await stmt(db,'SELECT t.*,c.garmin_user_id FROM garmin_tokens t JOIN garmin_connections c ON c.user_id=t.user_id WHERE t.user_id=?',uid).first();
  if(!t||!t.garmin_user_id)return null;
  if(!force&&t.access_expires_at-at>GARMIN_LIMITS.refreshSkewMs){
    try{return await open(config,{ct:t.access_ct,iv:t.access_iv,key_id:t.key_id},tokenAad(t.garmin_user_id,'access'));}catch{return null;}
  }
  const claim=(await stmt(db,'UPDATE garmin_tokens SET refresh_lease_until=? WHERE user_id=? AND token_version=? AND (refresh_lease_until IS NULL OR refresh_lease_until<=?) RETURNING token_version',
    at+GARMIN_LIMITS.leaseMs,uid,t.token_version,at).all()).results[0];
  if(!claim)return null;
  let refresh;try{refresh=await open(config,{ct:t.refresh_ct,iv:t.refresh_iv,key_id:t.key_id},tokenAad(t.garmin_user_id,'refresh'));}catch{refresh=null;}
  const tokens=refresh?await tokenRequest(fetcher,config,{grant_type:'refresh_token',refresh_token:refresh}):{ok:false,invalid:true};
  if(!tokens.ok){
    if(tokens.invalid){
      await db.batch([stmt(db,"UPDATE garmin_connections SET status='needs_reconnect',version=version+1,updated_at=? WHERE user_id=? AND status IN ('active','paused')",at,uid),
        stmt(db,'DELETE FROM garmin_tokens WHERE user_id=? AND token_version=?',uid,t.token_version)]);
    }else await stmt(db,'UPDATE garmin_tokens SET refresh_lease_until=NULL WHERE user_id=? AND token_version=?',uid,t.token_version).run();
    return null;
  }
  const sealed=await sealedTokens(config,t.garmin_user_id,tokens,at);
  const saved=await stmt(db,`UPDATE garmin_tokens SET key_id=?,access_ct=?,access_iv=?,access_expires_at=?,refresh_ct=?,refresh_iv=?,refresh_expires_at=?,
    token_version=token_version+1,refresh_lease_until=NULL WHERE user_id=? AND token_version=?`,
    sealed.key_id,sealed.access_ct,sealed.access_iv,sealed.access_expires_at,sealed.refresh_ct,sealed.refresh_iv,sealed.refresh_expires_at,uid,t.token_version).run();
  return saved.meta.changes?tokens.access:null;
}
const deregistered=response=>!!response&&response.status>=200&&response.status<300;
export async function deregisterNow(fetcher,token){return deregistered(await garminFetch(fetcher,GARMIN_URLS.registration,{method:'DELETE',headers:bearer(token)}));}
const endLocally=(db,uid,at,by)=>[
  stmt(db,`UPDATE garmin_connections SET status='disconnected',disconnected_at=?,disconnected_by=?,version=version+1,updated_at=? WHERE user_id=?`,at,by,at,uid),
  stmt(db,'DELETE FROM garmin_tokens WHERE user_id=?',uid),stmt(db,'DELETE FROM garmin_pending WHERE user_id=?',uid),stmt(db,'DELETE FROM garmin_summaries WHERE user_id=?',uid)];

export async function disconnect({db,uid,body,env,at,fetcher}){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>k!=='version')||!Number.isSafeInteger(body.version)||body.version<1)fail(400,'Reload to get the current version.','reload_version');
  const config=garminConfig(env);
  const claimed=(await stmt(db,`UPDATE garmin_connections SET status='disconnecting',version=version+1,updated_at=? WHERE user_id=? AND version=? AND status IN ('active','paused','needs_reconnect') RETURNING version`,at,uid,body.version).all()).results[0];
  if(!claimed)fail(409,'Garmin changed. Reload and try again.','garmin_changed');
  // Intake stops now: pushes are only stored for active or paused connections.
  let ok=false;
  const token=tokensConfigured(config)?await accessToken(db,config,uid,{fetcher,at}):null;
  if(token)ok=await deregisterNow(fetcher,token);
  const hasTokens=await stmt(db,'SELECT 1 AS x FROM garmin_tokens WHERE user_id=?',uid).first();
  await db.batch([...(!ok&&hasTokens?[outboxStatement(db,uid,'user',at)]:[]),...endLocally(db,uid,at,'user')]);
  return garminStatus(db,uid,at);
}

// Delete my Garmin data: every Garmin value and cycle row, history copies now.
export const GARMIN_VALUE_TABLES=Object.freeze(['garmin_summaries','garmin_pending','cycle_days','cycle_records','pregnancy_records']);
export function garminDataDeletion(db,uid,at){
  return [
    {table:'daily_metric_values',statement:stmt(db,'DELETE FROM daily_metric_values WHERE user_id=? AND source_id=?',uid,GARMIN_SOURCE_ID)},
    ...GARMIN_VALUE_TABLES.map(table=>({table,statement:stmt(db,`DELETE FROM ${table} WHERE user_id=?`,uid)})),
    {table:'api_health_audit',statement:stmt(db,`UPDATE api_health_audit SET before_json=NULL,after_json=NULL,deleted_values_expire_at=? WHERE user_id=? AND (link_ref=?
      OR (entity_kind IN ('metrics','metric-values') AND (json_extract(before_json,'$.source_id')=? OR json_extract(after_json,'$.source_id')=?)))`,at,uid,GARMIN_AUDIT_REF,GARMIN_SOURCE_ID,GARMIN_SOURCE_ID)},
  ];
}
export async function deleteGarminData({db,uid,body,at}){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>k!=='confirmation')||body.confirmation!=='DELETE')fail(400,'Type DELETE to confirm.','type_delete');
  const connection=await stmt(db,'SELECT status FROM garmin_connections WHERE user_id=?',uid).first();
  const gone=!connection||!LIVE.includes(connection.status);
  const ops=garminDataDeletion(db,uid,at);
  const result=await db.batch([...ops.map(o=>o.statement),
    ...(gone?[stmt(db,'DELETE FROM metric_preferences WHERE user_id=? AND source_id=?',uid,GARMIN_SOURCE_ID),stmt(db,'DELETE FROM metric_sources WHERE user_id=? AND id=?',uid,GARMIN_SOURCE_ID)]:[]),
    ...feedStatements(db,uid,{kind:'metrics',at,invalidate:['daily_metrics','weights','period','history']})]);
  const counts=Object.fromEntries(ops.filter(o=>o.table!=='api_health_audit').map((o,i)=>[o.table,result[i].meta.changes]));
  return {deleted:counts,garmin:await garminStatus(db,uid,at)};
}
export async function deleteCycle({db,uid,id,at}){
  if(typeof id!=='string'||!/^garmin-cycle-\d{4}-\d{2}-\d{2}$/.test(id))fail(404,'Cycle not found.','cycle_not_found');
  const result=await db.batch([stmt(db,'DELETE FROM cycle_days WHERE user_id=? AND cycle_id=?',uid,id),stmt(db,'DELETE FROM cycle_records WHERE user_id=? AND id=?',uid,id),
    stmt(db,`UPDATE cycle_records SET cycle_length_days=(SELECT CASE WHEN d BETWEEN 1 AND 365 THEN d ELSE NULL END FROM
      (SELECT CAST(julianday(MIN(n.period_start_date))-julianday(cycle_records.period_start_date) AS INTEGER) AS d FROM cycle_records n
       WHERE n.user_id=cycle_records.user_id AND n.source_id=cycle_records.source_id AND n.period_start_date>cycle_records.period_start_date)) WHERE user_id=?`,uid),
    ...feedStatements(db,uid,{kind:'metrics',at,invalidate:['daily_metrics','period']})]);
  if(!result[1].meta.changes)fail(404,'Cycle not found.','cycle_not_found');
  return {deleted:true};
}

// /api/garmin (GET status), /api/garmin/connect, /api/garmin/disconnect,
// /api/garmin/delete-data, /api/garmin-cycles/:id. Owner only.
export async function garminApi({request,db,uid,resource,id,body,env,at,fetcher,sessionHash}){
  const method=request.method;
  if(resource==='garmin-cycles'){if(method!=='DELETE'||!id)fail(405,'Method not allowed.','method_not_allowed');return deleteCycle({db,uid,id,at});}
  if(!id){if(method!=='GET')fail(405,'Method not allowed.','method_not_allowed');return garminStatus(db,uid,at,{config:garminConfig(env)});}
  if(method!=='POST')fail(405,'Method not allowed.','method_not_allowed');
  if(id==='connect')return startConnect({db,uid,body,env,at,sessionHash});
  if(id==='disconnect')return disconnect({db,uid,body,env,at,fetcher});
  if(id==='delete-data')return deleteGarminData({db,uid,body,at});
  fail(404,'Not found.','not_found');
}
