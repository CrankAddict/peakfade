import { DAY } from './engine.js';
import { occurrences, occurrence, withLinkedHistory, localDate, addDays, dateDistance } from './planner.js';
import { localParts } from './time.js';

// Seven local calendar days, inclusive at the same wall-clock time. Comparing
// wall timestamps keeps the window independent of 23/25-hour DST days. Both
// folds at the lower wall boundary qualify; the upper bound is a real instant.
function wallStamp(at, zone) {
  const p=localParts(at,zone);
  return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)+new Date(at).getUTCMilliseconds();
}
export function isDue(o, now) {
  return o.status==='planned'&&!o.logged_jab_id&&!o.clock_gap&&Number.isFinite(o.at)&&o.at<=now&&
    wallStamp(o.at,o.timezone)>=wallStamp(now,o.timezone)-7*DAY;
}
export function dueOccurrences(data, now=Date.now()) {
  // The expansion is deliberately wider than the local-day filter, including
  // moved-in entries whose original date lies outside this bounded window.
  return occurrences(data,now-9*DAY,now).filter(o=>isDue(o,now));
}
export function nextDueDelay(data, now=Date.now()) {
  const next=occurrences(data,now+1,now+DAY).find(o=>o.status==='planned'&&!o.logged_jab_id&&!o.clock_gap);
  return Math.max(1,Math.min(60000,next?next.at-now:60000));
}

// due-match-1 (404a item 1): every revision of one plan, linked through
// replaces_id in either direction: the revisions it replaced and the ones that
// replaced it.
function revisions(plans, id) {
  const found=new Set([id]);
  for(let size=0;size!==found.size;){
    size=found.size;
    for(const p of plans){
      if(found.has(p.id)&&p.replaces_id!=null)found.add(p.replaces_id);
      if(p.replaces_id!=null&&found.has(p.replaces_id))found.add(p.id);
    }
  }
  return plans.filter(p=>found.has(p.id));
}
// Compare actual scheduled instants, including moved, skipped and taken slots.
// Overrides are considered separately so a moved-in neighbour cannot be lost
// at a date-window boundary. Ordinary recurrence dates are monotonic in time.
// due-match-1 (404a item 1): neighbours come from the whole revision chain of
// the target's plan, each revision with its own cutoffs, count/end limits,
// fulfilled dates and kept moves (391a). occurrence() gives a slot at or after
// a revision's cutoff to the newer revision only, so a slot the new revision
// owns is never counted again from the revision it replaced.
function neighbours(data, target) {
  const overrides=data.occurrence_overrides??[],plans=withLinkedHistory(data.plans??[],overrides);
  if(!plans.some(p=>p.id===target.plan_id))return [];
  let before=null,after=null;
  function consider(o) {
    if(!o||o.id===target.id||!Number.isFinite(o.at))return;
    if(o.at<=target.at&&(!before||o.at>before.at))before=o;
    if(o.at>=target.at&&(!after||o.at<after.at))after=o;
  }
  for(const plan of revisions(plans,target.plan_id)){
    const own=overrides.filter(o=>o.plan_id===plan.id),changed=new Set(own.map(o=>o.original_date));
    for(const o of own)consider(occurrence(plan,o.original_date,overrides));
    if(plan.rule==='single'){
      for(const date of plan.dates)if(!changed.has(date))consider(occurrence(plan,date,overrides));
      continue;
    }
    let first=plan.start_date,last=plan.end_date??'2199-12-31';
    if(plan.max_count){
      const days=plan.rule==='interval'?(plan.max_count-1)*plan.interval_days:Math.ceil(plan.max_count/plan.weekdays.length)*7;
      last=[last,addDays(first,days)].sort()[0];
    }
    if(plan.valid_from_at)first=[first,localDate(Date.parse(plan.valid_from_at),plan.timezone)].sort().at(-1);
    if(plan.valid_until_at)last=[last,localDate(Date.parse(plan.valid_until_at),plan.timezone)].sort()[0];
    const day=localDate(target.at,plan.timezone);
    for(const direction of [-1,1]){
      let date=direction<0?(day<last?day:last):(day>first?day:first);
      for(;date>=first&&date<=last;date=addDays(date,direction)){
        if(changed.has(date))continue;
        const o=occurrence(plan,date,overrides);
        if(!o||o.id===target.id||!Number.isFinite(o.at))continue;
        consider(o);
        if(direction<0?o.at<=target.at:o.at>=target.at)break;
      }
    }
  }
  return [before,after].filter(Boolean);
}
// due-match-1 (404a item 1): the absolute limit, half the spacing of the slot's
// own revision: interval_days / 2; for weekdays, half the gap to the nearer
// other weekday of the plan (a week when it has one weekday); for single dates,
// half the gap to the nearest other date, at most 3 days (3 days for one date).
// It is elapsed time from the slot's scheduled instant, days of 24 hours, and a
// dose exactly at the limit is outside it, as at an exact midpoint between two
// slots. The neighbour rule still applies inside the limit.
export function matchLimit(data, o) {
  const plan=(data.plans??[]).find(p=>p.id===o.plan_id);
  if(!plan)return 0;
  const weekday=new Date(o.original_date).getUTCDay();
  const days=plan.rule==='interval'?plan.interval_days:plan.rule==='weekdays'
    ?Math.min(7,...plan.weekdays.filter(w=>w!==weekday).map(w=>Math.min((w-weekday+7)%7,(weekday-w+7)%7)))
    :Math.min(6,...plan.dates.filter(d=>d!==o.original_date).map(d=>Math.abs(dateDistance(o.original_date,d))));
  return days*DAY/2;
}
export function matchingJab(data,o,now=Date.now()) {
  if(!isDue(o,now))return null;
  const linked=new Set([...(data.occurrence_overrides??[]),...(data.legacy_jab_links??[])].map(v=>v.logged_jab_id).filter(Boolean));
  const candidates=(data.jabs??[]).filter(j=>!linked.has(j.id)&&(j.brand_id??j.custom_id)===o.medication_id&&Number.isFinite(Date.parse(j.occurred_at))&&Date.parse(j.occurred_at)<=now);
  if(!candidates.length)return null;
  const adjacent=neighbours(data,o),distance=j=>Math.abs(Date.parse(j.occurred_at)-o.at),limit=matchLimit(data,o);
  return candidates.filter(j=>distance(j)<limit&&adjacent.every(n=>distance(j)<Math.abs(Date.parse(j.occurred_at)-n.at)))
    .sort((a,b)=>distance(a)-distance(b)||a.id.localeCompare(b.id))[0]??null;
}
