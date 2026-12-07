import { HttpError } from './auth.js';
import { CONSENT_VERSIONS,consentCurrent } from '../public/lib/consent.js';
import { LANGUAGES } from '../public/lib/language.js';

export const CONSENT_TABLES=Object.freeze(['account_consent']);
// Keys, AI connections and MCP follow the app's rule: the acting account's own
// current consent. REST error consent_required (403) and MCP tool errors use this text.
export const API_CONSENT_MESSAGE='Peakfade needs your agreement first. Open Peakfade and agree to the current terms and health data consent, then try again.';
export const OAUTH_CONSENT_MESSAGE='Open Peakfade and agree to the current terms and health data consent before connecting an AI service. No access was granted.';
export const consentStatement=(db,uid)=>db.prepare('SELECT policy_version,terms_version,accepted_at FROM account_consent WHERE user_id=?').bind(uid);
export const consentRecord=(db,uid)=>consentStatement(db,uid).first();
// 91a: the same sentence as the app's own refusal (the consent screen reads the code).
export const consentRequired=()=>{throw new HttpError(403,'Please agree to the terms and health data consent.','CONSENT_REQUIRED');};
export async function consentApi({request,db,uid,body,now}) {
  if(request.method==='POST'){
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['policy_version','terms_version','terms_accepted','health_consent','language'].includes(k))||body.terms_accepted!==true||body.health_consent!==true)
      throw new HttpError(400,'Tick both boxes to continue.','consent_unticked');
    if(!consentCurrent(body))throw new HttpError(409,'The policy or terms have changed. Reload to read and agree to the current versions.','consent_changed');
    // Round 4 part 3: the record keeps the language the screen was shown in (the app sends it). A language the app does
    // not ship, or none, is kept as NULL and never refuses a consent.
    const language=typeof body.language==='string'&&LANGUAGES.includes(body.language)?body.language:null;
    // A repeat submit preserves the time and language of the first acceptance of this pair.
    await db.prepare(`INSERT INTO account_consent(user_id,policy_version,terms_version,accepted_at,language) VALUES(?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET policy_version=excluded.policy_version,terms_version=excluded.terms_version,accepted_at=excluded.accepted_at,language=excluded.language
      WHERE account_consent.policy_version<>excluded.policy_version OR account_consent.terms_version<>excluded.terms_version`)
      .bind(uid,CONSENT_VERSIONS.policy_version,CONSENT_VERSIONS.terms_version,new Date(now()).toISOString(),language).run();
  }
  const consent=await consentRecord(db,uid);
  return {consent,consent_versions:CONSENT_VERSIONS,consent_required:!consentCurrent(consent)};
}
