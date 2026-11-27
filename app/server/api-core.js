import { parseKey, lookupKey, credentialGuard } from './api-keys.js';
import { stmt } from './api-access-db.js';
import { rolloverStatement, usageBody, usageHeaders, limitedResponse, usageNote } from './api-usage.js';
import { activityStatement } from './activity.js';
import { classifyOperation, authorizeApiOperation } from './api-policy.js';
import { consentCurrent } from '../public/lib/consent.js';
import { logUnexpected } from './error-log.js';
// Sole switch for the external API and its Settings/Coaching controls.
export const API_REQUEST_CORE_ENABLED=true;
const unavailable=(status,error,at)=>({status,body:{error,usage:usageBody(null)},headers:usageHeaders(null,at),note:usageNote(null)});
// Testable admission primitive. One transactional batch owns all three windows,
// usage, activity, live credential recheck and the returned nonce-bound snapshot.
export async function admitKeyRequest({db,request,now=Date.now}) {
  return admitCredentialRequest({db,request,now,lookup:async at=>lookupKey(db,parseKey(request),at)});
}
export async function admitCredentialRequest({db,request,now=Date.now,lookup}) {
  const at=now();
  try {
    const credential=await lookup(at);
    if(!credential)return unavailable(401,'invalid_credential',at);
    const {grant}=credential,uid=grant.actor_id,nonce=crypto.randomUUID();
    const pass='minute_count<100 AND hour_count<1000 AND day_count<2000';
    const result=await db.batch([credentialGuard(db,credential,at),rolloverStatement(db,uid,grant.timezone,at),
      stmt(db,`UPDATE api_rate_accounts SET
        minute_count=minute_count+CASE WHEN ${pass} THEN 1 ELSE 0 END,
        hour_count=hour_count+CASE WHEN ${pass} THEN 1 ELSE 0 END,
        day_count=day_count+CASE WHEN ${pass} THEN 1 ELSE 0 END,
        last_admitted=CASE WHEN ${pass} THEN 1 ELSE 0 END,last_request_nonce=?,
        last_limited_at=CASE WHEN ${pass} THEN last_limited_at ELSE ? END,
        last_limited_grant=CASE WHEN ${pass} THEN last_limited_grant ELSE ? END,
        limiting_windows=CASE WHEN ${pass} THEN limiting_windows ELSE
          (CASE WHEN minute_count>=100 THEN 1 ELSE 0 END)+(CASE WHEN hour_count>=1000 THEN 2 ELSE 0 END)+(CASE WHEN day_count>=2000 THEN 4 ELSE 0 END) END WHERE actor_id=?`,nonce,at,grant.id,uid),
      stmt(db,`INSERT INTO api_usage_daily(grant_id,day_start,day_reset_at,day_timezone,attempted,admitted,limited)
        SELECT ?,day_start,day_reset_at,day_timezone,1,last_admitted,1-last_admitted FROM api_rate_accounts WHERE actor_id=? AND last_request_nonce=?
        ON CONFLICT(grant_id,day_start) DO UPDATE SET attempted=attempted+1,admitted=admitted+excluded.admitted,limited=limited+excluded.limited,
          day_reset_at=excluded.day_reset_at,day_timezone=excluded.day_timezone`,grant.id,uid,nonce),
      stmt(db,`UPDATE api_grants SET last_used_at=? WHERE id=? AND EXISTS
        (SELECT 1 FROM api_rate_accounts WHERE actor_id=? AND last_request_nonce=? AND last_admitted=1)`,at,grant.id,uid,nonce),
      activityStatement(db,at,'user_id=?',uid),
      // The acting account's consent is read in the same transaction; the
      // reader and writer refuse with consent_required before any data work.
      stmt(db,`SELECT r.*,s.time_format,c.policy_version AS consent_policy_version,c.terms_version AS consent_terms_version FROM api_rate_accounts r
        JOIN settings s ON s.user_id=r.actor_id LEFT JOIN account_consent c ON c.user_id=r.actor_id WHERE r.actor_id=? AND r.last_request_nonce=?`,uid,nonce)]);
    const row=result.at(-1).results[0];if(!row)throw new Error('Missing admission snapshot.');
    const {consent_policy_version,consent_terms_version,...rate}=row;
    if(!rate.last_admitted)return {...limitedResponse(rate,at),note:usageNote(rate),rate};
    return {status:200,body:{usage:usageBody(rate)},headers:usageHeaders(rate,at),note:usageNote(rate),rate,credential,at,
      consent_current:consentCurrent({policy_version:consent_policy_version,terms_version:consent_terms_version})};
  } catch(error) {logUnexpected(error,{request,where:'api_admission'});return unavailable(503,'usage_unavailable',at);}
}
export async function apiRequestCore(args) {
  if(!API_REQUEST_CORE_ENABLED)return unavailable(404,'not_found',(args.now??Date.now)());
  const admission=await admitKeyRequest(args);if(admission.status!==200)return admission;
  try {
    const operation=classifyOperation(args.operation),context=operation.context??'self';
    const rights=await authorizeApiOperation(args.db,admission.credential,operation,context,admission.at);
    return {...admission,status:rights.status,body:{...admission.body,allowed:rights.allowed}};
  } catch(error) {logUnexpected(error,{request:args.request,where:'api_authorization'});return {...admission,status:503,body:{...admission.body,error:'authorization_unavailable'}};}
}
