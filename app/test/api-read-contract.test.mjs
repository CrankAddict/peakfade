import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture,NOW,SECRET } from './api-read-fixtures.mjs';
import { feedBatch,cleanupFeed,FEED_CLEANUP_ROWS } from '../server/api-feed.js';
import { cursorCodec,FEED_LIFETIME,PAGE_LIFETIME } from '../server/api-cursors.js';
import { dayBoundary } from '../server/api-days.js';
import { levelAt } from '../public/lib/engine.js';
import { exportData } from '../server/export.js';
import { createApp } from '../server/worker.js';
import { graphData } from '../public/lib/planner-ui.js';
import { phaseAt } from '../public/lib/phases.js';
import { UPCOMING_DAYS } from '../public/lib/planner.js';

const subject='/v1/subjects/self/';
const ok=r=>{assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
async function event(f,uid='owner',id='event',visibility='shared'){
  await feedBatch(f.db,uid,[],{kind:'plans',id,at:f.now(),visibility});
}
test('B fixed ceiling drains a busy context without skipping another person or consuming new events',async t=>{
  const f=fixture(t),a=f.link(),b=f.link('other'),k=await f.key('coach',{people:['coach:'+a,'coach:'+b]});
  const first=ok(await f.call('/v1/changes',k.key));
  for(let i=0;i<230;i++)await event(f,'owner','busy-'+i);
  await event(f,'other','quiet');
  const page=ok(await f.call('/v1/changes?cursor='+first.next_cursor,k.key));assert.equal(page.events.length,200);assert.equal(page.has_more,true);assert.equal(page.complete,false);
  await event(f,'owner','above-ceiling');
  const tail=ok(await f.call('/v1/changes?cursor='+page.next_cursor,k.key));assert.equal(tail.events.length,31);assert.equal(tail.complete,true);
  assert.ok(tail.events.some(e=>e.entity.id==='quiet'));assert.ok(!tail.events.some(e=>e.entity.id==='above-ceiling'));
  assert.equal(new Set([...page.events,...tail.events].map(e=>e.event_id)).size,231);
  const poll=ok(await f.call('/v1/changes?cursor='+tail.next_cursor,k.key));assert.deepEqual(poll.events.map(e=>e.entity.id),['above-ceiling']);
});
test('B independent expiry and authority resync cannot consume the aggregate row budget or advance past valid changes',async t=>{
  const f=fixture(t),a=f.link(),b=f.link('other'),k=await f.key('coach',{people:['coach:'+a,'coach:'+b]}),codec=await cursorCodec(SECRET);
  const first=ok(await f.call('/v1/changes',k.key)),cursor=await codec.open(first.next_cursor);
  cursor.components.find(c=>c.context==='coach:'+a).checked_at=NOW-FEED_LIFETIME;
  for(let i=0;i<210;i++)await event(f,'owner','expired-'+i);
  await event(f,'other','valid');
  const r=ok(await f.call('/v1/changes?cursor='+await codec.seal(cursor),k.key));
  assert.deepEqual(r.events.map(e=>e.entity.id),['valid']);assert.deepEqual(r.resync_contexts,[{context:'coach:'+a,reason:'cursor_expired'}]);assert.equal(r.complete,false);
  f.db.sqlite.prepare('UPDATE coach_links SET version=version+1 WHERE id=?').run(a);await event(f,'other','still-valid');
  const changed=ok(await f.call('/v1/changes?cursor='+r.next_cursor,k.key));assert.deepEqual(changed.events.map(e=>e.entity.id),['still-valid']);assert.equal(changed.resync_contexts[0].reason,'authority_changed');
  f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0 WHERE link_id=?').run(b);
  const removed=ok(await f.call('/v1/changes?cursor='+changed.next_cursor,k.key));assert.deepEqual(removed.contexts_removed,['coach:'+b]);assert.doesNotMatch(JSON.stringify(removed),/still-valid|other@example/);
  f.db.sqlite.prepare('UPDATE api_grants SET version=version+1 WHERE id=?').run(k.id);await event(f,'owner','old-authority');
  const version=await f.call('/v1/changes?cursor='+removed.next_cursor,k.key);assert.equal(version.status,409);assert.equal(version.body.error.code,'context_set_changed');assert.deepEqual(version.body.error.events,[]);assert.ok(version.body.error.next_cursor);
});
test('B no-change uses no health queries, private events stay hidden, and expiry is enforced before cleanup',async t=>{
  const f=fixture(t),link=f.link(),k=await f.key('coach',{people:['coach:'+link]}),snap=ok(await f.call('/v1/subjects/coach:'+link+'/snapshot',k.key));
  await event(f,'owner','PRIVATE-ADMIN','owner');
  const queries=[],prepare=f.db.prepare;f.db.prepare=sql=>{queries.push(sql);return prepare(sql);};
  const r=ok(await f.call('/v1/subjects/coach:'+link+'/changes?cursor='+snap.changes_cursor,k.key));
  assert.deepEqual(r.events,[]);assert.doesNotMatch(queries.join('\n'),/FROM (?:jabs|weights|check_ins|plans|vials)\b/);assert.equal(r.refresh_required,false);
  f.set(NOW+FEED_LIFETIME);const expired=await f.call('/v1/subjects/coach:'+link+'/changes?cursor='+snap.changes_cursor,k.key);assert.equal(expired.status,410);
  assert.ok(f.db.sqlite.prepare('SELECT count(*) n FROM api_changes').get().n>0,'Physical cleanup has not run');
});
test('C retention cleanup shares one batch across seven indexed bounded statements and reaches idle accounts',async t=>{
  const f=fixture(t);f.set(NOW-FEED_LIFETIME);
  for(let i=0;i<FEED_CLEANUP_ROWS+3;i++)await event(f,i%2?'owner':'other','old-'+i);
  f.set(NOW);await event(f,'other','retained');
  const sql=[],prepare=f.db.prepare;f.db.prepare=q=>{sql.push(q);return prepare(q);};
  await cleanupFeed(f.db,NOW);assert.equal(sql.length,7);assert.ok(sql.every(s=>s.includes('INDEXED BY')));assert.equal(sql.filter(s=>s.includes('INDEXED BY kept_doses_expiry')).length,1,'early-dose-1');assert.match(sql.at(-1),/INDEXED BY api_changes_expiry/);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM api_changes').get().n,4);
  await cleanupFeed(f.db,NOW);assert.deepEqual(f.db.sqlite.prepare('SELECT entity_id FROM api_changes').all().map(r=>r.entity_id),['retained']);
});
test('B final transaction rejects revocation committed first, but a serialized read may finish',async t=>{
  for(const when of ['before','after']){
    const f=fixture(t),k=await f.key(),batch=f.db.batch;let intercepted=false;
    f.db.batch=async statements=>{
      if(!intercepted&&statements.some(s=>s.sql.includes('api_sort_time'))){
        intercepted=true;
        const revoke=()=>f.db.sqlite.prepare('UPDATE api_grants SET revoked_at=?,version=version+1 WHERE id=?').run(NOW,k.id);
        if(when==='before')revoke();const rows=await batch(statements);if(when==='after')revoke();return rows;
      }
      return batch(statements);
    };
    const r=await f.call(subject+'records/weights',k.key);assert.ok(intercepted);assert.equal(r.status,when==='before'?401:200,JSON.stringify(r.body));
    assert.equal((await f.call(subject+'records/weights',k.key)).status,401);
  }
});
test('B permission/link changes between preflight and data transaction fail closed',async t=>{
  const f=fixture(t),link=f.link(),k=await f.key('coach',{people:['coach:'+link]}),batch=f.db.batch;let intercepted=false;
  f.db.batch=async statements=>{
    if(!intercepted&&statements.some(s=>s.sql.includes('api_sort_time'))){intercepted=true;f.db.sqlite.prepare('UPDATE coach_links SET version=version+1 WHERE id=?').run(link);}
    return batch(statements);
  };
  const r=await f.call('/v1/subjects/coach:'+link+'/records/weights',k.key);assert.equal(r.status,409);assert.equal(r.body.data,undefined);
});
test('B snapshot multi-section paging covers every record once; day fragments and scope/expiry are explicit',async t=>{
  const f=fixture(t),k=await f.key(),insert=f.db.sqlite.prepare("INSERT INTO weights(user_id,id,occurred_at,kg) VALUES('owner',?,'2026-11-16T10:00:00Z',80)");
  for(let i=0;i<2050;i++)insert.run('w'+String(i).padStart(4,'0'));
  f.db.sqlite.prepare("INSERT INTO check_ins(user_id,id,occurred_at,local_date,timezone,feeling,time_not_set,quick,created_at,updated_at,first_saved_at) VALUES('owner','check','2026-11-16T10:00:00Z','2026-11-16','UTC','OK',0,0,'2026-11-16','2026-11-16','2026-11-16')").run();
  let r=ok(await f.call(subject+'snapshot',k.key)),first=r,weights=[...r.data.weights],checks=[...r.data.check_ins],pages=1;
  assert.equal(r.complete,false);
  while(r.next_cursor){r=ok(await f.call(subject+'snapshot?cursor='+r.next_cursor,k.key));weights.push(...r.data.weights);checks.push(...r.data.check_ins);assert.ok(++pages<6);}
  assert.equal(weights.length,2050);assert.equal(new Set(weights.map(w=>w.id)).size,2050);assert.equal(checks.length,1);assert.equal(r.data.days.at(-1).day_complete,false);
  assert.equal((await f.call(subject+'snapshot?context_days=1&cursor='+first.next_cursor,k.key)).status,400);
  f.set(NOW+PAGE_LIFETIME);assert.equal((await f.call(subject+'snapshot?cursor='+first.next_cursor,k.key)).status,410);
});
test('B long periods use calendar chunks, DST boundaries retain 23/25 hours, and old doses still contribute',async t=>{
  const f=fixture(t),k=await f.key();
  const range='period?from=2025-01-01&to=2026-11-16';let r=ok(await f.call(subject+range,k.key)),days=[...r.data.days];assert.equal(r.complete,false);
  while(r.next_cursor){r=ok(await f.call(subject+range+'&cursor='+r.next_cursor,k.key));days.push(...r.data.days);}
  assert.equal(new Set(days.map(d=>d.day)).size,685);
  for(const [day,hours] of [['2026-03-29',23],['2026-10-25',25]]){
    const value=ok(await f.call(subject+`period?from=${day}&to=${day}`,k.key)).data.days[0];assert.equal((Date.parse(value.day_end_utc)-Date.parse(value.day_start_utc))/3600000,hours);
  }
  f.db.sqlite.prepare("INSERT INTO sites(user_id,id,name,position) VALUES('owner','site','Abdomen',1)").run();
  const at='2026-10-31T10:00:00Z';f.db.sqlite.prepare("INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id) VALUES('owner','old',?,'semaglutide','ozempic',1,'site')").run(at);
  const snapshot=ok(await f.call(subject+'snapshot?context_days=1',k.key));assert.equal(snapshot.data.doses.length,0);assert.equal(snapshot.data.last_actual_doses[0].id,'old');
  const med=snapshot.data.medications.find(m=>m.id==='semaglutide'),estimate=snapshot.data.level_now.find(m=>m.medication_id==='semaglutide');
  const expected=levelAt([{at:Date.parse(at),substance:'semaglutide',dose:1}],'semaglutide',NOW,med);assert.ok(expected>0);assert.equal(estimate.estimate.amount_mg,expected);
});
test('B history cap fails explicitly instead of fabricating estimates; record-only reads remain available',async t=>{
  const f=fixture(t),k=await f.key();f.db.sqlite.prepare("INSERT INTO sites(user_id,id,name,position) VALUES('owner','site','Abdomen',1)").run();
  const q=f.db.sqlite.prepare("INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id) VALUES('owner',?,'2026-10-01T10:00:00Z','semaglutide','ozempic',1,'site')");
  for(let i=0;i<4097;i++)q.run('d'+i);
  const r=await f.call(subject+'snapshot',k.key);assert.equal(r.status,503);assert.equal(r.body.error.code,'computation_limit');assert.equal(r.body.error.section,'jabs');assert.equal(r.body.data,undefined);
  assert.equal((await f.call(subject+'records/doses',k.key)).status,200);
});
test('B API export preserves its format without app-only notes, CSV paging is lossless, and coach exports never contain owner-only sections',async t=>{
  const f=fixture(t),k=await f.key();await f.mutate('weights','POST',{date:'2026-11-16',kg:80});
  const api=ok(await f.call(subject+'exports/json',k.key));
  // dose-enable-1: the fixture's API has the switch off (api-read-fixtures.mjs), so the app download is read off too.
  const app=await exportData({request:new Request('https://app.peakfade.com/api/export/data.json'),db:f.db,uid:'owner',id:'data.json',now:()=>NOW,combinationEnabled:false});
  // Existing downloads do not promise row order. API pages use stable keysets.
  const canonical=value=>Array.isArray(value)?value.map(canonical).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,canonical(v)])):value;
  const appContent=await app.json();assert.deepEqual(appContent.tables.coach_notes,[]);assert.ok(!Object.hasOwn(api.data.content.tables,'coach_notes'));delete appContent.tables.coach_notes;
  assert.equal(appContent.tables.account_consent.length,1);assert.ok(!Object.hasOwn(api.data.content.tables,'account_consent'));delete appContent.tables.account_consent;
  // i18n-4-3: the saved language joins the app's own download only; the API's settings are as before.
  assert.equal(appContent.tables.settings[0].language,'en');assert.ok(!Object.hasOwn(api.data.content.tables.settings[0],'language'));delete appContent.tables.settings[0].language;
  assert.deepEqual(canonical(api.data.content),canonical(appContent));
  const q=f.db.sqlite.prepare("INSERT INTO weights(user_id,id,occurred_at,kg) VALUES('owner',?,'2026-11-16T10:00:00Z',80)");for(let i=0;i<2100;i++)q.run('csv'+String(i).padStart(4,'0'));
  let r=ok(await f.call(subject+'exports/weights.csv',k.key)),rows=[];
  for(let page=0;;page++){
    rows.push(...r.data.content.trim().split('\r\n').slice(1));assert.ok(r.data.page_records<=2000);assert.ok(page<5);
    if(!r.next_cursor)break;r=ok(await f.call(subject+'exports/weights.csv?cursor='+r.next_cursor,k.key));
  }
  assert.equal(rows.length,2101);assert.equal(new Set(rows).size,2101);
  const link=f.link(),coach=await f.key('coach',{people:['coach:'+link]});
  for(const format of ['json','jabs.csv','weights.csv','side-effects.csv','check-ins.csv','supplies.csv']){
    const r=ok(await f.call('/v1/subjects/coach:'+link+'/exports/'+format,coach.key));assert.doesNotMatch(JSON.stringify(r),/PRIVATE_NICKNAME|owner@example|"api_access"|"users"|"support_messages"|"reminder_preferences"|"account_backup_emails"/);
  }
});
test('B usage is current in body and headers on success, domain error and 429; app stays available',async t=>{
  const f=fixture(t),k=await f.key();
  for(const path of ['/v1/contexts',subject+'records/weights/missing']){
    const r=await f.call(path,k.key);assert.equal(Number(r.headers.get('RateLimit').match(/"day";r=(\d+)/)[1]),r.body.usage.remaining);assert.equal(r.headers.get('Cache-Control'),'no-store');
  }
  f.db.sqlite.prepare("UPDATE api_rate_accounts SET minute_count=100 WHERE actor_id='owner'").run();
  const limited=await f.call('/v1/contexts',k.key);assert.equal(limited.status,429);assert.equal(Number(limited.headers.get('RateLimit').match(/"day";r=(\d+)/)[1]),limited.body.usage.remaining);assert.ok(+limited.headers.get('Retry-After')>0);
  assert.equal((await f.mutate('weights','POST',{date:'2026-11-16',kg:81})).status,201);
});
test('B injected off switch closes API routes, isolates the API host, and preserves app /v1 fallback',async t=>{
  const f=fixture(t),assets={fetch:async()=>new Response('existing app asset',{status:200})},app=createApp({apiEnabled:false,authenticate:async request=>{assert.notEqual(new URL(request.url).hostname,'api.peakfade.com');return {email:'owner@example.test',verified:true};}});
  for(const path of ['/v1/contexts','/api/bootstrap','/login','/'])assert.equal((await app.fetch(new Request('https://api.peakfade.com'+path),{DB:f.db,ASSETS:assets})).status,404);
  const response=await app.fetch(new Request('https://app.peakfade.com/v1/contexts'),{DB:f.db,ASSETS:assets});assert.equal(await response.text(),'existing app asset');
});
test('production switch is on, API host cannot reach app routes, and app /v1 behavior stays static',async t=>{
  const f=fixture(t),key=await f.key(),assets={fetch:async request=>{assert.notEqual(new URL(request.url).hostname,'api.peakfade.com');return new Response('existing app asset');}},app=createApp({now:f.now,authenticate:async request=>{assert.notEqual(new URL(request.url).hostname,'api.peakfade.com');return {email:'owner@example.test',verified:true};}});
  assert.match(readFileSync(new URL('../server/api-core.js',import.meta.url),'utf8'),/API_REQUEST_CORE_ENABLED\s*=\s*true/);
  assert.equal((await app.fetch(new Request('https://api.peakfade.com/v1/contexts',{headers:{Authorization:'Bearer '+key.key}}),f.env)).status,200);
  const missingSecret=await app.fetch(new Request('https://api.peakfade.com/v1/subjects/self/snapshot',{headers:{Authorization:'Bearer '+key.key}}),{DB:f.db});assert.equal(missingSecret.status,503);assert.equal((await missingSecret.json()).error.code,'cursor_secret_unavailable');
  for(const path of ['/api/bootstrap','/api/auth/request-code','/login','/account-undo','/sw.js','/','/connect/authorize'])assert.equal((await app.fetch(new Request('https://api.peakfade.com'+path),{...f.env,ASSETS:assets})).status,404,path);
  const response=await app.fetch(new Request('https://app.peakfade.com/v1/contexts'),{...f.env,ASSETS:assets});assert.equal(await response.text(),'existing app asset');
  assert.equal((await app.fetch(new Request('https://app.peakfade.com/v1/contexts'),{...f.env,AUTH_MODE:'own',ASSETS:assets})).status,404);
});
test('B feed byte paging counts UTF-8 and drains large valid payloads without losing events',async t=>{
  const f=fixture(t),k=await f.key(),snap=ok(await f.call(subject+'snapshot',k.key));
  for(let i=0;i<12;i++){
    await event(f,'owner','wide-'+i);
    f.db.sqlite.prepare('UPDATE api_changes SET data_json=? WHERE entity_id=?').run(JSON.stringify({notes:'界'.repeat(12000)}),'wide-'+i);
  }
  let cursor=snap.changes_cursor,pages=0;const ids=[];
  for(;;){
    const r=ok(await f.call(subject+'changes?cursor='+cursor,k.key));
    assert.ok(Buffer.byteLength(JSON.stringify(r))<=256*1024);ids.push(...r.events.map(e=>e.entity.id));assert.ok(++pages<10);
    if(!r.has_more)break;cursor=r.next_cursor;
  }
  assert.ok(pages>1);assert.equal(ids.length,12);assert.equal(new Set(ids).size,12);
});
test('B owner usage export pages across grant boundaries and preserves each selected-person list',async t=>{
  const f=fixture(t),k=await f.key(),other=await f.key('owner',{name:'Second'});
  const insert=f.db.sqlite.prepare('INSERT INTO api_usage_daily VALUES(?,?,?,?,?,?,?)');
  for(const key of [k,other])for(let i=1;i<=2500;i++)insert.run(key.id,NOW-i*86400000,NOW-(i-1)*86400000,'UTC',1,1,0);
  let cursor=null,pages=0;const usages=[];
  do{
    const r=ok(await f.call(subject+'exports/json'+(cursor?'?cursor='+cursor:''),k.key));
    assert.ok(r.data.page_records<=2000);assert.ok(Buffer.byteLength(JSON.stringify(r))<1024*1024);
    for(const key of r.data.content.api_access.keys)assert.deepEqual(key.people,[{context:'self',name:'Your data'}]);
    usages.push(...r.data.content.api_access.usage);cursor=r.next_cursor;assert.ok(++pages<10);
  }while(cursor);
  assert.ok(pages>2);assert.equal(usages.length,5001);assert.equal(new Set(usages.map(r=>r.grant_id+':'+r.day_start)).size,5001);
});
test('B individual moved occurrences retain their original identity and phase-text reads return every saved phase',async t=>{
  const f=fixture(t),k=await f.key();
  const created=await f.mutate('plans','POST',{medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'10:00',timezone:'UTC',start_date:'2026-11-16',dose:1});assert.equal(created.status,201);
  const id=created.body.id+':2026-11-16';assert.equal((await f.mutate('occurrences/'+id,'PUT',{action:'move',date:'2026-11-18',time:'10:00'})).status,200);
  const read=ok(await f.call(subject+'records/occurrences/'+id,k.key));assert.equal(read.data.id,id);assert.equal(read.data.scheduled_at,'2026-11-18T10:00:00.000Z');
  assert.equal((await f.call(subject+'records/occurrences/missing:2026-11-16',k.key)).status,404);
  for(const phase of ['Low','Peak'])f.db.sqlite.prepare("INSERT INTO phase_text_overrides VALUES('owner','semaglutide',?,'Saved observation','','')").run(phase);
  assert.equal(ok(await f.call(subject+'records/phase-texts/semaglutide',k.key)).data.length,2);
  assert.equal(ok(await f.call(subject+'records/phase-texts/tirzepatide',k.key)).data.length,0);
  assert.equal((await f.call(subject+'records/phase-texts/missing',k.key)).status,404);
});

