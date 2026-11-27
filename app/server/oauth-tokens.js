import { randomToken,hash } from './own-login.js';
import { stmt,accessGuard,accessBatch } from './api-access-db.js';
import { registryClient } from './oauth-clients.js';
import { registrationGuards } from './oauth-registration.js';
import { RESOURCE,ACCESS_MS,IDLE_MS,FAMILY_MS,connectionScope,oauthFail,pkce } from './oauth-common.js';
const liveGrant=`g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?)`;
const token=(db,digest,family,kind,expires)=>stmt(db,'INSERT INTO api_oauth_tokens(token_hash,family_id,kind,resource,expires_at) VALUES(?,?,?,?,?)',digest,family,kind,RESOURCE,expires);
function reply(c,access,refresh,expires,at){return {access_token:access,token_type:'Bearer',expires_in:Math.max(0,Math.floor((expires-at)/1000)),scope:connectionScope(c),resource:RESOURCE,...(refresh?{refresh_token:refresh}:{})};}
async function minted(){const access='pfa_'+randomToken(),refresh='pfr_'+randomToken();return {access,refresh,accessHash:await hash(access),refreshHash:await hash(refresh)};}
export async function exchangeCode(db,p,at){
  const code=p.get('code'),verifier=p.get('code_verifier');
  if(!/^pfc_[a-f0-9]{64}$/.test(code??'')||!/^[-._~A-Za-z0-9]{43,128}$/.test(verifier??'')||p.has('resource')&&p.get('resource')!==RESOURCE)oauthFail('invalid_grant');
  const digest=await hash(code),challenge=await pkce(verifier);
  const c=await stmt(db,`SELECT c.*,g.version,g.expires_at AS grant_expiry,o.* FROM api_oauth_codes c
    JOIN api_grants g ON g.id=c.grant_id JOIN api_oauth_connections o ON o.grant_id=g.id
    WHERE c.code_hash=? AND c.client_id=? AND c.redirect_uri=? AND c.resource=? AND c.challenge=?
    AND c.consumed_at IS NULL AND c.expires_at>? AND ${liveGrant}`,digest,p.get('client_id'),p.get('redirect_uri'),RESOURCE,challenge,at,at).first();
  if(!c)oauthFail('invalid_grant');
  await registryClient(db,c.client_id,c.redirect_uri,at);
  const family=crypto.randomUUID(),m=await minted(),maximum=Math.min(at+FAMILY_MS,c.grant_expiry??Infinity),expires=Math.min(at+ACCESS_MS,maximum);
  try{await accessBatch(db,[...registrationGuards(db,c.client_id,c.redirect_uri,at),
    accessGuard(db,`EXISTS(SELECT 1 FROM api_oauth_codes c JOIN api_grants g ON g.id=c.grant_id
      WHERE c.code_hash=? AND c.client_id=? AND c.redirect_uri=? AND c.resource=? AND c.challenge=?
      AND c.consumed_at IS NULL AND c.expires_at>? AND g.version=? AND ${liveGrant})`,digest,p.get('client_id'),p.get('redirect_uri'),RESOURCE,challenge,at,c.version,at),
    stmt(db,'UPDATE api_oauth_codes SET consumed_at=? WHERE code_hash=?',at,digest),
    stmt(db,'INSERT INTO api_oauth_families(id,grant_id,created_at,expires_at,idle_expires_at) VALUES(?,?,?,?,?)',family,c.grant_id,at,maximum,Math.min(at+IDLE_MS,maximum)),
    token(db,m.accessHash,family,'access',expires),token(db,m.refreshHash,family,'refresh',Math.min(at+IDLE_MS,maximum)),
  ]);}catch(error){if(error.status===409)oauthFail('invalid_grant');throw error;}
  return reply(c,m.access,m.refresh,expires,at);
}
export async function refreshTokens(db,p,at){
  const raw=p.get('refresh_token');if(!/^pfr_[a-f0-9]{64}$/.test(raw??'')||p.has('resource')&&p.get('resource')!==RESOURCE)oauthFail('invalid_grant');
  const digest=await hash(raw),c=await stmt(db,`SELECT t.*,f.grant_id,f.expires_at AS family_expiry,f.idle_expires_at,f.revoked_at,
    g.version,g.expires_at AS grant_expiry,o.* FROM api_oauth_tokens t JOIN api_oauth_families f ON f.id=t.family_id
    JOIN api_grants g ON g.id=f.grant_id JOIN api_oauth_connections o ON o.grant_id=g.id
    WHERE t.token_hash=? AND t.kind='refresh' AND t.resource=? AND o.client_id=? AND ${liveGrant}`,digest,RESOURCE,p.get('client_id'),at).first();
  if(!c)oauthFail('invalid_grant');
  await registryClient(db,c.client_id,c.redirect_uri,at);
  const granted=new Set(connectionScope(c).split(' '));
  if(p.has('scope')&&[...new Set(p.get('scope').split(' ').filter(Boolean))].some(s=>!granted.has(s)))oauthFail('invalid_scope');
  const m=await minted(),claim=crypto.randomUUID(),maximum=Math.min(c.family_expiry,c.grant_expiry??Infinity),expires=Math.min(at+ACCESS_MS,maximum),idle=Math.min(at+IDLE_MS,maximum);
  // Replay revocation commits even though the request returns invalid_grant.
  // The claim is unique to this transaction; a concurrent loser cannot mint.
  const results=await db.batch([...registrationGuards(db,c.client_id,c.redirect_uri,at),
    stmt(db,`UPDATE api_oauth_families SET revoked_at=COALESCE(revoked_at,?) WHERE id=? AND EXISTS
      (SELECT 1 FROM api_oauth_tokens WHERE token_hash=? AND consumed_at IS NOT NULL)`,at,c.family_id,digest),
    stmt(db,`UPDATE api_oauth_tokens SET consumed_at=?,claim=? WHERE token_hash=? AND consumed_at IS NULL AND expires_at>?
      AND EXISTS(SELECT 1 FROM api_oauth_families f JOIN api_grants g ON g.id=f.grant_id WHERE f.id=api_oauth_tokens.family_id
        AND f.revoked_at IS NULL AND f.expires_at>? AND f.idle_expires_at>? AND g.version=? AND ${liveGrant})`,at,claim,digest,at,at,at,c.version,at),
    stmt(db,`UPDATE api_oauth_families SET idle_expires_at=? WHERE id=? AND EXISTS(SELECT 1 FROM api_oauth_tokens WHERE token_hash=? AND claim=?)`,idle,c.family_id,digest,claim),
    ...[[m.accessHash,'access',expires],[m.refreshHash,'refresh',idle]].map(([next,kind,end])=>stmt(db,`INSERT INTO api_oauth_tokens(token_hash,family_id,kind,resource,expires_at)
      SELECT ?,family_id,?,?,? FROM api_oauth_tokens WHERE token_hash=? AND claim=? RETURNING kind`,next,kind,RESOURCE,end,digest,claim)),
  ]);
  if(!results.at(-1).results.length)oauthFail('invalid_grant');
  return reply(c,m.access,m.refresh,expires,at);
}
export async function revokeToken(db,p,at){
  const raw=p.get('token'),client=p.get('client_id');if(typeof raw!=='string'||!raw||raw.length>256||typeof client!=='string'||client.length>2048)oauthFail('invalid_request');
  if(p.has('token_type_hint')&&!['access_token','refresh_token'].includes(p.get('token_type_hint')))oauthFail('unsupported_token_type');
  // RFC 7009: unknown tokens are indistinguishable. Revoking either token type
  // revokes its whole family. No secrets or supplied token are returned.
  await stmt(db,`UPDATE api_oauth_families SET revoked_at=COALESCE(revoked_at,?) WHERE id IN
    (SELECT t.family_id FROM api_oauth_tokens t JOIN api_oauth_families f ON f.id=t.family_id
      JOIN api_oauth_connections c ON c.grant_id=f.grant_id WHERE t.token_hash=? AND c.client_id=?)`,at,await hash(raw),client).run();
  return {};
}
