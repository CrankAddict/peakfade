// Connect, callback, disconnect and Delete my Intervals.icu data for one
// Peakfade account, mirroring the Garmin connection (server/garmin/connection.js).
import { HttpError } from '../auth.js';
import { feedStatements } from '../api-feed.js';
import { localDate } from '../../public/lib/planner.js';
import { CONSENT_VERSIONS } from '../../public/lib/consent.js';
import { INTERVALS_LIMITS, INTERVALS_SOURCE_IDS, INTERVALS_AUDIT_REF, intervalsConfig, intervalsConfigured, intervalsTester, grantedScopes } from './core.js';
import { INTERVALS_URLS, INTERVALS_REDIRECT_URI, WELLNESS_SCOPE } from './constants.js';
import { pkcePair, randomToken, sha256hex, seal, open, accessAad, verifierAad } from './tokens.js';
import { addDays } from './mapping.js';
import { syncConnection, intervalsFetch, bearer } from './sync.js';
import { revocationStatement, missingTables } from './data.js';

const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
// Round 4 part 2b: every refusal keeps its English and gains a stable code, which Settings > Connections says from the catalog.
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};
const LIVE=['active','needs_reconnect'];
const IDS=`('${INTERVALS_SOURCE_IDS.join("','")}')`;
const json=async response=>{try{return await response.json();}catch{return null;}};

// Settings status. No token and no Intervals.icu athlete ID leave the server.
// coming_soon (soft launch): true for an account outside INTERVALS_TESTERS, which
// may not start a connection; present wherever configured is.
export async function intervalsStatus(db,uid,at,{config=null,comingSoon}={}){
  const [connection,counts,latest]=await db.batch([
    stmt(db,'SELECT status,reconnect_reason,connected_at,disconnected_at,disconnected_by,import_from,import_floor,imported_at,last_sync_at,last_received_at,version FROM intervals_connections WHERE user_id=?',uid),
    stmt(db,`SELECT (SELECT COUNT(DISTINCT local_date) FROM daily_metric_values WHERE user_id=? AND source_id IN ${IDS} AND metric IN ('sleep_hours','hrv','resting_hr')) AS days,
      (SELECT COUNT(*) FROM daily_metric_values WHERE user_id=? AND source_id IN ${IDS} AND metric='weight') AS weights`,uid,uid),
    stmt(db,`SELECT metric,MAX(local_date) AS day FROM daily_metric_values WHERE user_id=? AND source_id IN ${IDS} GROUP BY metric`,uid)]);
  const c=connection.results[0]??null,n=counts.results[0];
  const state=!c?'none':c.status==='disconnecting'?'disconnected':c.status==='active'&&!c.imported_at?'importing':c.status;
  const lastDay=latest.results.reduce((d,r)=>r.day>d?r.day:d,'');
  return {enabled:true,state,version:c?.version??0,configured:config?intervalsConfigured(config):undefined,...(comingSoon===undefined?{}:{coming_soon:comingSoon}),reconnect_reason:c?.status==='needs_reconnect'?c.reconnect_reason??'token':null,
    connected_at:c?.connected_at??null,disconnected_at:c?.disconnected_at??null,disconnected_by:c?.disconnected_by??null,import_from:c?.import_from??null,import_floor:c?.import_floor??null,
    imported_at:c?.imported_at??null,last_sync_at:c?.last_sync_at??null,last_received_at:c?.last_received_at??null,last_day:lastDay||null,
    last_received:latest.results.filter(r=>r.day===lastDay).map(r=>r.metric),days:n.days,weights:n.weights,at};
}
// Before migration 0031 (deploy-order mistake): the same reply as no connection,
// not configured, so Settings shows "Intervals.icu is not available yet."
const unavailable=(at,comingSoon)=>({enabled:true,state:'none',version:0,configured:false,coming_soon:comingSoon,reconnect_reason:null,connected_at:null,disconnected_at:null,disconnected_by:null,
  import_from:null,import_floor:null,imported_at:null,last_sync_at:null,last_received_at:null,last_day:null,last_received:[],days:0,weights:0,at});
// The bootstrap's status: configured comes from the four secrets (190a), coming_soon from INTERVALS_TESTERS.
export async function intervalsSettingsStatus(db,uid,at,env){
  const comingSoon=!intervalsTester(env,uid);
  try{return await intervalsStatus(db,uid,at,{config:intervalsConfig(env),comingSoon});}catch(error){if(missingTables(error))return unavailable(at,comingSoon);throw error;}
}

