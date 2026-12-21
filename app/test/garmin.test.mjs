import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { GARMIN_ENABLED, GARMIN_LIMITS, garminAccess, garminConfig } from '../server/garmin/core.js';
import { keepSummary, mapSummary, phaseLabel, chooseCandidate } from '../server/garmin/mapping.js';
import { handleGarminPush, ipAllowed, processUser, processUsers } from '../server/garmin/push.js';
import { seal, open, tokenAad, sha256b64u } from '../server/garmin/tokens.js';
import { accessToken } from '../server/garmin/connection.js';
import { runGarminMaintenance } from '../server/garmin/maintenance.js';
import { deleteData } from '../server/delete-data.js';
import { compactMetric } from '../server/mcp-compact.js';
import { MCP_TOOLS, MCP_TOOLS_GARMIN } from '../server/mcp-tools.js';
import { MCP_INSTRUCTIONS, GARMIN_INSTRUCTIONS } from '../server/mcp.js';
import { garminRowFilter } from '../server/metric-data.js';
import { phaseLabel as uiPhaseLabel, renderCyclePanel, renderGarminSettings } from '../public/lib/garmin-ui.js';
import { renderWellness } from '../public/lib/wellness.js';
import { exportSettings } from '../public/lib/logs-ui.js';
import { ATTRIBUTION_NOTE } from '../server/garmin/data.js';
import { DERIVED_TEXT as SERVER_DERIVED_TEXT } from '../server/garmin/core.js';

// Obviously fake test values only. 192.0.2.0/24 and 2001:db8::/32 are documentation ranges.
const NOW=Date.parse('2026-11-20T12:00:00Z');
const ENV=Object.freeze({API_CURSOR_SECRET:'test-only-cursor-secret-000000000000000000000',GARMIN_CLIENT_ID:'test-client',GARMIN_CLIENT_SECRET:'test-client-secret',GARMIN_TOKEN_KEY:btoa('peakfade-test-only-key-32-bytes!'),
  GARMIN_TOKEN_KEY_ID:'test-1',GARMIN_PUSH_IP_RANGES:'192.0.2.0/24 2001:db8::/32'});
const GARMIN_USER='garmin-user-a';

function harness(t,{enabled=true,apiEnabled=true,tokenStatus=200,deregStatus=204,garminUser=GARMIN_USER,permissions=['HEALTH_EXPORT','MCT_EXPORT']}={}){
  const DB=database();t.after(()=>DB.close());
  const calls=[];let clock=NOW,issued=0;
  const garminFetch=async(url,init={})=>{
    const u=String(url),body=typeof init.body==='string'?new URLSearchParams(init.body):null;calls.push({url:u,method:init.method??'GET',body,headers:init.headers});
    if(u.includes('/oauth/token')){
      if(h.tokenStatus!==200)return new Response(JSON.stringify({error:'invalid_grant'}),{status:h.tokenStatus});
      issued++;return Response.json({access_token:'test-access-'+issued,refresh_token:'test-refresh-'+issued,expires_in:86400,refresh_token_expires_in:7776000,scope:'fixed'});
    }
    if(u.endsWith('/user/id'))return Response.json({userId:h.garminUser});
    if(u.endsWith('/user/permissions'))return Response.json({permissions:h.permissions});
    if(u.endsWith('/user/registration'))return new Response(null,{status:h.deregStatus});
    return new Response('unexpected',{status:500});
  };
  const app=createApp({authenticate:async()=>({email:'a@example.test',verified:true}),now:()=>clock,garminEnabled:enabled,garminFetch,apiEnabled});
  const env={DB,...ENV},deferred=[],ctx={waitUntil(p){deferred.push(p);}};
  const h={DB,calls,app,env,deferred,tokenStatus,deregStatus,garminUser,permissions,
    set:value=>{clock=value;},get now(){return clock;},
    async call(path,method='GET',body){const r=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})}),env);
      return {status:r.status,data:await r.json().catch(()=>null)};},
    async push(type,body,{ip='192.0.2.10',raw=null,contentType='application/json'}={}){
      const r=await app.fetch(new Request('https://api.peakfade.com/garmin/push/'+type,{method:'POST',headers:{'Content-Type':contentType,...(ip?{'CF-Connecting-IP':ip}:{})},body:raw??JSON.stringify(body)}),env,ctx);
      return {status:r.status,text:await r.text()};},
    async drain(){while(deferred.length)await deferred.shift();},
    rows:(sql,...args)=>DB.sqlite.prepare(sql).all(...args).map(r=>({...r})),
    uid:()=>DB.sqlite.prepare("SELECT user_id FROM users WHERE email='a@example.test'").get().user_id,
  };
  return h;
}
async function connect(h,{consent=true}={}){
  assert.equal((await h.call('bootstrap')).status,200);
  const start=await h.call('garmin/connect','POST',{consent});
  if(start.status!==200)return start;
  const url=new URL(start.data.authorize_url),state=url.searchParams.get('state');
  const r=await h.app.fetch(new Request(`https://peakfade.test/garmin/callback?code=test-code&state=${state}`),h.env);
  return {status:r.status,location:r.headers.get('Location'),url,state};
}
const day=(d,extra={})=>({userId:GARMIN_USER,summaryId:'d-'+d,calendarDate:d,restingHeartRateInBeatsPerMinute:57,steps:9000,activeKilocalories:400,...extra});

test('shipped default: the switch is on (live since garmin-1, 20 Nov 2026)',()=>{
  assert.equal(GARMIN_ENABLED,true);
});

