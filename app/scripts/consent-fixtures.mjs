import { renderConsent,CONSENT_VERSIONS } from '../public/lib/consent.js';
import { renderLogin } from '../public/lib/login-ui.js';
import { shell } from '../public/lib/render.js';
import { exportSettings } from '../public/lib/logs-ui.js';
export const CONSENT_VARIANTS=['consent-new','consent-existing','consent-login','consent-your-data'].flatMap(scene=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({name:`${scene}-${width}-${theme}`,scene,width,theme}))));
export function renderConsentPreview({scene}) {
  const consent={...CONSENT_VERSIONS,accepted_at:'2026-11-18T12:00:00.000Z'};
  if(scene==='consent-login')return renderLogin({preview:true});
  if(scene==='consent-your-data')return shell('<header class="page-heading"><h1>Settings</h1></header>'+exportSettings(consent),'settings');
  return renderConsent({consent:scene==='consent-existing'?{...consent,policy_version:'previous'}:null});
}
