// Intervals.icu wellness pulls: the first 90-day import and the later bounded
// pulls share this one path. Values go into daily_metric_values as provider rows
// with per-value history and one import record, as Garmin's import does, so the
// 140a source rule, Wellness, Recap, signals, REST and MCP read them unchanged.
import { feedStatements } from '../api-feed.js';
import { localDate } from '../../public/lib/planner.js';
import { INTERVALS_LIMITS, INTERVALS_SOURCE_ID, INTERVALS_SDNN_SOURCE_ID, INTERVALS_SOURCE_IDS, INTERVALS_LABEL, INTERVALS_AUDIT_REF } from './core.js';
import { INTERVALS_URLS } from './constants.js';
import { mapRecord, planRecord, addDays, validDate } from './mapping.js';
import { open, accessAad } from './tokens.js';
import { METRIC_COLUMNS } from '../metric-data.js';

const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const IDS=`('${INTERVALS_SOURCE_IDS.join("','")}')`;
const HRV_TYPES=Object.freeze({[INTERVALS_SOURCE_ID]:'RMSSD',[INTERVALS_SDNN_SOURCE_ID]:'SDNN'});
const MAX_BODY=2*1024*1024;

export async function intervalsFetch(fetcher,url,init,timeoutMs=INTERVALS_LIMITS.fetchTimeoutMs){
  try{return await fetcher(url,{...init,redirect:'manual',signal:AbortSignal.timeout?.(timeoutMs)});}catch{return null;}
}
export const bearer=token=>({Authorization:`Bearer ${token}`,Accept:'application/json'});

// The days one pull reads, in the person's Settings zone. The first import reads
// import_from (connect day - 89) to today. The daily check reads the last 14 days, or
// from the day before the last check if that was longer ago, never more than 90
// days and never before import_floor (set by Delete my Intervals.icu data).
// 193a: between checks, a pull for webhook marks reads from the earliest marked day
// (or the last 3 days) to today; a check also covers anything marked.
export const markedOnly=(connection,at)=>!!connection.imported_at&&connection.marked_at!=null&&at!=null&&connection.next_sync_at!=null&&connection.next_sync_at>at;
export function syncWindow(connection,{today,zone,at}){
  const oldest=addDays(today,-(INTERVALS_LIMITS.initialDays-1)),recent=addDays(today,-(INTERVALS_LIMITS.recentDays-1));
  const marked=connection.marked_at!=null&&validDate(connection.marked_from)?connection.marked_from:null;
  let from;
  if(!connection.imported_at)from=connection.import_from;
  else if(markedOnly(connection,at))from=marked&&marked<recent?marked:recent;
  else{
    from=addDays(today,-(INTERVALS_LIMITS.incrementalDays-1));
    if(connection.last_sync_at){const last=addDays(localDate(connection.last_sync_at,zone),-1);if(last<from)from=last;}
    if(marked&&marked<from)from=marked;
  }
  for(const floor of [oldest,connection.import_from,connection.import_floor])if(validDate(floor)&&floor>from)from=floor;
  return {from,to:today};
}

const facts=row=>row?Object.fromEntries(['source_id','metric','local_date','timezone','observed_at','value','unit','original_value','original_unit','hrv_type','source_label','source_kind'].map(k=>[k,row[k]??null])):null;
const COLUMNS=METRIC_COLUMNS.split(',');
const UPDATED=COLUMNS.filter(c=>!['id','source_id','metric','local_date','created_at'].includes(c));
// One statement for every upsert of a pull, so a 90-day import is one D1 batch.
const upsertSQL=`INSERT INTO daily_metric_values(user_id,${COLUMNS.join(',')}) SELECT ?,${COLUMNS.map(c=>`json_extract(j.value,'$.${c}')`).join(',')} FROM json_each(?) j WHERE true
  ON CONFLICT(user_id,source_id,metric,local_date) DO UPDATE SET ${UPDATED.map(c=>c+'=excluded.'+c).join(',')}`;
const auditSQL=`INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
  SELECT ?,json_extract(j.value,'$.id'),?,?,'api_key',?,NULL,?,?,json_extract(j.value,'$.action'),'metric-values',json_extract(j.value,'$.entity_id'),json_extract(j.value,'$.before'),json_extract(j.value,'$.after'),'owner' FROM json_each(?) j`;

