import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { GARMIN_LIMITS } from '../server/garmin/core.js';
import { handleGarminPush } from '../server/garmin/push.js';
import { runGarminMaintenance } from '../server/garmin/maintenance.js';
import { renderGarminSettings } from '../public/lib/garmin-ui.js';

// A new connection whose first permission check failed or came too early
// (live, 21 Nov 2026). Obviously fake values; 192.0.2.0/24 is a documentation range.
const NOW=Date.parse('2026-11-20T23:35:27Z'),MIN=60000,HOUR=60*MIN;
const ENV=Object.freeze({API_CURSOR_SECRET:'test-only-cursor-secret-000000000000000000000',GARMIN_CLIENT_ID:'test-client',GARMIN_CLIENT_SECRET:'test-client-secret',GARMIN_TOKEN_KEY:btoa('peakfade-test-only-key-32-bytes!'),
  GARMIN_TOKEN_KEY_ID:'test-1',GARMIN_PUSH_IP_RANGES:'192.0.2.0/24'});
const GARMIN_USER='garmin-user-a',BOTH=['HEALTH_EXPORT','MCT_EXPORT'];
const HELD=GARMIN_LIMITS.heldMarker;

// Permission replies: a list is a valid answer, a number an HTTP status, 'network' a failed fetch.
const reply=r=>r==='network'?Promise.reject(new TypeError('fetch failed')):typeof r==='number'?new Response('unavailable',{status:r}):r instanceof Response?r:Response.json({permissions:r});
function harness(t,{replies=[],answer=BOTH}={}){
  const DB=database();t.after(()=>DB.close());
  const calls=[],logs=[];let clock=NOW,issued=0;
  t.mock.method(console,'log',line=>{if(String(line).startsWith('{"event":"garmin_permission_check"'))logs.push(JSON.parse(line));});
  const fetcher=async(url,init={})=>{
    const u=String(url);calls.push({url:u,method:init.method??'GET'});
    if(u.includes('/oauth/token')){issued++;return Response.json({access_token:'test-access-'+issued,refresh_token:'test-refresh-'+issued,expires_in:86400,refresh_token_expires_in:7776000});}
    if(u.endsWith('/user/id'))return Response.json({userId:GARMIN_USER});
    if(u.endsWith('/user/permissions'))return reply(h.replies.length?h.replies.shift():h.answer);
    if(u.endsWith('/user/registration'))return new Response(null,{status:204});
    return new Response('unexpected',{status:500});
  };
  const waits=[],app=createApp({authenticate:async()=>({email:'a@example.test',verified:true}),now:()=>clock,garminEnabled:true,apiEnabled:true,garminFetch:fetcher,garminWait:async ms=>{waits.push(ms);}});
  const env={DB,...ENV},deferred=[],ctx={waitUntil(p){deferred.push(p);}};
  const h={DB,env,app,calls,logs,waits,replies:[...replies],answer,fetcher,
    set:value=>{clock=value;},
    async call(path,method='GET',body){const r=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},...(body?{body:JSON.stringify(body)}:{})}),env);
      return {status:r.status,data:await r.json().catch(()=>null)};},
    async push(type,body){const r=await app.fetch(new Request('https://api.peakfade.com/garmin/push/'+type,{method:'POST',headers:{'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.10'},body:JSON.stringify(body)}),env,ctx);
      assert.equal(r.status,200);await h.drain();},
    async drain(){while(deferred.length)await deferred.shift();},
    maintain:(at,{fetcher:f=fetcher,db=DB}={})=>runGarminMaintenance({...env,DB:db},{now:()=>at,fetcher:f,log:line=>logs.push(JSON.parse(line))}),
    rows:(sql,...args)=>DB.sqlite.prepare(sql).all(...args).map(r=>({...r})),
    connection:()=>{const c=DB.sqlite.prepare('SELECT * FROM garmin_connections').get();return {...c,permissions:JSON.parse(c.permissions_json)};},
    checks:()=>calls.filter(c=>c.url.endsWith('/user/permissions')).length,
    stat:counter=>Object.fromEntries(h.rows('SELECT summary_type,SUM(count) AS n FROM garmin_push_stats WHERE counter=? GROUP BY summary_type',counter).map(r=>[r.summary_type,r.n])),
    uid:()=>DB.sqlite.prepare("SELECT user_id FROM users WHERE email='a@example.test'").get().user_id,
  };
  return h;
}
async function connect(h){
  assert.equal((await h.call('bootstrap')).status,200);
  const start=await h.call('garmin/connect','POST',{consent:true});assert.equal(start.status,200);
  const state=new URL(start.data.authorize_url).searchParams.get('state');
  const r=await h.app.fetch(new Request(`https://peakfade.test/garmin/callback?code=test-code&state=${state}`),h.env);
  assert.equal(r.status,303);assert.equal(r.headers.get('Location'),'/#settings/garmin');
}
const line=(where,attempt,outcome,http,permissions,result)=>({event:'garmin_permission_check',where,attempt,outcome,http,permissions,result});
const daily=(d,bpm=57)=>({dailies:[{userId:GARMIN_USER,summaryId:'d-'+d,calendarDate:d,restingHeartRateInBeatsPerMinute:bpm,steps:9000}]});
const cycle=d=>({mct:[{userId:GARMIN_USER,summaryId:'m-'+d,periodStartDate:'2026-11-14',dayInCycle:6,periodLength:5,currentPhaseType:'FOLLICULAR',isPredictedCycle:false,pregnancySnapshot:{}}]});
const values=h=>h.rows("SELECT metric,local_date,value FROM daily_metric_values WHERE source_id='garmin' ORDER BY metric,local_date");
const settings=g=>renderGarminSettings({garmin_enabled:true,settings:{timezone:'Europe/Copenhagen',time_format:'24'},garmin:g},{now:NOW+MIN,ui:{}});

