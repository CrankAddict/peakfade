import { oralFixture,FIXTURE_NOW } from './fixtures.mjs';
import { coachFixture } from './coach-fixtures.mjs';
import { shell,settingsPage } from '../public/lib/render.js';
import { renderLogForm,renderVials } from '../public/lib/logs-ui.js';
import { renderCoachSettings,renderIncoming } from '../public/lib/coach-ui.js';
import { reminderEmail } from '../server/email.js';
import { REMINDER_DEFAULTS } from '../public/lib/reminders.js';
import { REMINDER_UNCONFIRMED } from '../public/lib/reminders-ui.js';
import { escapeHTML as e } from '../public/lib/chart.js';
// Settings states follow the approved mockups: off (01), on with push (02),
// no device on (03), Email only (04) and no push (05), plus iPhone and the email cap.
// Push devices 101a adds the list of other devices: with this device on, with
// this device off and several others, an unknown Remove outcome and a removal saved.
const kinds=['settings-off','settings-on','settings-unavailable','settings-cap','plan-switches','supply-pen','supply-pack','supply-other','email-reminder','email-again','email-coach','email-supply','accepted-pending','following','settings-device-not-on','settings-email','settings-no-push',
  'devices-on-one','devices-off-several','devices-unconfirmed','devices-removed'];
// Synthetic subscriptions as the server lists them: id, push service family and date added.
const DEVICE_LIST=Object.freeze([
  {id:'synthetic-apple',kind:'apple',created_at:Date.parse('2029-11-03T09:00:00Z')},
  {id:'this-device',kind:'google',created_at:Date.parse('2030-01-12T18:30:00Z')},
  {id:'synthetic-edge',kind:'microsoft',created_at:Date.parse('2030-02-20T08:15:00Z')},
  {id:'synthetic-firefox',kind:'mozilla',created_at:Date.parse('2030-03-03T07:45:00Z')},
  {id:'synthetic-other',kind:'other',created_at:Date.parse('2030-03-10T12:00:00Z')},
]);
const withDevices=(data,ids)=>{const list=DEVICE_LIST.filter(d=>ids.includes(d.id));data.reminders.devices=list.map(d=>d.id);data.reminders.device_list=list.map(d=>({...d}));};
export const REMINDER_VARIANTS=kinds.flatMap(kind=>[360,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`reminders-${kind}-${width}-${theme}`}))));
export function reminderFixture(kind='settings-off') {
  const data=oralFixture();data.auth_mode='own';data.account_email='alex@example.test';data.coaching=coachFixture();
  data.reminders={preferences:{...REMINDER_DEFAULTS},plans:data.plans.map(p=>({plan_id:p.id,enabled:1})),devices:[],email_capped:false,vapid_public_key:'synthetic-preview-public-key'};
  data.reminder_device={state:'off',message:'Push is off on this device.'};
  if(kind!=='settings-off'){
    Object.assign(data.reminders.preferences,{enabled:1,channel:'both',lead_minutes:15,again:1,coach_changes:1,supply_low:1});
    data.reminder_device={state:'on',message:'Push is on for this device.'};
  }
  if(kind==='settings-on'){Object.assign(data.reminders.preferences,{channel:'push',supply_low:0});data.reminders.devices=['this-device'];}
  if(kind==='settings-unavailable')data.reminder_device={state:'unavailable',reason:'home-screen',message:'On iPhone or iPad, add Peakfade to the Home Screen first, then open it there to enable push.'};
  if(kind==='settings-cap')data.reminders.email_capped=true;
  if(kind==='settings-device-not-on'){
    Object.assign(data.reminders.preferences,{channel:'push',lead_minutes:0,again:0,full_details:1,coach_changes:0,supply_low:0});
    data.reminder_device={state:'off',message:'Push is off on this device.'};if(data.reminders.plans[1])data.reminders.plans[1].enabled=0;
  }
  if(kind==='settings-email'){Object.assign(data.reminders.preferences,{channel:'email',lead_minutes:60});data.reminders.email_capped=true;data.reminder_device={state:'off',message:'Push is off on this device.'};}
  if(kind==='settings-no-push'){
    Object.assign(data.reminders.preferences,{lead_minutes:0,again:0,coach_changes:0});
    data.reminder_device={state:'denied',message:'Push is blocked in this browser. Change the notification permission in your browser settings to enable it.'};
  }
  if(kind==='plan-switches'&&data.reminders.plans[0])data.reminders.plans[0].enabled=0;
  if(['devices-on-one','devices-unconfirmed'].includes(kind)){
    Object.assign(data.reminders.preferences,{channel:'push',supply_low:0});data.reminder_device={state:'on',message:'Push is on for this device.',id:'this-device'};
    withDevices(data,kind==='devices-on-one'?['this-device','synthetic-firefox']:['synthetic-apple','this-device','synthetic-firefox']);
  }
  if(['devices-off-several','devices-removed'].includes(kind)){
    Object.assign(data.reminders.preferences,{channel:'push',lead_minutes:0,again:0,coach_changes:0,supply_low:0});data.reminder_device={state:'off',message:'Push is off on this device.'};
    withDevices(data,kind==='devices-removed'?['synthetic-firefox']:['synthetic-apple','synthetic-edge','synthetic-firefox','synthetic-other']);
  }
  if(kind==='accepted-pending'){data.coaching.accepted=data.coaching.following[0];data.coaching.incomingFeedback=true;data.coaching.notice='Invitation accepted.';}
  return data;
}
export function renderReminderPreview(v) {
  const data=reminderFixture(v.kind),opts={now:FIXTURE_NOW};
  if(v.kind.startsWith('email-')){
    const mail=reminderEmail('alex@example.test',v.kind.slice(6),data.reminders.preferences,'https://app.peakfade.com/');
    return `<main class="panel"><h1>${e(mail.subject)}</h1><p class="fine">From: ${e(mail.sender)}<br>To: alex@example.test</p>${mail.html_body}</main>`;
  }
  if(v.kind.startsWith('supply-'))return `<div class="preview-scene">${shell(renderVials(data,opts),'vials')}<div class="static-overlay">${renderLogForm('vial',data,{...opts,staticOpen:true,supplyType:{'supply-pen':'Pen','supply-pack':'Pack','supply-other':'Other'}[v.kind]})}</div></div>`;
  if(v.kind==='accepted-pending')return shell(renderIncoming(data.coaching,data.settings),'settings');
  if(v.kind==='following')return shell('<header class="page-heading"><h1>Settings</h1></header>'+renderCoachSettings(data.coaching,data.settings),'settings');
  const page=settingsPage(data,{...opts,tab:'reminders'});
  // Static review states of Remove: the unknown-outcome text next to the first
  // row's button, and the Saved line after a removal (one other device left).
  if(v.kind==='devices-unconfirmed')return page.replace('<p class="form-error" role="alert"></p></li>',`<p class="form-error" role="alert">${e(REMINDER_UNCONFIRMED)}</p></li>`);
  if(v.kind==='devices-removed')return page.replace('data-reminder-saved="devices"></p>','data-reminder-saved="devices">Saved</p>');
  return page;
}
