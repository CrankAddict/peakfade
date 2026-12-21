import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApp } from '../server/worker.js';
import { OPERATION_INVENTORY, OPERATION_CLASSES } from '../server/operation-inventory.js';
import { COACH_COLUMNS } from '../server/subject-reads.js';
import { populated0017, insert, NOW, snapshot,currentRetention } from './coach-fixtures.mjs';
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',FOREIGN='33333333-3333-4333-8333-333333333333',MISSING='44444444-4444-4444-8444-444444444444',DELETED='55555555-5555-4555-8555-555555555555';
function fixture(t){
  const DB=populated0017(t);DB.sqlite.exec(readFileSync(new URL('../migrations/0018_coach_access.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0019_reminders.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0020_account_email.sql',import.meta.url),'utf8'));
  insert(DB.sqlite,'users',{user_id:'coach',email:'coach@example.test'});
  currentRetention(DB);
  insert(DB.sqlite,'settings',{user_id:'coach',timezone:'UTC',theme:'light',setup_completed_at:'2030-01-01'});
  const link=(id,owner_id,coach_id,code,can_plan)=>insert(DB.sqlite,'coach_links',{id,owner_id,coach_id,shared_name:owner_id==='a'?'Alex':'Sam',private_label:'OWNER PRIVATE',can_plan,picker_code:code,actor_ref:code,created_at:NOW});
  link(A,'a','coach','K4P8',0);link(B,'b','coach','R9M3',1);link(FOREIGN,'a','b','Z1Q2',0);
  insert(DB.sqlite,'coach_link_preferences',{link_id:A,coach_rename:'Alex, running group'});
  // Deliberately orphaned test relationship models a stale/deleted account
  // even if an external store failed to enforce FK cascading.
  DB.sqlite.exec('PRAGMA foreign_keys=OFF');link(DELETED,'deleted','coach','D1E2',0);DB.sqlite.exec('PRAGMA foreign_keys=ON');
  // dose-enable-1: this database predates migration 0041, which the switch-on Worker needs (DEPLOY.md), so the switch is off.
  const app=createApp({authenticate:async()=>({email:'coach@example.test',verified:true}),now:()=>NOW,coachFetch:async()=>{throw new Error('Unexpected email');},combinationEnabled:false});
  const call=(path,method='GET',body,context,source)=>app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{...(context===undefined?{}:{'X-Peakfade-Context':context}),...(source?{'X-Peakfade-Source':source}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB});
  return {DB,app,call};
}
function sample(row){
  const resource=row.path.split('/')[2],ids={'check-ins':'checkin',jabs:'pen',weights:'w','side-effects':'e',effects:'e',vials:'pen',feelings:'2030-03-13',appetite:'2030-03-13',plans:'plan',occurrences:'plan:2030-03-13','phase-texts':'c',medications:row.variant==='built_in'?'semaglutide':'c'};
  let path=row.path.slice(5).replace(':id',ids[resource]??A),body=row.method==='GET'?undefined:{};
  if(resource==='occurrences'&&!row.path.endsWith(':id'))path+='?from=2030-03-01T00:00:00Z&to=2030-04-01T00:00:00Z';
  if(resource==='appetite'&&body)body=row.variant==='delete'?{hunger:null,cravings:null}:{hunger:'some'};
  if(row.variant==='archive')body={active:0};
  if(row.variant==='name_only')body={name:'New name'};
  if(resource==='occurrences'&&row.method==='PUT')body={action:row.variant.startsWith('reset')?'reset':row.variant};
  if(row.id==='plans.end')body={action:'end'};
  if(row.variant==='quick')body={mode:'quick'};
  return {path,body,source:row.variant==='due_card'?'due-card':undefined};
}
test('complete HTTP matrix: every implemented variant against self, watch, planning without write headers, foreign, removed, deleted-account, malformed and duplicate contexts',async t=>{
  const {DB,call}=fixture(t),before=snapshot(DB.sqlite);
  const variants=OPERATION_INVENTORY.filter(r=>r.implemented&&r.path.startsWith('/api/')&&!r.path.startsWith('/api/auth/'));
  for(const row of variants){
    const {path,body,source}=sample(row);
    const readStatus=row.id==='measurements.read'?400:/^(feelings|appetite)\./.test(row.id)?410:200;
    const planning=row.operationClass==='subject_read'?readStatus:OPERATION_CLASSES[row.operationClass].planning&&!row.id.startsWith('occurrences.reset')?400:403;
    for(const [context,expected] of [[`coach:${A}`,row.operationClass==='subject_read'?readStatus:403],[`coach:${B}`,planning],[`coach:${FOREIGN}`,404],[`coach:${MISSING}`,404],[`coach:${DELETED}`,404],['coach:bad',404],['self, self',404]]){
      const response=await call(path,row.method,body,context,source),value=await response.json();
      assert.equal(response.status,expected,`${row.id} ${context}: ${JSON.stringify(value)}`);
      assert.equal(response.headers.get('Cache-Control'),'no-store');
      // i18n-4-2: a 400 is no coach code; a write without its headers gives the refusal's own code (reload_shared).
      // i18n-4-2b: so do the measurement reads' 400 (measurement_days) and the daily check-ins' 410 (check_ins_moved).
      if([400,410].includes(expected))assert.ok([undefined,'reload_shared','measurement_days','check_ins_moved'].includes(value.code),row.id+' '+context+' '+value.code);
      else if(expected>=400)assert.equal(value.code,expected===403?'COACH_ACTION_DENIED':'COACH_CONTEXT_UNAVAILABLE',row.id+' '+context);
      else assert.equal(value.view_context.id,context);
    }
  }
  assert.deepEqual(snapshot(DB.sqlite),before,'all coach reads and denials preserve every stored row');
  // Valid self dispatch remains available, with/without an explicit selector.
  for(const row of variants){
    const {path,body,source}=sample(row);
    for(const context of [undefined,'self']){
      const response=await call(path,row.method,body,context,source),value=await response.json().catch(()=>({}));
      assert.ok(!['COACH_CONTEXT_UNAVAILABLE','COACH_ACTION_DENIED'].includes(value.code),row.id);
      assert.notEqual(response.status,500,row.id+' '+JSON.stringify(value));
    }
  }
});
test('coach bootstrap uses an explicit health/settings projection, exact subject interpretation and no transitive access',async t=>{
  const {DB,call}=fixture(t);DB.sqlite.prepare("UPDATE jabs SET notes='A complete health note' WHERE user_id='a'").run();
  const response=await call('bootstrap','GET',undefined,'coach:'+A),data=await response.json();
  assert.equal(response.status,200);assert.deepEqual(Object.keys(data.settings).sort(),[...COACH_COLUMNS.settings.split(','),'level_average'].sort());
  assert.equal(data.settings.timezone,'Europe/Copenhagen');assert.ok(data.jabs.every(j=>j.notes==='A complete health note'));
  const serialized=JSON.stringify(data);for(const secret of ['account_email','auth_mode','setup_completed_at','theme','user_id','owner_id','coach_id','private_label','OWNER PRIVATE','support_messages','legacy_jab_links','check_in_saves','PRIVATE-CHECKIN-RECEIPT','coach_links','@example.test'])assert.ok(!serialized.includes(secret),secret);
  assert.deepEqual(data.view_context,{id:'coach:'+A,shared_name:'Alex',coach_rename:'Alex, running group',picker_code:'K4P8',role:'watch',link_version:1,subject_revision:0,checked_at:NOW});
  for(const name of ['jabs','sites','weights','side_effects','effect_types','vials','check_ins','jab_supply_uses'])for(const row of data[name])assert.deepEqual(Object.keys(row).sort(),COACH_COLUMNS[name].split(',').concat(['jabs','vials'].includes(name)?['dose_unit']:[]).sort());
  assert.equal(data.plans[0].jab_notes,'Kept plan notes');assert.deepEqual(data.plans[0].steps,[{from_date:'2030-03-20',dose:.9}]);
  assert.equal((await call('following','GET',undefined,'coach:'+A)).status,403);
  assert.equal((await call('coach-changes','GET',undefined,'coach:'+A)).status,200);
  const self=await (await call('bootstrap')).json();assert.equal(self.account_email,'coach@example.test');assert.equal(self.settings.theme,'light');
});
test('Watch and planning graphs use the viewer preference while sharing the subject clock',async t=>{
  const {DB,call}=fixture(t);
  const res=await call('settings','PUT',{level_average:'on'},'self');assert.equal(res.status,200);
  for(const link of [A,B])for(const path of ['bootstrap','settings']){
    const r=await call(path,'GET',undefined,'coach:'+link);assert.equal(r.status,200);
    const body=await r.json(),s=body.settings??body;assert.equal(s.level_average,'on');assert.equal(s.timezone,'Europe/Copenhagen');
  }
  assert.deepEqual(DB.sqlite.prepare("SELECT DISTINCT level_average FROM settings WHERE user_id IN ('a','b')").all().map(r=>r.level_average),['off']);
});
test('cross-subject IDs and identical child keys stay scoped; related models never leak',async t=>{
  const {DB,call}=fixture(t);
  DB.sqlite.prepare("UPDATE plan_steps SET dose=17 WHERE user_id='b'").run();
  DB.sqlite.prepare("UPDATE plan_jab_details SET notes='B private plan' WHERE user_id='b'").run();
  insert(DB.sqlite,'weights',{user_id:'b',id:'b-only',occurred_at:'2030-03-01T00:00:00Z',kg:100,notes:'B only'});
  insert(DB.sqlite,'custom_medications',{user_id:'b',id:'b-only',name:'B custom',route:'Injection'});
  for(const path of ['weights/b-only','plans/b-only','occurrences/b-only:2030-03-13','phase-texts/b-only'])assert.equal((await call(path,'GET',undefined,'coach:'+A)).status,404,path);
  const a=await(await call('plans/plan','GET',undefined,'coach:'+A)).json(),b=await(await call('plans/plan','GET',undefined,'coach:'+B)).json();
  assert.equal(a.jab_notes,'Kept plan notes');assert.equal(a.steps[0].dose,.9);assert.equal(b.jab_notes,'B private plan');assert.equal(b.steps[0].dose,17);
  assert.equal((await call('weights/b-only','GET',undefined,'coach:'+B)).status,200);
  const aMeds=await(await call('medications','GET',undefined,'coach:'+A)).json();assert.ok(!aMeds.choices.some(m=>m.id==='b-only'));
});
test('timed check-ins expose only health columns in both roles and never expose receipt routes or foreign entries',async t=>{
  const {DB,call}=fixture(t);
  DB.sqlite.prepare("UPDATE check_ins SET readiness='low' WHERE user_id='b'").run();
  DB.sqlite.prepare("UPDATE check_ins SET id='only-b' WHERE user_id='b'").run();
  for(const [link,id,readiness] of [[A,'checkin','high'],[B,'only-b','low']]){
    for(const path of ['bootstrap','check-ins','check-ins/'+id]){
      const r=await call(path,'GET',undefined,'coach:'+link),data=await r.json();assert.equal(r.status,200);
      const text=JSON.stringify(data);assert.ok(text.includes(readiness));
      assert.doesNotMatch(text,/legacy_jab_links|check_in_saves|PRIVATE-CHECKIN-RECEIPT|fingerprint|user_id|@example/);
    }
    for(const path of ['check_in_saves','check-in-saves','check-in-saves/receipt'])assert.equal((await call(path,'GET',undefined,'coach:'+link)).status,404);
    assert.equal((await call('export/check-ins.csv','GET',undefined,'coach:'+link)).status,403);
  }
  assert.equal((await call('check-ins/only-b','GET',undefined,'coach:'+A)).status,404);
});
test('revocation between dispatch and batch fails the read guard; nearby live link still reads',async t=>{
  const {DB,call}=fixture(t),batch=DB.batch.bind(DB);let revoke=true;
  DB.batch=async statements=>{if(revoke){revoke=false;DB.sqlite.prepare('DELETE FROM coach_links WHERE id=?').run(A);}return batch(statements);};
  const response=await call('bootstrap','GET',undefined,'coach:'+A);assert.equal(response.status,404);assert.equal((await response.json()).code,'COACH_CONTEXT_UNAVAILABLE');
  assert.equal((await call('bootstrap','GET',undefined,'coach:'+B)).status,200);
  const unavailable=await call('appetite/not-a-date','GET',undefined,'coach:'+A);assert.equal(unavailable.status,404);assert.equal((await unavailable.json()).code,'COACH_CONTEXT_UNAVAILABLE');
  assert.equal((await call('appetite/not-a-date','GET',undefined,'coach:'+B)).status,410);
});
test('duplicate, conflicting and nested selectors never fall back; missing header remains self',async t=>{
  const {call}=fixture(t);
  for(const context of ['','SELF','self, coach:'+A,'coach:'+A+', coach:'+A,'coach:AAAAAAAA-1111-4111-8111-111111111111'])assert.equal((await call('bootstrap','GET',undefined,context)).status,404);
  for(const path of ['bootstrap?subject_id=a','bootstrap?context=self&context=coach:'+A,'settings?owner_id=a'])assert.equal((await call(path)).status,400);
  assert.equal((await call('plans','POST',{plan:{owner_id:'a'}})).status,400);
  assert.equal((await call('bootstrap')).status,200);
});
test('auth endpoints classify centrally and reject contexts without resolving any subject',async()=>{
  const app=createApp(),DB={prepare(){throw new Error('Auth context must not read DB');}};
  for(const row of OPERATION_INVENTORY.filter(r=>r.operationClass==='session'&&r.path.startsWith('/api/'))){
    for(const [value,status] of [...[A,B,FOREIGN,MISSING,DELETED].map(id=>['coach:'+id,403]),['self, self',404],['coach:bad',404]]){
      const response=await app.fetch(new Request('https://peakfade.test'+row.path,{method:'POST',headers:{'Content-Type':'application/json','X-Peakfade-Context':value},body:'{}'}),{DB,AUTH_MODE:'own'});assert.equal(response.status,status,row.id);
    }
  }
});
