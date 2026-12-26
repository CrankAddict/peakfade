import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { registrationFixture,callback,PLATFORMS } from './oauth-registration-fixtures.mjs';
import { NOW,CLIENT,REDIRECT,VERIFIER } from './oauth-fixtures.mjs';
import { intent } from './mcp-fixtures.mjs';
import { database } from './d1.mjs';
import { OPEN_LIMITS,REGISTRATION_LIMITS } from '../server/oauth-registration.js';
import { UNVERIFIED,safeRedirect,loopbackRedirect,privateUseRedirect,redirectMatches,redirectIdentity,formSource } from '../server/oauth-redirects.js';
import { DAY,IDLE_MS,APP_ORIGIN,ISSUER } from '../server/oauth-common.js';
import { SERVER_METADATA,RESOURCE_METADATA } from '../server/oauth.js';
import { historyQuery,historyProjection } from '../server/change-history.js';
import { manageKeys } from '../server/api-keys.js';
import { loginReturn } from '../public/lib/login-return.js';
import { renderConsent,DEVICE_APP,UNVERIFIED_TAG } from '../public/lib/oauth-consent.js';
import { renderKeySettings,keyController,keyUIState } from '../public/lib/api-keys-ui.js';
import { SHELL_VERSION,SHELL_PATHS } from '../public/lib/shell-cache.js';
import { OAUTH_OPEN_PAGES,OAUTH_OPEN_NOW,WEB_REDIRECT,DEVICE_REDIRECT,connectionsFixture,claudeConsent } from '../scripts/oauth-open-previews.mjs';

const WEB='https://assistant.example.net/oauth/callback',CURSOR='cursor://anysphere.cursor-mcp/oauth/callback';
const WARNING="<strong>Peakfade hasn't verified this app.</strong> Only continue if you started this connection yourself.";
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const ip=(n,extra={})=>({headers:{'Content-Type':'application/json','CF-Connecting-IP':`198.51.${Math.floor(n/250)}.${n%250+1}`,...extra}});
async function open(t,options){
  const f=await registrationFixture(t,options);
  const app=async(redirects=[WEB],metadata={})=>{const r=await f.register({redirect_uris:redirects,token_endpoint_auth_method:'none',...metadata});assert.equal(r.status,201,r.text);return r.body;};
  // The helpers of the pinned fixture use the registered redirect; a native app uses its own port.
  const exchange=(r,code,redirect=r.redirect_uris[0])=>f.dcrExchange(r,code,{redirect_uri:redirect});
  const connect=async(r,{redirect=r.redirect_uris[0],...options}={})=>{const c=await f.consent({...options,query:{client_id:r.client_id,redirect_uri:redirect,...options.query}}),token=await exchange(r,c.code,redirect);assert.equal(token.status,200,token.text);return {...c,...token.body};};
  const refused=()=>f.rows('api_oauth_refused');
  const platform=(label,values)=>{for(const [column,value] of Object.entries(values))f.db.sqlite.prepare(`UPDATE api_oauth_origins SET ${column}=? WHERE origin=?`).run(value,PLATFORMS[label]);};
  return {...f,app,openExchange:exchange,openConnect:connect,refused,platform};
}

// ---- Migration ----
test('0037 is additive over a populated 0036 schema: rows, children and foreign keys stay; new columns start verified',t=>{
  const db=database({openOAuth:false});t.after(()=>db.close());const sql=db.sqlite;
  sql.exec(`INSERT INTO users(user_id,email) VALUES('one','one@example.test'); INSERT INTO settings(user_id) VALUES('one');
    INSERT INTO api_grants(id,actor_id,name,created_at) VALUES('grant','one','Claude',1); INSERT INTO api_grant_subjects(grant_id,context) VALUES('grant','self');
    INSERT INTO api_oauth_connections VALUES('grant','https://claude.ai/client.json','claude.ai','https://claude.ai/api/mcp/auth_callback',1,0,0,1); INSERT INTO api_oauth_people(grant_id,context) VALUES('grant','self');
    INSERT INTO api_oauth_families VALUES('family','grant',1,200,100,NULL); INSERT INTO api_oauth_tokens VALUES('${'a'.repeat(64)}','family','access','https://api.peakfade.com/mcp',100,NULL,NULL);
    INSERT INTO api_oauth_codes VALUES('${'b'.repeat(64)}','grant','https://claude.ai/client.json','https://claude.ai/api/mcp/auth_callback','c','https://api.peakfade.com/mcp',100,NULL);
    INSERT INTO api_oauth_requests VALUES('request','one','s','c','https://claude.ai/client.json','Claude','claude.ai','https://claude.ai/api/mcp/auth_callback',NULL,'c','https://api.peakfade.com/mcp','peakfade:read','["self"]',100);
    INSERT INTO api_oauth_registrations VALUES('pfd_${'0'.repeat(64)}','https://mistral.ai','none',NULL,'["https://mistral.example.test/oauth/callback"]',1,2);`);
  const objects=()=>sql.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all().map(r=>({...r}));
  const schema=objects(),tables=schema.filter(o=>o.type==='table').map(o=>o.name),rows=table=>sql.prepare(`SELECT rowid AS position,* FROM ${table} ORDER BY rowid`).all().map(r=>({...r}));
  const before=Object.fromEntries(tables.map(table=>[table,rows(table)])),migration=read('../migrations/0037_oauth_open.sql');
  sql.exec('BEGIN');sql.exec(migration);sql.exec('COMMIT');
  assert.doesNotMatch(migration.replace(/^--.*$/gm,''),/\b(?:DROP|DELETE|UPDATE|RENAME|REPLACE)\b/i);
  const added=['api_oauth_connections','api_oauth_requests'];
  for(const table of tables){
    const after=rows(table).filter(r=>r.origin!==UNVERIFIED).map(row=>{if(added.includes(table)){assert.equal(row.unverified,0,table);const {unverified,...rest}=row;return rest;}return row;});
    assert.deepEqual(after,before[table],table);
  }
  const changed=objects(),fresh=changed.filter(o=>!schema.some(s=>s.name===o.name)).map(o=>o.name);
  assert.deepEqual(fresh,['api_oauth_connections_client','api_oauth_open_ingress']);
  for(const old of schema){const now=changed.find(o=>o.name===old.name);assert.equal(added.includes(old.name)?now.sql.replace(/,\s*unverified INTEGER NOT NULL DEFAULT 0 CHECK\(unverified IN \(0,1\)\)/,''):now.sql,old.sql,old.name);assert.equal(now.sql===old.sql,!added.includes(old.name),old.name);}
  assert.deepEqual({...sql.prepare('SELECT * FROM api_oauth_origins WHERE origin=?').get(UNVERIFIED)},{origin:UNVERIFIED,label:'Unverified app',allow_paths:1,enabled:1,allow_cimd:1,allow_dcr:1});
  assert.deepEqual(sql.prepare('SELECT redirect_uri FROM api_oauth_redirects WHERE origin=?').all(UNVERIFIED).map(r=>r.redirect_uri),[CURSOR]);
  assert.equal(sql.prepare('SELECT count(*) n FROM api_oauth_redirects WHERE origin<>?').get(UNVERIFIED).n,2);
  assert.equal(sql.prepare("SELECT enabled FROM api_oauth_origins WHERE label='Gemini'").get().enabled,0);
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);assert.equal(sql.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.throws(()=>sql.exec("UPDATE api_oauth_connections SET unverified=2"),/CHECK/);assert.throws(()=>sql.exec('INSERT INTO api_oauth_open_ingress VALUES(257,1,1)'),/CHECK/);
});

test('every operator statement in the oauth-open-1 part of DEPLOY.md runs, and the review shows what an operator needs',async t=>{
  const f=await open(t),part=read('../DEPLOY.md').split('## Any MCP app can sign in with OAuth')[1].split('## Planned-dose amount')[0],blocks=[...part.matchAll(/```sql\n([\s\S]*?)```/g)].map(m=>m[1]);assert.equal(blocks.length,4);
  const r=await f.app();await f.openConnect(r);await f.app(['http://127.0.0.1/cb']);
  const review=blocks.find(b=>b.includes('redirects_json')).split(';').filter(s=>s.trim()).map(s=>f.db.sqlite.prepare(s).all().map(x=>({...x})));
  assert.deepEqual(review[0].map(x=>[x.redirects_json,x.consented]).sort(),[[JSON.stringify(['http://127.0.0.1/cb']),0],[JSON.stringify([WEB]),1]].sort());assert.deepEqual(review[1],[{redirect_uri:WEB,client:'registered',connections:1}]);
  for(const block of blocks)for(const sql of block.split(';').filter(s=>s.trim()))f.db.sqlite.prepare(sql).all(...(sql.includes(':origin')?[{origin:'https://bad.example.net'}]:[]));
  assert.equal(f.db.sqlite.prepare('SELECT enabled FROM api_oauth_origins WHERE origin=?').get(UNVERIFIED).enabled,0);
});

