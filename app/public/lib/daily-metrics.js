import { weightDate,compareWeights } from './logs.js';
export const METRICS=Object.freeze(['weight','sleep_hours','hrv','resting_hr']);
export const METRIC_LABELS=Object.freeze({weight:'Weight',sleep_hours:'Sleep',hrv:'HRV',resting_hr:'Resting heart rate'});
export const MANUAL_SOURCE='manual';
// 140a: the automatic sources (Garmin, keys and AI connections that import
// values) in the order they were first connected: created_at, ties by id.
export const automaticSources=data=>(data.metric_sources??[]).filter(s=>s.id!==MANUAL_SOURCE&&s.kind!=='manual')
  .sort((a,b)=>(a.created_at??0)-(b.created_at??0)||String(a.id).localeCompare(String(b.id)));
// One main source for all measurements, kept in the metric_preferences rows
// (every measurement row holds the same source). Older rows that differ resolve
// to the most recently saved one, ties in METRICS order; a source the person no
// longer has, or Manual, is ignored.
export function mainSourceId(data){
  const known=new Set(automaticSources(data).map(s=>s.id));
  const rows=(data.metric_preferences??[]).filter(p=>METRICS.includes(p.metric)&&known.has(p.source_id));
  rows.sort((a,b)=>(b.updated_at??0)-(a.updated_at??0)||METRICS.indexOf(a.metric)-METRICS.indexOf(b.metric));
  return rows[0]?.source_id??null;
}
// The automatic sources in counting order: the main source, then the others in connection order.
export function sourceOrder(data){
  const main=mainSourceId(data),list=automaticSources(data).map(s=>s.id);
  return main?[main,...list.filter(id=>id!==main)]:list;
}
// Index supported metrics once per render/read without mutating raw records.
export function metricIndex(data,zone=data.settings?.timezone??'UTC'){
  const days=new Map(),order=sourceOrder(data);
  const add=row=>{const key=row.local_date+'|'+row.metric;if(!days.has(key))days.set(key,[]);days.get(key).push(row);};
  for(const row of data.daily_metric_values??[])if(METRICS.includes(row.metric))add(row);
  const manual=new Map();
  for(const row of data.raw_weights??data.weights??[]){
    if(row.imported)continue;
    const day=weightDate(row,zone),old=manual.get(day);
    if(!old||compareWeights(old,row,zone)<0)manual.set(day,row);
  }
  for(const [day,w] of manual){
    const key=day+'|weight',rows=days.get(key)??[],daily=rows.find(r=>r.source_id===MANUAL_SOURCE);
    // A date-only daily Manual correction has no invented observation time.
    // Its explicit save order resolves a tie with a date-only manual weigh-in.
    const latest=daily&&(daily.observed_at??new Date(daily.updated_at).toISOString())>w.occurred_at;
    if(!latest){
      days.set(key,rows.filter(r=>r.source_id!==MANUAL_SOURCE));
      add({id:w.id,metric:'weight',local_date:day,timezone:w.timezone??w.entry_timezone??zone,observed_at:w.date_only?null:w.occurred_at,value:w.kg,unit:'kg',original_value:w.kg,original_unit:'kg',source_id:MANUAL_SOURCE,source_label:'Manual',source_kind:'manual',manual_weight:w});
    }
  }
  // Rank: Manual first, then the counting order; a source missing from
  // metric_sources (a partial read) follows the known ones, by id.
  const rank=row=>row.source_id===MANUAL_SOURCE?-1:order.includes(row.source_id)?order.indexOf(row.source_id):order.length;
  return {days,order,rank};
}
// 140a, for each measurement and day: a Manual value counts; otherwise the main
// source; otherwise the other automatic sources in connection order. A day is
// never left to choose. alternatives lists every value of the day in that order.
export function selectMetric(index,day,metric){
  const alternatives=[...(index.days.get(day+'|'+metric)??[])].sort((a,b)=>index.rank(a)-index.rank(b)||String(a.source_id).localeCompare(String(b.source_id)));
  const effective=alternatives[0]??null;
  return {day,metric,effective,alternatives,status:effective?'recorded':'not_recorded'};
}
// Intervals.icu's two source ids (public/lib/intervals-ui.js), shown like Garmin's.
const INTERVALS_IDS=Object.freeze(['intervals','intervals-sdnn']);
export const providerShown=(data,r)=>data.garmin_enabled===true&&r.source_id==='garmin'||data.intervals_enabled===true&&INTERVALS_IDS.includes(r.source_id);
const providersEnabled=data=>data.garmin_enabled===true||data.intervals_enabled===true;
export function effectiveWeights(data){
  // Garmin and Intervals.icu values show whenever they are enabled, even while the
  // API is off; other imported values keep following the API switch.
  if(data.api_enabled===false&&!providersEnabled(data))return data.raw_weights??data.weights??[];
  if(data.api_enabled===false)data={...data,daily_metric_values:(data.daily_metric_values??[]).filter(r=>providerShown(data,r))};
  if(!(data.daily_metric_values??[]).some(r=>r.metric==='weight'))return data.raw_weights??data.weights??[];
  const zone=data.settings.timezone,index=metricIndex(data,zone),out=[];
  for(const key of index.days.keys()){
    if(!key.endsWith('|weight'))continue;
    const day=key.slice(0,10),row=selectMetric(index,day,'weight').effective;if(!row)continue;
    if(row.manual_weight){
      out.push(...(data.raw_weights??data.weights??[]).filter(w=>!w.imported&&weightDate(w,zone)===day));continue;
    }
    out.push({id:row.id,kg:row.value,occurred_at:row.observed_at??'',date_only:1,entry_date:row.local_date,entry_timezone:row.timezone,timezone:row.timezone,source:row.source_kind,source_id:row.source_id,source_label:row.source_label,imported:row.source_kind!=='manual',daily_metric:true,notes:''});
  }
  return out.sort((a,b)=>compareWeights(b,a,zone));
}
const adapted=new WeakSet();
export function withEffectiveWeights(data){
  if(adapted.has(data))return data;
  const value={...data,raw_weights:data.raw_weights??data.weights??[],weights:effectiveWeights(data)};adapted.add(value);return value;
}
export function weightEntries(data){
  const view=withEffectiveWeights(data);
  return [...view.raw_weights,...view.weights.filter(w=>w.daily_metric)].sort((a,b)=>compareWeights(b,a,data.settings.timezone));
}
export const hasImportedMeasurements=data=>data.api_enabled!==false?(data.metric_summary?!!data.metric_summary.has_imports:(data.daily_metric_values??[]).some(r=>r.source_kind!=='manual'))
  :[...(data.daily_metric_values??[]),...(data.metric_summary?.latest??[])].some(r=>providerShown(data,r));