test('failed first check: no reply, a 5xx or a malformed 200 is never read as an empty list; one short retry, then Checking, not Paused',async t=>{
  const h=harness(t,{replies:[503,'network']});await connect(h);
  assert.equal(h.checks(),2);assert.deepEqual(h.waits,[GARMIN_LIMITS.permissionRetryMs]);
  const c=h.connection();
  assert.equal(c.status,'paused');assert.deepEqual(c.permissions,{unconfirmed:{attempts:2,next_check_at:NOW+GARMIN_LIMITS.permissionRecheckMs[0]}});
  assert.deepEqual(h.logs,[line('callback',1,'failed','5xx',0,'retry'),line('callback',2,'failed','none',0,'recheck')]);
  const status=(await h.call('garmin')).data;assert.equal(status.state,'checking');assert.equal(status.cycle,'checking');
  const html=settings(status);
  assert.match(html,/<p class="garmin-state">Checking what Garmin shares<\/p>/);assert.doesNotMatch(html,/Paused|turned off/);
  // The export lists no permissions while unconfirmed (never the internal state).
  const data=(await h.call('export/data.json')).data;assert.deepEqual(data.garmin.connection.permissions,[]);assert.doesNotMatch(JSON.stringify(data),/unconfirmed|next_check_at/);
  // Neither tokens nor Garmin or Peakfade user IDs are logged.
  const logged=JSON.stringify(h.logs);for(const secret of ['test-access','test-refresh',GARMIN_USER,h.uid()])assert.ok(!logged.includes(secret),secret);
  const m=harness(t,{replies:[new Response('not json',{status:200}),Response.json({other:[]})]});await connect(m);
  assert.deepEqual(m.logs,[line('callback',1,'failed','2xx',0,'retry'),line('callback',2,'failed','2xx',0,'recheck')]);assert.equal((await m.call('garmin')).data.state,'checking');
  // A 4xx on the first try and a grant on the retry settle at connect.
  const r=harness(t,{replies:[401,BOTH]});await connect(r);
  assert.deepEqual(r.logs,[line('callback',1,'failed','4xx',0,'retry'),line('callback',2,'ok','2xx',2,'settled')]);
  assert.equal(r.connection().status,'active');assert.deepEqual(r.connection().permissions,BOTH);
});