// dose-api-1 (Glemway/CagriSema step 8, PLAN section 4), with the combination switch on: a Wegovy 2.4 mg to Glemway
// 2.4 mg/2.4 mg switcher (Mondays at 08:00 UTC, Glemway from 9 Nov) with a weekly Glemway plan from Tue 17 Nov at
// 10:00 in Copenhagen, read at NOW (Mon 16 Nov, 13:00 there). Each dose is the app's own write.
const SWITCH=Object.freeze([['wegovy','2026-10-26'],['wegovy','2026-11-02'],['glemway','2026-11-09'],['glemway','2026-11-16']]);
async function switcher(t,{combinationEnabled=true,doses=SWITCH,plan=combinationEnabled}={}){
  const f=fixture(t,{combinationEnabled}),k=await f.key(),ids={};
  for(const [medication_id,day,dose=2.4] of doses){
    const r=await f.mutate('jabs','POST',{medication_id,occurred_at:day+'T08:00:00.000Z',timezone:'Europe/Copenhagen',dose,notes:''});assert.equal(r.status,201,JSON.stringify(r.body));ids[day]=r.body.id;
  }
  if(plan){const r=await f.mutate('plans','POST',{medication_id:'glemway',rule:'interval',interval_days:7,local_time:'10:00',timezone:'Europe/Copenhagen',start_date:'2026-11-17',dose:2.4});assert.equal(r.status,201,JSON.stringify(r.body));ids.plan=r.body.id;}
  return {f,k,ids};
}
const BOTH=[{substance_id:'semaglutide',dose_mg:2.4},{substance_id:'cagrilintide',dose_mg:2.4}];
test('dose-api-1: switch on, dose-bearing records state dose_basis and their components; a combination row has no substance_id',async t=>{
  const {f,k,ids}=await switcher(t);
  const doses=ok(await f.call(subject+'records/doses',k.key)).data,by=day=>doses.find(d=>d.id===ids[day]);
  assert.deepEqual([by('2026-11-02').substance_id,by('2026-11-02').brand_id,by('2026-11-02').dose_basis,by('2026-11-02').components],['semaglutide','wegovy','per_component',[{substance_id:'semaglutide',dose_mg:2.4}]]);
  assert.deepEqual([by('2026-11-16').substance_id,by('2026-11-16').brand_id,by('2026-11-16').dose,by('2026-11-16').dose_basis,by('2026-11-16').components],[null,'glemway',2.4,'per_component',BOTH]);
  assert.deepEqual(ok(await f.call(subject+'records/doses/'+ids['2026-11-09'],k.key)).data.components,BOTH,'a single record too');
  const plan=ok(await f.call(subject+'records/plans/'+ids.plan,k.key)).data;
  assert.deepEqual([plan.substance_id,plan.medication_id,plan.dose,plan.dose_basis,plan.components],[null,'glemway',2.4,'per_component',BOTH]);
  const planned=ok(await f.call(subject+'records/occurrences?from=2026-11-17&to=2026-11-17',k.key)).data;
  assert.deepEqual(planned.map(o=>[o.medication_id,o.substance,o.dose,o.dose_basis,o.components]),[['glemway',null,2.4,'per_component',BOTH]]);
  const one=ok(await f.call(subject+'records/occurrences/'+ids.plan+':2026-11-24',k.key)).data;assert.deepEqual([one.substance,one.components],[null,BOTH]);
  // The database keeps its anchor; only the API output says null.
  assert.equal(f.db.sqlite.prepare('SELECT substance_id FROM jabs WHERE id=?').get(ids['2026-11-16']).substance_id,'semaglutide');
});
test('dose-api-1: the catalog lists cagrilintide with its source note and reads a combination product by id; off, nothing new',async t=>{
  const {f,k}=await switcher(t);
  const catalog=ok(await f.call(subject+'records/medications',k.key)).data;
  assert.match(catalog.substances.find(s=>s.id==='cagrilintide').source_warning,/^Used only within CagriSema and Glemway, one injection that also contains semaglutide/);
  assert.equal(catalog.substances.find(s=>s.id==='semaglutide').source_warning,undefined,'other substances are unchanged');
  assert.deepEqual(catalog.choices.find(c=>c.id==='glemway').components,['semaglutide','cagrilintide']);
  const glemway=ok(await f.call(subject+'records/medications/glemway',k.key)).data;assert.deepEqual([glemway.id,glemway.name,glemway.substance_id,glemway.components],['glemway','Glemway','semaglutide',['semaglutide','cagrilintide']]);
  assert.equal(ok(await f.call(subject+'records/medications/cagrisema',k.key)).data.name,'CagriSema');
  assert.equal((await f.call(subject+'records/medications/wegovy',k.key)).status,404,'other products keep their 404');
  const snap=ok(await f.call(subject+'snapshot',k.key)).data;
  assert.match(snap.level_now.find(m=>m.medication_id==='cagrilintide').estimate.source_warning,/^Used only within CagriSema and Glemway/);
  // Off: the same reads of a Wegovy account carry nothing new.
  const off=await switcher(t,{combinationEnabled:false,doses:SWITCH.slice(0,2)});
  const plain=ok(await off.f.call(subject+'records/medications',off.k.key)).data;assert.ok(!plain.substances.some(s=>s.id==='cagrilintide'));assert.ok(!plain.choices.some(c=>c.components));
  assert.equal((await off.f.call(subject+'records/medications/glemway',off.k.key)).status,404);
  for(const path of ['records/doses','records/plans','records/occurrences','snapshot','period?from=2026-11-02&to=2026-11-03','waiting-doses'])
    assert.doesNotMatch(JSON.stringify(ok(await off.f.call(subject+path,off.k.key))),/dose_basis|"components"|product_change|source_warning":"Used only/,path);
});
test('dose-api-1: one estimate per substance, each linked to its latest dose; last and next lists name an injection once; app and API agree',async t=>{
  const {f,k,ids}=await switcher(t);
  const snap=ok(await f.call(subject+'snapshot',k.key)).data,glemway=ids['2026-11-16'],level=Object.fromEntries(snap.level_now.map(row=>[row.medication_id,row]));
  for(const id of ['semaglutide','cagrilintide'])assert.equal(level[id].last_actual_dose_id,glemway,id);
  assert.deepEqual(snap.last_actual_doses.map(d=>[d.id,d.components]),[[glemway,BOTH]]);
  assert.deepEqual(snap.next_planned_occurrences.map(o=>[o.plan_id,o.original_date,o.components]),[[ids.plan,'2026-11-17',BOTH]]);
  for(const day of snap.days.filter(d=>d.day>='2026-11-09'))
    assert.deepEqual(day.medication_context.filter(m=>m.last_actual_dose_id).map(m=>[m.medication_id,m.last_actual_dose_id]).sort(),[['cagrilintide',day.day>='2026-11-16'?glemway:ids['2026-11-09']],['semaglutide',day.day>='2026-11-16'?glemway:ids['2026-11-09']]],day.day);
  // The app's Now cards at the same instant (planner-ui.js graphData, phases.js phaseAt): the same level, both percentages
  // and the phase for each line. The planned dose tomorrow ends both lines' current cycle in the app and in the API.
  const app=(await f.mutate('bootstrap','GET')).body,g=graphData(app,NOW,NOW+UPCOMING_DAYS*86400000);
  assert.deepEqual(g.substances.map(s=>s.id),['semaglutide','cagrilintide']);
  const close=(a,b)=>Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(b));
  for(const s of g.substances){
    const state=phaseAt(g.jabs,g.planned,s,NOW,app.settings),e=level[s.id].estimate;
    assert.equal(state.next?.planned,true,s.id);
    assert.ok(close(e.amount_mg,state.level),s.id);assert.ok(close(e.percent_of_app_peak,state.percent),`${s.id} ${e.percent_of_app_peak} ${state.percent}`);
    assert.ok(close(e.latest_dose_percent,state.latestJabPercent),s.id);assert.equal(e.phase,state.phase,s.id);
  }
});
test('dose-api-1 (P20): the API dose context has a Wegovy to Glemway product change; Wegovy to Ozempic stays exactly as before',async t=>{
  const {f,k,ids}=await switcher(t);
  const data=ok(await f.call(subject+'period?from=2026-11-10&to=2026-11-10',k.key)).data;
  assert.deepEqual(data.days[0].signals.dose_context,[{medication_id:'semaglutide+cagrilintide',components:['semaglutide','cagrilintide'],dose_basis:'per_component',last_dose_id:ids['2026-11-09'],last_dose_date:'2026-11-09',days_since_last_dose:1,dose_change:null,
    product_change:{date:'2026-11-09',previous_medication_id:'wegovy',previous_dose:2.4,medication_id:'glemway',dose:2.4,unit:'mg'},affects_colour:false}]);
  assert.match(data.signal_metadata.thresholds.dose_context.product_change,/Wegovy to Ozempic is the same product/);
  // Outside D-6..D the change is history: no product_change, the row keeps its product key.
  const later=ok(await f.call(subject+'period?from=2026-11-16&to=2026-11-16',k.key)).data.days[0].signals.dose_context[0];
  assert.deepEqual([later.medication_id,later.product_change,later.dose_change],['semaglutide+cagrilintide',undefined,null]);
  // Wegovy to Ozempic: one product key (semaglutide), no product change; the row is the one the app had before.
  const same=await switcher(t,{doses:[['wegovy','2026-11-02'],['ozempic','2026-11-09',1]],plan:false});
  const sameData=ok(await same.f.call(subject+'period?from=2026-11-10&to=2026-11-10',same.k.key)).data;
  assert.deepEqual(sameData.days[0].signals.dose_context,[{medication_id:'semaglutide',last_dose_id:same.ids['2026-11-09'],last_dose_date:'2026-11-09',days_since_last_dose:1,dose_change:{date:'2026-11-09',previous_dose:2.4,dose:1,unit:'mg'},affects_colour:false}]);
  const off=await switcher(t,{combinationEnabled:false,doses:[['wegovy','2026-11-02'],['ozempic','2026-11-09',1]]});
  const offData=ok(await off.f.call(subject+'period?from=2026-11-10&to=2026-11-10',off.k.key)).data;
  assert.deepEqual(offData.days[0].signals.dose_context,sameData.days[0].signals.dose_context.map(row=>({...row,last_dose_id:off.ids['2026-11-09']})));
  assert.equal(offData.signal_metadata.thresholds.dose_context.product_change,undefined,'off: the metadata as before');
});
