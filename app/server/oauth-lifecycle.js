import { stmt } from './api-access-db.js';
export const OAUTH_TABLE_POLICIES=Object.freeze({api_oauth_requests:'actor',api_oauth_connections:'grant',api_oauth_people:'grant_or_link',api_oauth_codes:'grant',api_oauth_families:'grant',api_oauth_tokens:'family'});
// Registry and fixed anonymous ingress buckets are not account data.
export const OAUTH_GLOBAL_TABLES=Object.freeze(['api_oauth_origins','api_oauth_clients','api_oauth_redirects','api_oauth_ingress','api_oauth_open_ingress','api_oauth_cimd_origins','api_oauth_registrations','api_oauth_refused']);
export async function cleanupOAuth(db,at){
  // At most 32 rows per capability class and 8 empty expired families. Consumed
  // refresh hashes survive until the family maximum so replay stays detectable.
  return db.batch([
    stmt(db,'DELETE FROM api_oauth_codes WHERE code_hash IN (SELECT code_hash FROM api_oauth_codes WHERE expires_at<=? ORDER BY expires_at LIMIT 32)',at),
    stmt(db,"DELETE FROM api_oauth_tokens WHERE token_hash IN (SELECT token_hash FROM api_oauth_tokens WHERE kind='access' AND expires_at<=? ORDER BY expires_at LIMIT 32)",at),
    stmt(db,`DELETE FROM api_oauth_tokens WHERE token_hash IN (SELECT t.token_hash FROM api_oauth_families f INDEXED BY api_oauth_families_expiry
      CROSS JOIN api_oauth_tokens t ON t.family_id=f.id WHERE f.expires_at<=? ORDER BY f.expires_at,f.id LIMIT 32)`,at),
    stmt(db,'DELETE FROM api_oauth_families WHERE id IN (SELECT f.id FROM api_oauth_families f WHERE f.expires_at<=? AND NOT EXISTS(SELECT 1 FROM api_oauth_tokens t WHERE t.family_id=f.id) ORDER BY f.expires_at LIMIT 8)',at),
  ]);
}
export function oauthAccountDeletion(db,uid){
  const grants='SELECT id FROM api_grants WHERE actor_id=?';
  const operations=[['api_oauth_requests','user_id=?'],['api_oauth_tokens',`family_id IN (SELECT id FROM api_oauth_families WHERE grant_id IN (${grants}))`],
    ['api_oauth_families',`grant_id IN (${grants})`],['api_oauth_codes',`grant_id IN (${grants})`],['api_oauth_people',`grant_id IN (${grants})`],['api_oauth_connections',`grant_id IN (${grants})`]];
  return operations.map(([table,condition])=>({kind:'counts',table,statement:stmt(db,`DELETE FROM ${table} WHERE ${condition}`,uid)}));
}
export function revokeAccountOAuth(db,uid,at){return [
  stmt(db,'DELETE FROM api_oauth_requests WHERE user_id=?',uid),
  stmt(db,'DELETE FROM api_oauth_codes WHERE grant_id IN (SELECT id FROM api_grants WHERE actor_id=?)',uid),
  stmt(db,'DELETE FROM api_oauth_tokens WHERE family_id IN (SELECT f.id FROM api_oauth_families f JOIN api_grants g ON g.id=f.grant_id WHERE g.actor_id=?)',uid),
  stmt(db,'UPDATE api_oauth_families SET revoked_at=COALESCE(revoked_at,?) WHERE grant_id IN (SELECT id FROM api_grants WHERE actor_id=?)',at,uid),
];}
