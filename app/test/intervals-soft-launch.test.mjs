import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { RETENTION_CRON } from '../server/inactive-accounts.js';
import { intervalsTesters, intervalsTester, INTERVALS_LIMITS } from '../server/intervals/core.js';
import { renderIntervalsSettings } from '../public/lib/intervals-ui.js';
import { intervalsStatus } from '../scripts/intervals-fixtures.mjs';

// Soft launch: Intervals.icu is "Coming soon" for every account outside INTERVALS_TESTERS.
// Offline only: a fake Intervals.icu answers every call. Obviously fake values.
const NOW=Date.parse('2026-11-22T12:00:00Z'),TODAY='2026-11-22',HOUR=3600000;
const SECRETS=Object.freeze({API_CURSOR_SECRET:'test-only-cursor-secret-000000000000000000000',INTERVALS_CLIENT_ID:'test-intervals-client',INTERVALS_CLIENT_SECRET:'test-intervals-secret',
  INTERVALS_TOKEN_KEY:btoa('peakfade-intervals-test-key-32b!'),INTERVALS_TOKEN_KEY_ID:'itest-1',INTERVALS_WEBHOOK_SECRET:'test-only-webhook-secret-0000'});
const SOON='Intervals.icu is coming soon.';

// testers: the INTERVALS_TESTERS value, or undefined for a missing binding. h.env can change between calls.
function harness(t,testers,{secrets=SECRETS,tables=true}={}){
  const DB=database({intervals:tables});t.after(()=>DB.close());
  let clock=NOW;const calls=[],deferred=[],ctx={waitUntil(p){deferred.push(p);}};
  const env={DB,...secrets,...(testers===undefined?{}:{INTERVALS_TESTERS:testers})};
  const fetcher=async url=>{
    const path=new URL(String(url)).pathname;calls.push(path);
    if(path==='/api/oauth/token')return Response.json({token_type:'Bearer',access_token:'test-access-1',scope:'WELLNESS:READ',athlete:{id:'i4242'}});
    if(path==='/api/v1/athlete/0/wellness')return Response.json([{id:TODAY,updated:'2026-11-22T06:00:00Z',weight:80.1,restingHR:51}]);
    if(path==='/api/v1/disconnect-app')return new Response(null,{status:200});
    return new Response('unexpected',{status:500});
  };
  const app=createApp({authenticate:async request=>({email:request.headers.get('X-Test-Email')??'a@example.test',verified:true}),now:()=>clock,intervalsFetch:fetcher,garminEnabled:false});
  const h={DB,env,calls,deferred,set:value=>{clock=value;},
    rows:(sql,...args)=>DB.sqlite.prepare(sql).all(...args).map(r=>({...r})),
    uid:(email='a@example.test')=>DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(email)?.user_id,
    reads:()=>calls.filter(p=>p==='/api/v1/athlete/0/wellness').length,
    async drain(){while(deferred.length)await deferred.shift();},
    async call(path,method='GET',body,email){
      const r=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(email?{'X-Test-Email':email}:{})},...(body?{body:JSON.stringify(body)}:{})}),env,ctx);
      return {status:r.status,data:await r.json().catch(()=>null)};},
    async callback(query,email){const r=await app.fetch(new Request('https://peakfade.test/intervals/callback?'+query,{headers:email?{'X-Test-Email':email}:{}}),env,ctx);return {status:r.status,location:r.headers.get('Location')};},
    async webhook(events){const r=await app.fetch(new Request('https://api.peakfade.com/intervals/webhook',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:SECRETS.INTERVALS_WEBHOOK_SECRET,events})}),env,ctx);return r.status;},
    scheduled:()=>app.scheduled({cron:RETENTION_CRON},env,{}),
  };
  return h;
}
async function signIn(h,email){const boot=await h.call('bootstrap','GET',undefined,email);assert.equal(boot.status,200);return boot.data;}
const status=async(h,email)=>(await h.call('intervals','GET',undefined,email)).data;
const requests=h=>h.rows('SELECT * FROM intervals_oauth_requests');
const connectBody={consent:true};

