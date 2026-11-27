// Pure mapping of Garmin summaries into Peakfade values. Garmin field names
// live here and in constants.js only. Unknown enum values never break a
// summary: they are kept as Garmin's own word and counted in the stats.
import { KEPT_FIELDS, PREGNANCY_KEPT, SLEEP_NOT_USABLE, PHASE_LABELS } from './constants.js';

const DATE=/^\d{4}-\d{2}-\d{2}$/;
export const validDate=d=>typeof d==='string'&&DATE.test(d)&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const num=v=>typeof v==='number'&&Number.isFinite(v);
const int=v=>Number.isSafeInteger(v);
const ENUM=/^[A-Z0-9_]{1,40}$/;
// Garmin's word as text we can store and show: letters, digits, underscores,
// spaces and hyphens, up to 40 characters. Anything else is not shown.
const WORD=/^[A-Za-z][A-Za-z0-9_ -]{0,39}$/;
export const counterName=(prefix,value)=>`${prefix}:${typeof value==='string'&&ENUM.test(value)?value:value==null?'NONE':'OTHER'}`;
export const addDays=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const localDate=(seconds,offset)=>new Date((seconds+(num(offset)?offset:0))*1000).toISOString().slice(0,10);
const iso=seconds=>new Date(seconds*1000).toISOString();

// Garmin's phase value as Garmin's own label: known values from PHASE_LABELS,
// any other value in readable form ("SOME_PHASE" -> "Some phase").
export function phaseLabel(type){
  if(typeof type!=='string'||!type)return '';
  if(Object.hasOwn(PHASE_LABELS,type))return PHASE_LABELS[type];
  const words=type.replaceAll('_',' ').trim().toLowerCase();
  return words?words[0].toUpperCase()+words.slice(1):'';
}
export const isPregnancyPhase=type=>typeof type==='string'&&/TRIMESTER$/.test(type);

// The allowlist step: only kept fields survive, even in the pending table.
export function keepSummary(type,summary){
  if(!summary||typeof summary!=='object'||Array.isArray(summary))return null;
  const {userId,summaryId}=summary;
  if(typeof userId!=='string'||!userId||userId.length>200)return null;
  if(!(typeof summaryId==='string'&&summaryId&&summaryId.length<=200)&&!int(summaryId))return null;
  const kept={};
  for(const key of KEPT_FIELDS[type])if(Object.hasOwn(summary,key))kept[key]=summary[key];
  if(type==='mct'&&Object.hasOwn(kept,'pregnancySnapshot')){
    const p=kept.pregnancySnapshot,present=!!p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).length>0;
    kept.pregnancySnapshot=present?{pregnant:true,...Object.fromEntries(PREGNANCY_KEPT.filter(k=>Object.hasOwn(p,k)).map(k=>[k,p[k]]))}:{};
  }
  return {userId,summaryId:String(summaryId),kept};
}

const skip=(reason,counters=[])=>({values:[],cycle:null,counters:[...counters,'skipped:'+reason],skipped:reason});
const value=(metric,local_date,v,unit,extra={})=>({metric,local_date,value:v,unit,original_value:v,original_unit:unit,observed_at:null,start_time:null,validation:null,hrv_type:null,...extra});