// Off stays a supported setting: the harness switches it off per app.
test('off means off: no routes, no Settings data, MCP texts unchanged',async t=>{
  const h=harness(t,{enabled:false});
  const boot=await h.call('bootstrap');assert.equal(boot.status,200);assert.equal(boot.data.garmin_enabled,undefined);assert.equal(boot.data.garmin,undefined);
  assert.equal((await h.call('garmin')).status,404);assert.equal((await h.call('garmin/connect','POST',{consent:true})).status,404);
  assert.equal((await h.push('dailies',{dailies:[day('2026-11-19')]})).status,404);
  // The callback path is not handled: it falls through to static assets like any unknown path.
  const cb=await h.app.fetch(new Request('https://peakfade.test/garmin/callback?code=x&state=y'),{...h.env,ASSETS:{fetch:async()=>new Response('static',{status:404})}});
  assert.equal(cb.status,404);assert.equal(await cb.text(),'static');
  assert.equal(h.calls.length,0);assert.equal(h.rows('SELECT * FROM garmin_pending').length,0);
  assert.deepEqual(MCP_TOOLS.map(t=>t.description).filter(d=>d.includes('Garmin')),[]);
  assert.ok(!MCP_INSTRUCTIONS.includes('Garmin'));
  assert.equal(renderGarminSettings({garmin_enabled:false,settings:{timezone:'UTC'}}),'');
});

test('connect: explicit consent, PKCE S256 and single-use state; callback stores encrypted tokens',async t=>{
  const h=harness(t);
  assert.equal((await connect(h,{consent:false})).status,400);
  const done=await connect(h);
  assert.equal(done.status,303);assert.equal(done.location,'/#settings/garmin');
  assert.equal(done.url.searchParams.get('code_challenge_method'),'S256');assert.equal(done.url.searchParams.get('response_type'),'code');
  const exchange=h.calls.find(c=>c.url.includes('/oauth/token'));
  assert.equal(exchange.body.get('grant_type'),'authorization_code');assert.equal(exchange.body.get('code'),'test-code');
  assert.equal(await sha256b64u(exchange.body.get('code_verifier')),done.url.searchParams.get('code_challenge'));
  const c=h.rows('SELECT * FROM garmin_connections')[0];
  assert.equal(c.status,'active');assert.equal(c.garmin_user_id,GARMIN_USER);assert.deepEqual(JSON.parse(c.permissions_json),['HEALTH_EXPORT','MCT_EXPORT']);assert.equal(c.consent_policy_version.length>0,true);
  const tok=h.rows('SELECT * FROM garmin_tokens')[0];
  assert.doesNotMatch(JSON.stringify(tok),/test-access-1|test-refresh-1/);
  assert.equal(await open(garminConfig(h.env),{ct:tok.refresh_ct,iv:tok.refresh_iv,key_id:tok.key_id},tokenAad(GARMIN_USER,'refresh')),'test-refresh-1');
  assert.equal(h.rows('SELECT * FROM garmin_oauth_requests').length,0);
  // The same state cannot be used twice.
  const again=await h.app.fetch(new Request(`https://peakfade.test/garmin/callback?code=test-code&state=${done.state}`),h.env);
  assert.equal(again.headers.get('Location'),'/#settings/garmin-error');
  const status=(await h.call('garmin')).data;assert.equal(status.state,'active');assert.equal(status.cycle,'on');assert.doesNotMatch(JSON.stringify(status),/garmin-user-a|test-access/);
});

