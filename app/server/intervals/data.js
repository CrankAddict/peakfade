// Intervals.icu rows in the app bootstrap, exports and deletion.
import { INTERVALS_LIMITS, note } from './core.js';

const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
// Switched on (190a): a Worker deployed before migration 0031 (a deploy-order
// mistake) treats Intervals.icu as not available instead of failing other routes.
export const missingTables=error=>/no such table: intervals_/.test(String(error?.message??error));
// Deletion policy, outside OWNED_TABLES so other exports and deletion responses
// stay byte-identical. Delete all entries removes the imported values (with all
// daily_metric_values), the token and pending requests, and ends the connection
// (its row stays, disconnected); account deletion removes every row. Both copy
// the encrypted token into the revocation outbox first, in the same transaction.
export const INTERVALS_TABLE_POLICIES=Object.freeze({intervals_tokens:'entries',intervals_oauth_requests:'entries',intervals_connections:'account'});
// The revocation outbox holds no Peakfade user ID: the token is copied (never
// decrypted here) with the athlete ID its additional data is bound to.
export function revocationStatement(db,{uid=null,athleteId=null,sealed=null,reason,at}){
  if(sealed)return stmt(db,`INSERT INTO intervals_revocations(id,athlete_id,key_id,access_ct,access_iv,reason,next_attempt_at,expires_at) VALUES(lower(hex(randomblob(16))),?,?,?,?,?,?,?)`,
    athleteId,sealed.key_id,sealed.ct,sealed.iv,reason,at,at+INTERVALS_LIMITS.outboxMs);
  return stmt(db,`INSERT INTO intervals_revocations(id,athlete_id,key_id,access_ct,access_iv,reason,next_attempt_at,expires_at)
    SELECT lower(hex(randomblob(16))),c.athlete_id,t.key_id,t.access_ct,t.access_iv,?,?,? FROM intervals_connections c JOIN intervals_tokens t ON t.user_id=c.user_id
    WHERE c.user_id=? AND c.athlete_id IS NOT NULL`,reason,at,at+INTERVALS_LIMITS.outboxMs,uid);
}
// One read before deletion. Without Intervals.icu rows (and before 0031) the
// deletion batch stays exactly as it was; with them, it gains these statements.
// Binds 2 user IDs; delete-data.js reads it together with Garmin's in one query.
export const INTERVALS_PRESENCE_SQL='EXISTS(SELECT 1 FROM intervals_connections WHERE user_id=?) OR EXISTS(SELECT 1 FROM intervals_oauth_requests WHERE user_id=?)';
export async function intervalsPresence(db,uid){
  try{
    const row=await stmt(db,`SELECT ${INTERVALS_PRESENCE_SQL} AS present`,uid,uid).first();
    return !!row?.present;
  }catch(error){if(/no such table/.test(String(error?.message??error)))return false;throw error;}
}
export function intervalsDeletion(db,uid,account,{reason='account_deletion',at=Date.now()}={}){
  const op=(table,statement)=>({kind:'intervals',table,statement});
  return [op('intervals_revocations',revocationStatement(db,{uid,reason:account?reason:'delete_entries',at})),
    op('intervals_tokens',stmt(db,'DELETE FROM intervals_tokens WHERE user_id=?',uid)),
    op('intervals_oauth_requests',stmt(db,'DELETE FROM intervals_oauth_requests WHERE user_id=?',uid)),
    account?op('intervals_connections',stmt(db,'DELETE FROM intervals_connections WHERE user_id=?',uid)):
      op('intervals_connections',stmt(db,`UPDATE intervals_connections SET status='disconnected',athlete_id=NULL,reconnect_reason=NULL,disconnected_at=?,disconnected_by='delete_entries',
        next_sync_at=NULL,sync_lease_until=NULL,version=version+1,updated_at=? WHERE user_id=? AND status IN ('active','needs_reconnect','disconnecting')`,at,at,uid))];
}
// Bootstrap additions for the owner (only while enabled). intervals_note is the
// 179 line (INTERVALS_GARMIN_NOTE), or null when it is switched off.
export const intervalsAppState=status=>({intervals_enabled:true,intervals:status,intervals_note:note()});
// Coaches see Intervals.icu values like other values, with the same line.
export const intervalsViewState=()=>({intervals_enabled:true,intervals_note:note()});

// JSON export: an optional section, present only when the person has a
// connection row, so other exports keep their exact bytes.
export const intervalsExportStatement=(db,uid)=>stmt(db,`SELECT status,scope,consent_at,consent_policy_version,consent_terms_version,connected_at,disconnected_at,disconnected_by,
  import_from,import_floor,imported_at,last_sync_at,last_received_at,athlete_id FROM intervals_connections WHERE user_id=?`,uid);
export function intervalsExportSection(result){
  const c=result?.results?.[0];
  return c?{connection:{...c,scope:c.scope?c.scope.split(','):[]}}:null;
}