test('valid empty first check, then Garmin\'s permissions push grants: summaries held meanwhile are applied',async t=>{
  const h=harness(t,{replies:[[],[]]});await connect(h);
  assert.deepEqual(h.logs,[line('callback',1,'empty','2xx',0,'retry'),line('callback',2,'empty','2xx',0,'recheck')]);
  await h.push('dailies',daily('2026-11-20'));
  const held=h.rows('SELECT summary_type,next_attempt_at,payload_json FROM garmin_pending');
  assert.equal(held.length,1);assert.equal(held[0].next_attempt_at,HELD);assert.doesNotMatch(held[0].payload_json,/steps/);
  assert.deepEqual(values(h),[]);assert.deepEqual(h.stat('held'),{dailies:1});assert.equal(h.stat('accepted').dailies,undefined);
  assert.equal((await h.call('garmin')).data.state,'checking');
  await h.push('permissions',{userPermissionsChange:[{userId:GARMIN_USER,summaryId:'p1',permissions:BOTH}]});
  const s=(await h.call('garmin')).data;assert.equal(s.state,'active');assert.equal(s.cycle,'on');
  assert.deepEqual(values(h),[{metric:'resting_hr',local_date:'2026-11-20',value:57}]);assert.equal(h.rows('SELECT * FROM garmin_pending').length,0);
  assert.deepEqual(h.connection().permissions,BOTH);
  // Settled: later maintenance runs make no Garmin call.
  for(const at of [NOW+MIN,NOW+HOUR,NOW+25*HOUR])assert.equal((await h.maintain(at,{fetcher:async()=>assert.fail('settled: no Garmin call')})).recheck,'idle');
});

test('empty first check, then the first maintenance recheck finds the grant: held summaries applied, rechecks stop',async t=>{
  const h=harness(t,{replies:[[],[]],answer:BOTH});await connect(h);
  await h.push('dailies',daily('2026-11-20'));await h.push('mct',cycle('2026-11-20'));
  assert.equal(h.rows('SELECT * FROM garmin_pending WHERE next_attempt_at=?',HELD).length,2);
  assert.equal((await h.maintain(NOW+30000)).recheck,'idle');assert.equal(h.checks(),2);
  const version=h.connection().version;
  assert.equal((await h.maintain(NOW+MIN)).recheck,'settled');assert.equal(h.checks(),3);
  assert.deepEqual(h.logs.at(-1),line('maintenance',3,'ok','2xx',2,'settled'));
  const c=h.connection();assert.equal(c.status,'active');assert.deepEqual(c.permissions,BOTH);assert.equal(c.version,version+1);
  assert.deepEqual(h.rows('SELECT next_attempt_at FROM garmin_pending').map(r=>r.next_attempt_at),[NOW+MIN,NOW+MIN]);
  // The next run processes the released rows like any due delivery.
  assert.equal((await h.maintain(NOW+2*MIN)).processed,2);
  assert.deepEqual(values(h),[{metric:'resting_hr',local_date:'2026-11-20',value:57}]);assert.equal(h.rows('SELECT * FROM cycle_days').length,1);
  for(const at of [NOW+5*MIN,NOW+15*MIN,NOW+6*HOUR,NOW+24*HOUR])await h.maintain(at);
  assert.equal(h.checks(),3);
});

