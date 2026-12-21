import { HttpError } from './auth.js';
import { historySource } from './audit-retention.js';
import { feedStatements } from './api-feed.js';
import { contextBatch, viewContext, denied } from './view-context.js';
import { noteStatements } from './coach-notes.js';
import { METRICS } from '../public/lib/daily-metrics.js';
import { penTotalEvent } from './combination.js';

const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const fail=(status,message,code)=>{throw Object.assign(new HttpError(status,message),code?{code}:{});};
export const changed=()=>fail(409,'Shared data changed. Reload before saving.','COACH_STATE_CHANGED');
export const check=(db,sql,args=[])=>stmt(db,`SELECT CASE WHEN (${sql}) THEN 1 ELSE json('CHANGE_GUARD') END`,...args);
export function rowCheck(db,table,uid,id,row,keys=Object.keys(row??{})) {
  return check(db,`EXISTS(SELECT 1 FROM ${table} WHERE user_id=? AND id=?${keys.map(k=>` AND ${k} IS ?`).join('')})`,[uid,id,...keys.map(k=>row[k])]);
}
const fields={
  plan:['id','medication_id','dose_unit','substance_id','brand_id','custom_id','rule','interval_days','local_time','timezone','start_date','end_date','dose','max_count','fold','active','replaces_id','valid_from_at','valid_until_at','weekdays','dates','steps','jab_site_id','jab_notes'],
  occurrence:['id','plan_id','original_date','scheduled_at','status','logged_jab_id','dose','dose_unit','timezone','moved'],
  custom_medication:['id','name','route','dose_unit','half_life','tmax','bioavailability'],site:['id','name'],effect:['id','name'],
};
function facts(kind,value) {
  if(value==null)return null;
  return Object.fromEntries(fields[kind].filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]));
}
export function changedFacts(kind,before,after){
  const left=facts(kind,before),right=facts(kind,after);
  if(left==null||right==null)return [left,right];
  const keys=new Set([...Object.keys(left),...Object.keys(right)]);
  const changed=[...keys].filter(key=>JSON.stringify(canonical(left[key]))!==JSON.stringify(canonical(right[key])));
  return [Object.fromEntries(changed.filter(key=>Object.hasOwn(left,key)).map(key=>[key,left[key]])),Object.fromEntries(changed.filter(key=>Object.hasOwn(right,key)).map(key=>[key,right[key]]))];
}
function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));return value;}
export async function requestDigest(request,body){
  const bytes=new TextEncoder().encode(JSON.stringify([request.method,new URL(request.url).pathname,canonical(body??null)]));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
}
export function writeHeaders(request){
  const requestId=request.headers.get('X-Peakfade-Request'),version=request.headers.get('X-Peakfade-Link-Version'),revision=request.headers.get('X-Peakfade-Revision');
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId??'')||!/^\d+$/.test(version??'')||!/^\d+$/.test(revision??'')||!Number.isSafeInteger(+version)||+version<1||!Number.isSafeInteger(+revision))fail(400,'Reload shared data before saving.','reload_shared');
  return {requestId,version:+version,revision:+revision};
}
export async function replayChange(db,uid,audit){
  const event=await stmt(db,'SELECT id,entity_id,request_digest,actor_id,link_ref FROM coach_change_events WHERE user_id=? AND request_id=?',uid,audit.requestId).first();
  if(!event)return null;
  if(event.request_digest!==audit.digest||event.actor_id!==audit.actorId||event.link_ref!==audit.link)fail(409,'This request has already been used.','request_used');
  return event;
}
// Every audited mutation, including old self clients, uses this single batch.
// SQL guards precede mutations; a failed event insert rolls back the batch.
export function changeWriter({db,uid,actorId=uid,email,now,scope=null,requestId=crypto.randomUUID(),digest='',version,revision,link=null}) {
  let lastEvent=null,metadata=null;
  return {
    coach:!!scope,
    get event(){return lastEvent;},get metadata(){return metadata;},
    async save(statements,event,guards=[]){
      const id=crypto.randomUUID(),at=now(),[before,after]=changedFacts(event.kind,event.before,event.after).map(value=>JSON.stringify(value));
      const note=event.note?noteStatements(db,uid,id,event.note,at):null;
      const noteValues=event.note?[1,event.note.before?.text??null,event.note.text||null,event.note.before?at+30*86400000:null]:[0,null,null,null];
      const prefix=scope?[scope.guard,
        check(db,`EXISTS(SELECT 1 FROM coach_links WHERE id=? AND owner_id=? AND coach_id=? AND can_plan=1 AND version=?)`,[link,uid,actorId,version]),
        check(db,'COALESCE((SELECT revision FROM coach_subject_versions WHERE user_id=?),0)=?',[uid,revision]),
      ]:[];
      const audit=scope?stmt(db,`INSERT INTO coach_change_events(user_id,id,request_id,actor_id,actor_kind,actor_email,actor_label,actor_ref,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,request_digest,note_changed,note_before,note_after,note_values_expire_at)
        SELECT l.owner_id,?,?,l.coach_id,'coach',a.email,l.private_label,l.actor_ref,l.id,?,?,?,?,?,?,?,?,?,?,? FROM coach_links l JOIN users a ON a.user_id=l.coach_id WHERE l.id=? AND l.owner_id=? AND l.coach_id=?`,
        id,requestId,at,event.action,event.kind,event.id,before,after,digest,...noteValues,link,uid,actorId):
        stmt(db,`INSERT INTO coach_change_events(user_id,id,request_id,actor_id,actor_kind,actor_email,actor_label,actor_ref,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,request_digest,note_changed,note_before,note_after,note_values_expire_at)
        VALUES(?,?,?,?,'owner',NULL,NULL,'',NULL,?,?,?,?,?,?,?,?,?,?,?)`,uid,id,requestId,actorId,at,event.action,event.kind,event.id,before,after,digest,...noteValues);
      try{
        const feedKind={plan:'plans',occurrence:'occurrences',custom_medication:'medications',site:'sites',effect:'effects'}[event.kind];
        const results=await db.batch([...prefix,...guards,...(note?[note.guard]:[]),...statements,...(note?.statements??[]),audit,
          check(db,'EXISTS(SELECT 1 FROM coach_change_events WHERE user_id=? AND id=?)',[uid,id]),
          ...(scope&&event.action.startsWith('note_')?[stmt(db,`INSERT OR IGNORE INTO reminder_events(user_id,id,kind,occurred_at)
            SELECT ?,?,'coach',? WHERE EXISTS(SELECT 1 FROM reminder_preferences WHERE user_id=? AND coach_changes=1)`,uid,'coach:'+id,at,uid)]:[]),
          stmt(db,'INSERT INTO coach_subject_versions(user_id,revision) VALUES(?,1) ON CONFLICT(user_id) DO UPDATE SET revision=revision+1',uid),
          ...(event.action.startsWith('note_')?[]:feedStatements(db,uid,{kind:feedKind,id:event.id,at,action:['site','effect'].includes(event.kind)?'upsert':event.kind==='custom_medication'&&event.action==='deleted'?'deleted':'invalidate',invalidate:[feedKind,'levels','period','waiting_doses']})),...(scope?[scope.metadata]:[])]);
        lastEvent={id,entity_id:event.id,request_id:requestId};
        if(scope)metadata=viewContext(results.at(-1).results[0],at);
        const offset=prefix.length+guards.length+(note?1:0);
        return results.slice(offset,offset+statements.length);
      }catch(error){
        if(/malformed JSON|CHANGE_GUARD|COACH_CONTEXT_UNAVAILABLE/.test(error.message)){
          if(scope){const current=(await contextBatch(db,scope))[1].results[0];if(!current.can_plan)denied();}
          changed();
        }
        throw error;
      }
    },
  };
}
export function attributionStatement(db,scope,at=Date.now()){
  const source=historySource(scope,at,{ordered:true,notes:true});
  // Imported values already carry their source. Keep their retained audit in
  // export/history, without duplicating every value in bootstrap attribution.
  return stmt(db,`WITH history AS (SELECT * FROM (${source.sql}) WHERE entity_kind NOT IN ('metric-values','imports')) SELECT * FROM history e WHERE NOT EXISTS(SELECT 1 FROM history newer WHERE newer.entity_kind=e.entity_kind AND newer.entity_id=e.entity_id AND (newer.occurred_at>e.occurred_at OR (newer.occurred_at=e.occurred_at AND newer.history_order>e.history_order))) ORDER BY occurred_at DESC,id DESC`,...source.args);
}
// Read-time identity only: no new stored health copy or mutation-path work.
// The page, current record and retained deletion facts share the guarded read.
function identitySQL(at,owner){
  const uid='(SELECT uid FROM history_owner)',pick=(table,keys,id='id')=>`(SELECT json_object(${keys.flatMap(k=>[`'${k}'`,k]).join(',')}) FROM ${table} WHERE user_id=${uid} AND ${id}=h.entity_id)`;
  const plan=`(SELECT json_object('brand_id',p.brand_id,'custom_id',p.custom_id,'substance_id',p.substance_id,'dose',p.dose,'rule',p.rule,
    'interval_days',p.interval_days,'local_time',p.local_time,'timezone',p.timezone,'start_date',p.start_date,
    'weekdays',json((SELECT json_group_array(weekday) FROM (SELECT weekday FROM plan_weekdays WHERE user_id=${uid} AND plan_id=h.entity_id ORDER BY weekday))),
    'dates',json((SELECT json_group_array(local_date) FROM (SELECT local_date FROM plan_dates WHERE user_id=${uid} AND plan_id=h.entity_id ORDER BY local_date))))
    FROM plans p WHERE p.user_id=${uid} AND p.id=h.entity_id)`;
  const current=`CASE
    WHEN h.entity_kind='doses' THEN ${pick('jabs',['brand_id','custom_id','substance_id','dose','occurred_at','timezone'])}
    WHEN h.entity_kind='weights' THEN ${pick('weights',['occurred_at','timezone','date_only','entry_date','entry_timezone'])}
    WHEN h.entity_kind='metrics' THEN ${pick('daily_metric_values',['local_date','metric','source_label','hrv_type','timezone'])}
    WHEN h.entity_kind='check-ins' THEN ${pick('check_ins',['occurred_at','timezone','local_date','time_not_set'])}
    WHEN h.entity_kind='side-effects' THEN ${pick('side_effects',['occurred_at','timezone','effect_id','type'])}
    WHEN h.entity_kind IN ('plan','plans','plan-reminders') THEN ${plan}
    WHEN h.entity_kind IN ('site','sites') THEN ${pick('sites',['name'])}
    WHEN h.entity_kind IN ('effect','effects') THEN ${pick('effect_types',['name'])}
    WHEN h.entity_kind='supplies' THEN ${pick('vials',['name','type'])}
    WHEN h.entity_kind IN ('custom_medication','medications') THEN ${pick('custom_medications',['name'])}
    WHEN h.entity_kind='medication-model' THEN (SELECT json_object('name',name) FROM substances WHERE id=h.entity_id)
    WHEN h.entity_kind IN ('occurrence','occurrences') THEN (SELECT json_object('brand_id',p.brand_id,'custom_id',p.custom_id,'substance_id',p.substance_id,
      'original_date',substr(h.entity_id,instr(h.entity_id,':')+1),'local_time',p.local_time,'timezone',p.timezone,'scheduled_at',o.scheduled_at)
      FROM plans p LEFT JOIN occurrence_overrides o ON o.user_id=p.user_id AND o.plan_id=p.id AND o.original_date=substr(h.entity_id,instr(h.entity_id,':')+1)
      WHERE p.user_id=${uid} AND p.id=substr(h.entity_id,1,instr(h.entity_id,':')-1))
    WHEN h.entity_kind='phase-texts' THEN (SELECT json_object('substance_key',substance_key,'phase',phase) FROM phase_text_overrides
      WHERE user_id=${uid} AND substance_key=substr(h.entity_id,1,instr(h.entity_id,':')-1) AND phase=substr(h.entity_id,instr(h.entity_id,':')+1))
    ELSE NULL END`;
  const canonical=`CASE h.entity_kind WHEN 'custom_medication' THEN 'medications' WHEN 'plan' THEN 'plans' WHEN 'occurrence' THEN 'occurrences' WHEN 'site' THEN 'sites' WHEN 'effect' THEN 'effects' ELSE h.entity_kind END`;
  const deleted=owner?`,(SELECT before_json FROM api_health_audit d WHERE d.user_id=${uid} AND d.entity_kind=${canonical} AND d.entity_id=h.entity_id AND d.action='deleted' AND d.deleted_values_expire_at>${at} ORDER BY d.occurred_at DESC,d.audit_order DESC LIMIT 1),
    (SELECT before_json FROM coach_change_events d WHERE d.user_id=${uid} AND d.entity_kind=CASE WHEN h.entity_kind='medications' THEN 'custom_medication' ELSE h.entity_kind END AND d.entity_id=h.entity_id AND d.action='deleted' AND d.deleted_values_expire_at>${at} ORDER BY d.occurred_at DESC,d.audit_order DESC LIMIT 1)`:'';
  const keys=['name','type','effect_id','medication_id','brand_id','custom_id','substance_id','dose','occurred_at','timezone','date_only','entry_date','entry_timezone','local_date','time_not_set','rule','interval_days','local_time','start_date','weekdays','dates','original_date','scheduled_at','substance_key','phase'];
  keys.push('dose_unit','metric','source_label','hrv_type');
  return `CASE WHEN h.purged<>0 THEN NULL ELSE (SELECT json_group_object(key,CASE WHEN type IN ('array','object') THEN json(value) ELSE value END)
    FROM json_each(COALESCE(${current}${deleted},NULL)) WHERE key IN (${keys.map(k=>`'${k}'`).join(',')})) END`;
}
// The Change history panel hides events about measurements this app does not
// show (historyVisible in public/lib/coach-history.js). The first page's total
// applies the same rule here, so "Show all N" reveals exactly N events. Both
// tables only store valid JSON (CHECK json_valid); a metric counts when it is
// truthy in JavaScript.
const known=METRICS.map(metric=>`'${metric}'`).join(',');
const unknownMetric=column=>`CASE json_type(${column},'$.metric')
    WHEN 'text' THEN json_extract(${column},'$.metric') NOT IN ('',${known})
    WHEN 'integer' THEN json_extract(${column},'$.metric')<>0 WHEN 'real' THEN json_extract(${column},'$.metric')<>0
    WHEN 'true' THEN 1 WHEN 'object' THEN 1 WHEN 'array' THEN 1 ELSE 0 END`;
