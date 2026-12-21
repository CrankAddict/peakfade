// Wellness signals: Section 11's wellness interpretation (protocol 11.113) of
// Peakfade's daily HRV, resting heart rate and sleep values, and Section 11's
// combined readiness result per day (sync.py _compute_readiness_decision), which
// the app calls Body status. Pure and shared by the app, the /v1 reads and MCP.
// Derived on every read; nothing is stored. Peakfade records no training load, so
// TSB and ACWR are always unavailable; readiness modification data is Section 11's
// training layer and never dose, timing or treatment advice.
import { addDays,dateDistance,validDate } from './planner.js';
import { metricIndex,selectMetric,providerShown } from './daily-metrics.js';
import { componentsOf } from './composition.js';
import { medicationOf } from './logs.js';

export const SIGNAL_NAME='Wellness signals';
export const SIGNAL_METRICS=Object.freeze(['sleep_hours','hrv','resting_hr']);
export const SIGNAL_STATUSES=Object.freeze(['green','amber','red','unavailable']);
export const SECTION11_RULE='section11',SDNN_RULE='peakfade_sdnn_extension';
// Peakfade rule (owner decision 67b): Section 11 sets no minimum count. HRV and
// resting HR get a colour only from 3 valid values in their D-6..D window.
export const MIN_RULE='peakfade_minimum_baseline',MIN_BASELINE_VALUES=3,MIN_REASON='baseline_below_peakfade_minimum';
// Body status (owner decisions 135, 136): Peakfade's name for Section 11's
// readiness_decision. Peakfade's rules (minimum, SDNN, pending, no signals) are
// labelled wherever the rules are reported.
export const BODY_STATUS_NAME='Body status',BODY_STATUS_LEVELS=Object.freeze({go:'good',modify:'watch',skip:'strain'});
// Intervals.icu 2 (Daniel, 22 Nov 2026): rule 133 (one source per normal) is retired. Each
// day of a window uses the value that day uses under the 140a source rule, from any source;
// HRV keeps rMSSD and SDNN apart. The id stays only in SIGNAL_METADATA.retired_rules.
export const SAME_SOURCE_RULE='peakfade_same_source',NO_SIGNALS_RULE='peakfade_no_signals',NO_SIGNALS_REASON='no_signals',NO_LOAD_REASON='peakfade_records_no_training_load';
// Body status 5 (owner decisions 149a, 150a): while HRV or resting HR has a value on D but
// fewer than the 3 needed for its 7-day normal, Body status is Pending instead of Good, and
// (153b) instead of no result when every readiness signal is unavailable. readiness_decision
// stays as computed. Precedence (152a, confirmed): Pending replaces only go. Adding 'modify'
// and 'skip' here makes Pending replace Watch and Strain too; only the texts that say
// "instead of Good" change then.
export const PENDING_RULE='peakfade_pending_baseline',PENDING_REASON='baseline_building',PENDING_REPLACES=Object.freeze(['go']);
export const SECTION11_REFERENCE='https://github.com/CrankAddict/section-11';
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
export const SIGNAL_METHOD=freeze({kind:'app_signal',method:'section11_wellness',protocol:'11.113'});
export const SIGNAL_THRESHOLDS=freeze({
  baseline_7d:'Mean of the valid values the days D-6..D use, day D included, rounded to 0.1: each day\'s value under the source rule (Manual, then the main source, then the other sources in connection order), whatever its source; for HRV each day\'s value of day D\'s HRV type, so rMSSD and SDNN never mix. Section 11 sets no minimum count; see minimum_baseline_values for Peakfade\'s minimum.',
  minimum_baseline_values:{value:MIN_BASELINE_VALUES,applies_to:['hrv','resting_hr'],rule:MIN_RULE,reason:MIN_REASON,
    note:'Section 11 sets no minimum; this minimum is Peakfade\'s. With 1 or 2 valid values in D-6..D the status is unavailable, never green, and baseline_7d and baseline_values stay visible.'},
  hrv:{delta_pct:'(value - baseline_7d) / baseline_7d x 100, rounded to 0.1',red_at_or_below:-20,amber_at_or_below:-10,valid_ms:[10,250],rmssd:SECTION11_RULE,sdnn:SDNN_RULE},
  resting_hr:{delta_bpm:'value - baseline_7d, rounded to 0.1',red_at_or_above:5,amber_at_or_above:3},
  sleep_hours:{red_below:5,amber_below:7,hours:'whole seconds / 3600, rounded to 0.01, as sync.py; 0 seconds is no value'},
  ri:{name:'Recovery Index',formula:'(HRV / HRV baseline_7d) / (resting HR / resting HR baseline_7d), rounded to 0.01',red_below:0.6,amber_below_two_days:0.7,
    requires:'HRV and resting HR values on day D with colour-eligible baselines (Peakfade minimum of 3 values each)',
    previous_day:'D-1 values (that day\'s values under the source rule, HRV of day D\'s type) against day D baselines, as Section 11 sync.py computes yesterday'},
  persistence:{context_only:true,affects_colour:false,counted_when:'day D\'s own signal has a colour',window:'D backwards within D-6..D, calendar days; a day without a valid value ends the run',
    hrv:'persistence_days: consecutive days with valid HRV strictly below 0.8 x day D baseline_7d, each day\'s value of day D\'s HRV type (sync.py _count_hrv_low_days)',
    resting_hr:'persistence_days: consecutive days with resting HR at or above day D baseline_7d + 5, each day\'s value (sync.py _count_rhr_high_days)',
    ri:'persistence_days: consecutive days with RI below 0.7, each day\'s values against day D baselines (extends the previous-day method)',
    persists_over_2_days:'persistence_days > 2: Section 11\'s persistence condition for HRV and resting HR, and its RI below 0.7 for 3+ days level'},
  // 191a: the calculation id names the ported sync.py arithmetic, which is unchanged; which value
  // each night uses is the source rule (nights), as for the normals, whose method ids also stay.
  sleep_pattern:{calculation:'disjoint_28d_median_latest3_3600s_v1',reference:'median of the 28 nights D-34..D-7',recent:'nights D-6..D',
    nights:'each night\'s sleep value under the source rule (Manual, then the main source, then the other sources in connection order), whatever its source',
    repeat_context:'latest three nights each strictly below the median and together at least 3600 s short',confidence:'low',affects_colour:false},
  dose_context:{affects_colour:false,days_since_last_dose:'calendar days from the latest logged dose up to day D, person time zone',
    shown_for:'medicines whose latest logged dose is within 34 days and whose logged doses are spaced at least 2 days apart (median of the latest 4 gaps)',
    dose_change:'the latest logged dose inside D-6..D whose amount differs from the dose logged before it'},
});

