import { localInput } from './time.js';
import { MEDICATIONS, COMBINATIONS } from './catalog.js';
import { addDays, validDate, wallInstant, validatePlan, localDate, carryOverrides } from './planner.js';

// 438a: Log dose never plans. A dose may be logged up to one hour after now
// (about to take it, small clock differences); a later time is refused with
// FUTURE_LOG_ERROR. The app and the server's log paths share this one rule.
// Only the API and MCP plan action passes plan: true, for a time after now.
export const LOG_AHEAD_MS=60*60*1000;
export const FUTURE_LOG_ERROR="That's in the future. Log a dose once you've taken it. To plan one, use Plan.";
export const logLimit=now=>now+LOG_AHEAD_MS;
export const tooFarAhead=(at,now)=>at>logLimit(now);
// edit-dose-1 (451a): Edit dose changes a dose that is already in the log; it is not
// logging, so the hour above does not apply. The latest time is the later of now and
// the dose's own saved time: a dose logged ahead always saves unchanged, and an older
// dose stays limited to now. No clock allowance, as Edit dose had none. The app and
// the server's dose update (PUT /api/jabs/:id, also used by the API and MCP) share it.
export const EDIT_TIME_ERROR="Use a time no later than now.";
export const editLimit=(saved,now)=>Number.isFinite(saved)?Math.max(saved,now):now;
export const tooLateForEdit=(at,saved,now)=>at>editLimit(saved,now);
// dose-medicine-1: two entries of the medicine list are the same medicine under another name when they have the same active
// ingredients and the same form, the catalog's route: Ozempic, Wegovy and Semaglutide. substance_id alone does not say so.
// CagriSema and Glemway store semaglutide, the first of their two (COMBINATIONS). And the catalog has semaglutide three
// times, because the level estimate needs to know how much is absorbed: injected, and from two kinds of tablet. Both
// tablets are semaglutide by mouth, so Rybelsus 3/7/14 mg and Rybelsus 1.5/4/9 mg are the same medicine here. A custom
// medicine is only itself. The matching rule (due.js) is narrower: it compares the entries themselves.
const INGREDIENT={'semaglutide-oral':'semaglutide','semaglutide-oral-3-7-14':'semaglutide'};
const medicineKey=id=>{
  const entry=MEDICATIONS.find(m=>m.id===id);if(!entry)return null;
  const substances=COMBINATIONS.find(c=>c.entries.includes(id))?.components??[entry.substance_id];
  return [entry.route,...substances.map(s=>INGREDIENT[s]??s)].join('+');
};
export const sameMedicine=(a,b)=>a===b||medicineKey(a)!==null&&medicineKey(a)===medicineKey(b);
// link-details-1: the planned medicine's name beside a linked dose that has another one (own), and null when it is the same
// medicine. Edit dose (jab-controller.js) and a coach's dose details (coach-view.js) share this. choices: the medicine list.
export const otherPlannedMedicine=(choices,planned,own)=>own&&!sameMedicine(own,planned)?choices.find(m=>m.id===planned)?.name??null:null;
// Whether an edit takes the dose's planned-dose link away: the new medicine (to) is neither the one the dose had (from)
// nor the planned dose's (planned). So a dose that was logged for a planned dose of another medicine keeps its link until
// it becomes a third one. Edit dose (jab-controller.js) and the server's dose update (dose-medicine.js) share this.
export const unlinksPlanned=({from,to,planned})=>!sameMedicine(from,to)&&!sameMedicine(planned,to);
// 128f: where a replacement plan starts on its date, the same in the app (planner-ui.js planCarry) and the server
// (planner-api.js replacementStart): the date's first existing minute. That is its midnight (the earlier one if it
// occurs twice), or, where the clocks skip midnight (daylight saving at 00:00, as in America/Santiago or
// America/Havana), the first minute after the gap, such as 01:00. It never refuses a date.
export function firstMinute(date,timezone){
  const midnight=wallInstant(date,'00:00',timezone,'earlier');
  if(midnight!=null)return midnight;
  // The first instant whose local date is this date (or the next one, if the whole date is skipped), by halving.
  let low=Date.parse(date+'T00:00:00Z')-36*3600000,high=low+72*3600000;
  while(high-low>1){const mid=Math.floor((low+high)/2);if(localDate(mid,timezone)<date)low=mid;else high=mid;}
  return high;
}
// i18n-4-2: jabTiming's refusals by key and code, in the translator passed as option i18n (its t). The server passes
// none and says this English copy, which test/i18n.test.mjs holds equal to the catalog. FUTURE_LOG_ERROR and
// EDIT_TIME_ERROR stay the server's English: the app shows both by their codes (jab-controller.js).
export const DOSE_TEXT=Object.freeze({
  'errors.dose.instant':'Enter a valid date and time.',
  'errors.dose.plannedAfterNow':'A planned dose needs a time after now.',
  'errors.dose.repeat':'Repeat must be 1 to 90 days.',
  'errors.dose.repeatStart':'The repeat start date is outside 1900 to 2199.',
});
const doseRefusal=(i18n,key,code)=>Object.assign(new RangeError(i18n?i18n.t(key):DOSE_TEXT[key]),{code});
export function jabTiming(jab,repeatDays,settings,now,{plan=false,i18n}={}) {
  const raw=jab.occurred_at,at=Date.parse(raw);
  if(typeof raw!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(raw)||!Number.isFinite(at)||!validDate(raw.slice(0,10))||new Date(at).toISOString().slice(0,19)!==raw.slice(0,19))throw doseRefusal(i18n,'errors.dose.instant','dose_instant');
  const repeat=repeatDays==null||repeatDays===''?null:repeatDays;
  if(repeat!==null&&(!Number.isInteger(repeat)||repeat<1||repeat>90))throw doseRefusal(i18n,'errors.dose.repeat','dose_repeat');
  if(plan&&at<=now)throw doseRefusal(i18n,'errors.dose.plannedAfterNow','dose_planned_after_now');
  if(!plan&&tooFarAhead(at,now))throw Object.assign(new RangeError(FUTURE_LOG_ERROR),{code:'future_log'});
  const planned=plan===true,input=localInput(at,{...settings,time_format:'24'});
  const startDate=planned?input.date:repeat?addDays(input.date,repeat):null;
  if(startDate&&!validDate(startDate))throw doseRefusal(i18n,'errors.dose.repeatStart','dose_repeat_start');
  const fold=wallInstant(input.date,input.time,settings.timezone,'earlier')===Math.floor(at/60000)*60000?'earlier':'later';
  return {planned,at,repeat,startDate,localTime:input.time,fold};
}
export function jabFlow(jab,repeatDays,settings,now,options={}) {
  const timing=jabTiming(jab,repeatDays,settings,now,options),{planned,repeat,startDate,localTime,fold}=timing;
  const plan=planned||repeat?validatePlan({medication_id:jab.medication_id,rule:repeat?'interval':'single',interval_days:repeat,
    start_date:startDate,dates:repeat?[]:[startDate],dose:jab.dose,local_time:localTime,timezone:settings.timezone,fold},options.i18n):null;
  return {...timing,plan};
}
// 391a item 3: Log dose with Repeat replaces a plan with the carry rule of Edit
// plan and Replace from date (carryOverrides). A planned first dose is the
// user's own new entry, so a move or skip on that date is not carried onto it;
// it is listed as removed with the others.
export function repeatCarry(old,flow,planId,overrides,cutoff) {
  const carry=carryOverrides(old,{...flow.plan,id:planId},overrides,cutoff);
  if(!flow.planned||!carry.carried.some(o=>o.original_date===flow.startDate))return carry;
  return {carried:carry.carried.filter(o=>o.original_date!==flow.startDate),
    removed:[...carry.removed,...carry.carried.filter(o=>o.original_date===flow.startDate)].sort((a,b)=>a.original_date.localeCompare(b.original_date))};
}
export const currentPlans=(plans,medication)=>plans.filter(p=>p.active&&!p.valid_until_at&&(p.medication_id??p.brand_id??p.custom_id??p.substance_id)===medication);
// repeat-zone-1: a repeat that replaces a plan (old) keeps that plan's zone, not the account's: with these settings
// jabTiming and jabFlow read the dose's moment on that plan's clock. The app and the server share this. Replacing a plan
// from a date is defined on its own clock too, so timing.startDate is also the date the old plan is replaced from.
export const repeatSettings=(settings,old)=>old?{...settings,timezone:old.timezone}:settings;
