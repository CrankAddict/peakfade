// 140a: one simple source rule. A Manual value counts; otherwise the main
// source; otherwise the other automatic sources in the order they were connected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,existsSync } from 'node:fs';
import { METRICS,metricIndex,selectMetric,effectiveWeights,weightEntries,withEffectiveWeights,mainSourceId,sourceOrder,automaticSources,MANUAL_SOURCE } from '../public/lib/daily-metrics.js';
import { renderMetricSettings,automaticSourceHint,SOURCE_HINT_TEXT,SOURCE_RULE_TEXT,MAIN_SOURCE_TEXT,metricDayView,metricPeriodView } from '../public/lib/metric-ui.js';
import { renderWellness,renderWellnessForm } from '../public/lib/wellness.js';
import { renderLogForm,MANUAL_CORRECTION_TEXT } from '../public/lib/logs-ui.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { recap } from '../public/lib/recap.js';
import { historyVisible,historyPanel } from '../public/lib/coach-history.js';
import { signalContext,SIGNAL_METADATA } from '../public/lib/wellness-signals.js';
import { classifyOperation } from '../server/api-policy.js';
import { appMetricMutation,PREFERENCES_REPLACED_MESSAGE } from '../server/daily-metrics.js';
import { metricState } from '../server/metric-data.js';
import { MCP_DATA_INSTRUCTIONS } from '../server/mcp.js';
import { MCP_TOOLS } from '../server/mcp-tools.js';
import { writeFixture,NOW } from './api-write-fixtures.mjs';
import { mcpFixture,intent } from './mcp-fixtures.mjs';
import { allPages } from './mcp-page-fixtures.mjs';
import { decodeCompact } from './mcp-compact-fixtures.mjs';
import { historyQuery,historyProjection } from '../server/change-history.js';

const ZONE='Europe/Copenhagen',DAY='2026-11-15',units={weight:'kg',sleep_hours:'h',hrv:'ms',resting_hr:'bpm'};
const kindOf=id=>id===MANUAL_SOURCE?'manual':id==='garmin'?'provider':'api_key';
const labelOf=id=>id===MANUAL_SOURCE?'Manual':id==='garmin'?'Garmin':id.replace('key:','Key ');
const value=(source,metric,day,number,extra={})=>({id:`${source}-${metric}-${day}`,source_id:source,source_kind:kindOf(source),source_label:labelOf(source),metric,local_date:day,timezone:ZONE,observed_at:null,value:number,unit:units[metric],
  original_value:number,original_unit:units[metric],hrv_type:metric==='hrv'?'RMSSD':null,scale_max:null,created_at:NOW,updated_at:NOW,...extra});
const source=(id,created_at)=>({id,kind:kindOf(id),label:labelOf(id),hrv_type:null,created_at});
const main=(id,updated_at=1)=>METRICS.map(metric=>({metric,source_id:id,updated_at}));
const data=({sources=[],values=[],preferences=[],weights=[],api=true,garmin=null}={})=>({api_enabled:api,settings:{timezone:ZONE,weight_unit:'kg'},...(garmin?{garmin_enabled:true,garmin:{state:garmin}}:{}),metric_sources:sources,metric_preferences:preferences,daily_metric_values:values,weights,wellness_values:[],jabs:[]});
const pick=(d,metric,day=DAY)=>selectMetric(metricIndex(d),day,metric);

