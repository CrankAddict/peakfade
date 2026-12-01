import test from 'node:test';
import assert from 'node:assert/strict';
import { signalRows, signalContext, hasSignalData, SIGNAL_METRICS } from '../public/lib/wellness-signals.js';
import { wellnessValues, renderWellness } from '../public/lib/wellness.js';
import { overviewBodyStatusView } from '../public/lib/metric-ui.js';
import { withEffectiveWeights, providerShown } from '../public/lib/daily-metrics.js';
import { renderHome } from '../public/lib/render.js';
import { reportModel, newReportState } from '../public/lib/report.js';
import { renderReportSheet } from '../public/lib/report-ui.js';
import { reportFixture, REPORT_NOW as now, REPORT_ZONE } from '../scripts/report-fixtures.mjs';

// 8a (Daniel, 1 Dec 2026): Body status and the report use the same HRV, resting heart rate and sleep
// values as Wellness. Garmin and Intervals.icu values show whenever they are enabled, also while the
// API switch is off; values imported by keys and AI connections keep following it. Made-up data.
const row=(source_id,source_kind,metric,local_date,value,hrv_type=null)=>({id:[source_id,metric,local_date].join('-'),source_id,source_kind,source_label:{garmin:'Garmin',intervals:'Intervals.icu','intervals-sdnn':'Intervals.icu','key:watch':'Watch',manual:'Manual'}[source_id],
  metric,local_date,timezone:REPORT_ZONE,observed_at:null,value,unit:{hrv:'ms',resting_hr:'bpm',sleep_hours:'h'}[metric],hrv_type:metric==='hrv'?hrv_type??'RMSSD':null,scale_max:null,created_at:now,updated_at:now});
const DAYS=['2026-11-24','2026-11-25','2026-11-26','2026-11-27','2026-11-28','2026-11-29','2026-11-30'];
function person({api,garmin,intervals,sources=['garmin','intervals','intervals-sdnn','key:watch','manual']}){
  const data=reportFixture('empty'),kind=id=>id==='manual'?'manual':id.startsWith('key:')?'api_key':'provider';
  data.wellness_values=sources.flatMap((id,s)=>DAYS.flatMap((day,i)=>id==='intervals-sdnn'?[row(id,kind(id),'hrv',day,70+i,'SDNN')]:[row(id,kind(id),'hrv',day,45+i+s),row(id,kind(id),'resting_hr',day,57+i%2+s),row(id,kind(id),'sleep_hours',day,7+i/10)]));
  data.metric_sources=sources.map((id,i)=>({id,kind:kind(id),label:id,hrv_type:id==='intervals-sdnn'?'SDNN':'RMSSD',created_at:now-(90-i)*86400000}));
  return withEffectiveWeights({...data,raw_weights:undefined,api_enabled:api,garmin_enabled:garmin,intervals_enabled:intervals,intervals_note:'Includes data from Intervals.icu, which may include data from Garmin devices'});
}
const ids=rows=>rows.map(r=>r.id).sort();

test('8a: Body status uses exactly the values Wellness shows, whatever the switch and the connections',()=>{
  for(const api of [true,false])for(const garmin of [true,false])for(const intervals of [true,false]){
    const data=person({api,garmin,intervals}),label=JSON.stringify({api,garmin,intervals});
    assert.deepEqual(ids(signalRows(data)),ids(wellnessValues(data).filter(r=>SIGNAL_METRICS.includes(r.metric))),label);
  }
});
test('8a: with the switch off, Garmin and Intervals.icu values stay in Body status; key imports leave it, as they leave Wellness',()=>{
  const sourcesOf=data=>[...new Set(signalRows(data).map(r=>r.source_id))].sort();
  assert.deepEqual(sourcesOf(person({api:false,garmin:true,intervals:true})),['garmin','intervals','intervals-sdnn','manual']);
  assert.deepEqual(sourcesOf(person({api:false,garmin:true,intervals:false})),['garmin','manual']);
  assert.deepEqual(sourcesOf(person({api:false,garmin:false,intervals:true})),['intervals','intervals-sdnn','manual']);
  assert.deepEqual(sourcesOf(person({api:false,garmin:false,intervals:false})),['manual']);
  assert.deepEqual(sourcesOf(person({api:true,garmin:false,intervals:false})),['garmin','intervals','intervals-sdnn','key:watch','manual'],'the switch on is unchanged');
  // Reads without the field (REST and MCP filter their rows before this) keep everything, as before.
  const server=person({api:true,garmin:true,intervals:true});delete server.api_enabled;assert.equal(signalRows(server).length,server.wellness_values.length);
  assert.equal(providerShown({garmin_enabled:true},{source_id:'key:garmin'}),false,'a key named Garmin is not the Garmin connection');
});
test('8a: the result is the same with the switch off as on when every value comes from Garmin, with the HRV types apart',()=>{
  const on=person({api:true,garmin:true,intervals:true,sources:['garmin','intervals-sdnn']}),off=person({api:false,garmin:true,intervals:true,sources:['garmin','intervals-sdnn']});
  for(const day of DAYS){const a=signalContext(on,{now}).day(day),b=signalContext(off,{now}).day(day);assert.deepEqual(b,a,day);assert.equal(b.hrv.hrv_type,'RMSSD');assert.equal(b.hrv.source_id,'garmin');}
  assert.equal(signalContext(off,{now}).day('2026-11-30').body_status.status,'available');
  const sdnn=person({api:false,garmin:false,intervals:true,sources:['intervals-sdnn']});assert.equal(signalContext(sdnn,{now}).day('2026-11-30').hrv.hrv_type,'SDNN');
});
test('8a: Overview, Wellness and the report show the body data and its source line with the switch off',()=>{
  const data=reportFixture('full');data.api_enabled=false;
  const view=overviewBodyStatusView(data,{now});assert.match(view.html,/Body status today: Good\./);assert.equal(view.garmin,true);assert.match(renderHome(data,{now}),/<p class="source-attribution">Includes data from Garmin<\/p>/);
  // The Wellness grid as the app loads it: the bootstrap summary and the shown week.
  const week=data.wellness_values.filter(r=>r.local_date>='2026-11-24'),page={...data,metric_summary:{latest:week,has_imports:1,first_date:'2026-09-28'},metric_period:{from:'2026-11-24',to:'2026-11-30',status:'ready'},recap_metric_values:week};
  const wellness=renderWellness(page,{now,periodNow:now});assert.match(wellness,/body-status-metric"><h3>Body status<\/h3>/);assert.match(wellness,/aria-label="30 Nov: Body status, Good\. View day details\."/);assert.match(wellness,/aria-label="30 Nov: HRV, 48 ms · RMSSD\. Wellness signal: within your normal\. View day details\."/);
  const on=reportFixture('full'),report=d=>reportModel(d,{...newReportState(),period:'12w'},now),state={...newReportState(),period:'12w'};
  assert.deepEqual(report(data).body.metrics.map(m=>[m.metric,m.count,m.mean]),report(on).body.metrics.map(m=>[m.metric,m.count,m.mean]));assert.deepEqual(report(data).body.counts,report(on).body.counts);
  assert.equal(renderReportSheet(data,report(data),state,{now}),renderReportSheet(on,report(on),state,{now}),'the whole report is the same');
  // Garmin switched off as well: no body data, as before.
  const none=reportFixture('full');none.api_enabled=false;none.garmin_enabled=false;assert.equal(hasSignalData(none),false);assert.equal(report(none).body,null);assert.doesNotMatch(renderReportSheet(none,report(none),state,{now}),/data-report-section="body"|Includes data from Garmin/);
});