test('held summaries of a type that turns out not to be permitted are discarded, never stored (health-only by recheck, cycle-only by push)',async t=>{
  const health=harness(t,{replies:[[],[]],answer:['HEALTH_EXPORT']});await connect(health);
  await health.push('dailies',daily('2026-11-20'));await health.push('mct',cycle('2026-11-20'));
  assert.equal((await health.maintain(NOW+MIN)).recheck,'settled');
  const hs=(await health.call('garmin')).data;assert.equal(hs.state,'active');assert.equal(hs.cycle,'not-shared');
  assert.deepEqual(health.rows('SELECT summary_type FROM garmin_pending').map(r=>r.summary_type),['dailies']);assert.deepEqual(health.stat('discarded_not_permitted'),{mct:1});
  await health.maintain(NOW+2*MIN);
  assert.deepEqual(values(health),[{metric:'resting_hr',local_date:'2026-11-20',value:57}]);
  for(const table of ['cycle_records','cycle_days','pregnancy_records'])assert.equal(health.rows(`SELECT * FROM ${table}`).length,0,table);
  const cycleOnly=harness(t,{replies:[[],[]]});await connect(cycleOnly);
  await cycleOnly.push('dailies',daily('2026-11-20'));await cycleOnly.push('mct',cycle('2026-11-20'));
  await cycleOnly.push('permissions',{userPermissionsChange:[{userId:GARMIN_USER,summaryId:'p1',permissions:['MCT_EXPORT']}]});
  // Health sharing really is off: the existing Paused applies, with cycle data on.
  const cs=(await cycleOnly.call('garmin')).data;assert.equal(cs.state,'paused');assert.equal(cs.cycle,'on');
  assert.deepEqual(values(cycleOnly),[]);assert.equal(cycleOnly.rows('SELECT * FROM cycle_days').length,1);
  assert.equal(cycleOnly.rows('SELECT * FROM garmin_pending').length,0);assert.deepEqual(cycleOnly.stat('discarded_not_permitted'),{dailies:1});
});

test('health-only and cycle-only answers at connect settle straight away with one check',async t=>{
  const health=harness(t,{answer:['HEALTH_EXPORT']});await connect(health);
  assert.equal(health.checks(),1);assert.deepEqual(health.waits,[]);assert.deepEqual(health.logs,[line('callback',1,'ok','2xx',1,'settled')]);
  const hs=(await health.call('garmin')).data;assert.equal(hs.state,'active');assert.equal(hs.cycle,'not-shared');
  await health.push('mct',cycle('2026-11-20'));await health.push('dailies',daily('2026-11-20'));
  assert.equal(health.rows('SELECT * FROM cycle_days').length,0);assert.equal(values(health).length,1);
  const cycleOnly=harness(t,{answer:['MCT_EXPORT']});await connect(cycleOnly);
  assert.equal(cycleOnly.checks(),1);
  const cs=(await cycleOnly.call('garmin')).data;assert.equal(cs.state,'paused');assert.equal(cs.cycle,'on');
  await cycleOnly.push('dailies',daily('2026-11-20'));await cycleOnly.push('mct',cycle('2026-11-20'));
  assert.deepEqual(values(cycleOnly),[]);assert.equal(cycleOnly.rows('SELECT * FROM cycle_days').length,1);
  // A permission the app does not use is an empty answer, not a grant.
  const other=harness(t,{replies:[['ACTIVITY_EXPORT'],['ACTIVITY_EXPORT']]});await connect(other);
  assert.deepEqual(other.logs.map(l=>[l.outcome,l.permissions]),[['empty',1],['empty',1]]);assert.equal((await other.call('garmin')).data.state,'checking');
});

test('rechecks follow the bounded schedule, then the existing Paused applies after the window; no call after that',async t=>{
  const h=harness(t,{replies:[[],[]],answer:[]});await connect(h);
  await h.push('dailies',daily('2026-11-20'));
  const runs=[30000,MIN,2*MIN,5*MIN,10*MIN,15*MIN,30*MIN,HOUR,3*HOUR,6*HOUR,12*HOUR,24*HOUR,25*HOUR,48*HOUR];
  const checks=[];for(const ms of runs){await h.maintain(NOW+ms);checks.push(h.checks());}
  assert.deepEqual(checks,[2,3,3,4,4,5,5,6,6,7,7,8,8,8]);
  assert.deepEqual(GARMIN_LIMITS.permissionRecheckMs,[MIN,5*MIN,15*MIN,HOUR,6*HOUR,24*HOUR]);
  assert.deepEqual(h.logs.slice(2),[3,4,5,6,7].map(n=>line('maintenance',n,'empty','2xx',0,'recheck')).concat([line('maintenance',8,'empty','2xx',0,'paused')]));
  // The 24 h check refreshed the access token first, inside the same step.
  assert.equal(h.calls.filter(c=>c.url.includes('/oauth/token')).length,2);
  const c=h.connection();assert.equal(c.status,'paused');assert.deepEqual(c.permissions,[]);
  const s=(await h.call('garmin')).data;assert.equal(s.state,'paused');assert.match(settings(s),/<p class="garmin-state">Paused<\/p>/);
  assert.equal(h.rows('SELECT * FROM garmin_pending').length,0);assert.deepEqual(h.stat('discarded_not_permitted'),{dailies:1});assert.deepEqual(values(h),[]);
  // Failures only, and maintenance late: one check after the window, then Paused.
  const late=harness(t,{replies:[503,503],answer:503});await connect(late);
  assert.equal((await late.maintain(NOW+30*HOUR)).recheck,'paused');assert.equal(late.checks(),3);
  assert.deepEqual(late.logs.at(-1),line('maintenance',3,'failed','5xx',0,'paused'));
  assert.equal((await late.maintain(NOW+31*HOUR,{fetcher:async()=>assert.fail('no recheck after the window')})).recheck,'idle');
});

