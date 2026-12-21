import { unitSQL, presentAmount } from './dose-units.js';
import { stmt } from './api-access-db.js';
import { COACH_COLUMNS } from './subject-reads.js';
import { apiFail,iso } from './api-errors.js';
import { cursorBase,bindCursor,FEED_LIFETIME,projectionVersion } from './api-cursors.js';
import { apiDose, apiSupply } from './api-doses.js';
import { COMBINATION_ENABLED, penTotal } from './combination.js';
import { readCredentialGuard,manifestStatement,readBatch,publicContext,sameAuthority } from './api-read-auth.js';
import { refreshStates } from './api-refresh.js';
import { auditCleanupStatements } from './audit-retention.js';
import { compactEvent,compactBytes,packTable } from './mcp-compact.js';

export const FEED_CLEANUP_BUDGET=1,FEED_CLEANUP_ROWS=100,FEED_EVENT_LIMIT=200,FEED_BYTES=256*1024;
const recordTables={doses:'jabs',weights:'weights','side-effects':'side_effects','check-ins':'check_ins',supplies:'vials',sites:'sites',effects:'effect_types'};
// Append these statements to the mutation's existing D1 batch, never afterward.
// Feed copies contain no actor/account labels or before-images. Complex writes
// invalidate their complete dependent domains instead of inventing post-images.
// dose-pens-1: `columns` adds named columns to a post-image (a supply's pens with the combination switch on).
export function feedStatements(db,uid,{kind,id=null,action='invalidate',at=Date.now(),visibility='shared',invalidate=[kind],condition='1',conditionArgs=[],idSQL=null,idArgs=[],columns=''}={}){
  const event=crypto.randomUUID(),table=recordTables[kind],entity=idSQL??'?',entityArgs=idSQL?idArgs:[id];
  const unit=unitSQL(table);
  const post=action==='upsert'&&table?`(SELECT json_object(${(COACH_COLUMNS[table]+columns).split(',').flatMap(k=>[`'${k}'`,k]).join(',')}${unit?",'dose_unit',"+unit:''}) FROM ${table} WHERE user_id=? AND id=${entity})`:'NULL';
  return [
    stmt(db,`INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,entity_id,data_json,invalidate_json,visibility)
      SELECT ?,?,?,?, ?,${entity},${post},?,? WHERE EXISTS(SELECT 1 FROM users WHERE user_id=?) AND (${condition})`,
      uid,event,at,action,kind,...entityArgs,...(post==='NULL'?[]:[uid,...entityArgs]),JSON.stringify(invalidate),visibility,uid,...conditionArgs),
    stmt(db,`INSERT INTO api_subject_state(user_id,epoch,revision,position)
      SELECT user_id,'initial',1,seq FROM api_changes WHERE event_id=?
      ON CONFLICT(user_id) DO UPDATE SET revision=revision+1,position=excluded.position`,event),
  ];
}
export async function feedBatch(db,uid,statements,event){
  const result=await db.batch([...statements,...feedStatements(db,uid,event)]);return result.slice(0,statements.length);
}
export function resetFeedStatements(db,uid,at=Date.now()){
  return [stmt(db,'DELETE FROM api_changes WHERE user_id=?',uid),
    ...feedStatements(db,uid,{kind:'all',action:'reset',at,invalidate:['all']}),
    stmt(db,'UPDATE api_subject_state SET epoch=? WHERE user_id=?',crypto.randomUUID(),uid)];
}
export async function cleanupFeed(db,at){
  return db.batch([...auditCleanupStatements(db,at),stmt(db,`DELETE FROM api_changes WHERE seq IN
    (SELECT seq FROM api_changes INDEXED BY api_changes_expiry WHERE occurred_at<=? ORDER BY occurred_at,seq LIMIT ?)`,at-FEED_LIFETIME,FEED_CLEANUP_ROWS)]);
}
function component(row,at){return {context:row.context,epoch:row.epoch,link_version:row.link_version,permission_version:row.permission_version,
  position:row.position,checked_at:at,refresh_at:at,schedule_at:at,schedule_revision:row.revision};}