test('the rule for every measurement: Manual first; one, two and three automatic sources; main source with and without a value; connection order',()=>{
  // Connected in this order: Garmin, then Key ring, then Key band.
  const sources=[source('key:band',30),source('garmin',10),source('key:ring',20)];
  assert.deepEqual(automaticSources({metric_sources:sources}).map(s=>s.id),['garmin','key:ring','key:band']);
  for(const metric of METRICS){
    const all=[value('garmin',metric,DAY,1),value('key:ring',metric,DAY,2),value('key:band',metric,DAY,3)];
    for(const count of [1,2,3]){
      const values=all.slice(0,count),label=metric+' '+count;
      // Manual present: it counts, whatever the automatic sources or the main source.
      for(const preferences of [[],main('key:band')]){
        const s=pick(data({sources,values:[...values,value(MANUAL_SOURCE,metric,DAY,9)],preferences}),metric);
        assert.equal(s.effective.source_id,MANUAL_SOURCE,label);assert.equal(s.status,'recorded',label);assert.equal(s.alternatives.length,count+1,label);
      }
      // Manual absent, nothing chosen: the first connected source with a value.
      const s=pick(data({sources,values}),metric);assert.equal(s.effective.source_id,'garmin',label);assert.equal(s.status,'recorded',label);
      assert.deepEqual(s.alternatives.map(r=>r.source_id),['garmin','key:ring','key:band'].slice(0,count),label);
    }
    // Main source with a value that day counts first; the rest keep connection order.
    let s=pick(data({sources,values:all,preferences:main('key:band')}),metric);assert.deepEqual(s.alternatives.map(r=>r.source_id),['key:band','garmin','key:ring'],metric);
    s=pick(data({sources,values:all,preferences:main('key:ring')}),metric);assert.equal(s.effective.source_id,'key:ring',metric);
    // Main source without a value that day: the others in connection order.
    s=pick(data({sources,values:all.filter(r=>r.source_id!=='key:ring'),preferences:main('key:ring')}),metric);assert.equal(s.effective.source_id,'garmin',metric);
    s=pick(data({sources,values:all.filter(r=>r.source_id!=='garmin'),preferences:main('garmin')}),metric);assert.equal(s.effective.source_id,'key:ring',metric);
    // No value at all.
    s=pick(data({sources,values:[],preferences:main('garmin')}),metric);assert.equal(s.effective,null);assert.equal(s.status,'not_recorded');
  }
  // Ties in connection time are broken by id; never a choose state.
  const tied=[source('key:b',5),source('key:a',5)],s=pick(data({sources:tied,values:[value('key:b','hrv',DAY,1),value('key:a','hrv',DAY,2)]}),'hrv');
  assert.equal(s.effective.source_id,'key:a');assert.notEqual(s.status,'choose_source');
  // A source missing from metric_sources (a partial read) follows the known ones, by id.
  assert.deepEqual(pick(data({sources:[source('key:z',1)],values:[value('key:a','hrv',DAY,1),value('key:z','hrv',DAY,2)]}),'hrv').alternatives.map(r=>r.source_id),['key:z','key:a']);
});

test('stored main source: four rows hold it; older per-measurement rows resolve deterministically; Manual and unknown sources are ignored',()=>{
  const sources=[source('garmin',1),source('key:ring',2),source('key:band',3)];
  assert.equal(mainSourceId({metric_sources:sources,metric_preferences:main('key:band')}),'key:band');
  // Round 1 rows that differ: the most recently saved automatic source wins; ties in measurement order.
  assert.equal(mainSourceId({metric_sources:sources,metric_preferences:[{metric:'hrv',source_id:'key:ring',updated_at:5},{metric:'weight',source_id:'key:band',updated_at:4},{metric:'sleep_hours',source_id:'manual',updated_at:9}]}),'key:ring');
  assert.equal(mainSourceId({metric_sources:sources,metric_preferences:[{metric:'resting_hr',source_id:'key:ring',updated_at:5},{metric:'sleep_hours',source_id:'key:band',updated_at:5}]}),'key:band');
  assert.equal(mainSourceId({metric_sources:sources,metric_preferences:[{metric:'hrv',source_id:'manual',updated_at:5},{metric:'hrv',source_id:'key:gone',updated_at:6}]}),null);
  assert.equal(mainSourceId({metric_sources:sources,metric_preferences:[{metric:'sleep_score',source_id:'key:ring',updated_at:9}]}),null);
  assert.deepEqual(sourceOrder({metric_sources:sources,metric_preferences:main('key:band')}),['key:band','garmin','key:ring']);
  assert.deepEqual(sourceOrder({metric_sources:sources,metric_preferences:[]}),['garmin','key:ring','key:band']);
});