test('callback errors: unknown or expired state, denied sharing, missing secrets, Garmin account already linked',async t=>{
  const h=harness(t);
  assert.equal((await h.call('bootstrap')).status,200);
  const bad=await h.app.fetch(new Request('https://peakfade.test/garmin/callback?code=x&state=not-a-state'),h.env);assert.equal(bad.headers.get('Location'),'/#settings/garmin-error');
  const start=(await h.call('garmin/connect','POST',{consent:true})).data,state=new URL(start.authorize_url).searchParams.get('state');
  const denied=await h.app.fetch(new Request(`https://peakfade.test/garmin/callback?error=access_denied&state=${state}`),h.env);assert.equal(denied.headers.get('Location'),'/#settings/garmin-error');
  const late=(await h.call('garmin/connect','POST',{consent:true})).data,lateState=new URL(late.authorize_url).searchParams.get('state');
  h.set(NOW+11*60000);
  assert.equal((await h.app.fetch(new Request(`https://peakfade.test/garmin/callback?code=x&state=${lateState}`),h.env)).headers.get('Location'),'/#settings/garmin-error');
  h.set(NOW);
  const noSecret=await h.app.fetch(new Request('https://peakfade.test/api/garmin/connect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({consent:true})}),{DB:h.DB});
  assert.equal(noSecret.status,503);
  // Another Peakfade account already holds this Garmin user: refused and the new grant is ended.
  h.DB.sqlite.prepare("INSERT INTO users(user_id,email) VALUES('other-user','b@example.test')").run();
  h.DB.sqlite.prepare("INSERT INTO garmin_connections(user_id,garmin_user_id,status,consent_at,consent_policy_version,consent_terms_version,connected_at,updated_at) VALUES('other-user',?,'active',1,'p','t',1,1)").run(GARMIN_USER);
  const linked=await connect(h);assert.equal(linked.location,'/#settings/garmin-linked');
  assert.ok(h.calls.some(c=>c.url.endsWith('/user/registration')&&c.method==='DELETE'));
  assert.equal(h.rows("SELECT * FROM garmin_connections WHERE user_id<>'other-user'").length,0);
});

test('tokens: AES-GCM round trip, wrong key and wrong owner fail; refresh rotates under a lease; refused refresh asks to connect again',async t=>{
  const config=garminConfig(ENV),sealed=await seal(config,'secret-value',tokenAad('g1','access'));
  assert.equal(await open(config,sealed,tokenAad('g1','access')),'secret-value');
  await assert.rejects(open(config,sealed,tokenAad('g2','access')));
  await assert.rejects(open(garminConfig({...ENV,GARMIN_TOKEN_KEY:btoa('another-test-only-key-32-bytes!!')}),sealed,tokenAad('g1','access')));
  const h=harness(t);await connect(h);const uid=h.uid();
  h.DB.sqlite.prepare('UPDATE garmin_tokens SET access_expires_at=? WHERE user_id=?').run(NOW+60000,uid);
  const before=h.rows('SELECT * FROM garmin_tokens')[0];
  h.DB.sqlite.prepare('UPDATE garmin_tokens SET refresh_lease_until=? WHERE user_id=?').run(NOW+30000,uid);
  assert.equal(await accessToken(h.DB,config,uid,{fetcher:(...a)=>fetch(...a),at:NOW}),null);// another Worker holds the lease
  h.DB.sqlite.prepare('UPDATE garmin_tokens SET refresh_lease_until=NULL WHERE user_id=?').run(uid);
  const garminFetch=h.app;void garminFetch;
  const token=await accessToken(h.DB,config,uid,{fetcher:async(url,init)=>{const b=new URLSearchParams(init.body);assert.equal(b.get('grant_type'),'refresh_token');assert.equal(b.get('refresh_token'),'test-refresh-1');
    return Response.json({access_token:'test-access-new',refresh_token:'test-refresh-new',expires_in:86400,refresh_token_expires_in:7776000});},at:NOW});
  assert.equal(token,'test-access-new');
  const after=h.rows('SELECT * FROM garmin_tokens')[0];assert.equal(after.token_version,before.token_version+1);assert.equal(after.refresh_lease_until,null);
  assert.equal(await open(config,{ct:after.refresh_ct,iv:after.refresh_iv,key_id:after.key_id},tokenAad(GARMIN_USER,'refresh')),'test-refresh-new');
  const refused=await accessToken(h.DB,config,uid,{fetcher:async()=>new Response('{}',{status:400}),at:NOW,force:true});
  assert.equal(refused,null);assert.equal(h.rows('SELECT status FROM garmin_connections')[0].status,'needs_reconnect');assert.equal(h.rows('SELECT * FROM garmin_tokens').length,0);
});

test('receiver order: source address, content type, size, JSON, unknown users, 200 before processing',async t=>{
  for(const [ip,ok] of [['192.0.2.255',true],['192.0.3.0',false],['::ffff:192.0.2.7',true],['2001:db8:ffff::1',true],['2001:db9::1',false],['not-an-ip',false],['',false]])
    assert.equal(ipAllowed(ip,ENV.GARMIN_PUSH_IP_RANGES),ok,ip);
  assert.equal(ipAllowed('192.0.2.1',''),false);assert.equal(ipAllowed('192.0.2.1','garbage/99'),false);
  const h=harness(t);await connect(h);
  assert.equal((await h.push('dailies',{dailies:[day('2026-11-19')]},{ip:'203.0.113.5'})).status,403);
  assert.equal((await h.push('dailies',{dailies:[day('2026-11-19')]},{ip:null})).status,403);
  assert.equal((await h.push('dailies',{dailies:[day('2026-11-19')]},{ip:'2001:db8::5'})).status,200);await h.drain();
  assert.equal((await h.push('dailies',{dailies:[]},{contentType:'text/plain'})).status,415);
  assert.equal((await h.push('dailies',null,{raw:'{not json'})).status,400);
  assert.equal((await h.push('dailies',{other:[]})).status,400);
  assert.equal((await h.push('unknown-type',{x:[]})).status,404);
  const big=JSON.stringify({dailies:[day('2026-11-18',{pad:'x'.repeat(5*1024*1024)})]});
  assert.equal((await h.push('dailies',null,{raw:big})).status,413);
  // Unknown Garmin users are dropped before storage.
  assert.equal((await h.push('dailies',{dailies:[{...day('2026-11-19'),userId:'someone-else'}]})).status,200);
  assert.equal(h.rows("SELECT * FROM garmin_pending").length,0);
  // 200 is returned with the delivery stored and processing deferred.
  const r=await h.push('dailies',{dailies:[day('2026-11-18',{restingHeartRateInBeatsPerMinute:59})]});
  assert.equal(r.status,200);const pending=h.rows('SELECT * FROM garmin_pending');assert.equal(pending.length,1);
  assert.doesNotMatch(pending[0].payload_json,/steps|Kilocalories/);
  await h.drain();assert.equal(h.rows('SELECT * FROM garmin_pending').length,0);
  assert.equal(h.rows("SELECT value FROM daily_metric_values WHERE source_id='garmin' AND local_date='2026-11-18'")[0].value,59);
  const stats=Object.fromEntries(h.rows("SELECT counter,SUM(count) AS n FROM garmin_push_stats GROUP BY counter").map(r=>[r.counter,r.n]));
  assert.ok(stats.refused_ip>=2);assert.ok(stats.malformed>=2);assert.ok(stats.too_large>=1);assert.ok(stats.ignored>=1);
});

test('storage failure returns 503 so Garmin retries; nothing is half stored',async t=>{
  const h=harness(t);await connect(h);
  const failing={...h.DB,prepare:sql=>h.DB.prepare(sql),batch:async statements=>{if(statements.some(s=>/garmin_pending/.test(s.sql??'')))throw new Error('D1 unavailable');return h.DB.batch(statements);}};
  const r=await h.app.fetch(new Request('https://api.peakfade.com/garmin/push/dailies',{method:'POST',headers:{'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify({dailies:[day('2026-11-19')]})}),{...h.env,DB:failing});
  assert.equal(r.status,503);assert.equal(h.rows('SELECT * FROM garmin_pending').length,0);
});

test('the five summary types map as decided; unknown values are kept as Garmin words and counted; never-stored fields stay out',async t=>{
  // Pure mapping.
  assert.equal(mapSummary('dailies',keepSummary('dailies',day('2026-11-19')).kept).values[0].metric,'resting_hr');
  assert.equal(mapSummary('dailies',{calendarDate:'2026-11-19'}).skipped,'missing_value');
  const sleep=s=>mapSummary('sleeps',{calendarDate:'2026-11-19',durationInSeconds:27000,startTimeInSeconds:Date.parse('2026-11-18T22:00:00Z')/1000,startTimeOffsetInSeconds:3600,...s});
  assert.equal(sleep({validation:'DEVICE'}).values[0].value,7.5);
  const unknown=sleep({validation:'SOME_NEW_VALUE'});assert.equal(unknown.values.length,1);assert.ok(unknown.counters.includes('validation:SOME_NEW_VALUE'));
  assert.equal(sleep({validation:'OFF_WRIST'}).skipped,'not_usable');
  const hrv=mapSummary('hrv',{calendarDate:'2026-11-19',lastNightAvg:48});assert.equal(hrv.values[0].hrv_type,'RMSSD');
  const scale=keepSummary('bodyComps',{userId:'u',summaryId:'b1',measurementTimeInSeconds:Date.parse('2026-11-19T06:00:00Z')/1000,weightInGrams:82600,bodyFatInPercent:22,muscleMassInGrams:30000,bodyWaterInPercent:55});
  assert.deepEqual(Object.keys(scale.kept),['measurementTimeInSeconds','weightInGrams']);assert.equal(mapSummary('bodyComps',scale.kept).values[0].value,82.6);
  const mct=keepSummary('mct',{userId:'u',summaryId:'m1',periodStartDate:'2026-11-14',dayInCycle:2,periodLength:5,currentPhaseType:'MENSTRUAL',isPredictedCycle:false,
    fertileWindowStart:12,lengthOfFertileWindow:6,daysUntilNextPhase:3,predictedCycleLength:28,lengthOfCurrentPhase:5,pregnancySnapshot:{}});
  assert.deepEqual(Object.keys(mct.kept).sort(),['currentPhaseType','dayInCycle','isPredictedCycle','periodLength','periodStartDate','pregnancySnapshot']);
  const pregnant=keepSummary('mct',{userId:'u',summaryId:'m2',currentPhaseType:'SECOND_TRIMESTER',pregnancySnapshot:{title:'Baby',dueDate:'2027-06-03',numOfBabies:'SINGLE',
    weightGoalUserInput:{heightInCentimeters:170,weightInGrams:70000},bloodGlucoseList:[{valueInMilligramsPerDeciliter:90}]}});
  assert.deepEqual(pregnant.kept.pregnancySnapshot,{pregnant:true,dueDate:'2027-06-03'});
  assert.equal(mapSummary('mct',pregnant.kept).cycle.pregnancy.due_date,'2027-06-03');
  const predicted=mapSummary('mct',{periodStartDate:'2026-12-12',dayInCycle:1,currentPhaseType:'MENSTRUAL',isPredictedCycle:true});
  assert.equal(predicted.cycle.period_start_date,null);assert.equal(predicted.cycle.day.predicted_cycle,1);
  for(const [type,label] of [['MENSTRUAL','Menstrual'],['LUTEAL','Luteal'],['SECOND_TRIMESTER','Second trimester'],['SOME_NEW_PHASE','Some new phase']]){assert.equal(phaseLabel(type),label);assert.equal(uiPhaseLabel(type),label);}
  assert.equal(chooseCandidate('sleep_hours',[{value:7,received_at:1,summary_id:'a'},{value:8,received_at:0,summary_id:'b'}]).value,8);
  // End to end: values, cycle rows, pregnancy, stats.
  const h=harness(t);await connect(h);
  await h.push('sleeps',{sleeps:[{userId:GARMIN_USER,summaryId:'s1',calendarDate:'2026-11-19',durationInSeconds:27000,validation:'SOME_NEW_VALUE',overallSleepScore:{value:80}}]});
  await h.push('hrv',{hrv:[{userId:GARMIN_USER,summaryId:'h1',calendarDate:'2026-11-19',lastNightAvg:48,lastNight5MinHigh:70,hrvValues:{a:1}}]});
  await h.push('bodyComps',{bodyComps:[{userId:GARMIN_USER,summaryId:'b1',measurementTimeInSeconds:Date.parse('2026-11-19T06:00:00Z')/1000,weightInGrams:82600,bodyFatInPercent:22}]});
  await h.push('mct',{mct:[{userId:GARMIN_USER,summaryId:'m0',periodStartDate:'2026-10-17',dayInCycle:20,periodLength:5,currentPhaseType:'LUTEAL',isPredictedCycle:false,pregnancySnapshot:{}},
    {userId:GARMIN_USER,summaryId:'m1',periodStartDate:'2026-11-14',dayInCycle:6,periodLength:5,currentPhaseType:'SOME_NEW_PHASE',isPredictedCycle:false,fertileWindowStart:12,pregnancySnapshot:{}}]});
  await h.drain();
  const values=Object.fromEntries(h.rows("SELECT metric,value,hrv_type,source_kind,source_label FROM daily_metric_values WHERE source_id='garmin'").map(r=>[r.metric,r]));
  assert.equal(values.sleep_hours.value,7.5);assert.equal(values.hrv.hrv_type,'RMSSD');assert.equal(values.weight.value,82.6);assert.equal(values.weight.source_kind,'provider');assert.equal(values.weight.source_label,'Garmin');
  assert.deepEqual(h.rows('SELECT period_start_date,cycle_length_days FROM cycle_records ORDER BY period_start_date'),[{period_start_date:'2026-10-17',cycle_length_days:28},{period_start_date:'2026-11-14',cycle_length_days:null}]);
  assert.equal(h.rows("SELECT phase_type FROM cycle_days WHERE local_date='2026-11-19'")[0].phase_type,'SOME_NEW_PHASE');
  const dump=JSON.stringify(h.DB.sqlite.prepare("SELECT * FROM api_health_audit").all())+JSON.stringify(h.rows('SELECT * FROM cycle_days'))+JSON.stringify(h.rows('SELECT * FROM garmin_summaries'));
  assert.doesNotMatch(dump,/fertile|Fertile|bodyFat|overallSleepScore|glucose/i);
  const counters=h.rows('SELECT counter FROM garmin_push_stats').map(r=>r.counter);
  assert.ok(counters.includes('validation:SOME_NEW_VALUE'));assert.ok(counters.includes('phase:SOME_NEW_PHASE'));
  await h.push('mct',{mct:[{userId:GARMIN_USER,summaryId:'m3',currentPhaseType:'SECOND_TRIMESTER',pregnancySnapshot:{dueDate:'2027-06-03',bloodGlucoseList:[{valueInMilligramsPerDeciliter:90}]}}]});await h.drain();
  assert.deepEqual(h.rows('SELECT phase_type,due_date FROM pregnancy_records'),[{phase_type:'SECOND_TRIMESTER',due_date:'2027-06-03'}]);
  await h.push('mct',{mct:[{userId:GARMIN_USER,summaryId:'m4',periodStartDate:'2027-07-01',dayInCycle:1,currentPhaseType:'MENSTRUAL',isPredictedCycle:false,pregnancySnapshot:{}}]});await h.drain();
  assert.equal(h.rows('SELECT * FROM pregnancy_records').length,0);
});

test('replacement by summaryId and idempotency: one value per day, history only on change',async t=>{
  const h=harness(t);await connect(h);
  const body={dailies:[day('2026-11-19',{restingHeartRateInBeatsPerMinute:57})]};
  await h.push('dailies',body);await h.push('dailies',body);
  assert.equal(h.rows('SELECT * FROM garmin_pending').length,1);await h.drain();
  await h.push('dailies',body);await h.drain();
  const audits=()=>h.rows("SELECT action FROM api_health_audit WHERE entity_kind='metric-values'").map(r=>r.action);
  assert.deepEqual(audits(),['created']);
  await h.push('dailies',{dailies:[day('2026-11-19',{restingHeartRateInBeatsPerMinute:61})]});await h.drain();
  assert.equal(h.rows("SELECT value FROM daily_metric_values WHERE source_id='garmin' AND metric='resting_hr'")[0].value,61);
  assert.deepEqual(audits(),['created','edited']);
  assert.equal(h.rows("SELECT * FROM daily_metric_values WHERE source_id='garmin'").length,1);
  const history=(await h.call('coach-changes')).data.events;assert.ok(history.some(e=>e.attribution==='via Garmin'));
});

test('permission changes pause and resume; Garmin deregistration disconnects and keeps values',async t=>{
  const h=harness(t);await connect(h);
  await h.push('dailies',{dailies:[day('2026-11-19')]});await h.drain();
  await h.push('permissions',{userPermissionsChange:[{userId:GARMIN_USER,summaryId:'p1',permissions:['MCT_EXPORT']}]});
  assert.equal((await h.call('garmin')).data.state,'paused');
  await h.push('dailies',{dailies:[day('2026-11-18')]});assert.equal(h.rows('SELECT * FROM garmin_pending').length,0);
  await h.push('permissions',{userPermissionsChange:[{userId:GARMIN_USER,summaryId:'p2',permissions:['HEALTH_EXPORT']}]});
  const s=(await h.call('garmin')).data;assert.equal(s.state,'active');
  await h.push('mct',{mct:[{userId:GARMIN_USER,summaryId:'m1',periodStartDate:'2026-11-14',dayInCycle:6,currentPhaseType:'FOLLICULAR'}]});assert.equal(h.rows('SELECT * FROM garmin_pending').length,0);
  await h.push('deregistrations',{deregistrations:[{userId:GARMIN_USER}]});
  const c=h.rows('SELECT * FROM garmin_connections')[0];assert.equal(c.status,'disconnected');assert.equal(c.disconnected_by,'garmin');assert.equal(c.garmin_user_id,null);
  assert.equal(h.rows('SELECT * FROM garmin_tokens').length,0);assert.equal(h.rows("SELECT * FROM daily_metric_values WHERE source_id='garmin'").length,1);
});

test('disconnect deregisters at Garmin; a failed DELETE goes to the outbox; values stay',async t=>{
  const h=harness(t);await connect(h);await h.push('dailies',{dailies:[day('2026-11-19')]});await h.drain();
  const version=(await h.call('garmin')).data.version;
  const r=await h.call('garmin/disconnect','POST',{version});assert.equal(r.status,200);assert.equal(r.data.state,'disconnected');
  assert.ok(h.calls.some(c=>c.url.endsWith('/user/registration')&&c.method==='DELETE'));
  assert.equal(h.rows('SELECT * FROM garmin_deregistrations').length,0);assert.equal(h.rows("SELECT * FROM daily_metric_values WHERE source_id='garmin'").length,1);
  const h2=harness(t,{deregStatus:500});await connect(h2);
  const v2=(await h2.call('garmin')).data.version;await h2.call('garmin/disconnect','POST',{version:v2});
  const out=h2.rows('SELECT * FROM garmin_deregistrations');assert.equal(out.length,1);assert.equal(out[0].reason,'user');assert.equal(out[0].garmin_user_id,GARMIN_USER);
  assert.equal((await h2.call('garmin/disconnect','POST',{version:v2})).status,409);
});

test('deletion paths: Delete my Garmin data, Delete all entries, account and inactive-account deletion with the outbox',async t=>{
  const h=harness(t);await connect(h);
  await h.push('dailies',{dailies:[day('2026-11-19')]});await h.push('mct',{mct:[{userId:GARMIN_USER,summaryId:'m1',periodStartDate:'2026-11-14',dayInCycle:6,currentPhaseType:'FOLLICULAR'}]});await h.drain();
  assert.equal((await h.call('garmin/delete-data','POST',{confirmation:'nope'})).status,400);
  const del=await h.call('garmin/delete-data','POST',{confirmation:'DELETE'});assert.equal(del.status,200);assert.equal(del.data.deleted.daily_metric_values,1);assert.equal(del.data.deleted.cycle_days,1);
  assert.equal(h.rows("SELECT * FROM api_health_audit WHERE link_ref='provider:garmin' AND (before_json IS NOT NULL OR after_json IS NOT NULL)").length,0);
  assert.equal(h.rows('SELECT status FROM garmin_connections')[0].status,'active');
  await h.push('dailies',{dailies:[day('2026-11-20')]});await h.drain();
  const entries=await h.call('delete-entries','POST',{confirmation:'DELETE'});assert.equal(entries.status,200);assert.equal(entries.data.garmin.garmin_summaries,1);
  assert.equal(h.rows("SELECT * FROM daily_metric_values WHERE source_id='garmin'").length,0);assert.equal(h.rows('SELECT * FROM garmin_tokens').length,1);
  const account=await h.call('delete-account','POST',{confirmation:'DELETE'});assert.equal(account.status,200);assert.equal(account.data.garmin.garmin_deregistrations,1);
  const out=h.rows('SELECT * FROM garmin_deregistrations');assert.equal(out[0].reason,'account_deletion');assert.ok(!Object.keys(out[0]).includes('user_id'));
  for(const table of ['garmin_connections','garmin_tokens','garmin_pending','garmin_summaries','cycle_records','cycle_days','pregnancy_records'])assert.equal(h.rows(`SELECT * FROM ${table}`).length,0,table);
  // Inactive-account deletion uses the same path with its own outbox reason.
  const i=harness(t);await connect(i);const uid=i.uid();
  await deleteData({request:{method:'POST'},db:i.DB,email:'a@example.test',authenticatedUid:uid,body:{confirmation:'DELETE'},account:true,garminReason:'inactive_account',at:NOW});
  assert.equal(i.rows('SELECT reason FROM garmin_deregistrations')[0].reason,'inactive_account');
  // Without Garmin rows the deletion response keeps its exact shape.
  const plain=harness(t);await plain.call('bootstrap');const r=await plain.call('delete-entries','POST',{confirmation:'DELETE'});assert.equal(r.data.garmin,undefined);
});

test('maintenance: retention drops old deliveries, the outbox deregisters, the keep-alive refreshes',async t=>{
  const h=harness(t);await connect(h);const uid=h.uid();
  h.DB.sqlite.prepare("INSERT INTO garmin_pending(id,user_id,summary_type,summary_id,payload_json,payload_hash,received_at,next_attempt_at) VALUES('old',?,'dailies','x','{}',?,?,?)").run(uid,'0'.repeat(64),NOW-8*86400000,NOW+86400000);
  h.DB.sqlite.prepare('UPDATE garmin_tokens SET refresh_expires_at=? WHERE user_id=?').run(NOW+86400000,uid);
  h.DB.sqlite.prepare("INSERT INTO garmin_deregistrations(id,garmin_user_id,key_id,refresh_ct,refresh_iv,reason,next_attempt_at,expires_at) SELECT 'o1',c.garmin_user_id,t.key_id,t.refresh_ct,t.refresh_iv,'user',?,? FROM garmin_connections c JOIN garmin_tokens t USING(user_id)").run(NOW,NOW+86400000);
  const calls=[],fetcher=async url=>{calls.push(String(url));
    if(String(url).includes('/oauth/token'))return Response.json({access_token:'test-access-m',refresh_token:'test-refresh-m',expires_in:86400,refresh_token_expires_in:7776000});
    return new Response(null,{status:204});};
  // The fixed budget of 10 subrequests: the outbox step uses 4, so the keep-alive waits for the next run.
  const report=await runGarminMaintenance(h.env,{now:()=>NOW,fetcher});
  assert.equal(report.retention,true);assert.equal(report.outbox,'deregistered');assert.equal(report.refreshed,0);
  assert.equal(h.rows("SELECT * FROM garmin_pending WHERE id='old'").length,0);assert.ok(h.rows("SELECT * FROM garmin_push_stats WHERE counter='dropped_after_retries'").length);
  assert.equal(h.rows('SELECT * FROM garmin_deregistrations').length,0);
  const next=await runGarminMaintenance(h.env,{now:()=>NOW+60000,fetcher});
  assert.equal(next.outbox,'idle');assert.equal(next.refreshed,1);assert.equal(calls.length,3);
  assert.ok(h.rows('SELECT refresh_expires_at FROM garmin_tokens')[0].refresh_expires_at>NOW+30*86400000);
  const env={DB:h.DB};assert.equal((await runGarminMaintenance(env,{now:()=>NOW,fetcher:async()=>assert.fail('no fetch without secrets')})).outbox,'skipped');
});

test('data.json export: a garmin section only for people with Garmin data, never with the switch off; other downloads unchanged',async t=>{
  const h=harness(t);await connect(h);
  await h.push('dailies',{dailies:[day('2026-11-19')]});
  await h.push('mct',{mct:[{userId:GARMIN_USER,summaryId:'m1',periodStartDate:'2026-11-14',dayInCycle:6,periodLength:5,currentPhaseType:'SOME_NEW_PHASE',isPredictedCycle:false,fertileWindowStart:12,pregnancySnapshot:{}}]});await h.drain();
  const data=(await h.call('export/data.json')).data;
  assert.equal(data.format_version,10);assert.match(data.garmin.attribution,/Keep the attribution "Garmin"/);
  assert.equal(data.garmin.connection.status,'active');assert.equal(data.garmin.cycle_records[0].period_start_date,'2026-11-14');
  assert.equal(data.garmin.cycle_days[0].garmin_phase_label,'Some new phase');
  for(const word of ['fertileWindowStart','"steps"','activeKilocalories','test-access','test-refresh','test-code'])assert.ok(!JSON.stringify(data).includes(word),word);
  assert.doesNotMatch(JSON.stringify(data.garmin),/fertile/i);
  assert.ok(data.tables.daily_metric_values.some(r=>r.source_id==='garmin'&&r.source_label==='Garmin'));
  const plain=harness(t);await plain.call('bootstrap');assert.equal((await plain.call('export/data.json')).data.garmin,undefined);
  const off=harness(t,{enabled:false});await off.call('bootstrap');
  off.DB.sqlite.prepare("INSERT INTO cycle_records(user_id,id,source_id,period_start_date,created_at,updated_at) SELECT user_id,'garmin-cycle-2026-11-14','garmin','2026-11-14',1,1 FROM users").run();
  assert.equal((await off.call('export/data.json')).data.garmin,undefined);
});

test('processing: claimed once per user, at most processUsersPerRun users per run, retries in maintenance write values',async t=>{
  assert.equal(GARMIN_LIMITS.processUsersPerRun,100);
  const h=harness(t);
  const add=n=>{h.DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run('u'+n,`u${n}@example.test`);
    h.DB.sqlite.prepare(`INSERT INTO garmin_connections(user_id,garmin_user_id,status,permissions_json,consent_at,consent_policy_version,consent_terms_version,connected_at,updated_at)
      VALUES(?,?,'active','["HEALTH_EXPORT","MCT_EXPORT"]',1,'p','t',1,1)`).run('u'+n,'g'+n);};
  for(let n=0;n<3;n++)add(n);
  const work=[],env={...h.env};
  const r=await handleGarminPush(new Request('https://api.peakfade.com/garmin/push/dailies',{method:'POST',headers:{'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},
    body:JSON.stringify({dailies:[0,1,2].map(n=>({...day('2026-11-19'),userId:'g'+n,summaryId:'d'+n}))})}),env,{now:()=>NOW,defer:w=>work.push(w)});
  assert.equal(r.status,200);assert.equal(work.length,1);await work[0];
  assert.equal(h.rows('SELECT * FROM garmin_pending').length,0);
  // Two runs for the same user: the first claims the rows, the second finds none.
  h.DB.sqlite.prepare("INSERT INTO garmin_pending(id,user_id,summary_type,summary_id,payload_json,payload_hash,received_at,next_attempt_at) VALUES('p1','u0','dailies','x',?,?,?,?)")
    .run(JSON.stringify({calendarDate:'2026-11-18',restingHeartRateInBeatsPerMinute:60}),'1'.repeat(64),NOW,NOW);
  const [a,b]=await Promise.all([processUser(h.DB,'u0',{now:()=>NOW}),processUser(h.DB,'u0',{now:()=>NOW})]);
  assert.deepEqual([a.processed,b.processed].sort(),[0,1]);
  assert.equal(h.rows("SELECT * FROM api_health_audit WHERE user_id='u0' AND entity_kind='metric-values' AND action='created'").length,2);
  // The cap: this delivery's users first, then other due users, up to max.
  for(const n of [0,1,2])h.DB.sqlite.prepare("INSERT INTO garmin_pending(id,user_id,summary_type,summary_id,payload_json,payload_hash,received_at,next_attempt_at) VALUES(?,?,'dailies','y',?,?,?,?)")
    .run('q'+n,'u'+n,JSON.stringify({calendarDate:'2026-11-17',restingHeartRateInBeatsPerMinute:61}),String(n).repeat(64),NOW,NOW);
  const capped=await processUsers(h.DB,['u2'],{now:()=>NOW,max:2});
  assert.equal(capped.length,2);assert.deepEqual(h.rows('SELECT user_id FROM garmin_pending ORDER BY user_id').map(r=>r.user_id).length,1);
  // Maintenance retries a due delivery within its budget and writes the value.
  const report=await runGarminMaintenance(h.env,{now:()=>NOW,fetcher:async()=>assert.fail('No Garmin call is due')});
  assert.equal(report.processed,1);assert.equal(h.rows('SELECT * FROM garmin_pending').length,0);
  assert.equal(h.rows("SELECT * FROM daily_metric_values WHERE source_id='garmin' AND local_date='2026-11-17'").length,3);
});

test('per-connection switch: off by default, needs Read, REST hides Garmin data until it is on; coach contexts never see it',async t=>{
  assert.deepEqual(garminAccess({enabled:true,context:'coach:00000000-0000-4000-8000-000000000001',grant:{share_garmin:1,can_read:1}}).garminShared,false);
  assert.deepEqual(garminAccess({enabled:false,context:'self',grant:{share_garmin:1,can_read:1}}).hideGarmin,true);
  assert.equal(garminRowFilter({hideGarmin:true},'daily_metric_values')," AND source_id<>'garmin'");assert.equal(garminRowFilter({hideGarmin:false},'daily_metric_values'),'');
  const h=harness(t);await connect(h);
  await h.push('dailies',{dailies:[day('2026-11-19',{restingHeartRateInBeatsPerMinute:57})]});await h.drain();
  const key=(await h.call('access-grants','POST',{name:'Reader',can_read:true,can_write:false,can_delete:false,people:['self']})).data;
  const writer=(await h.call('access-grants','POST',{name:'Writer',can_read:false,can_write:true,can_delete:false,people:['self']})).data;
  const grants=()=>h.call('access-grants').then(r=>r.data.grants);
  assert.deepEqual((await grants()).map(g=>g.share_garmin),[0,0]);
  const snapshot=async()=>{const r=await h.app.fetch(new Request('https://api.peakfade.com/v1/subjects/self/snapshot?date=2026-11-19',{headers:{Authorization:'Bearer '+key.key}}),h.env);return {status:r.status,body:await r.json()};};
  let s=await snapshot();assert.equal(s.status,200,JSON.stringify(s.body).slice(0,300));
  assert.doesNotMatch(JSON.stringify(s.body.data),/"source_id":"garmin"/);assert.equal(s.body.data.garmin.shared,false);
  const writeRow=(await grants()).find(g=>g.id===writer.id);
  assert.equal((await h.call('access-grants/'+writer.id,'PUT',{version:writeRow.version,share_garmin:true})).status,400);
  const row=(await grants()).find(g=>g.id===key.id);
  const on=await h.call('access-grants/'+key.id,'PUT',{version:row.version,share_garmin:true});assert.equal(on.status,200);
  assert.equal(on.data.grants.find(g=>g.id===key.id).share_garmin,1);
  s=await snapshot();const text=JSON.stringify(s.body.data);
  assert.match(text,/"source_id":"garmin"/);assert.match(text,/"attribution":"Garmin"/);assert.equal(s.body.data.garmin.shared,true);
  const events=h.rows("SELECT action,after_json FROM api_access_events WHERE action='rights_changed'");assert.ok(events.some(e=>JSON.parse(e.after_json).share_garmin===true));
  // Turning Read off also turns the Garmin switch off.
  const current=(await grants()).find(g=>g.id===key.id);
  await h.call('access-grants/'+key.id,'PUT',{version:current.version,can_read:false,can_write:true,can_delete:false});
  assert.equal((await grants()).find(g=>g.id===key.id).share_garmin,0);
});

test('MCP compact keeps Garmin attribution; instructions and tool descriptions gain Garmin rules only when enabled',()=>{
  const row={id:'garmin-1',source_id:'garmin',source_kind:'provider',source_label:'Garmin',metric:'hrv',local_date:'2026-11-19',value:48,unit:'ms',hrv_type:'RMSSD'};
  const out=compactMetric({effective:row,alternatives:[row],preferred_source_id:null,status:'recorded'},{zone:'UTC'});
  assert.equal(out.source_label,'Garmin');
  const other={...row,source_id:'key:x',source_kind:'api_key',source_label:'Shortcut'};
  assert.equal(compactMetric({effective:other,alternatives:[other],preferred_source_id:null,status:'recorded'},{zone:'UTC'}).source_label,undefined);
  assert.match(GARMIN_INSTRUCTIONS,/Keep 'Garmin'/);assert.match(GARMIN_INSTRUCTIONS,/AI training/);assert.match(GARMIN_INSTRUCTIONS,/never infer fertile or safe days/);
  assert.equal(MCP_TOOLS_GARMIN.filter(t=>t.description.endsWith('Garmin: keep source_label.')).length,3);
  assert.ok(Buffer.byteLength(JSON.stringify(MCP_TOOLS_GARMIN))<25000);
});

test('app: Garmin values and cycle data are covered by one line under the page title; no fertile-day or advice wording',()=>{
  const data={garmin_enabled:true,settings:{timezone:'Europe/Copenhagen',time_format:'24',weight_unit:'kg'},view_context:null,
    garmin_cycles:[{id:'garmin-cycle-2026-11-14',period_start_date:'2026-11-14',period_length_days:5,cycle_length_days:null}],
    garmin_cycle_days:[{local_date:'2026-11-19',cycle_id:'garmin-cycle-2026-11-14',day_in_cycle:6,phase_type:'OVULATION',predicted_cycle:0}],garmin_pregnancy:null};
  const panel=renderCyclePanel(data,{now:Date.parse('2026-11-19T12:00:00Z')});
  // Label once (116c): the Wellness title carries the line; the panel keeps its Garmin wording.
  assert.doesNotMatch(panel,/source-attribution|derived-attribution/);assert.match(panel,/Garmin's phase: Ovulation/);assert.match(panel,/no fertile days or predictions/);
  assert.doesNotMatch(panel.replace(/no fertile days or predictions/g,''),/fertile|safe day|next period|predicted/i);
  assert.equal(renderCyclePanel({...data,garmin_enabled:false}),'');
  const html=renderWellness({settings:data.settings,check_ins:[],weights:[],jabs:[],choices:[],substances:[],sites:[],effect_types:[],plans:[],occurrence_overrides:[],api_enabled:false,garmin_enabled:true,
    daily_metric_values:[{id:'g1',source_id:'garmin',source_kind:'provider',source_label:'Garmin',metric:'resting_hr',local_date:'2026-11-19',timezone:'Europe/Copenhagen',value:57,unit:'bpm'}],metric_preferences:[],
    garmin_cycles:[],garmin_cycle_days:[],garmin_pregnancy:null},{now:Date.parse('2026-11-19T12:00:00Z'),periodNow:Date.parse('2026-11-19T12:00:00Z')});
  assert.match(html,/^<header class="page-heading"><div class="heading-title"><h1>Wellness<\/h1><p class="source-attribution">Includes data from Garmin<\/p><\/div><\/header>/);
  assert.equal(html.match(/class="source-attribution"/g).length,1);
  assert.match(html,/data-wellness-tile="resting_hr"><h3>Resting heart rate<\/h3><p class="wellness-tile-value">57 bpm<\/p>/);
  assert.doesNotMatch(html,/derived-attribution|device-sourced/);
});

test('label once leaves exports, REST and MCP attribution as they were',async t=>{
  const h=harness(t);await connect(h);
  await h.push('dailies',{dailies:[day('2026-11-19')]});await h.drain();
  const download=async id=>{const r=await h.app.fetch(new Request('https://peakfade.test/api/export/'+id),h.env);assert.equal(r.status,200,id);return r.text();};
  const csv=(await download('daily-metrics.csv')).split(/\r?\n/);
  assert.equal(csv[0],'"id","local_date","source_id","source_label","source_kind","metric","value","unit","original_value","original_unit","hrv_type","scale_max","observed_at","timezone","manual_override","provider_revision","provider_event_id"');
  assert.ok(csv.some(line=>/,"2026-11-19","garmin","Garmin","provider","resting_hr","57","bpm",/.test(line)),csv.join('\n'));
  const data=JSON.parse(await download('data.json'));
  assert.equal(data.garmin.attribution,ATTRIBUTION_NOTE);assert.match(ATTRIBUTION_NOTE,/Keep the attribution "Garmin"/);assert.ok(ATTRIBUTION_NOTE.includes(SERVER_DERIVED_TEXT));
  assert.ok(data.tables.daily_metric_values.some(r=>r.source_id==='garmin'&&r.source_label==='Garmin'));
  assert.equal(SERVER_DERIVED_TEXT,'Insights derived in part from Garmin device-sourced data');assert.ok(GARMIN_INSTRUCTIONS.includes(`say '${SERVER_DERIVED_TEXT}'`));
  assert.match(exportSettings(null,{garmin:true}),/<p class="fine">Downloads include values from Garmin, each marked Garmin\. Cycle and pregnancy data from Garmin is in All data · JSON\.<\/p>/);
});

test('Body status 1: a REST Body status that uses Garmin values carries derived_from_garmin; a day without them does not',async t=>{
  const h=harness(t);await connect(h);
  await h.push('dailies',{dailies:['2026-11-17','2026-11-18','2026-11-19'].map(d=>day(d,{restingHeartRateInBeatsPerMinute:57}))});await h.drain();
  const key=(await h.call('access-grants','POST',{name:'Reader',can_read:true,can_write:false,can_delete:false,people:['self']})).data;
  const row=(await h.call('access-grants').then(r=>r.data.grants)).find(g=>g.id===key.id);
  assert.equal((await h.call('access-grants/'+key.id,'PUT',{version:row.version,share_garmin:true})).status,200);
  const r=await h.app.fetch(new Request('https://api.peakfade.com/v1/subjects/self/snapshot?date=2026-11-19',{headers:{Authorization:'Bearer '+key.key}}),h.env),body=await r.json();
  assert.equal(r.status,200);
  const s=body.data.days.find(d=>d.day==='2026-11-19').signals;
  assert.deepEqual([s.body_status.level,s.body_status.derived_from_garmin,s.body_status.attribution,s.readiness_decision.signals.rhr.value],['good',true,SERVER_DERIVED_TEXT,57]);
  assert.equal(s.derived_from_garmin,true,'the signals-level flag stays');
  const none=body.data.days.find(d=>d.day==='2026-11-10').signals;assert.equal(none.body_status.derived_from_garmin,undefined);assert.equal(none.body_status.level,null);
});