test('bounded attempts: overlapping runs check once; past the attempt limit no Garmin call is made',async t=>{
  const h=harness(t,{replies:[[],[]],answer:[]});await connect(h);
  const [a,b]=await Promise.all([h.maintain(NOW+MIN),h.maintain(NOW+MIN)]);
  assert.deepEqual([a.recheck,b.recheck].sort(),['idle','recheck']);assert.equal(h.checks(),3);
  assert.deepEqual(h.connection().permissions,{unconfirmed:{attempts:3,next_check_at:NOW+5*MIN}});
  // A claim counts its attempt before the call, so a lost write cannot repeat calls without limit.
  h.DB.sqlite.prepare('UPDATE garmin_connections SET permissions_json=?').run(JSON.stringify({unconfirmed:{attempts:8,next_check_at:NOW+5*MIN}}));
  assert.equal((await h.maintain(NOW+5*MIN,{fetcher:async()=>assert.fail('attempt limit reached')})).recheck,'paused');
  assert.equal(h.connection().status,'paused');assert.deepEqual(h.connection().permissions,[]);
  assert.deepEqual(h.logs.at(-1),line('maintenance',9,'failed','none',0,'paused'));
});

test('maintenance budget: a recheck shares the fixed 10 subrequests; it waits whole rather than starting without room',async t=>{
  const h=harness(t,{replies:[[],[]],answer:BOTH});await connect(h);const uid=h.uid();
  const meter=()=>{let n=0;const wrap=s=>({raw:s,bind:(...a)=>wrap(s.bind(...a)),first:(...a)=>{n++;return s.first(...a);},all:(...a)=>{n++;return s.all(...a);},run:(...a)=>{n++;return s.run(...a);}});
    return {get n(){return n;},db:{prepare:sql=>wrap(h.DB.prepare(sql)),batch:list=>{n++;return h.DB.batch(list.map(s=>s.raw??s));}},fetcher:(...a)=>{n++;return h.fetcher(...a);}};};
  // A due delivery to process (up to 6) leaves no room for the recheck (7): it is not claimed.
  h.DB.sqlite.prepare("INSERT INTO garmin_pending(id,user_id,summary_type,summary_id,payload_json,payload_hash,received_at,next_attempt_at) VALUES('due',?,'dailies','x','{}',?,?,?)").run(uid,'0'.repeat(64),NOW,NOW);
  let m=meter(),report=await h.maintain(NOW+MIN,{db:m.db,fetcher:m.fetcher});
  assert.equal(report.recheck,'skipped');assert.ok(m.n<=GARMIN_LIMITS.maintenanceBudget,String(m.n));assert.equal(h.checks(),2);
  assert.equal(h.connection().permissions.unconfirmed.attempts,2);
  // With an access token to refresh, the recheck uses its whole 7 and the run stays at 10.
  h.DB.sqlite.prepare('UPDATE garmin_tokens SET access_expires_at=? WHERE user_id=?').run(NOW,uid);
  m=meter();report=await h.maintain(NOW+2*MIN,{db:m.db,fetcher:m.fetcher});
  assert.equal(report.recheck,'settled');assert.equal(m.n,GARMIN_LIMITS.maintenanceBudget);assert.equal(h.checks(),3);
  assert.equal(GARMIN_LIMITS.maintenanceBudget,10);
});

