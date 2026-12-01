import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { RETENTION_CRON } from '../server/inactive-accounts.js';
import { INTERVALS_ENABLED, INTERVALS_LIMITS, INTERVALS_GARMIN_NOTE, INTERVALS_SOURCE_IDS, intervalsConfig } from '../server/intervals/core.js';
import { INTERVALS_URLS, INTERVALS_REDIRECT_URI, WELLNESS_SCOPE } from '../server/intervals/constants.js';
import { mapRecord, planRecord, revision, addDays } from '../server/intervals/mapping.js';
import { open, seal, accessAad, verifierAad, sha256b64u } from '../server/intervals/tokens.js';
import { syncWindow } from '../server/intervals/sync.js';
import { webhookMarks, sameSecret, WEBHOOK_TYPES } from '../server/intervals/webhook.js';
import { runIntervalsMaintenance } from '../server/intervals/maintenance.js';
import { intervalsAppState } from '../server/intervals/data.js';

// Offline only: a fake Intervals.icu server answers every call. Obviously fake values.
const NOW=Date.parse('2026-11-22T12:00:00Z'),TODAY='2026-11-22',ZONE='Europe/Copenhagen',MIN=60000,HOUR=3600000;
const ENV=Object.freeze({API_CURSOR_SECRET:'test-only-cursor-secret-000000000000000000000',INTERVALS_CLIENT_ID:'test-intervals-client',INTERVALS_CLIENT_SECRET:'test-intervals-secret',
  INTERVALS_TOKEN_KEY:btoa('peakfade-intervals-test-key-32b!'),INTERVALS_TOKEN_KEY_ID:'itest-1',INTERVALS_WEBHOOK_SECRET:'test-only-webhook-secret-0000',
  // Soft launch: these tests are for testers; test/intervals-soft-launch.test.mjs covers everyone else.
  INTERVALS_TESTERS:'*'});
const UPDATED='2026-11-22T06:00:00.000Z';
export const record=(id,extra={})=>({id,updated:UPDATED,weight:82.4,restingHR:52,hrv:61,hrvSDNN:null,sleepSecs:27000,sleepScore:81,sleepQuality:2,steps:9100,readiness:70,spO2:97,...extra});

function harness(t,{enabled=true,env=ENV,scope='WELLNESS:READ',athlete='i4242',tables=true,inject=true}={}){
  const DB=database({intervals:tables});t.after(()=>DB.close());
  const calls=[];let clock=NOW,issued=0;
  const h={DB,calls,scope,athlete,records:[],tokenStatus:200,wellnessStatus:200,revokeStatus:200,deferred:[],gate:null,
    hold(){let release;h.gate=new Promise(resolve=>{release=()=>{h.gate=null;resolve();};});return release;},
    set:value=>{clock=value;},get now(){return clock;},
    rows:(sql,...args)=>DB.sqlite.prepare(sql).all(...args).map(r=>({...r})),
    uid:(email='a@example.test')=>DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(email)?.user_id,
    async drain(){while(h.deferred.length)await h.deferred.shift();},
  };
  const intervalsFetch=async(url,init={})=>{
    const u=new URL(String(url)),method=init.method??'GET',auth=init.headers?.Authorization??null,body=typeof init.body==='string'?new URLSearchParams(init.body):null;
    calls.push({url:u.href,path:u.pathname,method,auth,body,at:clock});
    if(u.pathname==='/api/oauth/token'){
      if(h.tokenStatus!==200)return new Response(JSON.stringify({error:'invalid_grant'}),{status:h.tokenStatus});
      issued++;return Response.json({token_type:'Bearer',access_token:'test-access-'+issued,scope:h.scope,athlete:{id:h.athlete,name:'Test Athlete'}});
    }
    if(u.pathname==='/api/v1/athlete/0/wellness'){
      // A held gate keeps a pull waiting (as a slow reply or a Worker stopped mid-way would).
      if(h.gate)await h.gate;
      if(h.wellnessStatus!==200)return new Response('{}',{status:h.wellnessStatus});
      const oldest=u.searchParams.get('oldest'),newest=u.searchParams.get('newest');
      return Response.json(h.records.filter(r=>r.id>=oldest&&r.id<=newest));
    }
    if(u.pathname==='/api/v1/disconnect-app')return new Response(null,{status:h.revokeStatus});
    return new Response('unexpected',{status:500});
  };
  // inject:false leaves intervalsEnabled to the shipped default (INTERVALS_ENABLED).
  const app=createApp({authenticate:async request=>({email:request.headers.get('X-Test-Email')??'a@example.test',verified:true}),now:()=>clock,...(inject?{intervalsEnabled:enabled}:{}),intervalsFetch,garminEnabled:false});
  const ctx={waitUntil(p){h.deferred.push(p);}};
  Object.assign(h,{app,env:{DB,...env},ctx,fetch:intervalsFetch,
    async call(path,method='GET',body,email){const r=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(email?{'X-Test-Email':email}:{})},...(body?{body:JSON.stringify(body)}:{})}),h.env,ctx);
      return {status:r.status,data:await r.json().catch(()=>null)};},
    async callback(query,email){const r=await app.fetch(new Request('https://peakfade.test/intervals/callback?'+query,{headers:email?{'X-Test-Email':email}:{}}),h.env,ctx);return {status:r.status,location:r.headers.get('Location')};},
    // 193a: a delivery to the webhook on the API host (env: another env, such as a counting DB).
    async webhook(body,{method='POST',headers={},raw,env=h.env}={}){
      const r=await app.fetch(new Request('https://api.peakfade.com/intervals/webhook',{method,headers:{'Content-Type':'application/json',...headers},...(['GET','HEAD'].includes(method)?{}:{body:raw??JSON.stringify(body)})}),env,ctx);
      return {status:r.status,text:await r.text(),allow:r.headers.get('Allow')};},
    scheduled:(cron=RETENTION_CRON)=>app.scheduled({cron},h.env,{}),
  });
  return h;
}
async function signIn(h,email){
  assert.equal((await h.call('bootstrap','GET',undefined,email)).status,200);
  h.DB.sqlite.prepare("UPDATE settings SET timezone=? WHERE user_id=?").run(ZONE,h.uid(email));
}
async function start(h,email){
  await signIn(h,email);
  const r=await h.call('intervals/connect','POST',{consent:true},email);assert.equal(r.status,200,JSON.stringify(r.data));
  return new URL(r.data.authorize_url);
}
async function connect(h,{email,drain=true}={}){
  const url=await start(h,email),state=url.searchParams.get('state');
  const cb=await h.callback(`code=test-code&state=${state}`,email);
  if(drain)await h.drain();
  return {...cb,url,state};
}
const values=(h,extra='')=>h.rows(`SELECT source_id,metric,local_date,value,unit,original_value,original_unit,hrv_type,source_label,source_kind,provider_revision,id FROM daily_metric_values WHERE source_id IN ('intervals','intervals-sdnn')${extra} ORDER BY local_date,metric,source_id`);
const wellnessCalls=h=>h.calls.filter(c=>c.path==='/api/v1/athlete/0/wellness');
const config=intervalsConfig(ENV);

test('shipped default (190a): the switch is on; without the four secrets Settings says not available yet and Connect stays closed',async t=>{
  assert.equal(INTERVALS_ENABLED,true);
  assert.equal(INTERVALS_REDIRECT_URI,'https://app.peakfade.com/intervals/callback');
  assert.equal(WELLNESS_SCOPE,'WELLNESS:READ');
  // createApp without the injection uses the shipped default.
  const h=harness(t,{inject:false,env:{API_CURSOR_SECRET:ENV.API_CURSOR_SECRET,INTERVALS_TESTERS:'*'}});
  const boot=(await h.call('bootstrap')).data;
  assert.equal(boot.intervals_enabled,true);assert.equal(boot.intervals.state,'none');assert.equal(boot.intervals.configured,false);
  assert.equal(boot.intervals_note,INTERVALS_GARMIN_NOTE);
  assert.equal((await h.call('intervals/connect','POST',{consent:true})).status,503);
  // Each of the four secrets is needed: any one missing keeps Connect closed.
  for(const name of ['INTERVALS_CLIENT_ID','INTERVALS_CLIENT_SECRET','INTERVALS_TOKEN_KEY','INTERVALS_TOKEN_KEY_ID']){
    const {[name]:_,...env}=ENV;const one=harness(t,{inject:false,env});await signIn(one);
    assert.equal((await one.call('bootstrap')).data.intervals.configured,false,name);
    const r=await one.call('intervals/connect','POST',{consent:true});
    assert.equal(r.status,503,name);assert.equal(r.data.error,'Intervals.icu is not available right now.');assert.equal(one.calls.length,0);
  }
  // All four: the bootstrap says configured and Connect opens Intervals.icu's authorize page.
  const on=harness(t,{inject:false});
  assert.equal((await on.call('bootstrap')).data.intervals.configured,true);
  const url=await start(on);assert.equal(url.origin+url.pathname,INTERVALS_URLS.authorize);
});

