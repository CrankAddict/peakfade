import { parseKey } from './api-keys.js';
import { parseAccess,lookupAccessDigest } from './oauth-credential.js';
import { stmt } from './api-access-db.js';

// Choose one credential family before admission. Never try another on failure.
export function mcpCredentialType(request){
  const raw=request.headers.get('Authorization');
  if(raw?.startsWith('Bearer pfk_'))return parseKey(request)?'key':null;
  if(raw?.startsWith('Bearer pfa_'))return parseAccess(request)?'oauth':null;
  return null;
}
// Revalidate an already-admitted key by its identity and hashed secret. The
// first admission still uses REST's strict KEY_PATTERN and public-ID lookup.
export async function lookupMcpCredential(db,credential,at){
  if(credential.type==='oauth')return lookupAccessDigest(db,credential,at);
  const grant=await stmt(db,`SELECT g.*,s.timezone FROM api_key_secrets k JOIN api_grants g ON g.id=k.grant_id
    JOIN users u ON u.user_id=g.actor_id JOIN settings s ON s.user_id=u.user_id
    WHERE g.id=? AND k.key_hash=? AND g.kind='key' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?)`,credential.grant.id,credential.digest,at).first();
  return grant?{grant,digest:credential.digest}:null;
}
