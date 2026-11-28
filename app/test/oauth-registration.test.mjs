import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registrationFixture,callback,PLATFORMS } from './oauth-registration-fixtures.mjs';
import { NOW,CLIENT,REDIRECT } from './oauth-fixtures.mjs';
import { REGISTRATION_LIMITS,cleanupRegistrations } from '../server/oauth-registration.js';
import { DAY,ISSUER } from '../server/oauth-common.js';
import { hash } from '../server/own-login.js';
import { database } from './d1.mjs';
import { historyQuery,historyProjection } from '../server/change-history.js';
import { intent } from './mcp-fixtures.mjs';
import { deleteData } from '../server/delete-data.js';
import { undoEmailApi } from '../server/account-email.js';
import { runInactiveAccounts,RETENTION_RUN_BUDGET } from '../server/inactive-accounts.js';
import { subrequestBudget } from '../server/reminders.js';

test('0027 keeps old parents, children, seeds and foreign keys; new platforms start without pins',async t=>{
  const db=database({apiOAuth:false});t.after(()=>db.close());db.sqlite.exec(readFileSync(new URL('../migrations/0026_api_oauth.sql',import.meta.url),'utf8'));
  db.sqlite.exec("INSERT INTO users(user_id,email) VALUES('one','one@example.test'); INSERT INTO settings(user_id) VALUES('one'); INSERT INTO api_grants(id,actor_id,name,created_at) VALUES('grant','one','Existing',1); INSERT INTO api_grant_subjects(grant_id,context) VALUES('grant','self'); INSERT INTO api_oauth_connections VALUES('grant','https://chatgpt.com/oauth/client.json','chatgpt.com','https://chatgpt.com/connector_platform_oauth_redirect',1,0,0,1); INSERT INTO api_oauth_people(grant_id,context) VALUES('grant','self'); INSERT INTO api_oauth_families VALUES('family','grant',1,200,100,NULL); INSERT INTO api_oauth_tokens VALUES('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','family','access','https://api.peakfade.com/mcp',100,NULL,NULL);");
  const tables=db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
  const before=Object.fromEntries(tables.map(table=>[table,db.sqlite.prepare('SELECT * FROM '+table+(table==='api_oauth_origins'?' ORDER BY origin':'')).all()]));
  db.sqlite.exec(readFileSync(new URL('../migrations/0027_oauth_registration.sql',import.meta.url),'utf8'));
  for(const table of tables){const rows=table==='api_oauth_origins'?db.sqlite.prepare('SELECT origin,label,allow_paths,enabled FROM '+table+" WHERE origin IN ('https://claude.ai','https://chatgpt.com')").all():db.sqlite.prepare('SELECT * FROM '+table).all();assert.deepEqual(rows,before[table],table);}
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
  const rows=db.sqlite.prepare("SELECT label,enabled,allow_cimd,allow_dcr FROM api_oauth_origins WHERE allow_dcr=1 ORDER BY label").all();
  assert.deepEqual(rows.map(r=>[r.label,r.enabled,r.allow_cimd]),[['Gemini',0,0],['Grok',1,1],['Mistral',1,0]]);
  assert.equal(db.sqlite.prepare('SELECT count(*) n FROM api_oauth_redirects').get().n,2);
  assert.throws(()=>db.sqlite.exec("INSERT INTO api_oauth_registrations VALUES('invalid','https://mistral.ai','client_secret_basic',NULL,'[]',1,2)"),/CHECK/);
});

