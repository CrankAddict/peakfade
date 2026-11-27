import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { database } from './d1.mjs';
import { mcpFixture, intent } from './mcp-fixtures.mjs';
import { createApp } from '../server/worker.js';
import { REVIEWER_ID, reviewerConfig } from '../server/reviewer.js';
import { resetReviewer } from '../server/reviewer-reset.js';
import { RETENTION_CRON } from '../server/inactive-accounts.js';
import { CONSENT_VERSIONS } from '../public/lib/consent.js';
import { createApiClient } from '../public/lib/session.js';
import { renderLogin } from '../public/lib/login-ui.js';

const winter = Date.parse('2026-11-16T03:00:00Z'), day = 86400000;
const secret = () => randomBytes(16).toString('hex');
function harness(t, base) {
  const db = base?.db ?? database({consented:false});
  if (!base) t.after(()=>db.close());
  let at = winter, tokenId = 0, challenge = true;
  const mail = [], external = [];
  const env = {DB:db,AUTH_MODE:'own',REVIEWER_EMAIL:`fixture-${crypto.randomUUID()}@example.test`,REVIEWER_CODE:secret(),
    SMTP2GO_API_KEY:'synthetic-mail',TURNSTILE_SECRET:'fixture-only',TURNSTILE_SITE_KEY:'fixture-only',...base?.env};
  const transport = async (url,init) => {
    if (String(url).endsWith('/siteverify')) return Response.json({success:challenge,hostname:'app.peakfade.com',action:'login'});
    if (String(url).endsWith('/email/send')) { mail.push(JSON.parse(init.body));return Response.json({data:{succeeded:1,failed:0,failures:[]}}); }
    external.push(String(url));throw new Error('Unexpected fixture transport');
  };
  const app = createApp({now:()=>at,apiEnabled:true,loginFetch:transport,accountFetch:transport,reminderFetch:transport,
    supportFetch:transport,coachFetch:transport,garminFetch:transport,intervalsFetch:transport});
  const call = (path,method='GET',body,cookie) => app.fetch(new Request('https://app.peakfade.com'+path,{method,
    headers:{'CF-Connecting-IP':'192.0.2.1','Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
  const email = env.REVIEWER_EMAIL;
  const request = (address=email,token='test-'+(++tokenId))=>call('/api/auth/request-code','POST',{email:address,turnstile:token});
  const verify = (code,address=email)=>call('/api/auth/verify-code','POST',{email:address,code});
  const login = async () => {
    assert.equal((await request()).status,200);
    const response = await verify(env.REVIEWER_CODE);
    assert.equal(response.status,200);
    return response.headers.get('Set-Cookie').split(';')[0];
  };
  return {db,env,email,mail,external,call,request,verify,login,app,set:time=>{at=time;base?.set(time);},
    challenge:value=>{challenge=value;},tick:()=>app.scheduled({cron:RETENTION_CRON,scheduledTime:at},env)};
}

test('missing and malformed settings preserve ordinary email login and do no reset work',async t=>{
  for (const bad of [{REVIEWER_EMAIL:undefined},{REVIEWER_EMAIL:'bad'},{REVIEWER_CODE:undefined},{REVIEWER_CODE:'123456'},{REVIEWER_CODE:'a'.repeat(32)}]) {
    const h = harness(t);Object.assign(h.env,bad);
    assert.equal(reviewerConfig(h.env),null);
    assert.equal(await resetReviewer({...h.env,DB:null},winter),'off');
    assert.equal((await h.request()).status,200);
    const ordinary = h.mail[0].text_body.match(/\b\d{6}\b/)[0];
    assert.equal((await h.verify(ordinary)).status,200);
    assert.notEqual(h.db.sqlite.prepare('SELECT user_id FROM users').get().user_id,REVIEWER_ID);
  }
});
test('only the seeded identity gets a fixed-code challenge, with ordinary limits and one-use consumption',async t=>{
  const h=harness(t);
  assert.equal((await h.request()).status,503);
  assert.equal(await resetReviewer(h.env,winter),'reset');
  h.set(winter+60001);
  h.challenge(false);assert.equal((await h.request()).status,400);h.challenge(true);
  assert.equal((await h.verify(h.env.REVIEWER_CODE)).status,400);
  assert.deepEqual(await (await h.request(h.email.toUpperCase(),'once')).json(),{reviewer:true});
  assert.equal((await h.request(h.email,'once')).status,400);
  assert.equal((await h.request()).status,429);
  for(let i=0;i<5;i++) assert.equal((await h.verify(secret())).status,400);
  assert.equal((await h.verify(h.env.REVIEWER_CODE)).status,400);
  h.set(winter+120002);
  assert.equal((await h.request()).status,200);
  const results=await Promise.all([h.verify(h.env.REVIEWER_CODE),h.verify(h.env.REVIEWER_CODE)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
  assert.equal(h.db.sqlite.prepare('SELECT user_id FROM login_sessions').get().user_id,REVIEWER_ID);
  assert.equal(h.mail.length,0);
  assert.equal((await h.request('ordinary@example.test')).status,200);
  assert.equal((await h.verify(h.env.REVIEWER_CODE,'ordinary@example.test')).status,400);
  assert.equal((await h.verify(h.mail[0].text_body.match(/\b\d{6}\b/)[0],'ordinary@example.test')).status,200);
});
test('rotation, expiry and disabling invalidate outstanding reviewer challenges',async t=>{
  const h=harness(t);await resetReviewer(h.env,winter);await h.request();
  const old=h.env.REVIEWER_CODE;h.env.REVIEWER_CODE=secret();
  assert.equal((await h.verify(old)).status,400);assert.equal((await h.verify(h.env.REVIEWER_CODE)).status,400);
  h.set(winter+60001);await h.request();h.set(winter+11*60000+1);
  assert.equal((await h.verify(h.env.REVIEWER_CODE)).status,400);
  await h.request();delete h.env.REVIEWER_EMAIL;
  assert.equal((await h.verify(h.env.REVIEWER_CODE)).status,400);
  h.set(winter+13*60000);assert.equal((await h.request()).status,403);assert.equal(h.mail.length,0);
});
test('a correct reviewer code is refused once the shared email verification quota is spent',async t=>{
  const h=harness(t);await resetReviewer(h.env,winter);await h.request();
  h.db.sqlite.prepare("INSERT INTO login_limits(bucket,subject,email,count,expires_at) VALUES('email-try',?,?,20,?)").run(h.email,h.email,winter+900000);
  assert.equal((await h.verify(h.env.REVIEWER_CODE)).status,429);
  assert.equal(h.db.sqlite.prepare('SELECT count(*) n FROM login_sessions').get().n,0);
});
test('primary, backup, undo and renamed configuration cannot adopt another identity',async t=>{
  for (const kind of ['primary','backup','undo','changed']) {
    const h=harness(t),sql=h.db.sqlite;
    if(kind==='changed'){await resetReviewer(h.env,winter-day);h.env.REVIEWER_EMAIL='somewhere@example.test';}
    sql.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run('ordinary',kind==='primary'?h.email:'person@example.test');
    if(kind==='backup')sql.prepare("INSERT INTO account_backup_emails VALUES('ordinary',?,?)").run(h.email,winter);
    if(kind==='undo')sql.prepare("INSERT INTO account_email_undo(token_hash,user_id,old_email,new_email,created_at,expires_at) VALUES('proof','ordinary',?,'person@example.test',?,?)").run(h.email,winter,winter+day);
    const users=sql.prepare('SELECT * FROM users').all(),seeds=sql.prepare('SELECT * FROM reviewer_reset').all();
    await assert.rejects(resetReviewer(h.env,winter));
    assert.deepEqual(sql.prepare('SELECT * FROM users').all(),users);assert.deepEqual(sql.prepare('SELECT * FROM reviewer_reset').all(),seeds);
    if(kind!=='changed'){
      assert.equal((await h.request()).status,200);assert.equal(h.mail.length,1);
      assert.equal((await h.verify(h.env.REVIEWER_CODE)).status,400);
    }
  }
});
test('scheduled local time, duplicate ticks, rollback, next-day repair and inactivity exclusion',async t=>{
  const h=harness(t),sql=h.db.sqlite,summer=Date.parse('2026-07-01T02:00:00Z');
  h.set(summer-60000);await h.tick();assert.equal(sql.prepare('SELECT count(*) n FROM users').get().n,0);
  h.set(summer);await h.tick();assert.equal(sql.prepare('SELECT local_day FROM reviewer_reset').get().local_day,'2026-07-01');
  h.set(winter);await Promise.all([resetReviewer(h.env,winter),resetReviewer(h.env,winter)]);
  assert.equal(sql.prepare('SELECT local_day FROM reviewer_reset').get().local_day,'2026-11-16');
  sql.prepare("UPDATE weights SET notes='review edit' WHERE user_id=?").run(REVIEWER_ID);
  assert.equal(await resetReviewer(h.env,winter+60000),'already_reset');
  sql.exec("CREATE TRIGGER late_seed_error BEFORE UPDATE ON reviewer_reset BEGIN SELECT RAISE(ABORT,'late seed failure'); END");
  await assert.rejects(resetReviewer(h.env,winter+day),/late seed failure/);
  assert.equal(sql.prepare('SELECT DISTINCT notes FROM weights').get().notes,'review edit');
  sql.exec('DROP TRIGGER late_seed_error');
  assert.equal(await resetReviewer(h.env,winter+day),'reset');assert.equal(sql.prepare('SELECT DISTINCT notes FROM weights').get().notes,'');
  sql.prepare('UPDATE retention_release SET activated_at=?').run(winter-1200*day);
  sql.prepare('UPDATE users SET retention_check_at=?,inactive_after=? WHERE user_id=?').run(winter-day,winter-day,REVIEWER_ID);
  sql.prepare("INSERT INTO account_retention(user_id,cycle_id,deletion_at,stage) VALUES(?,'stale',?,0)").run(REVIEWER_ID,winter-day);
  delete h.env.REVIEWER_CODE;assert.equal((await h.tick()).selected,0);
  assert.ok(sql.prepare('SELECT 1 FROM users WHERE user_id=?').get(REVIEWER_ID));assert.equal(h.mail.length,0);
});
test('app refusals keep the browser session and push, produce no outbound requests',async t=>{
  const h=harness(t);await resetReviewer(h.env,winter);const cookie=await h.login();
  for(const [path,body] of [['/api/account-email/change',{action:'request'}],['/api/account-email/backup',{action:'remove'}],
    ['/api/delete-account',{confirmation:'DELETE'}],['/api/garmin/connect',{}],['/api/intervals/connect',{}],
    ['/api/coach-invites',{}],['/api/coach-invite-send/old',{}],['/api/coach-accept/old',{}],['/api/support',{}]]) {
    const res=await h.call(path,'POST',body,cookie);assert.equal(res.status,403,path);assert.equal((await res.json()).code,'demo_restricted');
  }
  for(const path of ['/garmin/callback','/intervals/callback'])assert.equal((await h.call(path,'GET',undefined,cookie)).status,403);
  const api=createApiClient({fetch:(path,init)=>h.call(path,init.method,init.body&&JSON.parse(init.body),cookie)});
  await assert.rejects(api.api('reminders','PUT',{enabled:1,channel:'both'}),/push reminders only/);
  assert.equal(api.status,'ready');
  await api.api('reminders','PUT',{enabled:1,channel:'push'});const data=await api.api('bootstrap');
  assert.equal(data.reviewer_demo,true);assert.equal(data.settings.level_average,'on');assert.equal(data.consent.terms_version,CONSENT_VERSIONS.terms_version);
  assert.equal(data.jabs.length,4);assert.equal(data.weights.length,6);assert.equal(data.plans.length,1);assert.equal(data.vials.length,1);
  assert.equal(data.check_ins.length,3);assert.ok(data.daily_metric_values.every(v=>v.source_kind==='manual'));
  assert.equal(h.mail.length,0);assert.deepEqual(h.external,[]);
  assert.match(renderLogin({step:'reviewer'}),/maxlength="32"/);assert.match(renderLogin({step:'code'}),/maxlength="6"/);
});
test('real login session authorizes OAuth and chart, keys and grants survive reset with new cursors',async t=>{
  const f=await mcpFixture(t),h=harness(t,f);h.set(winter);
  const ordinary=f.db.sqlite.prepare("SELECT * FROM weights WHERE user_id='owner'").all();
  await resetReviewer(h.env,winter);const cookie=await h.login();f.sessions.demo=cookie.split('=')[1];
  h.set(winter+day-60000);
  assert.equal((await f.begin({},null)).status,303);
  const connection=await f.connect({uid:'demo',bits:['can_read','can_write']});
  const key=await f.key(REVIEWER_ID,{can_write:true});
  const chart=async access=>{
    const r=(await f.tool(access,'show_level_chart')).body.result;assert.equal(r.isError,false);
    assert.ok(r.structuredContent.medicines[0].level_now_mg>0);assert.ok(r._meta['peakfade/plot'].planned.length);
    assert.ok(r._meta['peakfade/plot'].weight.weights.length);
  };
  await chart(connection.access_token);
  const args={type:'reminders',record:{enabled:1,channel:'email'},idempotency_key:intent(f.now()),expected_version:await f.mcpVersion(connection.access_token)};
  const refused=(await f.tool(connection.access_token,'save_record',args)).body.result;
  assert.equal(refused.isError,true);assert.match(refused.content[0].text,/push reminders only/);
  const version=await f.version(key.key);
  const rest=await f.save(key.key,'reminders',args.record,{token:version,method:'PUT'});
  assert.equal(rest.status,403);assert.equal(rest.body.error.code,'demo_restricted');assert.match(rest.body.error.message,/push reminders only/);
  const snapshot=await f.call('/v1/subjects/self/snapshot',key.key);
  assert.equal(snapshot.status,200);assert.ok(snapshot.body.changes_cursor);
  const tables=['login_sessions','api_grants','api_key_secrets','api_oauth_connections','api_oauth_people','api_oauth_families','api_oauth_tokens','api_grant_subjects','api_rate_accounts','api_usage_daily'];
  const before=tables.map(f.rows);
  h.set(winter+day);await resetReviewer(h.env,winter+day);
  assert.deepEqual(tables.map(f.rows),before);
  assert.deepEqual(f.db.sqlite.prepare("SELECT * FROM weights WHERE user_id='owner'").all(),ordinary);
  const feed=await f.call('/v1/subjects/self/changes?cursor='+encodeURIComponent(snapshot.body.changes_cursor),key.key);
  assert.equal(feed.status,410);assert.equal(feed.body.error.resync_required,true);
  const stale=await f.save(key.key,'reminders',{enabled:1,channel:'push'},{token:version,method:'PUT'});
  assert.equal(stale.status,409);
  await chart(connection.access_token);
  h.set(winter+2*day);const fresh=await f.refresh(connection.refresh_token);assert.equal(fresh.status,200);
  await chart(fresh.body.access_token);
  assert.equal((await f.call('/v1/contexts',key.key)).status,200);
});

test('an in-flight ordinary challenge keeps its address, and nightly work never consumes it',async t=>{
  const h=harness(t),code=h.env.REVIEWER_CODE;
  delete h.env.REVIEWER_CODE;
  assert.equal((await h.request()).status,200);
  h.env.REVIEWER_CODE=code;
  await assert.rejects(resetReviewer(h.env,winter));
  assert.equal((await h.verify(h.mail[0].text_body.match(/\b\d{6}\b/)[0])).status,200);
  assert.notEqual(h.db.sqlite.prepare('SELECT user_id FROM users').get().user_id,REVIEWER_ID);
  await assert.rejects(resetReviewer(h.env,winter+day));
});

test('incoming coach invitations and stale queued email stay away from the shared account',async t=>{
  const h=harness(t),sql=h.db.sqlite;await resetReviewer(h.env,winter);
  const person='person@example.test';await h.request(person);
  const res=await h.verify(h.mail[0].text_body.match(/\b\d{6}\b/)[0],person),cookie=res.headers.get('Set-Cookie').split(';')[0];
  await h.call('/api/consent','POST',{...CONSENT_VERSIONS,terms_accepted:true,health_consent:true},cookie);
  const invite={request_id:crypto.randomUUID(),email:h.email,shared_name:'Test',can_plan:false};
  const rejected=await h.call('/api/coach-invites','POST',invite,cookie);
  assert.equal(rejected.status,403);assert.equal((await rejected.json()).code,'demo_restricted');
  assert.equal(sql.prepare('SELECT count(*) n FROM coach_invites').get().n,0);
  sql.prepare("INSERT INTO reminder_preferences(user_id,enabled,channel,coach_changes) VALUES(?,1,'both',1)").run(REVIEWER_ID);
  sql.prepare("INSERT INTO reminder_deliveries(user_id,event_key,target,kind,due_at,expires_at) VALUES(?,'stale','email','coach',?,?)").run(REVIEWER_ID,winter,winter+60000);
  const run=await h.app.scheduled({cron:'* * * * *',scheduledTime:winter},h.env);
  assert.equal(run.run_errors,0);assert.equal(sql.prepare("SELECT state FROM reminder_deliveries WHERE event_key='stale'").get().state,'cancelled');
  assert.equal(h.mail.length,1);
});

test('reset restores a changed timezone without granting an extra API usage window',async t=>{
  const f=await mcpFixture(t),h=harness(t,f);h.set(winter);
  await resetReviewer(h.env,winter);
  const key=await f.key(REVIEWER_ID,{can_write:true});
  h.set(winter+day-60000);
  const changed=await f.save(key.key,'settings',{timezone:'America/New_York',time_format:'12'},{method:'PUT',token:await f.version(key.key)});
  assert.equal(changed.status,200);
  const rate=()=>f.db.sqlite.prepare('SELECT day_count,day_start,day_reset_at,day_timezone FROM api_rate_accounts WHERE actor_id=?').get(REVIEWER_ID);
  const before=rate();h.set(winter+day);await resetReviewer(h.env,winter+day);
  const after=rate();assert.equal(after.day_timezone,'Europe/Copenhagen');assert.equal(after.day_count,before.day_count);
  assert.equal(after.day_start,before.day_start);assert.ok(after.day_reset_at>=before.day_reset_at);
  assert.equal(f.db.sqlite.prepare('SELECT timezone FROM settings WHERE user_id=?').get(REVIEWER_ID).timezone,'Europe/Copenhagen');
});
