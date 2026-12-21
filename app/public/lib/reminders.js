import { formatClock } from './time.js';
import { fillText, textsFor } from './language.js';
// i18n-4-3: what a reminder says, by the account's saved language (language.js LANGUAGES; English for none). The server
// sends these (push and the reminder email), Settings' preview shows them, and sw.js keeps the push fallback (a test
// holds it equal). The Worker bundles this module and reaches no catalog. Spanish joins here (rounds 5 and 6).
export const REMINDER_WORDS = Object.freeze({en:Object.freeze({locale:'en-GB',
  texts:Object.freeze(['Something you planned is due','Reminder from Peakfade','Time to check Peakfade']),
  coach:'A coach changed your plan',supply:"You've started your last one",
  dose:'{medicine} {dose} {unit} at {time}. Did you take it?',supplyItem:"You've started your last one: {item}",
  fallback:'Reminder from Peakfade',subject:'Peakfade reminder',open:'Open Peakfade'})});
// texts lets a test supply another language through the same choice.
export const reminderWords = (language, texts = REMINDER_WORDS) => textsFor(texts, language);
// The English texts by index: the stored choice (text_index), and MCP's reminder_text.
export const REMINDER_TEXTS = REMINDER_WORDS.en.texts;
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
export function neutralReminder(kind,prefs,language,texts=REMINDER_WORDS) {
  const words=reminderWords(language,texts);
  if(kind==='coach')return words.coach;
  if(kind==='supply')return words.supply;
  return words.texts[prefs.text_index]??words.texts[0];
}
// Some catalog names list every strength ("Rybelsus 1.5/4/9 mg",
// "Oral semaglutide (3/7/14 mg tablets)"). A push already states the dose,
// so it names the medicine without that list.
const STRENGTH_LIST=/\s*(?:\(\s*\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)+\s*mg\b[^)]*\)|\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)+\s*mg)\s*$/;
export const pushName=name=>{const full=String(name??''),short=full.replace(STRENGTH_LIST,'').trim();return short||full;};
// The one push text format: server pushMessage sends it and the Settings
// preview shows it, so the two cannot drift apart.
// language: the account's saved language (the server's join, or the app's bootstrap); English for none.
// parts (dose-text-1, Glemway/CagriSema step 4): how many substances the medicine has. A combination's detailed push
// states the dose as its pen does, on one line: "Glemway 1.7 mg/1.7 mg at 09:00". Neutral texts never change.
export function pushBody(job,prefs,{medicine='',dose_unit='mg',item='',time_format='24',timezone='UTC',language=null,texts=REMINDER_WORDS,parts=1}={}) {
  const words=reminderWords(language,texts);
  let body=neutralReminder(job.kind,prefs,language,texts);
  if(prefs.full_details){
    const unit=dose_unit==='IU'?'IU':'mg',dose=parts>1?Array(parts).fill(job.dose).join(` ${unit}/`):job.dose;
    if(['reminder','again'].includes(job.kind)&&medicine)body=fillText(words.dose,{medicine:pushName(medicine),dose,unit,time:formatClock(job.scheduled_at,{timezone,time_format,locale:words.locale})});
    if(job.kind==='supply'&&item)body=fillText(words.supplyItem,{item:pushName(item)});
  }
  return body;
}