// Python round(x, n) for a binary float: exact decimal value, ties to even.
export function pyRound(x,places){
  if(!Number.isFinite(x))return x;
  const size=Math.abs(x);
  if(size<1e-6)return 0;
  const [whole,fraction='']=size.toPrecision(100).split('.'),kept=fraction.slice(0,places).padEnd(places,'0'),rest=fraction.slice(places);
  let digits=BigInt(whole+kept);
  const next=rest[0]??'0',tail=/[1-9]/.test(rest.slice(1));
  if(next>'5'||next==='5'&&(tail||digits%2n===1n))digits+=1n;
  const text=digits.toString().padStart(places+1,'0'),value=Number(places?text.slice(0,-places)+'.'+text.slice(-places):text);
  return x<0&&value!==0?-value:value;
}
// Python statistics.mean: exact sum of the binary values, one correct rounding.
function exact(value){
  const view=new DataView(new ArrayBuffer(8));view.setFloat64(0,value);
  const high=view.getUint32(0),low=view.getUint32(4),bits=(high>>>20)&0x7ff;
  let mantissa=(BigInt(high&0xfffff)<<32n)|BigInt(low);
  if(bits)mantissa|=1n<<52n;
  return [(high>>>31)?-mantissa:mantissa,bits?bits-1075:-1074];
}
function rationalToDouble(num,den){
  if(num===0n)return 0;
  const negative=num<0n;if(negative)num=-num;
  let e=num.toString(2).length-den.toString(2).length-53,q,r,d;
  const divide=()=>{if(e>=0){d=den<<BigInt(e);q=num/d;r=num%d;}else{d=den;const n=num<<BigInt(-e);q=n/d;r=n%d;}};
  divide();while(q>=1n<<53n){e++;divide();}while(q<1n<<52n){e--;divide();}
  if(r*2n>d||r*2n===d&&(q&1n))q+=1n;
  if(q===1n<<53n){q>>=1n;e++;}
  const value=Number(q)*2**e;return negative?-value:value;
}
export function exactMean(values){
  const parts=values.map(exact),low=Math.min(...parts.map(([,e])=>e));
  const total=parts.reduce((sum,[m,e])=>sum+(m<<BigInt(e-low)),0n);
  return low>=0?rationalToDouble(total<<BigInt(low),BigInt(values.length)):rationalToDouble(total,BigInt(values.length)<<BigInt(-low));
}