test('switch off: no routes, no bootstrap fields, the callback is left to static assets and scheduled work makes no Intervals.icu call',async t=>{
  const h=harness(t,{enabled:false});
  const boot=await h.call('bootstrap');assert.equal(boot.status,200);
  for(const key of ['intervals_enabled','intervals','intervals_note'])assert.equal(Object.hasOwn(boot.data,key),false,key);
  for(const [path,method,body] of [['intervals','GET'],['intervals/connect','POST',{consent:true}],['intervals/disconnect','POST',{version:1}],['intervals/delete-data','POST',{confirmation:'DELETE'}]])
    assert.equal((await h.call(path,method,body)).status,404,path);
  const cb=await h.app.fetch(new Request('https://peakfade.test/intervals/callback?code=x&state=y'),{...h.env,ASSETS:{fetch:async()=>new Response('static',{status:404})}});
  assert.equal(cb.status,404);assert.equal(await cb.text(),'static');
  h.DB.sqlite.prepare(`INSERT INTO intervals_connections(user_id,athlete_id,status,consent_at,consent_policy_version,consent_terms_version,connected_at,import_from,next_sync_at,updated_at) VALUES(?,?,'active',1,'p','t',1,'2026-08-25',1,1)`).run(h.uid(),'i1');
  await h.scheduled();assert.equal(h.calls.length,0);
  assert.equal(h.rows('SELECT * FROM intervals_connections')[0].last_sync_at,null);
  // 193a: the webhook is not a route while the switch is off (the API host answers 404).
  const hook=await h.webhook({secret:ENV.INTERVALS_WEBHOOK_SECRET,events:[{athlete_id:'i1',type:'WELLNESS_UPDATED'}]});
  assert.equal(hook.status,404);assert.equal(h.rows('SELECT marked_at FROM intervals_connections')[0].marked_at,null);assert.equal(h.deferred.length,0);
});

test('switched on without the app\'s secrets: Connect says Intervals.icu is not available, as Garmin did',async t=>{
  const h=harness(t,{env:{API_CURSOR_SECRET:ENV.API_CURSOR_SECRET,INTERVALS_TESTERS:'*'}});
  await signIn(h);
  const status=await h.call('intervals');assert.equal(status.status,200);assert.equal(status.data.configured,false);assert.equal(status.data.state,'none');
  const r=await h.call('intervals/connect','POST',{consent:true});
  assert.equal(r.status,503);assert.equal(r.data.error,'Intervals.icu is not available right now.');
  assert.equal(h.calls.length,0);assert.equal(h.rows('SELECT * FROM intervals_oauth_requests').length,0);
  // A token key that is not 32 bytes counts as missing, so Connect fails closed the same way.
  for(const key of [btoa('too-short'),'not base64!',btoa('peakfade-intervals-test-key-32b!x')])assert.equal(intervalsConfig({...ENV,INTERVALS_TOKEN_KEY:key}).tokenKey,null,key);
  assert.equal(intervalsConfig(ENV).tokenKey,ENV.INTERVALS_TOKEN_KEY);
  const bad=harness(t,{env:{...ENV,INTERVALS_TOKEN_KEY:btoa('too-short')}});await signIn(bad);
  assert.equal((await bad.call('intervals/connect','POST',{consent:true})).status,503);
});

// Records every D1 call (first, all, run, batch) and every Intervals.icu request as one subrequest.
function recorder(h){
  const d1=[],fetches=[];
  const wrap=(st,sql)=>({sql,raw:st,bind:(...a)=>wrap(st.bind(...a),sql),first:(...a)=>{d1.push(sql);return st.first(...a);},all:(...a)=>{d1.push(sql);return st.all(...a);},run:(...a)=>{d1.push(sql);return st.run(...a);}});
  const DB={prepare:sql=>wrap(h.DB.prepare(sql),sql),batch:statements=>{d1.push(statements.map(s=>s.sql).join(';\n'));return h.DB.batch(statements.map(s=>s.raw??s));}};
  return {d1,fetches,env:{...h.env,DB},fetcher:(url,init)=>{fetches.push(String(url));return h.fetch(url,init);},
    intervalsD1:()=>d1.filter(sql=>/intervals_/.test(sql)),otherD1:()=>d1.filter(sql=>!/intervals_/.test(sql))};
}
const maintain=(h,r)=>runIntervalsMaintenance(r.env,{now:()=>h.now,fetcher:r.fetcher});

test('190a, switched on: an idle retention run makes no Intervals.icu request and no error; without the secrets no subrequest at all',async t=>{
  // Missing secrets (any of the four): no D1 call and no Intervals.icu request, even with rows waiting.
  const bare=harness(t,{env:{API_CURSOR_SECRET:ENV.API_CURSOR_SECRET,INTERVALS_TESTERS:'*'}});await signIn(bare);
  bare.DB.sqlite.prepare(`INSERT INTO intervals_oauth_requests(id,user_id,session_hash,state_hash,key_id,verifier_ct,verifier_iv,consent_at,policy_version,terms_version,expires_at) VALUES('old',?,'s',?,'k','c','i',1,'p','t',1)`).run(bare.uid(),'0'.repeat(64));
  let r=recorder(bare);
  assert.deepEqual(await maintain(bare,r),{retention:false,revocation:'skipped',synced:[]});
  assert.deepEqual([r.d1.length,r.fetches.length],[0,0]);
  // Configured, zero connections and empty 0031 tables: one D1 batch (clean-up and the due check), no Intervals.icu request.
  const h=harness(t);
  for(const table of ['intervals_connections','intervals_tokens','intervals_oauth_requests','intervals_revocations'])assert.equal(h.rows(`SELECT COUNT(*) AS n FROM ${table}`)[0].n,0,table);
  r=recorder(h);
  assert.deepEqual(await maintain(h,r),{retention:true,revocation:'skipped',synced:[]});
  assert.deepEqual([r.d1.length,r.fetches.length],[1,0]);
  // Zero connections, but an abandoned attempt and an expired outbox row: cleaned up in the same batch, still no request.
  await signIn(h);await start(h);
  h.DB.sqlite.prepare(`INSERT INTO intervals_revocations(id,athlete_id,key_id,access_ct,access_iv,reason,next_attempt_at,expires_at) VALUES('gone','i1','itest-1','c','i','user',?,?)`).run(NOW,NOW+MIN);
  h.set(NOW+10*MIN);r=recorder(h);
  assert.equal((await maintain(h,r)).retention,true);assert.deepEqual([r.d1.length,r.fetches.length],[1,0]);
  assert.equal(h.rows('SELECT * FROM intervals_oauth_requests').length,0);assert.equal(h.rows('SELECT * FROM intervals_revocations').length,0);
  assert.equal(h.rows('SELECT * FROM intervals_connections').length,0);
  // Through the real retention invocation (switch on by default), nothing is logged as an error and Intervals.icu is never called.
  const errors=t.mock.method(console,'error',()=>{});
  for(const one of [harness(t,{inject:false,env:{API_CURSOR_SECRET:ENV.API_CURSOR_SECRET,INTERVALS_TESTERS:'*'}}),harness(t,{inject:false})]){await one.scheduled();assert.equal(one.calls.length,0);}
  assert.equal(errors.mock.callCount(),0);
});

test('190a: before approval a return with an error or without a code lands on Settings with the existing message; an abandoned attempt is cleaned up',async t=>{
  const h=harness(t);await signIn(h);
  // Intervals.icu refuses the unapproved client: it returns an error, or no code at all.
  for(const make of [s=>`error=unauthorized_client&state=${s}`,s=>`error=access_denied&state=${s}`,s=>`state=${s}`,s=>`code=&state=${s}`]){
    const url=await start(h),state=url.searchParams.get('state');
    const cb=await h.callback(make(state));
    assert.equal(cb.status,303);assert.equal(cb.location,'/#settings/intervals-error',make('S'));
    assert.equal(h.rows('SELECT * FROM intervals_oauth_requests').length,0,'the request is used up at once');
  }
  assert.equal(h.calls.length,0,'no code is exchanged');assert.equal(h.rows('SELECT * FROM intervals_connections').length,0);
  // No state at all (Intervals.icu's own error page link): the same message, nothing read.
  assert.equal((await h.callback('error=access_denied')).location,'/#settings/intervals-error');
  // An attempt the person never returns from: kept for its 10 minutes, then removed by the retention run.
  await start(h);
  h.set(NOW+10*MIN-1);await h.scheduled();assert.equal(h.rows('SELECT * FROM intervals_oauth_requests').length,1);
  h.set(NOW+10*MIN);await h.scheduled();assert.equal(h.rows('SELECT * FROM intervals_oauth_requests').length,0);
  // Connect also drops this account's expired attempts and keeps at most 5 open ones.
  h.set(NOW);for(let i=0;i<6;i++)await start(h);assert.equal(h.rows('SELECT * FROM intervals_oauth_requests').length,5);
  assert.equal(h.calls.length,0);
});

