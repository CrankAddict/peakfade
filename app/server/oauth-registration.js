import { stmt,accessGuard } from './api-access-db.js';
import { hash,randomToken } from './own-login.js';
import { boundedText,contentType,oauthFail,openIngress,DAY,IDLE_MS } from './oauth-common.js';
import { UNVERIFIED,safeRedirect,openRedirect,redirectMatches,redirectIdentity,registryStatement,readRegistry,pinOwners } from './oauth-redirects.js';
export const REGISTRATION_LIMITS=Object.freeze({bytes:16384,redirects:32,pending:128,platform:256,expiry_ms:DAY,log_count:100,log_ms:DAY,cleanup:32});
// All unverified apps together. Two full hourly windows fit under the pending
// cap, so makeRoom below always finds an older pending row to replace.
export const OPEN_LIMITS=Object.freeze({pending:256,total:2048,source:20,hour:120,hour_ms:3600000,idle_ms:IDLE_MS});
export const CLIENT_AUTH_METHODS=Object.freeze(['none','client_secret_basic','client_secret_post']);
const METADATA_LISTS=Object.freeze({grant_types:['authorization_code','refresh_token'],response_types:['code']});
export const dynamicId=id=>typeof id==='string'&&/^pfd_[a-f0-9]{64}$/.test(id);
// This diagnostic is deliberately not a request log. Drop URL credentials,
// query/fragment values and obvious secret/email text, even in asserted names.
function diagnosticText(value,max=200){if(typeof value!=='string'||value.length>max)return null;let decoded;try{decoded=decodeURIComponent(value);}catch{return null;}
  return !/[\x00-\x1f\x7f@]/.test(decoded)&&!/(?:pf[acfrk]_|bearer\s|secret|token|password|[a-f0-9]{32,})/i.test(decoded)?value:null;}
function diagnosticRedirect(value){try{const u=new URL(value);
  // Another scheme keeps only its name, and a hierarchical one its host and path, so an operator can review it.
  if(!['https:','http:'].includes(u.protocol)){const rest=value.slice(u.protocol.length),path=/^\/\/?[\w.-]+(?:\/[\w./-]*)?$/.test(rest)?diagnosticText(rest,512):null;
    return diagnosticText(u.protocol,40)===null?'[invalid URI]':u.protocol+(path??'[redacted]');}
  const host=/^[\d.]+$/.test(u.hostname)||u.hostname.includes(':')?'[redacted-host]':diagnosticText(u.host,253)??'[redacted-host]';
  const path=diagnosticText(u.pathname,512);return u.protocol+'//'+host+(path??'/[redacted]')+(u.search?'?[redacted]':'')+(u.hash?'#[redacted]':'');}catch{return '[invalid URI]';}}
export async function recordRefused(db,{redirects,host=null,client_name=null,software_id=null},at){
  await db.batch([
    stmt(db,'DELETE FROM api_oauth_refused WHERE occurred_at<=?',at-REGISTRATION_LIMITS.log_ms),
    stmt(db,'DELETE FROM api_oauth_refused WHERE id IN (SELECT id FROM api_oauth_refused ORDER BY occurred_at DESC,id DESC LIMIT -1 OFFSET ?)',REGISTRATION_LIMITS.log_count-1),
    stmt(db,'INSERT INTO api_oauth_refused(occurred_at,redirect_uris_json,client_host,client_name,software_id) VALUES(?,?,?,?,?)',at,
      JSON.stringify(redirects.slice(0,REGISTRATION_LIMITS.redirects).map(diagnosticRedirect)),diagnosticText(host,253),diagnosticText(client_name),diagnosticText(software_id)),
  ]);
}
export async function cleanupRegistrations(db,at){return db.batch([
  stmt(db,'DELETE FROM api_oauth_registrations WHERE client_id IN (SELECT client_id FROM api_oauth_registrations WHERE expires_at<=? ORDER BY expires_at LIMIT ?)',at,REGISTRATION_LIMITS.cleanup),
  stmt(db,'DELETE FROM api_oauth_refused WHERE occurred_at<=?',at-REGISTRATION_LIMITS.log_ms),
]);}
const refuseField=(field,reason)=>oauthFail('invalid_client_metadata',400,{description:field+': '+reason});
const refuseRedirects=reason=>oauthFail('invalid_redirect_uri',400,{description:'redirect_uris: '+reason});
// RFC 7591 2: ignore what is not understood and refuse, by name, only a recognised
// field that cannot be honoured. null is the same as leaving the field out.
function honoured(metadata){
  const method=metadata.token_endpoint_auth_method??'client_secret_basic';
  if(!CLIENT_AUTH_METHODS.includes(method))refuseField('token_endpoint_auth_method','supported values are '+CLIENT_AUTH_METHODS.join(', ')+'.');
  for(const [field,allowed] of Object.entries(METADATA_LISTS)){
    const value=metadata[field]??[];
    if(!Array.isArray(value)||value.some(v=>!allowed.includes(v))||value.length&&!value.includes(allowed[0]))refuseField(field,'supported values are '+allowed.join(', ')+(allowed.length>1?'; '+allowed[0]+' is required.':'.'));
  }
  return method;
}
// A persistent registration whose last connection ended before the given time.
const unused=`r.origin=? AND r.expires_at IS NULL AND NOT EXISTS(SELECT 1 FROM api_oauth_connections c JOIN api_grants g ON g.id=c.grant_id
  WHERE c.client_id=r.client_id AND (g.revoked_at IS NULL OR g.revoked_at>?))`;