// --- Section 11 readiness: exact port of sync.py (readiness v11.13) ---
// Inputs keep sync.py's argument shapes so the same JSON replays through the real
// sync.py. Numbers follow JSON semantics: an integer-valued input is a Python int,
// anything else a float, so f-strings print as sync.py prints them for that JSON.
const truthy=value=>value!==null&&value!==undefined&&value!==0&&value!==false&&value!=='';
const isFloat=value=>typeof value==='number'&&!Number.isInteger(value);
// Python str() of a number: an integer-valued float prints with ".0"; None prints None.
const pyNum=(value,float=isFloat(value))=>value===null||value===undefined?'None':float&&Number.isInteger(value)?value.toFixed(1):String(value);
const statusIs=(signal,...states)=>states.includes(signal?.status);
// sync.py _is_valid_hrv, _count_hrv_low_days and _count_rhr_high_days.
const syncValidHrv=value=>value!==null&&value!==undefined&&value>=10&&value<=250;
export function countHrvLowDays(wellness7d,baseline){
  const threshold=baseline*0.8;let count=0;
  for(const w of [...wellness7d].reverse()){const hrv=w.hrv??null;if(syncValidHrv(hrv)&&hrv<threshold)count++;else break;}
  return count;
}
export function countRhrHighDays(wellness7d,baseline){
  const threshold=baseline+5;let count=0;
  for(const w of [...wellness7d].reverse()){const rhr=w.restingHR??null;if(rhr!==null&&rhr>=threshold)count++;else break;}
  return count;
}
// Python type of sync.py's baseline round(statistics.mean(values), 1) over the same
// wellness_7d: an int only when every value is an int and the mean is whole.
export const baselineIsFloat=values=>values.some(isFloat)||values.length>0&&!Number.isInteger(exactMean(values));
export const windowBaselineTypes=wellness7d=>({hrv:baselineIsFloat(wellness7d.map(w=>w.hrv??null).filter(syncValidHrv)),rhr:baselineIsFloat(wellness7d.map(w=>w.restingHR??null).filter(truthy))});
// sync.py _generate_alerts, the Recovery Index, HRV and resting HR alerts with
// their sort. ACWR, monotony, strain, durability and TID alerts need training
// data that Peakfade does not record, so they never fire here.
export function generateAlerts(derived,wellness7d){
  const alerts=[],ri=derived.recovery_index??null,riYesterday=derived.recovery_index_yesterday??null,floats=windowBaselineTypes(wellness7d);
  const latestHrv=derived.latest_hrv??null,latestRhr=derived.latest_rhr??null,hrvBase=derived.hrv_baseline_7d??null,rhrBase=derived.rhr_baseline_7d??null;
  if(ri!==null){
    if(ri<0.6)alerts.push({metric:'recovery_index',value:ri,severity:'alarm',threshold:0.6,context:`RI ${pyNum(ri)} < 0.6. Immediate deload required.`,persistence_days:null,tier:1});
    else if(ri<0.7&&riYesterday!==null&&riYesterday<0.7)alerts.push({metric:'recovery_index',value:ri,severity:'warning',threshold:0.7,
      context:`RI ${pyNum(ri)} < 0.7 for 2+ consecutive days (yesterday ${pyNum(riYesterday)}). Monitor — if persists 3+ days, deload review required.`,persistence_days:2,tier:1});
  }
  if(truthy(latestHrv)&&truthy(hrvBase)&&hrvBase>0){
    const change=((latestHrv-hrvBase)/hrvBase)*100;
    if(change<=-20){
      const days=countHrvLowDays(wellness7d,hrvBase),value=pyRound(latestHrv,1),text=pyNum(value,isFloat(latestHrv)),base=pyNum(pyRound(hrvBase,1),floats.hrv||isFloat(hrvBase)),pct=pyNum(pyRound(Math.abs(change),1),true);
      alerts.push(days>2?{metric:'hrv',value,severity:'alarm',threshold:`↓>20% vs baseline (${base})`,context:`HRV ${text} is ${pct}% below baseline, persisting ${days} days.`,persistence_days:days,tier:1}:
        {metric:'hrv',value,severity:'warning',threshold:`↓>20% vs baseline (${base})`,context:`HRV ${text} is ${pct}% below baseline. Monitor — alarm if persists >2 days.`,persistence_days:days,tier:1});
    }
  }
  if(truthy(latestRhr)&&truthy(rhrBase)&&rhrBase>0){
    const change=latestRhr-rhrBase;
    if(change>=5){
      const rhrFloat=floats.rhr||isFloat(rhrBase),days=countRhrHighDays(wellness7d,rhrBase),value=pyRound(latestRhr,1),text=pyNum(value,isFloat(latestRhr)),base=pyNum(pyRound(rhrBase,1),rhrFloat),bpm=pyNum(pyRound(change,1),isFloat(latestRhr)||rhrFloat);
      alerts.push(days>2?{metric:'rhr',value,severity:'alarm',threshold:`↑≥5bpm vs baseline (${base})`,context:`RHR ${text} is ${bpm}bpm above baseline, persisting ${days} days.`,persistence_days:days,tier:1}:
        {metric:'rhr',value,severity:'warning',threshold:`↑≥5bpm vs baseline (${base})`,context:`RHR ${text} is ${bpm}bpm above baseline. Monitor — alarm if persists >2 days.`,persistence_days:days,tier:1});
    }
  }
  // Sort by tier, then severity; Array.prototype.sort is stable like Python's.
  const order={alarm:0,warning:1,info:2};
  return alerts.sort((a,b)=>a.tier-b.tier||(order[a.severity]??3)-(order[b.severity]??3));
}
// sync.py _get_phase_modifiers.
export function phaseModifiers(phase,raceWeekActive){
  if(raceWeekActive)return {amber_threshold:1,tsb_amber:-15,tighten_red:true,modifier_applied:'race_week_tightened'};
  const modifiers={Build:{amber_threshold:3,tsb_amber:-20,tighten_red:false,modifier_applied:'build_loosened'},Taper:{amber_threshold:1,tsb_amber:-15,tighten_red:true,modifier_applied:'taper_tightened'}};
  return Object.hasOwn(modifiers,phase??'')?modifiers[phase]:{amber_threshold:2,tsb_amber:-15,tighten_red:false,modifier_applied:'default'};
}
// sync.py _build_modification: Section 11 training-layer data, never dose advice.
export function buildModification(triggers){
  if(!triggers.length)return {triggers:[],suggested_adjustments:{intensity:'preserve',volume:'preserve',cap_zone:null}};
  const has=name=>triggers.includes(name),sleep=has('sleep'),acwr=has('acwr'),tsb=has('tsb');
  const autonomic=has('hrv')||has('rhr')||has('ri'),load=acwr||tsb,multiple=triggers.length>=2;
  const out=(intensity,volume,cap_zone=null)=>({triggers,suggested_adjustments:{intensity,volume,cap_zone}});
  if(acwr)return out('reduce','reduce','Z2');
  if(multiple)return out('reduce','reduce');
  if(sleep&&!autonomic&&!load)return out('preserve','reduce');
  if(autonomic&&!sleep&&!load)return out('reduce','preserve');
  if(tsb&&!autonomic&&!sleep)return out('preserve','reduce');
  return out('reduce','reduce');
}
// sync.py _compute_readiness_decision, first match wins (P0, P1, P1 modify, P2, P3).
export function computeReadinessDecision(derived,alerts,latestWellness,activities,raceCalendar,currentTsb=null){
  const ri=derived.recovery_index??null,acwrStart=derived.acwr_start_of_day||{},acwr=acwrStart.value??null,acwrAsOf=acwrStart.as_of_date??null,tsb=currentTsb??null;
  const latestHrv=derived.latest_hrv??null,latestRhr=derived.latest_rhr??null,hrvBase=derived.hrv_baseline_7d??null,rhrBase=derived.rhr_baseline_7d??null;
  const phaseDetection=derived.phase_detection??{},currentPhase=phaseDetection.phase??null,phaseDuration=phaseDetection.phase_duration_weeks??null;
  const raceWeekActive=(raceCalendar.race_week??{}).active??false;
  const sleepSecs=latestWellness.sleepSecs??null,sleepHours=truthy(sleepSecs)?pyRound(sleepSecs/3600,2):null,sleepQuality=latestWellness.sleepQuality??null;
  const modifiers=phaseModifiers(currentPhase,raceWeekActive),signals={};
  let hrvDelta=null;
  if(truthy(latestHrv)&&truthy(hrvBase)&&hrvBase>0){
    hrvDelta=pyRound(((latestHrv-hrvBase)/hrvBase)*100,1);
    signals.hrv={status:hrvDelta<=-20?'red':hrvDelta<=-10?'amber':'green',value:pyRound(latestHrv,1),baseline_7d:pyRound(hrvBase,1),delta_pct:hrvDelta};
  }else{
    signals.hrv={status:'unavailable',value:latestHrv,baseline_7d:hrvBase,delta_pct:null};
    if(latestHrv===null&&(latestWellness.hrvSDNN??null)!==null)signals.hrv.reason='rmssd_missing_sdnn_available';
  }
  if(truthy(latestRhr)&&truthy(rhrBase)&&rhrBase>0){
    const delta=pyRound(latestRhr-rhrBase,1);
    signals.rhr={status:delta>=5?'red':delta>=3?'amber':'green',value:pyRound(latestRhr,1),baseline_7d:pyRound(rhrBase,1),delta_bpm:delta};
  }else signals.rhr={status:'unavailable',value:latestRhr,baseline_7d:rhrBase,delta_bpm:null};
  if(sleepHours!==null)signals.sleep={status:sleepHours<5?'red':sleepHours<7?'amber':'green',hours:sleepHours,quality:sleepQuality};
  else signals.sleep={status:'unavailable',hours:null,quality:sleepQuality};
  signals.acwr={status:acwr===null?'unavailable':acwr>=1.5?'red':acwr>=1.3?'amber':'green',value:acwr,scope:'start_of_day',as_of_date:acwrAsOf,current_day_load_included:false};
  const riYesterday=derived.recovery_index_yesterday??null;
  signals.ri=ri===null?{status:'unavailable',value:null,value_yesterday:riYesterday}:
    {status:ri<0.6?'red':ri<0.7&&riYesterday!==null&&riYesterday<0.7?'amber':'green',value:ri,value_yesterday:riYesterday};
  const count=()=>{const n=status=>Object.values(signals).filter(s=>s.status===status).length;return {green:n('green'),amber:n('amber'),red:n('red'),unavailable:n('unavailable')};};
  const named=status=>Object.entries(signals).filter(([,s])=>s.status===status).map(([key])=>key);
  let summary=count(),amberSignals=named('amber');
  const phaseContext=()=>({phase:currentPhase,phase_week:phaseDuration,amber_threshold:modifiers.amber_threshold,modifier_applied:modifiers.modifier_applied});
  const result=(recommendation,priority,race_week_defers,modification,reason,alarm_refs)=>({recommendation,priority,signals,signal_summary:summary,phase_context:phaseContext(),race_week_defers,modification,reason,alarm_refs});
  // P0: safety stop.
  const tier1Alarms=alerts.filter(a=>a.severity==='alarm'&&a.tier===1);
  if(ri!==null&&ri<0.6||tier1Alarms.length){
    const refs=tier1Alarms.map(a=>a.metric),reasons=[];
    if(ri!==null&&ri<0.6)reasons.push(`RI ${pyNum(ri)} < 0.6`);
    if(tier1Alarms.length)reasons.push(`tier-1 alarms: ${refs.join(', ')}`);
    return result('skip',0,false,null,`P0 safety stop. ${reasons.join('; ')}.`,refs);
  }
  // P1: acute overload.
  const skipReasons=[],modifyReasons=[],p1Refs=[];
  const corroborating=['hrv','rhr','sleep','ri'].filter(key=>statusIs(signals[key],'amber','red'));
  if(acwr!==null&&acwr>=1.5&&corroborating.length)skipReasons.push(`start-of-day ACWR ${pyNum(acwr)} (as of ${pyNum(acwrAsOf)}, today's load excluded) >= 1.5, corroborated by ${corroborating.join(', ')}`);
  if(tsb!==null&&tsb< -30&&hrvDelta!==null&&hrvDelta< -10)skipReasons.push(`TSB ${pyNum(tsb)} < -30 with HRV ${pyNum(hrvDelta,true)}% below baseline`);
  const persistent=alerts.filter(a=>a.tier===1&&['warning','alarm'].includes(a.severity)&&a.persistence_days!==null&&a.persistence_days!==undefined&&a.persistence_days>=2);
  if(ri!==null&&ri<0.7&&persistent.length){
    const metrics=persistent.map(a=>a.metric);
    skipReasons.push(`RI ${pyNum(ri)} < 0.7 with persistent alerts: ${metrics.join(', ')}`);p1Refs.push(...metrics);
  }
  if(skipReasons.length)return result('skip',1,false,null,`P1 acute overload. ${skipReasons.join('; ')}.`,p1Refs);
  if(tsb!==null&&tsb< -25&&hrvDelta!==null&&hrvDelta< -10)modifyReasons.push(`TSB ${pyNum(tsb)} < -25 with HRV ${pyNum(hrvDelta,true)}% below baseline`);
  if(modifyReasons.length)return result('modify',1,raceWeekActive,buildModification(amberSignals),`P1 acute overload (modify). ${modifyReasons.join('; ')}.`,[]);
  // P2: accumulated fatigue, after the phase-adjusted TSB signal and the recount.
  signals.tsb=tsb===null?{status:'unavailable',value:null}:{status:tsb< -30?'red':tsb<modifiers.tsb_amber?'amber':'green',value:pyRound(tsb,1)};
  summary=count();amberSignals=named('amber');
  const redSignals=named('red'),{green,amber,red,unavailable}=summary;
  if(red>=2||red>=1&&modifiers.tighten_red)
    return result(red>=2?'skip':'modify',2,raceWeekActive&&red<2,red<2?buildModification([...redSignals,...amberSignals]):null,`P2 signal count. ${red} red (${redSignals.join(', ')}), ${amber} amber (${amberSignals.join(', ')}).`,[]);
  if(red>=1)return result('modify',2,raceWeekActive,buildModification([...redSignals,...amberSignals]),`P2 signal count. 1 red (${redSignals.join(', ')}), ${amber} amber (${amberSignals.join(', ')}).`,[]);
  if(amber>=modifiers.amber_threshold)return result('modify',2,raceWeekActive,buildModification(amberSignals),`P2 signal count. ${amber} amber (${amberSignals.join(', ')}) >= threshold ${modifiers.amber_threshold}.`,[]);
  // P3: green light.
  let reason=`P3 green light. ${green} green, ${amber} amber (threshold ${modifiers.amber_threshold}), ${red} red.`;
  if(unavailable>3)reason+=` Note: ${unavailable} signals unavailable — limited data.`;
  return result('go',3,false,null,reason,[]);
}
const median=values=>{const s=[...values].sort((a,b)=>a-b),m=Math.floor(s.length/2);return s.length%2?s[m]:(s[m-1]+s[m])/2;};
export const formatSeconds=seconds=>{
  if(seconds===null||seconds===undefined)return null;
  const minutes=Math.floor(Math.trunc(seconds)/60),h=Math.floor(minutes/60),m=minutes%60;
  return `${h} h${m?' '+m+' min':''}`;
};
const validHrv=value=>typeof value==='number'&&value>=10&&value<=250;
// Recorded sleep hours as sync.py's sleepSecs (whole seconds, as the sleep pattern
// counts them). 0 seconds is no value, as sync.py reads a falsy sleepSecs.
const sleepSeconds=hours=>{if(typeof hours!=='number'||!Number.isFinite(hours))return null;const seconds=Math.round(hours*3600);return seconds?seconds:null;};
// Section 11 keeps any truthy restingHR; Peakfade only stores positive values.
const validRhr=value=>typeof value==='number'&&Number.isFinite(value)&&value!==0;

