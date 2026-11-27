// Garmin rows in app reads, coach reads, exports and deletion.
import { GARMIN_SOURCE_ID, GARMIN_LABEL, DERIVED_TEXT, permissionState } from './core.js';
import { outboxStatement } from './outbox.js';
import { phaseLabel } from './mapping.js';
import { PERIOD_PHASE } from './constants.js';

const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
// Deletion policy, outside OWNED_TABLES so non-Garmin exports and deletion
// responses stay byte-identical. 'entries' rows go with Delete all entries;
// 'account' rows only with the account. The outbox and stats hold no user ID.
export const GARMIN_TABLE_POLICIES=Object.freeze({garmin_pending:'entries',garmin_summaries:'entries',cycle_days:'entries',cycle_records:'entries',pregnancy_records:'entries',
  garmin_oauth_requests:'account',garmin_tokens:'account',garmin_connections:'account'});
// Account and inactive-account deletion copy the refresh token into the outbox
// in the same transaction, before the rows go.
// One read before deletion. Without Garmin rows (and before 0030) the deletion
// batch stays exactly as it was; with them, it gains the Garmin statements.
// The presence test, also combined with Intervals.icu's in delete-data.js (one read). Binds 7 user IDs.
export const GARMIN_PRESENCE_SQL=`EXISTS(SELECT 1 FROM garmin_connections WHERE user_id=?) OR EXISTS(SELECT 1 FROM garmin_oauth_requests WHERE user_id=?)
      OR EXISTS(SELECT 1 FROM garmin_pending WHERE user_id=?) OR EXISTS(SELECT 1 FROM garmin_summaries WHERE user_id=?) OR EXISTS(SELECT 1 FROM cycle_records WHERE user_id=?)
      OR EXISTS(SELECT 1 FROM cycle_days WHERE user_id=?) OR EXISTS(SELECT 1 FROM pregnancy_records WHERE user_id=?)`;
export async function garminPresence(db,uid){
  try{
    const row=await stmt(db,`SELECT ${GARMIN_PRESENCE_SQL} AS present`,uid,uid,uid,uid,uid,uid,uid).first();
    return !!row?.present;
  }catch(error){if(/no such table/.test(String(error?.message??error)))return false;throw error;}
}
export function garminDeletion(db,uid,account,{reason='account_deletion',at=Date.now()}={}){
  const tables=Object.entries(GARMIN_TABLE_POLICIES).filter(([,policy])=>account||policy==='entries').map(([table])=>table);
  return [...(account?[{kind:'garmin',table:'garmin_deregistrations',statement:outboxStatement(db,uid,reason,at)}]:[]),
    ...tables.map(table=>({kind:'garmin',table,statement:stmt(db,`DELETE FROM ${table} WHERE user_id=?`,uid)}))];
}
export const CYCLE_DAYS_LIMIT=400;
const cycleStatements=(db,subject,args)=>[
  stmt(db,`SELECT id,source_id,period_start_date,period_length_days,cycle_length_days FROM cycle_records WHERE user_id=${subject} ORDER BY period_start_date DESC LIMIT 50`,...args),
  stmt(db,`SELECT local_date,source_id,cycle_id,day_in_cycle,phase_type,predicted_cycle FROM cycle_days WHERE user_id=${subject} ORDER BY local_date DESC LIMIT ?`,...args,CYCLE_DAYS_LIMIT),
  stmt(db,`SELECT source_id,phase_type,due_date,updated_at FROM pregnancy_records WHERE user_id=${subject}`,...args)];
const cycleProjection=results=>({garmin_cycles:results[0].results,garmin_cycle_days:results[1].results.reverse(),garmin_pregnancy:results[2].results[0]??null});
// Bootstrap additions for the owner (only while enabled).
export async function garminAppState(db,uid,status){
  return {garmin_enabled:true,garmin:status,...cycleProjection(await db.batch(cycleStatements(db,'?',[uid])))};
}
// Coaches see Garmin values and cycle data in the app like other records (1a3).
export const coachCycleStatements=(db,scope)=>cycleStatements(db,scope.subject,scope.args);
export const coachCycleProjection=cycleProjection;

// JSON export: an optional section, present only when the person has Garmin
// data or a connection, so other exports keep their exact bytes.
export function garminExportStatements(db,uid){
  return [stmt(db,'SELECT status,permissions_json,consent_at,consent_policy_version,consent_terms_version,connected_at,disconnected_at,disconnected_by,last_received_at,garmin_user_id FROM garmin_connections WHERE user_id=?',uid),
    stmt(db,'SELECT id,source_id,period_start_date,period_length_days,cycle_length_days,created_at,updated_at FROM cycle_records WHERE user_id=? ORDER BY period_start_date',uid),
    stmt(db,'SELECT local_date,source_id,cycle_id,day_in_cycle,phase_type,predicted_cycle,updated_at FROM cycle_days WHERE user_id=? ORDER BY local_date',uid),
    stmt(db,'SELECT source_id,phase_type,due_date,updated_at FROM pregnancy_records WHERE user_id=?',uid),
    stmt(db,'SELECT COUNT(*) AS n FROM daily_metric_values WHERE user_id=? AND source_id=?',uid,GARMIN_SOURCE_ID)];
}
export const ATTRIBUTION_NOTE=`Values with source_label ${GARMIN_LABEL} come from Garmin. Keep the attribution "${GARMIN_LABEL}" with them. Values derived from them are marked derived_from_garmin; show "${DERIVED_TEXT}" with them.`;
export function garminExportSection(results){
  const [connection=[],cycles=[],days=[],pregnancy=[],values=[]]=results.map(r=>r.results??[]);
  if(!connection.length&&!cycles.length&&!days.length&&!pregnancy.length&&!values[0]?.n)return null;
  const c=connection[0];
  return {attribution:ATTRIBUTION_NOTE,
    connection:c?{status:c.status,permissions:permissionState(c.permissions_json).permissions,consent_at:c.consent_at,consent_policy_version:c.consent_policy_version,consent_terms_version:c.consent_terms_version,
      connected_at:c.connected_at,disconnected_at:c.disconnected_at,disconnected_by:c.disconnected_by,last_received_at:c.last_received_at,garmin_user_id:c.garmin_user_id}:null,
    cycle_records:cycles,cycle_days:days.map(d=>({...d,garmin_phase_label:phaseLabel(d.phase_type)})),pregnancy_records:pregnancy.map(p=>({...p,garmin_phase_label:phaseLabel(p.phase_type)}))};
}

// REST/MCP day facts for cycle and pregnancy (only for grants that may see Garmin data).
export function cycleDayFact(day,{cycles,days,pregnancy}){
  if(pregnancy)return {pregnancy:{status:'pregnant',garmin_phase:pregnancy.phase_type,garmin_phase_label:phaseLabel(pregnancy.phase_type),due_date:pregnancy.due_date,source_label:GARMIN_LABEL,attribution:GARMIN_LABEL}};
  const r=days.find(d=>d.local_date===day);if(!r)return {};
  const cycle=cycles.find(c=>c.id===r.cycle_id);
  return {cycle:{day_in_cycle:r.day_in_cycle,garmin_phase:r.phase_type,garmin_phase_label:phaseLabel(r.phase_type),phase_is_estimate:true,
    period_day:!r.predicted_cycle&&r.phase_type===PERIOD_PHASE,period_start_date:r.predicted_cycle?null:cycle?.period_start_date??null,source_label:GARMIN_LABEL,attribution:GARMIN_LABEL}};
}
