import { ownIdentity,sessionDigest,randomToken,hash } from './own-login.js';
import { stmt,accessGuard,accessBatch,accessEvent } from './api-access-db.js';
import { feedStatements } from './api-feed.js';
import { expiryAt } from './api-days.js';
import { consentDocument, APPROVAL_LANGUAGES, inLanguage } from '../public/lib/oauth-consent.js';
import { pageTranslator } from '../public/lib/language.js';
import { APP_ORIGIN,RESOURCE,SCOPES,BITS,oauthFail,OAuthError,paramsFields,consentScopes,formBody,authRedirect } from './oauth-common.js';
import { heldClient } from './oauth-clients.js';
import { dynamicId,registrationGuards } from './oauth-registration.js';
import { formSource,redirectIdentity } from './oauth-redirects.js';
import { consentStatement,OAUTH_CONSENT_MESSAGE } from './consent.js';
import { CONSENT_VERSIONS,consentCurrent } from '../public/lib/consent.js';
import { HttpError } from './auth.js';
import { logUnexpected } from './error-log.js';
export const REQUEST_MS=10*60000;
// Browsers send Origin: null on a same-origin form POST from a no-referrer page, which the POST check rejects.
// same-origin keeps referrers away from other sites, and the 303 back to the client keeps no-referrer.
// form-action also covers that 303, so it names the validated redirect origin.
export const consentPage=(model,status=200)=>new Response(consentDocument(model),{status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'same-origin','X-Frame-Options':'DENY',
  'X-Content-Type-Options':'nosniff','Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=(), usb=()','Cross-Origin-Opener-Policy':'same-origin','X-Robots-Tag':'noindex, nofollow',
  'Content-Security-Policy':`default-src 'none'; style-src 'self'; form-action 'self'${model.form_origin?' '+model.form_origin:''}; base-uri 'none'; frame-ancestors 'none'`}});
const sessionGuard=(db,uid,digest,at)=>accessGuard(db,'EXISTS(SELECT 1 FROM login_sessions WHERE user_id=? AND token_hash=? AND expires_at>?)',uid,digest,at);
// The same rule as the app: no grant for an account without current consent.
const consentGuard=(db,uid)=>accessGuard(db,'EXISTS(SELECT 1 FROM account_consent WHERE user_id=? AND policy_version=? AND terms_version=?)',uid,CONSENT_VERSIONS.policy_version,CONSENT_VERSIONS.terms_version);
// The error page's message is drawn from its code (oauth-consent.js in public/lib), the English being the same.
// Round 4 part 3: each page in the account's saved language, else the browser's, where the Worker has that language's
// page texts (pages, APPROVAL_LANGUAGES); English, the page's own copy, until then.
const consentRefused=words=>consentPage(inLanguage({error:OAUTH_CONSENT_MESSAGE,error_code:'oauth_consent_required'},words),403);
const personGuard=(db,uid,context)=>accessGuard(db,`EXISTS(SELECT 1 FROM coach_links l JOIN coach_api_permissions p ON p.link_id=l.id JOIN users u ON u.user_id=l.owner_id
  WHERE l.id=? AND l.coach_id=? AND p.allow_api=1)`,context.slice(6),uid);
