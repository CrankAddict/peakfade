import test from 'node:test';
import assert from 'node:assert/strict';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { createApiReader } from '../server/api-reads.js';
import { manageKeys } from '../server/api-keys.js';
import { feedBatch } from '../server/api-feed.js';
import { cursorCodec,FEED_LIFETIME,PAGE_LIFETIME } from '../server/api-cursors.js';
import { dayBoundary } from '../server/api-days.js';
import { levelAt } from '../public/lib/engine.js';
import { fixture,NOW,SECRET } from './api-read-fixtures.mjs';
test('B smoke: every read family executes against the migrated SQLite baseline',async t=>{
  const f=fixture(t),key=await f.key();
  for(const path of ['/v1/contexts','/v1/subjects/self/snapshot','/v1/subjects/self/period','/v1/changes','/v1/subjects/self/waiting-doses','/v1/subjects/self/records/weights','/v1/subjects/self/exports/json','/v1/subjects/self/exports/weights.csv']){
    const r=await f.call(path,key.key);assert.equal(r.status,200,path+': '+JSON.stringify(r.body)+' '+f.db.lastError);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.ok(r.body.usage.used>0);
  }
});
test('B app weight upsert and deletion participate atomically in single-subject changes',async t=>{
  const f=fixture(t),key=await f.key(),snapshot=await f.call('/v1/subjects/self/snapshot',key.key);
  assert.equal(snapshot.status,200,JSON.stringify(snapshot.body));
  const weight=await f.mutate('weights','POST',{date:'2026-11-16',kg:80,notes:'test'});assert.equal(weight.status,201,JSON.stringify(weight.body));
  const changes=await f.call('/v1/subjects/self/changes?cursor='+snapshot.body.changes_cursor,key.key);
  assert.equal(changes.status,200,JSON.stringify(changes.body));assert.equal(changes.body.events.length,1);assert.equal(changes.body.events[0].data.kg,80);
  assert.equal((await f.mutate('weights/'+weight.body.id,'DELETE')).status,200);
  const deleted=await f.call('/v1/subjects/self/changes?cursor='+changes.body.next_cursor,key.key);
  assert.equal(deleted.status,200,JSON.stringify(deleted.body));assert.equal(deleted.body.events[0].action,'deleted');assert.equal(deleted.body.events[0].data,null);
});
test('B coach snapshot and export omit private identity and access administration',async t=>{
  const f=fixture(t),link=f.link(),key=await f.key('coach',{people:['coach:'+link]});
  for(const suffix of ['snapshot','exports/json','exports/weights.csv']){
    const r=await f.call('/v1/subjects/coach:'+link+'/'+suffix,key.key);assert.equal(r.status,200,JSON.stringify(r.body)+' '+f.db.lastError);
    assert.doesNotMatch(JSON.stringify(r.body),/PRIVATE_NICKNAME|owner@example|key_hash|api_access|"user_id"/);
  }
});
for(let mask=0;mask<8;mask++)test(`B all read routes enforce independent R/W/D mask ${mask}`,async t=>{
  const f=fixture(t),k=await f.key('owner');
  f.db.sqlite.prepare('UPDATE api_grants SET can_read=?,can_write=?,can_delete=? WHERE id=?').run(mask&1?1:0,mask&2?1:0,mask&4?1:0,k.id);
  const snapshot=mask&1?await f.call('/v1/subjects/self/snapshot',k.key):null;
  for(const path of ['/v1/contexts','/v1/changes',...['snapshot','period','waiting-doses','changes'+(snapshot?'?cursor='+snapshot.body.changes_cursor:''),
    ...['doses','weights','side-effects','check-ins','supplies','sites','effects','medications','plans','occurrences','phase-texts','settings','reminders','metrics'].map(k=>'records/'+k),
    ...['json','jabs.csv','weights.csv','side-effects.csv','feelings.csv','supplies.csv','appetite.csv','check-ins.csv','daily-metrics.csv'].map(k=>'exports/'+k)].map(s=>'/v1/subjects/self/'+s)]){
    const r=await f.call(path,k.key),allowed=path==='/v1/contexts'?mask!==0:!!(mask&1);
    assert.equal(r.status,allowed?200:403,path+': '+JSON.stringify(r.body));assert.ok(r.body.usage.used>0);
  }
});
test('B origin isolation, closed CORS and bearer-only authentication, switch off and missing secret',async t=>{
  const f=fixture(t),k=await f.key();
  for(const path of ['/','/api/bootstrap','/login','/account-undo','/sw.js','/mcp'])assert.equal((await f.call(path,k.key)).status,404);
  assert.equal((await f.call('/v1/contexts',k.key,{method:'POST'})).status,404);
  for(const headers of [{Cookie:'session=fake'},{'X-API-Key':'fake'},{'Cf-Access-Jwt-Assertion':'fake'},{'Cf-Access-Client-Id':'fake'},{Authorization:'Bearer '+k.key+', Bearer '+k.key}])assert.equal((await f.call('/v1/contexts',k.key,{headers})).status,401);
  assert.equal((await f.call('/v1/contexts',k.key,{headers:{Origin:'https://evil.example'}})).status,403);
  assert.equal((await f.call('/v1/contexts',k.key,{headers:{Host:'app.peakfade.com'}})).status,404);
  const off=createApiReader({enabled:false});assert.equal((await off(new Request('https://api.peakfade.com/v1/contexts'),f.env)).status,404);
  f.env.API_CURSOR_SECRET=undefined;assert.equal((await f.call('/v1/subjects/self/snapshot',k.key)).status,503);
  assert.equal((await f.call('/v1/contexts',k.key)).status,200);
});
test('B own record versus another account ID; allowed coach versus access off and recreated link',async t=>{
  const f=fixture(t),k=await f.key(),link=f.link(),coach=await f.key('coach',{people:['coach:'+link]});
  f.db.sqlite.prepare("INSERT INTO weights(user_id,id,occurred_at,kg) VALUES('other','foreign','2026-11-16T10:00:00Z',77)").run();
  const w=await f.mutate('weights','POST',{date:'2026-11-16',kg:80});
  assert.equal((await f.call('/v1/subjects/self/records/weights/'+w.body.id,k.key)).status,200);
  assert.equal((await f.call('/v1/subjects/self/records/weights/foreign',k.key)).status,404);
  assert.equal((await f.call('/v1/subjects/coach:'+link+'/snapshot',coach.key)).status,200);
  f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0 WHERE link_id=?').run(link);
  assert.equal((await f.call('/v1/subjects/coach:'+link+'/snapshot',coach.key)).status,404);
  f.db.sqlite.prepare('DELETE FROM coach_links WHERE id=?').run(link);const replacement=f.link();
  assert.equal((await f.call('/v1/subjects/coach:'+replacement+'/snapshot',coach.key)).status,404);
});
test('B signed encrypted cursor rejects tampering, wrong grant, scope, expiry and epoch reset',async t=>{
  const f=fixture(t),k=await f.key(),other=await f.key(),snapshot=await f.call('/v1/subjects/self/snapshot',k.key),token=snapshot.body.changes_cursor;
  const codec=await cursorCodec(SECRET),payload=await codec.open(token);assert.equal(payload.component.context,'self');assert.ok(!token.includes('self'));
  assert.equal((await f.call('/v1/subjects/self/changes?cursor='+token,other.key)).status,400);
  assert.equal((await f.call('/v1/changes?cursor='+token,k.key)).status,400);
  assert.equal((await f.call('/v1/subjects/self/changes?cursor='+token.slice(0,-4)+'xxxx',k.key)).status,400);
  f.set(NOW+FEED_LIFETIME);assert.equal((await f.call('/v1/subjects/self/changes?cursor='+token,k.key)).status,410);
  f.set(NOW);assert.equal((await f.mutate('delete-entries','POST',{confirmation:'DELETE'})).status,200);
  assert.equal((await f.call('/v1/subjects/self/changes?cursor='+token,k.key)).status,410);
  assert.deepEqual(f.db.sqlite.prepare('SELECT action,data_json FROM api_changes').all().map(r=>({...r})),[{action:'reset',data_json:null}]);
});
test('B 30-context changes bootstrap, quiet checks and mixed updates spend one request with faster checks allowed',async t=>{
  const f=fixture(t),contexts=[];
  for(let i=0;i<30;i++){
    const uid='person'+i;f.db.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,uid+'@example.test');f.db.sqlite.prepare('INSERT INTO settings(user_id) VALUES(?)').run(uid);
    contexts.push('coach:'+f.link(uid));
  }
  const k=await f.key('coach',{people:contexts}),first=await f.call('/v1/changes',k.key);
  assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(first.body.checked_contexts,30);assert.equal(first.body.resync_contexts.length,30);assert.equal(first.body.complete,false);assert.equal(first.body.usage.used,1);
  const quiet=await f.call('/v1/changes?cursor='+first.body.next_cursor,k.key);
  assert.equal(quiet.status,200,JSON.stringify(quiet.body));assert.equal(quiet.body.checked_contexts,30);assert.equal(quiet.body.complete,true);assert.deepEqual(quiet.body.events,[]);assert.equal(quiet.body.usage.used,2);assert.equal(quiet.body.suggested_check_after_seconds,300);
  for(const uid of ['person0','person29'])await feedBatch(f.db,uid,[],{kind:'plans',at:NOW});
  const mixed=await f.call('/v1/changes?cursor='+quiet.body.next_cursor,k.key);assert.equal(mixed.status,200,JSON.stringify(mixed.body));assert.equal(mixed.body.events.length,2);assert.equal(mixed.body.usage.used,3);
});
test('B record paging is bounded, stable, complete and invalidated by app deletion',async t=>{
  const f=fixture(t),k=await f.key();
  const insert=f.db.sqlite.prepare("INSERT INTO weights(user_id,id,occurred_at,kg) VALUES('owner',?,'2026-11-16T10:00:00Z',80)");
  for(let i=0;i<2100;i++)insert.run('weight'+String(i).padStart(4,'0'));
  const first=await f.call('/v1/subjects/self/records/weights',k.key);assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(first.body.data.length,2000);assert.equal(first.body.complete,false);
  const next=await f.call('/v1/subjects/self/records/weights?cursor='+first.body.next_cursor,k.key);assert.equal(next.status,200,JSON.stringify(next.body));assert.equal(next.body.data.length,100);assert.equal(next.body.complete,true);
  assert.equal(new Set([...first.body.data,...next.body.data].map(r=>r.id)).size,2100);
  await f.mutate('weights/weight0000','DELETE');assert.equal((await f.call('/v1/subjects/self/records/weights?cursor='+first.body.next_cursor,k.key)).status,409);
});