test('weight: several Manual weigh-ins on a day all count; automatic weights fill the other days in rule order',()=>{
  const sources=[source('garmin',1),source('key:scale',2)];
  const manual=[{id:'m1',kg:84.2,occurred_at:'2026-11-12T06:30:00Z',timezone:ZONE,source:'manual',notes:'',date_only:0},{id:'m2',kg:84.0,occurred_at:'2026-11-12T18:30:00Z',timezone:ZONE,source:'manual',notes:'',date_only:0}];
  const w=(id,day,kg)=>value(id,'weight',day,kg,{observed_at:day+'T05:00:00.000Z'});
  const values=[w('garmin','2026-11-12',84.5),w('key:scale','2026-11-12',84.6),w('garmin','2026-11-14',83.9),w('key:scale','2026-11-14',84.1),w('key:scale','2026-11-15',83.8)];
  const effective=effectiveWeights(data({sources,values,weights:manual,preferences:main('key:scale')}));
  assert.deepEqual(effective.map(r=>r.id),['key:scale-weight-2026-11-15','key:scale-weight-2026-11-14','m2','m1']);
  assert.deepEqual(effectiveWeights(data({sources,values,weights:manual})).map(r=>r.id),['key:scale-weight-2026-11-15','garmin-weight-2026-11-14','m2','m1']);
  assert.deepEqual(weightEntries(data({sources,values,weights:manual})).filter(r=>!r.daily_metric).map(r=>r.id).sort(),['m1','m2']);
});

test('signals follow the rule order and keep per-source baselines; rMSSD is taken from the first rMSSD source in that order',()=>{
  const days=['2026-11-09','2026-11-10','2026-11-11','2026-11-12','2026-11-13','2026-11-14',DAY];
  const sources=[source('key:ring',1),source('key:band',2)];
  const values=[...days.map(day=>value('key:ring','hrv',day,40)),...days.map(day=>value('key:band','hrv',day,60))];
  const day=d=>signalContext({...data({sources,values,preferences:d}),wellness_values:[]},{now:Date.parse(DAY+'T20:00:00Z')}).day(DAY).hrv;
  assert.equal(day([]).source_id,'key:ring');assert.equal(day([]).baseline_7d,40);
  assert.equal(day(main('key:band')).source_id,'key:band');assert.equal(day(main('key:band')).baseline_7d,60);
  // A Manual SDNN value counts for the day, but Section 11 reads rMSSD: the first rMSSD source in rule order.
  const sdnn={...value(MANUAL_SOURCE,'hrv',DAY,70),hrv_type:'SDNN'};
  const mixed=signalContext({...data({sources,values:[...values,sdnn],preferences:main('key:band')}),wellness_values:[]},{now:Date.parse(DAY+'T20:00:00Z')}).day(DAY).hrv;
  assert.equal(mixed.source_id,'key:band');assert.equal(mixed.reason,'rmssd_used_over_sdnn');
  assert.ok(SIGNAL_METADATA.notes.some(note=>/a Manual value if there is one, otherwise the main source, otherwise the other automatic sources in the order they were connected/.test(note)));
});

test('Settings with 0, 1 and 2 automatic sources: one rule line, the Main source choice only with two or more',()=>{
  const settings=d=>renderMetricSettings(d);
  for(const sources of [[],[source('garmin',1)]]){
    const html=settings(data({sources,garmin:'active'}));
    assert.match(html,new RegExp(`<h2>Measurements and sources</h2><p>${SOURCE_RULE_TEXT.replaceAll('.','\\.')}</p>`));assert.doesNotMatch(html,/data-form="main-source"|<select|<option/);
  }
  const two=[source('key:ring',2),source('garmin',1)];
  let html=settings(data({sources:two,garmin:'active'}));
  assert.ok(html.includes(`<p>${MAIN_SOURCE_TEXT}</p><form data-form="main-source"><label>Main source<select name="source_id"><option value="garmin" selected>Garmin</option><option value="key:ring">Key ring</option></select></label><button>Save main source</button></form>`));
  html=settings(data({sources:[...two,source('key:band',3)],garmin:'active',preferences:main('key:band')}));
  assert.match(html,/<option value="garmin">Garmin<\/option><option value="key:ring">Key ring<\/option><option value="key:band" selected>Key band<\/option>/);
  // API switch off: key values are not shown, so only Garmin is an automatic source here.
  assert.doesNotMatch(settings(data({sources:two,garmin:'active',api:false})),/data-form="main-source"/);
  // Coach view and both switches off show nothing; no removed text remains.
  assert.equal(settings({...data({sources:two,garmin:'active'}),view_context:{shared_name:'Morgan'}}),'');assert.equal(settings(data({sources:two,api:false})),'');
  assert.doesNotMatch(settings(data({sources:two,garmin:'active'})),/Preferred source|preferred source|No preference|No value today|Choose source|stays selected|takes priority/);
  assert.match(settings(data({sources:two,garmin:'active'})),/Values from Garmin cannot be edited in Peakfade\. To correct one, add your own value for that day, or correct it in Garmin Connect\./);
  assert.equal(SOURCE_RULE_TEXT,'Your own entries always count first.');
  assert.equal(MAIN_SOURCE_TEXT,'Your own entries count first, then your main source, then your other sources in the order you connected them.');
});

