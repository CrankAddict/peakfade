// Garmin push receiver: answer 200 before processing, store only kept fields
// of summaries for known connections, then map them into Peakfade values.
import { feedStatements } from '../api-feed.js';
import { METRIC_COLUMNS } from '../metric-data.js';
import { GARMIN_LIMITS, GARMIN_SOURCE_ID, GARMIN_LABEL, GARMIN_AUDIT_REF, garminConfig, permissionState } from './core.js';
import { PUSH_TYPES, SUMMARY_TYPES, SUMMARY_PERMISSION, PERMISSION } from './constants.js';
import { keepSummary, mapSummary, chooseCandidate } from './mapping.js';
import { sha256hex } from './tokens.js';
import { logUnexpected } from '../error-log.js';

const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const text=(body,status,headers={})=>new Response(body,{status,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store',...headers}});
const statsDay=at=>new Date(at).toISOString().slice(0,10);

// IPv4 and IPv6 CIDR matching. Ranges come only from GARMIN_PUSH_IP_RANGES.
function ipv4(text){
  const parts=text.split('.');if(parts.length!==4)return null;
  let n=0n;for(const p of parts){if(!/^\d{1,3}$/.test(p)||+p>255)return null;n=(n<<8n)+BigInt(+p);}
  return n;
}
function ipv6(text){
  if(!/^[0-9a-fA-F:.]+$/.test(text)||text.split('::').length>2)return null;
  let [head,tail]=text.includes('::')?text.split('::'):[text,null];
  const expand=part=>part?part.split(':'):[];
  let left=expand(head),right=tail===null?[]:expand(tail),tailV4=null;
  const last=(tail===null?left:right);
  if(last.length&&last.at(-1).includes('.')){tailV4=ipv4(last.pop());if(tailV4===null)return null;last.push((tailV4>>16n).toString(16),(tailV4&0xffffn).toString(16));}
  const missing=8-left.length-right.length;
  if(tail===null?missing!==0:missing<1)return null;
  const groups=[...left,...Array(tail===null?0:missing).fill('0'),...right];
  let n=0n;for(const g of groups){if(!/^[0-9a-fA-F]{1,4}$/.test(g))return null;n=(n<<16n)+BigInt(parseInt(g,16));}
  return n;
}
function address(text){
  if(typeof text!=='string')return null;
  const v4=ipv4(text);if(v4!==null)return {v:4,n:v4};
  const v6=ipv6(text);if(v6===null)return null;
  // IPv4-mapped IPv6 is treated as the IPv4 address.
  if(v6>>32n===0xffffn)return {v:4,n:v6&0xffffffffn};
  return {v:6,n:v6};
}
export function parseRanges(raw){
  return String(raw??'').split(/[\s,]+/).filter(Boolean).map(range=>{
    const [base,bitsText]=range.split('/'),a=address(base),max=a?.v===4?32:128,bits=bitsText===undefined?max:Number(bitsText);
    if(!a||!Number.isInteger(bits)||bits<0||bits>max)return null;
    const mask=bits===0?0n:((1n<<BigInt(bits))-1n)<<BigInt(max-bits);
    return {v:a.v,mask,net:a.n&mask};
  }).filter(Boolean);
}
export function ipAllowed(ip,raw){
  const a=address(ip);if(!a)return false;
  return parseRanges(raw).some(r=>r.v===a.v&&(a.n&r.mask)===r.net);
}

function statsStatements(db,at,type,counts){
  return Object.entries(counts).filter(([,n])=>n>0).map(([counter,n])=>stmt(db,`INSERT INTO garmin_push_stats(day,summary_type,counter,count) VALUES(?,?,?,?)
    ON CONFLICT(day,summary_type,counter) DO UPDATE SET count=count+excluded.count`,statsDay(at),type,counter.slice(0,60),n));
}
export async function countStat(db,at,type,counter,n=1){try{await db.batch(statsStatements(db,at,type,{[counter]:n}));}catch{/* Stats are best effort. */}}

async function readLimited(request,max){
  const declared=Number(request.headers.get('Content-Length'));
  if(Number.isFinite(declared)&&declared>max)return null;
  const buffer=await request.arrayBuffer();
  return buffer.byteLength>max?null:new TextDecoder().decode(buffer);
}

// Garmin's deregistration notice: stop using the connection; values stay.
function deregisterStatements(db,uid,at){
  return [stmt(db,`UPDATE garmin_connections SET status='disconnected',disconnected_at=COALESCE(disconnected_at,?),disconnected_by=COALESCE(disconnected_by,'garmin'),
      garmin_user_id=NULL,version=version+1,updated_at=? WHERE user_id=?`,at,at,uid),
    stmt(db,'DELETE FROM garmin_tokens WHERE user_id=?',uid),stmt(db,'DELETE FROM garmin_pending WHERE user_id=?',uid),stmt(db,'DELETE FROM garmin_summaries WHERE user_id=?',uid)];
}
export const permissionStatus=(permissions,current)=>['active','paused'].includes(current)?(permissions.includes(PERMISSION.health)?'active':'paused'):current;
// Summaries held while permissions were unconfirmed, once they are settled:
// permitted types become due now; the rest are counted and deleted, never stored.
// same=[user_id,permissions_json] applies them only while the row still has that value.
export function releaseHeldStatements(db,uid,permissions,at,same=null){
  const allowed=JSON.stringify(SUMMARY_TYPES.filter(type=>permissions.includes(PERMISSION[SUMMARY_PERMISSION[type]])));
  const guard=same?' AND EXISTS(SELECT 1 FROM garmin_connections WHERE user_id=? AND permissions_json=?)':'',g=same??[];
  return [stmt(db,`UPDATE garmin_pending SET next_attempt_at=? WHERE user_id=? AND next_attempt_at>=? AND summary_type IN (SELECT value FROM json_each(?))${guard}`,at,uid,GARMIN_LIMITS.heldMarker,allowed,...g),
    stmt(db,`INSERT INTO garmin_push_stats(day,summary_type,counter,count) SELECT ?,summary_type,'discarded_not_permitted',COUNT(*) FROM garmin_pending
      WHERE user_id=? AND next_attempt_at>=?${guard} GROUP BY summary_type ON CONFLICT(day,summary_type,counter) DO UPDATE SET count=count+excluded.count`,statsDay(at),uid,GARMIN_LIMITS.heldMarker,...g),
    stmt(db,`DELETE FROM garmin_pending WHERE user_id=? AND next_attempt_at>=?${guard}`,uid,GARMIN_LIMITS.heldMarker,...g)];
}

export async function handleGarminPush(request,env,{now=Date.now,defer=work=>work}={}){
  const url=new URL(request.url),segment=url.pathname.split('/')[3],at=now();
  if(url.pathname.split('/').length!==4||!Object.hasOwn(PUSH_TYPES,segment))return text('Not found.',404);
  if(request.method!=='POST')return text('Method not allowed.',405,{Allow:'POST'});
  const db=env.DB;if(!db)return text('Unavailable.',503);
  const config=garminConfig(env),type=segment;
  // 1. Source address: only Garmin's published ranges (private var). Fail closed.
  if(!ipAllowed(request.headers.get('CF-Connecting-IP'),config.ipRanges)){await countStat(db,at,type,'refused_ip');return text('Forbidden.',403);}
  // 2. Size and content type, before parsing.
  if(!(request.headers.get('Content-Type')??'').toLowerCase().startsWith('application/json')){await countStat(db,at,type,'malformed');return text('Use application/json.',415);}
  const raw=await readLimited(request,config.pushMaxBytes);
  if(raw===null){await countStat(db,at,type,'too_large');return text('Too large.',413);}
  // 3. JSON with the list for this path's type. Other keys are ignored.
  let body;try{body=JSON.parse(raw);}catch{await countStat(db,at,type,'malformed');return text('Invalid JSON.',400);}
  const key=PUSH_TYPES[type],list=body&&typeof body==='object'&&!Array.isArray(body)?body[key]:undefined;
  if(!Array.isArray(list)){await countStat(db,at,type,'malformed');return text('Invalid body.',400);}
  if(list.length>GARMIN_LIMITS.maxSummariesPerPush){await countStat(db,at,type,'too_large');return text('Too many summaries.',413);}
  const counts={received:list.length,other_keys:Object.keys(body).filter(k=>k!==key).length};
  const ids=[...new Set(list.map(item=>item?.userId).filter(id=>typeof id==='string'&&id&&id.length<=200))];
  let connections;
  try{connections=ids.length?(await stmt(db,`SELECT user_id,garmin_user_id,status,permissions_json FROM garmin_connections
    WHERE garmin_user_id IN (SELECT value FROM json_each(?))`,JSON.stringify(ids)).all()).results:[];}
  catch(error){logUnexpected(error,{request,where:'garmin_push'});return text('Unavailable.',503);}
  const byGarmin=new Map(connections.map(c=>[c.garmin_user_id,c]));
  const statements=[],users=new Set();
  if(type==='deregistrations'||type==='permissions'){
    for(const item of list){
      const c=byGarmin.get(item?.userId);
      // A deregistration also confirms our own DELETE (status already disconnected).
      if(!c||type==='permissions'&&!['active','paused','needs_reconnect'].includes(c.status)){counts.ignored=(counts.ignored??0)+1;continue;}
      if(type==='deregistrations'){statements.push(...deregisterStatements(db,c.user_id,at));counts.deregistered=(counts.deregistered??0)+1;continue;}
      const permissions=Array.isArray(item.permissions)?item.permissions.filter(p=>typeof p==='string'&&/^[A-Z0-9_]{1,40}$/.test(p)):null;
      if(!permissions){counts.ignored=(counts.ignored??0)+1;continue;}
      statements.push(stmt(db,`UPDATE garmin_connections SET permissions_json=?,status=CASE WHEN status IN ('active','paused') THEN ? ELSE status END,
        version=version+1,updated_at=? WHERE user_id=?`,JSON.stringify(permissions),permissionStatus(permissions,'active'),at,c.user_id));
      counts.permissions=(counts.permissions??0)+1;
      // Garmin's push settles an unconfirmed connection: apply or discard what was held.
      if(permissionState(c.permissions_json).unconfirmed){
        statements.push(...releaseHeldStatements(db,c.user_id,permissions,at));
        if(['active','paused'].includes(c.status))users.add(c.user_id);
      }
    }
  }else{
    for(const item of list){
      const kept=keepSummary(type,item),c=kept&&byGarmin.get(kept.userId);
      // Unknown users, inactive connections and paused kinds are dropped before storage.
      // While permissions are unconfirmed, summaries are held (never due) until they are settled.
      const {permissions,unconfirmed}=permissionState(c?.permissions_json),live=!!c&&['active','paused'].includes(c.status),held=live&&!!unconfirmed;
      if(!kept||!live||!held&&!permissions.includes(PERMISSION[SUMMARY_PERMISSION[type]])){counts.ignored=(counts.ignored??0)+1;continue;}
      const payload=JSON.stringify(kept.kept),hash=await sha256hex(`${type}|${kept.summaryId}|${payload}`);
      // A held row re-reads the connection when stored: if permissions were settled
      // meanwhile it is stored due (permitted type) or not at all, never left held.
      if(held){
        statements.push(stmt(db,`INSERT OR IGNORE INTO garmin_pending(id,user_id,summary_type,summary_id,payload_json,payload_hash,received_at,next_attempt_at)
          SELECT ?,user_id,?,?,?,?,?,CASE WHEN json_type(permissions_json)='object' THEN ? ELSE ? END FROM garmin_connections WHERE user_id=? AND status IN ('active','paused')
          AND (json_type(permissions_json)='object' OR EXISTS(SELECT 1 FROM json_each(garmin_connections.permissions_json) WHERE value=?))`,
          crypto.randomUUID(),type,kept.summaryId,payload,hash,at,GARMIN_LIMITS.heldMarker,at,c.user_id,PERMISSION[SUMMARY_PERMISSION[type]]));
        counts.held=(counts.held??0)+1;continue;
      }
      statements.push(stmt(db,`INSERT OR IGNORE INTO garmin_pending(id,user_id,summary_type,summary_id,payload_json,payload_hash,received_at,next_attempt_at)
        VALUES(?,?,?,?,?,?,?,?)`,crypto.randomUUID(),c.user_id,type,kept.summaryId,payload,hash,at,at));
      users.add(c.user_id);counts.accepted=(counts.accepted??0)+1;
    }
  }
  // 4. Store, in bounded batches. A storage failure returns 503 so Garmin retries.
  try{
    const all=[...statements,...statsStatements(db,at,type,counts)];
    for(let i=0;i<all.length;i+=GARMIN_LIMITS.insertChunk)await db.batch(all.slice(i,i+GARMIN_LIMITS.insertChunk));
  }catch(error){logUnexpected(error,{request,where:'garmin_push'});return text('Unavailable.',503);}
  // 5. Answer, then process.
  if(users.size)defer(processUsers(db,[...users],{now}).catch(()=>{}));
  return text('OK',200);
}

const facts=row=>row?Object.fromEntries(['source_id','metric','local_date','timezone','observed_at','value','unit','original_value','original_unit','hrv_type','source_label','source_kind'].map(k=>[k,row[k]??null])):null;
function auditStatement(db,uid,requestId,at,action,kind,id,before,after){
  return stmt(db,`INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    VALUES(?,?,?,?,'api_key',?,NULL,?,?,?,?,?,?,?,'owner')`,uid,crypto.randomUUID(),requestId,uid,GARMIN_LABEL,GARMIN_AUDIT_REF,at,action,kind,id,
    before===null?null:JSON.stringify(before),after===null?null:JSON.stringify(after));
}
const sameValue=(a,b)=>['value','unit','original_value','original_unit','observed_at','hrv_type'].every(k=>(a[k]??null)===(b[k]??null));

// The users of this delivery first, then other due users, at most
// processUsersPerRun per invocation (up to 6 D1 calls each). The rest stay due
// for the next delivery or the maintenance run.
export async function processUsers(db,uids,{now=Date.now,max=GARMIN_LIMITS.processUsersPerRun}={}){
  const list=uids.slice(0,max);
  if(list.length<max){
    try{list.push(...(await stmt(db,'SELECT DISTINCT user_id FROM garmin_pending WHERE next_attempt_at<=? AND user_id NOT IN (SELECT value FROM json_each(?)) LIMIT ?',
      now(),JSON.stringify(list),max-list.length).all()).results.map(r=>r.user_id));}catch{/* The users of this delivery still run. */}
  }
  const results=[];
  for(const uid of list)results.push(await processUser(db,uid,{now}).catch(error=>({processed:0,failed:true,error:String(error?.message??error).slice(0,120)})));
  return results;
}
// One user's due pending rows. The first batch claims them for leaseMs, so two
// runs never process the same rows. Phase 1 stores candidates (idempotent);
// phase 2 recomputes the day values from candidates and removes the processed rows.
export async function processUser(db,uid,{now=Date.now,limit=GARMIN_LIMITS.batchRows}={}){
  const at=now();
  const [pendingResult,connectionResult,settingsResult]=await db.batch([
    stmt(db,`UPDATE garmin_pending SET next_attempt_at=? WHERE id IN (SELECT id FROM garmin_pending WHERE user_id=? AND next_attempt_at<=? ORDER BY received_at,id LIMIT ?) RETURNING *`,
      at+GARMIN_LIMITS.leaseMs,uid,at,limit),
    stmt(db,'SELECT status FROM garmin_connections WHERE user_id=?',uid),stmt(db,'SELECT timezone FROM settings WHERE user_id=?',uid)]);
  const rows=(pendingResult.results??[]).sort((a,b)=>a.received_at-b.received_at||(a.id<b.id?-1:a.id>b.id?1:0)),connection=connectionResult.results[0],zone=settingsResult.results[0]?.timezone??'UTC';
  if(!rows.length)return {processed:0};
  const ids=rows.map(r=>r.id);
  if(!connection||!['active','paused'].includes(connection.status)){
    await db.batch([stmt(db,'DELETE FROM garmin_pending WHERE user_id=? AND id IN (SELECT value FROM json_each(?))',uid,JSON.stringify(ids))]);
    return {processed:0,dropped:rows.length};
  }
  try{
    const mapped=rows.map(row=>{let kept;try{kept=JSON.parse(row.payload_json);}catch{kept={};}return {row,...mapSummary(row.summary_type,kept)};});
    const statsByType={};
    for(const m of mapped){const s=statsByType[m.row.summary_type]??={};for(const c of m.counters)s[c]=(s[c]??0)+1;s.processed=(s.processed??0)+1;}
    // Earlier copies of the same summaries (dates may move) and same-start replacements.
    const keys=mapped.flatMap(m=>m.values.map(v=>({type:m.row.summary_type,id:m.row.summary_id,metric:v.metric,start:v.start_time})));
    const old=keys.length?(await stmt(db,`SELECT summary_type,summary_id,metric,local_date,start_time FROM garmin_summaries WHERE user_id=? AND
      (summary_type||'|'||summary_id IN (SELECT value FROM json_each(?)) OR (start_time IS NOT NULL AND summary_type||'|'||metric||'|'||start_time IN (SELECT value FROM json_each(?))))`,
      uid,JSON.stringify(keys.map(k=>k.type+'|'+k.id)),JSON.stringify(keys.filter(k=>k.start!==null).map(k=>k.type+'|'+k.metric+'|'+k.start))).all()).results:[];
    const affected=new Set(old.map(o=>o.metric+'|'+o.local_date));
    const phase1=[];
    for(const o of old){
      const replaced=keys.some(k=>k.type===o.summary_type&&k.metric===o.metric&&k.start!==null&&k.start===o.start_time&&k.id!==o.summary_id);
      if(replaced)phase1.push(stmt(db,'DELETE FROM garmin_summaries WHERE user_id=? AND summary_type=? AND summary_id=? AND metric=?',uid,o.summary_type,o.summary_id,o.metric));
    }
    for(const m of mapped){
      // A summary that no longer maps (for example a value removed) drops its earlier candidate.
      if(!m.values.length&&!m.cycle&&['dailies','sleeps','hrv','bodyComps'].includes(m.row.summary_type))phase1.push(stmt(db,'DELETE FROM garmin_summaries WHERE user_id=? AND summary_type=? AND summary_id=?',uid,m.row.summary_type,m.row.summary_id));
      for(const v of m.values){
        affected.add(v.metric+'|'+v.local_date);
        phase1.push(stmt(db,`INSERT INTO garmin_summaries(user_id,summary_type,summary_id,metric,local_date,start_time,value,observed_at,validation,received_at) VALUES(?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(user_id,summary_type,summary_id,metric) DO UPDATE SET local_date=excluded.local_date,start_time=excluded.start_time,value=excluded.value,
          observed_at=excluded.observed_at,validation=excluded.validation,received_at=excluded.received_at`,
          uid,m.row.summary_type,m.row.summary_id,v.metric,v.local_date,v.start_time,v.value,v.observed_at,v.validation,m.row.received_at));
      }
    }
    if(phase1.length)await db.batch(phase1);
    const pairs=[...affected].map(k=>k.split('|'));
    const [candidateResult,currentResult]=pairs.length?await db.batch([
      stmt(db,`SELECT * FROM garmin_summaries WHERE user_id=? AND metric||'|'||local_date IN (SELECT value FROM json_each(?))`,uid,JSON.stringify([...affected])),
      stmt(db,`SELECT ${METRIC_COLUMNS} FROM daily_metric_values WHERE user_id=? AND source_id=? AND metric||'|'||local_date IN (SELECT value FROM json_each(?))`,uid,GARMIN_SOURCE_ID,JSON.stringify([...affected]))]):[{results:[]},{results:[]}];
    const requestId=crypto.randomUUID(),deletes=[],upserts=[],audits=[];
    const counts={weight:{created:0,updated:0,unchanged:0},sleep_hours:{created:0,updated:0,unchanged:0},hrv:{created:0,updated:0,unchanged:0},resting_hr:{created:0,updated:0,unchanged:0}};
    const days=new Set(),metrics=new Set();
    const hrvType={hrv:'RMSSD'};
    for(const [metric,day] of pairs){
      const chosen=chooseCandidate(metric,candidateResult.results.filter(c=>c.metric===metric&&c.local_date===day));
      const current=currentResult.results.find(r=>r.metric===metric&&r.local_date===day)??null;
      if(!chosen){
        if(current){deletes.push(stmt(db,'DELETE FROM daily_metric_values WHERE user_id=? AND id=?',uid,current.id));audits.push(auditStatement(db,uid,requestId,at,'deleted','metric-values',current.id,facts(current),null));days.add(day);metrics.add(metric);}
        continue;
      }
      const unit={weight:'kg',sleep_hours:'h',hrv:'ms',resting_hr:'bpm'}[metric];
      const original=metric==='weight'?{original_value:Math.round(chosen.value*1000*1000)/1000,original_unit:'g'}:metric==='sleep_hours'?{original_value:Math.round(chosen.value*3600),original_unit:'s'}:{original_value:chosen.value,original_unit:unit};
      const next={id:current?.id??'garmin-'+crypto.randomUUID(),source_id:GARMIN_SOURCE_ID,metric,local_date:day,timezone:current?.timezone??zone,observed_at:metric==='weight'?chosen.observed_at:null,
        value:chosen.value,unit,...original,hrv_type:hrvType[metric]??null,scale_max:null,source_label:GARMIN_LABEL,source_kind:'provider',manual_override:0,
        provider_revision:`${chosen.summary_type}:${chosen.received_at}`,provider_event_id:chosen.summary_id,created_at:current?.created_at??at,updated_at:at};
      if(current&&sameValue(current,next)){counts[metric].unchanged++;continue;}
      counts[metric][current?'updated':'created']++;days.add(day);metrics.add(metric);
      // The observed time is unique per source: clear a stale copy first.
      if(next.observed_at)deletes.push(stmt(db,'DELETE FROM daily_metric_values WHERE user_id=? AND source_id=? AND metric=? AND observed_at=? AND local_date<>?',uid,GARMIN_SOURCE_ID,metric,next.observed_at,day));
      const columns=METRIC_COLUMNS.split(',');
      upserts.push(stmt(db,`INSERT INTO daily_metric_values(user_id,${columns.join(',')}) VALUES(?,${columns.map(()=>'?').join(',')})
        ON CONFLICT(user_id,source_id,metric,local_date) DO UPDATE SET ${columns.filter(c=>!['id','source_id','metric','local_date','created_at'].includes(c)).map(c=>c+'=excluded.'+c).join(',')}`,
        uid,...columns.map(c=>next[c])));
      audits.push(auditStatement(db,uid,requestId,at,current?'edited':'created','metric-values',next.id,current?facts(current):null,facts(next)));
    }
    // Cycle, cycle day and pregnancy rows (only from Garmin, as recorded).
    const cycleStatements=[];let cycleChanged=false;
    for(const m of mapped.filter(m=>m.cycle)){
      const c=m.cycle,event=m.row.summary_id;cycleChanged=true;
      if(c.period_start_date)cycleStatements.push(stmt(db,`INSERT INTO cycle_records(user_id,id,source_id,period_start_date,period_length_days,cycle_length_days,provider_event_id,created_at,updated_at)
        VALUES(?,?,?,?,?,NULL,?,?,?) ON CONFLICT(user_id,source_id,period_start_date) DO UPDATE SET period_length_days=COALESCE(excluded.period_length_days,cycle_records.period_length_days),
        provider_event_id=excluded.provider_event_id,updated_at=excluded.updated_at`,uid,'garmin-cycle-'+c.period_start_date,GARMIN_SOURCE_ID,c.period_start_date,c.period_length_days,event,at,at));
      if(c.day)cycleStatements.push(stmt(db,`INSERT INTO cycle_days(user_id,local_date,source_id,cycle_id,day_in_cycle,phase_type,predicted_cycle,provider_event_id,updated_at)
        VALUES(?,?,?,${c.day.predicted_cycle||!c.period_start_date?'NULL':`(SELECT id FROM cycle_records WHERE user_id=? AND source_id='garmin' AND period_start_date=?)`},?,?,?,?,?)
        ON CONFLICT(user_id,source_id,local_date) DO UPDATE SET cycle_id=excluded.cycle_id,day_in_cycle=excluded.day_in_cycle,phase_type=excluded.phase_type,
        predicted_cycle=excluded.predicted_cycle,provider_event_id=excluded.provider_event_id,updated_at=excluded.updated_at`,
        uid,c.day.local_date,GARMIN_SOURCE_ID,...(c.day.predicted_cycle||!c.period_start_date?[]:[uid,c.period_start_date]),c.day.day_in_cycle,c.day.phase_type,c.day.predicted_cycle,event,at));
      cycleStatements.push(c.pregnancy?stmt(db,`INSERT INTO pregnancy_records(user_id,source_id,phase_type,due_date,provider_event_id,updated_at) VALUES(?,?,?,?,?,?)
        ON CONFLICT(user_id,source_id) DO UPDATE SET phase_type=excluded.phase_type,due_date=COALESCE(excluded.due_date,pregnancy_records.due_date),provider_event_id=excluded.provider_event_id,updated_at=excluded.updated_at`,
        uid,GARMIN_SOURCE_ID,c.pregnancy.phase_type,c.pregnancy.due_date,event,at):
        stmt(db,'DELETE FROM pregnancy_records WHERE user_id=? AND source_id=?',uid,GARMIN_SOURCE_ID));
    }
    // Cycle length: days between two recorded starts. The latest cycle has none yet.
    if(cycleStatements.length)cycleStatements.push(stmt(db,`UPDATE cycle_records SET cycle_length_days=(SELECT CASE WHEN d BETWEEN 1 AND 365 THEN d ELSE NULL END FROM
      (SELECT CAST(julianday(MIN(n.period_start_date))-julianday(cycle_records.period_start_date) AS INTEGER) AS d FROM cycle_records n
       WHERE n.user_id=cycle_records.user_id AND n.source_id=cycle_records.source_id AND n.period_start_date>cycle_records.period_start_date)) WHERE user_id=?`,uid));
    const changed=deletes.length+upserts.length>0;
    const statsStmts=Object.entries(statsByType).flatMap(([type,s])=>statsStatements(db,at,type,s));
    await db.batch([
      ...(changed?[stmt(db,`INSERT OR IGNORE INTO metric_sources(user_id,id,kind,label,grant_id,hrv_type,created_at) VALUES(?,?,'provider',?,NULL,'RMSSD',?)`,uid,GARMIN_SOURCE_ID,GARMIN_LABEL,at)]:[]),
      ...deletes,...upserts,...audits,...cycleStatements,
      ...(changed?[stmt(db,`INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
        VALUES(?,?,?,?,'api_key',?,NULL,?,?,'imported','imports',?,NULL,?,'owner')`,uid,crypto.randomUUID(),requestId,uid,GARMIN_LABEL,GARMIN_AUDIT_REF,at,requestId,JSON.stringify({counts,days:days.size,metrics:[...metrics]})),
        ...feedStatements(db,uid,{kind:'metrics',at,invalidate:['daily_metrics','weights']})]:[]),
      ...(cycleChanged?feedStatements(db,uid,{kind:'metrics',at,invalidate:['daily_metrics','period']}):[]),
      stmt(db,`UPDATE garmin_connections SET last_received_at=?,cycle_received_at=CASE WHEN ? THEN ? ELSE cycle_received_at END WHERE user_id=?`,at,cycleChanged?1:0,at,uid),
      stmt(db,'DELETE FROM garmin_pending WHERE user_id=? AND id IN (SELECT value FROM json_each(?))',uid,JSON.stringify(ids)),
      ...statsStmts]);
    return {processed:rows.length,changed:upserts.length+deletes.length,counts};
  }catch(error){
    // Retry later with backoff: 1, 5, 30 minutes, then hourly; dropped after 7 days.
    const delays=[60000,300000,1800000];
    await db.batch(rows.map(r=>stmt(db,'UPDATE garmin_pending SET attempts=attempts+1,next_attempt_at=? WHERE id=?',at+(delays[r.attempts]??3600000),r.id))).catch(()=>{});
    return {processed:0,failed:rows.length,error:String(error?.message??error).slice(0,120)};
  }
}
