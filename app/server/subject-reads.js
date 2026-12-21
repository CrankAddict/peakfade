import { unitColumn, presentAmount, unitLockSQL } from './dose-units.js';
import { HttpError } from './auth.js';
import { coachNotesStatement, coachNotesProjection } from './coach-notes.js';
import { contextBatch, viewContext } from './view-context.js';
import { medicationModel, planModel } from './read-models.js';
import { validDate, occurrence, occurrences } from '../public/lib/planner.js';
import { historyQuery, historyProjection, attributionStatement } from './change-history.js';
import { METRIC_COLUMNS,SOURCE_COLUMNS,PREFERENCE_COLUMNS,appMetricQueries,appMetricRequest,appMetricProjection } from './metric-data.js';
import { coachCycleStatements, coachCycleProjection } from './garmin/data.js';
import { intervalsViewState } from './intervals/data.js';
import { COMBINATION_ENABLED, catalogFilter, released, supplyRow, penTotal } from './combination.js';

// Explicit coach projections. No SELECT *, user IDs, account identity, setup,
// theme, support or relationship rows can enter a subject payload by accident.
export const COACH_COLUMNS=Object.freeze({
  daily_metric_values:METRIC_COLUMNS,metric_sources:SOURCE_COLUMNS,metric_preferences:PREFERENCE_COLUMNS,
  settings:'timezone,time_format,weight_unit,height_cm,goal_weight_kg,weight_change_start',
  jabs:'id,occurred_at,substance_id,brand_id,custom_id,dose,site_id,pain,notes,source,vial_id,timezone',
  sites:'id,name,position,active',
  weights:'id,occurred_at,kg,source,source_id,notes,date_only,entry_date,entry_timezone,timezone',
  side_effects:'id,occurred_at,type,severity,notes,effect_id,timezone',
  effect_types:'id,name,active,builtin',
  vials:'id,type,name,brand_id,custom_id,total_mg,total_ml,first_used_override,active,tablets_per_pack,mg_per_tablet,pieces',
  check_ins:'id,occurred_at,timezone,local_date,feeling,hunger,cravings,readiness,time_not_set,first_saved_at,quick,created_at,updated_at',
  jab_supply_uses:'jab_id,supply_id',
  pk_overrides:'substance_id,half_life,tmax,bioavailability',
  custom_medications:'id,name,half_life,tmax,bioavailability,route,dose_unit',
  plans:'id,substance_id,custom_id,rule,interval_days,local_time,timezone,start_date,end_date,dose,active,replaces_id,brand_id,max_count,fold,valid_from_at,valid_until_at',
  plan_weekdays:'plan_id,weekday,local_time',
  plan_dates:'plan_id,local_date',
  plan_steps:'plan_id,from_date,dose',
  occurrence_overrides:'plan_id,original_date,scheduled_at,status,logged_jab_id',
  phase_text_overrides:'substance_key,phase,now_text,watch_text,tip_text',
  plan_jab_details:'plan_id,site_id,notes',
});
// Round 4 part 2b: a coach's reads refuse with the same codes as the owner's (the app says them from its catalog).
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};
export async function coachRead({request,db,scope,operation,checkedAt,apiEnabled=false,garminEnabled=false,intervalsEnabled=false,combinationEnabled=COMBINATION_ENABLED}) {
  const url=new URL(request.url),[,resource,rawId]=url.pathname.split('/').filter(Boolean);
  let id=rawId;
  if(resource==='check-ins'&&id)try{id=decodeURIComponent(id);}catch{fail(400,'Invalid check-in ID.','invalid_checkin_id');}
  const queries=[],keys=[];let invalidDay=false,metricSpecs;
  if(resource==='measurements'){
    let filter;
    try{filter=appMetricRequest(url);}catch(error){await contextBatch(db,scope,[]);throw error;}
    const specs=appMetricQueries(db,scope,filter),result=await contextBatch(db,scope,specs.map(q=>q.statement));
    return {...appMetricProjection(specs,result.slice(2),filter),view_context:viewContext(result[1].results[0],checkedAt)};
  }
  if(resource==='coach-changes'){
    const query=historyQuery(db,scope,url,checkedAt),result=await contextBatch(db,scope,[query.statement,
      db.prepare('SELECT coach_id FROM coach_links WHERE id=?').bind(scope.args[0]),...(query.count?[query.count]:[])]);
    const context=viewContext(result[1].results[0],checkedAt);
    return {...historyProjection(result[2].results,query.limit,{actorId:result[3].results[0].coach_id,sharedName:context.shared_name,total:result[4]?.results[0].total}),view_context:context};
  }
  // dose-pens-1 (Glemway/CagriSema step 10): with the switch on, a coach also reads a supply's pens and strength per pen
  // (0041), never its price.
  const add=(key,table,order='',where='',values=[])=>{
    keys.push(key);queries.push(db.prepare(`SELECT ${COACH_COLUMNS[table]}${table==='vials'&&combinationEnabled?',pens,mg_per_pen':''}${unitColumn(table)}${table==='custom_medications'?','+unitLockSQL+' AS unit_locked':''} FROM ${table} WHERE user_id=${scope.subject}${where}${order?' ORDER BY '+order:''}`).bind(...scope.args,...values));
  };
  const catalog=()=>{
    // Glemway/CagriSema step 2: the combination rows stay out while the switch is off (combination.js).
    const substances=catalogFilter('substances',scope.subject,scope.args,combinationEnabled),brands=catalogFilter('brands',scope.subject,scope.args,combinationEnabled);
    keys.push('defaults','brands');
    queries.push(db.prepare(`SELECT id,name,route,half_life,tmax,bioavailability,source,source_url,warning FROM substances${substances.where} ORDER BY name`).bind(...substances.args),
      db.prepare(`SELECT id,substance_id,name,route FROM brands${brands.where} ORDER BY name`).bind(...brands.args));
    add('pk_overrides','pk_overrides');add('custom_medications','custom_medications','name');
  };
  const plans=()=>{
    add('plans','plans','start_date,id');add('weekdays','plan_weekdays','weekday');add('dates','plan_dates','local_date');add('steps','plan_steps','from_date');
    add('occurrence_overrides','occurrence_overrides');add('phase_text_overrides','phase_text_overrides');add('details','plan_jab_details');
  };
  const table={jabs:'jabs',sites:'sites',weights:'weights','side-effects':'side_effects',effects:'effect_types',vials:'vials','check-ins':'check_ins'}[resource];
  if(resource==='bootstrap'){
    keys.push('coach_notes');queries.push(coachNotesStatement(db,scope));
    metricSpecs=appMetricQueries(db,scope);
    for(const query of metricSpecs){keys.push(query.key);queries.push(query.statement);}
    keys.push('attribution','actor');queries.push(attributionStatement(db,scope,checkedAt),db.prepare('SELECT coach_id FROM coach_links WHERE id=?').bind(scope.args[0]));
    add('settings','settings');add('jabs','jabs','occurred_at DESC,id');add('sites','sites','position,name,id');catalog();plans();
    for(const [name,order] of [['weights','occurred_at DESC,id'],['side_effects','occurred_at DESC,id'],['effect_types','builtin DESC,name,id'],['vials','active DESC,name,id'],['check_ins','local_date DESC,occurred_at DESC,id'],['jab_supply_uses','jab_id,supply_id']])add(name,name,order);
    // Garmin cycle data, shown to coaches in the app like other records (1a3).
    if(garminEnabled)for(const [i,statement] of coachCycleStatements(db,scope).entries()){keys.push('garmin_cycle_'+i);queries.push(statement);}
  }else if(resource==='feelings'||resource==='appetite'){
    await contextBatch(db,scope);
    fail(410,'Daily check-ins have moved. Reload Peakfade to use timed check-ins.','check_ins_moved');
  }else if(table){
    const day=['feelings','appetite'].includes(resource);
    invalidDay=day&&id&&!validDate(id);
    add('rows',table,resource==='jabs'?'occurred_at DESC,id':resource==='sites'?'position,name,id':day?'local_date DESC':'',id?` AND ${day?'local_date':'id'}=?`:'',id?[id]:[]);
  }else if(resource==='settings')add('settings','settings');
  else if(resource==='medications')catalog();
  else if(resource==='plans'||resource==='occurrences')plans();
  else if(resource==='phase-texts'){
    add('phase_text_overrides','phase_text_overrides','',id?' AND substance_key=?':'',id?[id]:[]);
    // An unreleased substance answers as an unknown one while the switch is off.
    if(id){keys.push('known');queries.push(db.prepare(`SELECT id FROM substances WHERE id=? AND ${released(id,combinationEnabled)?1:0} UNION ALL SELECT id FROM custom_medications WHERE user_id=${scope.subject} AND id=?`).bind(id,...scope.args,id));}
  }else if(resource!=='coach-context')fail(404,'Not found.','not_found');
  if (resource === 'bootstrap' || resource === 'settings') {
    keys.push('viewer_display');
    queries.push(db.prepare('SELECT level_average FROM settings WHERE user_id=(SELECT coach_id FROM coach_links WHERE id=?)').bind(scope.args[0]));
  }
  // The guard and all selects share one transaction/snapshot. There is no
  // account() call here: coach reads never provision or seed a followed user.
  const result=await contextBatch(db,scope,queries),context=viewContext(result[1].results[0],checkedAt);
  if(invalidDay)fail(400,'Use a valid local date.','local_date_invalid');
  const rows=Object.fromEntries(keys.map((key,i)=>[key,result[i+2].results]));
  if (rows.viewer_display && rows.settings[0]) rows.settings[0].level_average = rows.viewer_display[0]?.level_average ?? 'off';
  const meds=()=>medicationModel(rows.defaults,rows.pk_overrides,rows.custom_medications,rows.brands);
  const state=()=>planModel(rows.plans,rows.weekdays,rows.dates,rows.steps,rows.occurrence_overrides,rows.phase_text_overrides,rows.details);
  let payload;
  if(resource==='coach-context')return {view_context:context};
  if(resource==='bootstrap'){
    const {jabs,sites,weights,side_effects,effect_types,vials,check_ins,jab_supply_uses}=rows;
    const metrics=appMetricProjection(metricSpecs,metricSpecs.map(q=>({results:rows[q.key]})));
    // dose-enable-1b: a pen supply's total reads rounded here and in the table read below (combination.js penTotal).
    payload={jabs,sites,settings:rows.settings[0],...meds(),...state(),weights,side_effects,effect_types,vials:vials.map(v=>supplyRow(presentAmount(penTotal(v)),combinationEnabled)),check_ins,jab_supply_uses,...metrics,change_attribution:historyProjection(rows.attribution,rows.attribution.length,{actorId:rows.actor[0].coach_id,sharedName:context.shared_name}).events};
    payload.api_enabled=apiEnabled;
    if(garminEnabled)Object.assign(payload,{garmin_enabled:true,...coachCycleProjection([0,1,2].map(i=>({results:rows['garmin_cycle_'+i]})))});
    // Intervals.icu values reach coaches like other values, with the same 179 line.
    if(intervalsEnabled)Object.assign(payload,intervalsViewState());
    payload.coach_notes=coachNotesProjection(rows.coach_notes,{actorId:rows.actor[0].coach_id,sharedName:context.shared_name});
  }else if(table){const shown=row=>table==='vials'?supplyRow(presentAmount(penTotal(row)),combinationEnabled):presentAmount(row);payload=id?shown(rows.rows[0]):rows.rows.map(shown);if(payload===undefined)fail(404,'Entry not found.','entry_not_found');}
  else if(resource==='settings')payload=rows.settings[0];
  else if(resource==='medications')payload=meds();
  else if(resource==='phase-texts'){
    if(id&&!rows.known.length)fail(404,'Substance not found.','substance_not_found');payload=rows.phase_text_overrides;
  }else{
    const value=state();
    if(resource==='plans'){payload=id?value.plans.find(p=>p.id===id):value.plans;if(payload===undefined)fail(404,'Plan not found.','plan_not_found');}
    // The planned rows' window: the shared check's refusal with its code (planner.js plan_window).
    else if(!id){try{payload=occurrences(value,Date.parse(url.searchParams.get('from')),Date.parse(url.searchParams.get('to')));}catch(error){fail(400,error.message,error.code);}}
    else{
      const match=/^([^:]{1,100}):(\d{4}-\d{2}-\d{2})$/.exec(id),plan=match&&value.plans.find(p=>p.id===match[1]);
      const item=plan&&validDate(match[2])&&occurrence(plan,match[2],value.occurrence_overrides);
      if(!item)fail(404,'Occurrence not found.','occurrence_not_found');payload={...item,site_id:plan.jab_site_id,notes:plan.jab_notes};
    }
  }
  // Lists retain their array shape inside data; objects retain their fields.
  // Every coach response carries metadata, including otherwise-empty lists.
  return Array.isArray(payload)?{data:payload,view_context:context}:{...payload,view_context:context};
}