// The import plan for one pull: rows to write, rows to remove, history and counts.
export function importPlan(records,stored,{uid,zone,today,from,to,at}){
  const byDate=new Map();
  for(const record of records){
    const mapped=mapRecord(record,{today});
    if(!mapped.date||mapped.date<from||mapped.date>to)continue;
    const old=byDate.get(mapped.date);
    if(!old||(mapped.revision??'')>(old.revision??''))byDate.set(mapped.date,mapped);
  }
  const counts={weight:{created:0,updated:0,unchanged:0,deleted:0},sleep_hours:{created:0,updated:0,unchanged:0,deleted:0},hrv:{created:0,updated:0,unchanged:0,deleted:0},resting_hr:{created:0,updated:0,unchanged:0,deleted:0}};
  const rows=[],deletes=[],audits=[],days=new Set(),metrics=new Set(),sources=new Set();let stale=0;
  for(const [date,mapped] of [...byDate].sort(([a],[b])=>a<b?-1:a>b?1:0)){
    const plan=planRecord(mapped,stored.filter(r=>r.local_date===date));
    stale+=plan.stale;
    for(const v of mapped.values)if(!plan.upserts.some(u=>u.key===v.key))counts[v.metric].unchanged++;
    for(const u of plan.upserts){
      const old=u.old,row={id:old?.id??'intervals-'+crypto.randomUUID(),source_id:u.source_id,metric:u.metric,local_date:date,timezone:old?.timezone??zone,observed_at:null,
        value:u.value,unit:u.unit,original_value:u.original_value,original_unit:u.original_unit,hrv_type:u.hrv_type,scale_max:null,source_label:INTERVALS_LABEL,source_kind:'provider',manual_override:0,
        provider_revision:mapped.revision,provider_event_id:'wellness:'+date,created_at:old?.created_at??at,updated_at:at};
      rows.push(row);sources.add(u.source_id);days.add(date);metrics.add(u.metric);counts[u.metric][old?'updated':'created']++;
      audits.push({id:crypto.randomUUID(),action:old?'edited':'created',entity_id:row.id,before:facts(old),after:facts(row)});
    }
    for(const old of plan.deletes){
      deletes.push(old.id);days.add(date);metrics.add(old.metric);counts[old.metric].deleted++;
      audits.push({id:crypto.randomUUID(),action:'deleted',entity_id:old.id,before:facts(old),after:null});
    }
  }
  return {rows,deletes,audits,counts,days:days.size,metrics:[...metrics],sources:[...sources],stale,changed:rows.length+deletes.length>0,
    statements:(db,requestId)=>[
      ...[...sources].map(id=>stmt(db,`INSERT INTO metric_sources(user_id,id,kind,label,grant_id,hrv_type,created_at) VALUES(?,?,'provider',?,NULL,?,?) ON CONFLICT(user_id,id) DO NOTHING`,uid,id,INTERVALS_LABEL,HRV_TYPES[id],at)),
      ...(deletes.length?[stmt(db,`DELETE FROM daily_metric_values WHERE user_id=? AND source_id IN ${IDS} AND id IN (SELECT value FROM json_each(?))`,uid,JSON.stringify(deletes))]:[]),
      ...(rows.length?[stmt(db,upsertSQL,uid,JSON.stringify(rows))]:[]),
      ...(audits.length?[stmt(db,auditSQL,uid,requestId,uid,INTERVALS_LABEL,INTERVALS_AUDIT_REF,at,JSON.stringify(audits))]:[]),
    ]};
}

// Settings status counts and the stored values one pull compares with.
const storedSQL=`SELECT ${METRIC_COLUMNS} FROM daily_metric_values WHERE user_id=? AND source_id IN ${IDS} AND local_date>=? AND local_date<=?`;

