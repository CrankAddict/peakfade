import test from 'node:test';
import assert from 'node:assert/strict';
import { metricIndex, selectMetric, sourceOrder, effectiveWeights } from '../public/lib/daily-metrics.js';
import { signalContext, SDNN_RULE, pyRound, exactMean } from '../public/lib/wellness-signals.js';
import { addDays } from '../public/lib/planner.js';
import { weightTrend } from '../public/lib/logs.js';
import { mixedData, mixedValues, mixedNormalData, NORMAL_DAY, NORMAL_WINDOW, GAP_DAY, GARMIN_SOURCE, INTERVALS_SOURCE, INTERVALS_SDNN_SOURCE, INTERVALS_NOW } from '../scripts/intervals-fixtures.mjs';

// 140a with Garmin and Intervals.icu (Daniel, 57538): the rule itself is unchanged and
// works per measurement and per day. These cases pin it for the mixed sources.
const days=()=>[...new Set(mixedValues().map(r=>r.local_date))].sort();
const effective=(data,day,metric)=>selectMetric(metricIndex(data),day,metric).effective;
const main=(data,id)=>({...data,metric_preferences:['weight','sleep_hours','hrv','resting_hr'].map(metric=>({metric,source_id:id,updated_at:1}))});

test('HRV and sleep only from Intervals.icu, weight and resting HR from Garmin: each measurement takes its one source every day',()=>{
  const data=main(mixedData(),'garmin');
  for(const day of days()){
    for(const metric of ['hrv','sleep_hours']){const row=effective(data,day,metric);if(row&&!(metric==='sleep_hours'&&day===GAP_DAY))assert.equal(row.source_id,'intervals',day+' '+metric);}
    for(const metric of ['resting_hr']){const row=effective(data,day,metric);assert.equal(row?.source_id,'garmin',day+' '+metric);}
  }
  // Weight from Garmin reaches the weight views through the same rule.
  assert.ok(effectiveWeights(data).length>0);assert.ok(effectiveWeights(data).every(w=>w.source_id==='garmin'));
});

test('a gap in the main source is filled by the next source in connection order; the day is never left empty',()=>{
  const data=mixedData({main:'intervals'});
  assert.deepEqual(sourceOrder(data),['intervals','garmin']);
  // Intervals.icu (main) has no sleep on the gap day: Garmin's sleep counts then, and only then.
  const gap=selectMetric(metricIndex(data),GAP_DAY,'sleep_hours');
  assert.equal(gap.effective.source_id,'garmin');assert.deepEqual(gap.alternatives.map(r=>r.source_id),['garmin']);
  for(const day of days()){
    for(const metric of ['weight','sleep_hours','hrv','resting_hr']){
      const any=mixedValues().some(r=>r.local_date===day&&r.metric===metric),s=selectMetric(metricIndex(data),day,metric);
      assert.equal(s.status,any?'recorded':'not_recorded',day+' '+metric);
    }
  }
  // Both sources on one day: the main source counts; switching the main source switches the day.
  const both={...data,daily_metric_values:[...data.daily_metric_values,{...data.daily_metric_values.find(r=>r.source_id==='garmin'&&r.metric==='resting_hr'&&r.local_date==='2026-11-16'),id:'intervals-rhr',source_id:'intervals',source_label:'Intervals.icu',value:55,original_value:55}]};
  assert.equal(effective(both,'2026-11-16','resting_hr').source_id,'intervals');
  assert.equal(effective(main(both,'garmin'),'2026-11-16','resting_hr').source_id,'garmin');
  assert.deepEqual(selectMetric(metricIndex(both),'2026-11-16','resting_hr').alternatives.map(r=>r.source_id),['intervals','garmin']);
  // Without a saved main source the first connected source (Garmin, 27 Oct) counts first.
  assert.equal(effective({...both,metric_preferences:[]},'2026-11-16','resting_hr').source_id,'garmin');
});