const remove=(db,where,...args)=>stmt(db,`DELETE FROM api_oauth_registrations WHERE client_id IN (SELECT r.client_id FROM api_oauth_registrations r WHERE ${where})`,...args);
// Unverified registrations only. Unused ones go after 90 days. When a cap is
// reached, the oldest one nobody uses makes room once it is an hour old.
function makeRoom(db,at){const L=OPEN_LIMITS,old=at-L.hour_ms,idle=at-L.idle_ms,count='(SELECT count(*) FROM api_oauth_registrations WHERE origin=?';return [
  remove(db,unused+' AND r.created_at<=? ORDER BY r.created_at LIMIT ?',UNVERIFIED,idle,idle,REGISTRATION_LIMITS.cleanup),
  remove(db,`r.origin=? AND r.expires_at IS NOT NULL AND r.created_at<=? AND ${count} AND expires_at IS NOT NULL)>=? ORDER BY r.created_at LIMIT 1`,UNVERIFIED,old,UNVERIFIED,L.pending),
  remove(db,unused+` AND r.created_at<=? AND ${count})>=? ORDER BY r.created_at LIMIT 1`,UNVERIFIED,old,old,UNVERIFIED,L.total),
];}
export async function registerClient(db,request,at){
  contentType(request,'application/json');let metadata;
  try{metadata=JSON.parse(await boundedText(request,REGISTRATION_LIMITS.bytes));}catch(error){if(error.code)throw error;oauthFail('invalid_client_metadata');}
  if(!metadata||typeof metadata!=='object'||Array.isArray(metadata))oauthFail('invalid_client_metadata');
  const method=honoured(metadata),redirects=Array.isArray(metadata.redirect_uris)?[...new Set(metadata.redirect_uris)]:[];
  if(!redirects.length||redirects.length>REGISTRATION_LIMITS.redirects||redirects.some(r=>typeof r!=='string'||r.length>2048))refuseRedirects(`send 1 to ${REGISTRATION_LIMITS.redirects} redirect URIs.`);
  const registry=readRegistry(await registryStatement(db,redirects).all()),open=registry.find(o=>o.origin===UNVERIFIED);
  const owners=registry.filter(o=>o.origin!==UNVERIFIED&&o.pins.length);
  // Pinned callbacks stay with their platform: one platform must own every redirect.
  // Names never select a platform. Without a pin, the client is an unverified app.
  const platforms=owners.filter(o=>redirects.every(r=>o.pins.includes(r)));
  if(owners.length?platforms.length!==1||!redirects.every(safeRedirect):!open?.enabled||!open.allow_dcr||!redirects.every(r=>openRedirect(registry,r))){
    await recordRefused(db,{redirects,client_name:metadata.client_name,software_id:metadata.software_id},at);
    refuseRedirects('use exact HTTPS addresses, loopback http addresses or reverse-domain app schemes.');
  }
  const platform=platforms[0]??open,unverified=platform===open;
  if(!platform.enabled||!platform.allow_dcr)oauthFail('invalid_client_metadata');
  if(unverified)await openIngress(db,request,at,{source:OPEN_LIMITS.source,all:OPEN_LIMITS.hour,window:OPEN_LIMITS.hour_ms});
  const id='pfd_'+randomToken(),secret=method==='none'?null:randomToken(),total=unverified?OPEN_LIMITS.total:REGISTRATION_LIMITS.platform,pending=unverified?OPEN_LIMITS.pending:REGISTRATION_LIMITS.pending;
  const result=await db.batch([...(unverified?makeRoom(db,at):[]),stmt(db,`INSERT INTO api_oauth_registrations(client_id,origin,auth_method,secret_hash,redirects_json,created_at,expires_at)
    SELECT ?,origin,?,?,?,?,? FROM api_oauth_origins WHERE origin=? AND enabled=1 AND allow_dcr=1
    AND (SELECT count(*) FROM api_oauth_registrations WHERE origin=?)<?
    AND (SELECT count(*) FROM api_oauth_registrations WHERE origin=? AND expires_at IS NOT NULL)<?
    AND (? OR NOT EXISTS(SELECT 1 FROM json_each(?) requested WHERE NOT EXISTS
      (SELECT 1 FROM api_oauth_redirects r WHERE r.origin=api_oauth_origins.origin AND r.redirect_uri=requested.value))) RETURNING client_id`,
    id,method,secret?await hash(secret):null,JSON.stringify(redirects),at,at+REGISTRATION_LIMITS.expiry_ms,platform.origin,platform.origin,total,platform.origin,pending,Number(unverified),JSON.stringify(redirects))]);
  if(!result.at(-1).results.length)oauthFail('temporarily_unavailable',503);
  return {client_id:id,client_id_issued_at:Math.floor(at/1000),...(unverified?{}:{client_name:platform.label}),redirect_uris:redirects,
    token_endpoint_auth_method:method,grant_types:['authorization_code','refresh_token'],response_types:['code'],
    ...(secret?{client_secret:secret,client_secret_expires_at:0}:{})};
}
// Trust follows the redirect in use: a pinned callback is its platform's, anything
// else an unverified app. A platform's own registration never becomes unverified,
// and one made as unverified gets its platform's label once its callback is pinned.
export async function registeredClient(db,id,redirect,at,held=false){
  const [found,rows]=await db.batch([stmt(db,`SELECT r.origin,r.redirects_json FROM api_oauth_registrations r JOIN api_oauth_origins o ON o.origin=r.origin
    WHERE r.client_id=? AND o.enabled=1 AND o.allow_dcr=1 AND (r.expires_at IS NULL OR r.expires_at>?)`,id,at),registryStatement(db,[redirect])]);
  const row=found.results[0],registered=row&&JSON.parse(row.redirects_json).find(r=>redirectMatches(r,redirect));
  if(registered===undefined)oauthFail('invalid_client');
  const registry=readRegistry(rows),owners=pinOwners(registry,redirect),open=row.origin===UNVERIFIED;
  const platform=owners.find(o=>o.origin===row.origin)??(open&&owners.length===1?owners[0]:null),client={client_id:id,redirect_uri:redirect,registered};
  if(platform?.enabled&&platform.allow_dcr&&safeRedirect(redirect))return {...client,origin:platform.origin,label:platform.label,host:new URL(redirect).host,unverified:false};
  if(!open||!openRedirect(registry,redirect,held))oauthFail('invalid_client');
  const {label,host}=redirectIdentity(redirect);return {...client,origin:UNVERIFIED,label,host,unverified:true};
}
// Rechecks the resolved client in the transaction that uses it.
export function registrationGuards(db,client,at){
  const {client_id,registered,origin,redirect_uri,unverified}=client;
  if(!dynamicId(client_id))return unverified?[accessGuard(db,'EXISTS(SELECT 1 FROM api_oauth_origins WHERE origin=? AND enabled=1 AND allow_cimd=1)',UNVERIFIED)]:[];
  return [accessGuard(db,`EXISTS(
  SELECT 1 FROM api_oauth_registrations r JOIN api_oauth_origins o ON o.origin=r.origin
  WHERE r.client_id=? AND o.enabled=1 AND o.allow_dcr=1 AND (r.expires_at IS NULL OR r.expires_at>?)
  AND EXISTS(SELECT 1 FROM json_each(r.redirects_json) WHERE value=?)
  ${unverified?'':'AND EXISTS(SELECT 1 FROM api_oauth_redirects p JOIN api_oauth_origins q ON q.origin=p.origin WHERE p.origin=? AND p.redirect_uri=? AND q.enabled=1 AND q.allow_dcr=1)'})`,
    client_id,at,registered,...(unverified?[]:[origin,redirect_uri]))];
}
export async function authenticateClient(db,request,p,at){
  const authorization=request.headers.get('Authorization');let id=p.get('client_id'),secret=p.get('client_secret'),method=secret===null?'none':'client_secret_post';
  if(authorization!==null){
    if(authorization.length>4096||!/^Basic [A-Za-z0-9+/]+={0,2}$/i.test(authorization)||p.has('client_secret'))oauthFail('invalid_client',401);
    let decoded;try{decoded=atob(authorization.slice(6));const colon=decoded.indexOf(':');if(colon<0)throw Error();
      const decode=v=>decodeURIComponent(v.replaceAll('+',' '));const basicId=decode(decoded.slice(0,colon));secret=decode(decoded.slice(colon+1));
      if(id!==null&&id!==basicId)throw Error();id=basicId;
    }catch{oauthFail('invalid_client',401);}method='client_secret_basic';
  }
  if(!dynamicId(id)){
    // E1's public CIMD clients ignore unused body metadata, including the old
    // client_secret extension. An Authorization credential was never accepted.
    if(authorization!==null)oauthFail('invalid_client',401);return;
  }
  const row=await stmt(db,`SELECT r.auth_method,r.secret_hash FROM api_oauth_registrations r JOIN api_oauth_origins o ON o.origin=r.origin
    WHERE r.client_id=? AND o.enabled=1 AND o.allow_dcr=1 AND (r.expires_at IS NULL OR r.expires_at>?)`,id,at).first();
  if(!row||row.auth_method!==method)oauthFail('invalid_client',401);
  if(method!=='none'){
    if(typeof secret!=='string'||secret.length>256)oauthFail('invalid_client',401);
    const digest=await hash(secret);let different=0;for(let i=0;i<64;i++)different|=digest.charCodeAt(i)^row.secret_hash.charCodeAt(i);
    if(different)oauthFail('invalid_client',401);
  }
  p.set('client_id',id);
}