// ---- End to end ----
for(const method of ['none','client_secret_basic','client_secret_post'])test(`unverified web app (${method}): register, consent, code, MCP, refresh and revoke`,async t=>{
  const f=await open(t),r=await f.app([WEB],{token_endpoint_auth_method:method,client_name:'Claude',logo_uri:'https://evil.test/claude.png'});
  assert.equal(f.rows('api_oauth_registrations')[0].origin,UNVERIFIED);assert.equal(f.rows('api_oauth_registrations')[0].expires_at,NOW+DAY);
  assert.deepEqual(r.redirect_uris,[WEB]);assert.deepEqual(r.grant_types,['authorization_code','refresh_token']);assert.deepEqual(r.response_types,['code']);assert.equal(r.token_endpoint_auth_method,method);
  assert.equal(r.client_name,undefined);assert.equal(r.client_id_issued_at,NOW/1000);assert.equal(Object.hasOwn(r,'client_secret'),method!=='none');
  const query={client_id:r.client_id,redirect_uri:WEB},page=await f.begin(query);assert.equal(page.status,200,page.text);
  assert.ok(page.text.includes(`<h2>assistant.example.net${UNVERIFIED_TAG}</h2><p>Return to: assistant.example.net</p>`));assert.ok(page.text.includes(WARNING));
  assert.doesNotMatch(page.text,/Claude<|claude\.png|Self asserted|fixture-app/);assert.equal((page.text.match(/<h1\b/g)??[]).length,1);
  assert.match(page.headers.get('Content-Security-Policy'),/form-action 'self' https:\/\/assistant\.example\.net;/);
  assert.match(page.text,/name="can_read" value="1" checked/);assert.doesNotMatch(page.text,/name="can_(write|delete)" value="1" checked/);
  const allowed=await f.submit(page);assert.equal(allowed.status,303);const to=new URL(allowed.headers.get('Location'));
  assert.equal(to.origin+to.pathname,WEB);assert.equal(to.searchParams.get('state'),'test-state');assert.equal(to.searchParams.get('iss'),ISSUER);const code=to.searchParams.get('code');
  assert.equal(f.rows('api_oauth_registrations')[0].expires_at,null);assert.equal(f.rows('api_oauth_connections')[0].unverified,1);assert.equal(f.rows('api_grants')[0].name,'assistant.example.net');
  assert.equal(JSON.parse(f.rows('api_access_events')[0].after_json).unverified,true);
  assert.equal((await f.dcrExchange(r,code,{code_verifier:'b'.repeat(43)})).body.error,'invalid_grant');
  if(method!=='none')assert.equal((await f.dcrExchange({...r,client_secret:'wrong'},code)).body.error,'invalid_client');
  const token=await f.dcrExchange(r,code);assert.equal(token.status,200,token.text);assert.equal((await f.mcp(token.body.access_token)).status,200);
  assert.equal((await f.dcrExchange(r,code)).body.error,'invalid_grant');
  const next=await f.dcrRefresh(r,token.body.refresh_token);assert.equal(next.status,200,next.text);assert.equal((await f.mcp(next.body.access_token)).status,200);
  assert.equal((await f.send('/oauth/revoke',f.auth(r,{token:next.body.refresh_token}))).status,200);assert.equal((await f.mcp(next.body.access_token)).status,401);
  assert.equal(f.fetches(),0);assert.equal(f.refused().length,0);
});
test('PKCE S256 stays required and the code is bound to its client and redirect',async t=>{
  const f=await open(t),r=await f.app([WEB,WEB+'/second']),other=await f.app([WEB]),query={client_id:r.client_id,redirect_uri:WEB};
  for(const values of [{code_challenge_method:'plain'},{code_challenge:''}])assert.equal((await f.begin({...query,...values})).status,400);
  const c=await f.consent({query});
  assert.equal((await f.openExchange(r,c.code,WEB+'/second')).body.error,'invalid_grant');assert.equal((await f.openExchange(other,c.code)).body.error,'invalid_grant');
  assert.equal((await f.openExchange(r,c.code)).status,200);
});
test('Read, Write and Delete stay independent, and consent ceilings and selected people hold for an unverified app',async t=>{
  const f=await open(t),r=await f.app(),query={client_id:r.client_id,redirect_uri:WEB,scope:'peakfade:read peakfade:write'},page=await f.begin(query);
  assert.match(page.text,/name="can_delete" value="1" disabled/);
  for(const options of [{bits:['can_delete']},{bits:[]},{people:['coach:'+crypto.randomUUID()]}])assert.ok(new URL((await f.submit(page,options)).headers.get('Location')).searchParams.has('error'));
  assert.equal(f.rows('api_grants').length,0);
  const c=await f.openConnect(r,{query:{scope:query.scope},bits:['can_read','can_write']});assert.equal(c.scope,'peakfade:read peakfade:write');
  const link=f.link(),context='coach:'+link,coach=await f.openConnect(r,{uid:'coach',people:[context],bits:['can_read']});
  assert.equal((await f.mcp(coach.access_token)).status,200);f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0 WHERE link_id=?').run(link);assert.equal((await f.mcp(coach.access_token)).status,403);
});

// ---- Native apps ----
for(const [name,registered,requested] of [
  ['127.0.0.1 without a port','http://127.0.0.1/callback','http://127.0.0.1:52817/callback'],
  ['localhost with another port','http://localhost:3118/callback','http://localhost:61999/callback'],
  ['IPv6 loopback','http://[::1]/callback','http://[::1]:40123/callback'],
  ['an empty path','http://127.0.0.1','http://127.0.0.1:33418/'],
  ['a query','http://localhost/cb?client=1','http://localhost:9000/cb?client=1'],
])test('loopback app with '+name+' signs in on any port and keeps its exact redirect',async t=>{
  const f=await open(t),r=await f.app([registered]),page=await f.begin({client_id:r.client_id,redirect_uri:requested});assert.equal(page.status,200,page.text);
  assert.ok(page.text.includes(`<h2>An app on this device${UNVERIFIED_TAG}</h2><p>Return to: ${new URL(requested).origin}</p>`));assert.ok(page.text.includes(WARNING));
  const source=requested.includes('[::1]')?'http:':new URL(requested).origin;assert.ok(page.headers.get('Content-Security-Policy').includes(`form-action 'self' ${source};`));
  const to=new URL((await f.submit(page)).headers.get('Location'));assert.equal(to.port,new URL(requested).port);assert.equal(to.pathname,new URL(requested).pathname);
  const code=to.searchParams.get('code');
  if(registered!==requested)assert.equal((await f.openExchange(r,code,registered)).body.error,'invalid_grant');
  const token=await f.openExchange(r,code,requested);assert.equal(token.status,200,token.text);assert.equal((await f.mcp(token.body.access_token)).status,200);
  const next=await f.dcrRefresh(r,token.body.refresh_token);assert.equal(next.status,200,next.text);assert.equal(f.rows('api_grants')[0].name,DEVICE_APP);
});
test('loopback matching is exact apart from the port',async t=>{
  const f=await open(t),r=await f.app(['http://127.0.0.1:3118/callback','http://localhost:3118/callback']);
  for(const redirect_uri of ['http://127.0.0.1:3118/callback/','http://127.0.0.1:3118/other','http://127.0.0.1:3118/callback?x=1','http://[::1]:3118/callback','https://127.0.0.1:3118/callback','https://localhost/callback','http://127.0.0.2:3118/callback','http://127.0.0.1.evil.test:3118/callback','http://localhost.evil.test/callback','http://user@127.0.0.1:3118/callback','http://127.0.0.1:3118/callback#x']){
    const page=await f.begin({client_id:r.client_id,redirect_uri});assert.equal(page.status,400,redirect_uri);assert.equal(page.headers.get('Location'),null);
  }
  // A web redirect never gains the port rule.
  const web=await f.app();assert.equal((await f.begin({client_id:web.client_id,redirect_uri:'https://assistant.example.net:8443/oauth/callback'})).status,400);
  assert.equal(f.rows('api_oauth_requests').length,0);
});
for(const redirect of [CURSOR,'com.example.app:/oauth2redirect','com.example.app://callback/path','io.github.some-app:/cb?x=1'])test('private-use redirect signs in exactly: '+redirect,async t=>{
  const f=await open(t),r=await f.app([redirect]),page=await f.begin({client_id:r.client_id,redirect_uri:redirect});assert.equal(page.status,200,page.text);
  const {address}=redirectIdentity(redirect);assert.ok(page.text.includes(`<h2>An app on this device${UNVERIFIED_TAG}</h2><p>Return to: ${address}</p>`));
  assert.ok(page.headers.get('Content-Security-Policy').includes(`form-action 'self' ${new URL(redirect).protocol};`));
  const location=(await f.submit(page)).headers.get('Location');assert.ok(location.startsWith(redirect+(redirect.includes('?')?'&':'?')+'code='),location);
  const token=await f.openExchange(r,new URL(location).searchParams.get('code'),redirect);assert.equal(token.status,200,token.text);assert.equal((await f.mcp(token.body.access_token)).status,200);
  assert.equal((await f.dcrRefresh(r,token.body.refresh_token)).status,200);
  assert.equal((await f.begin({client_id:r.client_id,redirect_uri:redirect+'/other'})).status,400);
});
test('the operator allows one exact private-use redirect at a time, and it stays unverified',async t=>{
  const f=await open(t),warp='warp://mcp/oauth2callback',sql=/<!-- e3-pin-sql -->\s*```sql\n([\s\S]*?)```/.exec(read('../DEPLOY.md'))[1],pin=redirect=>f.db.sqlite.prepare(sql).run({platform_origin:UNVERIFIED,verified_redirect_uri:redirect});
  assert.equal((await f.register({redirect_uris:[warp]})).status,400);assert.deepEqual(JSON.parse(f.refused()[0].redirect_uris_json),[warp]);
  pin(warp);const r=await f.app([warp]),c=await f.openConnect(r);assert.ok(c.page.text.includes(WARNING));assert.equal(f.rows('api_oauth_connections')[0].unverified,1);
  for(const other of [warp+'/x','warp://mcp/other','warp://evil/oauth2callback'])assert.equal((await f.register({redirect_uris:[other]})).status,400,other);
  // A mistaken entry can never allow a scheme that runs or reads something.
  for(const bad of ['javascript://x/%0aalert(1)','data://x/y','file:///etc/passwd','http://evil.test/cb']){pin(bad);assert.equal((await f.register({redirect_uris:[bad]})).status,400,bad);}
});