test('127a hint keeps its conditions; the whole line is the one-constant link "Set up automatic sync"',()=>{
  const line=`<p class="fine" data-source-hint><a href="#settings/connections">Set up automatic sync</a></p>`,garmin=state=>({garmin:state});
  assert.equal(SOURCE_HINT_TEXT,'Set up automatic sync');
  assert.equal(automaticSourceHint(data(garmin('none'))),line);assert.equal(automaticSourceHint(data()),line,'Garmin switch off, API on');
  for(const state of ['active','paused','needs_reconnect','checking'])assert.equal(automaticSourceHint(data(garmin(state))),'',state);
  assert.equal(automaticSourceHint(data({...garmin('disconnected'),values:[value('garmin','weight',DAY,83)]})),line);
  assert.equal(automaticSourceHint(data({values:[value('key:ring','weight',DAY,83)]})),'');
  assert.equal(automaticSourceHint({...data(),metric_summary:{latest:[value('key:ring','hrv',DAY,40)]}}),'');
  assert.equal(automaticSourceHint(data({api:false})),'');assert.equal(automaticSourceHint({...data(garmin('none')),view_context:{shared_name:'Morgan'}}),'');
  const page=renderWellness({...data(garmin('none')),check_ins:[]},{now:Date.parse(DAY+'T12:00:00Z')});assert.equal(page.split('data-source-hint').length-1,1);assert.ok(page.includes('</ul>'+line+'</section>'));
});

test('dialogs: the Manual correction text states the rule; no 128a line remains; the quick weight dialog keeps its 116c line',()=>{
  assert.equal(MANUAL_CORRECTION_TEXT,'Your own entry counts for this day. The imported value is kept.');
  const d=withEffectiveWeights(data({sources:[source('garmin',1)],garmin:'active',values:[value('garmin','weight',DAY,83.6,{observed_at:DAY+'T06:00:00.000Z'})]}));
  const correction=renderLogForm('weight',d,{item:d.weights.find(w=>w.imported),now:Date.parse(DAY+'T12:00:00Z')});
  assert.match(correction,/<h2 id="log-title">Manual correction<\/h2>[\s\S]*<p>Your own entry counts for this day\. The imported value is kept\.<\/p>/);assert.doesNotMatch(correction,/preferred source|Choose Manual/);
  const quick=renderLogForm('weight',d,{quick:true,now:Date.parse(DAY+'T12:00:00Z')});
  assert.match(quick,/aria-label="Close dialog">×<\/button><\/div><p class="source-attribution">Includes data from Garmin<\/p>/);
  for(const html of [correction,quick,renderLogForm('weight',d,{now:Date.parse(DAY+'T12:00:00Z')}),renderWellnessForm(data({values:[value('key:ring','sleep_hours',DAY,7)]}),{metric:'sleep_hours',now:Date.parse(DAY+'T12:00:00Z')})])
    assert.doesNotMatch(html,/data-manual-note|used instead of|Saved but not used/);
  for(const file of ['../public/lib/logs-controller.js','../public/lib/wellness.js','../public/lib/metric-ui.js'])assert.doesNotMatch(readFileSync(new URL(file,import.meta.url),'utf8'),/manualEntryNote|bindManualNote|manualNoteHTML/,file);
});

