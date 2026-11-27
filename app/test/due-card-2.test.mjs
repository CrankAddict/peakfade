import test from 'node:test';
import { renderWellness } from '../public/lib/wellness.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchingJab, dueOccurrences } from '../public/lib/due.js';
import { occurrence, occurrences } from '../public/lib/planner.js';
import { renderDueCard, createDueController } from '../public/lib/due-ui.js';
import { renderHome, renderJabs, engineJabs } from '../public/lib/render.js';
import { summary, DAY } from '../public/lib/engine.js';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';
import { dueFixture, FIXTURE_NOW, withLogs, plannerFixture } from '../scripts/fixtures.mjs';

const NOW=Date.parse('2026-11-17T18:00:00Z'),scheduled='2026-11-13T16:00:00.000Z';
const plan={medication_id:'mounjaro',rule:'interval',interval_days:7,local_time:'17:00',timezone:'Europe/Copenhagen',start_date:'2026-11-06',dose:1};
const jab={medication_id:'mounjaro',occurred_at:'2026-11-13T13:50:00.000Z',timezone:'Europe/Copenhagen',dose:.6,site_id:'site-1',notes:'Synthetic Add dose'};
const sample=()=>({plans:[{...plan,id:'p',brand_id:'mounjaro',substance_id:'tirzepatide',steps:[]}],occurrence_overrides:[],jabs:[]});
const actual=(id,at,extra={})=>({id,occurred_at:at,brand_id:'mounjaro',custom_id:null,...extra});
const target=data=>occurrence(data.plans[0],'2026-11-13',data.occurrence_overrides);
test('matching accepts before/after, exact instant and nearest, independent of amount',()=>{
  const data=sample(),o=target(data);
  for(const at of ['2026-11-13T13:50:00Z',scheduled,'2026-11-13T18:00:00Z']){
    data.jabs=[actual('j',at,{dose:999})];assert.equal(matchingJab(data,o,NOW)?.id,'j');
  }
  data.jabs=[actual('far','2026-11-13T13:50:00Z'),actual('close','2026-11-13T15:50:00Z')];
  assert.equal(matchingJab(data,o,NOW)?.id,'close');
  data.jabs=[actual('z','2026-11-13T15:50:00Z'),actual('a','2026-11-13T16:10:00Z')];
  assert.equal(matchingJab(data,o,NOW)?.id,'a');
});
test('matching rejects exact midpoints but accepts the adjacent millisecond toward this slot',()=>{
  const data=sample(),o=target(data);
  for(const direction of [-1,1]){
    const midpoint=o.at+direction*3.5*DAY;
    data.jabs=[actual('j',new Date(midpoint).toISOString())];assert.equal(matchingJab(data,o,NOW),null);
    data.jabs[0].occurred_at=new Date(midpoint-direction).toISOString();assert.equal(matchingJab(data,o,NOW)?.id,'j');
    data.jabs[0].occurred_at=new Date(midpoint+direction).toISOString();assert.equal(matchingJab(data,o,NOW),null);
  }
});
test('matching excludes linked, legacy linked, other brand/same substance, other custom and future jabs',()=>{
  const data=sample(),o=target(data),at='2026-11-13T15:00:00Z';
  data.jabs=[actual('linked',at),actual('legacy',at),actual('other',at,{brand_id:'zepbound'}),actual('custom',at,{brand_id:null,custom_id:'custom'}),actual('future',new Date(NOW+1).toISOString()),actual('valid','2026-11-13T13:00:00Z')];
  data.occurrence_overrides=[{plan_id:'elsewhere',original_date:'2026-11-13',status:'done',logged_jab_id:'linked'}];data.legacy_jab_links=[{logged_jab_id:'legacy'}];
  assert.equal(matchingJab(data,o,NOW)?.id,'valid');
  data.plans[0].medication_id='custom';data.plans[0].brand_id=null;data.plans[0].custom_id='custom';
  assert.equal(matchingJab(data,target(data),NOW)?.id,'custom');
  for(const extra of [{status:'skipped'},{status:'done'},{logged_jab_id:'x'},{clock_gap:true},{at:NOW+1}])assert.equal(matchingJab(data,{...target(data),...extra},NOW),null);
});
test('neighbours include skipped/done and moved-in slots outside the original date window',()=>{
  const data=sample(),o=target(data);data.plans[0].start_date='2026-01-02';
  data.jabs=[actual('j','2026-11-13T15:00:00Z')];
  for(const status of ['planned','skipped','done']){
    data.occurrence_overrides=[{plan_id:'p',original_date:'2026-01-02',scheduled_at:'2026-11-13T14:00:00.000Z',status,logged_jab_id:status==='done'?'other':null}];
    assert.equal(matchingJab(data,o,NOW),null,'midpoint with moved neighbour '+status);
    data.occurrence_overrides[0].scheduled_at='2026-11-13T13:59:59.999Z';assert.equal(matchingJab(data,o,NOW)?.id,'j');
  }
  data.occurrence_overrides[0].scheduled_at=scheduled;assert.equal(matchingJab(data,o,NOW),null,'coincident slots');
});
test('single dates, count limits and revision cutoffs do not invent neighbours',()=>{
  const data=sample();Object.assign(data.plans[0],{rule:'single',dates:['2026-11-13','2026-11-20']});
  data.jabs=[actual('j','2026-11-17T16:00:00Z')];assert.equal(matchingJab(data,target(data),NOW),null);
  // due-match-1 (404a item 1): 4 days after the slot is beyond the 3-day single-date limit,
  // so without the later date (count limit, cutoff) it no longer matches either.
  data.plans[0].max_count=1;assert.equal(matchingJab(data,target(data),NOW),null);
  delete data.plans[0].max_count;data.plans[0].valid_until_at='2026-11-20T16:00:00Z';assert.equal(matchingJab(data,target(data),NOW),null);
  // Inside the limit: the later date moved to 17:00 the same day is a real neighbour, nearer than
  // this slot; beyond the count or past the cutoff it is no slot and invents no neighbour.
  data.jabs=[actual('j','2026-11-13T16:40:00Z')];data.occurrence_overrides=[{plan_id:'p',original_date:'2026-11-20',scheduled_at:'2026-11-13T17:00:00.000Z',status:'planned'}];
  delete data.plans[0].valid_until_at;assert.equal(matchingJab(data,target(data),NOW),null);
  data.plans[0].max_count=1;assert.equal(matchingJab(data,target(data),NOW)?.id,'j');
  delete data.plans[0].max_count;data.plans[0].valid_until_at='2026-11-13T16:30:00Z';assert.equal(matchingJab(data,target(data),NOW)?.id,'j');
});
test('recurring neighbour search agrees with a full bounded calendar for moved, weekday and DST cases',()=>{
  for(const rule of ['interval','weekdays']){
    const data=sample();Object.assign(data.plans[0],{rule,weekdays:[0,2,5],start_date:'2026-10-01',end_date:'2026-11-30',interval_days:1,local_time:'02:30'});
    data.occurrence_overrides=[{plan_id:'p',original_date:'2026-10-02',status:'planned',scheduled_at:'2026-10-26T01:20:00.000Z'},{plan_id:'p',original_date:'2026-10-25',status:'skipped',scheduled_at:null}];
    const all=occurrences(data,Date.parse('2026-10-01'),Date.parse('2026-12-01')).filter(o=>o.at!=null),now=Date.parse('2026-10-30T12:00Z');
    for(const o of all.filter(o=>o.at>=now-5*DAY&&o.at<=now&&o.status==='planned'))for(const offset of [-20,-1,0,1,20]){
      const at=o.at+offset*3600000;data.jabs=[actual('j',new Date(at).toISOString())];
      const eligible=at<=now&&all.every(n=>n.id===o.id||Math.abs(at-o.at)<Math.abs(at-n.at));
      assert.equal(!!matchingJab(data,o,now),eligible,rule+' '+o.id+' '+offset);
    }
  }
});