test('Manual still counts first over Garmin and Intervals.icu',()=>{
  const data=mixedData({main:'intervals'});
  const manual={...data.daily_metric_values.find(r=>r.source_id==='intervals'&&r.metric==='hrv'&&r.local_date==='2026-11-16'),id:'manual-hrv',source_id:'manual',source_kind:'manual',source_label:'Manual',value:47,original_value:47};
  const withManual={...data,daily_metric_values:[...data.daily_metric_values,manual]};
  assert.equal(effective(withManual,'2026-11-16','hrv').source_id,'manual');
  assert.deepEqual(selectMetric(metricIndex(withManual),'2026-11-16','hrv').alternatives.map(r=>r.source_id),['manual','intervals']);
});

// Intervals.icu 2 (Daniel, 22 Nov 2026): rule 133 is retired. Every day of a 7-day window uses the value
// that day uses under 140a, whatever its source; rMSSD and SDNN never mix. These replace the connection 1
// tests that pinned HRV normals to Intervals.icu values only and resting HR normals to Garmin values only.
const window=(metric,days=NORMAL_WINDOW[metric])=>Object.values(days).map(([,value])=>value);
const mean1=values=>pyRound(exactMean(values),1);
test('a window mixing Garmin, Intervals.icu and Manual values gives a normal from all of them; Body status shows',()=>{
  const data=mixedNormalData(),ctx=signalContext(data,{now:INTERVALS_NOW}),day=ctx.day(NORMAL_DAY);
  assert.deepEqual(new Set(Object.values(NORMAL_WINDOW.hrv).map(([source])=>source)),new Set(['garmin','manual','intervals']));
  // Each day's value is the one the source rule picks: Garmin, then Manual on 17 Nov, then Intervals.icu (main) over Garmin.
  for(const [metric,days] of Object.entries(NORMAL_WINDOW))for(const [d,[source]] of Object.entries(days))assert.equal(effective(data,d,metric).source_id,source,`${metric} ${d}`);
  assert.deepEqual([day.hrv.baseline_values,day.hrv.baseline_7d],[7,mean1(window('hrv'))]);
  assert.deepEqual([day.resting_hr.baseline_values,day.resting_hr.baseline_7d],[7,mean1(window('resting_hr'))]);
  // Every value keeps its own source on the day's signal; the normal itself spans sources.
  assert.deepEqual([day.hrv.source_id,day.hrv.source_label,day.resting_hr.source_id,day.resting_hr.source_label],['intervals','Intervals.icu','intervals','Intervals.icu']);
  assert.deepEqual([day.body_status.status,day.body_status.level],['available','good']);
  assert.equal(day.body_status.peakfade_rules.includes('peakfade_same_source'),false,'the retired rule is not listed');
  // Persistence, the previous-day RI and wellness_7d use the same per-day values.
  const inputs=ctx.inputs(NORMAL_DAY);
  assert.deepEqual(inputs.alerts_args.wellness_7d.map(w=>w.hrv),window('hrv'));assert.deepEqual(inputs.alerts_args.wellness_7d.map(w=>w.restingHR),window('resting_hr'));
  const [prevHrv,prevRhr]=[NORMAL_WINDOW.hrv['2026-11-18'][1],NORMAL_WINDOW.resting_hr['2026-11-18'][1]];
  assert.equal(day.ri.previous_day_value,pyRound((prevHrv/day.hrv.baseline_7d)/(prevRhr/day.resting_hr.baseline_7d),2));
  assert.deepEqual(inputs.derived_metrics.recovery_index_yesterday,day.ri.previous_day_value);
});
test('switching the main source mid-window does not pause Body status, and a gap in the main source does not restart the normal',()=>{
  // Intervals.icu (connected on 18 Nov) has 2 values in the window: the retired rule gave 2 of 3 and Pending.
  assert.equal(Object.values(NORMAL_WINDOW.hrv).filter(([source])=>source==='intervals').length,2);
  for(const main of ['intervals','garmin',null]){
    const ctx=signalContext(mixedNormalData({main}),{now:INTERVALS_NOW});
    for(const d of ['2026-11-18','2026-11-19']){
      const day=ctx.day(d),label=`main ${main} ${d}`;
      assert.equal(day.body_status.status,'available',label);assert.notEqual(day.hrv.reason,'baseline_below_peakfade_minimum',label);
      assert.ok(day.hrv.baseline_values>=6&&day.resting_hr.baseline_values>=6,label);
    }
  }
  // The gap day: Intervals.icu (main) has no sleep on 17 Nov, Garmin's counts, and the sleep signal stays.
  assert.equal(signalContext(mixedData({main:'intervals'}),{now:INTERVALS_NOW}).day(GAP_DAY).sleep_hours.source_id,'garmin');
  // A Manual value on the newest day joins the same normal instead of starting its own.
  const data=mixedNormalData(),manual={...data.daily_metric_values.find(r=>r.metric==='hrv'&&r.local_date===NORMAL_DAY&&r.source_id==='intervals'),id:'manual-hrv-19',source_id:'manual',source_kind:'manual',source_label:'Manual',value:47,original_value:47};
  const day=signalContext({...data,daily_metric_values:[...data.daily_metric_values,manual]},{now:INTERVALS_NOW}).day(NORMAL_DAY);
  assert.deepEqual([day.hrv.source_id,day.hrv.baseline_values,day.hrv.baseline_7d,day.body_status.status],['manual',7,mean1([...window('hrv').slice(0,6),47]),'available']);
});
test('an SDNN-only day compares only with SDNN values, from whichever source each day has them',()=>{
  const data=mixedData({main:'intervals'}),sdnnDays=['2026-11-14','2026-11-15','2026-11-16','2026-11-18'];
  const base=data.daily_metric_values.find(r=>r.source_id==='intervals'&&r.metric==='hrv'&&r.local_date==='2026-11-16');
  const sdnn=sdnnDays.map((d,i)=>({...base,id:'intervals-sdnn-'+d,source_id:'intervals-sdnn',local_date:d,hrv_type:'SDNN',value:70+i,original_value:70+i}));
  // A Manual SDNN value on 13 Nov joins the SDNN normal; rMSSD values on those days never do.
  const manual={...base,id:'manual-sdnn-13',source_id:'manual',source_kind:'manual',source_label:'Manual',local_date:'2026-11-13',hrv_type:'SDNN',value:75,original_value:75};
  const withSdnn={...data,metric_sources:[GARMIN_SOURCE,INTERVALS_SOURCE,INTERVALS_SDNN_SOURCE],daily_metric_values:[...data.daily_metric_values,...sdnn,manual]};
  assert.deepEqual(sourceOrder(withSdnn),['intervals','garmin','intervals-sdnn']);
  // 18 Nov has no rMSSD (fixture gap): the SDNN value counts, with Peakfade's SDNN rule, against SDNN values only.
  const ctx=signalContext(withSdnn,{now:INTERVALS_NOW}),day=ctx.day('2026-11-18');
  assert.deepEqual([day.hrv.source_id,day.hrv.hrv_type,day.hrv.rule,day.hrv.baseline_values,day.hrv.baseline_7d],['intervals-sdnn','SDNN',SDNN_RULE,5,mean1([75,70,71,72,73])]);
  assert.deepEqual(ctx.inputs('2026-11-18').alerts_args.wellness_7d.map(w=>w.hrv),[null,75,70,71,72,null,73]);
  // A Garmin rMSSD value on that day comes before the SDNN source (connection order), as Section 11 prefers rMSSD.
  const garminHrv={...sdnn[3],id:'garmin-hrv-18',source_id:'garmin',source_label:'Garmin',hrv_type:'RMSSD',value:50,original_value:50};
  assert.equal(effective({...withSdnn,daily_metric_values:[...withSdnn.daily_metric_values,garminHrv]},'2026-11-18','hrv').source_id,'garmin');
});
test('rMSSD and SDNN never mix: an rMSSD normal skips SDNN-only days and each day\'s rMSSD is picked in source order',()=>{
  const data=mixedData({main:'intervals'}),base=data.daily_metric_values.find(r=>r.source_id==='intervals'&&r.metric==='hrv'&&r.local_date==='2026-11-16');
  // 14 Nov: SDNN only (the rMSSD value removed); 15 Nov: Manual SDNN before Intervals.icu rMSSD in source order.
  const rows=data.daily_metric_values.filter(r=>!(r.metric==='hrv'&&r.local_date==='2026-11-14')).concat(
    {...base,id:'sdnn-14',source_id:'intervals-sdnn',local_date:'2026-11-14',hrv_type:'SDNN',value:90,original_value:90},
    {...base,id:'manual-sdnn-15',source_id:'manual',source_kind:'manual',source_label:'Manual',local_date:'2026-11-15',hrv_type:'SDNN',value:95,original_value:95});
  const mix={...data,metric_sources:[GARMIN_SOURCE,INTERVALS_SOURCE,INTERVALS_SDNN_SOURCE],daily_metric_values:rows},ctx=signalContext(mix,{now:INTERVALS_NOW}),day=ctx.day('2026-11-16');
  const rmssd=d=>rows.find(r=>r.metric==='hrv'&&r.local_date===d&&r.hrv_type==='RMSSD')?.value??null;
  const expected=Array.from({length:7},(_,i)=>rmssd(addDays('2026-11-16',i-6)));
  assert.equal(day.hrv.hrv_type,'RMSSD');assert.equal(expected[4],null,'14 Nov has no rMSSD');
  assert.deepEqual(ctx.inputs('2026-11-16').alerts_args.wellness_7d.map(w=>w.hrv),expected);
  assert.equal(day.hrv.baseline_7d,mean1(expected.filter(v=>v!==null)));
  assert.ok(!ctx.inputs('2026-11-16').alerts_args.wellness_7d.some(w=>w.hrv===90||w.hrv===95),'no SDNN value in an rMSSD window');
  // 15 Nov itself: the Manual SDNN comes first in source order, yet the day's HRV is rMSSD (Section 11 reads rMSSD).
  const fifteen=ctx.day('2026-11-15');assert.deepEqual([fifteen.hrv.hrv_type,fifteen.hrv.reason],['RMSSD','rmssd_used_over_sdnn']);
});
test('weight: Manual, Garmin and Intervals.icu weights form one series with a continuous trend and 7-day average',()=>{
  // effectiveWeights already keeps one weight per day across sources (140a); there is no same-source rule for weight.
  const zone='Europe/Copenhagen',now=Date.parse('2026-11-19T20:00:00Z'),today='2026-11-19',sources=['manual','garmin','intervals'];
  const rows=[],manual=[];
  for(let back=0;back<28;back++){
    if(back%7===3)continue;const day=addDays(today,-back),kg=Math.round((84-0.05*(27-back))*10)/10,source=sources[back%3];
    if(source==='manual'){manual.push({id:'manual-'+day,kg,occurred_at:day+'T06:00:00Z',timezone:zone,date_only:0,source:'manual',notes:''});continue;}
    rows.push({id:source+'-w-'+day,source_id:source,source_kind:'provider',source_label:source==='garmin'?'Garmin':'Intervals.icu',metric:'weight',local_date:day,timezone:zone,observed_at:null,value:kg,unit:'kg',original_value:kg,original_unit:'kg',hrv_type:null});
  }
  const data={settings:{timezone:zone,weight_unit:'kg'},api_enabled:true,garmin_enabled:true,intervals_enabled:true,metric_sources:[GARMIN_SOURCE,INTERVALS_SOURCE],metric_preferences:[],daily_metric_values:rows,weights:manual};
  const weights=effectiveWeights(data),trend=weightTrend(weights,now,zone);
  assert.deepEqual(new Set(weights.map(w=>w.source_id??'manual')),new Set(sources));
  assert.equal(trend.trend.count,24);assert.equal(trend.average.count,6);
  assert.ok(trend.trend.kgPerWeek!==null&&trend.trend.kgPerWeek<0,String(trend.trend.kgPerWeek));assert.ok(trend.average.kg!==null);
  // The same series from one source gives the same trend and average: sources never split the series.
  const single=effectiveWeights({...data,daily_metric_values:[...rows,...manual.map(w=>({id:'g-'+w.id,source_id:'garmin',source_kind:'provider',source_label:'Garmin',metric:'weight',local_date:w.occurred_at.slice(0,10),timezone:zone,observed_at:null,value:w.kg,unit:'kg',original_value:w.kg,original_unit:'kg',hrv_type:null}))].map(r=>({...r,source_id:'garmin',source_label:'Garmin',id:'one-'+r.id})),weights:[]});
  const one=weightTrend(single,now,zone);
  assert.deepEqual([one.trend.count,one.trend.kgPerWeek,one.average.count,one.average.kg],[trend.trend.count,trend.trend.kgPerWeek,trend.average.count,trend.average.kg]);
});