function needsReconnect(db,uid,reason,at){
  return [stmt(db,`UPDATE intervals_connections SET status='needs_reconnect',reconnect_reason=?,sync_lease_until=NULL,next_sync_at=NULL,marked_from=NULL,marked_at=NULL,version=version+1,updated_at=? WHERE user_id=? AND status='active'`,reason,at,uid),
    stmt(db,'DELETE FROM intervals_tokens WHERE user_id=?',uid)];
}
// A failed pull keeps its marks; the retry (a full check) reads them too.
function retryLater(db,uid,failures,at){
  const delay=INTERVALS_LIMITS.retryMs[failures]??INTERVALS_LIMITS.failingRetryMs;
  return stmt(db,'UPDATE intervals_connections SET sync_failures=sync_failures+1,next_sync_at=?,sync_lease_until=NULL,updated_at=? WHERE user_id=? AND status=\'active\'',at+delay,at,uid);
}

// One pull for a connection whose sync lease this run holds (lease = its
// sync_lease_until). Up to 3 subrequests: one D1 read, Intervals.icu, one D1 write.
// The scheduled run and a webhook's pulls share it, so a webhook payload is never read as data.
export async function syncConnection(db,uid,{fetcher,config,at,lease}){
  const utc=new Date(at).toISOString().slice(0,10);
  const [connectionResult,tokenResult,settingsResult,storedResult]=await db.batch([
    stmt(db,'SELECT * FROM intervals_connections WHERE user_id=?',uid),
    stmt(db,'SELECT key_id,access_ct,access_iv FROM intervals_tokens WHERE user_id=?',uid),
    stmt(db,'SELECT timezone FROM settings WHERE user_id=?',uid),
    // A wide enough window for any Settings zone; the exact window is applied below.
    stmt(db,storedSQL,uid,addDays(utc,-(INTERVALS_LIMITS.initialDays+2)),addDays(utc,1))]);
  const connection=connectionResult.results[0],token=tokenResult.results[0],zone=settingsResult.results[0]?.timezone??'UTC';
  if(!connection||connection.status!=='active'||connection.sync_lease_until!==lease)return {result:'skipped'};
  let access=null;
  if(token&&connection.athlete_id)try{access=await open(config,{ct:token.access_ct,iv:token.access_iv,key_id:token.key_id},accessAad(connection.athlete_id));}catch{access=null;}
  if(!access){await db.batch(needsReconnect(db,uid,'token',at));return {result:'needs_reconnect',reason:'token'};}
  const today=localDate(at,zone),{from,to}=syncWindow(connection,{today,zone,at}),only=markedOnly(connection,at);
  // Marks made before this pull started are read now and cleared; a mark made meanwhile stays
  // for the next pull. A pull for marks only leaves the daily check's time alone.
  const clear='marked_from=CASE WHEN marked_at<=? THEN NULL ELSE marked_from END,marked_at=CASE WHEN marked_at<=? THEN NULL ELSE marked_at END';
  const done=(extra=[])=>[...extra,only?
    stmt(db,`UPDATE intervals_connections SET ${clear},sync_lease_until=NULL,updated_at=? WHERE user_id=? AND status='active' AND sync_lease_until=?`,at,at,at,uid,lease):
    stmt(db,`UPDATE intervals_connections SET last_sync_at=?,imported_at=COALESCE(imported_at,?),next_sync_at=?,${clear},sync_lease_until=NULL,sync_failures=0,updated_at=? WHERE user_id=? AND status='active' AND sync_lease_until=?`,
      at,at,at+INTERVALS_LIMITS.syncIntervalMs,at,at,at,uid,lease)];
  // Delete my Intervals.icu data can leave nothing to read until tomorrow.
  if(from>to){await db.batch(done());return {result:'nothing_to_read',from,to};}
  const url=new URL(INTERVALS_URLS.wellness);url.searchParams.set('oldest',from);url.searchParams.set('newest',to);
  const response=await intervalsFetch(fetcher,url.href,{headers:bearer(access)});
  if(response&&(response.status===401||response.status===403)){
    const reason=response.status===403?'scope':'token';await db.batch(needsReconnect(db,uid,reason,at));return {result:'needs_reconnect',reason};
  }
  let records=null;
  if(response?.ok){
    try{const raw=await response.text();if(raw.length<=MAX_BODY){const body=JSON.parse(raw);if(Array.isArray(body))records=body;}}catch{records=null;}
  }
  if(!records){await retryLater(db,uid,connection.sync_failures,at).run();return {result:'retry',http:response?response.status:null};}
  const stored=storedResult.results.filter(r=>r.local_date>=from&&r.local_date<=to);
  const plan=importPlan(records,stored,{uid,zone,today,from,to,at}),requestId=crypto.randomUUID();
  try{
    await db.batch([
      // Nothing is written if the connection changed meanwhile (disconnect, deletion, another run).
      stmt(db,`SELECT CASE WHEN EXISTS(SELECT 1 FROM intervals_connections WHERE user_id=? AND status='active' AND sync_lease_until=?) THEN 1 ELSE json('INTERVALS_CHANGED') END`,uid,lease),
      ...plan.statements(db,requestId),
      ...(plan.changed?[stmt(db,`INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
        VALUES(?,?,?,?,'api_key',?,NULL,?,?,'imported','imports',?,NULL,?,'owner')`,uid,crypto.randomUUID(),requestId,uid,INTERVALS_LABEL,INTERVALS_AUDIT_REF,at,requestId,JSON.stringify({counts:plan.counts,days:plan.days,metrics:plan.metrics})),
        ...feedStatements(db,uid,{kind:'metrics',at,invalidate:['daily_metrics','weights']}),
        stmt(db,'UPDATE intervals_connections SET last_received_at=? WHERE user_id=?',at,uid)]:[]),
      ...done()]);
  }catch(error){
    if(/malformed JSON|INTERVALS_CHANGED/.test(String(error?.message??error)))return {result:'changed'};
    await retryLater(db,uid,connection.sync_failures,at).run().catch(()=>{});
    return {result:'retry',error:String(error?.message??error).slice(0,120)};
  }
  return {result:'synced',from,to,initial:!connection.imported_at,marked:only,records:records.length,counts:plan.counts,changed:plan.rows.length+plan.deletes.length,stale:plan.stale};
}

