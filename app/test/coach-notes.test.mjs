import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { database } from './d1.mjs';
import { snapshot } from './coach-fixtures.mjs';
import { noteFixture,okay,PLAN,NOW,LINK } from './coach-notes-fixtures.mjs';
import { auditCleanupStatements } from '../server/audit-retention.js';
import { exportStatements,renderExport } from '../server/export.js';
import { pushMessage,runReminders } from '../server/reminders.js';
import { renderPlan,renderNext,renderPlanEditor,renderMoveForm } from '../public/lib/planner-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderCoachNote,noteDialog } from '../public/lib/coach-notes.js';
import { readOnlyMarkup } from '../public/lib/coach-view.js';
import { coachPlanningFixture } from '../scripts/coach-fixtures.mjs';
import { occurrences } from '../public/lib/planner.js';
import { NOTE_VARIANTS } from '../scripts/coach-notes-fixtures.mjs';

const own={actor:'owner'}, note=text=>({action:'note',coach_note:text});
test('0028 only adds a table, columns and index; all preexisting schema and rows survive',t=>{
  const db=database({coachNotes:false});t.after(()=>db.close());
  db.sqlite.exec(`INSERT INTO users(user_id,email) VALUES('seed','seed@example.test'); INSERT INTO settings(user_id) VALUES('seed');
    INSERT INTO plans(user_id,id,substance_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES('seed','plan','semaglutide','interval',7,'10:00','UTC','2030-03-20',.8);
    INSERT INTO occurrence_overrides(user_id,plan_id,original_date,status) VALUES('seed','plan','2030-03-20','skipped');
    INSERT INTO coach_change_events(user_id,id,request_id,actor_id,actor_kind,actor_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,request_digest)
      VALUES('seed','event','request','seed','owner','',1,'created','plan','plan',NULL,'{"dose":0.8}','digest');`);
  const before=snapshot(db.sqlite),schema=db.sqlite.prepare("SELECT name,sql FROM sqlite_master WHERE sql IS NOT NULL").all();
  db.sqlite.exec(readFileSync(new URL('../migrations/0028_coach_notes.sql',import.meta.url),'utf8'));
  for(const [name,rows] of Object.entries(before))assert.deepEqual(db.sqlite.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all().map(r=>Object.fromEntries(Object.keys(rows[0]??r).map(k=>[k,r[k]]))),rows);
  for(const row of schema)if(row.name!=='coach_change_events')assert.equal(db.sqlite.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(row.name).sql,row.sql);
});
test('coach creates, replaces and removes notes atomically; owner only removes; watch only reads',async t=>{
  const f=noteFixture(t),p=await okay(await f.call('plans','POST',{...PLAN,coach_note:'  Race weekend  '}),201);
  assert.equal(f.rows('coach_notes')[0].text,'Race weekend');
  const path='plans/'+p.id;
  for(const actor of ['owner','watch'])assert.equal((await f.call(path,'PUT',note('Forbidden'),{actor})).status,403);
  assert.equal((await f.call(path,'PUT',note(''),{actor:'watch'})).status,403);
  await okay(await f.call(path,'PUT',note('Changed context')));
  assert.equal(f.rows('coach_notes').length,1);assert.equal(f.rows('coach_notes')[0].text,'Changed context');
  const owner=await okay(await f.call('bootstrap','GET',undefined,own)),watch=await okay(await f.call('bootstrap','GET',undefined,{actor:'watch'}));
  assert.equal(owner.coach_notes[0].attribution,'Anna (private)');assert.equal(watch.coach_notes[0].attribution,'coach C123');
  assert.ok(!JSON.stringify(watch.coach_notes).includes('private'));assert.ok(!JSON.stringify(watch.coach_notes).includes('@'));
  await okay(await f.call(path,'PUT',note('   '),own));assert.equal(f.rows('coach_notes').length,0);
  const history=await okay(await f.call('coach-changes','GET',undefined,own));
  assert.equal(history.events.length,3);assert.equal(history.events.find(e=>e.action==='note_removed').attribution,'You');
  assert.ok(history.events.some(e=>JSON.parse(e.before_json).coach_note==='Race weekend'));
});
test('single-line text uses a trimmed 200-codepoint limit and preserves literal markup safely',async t=>{
  const f=noteFixture(t),p=await okay(await f.call('plans','POST',PLAN),201),path='plans/'+p.id;
  for(const text of ['x'.repeat(201),'a\nb','a\rb','a\tb','a\u2028b',null,42])assert.equal((await f.call(path,'PUT',note(text))).status,400,String(text).slice(0,20));
  await okay(await f.call(path,'PUT',note('  '+'🌱'.repeat(200)+'  ')));assert.equal([...f.rows('coach_notes')[0].text].length,200);
  assert.equal((await f.call(path,'PUT',note('🌱'.repeat(200)))).status,409);
  await okay(await f.call(path,'PUT',note('<script>alert(1)</script> https://example.test')));
  const data=await okay(await f.call('bootstrap','GET',undefined,own));
  const html=renderCoachNote(data,'plan',p.id);assert.match(html,/&lt;script&gt;/);assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<a '));
  await okay(await f.call(path,'PUT',note('')));assert.equal(f.rows('coach_notes').length,0);
});
test('moved, skipped, reset, ended and logged items retain history with one current note per slot',async t=>{
  const f=noteFixture(t),p=await okay(await f.call('plans','POST',PLAN),201),path='occurrences/'+p.id+':2030-03-20';
  await okay(await f.call(path,'PUT',{action:'move',date:'2030-03-21',time:'10:00',coach_note:'Moved for race'}));
  await okay(await f.call(path,'PUT',{action:'skip',coach_note:'Skipping this one'}));
  assert.equal(f.rows('coach_notes')[0].original_date,'2030-03-20');
  await okay(await f.call(path,'PUT',{action:'reset'}));assert.equal(f.rows('coach_notes').length,0);
  await okay(await f.call(path,'PUT',note('Before logging')));
  f.DB.sqlite.exec("INSERT INTO sites(user_id,id,name,position) VALUES('owner','s','Site',1)");
  f.set(Date.parse('2030-03-20T12:00:00Z'));
  await okay(await f.call(path,'POST',{jab:{occurred_at:'2030-03-20T10:00:00Z',timezone:'UTC',medication_id:'ozempic',dose:.8,site_id:'s',notes:''}},own),201);
  assert.equal((await f.call(path,'PUT',note('Cannot edit logged'))).status,409);
  const data=await okay(await f.call('bootstrap','GET',undefined,own));assert.ok(!renderDayView(data,'2030-03-20',{now:NOW}).includes('Before logging'));
  await okay(await f.call(path,'PUT',note(''),own));
  await okay(await f.call('plans/'+p.id,'PUT',note('Plan context')));
  await okay(await f.call('plans/'+p.id,'PUT',{action:'end'}));
  assert.equal((await f.call('plans/'+p.id,'PUT',note('After end'))).status,409);
  const ended=await okay(await f.call('bootstrap','GET',undefined,own));assert.ok(renderPlan(ended,{now:NOW}).includes('Plan context'));
  await okay(await f.call('plans/'+p.id,'PUT',note(''),own));assert.equal(f.rows('coach_notes').length,0);
  assert.ok(JSON.stringify(await okay(await f.call('coach-changes','GET',undefined,own))).includes('Moved for race'));
});
test('link removal and recreation do not restore old receipts or expose private coach labels',async t=>{
  const f=noteFixture(t),p=await okay(await f.call('plans','POST',PLAN),201),path='plans/'+p.id,requestId=crypto.randomUUID();
  await okay(await f.call(path,'PUT',note('Kept context'),{requestId}));
  f.DB.sqlite.prepare('DELETE FROM coach_links WHERE id=?').run(LINK);
  assert.equal((await f.call(path,'PUT',note('Kept context'),{requestId})).status,404);
  const next='33333333-3333-4333-8333-333333333333';f.addLink(next);
  assert.equal((await f.call(path,'PUT',note('Kept context'),{requestId,link:next})).status,409);
  const value=await okay(await f.call('bootstrap','GET',undefined,{link:next}));assert.equal(value.coach_notes[0].text,'Kept context');
});
for(const change of ['downgrade','remove','note-race','log-race'])test('save guard rechecks '+change,async t=>{
  const f=noteFixture(t),p=await okay(await f.call('plans','POST',{...PLAN,coach_note:'Original'}),201),batch=f.DB.batch.bind(f.DB);let batches=0;
  f.DB.batch=async statements=>{
    if(++batches===2){
      if(change==='downgrade')f.DB.sqlite.prepare('UPDATE coach_links SET can_plan=0,version=2 WHERE id=?').run(LINK);
      if(change==='remove')f.DB.sqlite.prepare('DELETE FROM coach_links WHERE id=?').run(LINK);
      if(change==='note-race')f.DB.sqlite.prepare("UPDATE coach_notes SET event_id='concurrent' WHERE plan_id=?").run(p.id);
      if(change==='log-race'){
        f.DB.sqlite.exec("INSERT INTO sites(user_id,id,name,position) VALUES('owner','s','Site',1); INSERT INTO jabs(user_id,id,occurred_at,brand_id,substance_id,dose,site_id) VALUES('owner','log','2030-03-20T10:00:00Z','ozempic','semaglutide',.8,'s')");
        f.DB.sqlite.prepare("INSERT INTO occurrence_overrides(user_id,plan_id,original_date,status,logged_jab_id) VALUES('owner',?,'2030-03-20','done','log')").run(p.id);
      }
    }
    return batch(statements);
  };
  const r=await f.call(change==='log-race'?'occurrences/'+p.id+':2030-03-20':'plans/'+p.id,'PUT',note('Should not save'));
  assert.equal(r.status,change==='downgrade'?403:change==='remove'?404:409);assert.equal(f.rows('coach_change_events').length,1);
});
for(const concurrent of [false,true])test('note-only save respects logged ancestor slots, concurrent '+concurrent,async t=>{
  const f=noteFixture(t),p=await okay(await f.call('plans','POST',PLAN),201);
  const q=await okay(await f.call('plans/'+p.id,'PUT',{plan:PLAN})),batch=f.DB.batch.bind(f.DB);
  const logged=()=>{
    f.DB.sqlite.exec("INSERT INTO sites(user_id,id,name,position) VALUES('owner','s','Site',1); INSERT INTO jabs(user_id,id,occurred_at,brand_id,substance_id,dose,site_id) VALUES('owner','log','2030-03-20T10:00:00Z','ozempic','semaglutide',.8,'s')");
    f.DB.sqlite.prepare("INSERT INTO occurrence_overrides(user_id,plan_id,original_date,status,logged_jab_id) VALUES('owner',?,'2030-03-20','done','log')").run(p.id);
  };
  if(concurrent){let count=0;f.DB.batch=async statements=>{if(++count===2)logged();return batch(statements);};}else logged();
  assert.equal((await f.call('occurrences/'+q.id+':2030-03-20','PUT',note('Cannot edit logged ancestor'))).status,409);
  assert.equal(f.rows('coach_notes').length,0);
});
test('removed and replaced text expires in every history copy, including the first add and combined plan event',async t=>{
  const f=noteFixture(t),p=await okay(await f.call('plans','POST',{...PLAN,coach_note:'OLD_SENSITIVE'}),201),path='plans/'+p.id;
  f.set(NOW+1000);await okay(await f.call(path,'PUT',note('NEW_SENSITIVE')));
  const shared=await okay(await f.call('coach-changes'));assert.ok(!JSON.stringify(shared).includes('OLD_SENSITIVE'));
  assert.equal((await okay(await f.call('bootstrap'))).coach_notes[0].text,'NEW_SENSITIVE');
  f.set(NOW+2000);await okay(await f.call(path,'PUT',note(''),own));
  const expiry=NOW+1000+30*86400000;
  f.set(expiry-1);assert.ok(JSON.stringify(await okay(await f.call('coach-changes','GET',undefined,own))).includes('OLD_SENSITIVE'));
  f.set(expiry);assert.ok(!JSON.stringify(await okay(await f.call('coach-changes','GET',undefined,own))).includes('OLD_SENSITIVE'));
  assert.ok(!JSON.stringify(await okay(await f.call('export/data.json','GET',undefined,own))).includes('OLD_SENSITIVE'));
  f.set(expiry+1000);await f.DB.batch(auditCleanupStatements(f.DB,expiry+1000));
  for(const table of ['coach_change_events','coach_notes','api_health_audit','api_changes','api_write_receipts'])assert.ok(!JSON.stringify(f.rows(table)).includes('SENSITIVE'),table);
});
for(const route of ['delete-entries','delete-account'])test(route+' removes notes, while deleting a coach anonymizes retained owner data',async t=>{
  const f=noteFixture(t),p=await okay(await f.call('plans','POST',{...PLAN,coach_note:'Owned note'}),201);
  await okay(await f.call('delete-account','POST',{confirmation:'DELETE'},{actor:'coach',self:true}));
  assert.equal(f.rows('coach_notes').length,1);
  const visible=await okay(await f.call('bootstrap','GET',undefined,own));assert.equal(visible.coach_notes[0].attribution,'Deleted coach C123');
  assert.ok(!JSON.stringify(visible.coach_notes).includes('private'));
  await okay(await f.call(route,'POST',{confirmation:'DELETE'},own));
  assert.equal(f.rows('coach_notes').length,0);assert.equal(f.rows('coach_change_events').length,0);
});
test('app JSON/CSV contain notes; the legacy export formatter and inventory remain byte-identical after note-only edits',async t=>{
  const f=noteFixture(t),p=await okay(await f.call('plans','POST',PLAN),201);
  const legacy=async()=>await (renderExport({id:'data.json',result:await f.DB.batch(exportStatements(f.DB,'owner','data.json',NOW)),now:()=>NOW})).text();
  const before=await legacy();await okay(await f.call('plans/'+p.id,'PUT',note('=SUM(A1)')));
  assert.equal(await legacy(),before);
  const app=await okay(await f.call('export/data.json','GET',undefined,own));assert.equal(app.tables.coach_notes[0].text,'=SUM(A1)');
  const csv=await f.call('export/coach-notes.csv','GET',undefined,own);assert.equal(csv.status,200);assert.match(await csv.text(),/"'=SUM\(A1\)"/);
  assert.equal((await f.call('export/coach-notes.csv')).status,403);
});
test('opt-in notice events use the existing coach kind; push remains neutral with full details on and off',async t=>{
  const f=noteFixture(t),p=await okay(await f.call('plans','POST',PLAN),201);
  assert.equal(f.rows('reminder_events').length,0);
  f.DB.sqlite.exec("INSERT INTO reminder_preferences(user_id,coach_changes) VALUES('owner',1)");
  await okay(await f.call('plans/'+p.id,'PUT',note('PRIVATE HEALTH TEXT')));
  await okay(await f.call('plans/'+p.id,'PUT',note('OTHER PRIVATE TEXT')));
  assert.equal(f.rows('reminder_events').length,2);assert.ok(f.rows('reminder_events').every(e=>e.kind==='coach'));
  for(const full_details of [0,1]){const msg=pushMessage({kind:'coach',event_key:'coach:2030-03-14',note:'PRIVATE HEALTH TEXT'},{full_details},{medicine:'PRIVATE HEALTH TEXT',item:'OTHER PRIVATE TEXT'});assert.ok(!JSON.stringify(msg).includes('PRIVATE'));}
});
test('shared renderers show text, preserve literal links, and expose role-correct note controls',()=>{
  const data=coachPlanningFixture(),p=data.plans.find(p=>p.active&&!p.valid_until_at),o=occurrences(data,NOW,NOW+60*86400000).find(o=>o.status==='planned');
  data.coach_notes=[{plan_id:p.id,original_date:'',text:'x'.repeat(200),occurred_at:NOW,attribution:'you (planning coach)'},{plan_id:o.plan_id,original_date:o.original_date,text:'Slot note',occurred_at:NOW,attribution:'you (planning coach)'}];
  const plan=renderPlan(data,{now:NOW}),next=renderNext(data,NOW),day=renderDayView(data,o.scheduled_at.slice(0,10),{now:NOW});
  assert.ok(plan.includes('x'.repeat(200)));assert.ok(plan.includes('Slot note'));assert.ok(next.includes('Plan note from'));assert.ok(day.includes('Slot note'));
  assert.ok(renderPlanEditor(data).includes('name="coach_note"'));assert.ok(renderMoveForm(data,o).includes('name="coach_note"'));
  assert.ok(noteDialog(data,'plan',p.id).includes('x'.repeat(200)));
  assert.ok(readOnlyMarkup(plan,true).includes('data-note-action'));assert.ok(!readOnlyMarkup(plan,false).includes('data-note-action'));
  delete data.view_context;const owner=renderCoachNote(data,'plan',p.id);assert.ok(owner.includes('aria-label="Remove plan note"'));assert.ok(!owner.includes('aria-label="Edit plan note"'));
});
for(const channel of ['email','push'])for(const full_details of [0,1])test('actual note event '+channel+' is coalesced to one daily attempt, details '+full_details,async t=>{
  const f=noteFixture(t),p=await okay(await f.call('plans','POST',PLAN),201),calls=[];
  f.DB.sqlite.prepare("INSERT INTO reminder_preferences(user_id,channel,coach_changes,full_details) VALUES('owner',?,1,?)").run(channel,full_details);
  const env={DB:f.DB,SMTP2GO_API_KEY:'synthetic-test',COACH_APP_ROOT:'https://app.peakfade.test/',
    VAPID_PUBLIC_KEY:'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
    VAPID_PRIVATE_KEY:'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',VAPID_SUBJECT:'mailto:support@peakfade.test'};
  if(channel==='push')f.DB.sqlite.prepare("INSERT INTO push_subscriptions VALUES('owner','device','https://web.push.apple.com/test',?,?,NULL,?)").run(
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4','BTBZMqHH6r4Tts7J_aSIgg',NOW);
  const tick=()=>runReminders(env,{now:()=>NOW,log:()=>{},fetcher:async(url,options)=>{
    calls.push({url,body:options.body});return new Response(JSON.stringify({data:{succeeded:1,failed:0,failures:[]}}),{status:channel==='push'?201:200});
  }});
  await okay(await f.call('plans/'+p.id,'PUT',note('PRIVATE_HEALTH_ONE')));await tick();
  await okay(await f.call('plans/'+p.id,'PUT',note('PRIVATE_HEALTH_TWO')));await tick();await tick();
  assert.equal(calls.length,1);assert.ok(!JSON.stringify(calls).includes('PRIVATE_HEALTH'));assert.equal(calls[0].url.includes('smtp2go'),channel==='email');
  assert.equal(f.rows('reminder_deliveries').filter(r=>r.claimed_at!=null&&r.kind==='coach').length,1);
});
test('44 note previews cover owner, watch, add/edit, move/skip and the 200-character phone note with existing wrapping rules',()=>{
  assert.equal(NOTE_VARIANTS.length,44);
  for(const variant of NOTE_VARIANTS){
    const html=readFileSync(new URL('../../preview/'+variant.name+'.html',import.meta.url),'utf8');
    assert.equal((html.match(/<h1\b/g)??[]).length,1,variant.name);
    assert.doesNotMatch(html,/<script\b|<form\b|href="[#/]|<link\b/);
    assert.ok(html.includes(variant.width+' px'));assert.ok(html.includes(`data-theme="${variant.theme}"`));
    if(variant.kind==='watch')assert.doesNotMatch(html,/data-note-action|name="coach_note"/);
    if(variant.kind==='long'){assert.ok(html.includes('A'.repeat(200)));assert.match(html,/\.notes\{white-space:pre-wrap;overflow-wrap:anywhere\}/);}
    if(['coach-add','coach-edit','coach-move','coach-skip'].includes(variant.kind))assert.ok(html.includes('name="coach_note"'));
  }
});
