import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFixture,dose,NOW } from './api-write-fixtures.mjs';
import { historyQuery,historyProjection } from '../server/change-history.js';
import { historyIdentity,historyPanel } from '../public/lib/coach-history.js';
import { DELETED_DATA } from '../public/lib/sources.js';
import { apiKeysFixture,renderApiKeysPreview,API_KEYS_VARIANTS } from '../scripts/api-keys-fixtures.mjs';
const url=new URL('https://app.peakfade.com/api/coach-changes');
const read=async(f,scope={subject:'?',args:['owner']},at=f.now(),query=url)=>historyQuery(f.db,scope,query,at).statement.all();
const event=(kind,id,extra={})=>({id:crypto.randomUUID(),request_id:crypto.randomUUID(),actor_kind:'api_key',attribution:'via Example',occurred_at:NOW,entity_kind:kind,entity_id:id,action:'edited',purged:0,...extra});
test('C round 2 history identities use current records, with only identity fields and no extra stored snapshots',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true});
  f.db.sqlite.exec("UPDATE jabs SET timezone='Europe/Copenhagen' WHERE user_id='owner' AND id='dose'");
  const first=await f.save(k.key,'records/doses/dose',{...dose,notes:'Only the notes changed'},{method:'PUT',token:await f.version(k.key)});assert.equal(first.status,200);
  const next=await f.save(k.key,'records/doses/dose',{...dose,dose:2,notes:'Only the notes changed'},{method:'PUT',token:first.body.expected_version});assert.equal(next.status,200);
  const history=(await read(f)).results,old=history.find(row=>JSON.parse(row.after_json)?.notes==='Only the notes changed');
  assert.deepEqual(JSON.parse(old.after_json),{notes:'Only the notes changed'});
  const identity=JSON.parse(old.identity_json);assert.equal(identity.dose,2);assert.equal(identity.occurred_at,dose.occurred_at);assert.equal(identity.brand_id,'ozempic');
  assert.deepEqual(Object.keys(identity).sort(),['brand_id','custom_id','dose','occurred_at','substance_id','timezone']);
  assert.ok(!f.db.sqlite.prepare('PRAGMA table_info(api_health_audit)').all().some(row=>row.name.includes('identity')));
  const data=apiKeysFixture('history');assert.equal(historyIdentity(old,data),'Ozempic 2\u00a0mg, 16 Nov 2026, 09:00');
});
test('C round 2 deleted identity survives history pagination for the owner only, then expires without leaking through current data',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true,can_delete:true}),link=f.link();
  const edit=await f.save(k.key,'records/doses/dose',{...dose,notes:'Changed'},{method:'PUT',token:await f.version(k.key)});
  const old=(await read(f)).results[0],query=new URL(url);query.searchParams.set('request_id',old.request_id);
  assert.equal((await f.save(k.key,'records/doses/dose',{}, {method:'DELETE',token:edit.body.expected_version})).status,200);
  const retained=(await read(f,undefined,NOW+30*86400000-1,query)).results;assert.equal(retained.length,1);
  assert.equal(JSON.parse(retained[0].identity_json).brand_id,'ozempic');assert.equal(JSON.parse(retained[0].identity_json).dose,1);assert.ok(!retained[0].identity_json.includes('Changed'));
  const shared=(await read(f,{subject:'(SELECT owner_id FROM coach_links WHERE id=?)',args:[link]})).results;assert.ok(shared.every(row=>row.identity_json===null&&row.before_json===null&&row.after_json===null));
  const expired=(await read(f,undefined,NOW+30*86400000,query)).results[0];assert.equal(expired.identity_json,null);
  const data=apiKeysFixture('history');data.jabs.push({...dose,id:'dose',brand_id:'ozempic'});data.change_history=historyProjection([expired],50);
  const html=historyPanel(data);assert.match(html,/Deleted dose/);assert.match(html,/Deleted values were removed after 30 days\./);assert.doesNotMatch(html,/Ozempic|item reference|Changed/);
});
test('C round 2 existing coach edits get scoped plan identity and current names without private account fields',async t=>{
  const f=writeFixture(t),link=f.link();
  f.db.sqlite.exec("UPDATE plans SET rule='weekdays' WHERE id='plan'; INSERT INTO plan_weekdays VALUES('owner','plan',1,'09:00'),('owner','plan',4,'09:00')");
  for(const [kind,id] of [['plan','plan'],['site','site'],['effect','effect'],['custom_medication','custom']]){
    const e=event(kind,id);f.db.sqlite.prepare("INSERT INTO coach_change_events(user_id,id,request_id,actor_id,actor_kind,actor_email,actor_label,actor_ref,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,request_digest) VALUES('owner',?,?,'coach','coach','coach@example.test','PRIVATE_LABEL','ABCD',?,?,'edited',?,?,?,?,'')").run(e.id,e.request_id,link,NOW,kind,id,'{"dose":0.7}','{"dose":1}');
  }
  f.db.sqlite.exec("INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES('other','plan','tirzepatide','mounjaro','interval',7,'09:00','UTC','2026-11-16',1)");
  const rows=(await read(f,{subject:'(SELECT owner_id FROM coach_links WHERE id=?)',args:[link]})).results;
  const projection=historyProjection(rows,50,{actorId:'coach',sharedName:'Shared'});assert.doesNotMatch(JSON.stringify(projection),/PRIVATE_LABEL|@example.test/);
  const plan=rows.find(row=>row.entity_kind==='plan'),identity=JSON.parse(plan.identity_json);assert.deepEqual(identity.weekdays,[1,4]);
  assert.equal(historyIdentity(plan,apiKeysFixture('history')),'Ozempic 1\u00a0mg, Mon, Thu at 09:00, from 16 Nov 2026');
  assert.equal(JSON.parse(rows.find(row=>row.entity_kind==='custom_medication').identity_json).name,'PRIVATE_MED');
  assert.equal((await read(f,{subject:'?',args:['other']})).results.length,0);
  const k=await f.key('owner',{can_delete:true});assert.equal((await f.save(k.key,'records/medications/custom',{}, {method:'DELETE',token:await f.version(k.key)})).status,200);
  const retained=(await read(f)).results.find(row=>row.entity_kind==='custom_medication');assert.equal(historyIdentity(retained,apiKeysFixture('history')),'PRIVATE_MED');
  const expired=(await read(f,undefined,NOW+30*86400000)).results.find(row=>row.entity_kind==='custom_medication');assert.equal(expired.identity_json,null);assert.equal(historyIdentity(expired,apiKeysFixture('history')),'Deleted custom medication');
});
test('C round 2 history details resolve every reference to a name or removed label, escaped and never an ID',()=>{
  const data=apiKeysFixture('history');data.sites=[{id:'site-secret-id',name:'Left <arm>'}];data.vials=[{id:'supply-secret-id',name:'Travel pen'}];data.jabs=[{id:'dose-secret-id',brand_id:'ozempic',dose:0.8,occurred_at:'2026-11-11T07:00:00Z'}];
  const facts={site_id:'site-secret-id',jab_site_id:'gone-site-id',supply_id:'supply-secret-id',vial_id:'gone-supply-id',brand_id:'ozempic',custom_id:'gone-medication-id',substance_id:'semaglutide',jab_id:'dose-secret-id',logged_jab_id:'gone-dose-id',medication_id:'ozempic',effect_id:'gone-effect-id'};
  data.change_history={events:[event('doses','dose-secret-id',{before_json:JSON.stringify(facts),after_json:JSON.stringify({site_id:'gone-site-id',brand_id:'gone-product-id'})})]};
  const html=historyPanel(data);for(const text of ['Left &lt;arm&gt;','Travel pen','Ozempic','Semaglutide','Removed site','Removed supply','Removed product','Removed medication','Removed dose','Removed side-effect type'])assert.ok(html.includes(text),text);
  assert.doesNotMatch(html,/(?:secret|gone)-[a-z-]*id|Site reference|Supply reference|Product reference|Medication reference|Substance reference|Dose reference|<arm>/);
});
test('C round 2 every API history kind identifies its record even when the edit has no identity facts',async t=>{
  const f=writeFixture(t),data=apiKeysFixture('history');
  const cases=[['weights','weight',/16 Nov 2026/],['check-ins','check-in',/16 Nov 2026, 09:00/],['side-effects','side-effect',/PRIVATE_EFFECT, 16 Nov 2026/],['supplies','supply',/^PRIVATE_SUPPLY$/],['sites','site',/^PRIVATE_SITE$/],['effects','effect',/^PRIVATE_EFFECT$/],['medications','custom',/^PRIVATE_MED$/],['medication-model','semaglutide',/^Semaglutide$/],['plans','plan',/Ozempic 1\u00a0mg, Every 7 days at 09:00/],['plan-reminders','plan',/Ozempic 1\u00a0mg, Every 7 days at 09:00/],['occurrences','plan:2026-11-16',/Ozempic, 16 Nov 2026/],['phase-texts','semaglutide:Rising',/^Semaglutide, Rising$/],['settings','settings',/^Settings$/],['reminders','reminders',/^Reminders$/]];
  for(const [kind,id] of cases){const e=event(kind,id);f.db.sqlite.prepare("INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility) VALUES('owner',?,?,'owner','api_key','Example',?,'edited',?,?,'{}','{}','owner')").run(e.id,e.request_id,NOW,kind,id);}
  const rows=(await read(f)).results;assert.equal(rows.length,cases.length);
  for(const [kind,id,expected] of cases){const row=rows.find(row=>row.entity_kind===kind&&row.entity_id===id);assert.match(historyIdentity(row,data),expected,kind);assert.doesNotMatch(row.identity_json,/OLD_TEXT|OLD_WATCH|OLD_TIP|PRIVATE_WEIGHT|PRIVATE_SYMPTOM/);}
  const plan=rows.find(row=>row.entity_kind==='plans');assert.ok(!Object.hasOwn(JSON.parse(plan.identity_json),'jab_notes'));
});
test('C round 2 check-in details use all six app rating labels',()=>{
  const data=apiKeysFixture('history');data.change_history={events:[event('check-ins','deleted',{action:'deleted',before_json:JSON.stringify({local_date:'2026-11-14',time_not_set:1,hunger:'some',cravings:'strong',readiness:'low'}),after_json:JSON.stringify({hunger:'none',cravings:'ok',readiness:'high'})})]};
  const html=historyPanel(data);for(const value of ['Some','Strong','None','Low','OK','High'])assert.ok(html.includes('>'+value+'</dd>'),value);assert.doesNotMatch(html,/>some<|>strong<|>none<|>low<|>ok<|>high</);
  assert.match(html,/14 Nov 2026/);
});
test('C round 2 record identity preserves date-only values and chosen-date schedules',()=>{
  const data=apiKeysFixture('history');
  assert.equal(historyIdentity(event('weights','missing',{identity_json:JSON.stringify({date_only:1,entry_date:'2026-11-11',occurred_at:'2026-11-10T23:00:00Z'})}),data),'11 Nov 2026');
  data.settings.time_format='12';assert.match(historyIdentity(event('plans','missing',{identity_json:JSON.stringify({brand_id:'ozempic',rule:'single',dates:['2026-11-11','2026-11-14'],local_time:'08:00'})}),data),/Ozempic, 11 Nov 2026 and 1 more date at 8:00 am/);
});
test('C round 2 open history previews cover all five requested examples while closed pages stay closed',()=>{
  assert.equal(API_KEYS_VARIANTS.length,52);
  for(const variant of API_KEYS_VARIANTS.filter(v=>v.kind.startsWith('history'))){const html=renderApiKeysPreview(variant),open=variant.kind==='history-open';
    assert.equal((html.match(/<details open><summary>Change details/g)??[]).length,open?5:0);
    assert.match(html,/Ozempic 0\.8\u00a0mg, 11 Nov 2026, 08:00/);assert.match(html,/15 Nov 2026, 08:30/);assert.match(html,/Deleted values were removed after 30 days\./);
    if(open){assert.match(html,/Abdomen Upper Left/);assert.match(html,/Abdomen Upper Mid/);assert.match(html,/>Some<|>Strong</);assert.match(html,/Every 7 days at 08:00, from 11 Nov 2026/);}
  }
});
test('C round 2 Deleted data copy keeps Time Travel and accurately distinguishes entry and account erasure',()=>{
  assert.match(DELETED_DATA,/visible only to you/);assert.match(DELETED_DATA,/D1 Time Travel\) for up to 30 days/);
  assert.match(DELETED_DATA,/Delete all entries removes your entries and that history straight away/);assert.match(DELETED_DATA,/Delete account removes your account data/);assert.doesNotMatch(DELETED_DATA,/remove everything|\u2014/);
});