test('190a, deploy-order mistake (0031 missing, switch on): the retention run and every other route still work',async t=>{
  const errors=t.mock.method(console,'error',()=>{});
  for(const env of [ENV,{API_CURSOR_SECRET:ENV.API_CURSOR_SECRET,INTERVALS_TESTERS:'*'}]){
    const h=harness(t,{tables:false,env});await signIn(h);
    assert.equal(h.rows("SELECT name FROM sqlite_master WHERE name LIKE 'intervals_%'").length,0);
    // Settings: the section says not available yet; the actions answer as an unconfigured Connect does.
    const boot=await h.call('bootstrap');assert.equal(boot.status,200);
    assert.equal(boot.data.intervals_enabled,true);assert.equal(boot.data.intervals.state,'none');assert.equal(boot.data.intervals.configured,false);
    const status=await h.call('intervals');assert.equal(status.status,200);assert.equal(status.data.configured,false);
    for(const [path,body] of [['intervals/connect',{consent:true}],['intervals/disconnect',{version:1}],['intervals/delete-data',{confirmation:'DELETE'}]]){
      const r=await h.call(path,'POST',body);assert.equal(r.status,503,path);assert.equal(r.data.error,'Intervals.icu is not available right now.');
    }
    assert.equal((await h.callback('code=c&state=s')).location,'/#settings/intervals-error');
    // Other routes: a record, measurements, downloads, a key and /v1, then deletion.
    const saved=await h.call('daily-metrics','POST',{metric:'resting_hr',date:TODAY,timezone:ZONE,value:55,unit:'bpm'});assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.equal((await h.call('measurements?from=2026-11-01&to=2026-11-30')).status,200);
    const data=await h.app.fetch(new Request('https://peakfade.test/api/export/data.json'),h.env,h.ctx);
    assert.equal(data.status,200);assert.equal(Object.hasOwn(await data.json(),'intervals'),false);
    assert.equal((await h.app.fetch(new Request('https://peakfade.test/api/export/weights.csv'),h.env,h.ctx)).status,200);
    const key=(await h.call('access-grants','POST',{name:'Reader',can_read:true,can_write:false,can_delete:false,people:['self']})).data;
    assert.equal((await h.app.fetch(new Request(`https://api.peakfade.com/v1/subjects/self/snapshot?date=${TODAY}`,{headers:{Authorization:'Bearer '+key.key}}),h.env)).status,200);
    const r=recorder(h);
    const on=createApp({authenticate:async()=>({email:'a@example.test',verified:true}),now:()=>h.now,intervalsFetch:r.fetcher,garminEnabled:false});
    const off=createApp({authenticate:async()=>({email:'a@example.test',verified:true}),now:()=>h.now,intervalsEnabled:false,garminEnabled:false});
    // The retention invocation does the same other work as with the switch off, and Intervals.icu adds at most its one failed batch.
    await on.scheduled({cron:RETENTION_CRON},r.env,{});const onOther=r.otherD1(),onIntervals=r.intervalsD1();
    r.d1.length=0;await off.scheduled({cron:RETENTION_CRON},r.env,{});
    assert.deepEqual(onOther,r.otherD1());assert.ok(onIntervals.length<=1,onIntervals.join('\n'));assert.equal(r.fetches.length,0);
    assert.deepEqual(await maintain(h,recorder(h)),{retention:false,revocation:'skipped',synced:[]});
    assert.equal((await h.call('delete-entries','POST',{confirmation:'DELETE'})).status,200);
    assert.equal((await h.call('delete-account','POST',{confirmation:'DELETE'})).status,200);
  }
  assert.equal(errors.mock.callCount(),0,'nothing is logged as an unexpected error');
});

test('connect: explicit consent, PKCE S256 and a state stored only as a hash, bound to this session',async t=>{
  const h=harness(t);await signIn(h);
  assert.equal((await h.call('intervals/connect','POST',{})).status,400);
  assert.equal((await h.call('intervals/connect','POST',{consent:false})).status,400);
  const url=await start(h),p=url.searchParams;
  assert.equal(url.origin+url.pathname,INTERVALS_URLS.authorize);
  assert.equal(p.get('client_id'),'test-intervals-client');assert.equal(p.get('redirect_uri'),INTERVALS_REDIRECT_URI);assert.equal(p.get('scope'),'WELLNESS:READ');
  assert.equal(p.get('response_type'),'code');assert.equal(p.get('code_challenge_method'),'S256');assert.match(p.get('state'),/^[A-Za-z0-9_-]{43}$/);
  const [row]=h.rows('SELECT * FROM intervals_oauth_requests');
  assert.equal(row.session_hash,'access:'+h.uid());assert.equal(row.expires_at,NOW+10*MIN);assert.equal(row.key_id,'itest-1');
  assert.doesNotMatch(JSON.stringify(row),new RegExp(p.get('state')));
  // The stored verifier opens only with its request ID, and its S256 hash is the challenge sent.
  const verifier=await open(config,{ct:row.verifier_ct,iv:row.verifier_iv,key_id:row.key_id},verifierAad(row.id));
  assert.match(verifier,/^[A-Za-z0-9_-]{43,128}$/);assert.equal(await sha256b64u(verifier),p.get('code_challenge'));
  await assert.rejects(open(config,{ct:row.verifier_ct,iv:row.verifier_iv,key_id:row.key_id},verifierAad('other-request')));
});

test('callback: the code is exchanged at once with the verifier, the token is encrypted with its key version, and the first import reads the last 90 days',async t=>{
  const h=harness(t);
  h.records=[record('2026-08-24'),record(addDays(TODAY,-89)),record('2026-11-20'),record(TODAY,{weight:null})];
  const release=h.hold(),{location,url}=await connect(h,{drain:false});
  assert.equal(location,'/#settings/intervals');
  const token=h.calls.find(c=>c.path==='/api/oauth/token');
  assert.equal(token.method,'POST');assert.equal(token.at,NOW);
  assert.deepEqual([...token.body.keys()].sort(),['client_id','client_secret','code','code_verifier']);
  assert.equal(token.body.get('client_secret'),'test-intervals-secret');assert.equal(token.body.get('code'),'test-code');
  assert.equal(await sha256b64u(token.body.get('code_verifier')),url.searchParams.get('code_challenge'));
  // The token at rest: AES-GCM ciphertext with the key version, bound to the athlete; never the token text.
  const [stored]=h.rows('SELECT * FROM intervals_tokens');
  assert.equal(stored.key_id,'itest-1');assert.doesNotMatch(JSON.stringify(h.rows('SELECT * FROM intervals_tokens')),/test-access-1/);
  assert.equal(await open(config,{ct:stored.access_ct,iv:stored.access_iv,key_id:stored.key_id},accessAad('i4242')),'test-access-1');
  await assert.rejects(open(config,{ct:stored.access_ct,iv:stored.access_iv,key_id:stored.key_id},accessAad('i9999')));
  const [connection]=h.rows('SELECT * FROM intervals_connections');
  assert.equal(connection.status,'active');assert.equal(connection.athlete_id,'i4242');assert.equal(connection.scope,'WELLNESS:READ');assert.equal(connection.import_from,addDays(TODAY,-89));
  assert.equal(connection.imported_at,null);assert.equal((await h.call('intervals')).data.state,'importing');
  // The import runs after the token exchange, as work the redirect does not wait for.
  assert.ok(h.calls.findIndex(c=>c.path==='/api/oauth/token')<h.calls.findIndex(c=>c.path==='/api/v1/athlete/0/wellness'));
  assert.equal(h.deferred.length,1);release();await h.drain();
  const [read]=wellnessCalls(h);
  assert.equal(new URL(read.url).searchParams.get('oldest'),addDays(TODAY,-89));assert.equal(new URL(read.url).searchParams.get('newest'),TODAY);assert.equal(read.auth,'Bearer test-access-1');
  assert.deepEqual([...new Set(values(h).map(r=>r.local_date))],[addDays(TODAY,-89),'2026-11-20',TODAY],'the day before the 90 days is not imported');
  const status=(await h.call('intervals')).data;
  assert.equal(status.state,'active');assert.equal(status.days,3);assert.equal(status.weights,2);assert.equal(status.last_day,TODAY);
  assert.equal(JSON.stringify(status).includes('i4242'),false,'no athlete ID leaves the server');assert.equal(JSON.stringify(status).includes('test-access'),false);
});

test('OAuth state is single-use: a reused or replayed callback exchanges no second code',async t=>{
  const h=harness(t);const {state}=await connect(h);
  const tokenCalls=()=>h.calls.filter(c=>c.path==='/api/oauth/token').length;
  assert.equal(tokenCalls(),1);
  assert.equal((await h.callback(`code=test-code&state=${state}`)).location,'/#settings/intervals-error');
  assert.equal((await h.callback(`code=other-code&state=${state}`)).location,'/#settings/intervals-error');
  assert.equal(tokenCalls(),1);assert.equal(h.rows('SELECT * FROM intervals_tokens')[0].token_version,1);
});

test('callback refuses another account, an expired request, a declined consent and a failed exchange; each request is used up',async t=>{
  const h=harness(t);await signIn(h,'b@example.test');
  let url=await start(h);
  assert.equal((await h.callback(`code=c&state=${url.searchParams.get('state')}`,'b@example.test')).location,'/#settings/intervals-error');
  assert.equal(h.rows('SELECT * FROM intervals_oauth_requests').length,0);
  url=await start(h);h.set(NOW+10*MIN);
  assert.equal((await h.callback(`code=c&state=${url.searchParams.get('state')}`)).location,'/#settings/intervals-error');
  h.set(NOW);url=await start(h);
  assert.equal((await h.callback(`error=access_denied&state=${url.searchParams.get('state')}`)).location,'/#settings/intervals-error');
  assert.equal(h.calls.filter(c=>c.path==='/api/oauth/token').length,0);
  url=await start(h);h.tokenStatus=400;
  assert.equal((await h.callback(`code=c&state=${url.searchParams.get('state')}`)).location,'/#settings/intervals-error');
  assert.equal(h.rows('SELECT * FROM intervals_connections').length,0);assert.equal(h.rows('SELECT * FROM intervals_tokens').length,0);
});