// Connect: explicit consent, capacity, PKCE S256 and a state bound to this session.
export async function startConnect({db,uid,body,env,at,sessionHash}){
  // Soft launch: only INTERVALS_TESTERS may start a connection; nothing is stored for anyone else.
  if(!intervalsTester(env,uid))fail(403,'Intervals.icu is coming soon.','intervals_soon');
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||body.consent!==true)fail(400,'Tick the box to consent before connecting Intervals.icu.','intervals_consent');
  const config=intervalsConfig(env);
  if(!intervalsConfigured(config))fail(503,'Intervals.icu is not available right now.','intervals_unavailable');
  const existing=await stmt(db,'SELECT status FROM intervals_connections WHERE user_id=?',uid).first();
  if(existing&&['active','disconnecting'].includes(existing.status))fail(409,'Intervals.icu is already connected.','intervals_connected');
  const live=await stmt(db,`SELECT COUNT(*) AS n FROM intervals_connections WHERE status IN ('active','needs_reconnect') AND user_id<>?`,uid).first();
  if(live.n>=config.maxConnections)fail(503,'Intervals.icu connections are full for now. Try again later.','intervals_full');
  const id=crypto.randomUUID(),state=randomToken(32),{verifier,challenge}=await pkcePair(),sealed=await seal(config,verifier,verifierAad(id));
  await db.batch([
    stmt(db,'DELETE FROM intervals_oauth_requests WHERE user_id=? AND (expires_at<=? OR id NOT IN (SELECT id FROM intervals_oauth_requests WHERE user_id=? ORDER BY expires_at DESC LIMIT 4))',uid,at,uid),
    stmt(db,`INSERT INTO intervals_oauth_requests(id,user_id,session_hash,state_hash,key_id,verifier_ct,verifier_iv,consent_at,policy_version,terms_version,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      id,uid,sessionHash,await sha256hex(state),sealed.key_id,sealed.ct,sealed.iv,at,CONSENT_VERSIONS.policy_version,CONSENT_VERSIONS.terms_version,at+INTERVALS_LIMITS.requestMs)]);
  const url=new URL(INTERVALS_URLS.authorize);
  for(const [k,v] of Object.entries({response_type:'code',client_id:config.clientId,redirect_uri:INTERVALS_REDIRECT_URI,scope:WELLNESS_SCOPE,state,code_challenge:challenge,code_challenge_method:'S256'}))url.searchParams.set(k,v);
  return {authorize_url:url.href};
}

// The token reply: a Bearer access token, the granted scope list and the athlete.
async function exchangeCode(fetcher,config,code,verifier){
  const response=await intervalsFetch(fetcher,INTERVALS_URLS.token,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},
    body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,code,code_verifier:verifier}).toString()},INTERVALS_LIMITS.exchangeTimeoutMs);
  const body=response?.ok?await json(response):null;
  const athlete=body?.athlete&&(typeof body.athlete.id==='string'||Number.isSafeInteger(body.athlete.id))?String(body.athlete.id):null;
  if(!body||typeof body.access_token!=='string'||!body.access_token||body.access_token.length>4096||(body.token_type&&String(body.token_type).toLowerCase()!=='bearer'))return null;
  if(!athlete||!/^[A-Za-z0-9_-]{1,64}$/.test(athlete))return null;
  return {access:body.access_token,scope:grantedScopes(body.scope),athleteId:athlete};
}
// Ends the app's access at Intervals.icu. A refused token (401) has already ended.
export async function revokeNow(fetcher,token){
  const response=await intervalsFetch(fetcher,INTERVALS_URLS.disconnect,{method:'DELETE',headers:bearer(token)});
  return !!response&&(response.status>=200&&response.status<300||response.status===401);
}

const settingsRedirect=hash=>new Response(null,{status:303,headers:{Location:'/#settings/'+hash,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
// Callback at /intervals/callback on the app host: the same signed-in session,
// single-use state, and the code exchanged on the server straight away.
export async function finishConnect({request,db,uid,env,at,sessionHash,fetcher,defer=work=>work,now=()=>at}){
  if(request.method!=='GET')fail(405,'Method not allowed.','method_not_allowed');
  const p=new URL(request.url).searchParams,state=p.get('state');
  if(!state||state.length>200)return settingsRedirect('intervals-error');
  // Deleting the request first makes the state single-use, even if a later step fails.
  let row;
  try{row=(await stmt(db,'DELETE FROM intervals_oauth_requests WHERE state_hash=? RETURNING *',await sha256hex(state)).all()).results[0];}
  catch(error){if(missingTables(error))return settingsRedirect('intervals-error');throw error;}
  // Soft launch: an account outside INTERVALS_TESTERS never exchanges a code (its request, if any, is used up above).
  if(!intervalsTester(env,uid))return settingsRedirect('intervals-error');
  if(!row||row.user_id!==uid||row.session_hash!==sessionHash||row.expires_at<=at)return settingsRedirect('intervals-error');
  if(p.has('error')||!p.get('code')||p.get('code').length>2000)return settingsRedirect('intervals-error');
  const config=intervalsConfig(env);if(!intervalsConfigured(config))return settingsRedirect('intervals-error');
  let verifier;try{verifier=await open(config,{ct:row.verifier_ct,iv:row.verifier_iv,key_id:row.key_id},verifierAad(row.id));}catch{return settingsRedirect('intervals-error');}
  const tokens=await exchangeCode(fetcher,config,p.get('code'),verifier);
  if(!tokens)return settingsRedirect('intervals-error');
  // WELLNESS:READ must be granted, or the connection could read nothing: end it and say why.
  if(!tokens.scope.includes(WELLNESS_SCOPE)){
    if(!await revokeNow(fetcher,tokens.access)){
      const sealed=await seal(config,tokens.access,accessAad(tokens.athleteId));
      await revocationStatement(db,{athleteId:tokens.athleteId,sealed,reason:'unusable',at}).run();
    }
    return settingsRedirect('intervals-scope');
  }
  const other=await stmt(db,`SELECT user_id,status FROM intervals_connections WHERE athlete_id=? AND user_id<>?`,tokens.athleteId,uid).first();
  // One Intervals.icu athlete maps to one Peakfade account. The new token is not
  // kept; it is not revoked either, since that would also end the other account's access.
  if(other&&['active','needs_reconnect','disconnecting'].includes(other.status))return settingsRedirect('intervals-linked');
  const zone=(await stmt(db,'SELECT timezone FROM settings WHERE user_id=?',uid).first())?.timezone??'UTC';
  const sealed=await seal(config,tokens.access,accessAad(tokens.athleteId)),lease=at+INTERVALS_LIMITS.leaseMs;
  const importFrom=addDays(localDate(at,zone),-(INTERVALS_LIMITS.initialDays-1));
  await db.batch([
    ...(other?[stmt(db,'UPDATE intervals_connections SET athlete_id=NULL WHERE user_id=?',other.user_id)]:[]),
    stmt(db,`INSERT INTO intervals_connections(user_id,athlete_id,status,scope,reconnect_reason,consent_at,consent_policy_version,consent_terms_version,connected_at,import_from,import_floor,imported_at,last_sync_at,next_sync_at,sync_lease_until,sync_failures,updated_at)
      VALUES(?,?,'active',?,NULL,?,?,?,?,?,NULL,NULL,NULL,?,?,0,?) ON CONFLICT(user_id) DO UPDATE SET athlete_id=excluded.athlete_id,status='active',scope=excluded.scope,reconnect_reason=NULL,
      consent_at=excluded.consent_at,consent_policy_version=excluded.consent_policy_version,consent_terms_version=excluded.consent_terms_version,connected_at=excluded.connected_at,
      disconnected_at=NULL,disconnected_by=NULL,import_from=excluded.import_from,import_floor=NULL,imported_at=NULL,last_sync_at=NULL,next_sync_at=excluded.next_sync_at,marked_from=NULL,marked_at=NULL,
      sync_lease_until=excluded.sync_lease_until,sync_failures=0,version=intervals_connections.version+1,updated_at=excluded.updated_at`,
      uid,tokens.athleteId,tokens.scope.join(',').slice(0,400),row.consent_at,row.policy_version,row.terms_version,at,importFrom,at,lease,at),
    stmt(db,`INSERT INTO intervals_tokens(user_id,key_id,access_ct,access_iv,created_at) VALUES(?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET key_id=excluded.key_id,access_ct=excluded.access_ct,access_iv=excluded.access_iv,created_at=excluded.created_at,token_version=intervals_tokens.token_version+1`,
      uid,sealed.key_id,sealed.ct,sealed.iv,at)]);
  // 180a: the first import of the last 90 days starts after the redirect. If it
  // does not finish, its lease runs out and the scheduled run imports instead.
  defer(syncConnection(db,uid,{fetcher,config,at:now(),lease}).catch(()=>null));
  return settingsRedirect('intervals');
}

const endLocally=(db,uid,at,by)=>[
  stmt(db,`UPDATE intervals_connections SET status='disconnected',athlete_id=NULL,reconnect_reason=NULL,disconnected_at=?,disconnected_by=?,next_sync_at=NULL,sync_lease_until=NULL,version=version+1,updated_at=? WHERE user_id=?`,at,by,at,uid),
  stmt(db,'DELETE FROM intervals_tokens WHERE user_id=?',uid),stmt(db,'DELETE FROM intervals_oauth_requests WHERE user_id=?',uid)];

export async function disconnect({db,uid,body,env,at,fetcher}){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>k!=='version')||!Number.isSafeInteger(body.version)||body.version<1)fail(400,'Reload to get the current version.','reload_version');
  const config=intervalsConfig(env);
  const claimed=(await stmt(db,`UPDATE intervals_connections SET status='disconnecting',version=version+1,updated_at=? WHERE user_id=? AND version=? AND status IN ('active','needs_reconnect') RETURNING athlete_id`,at,uid,body.version).all()).results[0];
  if(!claimed)fail(409,'Intervals.icu changed. Reload and try again.','intervals_changed');
  // Pulls stop now: only active connections are pulled, and a running pull writes nothing.
  const token=await stmt(db,'SELECT key_id,access_ct,access_iv FROM intervals_tokens WHERE user_id=?',uid).first();
  let ok=!token;
  if(token&&claimed.athlete_id&&intervalsConfigured(config)){
    let access=null;try{access=await open(config,{ct:token.access_ct,iv:token.access_iv,key_id:token.key_id},accessAad(claimed.athlete_id));}catch{access=null;}
    ok=access?await revokeNow(fetcher,access):false;
  }
  // A failed revoke goes to the outbox: the scheduled run retries it for 7 days.
  await db.batch([...(!ok&&claimed.athlete_id?[revocationStatement(db,{uid,reason:'user',at})]:[]),...endLocally(db,uid,at,'user')]);
  return intervalsStatus(db,uid,at,{config,comingSoon:!intervalsTester(env,uid)});
}

// Delete my Intervals.icu data: every imported value and their history copies now.
export function intervalsDataDeletion(db,uid,at){
  return [
    {table:'daily_metric_values',statement:stmt(db,`DELETE FROM daily_metric_values WHERE user_id=? AND source_id IN ${IDS}`,uid)},
    {table:'api_health_audit',statement:stmt(db,`UPDATE api_health_audit SET before_json=NULL,after_json=NULL,deleted_values_expire_at=? WHERE user_id=? AND (link_ref=?
      OR (entity_kind IN ('metrics','metric-values') AND (json_extract(before_json,'$.source_id') IN ${IDS} OR json_extract(after_json,'$.source_id') IN ${IDS})))`,at,uid,INTERVALS_AUDIT_REF)},
  ];
}
export async function deleteIntervalsData({db,uid,body,at}){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>k!=='confirmation')||body.confirmation!=='DELETE')fail(400,'Type DELETE to confirm.','type_delete');
  const connection=await stmt(db,'SELECT status FROM intervals_connections WHERE user_id=?',uid).first();
  const gone=!connection||!LIVE.includes(connection.status);
  const zone=(await stmt(db,'SELECT timezone FROM settings WHERE user_id=?',uid).first())?.timezone??'UTC';
  const ops=intervalsDataDeletion(db,uid,at);
  const result=await db.batch([...ops.map(o=>o.statement),
    // Still connected: earlier days are not imported again, only days from tomorrow.
    ...(!gone?[stmt(db,'UPDATE intervals_connections SET import_floor=?,updated_at=? WHERE user_id=?',addDays(localDate(at,zone),1),at,uid)]:[]),
    ...(gone?[stmt(db,`DELETE FROM metric_preferences WHERE user_id=? AND source_id IN ${IDS}`,uid),stmt(db,`DELETE FROM metric_sources WHERE user_id=? AND id IN ${IDS}`,uid)]:[]),
    ...feedStatements(db,uid,{kind:'metrics',at,invalidate:['daily_metrics','weights','history']})]);
  return {deleted:{daily_metric_values:result[0].meta.changes},intervals:await intervalsStatus(db,uid,at)};
}

// /api/intervals (GET status), /api/intervals/connect, /api/intervals/disconnect,
// /api/intervals/delete-data. Owner only.
export async function intervalsApi({request,db,uid,id,body,env,at,fetcher,sessionHash}){
  const method=request.method;
  if(!id){if(method!=='GET')fail(405,'Method not allowed.','method_not_allowed');return intervalsSettingsStatus(db,uid,at,env);}
  if(method!=='POST')fail(405,'Method not allowed.','method_not_allowed');
  // Before migration 0031 every action answers as an unconfigured Connect does.
  const unavailableYet=error=>{if(missingTables(error))fail(503,'Intervals.icu is not available right now.','intervals_unavailable');throw error;};
  if(id==='connect')return startConnect({db,uid,body,env,at,sessionHash}).catch(unavailableYet);
  if(id==='disconnect')return disconnect({db,uid,body,env,at,fetcher}).catch(unavailableYet);
  if(id==='delete-data')return deleteIntervalsData({db,uid,body,at}).catch(unavailableYet);
  fail(404,'Not found.','not_found');
}
