import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { writeFixture,WRITE_CASES,weight,intent } from './api-write-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';
import { rpcUsage } from './oauth-fixtures.mjs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { API_CONSENT_MESSAGE,OAUTH_CONSENT_MESSAGE } from '../server/consent.js';
import { CONSENT_VERSIONS } from '../public/lib/consent.js';
import { routeClass,safeText,errorEntry,logUnexpected } from '../server/error-log.js';

// Never agreed (no row) and both kinds of outdated version.
const STATES={never:'DELETE FROM account_consent WHERE user_id=?',policy:"UPDATE account_consent SET policy_version='2026-01-01' WHERE user_id=?",terms:"UPDATE account_consent SET terms_version='2026-01-01' WHERE user_id=?"};
const withdraw=(f,uid,state)=>f.db.sqlite.prepare(STATES[state]).run(uid);
const agree=(f,uid)=>f.db.sqlite.prepare("INSERT INTO account_consent(user_id,policy_version,terms_version,accepted_at) SELECT user_id,?,?,'2026-11-20T12:00:00.000Z' FROM users WHERE user_id=? ON CONFLICT(user_id) DO UPDATE SET policy_version=excluded.policy_version,terms_version=excluded.terms_version").run(CONSENT_VERSIONS.policy_version,CONSENT_VERSIONS.terms_version,uid);
const HEALTH=['jabs','weights','side_effects','check_ins','vials','sites','effect_types','custom_medications','plans','occurrence_overrides','pk_overrides','phase_text_overrides','daily_metric_values','reminder_preferences','api_health_audit','api_write_receipts','api_write_context','coach_change_events','api_changes','settings'];
const tables=f=>Object.fromEntries(HEALTH.map(t=>[t,f.db.sqlite.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()]));
const READS=['/v1/contexts','/v1/changes','/v1/subjects/self/snapshot','/v1/subjects/self/period','/v1/subjects/self/changes','/v1/subjects/self/waiting-doses','/v1/subjects/self/records/weights','/v1/subjects/self/records/weights/weight','/v1/subjects/self/exports/json','/v1/subjects/self/exports/weights.csv'];
function refused(r){
  assert.equal(r.status,403,JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body).sort(),['api_version','error','generated_at','request_id','usage']);
  assert.deepEqual(r.body.error,{code:'consent_required',message:API_CONSENT_MESSAGE,request_id:r.body.request_id});
  assert.doesNotMatch(JSON.stringify(r.body),/PRIVATE|OLD_/);
}

for(const state of Object.keys(STATES))test(`REST: ${state} consent refuses every read and write family before any data work`,async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_read:true,can_write:true,can_delete:true});
  const ok=await f.call('/v1/contexts',k.key);assert.equal(ok.status,200);
  assert.deepEqual(Object.keys(ok.body).sort(),['api_version','complete','data','generated_at','next_cursor','request_id','usage']);
  withdraw(f,'owner',state);const before=tables(f),used=f.db.sqlite.prepare("SELECT day_count FROM api_rate_accounts WHERE actor_id='owner'").get().day_count;
  for(const path of READS)refused(await f.call(path,k.key));
  for(const c of WRITE_CASES)refused(await f.save(k.key,c.path,c.body,{method:c.method??'POST'}));
  assert.deepEqual(tables(f),before);
  // Refusals count against the daily allowance, like every refusal after admission.
  assert.equal(f.db.sqlite.prepare("SELECT day_count FROM api_rate_accounts WHERE actor_id='owner'").get().day_count,used+READS.length+WRITE_CASES.length);
  agree(f,'owner');
  assert.equal((await f.call('/v1/subjects/self/records/weights/weight',k.key)).status,200);
  const saved=await f.save(k.key,'records/weights',weight);assert.equal(saved.status,200,JSON.stringify(saved.body));
});