export async function authorizeConsent({request,env,db,at,resolveClient,garminEnabled=false,pages=APPROVAL_LANGUAGES}){
  const url=new URL(request.url);let validated=null;
  const pageWords=saved=>pageTranslator({saved,acceptLanguage:request.headers.get('Accept-Language')},pages);
  try{
    if(request.headers.has('Authorization')||request.headers.has('X-Peakfade-Context')||request.headers.has('X-API-Key'))oauthFail('invalid_request');
    if(request.method==='GET'){
      const p=url.searchParams;
      if(url.href.length>8192)oauthFail('invalid_request',413);
      paramsFields(p,['response_type','client_id','redirect_uri','state','resource','scope','code_challenge','code_challenge_method'],[],true);
      let identity=null,client;const signIn=async()=>identity??=await ownIdentity(request,{...env,DB:db},at,false);
      const signedOut=error=>{if(error.status!==401)throw error;
        return new Response(null,{status:303,headers:{Location:'/login?next='+encodeURIComponent(url.pathname+url.search),'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});};
      try{client=await resolveClient(db,p.get('client_id'),p.get('redirect_uri'),{beforeOpenFetch:signIn});}catch(error){return signedOut(error);}
      if((p.get('state')??'').length>1024)oauthFail('invalid_request');
      // RFC 9700 4.11.2: anyone can register an unverified redirect, so an error never
      // sends the browser there. Only the person's own Allow or Deny does.
      if(!client.unverified)validated={...client,state:p.get('state')};
      if(p.get('response_type')!=='code')oauthFail('unsupported_response_type');
      if(p.has('resource')&&p.get('resource')!==RESOURCE)oauthFail('invalid_target');
      if(p.get('code_challenge_method')!=='S256'||!/[A-Za-z0-9_-]{43}/.test(p.get('code_challenge')??'')||p.get('code_challenge')?.length!==43)oauthFail('invalid_request');
      const scopes=consentScopes(p.get('scope'));
      try{await signIn();}catch(error){return signedOut(error);}
      const digest=await sessionDigest(request),csrf=randomToken(),id=crypto.randomUUID();
      const results=await db.batch([stmt(db,'SELECT timezone,language FROM settings WHERE user_id=?',identity.user_id),stmt(db,`SELECT 'coach:' || l.id AS context,l.shared_name AS label,l.can_plan
        FROM coach_links l JOIN coach_api_permissions p ON p.link_id=l.id JOIN users u ON u.user_id=l.owner_id WHERE l.coach_id=? AND p.allow_api=1 ORDER BY l.id LIMIT 100`,identity.user_id),consentStatement(db,identity.user_id)]);
      if(!results[0].results[0])oauthFail('invalid_request');
      const words=pageWords(results[0].results[0].language);
      // Show what to do instead; no pending request or grant is created.
      if(!consentCurrent(results[2].results[0]))return consentRefused(words);
      const people=[{context:'self',label:'Your data'},...results[1].results];
      await accessBatch(db,[sessionGuard(db,identity.user_id,digest,at),
        stmt(db,'DELETE FROM api_oauth_requests WHERE id IN (SELECT id FROM api_oauth_requests WHERE expires_at<=? ORDER BY expires_at LIMIT 32)',at),
        accessGuard(db,'(SELECT count(*) FROM api_oauth_requests WHERE user_id=?)<20',identity.user_id),
        stmt(db,`INSERT INTO api_oauth_requests(id,user_id,session_hash,csrf_hash,client_id,client_label,client_host,redirect_uri,state,challenge,resource,scopes,people_json,expires_at,unverified)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,id,identity.user_id,digest,await hash(csrf),client.client_id,client.label,client.host,client.redirect_uri,p.get('state'),p.get('code_challenge'),RESOURCE,scopes.join(' '),JSON.stringify(people.map(p=>p.context)),at+REQUEST_MS,Number(!!client.unverified))]);
      const {address,device}=redirectIdentity(client.redirect_uri);
      return consentPage(inLanguage({request_id:id,csrf,form_origin:formSource(client.redirect_uri),client_label:client.label,client_host:client.host,redirect_host:address,...(client.unverified?{unverified:true,device}:{}),scopes,people,timezone:results[0].results[0].timezone,email:identity.email,now:at,...(garminEnabled?{garmin:true}:{})},words));
    }
    if(request.method!=='POST')oauthFail('invalid_request',405);
    if(url.search||request.headers.get('Origin')!==APP_ORIGIN||request.headers.get('Sec-Fetch-Site')==='cross-site')oauthFail('invalid_request',403);
    const p=await formBody(request,['request_id','csrf','decision',...BITS,'people','expiry_date',...(garminEnabled?['share_garmin']:[])],['people']);
    const identity=await ownIdentity(request,{...env,DB:db},at,false),digest=await sessionDigest(request);
    if(!/^[a-f0-9-]{36}$/.test(p.get('request_id')??'')||!/^\w{64}$/.test(p.get('csrf')??''))oauthFail('invalid_request',403);
    const csrf=await hash(p.get('csrf')),row=await stmt(db,'SELECT * FROM api_oauth_requests WHERE id=? AND user_id=? AND session_hash=? AND csrf_hash=? AND expires_at>?',p.get('request_id'),identity.user_id,digest,csrf,at).first();
    if(!row)oauthFail('invalid_request',403);
    const client=await heldClient(db,row,at);validated=row;
    const guards=[sessionGuard(db,identity.user_id,digest,at),accessGuard(db,'EXISTS(SELECT 1 FROM api_oauth_requests WHERE id=? AND user_id=? AND session_hash=? AND csrf_hash=? AND expires_at>?)',row.id,identity.user_id,digest,csrf,at)];
    if(p.get('decision')==='deny'){await accessBatch(db,[...guards,stmt(db,'DELETE FROM api_oauth_requests WHERE id=?',row.id)]);return authRedirect(row,{error:'access_denied'});}
    if(p.get('decision')!=='allow')oauthFail('invalid_request');
    // The versions may have changed since the screen was shown.
    if(!consentCurrent(await consentStatement(db,identity.user_id).first()))return consentRefused(pageWords(null));
    const scopes=row.scopes.split(' '),bits=BITS.map((b,i)=>{if(p.has(b)&&(p.get(b)!=='1'||!scopes.includes(SCOPES[i])))oauthFail('invalid_scope');return Number(p.has(b));});
    if(!bits.some(Boolean))oauthFail('invalid_scope');
    // The unticked "Share my Garmin data" box: explicit, per connection, needs Read.
    const shareGarmin=garminEnabled&&p.has('share_garmin');
    if(shareGarmin&&(p.get('share_garmin')!=='1'||!bits[0]))oauthFail('invalid_request');
    const people=p.getAll('people'),ceiling=JSON.parse(row.people_json);
    if(!people.length||people.length>100||new Set(people).size!==people.length||people.some(c=>!ceiling.includes(c)))oauthFail('invalid_request');
    const settings=await stmt(db,'SELECT timezone FROM settings WHERE user_id=?',identity.user_id).first();if(!settings)oauthFail('invalid_request');
    let expires=null;if(p.get('expiry_date')){try{expires=expiryAt(p.get('expiry_date'),settings.timezone);}catch{oauthFail('invalid_request');}if(expires<=at)oauthFail('invalid_request');}
    const grant=crypto.randomUUID(),code='pfc_'+randomToken();
    await accessBatch(db,[...guards,consentGuard(db,identity.user_id),...registrationGuards(db,client,at),accessGuard(db,'(SELECT count(*) FROM api_grants WHERE actor_id=? AND revoked_at IS NULL)<100',identity.user_id),
      accessGuard(db,'EXISTS(SELECT 1 FROM settings WHERE user_id=? AND timezone=?)',identity.user_id,settings.timezone),
      ...people.filter(c=>c!=='self').map(c=>personGuard(db,identity.user_id,c)),
      stmt(db,'INSERT INTO api_grants(id,actor_id,name,can_read,can_write,can_delete,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)',grant,identity.user_id,row.client_label,...bits,at,expires),
      stmt(db,'INSERT INTO api_oauth_connections(grant_id,client_id,client_host,redirect_uri,ceiling_read,ceiling_write,ceiling_delete,offline_access,unverified) VALUES(?,?,?,?,?,?,?,?,?)',grant,row.client_id,row.client_host,row.redirect_uri,...bits,Number(scopes.includes('offline_access')),row.unverified),
      ...(shareGarmin?[stmt(db,'UPDATE api_grants SET share_garmin=1,share_garmin_at=? WHERE id=?',at,grant)]:[]),
      ...people.flatMap(c=>['api_grant_subjects','api_oauth_people'].map(table=>stmt(db,`INSERT INTO ${table}(grant_id,context,coach_link_id) VALUES(?,?,?)`,grant,c,c==='self'?null:c.slice(6)))),
      stmt(db,'INSERT INTO api_oauth_codes(code_hash,grant_id,client_id,redirect_uri,challenge,resource,expires_at) VALUES(?,?,?,?,?,?,?)',await hash(code),grant,row.client_id,row.redirect_uri,row.challenge,RESOURCE,at+60000),
      accessEvent(db,{uid:identity.user_id,grant,label:row.client_label,action:'created',after:{kind:'oauth',host:row.client_host,...(row.unverified?{unverified:true}:{}),can_read:!!bits[0],can_write:!!bits[1],can_delete:!!bits[2],people,expires_at:expires,...(shareGarmin?{share_garmin:true}:{})},at}),
      ...feedStatements(db,identity.user_id,{kind:'api_access',at,visibility:'owner'}),
      ...(dynamicId(row.client_id)?[stmt(db,'UPDATE api_oauth_registrations SET expires_at=NULL WHERE client_id=?',row.client_id)]:[]),
      stmt(db,'DELETE FROM api_oauth_requests WHERE id=?',row.id)]);
    return authRedirect(row,{code});
  }catch(error){
    if(!(error instanceof OAuthError)&&!(error instanceof HttpError))logUnexpected(error,{request,where:'oauth_consent'});
    const code=error instanceof OAuthError?error.code:error.status===409?'invalid_request':'temporarily_unavailable';
    if(validated)return authRedirect(validated,{error:code});
    return consentPage(inLanguage({error:'The request is invalid, expired or unavailable. No access was granted.',error_code:'oauth_request_unavailable'},pageWords(null)),error.status??503);
  }
}