export async function changesCursor(codec,credential,row,at,refreshAt,combinationEnabled=COMBINATION_ENABLED){
  return codec.seal({...cursorBase(credential,'changes',at,FEED_LIFETIME,combinationEnabled),component:{...component(row,at),refresh_at:refreshAt}});
}
// dose-api-1 (step 8): with the switch on, a dose event's data states its basis and components (api-doses.js); so does a
// supply event's (dose-pens-1, step 10). dose-enable-1b: a pen supply's total reads rounded, on or off (combination.js).
const eventData=(e,combinationEnabled)=>{
  if(e.data_json===null)return null;
  const data=presentAmount(penTotal(JSON.parse(e.data_json)));
  if(!combinationEnabled)return data;
  return e.entity_kind==='doses'?apiDose(data,true):e.entity_kind==='supplies'?apiSupply(data,true):data;
};
export async function readChanges({db,credential,codec,at,context=null,token=null,pageBytes=null,compact=null,combinationEnabled=COMBINATION_ENABLED}){
  const aggregate=context===null,type=aggregate?'changes-all':'changes';
  if(!token&&!aggregate)apiFail(400,'cursor_required');
  const old=token?bindCursor(await codec.open(token),{credential,type,at,allowVersionChange:aggregate,combinationEnabled}):null;
  const compactKey=compact?JSON.stringify(compact.include):null,eventLimit=compact?2000:FEED_EVENT_LIMIT;
  if(old?.compact_include!==undefined&&old.compact_include!==compactKey)apiFail(400,'cursor_scope');
  if(old&&!aggregate&&old.component?.context!==context)apiFail(400,'cursor_scope');
  const previous=aggregate?old?.components??[]:old?[old.component]:[];
  if(previous.length>100)apiFail(400,'invalid_cursor');
  // The manifest and events share a primary transaction. Each correlated event
  // lookup has an index bound and LIMIT; at most 201 rows per selected person.
  // Sorting that bounded union preserves a fixed global ceiling without a scan
  // through unrelated accounts, or per-person network round trips.
  const changedVersion=!!old&&old.version!==credential.grant.version;
  const positions=JSON.stringify(changedVersion?[]:previous);
  const ceiling=old?.scan?.ceiling??Number.MAX_SAFE_INTEGER,after=old?.scan?.after??0;
  // Filter stale components BEFORE the 201-row limit. Otherwise a resyncing
  // busy person could fill the page and make a valid quiet person disappear.
  const select=shared=>`SELECT e.seq,e.user_id,e.event_id,e.occurred_at,e.action,e.entity_kind,e.entity_id,
    CASE WHEN ${shared?'e.deleted_values_expire_at IS NOT NULL':`e.deleted_values_expire_at<=${at}`} THEN NULL ELSE e.data_json END AS data_json,e.invalidate_json,e.visibility,a.context FROM api_grant_subjects a
    JOIN api_grants g ON g.id=a.grant_id LEFT JOIN coach_links l ON l.id=a.coach_link_id
    LEFT JOIN coach_api_permissions p ON p.link_id=l.id
    LEFT JOIN api_subject_state st ON st.user_id=CASE WHEN a.context='self' THEN g.actor_id ELSE l.owner_id END
    JOIN json_each(?) prior ON json_extract(prior.value,'$.context')=a.context
    CROSS JOIN api_changes e
    WHERE a.grant_id=? AND ${shared?"a.context<>'self' AND l.coach_id=g.actor_id AND p.allow_api=1":"a.context='self'"}${aggregate?'':' AND a.context=?'}
    AND json_extract(prior.value,'$.epoch')=COALESCE(st.epoch,'initial')
    AND json_extract(prior.value,'$.link_version')=COALESCE(l.version,0)
    AND json_extract(prior.value,'$.permission_version')=COALESCE(p.updated_at,0)
    AND json_extract(prior.value,'$.checked_at')>?
    AND e.seq IN (SELECT x.seq FROM api_changes x INDEXED BY ${shared?'api_changes_shared':'api_changes_subject'}
      WHERE x.user_id=CASE WHEN a.context='self' THEN g.actor_id ELSE l.owner_id END ${shared?"AND x.visibility='shared'":''}
      AND x.seq>MAX(?,json_extract(prior.value,'$.position')) AND x.seq<=? AND x.occurred_at>?
      ORDER BY x.seq LIMIT ${eventLimit+1}) ORDER BY e.seq LIMIT ${eventLimit+1}`;
  const args=[positions,credential.grant.id,...(aggregate?[]:[context]),at-FEED_LIFETIME,after,ceiling,at-FEED_LIFETIME];
  const events=stmt(db,`SELECT * FROM (${select(false)}) UNION ALL SELECT * FROM (${select(true)}) ORDER BY seq LIMIT ${eventLimit+1}`,...args,...args);
  const result=await readBatch(db,[readCredentialGuard(db,credential,at),manifestStatement(db,credential),events]);
  let rows=result[1].results;if(rows.length>100)apiFail(503,'context_limit');
  if(!aggregate){rows=rows.filter(r=>r.context===context);if(!rows.length)apiFail(404,'context_unavailable');}
  const removed=previous.filter(p=>!rows.some(r=>r.context===p.context)).map(p=>p.context);
  const resync=[],refresh=[],components=[],accepted=new Set();
  for(const row of rows){
    const prior=previous.find(p=>p.context===row.context);
    const reason=!prior?'initial':prior.epoch!==row.epoch?'epoch_changed':!sameAuthority(prior,row)?'authority_changed':at-prior.checked_at>=FEED_LIFETIME?'cursor_expired':changedVersion?'context_set_changed':null;
    if(reason){resync.push({context:row.context,reason});components.push(component(row,at));}
    else{
      accepted.add(row.context);components.push({...prior});
    }
  }
  if(!aggregate&&resync.length)apiFail(resync[0].reason==='authority_changed'?409:410,resync[0].reason==='authority_changed'?'context_set_changed':'cursor_expired',{resync_required:true});
  const scanCeiling=old?.scan?.ceiling??Math.max(0,...rows.map(r=>r.position));
  const visible=result[2].results.filter(e=>accepted.has(e.context)&&e.seq<=scanCeiling);
  // Private events and unrelated record changes must not turn a quiet shared
  // poll into a plan read. Recompute when a visible scheduling change is read.
  const invalidated=new Set(visible.filter(e=>['plans','occurrences','settings','setup','doses','all'].includes(e.entity_kind)).map(e=>e.context));
  const deadlines=await refreshStates({db,credential,rows,previous,accepted,invalidated,at,aggregate});
  for(const comp of components){
    const update=deadlines.get(comp.context);if(!update)continue;
    const {refresh:changed,...state}=update;Object.assign(comp,state);if(changed)refresh.push(comp.context);
  }
  const output=[],oversized_items=[];let bytes=0,last=after,scanned=0,eventTable;
  if(compact){
    const window=visible.slice(0,eventLimit),matching=window.flatMap((e,index)=>{
      const value=compactEvent({event_id:e.event_id,at:iso(e.occurred_at),action:e.action,entity:{kind:e.entity_kind,id:e.entity_id},
        data:eventData(e,combinationEnabled),invalidate:JSON.parse(e.invalidate_json),...(aggregate?{context:e.context}:{})},
        {...compact,zone:rows.find(r=>r.context===e.context)?.timezone??'UTC'});
      return value?[{value,index}]:[];
    });
    const render=n=>packTable(matching.slice(0,n).map(row=>row.value));let low=0,high=matching.length;
    while(low<high){const mid=Math.ceil((low+high)/2);if(compactBytes(render(mid))<=pageBytes-1024)low=mid;else high=mid-1;}
    const kept=Math.max(low,matching.length?1:0);eventTable=render(kept);
    scanned=kept<matching.length?matching[kept].index:window.length;last=scanned?window[scanned-1].seq:after;
    const size=compactBytes(eventTable);if(size>pageBytes-1024)oversized_items.push({section:'events',id:matching[0]?.value.event_id,bytes:size});
  }
  for(const e of compact?[]:visible){
    const event={...(!compact?{sequence:await codec.seal({type:'position',projection:projectionVersion(combinationEnabled),event:e.event_id,position:e.seq})}:{}),event_id:e.event_id,at:iso(e.occurred_at),action:e.action,
      entity:{kind:e.entity_kind,id:e.entity_id},data:eventData(e,combinationEnabled),invalidate:JSON.parse(e.invalidate_json),...(aggregate?{context:e.context}:{})};
    const size=new TextEncoder().encode(JSON.stringify(event)).length;
    // Reserve bounded manifest/cursor/usage space as well as event bytes.
    if(output.length===FEED_EVENT_LIMIT||bytes+size>(pageBytes??FEED_BYTES-65536)&&(!pageBytes||output.length))break;
    output.push(event);bytes+=size;last=e.seq;scanned++;
    if(pageBytes&&size>pageBytes)oversized_items.push({section:'events',id:e.event_id,bytes:size});
  }
  const more=visible.length>scanned;
  for(const comp of components){
    if(!accepted.has(comp.context))continue;
    // A partially scanned component retains its old expiry clock. Paging or a
    // hot neighbour must never renew an unconsumed component's 30-day window.
    comp.position=more?Math.max(comp.position,last):Math.max(comp.position,Math.min(scanCeiling,rows.find(r=>r.context===comp.context).position));
    if(!more)comp.checked_at=at;
  }
  const payload={...cursorBase(credential,type,at,FEED_LIFETIME,combinationEnabled),...(compact?{compact_include:compactKey}:{}),...(aggregate?{components}:{component:components[0]}),...(more?{scan:{ceiling:scanCeiling,after:last}}:{})};
  const next_cursor=await codec.seal(payload),suggestion={suggested_check_after_seconds:300,suggested_next_check_at:iso(at+300000)};
  const data=aggregate?{checked_contexts:rows.length,contexts:rows.map(r=>publicContext(r,credential.grant)),events:output,refresh_contexts:refresh,resync_contexts:resync,contexts_removed:removed}:
    {events:output,refresh_required:refresh.length>0,derived_refresh_at:iso(components[0].refresh_at),subject_revision:rows[0].revision};
  if(!pageBytes&&new TextEncoder().encode(JSON.stringify({...data,next_cursor,...suggestion})).length>FEED_BYTES-4096)apiFail(503,'computation_limit',{section:'feed_bytes'});
  if(changedVersion)apiFail(409,'context_set_changed',{...data,next_cursor,complete:false,...suggestion});
  return {...data,...(compact?{events:eventTable}:{}),next_cursor,has_more:more,complete:!more&&resync.length===0,...suggestion,...(pageBytes?{partial_page:more}:{}),...(oversized_items.length?{oversized_items}:{})};
}