test('INTERVALS_TESTERS: comma-separated user IDs or "*"; missing, empty or invalid means nobody',()=>{
  const id='9a3c6f0e-1b2d-4c5e-8f70-112233445566',other='0f1e2d3c-4b5a-4968-8778-665544332211';
  assert.deepEqual(intervalsTesters('*'),{all:true,ids:[]});assert.deepEqual(intervalsTesters(' * '),{all:true,ids:[]});
  assert.deepEqual(intervalsTesters(id),{all:false,ids:[id]});
  assert.deepEqual(intervalsTesters(` ${id} , ${other} `),{all:false,ids:[id,other]});
  for(const value of [undefined,null,42,'','   ',',',`${id},`,`${id},,${other}`,`*,${id}`,'**','a b','owner@example.test',`"${id}"`,'x'.repeat(65),`${id};${other}`])
    assert.deepEqual(intervalsTesters(value),{all:false,ids:[]},JSON.stringify(value));
  assert.equal(intervalsTester({INTERVALS_TESTERS:`${other}, ${id}`},id),true);
  assert.equal(intervalsTester({INTERVALS_TESTERS:other},id),false);
  assert.equal(intervalsTester({INTERVALS_TESTERS:'*'},id),true);
  // Exact IDs only: no prefix, case or partial match, and a list never matches a missing user.
  for(const uid of [id.toUpperCase(),id.slice(0,8),id+'0',undefined,null,''])assert.equal(intervalsTester({INTERVALS_TESTERS:id},uid),false,String(uid));
  for(const env of [{},{INTERVALS_TESTERS:''},{INTERVALS_TESTERS:`${id},`}])assert.equal(intervalsTester(env,id),false);
});

test('everyone outside the list sees coming soon: no Connect, a refused start with no OAuth request, and a callback that exchanges nothing',async t=>{
  for(const testers of [undefined,'','  ','not a valid id!',`*,someone`,'another-user-id']){
    const h=harness(t,testers);const boot=await signIn(h);
    assert.equal(boot.intervals_enabled,true);assert.equal(boot.intervals.coming_soon,true,String(testers));assert.equal(boot.intervals.state,'none');
    assert.equal((await status(h)).coming_soon,true);
    for(const body of [connectBody,{},{consent:false}]){
      const r=await h.call('intervals/connect','POST',body);
      assert.deepEqual([r.status,r.data.error],[403,SOON],JSON.stringify(body));
    }
    assert.equal(requests(h).length,0,'no OAuth request row');assert.equal(h.calls.length,0,'nothing sent to Intervals.icu');
    // A callback for this account (even with a code and a state) never reaches the token exchange.
    assert.equal((await h.callback('code=test-code&state=test-state')).location,'/#settings/intervals-error');
    assert.equal(h.calls.length,0);assert.equal(h.rows('SELECT * FROM intervals_connections').length,0);
  }
});

test('the callback refuses a non-tester even with a valid request from when it was listed: no code exchange, the request is used up',async t=>{
  for(const later of [undefined,'','another-user-id','*,x']){
    const h=harness(t,'placeholder-id');await signIn(h);h.env.INTERVALS_TESTERS=h.uid();
    const r=await h.call('intervals/connect','POST',connectBody);assert.equal(r.status,200);assert.equal(requests(h).length,1);
    const state=new URL(r.data.authorize_url).searchParams.get('state');
    if(later===undefined)delete h.env.INTERVALS_TESTERS;else h.env.INTERVALS_TESTERS=later;
    assert.equal((await h.callback(`code=test-code&state=${state}`)).location,'/#settings/intervals-error',String(later));
    assert.equal(h.calls.length,0,'no token exchange');assert.equal(requests(h).length,0,'the request is used up');
    assert.equal(h.rows('SELECT * FROM intervals_connections').length,0);assert.equal(h.rows('SELECT * FROM intervals_tokens').length,0);
  }
});

