import { unitColumn, presentAmount, unitLockSQL } from './dose-units.js';
import { stmt } from './api-access-db.js';
import { COACH_COLUMNS } from './subject-reads.js';
import { medicationModel,planModel } from './read-models.js';
import { reminderPreferences,REMINDER_FIELDS } from '../public/lib/reminders.js';
import { localDate,validDate,addDays,dateDistance,occurrences,UPCOMING_DAYS } from '../public/lib/planner.js';
import { dueOccurrences,matchingJab,earlyMatches } from '../public/lib/due.js';
import { levelAt } from '../public/lib/engine.js';
import { phaseAt } from '../public/lib/phases.js';
import { hasLevel } from '../public/lib/catalog.js';
import { componentsOf,expandDoses } from '../public/lib/composition.js';
import { COMBINATION_ENABLED,catalogFilter,penTotal } from './combination.js';
import { weightFacts,weightTrend,firstDoseDate } from '../public/lib/logs.js';
import { dayBoundary,nextDate } from './api-days.js';
import { apiFail,iso } from './api-errors.js';
import { METRIC_COLUMNS,METRIC_FILTER,metricQueries,garminRowFilter } from './metric-data.js';
import { cycleDayFact,ATTRIBUTION_NOTE } from './garmin/data.js';
import { DERIVED_TEXT,GARMIN_SOURCE_ID } from './garmin/core.js';
import { METRICS,metricIndex,selectMetric,effectiveWeights,mainSourceId } from '../public/lib/daily-metrics.js';
import { signalContext,publicSignals,bodyStatusSources,SIGNAL_METADATA } from '../public/lib/wellness-signals.js';
import { apiDoses,apiSupplies } from './api-doses.js';
// dose-api-1 (step 8, P20): with the switch on, the dose context names its key and its product changes.
export const COMBINATION_DOSE_CONTEXT=Object.freeze({
  medication_id:'the product of the latest logged dose: its substance for a single-substance medicine, or its substances joined by + for CagriSema or Glemway (semaglutide+cagrilintide), which then also lists components and dose_basis per_component; one row per substance line, as before',
  dose_change:'amounts are those of each ingredient for a combination product',
  product_change:'the latest logged dose inside D-6..D whose product differs from the dose logged before it (for example Wegovy to Glemway; Wegovy to Ozempic is the same product): date, previous_medication_id, previous_dose, medication_id, dose and unit; present only then'});
const DOSE_CONTEXT=SIGNAL_METADATA.thresholds.dose_context;
const COMBINATION_SIGNAL_METADATA=Object.freeze({...SIGNAL_METADATA,thresholds:Object.freeze({...SIGNAL_METADATA.thresholds,dose_context:Object.freeze({...DOSE_CONTEXT,...COMBINATION_DOSE_CONTEXT,
  dose_change:DOSE_CONTEXT.dose_change+'; '+COMBINATION_DOSE_CONTEXT.dose_change})})});

