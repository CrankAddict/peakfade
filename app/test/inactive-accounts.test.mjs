import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { recordActivity,inactiveAfter,DAY_MS } from '../server/activity.js';
import { runInactiveAccounts,MAIL_LEASE_MS,RETENTION_CRON,RETENTION_FALLBACK_CRON,RETENTION_RUN_BUDGET } from '../server/inactive-accounts.js';
import { subrequestBudget,runReminders,reminderSubrequestBudget } from '../server/reminders.js';
import { inactiveEmail,SENDERS,HELP_LINE,sendInactiveEmail } from '../server/email.js';
import { hash,codeHash,sessionCookie } from '../server/own-login.js';
import { deleteData,ACCOUNT_DELETE_TABLES } from '../server/delete-data.js';
import { createActivityReporter } from '../public/lib/session.js';
import { formatTime } from '../public/lib/time.js';
import { INACTIVE_VARIANTS } from '../scripts/inactive-account-fixtures.mjs';
import { admitKeyRequest } from '../server/api-core.js';
import { API_TABLE_POLICIES } from '../server/api-access-lifecycle.js';
import { GARMIN_ENABLED,GARMIN_LIMITS } from '../server/garmin/core.js';

const RELEASE=Date.parse('2026-11-16T12:00:00Z'),DUE=inactiveAfter(RELEASE),FIRST=DUE-30*DAY_MS;
const accepted=()=>Response.json({data:{succeeded:1,failed:0,failures:[]}});
const rejected=()=>Response.json({data:{succeeded:0,failed:1,failures:['Synthetic refusal']}});
const insert=(db,table,row)=>{const keys=Object.keys(row);db.sqlite.prepare(`INSERT INTO ${table}(${keys}) VALUES(${keys.map(()=>'?')})`).run(...Object.values(row));};
function meter(base,transport,limit=45) {
  let count=0;const originals=new WeakMap();
  const spend=()=>{count++;assert.ok(count<=limit,`Exceeded ${limit}: ${count}`);};
  const wrap=raw=>{
    const out={bind:(...args)=>wrap(raw.bind(...args))};originals.set(out,raw);
    for(const method of ['first','all','run'])out[method]=(...args)=>{spend();return raw[method](...args);};return out;
  };
  return {get count(){return count;},db:{prepare:sql=>wrap(base.prepare(sql)),batch:rows=>{spend();return base.batch(rows.map(r=>originals.get(r)??r));}},fetcher:(...args)=>{spend();return transport(...args);}};
}
function fixture(t,{backup=true,provider=accepted}={}) {
  const DB=database();t.after(()=>DB.close());let at=RELEASE;
  // Serialize complete D1 transactions, including deliberately overlapping runs.
  const batch=DB.batch.bind(DB);let tail=Promise.resolve();DB.batch=ops=>{const result=tail.then(()=>batch(ops));tail=result.catch(()=>{});return result;};
  insert(DB,'users',{user_id:'a',email:'alex@example.test'});insert(DB,'settings',{user_id:'a',timezone:'Europe/Copenhagen',time_format:'12'});
  if(backup)insert(DB,'account_backup_emails',{user_id:'a',email:'backup@example.test',confirmed_at:RELEASE});
  const messages=[],logs=[];
  const transport=async(url,init)=>{messages.push({at,mail:JSON.parse(init.body)});return provider(url,init);};
  const env={DB,AUTH_MODE:'own',SMTP2GO_API_KEY:'synthetic-only',COACH_APP_ROOT:'https://peakfade.test/',TURNSTILE_SECRET:'synthetic',TURNSTILE_SITE_KEY:'synthetic'};
  const rows=table=>DB.sqlite.prepare(`SELECT * FROM ${table}`).all().map(r=>({...r}));
  return {DB,env,messages,logs,rows,now:()=>at,set:v=>{at=v;},transport,
    async tick({limit=45}={}){
      const m=meter(DB,transport,limit),budget=subrequestBudget(m.db,m.fetcher,limit),config={...env,DB:m.db};
      const retention=await runInactiveAccounts(config,{budget,now:()=>at,fetcher:m.fetcher,log:s=>logs.push(JSON.parse(s))});
      assert.equal(budget.used,m.count);assert.ok(retention.budget_used<=8);assert.equal(retention.errors,0,JSON.stringify(retention));
      return {retention,total:m.count};
    },
    async prime(){await this.tick();at=FIRST;return this.tick();},
    async request(path,{token,body,method=body===undefined?'GET':'POST',actor,headers={}}={}){
      const app=createApp({now:()=>at,authenticate:async()=>({email:actor??'alex@example.test',verified:true}),loginFetch:transport,accountFetch:transport});
      const response=await app.fetch(new Request('https://peakfade.test'+path,{method,headers:{'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1',...(token?{Cookie:sessionCookie(token)}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),{...env,...(actor?{AUTH_MODE:'access'}:{}),ASSETS:{fetch:async()=>new Response('<html>shell</html>',{headers:{'Content-Type':'text/html'}})}});
      return {response,status:response.status,data:await response.clone().json().catch(()=>null)};
    },
    async session(){const token='a'.repeat(64);insert(DB,'login_sessions',{token_hash:await hash(token),user_id:'a',expires_at:at+DAY_MS});return token;},
  };
}
test('0021 preserves every old column and row; no account is dated from migration time',t=>{
  const db=database({retention:false});t.after(()=>db.close());
  insert(db,'users',{user_id:'old',email:'old@example.test'});insert(db,'settings',{user_id:'old'});
  const tables=db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name);
  const columns=Object.fromEntries(tables.map(n=>[n,db.sqlite.prepare(`PRAGMA table_info(${n})`).all().map(c=>c.name)]));
  const before=Object.fromEntries(tables.map(n=>[n,db.sqlite.prepare(`SELECT * FROM ${n}`).all()]));
  db.sqlite.exec(readFileSync(new URL('../migrations/0021_inactive_accounts.sql',import.meta.url),'utf8'));
  for(const name of tables)assert.deepEqual(db.sqlite.prepare(`SELECT ${columns[name]} FROM ${name}`).all(),before[name],name);
  assert.equal(db.sqlite.prepare('SELECT last_active_at FROM users').get().last_active_at,null);
  assert.equal(db.sqlite.prepare('SELECT activated_at FROM retention_release').get().activated_at,null);
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('daily write guard is durable across requests, UTC midnight and backwards clock',async t=>{
  const h=fixture(t);h.DB.sqlite.exec('CREATE TABLE activity_writes(n); CREATE TRIGGER count_activity AFTER UPDATE OF last_active_at ON users BEGIN INSERT INTO activity_writes VALUES(1); END;');
  await recordActivity(h.DB,'a',RELEASE);await recordActivity(h.DB,'a',RELEASE+1);await recordActivity(h.DB,'a',RELEASE-1);
  assert.equal(h.rows('activity_writes').length,1);assert.equal(h.rows('users')[0].last_active_at,RELEASE);
  const midnight=(Math.floor(RELEASE/DAY_MS)+1)*DAY_MS;
  await recordActivity(h.DB,'a',midnight-1);assert.equal(h.rows('activity_writes').length,1);
  assert.ok(h.rows('users')[0].inactive_after>=Date.UTC(2028,10,16,23,59,59,999));
  await recordActivity(h.DB,'a',midnight);assert.equal(h.rows('activity_writes').length,2);
  assert.equal(h.rows('users')[0].inactive_after,inactiveAfter(midnight));
  assert.equal(inactiveAfter(Date.parse('2028-02-28T23:59Z')),Date.parse('2030-03-01T00:00Z'));
  assert.equal(inactiveAfter(Date.parse('2028-02-29T23:59:59.999Z')),Date.parse('2030-03-02T00:00Z'));
  assert.equal(inactiveAfter(Date.parse('2028-03-01T00:00Z')),Date.parse('2030-03-02T00:00Z'));
});
test('activation after migration protects pre-existing and newly active accounts for two full years',async t=>{
  const h=fixture(t);await recordActivity(h.DB,'a',RELEASE-600000);
  await h.tick();assert.equal(h.rows('retention_release')[0].activated_at,RELEASE);
  h.set(FIRST-1);await h.tick();assert.equal(h.messages.length,0);assert.equal(h.rows('users').length,1);
  h.set(FIRST);await h.tick();assert.equal(h.messages.length,2);assert.ok(h.rows('account_retention')[0].deletion_at>=DUE);
  h.set(DUE-1);await h.tick();assert.equal(h.rows('users').length,1);
});
test('bounded lazy activation drains existing accounts without touching their old columns',async t=>{
  const h=fixture(t,{backup:false});for(let i=0;i<204;i++)insert(h.DB,'users',{user_id:'u'+i,email:`u${i}@example.test`});
  await h.tick();assert.equal(h.rows('users').filter(u=>u.inactive_after!==null).length,100);
  await h.tick();assert.equal(h.rows('users').filter(u=>u.inactive_after!==null).length,200);
  await h.tick();assert.equal(h.rows('users').filter(u=>u.inactive_after===DUE).length,205);
  assert.ok(h.rows('users').every(u=>u.last_active_at===null));
});
test('30 then 7 day warnings reach both addresses once; deadlines move only later and deletion is final',async t=>{
  const h=fixture(t);const first=await h.prime();assert.equal(first.total,7);assert.equal(h.messages.length,2);
  assert.deepEqual(h.messages.map(x=>x.mail.to[0]).sort(),['alex@example.test','backup@example.test']);
  const promised=h.rows('account_retention')[0].deletion_at;assert.equal(h.rows('account_retention')[0].stage,7);
  for(let i=0;i<3;i++)await h.tick();assert.equal(h.messages.length,2);
  const warningAt=h.rows('users')[0].retention_check_at;
  h.set(warningAt-1);await h.tick();assert.equal(h.messages.length,2);
  h.set(warningAt);await h.tick();assert.equal(h.messages.length,4);
  const final=h.rows('account_retention')[0].deletion_at;assert.equal(final,promised);assert.equal(h.rows('account_retention')[0].stage,0);
  for(const message of h.messages)assert.ok(final>=message.at+(message.mail.subject.startsWith('Reminder:')?7:30)*DAY_MS);
  h.set(final-1);await h.tick();assert.equal(h.rows('users').length,1);
  h.set(final);assert.equal((await h.tick()).retention.deleted,1);assert.equal(h.rows('users').length,0);
  for(const table of ACCOUNT_DELETE_TABLES)assert.equal(h.rows(table).length,0,table);
  await h.tick();assert.equal(h.messages.length,4);assert.equal(h.rows('retention_release').length,1);
});
test('inactive deletion removes populated key and link rows while retaining another account keys and usage',async t=>{
  const h=fixture(t),token=await h.session(),link=crypto.randomUUID();
  insert(h.DB,'users',{user_id:'b',email:'other@example.test',inactive_after:DUE+365*DAY_MS,retention_check_at:DUE+365*DAY_MS});
  insert(h.DB,'settings',{user_id:'b',timezone:'UTC'});
  insert(h.DB,'coach_links',{id:link,owner_id:'a',coach_id:'b',shared_name:'Alex',private_label:'Coach',can_plan:0,picker_code:'ABCD',actor_ref:'WXYZ',created_at:RELEASE});
  insert(h.DB,'coach_api_permissions',{link_id:link,allow_api:1,updated_at:RELEASE});
  const body={name:'Example',can_read:true,can_write:false,can_delete:false,people:['self']};
  const a=await h.request('/api/access-grants',{token,body}),b=await h.request('/api/access-grants',{actor:'other@example.test',body:{...body,people:['self','coach:'+link]}});
  assert.equal(a.status,200);assert.equal(b.status,200);
  for(const key of [a.data.key,b.data.key])assert.equal((await admitKeyRequest({db:h.DB,now:h.now,request:new Request('https://offline.invalid',{headers:{Authorization:'Bearer '+key}})})).status,200);
  h.DB.sqlite.prepare('UPDATE users SET inactive_after=?,retention_check_at=? WHERE user_id=?').run(DUE+365*DAY_MS,DUE+365*DAY_MS,'b');
  insert(h.DB,'api_write_receipts',{grant_id:a.data.id,user_id:'a',request_key:'synthetic',digest:'value-free',context:'self',authority:'old',expires_at:DUE+365*DAY_MS,outcome_json:'{"saved":true}'});
  insert(h.DB,'api_health_audit',{user_id:'a',id:'audit',request_id:'synthetic',actor_id:'a',actor_kind:'api_key',actor_label:'Example',grant_id:a.data.id,occurred_at:RELEASE,action:'created',entity_kind:'weights',entity_id:'removed',after_json:'{"kg":81}',visibility:'shared'});
  // OAuth populations and scheduler erasure are exercised in oauth-lifecycle.test.mjs.
  for(const table of Object.keys(API_TABLE_POLICIES).filter(t=>t!=='api_write_context'&&!t.startsWith('api_oauth_')))assert.ok(h.rows(table).length>0,table);
  assert.equal(h.rows('api_write_context').length,0,'No committed pending mutation context');
  const other=h.rows('api_grants').find(g=>g.id===b.data.id),usage=h.rows('api_usage_daily').find(g=>g.grant_id===b.data.id);
  await h.prime();h.set(h.rows('users').find(u=>u.user_id==='a').retention_check_at);await h.tick();
  h.set(h.rows('account_retention')[0].deletion_at);assert.equal((await h.tick()).retention.deleted,1);
  assert.deepEqual(h.rows('users').map(u=>u.user_id),['b']);assert.deepEqual(h.rows('api_grants'),[other]);
  assert.deepEqual(h.rows('api_usage_daily'),[usage]);assert.equal(h.rows('api_key_secrets').length,1);assert.equal(h.rows('api_key_secrets')[0].grant_id,b.data.id);
  assert.deepEqual(h.rows('api_grant_subjects').map(s=>[s.grant_id,s.context]),[[b.data.id,'self']]);
  assert.equal(h.rows('coach_api_permissions').length,0);assert.deepEqual(h.rows('api_rate_accounts').map(r=>r.actor_id),['b']);assert.ok(h.rows('api_access_events').every(e=>e.user_id==='b'&&e.link_id===null));
  assert.deepEqual(h.DB.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('outage before either warning shifts the date and preserves the full lead for both stages',async t=>{
  const h=fixture(t);await h.tick();h.set(DUE+10*DAY_MS);await h.tick();
  let date=h.rows('account_retention')[0].deletion_at;assert.ok(date>=h.now()+30*DAY_MS);
  h.set(date+14*DAY_MS);await h.tick();const revised=h.rows('account_retention')[0].deletion_at;
  assert.ok(revised>=h.now()+7*DAY_MS);assert.ok(revised>date);assert.equal(h.rows('users').length,1);
});
for(const route of ['/api/settings','/api/export/data.json','/api/coach-context','/','/index.html','/styles.css','/login'])test(`authenticated ${route} cancels both warning markers and resets inactivity`,async t=>{
  const h=fixture(t);await h.prime();const token=await h.session();h.set(h.now()+1000);
  const result=await h.request(route,{token});assert.equal(result.status,200);
  assert.equal(h.rows('account_retention').length,0);assert.equal(h.rows('account_retention_mail').length,0);
  assert.equal(h.rows('users')[0].last_active_at,h.now());assert.equal(h.rows('users')[0].inactive_after,inactiveAfter(h.now()));
  await h.tick();assert.equal(h.messages.length,2);
  if(route.endsWith('data.json')){assert.equal(result.data.format_version,10);assert.doesNotMatch(JSON.stringify(result.data),/last_active_at|inactive_after|retention_check_at|account_retention/);}
});
test('successful settings write and sign-out count; failed unauthenticated read does not',async t=>{
  const h=fixture(t);await h.prime();assert.equal((await h.request('/api/settings')).status,401);assert.equal(h.rows('account_retention').length,1);
  const token=await h.session();assert.equal((await h.request('/api/settings',{token,method:'PUT',body:{timezone:'UTC',time_format:'24',theme:'system',weight_unit:'kg'}})).status,200);
  assert.equal(h.rows('account_retention').length,0);h.set(h.now()+DAY_MS);
  assert.equal((await h.request('/api/auth/sign-out',{token,body:{}})).status,200);assert.equal(h.rows('users')[0].last_active_at,h.now());
});
for(const address of ['alex@example.test','backup@example.test'])test(`verified sign-in at ${address} cancels a pending cycle without needing bootstrap`,async t=>{
  const h=fixture(t);await h.prime();const code='123456',id='synthetic';
  insert(h.DB,'login_codes',{email:address,code_id:id,code_hash:await codeHash(h.env,address,id,code),expires_at:h.now()+600000});
  const wrong=await h.request('/api/auth/verify-code',{body:{email:address,code:'000000'}});assert.equal(wrong.status,400);assert.equal(h.rows('account_retention').length,1);
  assert.equal((await h.request('/api/auth/verify-code',{body:{email:address,code}})).data.signed_in,true);
  assert.equal(h.rows('account_retention').length,0);assert.equal(h.rows('users')[0].last_active_at,h.now());
});
for(const action of ['inspect','restore','recovery'])test(`valid emailed ${action} capability counts; invalid proof does not`,async t=>{
  const h=fixture(t);await h.prime();const token='b'.repeat(64);
  insert(h.DB,'account_email_undo',{user_id:'a',token_hash:await hash(token),old_email:'old@example.test',new_email:'alex@example.test',created_at:h.now()-1000,expires_at:h.now()+DAY_MS});
  assert.equal((await h.request('/api/account-undo',{body:{action:'restore',token:'c'.repeat(64)}})).data.state,'expired');assert.equal(h.rows('account_retention').length,1);
  if(action==='recovery'){
    insert(h.DB,'login_codes',{email:'old@example.test',code_id:'recovery',code_hash:await codeHash(h.env,'old@example.test','recovery','123456'),expires_at:h.now()+600000});
    const result=await h.request('/api/auth/verify-code',{body:{email:'old@example.test',code:'123456'}});assert.ok(result.data.recovery);assert.equal(result.data.signed_in,false);
  }else assert.equal((await h.request('/api/account-undo',{body:{action,token}})).data.state,action==='inspect'?'valid':'restored');
  assert.equal(h.rows('account_retention').length,0);assert.equal(h.rows('users')[0].last_active_at,h.now());
});
test('Access reads and coach reads/writes credit only the authenticated coach',async t=>{
  const h=fixture(t);await h.prime();insert(h.DB,'users',{user_id:'coach',email:'coach@example.test'});insert(h.DB,'settings',{user_id:'coach'});
  const link='11111111-1111-4111-8111-111111111111';
  insert(h.DB,'coach_links',{id:link,owner_id:'a',coach_id:'coach',shared_name:'Alex',can_plan:1,actor_ref:'AB34',picker_code:'AB12',created_at:RELEASE});
  for(const path of ['/api/bootstrap','/api/settings'])assert.equal((await h.request(path,{actor:'coach@example.test',headers:{'X-Peakfade-Context':'coach:'+link}})).status,200);
  assert.equal(h.rows('users').find(u=>u.user_id==='coach').last_active_at,h.now());assert.equal(h.rows('users').find(u=>u.user_id==='a').last_active_at,null);assert.equal(h.rows('account_retention').length,1);
  // A denied owner-only write is still the coach's action, never the subject's.
  assert.equal((await h.request('/api/settings',{actor:'coach@example.test',headers:{'X-Peakfade-Context':'coach:'+link},method:'PUT',body:{timezone:'UTC'}})).status,403);
  assert.equal(h.rows('account_retention').length,1);
  h.set(h.now()+DAY_MS);
  const saved=await h.request('/api/sites',{actor:'coach@example.test',method:'POST',body:{name:'A new site'},headers:{
    'X-Peakfade-Context':'coach:'+link,'X-Peakfade-Request':crypto.randomUUID(),'X-Peakfade-Link-Version':'1','X-Peakfade-Revision':'0'}});
  assert.equal(saved.status,201,JSON.stringify(saved.data));
  assert.equal(h.rows('users').find(u=>u.user_id==='coach').last_active_at,h.now());assert.equal(h.rows('users').find(u=>u.user_id==='a').last_active_at,null);
  assert.equal(h.rows('account_retention').length,1);
});
test('explicit zero-acceptance failures retry at most three times per recipient per stage, then deletion proceeds',async t=>{
  const h=fixture(t,{provider:rejected});await h.prime();assert.equal(h.messages.length,2);
  await h.tick();assert.equal(h.messages.length,2);
  for(let i=0;i<2;i++){h.set(h.now()+DAY_MS);await h.tick();}
  assert.equal(h.messages.length,6);assert.equal(h.rows('account_retention')[0].stage,7);
  h.set(h.rows('users')[0].retention_check_at);await h.tick();
  for(let i=0;i<2;i++){h.set(h.now()+DAY_MS);await h.tick();}
  assert.equal(h.messages.length,12);assert.equal(h.rows('account_retention')[0].stage,0);
  h.set(h.rows('users')[0].retention_check_at);await h.tick();assert.equal(h.rows('users').length,0);
});
for(const failure of ['timeout','invalid-json','ambiguous'])test(`${failure} is terminal and never causes a duplicate attempt`,async t=>{
  const h=fixture(t,{provider:()=>{if(failure==='timeout')throw new Error('synthetic timeout');return failure==='invalid-json'?new Response('invalid'):Response.json({data:{}});}});
  await h.prime();assert.equal(h.rows('account_retention')[0].stage,7);assert.ok(h.rows('account_retention_mail').every(m=>m.state==='unknown'));
  for(let i=0;i<3;i++){h.set(h.now()+DAY_MS);await h.tick();}assert.equal(h.messages.length,2);
});
test('a lost claim acknowledgement is never sent again; expiry advances its unknown markers',async t=>{
  const h=fixture(t);await h.tick();h.set(FIRST);const batch=h.DB.batch;let calls=0;
  h.DB.batch=async ops=>{const result=await batch(ops);if(++calls===3)throw new Error('Synthetic lost claim response');return result;};
  const budget=subrequestBudget(h.DB,h.transport,45);const first=await runInactiveAccounts(h.env,{budget,now:h.now,fetcher:h.transport,log:()=>{}});
  assert.equal(first.errors,1);assert.equal(h.messages.length,0);assert.ok(h.rows('account_retention_mail').every(m=>m.state==='claimed'));
  h.DB.batch=batch;await h.tick();assert.equal(h.messages.length,0);
  h.set(FIRST+MAIL_LEASE_MS);assert.equal((await h.tick()).retention.unknown,2);assert.equal(h.messages.length,0);assert.equal(h.rows('account_retention')[0].stage,7);
  assert.ok(h.rows('account_retention_mail').every(m=>m.state==='unknown'));
});
test('a lost final acknowledgement and overlapping schedulers do not duplicate accepted warnings',async t=>{
  const h=fixture(t);await h.tick();h.set(FIRST);const batch=h.DB.batch;let calls=0;
  h.DB.batch=async ops=>{const result=await batch(ops);if(++calls===4)throw new Error('Synthetic lost final response');return result;};
  await runInactiveAccounts(h.env,{budget:subrequestBudget(h.DB,h.transport,45),now:h.now,fetcher:h.transport,log:()=>{}});
  h.DB.batch=batch;assert.equal(h.messages.length,2);await Promise.all([h.tick(),h.tick()]);assert.equal(h.messages.length,2);
  h.set(h.rows('users')[0].retention_check_at);await Promise.all([h.tick(),h.tick()]);assert.equal(h.messages.length,4);
});
test('activity after selection rolls back the claim; activity just before deletion rolls back every delete',async t=>{
  const h=fixture(t);await h.tick();h.set(FIRST);const batch=h.DB.batch;let calls=0;
  h.DB.batch=async ops=>{const result=await batch(ops);if(++calls===2)await recordActivity(h.DB,'a',h.now());return result;};
  await h.tick();assert.equal(h.messages.length,0);assert.equal(h.rows('account_retention').length,0);
  h.DB.batch=batch;h.set(inactiveAfter(h.now())-30*DAY_MS);await h.tick();h.set(h.rows('users')[0].retention_check_at);await h.tick();h.set(h.rows('users')[0].retention_check_at);
  calls=0;h.DB.batch=async ops=>{if(++calls===3)await recordActivity(h.DB,'a',h.now());return batch(ops);};
  await h.tick();assert.equal(h.rows('users').length,1);assert.equal(h.rows('settings').length,1);assert.equal(h.rows('account_retention').length,0);
});
test('manual deletion between warning claim and dispatch prevents the send',async t=>{
  const h=fixture(t);await h.tick();h.set(FIRST);const batch=h.DB.batch;let calls=0;
  h.DB.batch=async ops=>{const result=await batch(ops);if(++calls===3)await deleteData({request:{method:'POST'},db:h.DB,email:'alex@example.test',authenticatedUid:'a',body:{confirmation:'DELETE'},account:true});return result;};
  await h.tick();assert.equal(h.messages.length,0);assert.equal(h.rows('users').length,0);
});
test('minute handler has its full reminder budget, retains claims and drains backlog without retention',async t=>{
  const h=fixture(t);await h.tick();h.set(FIRST);
  for(let i=0;i<20;i++){
    const uid='p'+i;insert(h.DB,'users',{user_id:uid,email:`p${i}@example.test`});insert(h.DB,'settings',{user_id:uid});
    insert(h.DB,'reminder_preferences',{user_id:uid,enabled:1,channel:'email',coach_changes:1,enabled_at:FIRST-60000});
    insert(h.DB,'reminder_deliveries',{user_id:uid,event_key:'coach:synthetic',target:'email',kind:'coach',due_at:FIRST,expires_at:FIRST+900000});
  }
  for(let minute=0;minute<5;minute++){
    const m=meter(h.DB,h.transport),app=createApp({now:h.now,reminderFetch:m.fetcher,accountFetch:m.fetcher});
    const r=await app.scheduled({cron:'* * * * *'}, {...h.env,DB:m.db});assert.equal(r.budget_used,m.count);assert.ok(m.count<=45);
    assert.ok(h.rows('reminder_deliveries').filter(row=>row.state==='pending').every(row=>row.claim_token===null));
    h.set(h.now()+60000);
  }
  assert.equal(h.messages.filter(x=>x.mail.sender===SENDERS.reminders).length,20);
  assert.equal(h.messages.filter(x=>x.mail.sender===SENDERS.account).length,0);
  assert.equal(h.rows('account_retention').length,0);
  assert.equal(h.rows('users')[0].retention_check_at,FIRST);
});
test('too-small budget leaves inactivity work unclaimed; missing global mail setup cannot delete accounts',async t=>{
  const h=fixture(t);await h.tick();h.set(FIRST);assert.equal((await h.tick({limit:7})).retention.deferred,1);assert.equal(h.rows('account_retention').length,0);
  delete h.env.SMTP2GO_API_KEY;
  const r=await runInactiveAccounts(h.env,{budget:subrequestBudget(h.DB,h.transport,45),now:h.now,fetcher:h.transport,log:()=>{}});
  assert.equal(r.errors,1);assert.equal(h.rows('users').length,1);assert.equal(h.rows('account_retention').length,0);assert.equal(h.messages.length,0);
});

const MINUTE_MS=60000,RETENTION_CRONS=[RETENTION_CRON,RETENTION_FALLBACK_CRON];
function queueReminders(h,people=20){
  for(let i=0;i<people;i++){
    const uid='queued-'+i;insert(h.DB,'users',{user_id:uid,email:`queued-${i}@example.test`});insert(h.DB,'settings',{user_id:uid});
    insert(h.DB,'reminder_preferences',{user_id:uid,enabled:1,channel:'email',coach_changes:1,enabled_at:FIRST-60000});
    insert(h.DB,'reminder_deliveries',{user_id:uid,event_key:'coach:separate-minute-test',target:'email',kind:'coach',due_at:FIRST,expires_at:FIRST+900000});
  }
}
async function scheduled(h,{controller={cron:RETENTION_CRON},vars={},ctx}={}){
  const limit=RETENTION_CRONS.includes(controller?.cron)?RETENTION_RUN_BUDGET:reminderSubrequestBudget(vars);
  const cleanup=RETENTION_CRONS.includes(controller?.cron)?3:0;
  // Garmin maintenance runs after retention with its own fixed budget; retention's own count stays exact.
  const garmin=GARMIN_ENABLED&&RETENTION_CRONS.includes(controller?.cron)?GARMIN_LIMITS.maintenanceBudget:0;
  const m=meter(h.DB,h.transport,limit+cleanup+garmin),app=createApp({now:h.now,reminderFetch:m.fetcher,accountFetch:m.fetcher});
  const result=await app.scheduled(controller,{...h.env,...vars,DB:m.db},ctx);
  assert.ok(m.count>=result.budget_used+cleanup&&m.count<=result.budget_used+cleanup+garmin,`count ${m.count}, retention ${result.budget_used}+${cleanup}, Garmin at most ${garmin}`);assert.ok(m.count<=limit+cleanup+garmin);
  return result;
}
test('both exact retention spellings run every minute; each route registers only its own work with waitUntil',async t=>{
  assert.deepEqual(RETENTION_CRONS,['*/1 * * * *','0-59 * * * *']);
  for(const [cron,event] of [['* * * * *','reminder_run'],...RETENTION_CRONS.map(cron=>[cron,'inactive_account_run'])]){
    const h=fixture(t),pending=[];
    const r=await scheduled(h,{controller:{cron},ctx:{waitUntil:work=>pending.push(work)}});
    assert.equal(r.event,event);assert.equal(pending.length,1);assert.deepEqual(await pending[0],r);
    assert.equal(h.rows('retention_release')[0].activated_at,RETENTION_CRONS.includes(cron)?RELEASE:null);
  }
});
for(const controller of [{cron:'*/5 * * * *'},{cron:'0 * * * *'},{cron:'17 * * * *'},{cron:' */1 * * * *'},{cron:''},{cron:17},{cron:null},{},null,undefined])test(`unknown/missing cron ${JSON.stringify(controller)} warns and runs reminders without retention`,async t=>{
  const warnings=[];t.mock.method(console,'warn',line=>warnings.push(JSON.parse(line)));
  const h=fixture(t);await h.tick();h.set(FIRST);queueReminders(h,1);
  const m=meter(h.DB,h.transport),app=createApp({now:h.now,reminderFetch:m.fetcher,accountFetch:m.fetcher});
  const r=await app.scheduled(controller,{...h.env,DB:m.db});
  assert.equal(r.event,'reminder_run');assert.equal(r.sent,1);assert.equal(r.budget_used,m.count);
  assert.deepEqual(warnings,[{event:'scheduled_cron_fallback',reason:controller?.cron==null?'missing':'unknown'}]);
  assert.equal(h.rows('account_retention').length,0);assert.equal(h.rows('users').find(u=>u.user_id==='a').retention_check_at,FIRST);
  assert.ok(h.messages.every(m=>m.mail.sender===SENDERS.reminders));
});
for(const value of [undefined,0,'bad',1,7,8,45,60,1001])test(`minute cron matches direct pre-retention reminders at budget override ${value}`,async t=>{
  const direct=fixture(t),routed=fixture(t),vars={REMINDER_SUBREQUEST_BUDGET:value};
  for(const h of [direct,routed]){await h.tick();h.set(FIRST);queueReminders(h);}
  const m=meter(direct.DB,direct.transport,reminderSubrequestBudget(vars));
  const expected=await runReminders({...direct.env,...vars,DB:m.db},{now:direct.now,fetcher:m.fetcher,log:()=>{}});
  const actual=await scheduled(routed,{controller:{cron:'* * * * *'},vars});
  assert.deepEqual(actual,expected);assert.equal(actual.budget_used,m.count);
  if(value===undefined){assert.equal(actual.budget_used,44);assert.equal(actual.sent,10);}
  assert.deepEqual(routed.messages.map(m=>m.mail.to),direct.messages.map(m=>m.mail.to));
  assert.equal(routed.rows('account_retention').length,0);
  assert.ok(routed.rows('reminder_deliveries').filter(r=>r.state==='pending').every(r=>r.claim_token===null));
});
for(const cron of RETENTION_CRONS)for(const value of [1,45,1000])test(`${cron} budget is independent of reminder override ${value} and never claims reminders`,async t=>{
  const h=fixture(t);await h.tick();h.set(FIRST);queueReminders(h,1);
  const before=h.rows('reminder_deliveries');
  const r=await scheduled(h,{controller:{cron},vars:{REMINDER_SUBREQUEST_BUDGET:value}});
  assert.equal(r.event,'inactive_account_run');assert.equal(r.selected,1);assert.equal(r.sent,2);assert.equal(r.budget_used,7);
  assert.deepEqual(h.rows('reminder_deliveries'),before);assert.ok(h.messages.every(m=>m.mail.sender===SENDERS.account));
});
for(const cron of RETENTION_CRONS)for(const jitter of [0,5000,59000])test(`${cron} warning dates match with ${jitter} ms dispatch offset and deletion waits for the first eligible minute`,async t=>{
  const h=fixture(t),tick=()=>scheduled(h,{controller:{cron}});await tick();h.set(FIRST+jitter);await tick();
  const promised=h.rows('account_retention')[0].deletion_at,check=h.rows('users')[0].retention_check_at;
  assert.equal(check,promised-7*DAY_MS-MAIL_LEASE_MS-MINUTE_MS);assert.equal(check%MINUTE_MS,0);
  h.set(check-1);await tick();assert.equal(h.messages.length,2);
  h.set(check+59000-jitter);await tick();assert.equal(h.messages.length,4);
  assert.equal(h.rows('account_retention')[0].deletion_at,promised);
  for(const m of h.messages){
    const days=m.mail.subject.startsWith('Reminder:')?7:30;
    const expected=inactiveEmail(m.mail.to[0],{days,deletionAt:promised,settings:{timezone:'Europe/Copenhagen',time_format:'12'}},h.env.COACH_APP_ROOT);
    assert.equal(m.mail.text_body,expected.text_body);assert.ok(promised>=m.at+days*DAY_MS+MAIL_LEASE_MS);
  }
  const nextTick=Math.ceil(promised/MINUTE_MS)*MINUTE_MS;
  h.set(nextTick-MINUTE_MS);await tick();assert.equal(h.rows('users').length,1);
  h.set(promised-1);await tick();assert.equal(h.rows('users').length,1);
  h.set(nextTick);assert.equal((await tick()).deleted,1);assert.equal(h.rows('users').length,0);
  await tick();assert.equal(h.messages.length,4);
});
test('a late seven-day warning shifts the promised date without shortening either lead',async t=>{
  const h=fixture(t);await scheduled(h);h.set(FIRST);await scheduled(h);
  const promised=h.rows('account_retention')[0].deletion_at;
  h.set(h.rows('users')[0].retention_check_at+2*MINUTE_MS);await scheduled(h);
  const revised=h.rows('account_retention')[0].deletion_at;
  assert.equal(revised,promised+MINUTE_MS);assert.ok(revised>=h.now()+7*DAY_MS+MAIL_LEASE_MS);
  h.set(promised);await scheduled(h);assert.equal(h.rows('users').length,1);
  h.set(revised);assert.equal((await scheduled(h)).deleted,1);
});
test('minute recovery preserves the full ten-minute lease then expires a lost claim without resending',async t=>{
  const h=fixture(t);await scheduled(h);h.set(FIRST);
  const batch=h.DB.batch;let calls=0;
  h.DB.batch=async ops=>{const result=await batch(ops);if(++calls===3)throw new Error('Synthetic lost minute claim acknowledgement');return result;};
  assert.equal((await scheduled(h)).errors,1);h.DB.batch=batch;
  assert.ok(h.rows('account_retention_mail').every(r=>r.state==='claimed'&&r.attempts===1));
  for(let minute=1;minute<10;minute++){h.set(FIRST+minute*MINUTE_MS);await scheduled(h);assert.equal(h.rows('account_retention')[0].stage,30);}
  h.set(FIRST+MAIL_LEASE_MS-1);await scheduled(h);assert.equal(h.messages.length,0);
  assert.equal(h.rows('account_retention')[0].stage,30);
  h.set(FIRST+MAIL_LEASE_MS);const r=await scheduled(h);
  assert.equal(r.unknown,2);assert.equal(r.sent,0);assert.equal(r.errors,0);assert.equal(h.messages.length,0);
  assert.ok(h.rows('account_retention_mail').every(r=>r.state==='unknown'&&r.attempts===1));
  assert.equal(h.rows('account_retention')[0].stage,7);await scheduled(h);assert.equal(h.messages.length,0);
});
test('minute explicit-rejection retries wait 1440 ticks, exhaust at three, and never resend a successful recipient',async t=>{
  t.mock.method(console,'log',()=>{});
  const h=fixture(t,{provider:(_,init)=>JSON.parse(init.body).to[0]==='alex@example.test'?accepted():rejected()});
  await scheduled(h);h.set(FIRST);await scheduled(h);
  for(let minute=1;minute<1440;minute++){h.set(FIRST+minute*MINUTE_MS);await scheduled(h);}
  assert.equal(h.messages.length,2);
  h.set(FIRST+DAY_MS);await scheduled(h);assert.equal(h.messages.length,3);
  h.set(FIRST+2*DAY_MS);await scheduled(h);assert.equal(h.messages.length,4);
  assert.equal(h.rows('account_retention')[0].stage,7);assert.equal(h.messages.filter(m=>m.mail.to[0]==='alex@example.test').length,1);
  assert.equal(h.rows('account_retention_mail').find(r=>r.recipient==='backup').attempts,3);
  await scheduled(h);assert.equal(h.messages.length,4);
});
test('overlapping minute retention invocations and repeats cannot duplicate either warning or account deletion',async t=>{
  let release,entered,gate;
  const h=fixture(t,{provider:async()=>{if(h.messages.length%2===0)entered();await gate;return accepted();}});
  await scheduled(h);h.set(FIRST);
  for(const stage of [30,7]){
    let ready;const arrived=new Promise(resolve=>{ready=resolve;});entered=ready;gate=new Promise(resolve=>{release=resolve;});t.after(()=>release());
    const first=scheduled(h);await arrived;
    const second=await scheduled(h,{controller:{cron:RETENTION_FALLBACK_CRON}});assert.equal(second.sent,0);release();assert.equal((await first).sent,2);
    assert.equal((await scheduled(h)).sent,0);
    assert.ok(h.rows('account_retention_mail').filter(r=>r.stage===stage).every(r=>r.attempts===1&&r.state==='sent'));
    h.set(h.rows('users')[0].retention_check_at);
  }
  const results=await Promise.all([scheduled(h),scheduled(h)]);
  assert.equal(results.reduce((n,r)=>n+r.deleted,0),1);assert.equal(h.rows('users').length,0);assert.equal(h.messages.length,4);
});
test('minute bound drains at most 1440 account steps per day with at most two recipients in a step',async t=>{
  t.mock.method(console,'log',()=>{});
  const h=fixture(t);for(let i=0;i<1440;i++)insert(h.DB,'users',{user_id:'backlog-'+i,email:`backlog-${i}@example.test`});
  assert.equal((await scheduled(h)).budget_used,2);
  for(let minute=0;minute<1440;minute++){
    h.set(FIRST+minute*MINUTE_MS);const r=await scheduled(h);
    assert.equal(r.selected,1);assert.ok(r.sent>=1&&r.sent<=2);assert.ok(r.budget_used<=7);assert.equal(r.errors,0);
    assert.equal(h.DB.sqlite.prepare('SELECT COUNT(*) n FROM account_retention').get().n,minute+1);
  }
  assert.equal(h.rows('users').length,1441);assert.equal(h.rows('account_retention').length,1440);
  h.set(FIRST+DAY_MS);assert.equal((await scheduled(h)).selected,1);assert.equal(h.rows('account_retention').length,1441);
});
function queueOwnReminder(h){
  insert(h.DB,'reminder_preferences',{user_id:'a',enabled:1,channel:'email',coach_changes:1,enabled_at:h.now()-MINUTE_MS});
  insert(h.DB,'reminder_deliveries',{user_id:'a',event_key:'coach:concurrent',target:'email',kind:'coach',due_at:h.now(),expires_at:h.now()+15*MINUTE_MS});
}
async function dueForDeletion(h){
  await scheduled(h);h.set(FIRST);await scheduled(h);
  h.set(h.rows('users')[0].retention_check_at);await scheduled(h);
  h.set(h.rows('account_retention')[0].deletion_at);
}
function assertAccountGone(h){
  for(const table of ACCOUNT_DELETE_TABLES)assert.equal(h.rows(table).length,0,table);
  for(const table of ['account_retention','account_retention_mail','reminder_deliveries','reminder_email_days'])assert.equal(h.rows(table).length,0,table);
}
test('simultaneous reminder and retention ticks for one user keep separate budgets, claims and activity',async t=>{
  const h=fixture(t);await scheduled(h);h.set(FIRST);queueOwnReminder(h);
  const [reminders,retention]=await Promise.all([scheduled(h,{controller:{cron:'* * * * *'}}),scheduled(h)]);
  assert.equal(reminders.sent,1);assert.equal(reminders.run_errors,0);assert.equal(reminders.budget_used,8);
  assert.equal(retention.sent,2);assert.equal(retention.errors,0);assert.equal(retention.budget_used,7);
  assert.equal(h.rows('reminder_email_days')[0].count,1);assert.equal(h.rows('account_retention_mail').length,2);
  assert.equal(h.rows('users')[0].last_active_at,null,'background work is not account use');
  const again=await Promise.all([scheduled(h),scheduled(h,{controller:{cron:'* * * * *'}})]);
  assert.ok(again.every(r=>r.sent===0));assert.equal(h.messages.length,3);
});
for(const timing of ['before-claim','after-claim'])test(`retention deletion ${timing} preserves reminder claim semantics without resurrecting rows`,async t=>{
  const dispatchUsers=[],h=fixture(t,{provider:(_,init)=>{
    if(JSON.parse(init.body).sender===SENDERS.reminders)dispatchUsers.push(h.rows('users').length);
    return accepted();
  }});
  await dueForDeletion(h);queueOwnReminder(h);
  const prepare=h.DB.prepare.bind(h.DB),batch=h.DB.batch,claims=new WeakSet();let injected=false,deleted;
  h.DB.prepare=sql=>{const s=prepare(sql);if(sql.startsWith("UPDATE reminder_deliveries SET state='claimed'"))claims.add(s);return s;};
  h.DB.batch=async ops=>{
    const inject=!injected&&ops.some(s=>claims.has(s));if(inject)injected=true;
    if(inject&&timing==='before-claim')deleted=await scheduled(h);
    const result=await batch(ops);
    if(inject&&timing==='after-claim'){
      assert.equal(h.rows('reminder_deliveries')[0].state,'claimed');
      deleted=await scheduled(h);
    }
    return result;
  };
  const r=await scheduled(h,{controller:{cron:'* * * * *'}});
  assert.equal(injected,true);assert.equal(deleted.deleted,1);assert.equal(deleted.errors,0);assert.equal(r.run_errors,0);
  // Claim is the existing send boundary. A committed attempt cannot be
  // recalled by deletion, even if its acknowledgement resumes afterwards.
  assert.equal(r.sent,timing==='after-claim'?1:0);
  assert.deepEqual(dispatchUsers,timing==='after-claim'?[0]:[]);assertAccountGone(h);
  const sent=h.messages.length;h.set(h.now()+MINUTE_MS);
  await Promise.all([scheduled(h),scheduled(h,{controller:{cron:'* * * * *'}})]);
  assert.equal(h.messages.length,sent);assertAccountGone(h);
});
for(const response of ['accepted','unknown'])test(`retention deletes while a claimed reminder is awaiting ${response} transport; late finalization never recreates data`,async t=>{
  let entered,release;const ready=new Promise(resolve=>{entered=resolve;}),gate=new Promise(resolve=>{release=resolve;});t.after(()=>release());
  const h=fixture(t,{provider:async(_,init)=>{
    if(JSON.parse(init.body).sender===SENDERS.reminders){entered();await gate;if(response==='unknown')throw new Error('Synthetic lost reminder reply');}
    return accepted();
  }});
  await dueForDeletion(h);queueOwnReminder(h);
  const reminder=scheduled(h,{controller:{cron:'* * * * *'}});await ready;
  assert.equal(h.rows('reminder_deliveries')[0].state,'claimed');
  // Garmin 1b: deletion reads once for Garmin rows (outbox), 5 -> 6 of the fixed 8.
  const deletion=await scheduled(h);assert.equal(deletion.deleted,1);assert.equal(deletion.budget_used,6);assertAccountGone(h);
  release();const done=await reminder;assert.equal(done.run_errors,0);assert.equal(done[response==='accepted'?'sent':'unknown'],1);
  assert.equal(done.budget_used,8);assertAccountGone(h);
  const sent=h.messages.length;h.set(h.now()+MINUTE_MS);
  await Promise.all([scheduled(h),scheduled(h,{controller:{cron:'* * * * *'}})]);
  assert.equal(h.messages.length,sent);assertAccountGone(h);
});
for(const zone of ['Europe/Copenhagen','America/New_York','Pacific/Auckland'])for(const clock of ['12','24'])test(`warning text uses ${zone} and ${clock}-hour settings without medical or marketing content`,()=>{
  const settings={timezone:zone,time_format:clock};
  for(const days of [30,7]){
    const mail=inactiveEmail('alex@example.test',{days,deletionAt:DUE,settings},'https://peakfade.test/');
    assert.equal(mail.sender,SENDERS.account);assert.equal(mail.html_body,undefined);assert.deepEqual(mail.custom_headers,[{header:'Reply-To',value:'support@peakfade.com'}]);
    assert.ok(mail.text_body.includes(formatTime(DUE,settings)));assert.ok(mail.text_body.includes(`(${zone})`));assert.ok(mail.text_body.includes(HELP_LINE));
    assert.match(mail.text_body,/sign in or open Peakfade before that date/);assert.match(mail.text_body,/Settings > Your data/);
    assert.doesNotMatch(mail.text_body,/dose|medicine|weight|we miss you|keep.my.account/i);
  }
});
test('transport treats redirects and contradictory responses as unknown, and only explicit zero acceptance as failed',async()=>{
  const env={SMTP2GO_API_KEY:'synthetic',COACH_APP_ROOT:'https://peakfade.test/'},details={days:30,deletionAt:DUE,settings:{timezone:'UTC',time_format:'24'}};
  for(const [status,data,expected] of [[200,{succeeded:1,failed:0,failures:[]},'sent'],[200,{succeeded:0,failed:1,failures:['refused']},'failed'],[302,{succeeded:0,failed:1},'unknown'],[200,{succeeded:1,failed:1},'unknown'],[500,{},'unknown']])
    assert.equal(await sendInactiveEmail(env,'alex@example.test',details,async()=>Response.json({data},{status})),expected);
});
test('visible local use reports once per UTC day and retries failures only on another action',async()=>{
  let at=RELEASE,visible=true,ready=true,calls=0,ok=false;
  const report=createActivityReporter({now:()=>at,visible:()=>visible,ready:()=>ready,fetch:async(url,init)=>{calls++;assert.equal(url,'/api/coach-context');assert.equal(init.headers,undefined);if(!ok)throw new Error('Offline');return Response.json({view_context:{id:'self'}});}});
  visible=false;await report();visible=true;ready=false;await report();assert.equal(calls,0);ready=true;
  await report();await report();assert.equal(calls,1);ok=true;at+=60000;await report();await report();assert.equal(calls,2);
  at+=DAY_MS;await report();assert.equal(calls,3);
});
test('new warning previews and both Facts and sources layouts are present, with stable export routes and assets',()=>{
  const root=new URL('../../preview/',import.meta.url);assert.equal(readdirSync(root).length,2430);
  for(const variant of INACTIVE_VARIANTS){const html=readFileSync(new URL(variant.name+'.html',root),'utf8');assert.match(html,/Settings &gt; Your data/);assert.match(html,/account@peakfade.com/);assert.match(html,/Europe\/Copenhagen/);assert.doesNotMatch(html,/<script\b/);}
  for(const name of ['settings-phone','settings-desktop'])assert.match(readFileSync(new URL(name+'.html',root),'utf8'),/Accounts are deleted after 2 years without use, with warning emails 30 and 7 days before deletion\./);
});