test('REST coach parity: the acting coach needs consent; the followed person\'s consent is not checked',async t=>{
  const f=writeFixture(t),link=f.link('owner'),context='coach:'+link,k=await f.key('coach',{people:[context]});
  withdraw(f,'owner','never');
  const read=await f.call(`/v1/subjects/${context}/records/weights`,k.key);assert.equal(read.status,200,JSON.stringify(read.body));assert.ok(read.body.data.length>0);
  agree(f,'owner');withdraw(f,'coach','policy');
  refused(await f.call(`/v1/subjects/${context}/records/weights`,k.key));
  refused(await f.call('/v1/contexts',k.key));
});

const toolRefused=(r,f)=>{
  assert.equal(r.status,200,r.text);rpcUsage(r.body);
  assert.deepEqual(Object.keys(r.body).sort(),['id','jsonrpc','result']);
  const result=r.body.result;assert.equal(result.isError,true);
  assert.equal(result.structuredContent.error.code,'consent_required');assert.equal(result.structuredContent.error.message,API_CONSENT_MESSAGE);
  assert.equal(result.content[0].text.split('\n')[1],API_CONSENT_MESSAGE);
  assert.equal(result.structuredContent.data,undefined);assert.doesNotMatch(r.text,/PRIVATE|OLD_/);
};
for(const state of Object.keys(STATES))for(const kind of ['oauth','key'])test(`MCP ${kind}: ${state} consent is a tool error inside the result; the envelope and protocol methods are unchanged`,async t=>{
  for(const modern of [false,true]){
    const f=await mcpFixture(t),access=kind==='oauth'?(await f.connect({bits:['can_read','can_write','can_delete']})).access_token:(await f.key('owner',{can_read:true,can_write:true,can_delete:true})).key;
    withdraw(f,'owner',state);const before=tables(f);
    const list=await f.rpc(access,'tools/list',{},{modern});assert.equal(list.status,200,list.text);assert.ok(list.body.result.tools.length>0);
    for(const [name,args] of [['list_people',{}],['get_daily_insight',{}],['get_changes',{}],['get_waiting_doses',{}],['export_records',{}],
      ['save_record',{context:'self',type:'weights',action:'create',record:weight,idempotency_key:intent()}]])toolRefused(await f.tool(access,name,args,{modern}),f);
    assert.deepEqual(tables(f),before);
    agree(f,'owner');const ok=await f.tool(access,'get_daily_insight',{},{modern});assert.equal(ok.body.result.isError,false,ok.text);
  }
});
test('MCP coach parity: a consented coach reads a followed person without consent; an unconsented coach is refused',async t=>{
  const f=await mcpFixture(t),link=f.link('owner'),context='coach:'+link,c=await f.connect({uid:'coach',people:[context]});
  withdraw(f,'owner','terms');
  const ok=await f.tool(c.access_token,'get_daily_insight',{context});assert.equal(ok.body.result.isError,false,ok.text);
  agree(f,'owner');withdraw(f,'coach','never');
  toolRefused(await f.tool(c.access_token,'get_daily_insight',{context}),f);
});

for(const state of Object.keys(STATES))test(`OAuth: ${state} consent shows what to do and creates no request or grant`,async t=>{
  const f=await mcpFixture(t);withdraw(f,'owner',state);
  const page=await f.begin();assert.equal(page.status,403);
  assert.ok(page.text.includes(`<p role="alert">${OAUTH_CONSENT_MESSAGE}</p>`),page.text);assert.match(page.text,/<h1>Connection could not continue<\/h1>/);assert.match(page.text,/<a href="\/">Back to Peakfade<\/a>/);
  assert.doesNotMatch(page.text,/<form|name="csrf"/);assert.equal(page.headers.get('Location'),null);
  for(const table of ['api_oauth_requests','api_grants','api_oauth_codes','api_oauth_connections'])assert.equal(f.rows(table).length,0,table);
});
test('OAuth: versions changing between the screen and Allow create no grant; agreeing again lets the same screen continue',async t=>{
  const f=await mcpFixture(t),page=await f.begin();assert.equal(page.status,200);
  withdraw(f,'owner','policy');
  const blocked=await f.submit(page);assert.equal(blocked.status,403);assert.match(blocked.text,/Open Peakfade and agree/);
  for(const table of ['api_grants','api_oauth_codes','api_oauth_connections','api_grant_subjects'])assert.equal(f.rows(table).length,0,table);
  agree(f,'owner');const allowed=await f.submit(page);assert.equal(allowed.status,303);assert.ok(new URL(allowed.headers.get('Location')).searchParams.has('code'));
  assert.equal(f.rows('api_grants').length,1);
});

