// Every date, number and list the app shows is written by these. The locale is the viewer's (a
// translator's locale, or settings.locale); without one it is British English, as it always was.
export const LOCALE='en-GB';
export const listFormat=(options,locale=LOCALE)=>new Intl.ListFormat(locale,options);
export const dateFormat=(options,locale=LOCALE)=>new Intl.DateTimeFormat(locale,options);
export const numberFormat=(options,locale=LOCALE)=>new Intl.NumberFormat(locale,options);

// 8b: a 12-hour time has no leading zero ("7:30 am"), here as in formatClock; a 24-hour one keeps it ("07:30").
export function formatTime(at, settings, short = false) {
  const twelve = settings.time_format === '12';
  return dateFormat({ timeZone: settings.timezone,
    ...(short ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric', hour: twelve ? 'numeric' : '2-digit', minute: '2-digit', hourCycle: twelve ? 'h12' : 'h23' }),
  }, settings.locale).format(new Date(at));
}
export function localParts(at, zone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
  return Object.fromEntries(parts.filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
}
export function localInput(at, settings) {
  const p = localParts(at, settings.timezone), h = Number(p.hour);
  return { date: `${p.year}-${p.month}-${p.day}`, time: settings.time_format === '12' ? `${h % 12 || 12}:${p.minute} ${h < 12 ? 'AM' : 'PM'}` : `${p.hour}:${p.minute}` };
}
// i18n-4-2: parseLocal's refusals by key and code, in the translator passed as i18n (its t). The server and the
// website pass none and say this English copy, which test/i18n.test.mjs holds equal to the catalog.
export const TIME_TEXT = Object.freeze({
  'errors.check.clockGap': 'This local time does not exist because the clocks change. Choose another time.',
  'errors.check.clockRepeated': 'This time occurs twice. Choose first or second occurrence below.',
  'errors.check.date': 'Enter a valid date.',
  'errors.check.time12': 'Use a time like 8:30 AM.',
  'errors.check.time24': 'Use a 24-hour time like 08:30.',
});
const refusal = (i18n, key, code) => Object.assign(new Error(i18n ? i18n.t(key) : TIME_TEXT[key]), { code });
export function parseLocal(date, time, settings, fold = 'reject', i18n) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw refusal(i18n, 'errors.check.date', 'invalid_date');
  let hours, minutes;
  if (settings.time_format === '12') {
    const m = /^(0?[1-9]|1[012]):([0-5]\d)\s*(AM|PM)$/i.exec(time.trim());
    if (!m) throw refusal(i18n, 'errors.check.time12', 'time_12');
    hours = +m[1] % 12 + (m[3].toUpperCase() === 'PM' ? 12 : 0); minutes = +m[2];
  } else {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
    if (!m) throw refusal(i18n, 'errors.check.time24', 'time_24');
    hours = +m[1]; minutes = +m[2];
  }
  const target = `${date}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`;
  const naive = Date.parse(target + 'Z');
  if (!Number.isFinite(naive) || new Date(naive).toISOString().slice(0, 19) !== target) throw refusal(i18n, 'errors.check.date', 'invalid_date');
  const offsets = new Set();
  for (let h = -36; h <= 36; h += 6) {
    const at = naive + h * 3600000, p = localParts(at, settings.timezone);
    offsets.add(Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) - at);
  }
  const matches = [...offsets].map(o => naive - o).filter(at => {
    const p = localParts(at, settings.timezone);
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}` === target;
  }).sort((a, b) => a - b);
  // Code that acts on one of these reads its code, never its text.
  if (!matches.length) throw refusal(i18n, 'errors.check.clockGap', 'clock_gap');
  if (matches.length > 1 && fold === 'reject') throw refusal(i18n, 'errors.check.clockRepeated', 'clock_repeated');
  return new Date(fold === 'later' ? matches.at(-1) : matches[0]).toISOString();
}
export function duration(ms) {
  if (ms == null) return 'No doses yet';
  const hours = Math.max(0, Math.floor(ms / 3600000));
  const count = hours < 24 ? hours : Math.floor(hours / 24), unit = hours < 24 ? 'hour' : 'day';
  return `Last dose ${count} ${unit}${count === 1 ? '' : 's'} ago`;
}
export function formatDay(at, settings, now = Date.now(), weekday = false) {
  const year = localParts(at, settings.timezone).year !== localParts(now, settings.timezone).year;
  return dateFormat({ timeZone: settings.timezone, day: 'numeric', month: 'short',
    ...(weekday ? { weekday: 'short' } : {}), ...(year ? { year: 'numeric' } : {}) }, settings.locale).format(new Date(at)).replace(',', '');
}
export function formatClock(at, settings) {
  return dateFormat({ timeZone: settings.timezone, hour: settings.time_format === '12' ? 'numeric' : '2-digit', minute: '2-digit',
    hourCycle: settings.time_format === '12' ? 'h12' : 'h23' }, settings.locale).format(new Date(at));
}
export const formatPhaseTime = (at, settings, now) => `${formatDay(at, settings, now, true)}, ${formatClock(at, settings)}`;
export function formatCurveTime(at, settings, now, around = (day, clock) => `${day}, around ${clock}`) {
  // Find adjacent actual whole local hours, including half-hour clock changes.
  const candidates = [-1,0,1,2].map(hours => {
    const sample = Math.trunc(at) + hours * 3600000, p = localParts(sample, settings.timezone);
    return sample - Number(p.minute) * 60000 - Number(p.second) * 1000 - new Date(sample).getUTCMilliseconds();
  }).filter(candidate => localParts(candidate, settings.timezone).minute === '00');
  const rounded = candidates.sort((a,b) => Math.abs(a-at)-Math.abs(b-at) || b-a)[0];
  // `around` words the pair; the app passes its catalog's (the website copies this module: English by default).
  return around(formatDay(rounded, settings, now, true), formatClock(rounded, settings));
}
export function editedInstant(original, date, time, settings, fold = 'reject', i18n) {
  // A notes/dose-only edit must not round seconds or change which repeated
  // local hour the original UTC instant referred to.
  if (original && fold === 'reject') {
    const previous = localInput(Date.parse(original), settings);
    if (date === previous.date && time === previous.time) return original;
  }
  return parseLocal(date, time, settings, fold, i18n);
}