test('while checking: Delete my Garmin data, disconnect and Garmin\'s deregistration remove held summaries; connecting again settles afresh',async t=>{
  const h=harness(t,{replies:[[],[]]});await connect(h);
  await h.push('dailies',daily('2026-11-20'));
  const del=await h.call('garmin/delete-data','POST',{confirmation:'DELETE'});assert.equal(del.status,200);assert.equal(del.data.deleted.garmin_pending,1);
  assert.equal(del.data.garmin.state,'checking');
  await h.push('dailies',daily('2026-11-19'));assert.equal(h.rows('SELECT * FROM garmin_pending').length,1);
  const out=await h.call('garmin/disconnect','POST',{version:(await h.call('garmin')).data.version});
  assert.equal(out.status,200);assert.equal(out.data.state,'disconnected');assert.equal(h.rows('SELECT * FROM garmin_pending').length,0);
  assert.equal((await h.maintain(NOW+MIN)).recheck,'idle');
  h.answer=BOTH;await connect(h);
  assert.equal(h.connection().status,'active');assert.deepEqual(h.connection().permissions,BOTH);
  const g=harness(t,{replies:[[],[]]});await connect(g);
  await g.push('dailies',daily('2026-11-20'));await g.push('deregistrations',{deregistrations:[{userId:GARMIN_USER}]});
  assert.equal(g.connection().status,'disconnected');assert.equal(g.rows('SELECT * FROM garmin_pending').length,0);
});

test('a held summary stored just after permissions were settled elsewhere is stored due or not at all, never left held',async t=>{
  for(const [permissions,stored] of [[['HEALTH_EXPORT'],[NOW]],[['MCT_EXPORT'],[]]]){
    const h=harness(t,{replies:[[],[]]});await connect(h);
    // The concurrent settle commits between the receiver's read and its write.
    const racing={prepare:sql=>h.DB.prepare(sql),batch:async list=>{h.DB.sqlite.prepare('UPDATE garmin_connections SET permissions_json=?').run(JSON.stringify(permissions));return h.DB.batch(list);}};
    const work=[];
    const r=await handleGarminPush(new Request('https://api.peakfade.com/garmin/push/dailies',{method:'POST',headers:{'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify(daily('2026-11-20'))}),
      {...h.env,DB:racing},{now:()=>NOW,defer:w=>work.push(w)});
    assert.equal(r.status,200);assert.equal(work.length,0);
    assert.deepEqual(h.rows('SELECT next_attempt_at FROM garmin_pending').map(r=>r.next_attempt_at),stored,permissions.join());
  }
});

test('Settings while checking: a short truthful state, never Paused, no cycle claim; Disconnect and Delete stay',()=>{
  const g={state:'checking',cycle:'checking',version:2,connected_at:NOW,last_received_at:null,last_received:[],days:0,weights:0,cycles:0,cycle_days:0,grants:2,shared_with:0};
  const html=settings(g);
  assert.match(html,/<p class="garmin-state">Checking what Garmin shares<\/p><p role="status">Garmin connected\. Peakfade is checking with Garmin what you chose to share\. Values Garmin sends meanwhile are kept and added once Garmin confirms\.<\/p>/);
  assert.match(html,/<dt>Last received<\/dt><dd>Nothing yet<\/dd>/);assert.match(html,/Not shared with any/);
  assert.match(html,/data-garmin-disconnect/);assert.match(html,/data-garmin-delete/);
  assert.doesNotMatch(html,/Paused|turned off|Not shared by Garmin|Menstrual cycle and pregnancy|Receiving/);
  assert.match(renderGarminSettings({garmin_enabled:true,settings:{timezone:'UTC'},garmin:g},{now:NOW,ui:{mode:'disconnect'}}),/Disconnect Garmin\?/);
});
