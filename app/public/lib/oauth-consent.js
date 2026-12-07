import { escapeHTML as e } from './chart.js';
import { zoneOptionLabel } from './entry-time.js';
import { garminConsentFieldset,garminLeaves } from './garmin-ui.js';
// i18n-3-9: the AI connection approval page (settings.approval.*) and the texts it shares with Settings > Keys and
// AI connections (settings.keys.*). The Worker draws this page and reaches no catalog, so its words come from the
// model's translator (i18n) and without one from this English copy, which test/i18n.test.mjs holds equal to the
// catalog. As they are: the brand and the document's language mark.
// i18n-4-2: the error page's message by its code (the model's error_code; error keeps the server's English for any
// other), and the person's own data by its context (self), not by the server's label. Coaching clients' names are data.
// i18n-4-1: the Garmin data-sharing consent (garminConsentFieldset, garminLeaves; 79a) follows the same translator,
// with garmin-ui.js's English copy without one; it names an app on this device by its label.
export const APPROVAL_TEXT=Object.freeze({
  'settings.approval.allow':'Allow connection',
  'settings.approval.back':'Back to Peakfade',
  'settings.approval.delete':'Remove individual items.',
  'settings.approval.deny':'Deny',
  'settings.approval.documentTitle':'AI connection · Peakfade',
  'settings.approval.error.consent':'Open Peakfade and agree to the current terms and health data consent before connecting an AI service. No access was granted.',
  'settings.approval.error.unavailable':'The request is invalid, expired or unavailable. No access was granted.',
  'settings.approval.expiry':'Connection expiry (optional)',
  'settings.approval.expiryHelp':'Works through the chosen day, until the next midnight in {zone}. Leave blank for no chosen connection expiry. You will reconnect after at most 365 days; unused refresh access ends after 90 days.',
  'settings.approval.failedNext':'Return to the app you came from and start connecting again.',
  'settings.approval.failedTitle':'Connection could not continue',
  'settings.approval.later':'You can reduce permissions or remove the connection in Settings. To allow more later, reconnect from the AI service.',
  'settings.approval.notRequested':'Not requested.',
  'settings.approval.notVerified':"Peakfade hasn't verified this app.",
  'settings.approval.onlyYou':'Only continue if you started this connection yourself.',
  'settings.approval.peopleHelp':'Your data, plus any coaching client who has allowed API/AI access for you as their coach. New clients are never added to a connection automatically.',
  'settings.approval.permissions':'Choose permissions',
  'settings.approval.read':'Read your records and exports.',
  'settings.approval.readOnly':'Read only is recommended for context. Each permission is independent. Account, coach and connection management are never included.',
  'settings.approval.returnTo':'Return to: {address}',
  'settings.approval.review':'Review what this service can access before you allow it.',
  'settings.approval.service':'Service: {host}',
  'settings.approval.signedIn':'Signed in as {email}',
  'settings.approval.title':'Connect an AI service',
  'settings.approval.unticked':'If Read is unticked, no health-record reading is enabled. The provider may already hold values it sends and receives save receipts.',
  'settings.approval.whoseData':'Whose data this connection can reach',
  'settings.approval.write':'Add or change records, plans and ordinary settings.',
  'settings.keys.dataLeaves':'Connecting an AI service lets it receive the Peakfade records you allow it to read, including medication, dose, check-in, side-effect and wellness data. Peakfade stores your data in the EU. The AI provider may process or store the copies elsewhere under its own terms. Write access lets it add or change records; Delete lets it remove individual items. Removing this connection stops future access. It does not remove copies already held by the AI service.',
  'settings.keys.deviceApp':'An app on this device',
  'settings.keys.deviceAppName':'an app on this device',
  'settings.keys.leaves':'What leaves Peakfade',
  'settings.keys.right.delete':'Delete',
  'settings.keys.right.read':'Read',
  'settings.keys.right.write':'Write',
  'settings.keys.unverified':'Unverified',
  'settings.keys.whoseDataLeaves':'Only the data chosen under Whose data is included: yours, and that of coaching clients who have allowed API/AI access for you as their coach. Their existing sharing permissions still apply.',
  'settings.keys.yourData':'Your data',
});
// i18n-4-3: the page in another language than English, which the Worker draws in the account's saved language, else the
// browser's (server/oauth-consent.js, language.js pageTranslator): {lang:{locale,texts}}, the texts by catalog key (this
// page's, with the footer's Privacy and Terms and the Garmin sharing consent's). The page has no script, so the Worker holds
// them; it reaches no catalog. English is this module's own copy. Spanish joins here (rounds 5 and 6).
export const APPROVAL_LANGUAGES=Object.freeze({});
// The page model with its translator (language.js pageTranslator), or as it is for English.
export const inLanguage=(model,words)=>words?{...model,i18n:words}:model;
const ERROR_KEYS=Object.freeze({oauth_consent_required:'settings.approval.error.consent',oauth_request_unavailable:'settings.approval.error.unavailable'});
// t and th as the translator writes them: th keeps the text's apostrophes and escapes the values.
const fill=(text,values,value)=>text.replace(/\{([a-z][A-Za-z]*)\}/g,(all,name)=>Object.hasOwn(values,name)?value(values[name]):all);
const textHTML=text=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ENGLISH=Object.freeze({t:(key,values={})=>fill(APPROVAL_TEXT[key],values,value=>String(value??'')),th:(key,tags={},values={})=>fill(textHTML(APPROVAL_TEXT[key]),values,e)});
const words=i18n=>i18n??ENGLISH;
export const DATA_LEAVES=APPROVAL_TEXT['settings.keys.dataLeaves'];
// The "Whose data" wording of key rows, shared by the consent screen and Settings' What leaves Peakfade.
export const WHOSE_DATA_LEAVES=APPROVAL_TEXT['settings.keys.whoseDataLeaves'];
// The stored label of an app that returns to this device. It is the only label that is
// not a name or a web address, so it takes a capital where it starts a line or sentence.
export const DEVICE_APP='an app on this device';
export const appTitle=(label,i18n)=>label===DEVICE_APP?words(i18n).t('settings.keys.deviceApp'):label;
// The same stored label inside a sentence ("Remove an app on this device").
export const appName=(label,i18n)=>label===DEVICE_APP?words(i18n).t('settings.keys.deviceAppName'):label;
// For the Garmin consent's sentences, which name an app by its label: in English a sentence or line that starts with it
// takes a capital (i18n-4-1: the Spanish rounds need their own rule).
export const appSentences=html=>html.replaceAll('. '+DEVICE_APP,'. '+appTitle(DEVICE_APP)).replaceAll('>'+DEVICE_APP,'>'+appTitle(DEVICE_APP));
export const unverifiedTag=i18n=>` <span class="pill">${words(i18n).th('settings.keys.unverified')}</span>`;
export const UNVERIFIED_TAG=unverifiedTag();
const CHOICES=[['read','settings.keys.right.read','settings.approval.read'],['write','settings.keys.right.write','settings.approval.write'],['delete','settings.keys.right.delete','settings.approval.delete']];
export function renderConsent({client_label,client_host,redirect_host,unverified=false,device=false,scopes=[],people=[{context:'self',label:'Your data'}],selected=['self'],request_id='',csrf='',timezone='UTC',email='',error=null,error_code=null,now=Date.now(),garmin=false,i18n}={}){
  const {th}=words(i18n);
  if(error)return `<main class="oauth-consent"><p class="brand">Peakfade</p><h1>${th('settings.approval.failedTitle')}</h1><p role="alert">${Object.hasOwn(ERROR_KEYS,error_code??'')?th(ERROR_KEYS[error_code]):e(error)}</p><p>${th('settings.approval.failedNext')}</p><a href="/">${th('settings.approval.back')}</a></main>`;
  // An unverified app is named only by where it returns: its full web address, or this device.
  const name=unverified?(device?DEVICE_APP:redirect_host):client_label,returnTo=th('settings.approval.returnTo',{},{address:redirect_host});
  const client=unverified?`<h2>${e(appTitle(name,i18n))}${unverifiedTag(i18n)}</h2><p>${returnTo}</p></section><p class="notice"><strong>${th('settings.approval.notVerified')}</strong> ${th('settings.approval.onlyYou')}</p>`:`<h2>${e(client_label)}</h2><p>${th('settings.approval.service',{},{host:client_host})}<br>${returnTo}</p></section>`;
  return `<main class="oauth-consent"><p class="brand">Peakfade</p><h1>${th('settings.approval.title')}</h1><p>${th('settings.approval.review')}</p><section class="oauth-client">${client}
  <form method="post" action="/connect/authorize"><input type="hidden" name="request_id" value="${e(request_id)}"><input type="hidden" name="csrf" value="${e(csrf)}">
  <fieldset><legend>${th('settings.approval.whoseData')}</legend>${people.map(p=>`<label class="oauth-check"><input type="checkbox" name="people" value="${e(p.context)}"${selected.includes(p.context)?' checked':''}> <span>${p.context==='self'?th('settings.keys.yourData'):e(p.label)}</span></label>`).join('')}</fieldset><p class="fine">${th('settings.approval.peopleHelp')}</p>
  <fieldset><legend>${th('settings.approval.permissions')}</legend>${CHOICES.map(([bit,right,detail])=>`<label class="oauth-check"><input type="checkbox" name="can_${bit}" value="1"${bit==='read'&&scopes.includes('peakfade:read')?' checked':''}${scopes.includes('peakfade:'+bit)?'':' disabled'}><span><strong>${th(right)}</strong> ${th(detail)}${scopes.includes('peakfade:'+bit)?'':` ${th('settings.approval.notRequested')}`}</span></label>`).join('')}</fieldset>
  ${garmin?appSentences(garminConsentFieldset(appName(name,i18n),i18n)):''}<p class="fine">${th('settings.approval.readOnly')}</p>
  <section class="notice"><h2>${th('settings.keys.leaves')}</h2><p>${th('settings.keys.dataLeaves')}</p>${people.some(p=>p.context!=='self')?`<p>${th('settings.keys.whoseDataLeaves')}</p>`:''}${garmin?garminLeaves(i18n):''}<p>${th('settings.approval.unticked')}</p></section>
  <label class="oauth-expiry">${th('settings.approval.expiry')}<input type="date" name="expiry_date"></label><p class="fine">${th('settings.approval.expiryHelp',{},{zone:zoneOptionLabel(timezone,now)})}</p>
  <p>${th('settings.approval.later')}</p><div class="button-row"><button name="decision" value="deny" formnovalidate>${th('settings.approval.deny')}</button><button class="primary" name="decision" value="allow">${th('settings.approval.allow')}</button></div></form><p class="fine">${th('settings.approval.signedIn',{},{email})}</p></main>`;
}
export function consentDocument(model){return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${words(model?.i18n).th('settings.approval.documentTitle')}</title><link rel="stylesheet" href="/styles.css"></head><body>${renderConsent(model)}</body></html>`;}
