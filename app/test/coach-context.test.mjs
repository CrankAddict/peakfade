import test from 'node:test';
import assert from 'node:assert/strict';
import { createViewContext, LEASE_MS, CHECK_MS, HIDDEN_MAX_MS } from '../public/lib/coach-context.js';
import { createApiClient } from '../public/lib/session.js';
const A='coach:11111111-1111-4111-8111-111111111111',B='coach:22222222-2222-4222-8222-222222222222';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const metadata=(id=A,extra={})=>({id,shared_name:id===A?'Alex':'Sam',coach_rename:null,picker_code:id===A?'K4P8':'R9M3',role:'watch',link_version:1,subject_revision:0,checked_at:1,...extra});
function harness(){
  let time=0,n=0,view=null,draft=null,covered=false,confirm=true;const tasks=new Map(),requests=[],commits=[];
  const api=(path,method,body,options)=>{const d=deferred();requests.push({...d,path,method,body,options});return d.promise;};
  let v;
  const load=async()=>{const g=v.generation,started=time;try{const next=await v.request('bootstrap');if(v.current(g)&&v.accept(next,started)){view=next;commits.push(next);}}catch(error){if(v.current(g))v.unavailable(error);}};
  v=createViewContext({api,clear:()=>{view=null;draft=null;covered=false;},cover:()=>{covered=true;},uncover:()=>{covered=false;},load,clock:()=>time,
    timer:(fn,delay)=>{tasks.set(++n,{fn,at:time+delay});return n;},cancel:id=>tasks.delete(id),hasDraft:()=>!!draft,confirmDiscard:()=>confirm});
  const tick=async ms=>{time+=ms;for(const [id,task] of [...tasks])if(task.at<=time&&tasks.has(id)){tasks.delete(id);task.fn();}await Promise.resolve();};
  return {v,requests,commits,tick,tasks,get view(){return view;},get covered(){return covered;},get draft(){return draft;},set draft(value){draft=value;},set confirm(value){confirm=value;},get time(){return time;},set time(value){time=value;}};
}
async function ready(h,id=A,extra={}){const p=h.v.select(id);h.requests.at(-1).resolve({view_context:metadata(id,extra),notes:'Subject '+id});await p;}
test('hidden cover expires at 15 minutes, does not extend on repeated hidden events, and rejects a late resume with suspended timers',async()=>{
  assert.equal(HIDDEN_MAX_MS,15*60000);
  const h=harness();await ready(h);h.draft='retained';h.v.hidden(true);
  await h.tick(HIDDEN_MAX_MS-1);assert.equal(h.draft,'retained');h.v.hidden(true);
  await h.tick(1);assert.equal(h.draft,null);assert.equal(h.view,null);assert.equal(h.v.state,'connect');
  for(const at of [HIDDEN_MAX_MS,HIDDEN_MAX_MS+1]){
    const paused=harness();await ready(paused);paused.draft='discard';paused.v.hidden(true);paused.time=at;
    paused.v.hidden(false);assert.equal(paused.view,null);assert.equal(paused.draft,null);assert.equal(paused.requests.length,1);
  }
  const near=harness();await ready(near);near.draft='near';near.v.hidden(true);near.time=HIDDEN_MAX_MS-1;near.v.hidden(false);
  near.requests.at(-1).resolve({view_context:metadata()});await Promise.resolve();await Promise.resolve();
  assert.equal(near.draft,'near');assert.equal(near.v.state,'ready');
  const crossing=harness();await ready(crossing);crossing.draft='discard';crossing.v.hidden(true);crossing.time=HIDDEN_MAX_MS-1;crossing.v.hidden(false);
  crossing.time=HIDDEN_MAX_MS;crossing.requests.at(-1).resolve({view_context:metadata()});await Promise.resolve();await Promise.resolve();
  assert.equal(crossing.draft,null);assert.equal(crossing.view,null);
});
test('a non-check followed read already in flight retains its fail-closed 30-second timeout under cover',async()=>{
  const h=harness();await ready(h);h.draft='discard';
  const read=h.v.request('check-ins'),pending=h.requests.at(-1),outcome=assert.rejects(read,e=>e.stale);
  h.v.hidden(true);await h.tick(LEASE_MS-1);assert.equal(h.draft,'discard');
  await h.tick(1);assert.equal(h.draft,null);assert.equal(h.view,null);assert.equal(pending.options.signal.aborted,true);
  pending.resolve({view_context:metadata(),check_ins:[]});await outcome;assert.equal(h.view,null);
});
test('owner due actions carry the source restriction through the normal request client',async()=>{
  const h=harness(),p=h.v.request('occurrences/p:2030-03-13','PUT',{action:'skip'},{source:'due-card'});
  assert.equal(h.requests[0].options.context,'self');assert.equal(h.requests[0].options.writeHeaders['X-Peakfade-Source'],'due-card');
  h.requests[0].resolve({saved:true});await p;
});
test('planning writes capture context, link/revision and a unique receipt; switching and a second save stay blocked until completion',async()=>{
  const h=harness();await ready(h,A,{role:'planning'});h.draft={dose:'typed'};
  const p=h.v.request('plans','POST',{dose:1}),request=h.requests.at(-1);
  assert.equal(request.options.context,A);assert.equal(request.options.writeHeaders['X-Peakfade-Link-Version'],'1');assert.equal(request.options.writeHeaders['X-Peakfade-Revision'],'0');
  assert.match(request.options.writeHeaders['X-Peakfade-Request'],/^[0-9a-f-]{36}$/);assert.equal(await h.v.select(B),false);
  await assert.rejects(h.v.request('plans','POST',{}),e=>e.code==='COACH_ACTION_DENIED');
  request.resolve({id:'new',view_context:metadata(A,{role:'planning',subject_revision:1})});await p;
  assert.equal(h.v.busy,false);assert.equal(h.v.metadata.subject_revision,1);
});
test('planning drafts follow the accepted hidden cover rule and a downgrade discards without sending',async()=>{
  const h=harness();await ready(h,A,{role:'planning'});const draft={dose:'unsaved'};h.draft=draft;
  h.v.hidden(true);await h.tick(600000);assert.equal(h.draft,draft);
  await assert.rejects(h.v.request('plans','POST',{}),e=>e.code==='COACH_ACTION_DENIED');assert.equal(h.requests.length,1);
  h.v.hidden(false);h.requests.at(-1).resolve({view_context:metadata(A,{role:'planning'})});await Promise.resolve();await Promise.resolve();assert.equal(h.draft,draft);
  h.v.hidden(true);h.v.hidden(false);h.requests.at(-1).resolve({view_context:metadata(A,{role:'watch',link_version:2})});await Promise.resolve();await Promise.resolve();assert.equal(h.draft,null);assert.equal(h.view,null);
  assert.ok(h.requests.every(r=>r.method==='GET'));
});
for(const committed of [true,false])test(`unknown planning response resolves by its receipt only; committed=${committed}`,async()=>{
  const h=harness();await ready(h,A,{role:'planning'});h.draft='unsaved';const p=h.v.request('sites','POST',{name:'Site'}),write=h.requests.at(-1);
  const outcome=committed?p:assert.rejects(p,e=>e.stale);
  write.reject(new TypeError('Lost response'));await Promise.resolve();await Promise.resolve();
  const read=h.requests.at(-1),requestId=write.options.writeHeaders['X-Peakfade-Request'];assert.equal(read.path,'coach-changes?request_id='+requestId);assert.equal(read.method,'GET');
  read.resolve({events:committed?[{entity_id:'site',request_id:requestId}]:[],view_context:metadata(A,{role:'planning',subject_revision:1})});
  const result=await outcome;if(committed)assert.equal(result.id,'site');else{assert.equal(h.view,null);assert.equal(h.draft,null);assert.equal(h.v.state,'unknown');}
  assert.equal(h.requests.filter(r=>r.method==='POST').length,1);
});
test('an old periodic check cannot overwrite a successful planning save, and an offline late write cannot restore a discarded draft',async()=>{
  const h=harness();await ready(h,A,{role:'planning'});await h.tick(CHECK_MS);const old=h.requests.at(-1);
  const p=h.v.request('sites','POST',{name:'Site'}),write=h.requests.at(-1);write.resolve({view_context:metadata(A,{role:'planning',subject_revision:1})});await p;
  old.resolve({view_context:metadata(A,{role:'planning'})});await Promise.resolve();await Promise.resolve();assert.equal(h.v.metadata.subject_revision,1);
  const next=h.v.request('sites','POST',{name:'Other'}),pending=h.requests.at(-1);h.draft='discard';h.v.suspend();pending.resolve({view_context:metadata(A,{role:'planning',subject_revision:2})});await assert.rejects(next,e=>e.stale);assert.equal(h.view,null);assert.equal(h.draft,null);
});
test('rapid A to B to self clears before selection and ignores late success and error from both old subjects',async()=>{
  const h=harness(),a=h.v.select(A),ar=h.requests.at(-1),b=h.v.select(B),br=h.requests.at(-1),self=h.v.select('self');
  assert.equal(h.view,null);assert.equal(h.v.state,'loading');assert.equal(ar.options.signal.aborted,true);assert.equal(br.options.signal.aborted,true);
  h.requests.at(-1).resolve({own:'Only self'});await self;
  ar.resolve({view_context:metadata(A),notes:'Late Alex'});br.reject(new Error('Late Sam'));await Promise.all([a,b]);
  assert.deepEqual(h.view,{own:'Only self'});assert.equal(h.commits.length,1);assert.equal(h.v.selected,'self');
});
test('cancelled discard retains old subject, banner and draft; confirmed switch drops the entire old view',async()=>{
  const h=harness();await ready(h);h.draft='Unsaved in-memory edit';h.confirm=false;
  assert.equal(await h.v.select(B),false);assert.equal(h.v.selected,A);assert.equal(h.draft,'Unsaved in-memory edit');assert.equal(h.requests.length,1);
  h.confirm=true;const next=h.v.select(B);await Promise.resolve();assert.equal(h.view,null);assert.equal(h.draft,null);h.requests.at(-1).resolve({view_context:metadata(B)});await next;assert.equal(h.view.view_context.id,B);
});
test('a self write blocks switching until its known or unknown result, and coaches cannot submit a write',async()=>{
  const h=harness(),saving=h.v.request('plans','POST',{draft:true});assert.equal(h.v.busy,true);assert.equal(await h.v.select(A),false);
  h.requests[0].reject(new Error('Unknown result'));await assert.rejects(saving);assert.equal(h.v.busy,false);
  await ready(h);const count=h.requests.length;await assert.rejects(h.v.request('plans','POST',{}),e=>e.code==='COACH_ACTION_DENIED');assert.equal(h.requests.length,count);
});
for(const minutes of [2,10])test(`hidden ${minutes} minutes keeps the same in-memory edit until an unchanged fresh check uncovers it`,async()=>{
  const h=harness();await ready(h);h.draft='half done';h.v.hidden(true);assert.equal(h.covered,true);assert.equal(h.v.interactive,false);assert.equal(h.draft,'half done');
  const retained=h.view;await h.tick(minutes*60000);assert.equal(h.view,retained);assert.equal(h.draft,'half done');assert.equal(h.requests.length,1);
  h.v.hidden(false);assert.equal(h.covered,true);assert.equal(h.requests.at(-1).path,'coach-context');
  h.requests.at(-1).resolve({view_context:metadata()});await Promise.resolve();await Promise.resolve();assert.equal(h.covered,false);assert.equal(h.draft,'half done');assert.equal(h.v.state,'ready');
  assert.equal(h.view,retained);assert.equal(h.v.interactive,true);
});
test('hidden lease timers, including already queued callbacks and old check timeouts, cannot clear the covered edit',async()=>{
  const h=harness();await ready(h);h.draft='retained';const queued=[...h.tasks.values()].map(t=>t.fn);
  await h.tick(CHECK_MS);const old=h.requests.at(-1);h.v.hidden(true);const retained=h.view;
  await h.tick(10*60000);for(const fn of queued)fn();await h.v.recheck(true);
  assert.equal(h.view,retained);assert.equal(h.draft,'retained');assert.equal(h.covered,true);assert.equal(h.requests.length,2);assert.equal(old.options.signal.aborted,true);
  h.v.hidden(false);const fresh=h.requests.at(-1);old.resolve({view_context:metadata()});await Promise.resolve();await Promise.resolve();assert.equal(h.covered,true);
  fresh.resolve({view_context:metadata()});await Promise.resolve();await Promise.resolve();assert.equal(h.covered,false);assert.equal(h.draft,'retained');
});
for(const elapsed of [LEASE_MS,LEASE_MS+1000])test(`return check taking ${elapsed} ms clears even if its timeout callback has not run`,async()=>{
  const h=harness();await ready(h);h.draft='discard';h.v.hidden(true);await h.tick(10*60000);h.v.hidden(false);
  h.time+=elapsed;h.requests.at(-1).resolve({view_context:metadata()});await Promise.resolve();await Promise.resolve();
  assert.equal(h.view,null);assert.equal(h.draft,null);assert.equal(h.v.state,'connect');
});
test('return request times out at 30 seconds and a passed return lease runs from its own request start',async()=>{
  const h=harness();await ready(h);h.v.hidden(true);await h.tick(10*60000);h.v.hidden(false);const slow=h.requests.at(-1);
  await h.tick(LEASE_MS);assert.equal(h.view,null);assert.equal(slow.options.signal.aborted,true);
  slow.resolve({view_context:metadata()});await Promise.resolve();await Promise.resolve();assert.equal(h.view,null);
  await ready(h);h.v.hidden(true);await h.tick(2*60000);h.v.hidden(false);await h.tick(10000);
  h.requests.at(-1).resolve({view_context:metadata()});await Promise.resolve();await Promise.resolve();assert.equal(h.v.state,'ready');
  await h.tick(19999);assert.notEqual(h.view,null);await h.tick(1);assert.equal(h.view,null);
});
for(const [name,change] of [['context ID',{id:B}],['link version',{link_version:2}],['subject revision',{subject_revision:1}],['role',{role:'planning'}],['identity',{shared_name:'Changed'}],['rename',{coach_rename:'Changed'}],['code',{picker_code:'R9M3'}]])test(`hidden ${name} change clears draft and view instead of uncovering`,async()=>{
  const h=harness();await ready(h);h.draft='must go';h.v.hidden(true);h.v.hidden(false);h.requests.at(-1).resolve({view_context:metadata(A,change)});await Promise.resolve();await Promise.resolve();assert.equal(h.view,null);assert.equal(h.draft,null);assert.equal(h.v.state,change.id?'unavailable':'connect');
});
test('revocation while hidden becomes unavailable without signing the actor out',async()=>{
  const h=harness();await ready(h);h.draft='revoked edit';h.v.hidden(true);await h.tick(10*60000);assert.equal(h.draft,'revoked edit');h.v.hidden(false);h.requests.at(-1).reject(Object.assign(new Error('revoked'),{code:'COACH_CONTEXT_UNAVAILABLE'}));await Promise.resolve();await Promise.resolve();assert.equal(h.v.state,'unavailable');assert.equal(h.view,null);assert.equal(h.draft,null);
  const p=h.v.select('self');h.requests.at(-1).resolve({own:true});await p;assert.deepEqual(h.view,{own:true});
});
test('15-second check uses request-start monotonic time; slow responses cannot extend the 30-second lease',async()=>{
  const h=harness();await ready(h);await h.tick(CHECK_MS);assert.equal(h.requests.at(-1).path,'coach-context');
  await h.tick(LEASE_MS-CHECK_MS);assert.equal(h.view,null);assert.equal(h.v.state,'connect');h.requests.at(-1).resolve({view_context:metadata()});await Promise.resolve();await Promise.resolve();assert.equal(h.view,null);
});
test('bootstrap timeout, expired load, offline, pagehide, bfcache and same-device hints clear followed memory',async()=>{
  const h=harness(),p=h.v.select(A);await h.tick(LEASE_MS);assert.equal(h.v.state,'connect');h.requests[0].resolve({view_context:metadata()});await p;assert.equal(h.view,null);
  for(const action of ['suspend','invalidate']){await ready(h);h.draft='private';h.v[action]();assert.equal(h.view,null);assert.equal(h.draft,null);}
  const slow=h.v.select(A);h.time+=LEASE_MS;h.requests.at(-1).resolve({view_context:metadata()});await slow;assert.equal(h.view,null);
});
test('focus checks before interaction and hidden return never reuses a pre-hide pending check',async()=>{
  const h=harness();await ready(h);await h.tick(CHECK_MS);const prior=h.requests.at(-1);h.v.hidden(true);h.v.hidden(false);const fresh=h.requests.at(-1);assert.notEqual(fresh,prior);
  prior.resolve({view_context:metadata()});await Promise.resolve();await Promise.resolve();assert.equal(h.covered,true);
  fresh.resolve({view_context:metadata()});await Promise.resolve();await Promise.resolve();assert.equal(h.covered,false);
  const focus=h.v.recheck(true);assert.equal(h.covered,true);h.requests.at(-1).reject(new Error('Failed'));await focus;assert.equal(h.view,null);
});
test('self hide and suspend keep its in-memory view and draft; cold start is always self',async()=>{
  const h=harness(),p=h.v.select('self');h.requests[0].resolve({own:true});await p;h.draft='own offline draft';h.v.hidden(true);h.v.suspend();h.v.hidden(false);assert.deepEqual(h.view,{own:true});assert.equal(h.draft,'own offline draft');assert.equal(h.requests.length,1);assert.equal(harness().v.selected,'self');
});
test('a fresh focus check supersedes a pending check, whose late failure cannot clear the passed view',async()=>{
  const h=harness();await ready(h);await h.tick(CHECK_MS);const prior=h.requests.at(-1);
  const focused=h.v.recheck(true),fresh=h.requests.at(-1);assert.notEqual(fresh,prior);assert.equal(h.covered,true);
  fresh.resolve({view_context:metadata()});await focused;assert.equal(h.covered,false);
  prior.reject(Object.assign(new Error('Old check failed'),{code:'COACH_CONTEXT_UNAVAILABLE'}));await Promise.resolve();await Promise.resolve();assert.equal(h.v.state,'ready');assert.notEqual(h.view,null);
});
test('an unavailable monotonic clock fails closed for followed data and leaves self usable',async()=>{
  const h=harness();h.time=NaN;await ready(h);assert.equal(h.view,null);assert.equal(h.v.state,'connect');
  const self=h.v.select('self');h.requests.at(-1).resolve({own:true});await self;assert.deepEqual(h.view,{own:true});
});
test('domain 403/404 do not sign out; stale success, 401, network errors and JSON completion cannot affect a newer generation',async()=>{
  for(const [status,code] of [[403,'COACH_ACTION_DENIED'],[404,'COACH_CONTEXT_UNAVAILABLE']]){
    const client=createApiClient({fetch:async()=>Response.json({error:'Domain error',code},{status})});await assert.rejects(client.api('x'),e=>e.code===code);assert.equal(client.status,'ready');
  }
  for(const result of ['network','401','success']){
    let current=true;const d=deferred(),client=createApiClient({fetch:()=>d.promise}),p=client.api('bootstrap','GET',undefined,{context:A,isCurrent:()=>current});current=false;
    if(result==='network')d.reject(new TypeError('Network'));else d.resolve(Response.json({late:true},{status:result==='401'?401:200}));
    await assert.rejects(p,e=>e.stale);assert.equal(client.status,'ready');
  }
  for(const outcome of ['success','error']){
    let current=true;const d=deferred(),client=createApiClient({fetch:async()=>({ok:true,status:200,headers:new Headers({'Content-Type':'application/json'}),json:()=>d.promise})});
    const p=client.api('bootstrap','GET',undefined,{context:A,isCurrent:()=>current});await Promise.resolve();current=false;
    if(outcome==='error')d.reject(new TypeError('Late JSON stream failure'));else d.resolve({late:true});
    await assert.rejects(p,e=>e.stale);assert.equal(client.status,'ready');
  }
});
