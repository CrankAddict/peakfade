import { stmt,accessGuard } from './api-access-db.js';
import { hash,randomToken } from './own-login.js';
import { boundedText,contentType,oauthFail,DAY } from './oauth-common.js';
export const REGISTRATION_LIMITS=Object.freeze({bytes:16384,redirects:32,pending:128,platform:256,expiry_ms:DAY,log_count:100,log_ms:DAY,cleanup:32});
export const CLIENT_AUTH_METHODS=Object.freeze(['none','client_secret_basic','client_secret_post']);
export const dynamicId=id=>typeof id==='string'&&/^pfd_[a-f0-9]{64}$/.test(id);
export function safeRedirect(value){
  if(typeof value!=='string'||value.length>2048||/[\s*\\#]/.test(value))return false;
  let u;try{u=new URL(value);}catch{return false;}
  return u.href===value&&u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash&&
    u.hostname.includes('.')&&!/^[\d.]+$/.test(u.hostname)&&!u.hostname.includes(':')&&
    !/(?:^|\.)(?:localhost|local|internal|invalid)$/.test(u.hostname)&&!u.hostname.endsWith('.');
}
// This diagnostic is deliberately not a request log. Drop URL credentials,
// query/fragment values and obvious secret/email text, even in asserted names.
function diagnosticText(value,max=200){if(typeof value!=='string'||value.length>max)return null;let decoded;try{decoded=decodeURIComponent(value);}catch{return null;}
  return !/[\x00-\x1f\x7f@]/.test(decoded)&&!/(?:pf[acfrk]_|bearer\s|secret|token|password|[a-f0-9]{32,})/i.test(decoded)?value:null;}
function diagnosticRedirect(value){try{const u=new URL(value);if(!['https:','http:'].includes(u.protocol))return '[invalid URI]';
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
export async function registerClient(db,request,at){
  contentType(request,'application/json');let metadata;
  try{metadata=JSON.parse(await boundedText(request,REGISTRATION_LIMITS.bytes));}catch(error){if(error.code)throw error;oauthFail('invalid_client_metadata');}
  if(!metadata||typeof metadata!=='object'||Array.isArray(metadata))oauthFail('invalid_client_metadata');
  const {redirect_uris:redirects}=metadata,method=metadata.token_endpoint_auth_method??'client_secret_basic';
  if(!CLIENT_AUTH_METHODS.includes(method)||metadata.token_endpoint_auth_method===null)oauthFail('invalid_client_metadata');
  for(const [key,allowed,required] of [['grant_types',['authorization_code','refresh_token'],'authorization_code'],['response_types',['code'],'code']]){
    const value=metadata[key];if(value!==undefined&&(!Array.isArray(value)||!value.includes(required)||value.some(v=>!allowed.includes(v))||new Set(value).size!==value.length))oauthFail('invalid_client_metadata');
  }
  if(!Array.isArray(redirects)||!redirects.length||redirects.length>REGISTRATION_LIMITS.redirects||redirects.some(r=>typeof r!=='string'||r.length>2048)||new Set(redirects).size!==redirects.length)oauthFail('invalid_redirect_uri');
  for(const key of ['client_name','software_id'])if(metadata[key]!==undefined&&(typeof metadata[key]!=='string'||metadata[key].length>200))oauthFail('invalid_client_metadata');
  // A single unique platform must own every pin. Names never select a platform.
  const platforms=(await stmt(db,`SELECT o.origin,o.label,o.enabled,o.allow_dcr FROM api_oauth_origins o WHERE
    NOT EXISTS(SELECT 1 FROM json_each(?) requested WHERE NOT EXISTS
      (SELECT 1 FROM api_oauth_redirects r WHERE r.origin=o.origin AND r.redirect_uri=requested.value)) LIMIT 2`,JSON.stringify(redirects)).all()).results;
  if(redirects.some(r=>!safeRedirect(r))||platforms.length!==1){
    await recordRefused(db,{redirects,client_name:metadata.client_name,software_id:metadata.software_id},at);oauthFail('invalid_redirect_uri');
  }
  if(!platforms[0].enabled||!platforms[0].allow_dcr)oauthFail('invalid_client_metadata');
  const platform=platforms[0],id='pfd_'+randomToken(),secret=method==='none'?null:randomToken();
  const result=await stmt(db,`INSERT INTO api_oauth_registrations(client_id,origin,auth_method,secret_hash,redirects_json,created_at,expires_at)
    SELECT ?,origin,?,?,?,?,? FROM api_oauth_origins WHERE origin=? AND enabled=1 AND allow_dcr=1
    AND (SELECT count(*) FROM api_oauth_registrations WHERE origin=?)<?
    AND (SELECT count(*) FROM api_oauth_registrations WHERE origin=? AND expires_at IS NOT NULL)<?
    AND NOT EXISTS(SELECT 1 FROM json_each(?) requested WHERE NOT EXISTS
      (SELECT 1 FROM api_oauth_redirects r WHERE r.origin=api_oauth_origins.origin AND r.redirect_uri=requested.value)) RETURNING client_id`,
    id,method,secret?await hash(secret):null,JSON.stringify(redirects),at,at+REGISTRATION_LIMITS.expiry_ms,platform.origin,platform.origin,REGISTRATION_LIMITS.platform,platform.origin,REGISTRATION_LIMITS.pending,JSON.stringify(redirects)).all();
  if(!result.results.length)oauthFail('temporarily_unavailable',503);
  return {client_id:id,client_id_issued_at:Math.floor(at/1000),client_name:platform.label,redirect_uris:redirects,
    token_endpoint_auth_method:method,grant_types:['authorization_code','refresh_token'],response_types:['code'],
    ...(secret?{client_secret:secret,client_secret_expires_at:0}:{})};
}
export async function registeredClient(db,id,redirect,at){
  if(!safeRedirect(redirect))oauthFail('invalid_client');
  const row=await stmt(db,`SELECT r.client_id,r.origin,o.label FROM api_oauth_registrations r JOIN api_oauth_origins o ON o.origin=r.origin
    WHERE r.client_id=? AND o.enabled=1 AND o.allow_dcr=1 AND (r.expires_at IS NULL OR r.expires_at>?)
    AND EXISTS(SELECT 1 FROM json_each(r.redirects_json) WHERE value=?)
    AND EXISTS(SELECT 1 FROM api_oauth_redirects p WHERE p.origin=r.origin AND p.redirect_uri=?)`,id,at,redirect,redirect).first();
  if(!row)oauthFail('invalid_client');return {...row,host:new URL(redirect).host,redirect_uri:redirect};
}
export function registrationGuards(db,id,redirect,at){return dynamicId(id)?[accessGuard(db,`EXISTS(
  SELECT 1 FROM api_oauth_registrations r JOIN api_oauth_origins o ON o.origin=r.origin
  WHERE r.client_id=? AND o.enabled=1 AND o.allow_dcr=1 AND (r.expires_at IS NULL OR r.expires_at>?)
  AND EXISTS(SELECT 1 FROM json_each(r.redirects_json) WHERE value=?)
  AND EXISTS(SELECT 1 FROM api_oauth_redirects p WHERE p.origin=r.origin AND p.redirect_uri=?))`,id,at,redirect,redirect)]:[];}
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
