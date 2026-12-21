import { levelAt, peakAfterLast, HOUR } from './engine.js';
import { dateDistance, localDate } from './planner.js';
import { sideEffectDays, attributeEffect, builtinEffect, productOf, productKeys } from './logs.js';
import { componentsOf, doseComponents, sameProduct } from './composition.js';

export const PHASES = ['Rising','Peak','Falling','Low'];
export const TIP_LABEL = 'Tip';
export const PEAK_FRACTION = 0.95;
export const LOW_FRACTION = 0.20;
export function classifyPhase(time, peakAt, level, peak, floor) {
  const amplitude = peak - floor;
  if (amplitude <= Number.EPSILON * Math.max(1, peak)) return time <= peakAt ? 'Peak' : 'Low';
  const fraction = (level - floor) / amplitude;
  if (fraction >= PEAK_FRACTION - 1e-12) return 'Peak';
  if (time < peakAt) return 'Rising';
  return fraction <= LOW_FRACTION + 1e-12 ? 'Low' : 'Falling';
}
function crossing(level, target, lo, hi, rising) {
  for (let i = 0; i < 55; i++) {
    const mid = (lo + hi) / 2;
    if ((level(mid) < target) === rising) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
export function phaseAt(logged, planned, substance, time, settings) {
  const history = logged.filter(j => j.substance === substance.id && j.at <= time).sort((a,b) => a.at-b.at);
  const last = history.at(-1);
  if (!last) return null;
  const next = [...logged, ...planned].filter(j => j.substance === substance.id && j.at > time).sort((a,b) => a.at-b.at)[0] ?? null;
  const natural = peakAfterLast(history, substance.id, time, substance);
  const level = at => levelAt(history, substance.id, at, substance);
  const peakAt = Math.min(natural.at, next?.at ?? Infinity), peak = level(peakAt);
  const floor = next ? Math.min(level(last.at), level(next.at)) : 0;
  const current = level(time), phase = classifyPhase(time, peakAt, current, peak, floor);
  const peakBand = floor + PEAK_FRACTION * (peak-floor), lowBand = floor + LOW_FRACTION * (peak-floor);
  let tail = Math.max(peakAt, time) + substance.halfLife * HOUR;
  while (level(tail) > lowBand && tail < 8e15) tail += (tail - peakAt) * 2;
  const end = next?.at ?? tail;
  const changes = [];
  if (level(last.at) < peakBand && peakAt > last.at) changes.push({ at: crossing(level, peakBand, last.at, peakAt, true), phase: 'Peak' });
  if (end > peakAt && level(end) < peakBand) changes.push({ at: crossing(level, peakBand, peakAt, end, false), phase: 'Falling' });
  if (end > peakAt && level(end) <= lowBand) changes.push({ at: crossing(level, lowBand, peakAt, end, false), phase: 'Low' });
  const phaseStarts = [{ phase: classifyPhase(last.at,peakAt,level(last.at),peak,floor), at: last.at },
    ...changes.filter(c => c.at > last.at && (!next || c.at < next.at))];
  // A numerically flat tail has no resolvable crossings. Preserve the existing
  // classification while exposing the first representable millisecond of Low.
  if (peak - floor <= Number.EPSILON * Math.max(1,peak) && peakAt + 1 < end) phaseStarts.push({phase:'Low',at:peakAt+1});
  const nextChange = changes.find(c => c.at > time + 1 && (!next || c.at < next.at));
  const nextEvent = nextChange ? { ...nextChange, label: `${nextChange.phase} expected` } : next ? { at: next.at, label: next.planned ? 'Next planned dose' : 'Next logged dose' } : null;
  return { phase, level: current, peak, peakAt, floor, peakBand, lowBand, percent: peak > 0 ? 100 * current / peak : 0,
    latestJabPercent: natural.level > 0 ? 100 * current / natural.level : 0,
    day: dateDistance(localDate(last.at, settings.timezone), localDate(time, settings.timezone)), last, next,
    increased: history.length > 1 && last.dose > history.at(-2).dose, nextEvent, nextChange, phaseStarts };
}
export const WATCH_LIMIT = 120;
export const WATCH_LINES = 2;
export const TIP_LINES = 5;
export const WATCH_SETTLING = 'Stomach side effects are usually mild to moderate when starting the medicine or increasing the dose, and ease over time.';
export const FLUID_TIP = "Starting or increasing the dose? Keep drinking through the day, even if you're not thirsty.";
export const DEFAULT_TIPS = Object.freeze([
  { text: 'Feeling sick? Eat smaller meals, eat slowly and skip fried or greasy food.', source: 'NHS, Feeling sick', url: 'https://www.nhs.uk/symptoms/feeling-sick-nausea/' },
  { text: 'Constipated? Drink plenty of water, add fibre and fruit bit by bit, and keep moving; even a daily walk helps.', source: 'NHS, Constipation', url: 'https://www.nhs.uk/conditions/constipation/' },
  { text: 'Vomiting or diarrhoea? Keep drinking, in small sips if needed.', source: 'NHS, Diarrhoea and vomiting', url: 'https://www.nhs.uk/conditions/diarrhoea-and-vomiting/' },
  { text: 'Eating less than usual? Keep protein up at each meal; a protein shake is an easy option.', source: 'GLP-1 nutrition advisory (ACLM, ASN, OMA, TOS), 2025', url: 'https://nutrition.org/nutritional-priorities-to-support-glp-1-therapy-for-obesity/' },
  { text: FLUID_TIP, source: 'Wegovy EU SmPC 4.4; Zepbound US PI 17; NHS, Constipation', url: null },
]);
export const WATCH = {
  semaglutide: 'The most common side effects include nausea, diarrhoea, vomiting, constipation, stomach pain, headache and tiredness.',
  tirzepatide: 'The most common side effects include nausea, diarrhoea, vomiting, constipation, stomach pain, indigestion and tiredness.',
  retatrutide: 'From clinical trials: the most common side effects were stomach and bowel problems, such as nausea, diarrhoea, vomiting and constipation. They were mostly mild to moderate and more common at higher doses.',
};
// dose-plans-1 (Glemway/CagriSema step 6, Daniel P3 and P17 a): a combination product's own Watch text, from its label
// (Glemway US PI 6.1), keyed by the product's brand id. It belongs to the product, not to a substance: both catalog
// entries (CagriSema and Glemway) are this one product. Like a substance's, it is followed by WATCH_SETTLING, and the
// default tips come with it. It is shown only on the line of the product's first substance, never on another line.
export const PRODUCT_WATCH = Object.freeze({
  glemway: 'The most common side effects include nausea, constipation, tiredness, vomiting, diarrhoea, stomach pain and headache.',
});
// The product whose Watch text a line shows, by the dose that line's phase counts from (its latest logged dose): that
// dose's combination product when it has a Watch text and `substance` is its first substance, else null (the
// substance's own text, or none). So someone who switches between Wegovy and Glemway sees one text, the latest dose's,
// and a combination's later substance (cagrilintide) never gets one.
export function watchProduct(data, dose, substance) {
  const id=dose?.medication_id??dose?.brand_id??dose?.custom_id,parts=doseComponents(data,id);
  if(!parts.length||parts[0]!==substance)return null;
  return Object.keys(PRODUCT_WATCH).find(key=>sameProduct(data,id,key))??null;
}
// A line's latest logged dose at `now` (every logged dose by default), as phaseAt picks it: the last by time, and on a
// tie the later in the data's order. A combination dose counts for each of its substances.
export function latestDose(data, substance, now = Infinity) {
  let last=null;
  for(const dose of data.jabs??[]){const at=Date.parse(dose.occurred_at);if(at<=now&&componentsOf(data,dose).includes(substance)&&(!last||at>=Date.parse(last.occurred_at)))last=dose;}
  return last;
}
// The units are written by `unit` (the app passes its catalog's; the Worker bundles this module and
// reaches no catalog, so the default is English).
const ENGLISH_UNIT = (unit, count) => `${count} ${unit}`;
export function phaseDuration(ms, approximate = false, unit = ENGLISH_UNIT) {
  const minutes = Math.max(0, approximate ? Math.max(1,Math.round(ms/HOUR))*60 : Math.floor(ms/60000));
  const days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),rest=minutes%60;
  return [days?unit('d',days):'',hours?unit('h',hours):'',rest?unit('min',rest):''].filter(Boolean).join(' ') || unit('min',0);
}
export function nextPhaseChange(logged,planned,substance,state,now,settings) {
  if(state.nextChange)return state.nextChange;
  // A new jab can start the next phase before this cycle reaches another band.
  const future=planned.filter(j=>j.substance===substance.id&&j.at>now).sort((a,b)=>a.at-b.at);
  for(const jab of future) {
    const next=phaseAt([...logged,...future.filter(j=>j.at<=jab.at)],future,substance,jab.at,settings);
    if(next.phase!==state.phase)return {phase:next.phase,at:jab.at};
    if(next.nextChange)return next.nextChange;
  }
  return null;
}
export function computedNow(phase, state, settings, now) {
  if (state.peakAt == null) return 'Calculated from your current curve.';
  if (phase === 'Rising') return `Rising, ${state.latestJabPercent.toFixed(0)}% of peak`;
  const percent=Math.round(state.percent);
  if (phase === 'Peak') return `${percent}% of peak, near the top of the curve`;
  if (phase === 'Falling') return `${percent}% of peak and falling`;
  return `${percent}% of peak, in the lowest part of the cycle`;
}
export function defaultPhaseTexts(substance, phase, state = {}) {
  const { now = Date.now(), settings = { timezone: 'UTC', time_format: '24' } } = state;
  // dose-plans-1: `product` is watchProduct's answer for this line; a product's text replaces the substance's.
  const product = Object.hasOwn(PRODUCT_WATCH,state.product??'') ? state.product : null;
  const known = product!=null || Object.hasOwn(WATCH,substance);
  // Labels do not tie these effects to curve phases. Repeat across phases.
  const tips = known ? DEFAULT_TIPS.map(t=>({...t})) : [];
  return { now_text: computedNow(phase,state,settings,now),
    watch_text: product ? `${PRODUCT_WATCH[product]}\n${WATCH_SETTLING}` : known ? `${WATCH[substance]}${substance==='retatrutide'?'':`\n${WATCH_SETTLING}`}` : '',
    tip_text: tips.map(t=>t.text).join('\n'), tips,
    customized: false };
}
export function overridePhaseTexts(override) {
  // Keep storage untouched. Legacy 121-123-character Watch lines are split
  // for the new editor, preserving every character except the inserted break.
  const watch=override.watch_text.split('\n').flatMap(line=>{if(line.length<=WATCH_LIMIT)return [line];const at=line.lastIndexOf(' ',WATCH_LIMIT-1)+1||WATCH_LIMIT;return [line.slice(0,at),line.slice(at)];});
  const lines=override.tip_text.split('\n'),tips=lines.length>TIP_LINES?[...lines.slice(0,TIP_LINES-1),lines.slice(TIP_LINES-1).join(' ')]:lines;
  return { ...override, watch_text:watch.length>WATCH_LINES?[watch[0],watch.slice(1).join(' ')].join('\n'):watch.join('\n'),
    tips: tips.filter(Boolean).map(text=>({text,source:'Your text',url:null})), customized: true };
}
// 59a: the day-pattern sentence. This module reaches no catalog (the Worker uses it), so the English form
// is chosen here: "time" for one. ownDayPattern needs 3 or more doses, so no screen shows one yet.
export const dayPatternText = (name, day, count, total) => `After your recent doses you logged ${name} on day ${day}, ${count} of ${total} ${total === 1 ? 'time' : 'times'}.`;
// The stored name is checked and compared; shown gives the name a person reads.
const storedName = row => row.name;
export function ownDayPattern(days, substance, day, shown = storedName) {
  const row=days.find(row=>row.substance===substance);
  if(!row || row.count<3)return null;
  const cells=row.exactDays.find(value=>value.day===day)?.effects??[];
  const eligible=row.effects.filter(effect=>effect.id!=='feeling-poor' && /^[\p{L} '\-]+$/u.test(effect.name) && !/\b(dose|mg|iu|ml|take|skip|stop|start|inject|increase|decrease|should|must|urgent)\b/i.test(effect.name))
    .map(effect=>({...effect,count:cells.find(cell=>cell.id===effect.id)?.count??0}))
    .filter(effect=>effect.count>=2).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  const effect=eligible[0];
  return effect?{...effect,total:row.count,day,label:shown(effect).toLocaleLowerCase('en'),text:dayPatternText(shown(effect).toLocaleLowerCase('en'),day,effect.count,row.count)}:null;
}
// The tip of a built-in side effect, by its place in logs.js EFFECTS. A name someone typed
// (their own effect, a renamed one or an older entry) has one only when it is the English name.
const TIP_OF = {0:0,1:2,2:2,3:1,6:3};
const effectTip = (type, name) => {
  const builtin = builtinEffect(type);
  return builtin < 0 ? ({nausea:0,constipation:1,vomiting:2,'diarrhoea':2,'less appetite':3})[name?.toLocaleLowerCase('en')] : TIP_OF[builtin];
};
// 405c: Overview's Tip reacts only to a side effect logged today or yesterday (the
// last 2 local days) for this medicine. The rotating tips, the fluid tip after a
// dose increase and the tip picked from the day pattern are gone from Overview;
// all five stay in Facts and sources.
// 431a: the most recent triggering entry also names why the Tip is shown: its effect
// name, lowercased as Watch does, and whether it was logged today or yesterday.
// dose-reports-1 (Glemway/CagriSema step 7): `substance` is a product key (logs.js productOf), as historyKey gives it. A
// combination product has a Tip when it has its own Watch text (PRODUCT_WATCH), as a substance does with WATCH.
const watched = (data, key) => Object.hasOwn(WATCH,key) || Object.keys(PRODUCT_WATCH).some(id=>productOf(data,{medication_id:id})===key);
export function recentEffect(data, substance, now, shown = storedName) {
  if(!watched(data,substance))return null;
  const zone=data.settings.timezone,today=localDate(now,zone),keyOf=productKeys(data,data.jabs??[]);
  const recent=(data.side_effects??[]).map(entry=>{
    const at=Date.parse(entry.occurred_at),type=data.effect_types?.find(e=>e.id===entry.effect_id),name=type?.name??entry.type;
    return {...entry,name,age:dateDistance(localDate(at,zone),today),tip:effectTip(type,name)};
  }).filter(entry=>Date.parse(entry.occurred_at)<=now && entry.age>=0 && entry.age<=1 && attributeEffect(entry,data.jabs??[],zone,keyOf).some(a=>a.substance===substance))
    .filter(entry=>entry.tip!=null).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at)||a.tip-b.tip||String(a.id).localeCompare(String(b.id)));
  if(!recent.length)return null;
  const name=shown({id:recent[0].effect_id,name:recent[0].name}).toLocaleLowerCase('en'),when=recent[0].age===0?'today':'yesterday';
  return {tip:DEFAULT_TIPS[recent[0].tip],name,when,reason:`Because you logged ${name} ${when}.`};
}
export function recentEffectTip(data, substance, now) {
  return recentEffect(data,substance,now)?.tip??null;
}
// dose-reports-1 (Glemway/CagriSema step 7): the symptom history a line's row reads (its day pattern, "Your logs" and Tip):
// the product of the dose the row counts from (phaseAt's last), as logs.js productOf keys it, so after a switch between
// Wegovy and Glemway each product has its own. Only the line of a product's first substance has one; a combination's
// later line (cagrilintide) has none (null). Without that dose (a state made by hand) the line's own key, as before.
export function historyKey(data, dose, substance) {
  if(!dose)return substance;
  return componentsOf(data,dose)[0]===substance?productOf(data,dose):null;
}
// 405c: Watch is personal only: your own day pattern, or a saved Watch text. The
// default side-effect list and the settling line stay in Facts and sources.
export function phaseTexts(data, substance, state, now = Date.now(), days, shown) {
  data={...data,settings:data.settings??{timezone:'UTC',time_format:'24'}};
  // dose-plans-1: the product whose Watch text this line's defaults and Facts and sources link use (watchProduct).
  const product=watchProduct(data,state.last,substance),history=historyKey(data,state.last,substance);
  const defaults={...defaultPhaseTexts(substance,state.phase,{...state,now,settings:data.settings,product}),product,history};
  const pattern=history==null?null:ownDayPattern(days??sideEffectDays({...data,jabs:data.jabs??[],substances:data.substances??[]},{now}),history,state.day,shown);
  const recent=history==null?null:recentEffect(data,history,now,shown),tip=recent?.tip??null;
  // tip_recent carries the reason's facts (name, today or yesterday), so the app can say it in the reader's language.
  const result={...defaults,watch_text:pattern?.text??'',tip_text:tip?.text??'',tips:tip?[tip]:[],tip_reason:recent?.reason??'',tip_recent:recent?{name:recent.name,when:recent.when}:null,pattern,customizedFields:{}};
  const override = (data.phase_text_overrides ?? []).find(o => o.substance_key === substance && o.phase === state.phase);
  if(override) {
    const saved=overridePhaseTexts(override);
    for(const key of ['now_text','watch_text','tip_text'])if(override[key]) {
      result[key]=saved[key];result.customizedFields[key]=true;result.customized=true;
      // 431a: a saved Tip keeps its "Your text" marking and gets no reason line.
      if(key==='tip_text'){result.tips=saved.tips;result.tip_reason='';result.tip_recent=null;}
    }
  }
  return result;
}
export function validatePhaseText(body) {
  if (!body || Object.keys(body).some(k => !['phase','now_text','watch_text','tip_text'].includes(k)) || !PHASES.includes(body.phase)) throw new RangeError('Choose a phase.');
  for (const key of ['now_text','watch_text','tip_text']) {
    // A person's own words are theirs: only the limits that protect the layout apply.
    const value = body[key];
    const lines=key!=='now_text'&&typeof value==='string'?value.split('\n'):[value],count=key==='tip_text'?TIP_LINES:key==='watch_text'?WATCH_LINES:1;
    if (typeof value !== 'string' || lines.length > count || lines.some(line=>line.length>120)) {
      throw new RangeError('Use at most 120 characters for Now, and up to two Watch lines and five Tip lines of at most 120 characters each.');
    }
  }
  return body;
}
