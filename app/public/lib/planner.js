import { DAY } from './engine.js';
import { localParts, parseLocal } from './time.js';
// A planned dose carries its plan's stored substance (a combination's anchor); composition.js expands it.
import { storedSubstance } from './composition.js';

export const UPCOMING_DAYS = 730;
export const PROJECTION_DAYS = 3660;
export function localDate(at, timezone) {
  const p = localParts(at, timezone);
  return `${p.year}-${p.month}-${p.day}`;
}
export function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '1900-01-01' && value <= '2199-12-31' &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
export const addDays = (date, count) => new Date(Date.parse(date) + count * DAY).toISOString().slice(0, 10);
export const dateDistance = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
// i18n-4-2: validatePlan's refusals by key and code, in the translator passed as i18n (its t). The server and the
// website pass none and say this English copy, which test/i18n.test.mjs holds equal to the catalog.
// i18n-4-2b (95b): the time zone refusal is the one time zone sentence the server also says.
export const PLAN_TEXT = Object.freeze({
  'errors.plan.count': 'Count must be 1 to 10000.',
  'errors.plan.dates': 'Use valid dates from 1900 to 2199, with end on or after start.',
  'errors.plan.dose': 'Enter a positive dose.',
  'errors.plan.fields': 'Unknown plan fields.',
  'errors.plan.fold': 'Choose first or second repeated time.',
  'errors.plan.interval': 'Interval must be 1 to 90 days.',
  'errors.plan.intervalMissing': 'Enter an interval.',
  'errors.plan.medication': 'Choose a medicine.',
  'errors.plan.rule': 'Choose a recurrence.',
  'errors.plan.singleDate': 'Choose at least one date.',
  'errors.plan.singleDates': 'Use up to 366 distinct dates within the plan.',
  'errors.plan.steps': 'Use up to 100 dated steps with positive doses.',
  'errors.plan.time': 'Use a valid local time.',
  'errors.check.timezone': 'Choose a valid time zone.',
  'errors.plan.weekday': 'Choose at least one weekday.',
  'errors.plan.weekdays': 'Use distinct weekdays.',
  'errors.plan.window': 'Plan window must be at most 3660 days.',
});
const planRefusal = (i18n, key, code) => Object.assign(new RangeError(i18n ? i18n.t(key) : PLAN_TEXT[key]), { code });
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1e6;
export function validatePlan(input, i18n) {
  const requireValue = (condition, key, code) => { if (!condition) throw planRefusal(i18n, key, code); };
  const allowed = ['medication_id','dose_unit','rule','interval_days','local_time','timezone','start_date','end_date','max_count','dose','weekdays','dates','steps','fold'];
  requireValue(input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).every(k => allowed.includes(k)), 'errors.plan.fields', 'plan_fields');
  requireValue(typeof input.medication_id === 'string' && input.medication_id.length > 0 && input.medication_id.length <= 100, 'errors.plan.medication', 'plan_medication');
  requireValue(['interval','weekdays','single'].includes(input.rule), 'errors.plan.rule', 'plan_rule');
  requireValue(validDate(input.start_date) && (input.end_date == null || input.end_date === '' || validDate(input.end_date) && input.end_date >= input.start_date), 'errors.plan.dates', 'plan_dates');
  requireValue(typeof input.local_time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.local_time), 'errors.plan.time', 'plan_time');
  requireValue(typeof input.timezone === 'string' && input.timezone.length <= 100 && !/^[+-]/.test(input.timezone), 'errors.check.timezone', 'plan_timezone');
  try { new Intl.DateTimeFormat('en', { timeZone: input.timezone }); } catch { throw planRefusal(i18n, 'errors.check.timezone', 'plan_timezone'); }
  requireValue(positive(input.dose), 'errors.plan.dose', 'plan_dose');
  requireValue(input.max_count == null || Number.isInteger(input.max_count) && input.max_count >= 1 && input.max_count <= 10000, 'errors.plan.count', 'plan_count');
  requireValue(input.interval_days == null || Number.isInteger(input.interval_days) && input.interval_days >= 1 && input.interval_days <= 90, 'errors.plan.interval', 'plan_interval');
  requireValue(input.rule !== 'interval' || input.interval_days != null, 'errors.plan.intervalMissing', 'plan_interval_missing');
  requireValue(['earlier','later'].includes(input.fold ?? 'earlier'), 'errors.plan.fold', 'plan_fold');
  const weekdays = input.weekdays ?? [], dates = input.dates ?? [], steps = input.steps ?? [];
  requireValue(Array.isArray(weekdays) && weekdays.length <= 7 && weekdays.every(d => Number.isInteger(d) && d >= 0 && d <= 6) && new Set(weekdays).size === weekdays.length, 'errors.plan.weekdays', 'plan_weekdays');
  requireValue(input.rule !== 'weekdays' || weekdays.length > 0, 'errors.plan.weekday', 'plan_weekday');
  requireValue(Array.isArray(dates) && dates.length <= 366 && dates.every(d => validDate(d) && d >= input.start_date && (!input.end_date || d <= input.end_date)) && new Set(dates).size === dates.length, 'errors.plan.singleDates', 'plan_single_dates');
  requireValue(input.rule !== 'single' || dates.length > 0, 'errors.plan.singleDate', 'plan_single_date');
  requireValue(Array.isArray(steps) && steps.length <= 100 && steps.every(s => s && Object.keys(s).every(k => ['from_date','dose'].includes(k)) && validDate(s.from_date) && s.from_date >= input.start_date && positive(s.dose)) && new Set(steps.map(s => s.from_date)).size === steps.length, 'errors.plan.steps', 'plan_steps');
  return { ...input, end_date: input.end_date || null, max_count: input.max_count ?? null, interval_days: input.rule === 'interval' ? input.interval_days : null,
    weekdays: input.rule === 'weekdays' ? [...weekdays].sort() : [], dates: input.rule === 'single' ? [...dates].sort() : [],
    steps: [...steps].sort((a,b) => a.from_date.localeCompare(b.from_date)), fold: input.fold ?? 'earlier' };
}

