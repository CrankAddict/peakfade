import { stmt } from './api-access-db.js';
import { HttpError } from './auth.js';
import { validDate } from '../public/lib/planner.js';
import { METRICS } from '../public/lib/daily-metrics.js';
export const METRIC_FILTER=`metric IN (${METRICS.map(metric=>"'"+metric+"'").join(',')})`;
export const metricTableFilter=table=>['daily_metric_values','metric_preferences'].includes(table)?' AND '+METRIC_FILTER:'';
export const METRIC_COLUMNS='id,source_id,metric,local_date,timezone,observed_at,value,unit,original_value,original_unit,hrv_type,scale_max,source_label,source_kind,manual_override,provider_revision,provider_event_id,created_at,updated_at';
export const SOURCE_COLUMNS='id,kind,label,hrv_type,created_at';
export const PREFERENCE_COLUMNS='metric,source_id,updated_at';
// REST/MCP only: Garmin rows reach a key or AI connection only with its own
// "Share Garmin data" switch (scope.hideGarmin is false only then).
export const garminRowFilter=(scope,key)=>!scope.hideGarmin?'':key==='metric_sources'?" AND id<>'garmin'":key==='daily_metric_values'?" AND source_id<>'garmin'":'';
export function metricQueries(db,scope,{limit=null}={}){
  return [['daily_metric_values',METRIC_COLUMNS,'local_date,id'],['metric_sources',SOURCE_COLUMNS,'id'],['metric_preferences',PREFERENCE_COLUMNS,'metric']]
    .map(([key,columns,order])=>({key,limit:limit??Infinity,statement:stmt(db,`SELECT ${columns} FROM ${key} WHERE user_id=${scope.subject}${metricTableFilter(key)}${garminRowFilter(scope,key)} ORDER BY ${order}${limit===null?'':' LIMIT ?'}`,...scope.args,...(limit===null?[]:[limit+1]))}));
}
export async function metricState(db,uid){
  const queries=appMetricQueries(db,{subject:'?',args:[uid]}),result=await db.batch(queries.map(q=>q.statement));
  return appMetricProjection(queries,result);
}

