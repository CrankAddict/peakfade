// MCP-only projection. The REST objects and shared calculators are inputs,
// never mutated. Empty fields and storage metadata have no AI read meaning.
import { localISO } from './export.js';
import { localDate } from '../public/lib/planner.js';
import { levelDecimals } from '../public/lib/catalog.js';
import { kgToUnit } from '../public/lib/logs.js';
import { REMINDER_TEXTS } from '../public/lib/reminders.js';
import { SIGNAL_METHOD,SECTION11_REFERENCE,SECTION11_RULE,NO_LOAD_REASON } from '../public/lib/wellness-signals.js';
export const MCP_SECTIONS=Object.freeze(['metrics','doses','check_ins','side_effects','estimates','records']);
export const compactBytes=value=>new TextEncoder().encode(JSON.stringify(value)).length;
const internal=new Set(['user_id','api_sort_time','created_at','updated_at','first_saved_at','provider_revision','provider_event_id','answer_version']);
const empty=value=>value===null||value===undefined||value===''||Array.isArray(value)&&!value.length;
export const wants=(options,section)=>!options?.include||options.include.includes(section);
export function compactRecord(value,{zone='UTC',day,write=true}={}){
  if(Array.isArray(value))return value.map(v=>compactRecord(v,{zone,day,write}));
  if(!value||typeof value!=='object')return value;
  const out={};
  for(const [key,item] of Object.entries(value)){
    if(internal.has(key)||empty(item)||key==='id'&&!write)continue;
    if(key==='text_index'&&REMINDER_TEXTS[item]!==undefined){out.reminder_text=REMINDER_TEXTS[item];continue;}
    if(['timezone','entry_timezone'].includes(key)&&item===zone)continue;
    if(['quick','manual_override','date_only','time_not_set','moved','clock_gap','overridden','custom'].includes(key)&&!item)continue;
    if(key==='planned_dose'&&item===value.dose||key==='at'&&typeof item==='number'&&item===Date.parse(value.scheduled_at)||key==='original_at'&&!value.moved&&item===value.at)continue;
    if(key==='source'&&item==='manual')continue;
    if(['before_json','after_json'].includes(key)&&typeof item==='string'){
      out[key]=compactRecord(JSON.parse(item),{zone,write});continue;
    }
    if(key==='original_value'&&item===value.value&&value.original_unit===value.unit||key==='original_unit'&&item===value.unit&&value.original_value===value.value)continue;
    if(['local_date','entry_date'].includes(key)&&item===day)continue;
    if(key==='occurred_at'&&value.date_only||key==='occurred_at'&&value.time_not_set)continue;
    if(key==='occurred_at'||key==='observed_at'||key==='scheduled_at'){
      const local=localISO(typeof item==='number'?new Date(item).toISOString():item,zone).replace(/:00\.000(?=[+-])/, '').replace(/\.000(?=[+-])/, '');out[key==='occurred_at'?'time':key]=day&&local.startsWith(day+'T')?local.slice(11):local;continue;
    }
    const next=compactRecord(item,{zone,write});if(!empty(next)&&!(typeof next==='object'&&!Array.isArray(next)&&!Object.keys(next).length))out[key]=next;
  }
  return out;
}
const recordDay=(row,zone)=>row.local_date??(row.date_only?row.entry_date:null)??(row.occurred_at?localDate(Date.parse(row.occurred_at),zone):row.scheduled_at?localDate(Date.parse(row.scheduled_at),zone):null);
const metricValue=row=>[row.value,row.unit,row.hrv_type??row.type??null];
export function compactMetric(selection,options={}){
  const {effective,alternatives=[],status}=selection;
  if(!alternatives.length&&!effective)return undefined;
  // 140a: a day always has its value; sources are named when the day has several.
  const label=alternatives.length>1;
  const row=value=>{
    const out=compactRecord(value,options);
    for(const key of ['metric','local_date','source_kind','manual_weight'])delete out[key];
    // Garmin (provider) values always keep their attribution, even as the only source.
    if(!label&&value.source_kind!=='provider')delete out.source_label;
    if(!options.write)delete out.source_id;
    // Imported metrics can be deleted by source/metric/day; their storage ID
    // is never an update selector. Manual metric IDs remain editable.
    if(value.source_kind!=='manual')delete out.id;
    if(value.manual_weight){Object.assign(out,compactRecord(value.manual_weight,options),{value:value.value,unit:value.unit});delete out.kg;delete out.date_only;}
    return out;
  };
  const out=effective?row(effective):{status};
  const isEffective=a=>a===effective||effective&&a.id===effective.id&&a.source_id===effective.source_id;
  const different=alternatives.filter(a=>!isEffective(a)&&(!effective||JSON.stringify(metricValue(a))!==JSON.stringify(metricValue(effective))));
  if(different.length)out.alternatives=different.map(row);
  // Equal alternatives carry no second health value, but retain distinct
  // labels and deletion selectors in one identity list.
  const equal=alternatives.filter(a=>!isEffective(a)&&effective&&JSON.stringify(metricValue(a))===JSON.stringify(metricValue(effective)));
  if(equal.length)out.equal_sources=equal.map(a=>{const same=row(a);for(const key of ['value','unit','hrv_type','type'])delete same[key];return same;});
  return out;
}
const metricKeys={weight:'weight_kg',sleep_hours:'sleep_h',hrv:'hrv_ms',resting_hr:'resting_hr_bpm'};
function metricRecords(measurements,options){
  const records=[],groups=new Map();
  const add=(metric,value,selection)=>{
    const {value:number,unit,hrv_type,alternatives,equal_sources,...metadata}=value;
    const key=(selection?selection+'_':'')+metricKeys[metric],fields={...(number===undefined?{metric}:{}),...(number===undefined?{}:{[key]:number}),...(hrv_type?{[selection?selection+'_hrv_type':'hrv_type']:hrv_type}:{})};
    const row={...metadata,...fields};
    const {source_label,...identity}=metadata,groupKey=JSON.stringify(identity),prior=groups.get(groupKey);
    if(number!==undefined&&prior&&!Object.hasOwn(prior,key)&&(!source_label||!prior.source_label||source_label===prior.source_label))Object.assign(prior,fields,...(source_label?[{source_label}]:[]));
    else {records.push(row);if(number!==undefined)groups.set(groupKey,row);}
  };
  for(const [metric,selection] of Object.entries(measurements??{})){
    const row=compactMetric(selection,options);if(!row)continue;add(metric,row);
    for(const alternative of row.alternatives??[])add(metric,alternative,'alternative');
    for(const equal of row.equal_sources??[])add(metric,{value:row.value,unit:row.unit,hrv_type:row.hrv_type,...equal},'equal_source');
  }
  return records;
}
// Wellness signals: the REST block without storage IDs, default rules or empty
// fields. A day with no HRV, resting HR or sleep value carries no block.
export const SIGNAL_METADATA_COMPACT=Object.freeze({...SIGNAL_METHOD,reference:SECTION11_REFERENCE,
  rules:Object.freeze({baseline_7d:'mean of the values the days D-6..D use, day included, each day\'s value from whichever source the source rule picks that day (HRV of the same type: rMSSD and SDNN never mix); Section 11 sets no minimum count',
    minimum_baseline_values:'Peakfade rule, not Section 11: HRV and resting HR need at least 3 valid values in D-6..D before a colour; with 1 or 2 the status is unavailable with reason baseline_below_peakfade_minimum and baseline_values shows the count',
    hrv:'delta_pct <= -20 red, <= -10 amber, valid 10-250 ms; rMSSD is Section 11; rule peakfade_sdnn_extension means SDNN against an SDNN-only baseline, not a Section 11 value and not comparable with rMSSD',
    resting_hr:'delta_bpm >= 5 red, >= 3 amber',sleep_hours:'< 5 red, < 7 amber',
    ri:'Recovery Index: < 0.6 red; amber only when < 0.7 today and on the previous day; needs both baselines at the Peakfade minimum',
    persistence:'Section 11 persistence, context only: persistence_days counts consecutive days back from D within D-6..D against day D baseline (HRV below 0.8 x baseline, resting HR at or above baseline + 5, RI below 0.7); persists_over_2_days when more than 2; a missing day ends the run',
    sleep_pattern:'low-confidence context: latest three nights each below the 28-night median and together >= 3600 s short; never a colour',
    dose_context:'calendar days since the latest logged dose, for medicines dosed less often than daily; context only, never changes a colour'}),
  meaning:'Amber is a bit off the person\'s own 7-day normal: caution, not a reason to override a plan. The person\'s own feel counts. Unavailable is never normal. Not medical advice.',
  omitted:'rule is section11 unless stated; value, source and HRV type are those of the day\'s metrics record unless stated; baseline_values is 7 unless stated; persistence_days is 0 unless stated and persists_over_2_days appears only when true; ri previous_day_value appears when ri is below 0.7; sleep_pattern coverage is complete (28 and 7 nights) unless stated; a day without signals has no HRV, resting HR or sleep value'});
