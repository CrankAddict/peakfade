import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { oauthFixture,NOW,CLIENT,REDIRECT,VERIFIER,rpcUsage } from './oauth-fixtures.mjs';
import { createOAuth,RESOURCE_METADATA,SERVER_METADATA,resolveMcpAuthority,OAUTH_PATHS } from '../server/oauth.js';
import { createApp } from '../server/worker.js';
import { createClientResolver } from '../server/oauth-clients.js';
import { RESOURCE,ISSUER,APP_ORIGIN,SCOPES,pkce,DAY,IDLE_MS,FAMILY_MS } from '../server/oauth-common.js';
import { lookupAccess } from '../server/oauth-credential.js';
import { manageKeys,keySettings,lookupKey } from '../server/api-keys.js';
import { API_OPERATIONS } from '../server/api-policy.js';
import { revokeAccountKeys,apiAccountDeletion,apiExportStatements,apiExport } from '../server/api-access-lifecycle.js';
import { OAUTH_TABLE_POLICIES } from '../server/oauth-lifecycle.js';
import { database } from './d1.mjs';
import { hash,sessionCookie } from '../server/own-login.js';
import { loginReturn } from '../public/lib/login-return.js';

test('discovery preserves CIMD, advertises bounded DCR and stays outside account usage',async t=>{
  const f=await oauthFixture(t);
  for(const path of ['/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp']){const r=await f.send(path);assert.deepEqual(r.body,RESOURCE_METADATA);assert.equal(r.headers.get('Cache-Control'),'public, max-age=300');}
  const as=await f.send('/.well-known/oauth-authorization-server');assert.deepEqual(as.body,SERVER_METADATA);assert.equal(as.body.registration_endpoint,ISSUER+'/oauth/register');assert.equal(as.body.authorization_response_iss_parameter_supported,true);
  assert.deepEqual(as.body.token_endpoint_auth_methods_supported,['none','client_secret_basic','client_secret_post']);assert.equal(as.body.client_id_metadata_document_supported,true);assert.equal(f.rows('api_rate_accounts').length,0);
  const missing=await f.mcp(null,{body:'{"jsonrpc":"2.0","id":1,"method":"initialize"}'});assert.equal(missing.status,401);assert.match(missing.headers.get('WWW-Authenticate'),/resource_metadata=/);assert.doesNotMatch(missing.headers.get('WWW-Authenticate'),/scope=|invalid_token/);
});
test('own session, single-use CSRF consent, fixed label and default rights',async t=>{
  const f=await oauthFixture(t),p=await f.begin();assert.equal(p.status,200,p.text);assert.match(p.text,/<h2>ChatGPT<\/h2>/);assert.doesNotMatch(p.text,/Untrusted displayed name/);assert.match(p.text,/Service: chatgpt.com/);
  assert.match(p.text,/name="can_read" value="1" checked/);assert.doesNotMatch(p.text,/name="can_(write|delete)" value="1" checked/);
  for(const options of [{uid:'other'},{extra:{csrf:'a'.repeat(64)}},{headers:{Origin:'https://evil.test'}},{headers:{Origin:''}},{headers:{Origin:'null'}}])assert.equal((await f.submit(p,options)).status,403);
  const ok=await f.submit(p);assert.equal(ok.status,303);const location=new URL(ok.headers.get('Location'));assert.equal(location.searchParams.get('iss'),ISSUER);assert.equal(location.searchParams.get('state'),'test-state');
  assert.equal((await f.submit(p)).status,403);assert.equal(f.rows('api_grants').length,1);assert.equal(f.rows('api_key_secrets').length,0);assert.equal(f.rows('api_access_events')[0].action,'created');
  assert.equal(p.headers.get('Cache-Control'),'no-store');assert.equal(p.headers.get('Referrer-Policy'),'same-origin');
  // form-action also governs the 303 after Allow, so it names the validated redirect origin and nothing else.
  assert.match(p.headers.get('Content-Security-Policy'),/form-action 'self' https:\/\/chatgpt\.com;/);
  assert.equal(ok.headers.get('Referrer-Policy'),'no-referrer');
  const failed=await f.submit(p);assert.match(failed.headers.get('Content-Security-Policy'),/form-action 'self';/);
});
test('sign in first returns only to the fixed authorization route',async t=>{
  const f=await oauthFixture(t),r=await f.begin({},null);assert.equal(r.status,303);const next=loginReturn(APP_ORIGIN+r.headers.get('Location'));assert.match(next,/^\/connect\/authorize\?/);
  for(const n of ['https://evil.test','//evil.test','/connect/authorize/../evil?x','/connect/authorize?x#bad','/connect/authorize?x\\evil'])assert.equal(loginReturn(APP_ORIGIN+'/login?next='+encodeURIComponent(n)),null);
  assert.equal(loginReturn(APP_ORIGIN+'/login'),null);
});
test('Deny creates no grant, returns access_denied, state and iss',async t=>{
  const f=await oauthFixture(t),r=await f.submit(await f.begin(),{decision:'deny'}),u=new URL(r.headers.get('Location'));assert.equal(u.searchParams.get('error'),'access_denied');assert.equal(u.searchParams.get('iss'),ISSUER);assert.equal(u.searchParams.get('state'),'test-state');assert.equal(f.rows('api_grants').length,0);assert.equal(f.rows('api_oauth_requests').length,0);
});
for(const [name,query,error] of [['missing PKCE',{code_challenge:''},'invalid_request'],['plain PKCE',{code_challenge_method:'plain'},'invalid_request'],['bad response',{response_type:'token'},'unsupported_response_type'],['resource substitution',{resource:ISSUER+'/v1'},'invalid_target']])test(name+' redirects only after validation, with iss',async t=>{
  const f=await oauthFixture(t),r=await f.begin(query);assert.equal(r.status,303);const u=new URL(r.headers.get('Location'));assert.equal(u.searchParams.get('error'),error);assert.equal(u.searchParams.get('iss'),ISSUER);assert.equal(f.rows('api_oauth_requests').length,0);
});
for(const [name,query] of [['unlisted client',{client_id:'https://evil.test/client.json'}],['lookalike client',{client_id:'https://chatgpt.com.evil.test/client.json'}],['userinfo client',{client_id:'https://chatgpt.com@evil.test/client.json'}],['suffix redirect',{redirect_uri:REDIRECT+'/evil'}],['lookalike redirect',{redirect_uri:'https://chatgpt.com.evil.test/connector_platform_oauth_redirect'}],['loopback',{redirect_uri:'http://127.0.0.1/callback'}]]){
  test(name+' is never fetched or redirected while open sign-in is closed',async t=>{
    const f=await oauthFixture(t);f.closeOpen();const r=await f.begin(query);assert.equal(r.status,400);assert.equal(r.headers.get('Location'),null);assert.equal(f.fetches(),0);
  });
  // oauth-open-1: a pinned callback still never serves another client, and a document must list the redirect.
  test(name+' is never redirected, and a pinned callback never fetches another client',async t=>{
    const f=await oauthFixture(t),r=await f.begin(query);assert.equal(r.status,400);assert.equal(r.headers.get('Location'),null);
    assert.equal(f.fetches(),query.redirect_uri?1:0);assert.equal(f.rows('api_oauth_requests').length,0);
  });
}
for(const [name,response] of [
  ['mismatched client',()=>new Response(JSON.stringify({client_id:CLIENT+'/wrong',client_name:'X',redirect_uris:[REDIRECT]}),{headers:{'Content-Type':'application/json'}})],
  ['non-JSON',()=>new Response('{}',{headers:{'Content-Type':'text/plain'}})],
  ['redirect',()=>new Response(null,{status:302,headers:{Location:'https://evil.test'}})],
  ['oversize',()=>new Response(' '.repeat(16385),{headers:{'Content-Type':'application/json'}})],
  ['missing redirect',()=>new Response(JSON.stringify({client_id:CLIENT,client_name:'X',redirect_uris:['https://chatgpt.com/other']}),{headers:{'Content-Type':'application/json'}})],
])test('CIMD refuses '+name,async t=>{const f=await oauthFixture(t,{fetcher:response}),r=await f.begin();assert.equal(r.status,400);assert.equal(r.headers.get('Location'),null);});
test('CIMD deadline covers fetch and slow body, even when fetcher ignores abort',async t=>{
  const f=await oauthFixture(t),slow=createClientResolver({fetcher:()=>new Promise(()=>{}),timeout_ms:10});await assert.rejects(()=>slow(f.db,CLIENT,REDIRECT),/invalid_client/);
  const body=createClientResolver({fetcher:async()=>new Response(new ReadableStream({pull(){return new Promise(()=>{});}}),{headers:{'Content-Type':'application/json'}}),timeout_ms:10});await assert.rejects(()=>body(f.db,CLIENT,REDIRECT),/invalid_client/);
});
test('CIMD cache hit and expiry; registry revocation overrides cached documents',async t=>{
  const f=await oauthFixture(t);await f.begin();await f.begin();assert.equal(f.fetches(),1);f.set(NOW+300000);await f.begin();assert.equal(f.fetches(),2);
  f.db.sqlite.exec("UPDATE api_oauth_origins SET enabled=0 WHERE origin='https://chatgpt.com'");assert.equal((await f.begin()).status,400);assert.equal(f.fetches(),2);
});
test('exact client registry entry works without broad path trust',async t=>{
  const f=await oauthFixture(t);f.db.sqlite.exec("UPDATE api_oauth_origins SET allow_paths=0 WHERE origin='https://chatgpt.com'");assert.equal((await f.begin()).status,400);assert.equal(f.fetches(),0);
  f.db.sqlite.prepare('INSERT INTO api_oauth_clients VALUES(?,?)').run(CLIENT,'https://chatgpt.com');assert.equal((await f.begin()).status,200);assert.equal((await f.begin({client_id:CLIENT+'/other'})).status,400);
});
test('consent can reduce rights, never enlarge them or the offered people',async t=>{
  const f=await oauthFixture(t),page=await f.begin({scope:'peakfade:read offline_access'});
  for(const options of [{bits:['can_write']},{people:['coach:'+crypto.randomUUID()]},{bits:[]}]){const r=await f.submit(page,options);assert.equal(r.status,303);assert.ok(new URL(r.headers.get('Location')).searchParams.has('error'));}
  assert.equal(f.rows('api_grants').length,0);assert.equal((await f.submit(page)).status,303);assert.equal(f.rows('api_oauth_connections')[0].ceiling_write,0);
});
test('codes and tokens are opaque hashes; no daily admission at authorize or exchange',async t=>{
  const f=await oauthFixture(t),c=await f.connect();assert.match(c.access_token,/^pfa_[a-f0-9]{64}$/);assert.match(c.refresh_token,/^pfr_[a-f0-9]{64}$/);assert.equal(c.expires_in,900);assert.equal(c.scope,'peakfade:read offline_access');assert.equal(c.resource,RESOURCE);
  const stored=JSON.stringify(['api_oauth_requests','api_oauth_codes','api_oauth_tokens','api_oauth_connections'].map(f.rows));for(const secret of [c.code,c.access_token,c.refresh_token,VERIFIER])assert.ok(!stored.includes(secret));
  assert.equal(f.rows('api_rate_accounts').length,0);assert.equal((await f.exchange(c.code)).body.error,'invalid_grant');
  const ok=await f.mcp(c.access_token);assert.equal(ok.status,200,ok.text);assert.equal(ok.body.jsonrpc,'2.0');assert.equal(ok.body.id,1);assert.equal(ok.body.result.tools.length,11);assert.equal(rpcUsage(ok.body).used,1);assert.match(ok.headers.get('RateLimit'),/"day"/);assert.equal(ok.headers.get('Access-Control-Allow-Origin'),null);
  assert.equal(rpcUsage((await f.mcp(c.access_token)).body).used,2);
});
for(const [name,extra] of [['wrong verifier',{code_verifier:'b'.repeat(43)}],['different client',{client_id:'https://claude.ai/client.json'}],['different redirect',{redirect_uri:REDIRECT+'/x'}],['different resource',{resource:ISSUER+'/v1'}]])test('code refuses '+name+' without consuming the valid code',async t=>{const f=await oauthFixture(t),c=await f.consent();assert.equal((await f.exchange(c.code,extra)).body.error,'invalid_grant');assert.equal((await f.exchange(c.code)).status,200);});
test('code expires at exactly 60 seconds and simultaneous exchange has one winner',async t=>{
  const f=await oauthFixture(t),a=await f.consent();f.set(NOW+60000);assert.equal((await f.exchange(a.code)).body.error,'invalid_grant');
  const b=await f.consent();const r=await Promise.all([f.exchange(b.code),f.exchange(b.code)]);assert.deepEqual(r.map(x=>x.status).sort(),[200,400]);assert.equal(f.rows('api_oauth_families').length,1);
});
test('refresh rotates; replay and a lost response revoke the entire family',async t=>{
  const f=await oauthFixture(t),c=await f.connect(),next=await f.refresh(c.refresh_token);assert.equal(next.status,200,next.text);assert.notEqual(next.body.refresh_token,c.refresh_token);assert.equal((await f.mcp(next.body.access_token)).status,200);
  assert.equal((await f.refresh(c.refresh_token)).body.error,'invalid_grant');assert.equal((await f.mcp(c.access_token)).status,401);assert.equal((await f.mcp(next.body.access_token)).status,401);assert.equal((await f.refresh(next.body.refresh_token)).body.error,'invalid_grant');
  assert.ok(f.rows('api_oauth_tokens').some(r=>r.consumed_at!==null));
});
test('concurrent refresh has one winner and replay invalidates even its returned tokens',async t=>{
  const f=await oauthFixture(t),c=await f.connect(),r=await Promise.all([f.refresh(c.refresh_token),f.refresh(c.refresh_token)]);assert.deepEqual(r.map(x=>x.status).sort(),[200,400]);assert.equal((await f.mcp(r.find(x=>x.status===200).body.access_token)).status,401);
});
test('90-day inactivity and 365-day family maximum are exact',async t=>{
  const f=await oauthFixture(t),c=await f.connect();f.set(NOW+IDLE_MS);assert.equal((await f.refresh(c.refresh_token)).body.error,'invalid_grant');
  f.set(NOW);let next=await f.connect();for(const day of [89,178,267,356]){f.set(NOW+day*DAY);const r=await f.refresh(next.refresh_token);assert.equal(r.status,200,r.text);next=r.body;}
  f.set(NOW+FAMILY_MS);assert.equal((await f.refresh(next.refresh_token)).body.error,'invalid_grant');
});
test('grant expiry caps access and refresh; refresh without offline_access still rotates and detects replay',async t=>{
  const f=await oauthFixture(t),c=await f.connect({extra:{expiry_date:'2026-11-16'}});f.set(Date.parse('2026-11-16T23:00Z'));assert.equal((await f.refresh(c.refresh_token)).body.error,'invalid_grant');assert.equal((await f.mcp(c.access_token)).status,401);
  f.set(NOW);const short=await f.connect({query:{scope:'peakfade:read'}});assert.match(short.refresh_token,/^pfr_[a-f0-9]{64}$/);assert.equal(short.scope,'peakfade:read');assert.equal(f.rows('api_oauth_connections').at(-1).offline_access,0);
  f.set(NOW+900000);assert.equal((await f.mcp(short.access_token)).status,401);const next=await f.refresh(short.refresh_token);assert.equal(next.status,200);assert.notEqual(next.body.refresh_token,short.refresh_token);assert.equal(next.body.scope,'peakfade:read');assert.equal((await f.mcp(next.body.access_token)).status,200);
  assert.equal((await f.refresh(short.refresh_token)).body.error,'invalid_grant');assert.equal((await f.mcp(next.body.access_token)).status,401);
});
test('access expiry, multiple/conflicting credentials, Origin and token passthrough',async t=>{
  const f=await oauthFixture(t),c=await f.connect(),k=await f.key();assert.equal((await f.call('/v1/contexts',c.access_token)).status,401);assert.equal((await f.mcp(k.key)).status,200);
  for(const headers of [{Authorization:'Bearer '+c.access_token+', Bearer '+c.access_token},{Cookie:'x=1'},{'X-API-Key':k.key}])assert.equal((await f.mcp(c.access_token,{headers})).status,401);
  assert.equal((await f.send('/mcp?access_token='+c.access_token)).status,400);assert.equal((await f.mcp(c.access_token,{headers:{Origin:'https://chatgpt.com'}})).status,403);assert.equal((await f.mcp(c.access_token,{headers:{Origin:ISSUER}})).status,200);
  for(const method of ['GET','DELETE'])assert.equal((await f.mcp(c.access_token,{method,body:undefined})).status,405);
  f.set(NOW+900000);const expired=await f.mcp(c.access_token);assert.equal(expired.status,401);assert.match(expired.headers.get('WWW-Authenticate'),/error="invalid_token"/);
});
test('token endpoint rejects JSON, duplicate fields, missing grant type and HTTP client authentication',async t=>{
  const f=await oauthFixture(t);for(const [body,headers,status] of [['{}',{'Content-Type':'application/json'},415],['grant_type=refresh_token&grant_type=x',{'Content-Type':'application/x-www-form-urlencoded'},400],['client_secret=x',{'Content-Type':'application/x-www-form-urlencoded'},400],['',{'Content-Type':'application/x-www-form-urlencoded',Authorization:'Basic abc'},401],['x'.repeat(16385),{'Content-Type':'application/x-www-form-urlencoded'},413]]){const r=await f.send('/oauth/token',{method:'POST',body,headers});assert.equal(r.status,status,r.text);assert.equal(r.headers.get('Cache-Control'),'no-store');}
});
test('live Settings rights, ceiling and CAS apply to existing access tokens',async t=>{
  const f=await oauthFixture(t),c=await f.connect(),g=f.rows('api_grants')[0];
  const save=body=>manageKeys({request:new Request(APP_ORIGIN+'/api/access-grants/'+g.id,{method:'PUT'}),db:f.db,uid:'owner',id:g.id,body,at:f.now()});
  await assert.rejects(()=>save({version:1,can_read:true,can_write:true,can_delete:false}),/Reconnect/);
  await save({version:1,can_read:false,can_write:false,can_delete:false});const denied=await f.mcp(c.access_token);assert.equal(denied.status,403);assert.equal(denied.body.error,'insufficient_scope');assert.match(denied.headers.get('WWW-Authenticate'),/peakfade:read peakfade:write peakfade:delete/);
  await assert.rejects(()=>save({version:1,can_read:true,can_write:false,can_delete:false}),/changed/);
  await save({version:2,can_read:true,can_write:false,can_delete:false});assert.equal((await f.mcp(c.access_token)).status,200);
  const auth=await lookupAccess(f.db,c.access_token,f.now()),r=await resolveMcpAuthority(f.db,auth,API_OPERATIONS.W2,'self',f.now());assert.equal(r.status,403);assert.deepEqual(r.scopes,['peakfade:write']);assert.equal(r.attribution,'via ChatGPT');
});
test('coach selection intersects current allow_api, current role and immutable link',async t=>{
  const f=await oauthFixture(t),link=f.link(),context='coach:'+link,c=await f.connect({uid:'coach',people:[context],bits:['can_read','can_write','can_delete']});
  const auth=await lookupAccess(f.db,c.access_token,f.now());assert.equal((await resolveMcpAuthority(f.db,auth,API_OPERATIONS.R1,context,f.now())).status,200);
  assert.equal((await resolveMcpAuthority(f.db,auth,API_OPERATIONS.W7,context,f.now())).status,403);
  assert.equal((await resolveMcpAuthority(f.db,auth,{...API_OPERATIONS.W1,coach:'planning'},context,f.now())).status,200);
  f.db.sqlite.prepare('UPDATE coach_links SET can_plan=0,version=version+1 WHERE id=?').run(link);assert.equal((await resolveMcpAuthority(f.db,auth,{...API_OPERATIONS.W1,coach:'planning'},context,f.now())).status,403);
  assert.equal(rpcUsage((await f.mcp(c.access_token)).body).used,1);assert.equal(f.rows('api_rate_accounts')[0].actor_id,'coach');
  f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0 WHERE link_id=?').run(link);assert.equal((await f.mcp(c.access_token)).status,403);
  f.db.sqlite.prepare('DELETE FROM coach_links WHERE id=?').run(link);const replacement='coach:'+f.link();assert.equal((await resolveMcpAuthority(f.db,auth,API_OPERATIONS.R1,replacement,f.now())).status,404);
  assert.equal((await resolveMcpAuthority(f.db,auth,API_OPERATIONS.R1,'self',f.now())).status,404);
});
test('new relationships after the consent screen cannot be selected',async t=>{
  const f=await oauthFixture(t),page=await f.begin({},'coach'),link=f.link(),r=await f.submit(page,{uid:'coach',people:['coach:'+link]});assert.equal(new URL(r.headers.get('Location')).searchParams.get('error'),'invalid_request');assert.equal(f.rows('api_grants').length,0);
});
test('removal and RFC 7009 revoke capabilities while preserving unrelated grants',async t=>{
  const f=await oauthFixture(t),a=await f.connect(),b=await f.connect({uid:'other'}),g=f.rows('api_grants').find(x=>x.actor_id==='owner');
  const before=await f.mcp(a.access_token);assert.equal(before.status,200);
  await manageKeys({request:new Request(APP_ORIGIN+'/api/access-grants/'+g.id,{method:'DELETE'}),db:f.db,uid:'owner',id:g.id,body:{version:1},at:f.now()});
  assert.equal((await f.mcp(a.access_token)).status,401);assert.equal((await f.mcp(b.access_token)).status,200);assert.equal(rpcUsage(before.body).used,1);
  const revoke=token=>f.send('/oauth/revoke',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token,client_id:CLIENT})});
  assert.equal((await revoke(b.access_token)).status,200);assert.equal((await revoke('unknown')).status,200);assert.equal((await f.refresh(b.refresh_token)).body.error,'invalid_grant');
});
test('recovery revocation removes outstanding consent and issued capabilities',async t=>{
  const f=await oauthFixture(t),c=await f.connect(),page=await f.begin();await f.db.batch(revokeAccountKeys(f.db,'owner',f.now()));assert.equal((await f.mcp(c.access_token)).status,401);assert.equal((await f.submit(page)).status,403);assert.equal(f.rows('api_oauth_codes').length,0);assert.equal(f.rows('api_oauth_tokens').length,0);
});
test('Delete all entries preserves connections; account deletion removes every owned OAuth row',async t=>{
  const f=await oauthFixture(t),a=await f.connect(),b=await f.connect({uid:'other'});await f.begin();await f.begin({},'other');
  const kept=JSON.stringify(Object.keys(OAUTH_TABLE_POLICIES).map(f.rows));await f.db.batch(apiAccountDeletion(f.db,'owner',false).map(o=>o.statement));assert.equal(JSON.stringify(Object.keys(OAUTH_TABLE_POLICIES).map(f.rows)),kept);
  await f.db.batch(apiAccountDeletion(f.db,'owner',true).map(o=>o.statement));assert.equal((await f.mcp(a.access_token)).status,401);assert.equal((await f.mcp(b.access_token)).status,200);
  for(const table of Object.keys(OAUTH_TABLE_POLICIES)){const rows=f.rows(table);assert.ok(rows.length>0,table);assert.ok(rows.every(r=>r.user_id!=='owner'),table);}assert.deepEqual(f.db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('owner export lists connection label, host, rights, people and dates without secrets',async t=>{
  const f=await oauthFixture(t),c=await f.connect(),k=await f.key(),out=apiExport(await f.db.batch(apiExportStatements(f.db,'owner')));assert.equal(out.keys.length,1);assert.equal(out.connections.length,1);assert.equal(out.connections[0].name,'ChatGPT');assert.equal(out.connections[0].client_host,'chatgpt.com');assert.equal(out.connections[0].people[0].name,'Your data');assert.ok(out.connections[0].created_at);
  const json=JSON.stringify(out);assert.doesNotMatch(json,/token_hash|csrf_hash|session_hash|code_hash|challenge/);for(const s of [c.access_token,c.refresh_token,c.code,k.key])assert.ok(!json.includes(s));
});
test('migration 0026 preserves populated parent/child rows and old key code works',async t=>{
  const db=database({apiOAuth:false});t.after(()=>db.close());db.sqlite.exec("INSERT INTO users(user_id,email) VALUES('owner','owner@example.test'); INSERT INTO settings(user_id) VALUES('owner');");
  const k=await manageKeys({request:new Request(APP_ORIGIN+'/api/access-grants',{method:'POST'}),db,uid:'owner',at:NOW,body:{name:'Existing',can_read:true,can_write:false,can_delete:false,people:['self']}});
  db.sqlite.prepare("INSERT INTO metric_sources(user_id,id,kind,label,grant_id,created_at) SELECT actor_id,'retained-source','api_key',name,id,created_at FROM api_grants").run();
  const tables=['api_grants','api_grant_subjects','api_key_secrets','metric_sources'],snapshot=()=>JSON.stringify(tables.map(table=>db.sqlite.prepare('SELECT * FROM '+table).all()));
  const before=snapshot();db.sqlite.exec(readFileSync(new URL('../migrations/0026_api_oauth.sql',import.meta.url),'utf8'));
  assert.equal(snapshot(),before);assert.ok(await lookupKey(db,k.key,NOW));assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('injected off switch gives 404 on every new endpoint without DB or fetch',async()=>{
  let touched=0;const app=createApp({apiEnabled:false,oauthFetch:async()=>{touched++;throw Error('Unexpected network');}});for(const path of OAUTH_PATHS){const r=await app.fetch(new Request((path==='/connect/authorize'?APP_ORIGIN:ISSUER)+path),{});assert.equal(r.status,404,path);}assert.equal(touched,0);
});
test('ingress is bounded and cannot spend an account allowance',async t=>{
  const f=await oauthFixture(t);for(let i=0;i<60;i++)assert.equal((await f.send('/.well-known/oauth-protected-resource')).status,200);
  const r=await f.send('/.well-known/oauth-protected-resource');assert.equal(r.status,429);assert.equal(f.rows('api_rate_accounts').length,0);assert.equal(f.rows('api_oauth_ingress').length,2);
  f.set(NOW+60000);assert.equal((await f.send('/.well-known/oauth-protected-resource')).status,200);
});
for(let mask=1;mask<8;mask++)test('OAuth keeps rights independent for mask '+mask,async t=>{
  const f=await oauthFixture(t),bits=['can_read','can_write','can_delete'].filter((_,i)=>mask&(1<<i)),c=await f.connect({bits});
  assert.equal(c.scope,[...SCOPES.filter((_,i)=>mask&(1<<i)),'offline_access'].join(' '));assert.equal((await f.mcp(c.access_token)).status,200);
  const credential=await lookupAccess(f.db,c.access_token,NOW);
  for(const [i,op] of [API_OPERATIONS.R1,API_OPERATIONS.W2,API_OPERATIONS.D1].entries())assert.equal((await resolveMcpAuthority(f.db,credential,op,'self',NOW)).status,mask&(1<<i)?200:403);
});
test('CIMD respects no-store, no-cache, age and cache lifetime cap',async t=>{
  for(const [cache,age,advance,expected] of [['no-store',0,0,2],['no-cache',0,0,2],['max-age=60',60,0,2],['max-age=99999',0,299999,1],['max-age=99999',0,300000,2]]){
    let calls=0;const f=await oauthFixture(t,{fetcher:async()=>{calls++;return new Response(JSON.stringify({client_id:CLIENT,client_name:'X',redirect_uris:[REDIRECT]}),{headers:{'Content-Type':'application/json','Cache-Control':cache,Age:String(age)}});}});
    assert.equal((await f.begin()).status,200);f.set(NOW+advance);assert.equal((await f.begin()).status,200);assert.equal(calls,expected);
  }
});
test('document redirect cannot add an unpinned verified destination; closed it adds none',async t=>{
  let calls=0;const other='https://chatgpt.com/unreviewed',f=await oauthFixture(t,{fetcher:async()=>{calls++;return new Response(JSON.stringify({client_id:CLIENT,client_name:'X',redirect_uris:[REDIRECT,other]}),{headers:{'Content-Type':'application/json'}});}});
  assert.equal((await f.begin()).status,200);const page=await f.begin({redirect_uri:other});assert.equal(page.status,200);assert.doesNotMatch(page.text,/ChatGPT/);assert.match(page.text,/<h2>chatgpt\.com <span class="pill">Unverified<\/span><\/h2>/);
  f.closeOpen();const r=await f.begin({redirect_uri:other});assert.equal(r.status,400);assert.equal(r.headers.get('Location'),null);assert.equal(calls,1);
});
test('Worker dispatch uses primary OAuth sessions and rejects every wrong host',async t=>{
  const f=await oauthFixture(t),sessions=[],c=await f.connect();f.db.withSession=value=>{sessions.push(value);return f.db;};
  const app=createApp({oauthEnabled:true,now:f.now,oauthFetch:async id=>new Response(JSON.stringify({client_id:id,client_name:'X',redirect_uris:[REDIRECT]}),{headers:{'Content-Type':'application/json'}})});
  const headers={'CF-Connecting-IP':'192.0.2.1'};
  assert.equal((await app.fetch(new Request(ISSUER+'/mcp',{method:'POST',headers:{...headers,'Content-Type':'application/json',Authorization:'Bearer '+c.access_token},body:'{"jsonrpc":"2.0","id":1,"method":"tools/list"}'}),f.env)).status,200);
  const consent=await app.fetch(new Request(APP_ORIGIN+'/connect/authorize?'+await f.params(),{headers:{...headers,Cookie:sessionCookie(f.sessions.owner)}}),f.env);assert.equal(consent.status,200);
  for(const path of OAUTH_PATHS){const wrong=(path==='/connect/authorize'?ISSUER:APP_ORIGIN)+path;assert.equal((await app.fetch(new Request(wrong,{headers}),f.env)).status,404);}
  assert.ok(sessions.length>=2);assert.ok(sessions.every(s=>s==='first-primary'));
});
const oauthForm=(f,path,body)=>f.send(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});
test('Round 2: authorization ignores client extras without trusting hints as identity',async t=>{
  const f=await oauthFixture(t),p=await f.params({prompt:'consent',login_hint:'other@example.test',id_token_hint:'UNTRUSTED_IDENTITY',actor_id:'other'});p.append('prompt','login');
  const page=await f.send('/connect/authorize?'+p,{uid:'owner',origin:APP_ORIGIN});assert.equal(page.status,200);assert.match(page.text,/Signed in as owner@example.test/);assert.doesNotMatch(page.text,/UNTRUSTED_IDENTITY|other@example.test/);
  assert.equal(f.rows('api_oauth_requests')[0].user_id,'owner');const r=await f.submit(page);assert.equal(r.status,303);assert.equal(f.rows('api_grants')[0].actor_id,'owner');
});
test('Round 2: token and revoke ignore unused extras and code-exchange scope',async t=>{
  const f=await oauthFixture(t),c=await f.consent(),p=new URLSearchParams({grant_type:'authorization_code',code:c.code,client_id:CLIENT,redirect_uri:REDIRECT,code_verifier:VERIFIER,resource:RESOURCE,scope:'peakfade:delete unknown',prompt:'login',client_secret:'not-authentication',refresh_token:'unused'});p.append('prompt','consent');
  const r=await oauthForm(f,'/oauth/token',p);assert.equal(r.status,200,r.text);assert.equal(r.body.scope,'peakfade:read offline_access');
  const next=await f.refresh(r.body.refresh_token,{extension:'ignored',code:'unused',code_verifier:'unused',redirect_uri:'unused'});assert.equal(next.status,200);assert.equal(next.body.scope,r.body.scope);
  const revoke=new URLSearchParams({client_id:CLIENT,token:next.body.refresh_token,extra:'ignored'});revoke.append('extra','also ignored');assert.equal((await oauthForm(f,'/oauth/revoke',revoke)).status,200);assert.equal((await f.mcp(next.body.access_token)).status,401);
});
test('Round 2: every recognized authorize, token and revoke parameter still rejects duplicates',async t=>{
  const f=await oauthFixture(t),query=await f.params();
  for(const key of query.keys()){const p=new URLSearchParams(query);p.append(key,p.get(key));const r=await f.send('/connect/authorize?'+p,{uid:'owner',origin:APP_ORIGIN});assert.equal(r.status,400,key);assert.equal(r.headers.get('Location'),null);}
  assert.equal(f.rows('api_oauth_requests').length,0);const c=await f.consent(),base=new URLSearchParams({grant_type:'authorization_code',code:c.code,code_verifier:VERIFIER,client_id:CLIENT,redirect_uri:REDIRECT,resource:RESOURCE,refresh_token:'unused',scope:'peakfade:read'});
  for(const key of base.keys()){const p=new URLSearchParams(base);p.append(key,p.get(key));const r=await oauthForm(f,'/oauth/token',p);assert.equal(r.status,400,key);assert.equal(r.body.error,'invalid_request',key);}
  assert.equal(f.rows('api_oauth_families').length,0);const issued=await f.exchange(c.code);assert.equal(issued.status,200);
  const revoke=new URLSearchParams({token:issued.body.refresh_token,client_id:CLIENT,token_type_hint:'refresh_token'});
  for(const key of revoke.keys()){const p=new URLSearchParams(revoke);p.append(key,p.get(key));assert.equal((await oauthForm(f,'/oauth/revoke',p)).body.error,'invalid_request',key);}
  assert.equal((await f.mcp(issued.body.access_token)).status,200);assert.equal((await oauthForm(f,'/oauth/revoke',revoke)).status,200);
});
test('Round 2: consent POST remains strict for extras and duplicate recognized controls',async t=>{
  const f=await oauthFixture(t),page=await f.begin();assert.equal((await f.submit(page,{extra:{prompt:'consent'}})).status,400);
  const p=new URLSearchParams({request_id:/name="request_id" value="([^"]+)"/.exec(page.text)[1],csrf:/name="csrf" value="([^"]+)"/.exec(page.text)[1],decision:'allow',people:'self',can_read:'1'});p.append('can_read','1');
  const r=await f.send('/connect/authorize',{method:'POST',origin:APP_ORIGIN,uid:'owner',headers:{Origin:APP_ORIGIN,'Content-Type':'application/x-www-form-urlencoded'},body:p});assert.equal(r.status,400);assert.equal(f.rows('api_grants').length,0);assert.equal((await f.submit(page)).status,303);
});
test('Round 2: unknown scope values are dropped without expanding surviving Peakfade rights',async t=>{
  const f=await oauthFixture(t),page=await f.begin({scope:'openid profile peakfade:write offline_access peakfade:write'});assert.equal(page.status,200);assert.equal(f.rows('api_oauth_requests')[0].scopes,'peakfade:write offline_access');
  assert.match(page.text,/name="can_read" value="1" disabled/);assert.doesNotMatch(page.text,/name="can_write" value="1" checked/);
  const denied=await f.submit(page);assert.equal(new URL(denied.headers.get('Location')).searchParams.get('error'),'invalid_scope');
  const ok=await f.submit(page,{bits:['can_write']}),token=await f.exchange(new URL(ok.headers.get('Location')).searchParams.get('code'));assert.equal(token.body.scope,'peakfade:write offline_access');
  const auth=await lookupAccess(f.db,token.body.access_token,NOW);assert.equal((await resolveMcpAuthority(f.db,auth,API_OPERATIONS.R1,'self',NOW)).status,403);assert.equal((await resolveMcpAuthority(f.db,auth,API_OPERATIONS.W2,'self',NOW)).status,200);
});
test('Round 2: absent, empty or unknown-only scope offers all rights with unchanged defaults',async t=>{
  const f=await oauthFixture(t);
  for(const scope of [null,'','openid profile peakfade:admin','offline_access openid']){
    const p=await f.params();if(scope===null)p.delete('scope');else p.set('scope',scope);const page=await f.send('/connect/authorize?'+p,{uid:'owner',origin:APP_ORIGIN});assert.equal(page.status,200);
    assert.match(page.text,/name="can_read" value="1" checked/);for(const right of ['write','delete']){assert.match(page.text,new RegExp('name="can_'+right+'" value="1">'));assert.doesNotMatch(page.text,new RegExp('name="can_'+right+'" value="1" checked'));}
    const offline=scope?.includes('offline_access')??false;assert.equal(f.rows('api_oauth_requests')[0].scopes,[...SCOPES,...(offline?['offline_access']:[])].join(' '));
    const allowed=await f.submit(page),token=await f.exchange(new URL(allowed.headers.get('Location')).searchParams.get('code'));assert.equal(token.body.scope,'peakfade:read'+(offline?' offline_access':''));assert.ok(token.body.refresh_token);
  }
});
test('Round 2: refresh scope accepts subsets and reordered sets, rejects supersets without consuming',async t=>{
  const f=await oauthFixture(t),c=await f.connect({bits:['can_read','can_write']}),expected='peakfade:read peakfade:write offline_access';let current=c.refresh_token;
  for(const scope of ['peakfade:delete','peakfade:read offline_access peakfade:write unknown']){const r=await f.refresh(current,{scope});assert.equal(r.body.error,'invalid_scope');}
  for(const scope of ['peakfade:write','offline_access peakfade:write peakfade:read','peakfade:read peakfade:read','']){const r=await f.refresh(current,{scope});assert.equal(r.status,200,r.text);assert.equal(r.body.scope,expected);assert.notEqual(r.body.refresh_token,current);current=r.body.refresh_token;}
  f.db.sqlite.exec('UPDATE api_grants SET can_write=0,version=version+1');const next=await f.refresh(current,{scope:'peakfade:write'});assert.equal(next.status,200);assert.equal(next.body.scope,expected);
  const auth=await lookupAccess(f.db,next.body.access_token,NOW);assert.equal((await resolveMcpAuthority(f.db,auth,API_OPERATIONS.W2,'self',NOW)).status,403);
});
test('Round 2: absent resource defaults to MCP at every step and a present different resource fails',async t=>{
  const f=await oauthFixture(t),p=await f.params();p.delete('resource');const page=await f.send('/connect/authorize?'+p,{uid:'owner',origin:APP_ORIGIN});assert.equal(page.status,200);assert.equal(f.rows('api_oauth_requests')[0].resource,RESOURCE);
  const allowed=await f.submit(page),code=new URL(allowed.headers.get('Location')).searchParams.get('code'),form=new URLSearchParams({grant_type:'authorization_code',code,client_id:CLIENT,redirect_uri:REDIRECT,code_verifier:VERIFIER});
  assert.equal((await f.exchange(code,{resource:''})).body.error,'invalid_grant');const first=await oauthForm(f,'/oauth/token',form);assert.equal(first.status,200);assert.equal(first.body.resource,RESOURCE);
  for(const resource of ['',ISSUER+'/other'])assert.equal((await f.refresh(first.body.refresh_token,{resource})).body.error,'invalid_grant');
  const next=await oauthForm(f,'/oauth/token',new URLSearchParams({grant_type:'refresh_token',refresh_token:first.body.refresh_token,client_id:CLIENT}));assert.equal(next.status,200);assert.equal(next.body.resource,RESOURCE);assert.ok(f.rows('api_oauth_tokens').every(row=>row.resource===RESOURCE));assert.equal((await f.mcp(next.body.access_token)).status,200);
  const bad=await f.begin({resource:''});assert.equal(new URL(bad.headers.get('Location')).searchParams.get('error'),'invalid_target');
});
test('Round 2: ignored extras do not bypass URL, value, body or content-type bounds',async t=>{
  const f=await oauthFixture(t);assert.equal((await f.begin({prompt:'x'.repeat(8192)})).status,413);assert.equal((await f.begin({state:'x'.repeat(1025)})).status,400);
  for(const path of ['/oauth/token','/oauth/revoke']){assert.equal((await oauthForm(f,path,new URLSearchParams({extra:'x'.repeat(16385)}))).status,413);assert.equal((await f.send(path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,415);}
  const c=await f.consent();assert.equal((await f.exchange(c.code,{code_verifier:'a'.repeat(129),extra:'ignored'})).body.error,'invalid_grant');assert.equal((await f.exchange(c.code,{extra:'ignored'})).status,200);
});
