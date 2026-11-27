import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeReadinessDecision,generateAlerts,signalContext,BODY_STATUS_LEVELS,NO_LOAD_REASON,MIN_REASON,NO_SIGNALS_REASON } from '../public/lib/wellness-signals.js';

// Body status 1: test/readiness-vectors.json holds sync.py-shaped inputs and outputs so
// Coach can replay them through the real sync.py (_generate_alerts, _compute_readiness_decision).
const VECTORS=JSON.parse(readFileSync(new URL('./readiness-vectors.json',import.meta.url),'utf8')),CASES=VECTORS.cases;
const DERIVED_KEYS=['latest_hrv','latest_rhr','hrv_baseline_7d','rhr_baseline_7d','recovery_index','recovery_index_yesterday'];

test('vectors: at least 25 cases in sync.py argument shapes for _compute_readiness_decision and _generate_alerts',()=>{
  assert.ok(CASES.length>=25,String(CASES.length));assert.equal(new Set(CASES.map(c=>c.name)).size,CASES.length,'unique names');
  for(const c of CASES){
    assert.deepEqual(Object.keys(c.args),['derived_metrics','alerts','latest_wellness','activities','race_calendar','current_tsb'],c.name);
    assert.deepEqual(Object.keys(c.args.derived_metrics),DERIVED_KEYS,c.name);assert.deepEqual(Object.keys(c.args.latest_wellness),['sleepSecs'],c.name);
    assert.deepEqual([c.args.activities,c.args.race_calendar,c.args.current_tsb],[[],{},null],c.name);
    assert.deepEqual(Object.keys(c.alerts_args),['derived_metrics','wellness_7d','tss_7d_total','tss_28d_total'],c.name);assert.equal(c.alerts_args.wellness_7d.length,7,c.name);
    assert.deepEqual(c.alerts_args.derived_metrics,c.args.derived_metrics,c.name);
  }
  assert.match(VECTORS.replay,/_generate_alerts\(\*\*alerts_args\)/);assert.match(VECTORS.replay,/_compute_readiness_decision\(\*\*args\)/);
});
test('vectors: the port reproduces every alerts list and decision, and both meet the hand-written expectations',()=>{
  for(const c of CASES){
    assert.deepEqual(generateAlerts(c.alerts_args.derived_metrics,c.alerts_args.wellness_7d),c.args.alerts,c.name+' alerts');
    const a=c.args,out=computeReadinessDecision(a.derived_metrics,a.alerts,a.latest_wellness,a.activities,a.race_calendar,a.current_tsb);
    assert.deepEqual(out,c.expected,c.name);
    assert.deepEqual([out.recommendation,out.priority,out.reason],[c.check.recommendation,c.check.priority,c.check.reason],c.name);
    assert.deepEqual(Object.fromEntries(['hrv','rhr','sleep','ri'].map(k=>[k,out.signals[k].status])),c.check.statuses,c.name);
    assert.deepEqual(a.alerts.map(x=>`${x.metric}:${x.severity}:${x.persistence_days}`),c.check.alerts,c.name);
    // Section 11 shape: field order as sync.py builds the dict; tsb only from the P2 step on.
    assert.deepEqual(Object.keys(out),['recommendation','priority','signals','signal_summary','phase_context','race_week_defers','modification','reason','alarm_refs'],c.name);
    assert.deepEqual(Object.keys(out.signals),out.priority<2?['hrv','rhr','sleep','acwr','ri']:['hrv','rhr','sleep','acwr','ri','tsb'],c.name);
    assert.deepEqual(out.phase_context,{phase:null,phase_week:null,amber_threshold:2,modifier_applied:'default'},c.name);assert.equal(out.race_week_defers,false,c.name);
    assert.equal(c.peakfade.body_status_level,c.name==='no_signals'?null:BODY_STATUS_LEVELS[out.recommendation],c.name);
  }
});
test('vectors cover every branch reachable without TSB and ACWR and every requested boundary',()=>{
  const covers=new Set(CASES.flatMap(c=>c.covers));
  for(const tag of ['P0 RI','P0 tier-1 alarm','P1 RI persistent','P1 tier-1 persistent','P2 two red','P2 one red','P2 two amber','P3','limited-data note','Peakfade no signals','Peakfade minimum','Peakfade SDNN',
    'boundary RI 0.6','boundary RI 0.7','boundary HRV -10','boundary HRV -20','boundary RHR +3','boundary RHR +5','boundary sleep 5 h','boundary sleep 7 h','alerts persistence 2','alerts persistence >2','alerts persistence gap'])assert.ok(covers.has(tag),tag);
  const by=name=>CASES.find(c=>c.name===name);
  // The boundaries themselves, read from the inputs.
  assert.equal(by('ri_exactly_0_6_p1').args.derived_metrics.recovery_index,0.6);assert.equal(by('ri_exactly_0_6_p1').expected.priority,1,'0.6 is not below 0.6');
  assert.equal(by('ri_exactly_0_7_green').args.derived_metrics.recovery_index,0.7);assert.equal(by('ri_exactly_0_7_green').expected.signals.ri.status,'green','0.7 is not below 0.7');
  assert.deepEqual([by('hrv_delta_minus_10_amber').expected.signals.hrv.delta_pct,by('hrv_delta_minus_20_red').expected.signals.hrv.delta_pct],[-10,-20]);
  assert.deepEqual([by('rhr_delta_plus_3_amber').expected.signals.rhr.delta_bpm,by('rhr_delta_plus_5_red').expected.signals.rhr.delta_bpm],[3,5]);
  assert.deepEqual([by('sleep_exactly_5h_amber').expected.signals.sleep.hours,by('sleep_exactly_7h_green').expected.signals.sleep.hours],[5,7]);
  assert.deepEqual(CASES.filter(c=>c.expected.signal_summary.unavailable>3&&c.expected.priority===3).map(c=>c.name).sort(),['limited_data_sleep_only','no_signals','peakfade_minimum_baseline']);
  assert.doesNotMatch(by('sleep_missing_three_unavailable_no_note').expected.reason,/limited data/,'exactly 3 unavailable: no note');
});
test('vectors: sync.py texts, Python rounding and number printing, checked by hand',()=>{
  const by=name=>CASES.find(c=>c.name===name),alert=(name,metric)=>by(name).args.alerts.find(a=>a.metric===metric);
  assert.equal(alert('hrv_alarm_three_days_p0','hrv').context,'HRV 36 is 23.2% below baseline, persisting 3 days.');assert.equal(alert('hrv_alarm_three_days_p0','hrv').threshold,'↓>20% vs baseline (46.9)');
  assert.equal(alert('rhr_alarm_three_days_p0','rhr').context,'RHR 66 is 5.7bpm above baseline, persisting 3 days.');
  assert.equal(alert('ri_exactly_0_6_p1','recovery_index').context,'RI 0.6 < 0.7 for 2+ consecutive days (yesterday 0.65). Monitor — if persists 3+ days, deload review required.');
  // A float window (57.5, 32.5, 30) gives sync.py a float baseline: 50.0, not 50.
  assert.equal(alert('ri_exactly_0_6_p1','hrv').threshold,'↓>20% vs baseline (50.0)');assert.equal(alert('ri_exactly_0_6_p1','hrv').context,'HRV 30 is 40.0% below baseline. Monitor — alarm if persists >2 days.');
  assert.match(readFileSync(new URL('./readiness-vectors.json',import.meta.url),'utf8'),/"hrv_baseline_7d": 50\.0,/,'written as a Python float');
  assert.equal(alert('rhr_delta_plus_5_red','rhr').threshold,'↑≥5bpm vs baseline (60)','an all-int window with a whole mean stays an int');
  assert.equal(alert('ri_below_0_6_p0','recovery_index').context,`RI ${by('ri_below_0_6_p0').args.derived_metrics.recovery_index} < 0.6. Immediate deload required.`);
  // Python round: 25190 s is 6.997 h -> 7.0 (green); -19.96 % rounds to -20.0 (red) yet no alert fires on the unrounded change.
  assert.equal(by('sleep_25190s_rounds_to_7h_green').expected.signals.sleep.hours,7);assert.equal(by('sleep_17990s_rounds_to_5h_amber').expected.signals.sleep.status,'amber');
  assert.deepEqual([by('hrv_minus_19_96_rounds_red_no_alert').expected.signals.hrv.status,by('hrv_minus_19_96_rounds_red_no_alert').args.alerts.length],['red',0]);
  assert.deepEqual([by('rhr_plus_4_96_rounds_red_no_alert').expected.signals.rhr.status,by('rhr_plus_4_96_rounds_red_no_alert').args.alerts.length],['red',0]);
  assert.match(by('no_signals').expected.reason,/Note: 6 signals unavailable — limited data\.$/);
  assert.deepEqual(by('two_amber_watch').expected.modification,{triggers:['rhr','sleep'],suggested_adjustments:{intensity:'reduce',volume:'reduce',cap_zone:null}});
  assert.deepEqual(by('sleep_4h59m_red').expected.modification.suggested_adjustments,{intensity:'preserve',volume:'reduce',cap_zone:null},'sleep only');
  assert.deepEqual(by('hrv_delta_minus_20_red').expected.modification.suggested_adjustments,{intensity:'reduce',volume:'preserve',cap_zone:null},'autonomic only');
  assert.equal(by('two_red_strain').expected.modification,null,'skip carries no modification');
});