test('pinned registration defaults to basic, hashes a show-once secret and ignores unknown metadata',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');const r=await f.register({client_id:'attacker-chosen',logo_uri:'https://evil.test/logo',unknown:{nested:true}});
  assert.equal(r.status,201,r.text);assert.match(r.body.client_id,/^pfd_[a-f0-9]{64}$/);assert.equal(r.body.token_endpoint_auth_method,'client_secret_basic');
  assert.equal(r.body.client_name,'Mistral');assert.equal(r.body.client_secret.length,64);assert.equal(r.body.client_secret_expires_at,0);
  const row=f.rows('api_oauth_registrations')[0];assert.equal(row.secret_hash,await hash(r.body.client_secret));assert.ok(!JSON.stringify(row).includes(r.body.client_secret));
  assert.equal(row.expires_at,NOW+DAY);assert.equal(r.body.logo_uri,undefined);assert.equal(r.body.registration_access_token,undefined);
  assert.equal(r.headers.get('Cache-Control'),'no-store');assert.equal(r.headers.get('Access-Control-Allow-Origin'),null);
  assert.equal(f.rows('api_rate_accounts').length,0);assert.equal(f.rows('api_usage_daily').length,0);
});
test('registration reports the effective E1 grant profile, including refresh for every connection',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');const r=await f.register({grant_types:['authorization_code']});assert.equal(r.status,201);assert.deepEqual(r.body.grant_types,['authorization_code','refresh_token']);
  const c=await f.dcrConnect(r.body,{query:{scope:'peakfade:read'}});assert.ok(c.refresh_token);assert.equal((await f.dcrRefresh(r.body,c.refresh_token)).status,200);
});
for(const redirect of [callback('Mistral')+'/suffix','https://mistral.example.test.evil.test/oauth/callback','https://mistral-example.test/oauth/callback','http://mistral.example.test/oauth/callback','http://127.0.0.1/callback','https://localhost/callback',callback('Mistral')+'#fragment',callback('Mistral')+'*'])test('with open registration closed, an unreviewed redirect refuses and logs exactly once: '+redirect,async t=>{
  const f=await registrationFixture(t);f.closeOpen();f.pin('Mistral');const r=await f.register({redirect_uris:[redirect]});assert.equal(r.status,400);assert.equal(r.body.error,'invalid_redirect_uri');assert.equal(f.rows('api_oauth_registrations').length,0);assert.equal(f.rows('api_oauth_refused').length,1);
  assert.equal((await f.register()).status,201);assert.equal(f.rows('api_oauth_refused').length,1);
});
test('all redirects must belong to one enabled platform and its exact requested subset',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');f.pin('Mistral',callback('Mistral')+'/second');f.pin('Grok');f.pin('Gemini');
  for(const redirects of [[callback('Mistral'),callback('Grok')],[callback('Mistral'),callback('Mistral')+'/unreviewed']])assert.equal((await f.register({redirect_uris:redirects})).body.error,'invalid_redirect_uri');
  assert.equal((await f.register({redirect_uris:[callback('Gemini')]})).body.error,'invalid_client_metadata');assert.equal(f.rows('api_oauth_refused').length,2);
  const r=(await f.register({token_endpoint_auth_method:'none'})).body;
  for(const redirect of [callback('Grok'),callback('Mistral')+'/second']){const page=await f.begin({client_id:r.client_id,redirect_uri:redirect});assert.equal(page.status,400);assert.equal(page.headers.get('Location'),null);}
  assert.equal((await f.begin({client_id:r.client_id,redirect_uri:callback('Mistral')})).status,200);
});
for(const method of ['none','client_secret_basic','client_secret_post'])test(method+' completes consent, PKCE, refresh, MCP and revocation with wrong credentials refused',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');const registration=await f.register({token_endpoint_auth_method:method});assert.equal(registration.status,201);const r=registration.body;
  const query={client_id:r.client_id,redirect_uri:r.redirect_uris[0]};
  const bad=await f.begin({...query,code_challenge_method:'plain'});assert.match(bad.headers.get('Location'),/error=invalid_request/);
  const c=await f.consent({query});assert.match(c.page.text,/<h2>Mistral<\/h2>/);assert.match(c.page.text,/mistral.example.test/);assert.doesNotMatch(c.page.text,/Self asserted impostor/);
  assert.equal(f.rows('api_oauth_registrations')[0].expires_at,null);
  assert.equal((await f.dcrExchange(r,c.code,{code_verifier:'b'.repeat(43)})).body.error,'invalid_grant');
  if(method!=='none'){
    assert.equal((await f.dcrExchange({...r,client_secret:'wrong'},c.code)).body.error,'invalid_client');
    assert.equal((await f.dcrExchange({...r,token_endpoint_auth_method:'none'},c.code)).body.error,'invalid_client');
    assert.equal((await f.dcrExchange({...r,token_endpoint_auth_method:method==='client_secret_post'?'client_secret_basic':'client_secret_post'},c.code)).body.error,'invalid_client');
  }
  const token=await f.dcrExchange(r,c.code);assert.equal(token.status,200,token.text);assert.equal((await f.mcp(token.body.access_token)).status,200);
  const refreshed=await f.dcrRefresh(r,token.body.refresh_token);assert.equal(refreshed.status,200,refreshed.text);
  const revoked=await f.send('/oauth/revoke',f.auth(r,{token:refreshed.body.access_token}));assert.equal(revoked.status,200);assert.equal((await f.mcp(refreshed.body.access_token)).status,401);
  assert.equal(f.fetches(),0);
});
test('Basic rejects conflicting identifiers, duplicate secrets, malformed credentials and public-client secrets',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');const r=(await f.register()).body,c=await f.consent({query:{client_id:r.client_id,redirect_uri:r.redirect_uris[0]}});
  const opts=f.auth(r,{grant_type:'authorization_code',code:c.code,redirect_uri:r.redirect_uris[0],code_verifier:'a'.repeat(43)});
  opts.body.set('client_id','other');assert.equal((await f.send('/oauth/token',opts)).body.error,'invalid_client');opts.body.delete('client_id');opts.body.set('client_secret',r.client_secret);
  assert.equal((await f.send('/oauth/token',opts)).body.error,'invalid_client');opts.body.append('client_secret',r.client_secret);assert.equal((await f.send('/oauth/token',opts)).body.error,'invalid_request');
  opts.body.delete('client_secret');opts.headers.Authorization='Basic !!!';assert.equal((await f.send('/oauth/token',opts)).body.error,'invalid_client');
  opts.headers.Authorization=f.auth(r).headers.Authorization.replace('Basic ','basic ');assert.equal((await f.send('/oauth/token',opts)).status,200);
  const pub=(await f.register({token_endpoint_auth_method:'none'})).body,pc=await f.consent({query:{client_id:pub.client_id,redirect_uri:pub.redirect_uris[0]}});
  assert.equal((await f.dcrExchange({...pub,token_endpoint_auth_method:'client_secret_post',client_secret:'x'},pc.code)).body.error,'invalid_client');assert.equal((await f.dcrExchange(pub,pc.code)).status,200);
});
test('bounded JSON, strict media and invalid metadata never log a body or create a client',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');
  // oauth-open-1: null, client_name and software_id values no longer refuse (test/oauth-open.test.mjs).
  for(const metadata of [{token_endpoint_auth_method:'private_key_jwt'},{grant_types:['client_credentials']},{response_types:['token']}])assert.equal((await f.register(metadata)).body.error,'invalid_client_metadata');
  assert.equal((await f.register({}, {body:'{broken'})).body.error,'invalid_client_metadata');
  assert.equal((await f.register({}, {headers:{'Content-Type':'text/plain'}})).status,415);
  assert.equal((await f.register({}, {body:' '.repeat(REGISTRATION_LIMITS.bytes+1)})).status,413);
  assert.equal((await f.register({}, {headers:{'Content-Type':'application/json','Content-Length':String(REGISTRATION_LIMITS.bytes+1)}})).status,413);
  assert.equal((await f.register({}, {headers:{'Content-Type':'application/json',Origin:'https://evil.test'}})).status,403);
  assert.equal((await f.register({}, {method:'OPTIONS',body:undefined})).status,405);
  assert.equal(f.rows('api_oauth_refused').length,0);assert.equal(f.rows('api_oauth_registrations').length,0);
});
test('operator SQL pins a redirect and enables Gemini only by explicit configuration',async t=>{
  const f=await registrationFixture(t),doc=readFileSync(new URL('../DEPLOY.md',import.meta.url),'utf8');f.closeOpen();
  assert.equal((await f.register()).body.error,'invalid_redirect_uri');
  const sql=/<!-- e3-pin-sql -->\s*```sql\n([\s\S]*?)```/.exec(doc)?.[1];assert.ok(sql);
  f.db.sqlite.prepare(sql).run({platform_origin:PLATFORMS.Mistral,verified_redirect_uri:callback('Mistral')});assert.equal((await f.register()).status,201);
  f.pin('Gemini');assert.equal((await f.register({redirect_uris:[callback('Gemini')]})).body.error,'invalid_client_metadata');
  const enable=/<!-- e3-enable-sql -->\s*```sql\n([\s\S]*?)```/.exec(doc)?.[1];assert.ok(enable);f.db.sqlite.prepare(enable).run({platform_origin:PLATFORMS.Gemini});
  assert.equal((await f.register({redirect_uris:[callback('Gemini')]})).status,201);
});
test('pending and total platform caps are atomic, bounded and independent of another platform',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');f.pin('Grok');
  const insert=f.db.sqlite.prepare("INSERT INTO api_oauth_registrations VALUES(?,?,'none',NULL,?,?,?)");
  for(let i=0;i<128;i++)insert.run('pfd_'+i.toString(16).padStart(64,'0'),PLATFORMS.Mistral,JSON.stringify([callback('Mistral')]),NOW,NOW+DAY);
  assert.equal((await f.register()).status,503);assert.equal((await f.register({redirect_uris:[callback('Grok')]})).status,201);
  f.db.sqlite.exec('UPDATE api_oauth_registrations SET expires_at=NULL');for(let i=128;i<256;i++)insert.run('pfd_'+i.toString(16).padStart(64,'0'),PLATFORMS.Mistral,JSON.stringify([callback('Mistral')]),NOW,null);
  assert.equal((await f.register()).status,503);f.db.sqlite.prepare('DELETE FROM api_oauth_registrations WHERE client_id=?').run('pfd_'+'0'.repeat(64));assert.equal((await f.register()).status,201);
});
test('ingress blocks the 61st registration without logging it or spending personal allowance',async t=>{
  const f=await registrationFixture(t);f.closeOpen();for(let i=0;i<60;i++)assert.equal((await f.register()).status,400);
  const r=await f.register();assert.equal(r.status,429);assert.equal(r.headers.get('Retry-After'),'60');assert.equal(f.rows('api_oauth_refused').length,60);assert.equal(f.rows('api_usage_daily').length,0);
  f.set(NOW+60000);f.pin('Mistral');assert.equal((await f.register()).status,201);
});
test('pending expiry prevents consent and cleanup removes at most 32 registrations',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');const r=(await f.register()).body,page=await f.begin({client_id:r.client_id,redirect_uri:r.redirect_uris[0]});
  f.db.sqlite.prepare('UPDATE api_oauth_registrations SET expires_at=?').run(NOW+1);f.set(NOW+1);
  assert.equal((await f.begin({client_id:r.client_id,redirect_uri:r.redirect_uris[0]})).status,400);assert.equal((await f.submit(page)).status,400);assert.equal(f.rows('api_grants').length,0);
  const insert=f.db.sqlite.prepare("INSERT INTO api_oauth_registrations VALUES(?,?,'none',NULL,?,?,?)");for(let i=0;i<50;i++)insert.run('pfd_'+i.toString(16).padStart(64,'0'),PLATFORMS.Mistral,JSON.stringify([callback('Mistral')]),NOW,NOW);
  await cleanupRegistrations(f.db,NOW+1);assert.equal(f.rows('api_oauth_registrations').length,19);
  assert.equal((await f.register()).status,201);assert.equal(f.rows('api_oauth_registrations').length,1);
});
test('two concurrent registrations cannot overfill the pending cap',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');
  for(let i=0;i<127;i++)f.db.sqlite.prepare("INSERT INTO api_oauth_registrations VALUES(?,'https://mistral.ai','none',NULL,'[]',?,?)").run('pfd_'+i.toString(16).padStart(64,'0'),NOW,NOW+DAY);
  const results=await Promise.all([f.register(),f.register()]);assert.deepEqual(results.map(r=>r.status).sort(),[201,503]);assert.equal(f.rows('api_oauth_registrations').length,128);
});
test('disabling a platform immediately before consent commit creates no grant or code',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');const r=(await f.register()).body,page=await f.begin({client_id:r.client_id,redirect_uri:r.redirect_uris[0]}),batch=f.db.batch;let fired=false;
  f.db.batch=async statements=>{if(!fired&&statements.some(s=>s.sql.includes('INSERT INTO api_grants('))){fired=true;f.db.sqlite.prepare('UPDATE api_oauth_origins SET enabled=0 WHERE origin=?').run(PLATFORMS.Mistral);}return batch(statements);};
  const response=await f.submit(page);assert.equal(response.status,303);assert.match(response.headers.get('Location'),/error=/);assert.ok(fired);assert.equal(f.rows('api_grants').length,0);assert.equal(f.rows('api_oauth_codes').length,0);assert.notEqual(f.rows('api_oauth_registrations')[0].expires_at,null);
});
test('removing a pin before exchange commit cannot mint a family, and restoring it preserves the code',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');const r=(await f.register()).body,c=await f.consent({query:{client_id:r.client_id,redirect_uri:r.redirect_uris[0]}}),batch=f.db.batch;let fired=false;
  f.db.batch=async statements=>{if(!fired&&statements.some(s=>s.sql.includes('INSERT INTO api_oauth_families('))){fired=true;f.db.sqlite.prepare('DELETE FROM api_oauth_redirects WHERE origin=?').run(PLATFORMS.Mistral);}return batch(statements);};
  assert.equal((await f.dcrExchange(r,c.code)).body.error,'invalid_grant');assert.ok(fired);assert.equal(f.rows('api_oauth_families').length,0);f.pin('Mistral');assert.equal((await f.dcrExchange(r,c.code)).status,200);
});
test('cached CIMD refusal carries bounded asserted metadata without another fetch while open sign-in is closed',async t=>{
  let calls=0;const f=await registrationFixture(t,{fetcher:async id=>{calls++;return new Response(JSON.stringify({client_id:id,client_name:'Asserted app',software_id:'software-123',redirect_uris:[REDIRECT,REDIRECT+'/unreviewed']}),{headers:{'Content-Type':'application/json','Cache-Control':'max-age=60'}});}});
  f.closeOpen();assert.equal((await f.begin()).status,200);assert.equal((await f.begin({redirect_uri:REDIRECT+'/unreviewed'})).status,400);assert.equal(calls,1);
  const rows=f.rows('api_oauth_refused');assert.equal(rows.length,1);assert.equal(rows[0].client_name,'Asserted app');assert.equal(rows[0].software_id,'software-123');
});
test('even erroneously pinned unsafe redirects cannot register, including empty fragments',async t=>{
  const f=await registrationFixture(t);
  for(const redirect of ['https://127.0.0.1/callback','https://localhost/callback','http://mistral.example.test/callback',callback('Mistral')+'#',callback('Mistral')+'*']){
    f.pin('Mistral',redirect);assert.equal((await f.register({redirect_uris:[redirect]})).body.error,'invalid_redirect_uri');
  }
  assert.equal(f.rows('api_oauth_refused').length,5);assert.equal(f.rows('api_oauth_registrations').length,0);
  assert.doesNotMatch(JSON.stringify(f.rows('api_oauth_refused')),/127\.0\.0\.1/);
});
test('refused log caps at 100, expires lazily, and strips credentials, query, fragment and extra metadata',async t=>{
  const f=await registrationFixture(t);
  for(let i=0;i<101;i++){if(i===50||i===100)f.set(NOW+i*60000);await f.register({redirect_uris:['https://person:password@mistral.example.test/callback?token=private#email'],client_name:'person@example.test',software_id:'access_token',extra:'health data'});}
  const rows=f.rows('api_oauth_refused');assert.equal(rows.length,100);const text=JSON.stringify(rows);assert.doesNotMatch(text,/password|person|private|email|health data|access_token|192.0.2.1/);assert.match(text,/redacted/);
  f.set(f.now()+DAY);await cleanupRegistrations(f.db,f.now());assert.equal(f.rows('api_oauth_refused').length,0);
});
test('with open sign-in closed, a CIMD unknown redirect logs once without fetching; pinned Claude and ChatGPT remain public CIMD',async t=>{
  const f=await registrationFixture(t);f.closeOpen();const r=await f.begin({redirect_uri:REDIRECT+'/unknown'});assert.equal(r.status,400);assert.equal(f.fetches(),0);assert.equal(f.rows('api_oauth_refused').length,1);assert.equal(f.rows('api_oauth_refused')[0].client_host,'chatgpt.com');
  for(const [id,redirect,label] of [[CLIENT,REDIRECT,'ChatGPT'],['https://claude.ai/client.json','https://claude.ai/api/mcp/auth_callback','Claude']]){
    const c=await f.connect({query:{client_id:id,redirect_uri:redirect},exchange:{client_id:id,redirect_uri:redirect}});assert.match(c.page.text,new RegExp('<h2>'+label+'</h2>'));assert.equal((await f.mcp(c.access_token)).status,200);
  }
  const metadata=(await f.send('/.well-known/oauth-authorization-server')).body;assert.equal(metadata.client_id_metadata_document_supported,true);assert.ok(metadata.token_endpoint_auth_methods_supported.includes('none'));assert.equal(metadata.registration_endpoint,ISSUER+'/oauth/register');
  assert.equal(f.rows('api_oauth_registrations').length,0);
});
test('Grok CIMD and additional origin configuration use the same fixed platform and pins',async t=>{
  const redirect=callback('Grok'),id='https://grok.com/oauth/client.json',f=await registrationFixture(t,{fetcher:async url=>new Response(JSON.stringify({client_id:url,client_name:'Fake',software_id:'grok-fixture',redirect_uris:[redirect]}),{headers:{'Content-Type':'application/json'}})});
  f.closeOpen();assert.equal((await f.begin({client_id:id,redirect_uri:redirect})).status,400);f.pin('Grok');
  const c=await f.connect({query:{client_id:id,redirect_uri:redirect},exchange:{client_id:id,redirect_uri:redirect}});assert.match(c.page.text,/<h2>Grok<\/h2>/);
  f.db.sqlite.prepare('INSERT INTO api_oauth_cimd_origins VALUES(?,?)').run('https://reviewed.example.test',PLATFORMS.Grok);
  assert.equal((await f.begin({client_id:'https://reviewed.example.test/client.json',redirect_uri:redirect})).status,200);
  f.db.sqlite.prepare('UPDATE api_oauth_origins SET enabled=0 WHERE origin=?').run(PLATFORMS.Grok);assert.equal((await f.begin({client_id:id,redirect_uri:redirect})).status,400);
});
for(const label of ['Mistral','Grok'])test(label+' DCR attribution, Settings and secret-free export use the registry identity',async t=>{
  const f=await registrationFixture(t);f.pin(label);const r=(await f.register({redirect_uris:[callback(label)]})).body,c=await f.dcrConnect(r,{bits:['can_read','can_write','can_delete']});
  const result=await f.tool(c.access_token,'save_record',{type:'weights',action:'create',record:{date:'2026-11-16',kg:80},idempotency_key:intent()});assert.equal(result.status,200);assert.ok(!result.body.result.isError,JSON.stringify(result.body));
  const rows=(await historyQuery(f.db,{subject:'?',args:['owner']},new URL('https://app.peakfade.com/api/coach-changes'),NOW).statement.all()).results;assert.match(JSON.stringify(historyProjection(rows,50)),new RegExp('via '+label));
  const exported=await f.mutate('export/data.json','GET');assert.equal(exported.status,200);const text=JSON.stringify(exported.body);assert.match(text,new RegExp('via '+label));assert.match(text,new RegExp(label.toLowerCase()+'.example.test'));assert.ok(!text.includes(r.client_secret));assert.doesNotMatch(text,/secret_hash|api_oauth_refused|Self asserted impostor/);
  const compact=await f.tool(c.access_token,'export_records',{});assert.equal(compact.body.result.isError,false,compact.text);assert.match(JSON.stringify(compact.body.result.structuredContent),new RegExp('via '+label));assert.ok(!JSON.stringify(compact.body).includes(r.client_secret));
  const settings=await f.mutate('access-grants','GET');assert.equal(settings.status,200);assert.match(JSON.stringify(settings.body),new RegExp(label.toLowerCase()+'.example.test'));assert.doesNotMatch(JSON.stringify(settings.body),/Self asserted impostor/);
});
for(const action of ['account','recovery','inactivity'])test('DCR '+action+' revokes account capabilities while another account shares the registration safely',async t=>{
  const f=await registrationFixture(t);f.pin('Mistral');const r=(await f.register()).body,a=await f.dcrConnect(r),b=await f.dcrConnect(r,{uid:'other'});
  if(action==='account')await deleteData({request:{method:'POST'},db:f.db,email:'owner@example.test',authenticatedUid:'owner',body:{confirmation:'DELETE'},account:true});
  if(action==='recovery'){
    const proof='4'.repeat(64);f.db.sqlite.prepare('INSERT INTO account_email_undo(token_hash,user_id,old_email,new_email,created_at,expires_at) VALUES(?,?,?,?,?,?)').run(await hash(proof),'owner','previous@example.test','owner@example.test',NOW-1,NOW+60000);
    assert.equal((await undoEmailApi({request:{method:'POST'},db:f.db,body:{action:'restore',token:proof},now:f.now})).state,'restored');
  }
  if(action==='inactivity'){
    f.db.sqlite.exec("UPDATE retention_release SET activated_at=1; UPDATE users SET retention_check_at=9999999999999;");f.db.sqlite.prepare('UPDATE users SET inactive_after=?,retention_check_at=? WHERE user_id=?').run(NOW,NOW,'owner');
    f.db.sqlite.prepare('INSERT INTO account_retention(user_id,cycle_id,deletion_at,stage) VALUES(?,?,?,0)').run('owner','expired-fixture',NOW);
    const fetcher=async()=>{throw Error('No network');},budget=subrequestBudget(f.db,fetcher,RETENTION_RUN_BUDGET),result=await runInactiveAccounts(f.env,{budget,now:f.now,fetcher,log:()=>{}});assert.equal(result.deleted,1);assert.ok(result.budget_used<=8);
  }
  assert.equal((await f.mcp(a.access_token)).status,401);assert.equal((await f.mcp(b.access_token)).status,200);assert.equal((await f.dcrRefresh(r,a.refresh_token)).body.error,'invalid_grant');assert.equal(f.rows('api_oauth_registrations').length,1);assert.deepEqual(f.db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
