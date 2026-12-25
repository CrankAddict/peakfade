import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApp } from '../server/worker.js';
import { populated0017, insert, NOW, snapshot,currentRetention } from './coach-fixtures.mjs';
import { OPERATION_INVENTORY, OPERATION_CLASSES } from '../server/operation-inventory.js';
const LINK='11111111-1111-4111-8111-111111111111';
function fixture(t){
  const DB=populated0017(t);DB.sqlite.exec(readFileSync(new URL('../migrations/0018_coach_access.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0019_reminders.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0020_account_email.sql',import.meta.url),'utf8'));
  insert(DB.sqlite,'users',{user_id:'coach',email:'coach@example.test'});
  currentRetention(DB);
  insert(DB.sqlite,'coach_links',{id:LINK,owner_id:'a',coach_id:'coach',shared_name:'Alex',private_label:'Dietitian',can_plan:1,picker_code:'K4P8',actor_ref:'C7Q2',created_at:NOW});
  // dose-enable-1: this database predates migration 0041, which the switch-on Worker needs (DEPLOY.md), so the switch is off.
  const app=createApp({authenticate:async request=>({email:request.headers.get('Test-Actor')??'coach@example.test',verified:true}),now:()=>NOW,combinationEnabled:false});
  const call=async(path,method='GET',body,{self=false,actor,source,requestId=crypto.randomUUID(),revision,version=1,context='coach:'+LINK}={})=>{
    revision??=DB.sqlite.prepare("SELECT revision FROM coach_subject_versions WHERE user_id='a'").get()?.revision??0;
    return app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{'Content-Type':'application/json',...(source?{'X-Peakfade-Source':source}:{}),...(!self?{'X-Peakfade-Context':context,'X-Peakfade-Request':requestId,'X-Peakfade-Link-Version':String(version),'X-Peakfade-Revision':String(revision)}:{}),...(actor?{'Test-Actor':actor}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB});
  };
  return {DB,call};
}
const plan={medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'10:00',timezone:'Europe/Copenhagen',start_date:'2030-03-20',dose:.8};
const custom={name:'My new medicine',route:'Injection',halfLife:30,tmax:3,F:.7};
test('both coach roles deny every timed check-in and due-card answer while ordinary planning remains available',async t=>{
  const {DB,call}=fixture(t);
  const quick={request_id:crypto.randomUUID(),mode:'quick',readiness:'high'};
  const manual={request_id:crypto.randomUUID(),mode:'manual',date:'2030-03-13',occurred_at:'2030-03-13T09:00:00Z',timezone:'UTC',feeling:'Good',hunger:null,cravings:null,readiness:'ok'};
  const routes=[
    ['check-ins','POST',quick],['check-ins','POST',manual],['check-ins/checkin','PUT',manual],['check-ins/checkin','DELETE'],
    ['occurrences/plan:2030-03-13','POST',{jab:{occurred_at:'2030-03-13T09:00:00Z',timezone:'UTC',medication_id:'ozempic',dose:.8,site_id:'s',notes:''}},'due-card'],
    ['occurrences/plan:2030-03-13','PUT',{action:'skip'},'due-card'],
    ['occurrences/plan:2030-03-13','PUT',{action:'move',date:'2030-03-12',time:'09:00'},'due-card'],
    ['occurrences/plan:2030-03-13','PUT',{action:'reset'},'due-card'],
    ['occurrences/foreign:2030-03-13','PUT',{action:'reset'},'due-card'],
  ];
  for(const role of [0,1]){
    DB.sqlite.prepare('UPDATE coach_links SET can_plan=? WHERE id=?').run(role,LINK);
    const before=snapshot(DB.sqlite);
    for(const [path,method,body,source] of routes){
      const r=await call(path,method,body,{source});assert.equal(r.status,403,path+' '+method);
      assert.equal((await r.json()).code,'COACH_ACTION_DENIED');
    }
    assert.deepEqual(snapshot(DB.sqlite),before,'No health, receipt or audit changes');
  }
  const p=await okay(await call('plans','POST',plan),201),path='occurrences/'+p.id+':2030-03-20';
  await okay(await call(path,'PUT',{action:'skip'}));
  await okay(await call(path,'PUT',{action:'reset'}));
  await okay(await call('check-ins','POST',quick,{self:true,actor:'a@example.test'}));
  assert.equal((await call('check-ins','GET')).status,200);
});
test('link/unlink/keep deny both coach roles before payload, resource or snapshot validation, with or without the card marker',async t=>{
  const {DB,call}=fixture(t),prepare=DB.prepare,queries=[];
  DB.prepare=sql=>{queries.push(sql);return prepare(sql);};
  for(const role of [0,1]){
    DB.sqlite.prepare('UPDATE coach_links SET can_plan=? WHERE id=?').run(role,LINK);
    const before=snapshot(DB.sqlite);
    for(const action of ['link','unlink','keep'])for(const source of [undefined,'due-card'])for(const [id,fields] of [
      ['plan:2030-03-13',{jab_id:'pen',scheduled_at:'2030-03-13T10:00:00.000Z'}],
      ['foreign:2030-03-13',{jab_id:'foreign',scheduled_at:'2030-03-13T10:00:00.000Z'}],
      ['not-an-occurrence',{jab_id:42,scheduled_at:null,unexpected:true}],
      ['plan:2030-03-13',{}],
    ]){
      queries.length=0;
      const response=await call('occurrences/'+id,'PUT',{action,...fields},{source});
      assert.equal(response.status,403,role+' '+action+' '+id+' '+source);
      assert.equal((await response.json()).code,'COACH_ACTION_DENIED');
      const activity=/^UPDATE users SET last_active_at=\?,inactive_after=\?,retention_check_at=\?\s+WHERE \(email=\?\) AND \(last_active_at IS NULL OR last_active_at<\?\)$/;
      assert.equal(queries.filter(sql=>activity.test(sql)).length,1,'Only the authenticated actor gets a conditional activity update');
      assert.ok(!queries.filter(sql=>!activity.test(sql)).some(sql=>/\bFROM (?:plans|jabs|planned_jabs|occurrence_overrides)\b|\b(?:INSERT|UPDATE|DELETE)\b|json_object/i.test(sql)),'No action validation, snapshot or subject write query');
    }
    assert.deepEqual(snapshot(DB.sqlite),before);
  }
});
async function okay(response,status=200){const value=await response.json();assert.equal(response.status,status,JSON.stringify(value));return value;}
test('planning creates/revises/ends plans, moves/skips/resets and adds/edits custom fields and names with atomic attributed events',async t=>{
  const {DB,call}=fixture(t),other=JSON.stringify(snapshot(DB.sqlite).jabs);
  const created=await okay(await call('plans','POST',plan),201);
  assert.equal(created.view_context.subject_revision,1);
  const revised=await okay(await call('plans/'+created.id,'PUT',{plan:{...plan,dose:.9}}));
  await okay(await call('occurrences/'+revised.id+':2030-03-20','PUT',{action:'move',date:'2030-03-21',time:'10:00'}));
  await okay(await call('occurrences/'+revised.id+':2030-03-20','PUT',{action:'skip'}));
  await okay(await call('occurrences/'+revised.id+':2030-03-20','PUT',{action:'reset'}));
  await okay(await call('plans/'+revised.id,'PUT',{action:'end'}));
  const medication=await okay(await call('medications','POST',custom),201);
  await okay(await call('medications/'+medication.id,'PUT',{...custom,halfLife:40}));
  await okay(await call('sites','POST',{name:'New site'}),201);
  await okay(await call('effects','POST',{name:'New effect'}),201);
  const events=DB.sqlite.prepare("SELECT * FROM coach_change_events WHERE user_id='a'").all();
  assert.equal(events.length,10);assert.ok(events.every(e=>e.actor_kind==='coach'&&e.actor_email==='coach@example.test'&&e.actor_label==='Dietitian'&&e.actor_ref==='C7Q2'&&e.link_ref===LINK));
  assert.ok(events.every(e=>!e.before_json.includes('user_id')&&!e.after_json.includes('user_id')));
  assert.equal(DB.sqlite.prepare("SELECT revision FROM coach_subject_versions WHERE user_id='a'").get().revision,10);
  assert.equal(JSON.stringify(snapshot(DB.sqlite).jabs),other);
  assert.equal(DB.sqlite.prepare("SELECT count(*) AS n FROM coach_change_events WHERE user_id='b'").get().n,0);
});
test('watch, prohibited write variants, foreign IDs, custom route history and done/ancestor-linked slots fail without health changes',async t=>{
  const {DB,call}=fixture(t);
  const denied=[['plans/plan','DELETE'],['occurrences/plan:2030-03-13','POST',{jab:{}}],['occurrences/plan:2030-03-13','PUT',{action:'reset'}],['medications/semaglutide','PUT',{halfLife:30,tmax:3,F:.7}],['medications/c','DELETE'],['sites','POST',{name:'Bad',position:1}],['effects','POST',{name:'Bad',active:1}],['sites/s','PUT',{name:'Bad',position:1}],['effects/e','PUT',{name:'Bad',active:1}],['jabs','POST',{}],['weights','POST',{}],['side-effects','POST',{}],['feelings/2030-03-14','PUT',{feeling:'OK'}],['appetite/2030-03-14','PUT',{hunger:'some'}],['vials','POST',{}],['settings','PUT',{}],['support','POST',{}],['delete-entries','POST',{}],['delete-account','POST',{}],['add-jab','POST',{}],['link-jabs','POST',{}]];
  const before=snapshot(DB.sqlite);
  for(const args of denied){const r=await call(...args);assert.equal(r.status,403,args[0]);assert.equal((await r.json()).code,'COACH_ACTION_DENIED');}
  assert.deepEqual(snapshot(DB.sqlite),before);
  for(const [path,body] of [['plans/foreign',{plan}],['medications/foreign',custom],['occurrences/foreign:2030-03-20',{action:'skip'}]])assert.equal((await call(path,'PUT',body)).status,404,path);
  insert(DB.sqlite,'custom_medications',{user_id:'b',id:'foreign',name:'Foreign'});
  assert.equal((await call('plans','POST',{...plan,medication_id:'foreign'})).status,400);
  assert.equal((await call('medications/c','PUT',{...custom,route:'By mouth'})).status,409);
  assert.equal((await call('occurrences/plan:2030-03-13','PUT',{action:'move',date:'2030-03-21',time:'10:00'})).status,409);
  const revised=await okay(await call('plans/plan','PUT',{plan:{...plan,start_date:'2030-03-13'}}));
  assert.equal((await call('occurrences/'+revised.id+':2030-03-13','PUT',{action:'skip'})).status,404);
  DB.sqlite.prepare('UPDATE coach_links SET can_plan=0,version=2 WHERE id=?').run(LINK);
  for(const [path,method,body] of [['plans','POST',plan],['plans/plan','PUT',{action:'end'}],['medications','POST',custom],['medications/c','PUT',custom],['sites','POST',{name:'New'}],['effects','POST',{name:'New'}],['occurrences/plan:2030-03-20','PUT',{action:'skip'}]])assert.equal((await call(path,method,body,{version:2})).status,403,path);
});
test('revocation, downgrade, revision and related-ID changes between dispatch and the write batch roll back every mutation and event',async t=>{
  for(const change of ['remove','downgrade','revision','related','logged'])await t.test(change,async t=>{
    const {DB,call}=fixture(t),batch=DB.batch.bind(DB);let count=0;
    DB.batch=async statements=>{count++;if(count===2){
      if(change==='remove')DB.sqlite.prepare('DELETE FROM coach_links WHERE id=?').run(LINK);
      if(change==='downgrade')DB.sqlite.prepare('UPDATE coach_links SET can_plan=0,version=2 WHERE id=?').run(LINK);
      if(change==='revision')insert(DB.sqlite,'coach_subject_versions',{user_id:'a',revision:1});
      if(change==='related')DB.sqlite.prepare("DELETE FROM custom_medications WHERE user_id='a' AND id='unused'").run();
      if(change==='logged')insert(DB.sqlite,'occurrence_overrides',{user_id:'a',plan_id:'plan',original_date:'2030-03-20',status:'done',logged_jab_id:'vial'});
    }return batch(statements);};
    if(change==='related')insert(DB.sqlite,'custom_medications',{user_id:'a',id:'unused',name:'Unused'});
    const r=change==='logged'?await call('occurrences/plan:2030-03-20','PUT',{action:'skip'}):await call('plans','POST',{...plan,medication_id:change==='related'?'unused':'ozempic'});
    assert.equal(r.status,change==='remove'?404:change==='downgrade'?403:409,JSON.stringify(await r.json()));
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS n FROM coach_change_events").get().n,0);
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS n FROM plans WHERE user_id='a'").get().n,1);
  });
});
test('audit insert failure rolls back; idempotency requires the same current authorized actor and exact payload',async t=>{
  const {DB,call}=fixture(t),before=snapshot(DB.sqlite);
  DB.sqlite.exec("CREATE TRIGGER fail_event BEFORE INSERT ON coach_change_events BEGIN SELECT RAISE(ABORT,'audit failed'); END");
  assert.equal((await call('plans','POST',plan)).status,500);assert.deepEqual(snapshot(DB.sqlite),before);
  DB.sqlite.exec('DROP TRIGGER fail_event');const requestId=crypto.randomUUID();
  const a=await okay(await call('plans','POST',plan,{requestId}),201),b=await okay(await call('plans','POST',plan,{requestId,revision:0}));
  assert.equal(a.id,b.id);assert.equal(DB.sqlite.prepare('SELECT count(*) AS n FROM coach_change_events').get().n,1);
  assert.equal((await call('plans','POST',{...plan,dose:1},{requestId})).status,409);
  DB.sqlite.prepare('DELETE FROM coach_links WHERE id=?').run(LINK);
  assert.equal((await call('plans','POST',plan,{requestId})).status,404);
});
test('history is projected by viewer, paginated, retained after link removal and anonymized after account deletion; v3 exports stay asymmetric',async t=>{
  const {DB,call}=fixture(t);
  for(const name of ['One','Two','Three'])await okay(await call('sites','POST',{name}),201);
  const coach=await okay(await call('coach-changes?limit=2'));assert.equal(coach.events.length,2);assert.ok(coach.next_cursor);
  assert.ok(coach.events.every(e=>e.attribution==='you (planning coach)'));
  assert.ok(!JSON.stringify(coach).includes('@example.test'));assert.ok(!JSON.stringify(coach).includes('actor_id'));
  const next=await okay(await call('coach-changes?before='+coach.next_cursor));assert.equal(next.events.length,1);assert.ok(!coach.events.some(e=>e.id===next.events[0].id));
  const own=await okay(await call('coach-changes','GET',undefined,{self:true,actor:'a@example.test'}));assert.equal(own.events[0].attribution,'Dietitian');
  const exported=await okay(await call('export/data.json','GET',undefined,{self:true,actor:'a@example.test'}));assert.equal(exported.format_version,9);assert.equal(exported.coaching.changes.length,3);
  DB.sqlite.prepare('DELETE FROM coach_links WHERE id=?').run(LINK);
  assert.equal((await call('coach-changes')).status,404);
  assert.equal((await okay(await call('coach-changes','GET',undefined,{self:true,actor:'a@example.test'}))).events.length,3);
  await okay(await call('delete-account','POST',{confirmation:'DELETE'},{self:true}));
  const deleted=await okay(await call('coach-changes','GET',undefined,{self:true,actor:'a@example.test'}));assert.ok(deleted.events.every(e=>e.attribution==='Deleted coach C7Q2'&&e.actor_email===null&&e.actor_label===null));
});
test('old self clients audit planning/custom changes and increment revisions without new request headers',async t=>{
  const {DB,call}=fixture(t),self={self:true,actor:'a@example.test'};
  await okay(await call('plans','POST',plan,self),201);await okay(await call('medications/c','PUT',custom,self));
  const rows=DB.sqlite.prepare('SELECT * FROM coach_change_events').all();assert.equal(rows.length,2);assert.ok(rows.every(e=>e.actor_kind==='owner'));
  const history=await okay(await call('coach-changes'));assert.ok(history.events.every(e=>e.attribution==='Alex (owner)'));
});
test('every forbidden inventory write is denied with valid write headers across watch/planning/downgraded and unavailable contexts',async t=>{
  const {DB,call}=fixture(t),foreign='22222222-2222-4222-8222-222222222222',removed='33333333-3333-4333-8333-333333333333',deleted='44444444-4444-4444-8444-444444444444';
  insert(DB.sqlite,'coach_links',{id:foreign,owner_id:'a',coach_id:'b',shared_name:'Other',can_plan:1,picker_code:'Z1Q2',actor_ref:'Z1Q2',created_at:NOW});
  DB.sqlite.exec('PRAGMA foreign_keys=OFF');insert(DB.sqlite,'coach_links',{id:deleted,owner_id:'deleted',coach_id:'coach',shared_name:'Gone',can_plan:1,picker_code:'G1N2',actor_ref:'G1N2',created_at:NOW});DB.sqlite.exec('PRAGMA foreign_keys=ON');
  const writes=OPERATION_INVENTORY.filter(r=>r.path.startsWith('/api/')&&!r.path.startsWith('/api/auth/')&&r.method!=='GET'&&!OPERATION_CLASSES[r.operationClass].planning);
  for(const row of writes){
    const path=row.path.slice(5).replace(':id',row.id.startsWith('medications.')?'semaglutide':row.id==='occurrences.reset-other'?'plan:2030-03-13':'record');
    const body=row.variant==='with_settings'?{name:'No',active:1}:row.id==='occurrences.reset-other'?{action:'reset'}:['link','unlink','keep'].includes(row.variant)?{action:row.variant}:{};
    for(const [role,version] of [[1,1],[0,1],[0,2]]){
      DB.sqlite.prepare('UPDATE coach_links SET can_plan=?,version=? WHERE id=?').run(role,version,LINK);
      const before=snapshot(DB.sqlite),r=await call(path,row.method,body,{version,source:row.variant==='due_card'?'due-card':undefined});assert.equal(r.status,403,row.id);assert.deepEqual(snapshot(DB.sqlite),before,row.id);
    }
    for(const context of ['coach:'+foreign,'coach:'+removed,'coach:'+deleted,'coach:bad','self, self'])assert.equal((await call(path,row.method,body,{context,source:row.variant==='due_card'?'due-card':undefined})).status,404,row.id+' '+context);
  }
  assert.ok(writes.length>40);
});
test('history ownership, exact request filters, latest attribution beyond one page and failed zero-row audit insert',async t=>{
  const {DB,call}=fixture(t);
  insert(DB.sqlite,'users',{user_id:'other-coach',email:'other@example.test'});
  insert(DB.sqlite,'coach_links',{id:'22222222-2222-4222-8222-222222222222',owner_id:'a',coach_id:'other-coach',shared_name:'Alex',can_plan:0,picker_code:'Z1Q2',actor_ref:'Z1Q2',created_at:NOW});
  const requestId=crypto.randomUUID();await okay(await call('medications/c','PUT',custom,{requestId}));
  await okay(await call('medications/c','PUT',{...custom,name:'Changed again'}));
  for(let n=0;n<51;n++)await okay(await call('sites','POST',{name:'Site '+n}),201);
  const history=await okay(await call('coach-changes'));assert.equal(history.events.length,50);assert.ok(history.next_cursor);
  const receipt=await okay(await call('coach-changes?request_id='+requestId));assert.equal(receipt.events.length,1);
  const bootstrap=await okay(await call('bootstrap')),latest=bootstrap.change_attribution.find(e=>e.entity_kind==='custom_medication'&&e.entity_id==='c');assert.equal(JSON.parse(latest.after_json).name,'Changed again');
  const other=await okay(await call('coach-changes','GET',undefined,{actor:'other@example.test',context:'coach:22222222-2222-4222-8222-222222222222'}));assert.ok(other.events.every(e=>e.attribution==='coach C7Q2'));assert.ok(!JSON.stringify(other).includes('@example.test'));
  for(const query of ['limit=0','limit=51','limit=2&limit=3','before=bad','surprise=1'])assert.equal((await call('coach-changes?'+query)).status,400,query);
  const b=await okay(await call('coach-changes?request_id='+requestId,'GET',undefined,{self:true,actor:'b@example.test'}));assert.equal(b.events.length,0);
  const before=snapshot(DB.sqlite);DB.sqlite.exec("CREATE TRIGGER ignore_event BEFORE INSERT ON coach_change_events BEGIN SELECT RAISE(IGNORE); END");
  assert.equal((await call('sites','POST',{name:'Must roll back'})).status,409);assert.deepEqual(snapshot(DB.sqlite),before);
});
