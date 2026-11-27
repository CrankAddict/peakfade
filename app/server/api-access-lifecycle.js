import { stmt } from './api-access-db.js';
import { feedStatements } from './api-feed.js';
import { OAUTH_TABLE_POLICIES,oauthAccountDeletion,revokeAccountOAuth } from './oauth-lifecycle.js';
export const API_TABLE_POLICIES=Object.freeze({
  coach_api_permissions:'either_side_via_link',api_grants:'actor',api_grant_subjects:'grant_or_link',
  api_key_secrets:'grant',api_rate_accounts:'actor',api_usage_daily:'grant',api_access_events:'owner_or_scrub_link',
  api_changes:'owned',api_subject_state:'owned',
  api_write_receipts:'grant_or_subject',api_write_context:'owned',api_health_audit:'owned_or_actor_scrub',
  ...OAUTH_TABLE_POLICIES,
});
export function apiAccountDeletion(db,uid,account) {
  const op=(kind,table,sql,...args)=>({kind,table,statement:stmt(db,sql,...args)});
  const health=[op('counts','api_write_receipts','DELETE FROM api_write_receipts WHERE user_id=?',uid),
    op('counts','api_write_context','DELETE FROM api_write_context WHERE user_id=?',uid),
    op('counts','api_health_audit','DELETE FROM api_health_audit WHERE user_id=?',uid)];
  if(!account)return [op('updated','api_write_receipts',`UPDATE api_write_receipts SET digest='',authority='',context='erased',outcome_json='{"erased":true}' WHERE user_id=?`,uid),...health.slice(1)];
  return [
    ...health,
    ...oauthAccountDeletion(db,uid),
    op('scrubbed','api_health_audit',"UPDATE api_health_audit SET actor_id=NULL,actor_kind='deleted_actor',actor_label=NULL,grant_id=NULL,link_ref=NULL WHERE actor_id=? AND user_id<>?",uid,uid),
    op('counts','api_changes','DELETE FROM api_changes WHERE user_id=?',uid),
    op('counts','api_subject_state','DELETE FROM api_subject_state WHERE user_id=?',uid),
    op('counts','api_grant_subjects',`DELETE FROM api_grant_subjects WHERE grant_id IN (SELECT id FROM api_grants WHERE actor_id=?)
      OR coach_link_id IN (SELECT id FROM coach_links WHERE owner_id=? OR coach_id=?)`,uid,uid,uid),
    op('counts','coach_api_permissions','DELETE FROM coach_api_permissions WHERE link_id IN (SELECT id FROM coach_links WHERE owner_id=? OR coach_id=?)',uid,uid),
    op('counts','api_key_secrets','DELETE FROM api_key_secrets WHERE grant_id IN (SELECT id FROM api_grants WHERE actor_id=?)',uid),
    op('counts','api_usage_daily','DELETE FROM api_usage_daily WHERE grant_id IN (SELECT id FROM api_grants WHERE actor_id=?)',uid),
    op('counts','api_rate_accounts','DELETE FROM api_rate_accounts WHERE actor_id=?',uid),
    op('counts','api_access_events','DELETE FROM api_access_events WHERE user_id=?',uid),
    op('scrubbed','api_access_events',`UPDATE api_access_events SET link_id=NULL,label='Deleted coach',before_json=NULL,after_json=NULL
      WHERE link_id IN (SELECT id FROM coach_links WHERE owner_id=? OR coach_id=?)`,uid,uid),
    op('counts','api_grants','DELETE FROM api_grants WHERE actor_id=?',uid),
  ];
}
export function revokeAccountKeys(db,uid,at) {
  return [...revokeAccountOAuth(db,uid,at),stmt(db,`INSERT INTO api_access_events(id,user_id,grant_id,label,action,occurred_at)
    SELECT lower(hex(randomblob(16))),actor_id,id,name,'recovery_revoked',? FROM api_grants WHERE actor_id=? AND revoked_at IS NULL`,at,uid),
    stmt(db,'DELETE FROM api_key_secrets WHERE grant_id IN (SELECT id FROM api_grants WHERE actor_id=?)',uid),
    stmt(db,'DELETE FROM api_grant_subjects WHERE grant_id IN (SELECT id FROM api_grants WHERE actor_id=?)',uid),
    stmt(db,'UPDATE api_grants SET revoked_at=?,version=version+1 WHERE actor_id=? AND revoked_at IS NULL',at,uid),
    ...feedStatements(db,uid,{kind:'account',at,visibility:'owner',invalidate:['account','api_access']})];
}
export function removeCoachApi(db,id,at) {
  return [stmt(db,`INSERT INTO api_access_events(id,user_id,link_id,label,action,before_json,after_json,occurred_at)
    SELECT ?,l.owner_id,l.id,COALESCE(NULLIF(l.private_label,''),'Coach ' || l.actor_ref),'coach_removed',
      json_object('allow_api',COALESCE(p.allow_api,0)),json_object('allow_api',0),?
      FROM coach_links l LEFT JOIN coach_api_permissions p ON p.link_id=l.id WHERE l.id=?`,crypto.randomUUID(),at,id),
    stmt(db,'DELETE FROM api_oauth_people WHERE coach_link_id=?',id),stmt(db,'DELETE FROM api_grant_subjects WHERE coach_link_id=?',id),stmt(db,'DELETE FROM coach_api_permissions WHERE link_id=?',id)];
}
export function coachApiPermission(db,id,allow,at) {
  return [stmt(db,`INSERT INTO api_access_events(id,user_id,link_id,label,action,before_json,after_json,occurred_at)
    SELECT ?,l.owner_id,l.id,COALESCE(NULLIF(l.private_label,''),'Coach ' || l.actor_ref),'coach_permission',
      json_object('allow_api',COALESCE(p.allow_api,0)),json_object('allow_api',?),?
      FROM coach_links l LEFT JOIN coach_api_permissions p ON p.link_id=l.id WHERE l.id=? AND COALESCE(p.allow_api,0)<>?`,crypto.randomUUID(),Number(allow),at,id,Number(allow)),
    stmt(db,'INSERT INTO coach_api_permissions(link_id,allow_api,updated_at) VALUES(?,?,?) ON CONFLICT(link_id) DO UPDATE SET allow_api=excluded.allow_api,updated_at=excluded.updated_at',id,Number(allow),at)];
}
export function apiExportStatements(db,uid) {
  return [
    stmt(db,`SELECT g.id,CASE WHEN c.grant_id IS NULL THEN g.kind ELSE 'oauth' END AS kind,g.name,c.client_host,
      CASE WHEN c.grant_id IS NULL THEN g.can_read ELSE MIN(g.can_read,c.ceiling_read) END AS can_read,
      CASE WHEN c.grant_id IS NULL THEN g.can_write ELSE MIN(g.can_write,c.ceiling_write) END AS can_write,
      CASE WHEN c.grant_id IS NULL THEN g.can_delete ELSE MIN(g.can_delete,c.ceiling_delete) END AS can_delete,
      g.created_at,g.expires_at,g.last_used_at,g.revoked_at FROM api_grants g LEFT JOIN api_oauth_connections c ON c.grant_id=g.id
      WHERE g.actor_id=? ORDER BY g.created_at,g.id`,uid),
    stmt(db,`SELECT s.grant_id,s.context,l.shared_name FROM api_grant_subjects s JOIN api_grants g ON g.id=s.grant_id
      LEFT JOIN coach_links l ON l.id=s.coach_link_id WHERE g.actor_id=? ORDER BY s.grant_id,s.context`,uid),
    stmt(db,`SELECT d.grant_id,d.day_start,d.day_reset_at,d.day_timezone,d.attempted,d.admitted,d.limited FROM api_usage_daily d
      JOIN api_grants g ON g.id=d.grant_id WHERE g.actor_id=? ORDER BY d.day_start,d.grant_id`,uid),
    stmt(db,`SELECT l.id AS link_id,COALESCE(p.allow_api,0) AS allow_api FROM coach_links l
      LEFT JOIN coach_api_permissions p ON p.link_id=l.id WHERE l.owner_id=? ORDER BY l.id`,uid),
    stmt(db,'SELECT id,label,action,before_json,after_json,occurred_at FROM api_access_events WHERE user_id=? ORDER BY occurred_at,id',uid),
  ];
}
export function apiExport(results) {
  const [grants,subjects,usage,permissions,events]=results.map(r=>r.results);
  const rows=grants.map(g=>({...g,people:subjects.filter(s=>s.grant_id===g.id).map(s=>({context:s.context,name:s.context==='self'?'Your data':s.shared_name}))}));
  return {keys:rows.filter(g=>g.kind==='key'),connections:rows.filter(g=>g.kind==='oauth'),usage,coach_permissions:permissions,access_changes:events};
}