// Every wellness row available to this read, deduplicated by ID. The app uses
// its complete Wellness history plus the loaded Recap period rows. As on Wellness (8a), Garmin
// and Intervals.icu values count whenever they are enabled, even while the API is off; values
// imported by keys and AI connections keep following the API switch.
export function signalRows(data){
  const keep=row=>SIGNAL_METRICS.includes(row.metric)&&(data.api_enabled!==false||row.source_kind==='manual'||providerShown(data,row));
  return [...new Map([...(data.wellness_values??[]),...(data.daily_metric_values??[]),...(data.recap_metric_values??[])].filter(keep).map(row=>[row.id,row])).values()];
}
export const hasSignalData=data=>signalRows(data).length>0;

export function signalContext(data,{now=Date.now(),zone=data.settings?.timezone??'UTC'}={}){
  const rows=signalRows(data);
  const index=metricIndex({settings:data.settings,daily_metric_values:rows,metric_sources:data.metric_sources??[],metric_preferences:data.metric_preferences??[],weights:[]},zone);
  // Intervals.icu 2: every day of a window uses the value that day uses under the 140a
  // source rule, whatever its source, so a gap filled by another source, a new main source
  // or a Manual entry does not restart a normal. HRV per type: the first value of that type
  // in the rule's order (as hrvPick does for day D), so rMSSD and SDNN never mix.
  // Intervals.icu 3 (191a): the sleep pattern's nights use the same picks.
  const picks=new Map();
  function dayValue(metric,day,type=null){
    const key=metric+'|'+day+'|'+(type??'');
    if(!picks.has(key)){
      const selection=selectMetric(index,day,metric);
      picks.set(key,metric==='hrv'?(type?selection.alternatives.find(r=>r.hrv_type===type)??null:null):selection.effective);
    }
    return picks.get(key);
  }
  const doses=doseHistory(data.jabs??[],zone,now,data),cache=new Map();
  function baseline(metric,row,day){
    const values=[];
    for(let i=-6;i<=0;i++){
      const value=dayValue(metric,addDays(day,i),metric==='hrv'?row.hrv_type:null);
      if(!value)continue;
      if(metric==='hrv'?validHrv(value.value):validRhr(value.value))values.push(value.value);
    }
    return {baseline_7d:values.length?pyRound(exactMean(values),1):null,baseline_values:values.length};
  }
  function hrvPick(day){
    const selection=selectMetric(index,day,'hrv'),rmssd=selection.alternatives.filter(r=>r.hrv_type==='RMSSD');
    if(selection.effective?.hrv_type==='RMSSD')return {row:selection.effective};
    // Section 11 reads rMSSD only: when a day has both types, rMSSD is used,
    // the first rMSSD value in the source rule's order (alternatives are ordered).
    if(selection.effective&&rmssd.length&&selection.alternatives.some(r=>r.hrv_type==='SDNN'))return {row:rmssd[0],rmssd_used:true};
    if(selection.effective)return {row:selection.effective};
    return {row:null,reason:'not_recorded'};
  }
  // One fixed field order per metric, whatever the outcome.
  const shape=(keys,fields)=>Object.fromEntries(keys.map(key=>[key,fields[key]??(key==='baseline_values'?0:key==='rule'?SECTION11_RULE:null)]));
  const HRV_KEYS=['status','value','baseline_7d','baseline_values','delta_pct','source_id','source_label','hrv_type','rule','reason','persistence_days','persists_over_2_days'];
  const RHR_KEYS=['status','value','baseline_7d','baseline_values','delta_bpm','source_id','source_label','rule','reason','persistence_days','persists_over_2_days'];
  const SLEEP_KEYS=['status','value','source_id','source_label','rule','reason'];
  const RI_KEYS=['status','value','previous_day_value','rule','reason','persistence_days','persists_over_2_days'];
  const from=row=>({value:row.value,source_id:row.source_id,source_label:row.source_label});
  // Section 11 persistence (sync.py _count_hrv_low_days, _count_rhr_high_days):
  // consecutive days from D backwards, each compared with day D's baseline.
  // Peakfade walks calendar days inside D-6..D: a day without a valid value
  // ends the run. Context only; it never changes a colour.
  const run=(day,meets)=>{let count=0;for(let i=0;i>=-6&&meets(addDays(day,i));i--)count++;return count;};
  const persistence=count=>({persistence_days:count,persists_over_2_days:count>2});
  // Each returns {out: public result, raw: recorded value, eligible: colour-eligible baseline}.
  function hrv(day){
    const pick=hrvPick(day);
    if(!pick.row)return {out:shape(HRV_KEYS,{status:'unavailable',reason:pick.reason}),raw:null};
    const row=pick.row,type=row.hrv_type;
    if(!['RMSSD','SDNN'].includes(type))return {out:shape(HRV_KEYS,{status:'unavailable',...from(row),reason:'hrv_type_unknown'}),raw:null};
    const rule=type==='RMSSD'?SECTION11_RULE:SDNN_RULE,base=baseline('hrv',row,day),out={status:'unavailable',...from(row),...base,hrv_type:type,rule};
    if(!validHrv(row.value))return {out:shape(HRV_KEYS,{...out,reason:'outside_valid_range'}),raw:null};
    // Day D's valid value always counts, so the baseline exists; the Peakfade minimum decides a colour.
    if(base.baseline_values<MIN_BASELINE_VALUES)return {out:shape(HRV_KEYS,{...out,reason:MIN_REASON}),raw:row.value,eligible:false};
    const delta=pyRound(((row.value-base.baseline_7d)/base.baseline_7d)*100,1),threshold=base.baseline_7d*0.8;
    const days=run(day,date=>{const value=dayValue('hrv',date,type);return !!value&&validHrv(value.value)&&value.value<threshold;});
    return {out:shape(HRV_KEYS,{...out,value:pyRound(row.value,1),status:delta<=-20?'red':delta<=-10?'amber':'green',delta_pct:delta,
      reason:type==='SDNN'?'rmssd_missing_sdnn_available':pick.rmssd_used?'rmssd_used_over_sdnn':null,...persistence(days)}),raw:row.value,eligible:true};
  }
  function rhr(day){
    const selection=selectMetric(index,day,'resting_hr'),row=selection.effective;
    if(!row)return {out:shape(RHR_KEYS,{status:'unavailable',reason:'not_recorded'}),raw:null};
    const base=baseline('resting_hr',row,day),out={status:'unavailable',...from(row),...base};
    if(!validRhr(row.value))return {out:shape(RHR_KEYS,{...out,reason:'outside_valid_range'}),raw:null};
    if(base.baseline_values<MIN_BASELINE_VALUES)return {out:shape(RHR_KEYS,{...out,reason:MIN_REASON}),raw:row.value,eligible:false};
    const delta=pyRound(row.value-base.baseline_7d,1),threshold=base.baseline_7d+5;
    const days=run(day,date=>{const value=dayValue('resting_hr',date);return !!value&&typeof value.value==='number'&&value.value>=threshold;});
    return {out:shape(RHR_KEYS,{...out,value:pyRound(row.value,1),status:delta>=5?'red':delta>=3?'amber':'green',delta_bpm:delta,...persistence(days)}),raw:row.value,eligible:true};
  }
  function sleep(day){
    const selection=selectMetric(index,day,'sleep_hours'),row=selection.effective;
    if(!row)return shape(SLEEP_KEYS,{status:'unavailable',reason:'not_recorded'});
    const seconds=sleepSeconds(row.value);
    if(seconds===null)return shape(SLEEP_KEYS,{status:'unavailable',...from(row),reason:'outside_valid_range'});
    // sync.py: round(sleepSecs / 3600, 2), so the colour matches the readiness sleep signal.
    const hours=pyRound(seconds/3600,2);
    return shape(SLEEP_KEYS,{status:hours<5?'red':hours<7?'amber':'green',...from(row)});
  }
  function recovery(day,hrvResult,rhrResult){
    const h=hrvResult.out,r=rhrResult.out,rule=h.hrv_type==='SDNN'?SDNN_RULE:SECTION11_RULE;
    if(hrvResult.raw===null||rhrResult.raw===null)return shape(RI_KEYS,{status:'unavailable',rule,reason:'needs_hrv_and_resting_hr'});
    // Both baselines must be colour-eligible (Peakfade minimum) before an RI.
    if(!hrvResult.eligible||!rhrResult.eligible)return shape(RI_KEYS,{status:'unavailable',rule,reason:MIN_REASON});
    const ratio=(hv,rv)=>{const hr=hv/h.baseline_7d,rr=rv/r.baseline_7d;return rr>0?pyRound(hr/rr,2):null;};
    // Day D-k uses D-k's own values (HRV of day D's type) against day D baselines:
    // k=1 is the round-1 previous-day method, k=2..6 extend it for persistence.
    const ratioOn=date=>{const yh=dayValue('hrv',date,h.hrv_type),yr=dayValue('resting_hr',date);
      return yh&&validHrv(yh.value)&&yr&&validRhr(yr.value)?ratio(yh.value,yr.value):null;};
    const value=ratio(hrvResult.raw,rhrResult.raw),previous=ratioOn(addDays(day,-1));
    if(value===null)return shape(RI_KEYS,{status:'unavailable',previous_day_value:previous,rule,reason:'needs_hrv_and_resting_hr'});
    const days=run(day,date=>{const v=date===day?value:ratioOn(date);return v!==null&&v<0.7;});
    return shape(RI_KEYS,{status:value<0.6?'red':value<0.7&&previous!==null&&previous<0.7?'amber':'green',value,previous_day_value:previous,rule,...persistence(days)});
  }
  // Port of sync.py _build_sleep_context for day D, without its sync-clock
  // alignment check: each historical day is read against its own nights.
  // 191a (Intervals.icu 3): each night uses the value that night uses under the 140a
  // source rule, whatever its source, as the normals do. source_id and source_label
  // still name day D's own sleep value.
  function sleepPattern(day){
    const selected=dayValue('sleep_hours',day),source=selected?.source_id??null;
    const nights=[];
    for(let i=-34;i<=0;i++){
      const date=addDays(day,i),pick=dayValue('sleep_hours',date);let value,reason=null,status='missing';
      if(pick){value=pick.value;status='observed';}
      let seconds=null;
      if(status==='observed'){
        if(typeof value!=='number')[status,reason]=['invalid','nonnumeric_duration'];
        else if(!Number.isFinite(value))[status,reason]=['invalid','nonfinite_duration'];
        else{seconds=Math.round(value*3600);if(!(seconds>0&&seconds<=86400))[status,reason,seconds]=['invalid','out_of_range_duration',null];}
      }
      nights.push({date,seconds,status,reason});
    }
    const coverage=part=>({start:part[0].date,end:part.at(-1).date,observed_nights:part.filter(n=>n.status==='observed').length,expected_nights:part.length,
      missing_dates:part.filter(n=>n.status==='missing').map(n=>n.date),invalid_dates:part.filter(n=>n.status==='invalid').map(n=>({date:n.date,reason:n.reason}))});
    const referenceNights=nights.slice(0,28),recentNights=nights.slice(28),reference=coverage(referenceNights),recent=coverage(recentNights);
    const mid=reference.observed_nights===28?median(referenceNights.map(n=>n.seconds)):null;
    reference.median_seconds=mid;reference.median_formatted=formatSeconds(mid);
    const comparable=mid!==null;
    for(const night of recentNights)night.below=comparable&&night.status==='observed'?night.seconds<mid:null;
    recent.below_reference_nights=comparable?recentNights.filter(n=>n.below===true).length:null;
    const mean=recent.observed_nights===7?exactMean(recentNights.map(n=>n.seconds)):null;
    recent.mean_seconds=mean;recent.mean_formatted=formatSeconds(mean);
    const latest=recentNights.slice(-3),complete=latest.every(n=>n.status==='observed');
    let repeat=null,run=null,boundary=null,difference=null;const runDates=[];
    if(comparable&&complete){
      difference=latest.reduce((sum,n)=>sum+(mid-n.seconds),0);
      repeat=latest.every(n=>n.below)&&difference>=3600;run=0;
      for(const night of [...recentNights].reverse()){
        if(night.status!=='observed'){boundary=night.status;break;}
        if(!night.below){boundary='observed_not_below';break;}
        run++;runDates.unshift(night.date);
      }
      if(run===7)boundary='window_start';
    }
    Object.assign(recent,{latest_three_difference_sum_seconds:difference,consecutive_observed_below_reference:run,run_formatted:run===7?'at least 7':run!==null?String(run):null,run_dates:runDates,run_boundary:boundary});
    let reason=mid===null?'incomplete_reference':!complete?'incomplete_latest_three':null,status=reason?'not_assessed':'assessed';
    if(!reason&&recent.observed_nights<7)[status,reason]=['partial_recent','partial_recent_window'];
    return {calculation:SIGNAL_THRESHOLDS.sleep_pattern.calculation,status,reason,confidence:'low',affects_colour:false,repeat_context:repeat,
      source_id:source,source_label:selected?.source_label??null,reference,recent};
  }
  // Section 11 readiness inputs for day D in sync.py's argument shapes, from the
  // signals above: Peakfade's minimum gives no baseline (so no colour, RI or
  // alert), and each window holds each day's value of one HRV type (rMSSD or SDNN).
  function readinessInputs(date,h,r,sleepSignal,ri){
    const latest_hrv=h.raw,latest_rhr=r.raw,hrv_baseline_7d=h.eligible?h.out.baseline_7d:null,rhr_baseline_7d=r.eligible?r.out.baseline_7d:null;
    const derived_metrics={latest_hrv,latest_rhr,hrv_baseline_7d,rhr_baseline_7d,recovery_index:ri.value,recovery_index_yesterday:ri.previous_day_value};
    // wellness_7d: one record per calendar day D-6..D, so sync.py's run counters see
    // Peakfade's calendar persistence (a day without a value ends the run). Each day
    // holds the same per-day values as the normals above.
    const wellness_7d=[];
    for(let i=-6;i<=0;i++){
      const d=addDays(date,i),hv=h.out.source_id&&h.out.hrv_type?dayValue('hrv',d,h.out.hrv_type):null,rv=r.out.source_id?dayValue('resting_hr',d):null;
      wellness_7d.push({id:d,hrv:hv&&typeof hv.value==='number'?hv.value:null,restingHR:rv&&typeof rv.value==='number'?rv.value:null});
    }
    return {derived_metrics,alerts_args:{wellness_7d,tss_7d_total:0,tss_28d_total:0},latest_wellness:{sleepSecs:sleepSignal.status==='unavailable'?null:sleepSeconds(sleepSignal.value)},activities:[],race_calendar:{},current_tsb:null};
  }
  // Peakfade layer: labelled reasons on unavailable signals, the no-signals rule
  // and Body status. The sync.py output itself is left as computed.
  function readiness(inputs,h,r){
    const alerts=generateAlerts(inputs.derived_metrics,inputs.alerts_args.wellness_7d);
    const decision=computeReadinessDecision(inputs.derived_metrics,alerts,inputs.latest_wellness,inputs.activities,inputs.race_calendar,inputs.current_tsb);
    const signals=Object.fromEntries(Object.entries(decision.signals).map(([key,value])=>[key,{...value}]));
    for(const key of ['acwr','tsb'])if(signals[key])signals[key].reason=NO_LOAD_REASON;
    for(const [key,result] of [['hrv',h],['rhr',r]])if(signals[key].status==='unavailable'&&result.out.reason===MIN_REASON&&!signals[key].reason)signals[key].reason=MIN_REASON;
    const none=decision.signal_summary.green+decision.signal_summary.amber+decision.signal_summary.red===0;
    const readiness_decision=none?{...decision,recommendation:null,priority:null,signals,modification:null,reason:NO_SIGNALS_REASON,alarm_refs:[]}:{...decision,signals};
    // 149a: the 7-day normals still building (a value on D, fewer than 3 valid values in
    // D-6..D of its HRV type). A signal that is not recorded or out of range never
    // counts. Pending when one is building and (a) Section 11's result is in PENDING_REPLACES,
    // or (b, 153b) every readiness signal is unavailable; with nothing building, no signals
    // stays no result. On (b) readiness_decision keeps the no-signals result.
    const building=[['hrv',h],['resting_hr',r]].filter(([,result])=>result.out.reason===MIN_REASON).map(([metric,result])=>({metric,baseline_values:result.out.baseline_values,needed:MIN_BASELINE_VALUES}));
    const pending=building.length>0&&(none||PENDING_REPLACES.includes(decision.recommendation));
    const rules=[...(h.out.reason===MIN_REASON||r.out.reason===MIN_REASON?[MIN_RULE]:[]),...(h.raw!==null&&h.out.rule===SDNN_RULE?[SDNN_RULE]:[]),...(pending?[PENDING_RULE]:[]),...(none?[NO_SIGNALS_RULE]:[])];
    const body_status=pending?{name:BODY_STATUS_NAME,level:null,status:'pending',reason:PENDING_REASON,building,peakfade_rules:rules}:
      {name:BODY_STATUS_NAME,level:none?null:BODY_STATUS_LEVELS[decision.recommendation],status:none?'unavailable':'available',reason:none?NO_SIGNALS_REASON:null,peakfade_rules:rules};
    return {body_status,readiness_decision,alerts};
  }
  const inputCache=new Map();
  function day(date){
    if(cache.has(date))return cache.get(date);
    const h=hrv(date),r=rhr(date),sleepSignal=sleep(date),ri=recovery(date,h,r),inputs=readinessInputs(date,h,r,sleepSignal,ri);
    const out={...SIGNAL_METHOD,sleep_hours:sleepSignal,hrv:h.out,resting_hr:r.out,ri,sleep_pattern:sleepPattern(date),dose_context:doseContext(doses,date),...readiness(inputs,h,r)};
    inputCache.set(date,inputs);cache.set(date,out);return out;
  }
  // The sync.py-shaped inputs behind a day's readiness (vectors and tests).
  const inputsFor=date=>{day(date);return inputCache.get(date);};
  return {day,inputs:inputsFor,index,rows};
}
// The signals whose recorded values entered a day's readiness inputs (sleep
// seconds, HRV, resting HR), for the "Includes data from Garmin" line and
// derived_from_garmin on Body status.
export function bodyStatusSources(signals){
  const used=signals?.readiness_decision?.signals;if(!used)return [];
  return [[used.sleep?.hours,signals.sleep_hours],[used.hrv?.value,signals.hrv],[used.rhr?.value,signals.resting_hr]].filter(([value,signal])=>value!==null&&value!==undefined&&signal?.source_id).map(([,signal])=>signal);
}