// dose-api-1 (Glemway/CagriSema step 8): the dose-context rule as read while the combination switch is on.
export const COMBINATION_DOSE_CONTEXT_RULE='medication_id is the product of the latest dose: semaglutide+cagrilintide for CagriSema or Glemway, with components, whose amounts are each ingredient\'s; product_change is the latest change of product in D-6..D, for example Wegovy to Glemway (Wegovy to Ozempic is one product)';
const COMBINATION_SIGNAL_METADATA_COMPACT=Object.freeze({...SIGNAL_METADATA_COMPACT,rules:Object.freeze({...SIGNAL_METADATA_COMPACT.rules,dose_context:SIGNAL_METADATA_COMPACT.rules.dose_context+'; '+COMBINATION_DOSE_CONTEXT_RULE})});
// Body status 1: sent as signal_metadata.readiness on the first page of a read, like
// chart_guide, so dense pages keep their counts. REST /v1 carries the full objects.
export const READINESS_METADATA_COMPACT=Object.freeze({body_status:'Body status is Peakfade\'s name for Section 11\'s readiness_decision: level good, watch or strain for go, modify or skip; level null, status unavailable, reason no_signals when every signal is unavailable and nothing is building (Peakfade rule peakfade_no_signals); level null, status pending, reason baseline_building instead of good or of no result while an HRV or resting HR 7-day normal is still building, with building listing metric and baseline_values of the 3 needed (Peakfade rule peakfade_pending_baseline; readiness_decision unchanged).',
  modification:'Section 11 training-layer data, relevant only when the person trains; never for doses, timing or treatment changes.',
  omitted:`readiness_decision is left out when body_status is good at priority 3 without the limited-data note (reason: P3 green light with the counts) and when body_status has no result. Inside it: signals has this day's hrv, resting_hr (rhr), sleep_hours (sleep) and ri statuses, with acwr and tsb unavailable (${NO_LOAD_REASON}; tsb from P2 on); signal_summary counts them; phase_context {phase: null, phase_week: null, amber_threshold: 2, modifier_applied: default}; race_week_defers false; modification null and alarm_refs [] unless stated. body_status name is Body status. Its peakfade_rules are shown where they apply: peakfade_sdnn_extension as hrv and ri rule; peakfade_minimum_baseline as hrv or resting_hr reason baseline_below_peakfade_minimum; peakfade_no_signals as reason no_signals; peakfade_pending_baseline as status pending. derived_from_garmin on signals covers body_status.`});
