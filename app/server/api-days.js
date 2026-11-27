// Local civil-day boundaries, including skipped dates and midnight folds/gaps.
// Nothing here depends on the host timezone or a fixed 24-hour local day.
const formatters=new Map();
function dateAt(at,zone) {
  if(!formatters.has(zone)) {
    if(formatters.size>=8)formatters.delete(formatters.keys().next().value);
    formatters.set(zone,new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}));
  }
  const p=Object.fromEntries(formatters.get(zone).formatToParts(at).map(p=>[p.type,p.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export function nextDate(day) {
  return new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
}
export function dayBoundary(day,zone) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw new Error('Invalid date.');
  const utc=Date.parse(day+'T00:00:00Z');let low=utc-36*3600000,high=utc+36*3600000;
  // Find the first instant of the civil date (or the following date if skipped).
  while(high-low>1){const mid=Math.floor((low+high)/2);if(dateAt(mid,zone)<day)low=mid;else high=mid;}
  return high;
}
export function dayWindow(at,zone) {
  const day=dateAt(at,zone);
  return {day_start:dayBoundary(day,zone),day_reset_at:dayBoundary(nextDate(day),zone),day_timezone:zone};
}
export function midnightAtOrAfter(at,zone) {
  const w=dayWindow(at,zone);return w.day_start===at?at:w.day_reset_at;
}
export function expiryAt(day,zone) {return day?dayBoundary(nextDate(day),zone):null;}
