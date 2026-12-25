import { stmt } from './api-access-db.js';
export const DELETED_VALUE_DAYS=30,AUDIT_PURGE_ROWS=100;
// One owned projection for history, attribution and exports. Expiry is checked
// in SQL before values leave D1, independently of the physical purge backlog.
export function historySource({subject,args=[]},at=Date.now(),{ordered=false,notes=false}={}){
  if(!Number.isSafeInteger(at))throw new Error('Invalid audit clock');
  const removed=subject==='?'?`deleted_values_expire_at<=${at}`:'deleted_values_expire_at IS NOT NULL';
  // Remove financial fields from coach projections before any audit values leave SQLite.
  const field=column=>`CASE WHEN ${removed} THEN NULL ${subject==='?'?'':`WHEN entity_kind='supplies' THEN json_remove(${column},'$.price','$.currency') `}ELSE ${column} END AS ${column}`;
  const values=`${field('before_json')},${field('after_json')},
    CASE WHEN deleted_values_expire_at<=${at} THEN 1 WHEN ${removed} THEN 2 ELSE 0 END AS purged`;
  const order=ordered?'audit_order AS history_order,':'';
  const noteVisible=subject==='?'?`(note_values_expire_at IS NULL OR note_values_expire_at>${at})`:'note_values_expire_at IS NULL';
  const noteValue=key=>`CASE WHEN ${removed} THEN NULL WHEN note_changed=1 AND (${noteVisible}) THEN json_set(COALESCE(NULLIF(${key}_json,'null'),'{}'),'$.coach_note',note_${key}) ELSE ${key}_json END AS ${key}_json`;
  const coachValues=notes?`${noteValue('before')},${noteValue('after')},CASE WHEN deleted_values_expire_at<=${at} OR (action LIKE 'note_%' AND note_values_expire_at<=${at}) THEN 1 WHEN ${removed}${subject==='?'?'':" OR (action LIKE 'note_%' AND note_values_expire_at IS NOT NULL)"} THEN 2 ELSE 0 END AS purged`:values;
  return {sql:`SELECT ${order}id,request_id,actor_id,actor_kind,actor_email,actor_label,actor_ref,occurred_at,action,entity_kind,entity_id,${coachValues}
      FROM coach_change_events WHERE user_id=${subject}${notes?'':" AND action NOT LIKE 'note_%'"}
    UNION ALL SELECT ${order}id,request_id,actor_id,CASE WHEN actor_kind='api_key' AND grant_id IS NULL AND link_ref IN ('provider:garmin','provider:intervals') THEN 'api_key'
      WHEN actor_kind='api_key' AND grant_id IS NULL THEN 'owner'
      WHEN actor_kind='api_key' AND EXISTS(SELECT 1 FROM api_oauth_connections c WHERE c.grant_id=api_health_audit.grant_id) THEN 'oauth' ELSE actor_kind END AS actor_kind,NULL AS actor_email,actor_label,'API' AS actor_ref,occurred_at,action,entity_kind,entity_id,${values}
      FROM api_health_audit WHERE user_id=${subject}${subject==='?'?'':" AND visibility='shared'"}`,args:[...args,...args]};
}
// These bounded indexed statements share B's existing one-request cleanup
// reservation with feed cleanup. No new cron or reminder budget is introduced.
export function auditCleanupStatements(db,at){
  return [
    stmt(db,`UPDATE coach_change_events SET note_before=NULL,note_after=NULL WHERE rowid IN
      (SELECT rowid FROM coach_change_events INDEXED BY coach_note_values_expiry
       WHERE note_values_expire_at IS NOT NULL AND (note_before IS NOT NULL OR note_after IS NOT NULL)
       AND note_values_expire_at<=? ORDER BY note_values_expire_at LIMIT ?)`,at,AUDIT_PURGE_ROWS),
    ...['api_health_audit','coach_change_events'].map(table=>stmt(db,`UPDATE ${table} SET before_json=NULL,after_json=NULL WHERE rowid IN
      (SELECT rowid FROM ${table} INDEXED BY ${table==='api_health_audit'?'api_health_expiry':'coach_changes_expiry'}
       WHERE deleted_values_expire_at IS NOT NULL AND (before_json IS NOT NULL OR after_json IS NOT NULL)
       AND deleted_values_expire_at<=? ORDER BY deleted_values_expire_at LIMIT ?)`,at,AUDIT_PURGE_ROWS)),
    stmt(db,`UPDATE api_changes SET data_json=NULL WHERE seq IN (SELECT seq FROM api_changes INDEXED BY api_changes_values_expiry
      WHERE deleted_values_expire_at IS NOT NULL AND data_json IS NOT NULL AND deleted_values_expire_at<=? ORDER BY deleted_values_expire_at LIMIT ?)`,at,AUDIT_PURGE_ROWS),
    stmt(db,'DELETE FROM api_write_receipts WHERE rowid IN (SELECT rowid FROM api_write_receipts INDEXED BY api_receipts_expiry WHERE expires_at<=? ORDER BY expires_at LIMIT ?)',at,AUDIT_PURGE_ROWS),
    // early-dose-1: the answers "No, keep the planned dose", a week after the planned time (0042).
    stmt(db,'DELETE FROM kept_doses WHERE rowid IN (SELECT rowid FROM kept_doses INDEXED BY kept_doses_expiry WHERE expires_at<=? ORDER BY expires_at LIMIT ?)',at,AUDIT_PURGE_ROWS),
  ];
}