test('scope downgrade: without WELLNESS:READ the connection is not usable, says why, ends the grant and saves nothing',async t=>{
  for(const scope of ['ACTIVITY:READ','ACTIVITY:READ,CALENDAR:READ','']){
    const h=harness(t,{scope});
    const {location}=await connect(h);
    assert.equal(location,'/#settings/intervals-scope',scope);
    const revoke=h.calls.find(c=>c.path==='/api/v1/disconnect-app');
    assert.equal(revoke.method,'DELETE');assert.equal(revoke.auth,'Bearer test-access-1');
    assert.equal(h.rows('SELECT * FROM intervals_connections').length,0);assert.equal(h.rows('SELECT * FROM intervals_tokens').length,0);
    assert.equal(wellnessCalls(h).length,0);assert.equal(h.rows('SELECT * FROM intervals_revocations').length,0);
  }
  // A failed revoke goes to the outbox (no Peakfade user ID) and the scheduled run retries it.
  const h=harness(t,{scope:'CALENDAR:READ'});h.revokeStatus=503;
  await connect(h);
  const [row]=h.rows('SELECT * FROM intervals_revocations');
  assert.equal(row.reason,'unusable');assert.equal(row.athlete_id,'i4242');assert.equal(Object.hasOwn(row,'user_id'),false);
  h.revokeStatus=200;h.set(NOW+MIN);await h.scheduled();
  assert.equal(h.rows('SELECT * FROM intervals_revocations').length,0);
  assert.equal(h.calls.filter(c=>c.path==='/api/v1/disconnect-app').at(-1).auth,'Bearer test-access-1');
  // The granted scope is read from the reply, whatever its case or separators.
  const ok=harness(t,{scope:'wellness:read ACTIVITY:READ'});assert.equal((await connect(ok)).location,'/#settings/intervals');
});

test('one Intervals.icu athlete maps to one Peakfade account; the new token is dropped without ending the first account\'s access',async t=>{
  const h=harness(t);await connect(h);
  const {location}=await connect(h,{email:'b@example.test'});
  assert.equal(location,'/#settings/intervals-linked');
  assert.equal(h.calls.filter(c=>c.path==='/api/v1/disconnect-app').length,0);
  assert.deepEqual(h.rows('SELECT user_id,status FROM intervals_connections'),[{user_id:h.uid(),status:'active'}]);
  assert.equal(h.rows('SELECT * FROM intervals_tokens').length,1);
});