test('no day asks to choose a source: Recap, the day dialog and the Wellness tile always show the counted value',()=>{
  const d={...data({sources:[source('key:ring',1),source('key:band',2)],values:[value('key:ring','hrv',DAY,40),value('key:band','hrv',DAY,41)]}),check_ins:[]};
  const now=Date.parse('2026-11-16T12:00:00Z'),day=metricDayView(d,DAY,{now}).html;
  // 418a: the counted value is shown once, in its Wellness signals line with its source.
  assert.match(day,/<dt>HRV<\/dt><dd><span class="signal-badge[^"]*">(?:(?!<\/dd>)[\s\S])*40 ms · RMSSD · Key ring\./);assert.doesNotMatch(day,/<span>40 ms · RMSSD<\/span><span class="measurement-source">/);
  const grid=metricPeriodView(d,recap(d,{period:'week',anchor:DAY,now}).period).html;
  for(const html of [day,grid,renderRecap(d,{now,period:'week',anchor:DAY}),renderRecap({...d,view_context:{shared_name:'Morgan',role:'watch'}},{now,period:'week',anchor:DAY}),renderWellness(d,{now})])
    assert.doesNotMatch(html,/Choose source|choose one in Settings|The owner chooses|preferred source/);
  assert.match(renderWellness(d,{now}),/data-wellness-tile="hrv"><h3>HRV<\/h3><p class="wellness-tile-value">40 ms · RMSSD<\/p>/);
});

