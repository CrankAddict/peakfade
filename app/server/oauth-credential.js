import { hash } from './own-login.js';
import { stmt,accessGuard } from './api-access-db.js';
import { RESOURCE } from './oauth-common.js';
export const ACCESS_PATTERN=/^pfa_[a-f0-9]{64}$/;
export function parseAccess(request){const raw=request.headers.get('Authorization');return typeof raw==='string'&&/^Bearer pfa_[a-f0-9]{64}$/.test(raw)?raw.slice(7):null;}
export const OAUTH_JOIN=`FROM api_oauth_tokens t JOIN api_oauth_families f ON f.id=t.family_id
  JOIN api_oauth_connections c ON c.grant_id=f.grant_id JOIN api_grants g ON g.id=c.grant_id
  JOIN users u ON u.user_id=g.actor_id JOIN settings s ON s.user_id=g.actor_id`;
export const OAUTH_LIVE=`t.token_hash=? AND t.kind='access' AND t.resource=? AND t.expires_at>?
  AND f.revoked_at IS NULL AND f.expires_at>? AND f.idle_expires_at>?
  AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?)`;
export const oauthArgs=(digest,at)=>[digest,RESOURCE,at,at,at,at];
export async function lookupAccess(db,token,at){
  if(typeof token!=='string'||!ACCESS_PATTERN.test(token))return null;
  return lookupAccessDigest(db,{digest:await hash(token)},at);
}
export async function lookupAccessDigest(db,{digest},at){
  const row=await stmt(db,`SELECT g.*,s.timezone,c.client_id,c.client_host,c.unverified,c.ceiling_read,c.ceiling_write,c.ceiling_delete
    ${OAUTH_JOIN} WHERE ${OAUTH_LIVE}`,...oauthArgs(digest,at)).first();
  if(!row)return null;
  const grant={...row,kind:'oauth',can_read:row.can_read&row.ceiling_read,can_write:row.can_write&row.ceiling_write,can_delete:row.can_delete&row.ceiling_delete,
    attribution:'via '+row.name};
  return {type:'oauth',grant,digest};
}
export function oauthCredentialGuard(db,credential,at,bit=null){
  const rights={read:'g.can_read=1 AND c.ceiling_read=1',write:'g.can_write=1 AND c.ceiling_write=1',delete:'g.can_delete=1 AND c.ceiling_delete=1'};
  if(bit!==null&&!['any',...Object.keys(rights)].includes(bit))throw new Error('Unknown credential right');
  const predicate=bit==='any'?Object.values(rights).map(value=>'('+value+')').join(' OR '):rights[bit];
  return accessGuard(db,`EXISTS(SELECT 1 ${OAUTH_JOIN} WHERE ${OAUTH_LIVE} AND g.id=? AND g.actor_id=? AND g.version=? AND s.timezone=?${predicate?' AND ('+predicate+')':''})`,
    ...oauthArgs(credential.digest,at),credential.grant.id,credential.grant.actor_id,credential.grant.version,credential.grant.timezone);
}
export function revokeConnection(db,id,at){return [
  stmt(db,'UPDATE api_oauth_families SET revoked_at=COALESCE(revoked_at,?) WHERE grant_id=?',at,id),
  stmt(db,'DELETE FROM api_oauth_tokens WHERE family_id IN (SELECT id FROM api_oauth_families WHERE grant_id=?)',id),
  stmt(db,'DELETE FROM api_oauth_codes WHERE grant_id=?',id),
];}