// i18n-3-9: the refusals of loading weight history, as loadWellness words its own (wellness.error.*). The Worker and
// the AI chart bundle this module and reach no catalog, so they come from the data's translator (data.i18n), and
// without one from this English copy, which test/i18n.test.mjs holds equal to the catalog.
export const METRIC_LOAD_TEXT=Object.freeze({
  'wellness.error.reload':'Measurements changed. Reload the view.',
  'wellness.error.stale':'The selected view changed.',
  'wellness.error.weightHistory':'Weight history could not be loaded.',
});
// Bootstrap carries one bounded weight page. Finish history before adapting it,
// so an older manual/imported entry is never silently lost from a weight view.
// 16a: also while the API is off, when Garmin or Intervals.icu is enabled; the later
// pages then keep only the values effectiveWeights shows (providerShown).
export async function loadMetricWeights(data,api,current=()=>true){
  if(!data.metric_weights_cursor||!data.api_enabled&&!providersEnabled(data))return data;
  const values=[...(data.daily_metric_values??[])],seen=new Set();let cursor=data.metric_weights_cursor;
  const say=key=>data.i18n?data.i18n.t(key):METRIC_LOAD_TEXT[key];
  while(cursor){
    if(!current())throw Object.assign(new Error(say('wellness.error.stale')),{stale:true});
    if(seen.has(cursor))throw new Error(say('wellness.error.weightHistory'));seen.add(cursor);
    const page=await api('measurements?cursor='+encodeURIComponent(cursor),'GET',undefined,{valid:current});
    if(!current())throw Object.assign(new Error(say('wellness.error.stale')),{stale:true});
    if(page.metric_version!==data.metric_version||data.view_context&&['id','link_version','subject_revision','role','shared_name','coach_rename','picker_code'].some(k=>page.view_context?.[k]!==data.view_context[k]))throw new Error(say('wellness.error.reload'));
    values.push(...page.daily_metric_values.filter(r=>data.api_enabled||providerShown(data,r)));cursor=page.metric_weights_cursor;
  }
  return {...data,daily_metric_values:values,metric_weights_cursor:null};
}
