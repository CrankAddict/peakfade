import { escapeHTML as e } from './chart.js';
import { zoneOptionLabel } from './entry-time.js';
import { garminConsentFieldset,GARMIN_LEAVES } from './garmin-ui.js';
export const DATA_LEAVES='Connecting an AI service lets it receive the Peakfade records you allow it to read, including medication, dose, check-in, side-effect and wellness data. Peakfade stores your data in the EU. The AI provider may process or store the copies elsewhere under its own terms. Write access lets it add or change records; Delete lets it remove individual items. Removing this connection stops future access. It does not remove copies already held by the AI service.';
// The "Whose data" wording of key rows, shared by the consent screen and Settings' What leaves Peakfade.
export const WHOSE_DATA_LEAVES='Only the data chosen under Whose data is included: yours, and that of coaching clients who have allowed API/AI access for you as their coach. Their existing sharing permissions still apply.';
// The stored label of an app that returns to this device. It is the only label that is
// not a name or a web address, so it takes a capital where it starts a line or sentence.
export const DEVICE_APP='an app on this device';
export const appTitle=label=>label===DEVICE_APP?'An app on this device':label;
export const appSentences=html=>html.replaceAll('. '+DEVICE_APP,'. '+appTitle(DEVICE_APP)).replaceAll('>'+DEVICE_APP,'>'+appTitle(DEVICE_APP));
export const UNVERIFIED_TAG=' <span class="pill">Unverified</span>';
export function renderConsent({client_label,client_host,redirect_host,unverified=false,device=false,scopes=[],people=[{context:'self',label:'Your data'}],selected=['self'],request_id='',csrf='',timezone='UTC',email='',error=null,now=Date.now(),garmin=false}={}){
  if(error)return `<main class="oauth-consent"><p class="brand">Peakfade</p><h1>Connection could not continue</h1><p role="alert">${e(error)}</p><p>Return to the app you came from and start connecting again.</p><a href="/">Back to Peakfade</a></main>`;
  const choices=[['read','Read','Read your records and exports.'],['write','Write','Add or change records, plans and ordinary settings.'],['delete','Delete','Remove individual items.']];
  // An unverified app is named only by where it returns: its full web address, or this device.
  const name=unverified?(device?DEVICE_APP:redirect_host):client_label;
  const client=unverified?`<h2>${e(appTitle(name))}${UNVERIFIED_TAG}</h2><p>Return to: ${e(redirect_host)}</p></section><p class="notice"><strong>Peakfade hasn't verified this app.</strong> Only continue if you started this connection yourself.</p>`:`<h2>${e(client_label)}</h2><p>Service: ${e(client_host)}<br>Return to: ${e(redirect_host)}</p></section>`;
  return `<main class="oauth-consent"><p class="brand">Peakfade</p><h1>Connect an AI service</h1><p>Review what this service can access before you allow it.</p><section class="oauth-client">${client}
  <form method="post" action="/connect/authorize"><input type="hidden" name="request_id" value="${e(request_id)}"><input type="hidden" name="csrf" value="${e(csrf)}">
  <fieldset><legend>Whose data this connection can reach</legend>${people.map(p=>`<label class="oauth-check"><input type="checkbox" name="people" value="${e(p.context)}"${selected.includes(p.context)?' checked':''}> <span>${e(p.label)}</span></label>`).join('')}</fieldset><p class="fine">Your data, plus any coaching client who has allowed API/AI access for you as their coach. New clients are never added to a connection automatically.</p>
  <fieldset><legend>Choose permissions</legend>${choices.map(([bit,name,detail])=>`<label class="oauth-check"><input type="checkbox" name="can_${bit}" value="1"${bit==='read'&&scopes.includes('peakfade:read')?' checked':''}${scopes.includes('peakfade:'+bit)?'':' disabled'}><span><strong>${name}</strong> ${e(detail)}${scopes.includes('peakfade:'+bit)?'':' Not requested.'}</span></label>`).join('')}</fieldset>
  ${garmin?appSentences(garminConsentFieldset(name)):''}<p class="fine">Read only is recommended for context. Each permission is independent. Account, coach and connection management are never included.</p>
  <section class="notice"><h2>What leaves Peakfade</h2><p>${DATA_LEAVES}</p>${people.some(p=>p.context!=='self')?`<p>${WHOSE_DATA_LEAVES}</p>`:''}${garmin?GARMIN_LEAVES:''}<p>If Read is unticked, no health-record reading is enabled. The provider may already hold values it sends and receives save receipts.</p></section>
  <label class="oauth-expiry">Connection expiry (optional)<input type="date" name="expiry_date"></label><p class="fine">Works through the chosen day, until the next midnight in ${e(zoneOptionLabel(timezone,now))}. Leave blank for no chosen connection expiry. You will reconnect after at most 365 days; unused refresh access ends after 90 days.</p>
  <p>You can reduce permissions or remove the connection in Settings. To allow more later, reconnect from the AI service.</p><div class="button-row"><button name="decision" value="deny" formnovalidate>Deny</button><button class="primary" name="decision" value="allow">Allow connection</button></div></form><p class="fine">Signed in as ${e(email)}</p></main>`;
}
export function consentDocument(model){return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Peakfade · AI connection</title><link rel="stylesheet" href="/styles.css"></head><body>${renderConsent(model)}</body></html>`;}