// ---- Refused forms ----
const REFUSED=['http://assistant.example.net/cb','http://192.168.1.10/cb','http://10.0.0.1:8080/cb','http://127.0.0.2/cb','http://0.0.0.0/cb','http://127.1/cb','http://LOCALHOST/cb','http://localhost.evil.test/cb','http://127.0.0.1.evil.test/cb','https://127.0.0.1/cb','https://localhost/cb','https://192.0.2.10/cb','https://[2001:db8::1]/cb','https://printer.local/cb','https://app.internal/cb','https://app.invalid/cb','https://intranet/cb','https://assistant.example.net./cb',
  'https://assistant.example.net:8443/cb','https://user@assistant.example.net/cb','https://user:pw@assistant.example.net/cb','https://assistant.example.net/cb#x','https://assistant.example.net/cb#','https://*.example.net/cb','https://assistant.example.net/*','https://assistant.example.net/a b','https://assistant.example.net\\@evil.test/cb','https://ASSISTANT.example.net/cb','https://assistant.example.net/a/../cb','https://xn--/cb','//assistant.example.net/cb','/cb','',
  'http://user@localhost/cb','http://localhost/cb#x','http://localhost/*',
  'javascript:alert(1)','JavaScript:alert(1)','javascript://assistant.example.net/%0aalert(1)','data:text/html,x','vbscript:x','file:///etc/passwd','blob:https://assistant.example.net/x','about:blank','ftp://assistant.example.net/cb','ws://localhost/cb','mailto:a@example.net','tel:123','intent://x/#Intent;end','ms-msdt:/id','search-ms:query=x','itms-services://?action=x','vscode://vscode.git/clone?url=x','cursor://anysphere.cursor-deeplink/mcp/install?name=x','cursor://anysphere.cursor-mcp/oauth/callback/x','myapp://callback','com.example.app:callback','com.example.app:','com.example.app://user@host/cb','com.example.app://host:80/cb','com.example.app:/cb#x','com.example.app:/*','Com.Example.App:/cb','x-apple.systempreferences:/cb','microsoft.windows.camera:/cb','apple.example:/cb','urn:ietf:wg:oauth:2.0:oob',
  'https://app.peakfade.com/cb','https://peakfade.com/cb','https://api.peakfade.com/oauth/register'];
test('every refused redirect form is refused with the field named, logged once and never registered',async t=>{
  const f=await open(t);let n=0;
  for(const redirect of REFUSED){
    const r=await f.register({redirect_uris:[redirect]},ip(n++));assert.equal(r.status,400,redirect);assert.equal(r.body.error,'invalid_redirect_uri',redirect);assert.match(r.body.error_description,/^redirect_uris: /);
    const last=f.refused().at(-1);assert.equal(f.refused().length,Math.min(n,REGISTRATION_LIMITS.log_count),redirect);assert.doesNotMatch(last.redirect_uris_json,/user|pw|alert|action=|query=|passwd|Intent/,redirect);
    f.set(NOW+n*1000);
  }
  assert.equal(f.rows('api_oauth_registrations').length,0);assert.equal(f.rows('api_oauth_open_ingress').length,0);
  // One bad redirect refuses the whole registration; the nearby good ones are accepted.
  assert.equal((await f.register({redirect_uris:[WEB,'javascript:alert(1)']},ip(200))).status,400);
  for(const good of [WEB,WEB+'?x=1','https://xn--bcher-kva.example/cb','http://127.0.0.1/cb','http://localhost:8080/cb','http://[::1]/cb',CURSOR,'com.example.app:/cb'])assert.equal((await f.register({redirect_uris:[good]},ip(201))).status,201,good);
});
test('Peakfade, a disabled platform and a blocked host are refused for every unverified client, with subdomains',async t=>{
  const f=await open(t),query=r=>({client_id:r.client_id,redirect_uri:r.redirect_uris[0]});
  for(const redirect of ['https://gemini.google.com/cb','https://x.gemini.google.com/cb'])assert.equal((await f.register({redirect_uris:[redirect]})).body.error,'invalid_redirect_uri',redirect);
  assert.equal((await f.register({redirect_uris:['https://notgemini.google.com/cb']})).status,201);
  const r=await f.app(['https://bad.example.net/cb']),sub=await f.app(['https://app.bad.example.net/cb']),near=await f.app(['https://notbad.example.net/cb']);const c=await f.openConnect(r),page=await f.begin(query(sub));
  const block=/<!-- open-block-sql -->\s*```sql\n([\s\S]*?)```/.exec(read('../DEPLOY.md'))?.[1];assert.ok(block);f.db.sqlite.prepare(block).run({origin:'https://bad.example.net'});
  for(const client of [r,sub])assert.equal((await f.begin(query(client))).status,400);
  assert.equal((await f.submit(page)).status,400);assert.equal((await f.dcrRefresh(r,c.refresh_token)).body.error,'invalid_client');
  assert.equal((await f.register({redirect_uris:['https://bad.example.net/new']})).status,400);assert.equal((await f.begin(query(near))).status,200);
});

