import test from 'node:test';
import assert from 'node:assert/strict';
import {assertReadable} from './mcp-readable-fixtures.mjs';
import {assertInsightMapping} from './mcp-compact-fixtures.mjs';
import {mcpFixture,NOW} from './mcp-fixtures.mjs';
import {allPages} from './mcp-page-fixtures.mjs';
import {populateDense} from '../scripts/api-benchmark-support.mjs';
import {seedDailyHistory} from './api-import-round2-fixtures.mjs';
import {compactInsight,insightPage} from '../server/mcp-compact.js';
test('readability guard rejects value indexes, positional days and nonliteral tables; literal zero is safe',()=>{
  const good={data:{days:[{day:'2026-10-01',metrics:[{hrv_ms:0,hrv_type:'SDNN'}],estimates:{tirzepatide:{amount_mg:0,percent_of_both_peaks:0,phase:'Low'}}}]}};
  assert.doesNotThrow(()=>assertReadable(good));
  for(const poison of [p=>{p.data.days[0].metrics={weight:0};p.data.metric_values=[{value:81}];},p=>{p.data.days[0].estimates=[[0,1,2]];},p=>{p.data.days[0].check_ins=[[0,'note']];},p=>{p.data.days[0].metrics=[0];},p=>{p.data.value_pool=[81];},p=>{p.data.days[0].metrics[0].source_id=0;}]){const bad=structuredClone(good);poison(bad);assert.throws(()=>assertReadable(bad));}
  const table={data:{records:{weights:{columns:['kg','notes'],common:{unit:'kg'},rows:[[81.12345,'literal note']]}}}};assert.doesNotThrow(()=>assertReadable(table));
  table.data.records.weights.rows[0][1]={index:0};assert.throws(()=>assertReadable(table));
  assert.throws(()=>assertReadable({data:{level_now:[0]}}));
  assert.throws(()=>assertReadable({data:{records:{values:[81]}}}));
  assert.throws(()=>assertReadable({data:{waiting_doses:[0]}}));
});
test('display rounding keeps recorded precision, uses pounds for weight-change facts, and names unequal peak percentages',async t=>{
  const f=await mcpFixture(t),c=await f.connect({bits:['can_read','can_write','can_delete']}),k=await f.key('owner',{can_write:true,can_delete:true});
  // Select the two dated weigh-ins to exercise unit conversion and display rounding.
  f.db.sqlite.exec("UPDATE settings SET weight_unit='lb',height_cm=180,goal_weight_kg=75.5,weight_change_start='first_weigh_in' WHERE user_id='owner'; UPDATE weights SET kg=81.123456,notes='recorded precision' WHERE id='weight'; INSERT INTO weights(user_id,id,occurred_at,kg) VALUES('owner','prior','2026-11-15T08:00:00.000Z',82.123456)");
  const args={from:'2026-11-15',to:'2026-11-16'},pages=await allPages(f,c.access_token,'get_period_insight',args),rest=await f.call('/v1/subjects/self/period?from=2026-11-15&to=2026-11-16',k.key);
  assertInsightMapping([rest.body],pages);const data=pages[0].data;assert.equal(data.weight_facts.start_rule,'first_weigh_in');assert.equal(data.weight_facts.since_first_lb,-2.2);assert.equal(data.weight_facts.goal_kg,75.5);assert.ok(JSON.stringify(data.days).includes('81.123456'));assert.equal(data.reminders.reminder_text,'Something you planned is due');assert.equal(data.reminders.text_index,undefined);
  const sample=compactInsight({range:{timezone:'UTC'},days:[{day:'2026-10-01',medication_context:[{medication_id:'test',last_actual_dose_id:'dose',last_actual_at:'2026-10-01T00:00:00.000Z',time_since_last_dose_hours:1.9999997,calendar_days_since_last_dose:0,estimate:{amount_mg:1.23456,percent_of_app_peak:33.55,latest_dose_percent:32.11,phase:'Rising'}}]}]});
  const estimate=sample.days[0].estimates.test;assert.equal(estimate.amount_mg,1.23);assert.equal(estimate.percent_of_app_peak,34);assert.equal(estimate.latest_dose_percent,32);assert.equal(estimate.elapsed_minutes,119);assert.equal(estimate.percent_of_both_peaks,undefined);
});
test('page sizing computes only needed days and one boundary candidate',()=>{
  const seen=new Set(),data={range:{timezone:'UTC'},days:[],dayCount:365,dayAt:i=>{assert.ok(!seen.has(i),'day recomputed');seen.add(i);return {day:'2026-10-'+String(i+1).padStart(2,'0'),weights:[{id:'w'+i,kg:81,notes:'x'.repeat(300)}]};}};
  const result=insightPage(data,{write:true},2000);assert.ok(result.kept>0&&result.kept<365);assert.ok(seen.size<=result.kept+1);assert.ok(Buffer.byteLength(JSON.stringify(result.data))<=2000);
});
test('365 dense days: every raw page is readable and maps recorded values and display-rounded estimates to REST',async t=>{
  const f=await mcpFixture(t);populateDense(f.db.sqlite,'owner',NOW);seedDailyHistory(f.db,{days:365});
  const c=await f.connect({bits:['can_read','can_write','can_delete']}),k=await f.key('owner',{can_write:true,can_delete:true});
  const pages=await allPages(f,c.access_token,'get_period_insight',{from:'2025-11-17',to:'2026-11-16'});
  assert.equal(pages.flatMap(p=>p.data.days).length,365);
  for(const page of pages){const from=page.data.days[0].day,to=page.data.days.at(-1).day;let cursor;const rest=[];
    do{const r=await f.call('/v1/subjects/self/period?from='+from+'&to='+to+(cursor?'&cursor='+encodeURIComponent(cursor):''),k.key);assert.equal(r.status,200);rest.push(r.body);cursor=r.body.next_cursor;}while(cursor);
    assertInsightMapping(rest,[page]);assert.ok(Buffer.byteLength(JSON.stringify(page.data))<=40000);
  }
  t.diagnostic('Annual calls '+pages.length+'; target <=6; any shortfall is reported, never hidden by dropping values or raising the budget.');
});
