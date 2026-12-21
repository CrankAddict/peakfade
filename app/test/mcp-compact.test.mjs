import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpFixture,NOW,intent } from './mcp-fixtures.mjs';
import { populateDense } from '../scripts/api-benchmark-support.mjs';
import { seedDailyHistory } from './api-import-round2-fixtures.mjs';
import { allPages } from './mcp-page-fixtures.mjs';
import { decodeCompact,assertInsightMapping } from './mcp-compact-fixtures.mjs';
import { compactMetric,compactInsight } from '../server/mcp-compact.js';
const rights=['can_read','can_write','can_delete'];
test('compact default daily fits one call; include selects only requested health sections',async t=>{
  const f=await mcpFixture(t);populateDense(f.db.sqlite,'owner',NOW);seedDailyHistory(f.db,{days:365});const c=await f.connect({bits:rights});
  const pages=await allPages(f,c.access_token,'get_daily_insight',{});assert.equal(pages.length,1);assert.equal(pages[0].partial_page,false);
  for(const include of [['metrics'],['doses'],['check_ins','side_effects'],['estimates'],['records']]){
    const result=await allPages(f,c.access_token,'get_daily_insight',{include});
    for(const p of result){const d=decodeCompact(p).data;for(const day of d.days)for(const key of ['metrics','doses','check_ins','side_effects','estimates'])if(!include.includes(key))assert.equal(day[key],undefined,key);}
  }
});
test('all compact tools reject unknown, empty, duplicate and non-array include before data work',async t=>{
  const f=await mcpFixture(t),c=await f.connect();
  for(const name of ['get_daily_insight','get_period_insight','get_changes','get_waiting_doses','export_records'])for(const include of [[],['unknown'],['metrics','metrics'],'metrics',[null]]){
    const r=await f.tool(c.access_token,name,{include});assert.equal(r.body.error.code,-32602);assert.equal(f.rows('api_health_audit').length,0);
  }
  assert.equal((await f.tool(c.access_token,'export_records',{format:'weights.csv',include:['metrics']})).body.error.code,-32602);
});
test('compact source rules preserve differing originals, notes, zero values and HRV type; no preference field (140a)',()=>{
  const a={id:'a',source_id:'manual',source_kind:'manual',source_label:'Manual',value:0,unit:'ms',hrv_type:'SDNN',observed_at:null},b={...a,id:'b',source_id:'device',source_kind:'api_key',source_label:'Device'};
  let value=compactMetric({effective:b,alternatives:[b],status:'recorded'},{write:true});assert.equal(value.value,0);assert.equal(value.hrv_type,'SDNN');assert.equal(value.source_label,undefined);assert.equal(value.alternatives,undefined);assert.equal(value.id,undefined);assert.equal(value.source_id,'device');
  value=compactMetric({effective:a,alternatives:[structuredClone(a),{...b,original_value:9,original_unit:'other',notes:'kept note'}],status:'recorded'},{write:true});assert.equal(value.alternatives,undefined);assert.equal(value.equal_sources.length,1);assert.equal(value.equal_sources[0].original_value,9);assert.equal(value.equal_sources[0].notes,'kept note');
  value=compactMetric({effective:a,alternatives:[a,{...b,hrv_type:'RMSSD'}],status:'recorded'},{write:true});assert.equal(value.alternatives[0].hrv_type,'RMSSD');assert.equal(value.source_label,'Manual');
  // A second automatic value is an alternative with its label; nothing names a preference.
  const c={...b,id:'c',source_id:'ring',source_label:'Ring',value:4};
  value=compactMetric({effective:b,alternatives:[b,c],status:'recorded'},{write:true});assert.equal(value.source_label,'Device');assert.equal(value.alternatives[0].source_label,'Ring');assert.equal(value.preferred_source_id,undefined);
  assert.equal(compactMetric({effective:null,alternatives:[],status:'not_recorded'},{write:true}),undefined);
});
test('referenced plan chains close completely without adding unrelated catalog records',()=>{
  const plans=Array.from({length:7},(_,i)=>({id:'p'+i,...(i?{replaces_id:'p'+(i-1)}:{}),dose:i+1}));
  const data=compactInsight({range:{timezone:'UTC'},days:[],reminder_plan_settings:[{plan_id:'p6',enabled:1}],plans:[...plans,{id:'unused',dose:99}]},{write:true});
  assert.equal(data.references.plans.length,7);assert.ok(!data.references.plans.some(p=>p.id==='unused'));
});
test('compact date-only observations have no invented time; source zone exceptions survive',async t=>{
  const f=await mcpFixture(t),c=await f.connect({bits:rights}),k=await f.key('owner',{can_write:true});
  f.db.sqlite.exec("UPDATE weights SET date_only=1,entry_date='2026-11-16',timezone='America/New_York',entry_timezone='America/New_York',notes='date-only note' WHERE id='weight'");
  const args={from:'2026-11-16',to:'2026-11-16',timezone:'Europe/Copenhagen'},pages=await allPages(f,c.access_token,'get_period_insight',args),rest=await f.call('/v1/subjects/self/period?from=2026-11-16&to=2026-11-16&timezone=Europe%2FCopenhagen',k.key);
  assertInsightMapping([rest.body],pages);const w=decodeCompact(pages[0]).data.days[0].metrics.weight;assert.equal(w.time,undefined);assert.equal(w.timezone,'America/New_York');assert.equal(w.notes,'date-only note');
});
test('compact export defaults to all history and date bounds filter observations for compact and CSV',async t=>{
  const f=await mcpFixture(t);populateDense(f.db.sqlite,'owner',NOW);seedDailyHistory(f.db,{days:365});const c=await f.connect({bits:rights});
  const pages=await allPages(f,c.access_token,'export_records',{from:'2026-10-01',to:'2026-10-03'});
  const records=pages.map(decodeCompact).flatMap(p=>p.data.records?.daily_metric_values??[]);assert.ok(records.length);for(const row of records)assert.ok(row.local_date>='2026-10-01'&&row.local_date<='2026-10-03');
  const csv=await allPages(f,c.access_token,'export_records',{format:'weights.csv',from:'2026-10-01',to:'2026-10-03'});assert.equal(csv.flatMap(p=>p.data.content.trim().split('\r\n').slice(1)).length,3);
  for(const args of [{from:'2026-02-30'},{from:'2026-11-02',to:'2026-11-01'}])assert.equal((await f.tool(c.access_token,'export_records',args)).body.result.structuredContent.error.code,'invalid_range');
});
test('compact page cursors bind include and dates, and reject data revision changes',async t=>{
  const f=await mcpFixture(t);populateDense(f.db.sqlite,'owner',NOW);const c=await f.connect({bits:rights}),args={from:'2025-11-17',to:'2026-11-16'};
  const p=(await f.tool(c.access_token,'get_period_insight',args)).body.result.structuredContent;assert.ok(p.next_cursor);assert.equal(p.partial_page,true);
  for(const changed of [{include:['metrics']},{to:'2026-11-15'}])assert.equal((await f.tool(c.access_token,'get_period_insight',{...args,...changed,cursor:p.next_cursor})).body.result.structuredContent.error.code,'cursor_scope');
  f.db.sqlite.exec('UPDATE api_subject_state SET revision=revision+1');assert.equal((await f.tool(c.access_token,'get_period_insight',{...args,cursor:p.next_cursor})).body.result.structuredContent.error.code,'dataset_changed');
});
test('one compact version answers a waiting dose; read-only has no write version',async t=>{
  const f=await mcpFixture(t),c=await f.connect({bits:rights}),read=await f.connect();
  const p=(await f.tool(c.access_token,'get_waiting_doses')).body.result.structuredContent;assert.ok(p.expected_version);assert.ok(p.data.length);assert.equal(p.data[0].answer_version,undefined);
  const r=await f.tool(c.access_token,'answer_waiting_dose',{id:p.data[0].id,answer:{answer:'not_taken'},expected_version:p.expected_version,idempotency_key:intent()});assert.equal(r.body.result.isError,false,r.text);
  assert.equal((await f.tool(read.access_token,'get_waiting_doses')).body.result.structuredContent.expected_version,undefined);
});
test('filtered compact feed advances skipped events, binds include and preserves tombstones',async t=>{
  const f=await mcpFixture(t),c=await f.connect(),start=(await f.tool(c.access_token,'get_changes',{include:['metrics']})).body.result.structuredContent;
  const insert=f.db.sqlite.prepare("INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,entity_id,invalidate_json,visibility) VALUES('owner',?,?,'deleted',?,?,'[\"records\"]','shared')");
  for(let i=0;i<2100;i++)insert.run('e'+i,NOW,i===2099?'weights':'doses','r'+i);
  f.db.sqlite.exec("UPDATE api_subject_state SET position=(SELECT MAX(seq) FROM api_changes),revision=revision+1");
  const pages=await allPages(f,c.access_token,'get_changes',{include:['metrics'],cursor:start.next_cursor});assert.equal(pages.length,2);const events=pages.flatMap(p=>decodeCompact(p).events);assert.equal(events.length,1);assert.equal(events[0].entity.id,'r2099');assert.equal(events[0].data,null);
  assert.equal((await f.tool(c.access_token,'get_changes',{include:['doses'],cursor:pages[0].next_cursor})).body.result.structuredContent.error.code,'cursor_scope');
});
test('a split local day cannot advance past next-day date-only weights in another UTC offset',async t=>{
  const f=await mcpFixture(t),c=await f.connect({bits:rights});
  const insert=f.db.sqlite.prepare("INSERT INTO weights(user_id,id,occurred_at,kg,timezone) VALUES('owner',?,'2026-11-17T05:00:00.000Z',81,'America/Los_Angeles')");
  for(let i=0;i<2005;i++)insert.run('late-'+String(i).padStart(4,'0'));
  f.db.sqlite.exec("INSERT INTO weights(user_id,id,occurred_at,kg,date_only,entry_date,timezone,notes) VALUES('owner','next-day','2026-11-17T00:00:00.000Z',83,1,'2026-11-17','America/Los_Angeles','keep next day')");
  const pages=await allPages(f,c.access_token,'get_period_insight',{from:'2026-11-16',to:'2026-11-17',timezone:'America/Los_Angeles'}),rows=pages.flatMap(p=>decodeCompact(p).data.days.flatMap(d=>[...(d.weights??[]),...(d.metrics?.weight?[d.metrics.weight]:[])]));
  assert.equal(new Set(rows.map(r=>r.id)).size,2007);assert.ok(rows.some(r=>r.id==='next-day'&&r.notes==='keep next day'));assert.ok(pages.some(p=>p.data.days.some(d=>d.day_complete===false)));
});

