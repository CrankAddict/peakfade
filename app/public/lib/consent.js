import { BRAND } from './brand.js';
import { escapeHTML as e } from './chart.js';
import { dateFormat } from './time.js';

// Change either version when its new text takes effect. The server checks both.
export const CONSENT_VERSIONS=Object.freeze({policy_version:'2026-11-18',terms_version:'2026-11-18'});
export const PRIVACY_URL='https://peakfade.com/privacy';
export const TERMS_URL='https://peakfade.com/terms';
// i18n-4-1: the consent screen, the agreed line of Your data and the policy links say their words through the catalog
// (shell.consent.*, with the footer's Privacy, Terms and Support and the Logbook's Delete account), in the translator
// passed as i18n. The Worker bundles this module (its versions, and the sign-in page's links) and reaches no catalog,
// so without one they are this English copy, which test/i18n.test.mjs holds equal to the catalog. The consent wording
// is unchanged; its date follows the translator's locale.
export const CONSENT_WORDS=Object.freeze({
  'logbook.delete.account':'Delete account',
  'shell.consent.agreed':'You agreed to the <privacy>privacy policy</privacy> and <terms>terms</terms> on {date}.',
  'shell.consent.continue':'Continue',
  'shell.consent.health':'I consent to Peakfade storing and processing the health data I enter, such as doses, weight, side effects and check-ins, as described in the privacy policy. I can withdraw at any time by deleting my data or my account.',
  'shell.consent.intro':'Your health data is yours. Please read and agree before using Peakfade.',
  'shell.consent.privacyPolicy':'Privacy policy',
  'shell.consent.reviewTitle':'Please review and agree',
  'shell.consent.signOut':'Sign out',
  'shell.consent.startTitle':'Before you start',
  'shell.consent.terms':"I'm 18 or older and accept the terms of use.",
  'shell.footer.privacy':'Privacy',
  'shell.footer.support':'Support',
  'shell.footer.terms':'Terms',
});
// t and th as the translator writes them (translate.js, which the Worker does not reach): th keeps the text's
// apostrophes, takes each <tag> from the code with its escaped text inside, and escapes the values.
const fill=(text,values,value)=>text.replace(/\{([a-z][A-Za-z]*)\}/g,(all,name)=>Object.hasOwn(values,name)?value(values[name]):all);
const textHTML=text=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const tagged=(html,tags)=>html.replace(/&lt;([a-z][A-Za-z]*)&gt;([\s\S]*?)&lt;\/\1&gt;/g,(all,tag,inner)=>Object.hasOwn(tags,tag)?tags[tag](inner):inner);
const ENGLISH=Object.freeze({locale:'en-GB',t:(key,values={})=>fill(CONSENT_WORDS[key],values,value=>String(value??'')),th:(key,tags={},values={})=>fill(tagged(textHTML(CONSENT_WORDS[key]),tags),values,e)});
const words=i18n=>i18n??ENGLISH;
export const CONSENT_TEXT=Object.freeze({
  terms:CONSENT_WORDS['shell.consent.terms'],
  health:CONSENT_WORDS['shell.consent.health'],
});
const link=url=>html=>`<a href="${url}" target="_blank" rel="noreferrer">${html}</a>`;
export const policyLinks=i18n=>{const {th}=words(i18n);return `${link(PRIVACY_URL)(th('shell.footer.privacy'))} · ${link(TERMS_URL)(th('shell.footer.terms'))}`;};
export function consentCurrent(record,versions=CONSENT_VERSIONS) {
  return !!record&&record.policy_version===versions.policy_version&&record.terms_version===versions.terms_version;
}
export function consentLine(record,i18n) {
  if(!record)return `<p class="fine">${policyLinks(i18n)}</p>`;
  const say=words(i18n),date=dateFormat({day:'numeric',month:'long',year:'numeric',timeZone:'UTC'},say.locale).format(new Date(record.accepted_at));
  return `<p class="fine">${say.th('shell.consent.agreed',{privacy:link(PRIVACY_URL),terms:link(TERMS_URL)},{date})}</p>`;
}
export function renderConsent({consent=null,error='',i18n}={}) {
  const {t,th}=words(i18n);
  return `<main class="login-page consent-page" data-consent-screen><div class="brand">${BRAND.logo}<span>${BRAND.name}</span></div><section class="login-card"><h1>${th(consent?'shell.consent.reviewTitle':'shell.consent.startTitle')}</h1><p>${th('shell.consent.intro')}</p><form id="consent-form"><label class="consent-choice"><input type="checkbox" name="terms" required><span>${e(t('shell.consent.terms'))} ${link(TERMS_URL)(th('shell.footer.terms'))}</span></label><label class="consent-choice"><input type="checkbox" name="health" required><span>${e(t('shell.consent.health'))} ${link(PRIVACY_URL)(th('shell.consent.privacyPolicy'))}</span></label><p class="form-error" role="alert" data-consent-error>${e(error)}</p><button class="primary full" type="submit" disabled>${th('shell.consent.continue')}</button></form><button class="login-back" type="button" data-consent-sign-out>${th('shell.consent.signOut')}</button><p class="fine"><a href="mailto:support@peakfade.com">${th('shell.footer.support')}</a> · <button class="text-action" type="button" data-consent-delete>${th('logbook.delete.account')}</button></p></section></main>`;
}
// i18n-4-2: a refusal of the consent API is said by its code through errorText (the app's session.js errorText, which
// this module, bundled by the Worker, cannot import); without one it is the server's English.
// i18n-4-3: language names the language the screen is shown in (the translator's), which the consent record keeps.
export function bindConsent(root,{versions,api,accepted,signOut,deleteAccount,errorText=reason=>reason.message,language}) {
  const form=root.querySelector('#consent-form'),button=form.querySelector('[type="submit"]'),error=form.querySelector('[data-consent-error]');
  let busy=false;
  const ready=()=>form.elements.terms.checked&&form.elements.health.checked;
  const update=()=>{button.disabled=busy||!ready();};
  form.addEventListener('change',update);
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy||!ready())return;
    busy=true;update();error.textContent='';
    try{await api('consent','POST',{...versions,terms_accepted:true,health_consent:true,...(typeof language==='string'?{language}:{})});accepted();}
    catch(reason){error.textContent=errorText(reason);}
    finally{busy=false;update();}
  });
  root.querySelector('[data-consent-sign-out]').addEventListener('click',signOut);
  root.querySelector('[data-consent-delete]').addEventListener('click',deleteAccount);
}
