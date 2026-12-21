import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { manageKeys,lookupKey,parseKey,KEY_PATTERN,keySettings } from '../server/api-keys.js';
import { admitKeyRequest,apiRequestCore,API_REQUEST_CORE_ENABLED } from '../server/api-core.js';
import { classifyOperation,API_OPERATIONS,resolveRights,authorizeApiOperation } from '../server/api-policy.js';
import { dayWindow,dayBoundary,expiryAt } from '../server/api-days.js';
import { cleanupApiUsage,API_USAGE_RETENTION_DAYS,API_CLEANUP_ROWS,usageBody,usageHeaders,usageNote } from '../server/api-usage.js';
import { API_TABLE_POLICIES } from '../server/api-access-lifecycle.js';
import { hash,sessionCookie } from '../server/own-login.js';
import { keyUIState,keyController,renderKeySettings } from '../public/lib/api-keys-ui.js';
import { newCoachState,renderCoachSettings } from '../public/lib/coach-ui.js';
import { API_KEYS_VARIANTS,API_KEYS_NOW,apiKeysFixture } from '../scripts/api-keys-fixtures.mjs';
import { RETENTION_CRON } from '../server/inactive-accounts.js';
const NOW=Date.parse('2026-11-16T12:42:10.250Z');
function fixture(t,options={}) {
  const db=database();t.after(()=>db.close());let at=NOW,queue=Promise.resolve();const batch=db.batch.bind(db);
  db.batch=statements=>{const next=queue.then(()=>batch(statements));queue=next.catch(()=>{});return next;};
  for(const uid of ['owner','coach','other']) {
    db.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,uid+'@example.test');
    db.sqlite.prepare("INSERT INTO settings(user_id,timezone) VALUES(?,'Europe/Copenhagen')").run(uid);
  }
  const app=createApp({authenticate:async request=>({email:(request.headers.get('X-Test-Actor')??'owner')+'@example.test',verified:true}),now:()=>at,...options});
  const call=async(path,method='GET',body,uid='owner',headers={})=>{
    const response=await app.fetch(new Request('https://peakfade.test'+path,{method,headers:{'Content-Type':'application/json','X-Test-Actor':uid,...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB:db,ASSETS:{fetch:async()=>new Response('old static fallback')}});
    const raw=await response.text();let value;try{value=JSON.parse(raw);}catch{value=raw;}return {status:response.status,body:value,headers:response.headers};
  };
  const create=async(uid='owner',extra={})=>{
    const result=await call('/api/access-grants','POST',{name:'Morning Shortcut',can_read:true,can_write:true,can_delete:false,people:['self'],...extra},uid);
    assert.equal(result.status,200,JSON.stringify(result.body));return result.body;
  };
  const request=key=>new Request('https://offline.invalid/v1/contexts',{headers:{Authorization:'Bearer '+key}});
  const admit=key=>admitKeyRequest({db,request:request(key),now:()=>at});
  const rows=table=>db.sqlite.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map(r=>({...r}));
  const link=(allow=0,plan=0)=>{const id=crypto.randomUUID();db.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id,'owner','coach','Morgan','Taylor',plan,'ABCD','WXYZ',at);if(allow)db.sqlite.prepare('INSERT INTO coach_api_permissions VALUES(?,?,?)').run(id,allow,at);return id;};
  return {db,call,create,request,admit,rows,link,now:()=>at,set:v=>at=v};
}
test('key creation is show-once, hash-only, independent bits, own session only, versioned and revoked',async t=>{
  const f=fixture(t),key=await f.create('owner',{can_read:false,can_write:true});assert.match(key.key,KEY_PATTERN);
  const secret=f.rows('api_key_secrets')[0];assert.equal(secret.key_hash,await hash(key.key));
  const all=JSON.stringify(Object.fromEntries(Object.keys(API_TABLE_POLICIES).map(k=>[k,f.rows(k)])));assert.ok(!all.includes(key.key));assert.ok(!all.includes(key.key.match(KEY_PATTERN)[2]));
  const list=await f.call('/api/access-grants');assert.ok(!JSON.stringify(list.body).includes('key_hash'));assert.ok(!JSON.stringify(list.body).includes(key.key));
  assert.equal((await f.call('/api/access-grants/'+key.id,'PUT',{version:1,can_read:false,can_write:false,can_delete:true})).status,200);
  assert.equal((await f.call('/api/access-grants/'+key.id,'PUT',{version:1,can_read:true,can_write:true,can_delete:true})).status,409);
  assert.equal((await f.call('/api/access-grants/'+key.id,'DELETE',{version:2},'other')).status,404);
  assert.equal((await f.call('/api/access-grants','GET',undefined,'owner',{Authorization:'Bearer '+key.key})).status,403);
  assert.equal((await f.call('/api/access-grants/'+key.id,'DELETE',{version:2})).status,200);assert.equal(await lookupKey(f.db,key.key,NOW),null);
  assert.equal(f.rows('api_grant_subjects').length,0);assert.equal(f.rows('api_key_secrets').length,0);assert.equal(f.rows('api_grants')[0].revoked_at,NOW);
});
test('unknown, malformed, repeated, expired and removed credentials never choose an allowance',async t=>{
  const f=fixture(t),key=await f.create('owner',{expiry_date:'2026-11-16'});
  assert.equal(f.rows('api_grants')[0].expires_at,Date.parse('2026-11-16T23:00Z'));
  for(const token of ['x',key.key+', Bearer '+key.key,key.key+'=',key.key.replace('pfk_','PFK_'),key.key.slice(0,-2)+'AA'])assert.equal((await f.admit(token)).status,401);
  assert.equal(parseKey(new Request('https://offline.invalid',{headers:{Cookie:'key='+key.key}})),null);
  f.set(Date.parse('2026-11-16T22:59:59.999Z'));assert.equal((await f.admit(key.key)).status,200);
  f.set(Date.parse('2026-11-16T23:00Z'));assert.equal((await f.admit(key.key)).status,401);
  assert.equal((await f.call('/api/access-grants/'+key.id,'PUT',{version:1,can_read:true,can_write:true,can_delete:true})).status,409);
});
const examples={R0:['GET','/v1/contexts'],R1:['GET','snapshot'],R2:['GET','period'],R3:['GET','changes'],R3a:['GET','/v1/changes'],R4:['GET','waiting-doses'],R5:['GET','records/weights'],R6:['GET','exports/json'],W1:['POST','records/plans'],W2:['PUT','settings',{timezone:'UTC'}],W3:['PUT','reminders'],W4:['POST','dose-actions',{action:'log'}],W5:['POST','occurrences/id/actions',{action:'move'},{state:'planned',logged:false}],W6:['POST','waiting-doses/id/answer',{action:'taken'}],W7:['PUT','imports/daily'],W8:['PUT','metric-preferences/main'],D1:['DELETE','records/weights/id'],D2:['DELETE','metrics/manual/weight/2026-11-16'],D3:['POST','archives/sites/id'],Z:['POST','/api/delete-account']};
for(let mask=0;mask<8;mask++)test(`all operation families with independent R/W/D mask ${mask}`,()=>{
  assert.deepEqual(Object.keys(examples).sort(),Object.keys(API_OPERATIONS).sort());
  const grant={actor_id:'coach',can_read:mask&1,can_write:mask&2,can_delete:mask&4};
  for(const [id,[method,suffix,body={},facts={}]] of Object.entries(examples)) {
    const op=classifyOperation({method,path:suffix.startsWith('/')?suffix:'/v1/subjects/self/'+suffix,body,facts});assert.equal(op.id,id);
    const expected=id==='Z'?false:op.bit==='any'?mask!==0:!!(mask&{read:1,write:2,delete:4}[op.bit]);
    assert.equal(resolveRights(grant,op,{selected:true}),expected,id);
    assert.equal(resolveRights(grant,op,{selected:false}),false);
    const link={coach_id:'coach',can_plan:0,allow_api:1};
    assert.equal(resolveRights(grant,op,{selected:true,link}),expected&&['shared','metadata'].includes(op.coach),id+' watch');
    assert.equal(resolveRights(grant,op,{selected:true,link:{...link,can_plan:1}}),expected&&['shared','metadata','planning'].includes(op.coach),id+' planning');
    assert.equal(resolveRights(grant,op,{selected:true,link:{...link,can_plan:1,allow_api:0}}),false,id+' access off');
  }
});
test('unknown operations, selectors and write deletion aliases fail closed; nearby writes and planning rights remain',()=>{
  const classify=(suffix,body={},facts={},method='PUT')=>classifyOperation({method,path:'/v1/subjects/self/'+suffix,body,facts});
  for(const path of ['unknown','records/anything/id','account','records/sites/id/extra'])assert.equal(classify(path).id,'Z');
  for(const body of [{active:0},{delete:true},{action:'delete'},{owner_id:'other'}])assert.equal(classify('records/sites/id',body).id,'Z');
  assert.equal(classify('records/sites/id',{name:'Leg'}).id,'W1');
  assert.equal(classify('records/check-ins/id',{feeling:null}).id,'Z');
  assert.equal(classify('records/check-ins/id',{feeling:null},{resultEmpty:true}).bit,'delete');
  assert.equal(classify('records/check-ins/id',{feeling:null},{resultEmpty:false}).bit,'write');
  assert.equal(classify('records/medications/id',{},{}).id,'Z');
  assert.equal(classify('records/medications/id',{}, {medicationKind:'built_in'}).coach,'none');
  assert.equal(classify('records/medications/id',{}, {medicationKind:'custom'}).coach,'planning');
  assert.equal(classify('records/sites',{name:'Leg'},{},'POST').coach,'planning');
  assert.equal(classify('records/sites',{name:'Leg',position:1},{},'POST').coach,'none');
  assert.equal(classify('occurrences/id/actions',{action:'reset'},{state:'done',logged:true},'POST').coach,'none');
});
test('coach permission defaults off, versioned owner save is recorded, current-link intersection and removal/recreation',async t=>{
  const f=fixture(t),id=f.link();
  assert.equal((await f.call('/api/coaches')).body.links[0].allow_api,false);
  const body={version:1,shared_name:'Morgan',private_label:'Taylor',can_plan:true,allow_api:true};
  assert.equal((await f.call('/api/coach-links/'+id,'PUT',body,'coach')).status,409);
  assert.equal((await f.call('/api/coach-links/'+id,'PUT',body)).status,200);
  assert.equal((await f.call('/api/coach-links/'+id,'PUT',body)).status,409);
  const key=await f.create('coach',{people:['self','coach:'+id]}),credential=await lookupKey(f.db,key.key,NOW);
  const read=API_OPERATIONS.R1,write=classifyOperation({method:'POST',path:'/v1/subjects/self/records/plans'});
  assert.equal((await authorizeApiOperation(f.db,credential,read,'coach:'+id,NOW)).allowed,true);
  assert.equal((await authorizeApiOperation(f.db,credential,write,'coach:'+id,NOW)).allowed,true);
  await f.call('/api/coach-links/'+id,'PUT',{...body,version:2,allow_api:false});
  assert.equal((await authorizeApiOperation(f.db,credential,read,'coach:'+id,NOW)).status,404);
  await f.call('/api/coach-links/'+id,'PUT',{...body,version:3,can_plan:false});
  assert.equal((await authorizeApiOperation(f.db,credential,read,'coach:'+id,NOW)).allowed,true);
  assert.equal((await authorizeApiOperation(f.db,credential,write,'coach:'+id,NOW)).status,403);
  const before=f.rows('users').find(r=>r.user_id==='owner').last_active_at;f.set(NOW+86400000);await f.admit(key.key);
  assert.equal(f.rows('api_rate_accounts').filter(r=>r.actor_id==='owner').length,0);assert.equal(f.rows('users').find(r=>r.user_id==='owner').last_active_at,before);
  await f.call('/api/coach-links/'+id,'DELETE',{version:4});const replacement=f.link(1,1);
  assert.equal(f.rows('api_grant_subjects').filter(r=>r.context!=='self').length,0);assert.equal(f.rows('coach_api_permissions').some(r=>r.link_id===id),false);
  assert.equal((await authorizeApiOperation(f.db,credential,read,'coach:'+replacement,NOW)).status,404);
  assert.ok(f.rows('api_access_events').some(r=>r.action==='coach_removed'));
});
test('deleting the coach scrubs the surviving owner access history and leaves Settings renderable',async t=>{
  const f=fixture(t),id=f.link();
  assert.equal((await f.call('/api/coach-links/'+id,'PUT',{version:1,shared_name:'Morgan',private_label:'Taylor',can_plan:false,allow_api:true})).status,200);
  assert.equal((await f.call('/api/delete-account','POST',{confirmation:'DELETE'},'coach')).status,200);
  const result=await f.call('/api/coaches');assert.equal(result.status,200);assert.equal(result.body.links.length,0);
  assert.equal(result.body.access_events[0].after_json,null);assert.equal(result.body.access_events[0].label,'Deleted coach');
  const html=renderCoachSettings({...newCoachState(),...result.body,loaded:true},{timezone:'Europe/Copenhagen',time_format:'24'},{apiEnabled:true});
  assert.match(html,/Access details removed/);assert.doesNotMatch(html,/Taylor/);
});
for(const [window,max] of [['minute',100],['hour',1000],['day',2000]])test(`${window} admission boundary, refused requests and independent actor allowance`,async t=>{
  const f=fixture(t),a=await f.create(),b=await f.create(),other=await f.create('other');await keySettings(f.db,'owner',NOW);
  f.db.sqlite.prepare(`UPDATE api_rate_accounts SET ${window}_count=? WHERE actor_id='owner'`).run(max-1);
  const results=await Promise.all([f.admit(a.key),f.admit(b.key)]);assert.deepEqual(results.map(r=>r.status).sort(),[200,429]);
  const denied=results.find(r=>r.status===429),admitted=results.find(r=>r.status===200);assert.equal(denied.rate[window+'_count'],max);assert.equal(admitted.rate[window+'_count'],max);
  const usage=f.rows('api_usage_daily');assert.equal(usage.reduce((n,r)=>n+r.attempted,0),2);assert.equal(usage.reduce((n,r)=>n+r.admitted,0),1);assert.equal(usage.reduce((n,r)=>n+r.limited,0),1);
  assert.equal((await f.admit(other.key)).status,200);assert.equal((await f.call('/api/settings')).status,200);
});
test('window equality, longest Retry-After, usage body/header/text parity and unavailable storage',async t=>{
  const f=fixture(t),key=await f.create();await f.admit(key.key);
  f.db.sqlite.exec("UPDATE api_rate_accounts SET minute_count=100,hour_count=1000,day_count=2000 WHERE actor_id='owner'");
  const r=await f.admit(key.key);assert.equal(r.status,429);assert.equal(r.body.limits_hit.length,3);
  assert.equal(+r.headers['Retry-After'],Math.ceil((Date.parse(r.body.resume_at)-NOW)/1000));
  assert.match(r.headers.RateLimit,/"day";r=0;/);assert.match(r.note,/2000 of 2000, 0 remaining/);
  const delay=+r.headers.RateLimit.match(/"day";r=0;t=(\d+)/)[1];assert.equal(Date.parse(r.headers.Date)+delay*1000,Date.parse(r.body.usage.reset_at));
  f.set(r.rate.minute_start+60000);assert.equal((await f.admit(key.key)).status,429);
  f.set(r.rate.day_reset_at);const rolled=await f.admit(key.key);assert.equal(rolled.status,200);assert.equal(rolled.body.usage.used,1);
  assert.deepEqual(rolled.body.usage,usageBody(rolled.rate));assert.deepEqual(rolled.headers,usageHeaders(rolled.rate,f.now()));assert.equal(rolled.note,usageNote(rolled.rate));
  const failing={prepare(){throw new Error('synthetic storage failure');}};const bad=await admitKeyRequest({db:failing,request:f.request(key.key),now:f.now});
  assert.equal(bad.status,503);assert.equal(bad.body.usage.status,'unavailable');assert.equal(bad.headers.RateLimit,undefined);
});
test('late admission failure rolls back account, per-key usage and activity together',async t=>{
  const f=fixture(t),key=await f.create();await keySettings(f.db,'owner',NOW);
  f.db.sqlite.exec("CREATE TRIGGER fail_usage BEFORE INSERT ON api_usage_daily BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
  f.set(NOW+86400000);const before=f.rows('api_rate_accounts');assert.equal((await f.admit(key.key)).status,503);assert.deepEqual(f.rows('api_rate_accounts'),before);assert.equal(f.rows('api_usage_daily').length,0);
});
test('23/25-hour days, skipped midnight/date and repeated midnight have one civil-day boundary',()=>{
  for(const [day,hours] of [['2026-03-29',23],['2026-10-25',25]]){const w=dayWindow(Date.parse(day+'T12:00Z'),'Europe/Copenhagen');assert.equal((w.day_reset_at-w.day_start)/3600000,hours);}
  assert.equal(new Date(dayBoundary('2018-11-04','America/Sao_Paulo')).toISOString(),'2018-11-04T03:00:00.000Z');
  assert.equal(new Date(dayBoundary('2020-11-01','America/Havana')).toISOString(),'2020-11-01T04:00:00.000Z');
  assert.equal(dayWindow(Date.parse('2020-11-01T05:30Z'),'America/Havana').day_start,Date.parse('2020-11-01T04:00Z'));
  assert.equal(dayBoundary('2011-12-30','Pacific/Apia'),dayBoundary('2011-12-31','Pacific/Apia'));
  assert.equal(expiryAt('2026-03-29','Europe/Copenhagen'),Date.parse('2026-03-29T22:00Z'));
});
test('repeated time-zone edits never refill and update per-key reset metadata atomically',async t=>{
  const f=fixture(t),key=await f.create();await f.admit(key.key);let old=f.rows('api_rate_accounts')[0];
  for(const zone of ['Pacific/Auckland','America/Los_Angeles','Europe/Copenhagen','Pacific/Auckland']) {
    const r=await f.call('/api/settings','PUT',{timezone:zone,time_format:'12'});assert.equal(r.status,200,JSON.stringify(r.body));
    const row=f.rows('api_rate_accounts')[0];assert.equal(row.day_count,1);assert.equal(row.day_start,old.day_start);assert.ok(row.day_reset_at>=old.day_reset_at);
    const u=f.rows('api_usage_daily')[0];assert.equal(u.day_reset_at,row.day_reset_at);assert.equal(u.day_timezone,zone);assert.equal(u.admitted,1);old=row;
  }
  f.set(old.day_reset_at);await f.call('/api/settings','PUT',{timezone:'UTC',time_format:'24'});assert.equal(f.rows('api_rate_accounts')[0].day_count,0);
});
test('export is version 6 and sanitized; entry deletion preserves all access data; account deletion removes grant/link children',async t=>{
  const f=fixture(t),link=f.link(1),a=await f.create(),b=await f.create('other'),coach=await f.create('coach',{people:['self','coach:'+link]});await f.admit(a.key);await f.admit(b.key);
  const exported=await f.call('/api/export/data.json');assert.equal(exported.body.format_version,10);assert.equal(exported.body.api_access.keys[0].name,'Morning Shortcut');assert.equal(exported.body.api_access.coach_permissions[0].allow_api,1);
  const raw=JSON.stringify(exported.body);for(const privateValue of [a.key,f.rows('api_key_secrets')[0].key_hash,'key_hash','last_request_nonce'])assert.ok(!raw.includes(privateValue));
  const before=Object.fromEntries(Object.keys(API_TABLE_POLICIES).filter(k=>!['api_changes','api_subject_state'].includes(k)).map(k=>[k,f.rows(k)]));
  assert.equal((await f.call('/api/delete-entries','POST',{confirmation:'DELETE'})).status,200);for(const k of Object.keys(before))assert.deepEqual(f.rows(k),before[k]);
  const otherBefore=f.rows('api_grants').find(g=>g.id===b.id);assert.equal((await f.call('/api/delete-account','POST',{confirmation:'DELETE'})).status,200);
  assert.ok(!f.rows('api_grants').some(g=>g.id===a.id));assert.ok(!f.rows('api_grant_subjects').some(s=>s.coach_link_id===link));assert.equal(f.rows('coach_api_permissions').length,0);
  assert.deepEqual(f.rows('api_grants').find(g=>g.id===b.id),otherBefore);assert.ok(await lookupKey(f.db,coach.key,NOW));assert.deepEqual(f.db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('confirmed email undo revokes keys in the same transaction; another account remains valid',async t=>{
  const f=fixture(t),a=await f.create(),b=await f.create('other'),token='a'.repeat(64);
  f.db.sqlite.prepare('INSERT INTO account_email_undo VALUES(?,?,?,?,?,?)').run(await hash(token),'owner','old@example.test','owner@example.test',NOW,NOW+86400000);
  const app=createApp({now:f.now});const restore=()=>app.fetch(new Request('https://peakfade.test/api/account-undo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,action:'restore'})}),{DB:f.db,AUTH_MODE:'own'});
  f.db.sqlite.exec("CREATE TRIGGER deny_revoke BEFORE DELETE ON api_key_secrets BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
  assert.equal((await restore()).status,500);assert.ok(await lookupKey(f.db,a.key,NOW));assert.equal(f.rows('users').find(u=>u.user_id==='owner').email,'owner@example.test');
  f.db.sqlite.exec('DROP TRIGGER deny_revoke');assert.equal((await restore()).status,200);assert.equal(await lookupKey(f.db,a.key,NOW),null);assert.ok(await lookupKey(f.db,b.key,NOW));
});
test('bounded indexed global cleanup keeps recent/active windows and reaches idle accounts',async t=>{
  const f=fixture(t),key=await f.create('other'),cutoff=NOW-API_USAGE_RETENTION_DAYS*86400000;
  const insert=f.db.sqlite.prepare('INSERT INTO api_usage_daily VALUES(?,?,?,?,1,1,0)');
  for(let i=0;i<API_CLEANUP_ROWS+1;i++)insert.run(key.id,cutoff-10000-i,cutoff-1,'UTC');
  insert.run(key.id,cutoff,cutoff+86400000,'UTC');assert.equal((await cleanupApiUsage(f.db,NOW)).deleted,API_CLEANUP_ROWS);assert.equal(f.rows('api_usage_daily').length,2);
  const app=createApp({now:f.now,accountFetch:async()=>assert.fail('No mail is due')});
  await app.scheduled({cron:RETENTION_CRON},{DB:f.db});assert.equal(f.rows('api_usage_daily').length,1);assert.equal(f.rows('api_usage_daily')[0].day_start,cutoff);
});
test('off switch closes MCP and preserves app-host REST fallback; management obeys CSRF and session boundary',async t=>{
  const f=fixture(t,{apiEnabled:false}),key=await f.create();
  assert.equal((await createApp({apiEnabled:false,now:f.now}).fetch(new Request('https://api.peakfade.com/v1/contexts',{headers:{Authorization:'Bearer '+key.key}}),{DB:f.db})).status,404);
  assert.equal((await f.call('/v1/contexts')).body,'old static fallback');assert.equal((await f.call('/mcp')).status,404);
  assert.equal((await f.call('/api/access-grants','POST',{},'owner',{Origin:'https://other.test'})).status,403);
  const app=createApp({now:f.now});const unauth=await app.fetch(new Request('https://peakfade.test/api/access-grants',{headers:{Authorization:'Bearer '+key.key}}),{DB:f.db,AUTH_MODE:'own'});assert.equal(unauth.status,401);
  assert.equal(f.rows('api_usage_daily').length,0);
});
test('production API core is on and admits an authorized request',async t=>{
  const f=fixture(t),key=await f.create();assert.equal(API_REQUEST_CORE_ENABLED,true);
  assert.equal((await apiRequestCore({db:f.db,request:f.request(key.key),now:f.now,operation:{method:'GET',path:'/v1/contexts'}})).status,200);
});
for(const mode of ['access','own'])for(const enabled of [false,true])test(`whole app ${mode} mode propagates API ${enabled?'on':'off'} to owner, coach and metric preferences`,async t=>{
  const f=fixture(t),link=f.link(),tokens={owner:'a'.repeat(64),coach:'c'.repeat(64)};
  for(const [uid,token] of Object.entries(tokens))f.db.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(token),uid,NOW+86400000);
  const app=createApp({...(enabled?{}:{apiEnabled:false}),now:f.now,authenticate:async request=>({email:request.headers.get('X-Test-Actor')+'@example.test',verified:true})});
  const call=(path,actor='owner',context)=>app.fetch(new Request('https://app.peakfade.com/api/'+path,{method:path.startsWith('metric-preferences')?'PUT':'GET',headers:{'X-Test-Actor':actor,...(mode==='own'?{Cookie:sessionCookie(tokens[actor])}:{}),...(context?{'X-Peakfade-Context':context}:{}),...(path.startsWith('metric-preferences')?{'Content-Type':'application/json'}:{})},...(path.startsWith('metric-preferences')?{body:'{"source_id":null}'}:{})}),{DB:f.db,AUTH_MODE:mode});
  for(const [actor,context] of [['owner',undefined],['coach','coach:'+link]]){
    const response=await call('bootstrap',actor,context);assert.equal(response.status,200);assert.equal((await response.json()).api_enabled,enabled);
  }
  assert.equal((await call('metric-preferences/main')).status,enabled?200:404);
  assert.equal((await call('metric-preferences/main','coach','coach:'+link)).status,403);
  assert.equal(f.rows('api_usage_daily').length,0);
});
test('whole app off switch blocks REST reads and writes before storage or app authentication',async()=>{
  const app=createApp({apiEnabled:false,authenticate:()=>assert.fail('API host cannot authenticate an app session')});
  const env={get DB(){assert.fail('Off API cannot access storage');},get ASSETS(){assert.fail('API host cannot serve assets');}};
  for(const [method,path] of [['GET','/v1/contexts'],['POST','/v1/subjects/self/records/weights'],['PUT','/v1/subjects/self/imports/daily'],['DELETE','/v1/subjects/self/records/weights/example']])assert.equal((await app.fetch(new Request('https://api.peakfade.com'+path,{method}),env)).status,404);
});
test('rights UI reverts failures, reads back conflicts/unknown results, never retries a mutation, and clears show-once memory',async()=>{
  const row={id:'key',version:1,name:'Example',can_read:0,can_write:1,can_delete:0,people:[],used:0,limited:0};
  for(const status of [400,409,undefined]){
    const state=keyUIState({grants:[row]}),calls=[];const controller=keyController({state,redraw:()=>{},api:async(path,method)=>{calls.push([path,method]);if(method)throw Object.assign(new Error('Save failed'),{status});return {grants:[{...row,version:2}]};}});
    await controller.rights('key','can_read',true);assert.equal(state.model.grants[0].can_read,0);assert.ok(state.rowErrors.key);assert.equal(calls.filter(c=>c[1]).length,1);assert.equal(calls.length,status===400?1:2);
  }
  const state=keyUIState({grants:[]}),controller=keyController({state,redraw:()=>{},api:async(_,method)=>method?{key:'pfk_DEMO_NOT_A_REAL_KEY'}:{grants:[row]}});
  await controller.create({name:'Example',can_read:true,can_write:false,can_delete:false,people:['self']});assert.equal(state.mode,'once');await controller.action('done');assert.equal(state.once,null);assert.equal(state.onceDetails,null);
  const failed=keyUIState({error:'Unavailable'}),disabled=keyController({state:failed,redraw:()=>{},api:()=>assert.fail('Unavailable data cannot mutate')});
  await disabled.action('create');await disabled.create({});assert.equal(failed.mode,'list');assert.match(renderKeySettings(failed),/Access is unavailable until reloaded/);assert.doesNotMatch(renderKeySettings(failed),/No keys or AI connections yet/);
  for(const body of [{active:0},{active:false},{delete:true},{action:'archive'},{action:'unknown'}])assert.equal(classifyOperation({method:'PUT',path:'/v1/subjects/self/records/sites/id',body}).id,'Z');
});
test('usage, last-use, expiry and access events use Settings zone and 12/24 clock',()=>{
  const row={id:'k',name:'Example',people:[],can_read:1,used:2000,limited:1,last_used_at:NOW,expires_at:NOW+86400000};
  const state=keyUIState({grants:[row],usage:{used:2000,remaining:0,reset_at:'2026-11-16T23:00:00Z'},counters:{minute:10,hour:20},last_limit:{at:NOW,windows:4,name:'Example'}});
  const copenhagen=renderKeySettings(state,{timezone:'Europe/Copenhagen',time_format:'24'}),newYork=renderKeySettings(state,{timezone:'America/New_York',time_format:'12'});
  assert.match(copenhagen,/resets at 00:00/);assert.match(newYork,/resets at 6:00 pm/);assert.match(copenhagen,/Daily limit reached/);assert.match(newYork,/The Peakfade app works normally/);assert.doesNotMatch(copenhagen,/Connect AI<\/button>/);
});
test('migration 0022 leaves existing data and old schemas unchanged',t=>{
  const db=database({apiAccess:false});t.after(()=>db.close());db.sqlite.exec("INSERT INTO users(user_id,email) VALUES('old','old@example.test')");
  const schema=db.sqlite.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const before=db.sqlite.prepare('SELECT * FROM users').all();db.sqlite.exec(readFileSync(new URL('../migrations/0022_api_access.sql',import.meta.url),'utf8'));
  assert.deepEqual(db.sqlite.prepare('SELECT * FROM users').all(),before);for(const s of schema)assert.deepEqual(db.sqlite.prepare('SELECT type,name,sql FROM sqlite_master WHERE name=?').get(s.name),s);
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('actual shared usage reconciles across keys, a domain denial still costs one, and delayed requests cannot reopen UTC windows',async t=>{
  const f=fixture(t),a=await f.create('owner',{can_read:false,can_write:true}),b=await f.create();
  for(let i=0;i<5;i++)assert.equal((await f.admit(i%2?a.key:b.key)).status,200);
  const credential=await lookupKey(f.db,a.key,NOW);assert.equal((await authorizeApiOperation(f.db,credential,API_OPERATIONS.R1,'self',NOW)).status,403);
  assert.equal(f.rows('api_usage_daily').reduce((n,r)=>n+r.admitted,0),5);assert.equal(f.rows('api_rate_accounts')[0].day_count,5);
  f.set(NOW+3600000);await f.admit(a.key);const rate=f.rows('api_rate_accounts')[0];
  f.set(NOW);await f.admit(b.key);const delayed=f.rows('api_rate_accounts')[0];assert.equal(delayed.minute_start,rate.minute_start);assert.equal(delayed.hour_start,rate.hour_start);assert.equal(delayed.minute_count,2);assert.equal(delayed.hour_count,2);
});
test('permission revocation before the serialized admission aborts without spending quota or logging key material',async t=>{
  const logs=[];for(const level of ['log','warn','error'])t.mock.method(console,level,(...args)=>logs.push(args.join(' ')));
  const f=fixture(t),key=await f.create(),batch=f.db.batch;let injected=false;
  f.db.batch=items=>{if(!injected&&items.length===7){injected=true;f.db.sqlite.prepare('DELETE FROM api_key_secrets WHERE grant_id=?').run(key.id);}return batch(items);};
  const r=await f.admit(key.key);assert.equal(r.status,503);assert.equal(f.rows('api_usage_daily').length,0);assert.equal(f.rows('api_rate_accounts').length,0);assert.ok(!logs.join('\n').includes(key.key));
  assert.equal((await f.admit(key.key)).status,401);
});
test('failed Settings transaction preserves quota, all per-key window metadata and the saved time zone',async t=>{
  const f=fixture(t),key=await f.create();await f.admit(key.key);
  const before=[f.rows('api_rate_accounts'),f.rows('api_usage_daily')];
  f.db.sqlite.exec("CREATE TRIGGER block_zone BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT,'synthetic zone failure'); END");
  assert.equal((await f.call('/api/settings','PUT',{timezone:'Pacific/Auckland',time_format:'24'})).status,500);
  assert.deepEqual([f.rows('api_rate_accounts'),f.rows('api_usage_daily')],before);assert.equal(f.rows('settings').find(r=>r.user_id==='owner').timezone,'Europe/Copenhagen');
});
test('app management has a live own-session positive control and never consumes API usage',async t=>{
  const f=fixture(t),token='b'.repeat(64);f.db.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(token),'owner',NOW+86400000);
  const app=createApp({now:f.now}),r=await app.fetch(new Request('https://peakfade.test/api/access-grants',{headers:{Cookie:sessionCookie(token)}}),{DB:f.db,AUTH_MODE:'own'});
  assert.equal(r.status,200);assert.equal((await r.json()).usage.used,0);assert.equal(f.rows('api_usage_daily').length,0);
});
test('round 2 creation requires a permission, but existing keys can be paused and resumed',async t=>{
  const f=fixture(t),body={name:'Paused at creation',can_read:false,can_write:false,can_delete:false,people:['self']};
  const denied=await f.call('/api/access-grants','POST',body);assert.equal(denied.status,400);assert.equal(denied.body.error,'Choose at least one permission.');
  assert.equal(f.rows('api_grants').length,0);assert.equal(f.rows('api_key_secrets').length,0);assert.equal(f.rows('api_access_events').length,0);
  for(let mask=1;mask<8;mask++)await f.create('owner',{can_read:!!(mask&1),can_write:!!(mask&2),can_delete:!!(mask&4)});
  const row=f.rows('api_grants')[0],paused=await f.call('/api/access-grants/'+row.id,'PUT',{version:1,can_read:false,can_write:false,can_delete:false});
  assert.equal(paused.status,200);assert.match(renderKeySettings(keyUIState(paused.body),{timezone:'Europe/Copenhagen',time_format:'24'},{now:NOW}),/Paused: no permissions/);
  assert.equal((await f.call('/api/access-grants/'+row.id,'PUT',{version:2,can_read:false,can_write:true,can_delete:false})).status,200);
});
test('round 2 empty-permission error is inline, preserves the draft and sends no mutation',async()=>{
  const state=keyUIState({available_people:[{context:'self',label:'Your data'}]}),controller=keyController({state,redraw:()=>{},api:()=>assert.fail('No request for an invalid draft')});
  await controller.create({name:'Keep this name',can_read:false,can_write:false,can_delete:false,people:['self'],expiry_date:'2026-12-01'});
  assert.equal(state.mode,'create');assert.equal(state.createError,'Choose at least one permission.');
  const html=renderKeySettings(state,{timezone:'Europe/Copenhagen',time_format:'24'},{now:NOW});
  assert.match(html,/<form data-key-form>[\s\S]*Choose at least one permission\.[\s\S]*<\/form>/);assert.match(html,/value="Keep this name"/);assert.match(html,/value="2026-12-01"/);assert.doesNotMatch(html,/name="can_(?:read|write|delete)" checked/);
  // i18n-4-2: the server's refusal carries its code, which the form reads (no longer its words).
  const rejected=keyController({state,redraw:()=>{},api:async()=>{throw Object.assign(new Error('Choose at least one permission.'),{status:400,code:'no_permission'});}});
  await rejected.create({...state.draft,can_write:true});assert.equal(state.mode,'create');assert.equal(state.createError,'Choose at least one permission.');assert.equal(state.error,'');
});
test('round 2 timestamps name the zone once, omit current year and use plain limit wording',()=>{
  const data=apiKeysFixture('with-keys'),render=()=>renderKeySettings(data.api_keys,data.settings,{now:API_KEYS_NOW});let html=render();
  assert.doesNotMatch(html,/Europe\/Copenhagen/);assert.match(html,/Times are in Copenhagen[^<]*\./);assert.match(html,/Last used: 16 Nov, 12:42/);assert.match(html,/1,628 remaining today\./);assert.doesNotMatch(html,/17 Nov 2026, 00:00|Last limit:|Triggered by/);
  assert.match(html,/Used includes requests within your allowance, even if they returned an error\. Refused means a limit stopped the request; it did not use your allowance\./);
  data.api_keys.model.grants[0].last_used_at=Date.parse('2025-11-16T11:42Z');assert.match(render(),/Last used: 16 Nov 2025, 12:42/);
  for(const [windows,label] of [[1,'Minute'],[2,'Hourly'],[4,'Daily'],[3,'Minute and hourly'],[7,'Minute, hourly and daily']]){
    data.api_keys.model.last_limit={windows,at:API_KEYS_NOW,name:'Daily review'};
    assert.match(render(),new RegExp(label+' limit'+(windows===3||windows===7?'s':'')+' reached at 12:42 by Daily review\\.'));
  }
  data.api_keys.model.last_limit.at=Date.parse('2026-11-15T11:42Z');assert.match(render(),/reached at 15 Nov, 12:42 by Daily review/);
  data.settings={timezone:'America/New_York',time_format:'12'};data.api_keys.model.grants[0].last_used_at=Date.parse('2027-01-01T00:30Z');
  html=renderKeySettings(data.api_keys,data.settings,{now:Date.parse('2027-01-01T01:00Z')});assert.match(html,/Last used: 31 Dec, 7:30 pm/);
});
test('round 2 expiry labels and fixtures agree with whole local days and shared usage',()=>{
  for(const kind of ['empty','with-keys','limit-reached','expired']){
    const data=apiKeysFixture(kind),m=data.api_keys.model;
    assert.equal(m.grants.reduce((n,g)=>n+g.used,0),m.usage.used);assert.ok(m.counters.minute<=m.counters.hour&&m.counters.hour<=m.usage.used);
    assert.equal(new Set(m.grants.map(g=>g.display_suffix)).size,m.grants.length);
    if(kind==='empty')assert.deepEqual(m.counters,{minute:0,hour:0});
    if(kind==='expired'){const g=m.grants[0];assert.equal(g.expires_at,Date.parse('2026-11-15T23:00Z'));assert.ok(g.last_used_at<g.expires_at);assert.equal(g.used,0);}
  }
  const active=apiKeysFixture('with-keys'),expired=apiKeysFixture('expired');
  assert.match(renderKeySettings(active.api_keys,active.settings,{now:API_KEYS_NOW}),/Expires: 1 Dec 2026, end of day/);
  const html=renderKeySettings(expired.api_keys,expired.settings,{now:API_KEYS_NOW});assert.match(html,/Expired: 15 Nov 2026/);assert.doesNotMatch(html,/Expired: 16 Nov|Expires: 16 Nov|Expired: 15 Nov 2026, end of day/);
});
test('round 2 show-once summary survives readback failure and clears with the secret',async()=>{
  for(const failRead of [false,true]){
    const data=apiKeysFixture('empty'),state=data.api_keys,calls=[],values={name:'Morning Shortcut',can_read:false,can_write:true,can_delete:false,people:['self','coach:example'],expiry_date:'2026-12-01'};
    const controller=keyController({state,redraw:()=>{},api:async(_,method)=>{calls.push(method);if(method)return {id:'new-key',key:'pfk_DEMO_NOT_A_REAL_KEY'};if(failRead)throw new Error('Read unavailable');return state.model;}});
    await controller.create(values);const html=renderKeySettings(state,data.settings,{now:API_KEYS_NOW});
    assert.match(html,/<dt>Name<\/dt><dd>Morning Shortcut<\/dd>/);assert.match(html,/<dt>Permissions<\/dt><dd>Write<\/dd>/);assert.match(html,/<dt>Whose data<\/dt><dd>Your data and Morgan<\/dd>/);assert.match(html,/<dt>Expiry<\/dt><dd>1 Dec 2026, end of day<\/dd>/);
    assert.equal(calls.filter(Boolean).length,1);await controller.action('done');assert.equal(state.once,null);assert.equal(state.onceDetails,null);
  }
});
test('round 2 confirmation belongs to its key row and spacing stays scoped to keys',()=>{
  const data=apiKeysFixture('remove'),html=renderKeySettings(data.api_keys,data.settings,{now:API_KEYS_NOW});
  const selected=html.match(/<article class="key-row" data-key-row="example">[\s\S]*?<\/article>/)[0],other=html.match(/<article class="key-row" data-key-row="reader">[\s\S]*?<\/article>/)[0];
  assert.match(selected,/aria-label="Confirm key removal"/);assert.match(selected,/class="danger" data-key-action="confirm-remove"/);assert.doesNotMatch(other,/Confirm key removal/);assert.equal((html.match(/Confirm key removal/g)??[]).length,1);
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');assert.match(css,/\.api-keys \.key-create-actions\{margin-bottom:16px\}/);assert.match(css,/@media\(max-width:1100px\)\{\.api-keys \.key-row\{[^}]*row-gap:8px/);assert.match(css,/\.api-keys \.key-row p,\.api-keys \.key-row \.key-rights\{margin:0\}/);
});
test('round 2 coach explanation needs an active coach and the enabled preview opens its access event',()=>{
  const empty=apiKeysFixture('empty'),off=apiKeysFixture('coach-off'),on=apiKeysFixture('coach-on'),render=d=>renderCoachSettings(d.coaching,d.settings,{now:API_KEYS_NOW,apiEnabled:true});
  assert.doesNotMatch(render(empty),/Turning API\/AI access off/);assert.match(render(off),/Turning API\/AI access off/);
  const html=render(on);assert.match(html,/<details open><summary>Recent access changes<\/summary>/);assert.match(html,/16 Nov, 12:42 · You allowed API\/AI access for Taylor\./);
});
test('new preview states cover phone/laptop and both themes with real renderers, inert controls and no recoverable example secret',()=>{
  assert.equal(API_KEYS_VARIANTS.length,52);
  const directory=new URL('../../preview/',import.meta.url);assert.equal(readdirSync(directory).length,2430);
  for(const variant of API_KEYS_VARIANTS){
    const html=readFileSync(new URL(variant.name+'.html',directory),'utf8');assert.match(html,new RegExp('--preview-width:'+variant.width+'px'));assert.match(html,new RegExp('data-theme="'+variant.theme+'"'));
    assert.equal((html.match(/<h1\b/g)??[]).length,1);assert.doesNotMatch(html,/<script\b|<form\b|\b(?:vh|dvh|vw)\b|position\s*:\s*(fixed|sticky)/);
    if(variant.kind==='disabled')assert.doesNotMatch(html,/Keys and AI connections|Allow API\/AI access|data-coach-api-toggle/);
    else if(variant.kind.startsWith('history')){assert.match(html,/via Morning Shortcut &lt;demo&gt;/);assert.match(html,/Deleted values were removed after 30 days/);}
    else assert.match(html,/Keys and AI connections/);assert.doesNotMatch(html,/>Connect AI<\/button>/);
    if(variant.kind==='show-once'){assert.match(html,/pfk_DEMO_NOT_A_REAL_KEY/);assert.match(html,/key-facts/);assert.match(html,/1 Dec 2026, end of day/);}else assert.doesNotMatch(html,/pfk_/);
    if(variant.kind==='coach-on'){assert.match(html,/data-coach-api-toggle="example-link" checked/);assert.match(html,/<details open>/);assert.match(html,/You allowed API\/AI access for Taylor\./);}
    if(variant.kind==='coach-off')assert.doesNotMatch(html,/data-coach-api-toggle="example-link" checked/);
    if(variant.kind==='with-keys')assert.match(html,/Paused: no permissions/);
    if(variant.kind==='empty'){assert.match(html,/This minute: 0 of 100/);assert.match(html,/This hour: 0 of 1,000/);}
    if(variant.kind==='expired')assert.match(html,/Expired: 15 Nov 2026/);
  }
  const data=apiKeysFixture('create'),html=renderKeySettings(data.api_keys,data.settings);assert.doesNotMatch(html,/name="can_delete" checked/);
});