test('testers (a listed user ID, or "*") keep today\'s flow: status, Connect and callback unchanged',async t=>{
  for(const listed of [true,false]){
    const h=harness(t,'placeholder-id');await signIn(h);await signIn(h,'b@example.test');
    h.env.INTERVALS_TESTERS=listed?`another-user-id, ${h.uid()}`:'*';
    assert.equal((await signIn(h)).intervals.coming_soon,false);assert.equal((await status(h)).coming_soon,false);
    if(listed)assert.equal((await status(h,'b@example.test')).coming_soon,true,'someone else on the same app is not a tester');
    const r=await h.call('intervals/connect','POST',connectBody);assert.equal(r.status,200,JSON.stringify(r.data));
    assert.equal(new URL(r.data.authorize_url).origin,'https://intervals.icu');assert.equal(requests(h).length,1);
    const state=new URL(r.data.authorize_url).searchParams.get('state');
    assert.equal((await h.callback(`code=test-code&state=${state}`)).location,'/#settings/intervals');await h.drain();
    assert.equal((await status(h)).state,'active');assert.equal(h.reads(),1,'the 90-day import ran');
  }
});

test('coming soon takes precedence over "not available yet", also before migration 0031',async t=>{
  const {INTERVALS_CLIENT_SECRET:_,...missing}=SECRETS;
  // Not a tester, and a secret missing: coming soon, and Connect says so (not 503).
  const h=harness(t,'another-user-id',{secrets:missing});const boot=await signIn(h);
  assert.deepEqual([boot.intervals.coming_soon,boot.intervals.configured],[true,false]);
  assert.deepEqual([(await h.call('intervals/connect','POST',connectBody)).status],[403]);
  // A tester with a secret missing: unchanged, not available yet (503).
  h.env.INTERVALS_TESTERS='*';const tester=await signIn(h);
  assert.deepEqual([tester.intervals.coming_soon,tester.intervals.configured],[false,false]);
  assert.equal((await h.call('intervals/connect','POST',connectBody)).status,503);
  // Before 0031 (deploy-order mistake): the same precedence.
  const before=harness(t,undefined,{tables:false});const early=await signIn(before);
  assert.deepEqual([early.intervals.coming_soon,early.intervals.configured,early.intervals.state],[true,false,'none']);
  assert.equal((await before.call('intervals/connect','POST',connectBody)).status,403);
});

test('an account removed from the list keeps its connection: imports, webhook, daily check, disconnect and delete work; only a new connect is refused',async t=>{
  const h=harness(t,'placeholder-id');await signIn(h);h.env.INTERVALS_TESTERS=h.uid();
  const r=await h.call('intervals/connect','POST',connectBody);const state=new URL(r.data.authorize_url).searchParams.get('state');
  await h.callback(`code=test-code&state=${state}`);await h.drain();assert.equal(h.reads(),1);
  // Daniel removes the account from INTERVALS_TESTERS (or a deploy drops the binding).
  delete h.env.INTERVALS_TESTERS;
  const s=await status(h);assert.deepEqual([s.coming_soon,s.state],[true,'active']);
  h.set(NOW+30*60000);assert.equal(await h.webhook([{athlete_id:'i4242',type:'WELLNESS_UPDATED'}]),200);await h.drain();
  assert.equal(h.reads(),2,'the webhook pull still runs');
  h.set(NOW+INTERVALS_LIMITS.syncIntervalMs);await h.scheduled();assert.equal(h.reads(),3,'the daily check still runs');
  assert.equal((await h.call('intervals/delete-data','POST',{confirmation:'DELETE'})).status,200);
  const version=(await status(h)).version,gone=await h.call('intervals/disconnect','POST',{version});
  assert.equal(gone.status,200);assert.deepEqual([gone.data.state,gone.data.coming_soon],['disconnected',true]);
  assert.ok(h.calls.includes('/api/v1/disconnect-app'),'access ended at Intervals.icu');
  assert.deepEqual([(await h.call('intervals/connect','POST',connectBody)).status],[403],'connecting again needs the list');
});