export const APP_METRIC_LIMITS=Object.freeze({weights:256,wellness:256,period:2048,sources:256,latest:1280});
// Round 4 part 2b: the app's measurement reads refuse with stable codes too (no screen shows these sentences today).
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};
export function appMetricRequest(url){
  const p=url.searchParams,keys=[...p.keys()];
  if(keys.some(key=>!['from','to','cursor','wellness_cursor','version'].includes(key)||p.getAll(key).length!==1))fail(400,'Invalid measurement filter.','measurement_filter');
  if(p.has('cursor')||p.has('wellness_cursor')){
    const key=p.has('wellness_cursor')?'wellness_cursor':'cursor';
    if(keys.length!==1||p.get(key).length>512)fail(400,'Invalid measurement cursor.','measurement_cursor');
    let cursor;try{cursor=JSON.parse(p.get(key));}catch{fail(400,'Invalid measurement cursor.','measurement_cursor');}
    if(!Array.isArray(cursor)||cursor.length!==3||typeof cursor[0]!=='string'||cursor[0].length>100||!validDate(cursor[1])||typeof cursor[2]!=='string'||!cursor[2]||cursor[2].length>100)fail(400,'Invalid weight cursor.','weight_cursor');
    return {kind:key==='wellness_cursor'?'wellness':'weights',version:cursor[0],after:cursor.slice(1)};
  }
  const from=p.get('from'),to=p.get('to'),version=p.get('version');
  if(!validDate(from)||!validDate(to)||from>to||(Date.parse(to)-Date.parse(from))/86400000>=31||version!==null&&version.length>100)fail(400,'Choose at most 31 measurement days.','measurement_days');
  return {kind:'period',from,to,version};
}
export function appMetricQueries(db,scope,request={kind:'bootstrap'}){
  const {kind,after,from,to}=request,queries=[];
  const add=(key,columns,where,order,limit,args=[])=>queries.push({key,limit,statement:stmt(db,`SELECT ${columns} FROM daily_metric_values WHERE user_id=${scope.subject}${where} ORDER BY ${order} LIMIT ?`,...scope.args,...args,limit+1)});
  if(kind==='bootstrap'||kind==='weights')add('daily_metric_values',METRIC_COLUMNS," AND metric='weight'"+(after?' AND (local_date,id)>(?,?)':''),'local_date,id',APP_METRIC_LIMITS.weights,after??[]);
  if(kind==='bootstrap'||kind==='wellness')add('wellness_values',METRIC_COLUMNS," AND metric IN ('resting_hr','hrv','sleep_hours')"+(after?' AND (local_date,id)<(?,?)':''),'local_date DESC,id DESC',APP_METRIC_LIMITS.wellness,after??[]);
  if(kind==='period')add('recap_metric_values',METRIC_COLUMNS," AND metric IN ('resting_hr','hrv','sleep_hours') AND local_date>=? AND local_date<=?",'local_date,id',APP_METRIC_LIMITS.period,[from,to]);
  queries.push({key:'metric_meta',limit:1,statement:stmt(db,`SELECT
    COALESCE((SELECT epoch||':'||revision FROM api_subject_state WHERE user_id=${scope.subject}),'initial:0') AS version,
    (SELECT MIN(local_date) FROM daily_metric_values WHERE user_id=${scope.subject} AND ${METRIC_FILTER}) AS first_date,
    EXISTS(SELECT 1 FROM daily_metric_values WHERE user_id=${scope.subject} AND ${METRIC_FILTER} AND source_kind<>'manual') AS has_imports`,...scope.args,...scope.args,...scope.args)});
  if(!['weights','wellness'].includes(kind))queries.push({key:'metric_preferences',limit:METRICS.length,statement:stmt(db,`SELECT ${PREFERENCE_COLUMNS} FROM metric_preferences WHERE user_id=${scope.subject} AND ${METRIC_FILTER} ORDER BY metric LIMIT ?`,...scope.args,METRICS.length+1)});
  if(kind==='bootstrap'){
    queries.push({key:'metric_sources',limit:APP_METRIC_LIMITS.sources,statement:stmt(db,`SELECT ${SOURCE_COLUMNS} FROM metric_sources WHERE user_id=${scope.subject} ORDER BY id LIMIT ?`,...scope.args,APP_METRIC_LIMITS.sources+1)});
    queries.push({key:'metric_latest',limit:APP_METRIC_LIMITS.latest,statement:stmt(db,`WITH owner AS (SELECT ${scope.subject} AS uid),
      sources AS (SELECT id,user_id FROM metric_sources WHERE user_id=(SELECT uid FROM owner) ORDER BY id LIMIT ?),
      kinds(metric) AS (VALUES('weight'),('sleep_hours'),('hrv'),('resting_hr'))
      SELECT ${METRIC_COLUMNS.split(',').map(c=>'v.'+c).join(',')} FROM sources s CROSS JOIN kinds k
      JOIN daily_metric_values v ON v.user_id=s.user_id AND v.id=(SELECT id FROM daily_metric_values WHERE user_id=s.user_id AND source_id=s.id AND metric=k.metric ORDER BY local_date DESC LIMIT 1)
      ORDER BY v.source_id,v.metric LIMIT ?`,...scope.args,APP_METRIC_LIMITS.sources+1,APP_METRIC_LIMITS.latest+1)});
  }
  return queries;
}
export function appMetricProjection(queries,results,request={kind:'bootstrap'}){
  const rows=Object.fromEntries(queries.map((q,i)=>{
    const values=results[i].results;
    if(!['daily_metric_values','wellness_values'].includes(q.key)&&values.length>q.limit)fail(503,'Too many measurement sources or values for this view.','measurement_too_many');
    return [q.key,values];
  })),meta=rows.metric_meta[0];
  if(request.version&&request.version!==meta.version)fail(409,'Measurements changed. Reload the view.','measurements_changed');
  if(request.kind==='period')return {recap_metric_values:rows.recap_metric_values,metric_preferences:rows.metric_preferences,metric_version:meta.version,metric_period:{from:request.from,to:request.to,status:'ready'}};
  let wellness={};
  if(rows.wellness_values){
    const values=rows.wellness_values.slice(0,APP_METRIC_LIMITS.wellness),last=values.at(-1);
    wellness={wellness_values:values,wellness_cursor:rows.wellness_values.length>values.length?JSON.stringify([meta.version,last.local_date,last.id]):null};
  }
  if(request.kind==='wellness')return {...wellness,metric_version:meta.version};
  const values=rows.daily_metric_values.slice(0,APP_METRIC_LIMITS.weights),last=values.at(-1);
  const payload={daily_metric_values:values,metric_weights_cursor:rows.daily_metric_values.length>values.length?JSON.stringify([meta.version,last.local_date,last.id]):null,metric_version:meta.version};
  if(request.kind==='weights')return payload;
  return {...payload,...wellness,metric_sources:rows.metric_sources,metric_preferences:rows.metric_preferences,
    metric_summary:{...meta,has_manual_wellness:rows.metric_latest.some(r=>r.source_kind==='manual'&&['resting_hr','hrv','sleep_hours'].includes(r.metric)),latest:rows.metric_latest}};
}
export async function appMetricRead(db,uid,url){
  const request=appMetricRequest(url),queries=appMetricQueries(db,{subject:'?',args:[uid]},request);
  return appMetricProjection(queries,await db.batch(queries.map(q=>q.statement)),request);
}