function setup(t){
  const DB=database();t.after(()=>DB.close());
  return {DB,async call(user,path,method='GET',body){
    const app=createApp({authenticate:async()=>({email:`${user}@example.test`,verified:true}),now:()=>NOW});
    const response=await app.fetch(new Request(`https://peakfade.test/api/${path}`,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{DB});
    return {status:response.status,data:await response.json()};
  }};
}
async function ready(t){
  const h=setup(t),p=await h.call('a','plans','POST',plan),j=await h.call('a','jabs','POST',jab);
  assert.equal(p.status,201);assert.equal(j.status,201);
  return {...h,p:p.data,j:j.data,id:`${p.data.id}:2026-11-13`,body:{action:'link',jab_id:j.data.id,scheduled_at:scheduled}};
}
test('owner link marks Plan taken without changing jab bytes, supplies, schema, count or level',async t=>{
  const h=await ready(t),before=(await h.call('a','bootstrap')).data;
  const schema=h.DB.sqlite.prepare('SELECT * FROM sqlite_master ORDER BY name').all(),uses=h.DB.sqlite.prepare('SELECT * FROM jab_supply_uses').all();
  const result=await h.call('a','occurrences/'+h.id,'PUT',h.body);assert.equal(result.status,200);assert.equal(result.data.occurred_at,jab.occurred_at);
  const after=(await h.call('a','bootstrap')).data,o=(await h.call('a','occurrences/'+h.id)).data;
  assert.equal(o.status,'done');assert.equal(o.logged_jab_id,h.j.id);assert.deepEqual(after.jabs,before.jabs);
  assert.deepEqual(summary(engineJabs(after),'tirzepatide',NOW,after.substances.find(s=>s.id==='tirzepatide')),summary(engineJabs(before),'tirzepatide',NOW,before.substances.find(s=>s.id==='tirzepatide')));
  assert.deepEqual(h.DB.sqlite.prepare('SELECT * FROM sqlite_master ORDER BY name').all(),schema);assert.deepEqual(h.DB.sqlite.prepare('SELECT * FROM jab_supply_uses').all(),uses);
  assert.equal((await h.call('a','occurrences/'+h.id,'PUT',h.body)).status,409);
});
test('link Undo restores the exact ordinary or moved occurrence and never deletes an actual jab',async t=>{
  const h=await ready(t);
  for(const moved of [false,true]){
    if(moved)assert.equal((await h.call('a','occurrences/'+h.id,'PUT',{action:'move',date:'2026-11-13',time:'16:15'})).status,200);
    const before=(await h.call('a','occurrences/'+h.id)).data,jabs=(await h.call('a','jabs')).data,body={...h.body,scheduled_at:before.scheduled_at};
    assert.equal((await h.call('a','occurrences/'+h.id,'PUT',body)).status,200);
    assert.equal((await h.call('a','occurrences/'+h.id,'PUT',{...body,action:'unlink'})).status,200);
    assert.deepEqual((await h.call('a','occurrences/'+h.id)).data,before);assert.deepEqual((await h.call('a','jabs')).data,jabs);
    assert.equal((await h.call('a','occurrences/'+h.id,'PUT',{...body,action:'unlink'})).status,409);
  }
});
test('link and unlink enforce ownership and reject unknown body fields or missing jab IDs',async t=>{
  const h=await ready(t),foreign=(await h.call('b','jabs','POST',jab)).data;
  for(const action of ['link','unlink']){
    assert.equal((await h.call('b','occurrences/'+h.id,'PUT',{...h.body,action})).status,404);
    assert.equal((await h.call('a','occurrences/'+h.id,'PUT',{...h.body,action,jab_id:foreign.id})).status,404);
    assert.equal((await h.call('a','occurrences/'+h.id,'PUT',{...h.body,action,extra:true})).status,400);
    assert.equal((await h.call('a','occurrences/'+h.id,'PUT',{...h.body,action,jab_id:''})).status,400);
  }
});
test('server links the same owned custom medicine but rejects another custom medicine',async t=>{
  const h=setup(t),med=(await h.call('a','medications','POST',{name:'Synthetic custom',halfLife:40,tmax:8,F:1})).data;
  const p=(await h.call('a','plans','POST',{...plan,medication_id:med.id})).data;
  const j=(await h.call('a','jabs','POST',{...jab,medication_id:med.id})).data;
  const foreign=(await h.call('a','medications','POST',{name:'Other custom',halfLife:40,tmax:8,F:1})).data;
  const other=(await h.call('a','jabs','POST',{...jab,medication_id:foreign.id})).data;
  const path=`occurrences/${p.id}:2026-11-13`;
  assert.equal((await h.call('a',path,'PUT',{action:'link',jab_id:other.id,scheduled_at:scheduled})).status,409);
  assert.equal((await h.call('a',path,'PUT',{action:'link',jab_id:j.id,scheduled_at:scheduled})).status,200);
});
test('server rejects a legacy planned-jab link and publishes that exclusion to bootstrap',async t=>{
  const h=await ready(t);
  h.DB.sqlite.prepare("INSERT INTO planned_jabs(user_id,id,plan_id,original_at,scheduled_at,substance_id,dose,status,logged_jab_id) SELECT user_id,'legacy',id,?,?,'tirzepatide',1,'done',? FROM plans WHERE id=?").run(scheduled,scheduled,h.j.id,h.p.id);
  assert.equal((await h.call('a','occurrences/'+h.id,'PUT',h.body)).status,409);
  assert.deepEqual((await h.call('a','bootstrap')).data.legacy_jab_links,[{logged_jab_id:h.j.id}]);
});
test('no-match Taken, matched Other time and Not taken retain their original actions',async()=>{
  for(const action of ['taken','other','skip']){
    const data=dueFixture(),o=dueOccurrences(data,FIXTURE_NOW)[0];if(action==='taken')data.jabs=[];
    const calls=[],dialogs=[],controller=createDueController({getData:()=>data,now:()=>FIXTURE_NOW,changed(){},refresh:async()=>{},openJab:(...args)=>dialogs.push(args),api:async(path,method,body)=>{calls.push({path,method,body});return method?{logged_jab_id:'new'}:o;}});
    const before=structuredClone(data.jabs);await controller.answer(o.id,action);
    if(action==='taken'){assert.match(renderDueCard(data,{now:FIXTURE_NOW}),/>Taken</);assert.equal(calls[1].method,'POST');assert.equal(calls[1].body.jab.dose,o.dose);}
    if(action==='other'){assert.equal(dialogs.length,1);assert.equal(calls.length,1);}
    if(action==='skip')assert.deepEqual(calls[1].body,{action:'skip'});
    assert.deepEqual(data.jabs,before);
  }
});
for(const [name,change] of [
  ['other brand',h=>h.DB.sqlite.prepare("UPDATE jabs SET brand_id='zepbound' WHERE id=?").run(h.j.id)],
  ['future jab',h=>h.DB.sqlite.prepare('UPDATE jabs SET occurred_at=? WHERE id=?').run(new Date(NOW+1).toISOString(),h.j.id)],
  ['midpoint',h=>h.DB.sqlite.prepare('UPDATE jabs SET occurred_at=? WHERE id=?').run('2026-11-10T04:00:00.000Z',h.j.id)],
  ['nearer jab',h=>h.call('a','jabs','POST',{...jab,occurred_at:scheduled})],
  ['skipped target',h=>h.call('a','occurrences/'+h.id,'PUT',{action:'skip'})],
  ['moved target',h=>h.call('a','occurrences/'+h.id,'PUT',{action:'move',date:'2026-11-13',time:'16:00'})],
  ['linked elsewhere',h=>h.DB.sqlite.prepare("INSERT INTO occurrence_overrides SELECT user_id,id,'2026-11-06',NULL,'done',? FROM plans WHERE id=?").run(h.j.id,h.p.id)],
])test('link rejects '+name+' without altering actual jabs',async t=>{
  const h=await ready(t);await change(h);const before=(await h.call('a','jabs')).data;
  const result=await h.call('a','occurrences/'+h.id,'PUT',h.body);assert.equal(result.status,409);assert.equal(result.data.error,'Plan changed. Reload before saving.');
  assert.deepEqual((await h.call('a','jabs')).data,before);
});
for(const [name,sql,args] of [
  ['jab timestamp','UPDATE jabs SET occurred_at=? WHERE id=?',h=>['2026-11-13T14:00:00Z',h.j.id]],
  ['plan recurrence','UPDATE plans SET interval_days=1 WHERE id=?',h=>[h.p.id]],
  ['moved neighbour',"INSERT INTO occurrence_overrides SELECT user_id,id,'2026-11-06','2026-11-13T13:50:00.000Z','planned',NULL FROM plans WHERE id=?",h=>[h.p.id]],
  ['skipped target',"INSERT INTO occurrence_overrides SELECT user_id,id,'2026-11-13',NULL,'skipped',NULL FROM plans WHERE id=?",h=>[h.p.id]],
  ['jab deletion','DELETE FROM jabs WHERE id=?',h=>[h.j.id]],
])test('atomic snapshot rejects race changing '+name,async t=>{
  const h=await ready(t),batch=h.DB.batch.bind(h.DB),prepare=h.DB.prepare;let armed=false,injected=false;
  h.DB.prepare=sql=>{if(sql.includes('END AS eligible'))armed=true;return prepare(sql);};
  h.DB.batch=async statements=>{if(armed&&!injected){injected=true;h.DB.sqlite.prepare(sql).run(...args(h));}return batch(statements);};
  const result=await h.call('a','occurrences/'+h.id,'PUT',h.body);assert.equal(result.status,409);assert.equal(result.data.error,'Plan changed. Reload before saving.');
  assert.equal(injected,true);
  assert.equal(h.DB.sqlite.prepare("SELECT count(*) n FROM occurrence_overrides WHERE status='done'").get().n,0);
});
test('unlink race rejects a changed link and never removes the replacement or either jab',async t=>{
  const h=await ready(t),other=(await h.call('a','jabs','POST',{...jab,occurred_at:'2026-11-12T10:00:00Z'})).data;
  assert.equal((await h.call('a','occurrences/'+h.id,'PUT',h.body)).status,200);
  const batch=h.DB.batch.bind(h.DB),prepare=h.DB.prepare;let armed=false;
  h.DB.prepare=sql=>{if(sql.includes('END AS eligible'))armed=true;return prepare(sql);};
  h.DB.batch=async statements=>{
    if(armed){h.DB.sqlite.prepare('DELETE FROM occurrence_overrides WHERE plan_id=?').run(h.p.id);
    h.DB.sqlite.prepare("INSERT INTO occurrence_overrides SELECT user_id,id,'2026-11-13',NULL,'done',? FROM plans WHERE id=?").run(other.id,h.p.id);armed=false;}
    return batch(statements);
  };
  const result=await h.call('a','occurrences/'+h.id,'PUT',{...h.body,action:'unlink'});assert.equal(result.status,409);
  assert.equal((await h.call('a','occurrences/'+h.id)).data.logged_jab_id,other.id);assert.equal((await h.call('a','jabs')).data.length,2);
});
test('failed unlink reinsertion rolls its deletion back with no jab changes',async t=>{
  const h=await ready(t);assert.equal((await h.call('a','occurrences/'+h.id,'PUT',h.body)).status,200);
  h.DB.sqlite.exec("CREATE TRIGGER test_failure BEFORE INSERT ON occurrence_overrides WHEN NEW.status='planned' BEGIN SELECT RAISE(ABORT,'injected failure'); END");
  assert.equal((await h.call('a','occurrences/'+h.id,'PUT',{...h.body,action:'unlink'})).status,500);
  assert.equal((await h.call('a','occurrences/'+h.id)).data.logged_jab_id,h.j.id);assert.equal((await h.call('a','jabs')).data.length,1);
});
test('Undo refuses a revised-away slot instead of unlinking history that cannot be restored',async t=>{
  const h=await ready(t);assert.equal((await h.call('a','occurrences/'+h.id,'PUT',h.body)).status,200);
  h.DB.sqlite.prepare('UPDATE plans SET valid_until_at=? WHERE id=?').run('2026-11-13T15:00:00.000Z',h.p.id);
  const result=await h.call('a','occurrences/'+h.id,'PUT',{...h.body,action:'unlink'});assert.equal(result.status,409);assert.equal(result.data.error,'Plan changed. Reload before saving.');
  assert.equal((await h.call('a','occurrences/'+h.id)).data.logged_jab_id,h.j.id);assert.equal((await h.call('a','jabs')).data.length,1);
});
test('matched card uses Yes with actual clock; controller sends link and link-only Undo',async()=>{
  const data=dueFixture(),o=dueOccurrences(data,FIXTURE_NOW)[0],j=data.jabs.find(j=>j.brand_id==='rybelsus');
  const calls=[],controller=createDueController({getData:()=>data,now:()=>FIXTURE_NOW,changed(){},refresh:async()=>{},openJab(){assert.fail('No new jab dialog');},api:async(path,method,body)=>{
    calls.push({path,method,body});if(!method)return {...o,status:calls.some(c=>c.body?.action==='link')?'done':'planned',logged_jab_id:calls.some(c=>c.body?.action==='link')?j.id:null};
    return {logged_jab_id:j.id,occurred_at:j.occurred_at};
  }});
  const html=renderDueCard(data,{now:FIXTURE_NOW});assert.match(html,/You logged one Thu 14 Mar · 10:00\. Was that it\?/);assert.match(html,/>Yes, that was it</);assert.doesNotMatch(html,/>Taken</);assert.match(html,/Rybelsus 1\.5\/4\/9\u00a0mg <span class="muted">· 6\u00a0mg/);
  await controller.answer(o.id,'link',j.id);assert.match(renderDueCard(data,{now:FIXTURE_NOW,...controller.state}),/Logged · 10:00/);
  await controller.undo(o.id);assert.deepEqual(calls.filter(c=>c.method).map(c=>c.body.action),['link','unlink']);assert.ok(calls.every(c=>c.method!=='DELETE'&&c.method!=='POST'));
  assert.deepEqual(calls[1].body,{action:'link',jab_id:j.id,scheduled_at:o.scheduled_at});
  assert.equal(controller.state.receipts.length,0);
});
test('Overview a-f retains its layout with the approved heading link and hidden panel description',()=>{
  const data=withLogs(plannerFixture());data.check_ins=[{id:'latest',occurred_at:new Date(FIXTURE_NOW).toISOString(),local_date:'2030-03-14',timezone:data.settings.timezone,time_not_set:0}];
  const html=renderHome(data,{now:FIXTURE_NOW}),css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  const last=html.match(/<p class="last-jab-line">[\s\S]*?<\/p>/)[0],next=html.match(/<div class="next-plans">[\s\S]*?<\/div>/)[0];
  assert.doesNotMatch(last,/<a\b|<br/);assert.doesNotMatch(html,/View doses|medicine-heading/);
  assert.match(next,/Next dose: [\d.]+\u00a0mg .+<\/a><\/strong><\/span><span class="jab-summary-break"> · <\/span><span class="jab-summary-details"><span class="jab-summary-unit">Fri 15 Mar \d+:\d+ CET<\/span><span class="jab-summary-unit"><span class="jab-summary-separator" aria-hidden="true"> · <\/span>in 1 day/);assert.doesNotMatch(next,/<br/);
  assert.doesNotMatch(css,/medicine-heading/);
  assert.doesNotMatch(css,/#readiness-(?:panel-)?hint/);
  assert.match(html,/<div class="checkin-notes"><p class="fine">Tap a selected value to clear it\. <button[^>]+>Log an earlier check-in<\/button><\/p><p class="fine latest-checkin">/);
  assert.match(css,/\.checkin-notes p\{margin:0\}/);
  assert.match(html,/<h2 id="level-now">Now<\/h2><div class="home-weight"><p class="weight-now"[^>]*>[^<]+<\/p><p class="weight-context fine">[^<]+<\/p><button[^>]*>Log weight<\/button>/);
  assert.match(css,/\.home-summary \.weight-now\{margin:0\}/);assert.doesNotMatch(css,/\.home-summary \.home-weight button\{[^}]*grid-row/);
  // 405c and 432a: All phases, then the own-pattern Watch, then the personal Tip (a side effect logged today here), then the notes.
  assert.match(html,/<\/details>\s*<dl class="phase-texts phase-watch"><dt>Watch<\/dt>(?:(?!<\/dl>)[\s\S])*<\/dl>\s*<dl class="phase-texts phase-tip"><dt>Tip<\/dt>(?:(?!<\/dl>)[\s\S])*<\/dl>\s*<div class="phase-notes"><p class="fine">Day 0 is the dose day\. Phases describe the curve, not how you feel\.<\/p>/);
  assert.match(css,/\.home-summary \.all-phases\{padding-bottom:0\}/);assert.match(css,/\.home-summary \.phase-notes p\{margin:0;font-size:14px\}/);
  const logs=renderWellness(data,{now:FIXTURE_NOW});assert.equal(logs.match(/<div class="checkin-notes">[\s\S]*?<\/div>/)[0],html.match(/<div class="checkin-notes">[\s\S]*?<\/div>/)[0]);
});