// The card. section(state, status extras, ui).
const settings={timezone:'Europe/Copenhagen',time_format:'24'},now=Date.parse('2026-11-19T20:00:00Z');
const section=(state,extra={},ui={})=>renderIntervalsSettings({intervals_enabled:true,intervals_note:'May include data from Garmin devices',settings,intervals:intervalsStatus(state,extra)},{now,ui});
const CARD='<section class="panel garmin-settings intervals-settings" id="intervals" aria-labelledby="intervals-title"><h2 id="intervals-title">Intervals.icu <span class="pill">Coming soon</span></h2><p>Import weight, resting HR, HRV and sleep from Intervals.icu.</p></section>';

test('card: everyone else sees the name, a Coming soon tag and one line, with no Connect button or consent box; testers see today\'s card',()=>{
  const none={connected_at:null,imported_at:null,last_sync_at:null,days:0,weights:0,version:0};
  for(const configured of [true,false,undefined])for(const ui of [{},{consent:true},{mode:'connecting',consent:true},{connectError:'x'}])
    assert.equal(section('none',{...none,configured,coming_soon:true},ui),CARD,JSON.stringify({configured,ui}));
  assert.doesNotMatch(CARD,/<button|consent|<form|not available yet/);
  // Testers: byte-identical to the card without the flag (connect screen, or "not available yet" without the secrets).
  for(const configured of [true,false,undefined])for(const ui of [{},{consent:true},{mode:'connecting',consent:true}])
    assert.equal(section('none',{...none,configured,coming_soon:false},ui),section('none',{...none,configured},ui));
  assert.match(section('none',{...none,configured:true,coming_soon:false}),/Connect Intervals.icu<\/button>/);
  assert.match(section('none',{...none,configured:false,coming_soon:false}),/Intervals.icu is not available yet\./);
  // A connection made earlier keeps its card (no Connect again); kept values stay deletable.
  for(const state of ['active','importing'])assert.equal(section(state,{coming_soon:true}),section(state,{coming_soon:false}));
  const again=section('needs_reconnect',{coming_soon:true});
  assert.doesNotMatch(again,/data-intervals-again|Connect again to continue/);assert.match(again,/data-intervals-disconnect/);assert.match(again,/data-intervals-delete/);
  assert.equal(section('needs_reconnect',{coming_soon:false}),section('needs_reconnect',{}));
  const gone=section('disconnected',{coming_soon:true,disconnected_at:now-HOUR,disconnected_by:'user'});
  assert.ok(gone.startsWith(CARD.slice(0,CARD.indexOf('</section>'))),'Coming soon tag and line first');
  assert.match(gone,/data-intervals-delete/);assert.doesNotMatch(gone,/intervals_consent|Connect Intervals.icu<\/button>|tick the box/);
  assert.equal(section('disconnected',{coming_soon:false}),section('disconnected',{}));
});

test('preview: intervals-card.html shows the card for a tester and everyone else at 360 px, at 100% and 130% text',()=>{
  const path=new URL('../../preview/intervals-card.html',import.meta.url);assert.ok(existsSync(path));
  const html=readFileSync(path,'utf8'),frames=html.split('<div class="preview-frame"').slice(1);
  assert.equal(frames.length,4);
  assert.deepEqual(frames.map(f=>/--preview-width:([\d.]+)px/.exec(f)[1]),['360','360','276.92','276.92']);
  assert.deepEqual(frames.map(f=>/zoom:1\.3/.test(f)),[false,false,true,true]);
  assert.deepEqual(frames.map(f=>f.includes('<span class="pill">Coming soon</span>')),[false,true,false,true]);
  assert.deepEqual(frames.map(f=>/Connect Intervals.icu<\/button>/.test(f)),[true,false,true,false]);
  for(const f of frames)assert.match(f,/<h2 id="garmin-title-f\d">Garmin<\/h2>/,'next to the Garmin card');
  assert.equal([...html.matchAll(/<h1(?:\s[^>]*)?>/g)].length,1);assert.doesNotMatch(html,/<script|<form|href="[#/]/);
});