// Recurring gaps remain visible as clock-change exceptions. They are never
// silently shifted to another wall time or included as a projected dose.
const wallCache = new Map();
export function clearWallCache() { wallCache.clear(); }
export function wallInstant(date, time, timezone, fold = 'earlier') {
  const key = `${date}|${time}|${timezone}|${fold}`;
  if (wallCache.has(key)) return wallCache.get(key);
  try {
    const instant = Date.parse(parseLocal(date, time, { timezone, time_format: '24' }, fold));
    if (wallCache.size >= 10000) wallCache.clear();
    wallCache.set(key, instant); return instant;
  }
  catch (error) {
    if (error.code === 'clock_gap') return null;
    throw error;
  }
}
function ordinal(plan, date) {
  const n = dateDistance(plan.start_date, date);
  if (n < 0 || plan.end_date && date > plan.end_date) return null;
  if (plan.rule === 'single') { const i = plan.dates.indexOf(date); return i < 0 ? null : i + 1; }
  if (plan.rule === 'interval') return n % plan.interval_days === 0 ? n / plan.interval_days + 1 : null;
  const startDay = new Date(plan.start_date).getUTCDay(), weekday = new Date(date).getUTCDay();
  if (!plan.weekdays.includes(weekday)) return null;
  let count = Math.floor(n / 7) * plan.weekdays.length;
  for (let i = 0; i <= n % 7; i++) if (plan.weekdays.includes((startDay + i) % 7)) count++;
  return count;
}
// plan-next-doses-1 (391a item 2): a revision ended by an edit keeps a slot it
// owns, one whose original time is before its end, when that slot was moved to
// its end or later; it stays a planned (or later skipped) dose at its moved time
// with this revision's amount. A deleted or ended revision (active 0) keeps none.
export function movedPastEnd(plan, date, override) {
  if (!plan.active || !plan.valid_until_at || !override?.scheduled_at || override.logged_jab_id != null || !['planned','skipped'].includes(override.status)) return false;
  const original = wallInstant(date, plan.local_time, plan.timezone, plan.fold) ?? wallInstant(date, '12:00', plan.timezone);
  return original < Date.parse(plan.valid_until_at) && !(plan.valid_from_at && original < Date.parse(plan.valid_from_at));
}
export function occurrence(plan, date, overrides = []) {
  if (plan.fulfilled_dates?.includes(date)) return null;
  const index = ordinal(plan, date);
  if (index == null || plan.max_count != null && index > plan.max_count) return null;
  const original = wallInstant(date, plan.local_time, plan.timezone, plan.fold);
  // For gaps use the local day to apply revision cutoffs; the exception itself
  // has no instant until explicitly moved by the user.
  const override = overrides.find(o => o.plan_id === plan.id && o.original_date === date);
  const at = override?.scheduled_at ? Date.parse(override.scheduled_at) : original;
  const boundary = at ?? wallInstant(date, '12:00', plan.timezone);
  if (override?.status !== 'done' && (plan.valid_from_at && boundary < Date.parse(plan.valid_from_at) || plan.valid_until_at && boundary >= Date.parse(plan.valid_until_at) && !movedPastEnd(plan, date, override))) return null;
  const step = [...(plan.steps ?? [])].reverse().find(s => s.from_date <= date);
  return { id: `${plan.id}:${date}`, plan_id: plan.id, original_date: date, original_at: original,
    ...(plan.dose_unit?{dose_unit:plan.dose_unit}:{}),
    at, scheduled_at: at == null ? null : new Date(at).toISOString(), dose: step?.dose ?? plan.dose,
    medication_id: plan.medication_id ?? plan.brand_id ?? plan.custom_id ?? plan.substance_id,
    substance: storedSubstance(plan), timezone: plan.timezone, local_time: plan.local_time,
    status: override?.status ?? 'planned', moved: override?.scheduled_at != null, logged_jab_id: override?.logged_jab_id ?? null,
    clock_gap: at == null };
}
export function expandPlan(plan, start, end, overrides = [], i18n) {
  if (!(Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= PROJECTION_DAYS * DAY)) throw planRefusal(i18n, 'errors.plan.window', 'plan_window');
  const first = localDate(start, plan.timezone), last = localDate(end, plan.timezone), dates = new Set();
  for (let date = first > plan.start_date ? first : plan.start_date; date <= last && (!plan.end_date || date <= plan.end_date); date = addDays(date, 1)) dates.add(date);
  // Moved-in occurrences can originate outside the visible window.
  for (const o of overrides) if (o.plan_id === plan.id && o.scheduled_at && Date.parse(o.scheduled_at) >= start && Date.parse(o.scheduled_at) <= end) dates.add(o.original_date);
  return [...dates].map(date => occurrence(plan, date, overrides)).filter(o => o && (o.at == null ? o.original_date >= first && o.original_date <= last : o.at >= start && o.at <= end))
    .sort((a,b) => (a.at ?? Date.parse(a.original_date)) - (b.at ?? Date.parse(b.original_date)) || a.id.localeCompare(b.id));
}
export function occurrences(data, start, end) {
  return withLinkedHistory(data.plans ?? [],data.occurrence_overrides ?? []).flatMap(p => expandPlan(p, start, end, data.occurrence_overrides ?? [], data.i18n))
    .sort((a,b) => (a.at ?? Date.parse(a.original_date)) - (b.at ?? Date.parse(b.original_date)) || a.id.localeCompare(b.id));
}
// A taken slot remains taken after a future revision, including when it was
// logged early. The actual link stays on its original revision for history.
export function withLinkedHistory(plans, overrides) {
  const byId = new Map(plans.map(p => [p.id,p]));
  return plans.map(p => {
    const dates = new Set(), seen = new Set(); let parent = byId.get(p.replaces_id);
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      for (const o of overrides) if (o.plan_id === parent.id && o.status === 'done') dates.add(o.original_date);
      parent = byId.get(parent.replaces_id);
    }
    return { ...p, fulfilled_dates: [...dates] };
  });
}
// 390a: a real edit or Replace from date ends the old revision at the cutoff.
// A move or skip whose original slot is at or after the cutoff belongs to the
// new revision: it is copied there (same original date, status and moved time)
// when that date is still a slot of the new schedule, and is otherwise listed
// as removed. Earlier slots stay on the old revision, and so does a later slot
// moved to before the cutoff, which the old revision still shows; an earlier
// slot moved to the cutoff or later also stays and shows there (movedPastEnd). Logged and
// linked rows are never carried, and reset rows hold no move or skip.
export function carryOverrides(old, next, overrides, cutoff) {
  const slot = (plan, date) => occurrence({ ...plan, valid_from_at: null, valid_until_at: null }, date) != null;
  const carried = [], removed = [];
  for (const o of overrides ?? []) {
    if (o.plan_id !== old.id || o.status === 'done' || o.logged_jab_id != null || o.status !== 'skipped' && !o.scheduled_at) continue;
    if (!slot(old, o.original_date)) continue;
    const original = wallInstant(o.original_date, old.local_time, old.timezone, old.fold) ?? wallInstant(o.original_date, '12:00', old.timezone);
    if (original < cutoff) continue;
    if (slot({ ...next, fulfilled_dates: [] }, o.original_date)) carried.push(o);
    else if ((o.scheduled_at ? Date.parse(o.scheduled_at) : original) >= cutoff) removed.push(o);
  }
  const order = (a, b) => a.original_date.localeCompare(b.original_date);
  return { carried: carried.sort(order), removed: removed.sort(order) };
}
// Find a scheduled slot beyond the visible list without expanding years of empty calendar.
export function nextPlannedOccurrence(data, medication, from) {
  const overrides=data.occurrence_overrides??[];
  let next=null;
  function consider(slot) {
    if (slot?.status!=='planned' || slot.at==null || slot.at<from) return false;
    if (!next || slot.at<next.at || (slot.at===next.at && slot.id<next.id)) next=slot;
    return true;
  }
  for (const plan of withLinkedHistory(data.plans??[],overrides)) {
    if ((plan.medication_id??plan.brand_id??plan.custom_id??plan.substance_id)!==medication) continue;
    const changes=overrides.filter(o=>o.plan_id===plan.id);
    // An ended revision can still hold a dose moved past its end (movedPastEnd).
    if (plan.valid_until_at && Date.parse(plan.valid_until_at)<=from) {
      for (const change of changes) if (change.scheduled_at) consider(occurrence(plan,change.original_date,changes));
      continue;
    }
    if (plan.rule==='single') {
      for (const day of plan.dates) consider(occurrence(plan,day,changes));
      continue;
    }
    // A moved slot can originate outside the search dates, in either direction.
    for (const change of changes) if (change.scheduled_at) consider(occurrence(plan,change.original_date,changes));
    const first=localDate(Math.max(from,Date.parse(plan.valid_from_at)||from),plan.timezone);
    const last=[plan.end_date??'2199-12-31',plan.valid_until_at?localDate(Date.parse(plan.valid_until_at),plan.timezone):'2199-12-31'].sort()[0];
    for (let day=first>plan.start_date?first:plan.start_date;day<=last;day=addDays(day,1)) {
      const index=ordinal(plan,day);
      if (index==null) continue;
      if (plan.max_count!=null && index>plan.max_count) break;
      const slot=occurrence(plan,day,changes);
      if (!slot?.moved && consider(slot)) break;
    }
  }
  return next;
}

export function projectedJabs(data, now, end) {
  if (end < now) return [];
  return occurrences(data, now, Math.min(end, now + PROJECTION_DAYS * DAY)).filter(o => o.status === 'planned' && o.at != null && o.at >= now).map(o => ({ ...o, planned: true }));
}
export function occurrenceStatus(o, now) {
  if (o.status === 'done') return 'Logged';
  if (o.status === 'skipped') return 'Skipped';
  if (o.clock_gap) return 'Clock-change time unavailable';
  if (o.at < now) return 'Not logged';
  return o.moved ? 'Moved' : 'Planned';
}