// Value, source and HRV type repeat the day's selected measurement; they stay
// whenever the signal used a different value (for example rMSSD over SDNN).
const signalMetric=(value,selected)=>{
  const same=selected&&selected.source_id===value.source_id&&(selected.hrv_type??null)===(value.hrv_type??null),out={};
  for(const [key,item] of Object.entries(value)){
    if(item===null||item===undefined||key==='source_id'||key==='rule'&&item===SECTION11_RULE||key==='baseline_values'&&(value.baseline_7d===null||item===7))continue;
    if(key==='previous_day_value'&&!(value.value<0.7))continue;
    if(key==='persistence_days'&&item===0||key==='persists_over_2_days'&&item===false)continue;
    if(same&&(['source_label','hrv_type'].includes(key)||key==='value'&&item===selected.value))continue;
    out[key]=item;
  }
  return out;
};
// Body status and Section 11's readiness_decision: the REST block without the
// values that repeat this day's signals or are the same on every day. Each left-out
// field is named, with its value, in SIGNAL_METADATA_COMPACT.readiness.omitted.
function compactReadiness(signals){
  const {level,status,reason}=signals.body_status,d=signals.readiness_decision;
  // Body status 5: Pending names the building normals; needed is always 3 (stated in the metadata).
  const body_status={level,...(status==='available'?{}:{status,reason}),...(status==='pending'?{building:signals.body_status.building.map(({metric,baseline_values})=>({metric,baseline_values}))}:{})};
  // A plain P3 (no limited-data note) and a day without a result add nothing to body_status.
  // 153b: a Pending day keeps readiness_decision, also when it has no result (reason no_signals).
  const plain=d.recommendation===null&&status!=='pending'||d.priority===3&&d.signal_summary.unavailable<=3;
  const readiness_decision=plain?null:{recommendation:d.recommendation,priority:d.priority,reason:d.reason,
    ...(d.modification?{modification:d.modification}:{}),...(d.alarm_refs.length?{alarm_refs:d.alarm_refs}:{})};
  return {body_status,...(readiness_decision?{readiness_decision}:{}),...(signals.alerts.length?{alerts:signals.alerts}:{})};
}
export function compactSignals(signals,measurements={}){
  if(!signals||['sleep_hours','hrv','resting_hr'].every(m=>signals[m].value===null&&signals[m].reason==='not_recorded'))return undefined;
  const out={};
  for(const metric of ['sleep_hours','hrv','resting_hr'])out[metric]=signalMetric(signals[metric],measurements[metric]?.effective);
  out.ri=signalMetric(signals.ri);
  if(signals.body_status)Object.assign(out,compactReadiness(signals));
  if(signals.derived_from_garmin){out.derived_from_garmin=true;out.attribution=signals.attribution;}
  const p=signals.sleep_pattern;
  out.sleep_pattern=Object.fromEntries(Object.entries({status:p.status,reason:p.reason,repeat_context:p.repeat_context,median_seconds:p.reference.median_seconds,
    latest_three_difference_sum_seconds:p.recent.latest_three_difference_sum_seconds,
    reference_observed_nights:p.reference.observed_nights<28?p.reference.observed_nights:null,recent_observed_nights:p.recent.observed_nights<7?p.recent.observed_nights:null,
    recent_missing_dates:p.recent.missing_dates,recent_invalid_dates:p.recent.invalid_dates}).filter(([,v])=>!empty(v)));
  // dose-api-1 (P20): a CagriSema or Glemway row also lists its components, and a change of product is kept.
  if(signals.dose_context.length)out.dose_context=signals.dose_context.map(d=>Object.fromEntries(Object.entries({medication_id:d.medication_id,...(d.components?{components:d.components}:{}),
    days_since_last_dose:d.days_since_last_dose,dose_change:d.dose_change,...(d.product_change?{product_change:d.product_change}:{}),...(d.dose_unit==='IU'?{dose_unit:'IU'}:{})}).filter(([,v])=>!empty(v))));
  return out;
}
// Match render.js, phases.js and logs-ui.js. Recorded values stay exact.
// 155a adds weight_average (average_7d); trend_28d_per_week is a weight change.
export const ESTIMATE_PRECISION=Object.freeze({level_amount_mg:levelDecimals('mg'),level_amount_iu:levelDecimals('IU'),level_percent:0,weight_change:1,weight_percent:1,weight_average:1,bmi:1,elapsed_minutes:'whole minutes, rounded down as displayed'});
const rounded=(value,places)=>Number.isFinite(value)?Number(value.toFixed(places)):undefined;
function estimateRows(rows){
  return Object.fromEntries((rows??[]).filter(row=>row.last_actual_dose_id||row.estimate).map(row=>{
    const e=row.estimate??{};
    const app=rounded(e.percent_of_app_peak,0),latest=rounded(e.latest_dose_percent,0);
    return [row.medication_id,Object.fromEntries(Object.entries({dose_at:row.last_actual_at?.replace('.000Z','Z'),
      elapsed_minutes:row.time_since_last_dose_hours==null?undefined:Math.max(0,Math.floor(row.time_since_last_dose_hours*60)),day_since_dose:row.calendar_days_since_last_dose,
      ...(row.dose_unit==='IU'?{amount_iu:rounded(e.amount_iu,ESTIMATE_PRECISION.level_amount_iu),dose_unit:'IU'}:{amount_mg:rounded(e.amount_mg,ESTIMATE_PRECISION.level_amount_mg)}),...(app===latest?{percent_of_both_peaks:app}:{percent_of_app_peak:app,latest_dose_percent:latest}),phase:e.phase,reason:row.reason}).filter(([,value])=>!empty(value)))];
  }));
}
function refsFor(data,payload,options){
  const used=new Set();
  const scan=value=>{if(typeof value==='string')used.add(value);else if(value&&typeof value==='object')for(const [key,v] of Object.entries(value)){if(['estimates','level_now'].includes(key))for(const id of Object.keys(v??{}))used.add(id);scan(v);}};scan(payload);
  const refs={};
  // References can themselves refer to another catalog. Resolve a bounded
  // fixed point so a brand/plan never loses its medication or saved site.
  const catalogs={medications:data.medications,medication_choices:data.medication_choices,plans:data.plans,supplies:data.supplies,sites:data.sites,effects:data.effects,phase_texts:data.phase_texts,weights:data.weight_references};
  const bound=Object.values(catalogs).reduce((n,rows)=>n+(rows?.length??0),0)+1;
  for(let pass=0;pass<bound;pass++){
    const size=used.size;
    for(const [section,rows] of Object.entries(catalogs)){
      const picked=(rows??[]).filter(row=>used.has(row.id??row.substance_key)&&(section!=='phase_texts'||used.has(row.phase)));
      if(!picked.length)continue;
      refs[section]=picked.map(row=>compactRecord(row,{...options,write:true}));scan(refs[section]);
    }
    if(used.size===size)break;
  }
  return refs;
}
// AI output 1: plain words for the estimate fields, sent where a page first
// carries estimates. Terms describe Peakfade's existing calculation only.
export const ESTIMATE_MEANING="Peakfade's estimated medicine level, calculated from the logged doses with the medicine's half-life, time to peak and bioavailability (references.medications). A model estimate, not a measurement and not medical advice.";
export const ESTIMATE_TERMS=Object.freeze({
  estimate_at:"the time each day's estimate is for: the end of that day in this reply's time zone, or the time of this read for today",
  dose_at:'time of the latest logged dose at or before that time, in UTC',
  elapsed_minutes:'minutes from dose_at to that time',
  day_since_dose:'calendar days since dose_at, 0 on the dose day',
  amount_iu:'estimated amount of the medicine in the body, in IU',
  amount_mg:'estimated amount of the medicine in the body, in mg',
  percent_of_both_peaks:'estimated level as a percentage of the highest level the model calculates after the latest dose (100 means at that peak); one number because percent_of_app_peak and latest_dose_percent round the same',
  percent_of_app_peak:'estimated level as a percentage of the peak the app uses for phase: the highest level after the latest dose, or the level at the next logged or planned dose if that comes sooner',
  latest_dose_percent:"estimated level as a percentage of the highest level the model calculates after the latest dose, shown in the app as % of latest-dose peak",
  phase:"the app's label for where the estimate is in the current dose cycle: Rising, Peak, Falling or Low",
  reason:'no_model: the medicine has no half-life, time to peak and bioavailability, so no level is estimated',
  level_now:'the same estimate at level_now_at, the time of this read',
});
// Sent on the first page of a read that returns chartable sections.
export const CHART_GUIDE="Chart recorded values and estimates as separate, labelled series, each in its own clearly different colour, kept the same across charts. Draw recorded values as a line through the recorded days and break the line where a day has no record; never join points across a missing day. Show doses as markers or bars at their times, not as a line. estimates hold one value per day (estimate_at, end of day) and do not show how the level rises in the hours after each dose: plot them as daily points labelled as an estimate, not as a smooth or precise curve. Keep source_label and attribution with their values.";
function estimateTerms(days,levelNow){
  const present=new Set();
  for(const rows of [...days.map(d=>d.estimates),levelNow])for(const row of Object.values(rows??{}))for(const key of Object.keys(row))present.add(key);
  if(days.some(d=>d.estimate_at))present.add('estimate_at');
  if(Object.keys(levelNow??{}).length)present.add('level_now');
  return Object.fromEntries(Object.entries(ESTIMATE_TERMS).filter(([key])=>present.has(key)));
}
const METRIC_DAYS=Object.freeze({days_with_weight:'weight_kg',days_with_sleep:'sleep_h',days_with_hrv:'hrv_ms',days_with_resting_hr:'resting_hr_bpm'});
// Items per returned section, so a model never counts rows. A requested
// section with nothing in it counts 0. scope starts as this_page_only and
// becomes whole_period (shorter) once the read knows this page is the whole
// requested period. A day continued from the previous page repeats only its
// day-level values (measurements, planned doses, estimates, signals); they
// are counted on the page where the day first appears, so page counts add up.
export function compactCounts(days,options={}){
  const counts={scope:'this_page_only',days:0},metrics=wants(options,'metrics'),doses=wants(options,'doses');
  const lists=['doses','check_ins','side_effects'].filter(section=>wants(options,section));
  const keys=[...(doses?['doses','occurrences']:[]),...lists.filter(section=>section!=='doses'),
    ...(metrics?['days_with_weight','extra_weights','days_with_sleep','days_with_hrv','days_with_resting_hr','days_with_signals']:[]),...(wants(options,'estimates')?['days_with_estimates']:[])];
  for(const key of keys)counts[key]=0;
  days.forEach((day,i)=>{
    for(const section of lists)counts[section]+=day[section]?.length??0;
    if(metrics)counts.extra_weights+=day.weights?.length??0;
    if(i===0&&options.continued)return;
    counts.days++;
    if(doses)counts.occurrences+=day.occurrences?.length??0;
    if(metrics){
      for(const [name,key] of Object.entries(METRIC_DAYS))if((day.metrics??[]).some(row=>Object.hasOwn(row,key)||Object.hasOwn(row,'alternative_'+key)))counts[name]++;
      if(day.signals)counts.days_with_signals++;
    }
    if(Object.hasOwn(counts,'days_with_estimates')&&day.estimates)counts.days_with_estimates++;
  });
  return counts;
}
function factRows(facts,options,day,unit='kg'){
  if(!facts)return undefined;
  const out={as_of:day,start_rule:facts.start_rule};
  if(facts.start_date)out.start_date=facts.start_date;
  if(facts.baseline_weigh_in_date)out.baseline_weigh_in_date=facts.baseline_weigh_in_date;
  for(const key of ['first','last','anchor'])if(facts[key])out[key]=compactRecord(facts[key],{...options,day:undefined});
  for(const key of ['cutoff','days','goal'])if(!empty(facts[key]))out[key==='goal'?'goal_kg':key]=facts[key];
  for(const [key,name] of Object.entries({sinceFirst:'since_first',fourWeeks:'four_weeks',perWeek:'per_week',toGoal:'to_goal'}))if(facts[key]!=null)out[name+'_'+unit]=rounded(kgToUnit(facts[key],unit),1);
  // 155a: Section 11's 7-day average and 28-day trend with their weigh-in days; absent below the minimum.
  if(facts.average7d!=null)Object.assign(out,{['average_7d_'+unit]:rounded(kgToUnit(facts.average7d,unit),1),average_7d_days:facts.average7dDays});
  if(facts.trend28dPerWeek!=null)Object.assign(out,{['trend_28d_per_week_'+unit]:rounded(kgToUnit(facts.trend28dPerWeek,unit),1),trend_28d_days:facts.trend28dDays});
  for(const [key,name] of Object.entries({percent:'percent_change',startBMI:'start_bmi',currentBMI:'current_bmi',bmiChange:'bmi_change'}))if(facts[key]!=null)out[name]=rounded(facts[key],1);
  return out;
}
export function compactInsight(data,options={},projectedDays){
  const zone=data.range.timezone,opts={...options,zone},days=projectedDays??[];
  for(const source of projectedDays?[]:data.days??[]){
    const day=source.day,o={day},rowOptions={...opts,day};
    if(wants(options,'metrics')){
      const metrics=metricRecords(source.measurements,rowOptions);if(metrics.length)o.metrics=metrics;
      const effective=source.measurements?.weight?.effective;
      const extra=(source.weights??[]).filter(w=>w.id!==effective?.manual_weight?.id).map(w=>compactRecord(w,rowOptions));if(extra.length)o.weights=extra;
    }
    for(const section of ['doses','check_ins','side_effects'])if(wants(options,section)){
      const values=(data[section]??[]).filter(row=>recordDay(row,zone)===day).map(row=>compactRecord(row,rowOptions));if(values.length)o[section]=values;
    }
    if(wants(options,'doses')){const rows=(data.occurrences??[]).filter(row=>recordDay(row,zone)===day).map(row=>compactRecord(row,rowOptions));if(rows.length)o.occurrences=rows;}
    if(wants(options,'estimates')){const estimates=estimateRows(source.medication_context);if(Object.keys(estimates).length){o.estimate_at=source.estimate_at;o.estimates=estimates;}}
    if(wants(options,'metrics')){const signals=compactSignals(source.signals,source.measurements);if(signals)o.signals=signals;}
    // Garmin cycle and pregnancy facts (only present for a grant that shares Garmin data).
    if(wants(options,'metrics')){
      if(source.cycle){const {day_in_cycle,garmin_phase_label,phase_is_estimate,period_day,period_start_date,source_label}=source.cycle;
        o.cycle=Object.fromEntries(Object.entries({day:day_in_cycle,garmin_phase:garmin_phase_label,estimate:phase_is_estimate,period_day,period_start_date,source_label}).filter(([,v])=>!empty(v)));}
      if(source.pregnancy){const {status,garmin_phase_label,due_date,source_label}=source.pregnancy;
        o.pregnancy=Object.fromEntries(Object.entries({status,garmin_phase:garmin_phase_label,due_date,source_label}).filter(([,v])=>!empty(v)));}
    }
    days.push(o);
  }
  const out={days};
  if(wants(options,'doses'))for(const section of ['waiting_doses','early_matches','early_matches_note','last_actual_doses','next_planned_occurrences','next_planned_range','supply_uses','legacy_jab_links'])if(!empty(data[section]))out[section]=compactRecord(data[section],opts);
  if(wants(options,'estimates')&&data.level_now){out.level_now=estimateRows(data.level_now);out.level_now_at=data.level_now.find(r=>r.estimate)?.estimate.as_of;}
  const last=data.days?.at(-1);
  if(wants(options,'metrics')&&last?.weight)out.weight_facts=factRows(last.weight,opts,last.day,data.settings?.weight_unit);
  if(out.weight_facts&&last.weight.derived_from_garmin)Object.assign(out.weight_facts,{derived_from_garmin:true,attribution:last.weight.attribution});
  if(data.garmin)out.garmin=data.garmin;
  if(wants(options,'records'))for(const section of ['settings','reminders','reminder_plan_settings','main_source'])if(!empty(data[section]))out[section]=compactRecord(data[section],opts);
  const refs=refsFor(data,out,opts);
  if(Object.keys(refs).length)out.references=refs;
  if(wants(options,'estimates')&&(days.some(d=>d.estimates)||Object.keys(out.level_now??{}).length)){
    // dose-api-1: with the combination switch on, each estimate is one medicine's, also for CagriSema and Glemway's ingredients.
    out.estimate_metadata={kind:'app_estimate',current_model:true,model_revision:options.revision,percent_of_both_peaks:options.combination?'app peak and latest-dose peak of one medicine':'app peak and latest-dose peak'};
    if(options.explain_estimates!==false)Object.assign(out.estimate_metadata,{meaning:ESTIMATE_MEANING,terms:estimateTerms(days,out.level_now)});
  }
  if(out.estimate_metadata||out.weight_facts)out.display_precision=ESTIMATE_PRECISION;
  const signalMetadata=options.combination?COMBINATION_SIGNAL_METADATA_COMPACT:SIGNAL_METADATA_COMPACT;
  if(wants(options,'metrics')&&days.some(d=>d.signals))out.signal_metadata=options.first_page===false?signalMetadata:{...signalMetadata,readiness:READINESS_METADATA_COMPACT};
  // Added first so a model reads the totals and chart rules before the days.
  const guide=options.first_page!==false&&['metrics','doses','estimates'].some(section=>wants(options,section));
  return {counts:compactCounts(days,options),...(guide?{chart_guide:CHART_GUIDE}:{}),...out};
}
// Slice raw days before projection: references and common metadata are sized
// with each actual candidate page, rather than repeated inside every item.
export function insightPage(data,options,budget){
  const days=[],projected=[];let result=compactInsight({...data,days},options),bytes=compactBytes(result);
  const count=data.dayCount??data.days.length;
  for(let i=0;i<count;i++){
    const day=data.dayAt?data.dayAt(i):data.days[i],value=compactInsight({...data,days:[day]},options).days[0];
    const candidate=compactInsight({...data,days:[...days,day]},options,[...projected,value]),size=compactBytes(candidate);
    if(days.length&&size>budget)break;
    days.push(day);projected.push(value);result=candidate;bytes=size;if(size>budget)break;
  }
  return {data:result,kept:days.length,...(bytes>budget?{oversized_items:[{section:'days',id:days[0]?.day,bytes,reason:'indivisible_day_with_references'}]}:{})};
}
export function compactWaiting(rows,sites,options,early=[]){
  const [data,early_matches]=[rows,early].map(list=>wants(options,'doses')?list.map(row=>compactRecord(row,options)):[]);
  // Every offered site is a referenced answer choice, even if no previous
  // dose used it. The same response version works for all waiting answers.
  return {data,...(early_matches.length?{early_matches}:{}),...(data.some(row=>row.takes_site)?{sites:sites.map(row=>compactRecord(row,{...options,write:true}))}:{})};
}
export function compactEvent(event,options){
  const section=({weights:'metrics',metrics:'metrics','daily-metrics':'metrics',doses:'doses',occurrences:'doses','check-ins':'check_ins','side-effects':'side_effects'})[event.entity.kind]??'records';
  if(!wants(options,section))return null;
  const {sequence,...rest}=event;return compactRecord(rest,{...options,write:true});
}
export function compactExport(content,options={}){
  const zone=content.timezone,opts={...options,zone},records={};
  const domain={jabs:'doses',weights:'weights',check_ins:'check_ins',side_effects:'side_effects',daily_metric_values:'metrics',feelings:'feelings',daily_appetite:'appetite'};
  const sections={weights:'metrics',metrics:'metrics',feelings:'check_ins',appetite:'check_ins'};
  for(const [table,rows] of Object.entries(content.tables??{})){
    if(['users','account_backup_emails','support_messages','check_in_saves','metric_sources'].includes(table))continue;
    const field=domain[table];
    if(field){
      if(!wants(options,sections[field]??field))continue;
      records[table]=rows.map(row=>{const value=compactRecord(row,opts);if(field==='metrics'&&row.source_kind!=='manual')delete value.id;return value;});
    }else if(wants(options,'records')){const values=rows.map(row=>compactRecord(row,opts));if(values.length)records[table]=values;}
  }
  const out={format:'peakfade-compact'};
  if(Object.keys(records).length)out.records=Object.fromEntries(Object.entries(records).map(([key,rows])=>[key,key==='daily_metric_values'?groupTables(rows,row=>row.metric):packTable(rows)]));
  // Retained history can contain unique health values and attribution. Keep
  // it under the existing projection/retention rules; omit access counters.
  if(wants(options,'records')&&content.coaching?.changes?.length){
    out.changes=groupTables(compactRecord(content.coaching.changes,opts),row=>row.after_json?.metric??row.before_json?.metric??'other');
  }
  const data={medications:content.catalog?.substances,medication_choices:content.catalog?.brands,sites:content.tables?.sites,effects:content.tables?.effect_types,supplies:content.tables?.vials,plans:content.tables?.plans,phase_texts:content.tables?.phase_text_overrides};
  const refs=refsFor(data,out,opts);for(const [reference,table] of Object.entries({sites:'sites',effects:'effect_types',supplies:'vials',plans:'plans',phase_texts:'phase_text_overrides'}))if(records[table])delete refs[reference];
  if(Object.keys(refs).length)out.references=refs;
  return out;
}
function groupTables(rows,group){
  const groups=new Map();for(const row of rows){const key=group(row);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);}
  // Each table is self-contained: its common cells are literal values shared
  // by every row, never a dictionary addressed by another table or record.
  return [...groups.values()].map(packTable);
}
export function packTable(input){
  const flatten=(value,prefix='',out={})=>{
    for(const [key,item] of Object.entries(value)){
      const name=prefix?prefix+'.'+key:key;
      if(item&&typeof item==='object')flatten(item,name,out);else out[name]=item;
    }
    return out;
  };
  const rows=input.map(row=>flatten(row));
  const fields=[...new Set(rows.flatMap(row=>Object.keys(row)))],common={};
  for(const key of fields)if(rows.length>1&&rows.every(row=>JSON.stringify(row[key])===JSON.stringify(rows[0][key])))common[key]=rows[0][key];
  const varying=fields.filter(key=>!Object.hasOwn(common,key));
  return {columns:varying,...(Object.keys(common).length?{common}:{}),rows:rows.map(row=>varying.map(key=>row[key]??null))};
}