// Obviously fake values: none of these may reach a log entry.
const FAKE=['fake.person@example.invalid','pfk_FAKEKEY0123456789abcdef','pfa_FAKEACCESS0123456789abcdef','FAKE_PUSH_ENDPOINT_9f8e7d6c5b4a','PRIVATE_NOTE_TEXT','81.4','2030-01-02','03:04:05','semaglutide','FAKE_CODE_12345','FAKE_STATE_67890','11111111-2222-4333-8444-555555555555','192.0.2.44','synthetic-secret-a1b2c3d4e5f6'];
const clean=(entry,extra=[])=>{const text=JSON.stringify(entry);for(const value of [...FAKE,...extra])assert.ok(!text.includes(value),value+' leaked: '+text);return entry;};
const fakeRequest=()=>new Request('https://api.peakfade.com/v1/subjects/coach:11111111-2222-4333-8444-555555555555/records/medications/semaglutide?from=2030-01-02&email=fake.person@example.invalid',
  {method:'PUT',headers:{Authorization:'Bearer pfk_FAKEKEY0123456789abcdef',Cookie:'__Host-peakfade=synthetic-secret-a1b2c3d4e5f6','CF-Connecting-IP':'192.0.2.44','cf-ray':'8c1f2a3b4c5d6e7f-CPH','Content-Type':'application/json'},body:JSON.stringify({notes:'PRIVATE_NOTE_TEXT',kg:81.4})});

