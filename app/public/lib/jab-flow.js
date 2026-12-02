import { localInput } from './time.js';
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
export function jabTiming(jab,repeatDays,settings,now,{plan=false}={}) {
  const raw=jab.occurred_at,at=Date.parse(raw);
  if(typeof raw!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(raw)||!Number.isFinite(at)||!validDate(raw.slice(0,10))||new Date(at).toISOString().slice(0,19)!==raw.slice(0,19))throw new RangeError('Enter a valid date and time.');
  const repeat=repeatDays==null||repeatDays===''?null:repeatDays;
  if(repeat!==null&&(!Number.isInteger(repeat)||repeat<1||repeat>90))throw new RangeError('Repeat must be 1 to 90 days.');
  if(plan&&at<=now)throw new RangeError('A planned dose needs a time after now.');
  if(!plan&&tooFarAhead(at,now))throw Object.assign(new RangeError(FUTURE_LOG_ERROR),{code:'future_log'});
  const planned=plan===true,input=localInput(at,{...settings,time_format:'24'});
  const startDate=planned?input.date:repeat?addDays(input.date,repeat):null;
  if(startDate&&!validDate(startDate))throw new RangeError('The repeat start date is outside 1900 to 2199.');
  const fold=wallInstant(input.date,input.time,settings.timezone,'earlier')===Math.floor(at/60000)*60000?'earlier':'later';
  return {planned,at,repeat,startDate,localTime:input.time,fold};
}
export function jabFlow(jab,repeatDays,settings,now,options={}) {
  const timing=jabTiming(jab,repeatDays,settings,now,options),{planned,repeat,startDate,localTime,fold}=timing;
  const plan=planned||repeat?validatePlan({medication_id:jab.medication_id,rule:repeat?'interval':'single',interval_days:repeat,
    start_date:startDate,dates:repeat?[]:[startDate],dose:jab.dose,local_time:localTime,timezone:settings.timezone,fold}):null;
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
export function repeatReplacementDate(timing,settings,old) {
  const first=timing.planned?timing.at:wallInstant(timing.startDate,timing.localTime,settings.timezone,timing.fold);
  // Replace-from-date is defined in the old plan's timezone. Convert the
  // first recurrence into that timezone so a settings change cannot clip it.
  return first==null?timing.startDate:localDate(first,old.timezone);
}