// One formatter per read: the same local date as planner.localDate, without
// constructing an Intl formatter for every logged dose.
export function localDater(zone){
  const format=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
  return at=>{const p=Object.fromEntries(format.formatToParts(new Date(at)).filter(part=>part.type!=='literal').map(part=>[part.type,part.value]));return `${p.year}-${p.month}-${p.day}`;};
}
// Logged doses (never planned ones), dated in the person's time zone and
// counted the same way as calendar_days_since_last_dose.
function doseHistory(jabs,zone,now,data){
  const groups=new Map(),dateOf=localDater(zone);
  for(const jab of jabs){
    // Grouped by the dose's stored substance, a combination product's first component. Each dose keeps its product
    // (logs.js productOf: semaglutide for Wegovy and Ozempic, semaglutide+cagrilintide for CagriSema and Glemway).
    const parts=componentsOf(data,jab),medication=parts[0];if(!medication)continue;
    const dateOnly=validDate(jab.occurred_at),at=Date.parse(jab.occurred_at);
    if(!dateOnly&&!(Number.isFinite(at)&&at<=now))continue;
    const date=dateOnly?jab.occurred_at:dateOf(at);if(!validDate(date))continue;
    if(!groups.has(medication))groups.set(medication,[]);
    groups.get(medication).push({id:String(jab.id),at,date,dose:Number(jab.dose),jab,parts,product:parts.join('+')});
  }
  for(const list of groups.values())list.sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
  return groups;
}
// Daily tablets would show "dose day" every day. Only medicines whose logged
// doses are spaced at least two calendar days apart get dose context.
// dose-api-1 (Glemway/CagriSema step 8, Daniel's P20): a row is keyed by the product of its latest dose, and a
// change of product inside D-6..D is its own product_change. Only CagriSema and Glemway have a product key of their
// own (semaglutide+cagrilintide, with components and dose_basis per_component on the row), so every other history,
// Wegovy to Ozempic included, has its substance as key and no product_change, exactly as before.
function doseContext(groups,day){
  const out=[];
  for(const [,list] of groups){
    const upTo=list.filter(d=>d.date<=day);if(!upTo.length)continue;
    const last=upTo.at(-1),days=dateDistance(last.date,day);if(days>34)continue;
    const dates=[...new Set(upTo.map(d=>d.date))].slice(-5);
    if(dates.length>=2&&median(dates.slice(1).map((date,i)=>dateDistance(dates[i],date)))<2)continue;
    const start=addDays(day,-6);let change=null,changed=null,product=null;
    for(let i=1;i<upTo.length;i++)if(upTo[i].date>=start&&upTo[i].dose!==upTo[i-1].dose){change={date:upTo[i].date,previous_dose:upTo[i-1].dose,dose:upTo[i].dose,unit:upTo[i].jab.dose_unit??'mg'};changed=upTo[i];}
    for(let i=1;i<upTo.length;i++)if(upTo[i].date>=start&&upTo[i].product!==upTo[i-1].product)product={date:upTo[i].date,previous_medication_id:medicationOf(upTo[i-1].jab),previous_dose:upTo[i-1].dose,medication_id:medicationOf(upTo[i].jab),dose:upTo[i].dose,unit:upTo[i].jab.dose_unit??'mg'};
    // change_dose (app only, like last_dose): the dose of an amount change whose product is not the latest dose's.
    out.push({medication_id:last.product,...(last.parts.length>1?{components:last.parts,dose_basis:'per_component'}:{}),...(last.jab.dose_unit==='IU'?{dose_unit:'IU'}:{}),last_dose_id:last.id,last_dose_date:last.date,days_since_last_dose:days,dose_change:change,...(product?{product_change:product}:{}),affects_colour:false,last_dose:last.jab,
      ...(changed&&changed.product!==last.product?{change_dose:changed.jab}:{})});
  }
  return out;
}
// Public projection: the internal last_dose entry stays with the app renderer.
export function publicSignals(signals){
  if(!signals)return null;
  return {...signals,dose_context:signals.dose_context.map(({last_dose,change_dose,...row})=>row)};
}
// Section 11's combined result per day D, as sync.py computes it for its latest day.
export const READINESS_METADATA=freeze({method:'section11_readiness_decision',source:'sync.py _compute_readiness_decision, _generate_alerts (RI, HRV, resting HR), _get_phase_modifiers, _build_modification',
  day:'D plays the role of sync.py\'s latest day; baselines, Recovery Index and persistence use D-6..D as the signals above',
  fields:'readiness_decision has Section 11\'s fields: recommendation (go, modify, skip), priority (0-3), signals (hrv, rhr, sleep, acwr, ri; tsb from the P2 step on), signal_summary, phase_context, race_week_defers, modification, reason, alarm_refs. alerts has Section 11\'s alert objects.',
  ladder:{P0:'Skip: RI < 0.6 or any tier-1 alarm (HRV or resting HR off for more than 2 days)',P1:'Skip: RI < 0.7 with a tier-1 warning or alarm persisting 2 or more days (the ACWR and TSB branches need training load)',
    P2:'Skip with 2 or more red; Modify with 1 red or with amber count >= amber_threshold (2)',P3:'Go; the reason notes limited data when more than 3 of the 6 signals are unavailable'},
  signals:{hrv:'delta_pct <= -20 red, <= -10 amber',rhr:'delta_bpm >= 5 red, >= 3 amber',sleep:'hours < 5 red, < 7 amber',ri:'< 0.6 red; < 0.7 on D and D-1 amber',tsb_acwr:'always unavailable with reason '+NO_LOAD_REASON+': Peakfade records no training load, so their branches never fire'},
  alerts:{recovery_index:'alarm below 0.6; warning below 0.7 on D and D-1 (persistence_days 2)',hrv:'below baseline by 20% or more: warning, alarm when persisting more than 2 days',rhr:'5 bpm or more above baseline: warning, alarm when persisting more than 2 days',tier:1},
  phase:'null, so the default modifiers apply: amber threshold 2, no tightening, race_week_defers false',
  summary:'signal_summary counts after the TSB recount from P2 on; P0 and P1 results carry no tsb and count 5 signals, as sync.py returns them',
  modification:'Section 11\'s training-layer data, relevant only when the person trains. Never use it for doses, timing or treatment changes.',
  numbers:'In reason, context and threshold texts, recorded values print as JSON numbers load in Python (integer-valued as int) and a baseline prints as a float whenever sync.py\'s mean over the same 7 values would be a float, so the texts match sync.py for the same values',
  body_status:{name:BODY_STATUS_NAME,meaning:'Peakfade\'s name for Section 11\'s readiness_decision',levels:{good:'go',watch:'modify',strain:'skip'},unavailable:'level null, status unavailable, reason '+NO_SIGNALS_REASON+' when every signal is unavailable and no 7-day normal is building (Peakfade rule '+NO_SIGNALS_RULE+')',
    pending:'level null, status pending, reason '+PENDING_REASON+' when HRV or resting HR has a value on D but fewer than 3 valid values in D-6..D and the result is go or every signal is unavailable (Peakfade rule '+PENDING_RULE+'); building lists each such metric with baseline_values and needed (3); readiness_decision is unchanged'}});
