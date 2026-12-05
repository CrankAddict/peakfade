import { formatClock } from './time.js';
export const REMINDER_TEXTS = Object.freeze(['Something you planned is due','Reminder from Peakfade','Time to check Peakfade']);
export const REMINDER_DEFAULTS = Object.freeze({enabled:0,channel:'push',lead_minutes:0,again:0,text_index:0,full_details:0,coach_changes:0,supply_low:0});
export const REMINDER_FIELDS = Object.freeze(Object.keys(REMINDER_DEFAULTS));
// Settings names another push device by the family the server derives from its
// push service host (server/web-push.js pushServiceKind); an unknown code reads
// as another browser. Apple's service also serves iPad Home Screen apps.
export const PUSH_DEVICE_LABELS = Object.freeze({google:'Chrome or Android',mozilla:'Firefox',apple:'Safari, iPhone or iPad',microsoft:'Edge',other:'Another browser'});
export const pushDeviceLabel = kind => Object.hasOwn(PUSH_DEVICE_LABELS, kind) ? PUSH_DEVICE_LABELS[kind] : PUSH_DEVICE_LABELS.other;
export function reminderPreferences(value={}) {
  return Object.fromEntries(REMINDER_FIELDS.map(k=>[k,value[k]??REMINDER_DEFAULTS[k]]));
}
// i18n-4-2b: the server's check (reminders-api.js) refuses with these sentences and their codes, which the app says from
// its catalog (test/i18n-codes.test.mjs holds each one equal to the catalog's English). Only the server calls it.
export const REMINDER_REFUSALS=Object.freeze({reminder_fields:'Invalid reminder fields.',choose_on_off:'Choose on or off.',reminder_channel:'Choose Push, Email or both.',
  reminder_lead:'Choose the planned time, 15 minutes before or 1 hour before.',reminder_text:'Choose a reminder text.'});
const refuse=code=>Object.assign(new RangeError(REMINDER_REFUSALS[code]),{code});
export function validateReminders(value) {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!REMINDER_FIELDS.includes(k)))throw refuse('reminder_fields');
  const p=reminderPreferences(value);
  for(const key of ['enabled','again','full_details','coach_changes','supply_low'])if(![0,1].includes(p[key]))throw refuse('choose_on_off');
  if(!['push','email','both'].includes(p.channel))throw refuse('reminder_channel');
  if(![0,15,60].includes(p.lead_minutes))throw refuse('reminder_lead');
  if(!Number.isInteger(p.text_index)||p.text_index<0||p.text_index>=REMINDER_TEXTS.length)throw refuse('reminder_text');
  return p;
}
export function neutralReminder(kind,prefs) {
  if(kind==='coach')return 'A coach changed your plan';
  if(kind==='supply')return "You've started your last one";
  return REMINDER_TEXTS[prefs.text_index]??REMINDER_TEXTS[0];
}
// Some catalog names list every strength ("Rybelsus 1.5/4/9 mg",
// "Oral semaglutide (3/7/14 mg tablets)"). A push already states the dose,
// so it names the medicine without that list.
const STRENGTH_LIST=/\s*(?:\(\s*\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)+\s*mg\b[^)]*\)|\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)+\s*mg)\s*$/;
export const pushName=name=>{const full=String(name??''),short=full.replace(STRENGTH_LIST,'').trim();return short||full;};
// The one push text format: server pushMessage sends it and the Settings
// preview shows it, so the two cannot drift apart.
export function pushBody(job,prefs,{medicine='',dose_unit='mg',item='',time_format='24',timezone='UTC'}={}) {
  let body=neutralReminder(job.kind,prefs);
  if(prefs.full_details){
    if(['reminder','again'].includes(job.kind)&&medicine)body=`${pushName(medicine)} ${job.dose} ${dose_unit==='IU'?'IU':'mg'} at ${formatClock(job.scheduled_at,{timezone,time_format})}. Did you take it?`;
    if(job.kind==='supply'&&item)body=`You've started your last one: ${pushName(item)}`;
  }
  return body;
}
