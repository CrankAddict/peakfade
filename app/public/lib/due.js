import { DAY } from './engine.js';
import { occurrences, occurrence, expandPlan, withLinkedHistory, localDate, addDays, dateDistance } from './planner.js';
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
// early-dose-1: a planned slot whose time has not come yet, open as isDue asks.
export function isUpcoming(o, now) {
  return o.status==='planned'&&!o.logged_jab_id&&!o.clock_gap&&Number.isFinite(o.at)&&o.at>now;
}
// The upcoming slots a dose taken up to `reach` can fit: matchLimit never exceeds half
// the interval, or 3.5 days for weekdays and single dates.
function upcomingOccurrences(data, now, reach=now) {
  const overrides=data.occurrence_overrides??[];
  return withLinkedHistory(data.plans??[],overrides).flatMap(p=>expandPlan(p,now,Math.max(now,reach)+(p.rule==='interval'?p.interval_days/2:3.5)*DAY,overrides))
    .filter(o=>isUpcoming(o,now)).sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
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
// early-dose-1: the medicine's other plans count too (such as 08:00 and 20:00), so
// one dose never fits a slot of two plans. Where two plans have a dose at the same
// instant it goes to one of them: the one still open, then the lower id.
function neighbours(data, target) {
  const overrides=data.occurrence_overrides??[],plans=withLinkedHistory(data.plans??[],overrides);
  if(!plans.some(p=>p.id===target.plan_id))return [];
  const chain=new Set(revisions(plans,target.plan_id).map(p=>p.id));
  let before=null,after=null;
  function consider(o) {
    if(!o||o.id===target.id||!Number.isFinite(o.at))return false;
    if(o.at===target.at&&!chain.has(o.plan_id)&&(o.status!=='planned'||o.logged_jab_id||o.id>target.id))return false;
    if(o.at<=target.at&&(!before||o.at>before.at))before=o;
    if(o.at>=target.at&&(!after||o.at<after.at))after=o;
    return true;
  }
  for(const plan of plans){
    if(!chain.has(plan.id)&&(plan.medication_id??plan.brand_id??plan.custom_id??plan.substance_id)!==target.medication_id)continue;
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
        if(consider(o)&&(direction<0?o.at<=target.at:o.at>=target.at))break;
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
// The matching rule for one slot: does an instant fit it?
function fits(data, o) {
  const adjacent=neighbours(data,o),limit=matchLimit(data,o);
  return at=>Math.abs(at-o.at)<limit&&adjacent.every(n=>Math.abs(at-o.at)<Math.abs(at-n.at));
}
function nearestJab(data, o, now) {
  const linked=new Set([...(data.occurrence_overrides??[]),...(data.legacy_jab_links??[])].map(v=>v.logged_jab_id).filter(Boolean));
  const candidates=(data.jabs??[]).filter(j=>!linked.has(j.id)&&(j.brand_id??j.custom_id)===o.medication_id&&Number.isFinite(Date.parse(j.occurred_at))&&Date.parse(j.occurred_at)<=now);
  if(!candidates.length)return null;
  const fit=fits(data,o),distance=j=>Math.abs(Date.parse(j.occurred_at)-o.at);
  return candidates.filter(j=>fit(Date.parse(j.occurred_at))).sort((a,b)=>distance(a)-distance(b)||a.id.localeCompare(b.id))[0]??null;
}
export function matchingJab(data,o,now=Date.now()) {
  return isDue(o,now)?nearestJab(data,o,now):null;
}
// early-dose-1: the dose a slot may be linked to, whether the slot is due or upcoming.
export function linkableJab(data,o,now=Date.now()) {
  return isDue(o,now)||isUpcoming(o,now)?nearestJab(data,o,now):null;
}
// The logged, unlinked doses that match a slot before its planned time: Overview asks about them, API and MCP list them.
// A match answered "No, keep the planned dose" (kept_doses) is left out: that dose at that time, and the slot by its
// original date in whichever revision of the plan owns it now, so a plan edit or a move does not ask again.
export function earlyMatches(data,now=Date.now()) {
  return upcomingOccurrences(data,now).map(o=>({o,jab:nearestJab(data,o,now)})).filter(m=>m.jab&&!isKept(data,m));
}
function isKept(data,{o,jab}) {
  const answers=(data.kept_doses??[]).filter(k=>k.jab_id===jab.id&&k.original_date===o.original_date&&Date.parse(k.jab_at)===Date.parse(jab.occurred_at));
  return answers.length>0&&revisions(data.plans,o.plan_id).some(p=>answers.some(k=>k.plan_id===p.id));
}
// The upcoming slot of a medicine that a dose taken at `at` is for, if any (Log dose).
export function upcomingSlot(data,medication,at,now=Date.now()) {
  return upcomingOccurrences(data,now,at).find(o=>o.medication_id===medication&&fits(data,o)(at))??null;
}