// Due (binds at, at): the first import, the daily check or a retry is due, or a webhook
// marked days and the last pull did not fail (a failing connection waits for its retry,
// which reads the marks too); and no other run holds the lease.
export const DUE_SQL=`status='active' AND (next_sync_at<=? OR (marked_at IS NOT NULL AND sync_failures=0)) AND (sync_lease_until IS NULL OR sync_lease_until<=?)`;
// Claims one due connection for this run: the first import first (it is due
// from the moment of connecting), then marked days, then the longest-waiting check.
export async function claimDue(db,at){
  const lease=at+INTERVALS_LIMITS.leaseMs;
  const row=(await stmt(db,`UPDATE intervals_connections SET sync_lease_until=? WHERE user_id=(SELECT user_id FROM intervals_connections
    WHERE ${DUE_SQL} ORDER BY imported_at IS NOT NULL,marked_at IS NULL,next_sync_at,user_id LIMIT 1) RETURNING user_id`,lease,at,at).all()).results[0];
  return row?{uid:row.user_id,lease}:null;
}
// The same claim for one connection a webhook just marked.
export async function claimConnection(db,uid,at){
  const lease=at+INTERVALS_LIMITS.leaseMs;
  const row=(await stmt(db,`UPDATE intervals_connections SET sync_lease_until=? WHERE user_id=? AND ${DUE_SQL} RETURNING user_id`,lease,uid,at,at).all()).results[0];
  return row?{uid:row.user_id,lease}:null;
}
// 193a: one statement marks every active connection a webhook payload names. marks:
// [{athlete,from}], from being the earliest day named or null for the last 3 days.
// Repeated marks merge (the earliest day wins) and marked_at moves on, so a pull that
// started before keeps them for the next one. Returns the marked user IDs.
export const markStatement=(db,marks,at)=>stmt(db,`UPDATE intervals_connections SET marked_at=?,
  marked_from=CASE WHEN m.f IS NULL THEN marked_from WHEN marked_from IS NULL OR m.f<marked_from THEN m.f ELSE marked_from END
  FROM (SELECT json_extract(value,'$.athlete') AS a,json_extract(value,'$.from') AS f FROM json_each(?)) AS m
  WHERE intervals_connections.athlete_id=m.a AND intervals_connections.status='active' RETURNING user_id`,at,JSON.stringify(marks));