export const READ_LIMITS=Object.freeze({records:2000,bytes:1024*1024,days:366,history:4096,plans:128,catalog:512,children:4096});
export const RECORDS=Object.freeze({
  metrics:{table:'daily_metric_values',time:'local_date'},
  doses:{table:'jabs',time:'occurred_at'},weights:{table:'weights',time:'occurred_at'},
  'side-effects':{table:'side_effects',time:'occurred_at'},'check-ins':{table:'check_ins',time:"local_date||'|'||COALESCE(occurred_at,'')"},
  supplies:{table:'vials'},sites:{table:'sites'},effects:{table:'effect_types'},
});
export const SECTION_ORDER=['medications','medication_choices','plans','supplies','supply_uses','sites','effects','phase_texts','legacy_jab_links','reminder_plan_settings','doses','weights','side_effects','check_ins','daily_metrics','occurrences','waiting_doses','days'];
export function readRange(params,settings,at,operation){
  const zone=params.get('timezone')??settings.timezone;
  try{if(zone.length>100||/^[+-]/.test(zone))throw Error();new Intl.DateTimeFormat('en',{timeZone:zone});}catch{apiFail(400,'invalid_timezone');}
  const today=localDate(at,zone);let from,to;
  if(operation==='R1'){
    to=params.get('date')??today;const raw=params.get('context_days')??'14',days=Number(raw);
    if(!/^\d+$/.test(raw)||days<1||days>31)apiFail(400,'invalid_context_days');from=validDate(to)?addDays(to,1-days):'';
  }else {to=params.get('to')??today;from=params.get('from')??(validDate(to)?addDays(to,-30):'');}
  if(!validDate(from)||!validDate(to)||from>to)apiFail(400,'invalid_range');
  const view=params.get('view')??'full';if(!['full','medication-context'].includes(view))apiFail(400,'invalid_view');
  return {from,to,timezone:zone,view};
}
export function dependencies(db,scope,{owner=false,insights=false,history=true,displaySettings=false,combinationEnabled=COMBINATION_ENABLED}={}){
  const list=[];
  const add=(key,table,columns,limit=READ_LIMITS.children,order='')=>list.push({key,limit,statement:stmt(db,`SELECT ${columns}${unitColumn(table)} FROM ${table} WHERE user_id=${scope.subject}${order?' ORDER BY '+order:''} LIMIT ?`,...scope.args,limit+1)});
  add('settings','settings',COACH_COLUMNS.settings+(owner?',theme':'')+(owner&&displaySettings?',level_average':''),1);
  // Glemway/CagriSema step 2: the combination rows stay out while the switch is off (combination.js).
  const substances=catalogFilter('substances',scope.subject,scope.args,combinationEnabled),brands=catalogFilter('brands',scope.subject,scope.args,combinationEnabled);
  list.push({key:'defaults',limit:READ_LIMITS.catalog,statement:stmt(db,`SELECT id,name,route,half_life,tmax,bioavailability,source,source_url,warning FROM substances${substances.where} ORDER BY id LIMIT ?`,...substances.args,READ_LIMITS.catalog+1)},
    {key:'brands',limit:READ_LIMITS.catalog,statement:stmt(db,`SELECT id,substance_id,name,route FROM brands${brands.where} ORDER BY id LIMIT ?`,...brands.args,READ_LIMITS.catalog+1)});
  for(const table of ['pk_overrides','custom_medications','sites','effect_types','phase_text_overrides'])add(table,table,COACH_COLUMNS[table]+(table==='custom_medications'?','+unitLockSQL+' AS unit_locked':''),READ_LIMITS.catalog);
  add('plans','plans',COACH_COLUMNS.plans,READ_LIMITS.plans);
  for(const table of ['plan_weekdays','plan_dates','plan_steps','occurrence_overrides','plan_jab_details','jab_supply_uses'])add(table,table,COACH_COLUMNS[table]);
  add('legacy_jab_links','planned_jabs','id,logged_jab_id');
  add('kept_doses','kept_doses','jab_id,jab_at,plan_id,original_date');
  // Date filters never cut off contributing old doses or linked history.
  if(history)add('jabs','jabs',COACH_COLUMNS.jabs,READ_LIMITS.history,'occurred_at,id');
  if(insights)add('weight_history','weights',COACH_COLUMNS.weights,READ_LIMITS.history,'occurred_at,id');
  if(insights)list.push(...metricQueries(db,scope,{limit:READ_LIMITS.history}));
  // Garmin cycle data for a grant that may see Garmin data; otherwise only
  // whether Garmin data exists, for the "not shared" note. Absent when off.
  if(insights&&scope.garminShared){
    add('garmin_cycles','cycle_records','id,period_start_date,period_length_days,cycle_length_days',READ_LIMITS.catalog,'period_start_date');
    add('garmin_cycle_days','cycle_days','local_date,cycle_id,day_in_cycle,phase_type,predicted_cycle',READ_LIMITS.history,'local_date');
    add('garmin_pregnancy','pregnancy_records','phase_type,due_date',1);
  }
  if(insights&&scope.garminNote)list.push({key:'garmin_present',limit:1,statement:stmt(db,`SELECT EXISTS(SELECT 1 FROM garmin_connections WHERE user_id=${scope.subject})
    OR EXISTS(SELECT 1 FROM daily_metric_values WHERE user_id=${scope.subject} AND source_id='garmin') AS present`,...scope.args,...scope.args)});
  if(owner){add('reminder_preferences','reminder_preferences',REMINDER_FIELDS.join(','),1);add('reminder_plan_settings','reminder_plan_settings','plan_id,enabled');}
  return list;
}
export function dependencyModel(queries,results){
  const rows={};queries.forEach((q,i)=>{if(results[i].results.length>q.limit)apiFail(503,'computation_limit',{section:q.key,limit:q.limit});rows[q.key]=results[i].results;});
  if(!rows.settings[0])apiFail(404,'context_unavailable');
  return {raw:rows,settings:rows.settings[0],...medicationModel(rows.defaults,rows.pk_overrides,rows.custom_medications,rows.brands),
    ...planModel(rows.plans,rows.plan_weekdays,rows.plan_dates,rows.plan_steps,rows.occurrence_overrides,rows.phase_text_overrides,rows.plan_jab_details),
    jabs:rows.jabs??[],sites:rows.sites,legacy_jab_links:rows.legacy_jab_links,kept_doses:rows.kept_doses??[]};
}
export function recordQuery(db,scope,kind,{after=null,from=null,to=null,zone=null,id=null,source=null,metric=null,limit=READ_LIMITS.records,combinationEnabled=false}={}){
  const config=RECORDS[kind];if(!config)apiFail(404,'not_found');
  if(kind==='metrics'){
    let where=' AND '+METRIC_FILTER+garminRowFilter(scope,'daily_metric_values'),args=[];
    for(const [column,value] of [['id',id],['source_id',source],['metric',metric]])if(value!==null){where+=' AND '+column+'=?';args.push(value);}
    if(from&&to){where+=' AND local_date>=? AND local_date<=?';args.push(from,to);}
    if(after){where+=' AND (local_date,id)>(?,?)';args.push(after.time,after.id);}
    return {key:kind,statement:stmt(db,`SELECT ${METRIC_COLUMNS},local_date AS api_sort_time FROM daily_metric_values WHERE user_id=${scope.subject}${where} ORDER BY local_date,id LIMIT ?`,...scope.args,...args,limit+1)};
  }
  if(kind==='weights'){
    // Two bounded index ranges, including saved date-only days. A single OR
    // query would scan/sort an unbounded account history before its LIMIT.
    const parts=[],bindings=[];
    for(const dateOnly of [1,0]){
      const key=dateOnly?'entry_date':'occurred_at';let where='',args=[];
      if(id!==null){where+=' AND id=?';args.push(id);}
      if(from&&to){where+=` AND ${key}>=? AND ${key}<?`;args.push(dateOnly?from:iso(dayBoundary(from,zone)),dateOnly?nextDate(to):iso(dayBoundary(nextDate(to),zone)));}
      if(after){where+=` AND (${key},id)>(?,?)`;args.push(after.time,after.id);}
      parts.push(`SELECT * FROM (SELECT ${COACH_COLUMNS.weights},${key} AS api_sort_time FROM weights INDEXED BY ${dateOnly?'api_weights_date_key':'api_weights_timed_key'}
        WHERE user_id=${scope.subject} AND date_only=${dateOnly}${where} ORDER BY ${key},id LIMIT ?)`);
      bindings.push(...scope.args,...args,limit+1);
    }
    return {key:kind,statement:stmt(db,`${parts.join(' UNION ALL ')} ORDER BY api_sort_time,id LIMIT ?`,...bindings,limit+1)};
  }
  const time=config.time??"''";let where='',args=[];
  if(id!==null){where+=' AND id=?';args.push(id);}
  if(from&&to){
    if(kind==='check-ins'){where+=` AND (${time})>=? AND (${time})<?`;args.push(from+'|',nextDate(to)+'|');}
    else if(config.time){where+=` AND ${time}>=? AND ${time}<?`;args.push(iso(dayBoundary(from,zone)),iso(dayBoundary(nextDate(to),zone)));}
  }
  if(after){where+=config.time?` AND ((${time}),id)>(?,?)`:' AND id>?';args.push(...(config.time?[after.time,after.id]:[after.id]));}
  // dose-pens-1 (step 10): with the switch on, a supply also states its pens and strength per pen (0041); its price stays the owner's.
  const columns=COACH_COLUMNS[config.table]+unitColumn(config.table)+(kind==='supplies' && scope.owner?',price,currency':'')+(kind==='supplies' && combinationEnabled?',pens,mg_per_pen':'');
  return {key:kind,statement:stmt(db,`SELECT ${columns},${time} AS api_sort_time FROM ${config.table}
    WHERE user_id=${scope.subject}${where} ORDER BY ${config.time?`(${time}),`:''}id LIMIT ?`,...scope.args,...args,limit+1)};
}
// dose-enable-1b: a pen supply's total reads rounded in every record section, with the switch on or off (combination.js).
export const cleanRecord=({api_sort_time,...row})=>presentAmount(penTotal(row));
export const recordPosition=row=>({time:row.api_sort_time??row.scheduled_at??(Number.isFinite(row.at)?iso(row.at):row.day??''),id:row.id??row.day??(row.substance_key?row.substance_key+':'+row.phase:row.jab_id?row.jab_id+':'+row.supply_id:row.plan_id??'')});
export function keyOrder(a,b){const x=recordPosition(a),y=recordPosition(b);return x.time<y.time?-1:x.time>y.time?1:x.id<y.id?-1:x.id>y.id?1:0;}
export function plannedModel(model,start,end){
  // Bound CPU before recurrence expansion, separately from returned records.
  if(model.plans.length*(Math.ceil((end-start)/86400000)+2)>50000)apiFail(503,'computation_limit',{section:'occurrences'});
  const values=occurrences(model,start,end);if(values.length>READ_LIMITS.children)apiFail(503,'computation_limit',{section:'occurrences'});return values;
}
export function waitingModel(model,at){
  const due=dueOccurrences(model,at);if(due.length>READ_LIMITS.records)apiFail(503,'computation_limit',{section:'waiting_doses'});
  return due.map(o=>({...o,planned_dose:o.dose,route:model.choices.find(m=>m.id===o.medication_id)?.route??null,
    // 484: an injection takes a site, and no dose requires one.
    site_required:false,takes_site:model.choices.find(m=>m.id===o.medication_id)?.route!=='By mouth',matching_dose:matchingJab(model,o,at)}));
}
// early-dose-1: logged doses that match a planned dose before its planned time, as Overview asks about them, without the
// ones answered No, there or by a client (kept_doses). Both fields are added only when there is one, and waiting doses
// stay the due ones. REST and MCP say the same.
export const EARLY_MATCHES_NOTE='Planned doses whose time has not come yet, each with the logged dose that matches it (matching_dose). Ask the person if that was this planned dose, and never guess the answer. If they say yes, answer it like a waiting dose: taken, with existing_dose_id set to the id of matching_dose. Only if they say no, answer not_this_one with the same existing_dose_id: the planned dose and its reminders stay as they are, and the match is no longer listed. Do not use not_taken for that: it skips a planned dose. Without write permission change nothing; the person can answer on Overview.';
export function earlyModel(model,at){
  return earlyMatches(model,at).map(({o,jab})=>({...o,planned_dose:o.dose,route:model.choices.find(m=>m.id===o.medication_id)?.route??null,matching_dose:jab}));
}
export const earlyFields=rows=>rows?.length?{early_matches:rows,early_matches_note:EARLY_MATCHES_NOTE}:{};
export function estimateModel(model,at,planned=[],combinationEnabled=false){
  const logged=expandDoses(model,model.jabs).map(j=>({id:j.id,substance:j.substance,at:j.at,dose:j.dose}));
  // dose-api-1 (step 8): with the switch on, a combination's planned doses also feed each of its substances, as the
  // app's graph and Now cards count them (planner-ui.js graphData), so the two agree at the same instant.
  // dose-enable-1: also with the switch off (a rollback) for a subject whose catalog still lists a combination (its own
  // records keep the rows, combination.js catalogFilter), as the app does; any other subject's planned doses are unchanged.
  if(combinationEnabled||model.choices?.some(c=>c.components?.length>1))planned=expandDoses(model,planned);
  return model.substances.map(m=>{
    const history=logged.filter(j=>j.substance===m.id&&j.at<=at),last=history.at(-1),base={medication_id:m.id,dose_unit:m.dose_unit??'mg',last_actual_dose_id:last?.id??null,last_actual_at:last?iso(last.at):null,
      time_since_last_dose_hours:last?(at-last.at)/3600000:null,calendar_days_since_last_dose:last?dateDistance(localDate(last.at,model.settings.timezone),localDate(at,model.settings.timezone)):null};
    if(!hasLevel(m))return {...base,estimate:null,reason:'no_model'};
    if(!last)return {...base,estimate:null,reason:'no_doses'};
    const state=phaseAt(logged,planned,m,at,model.settings);
    return {...base,estimate:{[m.dose_unit==='IU'?'amount_iu':'amount_mg']:state.level,percent_of_app_peak:state.percent,latest_dose_percent:state.latestJabPercent,
      phase:state?.phase??null,as_of:iso(at),kind:'app_estimate',model_revision:model.revision,current_model:true,source_warning:m.source_warning??m.warning??null}};
  });
}
export function pageData(model,range,at,rows,{snapshot=false,deferDays=false,combinationEnabled=false}={}){
  const start=dayBoundary(range.from,range.timezone),end=dayBoundary(nextDate(range.to),range.timezone);
  // Match the app's 730-day upcoming horizon, including the next dose after a
  // requested period. It contributes to the existing phase model's floor.
  const upcomingEnd=Math.max(end,at)+UPCOMING_DAYS*86400000;
  const planned=plannedModel(model,Math.min(start,at-9*86400000),upcomingEnd).filter(o=>o.status==='planned'&&!o.clock_gap).map(o=>({...o,planned:true}));
  const dates=[];for(let date=range.from;date<=range.to;date=addDays(date,1))dates.push(date);
  const meds=model.substances.map(m=>({...m,model:hasLevel(m)?{halfLife:m.halfLife,tmax:m.tmax,F:m.F}:null,estimate:hasLevel(m)?undefined:null,...(!hasLevel(m)?{reason:'no_model'}:{})}));
  // Garmin values keep their attribution; rows from other sources are unchanged.
  const metricRows=(model.raw.daily_metric_values??[]).map(row=>row.source_id===GARMIN_SOURCE_ID?{...row,attribution:row.source_label}:row);
  // 140a: sources give the connection order; the preference rows hold the one main source.
  const metricData={settings:model.settings,weights:model.raw.weight_history??[],daily_metric_values:metricRows,metric_sources:model.raw.metric_sources??[],metric_preferences:model.raw.metric_preferences??[]};
  const index=metricIndex(metricData),weightHistory=effectiveWeights(metricData),mainId=mainSourceId(metricData);
  const main_source=mainId?{source_id:mainId,source_label:metricData.metric_sources.find(s=>s.id===mainId).label}:null;
  const daily=dates.flatMap(day=>METRICS.map(metric=>({...selectMetric(index,day,metric),id:day+':'+metric})));
  // dose-enable-1b: a pen supply's total reads rounded before its components (below) take it (combination.js penTotal).
  const data={range,view:range.view,medications:meds,medication_choices:model.choices,plans:model.plans,supplies:(rows.supplies??[]).map(penTotal),sites:model.sites,effects:model.raw.effect_types,
    phase_texts:model.phase_text_overrides,settings:model.settings,doses:rows.doses??[],weights:rows.weights??[],side_effects:rows.side_effects??[],check_ins:rows.check_ins??[],
    daily_metrics:daily,daily_metrics_status:'available',main_source,supply_uses:model.raw.jab_supply_uses,
    occurrences:plannedModel(model,start,end-1),waiting_doses:waitingModel(model,at),...earlyFields(earlyModel(model,at)),
    ...(model.raw.reminder_preferences?{reminders:reminderPreferences(model.raw.reminder_preferences[0]),reminder_plan_settings:model.raw.reminder_plan_settings,legacy_jab_links:model.legacy_jab_links}:{}),
    signal_metadata:SIGNAL_METADATA};
  const aligned={...model,settings:{...model.settings,timezone:range.timezone}};
  // Wellness signals use the full loaded metric history (34-day lookback for
  // the first requested day) and the same dose dating as medication_context.
  // dose-api-1 (P20): with the switch on the dose context also sees the catalog choices, so it is keyed by product as in the app.
  const signals=signalContext({settings:model.settings,daily_metric_values:model.raw.daily_metric_values??[],metric_sources:metricData.metric_sources,metric_preferences:metricData.metric_preferences,jabs:model.jabs,
    ...(combinationEnabled?{choices:model.choices}:{})},{now:at,zone:range.timezone});
  const cycleData=model.raw.garmin_cycle_days?{cycles:model.raw.garmin_cycles??[],days:model.raw.garmin_cycle_days,pregnancy:model.raw.garmin_pregnancy?.[0]??null}:null;
  const fromGarmin=row=>row?.source_id===GARMIN_SOURCE_ID;
  const garminSignals=value=>{
    if(value&&['sleep_hours','hrv','resting_hr'].some(m=>fromGarmin(value[m])))Object.assign(value,{derived_from_garmin:true,attribution:DERIVED_TEXT});
    // Body status is derived from Garmin when one of its readiness inputs is a Garmin value.
    if(value?.body_status&&bodyStatusSources(value).some(fromGarmin))value.body_status={...value.body_status,derived_from_garmin:true,attribution:DERIVED_TEXT};
    return value;
  };
  // 155a: a shown 7-day average or 28-day trend is derived from the day weights of its window.
  const garminRows=metricRows.some(fromGarmin);
  const garminWeight=(value,at)=>{
    const trend=value&&garminRows&&(value.average7d!=null||value.trend28dPerWeek!=null)?weightTrend(weightHistory,at,range.timezone):null;
    const used=!trend?[]:value.trend28dPerWeek!=null?trend.trend.rows:trend.average.rows;
    if(value&&[value.first,value.last,value.anchor,...used].some(fromGarmin))Object.assign(value,{derived_from_garmin:true,attribution:DERIVED_TEXT});
    return value;
  };
  if(cycleData?.days.length||cycleData?.pregnancy||metricRows.some(fromGarmin))data.garmin={shared:true,attribution:ATTRIBUTION_NOTE,rules:'Keep Garmin attribution. No AI training, evaluation or knowledge bases on Garmin data or chats derived from it. Cycle phases are Garmin\'s estimates; no fertile-day, safe-day or period predictions and no advice.'};
  else if(model.raw.garmin_present?.[0]?.present)data.garmin={shared:false,note:'Garmin data is not shared with this key or connection. The person can turn it on in Peakfade Settings.'};
  const firstDose=firstDoseDate(model.jabs,range.timezone);
  const makeDay=day=>{
    const first=dayBoundary(day,range.timezone),last=dayBoundary(nextDate(day),range.timezone),sample=Math.min(last-1,at);
    return {day,day_start_utc:iso(first),day_end_utc:iso(last),estimate_at:first>at||first===last?null:iso(sample),
      dose_ids:data.doses.filter(d=>Date.parse(d.occurred_at)>=first&&Date.parse(d.occurred_at)<last).map(d=>d.id),
      occurrence_ids:data.occurrences.filter(o=>o.at>=first&&o.at<last).map(o=>o.id),
      side_effect_ids:data.side_effects.filter(d=>Date.parse(d.occurred_at)>=first&&Date.parse(d.occurred_at)<last).map(d=>d.id),
      check_in_ids:data.check_ins.filter(d=>d.local_date===day).map(d=>d.id),
      weights:data.weights.filter(d=>d.date_only?d.entry_date===day:Date.parse(d.occurred_at)>=first&&Date.parse(d.occurred_at)<last),
      weight:first>at||first===last?null:garminWeight(weightFacts(weightHistory,sample,range.timezone,model.settings,firstDose),sample),
      measurements:Object.fromEntries(METRICS.map(metric=>[metric,selectMetric(index,day,metric)])),
      medication_context:first>at||first===last?[]:estimateModel(aligned,sample,planned,combinationEnabled),day_complete:true,
      signals:first>at||first===last?null:garminSignals(publicSignals(signals.day(day))),
      ...(cycleData?cycleDayFact(day,cycleData):{})};
  };
  if(deferDays){
    // MCP consumes only its next bounded page. Cache within this request so
    // sizing never repeats a day's existing model calculations.
    const cache=new Map();data.dayCount=dates.length;data.dayAt=i=>{if(!cache.has(i))cache.set(i,makeDay(dates[i]));return cache.get(i);};data.days=[];
  }else data.days=dates.map(makeDay);
  // 164a: the snapshot's weight carries the Garmin flag under the same rule as days[].weight.
  // MCP does not read data.weight; its weight_facts come from the last day's weight.
  if(snapshot){data.date=range.to;data.recent_from=range.from;data.level_now=estimateModel(model,at,planned,combinationEnabled);data.weight=garminWeight(weightFacts(weightHistory,at,range.timezone,model.settings,firstDose),at);
    data.last_actual_doses=model.substances.map(m=>model.jabs.filter(j=>componentsOf(model,j).includes(m.id)&&Date.parse(j.occurred_at)<=at).at(-1)).filter(Boolean);
    data.next_planned_occurrences=model.substances.map(m=>planned.find(o=>(combinationEnabled?componentsOf(model,o).includes(m.id):o.substance===m.id)&&o.at>at)).filter(Boolean);
    data.next_planned_range={from:iso(at),to:iso(upcomingEnd)};
    // dose-api-1 (step 8): one injection or planned dose is listed once, also when it feeds two substances.
    if(combinationEnabled)for(const key of ['last_actual_doses','next_planned_occurrences'])data[key]=data[key].filter((row,i,rows)=>rows.findIndex(other=>other.id===row.id)===i);
  }
  // dose-api-1: dose-bearing records state their dose basis and components while the switch is on (api-doses.js).
  if(combinationEnabled){
    for(const key of ['plans','doses','occurrences','waiting_doses','early_matches','last_actual_doses','next_planned_occurrences'])if(data[key])data[key]=apiDoses(data[key],true);
    // dose-pens-1 (step 10): so do the supplies that name a medicine.
    data.supplies=apiSupplies(data.supplies,true);
    data.signal_metadata=COMBINATION_SIGNAL_METADATA;
  }
  return data;
}
