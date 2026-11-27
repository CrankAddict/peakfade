import { stmt } from './api-access-db.js';
import { apiFail } from './api-errors.js';
import { validDate,localDate } from '../public/lib/planner.js';
import { unitToKg } from '../public/lib/logs.js';
import { METRICS,MANUAL_SOURCE,mainSourceId } from '../public/lib/daily-metrics.js';
import { validateWeightKg,instant } from './logs-api.js';
import { entryZone } from './entry-zone.js';
import { feedStatements } from './api-feed.js';
import { METRIC_COLUMNS,SOURCE_COLUMNS,PREFERENCE_COLUMNS } from './metric-data.js';

export const IMPORT_DAYS=90;
// 140a: one main source replaces the per-measurement preferences. Old
// metric-preferences/{metric} and MCP metric_preference callers get this.
export const MAIN_SOURCE_KEY='main';
export const PREFERENCES_REPLACED_MESSAGE='Per-measurement preferred sources were replaced by one main source for all measurements. Use metric-preferences/main (MCP: save_record type main_source) with {"source_id": "..."} or null.';
const fields=(value,allowed)=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!allowed.includes(k)))apiFail(400,'invalid_fields');};
const finite=value=>typeof value==='number'&&Number.isFinite(value);
function metricValue(metric,input){
  if(!METRICS.includes(metric))apiFail(400,'unknown_metric');
  fields(input,['value','unit',...(metric==='hrv'?['type']:[])]);
  if(!finite(input.value))apiFail(422,'invalid_metric_value');
  const unit={sleep_hours:'h',hrv:'ms',resting_hr:'bpm'}[metric];
  if(metric==='weight'?!['kg','lb'].includes(input.unit):input.unit!==unit)apiFail(422,'invalid_metric_unit');
  const value=metric==='weight'?validateWeightKg(unitToKg(input.value,input.unit)):input.value;
  if(metric==='sleep_hours'&&(value<0||value>24)||metric==='resting_hr'&&value<=0||metric==='hrv'&&value<0)apiFail(422,'invalid_metric_value');
  if(metric==='hrv'&&!['SDNN','RMSSD'].includes(input.type))apiFail(422,'hrv_type_required');
  // Keep the legacy nullable storage/output column stable for supported metrics.
  return {metric,value,unit:metric==='weight'?'kg':unit,original_value:input.value,original_unit:input.unit,hrv_type:input.type??null,scale_max:null};
}
function dayValues(day,at,{manual=false}={}){
  fields(day,['date','timezone','observed_at','metrics',...(manual?['manual_override']:[])]);
  const timezone=entryZone(day.timezone,null);
  if(!day.timezone||!validDate(day.date)||day.date>localDate(at,timezone))apiFail(422,'invalid_measurement_date');
  const observed_at=Object.hasOwn(day,'observed_at')?instant(day.observed_at,at):null;
  if(observed_at&&localDate(Date.parse(observed_at),timezone)!==day.date)apiFail(422,'measurement_day_mismatch');
  fields(day.metrics,METRICS);
  if(!Object.keys(day.metrics).length)apiFail(400,'empty_metrics');
  if(manual&&day.manual_override!==undefined&&typeof day.manual_override!=='boolean')apiFail(400,'invalid_fields');
  return Object.entries(day.metrics).map(([metric,value])=>({...metricValue(metric,value),local_date:day.date,timezone,observed_at,manual_override:manual&&day.manual_override===true?1:0}));
}
function importValues(body,at){
  if(!Object.hasOwn(body,'days'))return dayValues(body,at);
  fields(body,['days']);
  if(!Array.isArray(body.days)||!body.days.length||body.days.length>IMPORT_DAYS)apiFail(400,'invalid_import_batch');
  const dates=new Set(),rows=[];
  for(const day of body.days){const values=dayValues(day,at);if(dates.has(day.date))apiFail(400,'duplicate_import_day');dates.add(day.date);rows.push(...values);}
  return rows;
}
const valueKeys=['metric','local_date','timezone','observed_at','value','unit','original_value','original_unit','hrv_type','scale_max','source_label','source_kind','manual_override'];
const facts=row=>row?Object.fromEntries(['source_id',...valueKeys].map(k=>[k,row[k]])):null;
function changedFacts(before,after){
  if(!before||!after)return [facts(before),facts(after)];
  const keys=['source_id',...valueKeys].filter(k=>before[k]!==after[k]);
  return [Object.fromEntries(keys.map(k=>[k,before[k]])),Object.fromEntries(keys.map(k=>[k,after[k]]))];
}
function audit(db,uid,requestId,at,kind,id,action,before,after,{owner=false}={}){
  const [oldValue,newValue]=changedFacts(before,after);
  // API context supplies immutable attribution at commit. App changes have
  // a null grant reference, projected as owner by the shared history read.
  return stmt(db,`INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT ?,?,?,?, 'api_key',COALESCE((SELECT label FROM api_write_context WHERE user_id=?),'Manual'),
    (SELECT grant_id FROM api_write_context WHERE user_id=?),NULL,?,?,?,?,?,?,'owner'`,
    uid,crypto.randomUUID(),requestId,uid,uid,uid,at,action,kind,id,
    oldValue===null?null:JSON.stringify(oldValue),newValue===null?null:JSON.stringify(newValue));
}
function summaryAudit(db,uid,requestId,at,counts,days,metrics){
  return stmt(db,`INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT ?,?,?,c.actor_id,'api_key',c.label,c.grant_id,NULL,?,'imported','imports',?,NULL,?,'owner'
    FROM api_write_context c WHERE c.user_id=?`,uid,crypto.randomUUID(),requestId,at,requestId,JSON.stringify({counts,days,metrics}),uid);
}
export async function prepareMetrics({db,uid,r,method,body,at,requestId,credential=null}){
  const statements=[],counts=Object.fromEntries(METRICS.map(metric=>[metric,{created:0,updated:0,unchanged:0}]));
  if(r.resource==='metric-preferences'){
    if(r.metric!==MAIN_SOURCE_KEY)apiFail(410,'metric_preferences_replaced',{message:PREFERENCES_REPLACED_MESSAGE});
    fields(body,['source_id']);if(body.source_id!==null&&typeof body.source_id!=='string')apiFail(400,'invalid_fields');
    // The main source is one automatic source the person has (never Manual, which always counts first).
    // A key or connection without "Share Garmin data" cannot see, so cannot choose, Garmin.
    const [rows,sources]=await db.batch([stmt(db,`SELECT ${PREFERENCE_COLUMNS} FROM metric_preferences WHERE user_id=?`,uid),stmt(db,`SELECT ${SOURCE_COLUMNS} FROM metric_sources WHERE user_id=?`,uid)]);
    const automatic=sources.results.filter(s=>s.id!==MANUAL_SOURCE&&s.kind!=='manual'&&!(credential&&s.id==='garmin'&&credential.grant?.share_garmin!==1));
    const source=body.source_id===null?null:automatic.find(s=>s.id===body.source_id)??null;
    if(body.source_id!==null&&!source)apiFail(404,'source_unavailable');
    // Every measurement row holds the main source, so exports and older readers see one choice.
    const current=rows.results.filter(p=>METRICS.includes(p.metric)),old=mainSourceId({metric_preferences:current,metric_sources:sources.results});
    if(source?current.length===METRICS.length&&current.every(p=>p.source_id===source.id):!current.length)return {statements,counts,source_id:source?.id??null};
    statements.push(...(source?METRICS.map(metric=>stmt(db,'INSERT INTO metric_preferences(user_id,metric,source_id,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id,metric) DO UPDATE SET source_id=excluded.source_id,updated_at=excluded.updated_at',uid,metric,source.id,at)):
      [stmt(db,`DELETE FROM metric_preferences WHERE user_id=? AND metric IN (${METRICS.map(()=>'?').join(',')})`,uid,...METRICS)]));
    statements.push(audit(db,uid,requestId,at,'metric-preferences',MAIN_SOURCE_KEY,'edited',old?{source_id:old}:null,source?{source_id:source.id}:null),
      ...feedStatements(db,uid,{kind:'metric-preferences',id:MAIN_SOURCE_KEY,at,invalidate:['daily_metrics','weights']}));
    return {statements,counts,source_id:source?.id??null};
  }
  if(r.resource==='metrics'){
    fields(body,[]);if(!METRICS.includes(r.metric)||!validDate(r.date))apiFail(400,'invalid_fields');
    const old=await stmt(db,`SELECT ${METRIC_COLUMNS} FROM daily_metric_values WHERE user_id=? AND source_id=? AND metric=? AND local_date=?`,uid,r.source_id,r.metric,r.date).first();
    if(!old)apiFail(404,'record_unavailable');
    // A key or connection without "Share Garmin data" cannot see, so cannot delete, Garmin values.
    if(credential&&old.source_id==='garmin'&&credential.grant?.share_garmin!==1)apiFail(404,'record_unavailable');
    statements.push(audit(db,uid,requestId,at,'metrics',old.id,'deleted',old,null),
      stmt(db,"UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,?),?) WHERE user_id=? AND entity_kind IN ('metrics','metric-values') AND entity_id=?",at+2592000000,at+2592000000,uid,old.id),
      stmt(db,'DELETE FROM daily_metric_values WHERE user_id=? AND id=?',uid,old.id),
      ...feedStatements(db,uid,{kind:'metrics',id:old.id,action:'deleted',at,invalidate:['daily_metrics','weights']}));
    return {statements,counts,source_id:old.source_id};
  }
  const manual=r.resource==='records',source_id=manual?MANUAL_SOURCE:'key:'+credential.grant.id,label=manual?'Manual':credential.grant.name.slice(0,60),kind=manual?'manual':'api_key';
  let values;
  if(manual){
    fields(body,['date','timezone','observed_at','metric','value','unit','type','manual_override']);
    const {metric,value,unit,type,...day}=body;
    values=dayValues({...day,metrics:{[metric]:{value,unit,...(type===undefined?{}:{type})}}},at,{manual:true});
  }else values=importValues(body,at);
  const types=new Set(values.filter(v=>v.metric==='hrv').map(v=>v.hrv_type));
  const source=await stmt(db,'SELECT hrv_type FROM metric_sources WHERE user_id=? AND id=?',uid,source_id).first();
  if(types.size>1||source?.hrv_type&&types.size&& !types.has(source.hrv_type))apiFail(409,'hrv_type_conflict');
  const hrv_type=[...types][0]??null;
  statements.push(stmt(db,`INSERT INTO metric_sources(user_id,id,kind,label,grant_id,hrv_type,created_at) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(user_id,id) DO UPDATE SET label=excluded.label,hrv_type=COALESCE(metric_sources.hrv_type,excluded.hrv_type)`,uid,source_id,kind,label,manual?null:credential.grant.id,hrv_type,at));
  if(hrv_type)statements.push(stmt(db,"SELECT CASE WHEN (SELECT hrv_type FROM metric_sources WHERE user_id=? AND id=?)=? THEN 1 ELSE json('HRV_TYPE_CONFLICT') END",uid,source_id,hrv_type));
  const dates=[...new Set(values.map(v=>v.local_date))];
  const previous=(await stmt(db,`SELECT ${METRIC_COLUMNS} FROM daily_metric_values WHERE user_id=? AND source_id=? AND local_date IN (SELECT value FROM json_each(?))`,uid,source_id,JSON.stringify(dates)).all()).results;
  const oldByKey=new Map(previous.map(row=>[row.local_date+'|'+row.metric,row]));
  if(manual&&method==='PUT'){
    const target=await stmt(db,'SELECT source_id,local_date,metric FROM daily_metric_values WHERE user_id=? AND id=?',uid,r.id).first();
    if(!target||target.source_id!==MANUAL_SOURCE)apiFail(404,'record_unavailable');
    if(target.local_date!==values[0].local_date||target.metric!==values[0].metric)apiFail(409,'measurement_identity_changed');
  }
  for(const value of values){
    const old=oldByKey.get(value.local_date+'|'+value.metric),row={...value,source_id,source_label:label,source_kind:kind};
    if(old&&old.timezone!==row.timezone)apiFail(409,'measurement_identity_changed');
    if(manual&&method==='POST'&&old)apiFail(409,'manual_metric_exists');
    if(old&&valueKeys.filter(key=>!['source_label','source_kind'].includes(key)).every(key=>old[key]===row[key])){counts[value.metric].unchanged++;continue;}
    const id=old?.id??crypto.randomUUID();counts[value.metric][old?'updated':'created']++;
    const columns=['user_id','id','source_id',...valueKeys,'created_at','updated_at'];
    statements.push(stmt(db,`INSERT INTO daily_metric_values(${columns.join(',')}) VALUES(${columns.map(()=>'?').join(',')})
      ON CONFLICT(user_id,source_id,metric,local_date) DO UPDATE SET ${valueKeys.map(k=>k+'=excluded.'+k).join(',')},updated_at=excluded.updated_at`,
      uid,id,source_id,...valueKeys.map(k=>row[k]),old?.created_at??at,at),
      audit(db,uid,requestId,at,manual?'metrics':'metric-values',id,old?'edited':'created',old,row));
  }
  const changed=Object.values(counts).some(c=>c.created+c.updated);
  if(changed){
    if(!manual)statements.push(summaryAudit(db,uid,requestId,at,counts,dates.length,[...new Set(values.map(v=>v.metric))]));
    statements.push(...feedStatements(db,uid,{kind:'metrics',at,invalidate:['daily_metrics','weights']}));
  }
  return {statements,counts,source_id};
}
export async function appMetricMutation({db,uid,resource,id,method,body,at}){
  const revision=(await stmt(db,'SELECT revision FROM api_subject_state WHERE user_id=?',uid).first())?.revision??0;
  let r;
  if(resource==='metric-preferences'&&method==='PUT'){
    r={resource,metric:id};
  }else if(resource==='daily-metrics'&&(method==='POST'&&!id||method==='PUT'&&id)){
    // App-only entry rules; the paused API/MCP validators retain their contract.
    fields(body,['date','timezone','metric','value','unit','type']);
    if(!['resting_hr','hrv','sleep_hours'].includes(body.metric))apiFail(400,'unknown_metric');
    if(!finite(body.value)||body.metric==='resting_hr'&&(!Number.isInteger(body.value)||body.value<1||body.value>300)||
      body.metric==='hrv'&&(body.value<0||body.value>1000)||body.metric==='sleep_hours'&&(body.value<0||body.value>24))apiFail(422,'invalid_metric_value');
    r={resource:'records',id};
  }
  else if(resource==='daily-metrics'&&method==='DELETE'){
    const old=await stmt(db,'SELECT source_id,metric,local_date FROM daily_metric_values WHERE user_id=? AND id=?',uid,id).first();
    if(!old)apiFail(404,'record_unavailable');if(!METRICS.includes(old.metric))apiFail(400,'unknown_metric');r={resource:'metrics',source_id:old.source_id,metric:old.metric,date:old.local_date};body={};
  }else apiFail(405,'method_not_allowed');
  const prepared=await prepareMetrics({db,uid,r,method,body,at,requestId:crypto.randomUUID()});
  try{await db.batch([stmt(db,"SELECT CASE WHEN EXISTS(SELECT 1 FROM users WHERE user_id=?) AND COALESCE((SELECT revision FROM api_subject_state WHERE user_id=?),0)=? THEN 1 ELSE json('METRIC_STATE_CHANGED') END",uid,uid,revision),...prepared.statements]);}
  catch(error){if(/malformed JSON|METRIC_STATE_CHANGED/.test(error.message))apiFail(409,'state_changed');throw error;}
  return {saved:true,...(method==='DELETE'?{deleted:true}:{})};
}
