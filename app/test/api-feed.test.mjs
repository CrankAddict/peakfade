import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OPERATION_INVENTORY } from '../server/operation-inventory.js';
import { fixture,NOW } from './api-read-fixtures.mjs';

// An explicit closed inventory: a newly declared mutation cannot inherit a
// blanket exemption by matching a resource prefix. Each ID needs a decision.
const groups=[
  ['worker.js','feedStatements','settings.write jabs.create jabs.edit jabs.delete sites.add-name sites.create-settings sites.archive sites.edit sites.delete medications.create medications.edit-built_in medications.delete-built_in medications.edit-custom medications.delete-custom'],
  ['logs-api.js','feedBatch','weights.create weights.edit weights.delete side-effects.create side-effects.edit side-effects.delete vials.create vials.edit effects.add-name effects.create-settings effects.archive effects.edit effects.delete'],
  ['check-ins.js','feedStatements','check-ins.quick check-ins.manual check-ins.edit check-ins.delete'],
  ['planner-api.js','feedStatements','plans.POST plans.DELETE/:id plans.PUT/:id plans.end occurrences.log occurrences.move occurrences.skip occurrences.reset occurrences.reset-other occurrences.due-answer phase-texts.edit phase-texts.reset'],
  ['occurrence-link.js','feedBatch','occurrences.link occurrences.unlink'],
  ['add-jab.js','feedStatements','add-jab.log add-jab.log_and_plan add-jab.plan'],
  ['link-jabs.js','feedBatch','link-jabs'],['setup.js','feedStatements','setup'],
  ['reminders-api.js','feedBatch','reminders.write plan-reminders.write'],
  ['api-keys.js','feedStatements','access-grants.create access-grants.update access-grants.remove access-grants.replace'],
  ['daily-metrics.js','feedStatements','metric-preferences.write daily-metrics.create daily-metrics.edit daily-metrics.delete'],
  ['garmin/connection.js','feedStatements','garmin.delete-data garmin-cycles.delete'],
  ['intervals/connection.js','feedStatements','intervals.delete-data'],
  ['account-email.js','feedStatements','account-email.change account-email.backup account-email.undo'],
  ['delete-data.js','resetFeedStatements','delete-entries delete-account'],
  ['support.js','feedBatch','support.create support.retry'],
  ['coaches.js','feedStatements','declared.POST.coach-invites declared.PUT.coach-invites/:id declared.DELETE.coach-invites/:id declared.POST.coach-accept/:id declared.POST.coach-decline/:id declared.PUT.coach-links/:id declared.DELETE.coach-links/:id declared.PUT.following/:id declared.DELETE.following/:id'],
];
const operational={
  'consent.accept':'App-only account consent; deliberately absent from REST and MCP projections and feed.',
  'language.write':'i18n-4-3: the app-only saved language; deliberately absent from REST and MCP settings, projections and feed.',
  'plans.note':'App-only coach note; deliberately absent from REST and MCP projections and feed.',
  'occurrences.note':'App-only coach note; deliberately absent from REST and MCP projections and feed.',
  'auth.request-code':'Login codes, throttle and transport only; excluded from every export and health projection.',
  'auth.verify-code':'Session/account provisioning before a readable subject exists; no health edit.',
  'auth.sign-out':'Private sessions only.',
  'push-subscriptions.create':'Private delivery addresses and device secrets; never read or exported by the API.',
  'push-subscriptions.delete':'Private delivery addresses and device secrets; never read or exported by the API.',
  'declared.POST.coach-invite-send/:id':'Transport lease/counters only; the existing coaching export omits these fields.',
  'vials.delete':'Rejected 405 by the app; no deletion path exists in B.',
  'feelings.save':'Retired 410; no write.', 'appetite.save':'Retired 410; no write.', 'appetite.delete':'Retired 410; no write.',
  'garmin.connect':'Garmin 1b: stores a 10-minute OAuth request (state hash, encrypted verifier); no health edit.',
  'garmin.disconnect':'Garmin 1b: connection state and tokens only; received values stay unchanged.',
  'intervals.connect':'Intervals.icu 1: stores a 10-minute OAuth request (state hash, encrypted verifier); no health edit.',
  'intervals.disconnect':'Intervals.icu 1: connection state and token only; imported values stay unchanged.',
};
for(const resource of ['feelings','appetite'])for(const [method,suffix] of [['POST',''],['POST','/:id'],['PUT',''],['DELETE',''],['DELETE','/:id']])operational[resource+'.retired-'+method+suffix]='Retired 410; no write.';
function assertCoverage(rows,covered){for(const row of rows)assert.ok(covered.has(row.id),`Mutation has no feed policy: ${row.id}`);assert.equal(covered.size,rows.length);}
test('B every declared mutation route has an explicit feed participant or a verified non-projected/no-write policy',()=>{
  const rows=OPERATION_INVENTORY.filter(r=>['POST','PUT','DELETE'].includes(r.method)),covered=new Set(Object.keys(operational));
  for(const [file,hook,ids] of groups){
    const source=readFileSync(new URL('../server/'+file,import.meta.url),'utf8');assert.ok(source.includes(hook+'(')||source.includes('...'+hook+'('),file);
    for(const id of ids.split(' ')){assert.ok(!covered.has(id),'Duplicate '+id);covered.add(id);}
  }
  assertCoverage(rows,covered);
  assert.throws(()=>assertCoverage([...rows,{id:'future-uninstrumented-route'}],covered),/future-uninstrumented-route/);
  const migrations=readFileSync(new URL('../migrations/0023_api_reads.sql',import.meta.url),'utf8');
  for(const trigger of ['api_invite_cleanup','api_link_cleanup','api_deleted_actor_export'])assert.ok(migrations.includes('CREATE TRIGGER '+trigger));
  assert.match(readFileSync(new URL('../server/logs-api.js',import.meta.url),'utf8'),/resource==='feelings'\|\|resource==='appetite'\)fail\(410/);
});
test('B actual app health, settings, planning, taxonomy and reminder writes increment revision with their same-transaction event',async t=>{
  const f=fixture(t);
  const save=async(path,method,body)=>{
    const before=f.db.sqlite.prepare("SELECT revision FROM api_subject_state WHERE user_id='owner'").get()?.revision??0;
    const r=await f.mutate(path,method,body);assert.ok(r.status<300,path+': '+JSON.stringify(r.body));
    const state=f.db.sqlite.prepare("SELECT * FROM api_subject_state WHERE user_id='owner'").get();assert.ok(state.revision>before,path);
    assert.ok(f.db.sqlite.prepare('SELECT 1 FROM api_changes WHERE user_id=? AND seq=?').get('owner',state.position),path);return r.body;
  };
  await save('setup','POST',{timezone:'Europe/Copenhagen',time_format:'24',weight_unit:'kg',skip:true});
  await save('settings','PUT',{timezone:'Europe/Copenhagen',time_format:'12'});
  const site=await save('sites','POST',{name:'Fixture site'});
  await save('sites/'+site.id,'PUT',{name:'Changed site',position:1,active:1});
  const effect=await save('effects','POST',{name:'Fixture effect'});
  const symptom=await save('side-effects','POST',{occurred_at:'2026-11-16T10:00:00Z',effect_id:effect.id,severity:1});
  await save('side-effects/'+symptom.id,'PUT',{occurred_at:'2026-11-16T11:00:00Z',effect_id:effect.id,severity:2});
  await save('side-effects/'+symptom.id,'DELETE');
  await save('effects/'+effect.id,'PUT',{name:'Changed effect',active:0});await save('effects/'+effect.id,'DELETE');
  const weight=await save('weights','POST',{date:'2026-11-16',kg:80});await save('weights/'+weight.id,'PUT',{date:'2026-11-16',kg:81});await save('weights/'+weight.id,'DELETE');
  const manual={request_id:crypto.randomUUID(),mode:'manual',date:'2026-11-16',occurred_at:'2026-11-16T10:00:00Z',timezone:'UTC',feeling:'OK',hunger:null,cravings:null,readiness:null};
  const check=await save('check-ins','POST',manual);
  const revision=f.db.sqlite.prepare("SELECT revision FROM api_subject_state WHERE user_id='owner'").get().revision;
  assert.equal((await f.mutate('check-ins','POST',manual)).status,200);assert.equal(f.db.sqlite.prepare("SELECT revision FROM api_subject_state WHERE user_id='owner'").get().revision,revision,'Receipt replay emits no duplicate event');
  await save('check-ins/'+check.id,'PUT',{...manual,request_id:crypto.randomUUID(),readiness:'high'});await save('check-ins/'+check.id,'DELETE');
  await save('check-ins','POST',{request_id:crypto.randomUUID(),mode:'quick',readiness:'ok'});
  const supply=await save('vials','POST',{type:'Pen',name:'Pen',medication_id:'ozempic',total_mg:4,total_ml:2,how_many:2});
  await save('vials/'+supply.id,'PUT',{type:'Pen',name:'Empty pen',medication_id:'ozempic',total_mg:4,total_ml:2,active:0});
  const jab={occurred_at:'2026-11-16T10:00:00Z',medication_id:'ozempic',dose:1,site_id:site.id};
  const dose=await save('jabs','POST',jab);await save('jabs/'+dose.id,'PUT',{...jab,dose:1.1});await save('jabs/'+dose.id,'DELETE');
  const model={halfLife:160,tmax:36,F:.85};await save('medications/semaglutide','PUT',model);await save('medications/semaglutide','DELETE');
  const custom=await save('medications','POST',{...model,name:'Custom',route:'Injection'});await save('medications/'+custom.id,'PUT',{...model,name:'Renamed',route:'Injection'});await save('medications/'+custom.id,'DELETE');
  await save('phase-texts/semaglutide','PUT',{phase:'Low',now_text:'Saved observation',watch_text:'',tip_text:''});await save('phase-texts/semaglutide?phase=Low','DELETE');
  const plan={medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'10:00',timezone:'UTC',start_date:'2026-11-16',dose:1};
  const p=await save('plans','POST',plan);await save('reminders','PUT',{enabled:0});await save('plan-reminders/'+p.id,'PUT',{enabled:0});
  await save('occurrences/'+p.id+':2026-11-16','PUT',{action:'skip'});await save('occurrences/'+p.id+':2026-11-16','PUT',{action:'reset'});
  await save('occurrences/'+p.id+':2026-11-16','PUT',{action:'move',date:'2026-11-17',time:'10:00'});await save('occurrences/'+p.id+':2026-11-16','PUT',{action:'reset'});
  await save('plans/'+p.id,'DELETE');await save('sites/'+site.id,'DELETE');
});
test('B feed failure rolls back the health write, and a later health failure rolls back the feed too',async t=>{
  const f=fixture(t);await f.key();const before=f.db.sqlite.prepare('SELECT * FROM api_subject_state').all();
  f.db.sqlite.exec("CREATE TRIGGER fixture_feed_fail BEFORE INSERT ON api_changes BEGIN SELECT RAISE(ABORT,'fixture feed failure'); END");
  const r=await f.mutate('weights','POST',{date:'2026-11-16',kg:80});assert.equal(r.status,500);assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM weights').get().n,0);assert.deepEqual(f.db.sqlite.prepare('SELECT * FROM api_subject_state').all(),before);
  f.db.sqlite.exec('DROP TRIGGER fixture_feed_fail');
  f.db.sqlite.exec("CREATE TRIGGER fixture_health_fail BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT,'fixture health failure'); END");
  const feed=f.db.sqlite.prepare('SELECT * FROM api_changes').all();assert.equal((await f.mutate('setup','POST',{skip:true,timezone:'UTC',time_format:'24',weight_unit:'kg'})).status,500);
  assert.deepEqual(f.db.sqlite.prepare('SELECT * FROM api_changes').all(),feed);assert.deepEqual(f.db.sqlite.prepare('SELECT * FROM api_subject_state').all(),before);
});
