import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture,NOW } from './api-read-fixtures.mjs';
import { cursorCodec } from '../server/api-cursors.js';
import { dayBoundary } from '../server/api-days.js';
import { feedBatch } from '../server/api-feed.js';
import { SECRET } from './api-read-fixtures.mjs';

const ok=r=>{assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
function plan(f,uid,id,date,time='13:05',zone='Europe/Copenhagen',fold='earlier'){
  f.db.sqlite.prepare("INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose,fold) VALUES(?,?,'semaglutide','ozempic','interval',1,?,?,?,1,?)").run(uid,id,time,zone,date,fold);
}
test('B round 2 bootstrap and repeated quiet aggregate polls do not request snapshots or read plans',async t=>{
  const f=fixture(t),a=f.link(),b=f.link('other'),k=await f.key('coach',{people:['coach:'+a,'coach:'+b]});
  let r=ok(await f.call('/v1/changes',k.key));assert.equal(r.resync_contexts.length,2);assert.deepEqual(r.refresh_contexts,[]);
  const queries=[],prepare=f.db.prepare;f.db.prepare=q=>{queries.push(q);return prepare(q);};
  for(const offset of [0,1,5,65,120]){
    f.set(NOW+offset*60000);r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));
    assert.deepEqual(r.refresh_contexts,[]);assert.deepEqual(r.events,[]);assert.equal(r.complete,true);
  }
  assert.doesNotMatch(queries.join('\n'),/FROM (?:plans|plan_weekdays|plan_dates|occurrence_overrides)\b/);
});
test('B round 2 a due dose refreshes only its person once, and only that expired component is recalculated',async t=>{
  const f=fixture(t),a=f.link(),b=f.link('other');plan(f,'owner','due','2026-11-16');
  const k=await f.key('coach',{people:['coach:'+a,'coach:'+b]});let r=ok(await f.call('/v1/changes',k.key));
  const wanted=[],prepare=f.db.prepare;f.db.prepare=q=>{const s=prepare(q),run=s.run;s.run=async()=>{if(q.includes('json_group_array'))wanted.push(JSON.parse(s.params[1]).map(x=>x.context));return run();};return s;};
  f.set(NOW+5*60000);r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,['coach:'+a]);assert.deepEqual(wanted,[['coach:'+a]]);
  for(const offset of [5,6,65]){f.set(NOW+offset*60000);r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,[]);}
  assert.equal(wanted.length,1);
});
test('B round 2 local midnight refreshes different zones once, across both DST day lengths',async t=>{
  for(const [date,next,hours] of [['2026-03-29','2026-03-30',23],['2026-10-25','2026-10-26',25]]){
    const f=fixture(t),a=f.link(),b=f.link('other');f.db.sqlite.prepare("UPDATE settings SET timezone='America/New_York' WHERE user_id='other'").run();
    const start=dayBoundary(date,'Europe/Copenhagen'),midnight=dayBoundary(next,'Europe/Copenhagen'),ny=dayBoundary(next,'America/New_York');assert.equal((midnight-start)/3600000,hours);
    f.set(midnight-60000);const k=await f.key('coach',{people:['coach:'+a,'coach:'+b]});let r=ok(await f.call('/v1/changes',k.key));
    f.set(midnight);r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,['coach:'+a]);
    f.set(midnight+300000);r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,[]);
    f.set(ny);r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,['coach:'+b]);
    f.set(ny+300000);r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,[]);
  }
});
test('B round 2 short-horizon recurrence preserves DST gaps/folds, moved slots and skipped status',async t=>{
  const f=fixture(t),a=f.link();plan(f,'owner','fold','2026-10-25','02:30','Europe/Copenhagen','later');
  f.set(Date.parse('2026-10-24T22:00:00Z'));const k=await f.key('coach',{people:['coach:'+a]});let r=ok(await f.call('/v1/changes',k.key));
  f.set(Date.parse('2026-10-25T00:30:00Z'));r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,[]);
  f.set(Date.parse('2026-10-25T01:30:00Z'));r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,['coach:'+a]);
  f.set(Date.parse('2026-10-25T01:35:00Z'));r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,[]);
  const g=fixture(t),link=g.link();plan(g,'owner','gap','2026-03-29','02:30');plan(g,'owner','moved','2026-03-28','09:00');
  g.db.sqlite.prepare("INSERT INTO occurrence_overrides VALUES('owner','moved','2026-03-28','2026-03-29T08:05:00Z','planned',NULL)").run();
  g.db.sqlite.prepare("INSERT INTO occurrence_overrides VALUES('owner','moved','2026-03-29',NULL,'skipped',NULL)").run();
  g.set(Date.parse('2026-03-28T23:00:00Z'));const key=await g.key('coach',{people:['coach:'+link]});let s=ok(await g.call('/v1/changes',key.key));
  g.set(Date.parse('2026-03-29T07:00:00Z'));s=ok(await g.call('/v1/changes?cursor='+s.next_cursor,key.key));assert.deepEqual(s.refresh_contexts,[]);
  g.set(Date.parse('2026-03-29T08:05:00Z'));s=ok(await g.call('/v1/changes?cursor='+s.next_cursor,key.key));assert.deepEqual(s.refresh_contexts,['coach:'+link]);
  g.set(Date.parse('2026-03-29T08:10:00Z'));s=ok(await g.call('/v1/changes?cursor='+s.next_cursor,key.key));assert.deepEqual(s.refresh_contexts,[]);
});
test('B round 2 plan changes invalidate cached deadlines; epoch resync and removal stay value-free',async t=>{
  const f=fixture(t),a=f.link();plan(f,'owner','due','2026-11-16');const k=await f.key('coach',{people:['coach:'+a]});let r=ok(await f.call('/v1/changes',k.key));
  f.db.sqlite.prepare("INSERT INTO occurrence_overrides VALUES('owner','due','2026-11-16',NULL,'skipped',NULL)").run();await feedBatch(f.db,'owner',[],{kind:'plans',at:f.now()});
  r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.equal(r.events.length,1);
  f.set(NOW+5*60000);r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,[]);
  f.db.sqlite.prepare("UPDATE api_subject_state SET epoch='new-epoch' WHERE user_id='owner'").run();
  r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.equal(r.resync_contexts[0].reason,'epoch_changed');assert.deepEqual(r.refresh_contexts,[]);
  r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,[]);assert.deepEqual(r.resync_contexts,[]);
  f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0 WHERE link_id=?').run(a);
  r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.contexts_removed,['coach:'+a]);assert.deepEqual(r.refresh_contexts,[]);assert.deepEqual(r.events,[]);
});
test('B round 2 single-context refresh advances after its one-hour deadline instead of sticking',async t=>{
  const f=fixture(t),k=await f.key(),snap=ok(await f.call('/v1/subjects/self/snapshot',k.key));let cursor=snap.changes_cursor;
  f.set(NOW+3600000);let r=ok(await f.call('/v1/subjects/self/changes?cursor='+cursor,k.key));assert.equal(r.refresh_required,true);assert.equal(Date.parse(r.derived_refresh_at),NOW+7200000);
  cursor=r.next_cursor;f.set(NOW+3600001);r=ok(await f.call('/v1/subjects/self/changes?cursor='+cursor,k.key));assert.equal(r.refresh_required,false);
  f.set(NOW+7200000);r=ok(await f.call('/v1/subjects/self/changes?cursor='+r.next_cursor,k.key));assert.equal(r.refresh_required,true);
  const codec=await cursorCodec(SECRET),payload=await codec.open(r.next_cursor);assert.ok(payload.component.refresh_at>f.now());
});
test('B round 2 30 daily plans need 288 polls plus 60 refreshes in a normal day, under 400 calls',async t=>{
  const f=fixture(t),contexts=[],start=dayBoundary('2026-11-16','Europe/Copenhagen');f.set(start);
  for(let i=0;i<30;i++){
    const uid='budget-'+i;f.db.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,uid+'@example.test');f.db.sqlite.prepare("INSERT INTO settings(user_id,timezone) VALUES(?,'Europe/Copenhagen')").run(uid);
    plan(f,uid,'plan','2026-11-16','08:00');contexts.push('coach:'+f.link(uid));
  }
  const k=await f.key('coach',{people:contexts});let r=ok(await f.call('/v1/changes',k.key)),refreshes=0;const times=[];
  for(let i=1;i<=288;i++){
    f.set(start+i*300000);r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.events,[]);
    refreshes+=r.refresh_contexts.length;if(r.refresh_contexts.length)times.push({at:f.now(),count:r.refresh_contexts.length});
  }
  assert.equal(refreshes,60);assert.deepEqual(times,[{at:start+8*3600000,count:30},{at:start+24*3600000,count:30}]);assert.ok(288+refreshes+31<400);
  f.set(start+24*3600000+300000);r=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(r.refresh_contexts,[]);
});
test('B round 2 deadline batch reauthorizes and rejects a concurrent subject revision',async t=>{
  for(const mode of ['revoked','changed']){
    const f=fixture(t),a=f.link();plan(f,'owner','due','2026-11-16');const k=await f.key('coach',{people:['coach:'+a]});
    const first=ok(await f.call('/v1/changes',k.key)),batch=f.db.batch;let intercepted=false;
    f.db.batch=async statements=>{
      if(!intercepted&&statements.some(s=>s.sql.includes('json_group_array'))){
        intercepted=true;
        if(mode==='revoked')f.db.sqlite.prepare('UPDATE api_grants SET revoked_at=? WHERE id=?').run(f.now(),k.id);
        else await feedBatch({...f.db,batch},'owner',[],{kind:'plans',at:f.now()});
      }
      return batch(statements);
    };
    f.set(NOW+300000);const r=await f.call('/v1/changes?cursor='+first.next_cursor,k.key);assert.ok(intercepted);assert.equal(r.status,mode==='revoked'?401:409);assert.equal(r.body.refresh_contexts,undefined);
  }
});
test('B round 2 deadline input bounds fail explicitly instead of omitting a due plan',async t=>{
  const f=fixture(t);for(let i=0;i<129;i++)plan(f,'owner','p'+i,'2026-11-16');const k=await f.key();
  const r=await f.call('/v1/changes',k.key);assert.equal(r.status,503);assert.equal(r.body.error.code,'computation_limit');assert.equal(r.body.error.section,'refresh_plans');
});