export const SIGNAL_METADATA=freeze({...SIGNAL_METHOD,name:SIGNAL_NAME,reference:SECTION11_REFERENCE,thresholds:SIGNAL_THRESHOLDS,readiness:READINESS_METADATA,
  rules:{[SECTION11_RULE]:'Section 11 wellness rule (rMSSD HRV, resting HR, sleep hours).',[SDNN_RULE]:'Peakfade rule: SDNN HRV with the same thresholds against an SDNN-only baseline, also in readiness. Not a Section 11 value and not comparable with rMSSD.',
    [MIN_RULE]:'Peakfade rule: HRV and resting HR need at least 3 valid values in D-6..D before a colour (reason baseline_below_peakfade_minimum). Section 11 sets no minimum. Readiness then has no baseline for that signal, so no colour, Recovery Index or alert.',
    [PENDING_RULE]:'Peakfade rule: while HRV or resting HR has a value on D but fewer than 3 valid values in D-6..D, a Body status that would be Good, or no result because every signal is unavailable, is Pending (level null, status pending, reason baseline_building). Watch and Strain stay; readiness_decision is unchanged.',
    [NO_SIGNALS_RULE]:'Peakfade rule: when every readiness signal is unavailable there is no result: recommendation and priority null, reason no_signals, Body status level null. Never Good or go.'},
  // Ids that earlier replies carried, so a client that kept one still finds what it meant.
  retired_rules:{[SAME_SOURCE_RULE]:'No longer applied since 22 Nov 2026 and no longer listed in peakfade_rules. It compared values only within one source. Each day of a 7-day window now uses the value that day uses under the source rule, from any source; rMSSD and SDNN HRV still never mix.'},
  statuses:{green:'within the person\'s normal',amber:'a bit off the person\'s 7-day normal: some caution, never a reason to override a plan',red:'well off the person\'s 7-day normal',unavailable:'missing or not assessable; never green or normal'},
  notes:['Derived on read from recorded values; nothing is stored.','Each day uses one value per measurement: a Manual value if there is one, otherwise the main source, otherwise the other automatic sources in the order they were connected. Baselines, persistence, the previous-day Recovery Index and the sleep pattern use each earlier day\'s value under the same rule, whatever its source; rMSSD and SDNN HRV never mix.','Dose context and the sleep pattern are context that may explain a likely cause and never change a colour or the Body status.','persistence_days is Section 11 persistence context and never changes a colour.','The person\'s own feel counts.','Body status is Peakfade\'s name for Section 11\'s readiness_decision (Good, Watch, Strain for go, modify, skip). modification is Section 11\'s training-layer data, relevant only when the person trains.','Not medical advice; never dose, timing or treatment advice.']});