// Intervals.icu 3 (191a): the sleep pattern's 35 nights use the same per-night source rule as the normals.
const nightSources=(data,day)=>Array.from({length:35},(_,i)=>effective(data,addDays(day,i-34),'sleep_hours')?.source_id??null);
test('191a: a 35-night history mixing Garmin, Intervals.icu and Manual sleep gives an assessed sleep pattern',()=>{
  const data=mixedNormalData(),pattern=signalContext(data,{now:INTERVALS_NOW}).day(NORMAL_DAY).sleep_pattern;
  assert.deepEqual(new Set(nightSources(data,NORMAL_DAY)),new Set(['manual','intervals','garmin']),'all three sources among the 35 nights');
  assert.deepEqual([pattern.status,pattern.reason,pattern.reference.observed_nights,pattern.recent.observed_nights],['assessed',null,28,7]);
  // The median is the one of the 28 picked nights, whatever their source; day D's own source is still named.
  const seconds=Array.from({length:28},(_,i)=>Math.round(effective(data,addDays(NORMAL_DAY,i-34),'sleep_hours').value*3600)).sort((a,b)=>a-b);
  assert.equal(pattern.reference.median_seconds,(seconds[13]+seconds[14])/2);
  assert.deepEqual([pattern.source_id,pattern.source_label,pattern.calculation],['intervals','Intervals.icu','disjoint_28d_median_latest3_3600s_v1']);
});
test('191a: a source switch no longer gives "Not assessed"; the pattern equals the one of a single source with the same nights',()=>{
  const zone='Europe/Copenhagen',now=Date.parse('2026-11-19T20:00:00Z'),day='2026-11-19';
  const night=(d,source,hours)=>({id:`${source}-${d}`,source_id:source,source_kind:source==='manual'?'manual':'provider',source_label:{garmin:'Garmin',intervals:'Intervals.icu',manual:'Manual'}[source],metric:'sleep_hours',local_date:d,timezone:zone,observed_at:null,value:hours,unit:'h',hrv_type:null});
  const hours=i=>[7.5,7.2,7.8,7.4,7.6,7.1,7.7][i%7];
  // 28 nights from Garmin, then Intervals.icu (made the main source) for the last 7, with one Manual night.
  const rows=Array.from({length:35},(_,i)=>{const d=addDays(day,i-34);return night(d,i===31?'manual':i<28?'garmin':'intervals',i>=32?6.2:hours(i));});
  const sources=[GARMIN_SOURCE,INTERVALS_SOURCE],prefs=['weight','sleep_hours','hrv','resting_hr'].map(metric=>({metric,source_id:'intervals',updated_at:1}));
  const mixed=signalContext({settings:{timezone:zone},daily_metric_values:rows,metric_sources:sources,metric_preferences:prefs,jabs:[]},{now,zone}).day(day).sleep_pattern;
  assert.deepEqual([mixed.status,mixed.reason,mixed.reference.observed_nights,mixed.recent.observed_nights,mixed.source_id],['assessed',null,28,7,'intervals'],'the retired reading gave not_assessed (incomplete_reference, 0 of 28)');
  assert.equal(mixed.repeat_context,true,'the last three short nights against the 28-night median');
  const single=signalContext({settings:{timezone:zone},daily_metric_values:rows.map(r=>({...r,source_id:'garmin',source_kind:'provider',source_label:'Garmin',id:'one-'+r.id})),metric_sources:[GARMIN_SOURCE],metric_preferences:[],jabs:[]},{now,zone}).day(day).sleep_pattern;
  const {source_id,source_label,...rest}=mixed,{source_id:s1,source_label:l1,...restSingle}=single;
  assert.deepEqual(rest,restSingle,'only the named day D source differs');
  assert.doesNotMatch(JSON.stringify(mixed),/other_source_only/);
});
