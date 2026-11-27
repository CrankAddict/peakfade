import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFixture,intent,NOW} from './api-write-fixtures.mjs';
import {IMPORT_DAYS} from '../server/daily-metrics.js';
import {metricIndex,selectMetric,effectiveWeights,METRICS} from '../public/lib/daily-metrics.js';
import {cleanupFeed} from '../server/api-feed.js';
import {historyQuery,historyProjection,attributionStatement} from '../server/change-history.js';
const day=(date='2026-11-15')=>({date,timezone:'Europe/Copenhagen',metrics:{weight:{value:180,unit:'lb'},sleep_hours:{value:7.25,unit:'h'},hrv:{value:42,unit:'ms',type:'SDNN'},resting_hr:{value:57,unit:'bpm'}}});
const push=(f,key,body=day(),headers={})=>f.call('/v1/subjects/self/imports/daily',key,{method:'PUT',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
const all=(f,table)=>f.db.sqlite.prepare('SELECT * FROM '+table).all();
test('one-key scalar import, exact conversion, preserved manual rows, identical retry and one summary',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_read:false,can_write:true}),manual=all(f,'weights');
  const first=await push(f,k.key);assert.equal(first.status,200,JSON.stringify(first.body));
  assert.equal(first.body.metrics.weight.created,1);assert.equal(first.body.source_id,'key:'+k.id);
  const rows=all(f,'daily_metric_values');assert.equal(rows.length,4);assert.equal(rows.find(r=>r.metric==='weight').value,180*0.45359237);
  assert.equal(rows[0].observed_at,null);assert.deepEqual(all(f,'weights'),manual);
  assert.equal(all(f,'api_health_audit').filter(r=>r.entity_kind==='imports').length,1);
  const scope={subject:'?',args:['owner']},attribution=(await attributionStatement(f.db,scope,NOW).all()).results;
  assert.ok(attribution.every(r=>!['metric-values','imports'].includes(r.entity_kind)));
  const query=historyQuery(f.db,scope,new URL('https://example.test/history'),NOW),events=(await query.statement.all()).results;
  assert.equal(events.filter(r=>r.entity_kind==='imports').length,1);assert.equal(events.filter(r=>r.entity_kind==='metric-values').length,0);
  const revision=all(f,'api_subject_state')[0].revision,history=all(f,'api_health_audit');
  const again=await push(f,k.key);assert.equal(again.status,200);assert.equal(again.body.metrics.weight.unchanged,1);
  assert.deepEqual(all(f,'api_health_audit'),history);assert.equal(all(f,'api_subject_state')[0].revision,revision);
  assert.equal(again.body.usage.used,first.body.usage.used+1);
});
test('optional receipt replays counts, conflicts on body, and does not bypass revocation',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true}),headers={'Idempotency-Key':intent()};
  const one=await push(f,k.key,day(),headers),two=await push(f,k.key,day(),headers);
  assert.equal(one.status,200);assert.equal(two.status,200);assert.equal(two.body.replayed,true);assert.deepEqual(two.body.metrics,one.body.metrics);
  assert.equal((await push(f,k.key,day('2026-11-14'),headers)).status,409);
  f.db.sqlite.prepare('UPDATE api_grants SET revoked_at=? WHERE id=?').run(NOW,k.id);
  assert.equal((await push(f,k.key,day(),headers)).status,401);
});
test('same-source same-type HRV updates, different type conflicts without partial writes',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true});assert.equal((await push(f,k.key)).status,200);
  const value=day();value.metrics.hrv.value=43;assert.equal((await push(f,k.key,value)).status,200);
  const before=all(f,'daily_metric_values');value.metrics.hrv.type='RMSSD';value.metrics.weight.value=190;
  const bad=await push(f,k.key,value);assert.equal(bad.status,409);assert.equal(bad.body.error.code,'hrv_type_conflict');assert.deepEqual(all(f,'daily_metric_values'),before);
});
for(const [name,change,status] of [
  ['null',v=>v.metrics.weight=null,400],['unknown metric',v=>v.metrics.temperature={value:1,unit:'C'},400],
  ['unit',v=>v.metrics.weight.unit='g',422],['bounds',v=>v.metrics.weight={value:19,unit:'kg'},422],
  ['sleep below zero',v=>v.metrics.sleep_hours.value=-1,422],['resting HR zero',v=>v.metrics.resting_hr.value=0,422],['negative HRV',v=>v.metrics.hrv.value=-1,422],
  ['Manual claim',v=>v.source_id='manual',400],['source label',v=>v.source='Garmin',400],
  ['extra metric field',v=>v.metrics.hrv.advice='anything',400],['sleep stages',v=>v.metrics.sleep_stages={},400],
  ['removed metric',v=>v.metrics.sleep_score={value:81,unit:'score',scale_max:100},400],
  ['null observation',v=>v.observed_at=null,422],['NaN JSON null',v=>v.metrics.hrv.value=NaN,422],
  ['wrong wake day',v=>v.observed_at='2026-11-14T08:00:00Z',422],
])test('reject '+name+' atomically',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true}),value=day();change(value);
  const result=await push(f,k.key,value);assert.equal(result.status,status,JSON.stringify(result.body));assert.equal(all(f,'daily_metric_values').length,0);assert.equal(all(f,'metric_sources').length,0);
});
test('90-day bound and all-or-nothing batch with late bad day',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true});
  const days=Array.from({length:IMPORT_DAYS},(_,i)=>day(new Date(NOW-i*86400000).toISOString().slice(0,10)));
  const bad=structuredClone(days);bad.at(-1).metrics.sleep_hours.value=25;
  assert.equal((await push(f,k.key,{days:bad})).status,422);assert.equal(all(f,'daily_metric_values').length,0);
  assert.equal((await push(f,k.key,{days:[...days,day('2026-01-01')]})).status,400);
  const good=await push(f,k.key,{days});assert.equal(good.status,200,JSON.stringify(good.body));assert.equal(all(f,'daily_metric_values').length,IMPORT_DAYS*4);
  assert.equal(all(f,'api_health_audit').filter(r=>r.entity_kind==='imports').length,1);
});
test('W7 retains the design 64 KiB streamed body cap independently of the C write cap',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true}),json=JSON.stringify(day());
  const send=size=>f.call('/v1/subjects/self/imports/daily',k.key,{method:'PUT',headers:{'Content-Type':'application/json'},body:json+' '.repeat(size-json.length)});
  assert.equal((await send(65537)).status,413);assert.equal(all(f,'daily_metric_values').length,0);
  assert.equal((await send(65536)).status,200);
});
test('zero HRV and zero/24-hour sleep are valid recorded values',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true}),value=day();value.metrics.hrv.value=0;value.metrics.sleep_hours.value=0;
  assert.equal((await push(f,k.key,value)).status,200);assert.equal(all(f,'daily_metric_values').find(r=>r.metric==='hrv').value,0);
  assert.equal(all(f,'daily_metric_values').find(r=>r.metric==='sleep_hours').value,0);
  value.metrics.sleep_hours.value=24;assert.equal((await push(f,k.key,value)).status,200);
  assert.equal(all(f,'daily_metric_values').find(r=>r.metric==='sleep_hours').value,24);
});
test('alternatives, Manual first, main source and connection order are explicit (140a)',()=>{
  const value=(source,value)=>({id:source,source_id:source,source_kind:'api_key',source_label:source,metric:'hrv',local_date:'2026-11-15',value,unit:'ms',hrv_type:'SDNN'});
  const data={settings:{timezone:'Europe/Copenhagen'},weights:[],metric_sources:[{id:'b',kind:'api_key',label:'b',created_at:1},{id:'a',kind:'api_key',label:'a',created_at:2}],daily_metric_values:[value('a',1),value('b',2)]};
  const first=selectMetric(metricIndex(data),'2026-11-15','hrv');assert.equal(first.status,'recorded');assert.equal(first.effective.value,2);assert.deepEqual(first.alternatives.map(r=>r.source_id),['b','a']);
  data.metric_preferences=METRICS.map(metric=>({metric,source_id:'a',updated_at:3}));assert.equal(selectMetric(metricIndex(data),'2026-11-15','hrv').effective.value,1);
  assert.equal(selectMetric(metricIndex(data),'2026-11-14','hrv').effective,null);assert.equal(selectMetric(metricIndex(data),'2026-11-14','hrv').status,'not_recorded');
  data.daily_metric_values.push({...value('manual',3),source_kind:'manual'});assert.equal(selectMetric(metricIndex(data),'2026-11-15','hrv').effective.value,3);
});
test('aggregate change polling sees imports and identical pushes remain quiet',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true}),initial=await f.call('/v1/changes',k.key);
  await push(f,k.key);
  const changed=await f.call('/v1/changes?cursor='+encodeURIComponent(initial.body.next_cursor),k.key);assert.equal(changed.status,200);
  assert.ok(changed.body.events.some(e=>e.entity.kind==='metrics'));
  await push(f,k.key);
  const quiet=await f.call('/v1/changes?cursor='+encodeURIComponent(changed.body.next_cursor),k.key);assert.equal(quiet.status,200);assert.deepEqual(quiet.body.events,[]);
});
for(let bits=0;bits<8;bits++)test('independent R/W/D combination '+bits+' for W7 W8 D2 and Manual metrics',async t=>{
  const f=writeFixture(t),seed=await f.key('owner',{can_write:true,can_delete:true});const imported=await push(f,seed.key);
  const manualBody={date:'2026-11-13',timezone:'Europe/Copenhagen',metric:'sleep_hours',value:7,unit:'h'};
  assert.equal((await f.save(seed.key,'records/metrics',manualBody,{token:await f.version(seed.key)})).status,200);
  const manual=f.db.sqlite.prepare("SELECT id FROM daily_metric_values WHERE source_id='manual'").get();
  const k=await f.key('owner',{can_read:bits===0||!!(bits&1),can_write:!!(bits&2),can_delete:!!(bits&4)});
  if(bits===0)f.db.sqlite.prepare('UPDATE api_grants SET can_read=0 WHERE id=?').run(k.id);
  const expected=bits&2?200:403;
  assert.equal((await push(f,k.key,day('2026-11-14'))).status,expected);
  assert.equal((await f.save(k.key,'metric-preferences/main',{source_id:imported.body.source_id},{method:'PUT',token:await f.version(k.key)})).status,expected);
  assert.equal((await f.save(k.key,'records/metrics',{date:'2026-11-14',timezone:'Europe/Copenhagen',metric:'sleep_hours',value:8,unit:'h'},{token:await f.version(k.key)})).status,expected);
  assert.equal((await f.save(k.key,'records/metrics/'+manual.id,{...manualBody,value:8},{method:'PUT',token:await f.version(k.key)})).status,expected);
  assert.equal((await f.save(k.key,'metrics/'+imported.body.source_id+'/weight/2026-11-15',{}, {method:'DELETE',token:await f.version(k.key)})).status,bits&4?200:403);
});
test('main source switch invalidates feed, connection order counts before a choice, and Manual cannot edit imports',async t=>{
  const f=writeFixture(t),a=await f.key('owner',{can_write:true,can_delete:true}),b=await f.key('owner',{can_write:true});
  const one=await push(f,a.key),two=await push(f,b.key);
  // Both sources were first connected at the same instant here, so the id breaks the tie.
  const [firstId,secondId]=[one.body.source_id,two.body.source_id].sort();
  let read=await f.call('/v1/subjects/self/snapshot?date=2026-11-15&context_days=1',a.key);
  assert.equal(read.status,200,JSON.stringify(read.body));const hrv=read.body.data.daily_metrics.find(r=>r.metric==='hrv');
  assert.equal(hrv.status,'recorded');assert.equal(hrv.effective.source_id,firstId);assert.equal(read.body.data.main_source,null);
  const cursor=read.body.changes_cursor;
  assert.equal((await f.save(a.key,'metric-preferences/main',{source_id:secondId},{method:'PUT',token:await f.version(a.key)})).status,200);
  read=await f.call('/v1/subjects/self/changes?cursor='+encodeURIComponent(cursor),a.key);assert.equal(read.status,200);
  assert.ok(read.body.events.some(e=>e.entity.kind==='metric-preferences'&&e.entity.id==='main'));
  read=await f.call('/v1/subjects/self/period?from=2026-11-14&to=2026-11-15',a.key);assert.equal(read.status,200);
  assert.equal(read.body.data.days[0].measurements.hrv.effective,null);
  assert.equal(read.body.data.days[1].measurements.hrv.effective.source_id,secondId);assert.equal(read.body.data.main_source.source_id,secondId);
  const row=all(f,'daily_metric_values').find(r=>r.metric==='hrv');
  const edit=await f.save(a.key,'records/metrics/'+row.id,{date:row.local_date,timezone:row.timezone,metric:'hrv',value:45,unit:'ms',type:'SDNN'},{method:'PUT',token:await f.version(a.key)});
  assert.equal(edit.status,404);
});
test('R5 filters, coach alternatives with permission, and coach import/preference/delete refusal',async t=>{
  const f=writeFixture(t),a=await f.key('owner',{can_write:true}),b=await f.key('owner',{can_write:true});
  const one=await push(f,a.key);await push(f,b.key);
  const rows=await f.call('/v1/subjects/self/records/metrics?metric=weight&source_id='+encodeURIComponent(one.body.source_id),a.key);
  assert.equal(rows.status,200);assert.equal(rows.body.data.length,1);
  assert.equal(rows.body.data[0].source_id,one.body.source_id);
  const link=f.link(),coach=await f.key('coach',{can_write:true,can_delete:true,people:['coach:'+link]}),path='/v1/subjects/'+encodeURIComponent('coach:'+link);
  const read=await f.call(path+'/snapshot?date=2026-11-15&context_days=1',coach.key);assert.equal(read.status,200);
  assert.equal(read.body.data.daily_metrics.find(r=>r.metric==='hrv').alternatives.length,2);
  for(const [method,suffix,body] of [['PUT','imports/daily',day()],['PUT','metric-preferences/main',{source_id:one.body.source_id}],['DELETE','metrics/'+one.body.source_id+'/hrv/2026-11-15',{}]]){
    const result=await f.call(path+'/'+suffix,coach.key,{method,headers:{'Content-Type':'application/json','Idempotency-Key':intent()},body:JSON.stringify(body)});assert.equal(result.status,403);
  }
  f.db.sqlite.prepare('UPDATE coach_api_permissions SET allow_api=0 WHERE link_id=?').run(link);
  assert.equal((await f.call(path+'/records/metrics',coach.key)).status,404);
});
test('revoked key before commit and late audit error roll back every value and receipt',async t=>{
  for(const scenario of ['revoke','audit']){
    const f=writeFixture(t),k=await f.key('owner',{can_write:true}),batch=f.db.batch.bind(f.db);let injected=false;
    f.db.batch=async statements=>{
      if(!injected&&statements.some(s=>s.sql.startsWith('INSERT INTO api_write_context'))){injected=true;
        if(scenario==='revoke')f.db.sqlite.prepare('UPDATE api_grants SET revoked_at=? WHERE id=?').run(NOW,k.id);
        else f.db.sqlite.exec("CREATE TRIGGER fail_import BEFORE INSERT ON api_health_audit WHEN NEW.entity_kind='imports' BEGIN SELECT RAISE(ABORT,'late audit'); END;");
      }return batch(statements);
    };
    const result=await push(f,k.key);assert.ok([401,503].includes(result.status),JSON.stringify(result.body));
    for(const table of ['metric_sources','daily_metric_values','api_health_audit','api_write_receipts','api_write_context'])assert.equal(all(f,table).length,0,table);
  }
});
test('sleep end date over midnight and both DST folds have one daily identity',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true});
  const body={date:'2026-10-25',timezone:'Europe/Copenhagen',observed_at:'2026-10-25T00:30:00Z',metrics:{sleep_hours:{value:7,unit:'h'}}};
  assert.equal((await push(f,k.key,body)).status,200);body.observed_at='2026-10-25T01:30:00Z';assert.equal((await push(f,k.key,body)).status,200);
  assert.equal(all(f,'daily_metric_values').length,1);
  body.date='2026-10-26';body.observed_at='2026-10-25T23:30:00Z';assert.equal((await push(f,k.key,body)).status,200);
  assert.equal(all(f,'daily_metric_values').length,2);
});
test('rename keeps source and name-at-time history; D2 expiry removes all old values',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true,can_delete:true}),one=await push(f,k.key);
  f.db.sqlite.prepare("UPDATE api_grants SET name='Morning Shortcut',version=version+1 WHERE id=?").run(k.id);
  const noop=await push(f,k.key);assert.equal(noop.body.metrics.weight.unchanged,1);assert.equal(all(f,'api_health_audit').filter(r=>r.entity_kind==='imports').length,1);
  const revised=day();revised.metrics.weight.value=181;
  const two=await push(f,k.key,revised);assert.equal(two.body.source_id,one.body.source_id);assert.equal(all(f,'metric_sources').length,1);
  assert.equal(all(f,'daily_metric_values').find(r=>r.metric==='weight').source_label,'Morning Shortcut');
  const removed=await f.save(k.key,'metrics/'+one.body.source_id+'/weight/2026-11-15',{}, {method:'DELETE',token:await f.version(k.key)});assert.equal(removed.status,200);
  assert.equal(all(f,'daily_metric_values').length,3);assert.equal(all(f,'weights').length,1);
  const audit=all(f,'api_health_audit').filter(r=>r.entity_kind==='metrics'||r.entity_kind==='metric-values').filter(r=>r.deleted_values_expire_at!==null);
  assert.equal(audit.length,3);assert.ok(audit.every(r=>r.deleted_values_expire_at===NOW+30*86400000));
  const query=historyQuery(f.db,{subject:'?',args:['owner']},new URL('https://example.test/changes'),NOW+30*86400000);
  const masked=historyProjection((await query.statement.all()).results,50).events.find(e=>e.entity_kind==='metrics');
  assert.equal(masked.purged,1);assert.equal(masked.before_json,null);assert.equal(masked.after_json,null);assert.equal(masked.identity_json,null);
  await cleanupFeed(f.db,NOW+30*86400000);
  assert.ok(all(f,'api_health_audit').filter(r=>r.deleted_values_expire_at!==null).every(r=>r.before_json===null&&r.after_json===null));
});
test('source day/timezone corrections require delete then write, without copying an observed instant',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true,can_delete:true});
  const value={date:'2026-11-15',timezone:'UTC',observed_at:'2026-11-15T23:30:00Z',metrics:{weight:{value:81,unit:'kg'}}};
  const initial=await push(f,k.key,value);assert.equal(initial.status,200);
  assert.equal((await push(f,k.key,{...value,timezone:'Europe/London'})).status,409);
  assert.equal((await push(f,k.key,{...value,date:'2026-11-16',timezone:'Europe/Copenhagen'})).status,409);
  assert.equal(all(f,'daily_metric_values').length,1);
  assert.equal((await f.save(k.key,'metrics/'+initial.body.source_id+'/weight/2026-11-15',{}, {method:'DELETE',token:await f.version(k.key)})).status,200);
  assert.equal((await push(f,k.key,{...value,date:'2026-11-16',timezone:'Europe/Copenhagen'})).status,200);
  assert.equal(all(f,'daily_metric_values').length,1);
});
test('owner export keeps original weights and new schema; entry/account deletion cover the new tables',async t=>{
  const f=writeFixture(t),k=await f.key('owner',{can_write:true});
  // The main source is kept in every measurement's preference row (four rows).
  const result=await push(f,k.key);await f.save(k.key,'metric-preferences/main',{source_id:result.body.source_id},{method:'PUT',token:await f.version(k.key)});
  const exported=await f.call('/v1/subjects/self/exports/json',k.key);assert.equal(exported.status,200,JSON.stringify(exported.body));
  assert.equal(exported.body.data.content.format_version,9);assert.equal(exported.body.data.content.tables.daily_metric_values.length,4);
  const csv=await f.call('/v1/subjects/self/exports/daily-metrics.csv',k.key);assert.equal(csv.status,200);assert.match(csv.body.data.content,/SDNN/);
  const link=f.link(),coach=await f.key('coach',{people:['coach:'+link]}),shared=await f.call('/v1/subjects/'+encodeURIComponent('coach:'+link)+'/exports/json',coach.key);
  assert.equal(shared.status,200);assert.equal(shared.body.data.content.tables.daily_metric_values.length,4);assert.equal(shared.body.data.content.tables.metric_preferences.length,4);
  assert.doesNotMatch(JSON.stringify(shared.body.data.content),/grant_id|actor_id|api_grants|account_email|api_key_secrets/);
  const erased=await f.mutate('delete-entries','POST',{confirmation:'DELETE'});assert.equal(erased.status,200,JSON.stringify(erased.body));
  assert.equal(all(f,'daily_metric_values').length,0);assert.equal(all(f,'metric_sources').length,1);assert.equal(all(f,'metric_preferences').length,4);
  assert.equal(all(f,'api_health_audit').length,0);
  const account=await f.mutate('delete-account','POST',{confirmation:'DELETE'});assert.equal(account.status,200);
  for(const table of ['daily_metric_values','metric_sources','metric_preferences'])assert.equal(all(f,table).length,0);
});
