import { BRAND } from './brand.js';
import { escapeHTML as e } from './chart.js';
import { dateFormat } from './time.js';

// Change either version when its new text takes effect. The server checks both.
export const CONSENT_VERSIONS=Object.freeze({policy_version:'2026-11-18',terms_version:'2026-11-18'});
export const PRIVACY_URL='https://peakfade.com/privacy';
export const TERMS_URL='https://peakfade.com/terms';
export const CONSENT_TEXT=Object.freeze({
  terms:"I'm 18 or older and accept the terms of use.",
  health:'I consent to Peakfade storing and processing the health data I enter, such as doses, weight, side effects and check-ins, as described in the privacy policy. I can withdraw at any time by deleting my data or my account.',
});
export const policyLinks=()=>`<a href="${PRIVACY_URL}" target="_blank" rel="noreferrer">Privacy</a> · <a href="${TERMS_URL}" target="_blank" rel="noreferrer">Terms</a>`;
export function consentCurrent(record,versions=CONSENT_VERSIONS) {
  return !!record&&record.policy_version===versions.policy_version&&record.terms_version===versions.terms_version;
}
export function consentLine(record) {
  if(!record)return `<p class="fine">${policyLinks()}</p>`;
  const date=dateFormat({day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(record.accepted_at));
  return `<p class="fine">You agreed to the <a href="${PRIVACY_URL}" target="_blank" rel="noreferrer">privacy policy</a> and <a href="${TERMS_URL}" target="_blank" rel="noreferrer">terms</a> on ${e(date)}.</p>`;
}
export function renderConsent({consent=null,error=''}={}) {
  return `<main class="login-page consent-page" data-consent-screen><div class="brand">${BRAND.logo}<span>${BRAND.name}</span></div><section class="login-card"><h1>${consent?'Please review and agree':'Before you start'}</h1><p>Your health data is yours. Please read and agree before using Peakfade.</p><form id="consent-form"><label class="consent-choice"><input type="checkbox" name="terms" required><span>${e(CONSENT_TEXT.terms)} <a href="${TERMS_URL}" target="_blank" rel="noreferrer">Terms</a></span></label><label class="consent-choice"><input type="checkbox" name="health" required><span>${e(CONSENT_TEXT.health)} <a href="${PRIVACY_URL}" target="_blank" rel="noreferrer">Privacy policy</a></span></label><p class="form-error" role="alert" data-consent-error>${e(error)}</p><button class="primary full" type="submit" disabled>Continue</button></form><button class="login-back" type="button" data-consent-sign-out>Sign out</button><p class="fine"><a href="mailto:support@peakfade.com">Support</a> · <button class="text-action" type="button" data-consent-delete>Delete account</button></p></section></main>`;
}
export function bindConsent(root,{versions,api,accepted,signOut,deleteAccount}) {
  const form=root.querySelector('#consent-form'),button=form.querySelector('[type="submit"]'),error=form.querySelector('[data-consent-error]');
  let busy=false;
  const ready=()=>form.elements.terms.checked&&form.elements.health.checked;
  const update=()=>{button.disabled=busy||!ready();};
  form.addEventListener('change',update);
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy||!ready())return;
    busy=true;update();error.textContent='';
    try{await api('consent','POST',{...versions,terms_accepted:true,health_consent:true});accepted();}
    catch(reason){error.textContent=reason.message;}
    finally{busy=false;update();}
  });
  root.querySelector('[data-consent-sign-out]').addEventListener('click',signOut);
  root.querySelector('[data-consent-delete]').addEventListener('click',deleteAccount);
}