// ---- RFC 7591 leniency ----
const payloads={
  // Shapes modelled on public reports; addresses are synthetic.
  'Le Chat style':{client_name:'Le Chat',client_uri:'https://chat.example.test',redirect_uris:['https://callback.lechat.example.test/v1/integrations_auth/oauth2_callback'],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'client_secret_post',scope:'peakfade:read peakfade:write peakfade:delete offline_access',contacts:[],logo_uri:null},
  'Grok style':{client_name:'Grok',redirect_uris:['https://grok.example.test/oauth/callback'],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none',application_type:'web',code_challenge_method:'S256'},
  'Claude Code style':{client_name:'Claude Code (peakfade)',redirect_uris:['http://localhost:52817/callback'],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none'},
  'VS Code style':{client_name:'Visual Studio Code',client_uri:'https://code.example.test',grant_types:['authorization_code','refresh_token'],response_types:['code'],redirect_uris:['https://insiders.vscode.example.test/redirect','https://vscode.example.test/redirect','http://127.0.0.1/','http://127.0.0.1:33418/'],token_endpoint_auth_method:'none',application_type:'native',scope:'peakfade:read'},
  'Cursor style':{client_name:'Cursor',redirect_uris:[CURSOR],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none'},
  'null fields':{redirect_uris:[WEB],client_name:null,scope:null,grant_types:null,response_types:null,token_endpoint_auth_method:null,software_id:null},
  'empty and repeated lists':{redirect_uris:[WEB,WEB],grant_types:[],response_types:['code','code']},
  'unknown and oddly typed extras':{redirect_uris:[WEB],client_name:{en:'x'},software_id:'x'.repeat(500),software_statement:'x',jwks:{keys:[]},'client_name#fr':'x',post_logout_redirect_uris:['javascript:alert(1)'],nested:{a:[1,{b:null}]}},
};
for(const [name,metadata] of Object.entries(payloads))test('lenient registration: '+name,async t=>{
  const f=await open(t),r=await f.send('/oauth/register',{method:'POST',body:JSON.stringify(metadata),headers:{'Content-Type':'application/json; charset=utf-8'}});
  assert.equal(r.status,201,r.text);assert.deepEqual(r.body.redirect_uris,[...new Set(metadata.redirect_uris)]);assert.deepEqual(r.body.grant_types,['authorization_code','refresh_token']);assert.deepEqual(r.body.response_types,['code']);
  assert.equal(r.body.token_endpoint_auth_method,metadata.token_endpoint_auth_method??'client_secret_basic');
  assert.deepEqual(Object.keys(r.body).filter(k=>!['client_id','client_id_issued_at','redirect_uris','token_endpoint_auth_method','grant_types','response_types','client_secret','client_secret_expires_at'].includes(k)),[]);
  const redirect=r.body.redirect_uris.at(-1),c=await f.openConnect(r.body,{redirect});assert.equal((await f.mcp(c.access_token)).status,200);assert.doesNotMatch(c.page.text,/Le Chat|Grok|Claude Code|Visual Studio|Cursor</);
});
for(const [field,value] of [['grant_types',['authorization_code','client_credentials']],['grant_types',['implicit']],['grant_types',['refresh_token']],['grant_types',['urn:ietf:params:oauth:grant-type:device_code','authorization_code']],['grant_types','authorization_code'],['response_types',['token']],['response_types',['code','id_token']],['response_types','code'],['token_endpoint_auth_method','private_key_jwt'],['token_endpoint_auth_method',7]])test(`registration names the field it cannot honour: ${field} ${JSON.stringify(value)}`,async t=>{
  const f=await open(t),r=await f.register({redirect_uris:[WEB],[field]:value});assert.equal(r.status,400);assert.equal(r.body.error,'invalid_client_metadata');assert.ok(r.body.error_description.startsWith(field+': '),r.body.error_description);
  assert.equal(f.rows('api_oauth_registrations').length,0);assert.equal(f.refused().length,0);
});
test('redirect_uris must be one to 32 strings',async t=>{
  const f=await open(t);for(const redirect_uris of [undefined,null,[],'https://assistant.example.net/cb',[1],[null],Array.from({length:33},(_,i)=>WEB+i),[WEB+'x'.repeat(2049)]]){const r=await f.register({redirect_uris});assert.equal(r.status,400);assert.equal(r.body.error,'invalid_redirect_uri');}
  assert.equal((await f.register({redirect_uris:Array.from({length:32},(_,i)=>WEB+i)})).status,201);
});

// ---- Client ID metadata documents ----
const DOC='https://assistant.example.net/oauth/client.json';
const documents=redirects=>{const calls=[];return {calls,fetcher:async id=>{calls.push(id);return new Response(JSON.stringify({client_id:id,client_name:'ChatGPT',redirect_uris:redirects}),{headers:{'Content-Type':'application/json','Cache-Control':'max-age=300'}});}};};
test('an unverified client document is fetched only for a signed-in person and shows only its redirect host',async t=>{
  const d=documents([WEB]),f=await open(t,d),query={client_id:DOC,redirect_uri:WEB};
  const signedOut=await f.begin(query,null);assert.equal(signedOut.status,303);assert.match(loginReturn(APP_ORIGIN+signedOut.headers.get('Location')),/^\/connect\/authorize\?/);assert.equal(d.calls.length,0);
  const c=await f.connect({query,exchange:query});assert.deepEqual(d.calls,[DOC]);assert.ok(c.page.text.includes(`<h2>assistant.example.net${UNVERIFIED_TAG}</h2>`));assert.ok(c.page.text.includes(WARNING));assert.doesNotMatch(c.page.text,/ChatGPT/);
  assert.equal((await f.mcp(c.access_token)).status,200);assert.equal((await f.refresh(c.refresh_token,{client_id:DOC})).status,200);assert.equal(f.rows('api_oauth_connections')[0].unverified,1);assert.equal(f.rows('api_oauth_registrations').length,0);
  assert.equal((await f.begin(query)).status,200);assert.equal(d.calls.length,1);
  // Not listed in the document: refused, not redirected, and logged once.
  const r=await f.begin({...query,redirect_uri:WEB+'/other'});assert.equal(r.status,400);assert.equal(r.headers.get('Location'),null);assert.equal(f.refused().length,1);assert.equal(f.refused()[0].client_host,'assistant.example.net');
});
test('a verified client document keeps its order: no sign-in is needed before its fetch',async t=>{
  const d=documents([REDIRECT]),f=await open(t,d);assert.equal((await f.begin({},null)).status,303);assert.deepEqual(d.calls,[CLIENT]);
});
test('a desktop client document on a platform host (Claude Code) is an app on this device on any port, never that platform',async t=>{
  const id='https://claude.ai/oauth/claude-code-client-metadata',d=documents(['http://localhost/callback','http://127.0.0.1/callback']),f=await open(t,d),query={client_id:id,redirect_uri:'http://localhost:54321/callback'};
  const c=await f.connect({query,exchange:query});assert.ok(c.page.text.includes(`<h2>An app on this device${UNVERIFIED_TAG}</h2><p>Return to: http://localhost:54321</p>`));assert.doesNotMatch(c.page.text,/claude\.ai|Claude/);
  assert.equal(f.rows('api_grants')[0].name,DEVICE_APP);assert.equal(f.rows('api_oauth_connections')[0].client_host,'localhost');
  assert.equal((await f.refresh(c.refresh_token,{client_id:id})).status,200);
  const next=await f.begin({...query,redirect_uri:'http://127.0.0.1:1234/callback'});assert.equal(next.status,200);assert.equal((await f.begin({...query,redirect_uri:'http://127.0.0.1:1234/other'})).status,400);
});
test('private, local, own and blocked client document hosts are never fetched',async t=>{
  const d=documents([WEB]),f=await open(t,d);f.db.sqlite.prepare("INSERT INTO api_oauth_origins(origin,label,enabled,allow_cimd,allow_dcr) VALUES('https://bad.example.net','Blocked',0,0,0)").run();
  for(const client_id of ['https://127.0.0.1/c.json','https://[::1]/c.json','https://localhost/c.json','https://169.254.169.254/c.json','https://metadata.google.internal/c.json','https://printer.local/c.json','https://api.peakfade.com/c.json','https://app.peakfade.com/c.json','https://gemini.google.com/c.json','https://x.bad.example.net/c.json','http://assistant.example.net/c.json','https://assistant.example.net/','https://assistant.example.net:8443/c.json','https://assistant.example.net/c.json?x','https://u@assistant.example.net/c.json','not-a-url','']){
    const r=await f.begin({client_id,redirect_uri:WEB});assert.equal(r.status,400,client_id);assert.equal(r.headers.get('Location'),null);
  }
  assert.equal(d.calls.length,0);
});
test('the bounded document fetch still applies to unverified clients',async t=>{
  for(const response of [()=>new Response(null,{status:302,headers:{Location:'https://evil.test'}}),()=>new Response(' '.repeat(16385),{headers:{'Content-Type':'application/json'}}),()=>new Response(JSON.stringify({client_id:DOC+'x',client_name:'X',redirect_uris:[WEB]}),{headers:{'Content-Type':'application/json'}}),()=>{throw Error('down');}]){
    const f=await open(t,{fetcher:async()=>response()}),r=await f.begin({client_id:DOC,redirect_uri:WEB});assert.equal(r.status,400);assert.equal(r.headers.get('Location'),null);
  }
});

// ---- Errors and switches ----
test('an unverified redirect never receives an automatic error; only Allow or Deny leaves Peakfade',async t=>{
  const f=await open(t),r=await f.app(),query={client_id:r.client_id,redirect_uri:WEB};
  for(const values of [{response_type:'token'},{resource:ISSUER+'/v1'},{code_challenge:'short'},{state:'x'.repeat(1025)}]){const page=await f.begin({...query,...values});assert.equal(page.status,400);assert.equal(page.headers.get('Location'),null);assert.match(page.text,/No access was granted/);}
  assert.equal(f.rows('api_oauth_requests').length,0);
  const denied=new URL((await f.submit(await f.begin(query),{decision:'deny'})).headers.get('Location'));assert.equal(denied.origin+denied.pathname,WEB);assert.equal(denied.searchParams.get('error'),'access_denied');assert.equal(denied.searchParams.get('state'),'test-state');
  // Verified platforms keep their error redirect.
  assert.equal(new URL((await f.begin({response_type:'token'})).headers.get('Location')).searchParams.get('error'),'unsupported_response_type');
});
test('the switches stop sign-in, exchange and refresh for unverified apps only, and turning them on restores them',async t=>{
  for(const [column,kind] of [['enabled','dcr'],['allow_dcr','dcr'],['enabled','cimd'],['allow_cimd','cimd']]){
    const d=documents([WEB,REDIRECT]),f=await open(t,d),r=kind==='dcr'?await f.app():{client_id:DOC,redirect_uris:[WEB],token_endpoint_auth_method:'none'},query={client_id:r.client_id,redirect_uri:WEB};
    const c=await f.openConnect(r),pending=await f.consent({query}),page=await f.begin(query),verified=await f.connect();
    f.closeOpen(column);
    assert.equal((await f.begin(query)).status,400);assert.equal((await f.submit(page)).status,400);assert.equal((await f.openExchange(r,pending.code)).status>=400,true);assert.equal((await f.dcrRefresh(r,c.refresh_token)).body.error,'invalid_client');
    assert.equal((await f.mcp(c.access_token)).status,200,'an issued access token ends within 15 minutes');
    assert.equal((await f.refresh(verified.refresh_token)).status,200);assert.equal((await f.begin()).status,200);
    if(kind==='dcr')assert.equal((await f.register({redirect_uris:[WEB]})).body.error,'invalid_redirect_uri');
    f.db.sqlite.prepare(`UPDATE api_oauth_origins SET ${column}=1 WHERE origin=?`).run(UNVERIFIED);assert.equal((await f.dcrRefresh(r,c.refresh_token)).status,200);
  }
});
for(const kind of ['dcr','cimd'])test(kind+': closing open sign-in just before the commit creates no grant or code',async t=>{
  const f=await open(t,documents([WEB])),r=kind==='dcr'?await f.app():{client_id:DOC},page=await f.begin({client_id:r.client_id,redirect_uri:WEB}),batch=f.db.batch;let fired=false;
  f.db.batch=async statements=>{if(!fired&&statements.some(s=>s.sql.includes('INSERT INTO api_grants('))){fired=true;f.closeOpen();}return batch(statements);};
  assert.match((await f.submit(page)).headers.get('Location'),/error=/);assert.ok(fired);assert.equal(f.rows('api_grants').length,0);assert.equal(f.rows('api_oauth_codes').length,0);
});

// ---- Platforms ----
test('Claude and ChatGPT stay verified: same label, host lines, scopes and no unverified mark',async t=>{
  const f=await open(t);
  for(const [id,redirect,label,host] of [[CLIENT,REDIRECT,'ChatGPT','chatgpt.com'],['https://claude.ai/client.json','https://claude.ai/api/mcp/auth_callback','Claude','claude.ai']]){
    const c=await f.connect({query:{client_id:id,redirect_uri:redirect},exchange:{client_id:id,redirect_uri:redirect}});
    assert.ok(c.page.text.includes(`<section class="oauth-client"><h2>${label}</h2><p>Service: ${host}<br>Return to: ${host}</p></section>\n  <form`));assert.doesNotMatch(c.page.text,/Unverified|hasn't verified/);
    assert.match(c.page.headers.get('Content-Security-Policy'),new RegExp(`form-action 'self' https://${host.replace('.','\\.')};`));
    const row=f.rows('api_oauth_connections').at(-1);assert.equal(row.unverified,0);assert.equal(row.client_host,host);assert.equal(f.rows('api_grants').at(-1).name,label);
    assert.equal(JSON.parse(f.rows('api_access_events').at(-1).after_json).unverified,undefined);
  }
  const settings=await f.mutate('access-grants','GET');assert.ok(settings.body.grants.length);assert.ok(settings.body.grants.every(g=>!Object.hasOwn(g,'unverified')));
  assert.deepEqual((await f.send('/.well-known/oauth-authorization-server')).body,SERVER_METADATA);assert.deepEqual((await f.send('/.well-known/oauth-protected-resource/mcp')).body,RESOURCE_METADATA);
});
test('a pinned callback is its platform only: another client can never use it, verified or not',async t=>{
  const d=documents(['https://claude.ai/api/mcp/auth_callback',callback('Mistral')]),f=await open(t,d);f.pin('Mistral');f.pin('Gemini');
  // Dynamic registration is off for Claude and ChatGPT, as before.
  for(const redirect of [REDIRECT,'https://claude.ai/api/mcp/auth_callback'])assert.equal((await f.register({redirect_uris:[redirect]})).body.error,'invalid_client_metadata');
  for(const redirects of [[callback('Mistral'),WEB],[WEB,REDIRECT],[callback('Mistral'),'http://127.0.0.1/cb'],[callback('Gemini'),WEB]])assert.equal((await f.register({redirect_uris:redirects})).body.error,'invalid_redirect_uri');
  assert.equal((await f.register({redirect_uris:[callback('Gemini')]})).body.error,'invalid_client_metadata');
  for(const redirect_uri of ['https://claude.ai/api/mcp/auth_callback',callback('Mistral')])assert.equal((await f.begin({client_id:DOC,redirect_uri})).status,400);
  assert.equal(d.calls.length,0);assert.equal(f.rows('api_oauth_registrations').length,0);
});
test('a pinned platform registers with its verified label while other apps stay unverified',async t=>{
  const f=await open(t);f.pin('Mistral');const r=await f.app([callback('Mistral')]),c=await f.openConnect(r);assert.equal(r.client_name,'Mistral');
  assert.match(c.page.text,/<h2>Mistral<\/h2><p>Service: mistral\.example\.test<br>/);assert.doesNotMatch(c.page.text,/Unverified/);assert.equal(f.rows('api_oauth_connections')[0].unverified,0);assert.equal(f.rows('api_oauth_open_ingress').length,0);
  const other=await f.app(['https://mistral.example.test/other']),page=await f.begin({client_id:other.client_id,redirect_uri:'https://mistral.example.test/other'});assert.ok(page.text.includes(`<h2>mistral.example.test${UNVERIFIED_TAG}</h2>`));assert.doesNotMatch(page.text,/Mistral</);
});
for(const label of ['Mistral','Grok'])test(`${label} registered as unverified before its pin keeps working, and its next sign-in is verified`,async t=>{
  const f=await open(t),r=await f.app([callback(label)]),old=await f.openConnect(r);assert.ok(old.page.text.includes(WARNING));assert.equal(r.client_name,undefined);const waiting=await f.begin({client_id:r.client_id,redirect_uri:callback(label)});
  f.pin(label);
  // The connection the person approved keeps its host label and Unverified tag.
  const refreshed=await f.dcrRefresh(r,old.refresh_token);assert.equal(refreshed.status,200,refreshed.text);assert.equal((await f.mcp(refreshed.body.access_token)).status,200);
  assert.equal((await f.submit(waiting)).status,303);assert.deepEqual(f.rows('api_oauth_connections').map(c=>c.unverified),[1,1]);
  // The same client and a fresh registration both get the platform's label now.
  const again=await f.openConnect(r),fresh=await f.app([callback(label)]),next=await f.openConnect(fresh);
  for(const c of [again,next]){assert.ok(c.page.text.includes(`<h2>${label}</h2>`));assert.doesNotMatch(c.page.text,/Unverified/);}
  assert.deepEqual(f.rows('api_oauth_connections').map(c=>c.unverified),[1,1,0,0]);assert.deepEqual(f.rows('api_grants').map(g=>g.name),[new URL(callback(label)).host,new URL(callback(label)).host,label,label]);
  // Removing the pin ends what was approved as verified; the unverified one was never more than that.
  f.db.sqlite.prepare('DELETE FROM api_oauth_redirects WHERE origin=?').run(PLATFORMS[label]);
  assert.equal((await f.dcrRefresh(r,again.refresh_token)).body.error,'invalid_client');assert.equal((await f.dcrRefresh(fresh,next.refresh_token)).body.error,'invalid_client');
  const still=await f.dcrRefresh(r,refreshed.body.refresh_token);assert.equal(still.status,200);
  // Disabling the platform with its pin stops all of them.
  f.pin(label);f.platform(label,{enabled:0});assert.equal((await f.dcrRefresh(r,still.body.refresh_token)).body.error,'invalid_client');assert.equal((await f.begin({client_id:r.client_id,redirect_uri:callback(label)})).status,400);
});
test('pinning only some of a platform\'s callbacks refuses and logs its next registration until all are pinned; earlier clients keep working',async t=>{
  const f=await open(t),both=[callback('Mistral'),callback('Mistral')+'/second'],r=await f.app(both),a=await f.openConnect(r,{redirect:both[0]}),b=await f.openConnect(r,{redirect:both[1]});
  f.pin('Mistral',both[0]);const refused=await f.register({redirect_uris:both});assert.equal(refused.body.error,'invalid_redirect_uri');assert.deepEqual(JSON.parse(f.refused()[0].redirect_uris_json),both);
  for(const c of [a,b])assert.equal((await f.dcrRefresh(r,c.refresh_token)).status,200);
  const label=async redirect=>(await f.begin({client_id:r.client_id,redirect_uri:redirect})).text;assert.match(await label(both[0]),/<h2>Mistral<\/h2>/);assert.ok((await label(both[1])).includes(WARNING));
  f.pin('Mistral',both[1]);const whole=await f.register({redirect_uris:both});assert.equal(whole.status,201);assert.equal(whole.body.client_name,'Mistral');assert.match(await label(both[1]),/<h2>Mistral<\/h2>/);
});
test('an unverified connection survives a pin that its own route cannot use; a new sign-in there is refused and logged',async t=>{
  const redirect='https://chatgpt.com/connector/oauth/example',f=await open(t,documents([redirect])),r=await f.app([redirect]),c=await f.openConnect(r);
  const doc={client_id:DOC,redirect_uris:[redirect],token_endpoint_auth_method:'none'},d=await f.openConnect(doc);
  f.db.sqlite.prepare("INSERT INTO api_oauth_redirects VALUES('https://chatgpt.com',?)").run(redirect);
  for(const [client,token] of [[r,c.refresh_token],[doc,d.refresh_token]]){assert.equal((await f.dcrRefresh(client,token)).status,200);assert.equal((await f.begin({client_id:client.client_id,redirect_uri:redirect})).status,400);}
  assert.equal(f.refused().at(-1).client_host,'assistant.example.net');
});
test('a verified connection whose pin is removed never continues as unverified, for a document client too',async t=>{
  const f=await open(t),c=await f.connect(),page=await f.begin(),code=await f.consent();f.db.sqlite.prepare('DELETE FROM api_oauth_redirects WHERE redirect_uri=?').run(REDIRECT);
  assert.equal((await f.refresh(c.refresh_token)).body.error,'invalid_client');assert.equal((await f.exchange(code.code)).body.error,'invalid_client');const r=await f.submit(page);assert.equal(r.status,400);assert.equal(r.headers.get('Location'),null);
  assert.equal(f.rows('api_grants').length,2);
});
test('a redirect on claude.ai that is not pinned gets no Claude-only chart domain',async t=>{
  const f=await open(t),r=await f.app(['https://claude.ai/other']),c=await f.openConnect(r),claude=await f.connect({query:{client_id:'https://claude.ai/client.json',redirect_uri:'https://claude.ai/api/mcp/auth_callback'},exchange:{client_id:'https://claude.ai/client.json',redirect_uri:'https://claude.ai/api/mcp/auth_callback'}});
  const chart=async token=>(await f.mcp(token,{body:JSON.stringify({jsonrpc:'2.0',id:1,method:'resources/list'})})).text;
  assert.equal(f.rows('api_oauth_connections')[0].client_host,'claude.ai');assert.doesNotMatch(await chart(c.access_token),/claudemcpcontent/);assert.match(await chart(claude.access_token),/claudemcpcontent/);
});

// ---- Limits ----
const fill=(f,count,values={})=>{const insert=f.db.sqlite.prepare("INSERT INTO api_oauth_registrations VALUES(?,?,'none',NULL,?,?,?)");for(let i=0;i<count;i++)insert.run('pfd_'+(values.from??0+i).toString(16).padStart(8,'0')+i.toString(16).padStart(56,'0'),UNVERIFIED,JSON.stringify([WEB]),values.created??NOW,values.expires===undefined?(values.created??NOW)+DAY:values.expires);};
test('the proposed limits fit together: two hourly windows stay under the pending cap',()=>{
  assert.deepEqual({...OPEN_LIMITS},{pending:256,total:2048,source:20,hour:120,hour_ms:3600000,idle_ms:IDLE_MS});assert.ok(2*OPEN_LIMITS.hour<OPEN_LIMITS.pending);
});
test('a source may register 20 unverified apps an hour; more wait, without using up the shared allowance',async t=>{
  const f=await open(t);for(let i=0;i<20;i++)assert.equal((await f.register({redirect_uris:[WEB]})).status,201);
  for(let i=0;i<15;i++){const r=await f.register({redirect_uris:[WEB]});assert.equal(r.status,429);assert.equal(r.body.error,'slow_down');assert.equal(r.headers.get('Retry-After'),'3600');}
  assert.equal(f.rows('api_oauth_open_ingress').find(r=>r.bucket===0).count,20);assert.equal(f.rows('api_oauth_registrations').length,20);assert.equal(f.refused().length,0);
  // Other sources, pinned platforms, sign-in and an existing client are unaffected.
  f.pin('Mistral');assert.equal((await f.register({redirect_uris:[callback('Mistral')]})).status,201);
  f.set(NOW+60000);assert.equal((await f.register({redirect_uris:[WEB]},ip(1))).status,201);
  const r=f.rows('api_oauth_registrations')[0];assert.equal((await f.begin({client_id:r.client_id,redirect_uri:WEB})).status,200);
  f.set(NOW+3600000);assert.equal((await f.register({redirect_uris:[WEB]})).status,201);
});
test('all sources together may register 120 unverified apps an hour',async t=>{
  const f=await open(t);let accepted=0,last;
  for(let i=0;i<140;i++){if(i%50===0)f.set(NOW+i*1200);last=await f.register({redirect_uris:[WEB]},ip(i));if(last.status===201)accepted++;else assert.equal(last.status,429,last.text);}
  assert.equal(accepted,120);assert.equal(last.status,429);assert.equal(f.rows('api_oauth_registrations').length,120);
  f.set(NOW+3600000+60000*3);assert.equal((await f.register({redirect_uris:[WEB]},ip(500))).status,201);
});
test('at the pending cap the oldest waiting registration makes room once it is an hour old, never a younger or used one',async t=>{
  const f=await open(t);fill(f,OPEN_LIMITS.pending,{created:NOW});
  assert.equal((await f.register({redirect_uris:[WEB]})).status,503);assert.equal(f.rows('api_oauth_registrations').length,256);
  f.db.sqlite.prepare('UPDATE api_oauth_registrations SET created_at=?,expires_at=? WHERE rowid=(SELECT rowid FROM api_oauth_registrations LIMIT 1 OFFSET 7)').run(NOW-3600000,NOW-3600000+DAY);const oldest=f.db.sqlite.prepare('SELECT client_id FROM api_oauth_registrations ORDER BY created_at LIMIT 1').get().client_id;
  assert.equal((await f.register({redirect_uris:[WEB]})).status,201);assert.equal(f.rows('api_oauth_registrations').length,256);assert.ok(!f.rows('api_oauth_registrations').some(r=>r.client_id===oldest));
  assert.equal((await f.register({redirect_uris:[WEB]})).status,503);
  // A pinned platform has its own room.
  f.pin('Mistral');assert.equal((await f.register({redirect_uris:[callback('Mistral')]})).status,201);
});
test('two concurrent registrations cannot overfill the unverified pending cap',async t=>{
  const f=await open(t);fill(f,OPEN_LIMITS.pending-1,{created:NOW});
  const results=await Promise.all([f.register({redirect_uris:[WEB]}),f.register({redirect_uris:[WEB]},ip(3))]);assert.deepEqual(results.map(r=>r.status).sort(),[201,503]);assert.equal(f.rows('api_oauth_registrations').length,256);
});
test('a registration expires after 24 hours unless a consent makes it persistent',async t=>{
  const f=await open(t),r=await f.app(),query={client_id:r.client_id,redirect_uri:WEB},page=await f.begin(query),kept=await f.app();await f.openConnect(kept);
  f.set(NOW+DAY);assert.equal((await f.begin(query)).status,400);assert.equal((await f.submit(page)).status>=400,true);
  f.set(NOW+DAY);await f.register({redirect_uris:[WEB]});assert.ok(!f.rows('api_oauth_registrations').some(x=>x.client_id===r.client_id));assert.equal(f.rows('api_oauth_registrations').find(x=>x.client_id===kept.client_id).expires_at,null);
});
test('a persistent registration goes 90 days after its last connection ends, never while one is live',async t=>{
  const f=await open(t),r=await f.app(),live=await f.app();await f.openConnect(r);await f.openConnect(live);
  const grant=f.rows('api_oauth_connections').find(c=>c.client_id===r.client_id).grant_id,ids=()=>f.rows('api_oauth_registrations').map(x=>x.client_id);
  f.set(NOW+10*DAY);await manageKeys({request:new Request(APP_ORIGIN+'/api/access-grants/'+grant,{method:'DELETE'}),db:f.db,uid:'owner',id:grant,body:{version:1},at:f.now()});
  f.set(NOW+10*DAY+IDLE_MS-1);await f.register({redirect_uris:[WEB]});assert.ok(ids().includes(r.client_id));
  f.set(NOW+10*DAY+IDLE_MS);await f.register({redirect_uris:[WEB]});assert.ok(!ids().includes(r.client_id));assert.ok(ids().includes(live.client_id));
  assert.equal(f.rows('api_oauth_connections').length,2);assert.deepEqual(f.db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('at the total cap an unused registration makes room; when every one has a live connection, new ones wait',async t=>{
  const f=await open(t),r=await f.app();await f.openConnect(r);fill(f,OPEN_LIMITS.total-1,{created:NOW-2*3600000,expires:null});
  assert.equal(f.rows('api_oauth_registrations').length,OPEN_LIMITS.total);
  assert.equal((await f.register({redirect_uris:[WEB]})).status,201);assert.equal(f.rows('api_oauth_registrations').length,OPEN_LIMITS.total);assert.ok(f.rows('api_oauth_registrations').some(x=>x.client_id===r.client_id));
  f.db.sqlite.exec(`DELETE FROM api_oauth_registrations WHERE expires_at IS NOT NULL;
    INSERT INTO api_grants(id,actor_id,name,created_at) SELECT 'live-'||client_id,'other','x',1 FROM api_oauth_registrations WHERE client_id<>'${r.client_id}';
    INSERT INTO api_oauth_connections(grant_id,client_id,client_host,redirect_uri,ceiling_read,ceiling_write,ceiling_delete,offline_access,unverified) SELECT 'live-'||client_id,client_id,'assistant.example.net','${WEB}',1,0,0,0,1 FROM api_oauth_registrations WHERE client_id<>'${r.client_id}';`);
  fill(f,1,{from:99,created:NOW});assert.equal(f.rows('api_oauth_registrations').length,OPEN_LIMITS.total);
  const full=await f.register({redirect_uris:[WEB]});assert.equal(full.status,503);assert.equal(full.body.error,'temporarily_unavailable');
});

// ---- Settings, history and exports ----
for(const [name,redirect,label,host] of [['web',WEB,'assistant.example.net','assistant.example.net'],['loopback','http://127.0.0.1:52817/callback',DEVICE_APP,'127.0.0.1'],['private-use',CURSOR,DEVICE_APP,'cursor:']])test(name+' app: Settings tag, reduced rights, disconnect, history and exports',async t=>{
  const f=await open(t),r=await f.app([redirect]),c=await f.openConnect(r,{bits:['can_read','can_write','can_delete']});
  const saved=await f.tool(c.access_token,'save_record',{type:'weights',action:'create',record:{date:'2026-11-16',kg:80},idempotency_key:intent()});assert.ok(!saved.body.result.isError,saved.text);
  const history=historyProjection((await historyQuery(f.db,{subject:'?',args:['owner']},new URL('https://app.peakfade.com/api/coach-changes'),NOW).statement.all()).results,50);assert.equal(history.events[0].attribution,'via '+label);
  const exported=await f.mutate('export/data.json','GET');assert.equal(exported.status,200);const text=JSON.stringify(exported.body);assert.ok(text.includes('via '+label));assert.doesNotMatch(text,/Self asserted|secret_hash/);
  const compact=await f.tool(c.access_token,'export_records',{});assert.ok(JSON.stringify(compact.body.result.structuredContent).includes('via '+label));
  let model=(await f.mutate('access-grants','GET')).body;const row=model.grants[0];assert.equal(row.name,label);assert.equal(row.unverified,true);assert.equal(row.client_host,host);assert.equal(row.kind,'oauth');
  const html=renderKeySettings(keyUIState(model));assert.ok(html.includes(`<h3>${label===DEVICE_APP?'An app on this device':label}${UNVERIFIED_TAG}</h3>`));assert.ok(html.includes('AI connection · '+host));assert.ok(html.includes('Permissions for '+label));
  // Review and reduce through the app's own controller, then disconnect.
  const state=keyUIState(model),controller=keyController({state,redraw:()=>{},api:async(path,method,body)=>manageKeys({request:new Request(APP_ORIGIN+'/api/'+path,{method}),db:f.db,uid:'owner',id:path.split('/')[1],body,at:f.now()})});
  await controller.rights(row.id,'can_write',false);assert.equal(state.model.grants[0].can_write,0,JSON.stringify(state.rowErrors));assert.equal(state.model.grants[0].unverified,true);
  const blocked=await f.tool(c.access_token,'save_record',{type:'weights',action:'create',record:{date:'2026-11-15',kg:81},idempotency_key:intent()});assert.ok(blocked.status===403||blocked.body.result?.isError||blocked.body.error,blocked.text);
  controller.remove(row.id);assert.ok(renderKeySettings(state).includes(`Remove ${label}?`));await controller.action('confirm-remove');assert.equal(state.model.grants.length,0);
  assert.equal((await f.mcp(c.access_token)).status,401);assert.equal((await f.dcrRefresh(r,c.refresh_token)).body.error,'invalid_grant');
});
test('one shared client: one account leaving does not end another account\'s connection',async t=>{
  const f=await open(t),r=await f.app(),a=await f.openConnect(r),b=await f.openConnect(r,{uid:'other'}),grant=f.rows('api_grants').find(g=>g.actor_id==='owner');
  await manageKeys({request:new Request(APP_ORIGIN+'/api/access-grants/'+grant.id,{method:'DELETE'}),db:f.db,uid:'owner',id:grant.id,body:{version:1},at:f.now()});
  assert.equal((await f.mcp(a.access_token)).status,401);assert.equal((await f.mcp(b.access_token)).status,200);assert.equal((await f.dcrRefresh(r,b.refresh_token)).status,200);
});
test('a long host is shown in full at consent and keeps its end, which its owner controls, in the stored label',async t=>{
  const host='claude.ai.'+'a'.repeat(50)+'.'+'b'.repeat(50)+'.evil.example',redirect=`https://${host}/cb`,f=await open(t),r=await f.app([redirect]),c=await f.openConnect(r),name=f.rows('api_grants')[0].name;
  assert.ok(c.page.text.includes(`<h2>${host}${UNVERIFIED_TAG}</h2><p>Return to: ${host}</p>`));assert.equal(name.length,60);assert.ok(name.startsWith('…')&&name.endsWith('.evil.example'));assert.doesNotMatch(name,/claude/);
  assert.equal(f.rows('api_oauth_connections')[0].client_host,host);
});
test('an international host is shown as its ASCII form, and markup in a redirect cannot reach the page',async t=>{
  const f=await open(t),r=await f.app(['https://xn--peakfde-5fa.example/cb']);const page=await f.begin({client_id:r.client_id,redirect_uri:r.redirect_uris[0]});assert.ok(page.text.includes('xn--peakfde-5fa.example'));
  assert.equal((await f.register({redirect_uris:['https://evil.example/"><script>']})).status,400);
  assert.doesNotMatch(renderConsent({unverified:true,redirect_host:'<script>x</script>'}),/<script>/);
});

// ---- Pure rules ----
test('redirect rules: forms, matching, identity and form targets',()=>{
  assert.ok(safeRedirect(WEB)&&!safeRedirect('http://localhost/cb')&&!safeRedirect(CURSOR));assert.ok(loopbackRedirect('http://localhost:1/cb')&&!loopbackRedirect(WEB));
  assert.equal(privateUseRedirect(CURSOR),false);assert.equal(privateUseRedirect(CURSOR,[CURSOR]),true);assert.equal(privateUseRedirect('com.example.app:/cb'),true);
  assert.equal(redirectMatches('http://localhost/cb','http://localhost:1/cb'),true);assert.equal(redirectMatches(WEB,WEB.replace('.net','.net:443')),false);assert.equal(redirectMatches('com.example.app:/cb','com.example.app:/cb/'),false);
  assert.deepEqual(redirectIdentity(WEB),{label:'assistant.example.net',host:'assistant.example.net',address:'assistant.example.net',device:false});
  assert.deepEqual(redirectIdentity(DEVICE_REDIRECT),{label:DEVICE_APP,host:'127.0.0.1',address:'http://127.0.0.1:52817',device:true});
  assert.deepEqual(redirectIdentity(CURSOR),{label:DEVICE_APP,host:'cursor:',address:'cursor://anysphere.cursor-mcp',device:true});assert.equal(redirectIdentity('com.example.app:/cb').address,'com.example.app:');
  assert.deepEqual([WEB,DEVICE_REDIRECT,'http://[::1]:1/cb',CURSOR].map(formSource),['https://assistant.example.net','http://127.0.0.1:52817','http:','cursor:']);
});

// ---- Screens ----
test('Garmin sharing text names an app on this device correctly and is otherwise unchanged',()=>{
  const device=renderConsent({unverified:true,device:true,redirect_host:'http://127.0.0.1:1',client_label:DEVICE_APP,garmin:true});
  assert.ok(device.includes('<strong>Share my Garmin data with an app on this device</strong>'));assert.ok(device.includes('Off unless you tick it. An app on this device receives Garmin values'));assert.match(device,/name="share_garmin" value="1">/);
  const claude=renderConsent({client_label:'Claude',client_host:'claude.ai',redirect_host:'claude.ai',garmin:true});assert.ok(claude.includes('Off unless you tick it. Claude receives Garmin values'));
  const data=connectionsFixture().api_keys;Object.assign(data.model.grants[1],{name:DEVICE_APP,client_host:'127.0.0.1'});data.garminConfirm={id:'ai-open'};const html=renderKeySettings(data,undefined,{garmin:true});
  assert.ok(html.includes('<strong>Share Garmin data with an app on this device?</strong></p><p>An app on this device will be able to read'));
});
const ERROR_PAGE='<p>Return to the app you came from and start connecting again.</p><a href="/">Back to Peakfade</a></main>';
test('476a: the error page is neutral and shows nothing a client sent',async t=>{
  const d=documents([WEB,REDIRECT]),f=await open(t,d),r=await f.app([WEB],{client_name:'Impostor Assistant'}),query={client_id:r.client_id,redirect_uri:WEB};
  const pages=[await f.begin({...query,response_type:'token',state:'sent-by-client'}),await f.begin({...query,redirect_uri:'https://other.example.net/cb'}),await f.begin({client_id:'https://Impostor.example/c.json',redirect_uri:'javascript:alert(1)'}),await f.begin({client_id:DOC,redirect_uri:WEB+'/unlisted'}),await f.begin({client_id:CLIENT,redirect_uri:'https://evil.example/cb'})];
  const shown=await f.begin(query);f.closeOpen();pages.push(await f.submit(shown));
  for(const page of pages){
    assert.equal(page.status,400);assert.equal(page.headers.get('Location'),null);assert.ok(page.text.includes('<h1>Connection could not continue</h1><p role="alert">The request is invalid, expired or unavailable. No access was granted.</p>'+ERROR_PAGE),page.text);
    assert.doesNotMatch(page.text.replace(/<head>[\s\S]*?<\/head>/,''),/Claude|ChatGPT|Impostor|assistant\.example|other\.example|evil\.example|javascript|sent-by-client|pfd_/);
  }
  // The consent reminder uses the same neutral ending, and a stray model value is never rendered beside an error.
  f.db.sqlite.exec('DELETE FROM account_consent');const stale=await f.begin();assert.equal(stale.status,403);assert.ok(stale.text.includes(ERROR_PAGE));
  assert.doesNotMatch(renderConsent({error:'Stopped.',client_label:'Impostor',client_host:'impostor.example',redirect_host:'impostor.example',unverified:true}),/[Ii]mpostor/);
});
test('476a: the Settings guide names Claude, ChatGPT or another MCP app, keeps its anchor and the API key line',()=>{
  const html=renderKeySettings(keyUIState({grants:[],available_people:[],usage:null}));
  assert.ok(html.includes('<p id="api-connect-guide">To connect, add <code>https://api.peakfade.com/mcp</code> as a custom connector in Claude, ChatGPT or another app that supports MCP. To reconnect for more permissions, start again in that app and review the new consent screen.</p>'));
  assert.ok(html.includes('<p class="fine">A key also works with AI tools that support MCP at <code>https://api.peakfade.com/mcp</code>; send the key as a Bearer token.</p>'));
});
test('476a: no other app, server or email text limits AI connections to Claude and ChatGPT',()=>{
  const hits=[],walk=dir=>{for(const item of readdirSync(new URL(dir,import.meta.url),{withFileTypes:true})){const path=dir+item.name;if(item.isDirectory())walk(path+'/');else if(/\.(?:js|html|css|webmanifest)$/.test(item.name))for(const [line] of read(path).matchAll(/.*(?:ChatGPT|Claude\b).*/g))hits.push([path,line]);}};
  for(const dir of ['../public/','../server/'])walk(dir);
  // i18n-3-8: the sentence is the catalog's now (settings.keys.connectGuide), not api-keys-ui.js's.
  assert.deepEqual(hits.map(([path])=>path),['../public/lib/i18n/en/settings.js']);assert.equal((hits[0][1].match(/Claude|ChatGPT/g)??[]).length,2);assert.ok(hits[0][1].includes('in Claude, ChatGPT or another app that supports MCP.'));
});
test('oauth-open-1: the shell version',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);for(const path of ['/lib/oauth-consent.js','/lib/api-keys-ui.js'])assert.ok(SHELL_PATHS.includes(path));
  // Nothing the MCP chart resource inlines changed, so it needs no rebuild.
  assert.doesNotMatch(read('../mcp-ui/resource.json'),/oauth-consent|api-keys-ui\.js"\]/);
});
test('oauth-open-1 review pages: names, widths, themes, one h1, no form, script or vh units, 14:00 captions and the states asked for',()=>{
  const frames={'01-consent-unverified-web-phone':[390,'light'],'02-consent-desktop-app-dark':[390,'dark'],'03-consent-claude-desktop':[1440,'light'],'04-settings-connections-phone':[390,'light'],'05-settings-guide-phone':[390,'light'],'06-oauth-error-phone':[390,'dark']};
  assert.deepEqual(OAUTH_OPEN_PAGES,Object.keys(frames));assert.equal(new Date(OAUTH_OPEN_NOW).toISOString(),'2026-11-28T13:00:00.000Z');const pages={};
  for(const [name,[width,theme]] of Object.entries(frames)){
    const html=read(`../../previews/${name}.html`);pages[name]=html.split('<body>')[1];
    assert.ok(html.includes(`--preview-width:${width}px`),name);assert.ok(html.includes(`<html lang="en" data-theme="${theme}">`),name);
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.doesNotMatch(html,/<form\b|<script\b|\d(?:[dsl]?vh|vmin|vmax)\b|undefined|NaN|\[object Object\]/,name);
    assert.match(pages[name],new RegExp(`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · Sat 28 Nov 2026, 14:00 · `),name);
  }
  const [web,device,claude,settings,guide,error]=Object.values(pages);
  assert.ok(guide.includes('<h1>Settings</h1>')&&guide.includes('as a custom connector in Claude, ChatGPT or another app that supports MCP.')&&guide.includes('No keys or AI connections yet.'));assert.doesNotMatch(guide,/class="key-row"|id="coaching"/);assert.equal((guide.match(/class="page-layout page-settings"/g)??[]).length,1);
  assert.ok(error.includes('<h1>Connection could not continue</h1>'));assert.ok(error.includes('Return to the app you came from and start connecting again.'));assert.doesNotMatch(error,/Claude|ChatGPT/);
  assert.ok(web.includes('<h2>assistant.example.net <span class="pill">Unverified</span></h2><p>Return to: assistant.example.net</p></section><p class="notice">'+WARNING+'</p>'));
  assert.match(web,/name="can_read" value="1" checked>/);assert.match(web,/name="can_write" value="1">/);assert.match(web,/name="can_delete" value="1" disabled>/);
  assert.ok(device.includes('<h2>An app on this device <span class="pill">Unverified</span></h2><p>Return to: http://127.0.0.1:52817</p>'));assert.match(device,/name="can_write" value="1" disabled>/);
  assert.ok(claude.includes('<h2>Claude</h2><p>Service: claude.ai<br>Return to: claude.ai</p></section>'));assert.doesNotMatch(claude,/Unverified|hasn't verified/);assert.ok(claudeConsent().includes('<h2>Claude</h2>'));
  assert.equal((settings.match(/class="pill">Unverified</g)??[]).length,1);assert.ok(settings.includes('<h3>Claude</h3>'));assert.ok(settings.includes(`<h3>${new URL(WEB_REDIRECT).host} <span class="pill">Unverified</span></h3>`));assert.match(settings,/Keys and AI connections/);
});
