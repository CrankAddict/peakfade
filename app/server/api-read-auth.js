import { stmt } from './api-access-db.js';
import { apiFail } from './api-errors.js';
import { oauthCredentialGuard } from './oauth-credential.js';
// Every data batch starts with this live credential check and derives subjects
// through the same current joins as the manifest. No positive auth cache.
export function readCredentialGuard(db,credential,at,bit='read'){
  if(credential.type==='oauth')return oauthCredentialGuard(db,credential,at,bit);
  return stmt(db,`SELECT CASE WHEN EXISTS(SELECT 1 FROM api_key_secrets k JOIN api_grants g ON g.id=k.grant_id
    JOIN users u ON u.user_id=g.actor_id WHERE g.id=? AND g.actor_id=? AND k.key_hash=?
    AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?)) THEN
    CASE WHEN EXISTS(SELECT 1 FROM api_grants g WHERE g.id=? AND g.version=? AND ${bit==='any'?'(can_read=1 OR can_write=1 OR can_delete=1)':'can_read=1'})
    THEN 1 ELSE json('API_READ_SCOPE') END ELSE json('API_READ_CREDENTIAL') END`,
    credential.grant.id,credential.grant.actor_id,credential.digest,at,credential.grant.id,credential.grant.version);
}
export const SUBJECT_JOIN=`FROM api_grant_subjects a JOIN api_grants g ON g.id=a.grant_id
  LEFT JOIN coach_links l ON l.id=a.coach_link_id LEFT JOIN coach_api_permissions p ON p.link_id=l.id
  JOIN users u ON u.user_id=CASE WHEN a.context='self' THEN g.actor_id ELSE l.owner_id END
  JOIN settings s ON s.user_id=u.user_id LEFT JOIN api_subject_state st ON st.user_id=u.user_id
  WHERE a.grant_id=? AND (a.context='self' OR (l.coach_id=g.actor_id AND p.allow_api=1))
  AND (NOT EXISTS(SELECT 1 FROM api_oauth_connections c WHERE c.grant_id=g.id)
    OR EXISTS(SELECT 1 FROM api_oauth_people c WHERE c.grant_id=g.id AND c.context=a.context))`;
export const SUBJECT_COLUMNS=`a.context,u.user_id,s.timezone,s.time_format,l.shared_name,l.can_plan,
  COALESCE(l.version,0) AS link_version,COALESCE(p.updated_at,0) AS permission_version,
  COALESCE(st.epoch,'initial') AS epoch,COALESCE(st.revision,0) AS revision,COALESCE(st.position,0) AS position`;
export const manifestStatement=(db,credential)=>stmt(db,`SELECT ${SUBJECT_COLUMNS} ${SUBJECT_JOIN} ORDER BY a.context LIMIT 101`,credential.grant.id);
export function subjectScope(db,credential,context){
  const args=[credential.grant.id,context],join=SUBJECT_JOIN+' AND a.context=?';
  return {owner:context==='self',subject:`(SELECT u.user_id ${join})`,join,args,
    metadata:stmt(db,`SELECT ${SUBJECT_COLUMNS} ${join}`, ...args),
    guard:stmt(db,`SELECT CASE WHEN EXISTS(SELECT 1 ${join}) THEN 1 ELSE json('API_READ_CONTEXT') END`,...args)};
}
export function revisionGuard(db,scope,cursor){
  return stmt(db,`SELECT CASE WHEN EXISTS(SELECT 1 ${scope.join}
    AND COALESCE(st.epoch,'initial')=? AND COALESCE(st.revision,0)=?
    AND COALESCE(l.version,0)=? AND COALESCE(p.updated_at,0)=?) THEN 1 ELSE json('API_ACCESS_CONFLICT') END`,
    ...scope.args,cursor.epoch,cursor.revision,cursor.link_version,cursor.permission_version);
}
export async function readBatch(db,statements){
  try{return await db.batch(statements);}catch(error){
    if(String(error).includes('API_READ_CREDENTIAL'))apiFail(401,'invalid_credential');
    if(String(error).includes('API_READ_SCOPE'))apiFail(403,'insufficient_permission');
    if(String(error).includes('API_READ_CONTEXT'))apiFail(404,'context_unavailable');
    // SQLite/D1 report malformed JSON without echoing its input. The router's
    // fallback readback resolves auth failures; no failed batch is replayed.
    if(/malformed JSON|API_ACCESS_CONFLICT/.test(String(error)))apiFail(409,'dataset_changed');
    throw error;
  }
}
export function publicContext(row,grant){return {id:row.context,label:row.context==='self'?'Your data':row.shared_name,
  rights:{read:!!grant.can_read,write:!!grant.can_write&&(row.context==='self'||!!row.can_plan),delete:!!grant.can_delete&&row.context==='self'}};}
export const sameAuthority=(a,b)=>a.link_version===b.link_version&&a.permission_version===b.permission_version;
