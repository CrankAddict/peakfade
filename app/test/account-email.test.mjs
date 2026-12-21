import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createContext,runInContext } from 'node:vm';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { hash,codeHash,SESSION_MS,CODE_MS,sessionCookie } from '../server/own-login.js';
import { UNDO_MS,COOLDOWN_MS,ACCOUNT_REQUEST_MESSAGE } from '../server/account-email.js';
// i18n-4-2: the request's answer keeps its sentence and gives its code, which Settings > Account reads.
const REQUESTED={message:ACCOUNT_REQUEST_MESSAGE,code:'code_requested'};
import { ACCOUNT_EMAIL_TABLES } from '../server/account-email-data.js';
import { accountEmail,HELP_LINE,SENDERS } from '../server/email.js';
import { formatTime } from '../public/lib/time.js';
import { renderAccountEmail,renderUndo,bindAccountEmail } from '../public/lib/account-email-ui.js';
import { renderLogin,renderLoginRecovery } from '../public/lib/login-ui.js';
import { renderMonthEntries } from '../public/lib/planner-ui.js';
import { monthLogEntries } from '../public/lib/logs.js';
import { listsFixture,LISTS_NOW } from '../scripts/lists-fixtures.mjs';
import { ACCOUNT_EMAIL_VARIANTS } from '../scripts/account-email-fixtures.mjs';
import { REMINDER_DEFAULTS } from '../public/lib/reminders.js';
import { deviceLanguage } from '../public/lib/language.js';
const START=Date.parse('2030-03-14T12:00:00Z'),EMAIL='alex@example.test',BACKUP='backup@example.test',NEW='new@example.test';
async function harness(t) {
  const DB=database();t.after(()=>DB.close());let clock=START,challenge=0;
  const sent=[],jobs=[],token='a'.repeat(64),cookie=sessionCookie(token).split(';')[0];
  DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run('a',EMAIL);
  DB.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(token),'a',START+SESSION_MS);
  const env={DB,AUTH_MODE:'own',TURNSTILE_SECRET:'test-secret',TURNSTILE_SITE_KEY:'test-site',SMTP2GO_API_KEY:'test-mail',COACH_APP_ROOT:'https://peakfade.test/'};
  const net={mail:null};
  const fetcher=async(url,init)=>{
    assert.equal(init.redirect,'manual');assert.equal(init.cache,'no-store');
    if(url.includes('/siteverify'))return Response.json({success:true,hostname:'peakfade.test',action:'login'});
    assert.equal(url,'https://eu-api.smtp2go.com/v3/email/send');sent.push(JSON.parse(init.body));
    return net.mail?net.mail():Response.json({data:{succeeded:1,failed:0,failures:[]}});
  };
  const app=createApp({now:()=>clock,loginFetch:fetcher,accountFetch:fetcher,supportFetch:fetcher,coachFetch:fetcher,reminderFetch:fetcher});
  async function call(path,body,options={}) {
    const method=options.method??(body===undefined?'GET':'POST');
    const response=await app.fetch(new Request('https://peakfade.test'+path,{method,headers:{Cookie:options.cookie??cookie,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1',...options.headers},...(['GET','HEAD'].includes(method)?{}:{body:JSON.stringify(body)})}),env,{waitUntil:p=>jobs.push(p)});
    if(!options.noFlush)await Promise.all(jobs.splice(0));
    const raw=await response.text();let data;try{data=JSON.parse(raw);}catch{data=raw;}
    return {status:response.status,data,headers:response.headers};
  }
  const rows=table=>DB.sqlite.prepare(`SELECT * FROM ${table}`).all().map(r=>({...r}));
  const request=(purpose,email,options)=>call('/api/account-email/'+purpose,{action:'request',email},options);
  const code=(purpose='change')=>sent.findLast(m=>m.text_body.includes(` ${purpose==='change'?'change-email':'backup-email'} code is `))?.text_body.match(/\b\d{6}\b/)[0];
  const confirm=(purpose='change',value=code(purpose))=>call('/api/account-email/'+purpose,{action:'confirm',code:value});
  const undo=()=>sent.findLast(m=>m.text_body.includes('/account-undo#'))?.text_body.match(/account-undo#([a-f0-9]{64})/)[1];
  const login=async(email,options={})=>{
    const req=await call('/api/auth/request-code',{email,turnstile:'challenge-'+ ++challenge},options);assert.equal(req.status,200);
    const value=sent.findLast(m=>m.sender===SENDERS.login).text_body.match(/\b\d{6}\b/)[0];
    return call('/api/auth/verify-code',{email,code:value},options);
  };
  assert.equal((await call('/api/bootstrap')).status,200);
  DB.sqlite.prepare("UPDATE settings SET timezone='America/New_York',time_format='12' WHERE user_id='a'").run();
  return {DB,env,app,sent,jobs,net,call,rows,request,confirm,code,undo,login,cookie,advance:ms=>{clock+=ms;},now:()=>clock};
}
test('0020 preserves all old data and adds only account fields, tables, indexes and guards',()=>{
  const db=new DatabaseSync(':memory:');try{
    const root=new URL('../migrations/',import.meta.url);
    for(const file of readdirSync(root).filter(f=>f.endsWith('.sql')&&f<'0020').sort())db.exec(readFileSync(new URL(file,root),'utf8'));
    db.exec("INSERT INTO users(user_id,email) VALUES('existing','Alex@Example.test'); INSERT INTO settings(user_id) VALUES('existing'); INSERT INTO login_sessions VALUES('hash','existing',9999999999999)");
    const names=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name);
    const before=Object.fromEntries(names.map(n=>[n,db.prepare(`SELECT * FROM ${n}`).all()]));
    const columns=Object.fromEntries(names.map(n=>[n,db.prepare(`PRAGMA table_info(${n})`).all().map(c=>c.name)]));
    db.exec(readFileSync(new URL('0020_account_email.sql',root),'utf8'));
    for(const name of names)assert.deepEqual(db.prepare(`SELECT ${columns[name].join(',')} FROM ${name}`).all(),before[name],name);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(db.prepare('SELECT email_cooldown_until FROM users').get().email_cooldown_until,0);
  }finally{db.close();}
});
for(const purpose of ['change','backup'])test(`${purpose}: confirmation, normalized email, purpose separation in both directions and one use`,async t=>{
  const h=await harness(t);assert.equal((await h.request(purpose,' NEW@EXAMPLE.TEST ')).status,200);
  const row=h.rows('account_email_codes')[0],code=h.code(purpose);assert.equal(row.email,NEW);assert.equal(row.expires_at,START+CODE_MS);
  assert.equal(row.code_hash,await codeHash(h.env,NEW,row.code_id,code,purpose));assert.notEqual(row.code_hash,await codeHash(h.env,NEW,row.code_id,code));
  assert.equal((await h.call('/api/auth/verify-code',{email:NEW,code})).status,400);
  // Force the same six digits in the separate login purpose. It still cannot
  // confirm the account change because its digest has a different domain.
  h.DB.sqlite.prepare('UPDATE account_email_codes SET code_hash=?').run(await codeHash(h.env,NEW,row.code_id,code));
  assert.equal((await h.confirm(purpose,code)).status,400);
  h.DB.sqlite.prepare('UPDATE account_email_codes SET code_hash=?').run(row.code_hash);
  assert.equal((await h.confirm(purpose,code)).status,200);assert.equal((await h.confirm(purpose,code)).status,400);
  assert.equal(h.rows('users')[0].email,purpose==='change'?NEW:EMAIL);
  assert.equal(h.rows('account_backup_emails')[0]?.email,purpose==='backup'?NEW:undefined);
});
for(const purpose of ['change','backup'])for(const wrong of [4,5])test(`${purpose}: ${wrong} wrong attempts then correct code`,async t=>{
  const h=await harness(t);await h.request(purpose,NEW);const code=h.code(purpose);
  for(let i=0;i<wrong;i++)assert.equal((await h.confirm(purpose,'bad')).status,400);
  assert.equal((await h.confirm(purpose,code)).status,wrong===4?200:400);
});
for(const purpose of ['change','backup'])test(`${purpose}: expiry, latest replacement, cancellation`,async t=>{
  const h=await harness(t);await h.request(purpose,NEW);h.advance(CODE_MS);assert.equal((await h.confirm(purpose)).status,400);
  await h.request(purpose,NEW);const old=h.code(purpose);h.advance(60000);await h.request(purpose,'latest@example.test');
  if(old!==h.code(purpose))assert.equal((await h.confirm(purpose,old)).status,400);
  assert.equal(h.rows('account_email_codes').length,1);assert.equal(h.rows('account_email_codes')[0].email,'latest@example.test');
  assert.equal((await h.call('/api/account-email/'+purpose,{action:'cancel'})).status,200);assert.equal((await h.confirm(purpose)).status,400);
});
for(const purpose of ['change','backup'])test(`${purpose}: used sign-in and backup addresses have identical request and invalid-code responses`,async t=>{
  const h=await harness(t);h.DB.sqlite.exec("INSERT INTO users(user_id,email) VALUES('b','used@example.test'); INSERT INTO account_backup_emails VALUES('b','used-backup@example.test',0)");
  let expected;
  for(const address of [NEW,'used@example.test','used-backup@example.test']){
    h.advance(60000);const n=h.sent.length,r=await h.request(purpose,address);assert.equal(r.status,200);assert.deepEqual(r.data,REQUESTED);
    assert.equal(h.sent.length-n,address===NEW?1:0);
    const state=(await h.call('/api/account-email')).data;assert.deepEqual(Object.keys(state.pending[0]).sort(),['email','expires_at','purpose']);
    const invalid=await h.confirm(purpose,'bad');expected??=invalid.data;assert.deepEqual(invalid.data,expected);
  }
});
test('occupied and free requests return without waiting for transport; provider failure has the same response',async t=>{
  const h=await harness(t);let release;h.net.mail=()=>new Promise(r=>{release=r;});
  const result=await h.request('change',NEW,{noFlush:true});assert.equal(result.status,200);assert.deepEqual(result.data,REQUESTED);
  release(Response.json({data:{failed:1}}));await Promise.all(h.jobs.splice(0));
  h.advance(60000);h.net.mail=()=>{throw new Error('synthetic transport failure');};assert.deepEqual((await h.request('change',NEW)).data,result.data);
});
for(const purpose of ['change','backup'])test(`${purpose}: allowlist refusal is before storage or send; normalized approved address works`,async t=>{
  const h=await harness(t);h.env.ALLOWED_EMAILS=EMAIL+', APPROVED@example.test';
  const blocked=await h.request(purpose,NEW);assert.equal(blocked.status,403);assert.match(blocked.data.error,/private test.*approved first.*support@peakfade.com/);
  assert.equal(h.sent.length,0);assert.equal(h.rows('account_email_codes').length,0);assert.equal(h.rows('account_email_limits').length,0);
  assert.equal((await h.request(purpose,'approved@example.test')).status,200);
  h.env.ALLOWED_EMAILS=EMAIL;assert.equal((await h.confirm(purpose)).status,403);assert.equal(h.rows('users')[0].email,EMAIL);
});
test('account quotas span both purposes and addresses; destination quota spans accounts',async t=>{
  const h=await harness(t);await h.request('change',NEW);assert.equal((await h.request('backup',BACKUP)).status,429);
  h.advance(60000);assert.equal((await h.request('backup',BACKUP)).status,200);
  for(let i=0;i<2;i++){h.advance(60000);assert.equal((await h.request('change',`other${i}@example.test`)).status,200);}
  h.advance(60000);assert.equal((await h.request('change','last@example.test')).status,429);
  h.advance(3600000);for(let i=0;i<4;i++){h.advance(60000);assert.equal((await h.request('backup',`day${i}@example.test`)).status,200);}
  h.advance(60000);assert.equal((await h.request('backup','daily@example.test')).status,429);
  h.advance(86400000);assert.equal((await h.request('change',NEW)).status,200);
  const other='b'.repeat(64);h.DB.sqlite.exec("INSERT INTO users(user_id,email) VALUES('b','b@example.test')");h.DB.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(other),'b',h.now()+SESSION_MS);
  assert.equal((await h.request('backup',NEW,{cookie:sessionCookie(other)})).status,429);
  assert.equal((await h.request('backup','fresh@example.test',{cookie:sessionCookie(other)})).status,429,'account minute quota also consumed');
});
test('verify quota survives replacing pending codes and malformed attempts',async t=>{
  const h=await harness(t);for(let i=0;i<20;i++)assert.equal((await h.confirm('change','bad')).status,400);
  assert.equal((await h.confirm('backup','bad')).status,429);h.advance(900000);assert.equal((await h.confirm('backup','bad')).status,400);
});
test('change preserves all sessions and stable account data; old sign-in never reaches moved account',async t=>{
  const h=await harness(t),second=await h.login(EMAIL);const otherCookie=second.headers.get('Set-Cookie');
  await h.request('change',NEW);assert.equal((await h.confirm()).status,200);
  for(const cookie of [h.cookie,otherCookie]){const r=await h.call('/api/bootstrap',undefined,{cookie});assert.equal(r.status,200);assert.equal(r.data.account_email,NEW);}
  const changed=await h.login(NEW);assert.equal(changed.status,200);assert.equal(h.rows('login_sessions').at(-1).user_id,'a');
  const sessions=h.rows('login_sessions');h.advance(60000);const old=await h.login(EMAIL);assert.equal(old.status,200);assert.equal(old.data.signed_in,false);assert.ok(old.data.recovery);assert.deepEqual(h.rows('login_sessions'),sessions);assert.equal(h.rows('users').length,1);
  assert.equal(h.rows('settings').find(s=>s.user_id==='a').timezone,'America/New_York');
});
test('C1: a verified old-address code offers dated signed-out recovery without a user or session',async t=>{
  const h=await harness(t);await h.request('change',NEW);await h.confirm();const original=h.rows('account_email_undo')[0],users=h.rows('users'),sessions=h.rows('login_sessions');
  const signed=await h.login(EMAIL);assert.equal(signed.status,200);assert.equal(signed.data.signed_in,false);assert.equal(signed.headers.get('Set-Cookie'),sessionCookie());
  assert.deepEqual(h.rows('users'),users);assert.deepEqual(h.rows('login_sessions'),sessions);assert.equal(h.rows('login_codes').length,0);
  const proof=signed.data.recovery;assert.match(proof.token,/^[a-f0-9]{64}$/);assert.equal(proof.changed_at,formatTime(START,{timezone:'America/New_York',time_format:'12'})+' (America/New_York)');
  const alias=h.rows('account_email_undo').find(r=>r.token_hash===undefined?false:r.token_hash!==original.token_hash);assert.equal(alias.token_hash,await hash(proof.token));assert.equal(alias.created_at,original.created_at);assert.equal(alias.expires_at,original.expires_at);
  const code=h.sent.findLast(m=>m.sender===SENDERS.login).text_body.match(/\b\d{6}\b/)[0];assert.equal((await h.call('/api/auth/verify-code',{email:EMAIL,code})).status,400);
  assert.equal(h.rows('account_email_undo').length,2);assert.doesNotMatch(JSON.stringify(signed.data),/new@example|user_id|token_hash|backup_email/);
});
for(const method of ['link','code'])test(`C1: ${method} restore has the same one-use revocation and cooldown`,async t=>{
  const h=await harness(t);await h.login(EMAIL);await h.request('backup',BACKUP);await h.confirm('backup');h.advance(60000);await h.request('change',NEW);await h.confirm();
  const link=h.undo(),proof=(await h.login(EMAIL)).data.recovery.token,token=method==='code'?proof:link;
  assert.deepEqual((await h.call('/api/account-undo',{action:'restore',token},{cookie:''})).data,{state:'restored'});
  assert.equal(h.rows('users')[0].email,EMAIL);assert.equal(h.rows('users')[0].email_cooldown_until,h.now()+COOLDOWN_MS);
  for(const table of ['login_sessions','account_backup_emails','account_email_codes','account_email_undo','push_subscriptions'])assert.equal(h.rows(table).length,0,table);
  for(const used of [link,proof])assert.deepEqual((await h.call('/api/account-undo',{action:'restore',token:used},{cookie:''})).data,{state:'expired'});
  h.advance(60000);const normal=await h.login(EMAIL);assert.equal(normal.data.signed_in,true);assert.equal(normal.data.recovery,undefined);assert.equal(h.rows('users').length,1);
  assert.equal((await h.request('change',NEW,{cookie:normal.headers.get('Set-Cookie')})).status,409);
});
async function peer(h){
  const token='b'.repeat(64);h.DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run('b','other@example.test');
  h.DB.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(token),'b',h.now()+SESSION_MS);
  return sessionCookie(token).split(';')[0];
}
for(const purpose of ['change','backup'])test(`C1: another account's ${purpose} to a reserved address has the same response and no usable code`,async t=>{
  const h=await harness(t);await h.request('change',NEW);await h.confirm();const cookie=await peer(h),sent=h.sent.length;
  const reserved=await h.request(purpose,EMAIL,{cookie});assert.equal(reserved.status,200);assert.deepEqual(reserved.data,REQUESTED);assert.equal(h.sent.length,sent);
  assert.equal((await h.call('/api/account-email/'+purpose,{action:'confirm',code:'000000'},{cookie})).status,400);
  h.advance(60000);const free=await h.request(purpose,'available@example.test',{cookie});assert.equal(free.status,reserved.status);assert.deepEqual(free.data,reserved.data);assert.equal(h.sent.length,sent+1);
  assert.equal(h.rows('users').find(r=>r.user_id==='b').email,'other@example.test');assert.equal(h.rows('account_backup_emails').length,0);
});
for(const purpose of ['change','backup'])test(`C1: ${purpose} confirmation rechecks a reservation created after the code was issued`,async t=>{
  const h=await harness(t),cookie=await peer(h),target='released@example.test';
  await h.request(purpose,target,{cookie});const code=h.code(purpose);h.advance(60000);
  await h.request('change',target);await h.confirm();h.advance(60000);await h.request('change',NEW);await h.confirm();
  assert.equal((await h.call('/api/account-email/'+purpose,{action:'confirm',code},{cookie})).status,400);
  assert.equal(h.rows('users').find(r=>r.user_id==='b').email,'other@example.test');assert.equal(h.rows('account_backup_emails').length,0);
});
test('R3: changing back permits ordinary new-device sign-in, but a reserved address cannot be added as backup',async t=>{
  const h=await harness(t);await h.request('backup',BACKUP);await h.confirm('backup');h.advance(60000);
  await h.request('change',NEW);await h.confirm();h.advance(60000);const sent=h.sent.length;
  assert.equal((await h.request('backup',EMAIL)).status,200);assert.equal(h.sent.length,sent);assert.equal(h.rows('account_email_codes')[0].eligible,0);
  h.advance(60000);await h.request('change',EMAIL);assert.equal((await h.confirm()).status,200);assert.equal(h.rows('users')[0].email,EMAIL);
  const users=h.rows('users'),undo=h.rows('account_email_undo'),sessions=h.rows('login_sessions'),backup=h.rows('account_backup_emails');
  const signed=await h.login(' ALEX@EXAMPLE.TEST ',{cookie:''});assert.equal(signed.status,200);assert.equal(signed.data.signed_in,true);assert.equal(signed.data.recovery,undefined);
  assert.deepEqual(h.rows('users'),users);assert.deepEqual(h.rows('account_email_undo'),undo,'ordinary sign-in creates no recovery proof');assert.deepEqual(h.rows('account_backup_emails'),backup);
  assert.equal(h.rows('login_sessions').length,sessions.length+1);assert.deepEqual(h.rows('login_sessions').slice(0,sessions.length),sessions);assert.equal(h.rows('login_sessions').at(-1).user_id,'a');
  const signedCookie=signed.headers.get('Set-Cookie');assert.ok(signedCookie);assert.notEqual(signedCookie,sessionCookie());
  for(const cookie of [h.cookie,signedCookie]){const state=await h.call('/api/bootstrap',undefined,{cookie});assert.equal(state.status,200);assert.equal(state.data.account_email,EMAIL);}
  assert.equal(h.rows('login_codes').length,0);
});
test('R3: the earlier emailed undo still restores after changing back, while B stays reserved',async t=>{
  const h=await harness(t);await h.request('backup',BACKUP);await h.confirm('backup');h.advance(60000);
  await h.request('change',NEW);await h.confirm();const originalLink=h.undo();h.advance(60000);
  await h.request('change',EMAIL);await h.confirm();const returnLink=h.undo(),returnUndo=h.rows('account_email_undo').find(r=>r.old_email===NEW);assert.notEqual(returnLink,originalLink);
  const signed=await h.login(EMAIL,{cookie:''});assert.equal(signed.data.signed_in,true);const users=h.rows('users'),sessions=h.rows('login_sessions');
  const released=await h.login(NEW,{cookie:''});assert.equal(released.data.signed_in,false);assert.ok(released.data.recovery);assert.deepEqual(h.rows('users'),users);assert.deepEqual(h.rows('login_sessions'),sessions);
  const proofHash=await hash(released.data.recovery.token),proof=h.rows('account_email_undo').find(r=>r.token_hash===proofHash);
  assert.ok(proof);assert.equal(proof.old_email,NEW);assert.equal(proof.created_at,returnUndo.created_at);assert.equal(proof.expires_at,returnUndo.expires_at);
  for(const token of [originalLink,returnLink])assert.deepEqual((await h.call('/api/account-undo',{action:'inspect',token},{cookie:''})).data,{state:'valid'});
  assert.deepEqual((await h.call('/api/account-undo',{action:'restore',token:originalLink},{cookie:''})).data,{state:'restored'});
  assert.equal(h.rows('users')[0].email,EMAIL);assert.equal(h.rows('users')[0].email_cooldown_until,h.now()+COOLDOWN_MS);
  for(const table of ['login_sessions','account_backup_emails','account_email_codes','account_email_undo','push_subscriptions'])assert.equal(h.rows(table).length,0,table);
  for(const token of [originalLink,returnLink,released.data.recovery.token])assert.deepEqual((await h.call('/api/account-undo',{action:'restore',token},{cookie:''})).data,{state:'expired'});
  assert.equal((await h.call('/api/bootstrap',undefined,{cookie:signed.headers.get('Set-Cookie')})).status,401);
});
for(const purpose of ['change','backup'])test(`R3: another account cannot claim current A or reserved B through ${purpose} after the return`,async t=>{
  const h=await harness(t);await h.request('change',NEW);await h.confirm();h.advance(60000);await h.request('change',EMAIL);await h.confirm();const cookie=await peer(h),sent=h.sent.length;
  for(const email of [EMAIL,NEW]){
    h.advance(60000);const response=await h.request(purpose,email,{cookie});assert.equal(response.status,200);assert.deepEqual(response.data,REQUESTED);assert.equal(h.sent.length,sent);
    assert.equal(h.rows('account_email_codes').find(r=>r.user_id==='b').eligible,0);
    assert.equal((await h.call('/api/account-email/'+purpose,{action:'confirm',code:'000000'},{cookie})).status,400);
  }
  h.advance(60000);const available='available@example.test';assert.equal((await h.request(purpose,available,{cookie})).status,200);assert.equal(h.sent.length,sent+1);
  assert.equal((await h.call('/api/account-email/'+purpose,{action:'confirm',code:h.code(purpose)},{cookie})).status,200);
  assert.equal(h.rows('users').find(r=>r.user_id==='a').email,EMAIL);
  assert.equal(h.rows('users').find(r=>r.user_id==='b').email,purpose==='change'?available:'other@example.test');
  assert.equal(h.rows('account_backup_emails').find(r=>r.user_id==='b')?.email,purpose==='backup'?available:undefined);
});
for(const purpose of ['change','backup'])test(`R3: ${purpose} confirmation cannot claim B when its reservation is created by changing back`,async t=>{
  const h=await harness(t),cookie=await peer(h);await h.request(purpose,NEW,{cookie});const code=h.code(purpose);h.advance(60000);
  await h.request('change',NEW);await h.confirm();h.advance(60000);await h.request('change',EMAIL);await h.confirm();
  assert.equal((await h.call('/api/account-email/'+purpose,{action:'confirm',code},{cookie})).status,400);
  assert.equal(h.rows('users').find(r=>r.user_id==='a').email,EMAIL);assert.equal(h.rows('users').find(r=>r.user_id==='b').email,'other@example.test');assert.equal(h.rows('account_backup_emails').length,0);
});
test('R3: Access accepts current A after the return and still cannot provision reserved B',async t=>{
  const h=await harness(t);await h.request('change',NEW);await h.confirm();h.advance(60000);await h.request('change',EMAIL);await h.confirm();const users=h.rows('users'),undo=h.rows('account_email_undo');
  for(const email of [EMAIL,NEW]){
    const access=createApp({authenticate:async()=>({email,verified:true}),now:h.now});
    const response=await access.fetch(new Request('https://peakfade.test/api/bootstrap'),{...h.env,AUTH_MODE:'access'});assert.equal(response.status,email===EMAIL?200:401);
    if(email===EMAIL)assert.equal((await response.json()).account_email,EMAIL);
  }
  assert.deepEqual(h.rows('users'),users);assert.deepEqual(h.rows('account_email_undo'),undo);
});
for(const end of ['expiry','delete-account','delete-entries'])test(`C1: reservation and verified restore proof end on ${end}`,async t=>{
  const h=await harness(t);await h.request('change',NEW);await h.confirm();const proof=(await h.login(EMAIL)).data.recovery.token;
  if(end==='expiry')h.advance(UNDO_MS);else{assert.equal((await h.call('/api/'+end,{confirmation:'DELETE'})).status,200);h.advance(60000);}
  assert.deepEqual((await h.call('/api/account-undo',{action:'restore',token:proof},{cookie:''})).data,{state:'expired'});
  const signed=await h.login(EMAIL);assert.equal(signed.data.signed_in,true);assert.equal(signed.data.recovery,undefined);assert.ok(h.rows('users').some(r=>r.email===EMAIL&&r.user_id!=='a'));
});
test('C1: Access provisioning cannot claim an active reservation either',async t=>{
  const h=await harness(t);await h.request('change',NEW);await h.confirm();
  const access=createApp({authenticate:async()=>({email:EMAIL,verified:true}),now:h.now});
  const response=await access.fetch(new Request('https://peakfade.test/api/bootstrap'),{...h.env,AUTH_MODE:'access'});
  assert.equal(response.status,401);assert.equal(h.rows('users').length,1);
});
test('C1: an invalid sign-in code cannot discover or mint a restore, and proof never extends expiry',async t=>{
  const h=await harness(t);await h.request('change',NEW);await h.confirm();const original=h.rows('account_email_undo')[0];
  const bad=await h.call('/api/auth/verify-code',{email:EMAIL,code:'000000'});assert.equal(bad.status,400);assert.equal(bad.data.recovery,undefined);assert.equal(h.rows('account_email_undo').length,1);
  h.advance(UNDO_MS-1);const proof=await h.login(EMAIL);assert.ok(proof.data.recovery);assert.ok(h.rows('account_email_undo').every(r=>r.expires_at===original.expires_at));
  h.advance(1);assert.deepEqual((await h.call('/api/account-undo',{action:'restore',token:proof.data.recovery.token})).data,{state:'expired'});
});
test('late transaction failure rolls back identity, pending consumption, undo, and invitations',async t=>{
  const h=await harness(t);await h.request('change',NEW);h.DB.sqlite.exec("CREATE TRIGGER synthetic_account_failure BEFORE INSERT ON account_email_undo BEGIN SELECT RAISE(ABORT,'synthetic late failure'); END");
  assert.equal((await h.confirm()).status,500);assert.equal(h.rows('users')[0].email,EMAIL);assert.equal(h.rows('account_email_undo').length,0);assert.equal(h.rows('account_email_codes').length,1);assert.equal(h.sent.length,1);
});
test('uniqueness is authoritative at commit, across primary/backup tables and concurrent sign-up',async t=>{
  const h=await harness(t);await h.request('change',NEW);h.DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run('b',NEW);
  assert.equal((await h.confirm()).status,400);assert.equal(h.rows('users')[0].email,EMAIL);
  assert.throws(()=>h.DB.sqlite.prepare('INSERT INTO account_backup_emails VALUES(?,?,?)').run('a',NEW,START),/ACCOUNT_EMAIL_UNAVAILABLE/);
  h.DB.sqlite.prepare('INSERT INTO account_backup_emails VALUES(?,?,?)').run('a',BACKUP,START);
  assert.throws(()=>h.DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run('c',BACKUP),/ACCOUNT_EMAIL_UNAVAILABLE/);
  assert.throws(()=>h.DB.sqlite.prepare('UPDATE users SET email=? WHERE user_id=?').run(BACKUP,'b'),/ACCOUNT_EMAIL_UNAVAILABLE/);
});
test('backup sign-in uses same account and prompts update; backup notices cover add, replace, remove and sign-in',async t=>{
  const h=await harness(t);await h.request('backup',BACKUP);assert.equal((await h.confirm('backup')).status,200);
  assert.match(h.sent.at(-1).text_body,/backup email.*added/s);assert.deepEqual(h.sent.at(-1).to,[EMAIL]);
  const signed=await h.login(BACKUP);assert.equal(signed.status,200);assert.equal(signed.data.backup_login,true);assert.equal(h.rows('users').length,1);
  assert.match(h.sent.at(-1).text_body,/Someone signed in/);assert.deepEqual(h.sent.at(-1).to,[EMAIL]);
  const state=await h.call('/api/account-email',undefined,{cookie:signed.headers.get('Set-Cookie')});assert.equal(state.data.backup_login,true);
  h.advance(60000);await h.request('backup','second@example.test');await h.confirm('backup');
  assert.deepEqual(h.sent.slice(-2).map(m=>m.to[0]).sort(),[EMAIL,BACKUP].sort());assert.ok(h.sent.slice(-2).every(m=>/backup email was changed/.test(m.text_body)));
  await h.call('/api/account-email/backup',{action:'remove'});assert.equal(h.rows('account_backup_emails').length,0);
  assert.deepEqual(h.sent.slice(-2).map(m=>m.to[0]).sort(),[EMAIL,'second@example.test'].sort());assert.ok(h.sent.slice(-2).every(m=>/was removed/.test(m.text_body)));
});
test('confirmed backup can become primary atomically and receives the change undo notice',async t=>{
  const h=await harness(t);await h.request('backup',BACKUP);await h.confirm('backup');h.advance(60000);
  await h.request('change',BACKUP);assert.equal((await h.confirm()).status,200);assert.equal(h.rows('users')[0].email,BACKUP);assert.equal(h.rows('account_backup_emails').length,0);
  assert.deepEqual(h.sent.slice(-2).map(m=>m.to[0]).sort(),[EMAIL,BACKUP].sort());assert.equal(h.sent.at(-1).text_body,h.sent.at(-2).text_body);
});
test('change notices have masking, Settings zone/clock, help line and no medical content',async t=>{
  const h=await harness(t);await h.request('change',NEW);await h.confirm();const mail=h.sent.at(-1);
  assert.equal(mail.sender,SENDERS.account);assert.deepEqual(mail.custom_headers,[{header:'Reply-To',value:'support@peakfade.com'}]);assert.equal(mail.html_body,undefined);
  assert.match(mail.text_body,/n\*\*\*@e\*\*\*\.test/);assert.ok(mail.text_body.includes(formatTime(START,{timezone:'America/New_York',time_format:'12'})));assert.match(mail.text_body,/America\/New_York/);assert.ok(mail.text_body.includes(HELP_LINE));
  assert.doesNotMatch(mail.text_body,/new@example|dose|medicine|jab|weight|GLP-1/i);assert.equal(h.rows('account_email_undo')[0].token_hash,await hash(h.undo()));
  assert.ok(!JSON.stringify(h.rows('account_email_undo')).includes(h.undo()));
});
test('undo GET and inspect are safe; restore single-use revokes every session and backup with 24-hour cooldown',async t=>{
  const h=await harness(t);await h.request('backup',BACKUP);await h.confirm('backup');h.advance(60000);await h.request('change',NEW);await h.confirm();const token=h.undo();
  const before=h.rows('users');assert.equal((await h.call('/account-undo?token='+token)).status,200);assert.equal((await h.call('/api/account-undo?token='+token)).status,405);
  assert.deepEqual((await h.call('/api/account-undo',{action:'inspect',token})).data,{state:'valid'});assert.deepEqual(h.rows('users'),before);
  const result=await h.call('/api/account-undo',{action:'restore',token},{cookie:''});assert.deepEqual(result.data,{state:'restored'});assert.equal(result.headers.get('Set-Cookie'),sessionCookie());
  assert.equal(h.rows('users')[0].email,EMAIL);assert.equal(h.rows('login_sessions').length,0);assert.equal(h.rows('account_backup_emails').length,0);assert.equal(h.rows('account_email_codes').length,0);
  assert.deepEqual((await h.call('/api/account-undo',{action:'restore',token})).data,{state:'expired'});assert.equal((await h.call('/api/bootstrap')).status,401);
  const fresh=await h.login(EMAIL),cookie=fresh.headers.get('Set-Cookie');assert.equal((await h.request('change',NEW,{cookie})).status,409);
  h.advance(COOLDOWN_MS);assert.equal((await h.request('change',NEW,{cookie})).status,200);
});
for(const conflict of ['expired','primary','backup'])test(`undo fails safely when ${conflict}`,async t=>{
  const h=await harness(t);await h.request('change',NEW);await h.confirm();const token=h.undo();
  if(conflict==='expired')h.advance(UNDO_MS);
  else{h.DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run('b',conflict==='primary'?EMAIL:'other@example.test');if(conflict==='backup')h.DB.sqlite.prepare('INSERT INTO account_backup_emails VALUES(?,?,?)').run('b',EMAIL,START);}
  const before=h.rows('users');assert.deepEqual((await h.call('/api/account-undo',{action:'restore',token})).data,{state:conflict==='expired'?'expired':'taken'});assert.deepEqual(h.rows('users'),before);assert.equal(h.rows('login_sessions').length,1);
});
test('original undo survives subsequent changes',async t=>{
  const h=await harness(t);await h.request('change',NEW);await h.confirm();const original=h.undo();h.advance(60000);await h.request('change','third@example.test');await h.confirm();
  assert.deepEqual((await h.call('/api/account-undo',{action:'restore',token:original})).data,{state:'restored'});assert.equal(h.rows('users')[0].email,EMAIL);assert.equal(h.rows('account_email_undo').length,0);
});
for(const route of ['delete-entries','delete-account'])test(`${route} removes every new row; export includes only confirmed backup and no token/code/undo`,async t=>{
  const h=await harness(t);await h.request('backup',BACKUP);await h.confirm('backup');h.advance(60000);await h.request('change',NEW);await h.confirm();h.advance(60000);await h.request('backup','pending@example.test');
  const exported=await h.call('/api/export/data.json');assert.equal(exported.status,200);assert.equal(exported.data.format_version,10);assert.equal(exported.data.tables.account_backup_emails[0].email,BACKUP);
  assert.doesNotMatch(JSON.stringify(exported.data),/token_hash|code_hash|account_email_undo|account_email_codes|account_email_limits|account-undo#|pending@example/);
  assert.equal((await h.call('/api/'+route,{confirmation:'DELETE'})).status,200);
  for(const table of ACCOUNT_EMAIL_TABLES)assert.equal(h.rows(table).length,0,table);
  assert.equal(h.rows('users').length,route==='delete-account'?0:1);
});
test('pending old-address invitations are cancelled and existing links stay keyed to user ID',async t=>{
  const h=await harness(t);h.DB.sqlite.exec("INSERT INTO users(user_id,email) VALUES('b','other@example.test')");
  h.DB.sqlite.prepare("INSERT INTO coach_invites(id,create_digest,owner_id,invited_email,shared_name,can_plan,state,created_at,expires_at) VALUES('invite','digest','b',?,'Other',0,'pending',?,?)").run(EMAIL,START,START+86400000);
  await h.request('change',NEW);await h.confirm();assert.equal(h.rows('coach_invites')[0].state,'cancelled');
  assert.equal((await h.call('/api/coach-inbox')).status,200);assert.equal((await h.call('/api/following')).status,200);
});
for(const role of ['watch','planning'])test(`${role} coach context cannot see either address or invoke any account route`,async t=>{
  const h=await harness(t),headers={'X-Peakfade-Context':'coach:11111111-1111-4111-8111-111111111111'};
  h.DB.sqlite.exec("INSERT INTO users(user_id,email) VALUES('b','private.owner@example.test'); INSERT INTO settings(user_id) VALUES('b'); INSERT INTO account_backup_emails VALUES('b','private.backup@example.test',0)");
  h.DB.sqlite.prepare("INSERT INTO coach_links(id,owner_id,coach_id,shared_name,can_plan,picker_code,actor_ref,created_at) VALUES('11111111-1111-4111-8111-111111111111','b','a','Owner',?,'AAAA','BBBB',?)").run(Number(role==='planning'),START);
  const shared=await h.call('/api/bootstrap',undefined,{headers});assert.equal(shared.status,200);assert.doesNotMatch(JSON.stringify(shared.data),/private\.owner|private\.backup|account_email|backup_email/);
  const read=await h.call('/api/account-email',undefined,{headers});assert.equal(read.status,403);assert.equal(read.data.code,'COACH_ACTION_DENIED');
  for(const path of ['/api/account-email/change','/api/account-email/backup','/api/account-undo']){
    const result=await h.call(path,{action:'request',email:NEW},{headers});assert.equal(result.status,403);assert.equal(result.data.code,'COACH_ACTION_DENIED');
  }
  assert.equal(renderAccountEmail({auth_mode:'own',account_email:EMAIL,account_email_state:{backup_email:BACKUP},view_context:{role}}),'');assert.equal(h.sent.length,0);
});
test('reminder/notification destinations and Support copies use only the new primary, never backup',async t=>{
  const h=await harness(t);await h.request('backup',BACKUP);await h.confirm('backup');h.advance(60000);await h.request('change',NEW);await h.confirm();
  assert.equal((await h.call('/api/reminders',{...REMINDER_DEFAULTS,enabled:1,channel:'email'},{method:'PUT'})).status,200);
  assert.equal((await h.call('/api/plans',{medication_id:'ozempic',rule:'interval',interval_days:1,local_time:'12:02',timezone:'UTC',start_date:'2030-03-14',dose:1})).status,201);
  await h.app.scheduled({},h.env);h.advance(60000);await h.app.scheduled({},h.env);
  const reminders=h.sent.filter(m=>m.sender===SENDERS.reminders);assert.equal(reminders.length,1);assert.deepEqual(reminders[0].to,[NEW]);
  const r=await h.call('/api/support',{id:crypto.randomUUID(),topic:'bug',message:'Synthetic account check.',include_app_details:false});assert.equal(r.status,200);
  assert.deepEqual(h.sent.at(-1).to,[NEW]);assert.equal(h.sent.at(-1).sender,SENDERS.supportCopy);
  assert.equal(h.sent.filter(m=>m.sender===SENDERS.supportCopy&&m.to.includes(BACKUP)).length,0);
});
test('revoking a session after authentication prevents its in-flight account write',async t=>{
  const h=await harness(t);await h.request('change',NEW);const prepare=h.DB.prepare;let once=false;
  h.DB.prepare=sql=>{const statement=prepare(sql);if(sql==='SELECT * FROM account_email_codes WHERE user_id=? AND purpose=?'){
    const first=statement.first;statement.first=async()=>{const row=await first();if(!once){once=true;h.DB.sqlite.exec("DELETE FROM login_sessions WHERE user_id='a'");}return row;};
  }return statement;};
  const result=await h.confirm();assert.ok(result.status>=400);assert.equal(h.rows('users')[0].email,EMAIL);assert.equal(h.rows('account_email_undo').length,0);
});
test('request replacement between code lookup and claim wins atomically',async t=>{
  const h=await harness(t);await h.request('change',NEW);h.advance(60000);const old=h.code(),prepare=h.DB.prepare;let once=false;
  h.DB.prepare=sql=>{const statement=prepare(sql);if(sql==='SELECT * FROM account_email_codes WHERE user_id=? AND purpose=?'){
    const first=statement.first;statement.first=async()=>{const row=await first();if(!once){once=true;assert.equal((await h.request('change','latest@example.test')).status,200);}return row;};
  }return statement;};
  assert.equal((await h.confirm('change',old)).status,400);assert.equal(h.rows('users')[0].email,EMAIL);assert.equal(h.rows('account_email_codes')[0].email,'latest@example.test');assert.equal((await h.confirm()).status,200);
});
test('cross-origin undo and account writes, unknown fields and methods fail closed',async t=>{
  const h=await harness(t);for(const path of ['/api/account-email/change','/api/account-undo']){
    assert.equal((await h.call(path,{action:'restore',token:'a'.repeat(64)},{headers:{Origin:'https://other.test'}})).status,403);
    assert.equal((await h.call(path,{action:'request',email:NEW,user_id:'b'})).status,400);
  }
});
test('Logged list excludes skipped/moved/unlogged occurrences while its calendar input keeps them',()=>{
  const data=listsFixture(),all=monthLogEntries(data,'2026-11',{now:LISTS_NOW});assert.ok(all.some(r=>r.kind==='occurrence'));
  const logged=all.filter(r=>r.kind!=='occurrence'),html=renderMonthEntries(data,'2026-11',{now:LISTS_NOW});
  assert.doesNotMatch(html,/Skipped|Moved from|Not logged/);assert.ok(html.includes(`All November entries`)||logged.length<=3);
  const empty={...data,jabs:[],check_ins:[],side_effects:[],weights:[],feelings:[],daily_appetite:[],vials:[]};assert.match(renderMonthEntries(empty,'2026-11',{now:LISTS_NOW}),/Nothing yet in November/);
});
test('all 248 account previews cover four widths, both themes, forms, undo, backup, login and each mail',()=>{
  assert.equal(ACCOUNT_EMAIL_VARIANTS.length,248);for(const v of ACCOUNT_EMAIL_VARIANTS){const html=readFileSync(new URL(`../../preview/${v.name}.html`,import.meta.url),'utf8');assert.ok(html.includes(`${v.width} px`));assert.ok(html.includes(`data-theme="${v.theme}"`));assert.doesNotMatch(html,/<script|<form|<iframe/);}
  assert.match(renderUndo('valid'),/data-undo-confirm/);assert.doesNotMatch(renderUndo('expired'),/data-undo-confirm/);
});
test('real account binding prevents duplicate writes, requires readback after errors, and drops stale results',async()=>{
  for(const scenario of ['success','error','stale']){
    const listeners={},controls=[{disabled:false}],error={textContent:'',focus(){this.focused=true;},append(button){this.reload=button;}},calls=[],reloads=[];
    const panel={addEventListener:(name,fn)=>{listeners[name]=fn;},querySelector:()=>error,querySelectorAll:()=>controls,
      ownerDocument:{createElement:()=>({addEventListener(name,fn){this.click=fn;}})}};
    let live=true,resolve,reject;
    bindAccountEmail({querySelector:()=>panel},{current:()=>live,api:(...args)=>{calls.push(args);return new Promise((a,b)=>{resolve=a;reject=b;});},reload:async(...args)=>reloads.push(args)});
    const target={closest:selector=>selector==='[data-account-purpose]'?{dataset:{accountPurpose:'backup',accountAction:'remove'}}:null};
    listeners.click({target});listeners.click({target});assert.equal(calls.length,1);assert.equal(controls[0].disabled,true);
    if(scenario==='error')reject(new Error('Synthetic unknown result'));else{if(scenario==='stale')live=false;resolve({removed:true});}
    await new Promise(r=>setImmediate(r));
    if(scenario==='success'){assert.equal(reloads.length,1);assert.equal(reloads[0][0],'Backup email removed.');}
    else if(scenario==='error'){assert.match(error.textContent,/Reload account settings/);assert.equal(controls[0].disabled,true);listeners.click({target});assert.equal(calls.length,1);error.reload.click();assert.equal(reloads.length,1);}
    else assert.equal(reloads.length,0);
  }
});

test('C2-C3: feedback stays beside each action and pending controls share the normal wrapping button row',()=>{
  for(const group of ['change','backup','remove']){
    const html=renderAccountEmail({auth_mode:'own',account_email:EMAIL,account_email_state:{backup_email:BACKUP,feedback:{[group]:{message:'Saved here',error:'Error here'}},pending:[{purpose:'change',email:NEW},{purpose:'backup',email:BACKUP}]}});
    const start=html.indexOf(`data-account-group="${group}"`),next=html.indexOf('data-account-group=',start+1),section=html.slice(start,next<0?undefined:next);
    assert.match(section,/data-account-status="[^"]+" role="status" tabindex="-1">Saved here/);assert.match(section,/data-account-error="[^"]+" role="alert" tabindex="-1">Error here/);
    if(group!=='remove')assert.match(section,new RegExp(`<div class="button-row"><button[^>]*>Confirm [^<]+</button><button type="button" data-account-purpose="${group}" data-account-action="cancel">`));
    assert.ok(section.indexOf('</details>')<section.indexOf('data-account-status='),'success remains visible after the disclosure closes');
  }
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');assert.match(css,/\.button-row\{display:flex;gap:10px;flex-wrap:wrap;/);assert.match(css,/button\{[^}]*min-height:44px/);
});
test('C2: the real binder routes errors, readback and focus to the initiating group',async()=>{
  for(const [purpose,action,group] of [['change','cancel','change'],['backup','cancel','backup'],['backup','remove','remove']]){
    const listeners={},regions=Object.fromEntries(['change','backup','remove'].map(g=>[g,{textContent:'',focus(){this.focused=true;},append(b){this.button=b;}}])),reloads=[];
    const panel={addEventListener:(k,fn)=>{listeners[k]=fn;},querySelector:s=>regions[s.match(/="([^"]+)"/)[1]],querySelectorAll:()=>[],ownerDocument:{createElement:()=>({addEventListener(k,fn){this.click=fn;}})}};
    bindAccountEmail({querySelector:()=>panel},{api:async()=>{throw new Error('Scoped failure');},reload:async(...args)=>reloads.push(args)});
    listeners.click({target:{closest:s=>s==='[data-account-purpose]'?{dataset:{accountPurpose:purpose,accountAction:action}}:null}});await new Promise(r=>setImmediate(r));
    assert.match(regions[group].textContent,/Scoped failure/);assert.equal(regions[group].focused,true);
    for(const other of Object.keys(regions).filter(g=>g!==group))assert.equal(regions[other].textContent,'');
    regions[group].button.click();assert.deepEqual(reloads[0],['',`[data-account-status="${group}"]`,group]);
  }
});
for(const outcome of ['restored','expired','taken','network'])test(`C1: real sign-in client offers explicit restore and handles ${outcome} without another write`,async()=>{
  const listeners={},calls=[],focused=[],redirects=[],restore={disabled:false},error={textContent:''};let finish;
  const root={innerHTML:renderLogin({siteKey:'test'}),addEventListener:(k,fn)=>{listeners[k]=fn;},querySelector(s){
    if(s==='#login-check')return {dataset:{sitekey:'test'}};if(s==='#login-error')return error;
    if(s==='h1')return {textContent:this.innerHTML.match(/<h1>([^<]+)/)?.[1]};if(s==='input'||s==='[data-login-recovery-status]')return {focus:()=>focused.push(s)};
    if(s==='[data-login-restore]')return restore;return null;
  },querySelectorAll:()=>root.innerHTML.includes('data-login-restore')?[restore]:[]};
  // i18n-4-3: login.js's language (this device's, then the browser's, then English: none here, so English).
  const context=createContext({renderLogin,renderLoginRecovery,deviceLanguage,pageTitle:s=>s,document:{querySelector:()=>root,documentElement:{dataset:{}},createElement:()=>({}),head:{append(){}},title:''},
    window:{addEventListener(){}},location:{replace:u=>redirects.push(u),reload(){}},sessionStorage:{removeItem(){throw new Error('Recovery must not touch storage');}},
    FormData:class{get(){return '123456';}},fetch:async(url,init)=>{calls.push({url,init});if(url.includes('verify-code'))return Response.json({signed_in:false,recovery:{token:'c'.repeat(64),changed_at:'16 Nov 2026, 11:30 (Europe/Copenhagen)'}});return new Promise((resolve,reject)=>{finish=()=>outcome==='network'?reject(new Error('Unknown result')):resolve(Response.json({state:outcome}));});}});
  runInContext(readFileSync(new URL('../public/login.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,''),context);runInContext("email='alex@example.test';show('code')",context);
  await listeners.submit({preventDefault(){},target:{dataset:{step:'code'},reportValidity:()=>true}});
  assert.equal(calls.length,1);assert.equal(redirects.length,0);assert.match(root.innerHTML,/You are not signed in/);assert.match(root.innerHTML,/16 Nov 2026/);assert.match(root.innerHTML,/undo link we emailed/);assert.match(root.innerHTML,/data-login-restore/);assert.doesNotMatch(root.innerHTML,/cccccccc/);
  const click=()=>listeners.click({target:{closest:s=>s==='[data-login-restore]'?restore:null}});click();click();assert.equal(calls.length,2);assert.equal(restore.disabled,true);assert.equal(calls[1].url,'/api/account-undo');
  assert.deepEqual(JSON.parse(calls[1].init.body),{action:'restore',token:'c'.repeat(64)});assert.equal(calls[1].init.cache,'no-store');finish();await new Promise(r=>setImmediate(r));
  assert.doesNotMatch(root.innerHTML,/data-login-restore/);click();assert.equal(calls.length,2);assert.equal(redirects.length,0);assert.ok(focused.includes('[data-login-recovery-status]'));
  assert.match(root.innerHTML,outcome==='restored'?/Every device is signed out/:outcome==='network'?/result could not be confirmed/:outcome==='taken'?/no longer available/:/expired or has already been used/);
});
