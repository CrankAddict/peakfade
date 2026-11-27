import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFixture,intent,NOW} from './api-write-fixtures.mjs';
import {mcpFixture} from './mcp-fixtures.mjs';
import {METRICS,METRIC_LABELS} from '../public/lib/daily-metrics.js';
import {MCP_TOOLS,MCP_VALIDATION_TOOLS} from '../server/mcp-tools.js';
import {appMetricRead,metricState} from '../server/metric-data.js';
import {createApp} from '../server/worker.js';

const rights={can_read:true,can_write:true,can_delete:true};
const day=metrics=>({date:'2026-11-15',timezone:'UTC',metrics});
const value={value:7.25,unit:'h'};
const manual=metric=>({date:'2026-11-15',timezone:'UTC',metric,...value});
const state=f=>Object.fromEntries(['daily_metric_values','metric_sources','metric_preferences','api_health_audit','api_subject_state','api_changes','api_write_receipts'].map(table=>[table,f.db.sqlite.prepare('SELECT * FROM '+table).all()]));
const imported=(f,key,record)=>f.call('/v1/subjects/self/imports/daily',key,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(record)});
const restCases=[
  ['single import',400,'invalid_fields',(f,key,metric)=>imported(f,key,day({sleep_hours:value,[metric]:value}))],
  ['late batch import',400,'invalid_fields',(f,key,metric)=>imported(f,key,{days:[{...day({sleep_hours:value}),date:'2026-11-14'},day({[metric]:value})]})],
  ['Manual create',400,'invalid_fields',(f,key,metric)=>f.save(key,'records/metrics',manual(metric))],
  ['Manual update',400,'invalid_fields',async(f,key,metric)=>f.save(key,'records/metrics/missing',manual(metric),{method:'PUT',token:await f.version(key)})],
  // 140a: the whole per-measurement preference family is gone, for every metric name.
  ['source preference',410,'metric_preferences_replaced',async(f,key,metric)=>f.save(key,'metric-preferences/'+metric,{source_id:null},{method:'PUT',token:await f.version(key)})],
  ['delete',403,'operation_not_allowed',async(f,key,metric)=>f.save(key,'metrics/manual/'+metric+'/2026-11-15',{}, {method:'DELETE',token:await f.version(key)})],
  ['read filter',400,'invalid_query',(f,key,metric)=>f.call('/v1/subjects/self/records/metrics?metric='+metric,key)],
];
for(const [name,status,code,send] of restCases)test('REST removed and unknown metric match: '+name,async t=>{
  const f=writeFixture(t),key=await f.key('owner',rights),before=state(f);
  for(const metric of ['sleep_score','temperature']){
    const response=await send(f,key.key,metric);
    assert.equal(response.status,status,JSON.stringify(response.body));assert.equal(response.body.error.code,code);
    assert.deepEqual(state(f),before,'no partial health, preference, audit, feed or receipt writes');
  }
});
test('four supported metrics and all MCP schemas exclude score names, units and scales',()=>{
  assert.deepEqual(METRICS,['weight','sleep_hours','hrv','resting_hr']);assert.deepEqual(Object.keys(METRIC_LABELS),METRICS);
  for(const tools of [MCP_TOOLS,MCP_VALIDATION_TOOLS])assert.doesNotMatch(JSON.stringify(tools),/sleep_score|scale_max|"score"/);
});
for(const auth of ['key','oauth'])for(const modern of [false,true])test(`MCP ${auth}, modern=${modern}: removed and unknown metrics reject before writes`,async t=>{
  const f=await mcpFixture(t),access=auth==='key'?(await f.key('owner',rights)).key:(await f.connect({bits:Object.keys(rights)})).access_token;
  const expected_version=auth==='key'?await f.version(access):await f.mcpVersion(access),base={idempotency_key:intent(),expected_version};
  const before=state(f);
  for(const metric of ['sleep_score','temperature'])for(const [name,args] of [
    ['import_daily_metrics',{record:day({sleep_hours:value,[metric]:value})}],
    ['import_daily_metrics',{record:{days:[{...day({sleep_hours:value}),date:'2026-11-14'},day({[metric]:value})]}}],
    ['save_record',{...base,type:'metrics',action:'create',record:manual(metric)}],
    ['save_record',{...base,type:'metrics',action:'update',id:'missing',record:manual(metric)}],
    ['delete_item',{...base,type:'metric',source_id:'manual',metric,date:'2026-11-15'}],
  ]){
    const response=await f.tool(access,name,args,{modern});
    assert.equal(response.status,400,response.text);assert.equal(response.body.error.code,-32602,response.text);
    assert.equal(response.body.error.message,'Arguments do not match the tool schema');assert.deepEqual(state(f),before);
  }
  // The removed metric_preference branch answers every metric name with one clear tool error.
  for(const metric of ['sleep_score','temperature','hrv']){
    const response=await f.tool(access,'save_record',{...base,type:'metric_preference',metric,record:{source_id:null}},{modern});
    assert.equal(response.body.result.isError,true,response.text);assert.equal(response.body.result.structuredContent.error.code,'metric_preferences_replaced');assert.deepEqual(state(f),before);
  }
  const accepted=await f.tool(access,'import_daily_metrics',{record:day({sleep_hours:value})},{modern});
  assert.equal(accepted.body.result.isError,false,accepted.text);
  assert.equal(f.rows('daily_metric_values')[0].metric,'sleep_hours');assert.equal(f.rows('daily_metric_values')[0].value,7.25);
});
test('supported sleep imports, manual writes, preferences, reads and deletion retain their contract',async t=>{
  const f=writeFixture(t),key=await f.key('owner',rights);
  const saved=await imported(f,key.key,day({sleep_hours:value}));assert.equal(saved.status,200);
  assert.deepEqual(Object.keys(saved.body.metrics),METRICS);
  assert.equal((await f.save(key.key,'records/metrics',manual('sleep_hours'))).status,200);
  assert.equal((await f.save(key.key,'metric-preferences/main',{source_id:saved.body.source_id},{method:'PUT',token:await f.version(key.key)})).status,200);
  assert.equal((await f.call('/v1/subjects/self/records/metrics?metric=sleep_hours',key.key)).status,200);
  assert.equal((await f.save(key.key,'metrics/'+saved.body.source_id+'/sleep_hours/2026-11-15',{}, {method:'DELETE',token:await f.version(key.key)})).status,200);
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM daily_metric_values').get().n,1);
});
test('legacy DB score values/preferences are unreadable in owner/coach REST, MCP and app exports',async t=>{
  const f=await mcpFixture(t),key=await f.key('owner',rights);
  const saved=await imported(f,key.key,day({sleep_hours:value}));assert.equal(saved.status,200);
  // The unchanged CHECK permits this synthetic legacy row; no public write does.
  f.db.sqlite.prepare(`INSERT INTO daily_metric_values(user_id,id,source_id,metric,local_date,timezone,value,unit,original_value,original_unit,scale_max,source_label,source_kind,created_at,updated_at)
    VALUES('owner','legacy-score',?,'sleep_score','2026-11-15','UTC',81,'score',81,'score',100,'Test reader','api_key',?,?)`).run(saved.body.source_id,NOW,NOW);
  f.db.sqlite.prepare("INSERT INTO metric_preferences VALUES('owner','sleep_score',?,?)").run(saved.body.source_id,NOW);
  const link=f.link(),coach=await f.key('coach',{...rights,people:['coach:'+link]});
  for(const [access,context] of [[key.key,'self'],[coach.key,'coach:'+link]]){
    for(const path of ['records/metrics','snapshot?date=2026-11-15&context_days=1','period?from=2026-11-15&to=2026-11-15','exports/json','exports/daily-metrics.csv']){
      const response=await f.call('/v1/subjects/'+encodeURIComponent(context)+'/'+path,access);
      assert.equal(response.status,200,JSON.stringify(response.body));assert.doesNotMatch(JSON.stringify(response.body),/sleep_score|legacy-score/);
    }
    for(const [name,args] of [['get_daily_insight',{date:'2026-11-15',context_days:1}],['get_period_insight',{from:'2026-11-15',to:'2026-11-15'}],['export_records',{}],['export_records',{format:'daily-metrics.csv'}]]){
      const response=await f.tool(access,name,{context,...args});
      assert.equal(response.body.result.isError,false,response.text);assert.doesNotMatch(response.text,/sleep_score|legacy-score/);
    }
  }
  const app=createApp({authenticate:async()=>({email:'owner@example.test',verified:true}),now:()=>NOW});
  for(const path of ['export/data.json','export/daily-metrics.csv']){
    const response=await app.fetch(new Request('https://app.peakfade.com/api/'+path),{DB:f.db});
    assert.equal(response.status,200);assert.doesNotMatch(await response.text(),/sleep_score|legacy-score/);
  }
  const bootstrap=await metricState(f.db,'owner');assert.doesNotMatch(JSON.stringify(bootstrap),/sleep_score|legacy-score/);
  const period=await appMetricRead(f.db,'owner',new URL('https://example.test/measurements?from=2026-11-01&to=2026-11-16'));
  assert.doesNotMatch(JSON.stringify(period),/sleep_score|legacy-score/);assert.equal(period.recap_metric_values.length,1);
  assert.equal(f.rows('daily_metric_values').length,2,'read filtering never deletes legacy storage');
});