const visibleSQL=`CASE WHEN entity_kind='metric-preferences' THEN COALESCE(entity_id IN (${known},'main'),0)
    WHEN ${['before_json','after_json','identity_json'].map(unknownMetric).join(' OR ')} THEN 0
    WHEN entity_kind='imports' AND json_type(after_json,'$.metrics')='array'
      AND NOT EXISTS(SELECT 1 FROM json_each(after_json,'$.metrics') WHERE type='text' AND value IN (${known})) THEN 0
    ELSE 1 END`;
export function historyQuery(db,scope,url,at=Date.now()){
  const source=historySource(scope,at,{notes:true});
  const allowed=['before','limit','request_id'];
  // Round 4 part 2b: the history filters' refusals carry stable codes (the panel shows its own words for a failed load).
  if([...url.searchParams.keys()].some(k=>!allowed.includes(k)||url.searchParams.getAll(k).length!==1))fail(400,'Invalid history filter.','history_filter');
  const raw=url.searchParams.get('limit')??'50',limit=Number(raw);
  if(!/^\d+$/.test(raw)||!Number.isSafeInteger(limit)||limit<1||limit>50)fail(400,'Use a history limit from 1 to 50.','history_limit');
  let where='',values=[];const before=url.searchParams.get('before'),requestId=url.searchParams.get('request_id');
  if(before){const match=/^(\d+):([0-9a-f-]{36})$/.exec(before);if(!match||!Number.isSafeInteger(+match[1]))fail(400,'Invalid history cursor.','history_cursor');where+=' AND (occurred_at<? OR (occurred_at=? AND id<?))';values.push(+match[1],+match[1],match[2]);}
  if(requestId){if(!/^[0-9a-f-]{36}$/.test(requestId))fail(400,'Invalid request reference.','request_reference');where+=' AND request_id=?';values.push(requestId);}
  const owner=scope.subject==='?';
  // Only a first page counts; later pages and request receipts keep their
  // exact replies. Only measurement rows can carry a metric in their identity
  // (daily_metric_values and its deletion facts), so only they compute one.
  const count=before||requestId?null:stmt(db,`WITH history_owner AS (SELECT ${scope.subject} AS uid)
    SELECT COUNT(*) AS total FROM (SELECT h.entity_kind,h.entity_id,h.before_json,h.after_json,
      CASE WHEN h.entity_kind='metrics' THEN ${identitySQL(at,owner)} END AS identity_json
      FROM (${source.sql}) h WHERE h.entity_kind<>'metric-values') WHERE ${visibleSQL}`,...scope.args,...source.args);
  return {limit,statement:stmt(db,`WITH history_owner AS (SELECT ${scope.subject} AS uid),
    page AS (SELECT * FROM (${source.sql}) WHERE entity_kind<>'metric-values'${where} ORDER BY occurred_at DESC,id DESC LIMIT ?)
    SELECT h.*,${identitySQL(at,owner)} AS identity_json FROM page h ORDER BY occurred_at DESC,id DESC`,...scope.args,...source.args,...values,limit+1),...(count?{count}:{})};
}
// Who made a change: the server's English (attribution) and the same as a code with its values (actor), which the
// app says in the viewer's language. A name is the person's own label and stays as it is.
function attributionOf(row,actor_id,actor_label,{actorId,sharedName}){
  const via=(label,fallback,code)=>actorId||label==null?[`via ${fallback}`,{code}]:[`via ${label.slice(0,60)}`,{code:'via',name:label.slice(0,60)}];
  if(row.actor_kind==='oauth')return via(actor_label,'AI connection','ai_connection');
  if(row.actor_kind==='api_key')return via(actor_label,'API key','api_key');
  if(row.actor_kind==='deleted_actor')return ['Deleted account',{code:'deleted_account'}];
  if(row.actor_kind==='deleted_coach')return [`Deleted coach ${row.actor_ref}`,{code:'deleted_coach',ref:`${row.actor_ref}`}];
  if(row.actor_kind==='owner')return actorId?[`${sharedName} (owner)`,{code:'owner',name:`${sharedName}`}]:['You',{code:'you'}];
  if(actorId)return actor_id===actorId?['you (planning coach)',{code:'planning_coach'}]:[`coach ${row.actor_ref}`,{code:'coach',ref:`${row.actor_ref}`}];
  return actor_label?[actor_label,{code:'name',name:actor_label}]:[`Coach ${row.actor_ref}`,{code:'coach_ref',ref:`${row.actor_ref}`}];
}
// dose-enable-1b: a pen supply's before and after totals read rounded (combination.js penTotalEvent), in the history, the
// owner's and the coach's bootstrap attribution; the stored audit and every other event are unchanged.
export function historyProjection(rows,limit,{actorId,sharedName,total}={}){
  const events=rows.slice(0,limit).map(penTotalEvent).map(row=>{
    const {actor_id,actor_email,actor_label,history_order,...event}=row;
    const [attribution,actor]=attributionOf(row,actor_id,actor_label,{actorId,sharedName});
    return {...event,attribution,actor,...(!actorId?{actor_email:row.actor_kind==='deleted_coach'?null:actor_email,actor_label:row.actor_kind==='deleted_coach'?null:actor_label}:{})};
  });
  const last=events.at(-1);return {events,next_cursor:rows.length>limit?`${last.occurred_at}:${last.id}`:null,...(Number.isSafeInteger(total)?{total}:{})};
}