// One summary -> candidate daily values and/or a cycle snapshot.
export function mapSummary(type,kept){
  if(type==='dailies'){
    const d=kept.calendarDate,v=kept.restingHeartRateInBeatsPerMinute;
    if(!validDate(d))return skip('invalid_date');
    if(v==null)return skip('missing_value');
    if(!int(v)||v<1||v>300)return skip('out_of_range');
    return {values:[value('resting_hr',d,v,'bpm')],cycle:null,counters:[]};
  }
  if(type==='sleeps'){
    const d=kept.calendarDate,duration=kept.durationInSeconds,validation=kept.validation,counters=[counterName('validation',validation)];
    if(!validDate(d))return skip('invalid_date',counters);
    if(!num(duration)||duration<0||duration>86400)return skip('out_of_range',counters);
    if(SLEEP_NOT_USABLE.includes(validation))return skip('not_usable',counters);
    const start=num(kept.startTimeInSeconds)?kept.startTimeInSeconds:null;
    // Sleep belongs to the wake date; Garmin's calendarDate wins, mismatches are counted.
    if(start!==null&&localDate(start+duration,kept.startTimeOffsetInSeconds)!==d)counters.push('sleep:date_mismatch');
    return {values:[value('sleep_hours',d,duration/3600,'h',{original_value:duration,original_unit:'s',start_time:start,validation:typeof validation==='string'?validation.slice(0,40):null})],cycle:null,counters};
  }
  if(type==='hrv'){
    const d=kept.calendarDate,v=kept.lastNightAvg;
    if(!validDate(d))return skip('invalid_date');
    if(v==null)return skip('missing_value');
    if(!num(v)||v<1||v>1000)return skip('out_of_range');
    // Assumption (stated in PLAN.md): Garmin's overnight average is RMSSD.
    return {values:[value('hrv',d,v,'ms',{hrv_type:'RMSSD'})],cycle:null,counters:[]};
  }
  if(type==='bodyComps'){
    const t=kept.measurementTimeInSeconds,g=kept.weightInGrams;
    if(!num(t))return skip('invalid_date');
    if(g==null)return skip('missing_value');
    if(!num(g))return skip('out_of_range');
    const kg=g/1000;if(kg<20||kg>400)return skip('out_of_range');
    return {values:[value('weight',localDate(t,kept.measurementTimeOffsetInSeconds),kg,'kg',{original_value:g,original_unit:'g',observed_at:iso(t),start_time:t})],cycle:null,counters:[]};
  }
  if(type==='mct'){
    const phase=kept.currentPhaseType,counters=[counterName('phase',phase)];
    const snapshot=kept.pregnancySnapshot&&typeof kept.pregnancySnapshot==='object'?kept.pregnancySnapshot:{};
    const pregnant=snapshot.pregnant===true||isPregnancyPhase(phase);
    const phase_type=typeof phase==='string'&&WORD.test(phase)?phase:null;
    const start=kept.periodStartDate,n=kept.dayInCycle,predicted=kept.isPredictedCycle===true;
    const day=validDate(start)&&int(n)&&n>=1&&n<=400?{local_date:addDays(start,n-1),day_in_cycle:n,phase_type,predicted_cycle:predicted?1:0}:null;
    if(day&&num(kept.lastUpdatedTimeInSeconds)&&localDate(kept.lastUpdatedTimeInSeconds,0)<day.local_date)counters.push('cycle:date_after_update');
    const pregnancy=pregnant?{phase_type,due_date:validDate(snapshot.dueDate)?snapshot.dueDate:null}:null;
    if(!day&&!pregnant)return skip('invalid_cycle',counters);
    // A predicted cycle's start is Garmin's forecast: never recorded as a period start.
    const cycle={period_start_date:!predicted&&validDate(start)?start:null,
      period_length_days:int(kept.periodLength)&&kept.periodLength>=1&&kept.periodLength<=30?kept.periodLength:null,
      day,pregnancy,pregnant};
    return {values:[],cycle,counters};
  }
  return skip('unknown_type');
}
// Which candidate counts for a day: latest for resting HR and HRV, the longest
// sleep, the latest weigh-in (existing "latest one counts" rule).
export function chooseCandidate(metric,candidates){
  const sorted=[...candidates].sort((a,b)=>{
    if(metric==='sleep_hours'&&a.value!==b.value)return b.value-a.value;
    if(metric==='weight'&&(a.observed_at??'')!==(b.observed_at??''))return (b.observed_at??'').localeCompare(a.observed_at??'');
    return b.received_at-a.received_at||String(b.summary_id).localeCompare(String(a.summary_id));
  });
  return sorted[0]??null;
}