function seed(sql,uid='owner'){
  for(const [id,kind,label,created] of [['key:ring','api_key','Ring',1],['key:band','api_key','Band',2],['manual','manual','Manual',3]])sql.prepare('INSERT INTO metric_sources(user_id,id,kind,label,created_at) VALUES(?,?,?,?,?)').run(uid,id,kind,label,created);
  const add=(id,metric,day,number)=>sql.prepare(`INSERT INTO daily_metric_values(user_id,id,source_id,metric,local_date,timezone,value,unit,original_value,original_unit,hrv_type,source_label,source_kind,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(uid,`${id}-${metric}-${day}`,id,metric,day,ZONE,number,units[metric],number,units[metric],metric==='hrv'?'RMSSD':null,id==='manual'?'Manual':id==='key:ring'?'Ring':'Band',kindOf(id),NOW,NOW);
  add('key:ring','hrv','2026-11-14',50);add('key:band','hrv','2026-11-14',45);add('key:band','hrv',DAY,46);add('manual','hrv','2026-11-16',47);add('key:ring','hrv','2026-11-16',48);
}
const rows=f=>f.db.sqlite.prepare('SELECT metric,source_id FROM metric_preferences ORDER BY metric').all().map(r=>r.metric+'='+r.source_id);

test('REST: one main source write and read; old per-measurement routes answer 410 with a clear message; W8 is metric-preferences/main',async t=>{
  const f=writeFixture(t);seed(f.db.sqlite);const k=await f.key('owner',{can_write:true});
  const read=async()=>(await f.call('/v1/subjects/self/period?from=2026-11-14&to=2026-11-16',k.key)).body.data;
  let page=await read();assert.equal(page.main_source,null);assert.equal(page.metric_preferences,undefined);
  assert.deepEqual(page.days.map(d=>d.measurements.hrv.effective.source_id),['key:ring','key:band','manual']);assert.ok(page.days.every(d=>!('preferred_source_id' in d.measurements.hrv)));
  assert.deepEqual(page.days[2].measurements.hrv.alternatives.map(r=>r.source_id),['manual','key:ring']);
  const save=async body=>f.save(k.key,'metric-preferences/main',body,{method:'PUT',token:await f.version(k.key)});
  assert.equal((await save({source_id:'key:band'})).status,200);assert.deepEqual(rows(f),METRICS.slice().sort().map(m=>m+'=key:band'));
  page=await read();assert.deepEqual(page.main_source,{source_id:'key:band',source_label:'Band'});assert.deepEqual(page.days.map(d=>d.measurements.hrv.effective.source_id),['key:band','key:band','manual']);
  // Saving the same source again changes nothing; null clears every row; Manual and unknown sources are refused.
  const audits=()=>f.db.sqlite.prepare("SELECT count(*) n FROM api_health_audit WHERE entity_kind='metric-preferences'").get().n;
  assert.equal(audits(),1);assert.equal((await save({source_id:'key:band'})).status,200);assert.equal(audits(),1);
  for(const id of ['manual','key:gone'])assert.equal((await save({source_id:id})).status,404);
  assert.equal((await save({source_id:null})).status,200);assert.deepEqual(rows(f),[]);
  for(const body of [{source_id:5},{source_id:'key:band',metric:'hrv'}])assert.equal((await save(body)).status,400);
  // Older callers: every per-measurement route answers 410 before version or permission checks.
  for(const metric of [...METRICS,'sleep_score']){
    const old=await f.call('/v1/subjects/self/metric-preferences/'+metric,k.key,{method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':intent()},body:JSON.stringify({source_id:null})});
    assert.equal(old.status,410);assert.equal(old.body.error.code,'metric_preferences_replaced');assert.equal(old.body.error.message,PREFERENCES_REPLACED_MESSAGE);
  }
  assert.match(PREFERENCES_REPLACED_MESSAGE,/one main source for all measurements.*metric-preferences\/main.*main_source/);
  assert.equal(classifyOperation({method:'PUT',path:'/v1/subjects/self/metric-preferences/main',body:{source_id:null}}).id,'W8');
  assert.equal(classifyOperation({method:'PUT',path:'/v1/subjects/self/metric-preferences/hrv',body:{source_id:null}}).id,'Z');
});

test('app: the main source save, legacy rows overwritten, old app routes refused, history shows "Main source"',async t=>{
  const f=writeFixture(t),sql=f.db.sqlite;seed(sql);
  sql.prepare("INSERT INTO metric_preferences(user_id,metric,source_id,updated_at) VALUES('owner','hrv','key:ring',5),('owner','weight','manual',6)").run();
  const put=source_id=>appMetricMutation({db:f.db,uid:'owner',resource:'metric-preferences',id:'main',method:'PUT',body:{source_id},at:NOW});
  assert.equal((await metricState(f.db,'owner')).metric_summary.ambiguous_metrics,undefined);
  await put('key:band');assert.deepEqual(rows(f),METRICS.slice().sort().map(m=>m+'=key:band'));
  await assert.rejects(appMetricMutation({db:f.db,uid:'owner',resource:'metric-preferences',id:'weight',method:'PUT',body:{source_id:'key:band'},at:NOW}),e=>e.status===410&&e.code==='metric_preferences_replaced');
  const app=await f.mutate('metric-preferences/hrv','PUT',{source_id:'key:band'});assert.equal(app.status,410);
  assert.equal((await f.mutate('metric-preferences/main','PUT',{source_id:'key:ring'})).status,200);
  const history=historyProjection((await historyQuery(f.db,{subject:'?',args:['owner']},new URL('https://example.test/changes'),NOW).statement.all()).results,50).events.filter(e=>e.entity_kind==='metric-preferences');
  assert.equal(history.length,2);assert.ok(history.every(e=>e.entity_id==='main'&&historyVisible(e)));
  const html=historyPanel({change_history:{events:history},settings:{timezone:ZONE,time_format:'24'}});assert.match(html,/<h3>Main source · Edited<\/h3><p class="change-identity">All measurements<\/p>/);
  // Round 1 history events keep their old label.
  assert.equal(historyVisible({entity_kind:'metric-preferences',entity_id:'hrv'}),true);assert.equal(historyVisible({entity_kind:'metric-preferences',entity_id:'other'}),false);
});

test('a key without "Share Garmin data" cannot choose Garmin; the early Garmin source row is gone',async t=>{
  const f=writeFixture(t),sql=f.db.sqlite;seed(sql);
  sql.prepare("INSERT INTO metric_sources(user_id,id,kind,label,hrv_type,created_at) VALUES('owner','garmin','provider','Garmin','RMSSD',0)").run();
  const k=await f.key('owner',{can_write:true});
  assert.equal((await f.save(k.key,'metric-preferences/main',{source_id:'garmin'},{method:'PUT',token:await f.version(k.key)})).status,404);
  await appMetricMutation({db:f.db,uid:'owner',resource:'metric-preferences',id:'main',method:'PUT',body:{source_id:'garmin'},at:NOW});assert.equal(rows(f)[0],'hrv=garmin');
  // Without a delivery there is no Garmin source row, so Garmin is not a main source choice.
  sql.prepare("DELETE FROM metric_preferences").run();sql.prepare("DELETE FROM metric_sources WHERE id='garmin'").run();
  sql.prepare("INSERT INTO garmin_connections(user_id,garmin_user_id,status,consent_at,consent_policy_version,consent_terms_version,connected_at,updated_at) VALUES('owner','g-1','active',1,'p','t',1,1)").run();
  await assert.rejects(appMetricMutation({db:f.db,uid:'owner',resource:'metric-preferences',id:'main',method:'PUT',body:{source_id:'garmin'},at:NOW}),e=>e.status===404);
  assert.equal(sql.prepare("SELECT count(*) n FROM metric_sources WHERE id='garmin'").get().n,0);
});

test('MCP: main_source save and read; the removed metric_preference branch gives a clear tool error; descriptions name the rule',async t=>{
  const f=await mcpFixture(t);seed(f.db.sqlite);const c=await f.connect({bits:['can_read','can_write']});
  const saved=await f.tool(c.access_token,'save_record',{type:'main_source',record:{source_id:'key:band'},expected_version:await f.mcpVersion(c.access_token),idempotency_key:intent()});
  assert.equal(saved.body.result.isError,false,saved.text);assert.equal(f.db.sqlite.prepare("SELECT count(*) n FROM metric_preferences WHERE source_id='key:band'").get().n,4);
  const pages=await allPages(f,c.access_token,'get_period_insight',{from:'2026-11-14',to:'2026-11-16',include:['metrics','records']});
  const decoded=pages.map(decodeCompact),days=decoded.flatMap(p=>p.data.days),hrv=Object.fromEntries(days.map(d=>[d.day,d.metrics?.hrv]));
  assert.equal(hrv['2026-11-14'].value,45);assert.equal(hrv['2026-11-14'].source_label,'Band');assert.equal(hrv['2026-11-14'].alternatives[0].source_label,'Ring');
  assert.equal(hrv['2026-11-16'].value,47);assert.ok(days.every(d=>!JSON.stringify(d).includes('preferred_source_id')));
  assert.deepEqual(decoded[0].data.main_source,{source_label:'Band',source_id:'key:band'});assert.equal(decoded[0].data.metric_preferences,undefined);
  const before=f.db.sqlite.prepare('SELECT * FROM metric_preferences').all();
  for(const metric of ['hrv','weight']){
    const old=await f.tool(c.access_token,'save_record',{type:'metric_preference',metric,record:{source_id:null},expected_version:await f.mcpVersion(c.access_token),idempotency_key:intent()});
    assert.equal(old.body.result.isError,true);assert.equal(old.body.result.structuredContent.error.code,'metric_preferences_replaced');assert.match(old.body.result.content[0].text,/one main source for all measurements/);
  }
  assert.deepEqual(f.db.sqlite.prepare('SELECT * FROM metric_preferences').all(),before);
  const save=JSON.stringify(MCP_TOOLS.find(tool=>tool.name==='save_record').inputSchema);assert.match(save,/"main_source"/);assert.doesNotMatch(save,/metric_preference/);
  assert.equal(MCP_TOOLS.find(tool=>tool.name==='save_record').description,"Create or update records, plans and settings with the person's own values. Updates replace saved values and need the current version. Doses use the medicine's mg or IU. Clearing or archiving needs Delete permission. main_source is one source for all measurements, counted after Manual values.");
  assert.doesNotMatch(MCP_DATA_INSTRUCTIONS,/preferen/);
});

test('previews: Settings > Connections with two automatic sources at 390 and 1440, light and dark; removed previews are gone',()=>{
  const read=name=>readFileSync(new URL(`../../preview/${name}.html`,import.meta.url),'utf8');
  for(const width of [390,1440])for(const theme of ['light','dark']){
    const html=read(`imports-settings-main-source-${width}-${theme}`);
    assert.match(html,new RegExp('--preview-width:'+width+'px'));assert.match(html,new RegExp(`data-theme="${theme}"`));
    assert.ok(html.includes(MAIN_SOURCE_TEXT));assert.match(html,/Main source options \(static preview\)/);assert.match(html,/<li>Morning Shortcut<\/li><li>Garmin \(selected\)<\/li>/);
    assert.doesNotMatch(html,/<script|<form|Preferred source|No value today/);
    assert.match(read(`wellness-source-hint-${width}-${theme}`),/Set up automatic sync/);
  }
  for(const name of ['imports-settings-fallback-390-light','wellness-weight-saved-dialog-390-light','wellness-sleep-used-dialog-390-dark'])assert.equal(existsSync(new URL(`../../preview/${name}.html`,import.meta.url)),false,name);
});