// dose-api-1 (Glemway/CagriSema step 8, PLAN section 4): with the switch on, a compact read states a CagriSema or Glemway
// dose's basis and components, has an estimate for each ingredient, keeps a dose context's product change and says that
// percent_of_both_peaks is one medicine's. Off, the same Wegovy-to-Ozempic history reads exactly as before.
test('dose-api-1: compact reads state the paired dose, an estimate per ingredient and a product change; off, as before',async t=>{
  for(const combinationEnabled of [false,true]){
    const f=await mcpFixture(t,{combinationEnabled});seedDailyHistory(f.db,{days:30});const c=await f.connect({bits:rights});
    f.db.sqlite.exec(`DELETE FROM jabs WHERE id='dose';INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,timezone) VALUES
      ('owner','w1','2026-11-02T08:00:00.000Z','semaglutide','wegovy',2.4,'Europe/Copenhagen'),('owner','w2','2026-11-09T08:00:00.000Z','semaglutide','${combinationEnabled?'glemway':'ozempic'}',2.4,'Europe/Copenhagen')`);
    const pages=await allPages(f,c.access_token,'get_daily_insight',{date:'2026-11-10',context_days:2}),data=decodeCompact(pages[0]).data,text=JSON.stringify(pages);
    const day=data.days.find(d=>d.day==='2026-11-10'),logged=data.days.find(d=>d.day==='2026-11-09').doses.find(d=>d.id==='w2');
    if(!combinationEnabled){
      assert.equal(data.estimate_metadata.percent_of_both_peaks,'app peak and latest-dose peak');
      assert.deepEqual(day.signals.dose_context,[{medication_id:'semaglutide',days_since_last_dose:1}]);assert.deepEqual(day.estimates.map(e=>e.medication_id),['semaglutide']);
      assert.doesNotMatch(text,/dose_basis|components|product_change|of one medicine/);continue;
    }
    assert.equal(data.estimate_metadata.percent_of_both_peaks,'app peak and latest-dose peak of one medicine');
    assert.deepEqual([logged.brand_id,logged.substance_id,logged.dose,logged.dose_basis,logged.components],['glemway',undefined,2.4,'per_component',[{substance_id:'semaglutide',dose_mg:2.4},{substance_id:'cagrilintide',dose_mg:2.4}]]);
    assert.deepEqual(day.estimates.map(e=>e.medication_id).sort(),['cagrilintide','semaglutide']);assert.deepEqual(data.level_now.map(e=>e.medication_id).sort(),['cagrilintide','semaglutide']);
    assert.deepEqual(day.signals.dose_context,[{medication_id:'semaglutide+cagrilintide',components:['semaglutide','cagrilintide'],days_since_last_dose:1,
      product_change:{date:'2026-11-09',previous_medication_id:'wegovy',previous_dose:2.4,medication_id:'glemway',dose:2.4,unit:'mg'}}]);
    assert.match(data.signal_metadata.rules.dose_context,/product_change is the latest change of product in D-6\.\.D, for example Wegovy to Glemway/);
    // The references name the product and both substances, the cagrilintide one with its source note.
    assert.deepEqual(data.references.medication_choices.find(m=>m.id==='glemway').components,['semaglutide','cagrilintide']);
    assert.match(data.references.medications.find(m=>m.id==='cagrilintide').source_warning,/^Used only within CagriSema and Glemway/);
  }
});