// End to end: each window as Peakfade rows from one source gives the same sync.py
// output through signalContext, plus only the labelled Peakfade additions.
const ZONE='Europe/Copenhagen',NOW=Date.parse('2026-11-19T21:00:00Z');
function peakfade(c){
  const sdnn=c.peakfade.rule==='peakfade_sdnn_extension',rows=[];
  for(const w of c.alerts_args.wellness_7d)for(const [metric,value,unit] of [['hrv',w.hrv,'ms'],['resting_hr',w.restingHR,'bpm']])if(value!==null)
    rows.push({id:`${metric}-${w.id}`,source_id:'key:device',source_kind:'api_key',source_label:'Device',metric,local_date:w.id,timezone:ZONE,value,unit,hrv_type:metric==='hrv'?(sdnn?'SDNN':'RMSSD'):null});
  if(c.args.latest_wellness.sleepSecs!==null)rows.push({id:'sleep',source_id:'key:device',source_kind:'api_key',source_label:'Device',metric:'sleep_hours',local_date:'2026-11-19',timezone:ZONE,value:c.args.latest_wellness.sleepSecs/3600,unit:'h',hrv_type:null});
  return signalContext({settings:{timezone:ZONE},daily_metric_values:rows,metric_preferences:[],jabs:[]},{now:NOW,zone:ZONE}).day('2026-11-19');
}
const plain=decision=>({...decision,signals:Object.fromEntries(Object.entries(decision.signals).map(([key,{reason,...value}])=>[key,reason&&![NO_LOAD_REASON,MIN_REASON].includes(reason)?{...value,reason}:value]))});
test('vectors end to end: Peakfade rows from one source give the vector output, with only labelled Peakfade additions',()=>{
  for(const c of CASES){
    const s=peakfade(c);
    assert.deepEqual(s.alerts,c.args.alerts,c.name+' alerts');
    for(const key of ['acwr','tsb'])if(s.readiness_decision.signals[key])assert.equal(s.readiness_decision.signals[key].reason,NO_LOAD_REASON,c.name);
    if(c.name==='no_signals'){
      assert.deepEqual([s.readiness_decision.recommendation,s.readiness_decision.priority,s.readiness_decision.reason,s.readiness_decision.modification,s.readiness_decision.alarm_refs],[null,null,NO_SIGNALS_REASON,null,[]]);
      assert.deepEqual([s.body_status.level,s.body_status.status,s.body_status.reason],[null,'unavailable',NO_SIGNALS_REASON]);
      assert.deepEqual(plain(s.readiness_decision).signals,c.expected.signals);continue;
    }
    // The 0 s sleep case: Peakfade stores 0 h, which is no sleep value, exactly like sleepSecs 0.
    assert.deepEqual(plain(s.readiness_decision),c.expected,c.name);
    // Body status 5 (149a): where a 7-day normal is still building, the vector's go stays in
    // readiness_decision and the Peakfade layer shows Pending in place of the vector's Good.
    if(s.body_status.status==='pending')assert.deepEqual([c.peakfade.body_status_level,s.body_status.level,s.readiness_decision.recommendation],['good',null,'go'],c.name);
    else assert.equal(s.body_status.level,c.peakfade.body_status_level,c.name);
  }
  assert.deepEqual(CASES.filter(c=>peakfade(c).body_status.status==='pending').map(c=>c.name),['peakfade_minimum_baseline'],'only the minimum case is Pending');
});