test('error logger: structured fields with fake personal values never emitted',()=>{
  const cause=new Error("UNIQUE constraint failed: weights.notes value 'PRIVATE_NOTE_TEXT' for fake.person@example.invalid: SQLITE_CONSTRAINT");
  const error=new Error(`D1_ERROR: insert failed for fake.person@example.invalid with pfk_FAKEKEY0123456789abcdef and pfa_FAKEACCESS0123456789abcdef, kg 81.4 at 2030-01-02T03:04:05Z: "PRIVATE_NOTE_TEXT semaglutide" via https://push.example.invalid/send/FAKE_PUSH_ENDPOINT_9f8e7d6c5b4a?token=synthetic-secret-a1b2c3d4e5f6 from 192.0.2.44 id 11111111-2222-4333-8444-555555555555\n    at PRIVATE_NOTE_TEXT (fake.person@example.invalid:1:2)`,{cause});
  const entry=clean(errorEntry(error,{request:fakeRequest(),where:'api_write',requestId:'00000000-0000-4000-8000-000000000001'}));
  assert.deepEqual(Object.keys(entry),['event','where','request_id','ray','method','host','route','error']);
  assert.equal(entry.event,'unexpected_error');assert.equal(entry.request_id,'00000000-0000-4000-8000-000000000001');assert.equal(entry.ray,'8c1f2a3b4c5d6e7f-CPH');
  assert.equal(entry.method,'PUT');assert.equal(entry.host,'api');assert.equal(entry.route,'/v1/subjects/:context/records/medications/:id');
  assert.equal(entry.error.name,'Error');assert.equal(entry.error.kind,'d1');assert.equal(entry.error.sqlite_code,'SQLITE_CONSTRAINT');
  assert.match(entry.error.message,/^D1_ERROR: insert failed for \[email\]/);assert.match(entry.error.message,/\[url push\.example\.invalid\]/);
  assert.match(entry.error.cause.message,/^UNIQUE constraint failed: weights\.notes value/);
  assert.ok(entry.error.stack.length>0);for(const frame of entry.error.stack)assert.match(frame,/\(test\/api-consent-logs\.test\.mjs:\d+:\d+\)$|\([\w./-]+:\d+:\d+\)$/);
  // Fetch errors keep the host only; thrown non-errors keep no value at all.
  const fetchEntry=clean(errorEntry(new TypeError('Fetch API cannot load: https://fcm.example.invalid/fcm/send/FAKE_PUSH_ENDPOINT_9f8e7d6c5b4a'),{where:'mcp'}));
  assert.equal(fetchEntry.error.kind,'fetch');assert.equal(fetchEntry.error.message,'Fetch API cannot load: [url fcm.example.invalid]');assert.match(fetchEntry.request_id,/^[0-9a-f-]{36}$/);
  const thrown=clean(errorEntry('fake.person@example.invalid PRIVATE_NOTE_TEXT',{request:fakeRequest(),where:'app'}));assert.deepEqual(thrown.error,{name:'NonError',kind:'code',type:'string',message:'',stack:[]});
  const lines=[];logUnexpected(error,{request:fakeRequest(),where:'oauth'},{error:value=>lines.push(value)});assert.equal(lines.length,1);clean(lines[0]);
  assert.doesNotThrow(()=>logUnexpected(error,{},{error(){throw new Error('sink failed');}}));
  assert.equal(safeText("Cannot read properties of undefined (reading 'kg')"),"Cannot read properties of undefined (reading '…')");
  assert.equal(safeText('D1_ERROR: no such table: account_consent: SQLITE_ERROR'),'D1_ERROR: no such table: account_consent: SQLITE_ERROR');
});
test('route classes keep fixed route words only',()=>{
  for(const [url,host,route] of [
    ['https://app.peakfade.com/api/phase-texts/semaglutide?phase=Rising','app','/api/phase-texts/:id'],
    ['https://app.peakfade.com/api/occurrences/plan:2030-01-02','app','/api/occurrences/:id'],
    ['https://app.peakfade.com/api/export/data.json','app','/api/export/data.json'],
    ['https://app.peakfade.com/api/jabs/11111111-2222-4333-8444-555555555555','app','/api/jabs/:id'],
    ['https://app.peakfade.com/garmin/callback?code=FAKE_CODE_12345&state=FAKE_STATE_67890','app','/garmin/callback'],
    ['https://app.peakfade.com/connect/authorize?client_id=x&state=FAKE_STATE_67890','app','/connect/authorize'],
    ['https://app.peakfade.com/login?next=%2Fconnect%2Fauthorize%3Fstate%3DFAKE','app','/login'],
    ['https://app.peakfade.com/fake.person@example.invalid','app','/:static'],
    ['https://api.peakfade.com/v1/subjects/self/metrics/garmin/weight/2030-01-02','api','/v1/subjects/self/metrics/garmin/weight/:id'],
    ['https://api.peakfade.com/garmin/push/sleeps','api','/garmin/push/:type'],
    ['https://api.peakfade.com/mcp','api','/mcp'],
  ])assert.deepEqual(routeClass(url),{host,route},url);
});
test('app, REST and MCP boundaries log an unexpected error once without changing the reply',async t=>{
  const lines=[];t.mock.method(console,'error',value=>lines.push(value));
  // App: the generic 500 body is unchanged.
  const DB=database();t.after(()=>DB.close());DB.batch=async()=>{throw new Error('D1_ERROR: failed for fake.person@example.invalid kg 81.4 "PRIVATE_NOTE_TEXT": SQLITE_BUSY');};
  const app=createApp({authenticate:async()=>({email:'fake.person@example.invalid',verified:true}),now:()=>Date.parse('2030-01-02T03:04:05Z')});
  const r=await app.fetch(new Request('https://app.peakfade.com/api/phase-texts/semaglutide',{headers:{'cf-ray':'8c1f2a3b4c5d6e7f-CPH'}}),{DB});
  assert.equal(r.status,500);assert.deepEqual(await r.json(),{error:'Request could not be completed.'});
  assert.equal(lines.length,1);clean(lines[0]);assert.equal(lines[0].where,'app');assert.equal(lines[0].route,'/api/phase-texts/:id');assert.equal(lines[0].request_id,'8c1f2a3b4c5d6e7f-CPH');assert.equal(lines[0].error.sqlite_code,'SQLITE_BUSY');
  // REST read: the existing 503 body is unchanged and its request_id is the logged one.
  const f=writeFixture(t),k=await f.key('owner');f.db.sqlite.exec('DROP TABLE weights');lines.length=0;
  const read=await f.call('/v1/subjects/self/records/weights?from=2026-11-01&to=2026-11-16',k.key);assert.equal(read.status,503);
  assert.deepEqual(read.body.error,{code:'storage_unavailable',message:'storage unavailable',request_id:read.body.request_id});
  assert.equal(lines.length,1);clean(lines[0],['PRIVATE','OLD_']);assert.equal(lines[0].where,'api_read');assert.equal(lines[0].request_id,read.body.request_id);assert.equal(lines[0].route,'/v1/subjects/self/records/weights');assert.match(lines[0].error.message,/no such table/);
  // REST write: bind values (the note and weight) never appear.
  const w=writeFixture(t),wk=await w.key('owner',{can_write:true});w.db.sqlite.exec('DROP TABLE api_write_context');lines.length=0;
  const saved=await w.save(wk.key,'records/weights',{...weight,notes:'PRIVATE_NOTE_TEXT'});assert.equal(saved.status,503);assert.deepEqual(saved.body.error,{code:'write_unavailable',request_id:saved.body.request_id});
  assert.equal(lines.length,1);clean(lines[0],['PRIVATE','81.4']);assert.equal(lines[0].where,'api_write');assert.equal(lines[0].request_id,saved.body.request_id);
  // MCP: the tool reply stays a tool error and the inner read logs once.
  const m=await mcpFixture(t),c=await m.connect();m.db.sqlite.exec('DROP TABLE check_ins');lines.length=0;
  const tool=await m.tool(c.access_token,'get_daily_insight',{});assert.equal(tool.status,200);assert.equal(tool.body.result.isError,true);assert.equal(tool.body.result.structuredContent.error.code,'storage_unavailable');
  assert.equal(lines.length,1);clean(lines[0],['PRIVATE','OLD_',c.access_token]);assert.equal(lines[0].where,'api_read');assert.equal(lines[0].host,'api');
});
test('console audit: server code has only the reviewed, value-free console calls',()=>{
  const files=dir=>readdirSync(new URL(dir,import.meta.url),{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(dir+e.name+'/'):e.name.endsWith('.js')?[dir+e.name]:[]);
  const source=file=>readFileSync(new URL(file,import.meta.url),'utf8');
  const calls=files('../server/').flatMap(file=>[...source(file).matchAll(/console\.(\w+)\(/g)].map(m=>file.slice(10)+' console.'+m[1]));
  // Aggregate run counters, the fixed cron-category warning, the error logger's sink and
  // the Garmin permission-check line (fixed labels and counts: no tokens or user IDs).
  assert.deepEqual(calls.sort(),['garmin/connection.js console.log','inactive-accounts.js console.log','reminders.js console.log','worker.js console.warn']);
  assert.match(source('../server/garmin/connection.js'),/export const logLine=line=>console\.log\(line\);\nexport function logPermissionCheck\(log,where,attempt,check,result\)\{\n  try\{log\(JSON\.stringify\(\{event:'garmin_permission_check',where,attempt,outcome:check\.outcome,http:check\.http,permissions:check\.permissions\.length,result\}\)\);\}/);
  assert.match(source('../server/reminders.js'),/Only fixed labels, booleans and aggregate counts: no identities or errors\.\n    log\(JSON\.stringify\(counts\)\);/);
  assert.match(source('../server/worker.js'),/console\.warn\(JSON\.stringify\(\{event:'scheduled_cron_fallback',reason:controller\?\.cron==null\?'missing':'unknown'\}\)\)/);
  assert.ok(source('../server/error-log.js').includes('sink.error(errorEntry(error,context))'));
});