test('data mapping: weight, resting HR, rMSSD, SDNN in its own source and sleep from sleepSecs; nothing else is kept',async t=>{
  const h=harness(t);
  h.records=[record('2026-11-20',{hrvSDNN:72}),record('2026-11-21',{hrv:null,hrvSDNN:68,sleepSecs:0,weight:500,restingHR:null}),record(TODAY,{hrv:58.5,sleepSecs:25230})];
  await connect(h);
  assert.deepEqual(values(h).map(({id,...r})=>r),[
    {source_id:'intervals',metric:'hrv',local_date:'2026-11-20',value:61,unit:'ms',original_value:61,original_unit:'ms',hrv_type:'RMSSD',source_label:'Intervals.icu',source_kind:'provider',provider_revision:UPDATED},
    {source_id:'intervals-sdnn',metric:'hrv',local_date:'2026-11-20',value:72,unit:'ms',original_value:72,original_unit:'ms',hrv_type:'SDNN',source_label:'Intervals.icu',source_kind:'provider',provider_revision:UPDATED},
    {source_id:'intervals',metric:'resting_hr',local_date:'2026-11-20',value:52,unit:'bpm',original_value:52,original_unit:'bpm',hrv_type:null,source_label:'Intervals.icu',source_kind:'provider',provider_revision:UPDATED},
    {source_id:'intervals',metric:'sleep_hours',local_date:'2026-11-20',value:7.5,unit:'h',original_value:27000,original_unit:'s',hrv_type:null,source_label:'Intervals.icu',source_kind:'provider',provider_revision:UPDATED},
    {source_id:'intervals',metric:'weight',local_date:'2026-11-20',value:82.4,unit:'kg',original_value:82.4,original_unit:'kg',hrv_type:null,source_label:'Intervals.icu',source_kind:'provider',provider_revision:UPDATED},
    {source_id:'intervals-sdnn',metric:'hrv',local_date:'2026-11-21',value:68,unit:'ms',original_value:68,original_unit:'ms',hrv_type:'SDNN',source_label:'Intervals.icu',source_kind:'provider',provider_revision:UPDATED},
    {source_id:'intervals',metric:'hrv',local_date:TODAY,value:58.5,unit:'ms',original_value:58.5,original_unit:'ms',hrv_type:'RMSSD',source_label:'Intervals.icu',source_kind:'provider',provider_revision:UPDATED},
    {source_id:'intervals',metric:'resting_hr',local_date:TODAY,value:52,unit:'bpm',original_value:52,original_unit:'bpm',hrv_type:null,source_label:'Intervals.icu',source_kind:'provider',provider_revision:UPDATED},
    {source_id:'intervals',metric:'sleep_hours',local_date:TODAY,value:25230/3600,unit:'h',original_value:25230,original_unit:'s',hrv_type:null,source_label:'Intervals.icu',source_kind:'provider',provider_revision:UPDATED},
    {source_id:'intervals',metric:'weight',local_date:TODAY,value:82.4,unit:'kg',original_value:82.4,original_unit:'kg',hrv_type:null,source_label:'Intervals.icu',source_kind:'provider',provider_revision:UPDATED},
  ]);
  assert.deepEqual(h.rows("SELECT id,kind,label,hrv_type,grant_id FROM metric_sources WHERE id IN ('intervals','intervals-sdnn') ORDER BY id"),
    [{id:'intervals',kind:'provider',label:'Intervals.icu',hrv_type:'RMSSD',grant_id:null},{id:'intervals-sdnn',kind:'provider',label:'Intervals.icu',hrv_type:'SDNN',grant_id:null}]);
  // No sleep score, sleep quality, steps, readiness or SpO2 anywhere in the database.
  const dump=JSON.stringify(h.DB.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(({name})=>h.rows(`SELECT * FROM ${name}`)));
  assert.doesNotMatch(dump,/sleepScore|sleepQuality|steps|readiness"?:70|spO2/);
  // History: one record per value and one import record, shown as via Intervals.icu.
  const audits=h.rows("SELECT action,entity_kind,actor_label,link_ref FROM api_health_audit WHERE link_ref='provider:intervals'");
  assert.equal(audits.filter(a=>a.action==='created').length,10);assert.equal(audits.filter(a=>a.action==='imported').length,1);
  assert.ok(audits.every(a=>a.actor_label==='Intervals.icu'));
  const history=(await h.call('coach-changes')).data;
  assert.ok(history.events.some(e=>e.attribution==='via Intervals.icu'),JSON.stringify(history.events.slice(0,2)));
});

test('import idempotence and updates: repeated pulls write nothing new; a newer record updates in place, an older one is ignored, a removed field goes',async t=>{
  const h=harness(t);h.records=[record('2026-11-20'),record('2026-11-21'),record(TODAY)];
  await connect(h);
  const before=values(h),audits=()=>h.rows("SELECT action,entity_id,before_json,after_json FROM api_health_audit WHERE link_ref='provider:intervals'"),feed=()=>h.rows('SELECT * FROM api_changes').length;
  const auditCount=audits().length,feedCount=feed();
  // The same records again, twice: no new rows, ids, history or feed events.
  for(const step of [1,2]){
    h.set(NOW+step*INTERVALS_LIMITS.syncIntervalMs);const report=await h.scheduled();
    assert.deepEqual(values(h),before);assert.equal(audits().length,auditCount);assert.equal(feed(),feedCount);
  }
  assert.equal(wellnessCalls(h).length,3);
  // A newer version of one record: the value changes in place (same row ID), with one edited record.
  const hrvRow=before.find(r=>r.local_date==='2026-11-21'&&r.metric==='hrv');
  h.records[1]=record('2026-11-21',{hrv:66,sleepSecs:null,updated:'2026-11-22T13:30:00Z'});
  h.set(NOW+3*INTERVALS_LIMITS.syncIntervalMs);await h.scheduled();
  const after=values(h),changed=after.find(r=>r.local_date==='2026-11-21'&&r.metric==='hrv');
  assert.equal(changed.id,hrvRow.id);assert.equal(changed.value,66);assert.equal(changed.provider_revision,'2026-11-22T13:30:00.000Z');
  assert.equal(after.filter(r=>r.local_date==='2026-11-21'&&r.metric==='hrv').length,1);
  assert.equal(after.some(r=>r.local_date==='2026-11-21'&&r.metric==='sleep_hours'),false,'sleep removed in Intervals.icu is removed here');
  assert.deepEqual(audits().slice(auditCount).map(a=>a.action).sort(),['deleted','edited','imported']);
  // An older version (a stale copy) never overwrites the newer value.
  h.records[1]=record('2026-11-21',{hrv:40,updated:'2026-11-21T08:00:00Z'});
  h.set(NOW+4*INTERVALS_LIMITS.syncIntervalMs);await h.scheduled();
  assert.equal(values(h).find(r=>r.local_date==='2026-11-21'&&r.metric==='hrv').value,66);
  assert.equal(values(h).some(r=>r.local_date==='2026-11-21'&&r.metric==='sleep_hours'),false);
});

test('mapping unit rules: revision parsing, slots, stale and same-revision plans',()=>{
  assert.equal(revision('2026-11-22T06:00:00Z'),'2026-11-22T06:00:00.000Z');assert.equal(revision('2026-11-22T06:00:00'),'2026-11-22T06:00:00.000Z');
  assert.equal(revision('2026-11-22T07:00:00+01:00'),'2026-11-22T06:00:00.000Z');assert.equal(revision(Date.parse(UPDATED)),UPDATED);assert.equal(revision('soon'),null);assert.equal(revision(null),null);
  const m=mapRecord(record('2026-11-20',{hrvSDNN:70,sleepSecs:86401,weight:19.9,restingHR:301}),{today:TODAY});
  assert.deepEqual(m.values.map(v=>v.key),['intervals|hrv','intervals-sdnn|hrv']);
  assert.deepEqual(m.empty.sort(),['intervals|resting_hr','intervals|sleep_hours','intervals|weight']);
  assert.deepEqual(m.counters.sort(),['out_of_range:restingHR','out_of_range:sleepSecs','out_of_range:weight']);
  assert.equal(mapRecord(record('2026-11-23'),{today:TODAY}).values.length,0,'a future day is skipped');
  assert.equal(mapRecord({id:'2026-02-30',hrv:50},{today:TODAY}).date,null);
  const stored=[{source_id:'intervals',metric:'hrv',value:61,unit:'ms',original_value:61,original_unit:'ms',hrv_type:'RMSSD',provider_revision:UPDATED}];
  assert.equal(planRecord(mapRecord(record('2026-11-20',{hrv:70}),{today:TODAY}),stored).upserts.filter(u=>u.metric==='hrv').length,0,'same revision is unchanged');
  const stale=planRecord(mapRecord(record('2026-11-20',{hrv:70,updated:'2026-11-20T00:00:00Z'}),{today:TODAY}),stored);
  assert.ok(stale.stale>0);assert.equal(stale.upserts.length+stale.deletes.length,0,'an older copy of the day changes nothing');
});

test('HRV type isolation: rMSSD and SDNN never share a source, a row or a normal',async t=>{
  const h=harness(t);
  h.records=Array.from({length:6},(_,i)=>record(addDays(TODAY,-i),{hrv:i%2?null:60+i,hrvSDNN:i%3?null:80+i}));
  await connect(h);
  const rows=values(h," AND metric='hrv'");
  assert.ok(rows.every(r=>r.source_id==='intervals'?r.hrv_type==='RMSSD':r.source_id==='intervals-sdnn'&&r.hrv_type==='SDNN'));
  assert.deepEqual(rows.filter(r=>r.hrv_type==='SDNN').map(r=>r.value).sort(),[80,83]);
  assert.deepEqual(rows.filter(r=>r.hrv_type==='RMSSD').map(r=>r.value).sort(),[60,62,64]);
  // Each source keeps one HRV type for good: the SDNN source never receives rMSSD values.
  assert.equal(h.rows("SELECT COUNT(DISTINCT hrv_type) AS n FROM daily_metric_values WHERE source_id='intervals' AND metric='hrv'")[0].n,1);
  assert.equal(h.rows("SELECT COUNT(DISTINCT hrv_type) AS n FROM daily_metric_values WHERE source_id='intervals-sdnn' AND metric='hrv'")[0].n,1);
});

test('a refused token or a removed scope needs a reconnect: the token goes, values stay, Settings says why',async t=>{
  for(const [status,reason] of [[401,'token'],[403,'scope']]){
    const h=harness(t);h.records=[record(TODAY)];await connect(h);
    h.wellnessStatus=status;h.set(NOW+INTERVALS_LIMITS.syncIntervalMs);await h.scheduled();
    const s=(await h.call('intervals')).data;
    assert.equal(s.state,'needs_reconnect');assert.equal(s.reconnect_reason,reason);
    assert.equal(h.rows('SELECT * FROM intervals_tokens').length,0);assert.equal(values(h).length,4);
    // Connect again works from here, with a fresh consent and token.
    h.wellnessStatus=200;const again=await connect(h);assert.equal(again.location,'/#settings/intervals');
    assert.equal((await h.call('intervals')).data.state,'active');
  }
  // Temporary failures back off and keep the connection: 5, 15 and 60 minutes, then the normal interval.
  const h=harness(t);await connect(h);h.wellnessStatus=503;
  for(const delay of [5*MIN,15*MIN,HOUR]){
    h.set(h.rows('SELECT next_sync_at FROM intervals_connections')[0].next_sync_at);await h.scheduled();
    const c=h.rows('SELECT * FROM intervals_connections')[0];assert.equal(c.status,'active');assert.equal(c.next_sync_at,h.now+delay);
  }
});

test('disconnect revokes with DELETE /api/v1/disconnect-app; imported values stay until Delete my Intervals.icu data',async t=>{
  const h=harness(t);h.records=[record('2026-11-21'),record(TODAY)];await connect(h);
  const status=(await h.call('intervals')).data;
  assert.equal((await h.call('intervals/disconnect','POST',{version:status.version+5})).status,409);
  const r=await h.call('intervals/disconnect','POST',{version:status.version});
  assert.equal(r.status,200);assert.equal(r.data.state,'disconnected');
  const revoke=h.calls.filter(c=>c.path==='/api/v1/disconnect-app');
  assert.equal(revoke.length,1);assert.equal(revoke[0].method,'DELETE');assert.equal(revoke[0].auth,'Bearer test-access-1');
  const [c]=h.rows('SELECT * FROM intervals_connections');
  assert.equal(c.athlete_id,null);assert.equal(c.disconnected_by,'user');assert.equal(h.rows('SELECT * FROM intervals_tokens').length,0);
  assert.equal(values(h).length,8,'values stay');
  // No more pulls after disconnecting.
  h.set(NOW+INTERVALS_LIMITS.syncIntervalMs);await h.scheduled();assert.equal(wellnessCalls(h).length,1);
  const del=await h.call('intervals/delete-data','POST',{confirmation:'DELETE'});
  assert.equal(del.status,200);assert.equal(del.data.deleted.daily_metric_values,8);assert.equal(values(h).length,0);
  assert.equal(h.rows("SELECT * FROM metric_sources WHERE id IN ('intervals','intervals-sdnn')").length,0);
  assert.equal(h.rows("SELECT * FROM api_health_audit WHERE link_ref='provider:intervals' AND (before_json IS NOT NULL OR after_json IS NOT NULL)").length,0,'history copies are cleared');
  // A failed revoke is retried by the scheduled run from the outbox.
  const f=harness(t);await connect(f);f.revokeStatus=500;
  await f.call('intervals/disconnect','POST',{version:(await f.call('intervals')).data.version});
  const [row]=f.rows('SELECT * FROM intervals_revocations');assert.equal(row.reason,'user');assert.equal(Object.hasOwn(row,'user_id'),false);
  f.set(NOW+MIN);await f.scheduled();assert.equal(f.rows('SELECT attempts FROM intervals_revocations')[0].attempts,1);
  f.revokeStatus=204;f.set(NOW+2*HOUR);await f.scheduled();assert.equal(f.rows('SELECT * FROM intervals_revocations').length,0);
});

test('Delete my Intervals.icu data while connected: the connection stays and only days from tomorrow are imported again',async t=>{
  const h=harness(t);h.records=[record('2026-11-20'),record(TODAY)];await connect(h);
  await h.call('intervals/delete-data','POST',{confirmation:'DELETE'});
  assert.equal(values(h).length,0);assert.equal(h.rows('SELECT import_floor FROM intervals_connections')[0].import_floor,addDays(TODAY,1));
  // 193a: the check is daily now, so a webhook triggers today's pull: it reads nothing before the floor.
  h.set(NOW+2*HOUR);assert.equal((await h.webhook(delivery([wellness()]))).status,200);await h.drain();
  assert.equal(values(h).length,0);assert.equal(wellnessCalls(h).length,1,'nothing to read until tomorrow');
  h.records.push(record(addDays(TODAY,1)));h.set(NOW+24*HOUR);await h.scheduled();
  assert.deepEqual([...new Set(values(h).map(r=>r.local_date))],[addDays(TODAY,1)]);
  assert.equal(new URL(wellnessCalls(h).at(-1).url).searchParams.get('oldest'),addDays(TODAY,1));
});

test('account deletion and Delete all entries revoke the token through the outbox (no Peakfade user ID)',async t=>{
  for(const resource of ['delete-account','delete-entries']){
    const h=harness(t);h.records=[record(TODAY)];await connect(h);h.revokeStatus=503;
    const r=await h.call(resource,'POST',{confirmation:'DELETE'});assert.equal(r.status,200,JSON.stringify(r.data));
    assert.equal(r.data.intervals.intervals_revocations,1);assert.equal(r.data.intervals.intervals_tokens,1);
    const [row]=h.rows('SELECT * FROM intervals_revocations');
    assert.equal(row.reason,resource==='delete-account'?'account_deletion':'delete_entries');assert.equal(row.athlete_id,'i4242');
    assert.equal(values(h).length,0);assert.equal(h.rows('SELECT * FROM intervals_tokens').length,0);
    if(resource==='delete-account')assert.equal(h.rows('SELECT * FROM intervals_connections').length,0);
    else assert.deepEqual(h.rows('SELECT status,disconnected_by,athlete_id FROM intervals_connections'),[{status:'disconnected',disconnected_by:'delete_entries',athlete_id:null}]);
    h.revokeStatus=200;h.set(NOW+MIN);await h.scheduled();
    assert.equal(h.rows('SELECT * FROM intervals_revocations').length,0);
    assert.equal(h.calls.filter(c=>c.path==='/api/v1/disconnect-app').at(-1).auth,'Bearer test-access-1');
  }
  // Without Intervals.icu rows the deletion reply has no intervals counts.
  const h=harness(t);await signIn(h);assert.equal(Object.hasOwn((await h.call('delete-entries','POST',{confirmation:'DELETE'})).data,'intervals'),false);
});

test('scheduled budget: inside the existing retention invocation, at most 12 subrequests and 2 pulls per run, no other cron',async t=>{
  const h=harness(t);h.records=[record(TODAY)];
  // The deferred first imports never finish (held forever): once their lease runs out the scheduled runs take them
  // over, and the held runs can no longer write (their lease is gone).
  h.hold();
  for(const email of ['a','b','c','d','e'].map(x=>x+'@example.test')){h.athlete='i-'+email[0];await connect(h,{email,drain:false});}
  for(let i=0;i<100&&wellnessCalls(h).length<5;i++)await new Promise(resolve=>setImmediate(resolve));
  h.gate=null;h.deferred.length=0;const held=wellnessCalls(h).length;assert.equal(held,5);
  h.set(NOW+INTERVALS_LIMITS.leaseMs);
  // The reminders minute never runs Intervals.icu work.
  await h.scheduled('* * * * *');assert.equal(wellnessCalls(h).length,held);
  // Every D1 call (first, all, run, batch) and every fetch counts as one subrequest.
  let count=0;
  const wrap=st=>({bind:(...a)=>wrap(st.bind(...a)),first:(...a)=>{count++;return st.first(...a);},all:(...a)=>{count++;return st.all(...a);},run:(...a)=>{count++;return st.run(...a);},raw:st});
  const counting={prepare:sql=>wrap(h.DB.prepare(sql)),batch:statements=>{count++;return h.DB.batch(statements.map(s=>s.raw??s));}};
  const report=await runIntervalsMaintenance({...h.env,DB:counting},{now:()=>h.now,fetcher:(url,init)=>{count++;return h.fetch(url,init);}});
  assert.ok(count<=INTERVALS_LIMITS.maintenanceBudget,`${count} subrequests`);
  assert.deepEqual(report.synced,['synced','synced']);assert.equal(wellnessCalls(h).length,held+2);
  assert.equal(h.rows('SELECT COUNT(*) AS n FROM intervals_connections WHERE imported_at IS NOT NULL')[0].n,2);
  // Two more runs finish the other three first imports; then nothing is due until the interval.
  for(let i=0;i<2;i++){h.set(h.now+MIN);await h.scheduled();}
  assert.equal(h.rows('SELECT COUNT(*) AS n FROM intervals_connections WHERE imported_at IS NOT NULL')[0].n,5);
  const reads=wellnessCalls(h).length;h.set(h.now+MIN);await h.scheduled();assert.equal(wellnessCalls(h).length,reads);
  assert.equal(INTERVALS_LIMITS.maintenanceBudget,1+INTERVALS_LIMITS.revokeCost+INTERVALS_LIMITS.syncsPerRun*INTERVALS_LIMITS.syncCost);
  // A run with a due revocation and two due pulls stays inside the same budget.
  await h.DB.prepare(`INSERT INTO intervals_revocations(id,athlete_id,key_id,access_ct,access_iv,reason,next_attempt_at,expires_at) SELECT 'r1',c.athlete_id,t.key_id,t.access_ct,t.access_iv,'user',0,? FROM intervals_connections c JOIN intervals_tokens t USING(user_id) LIMIT 1`).bind(h.now+HOUR).run();
  h.DB.sqlite.prepare('UPDATE intervals_connections SET next_sync_at=0').run();count=0;
  const full=await runIntervalsMaintenance({...h.env,DB:counting},{now:()=>h.now,fetcher:(url,init)=>{count++;return h.fetch(url,init);}});
  assert.equal(full.revocation,'revoked');assert.equal(full.synced.length,2);assert.ok(count<=INTERVALS_LIMITS.maintenanceBudget,`${count} subrequests`);
});

test('incremental pulls read the last 14 days, or back to the day before the last pull, never more than 90 days',()=>{
  const base={import_from:'2026-08-25',import_floor:null,imported_at:1,last_sync_at:NOW-HOUR};
  assert.deepEqual(syncWindow(base,{today:TODAY,zone:ZONE}),{from:addDays(TODAY,-13),to:TODAY});
  assert.deepEqual(syncWindow({...base,last_sync_at:Date.parse('2026-10-01T12:00:00Z')},{today:TODAY,zone:ZONE}),{from:'2026-09-30',to:TODAY});
  assert.deepEqual(syncWindow({...base,last_sync_at:Date.parse('2026-06-01T12:00:00Z'),import_from:'2026-01-01'},{today:TODAY,zone:ZONE}),{from:addDays(TODAY,-89),to:TODAY});
  assert.deepEqual(syncWindow({...base,imported_at:null},{today:TODAY,zone:ZONE}),{from:'2026-08-25',to:TODAY});
  assert.deepEqual(syncWindow({...base,import_floor:'2026-11-20'},{today:TODAY,zone:ZONE}),{from:'2026-11-20',to:TODAY});
});

// 193a: webhooks. Obviously fake payloads in the cookbook's shape.
const SECRET=ENV.INTERVALS_WEBHOOK_SECRET;
const wellness=(athlete='i4242',extra={})=>({athlete_id:athlete,type:'WELLNESS_UPDATED',timestamp:'2026-11-22T12:01:00Z',...extra});
const scopeChanged=(athlete='i4242')=>({athlete_id:athlete,type:'APP_SCOPE_CHANGED',timestamp:'2026-11-22T12:01:00Z'});
const delivery=(events,secret=SECRET)=>({secret,events});
const marks=h=>h.rows('SELECT athlete_id,marked_from,marked_at FROM intervals_connections ORDER BY athlete_id');
const lastRead=h=>{const u=new URL(wellnessCalls(h).at(-1).url);return [u.searchParams.get('oldest'),u.searchParams.get('newest')];};

test('193a webhook: a valid delivery gets a bare 200 and its days are pulled right after through the normal read; a wrong secret is refused',async t=>{
  const h=harness(t);h.records=[record('2026-11-20'),record(TODAY)];await connect(h);
  const before=h.rows('SELECT next_sync_at,last_sync_at FROM intervals_connections')[0];
  assert.equal(before.next_sync_at,NOW+24*HOUR,'the daily check');
  // The value changes in Intervals.icu, which then sends WELLNESS_UPDATED.
  h.records[1]=record(TODAY,{hrv:70,updated:'2026-11-22T12:20:00Z'});h.set(NOW+30*MIN);
  const ok=await h.webhook(delivery([wellness()]));
  assert.deepEqual([ok.status,ok.text],[200,'']);
  assert.equal(h.deferred.length,1,'the pull runs after the answer');await h.drain();
  assert.equal(wellnessCalls(h).length,2);assert.deepEqual(lastRead(h),[addDays(TODAY,-2),TODAY],'no dates in the event: the last 3 days');
  assert.equal(values(h).find(r=>r.local_date===TODAY&&r.metric==='hrv').value,70);
  // Marks are cleared; the daily check keeps its time and "Last checked" stays the last full check.
  assert.deepEqual(marks(h),[{athlete_id:'i4242',marked_from:null,marked_at:null}]);
  assert.deepEqual(h.rows('SELECT next_sync_at,last_sync_at FROM intervals_connections')[0],before);
  // A wrong, missing or near-miss secret: a bare 403, nothing marked or read.
  for(const body of [...['wrong',SECRET.slice(0,-1),SECRET+'0',SECRET.toUpperCase(),'',null,42,[SECRET]].map(secret=>delivery([wellness()],secret)),{events:[wellness()]}]){
    const r=await h.webhook(body);
    assert.deepEqual([r.status,r.text],[403,''],JSON.stringify(body.secret));
  }
  assert.equal(h.deferred.length,0);assert.equal(wellnessCalls(h).length,2);assert.equal(marks(h)[0].marked_at,null);
  // The comparison is constant time over hashes, and exact.
  assert.equal(await sameSecret(SECRET,SECRET),true);
  for(const v of [SECRET+' ','x'.repeat(5000),null,{}])assert.equal(await sameSecret(v,SECRET),false);
  assert.equal(await sameSecret('',''),false,'an empty expected secret never matches');
  // With INTERVALS_WEBHOOK_AUTH set, the Authorization header must carry that value too.
  const a=harness(t,{env:{...ENV,INTERVALS_WEBHOOK_AUTH:'Bearer test-only-hook-header'}});await connect(a);a.set(NOW+MIN);
  assert.equal((await a.webhook(delivery([wellness()]))).status,401);
  assert.equal((await a.webhook(delivery([wellness()]),{headers:{Authorization:'Bearer wrong'}})).status,401);
  assert.equal(a.deferred.length,0);
  const authed=await a.webhook(delivery([wellness()]),{headers:{Authorization:'Bearer test-only-hook-header'}});assert.equal(authed.status,200);await a.drain();
  assert.equal(wellnessCalls(a).length,2);
});

test('193a webhook: wrong method, oversize and non-JSON bodies are refused before anything is read; without its secret it fails closed',async t=>{
  const h=harness(t);await connect(h);h.set(NOW+MIN);const reads=wellnessCalls(h).length;
  for(const method of ['GET','PUT','DELETE']){const r=await h.webhook(delivery([wellness()]),{method});assert.deepEqual([r.status,r.allow],[405,'POST'],method);}
  assert.equal((await h.webhook(null,{raw:JSON.stringify(delivery([wellness()])),headers:{'Content-Type':'text/plain'}})).status,415);
  // Over 256 KB: refused without parsing, whatever it holds.
  const big=JSON.stringify(delivery([wellness('i4242',{pad:'x'.repeat(INTERVALS_LIMITS.webhookMaxBytes)})]));
  const over=await h.webhook(null,{raw:big});assert.deepEqual([over.status,over.text],[413,'']);
  assert.equal((await h.webhook(null,{raw:'{"secret":'})).status,400);
  assert.equal((await h.webhook(null,{raw:JSON.stringify([SECRET])})).status,403);
  // Missing INTERVALS_WEBHOOK_SECRET: every delivery is refused, even one carrying a plausible secret.
  const {INTERVALS_WEBHOOK_SECRET:_,...without}=ENV;
  for(const secret of [SECRET,'','undefined']){const r=await h.webhook(delivery([wellness()],secret),{env:{DB:h.DB,...without}});assert.deepEqual([r.status,r.text],[503,''],secret);}
  assert.equal(h.deferred.length,0);assert.equal(wellnessCalls(h).length,reads);assert.equal(marks(h)[0].marked_at,null);
});

test('193a webhook: every valid delivery gets 200; unknown athletes, unknown types and malformed events change nothing',async t=>{
  const h=harness(t);
  // A second account whose connection was disconnected.
  h.athlete='i-gone';await connect(h,{email:'gone@example.test'});
  const version=(await h.call('intervals','GET',undefined,'gone@example.test')).data.version;
  assert.equal((await h.call('intervals/disconnect','POST',{version},'gone@example.test')).status,200);
  h.athlete='i4242';await connect(h);
  h.set(NOW+MIN);const reads=wellnessCalls(h).length;
  const ignored=[{secret:SECRET},{secret:SECRET,events:null},{secret:SECRET,events:'WELLNESS_UPDATED'},{secret:SECRET,events:{athlete_id:'i4242'}},
    delivery([]),delivery([null,1,'i4242',[],{}]),delivery([wellness('i9999')]),delivery([wellness('i-gone')]),delivery([scopeChanged('i9999')]),
    delivery([{athlete_id:'i4242',type:'ACTIVITY_UPLOADED'},{athlete_id:'i4242',type:'wellness_updated'},{athlete_id:'i4242'},{type:'WELLNESS_UPDATED'}]),
    delivery([wellness('../i4242'),wellness(''),wellness(12.5),wellness('x'.repeat(65)),wellness(null)]),
    delivery(Array.from({length:600},(_,i)=>({athlete_id:'i'+i,type:'CALENDAR_UPDATED'}))),
    {secret:SECRET,events:[],extra:{nested:true}}];
  for(const body of ignored){const r=await h.webhook(body);assert.deepEqual([r.status,r.text],[200,''],JSON.stringify(body).slice(0,80));}
  assert.equal(h.deferred.length,0);assert.equal(wellnessCalls(h).length,reads);
  assert.ok(marks(h).every(m=>m.marked_at===null));
  // Events beyond the first 500 of one delivery are ignored, still with 200.
  const late=await h.webhook(delivery([...Array.from({length:INTERVALS_LIMITS.webhookMaxEvents},()=>({athlete_id:'i9',type:'X'})),wellness()]));
  assert.equal(late.status,200);assert.equal(h.deferred.length,0);
  // And a known one: 200 as well.
  assert.equal((await h.webhook(delivery([{athlete_id:'i9999',type:'X'},wellness()]))).status,200);await h.drain();
  assert.equal(wellnessCalls(h).length,reads+1);
});

test('193a webhook: duplicates and repeated events for the same days are read once; payload values are never stored',async t=>{
  const h=harness(t);h.records=[record('2026-11-19'),record(TODAY)];await connect(h);h.set(NOW+10*MIN);
  // Three copies of one event, with values in the payload that differ from Intervals.icu's record.
  const copies=[wellness('i4242',{records:[{id:TODAY,hrv:999,weight:1}]}),wellness('i4242',{records:[{id:TODAY,hrv:999}]}),wellness()];
  assert.equal((await h.webhook(delivery(copies))).status,200);await h.drain();
  assert.equal(wellnessCalls(h).length,2,'one read for the three copies');
  assert.deepEqual(lastRead(h),[addDays(TODAY,-2),TODAY]);
  assert.ok(!values(h).some(r=>r.value===999||r.value===1),'the payload is a trigger, never data');
  // The same delivery again later reads again (Intervals.icu is the source); while a pull is still
  // running, a repeat is not pulled twice at once: it waits, and the scheduled run reads it once.
  h.set(NOW+20*MIN);const release=h.hold();
  assert.equal((await h.webhook(delivery([wellness()]))).status,200);
  h.set(NOW+20*MIN+1000);
  assert.equal((await h.webhook(delivery([wellness(),wellness()]))).status,200);
  assert.deepEqual(await h.deferred[1],[{result:'busy'}]);
  release();await h.drain();
  assert.equal(wellnessCalls(h).length,3);
  assert.notEqual(marks(h)[0].marked_at,null,'the mark made during the pull stays');
  h.set(NOW+22*MIN);await h.scheduled();assert.equal(wellnessCalls(h).length,4);assert.equal(marks(h)[0].marked_at,null);
  h.set(NOW+23*MIN);await h.scheduled();assert.equal(wellnessCalls(h).length,4,'nothing left to read');
});

test('193a webhook: dates in the event mark from the earliest day, clamped to the 90 days and today; other events mark the last 3 days',async t=>{
  assert.deepEqual([...webhookMarks([wellness('a',{records:[{id:'2026-11-20'}]}),wellness('a',{date:'2026-11-18'}),wellness('a'),scopeChanged('b'),wellness('b'),{athlete_id:'c',type:'OTHER',date:'2026-01-01'}]).values()],
    [{athlete:'a',from:'2026-11-18'},{athlete:'b',from:null}]);
  assert.deepEqual([...webhookMarks([wellness('a',{timestamp:'2026-11-01',updated:'2026-11-01T06:00:00Z',records:[{id:'2026-02-30'}]})]).values()],[{athlete:'a',from:null}],'only valid YYYY-MM-DD values, never the timestamp');
  const h=harness(t);h.records=[record('2026-10-23',{hrv:40}),record(TODAY)];await connect(h);h.set(NOW+MIN);
  h.records[0]=record('2026-10-23',{hrv:44,updated:'2026-11-22T12:00:30Z'});
  // A record from 30 days ago, outside the daily check's 14 days, is read from that day.
  await h.webhook(delivery([wellness('i4242',{records:[{id:'2026-10-23'}]})]));await h.drain();
  assert.deepEqual(lastRead(h),['2026-10-23',TODAY]);assert.equal(values(h).find(r=>r.local_date==='2026-10-23'&&r.metric==='hrv').value,44);
  h.set(NOW+2*MIN);await h.webhook(delivery([wellness('i4242',{date:'2025-01-01'})]));await h.drain();
  assert.deepEqual(lastRead(h),[addDays(TODAY,-89),TODAY],'never before the 90 days');
  h.set(NOW+3*MIN);await h.webhook(delivery([wellness('i4242',{date:'2026-12-31'})]));await h.drain();
  assert.deepEqual(lastRead(h),[addDays(TODAY,-2),TODAY],'a later day reads the last 3 days');
  // The window rules, as unit cases.
  const c={import_from:'2026-08-25',import_floor:null,imported_at:1,last_sync_at:NOW-HOUR,next_sync_at:NOW+HOUR,marked_at:NOW,marked_from:null};
  assert.deepEqual(syncWindow(c,{today:TODAY,zone:ZONE,at:NOW}),{from:addDays(TODAY,-2),to:TODAY});
  assert.deepEqual(syncWindow({...c,marked_from:'2026-11-01'},{today:TODAY,zone:ZONE,at:NOW}),{from:'2026-11-01',to:TODAY});
  assert.deepEqual(syncWindow({...c,marked_from:'2026-11-01',import_floor:'2026-11-10'},{today:TODAY,zone:ZONE,at:NOW}),{from:'2026-11-10',to:TODAY});
  assert.deepEqual(syncWindow({...c,next_sync_at:NOW},{today:TODAY,zone:ZONE,at:NOW}),{from:addDays(TODAY,-13),to:TODAY},'a due check reads its 14 days');
  assert.deepEqual(syncWindow({...c,next_sync_at:NOW,marked_from:'2026-10-01'},{today:TODAY,zone:ZONE,at:NOW}),{from:'2026-10-01',to:TODAY},'and what was marked');
});

test('193a webhook: a burst over the budget pulls 2 connections at once inside 9 subrequests; the scheduled run reads the rest',async t=>{
  const h=harness(t);h.records=[record(TODAY)];
  const athletes=['a','b','c','d','e'];
  for(const x of athletes){h.athlete='i-'+x;await connect(h,{email:x+'@example.test'});}
  h.set(NOW+30*MIN);const reads=wellnessCalls(h).length;
  const r=recorder(h);
  const answer=await h.webhook(delivery([...athletes.map(x=>wellness('i-'+x)),...athletes.map(x=>wellness('i-'+x))]),{env:r.env});
  assert.equal(answer.status,200);await h.drain();
  const used=r.d1.length+(wellnessCalls(h).length-reads);
  assert.equal(used,INTERVALS_LIMITS.webhookBudget,`${used} subrequests: 1 mark batch + 2 pulls of 4`);
  assert.equal(wellnessCalls(h).length,reads+2);
  assert.equal(marks(h).filter(m=>m.marked_at!==null).length,3,'the other three stay marked');
  // The scheduled run takes marked connections before checks that are not due (2 per run).
  h.set(NOW+31*MIN);await h.scheduled();assert.equal(wellnessCalls(h).length,reads+4);
  h.set(NOW+32*MIN);await h.scheduled();assert.equal(wellnessCalls(h).length,reads+5);
  assert.ok(marks(h).every(m=>m.marked_at===null));
  h.set(NOW+33*MIN);await h.scheduled();assert.equal(wellnessCalls(h).length,reads+5);
  assert.equal(INTERVALS_LIMITS.webhookBudget,1+INTERVALS_LIMITS.webhookSyncs*INTERVALS_LIMITS.syncCost);
});

test('193a APP_SCOPE_CHANGED re-checks the access through the normal read; without WELLNESS:READ the connection needs a reconnect with the scope reason',async t=>{
  const h=harness(t);h.records=[record(TODAY)];await connect(h);h.set(NOW+MIN);
  // Still granted: a re-read, and the connection stays.
  assert.equal((await h.webhook(delivery([scopeChanged()]))).status,200);await h.drain();
  assert.equal(wellnessCalls(h).length,2);assert.equal((await h.call('intervals')).data.state,'active');
  // Wellness no longer granted: Intervals.icu answers 403, as in the scope path of any pull.
  h.wellnessStatus=403;h.set(NOW+2*MIN);
  assert.equal((await h.webhook(delivery([scopeChanged()]))).status,200);await h.drain();
  const s=(await h.call('intervals')).data;
  assert.deepEqual([s.state,s.reconnect_reason],['needs_reconnect','scope']);
  assert.equal(h.rows('SELECT * FROM intervals_tokens').length,0);assert.equal(values(h).length,4,'values stay');
  assert.deepEqual(marks(h),[{athlete_id:'i4242',marked_from:null,marked_at:null}]);
  // Later deliveries for it change nothing until the person connects again.
  assert.equal((await h.webhook(delivery([wellness(),scopeChanged()]))).status,200);assert.equal(h.deferred.length,0);
  assert.equal(wellnessCalls(h).length,3);
  h.wellnessStatus=200;assert.equal((await connect(h)).location,'/#settings/intervals');assert.equal((await h.call('intervals')).data.state,'active');
});

test('193a: a missed webhook is still caught by the daily check, which reads the last 14 days once a day',async t=>{
  assert.equal(INTERVALS_LIMITS.syncIntervalMs,24*HOUR);
  const h=harness(t);h.records=[record(addDays(TODAY,-5)),record(TODAY)];await connect(h);
  h.records[0]=record(addDays(TODAY,-5),{restingHR:49,updated:'2026-11-22T13:00:00Z'});
  // No webhook arrives. Within the day nothing is read (before 193a this was every 2 hours).
  for(const later of [2*HOUR,12*HOUR,24*HOUR-MIN]){h.set(NOW+later);await h.scheduled();}
  assert.equal(wellnessCalls(h).length,1);
  h.set(NOW+24*HOUR);await h.scheduled();
  assert.equal(wellnessCalls(h).length,2);assert.deepEqual(lastRead(h),[addDays(TODAY,-12),addDays(TODAY,1)]);
  assert.equal(values(h).find(r=>r.local_date===addDays(TODAY,-5)&&r.metric==='resting_hr').value,49);
  assert.equal(h.rows('SELECT next_sync_at FROM intervals_connections')[0].next_sync_at,NOW+48*HOUR);
  // After the three quick retries a failing connection is tried every 2 hours, as before.
  assert.equal(INTERVALS_LIMITS.failingRetryMs,2*HOUR);
});

test('193a webhook: no payload, secret or header value reaches a log, also when D1 fails',async t=>{
  const lines=[];for(const level of ['log','info','warn','error','debug'])t.mock.method(console,level,(...args)=>{lines.push(JSON.stringify(args));});
  const h=harness(t);await connect(h);h.set(NOW+MIN);
  const marker='test-only-marker-7f3a';
  await h.webhook(delivery([wellness('i4242',{note:marker})]));await h.drain();
  await h.webhook(delivery([wellness()],marker));
  await h.webhook(null,{raw:`{"secret":"${marker}"`});
  // A D1 failure answers 503 (Intervals.icu sends it again) and logs only the error's shape.
  const broken={prepare:()=>({bind:()=>({all:async()=>{throw new Error('D1_ERROR: network connection lost');}})}),batch:async()=>{throw new Error('D1_ERROR');}};
  const failed=await h.webhook(delivery([wellness('i4242',{note:marker})]),{env:{...h.env,DB:broken},headers:{Authorization:marker}});
  assert.equal(failed.status,503);
  // Before 0031 (deploy-order mistake): 503 too, with nothing logged.
  const before=harness(t,{tables:false});assert.equal((await before.webhook(delivery([wellness()]))).status,503);
  assert.ok(lines.length>=1,'the D1 failure is logged');
  assert.ok(lines.every(line=>!line.includes(marker)&&!line.includes(SECRET)),lines.join('\n'));
});

test('179a: one constant holds the shortest line; the bootstrap and coach reads send it, null switches it off',async t=>{
  assert.equal(INTERVALS_GARMIN_NOTE,'May include data from Garmin devices');
  const owned=[...readdirSync(new URL('../public/lib/',import.meta.url),{recursive:true}).filter(n=>n.endsWith('.js')).map(n=>'../public/lib/'+n),...readdirSync(new URL('../server/',import.meta.url)).filter(n=>n.endsWith('.js')).map(n=>'../server/'+n),
    ...readdirSync(new URL('../server/intervals/',import.meta.url)).map(n=>'../server/intervals/'+n),'../public/app.js','../public/index.html',
    ...readdirSync(new URL('../scripts/',import.meta.url)).map(n=>'../scripts/'+n)];
  const holders=owned.filter(path=>readFileSync(new URL(path,import.meta.url),'utf8').includes(INTERVALS_GARMIN_NOTE));
  assert.deepEqual(holders,['../server/intervals/core.js']);
  // The earlier, longer wording is gone everywhere.
  assert.deepEqual(owned.filter(path=>readFileSync(new URL(path,import.meta.url),'utf8').includes('which may include data from Garmin devices')),[]);
  assert.equal(intervalsAppState({state:'none'}).intervals_note,INTERVALS_GARMIN_NOTE);
  const h=harness(t);const boot=(await h.call('bootstrap')).data;
  assert.equal(boot.intervals_enabled,true);assert.equal(boot.intervals_note,INTERVALS_GARMIN_NOTE);assert.equal(boot.intervals.state,'none');
});

test('REST and MCP: Intervals.icu values appear like other automatic sources, with their source label and no separate switch',async t=>{
  const h=harness(t);h.records=[record('2026-11-21'),record(TODAY)];await connect(h);
  const key=(await h.call('access-grants','POST',{name:'Reader',can_read:true,can_write:false,can_delete:false,people:['self']})).data;
  const r=await h.app.fetch(new Request(`https://api.peakfade.com/v1/subjects/self/snapshot?date=${TODAY}`,{headers:{Authorization:'Bearer '+key.key}}),h.env);
  const body=await r.json(),text=JSON.stringify(body.data);
  assert.equal(r.status,200,text.slice(0,300));
  assert.match(text,/"source_id":"intervals"/);assert.match(text,/"source_label":"Intervals.icu"/);
  assert.doesNotMatch(text,/share_intervals|intervals_note/);
  // Main source: Intervals.icu can be chosen like any automatic source.
  assert.equal((await h.call('metric-preferences/main','PUT',{source_id:'intervals'})).status,200);
});

test('migration 0031 is additive: new tables only, no change to existing rows or tables',()=>{
  const sql=readFileSync(new URL('../migrations/0031_intervals.sql',import.meta.url),'utf8');
  const statements=sql.replace(/--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean);
  assert.ok(statements.every(s=>/^CREATE (TABLE|INDEX) intervals_/.test(s)),'only CREATE TABLE and CREATE INDEX statements');
  const created=[...sql.matchAll(/CREATE (?:TABLE|INDEX) (\w+)/g)].map(m=>m[1]);
  assert.ok(created.every(name=>name.startsWith('intervals_')),created.join());
  const before=database({intervals:false}),after=database({intervals:false});
  after.sqlite.exec(sql);
  const schema=db=>db.sqlite.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'intervals_%' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  assert.deepEqual(schema(after),schema(before));before.close();after.close();
  assert.deepEqual(INTERVALS_SOURCE_IDS,['intervals','intervals-sdnn']);
});

test('token sealing uses the current key version and opens with the previous key during a rotation',async()=>{
  const old={...config,tokenKey:btoa('peakfade-intervals-old-key-32by!'),tokenKeyId:'itest-0'};
  const sealed=await seal(old,'test-access-x',accessAad('i1'));assert.equal(sealed.key_id,'itest-0');
  const rotated={...config,previousKey:old.tokenKey,previousKeyId:'itest-0'};
  assert.equal(await open(rotated,{...sealed},accessAad('i1')),'test-access-x');
  await assert.rejects(open(config,{...sealed},accessAad('i1')),/Unknown Garmin token key|key/);
});
