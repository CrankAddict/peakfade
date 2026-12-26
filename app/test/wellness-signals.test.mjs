import { before498a,beforeChartTools,beforeChartCapabilities } from './mcp-chart-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { signalContext,pyRound,exactMean,localDater,SIGNAL_METADATA,SDNN_RULE,SECTION11_RULE,MIN_REASON,MIN_RULE } from '../public/lib/wellness-signals.js';
import { localDate } from '../public/lib/planner.js';
import { renderRecap,renderSignalGrid } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderSources } from '../public/lib/sources.js';
// 410a: Recap's day cells open the shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now,staticOpen:options.staticOpen});
import { renderWellness } from '../public/lib/wellness.js';
import { followedShell } from '../public/lib/coach-view.js';
import { shell } from '../public/lib/render.js';
import { SIGNAL_HELP,SIGNAL_WORDS,metricDayView } from '../public/lib/metric-ui.js';
import { SHELL_PATHS,SHELL_VERSION } from '../public/lib/shell-cache.js';
import { MCP_TOOLS,MCP_VALIDATION_TOOLS } from '../server/mcp-tools.js';
import { MCP_INSTRUCTIONS,MCP_READINESS_INSTRUCTIONS,MCP_DATA_INSTRUCTIONS,MCP_VERSIONS } from '../server/mcp.js';
import { signalsFixture,SIGNALS_NOW,SIGNAL_VARIANTS } from '../scripts/signals-fixtures.mjs';
import { seedSignals,withoutSignals } from './wellness-signals-fixtures.mjs';
import { withoutAiOutput } from './ai-output-fixtures.mjs';
import { withoutWeightTrend } from './weight-trend-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';
import { rpcUsage } from './oauth-fixtures.mjs';
import { historyAccount, GLEMWAY_ONLY, SWITCHER, PLAN_NOW } from './combination-fixture.mjs';
import { compactSignals,SIGNAL_METADATA_COMPACT } from '../server/mcp-compact.js';

// Wellness signals 1: Section 11 (protocol 11.113) wellness interpretation, mirrored from sync.py.
const ZONE='Europe/Copenhagen',NOW=Date.parse('2026-11-19T20:00:00Z'),D='2026-11-19';
const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const unit={sleep_hours:'h',hrv:'ms',resting_hr:'bpm'};
const row=(day,metric,value,{source='key:a',label='Device A',type='RMSSD',kind='api_key'}={})=>({id:`${source}|${metric}|${day}`,source_id:source,source_kind:kind,source_label:label,metric,local_date:day,timezone:ZONE,observed_at:null,value,unit:unit[metric],hrv_type:metric==='hrv'?type:null});
const series=(metric,values,options)=>values.map((value,i)=>value===null?null:row(shift(D,i-values.length+1),metric,value,options)).filter(Boolean);
const signals=(rows,{jabs=[],preferences=[],sources=[],now=NOW,zone=ZONE,day=D}={})=>signalContext({settings:{timezone:zone},daily_metric_values:rows,metric_sources:sources,metric_preferences:preferences,jabs},{now,zone}).day(day);

test('Python round and statistics.mean semantics: exact value, ties to even, one correct rounding',()=>{
  for(const [x,n,expected] of [[45.25,1,45.2],[45.35,1,45.4],[0.125,2,0.12],[0.375,2,0.38],[2.675,2,2.67],[-2.5,0,-2],[-9.95,1,-9.9],[-10.05,1,-10.1],[0.695,2,0.69],[1e-15,1,0]])assert.equal(pyRound(x,n),expected,`${x} ${n}`);
  assert.equal(exactMean([0.1,0.2,0.3]),0.2);assert.notEqual((0.1+0.2+0.3)/3,0.2,'naive mean differs: the exact mean is required');
  assert.equal(exactMean([58,59,61]),178/3);
});
test('HRV at -9.9 / -10 / -19.9 / -20 % and higher values classify as Section 11 does',()=>{
  // Six earlier values and day D average exactly 100.0 ms.
  for(const [value,delta,status] of [[90.1,-9.9,'green'],[90,-10,'amber'],[80.1,-19.9,'amber'],[80,-20,'red'],[130,30,'green']]){
    const s=signals(series('hrv',[100,100,100,100,100,700-500-value,value])).hrv;
    assert.equal(s.baseline_7d,100);assert.equal(s.delta_pct,delta);assert.equal(s.status,status,String(value));assert.equal(s.rule,SECTION11_RULE);assert.equal(s.baseline_values,7);
  }
});
test('resting HR at +2.9 / +3 / +4.9 / +5 bpm and lower values classify as Section 11 does',()=>{
  for(const [value,delta,status] of [[62.9,2.9,'green'],[63,3,'amber'],[64.9,4.9,'amber'],[65,5,'red'],[52,-8,'green']]){
    const s=signals(series('resting_hr',[60,60,60,60,60,420-300-value,value])).resting_hr;
    assert.equal(s.baseline_7d,60);assert.equal(s.delta_bpm,delta);assert.equal(s.status,status,String(value));
  }
});
test('sleep at 4:59 / 5:00 / 6:59 / 7:00 classifies on hours, with no score or quality',()=>{
  for(const [minutes,status] of [[299,'red'],[300,'amber'],[419,'amber'],[420,'green']]){
    const s=signals([row(D,'sleep_hours',minutes/60)]).sleep_hours;assert.equal(s.status,status,String(minutes));assert.deepEqual(Object.keys(s),['status','value','source_id','source_label','rule','reason']);
  }
});
test('Recovery Index: single-day 0.65 stays green, two days below 0.7 is amber, below 0.6 is red',()=>{
  const one=signals([...series('hrv',[60,60,60,60,60,60,41]),...series('resting_hr',[50,50,50,50,50,50,56])]).ri;
  assert.deepEqual(one,{status:'green',value:0.65,previous_day_value:1.07,rule:SECTION11_RULE,reason:null,persistence_days:1,persists_over_2_days:false},'1c adds the persistence fields');
  const two=signals([...series('hrv',[60,60,60,60,60,41,41]),...series('resting_hr',[50,50,50,50,50,56,56])]).ri;
  assert.equal(two.value,0.69);assert.equal(two.previous_day_value,0.69);assert.equal(two.status,'amber');
  const low=signals([...series('hrv',[60,60,60,60,60,60,30]),...series('resting_hr',[50,50,50,50,50,50,60])]).ri;
  assert.ok(low.value<0.6);assert.equal(low.status,'red');
  // sync.py: yesterday's values against today's baselines; a missing yesterday never makes amber.
  const gap=signals([...series('hrv',[60,60,60,60,60,null,41]),...series('resting_hr',[50,50,50,50,50,null,56])]).ri;
  assert.equal(gap.previous_day_value,null);assert.notEqual(gap.status,'amber');
  assert.equal(signals(series('hrv',[50])).ri.status,'unavailable');
});
test('baseline windows: day D included, gaps, a single value, D-7 excluded and historical days use their own window',()=>{
  // 1c (Peakfade minimum): one and two values keep their baseline visible but get no colour.
  const one=signals([row(D,'hrv',42)]).hrv;assert.deepEqual([one.baseline_7d,one.baseline_values,one.delta_pct,one.status,one.reason],[42,1,null,'unavailable',MIN_REASON],'one value is its own baseline, never green');
  const two=signals([row(shift(D,-1),'hrv',60),row(D,'hrv',50)]).hrv;assert.deepEqual([two.baseline_7d,two.baseline_values,two.delta_pct,two.status,two.reason],[55,2,null,'unavailable',MIN_REASON]);
  const gaps=signals([row(shift(D,-7),'hrv',10),row(shift(D,-6),'hrv',60),row(shift(D,-3),'hrv',60),row(D,'hrv',51)]).hrv;
  assert.equal(gaps.baseline_values,3,'D-7 is outside D-6..D');assert.equal(gaps.baseline_7d,57);assert.equal(gaps.status,'amber','three values give a colour');
  const rows=[...series('resting_hr',[58,58,58,58,58,58,58]),row(shift(D,1),'resting_hr',70)];
  assert.equal(signals(rows).resting_hr.baseline_7d,58,'later values never reach an earlier day');
  assert.equal(signals(rows,{day:shift(D,1),now:NOW+86400000}).resting_hr.baseline_7d,59.7);
  assert.equal(signals([]).hrv.status,'unavailable');assert.equal(signals([]).hrv.reason,'not_recorded');
});
test('time zone and DST edges: local dates drive windows; doses are dated in the person zone',()=>{
  const dst='2026-10-25',rows=[...Array.from({length:7},(_,i)=>row(shift(dst,i-3),'resting_hr',58+i))];
  assert.equal(signals(rows,{day:shift(dst,3),now:Date.parse('2026-10-29T12:00:00Z')}).resting_hr.baseline_values,7,'seven local dates across the autumn change');
  const jabs=[{id:'late',occurred_at:'2026-10-24T22:30:00Z',substance_id:'semaglutide',dose:1},{id:'next',occurred_at:'2026-10-31T23:30:00Z',substance_id:'semaglutide',dose:1}];
  const at=Date.parse('2026-11-02T12:00:00Z');
  assert.equal(signals([],{jabs,day:'2026-10-25',now:at}).dose_context[0].days_since_last_dose,0,'00:30 CEST on 25 Oct is that day');
  assert.equal(signals([],{jabs,day:'2026-11-01',now:at}).dose_context[0].days_since_last_dose,0,'00:30 CET on 1 Nov is that day');
  assert.equal(signals([],{jabs,day:'2026-10-25',now:at,zone:'America/New_York'}).dose_context[0].days_since_last_dose,1,'the same instant is 24 Oct in New York');
  // The cached dose dater gives exactly planner.localDate, including both DST changes.
  for(const zone of [ZONE,'America/New_York','Pacific/Auckland','UTC']){const dater=localDater(zone);
    for(let at=Date.parse('2026-03-27T00:00:00Z');at<Date.parse('2026-04-07T00:00:00Z');at+=1800000)assert.equal(dater(at),localDate(at,zone),zone+' '+at);
    for(let at=Date.parse('2026-10-23T00:00:00Z');at<Date.parse('2026-11-03T00:00:00Z');at+=1800000)assert.equal(dater(at),localDate(at,zone),zone+' '+at);}
});
test('SDNN-only: same thresholds against an SDNN-only baseline under the Peakfade label',()=>{
  const sdnn={source:'key:apple',label:'Apple Health',type:'SDNN'};
  const s=signals([...series('hrv',[100,100,100,100,100,110,90],sdnn),...series('resting_hr',[58,58,58,58,58,58,58],sdnn)]);
  assert.equal(s.hrv.status,'amber');assert.equal(s.hrv.rule,SDNN_RULE);assert.equal(s.hrv.reason,'rmssd_missing_sdnn_available');assert.equal(s.hrv.hrv_type,'SDNN');
  assert.equal(s.ri.rule,SDNN_RULE);assert.notEqual(s.ri.status,'unavailable');
  assert.match(SIGNAL_METADATA.rules[SDNN_RULE],/Not a Section 11 value and not comparable with rMSSD/);
});
test('a day with both types uses rMSSD; SDNN and rMSSD never share a baseline',()=>{
  const sdnn={source:'manual',label:'Manual',type:'SDNN',kind:'manual'},rmssd={source:'key:ring',label:'Ring',type:'RMSSD'};
  const rows=[...series('hrv',[90,90,90,90,90,90,90],sdnn),...series('hrv',[null,null,null,null,40,40,30],rmssd)];
  const s=signals(rows).hrv;
  assert.equal(s.source_id,'key:ring');assert.equal(s.hrv_type,'RMSSD');assert.equal(s.reason,'rmssd_used_over_sdnn');assert.equal(s.rule,SECTION11_RULE);
  assert.equal(s.baseline_values,3);assert.equal(s.baseline_7d,36.7,'only the rMSSD values');
  const only=signals(rows,{day:shift(D,-3)}).hrv;assert.equal(only.hrv_type,'SDNN');assert.equal(only.baseline_7d,90,'SDNN days use SDNN only');
  // Negative control: a mixed baseline would give a different value.
  assert.notEqual(pyRound(exactMean([90,90,90,90,90,90,90,40,40,30]),1),s.baseline_7d);
});
// Intervals.icu 2 (Daniel, 22 Nov 2026): rule 133 retired. This test pinned "the selected source uses only its
// own values" (Device B only: 3 values, 62, amber); each day of the window now counts its own value.
test('a source switch inside a window: every day counts the value the source rule picks that day',()=>{
  const a={source:'key:a',label:'Device A'},b={source:'key:b',label:'Device B'};
  const rows=[...series('resting_hr',[50,50,50,50,null,null,null],a),...series('resting_hr',[null,null,null,null,60,60,66],b)];
  const s=signals(rows).resting_hr;assert.equal(s.source_label,'Device B');assert.equal(s.baseline_values,7);assert.equal(s.baseline_7d,55.1);assert.equal(s.delta_bpm,10.9);assert.equal(s.status,'red');
  // Both sources on day D (140a): the first connected counts until a main source is chosen; the earlier days
  // keep their own values either way, so only day D's value changes the normal.
  const both=[...rows,row(D,'resting_hr',51,a)],sources=[{id:'key:b',kind:'api_key',label:'Device B',created_at:1},{id:'key:a',kind:'api_key',label:'Device A',created_at:2}];
  const first=signals(both,{sources}).resting_hr;assert.equal(first.source_label,'Device B');assert.equal(first.baseline_values,7);assert.equal(first.baseline_7d,55.1);
  const chosen=signals(both,{sources,preferences:['weight','sleep_hours','hrv','resting_hr'].map(metric=>({metric,source_id:'key:a'}))}).resting_hr;assert.equal(chosen.source_label,'Device A');assert.equal(chosen.baseline_values,7);assert.equal(chosen.baseline_7d,53);
});
test('invalid HRV outside 10-250 ms is unavailable and never counts towards a baseline',()=>{
  // 1c: three equal values so the Peakfade minimum is met and only validity decides.
  for(const [value,status] of [[9.9,'unavailable'],[10,'green'],[250,'green'],[251,'unavailable']])assert.equal(signals(series('hrv',[value,value,value])).hrv.status,status,String(value));
  const s=signals(series('hrv',[50,50,300,50,5,50,260])).hrv;assert.equal(s.status,'unavailable');assert.equal(s.reason,'outside_valid_range');assert.equal(s.baseline_values,4);assert.equal(s.baseline_7d,50);
  assert.equal(signals([...series('hrv',[50,50,300,50,5,50,260]),...series('resting_hr',[58,58,58,58,58,58,58])]).ri.status,'unavailable');
});
test('sleep pattern: repeated short sleep met and not met, missing and invalid nights stay explicit',()=>{
  const nights=(recent,{reference=Array(28).fill(8)}={})=>signals(series('sleep_hours',[...reference,...recent])).sleep_pattern;
  const met=nights([8,8,8,8,7,7,6.5]);
  assert.deepEqual([met.status,met.repeat_context,met.reference.median_seconds,met.recent.latest_three_difference_sum_seconds,met.recent.run_formatted,met.confidence,met.affects_colour],['assessed',true,28800,12600,'3','low',false]);
  const small=nights([8,8,8,8,7.8,7.8,7.8]);assert.equal(small.repeat_context,false,'below but under 3600 s together');assert.equal(small.recent.latest_three_difference_sum_seconds,2160);
  const equal=nights([8,8,8,8,8,6,6]);assert.equal(equal.repeat_context,false,'equality is not below');
  const gap=nights([8,8,8,8,7,7,6.5],{reference:[...Array(10).fill(8),null,...Array(17).fill(8)]});
  assert.deepEqual([gap.status,gap.reason,gap.repeat_context,gap.reference.median_seconds,gap.reference.missing_dates.length],['not_assessed','incomplete_reference',null,null,1]);
  const partial=nights([null,8,8,8,7,7,6.5]);assert.deepEqual([partial.status,partial.reason,partial.repeat_context,partial.recent.mean_seconds],['partial_recent','partial_recent_window',true,null]);
  const latest=nights([8,8,8,8,7,null,6.5]);assert.deepEqual([latest.status,latest.reason,latest.repeat_context],['not_assessed','incomplete_latest_three',null]);
  const invalid=signals([...series('sleep_hours',[...Array(28).fill(8),8,8,8,8,7,0,6.5])]).sleep_pattern;
  assert.deepEqual(invalid.recent.invalid_dates,[{date:shift(D,-1),reason:'out_of_range_duration'}]);assert.equal(invalid.repeat_context,null);
  // The pattern never changes the sleep colour.
  assert.equal(signals(series('sleep_hours',[...Array(28).fill(8),8,8,8,8,7,7,7.5])).sleep_hours.status,'green');
});
const weekly=(dates,dose=1,id='semaglutide')=>dates.map(([day,amount=dose])=>({id:id+'-'+day,occurred_at:day+'T08:00:00Z',substance_id:id,dose:amount}));
test('dose context: weekly injection days 0-6, a dose increase inside D-6..D, then outside it',()=>{
  const jabs=weekly([['2026-11-06',0.5],['2026-11-13',1],['2026-11-20',1]]),at=Date.parse('2026-11-25T12:00:00Z');
  for(let n=0;n<7;n++){
    const [context]=signals([],{jabs,day:shift('2026-11-13',n),now:at}).dose_context;
    assert.equal(context.days_since_last_dose,n);assert.deepEqual(context.dose_change,{date:'2026-11-13',previous_dose:0.5,dose:1,unit:'mg'});assert.equal(context.affects_colour,false);
  }
  const next=signals([],{jabs,day:'2026-11-20',now:at}).dose_context[0];assert.equal(next.days_since_last_dose,0);assert.equal(next.dose_change,null,'same amount as the previous dose');
  assert.equal(signals([],{jabs,day:'2026-11-12',now:at}).dose_context[0].days_since_last_dose,6);
  assert.equal(signals([],{jabs,day:'2026-12-25',now:Date.parse('2026-12-30T00:00:00Z')}).dose_context.length,0,'no dose within 34 days');
});
test('dose context: daily tablets are left out, several medicines are listed, no doses give none, colours never change',()=>{
  const tablet=Array.from({length:10},(_,i)=>({id:'t'+i,occurred_at:shift('2026-11-10',i)+'T06:00:00Z',custom_id:'tablet',dose:2}));
  const jabs=[...weekly([['2026-11-13']]),...weekly([['2026-11-16']],2.5,'tirzepatide'),...tablet];
  const context=signals([],{jabs}).dose_context;assert.deepEqual(context.map(c=>[c.medication_id,c.days_since_last_dose]),[['semaglutide',6],['tirzepatide',3]]);
  assert.deepEqual(signals([],{jabs:tablet.slice(0,1),day:'2026-11-10'}).dose_context.map(c=>c.medication_id),['tablet'],'a single first dose is still shown');
  assert.deepEqual(signals([]).dose_context,[]);
  const rows=[...series('hrv',[50,50,50,50,50,50,41]),...series('resting_hr',[58,58,58,58,58,58,63]),row(D,'sleep_hours',6)];
  const plain=signals(rows),dosed=signals(rows,{jabs});
  for(const metric of ['sleep_hours','hrv','resting_hr','ri'])assert.deepEqual(dosed[metric],plain[metric],metric);
  // Planned doses never count, and a future logged instant is not yet a dose.
  assert.deepEqual(signals([],{jabs:[{id:'f',occurred_at:'2026-11-19T21:00:00Z',substance_id:'semaglutide',dose:1}]}).dose_context,[]);
});

// App: Recap and Wellness share one day grid. Colour is never the only cue.
const recapOptions={now:SIGNALS_NOW,period:'week',anchor:'2026-11-19'};
const measurements=html=>html.slice(html.indexOf('<section class="recap-measurements"'),html.indexOf('</section>',html.lastIndexOf('<p class="fine signal-help">'))+10);
test('Recap Measurements cells carry the colour, a symbol and the spoken state; the key and help explain it',()=>{
  const html=renderRecap(signalsFixture(),recapOptions),part=measurements(html);
  for(const status of ['green','amber','red','unavailable'])assert.match(part,new RegExp(`class="measurement-day[^"]* signal-${status}"`),status);
  const cell=day=>part.match(new RegExp(`<button type="button" class="measurement-day[^"]*" data-recap-day="${day}" data-recap-cell="measurement-hrv-${day}"[^>]*>[\\s\\S]*?</button>`))[0];
  // Body status 7 (161a): HRV says low or very low; resting HR high or very high.
  assert.match(cell('2026-11-18'),/signal-red/);assert.match(cell('2026-11-18'),/aria-label="18 Nov: HRV, 32 ms · RMSSD\. Wellness signal: very low\. View day details\."/);
  assert.match(cell('2026-11-18'),/<span class="signal-mark"> ↓↓<\/span>/);
  assert.match(cell('2026-11-19'),/signal-unavailable/);assert.match(cell('2026-11-19'),/Wellness signal: no signal\./);assert.match(cell('2026-11-19'),/<span class="signal-mark"> –<\/span>/);
  assert.match(part,/data-recap-cell="measurement-resting_hr-2026-11-19"[^>]*aria-label="19 Nov: Resting heart rate, Not recorded\. View day details\."/,'missing is not coloured');
  assert.match(part,/data-recap-cell="measurement-resting_hr-2026-11-17"[\s\S]{0,400}?signal-mark"> ↑</);
  assert.ok(part.includes('<h3 class="signal-key-title">Wellness signals</h3>'));for(const words of Object.values(SIGNAL_WORDS))assert.ok(part.includes(words),words);
  assert.ok(part.includes(SIGNAL_HELP.replaceAll("'",'&#39;')));assert.match(SIGNAL_HELP,/Not medical advice\.$/);
  assert.doesNotMatch(html,/Readiness[^<]*signal|signal[^<]*Readiness/i,'the check-in strip keeps the Readiness name');
  // Future days and the day dialog for future dates stay unchanged.
  assert.doesNotMatch(cell('2026-11-20'),/signal-/);
});
test('signal colours use theme tokens in light and dark, inside one delimited block',()=>{
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8'),block=css.slice(css.indexOf('/* Wellness signals:'),css.indexOf('/* End wellness signals */'));
  for(const [status,token] of [['green','--accent'],['amber','--log-effect'],['red','--log-hunger']])assert.match(block,new RegExp(`\\.measurement-day\\.signal-${status}\\{[^}]*var\\(${token}\\)`),status);
  assert.doesNotMatch(block,/#[0-9a-f]{3,6}\b|:root|@media/i,'no fixed colours or theme-specific copies');
  for(const token of ['--accent','--log-effect','--log-hunger'])for(const theme of [':root{',':root[data-theme="dark"]{'])assert.ok(css.slice(css.indexOf(theme)).split('}')[0].includes(token+':'),theme+token);
});
test('the day dialog shows Body status first, then value, 7-day normal, change and colour, sleep pattern and dose context',()=>{
  const day=recapDay(signalsFixture(),'2026-11-18',{...recapOptions,staticOpen:true}),details=day.slice(day.indexOf('<section class="signal-details">'));
  assert.match(details,/<dl><dt>Body status<\/dt><dd><span class="signal-badge signal-red"><span aria-hidden="true">↓↓ <\/span>Strain<\/span> HRV low, resting HR high, sleep under 7 h\.<\/dd><dt>Sleep<\/dt>/,'Body status 1: first, one reason line');
  assert.match(details,/<dt>HRV<\/dt><dd><span class="signal-badge signal-red"><span aria-hidden="true">↓↓ <\/span>Very low<\/span> 32 ms · RMSSD · Ring\. 7-day normal 43\.3 ms from 6 values; 26\.1% below\.<\/dd>/);
  assert.match(details,/<dt>Resting heart rate<\/dt><dd><span class="signal-badge signal-red"><span aria-hidden="true">↑↑ <\/span>Very high<\/span> 66 bpm · Ring\. 7-day normal 60\.4 bpm from 7 values; 5\.6 bpm above\./);
  assert.match(details,/<dt>Sleep<\/dt><dd><span class="signal-badge signal-amber"><span aria-hidden="true">↓ <\/span>Under 7 h<\/span> 6 h 18 min · Ring\./);
  assert.doesNotMatch(details,/Recovery Index/,'Body status 1: the Recovery Index row is gone');
  assert.match(details,/Sleep pattern <span class="fine">\(context, low confidence\)<\/span><\/dt><dd>The last three nights were each shorter than your usual 7 h 18 min \(the middle of 28 earlier nights\), 2 h 30 min short together\./);
  assert.match(details,/<dt>Dose context<\/dt><dd><ul><li>Weekly medicine: Day 5 after dose \(logged 13 Nov 2026\)\. Dose amount changed from 0\.5\u00a0mg to 1\u00a0mg on 13 Nov 2026\.<\/li><\/ul><p class="fine">Context only; it never changes a colour or the Body status\.<\/p>/);
  assert.doesNotMatch(details,/Daily pill/,'the daily tablet adds no dose context');
  assert.doesNotMatch(details,/because|should|recommend|skip|reduce|increase your|wait|delay|optimal|best time/i,'facts only, no advice or timing');
  // 418a: the help paragraph (which ends "Not medical advice.") is one link to Facts and sources, Wellness, where it now stands.
  assert.match(details,/<p class="fine"><a href="#sources\/wellness">How Body status works<\/a><\/p><\/section>/);assert.doesNotMatch(details,/Body status combines/);
  assert.ok(renderSources(signalsFixture()).split('id="source-wellness"')[1].split('</section>')[0].includes(SIGNAL_HELP.replaceAll("'",'&#39;')));
});
test('SDNN-only person: the grid line and the dialog say Peakfade’s SDNN rule, not Section 11’s; the cells do not repeat it',()=>{
  const data=signalsFixture('sdnn'),html=renderRecap(data,recapOptions);
  // 147a: the coloured cell's name keeps its signal words but no longer names the rule.
  assert.match(html,/<p class="fine signal-rule">Signals: Peakfade&#39;s SDNN rule, not Section 11&#39;s\.<\/p>/);assert.match(html,/Wellness signal: very low\. View day details\./);
  assert.doesNotMatch(html,/\(Peakfade&#39;s SDNN rule\)/);
  // Body status 4 (143a): the shortened SDNN sentence stays in the day pop-up's HRV row only; the grid's key help drops it.
  // 146a: the sentence names no device.
  assert.doesNotMatch(html,/SDNN HRV (\(Apple\) )?is compared only with SDNN values/);
  assert.match(recapDay(data,'2026-11-18',recapOptions),/SDNN HRV is compared only with SDNN values: Peakfade&#39;s rule, not Section 11&#39;s\./);
  assert.doesNotMatch(renderRecap(signalsFixture(),recapOptions),/signal-rule/,'an rMSSD person has no SDNN label');
});
test('Wellness shows the Recap day grid from the same functions, after Weight and before History',()=>{
  const data=signalsFixture(),page=renderWellness(data,{...recapOptions,periodNow:SIGNALS_NOW}),recapPage=renderRecap(data,recapOptions);
  const grid=renderSignalGrid(data,recapOptions);assert.ok(page.includes(grid));
  const order=['data-checkin="feeling"','id="wellness-summary"','id="wellness-weight"','id="wellness-signals"','id="wellness-history"'];
  const positions=order.map(marker=>page.indexOf(marker));
  assert.ok(positions.every((position,i)=>position>=0&&(!i||position>positions[i-1])),order.join(', '));
  assert.equal(measurements(grid),measurements(recapPage),'identical Measurements cells and key');
  const medicines=html=>html.slice(html.indexOf('<section class="recap-medicines">'),html.indexOf('</section></section>',html.indexOf('<section class="recap-medicines">'))+20);
  assert.equal(medicines(grid),medicines(recapPage),'identical Medicines rows');
  for(const kept of ['data-checkin="feeling"','data-wellness-tile="weight"','data-wellness-new="hrv"','id="wellness-weight"','id="wellness-history-title">History<'])assert.ok(page.includes(kept),kept);
  assert.match(grid,/<div class="recap-periods" role="group" aria-label="Recap period">/,'the same Week/Month controls');
});
test('coach mode sees the same signals read-only; a person without wellness data gets no colour scaffolding',()=>{
  const owner=signalsFixture(),coach=signalsFixture('coach');
  assert.equal(measurements(renderRecap(coach,recapOptions)),measurements(renderRecap(owner,recapOptions)));
  for(const role of ['watch','planning']){
    const data={...coach,view_context:{...coach.view_context,role}},page=followedShell(shell(renderWellness(data,{...recapOptions,periodNow:SIGNALS_NOW}),'wellness'),data.view_context,[]);
    assert.ok(page.includes(renderSignalGrid(data,recapOptions)));assert.doesNotMatch(page,/data-wellness-(new|edit)|data-metric-delete|data-log-new="weight"/,role);
  }
  const none={...owner,daily_metric_values:[],metric_sources:[]};
  for(const html of [renderRecap(none,recapOptions),renderWellness(none,{...recapOptions,periodNow:SIGNALS_NOW}),recapDay(none,'2026-11-18',recapOptions)])assert.doesNotMatch(html,/signal-|Wellness signals/);
  const weightOnly={...owner,daily_metric_values:[{...owner.daily_metric_values[0],id:'w',metric:'weight',value:82,unit:'kg'}]};
  assert.doesNotMatch(renderRecap(weightOnly,recapOptions),/signal-key|signal-(green|amber|red|unavailable)/,'grids without a wellness value have no key');
});
test('the shell carries the new module under a new version; previews cover every requested state',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.ok(SHELL_PATHS.includes('/lib/wellness-signals.js'));
  assert.equal(SIGNAL_VARIANTS.length,32);
  for(const {name,kind,width,theme} of SIGNAL_VARIANTS){
    const html=readFileSync(new URL(`../../preview/${name}.html`,import.meta.url),'utf8');
    assert.ok(html.includes(`--preview-width:${width}px`)&&html.includes(`data-theme="${theme}"`),name);assert.doesNotMatch(html,/<script\b|undefined|NaN/,name);
    if(!['day','wellness','start','run'].includes(kind))for(const status of ['green','amber','red','unavailable'])assert.match(html,new RegExp(`measurement-day[^"]* signal-${status}"`),name+' '+status);
    if(kind==='start'){assert.match(html,/class="measurement-day signal-unavailable"[^>]*aria-label="17 Nov: HRV, 50 ms · RMSSD\. Wellness signal: no 7-day normal yet, 2 of the 3 values needed\./,name);assert.match(html,/HRV: not enough earlier values to compare yet \(2 of 3, Peakfade&#39;s rule\)\./,name);}
    if(kind==='run'){assert.match(html,/Very low, 3 days in a row\./,name);assert.match(html,/HRV low, 3 days in a row\. Resting HR high, 3 days in a row\./,name);assert.match(html,/very low, 3 days in a row\. View day details/,name);}
    if(kind==='day')assert.match(html,/<dt>Dose context<\/dt>/,name);
    if(kind==='sdnn')assert.match(html,/Peakfade&#39;s SDNN rule/,name);
    if(kind==='coach')assert.match(html,/class="mode-bar mode-coach"[\s\S]*Alex/,name);
    if(kind==='wellness')assert.match(html,/id="wellness-signals"/,name);
  }
});

// API and MCP. Golden SHA-256 values are the staged baseline's outputs for the same
// seeded requests (computed offline against the frozen baseline tree).
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const GOLDEN=Object.freeze(JSON.parse(readFileSync(new URL('./wellness-signals-golden.json',import.meta.url),'utf8')));
async function seeded(t){const f=await mcpFixture(t);seedSignals(f.db);
  // Keep the historical weight rule for these pre-330a byte comparisons.
  f.db.sqlite.exec("UPDATE settings SET weight_change_start='first_weigh_in' WHERE user_id='owner'");
  const link=f.link();return {f,link,owner:await f.key('owner'),coach:await f.key('coach',{people:['coach:'+link]}),c:await f.connect({bits:['can_read']})};}
test('REST daily and period reads: existing fields byte-identical, signals per day with the stated label',async t=>{
  const {f,link,owner,coach}=await seeded(t);
  const cases={rest_snapshot:['/v1/subjects/self/snapshot',owner],rest_period:['/v1/subjects/self/period?from=2026-10-17&to=2026-11-16',owner],
    rest_period_ny:['/v1/subjects/self/period?from=2026-11-10&to=2026-11-16&timezone=America%2FNew_York',owner],rest_coach_period:['/v1/subjects/'+encodeURIComponent('coach:'+link)+'/period?from=2026-11-10&to=2026-11-16',coach],
    rest_metrics_records:['/v1/subjects/self/records/metrics?from=2026-11-10&to=2026-11-16',owner]};
  const bodies={};
  for(const [name,[path,key]] of Object.entries(cases)){const r=await f.call(path,key.key);assert.equal(r.status,200,name);bodies[name]=r.body.data;assert.equal(sha(withoutSignals({status:r.status,data:r.body.data})),GOLDEN[name],name);}
  const day=bodies.rest_period.days.find(d=>d.day==='2026-11-15'),s=day.signals;
  assert.deepEqual(Object.keys(day).slice(-2),['day_complete','signals'],'appended after the existing fields');
  assert.deepEqual([s.kind,s.method,s.protocol],['app_signal','section11_wellness','11.113']);
  assert.deepEqual([s.hrv.status,s.hrv.value,s.hrv.baseline_7d,s.hrv.delta_pct,s.hrv.source_id,s.hrv.hrv_type,s.hrv.rule],['red',33,46.3,-28.7,'key:ring','RMSSD','section11']);
  assert.deepEqual([s.resting_hr.status,s.resting_hr.delta_bpm],['red',6]);assert.deepEqual([s.sleep_hours.status,s.ri.status,s.ri.value],['amber','green',0.65]);
  assert.deepEqual(s.dose_context.map(c=>[c.medication_id,c.days_since_last_dose]),[['semaglutide',6]],'daily custom tablet left out');
  assert.deepEqual(bodies.rest_period.days.find(d=>d.day==='2026-11-16').signals.dose_context[0].dose_change,{date:'2026-11-16',previous_dose:0.5,dose:1,unit:'mg'});
  assert.equal(bodies.rest_period.signal_metadata.kind,'app_signal');assert.equal(bodies.rest_period.signal_metadata.thresholds.hrv.red_at_or_below,-20);
  assert.deepEqual(bodies.rest_coach_period.days.map(d=>d.signals),bodies.rest_period.days.filter(d=>d.day>='2026-11-10').map(d=>d.signals),'coach context: the same signals within existing rights');
  assert.equal(bodies.rest_metrics_records.signals,undefined);
  // The person's medication_context counting and dose_context agree on every day.
  for(const d of bodies.rest_period.days)for(const c of d.signals.dose_context)assert.equal(c.days_since_last_dose,d.medication_context.find(m=>m.medication_id===c.medication_id).calendar_days_since_last_dose,d.day);
});
test('MCP: compact reads add signals without changing existing data; envelopes keep only jsonrpc, id and result',async t=>{
  const {f,c}=await seeded(t);
  for(const modern of [false,true]){
    const suffix=modern?'modern':'legacy';
    for(const [name,tool,args] of [['mcp_daily','get_daily_insight',{}],['mcp_period','get_period_insight',{from:'2026-10-17',to:'2026-11-16'}],['mcp_period_estimates','get_period_insight',{from:'2026-11-10',to:'2026-11-16',include:['estimates']}],['mcp_export','export_records',{from:'2026-11-10',to:'2026-11-16'}]]){
      const r=await f.tool(c.access_token,tool,args,{modern});rpcUsage(r.body);assert.equal(r.body.result.isError,false);
      const normal={status:r.status,keys:Object.keys(r.body).sort(),data:r.body.result.structuredContent.data,isError:false};
      if(name==='mcp_export'){
        // The account export adds one display preference. Check its value,
        // then compare the complete previous export at its original width.
        const {jabs,plans,vials}=normal.data.records;
        assert.deepEqual(jabs.common,{dose_unit:'mg'});delete jabs.common;
        for(const [table,units] of [[plans,['mg']],[vials,[null,'mg']]]){
          const column=table.columns.indexOf('dose_unit');assert.ok(column>=0);
          assert.deepEqual(table.rows.map(row=>row.splice(column,1)[0]),units);
          table.columns.splice(column,1);
        }
        const table=normal.data.records.settings,index=table.columns.indexOf('level_average');
        assert.ok(index>=0);assert.equal(table.rows.length,1);
        assert.equal(table.rows[0].splice(index,1)[0],'off');table.columns.splice(index,1);
        const start=table.columns.indexOf('weight_change_start');assert.ok(start>=0);
        assert.equal(table.rows[0].splice(start,1)[0],'first_weigh_in');table.columns.splice(start,1);
      }
      // AI output 1 and 155a (weight trend) fields are removed exactly; everything else stays byte-identical.
      assert.equal(sha(withoutSignals(withoutAiOutput(withoutWeightTrend(normal)))),GOLDEN[name+'_'+suffix],name+' '+suffix);
      if(name==='mcp_period'){
        const data=normal.data,day=data.days.find(d=>d.day==='2026-11-15');
        // 1c adds Section 11 persistence (one day here); zero runs stay omitted.
        assert.deepEqual(day.signals.hrv,{status:'red',baseline_7d:46.3,delta_pct:-28.7,persistence_days:1});assert.deepEqual(day.signals.ri,{status:'green',value:0.65,previous_day_value:0.82,persistence_days:1});
        assert.deepEqual(data.days.find(d=>d.day==='2026-11-10').signals.hrv,{status:'green',baseline_7d:50,delta_pct:6},'no persistence fields on a zero run');
        assert.deepEqual(day.signals.dose_context,[{medication_id:'semaglutide',days_since_last_dose:6}]);
        assert.deepEqual(data.days.find(d=>d.day==='2026-11-16').signals.ri,{status:'green',value:1.08},'previous day omitted when it cannot matter');
        assert.equal(data.signal_metadata.kind,'app_signal');assert.equal(data.signal_metadata.method,'section11_wellness');assert.equal(data.signal_metadata.protocol,'11.113');
        assert.ok(r.body.result.content[0].text.startsWith(JSON.stringify(r.body.result.structuredContent)));
      }
      if(['mcp_period_estimates','mcp_export'].includes(name))assert.doesNotMatch(JSON.stringify(normal.data),/"signals"|signal_metadata/,name);
    }
  }
});
test('MCP initialize and discovery carry instructions inside result for every supported version',async t=>{
  const {f,c}=await seeded(t);
  for(const version of MCP_VERSIONS.slice(1)){
    const r=await f.rpc(c.access_token,'initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'Test',version:'1'}});rpcUsage(r.body);
    assert.equal(r.body.result.protocolVersion,version);assert.equal(r.body.result.instructions,MCP_INSTRUCTIONS+MCP_READINESS_INSTRUCTIONS+MCP_DATA_INSTRUCTIONS);
    const {usage,...rest}=r.body.result;assert.equal(sha(withoutSignals({keys:Object.keys(r.body).sort(),result:beforeChartCapabilities(rest)})),GOLDEN['initialize_'+version],version);
  }
  const d=await f.rpc(c.access_token,'server/discover',{}, {modern:true});rpcUsage(d.body);assert.equal(d.body.result.instructions,MCP_INSTRUCTIONS+MCP_READINESS_INSTRUCTIONS+MCP_DATA_INSTRUCTIONS);
  {const {usage,...rest}=d.body.result;assert.equal(sha(withoutSignals({keys:Object.keys(d.body).sort(),result:beforeChartCapabilities(rest)})),GOLDEN.discover);}
  for(const phrase of ["Section 11's wellness rules",'caution, not a reason to override a plan',"The person's own feel counts",'dose_context explains a likely cause and changes nothing','not Section 11 values and are not comparable with rMSSD','never normal','https://github.com/CrankAddict/section-11','never use them to suggest doses, timing or treatment changes'])assert.ok(MCP_INSTRUCTIONS.includes(phrase),phrase);
  assert.ok(MCP_INSTRUCTIONS.length<1200,'short');
  const list=await f.rpc(c.access_token,'tools/list',{});
  const reverted=beforeChartTools(before498a(list.body.result.tools)).map(tool=>({...tool,description:{get_daily_insight:'Daily records/app estimates.',get_period_insight:'Period records/app estimates.'}[tool.name]??tool.description}));
  assert.equal(sha(reverted),GOLDEN.tools_list,'only the two insight descriptions changed');
  assert.match(MCP_TOOLS.find(tool=>tool.name==='get_daily_insight').description,/Signals follow Section 11 wellness rules: amber is caution, not a plan override; own feel counts; dose_context changes nothing; SDNN rule is a Peakfade extension, not comparable with rMSSD; unavailable is not normal\./);
  // Body status 1: the period read points to the daily read's notes (tools/list size).
  assert.match(MCP_TOOLS.find(tool=>tool.name==='get_period_insight').description,/Section 11 wellness rules and get_daily_insight's notes apply, also to body_status\./);
  assert.match(MCP_TOOLS.find(tool=>tool.name==='import_daily_metrics').description,/^Save up to 90 days of recorded measurements, all or none\. /);
  assert.match(MCP_VALIDATION_TOOLS.find(tool=>tool.name==='import_daily_metrics').description,/No interpretation or estimates\.$/);
});

// Wellness signals 1c, A: Peakfade's minimum of 3 values (owner decision 67b).
test('1c minimum: 1 and 2 values in the window are unavailable, never green; 3 values get a colour',()=>{
  for(const [metric,v] of [['hrv',50],['resting_hr',58]]){
    for(const count of [1,2,3]){
      const s=signals(series(metric,Array(count).fill(v)))[metric];
      if(count<3)assert.deepEqual([s.status,s.reason,s.baseline_7d,s.baseline_values,s.persistence_days],['unavailable',MIN_REASON,v,count,null],metric+' '+count);
      else assert.deepEqual([s.status,s.baseline_values,s.reason],['green',3,null],metric+' 3');
    }
    const drop=signals(series(metric,metric==='hrv'?[80,40]:[50,70]))[metric];assert.equal(drop.status,'unavailable','a large change on two values is still no colour');
    const spread=signals(series(metric,[v,null,null,v,null,null,v]))[metric];assert.deepEqual([spread.status,spread.baseline_values],['green',3],'values count, not consecutive days');
    assert.equal(signals(series(metric,[v,v]),{day:shift(D,1),now:NOW+86400000})[metric].status,'unavailable','a day without a value stays not recorded');
  }
  // Negative control: without the minimum, the one-value case would have been green.
  const one=signals([row(D,'hrv',42)]).hrv;assert.equal(pyRound(((42-one.baseline_7d)/one.baseline_7d)*100,1),0);assert.notEqual(one.status,'green');
});
// Intervals.icu 2: this test pinned "a source switch stays unavailable until the new source has 3" (1, 2, then 3
// values of Device B). With rule 133 retired, Device A's earlier values count too, so the normal carries on.
test('1c minimum: SDNN with 2 and 3 values, and a source switch keeps its normal (rule 133 retired)',()=>{
  const sdnn={source:'key:apple',label:'Apple Health',type:'SDNN'};
  const two=signals(series('hrv',[55,55],sdnn)).hrv;assert.deepEqual([two.status,two.reason,two.rule,two.hrv_type,two.baseline_values],['unavailable',MIN_REASON,SDNN_RULE,'SDNN',2]);
  const three=signals(series('hrv',[55,55,44],sdnn)).hrv;assert.deepEqual([three.status,three.baseline_7d,three.delta_pct,three.rule],['amber',51.3,-14.2,SDNN_RULE]);
  const a={source:'key:a',label:'Device A'},b={source:'key:b',label:'Device B'};
  const rows=[...series('resting_hr',[58,58,58,58,null,null,null],a),...series('resting_hr',[null,null,null,null,60,61,62],b)];
  for(const [day,status,count,baseline] of [[shift(D,-2),'green',5,58.4],[shift(D,-1),'green',6,58.8],[D,'green',7,59.3]]){
    const s=signals(rows,{day}).resting_hr;assert.deepEqual([s.source_id,s.status,s.baseline_values,s.baseline_7d,s.reason],['key:b',status,count,baseline,null],day);
  }
  // The minimum itself stays: one source with only 2 values in the window is still no colour.
  assert.equal(signals(series('resting_hr',[58,58],b)).resting_hr.reason,MIN_REASON);
});
test('1c minimum: the Recovery Index needs both baselines; its previous-day method is unaffected',()=>{
  const ri=(h,r)=>signals([...series('hrv',h),...series('resting_hr',r)]).ri;
  assert.deepEqual([ri([50,50,50],[58,58]).status,ri([50,50,50],[58,58]).reason],['unavailable',MIN_REASON],'resting HR baseline short');
  assert.deepEqual([ri([50,50],[58,58,58]).status,ri([50,50],[58,58,58]).reason],['unavailable',MIN_REASON],'HRV baseline short');
  assert.equal(ri([50,50,null],[58,58,58]).reason,'needs_hrv_and_resting_hr','no HRV value on day D keeps the round-1 reason');
  assert.equal(ri([50,50,50],[58,58,58]).status,'green');
  // D has 3 values; D-1's own windows have only 2, so D-1 shows no colour, yet D's
  // previous-day value still uses D-1's values against D's baselines (round-1 method).
  const rows=[...series('hrv',[60,60,48]),...series('resting_hr',[50,50,55])],d=signals(rows),y=signals(rows,{day:shift(D,-1)});
  assert.equal(y.hrv.reason,MIN_REASON);assert.equal(y.ri.status,'unavailable');
  assert.equal(d.ri.previous_day_value,pyRound((60/d.hrv.baseline_7d)/(50/d.resting_hr.baseline_7d),2));assert.equal(d.ri.value,pyRound((48/d.hrv.baseline_7d)/(55/d.resting_hr.baseline_7d),2));
});
test('1c minimum: metadata, help, instructions and the compact form state it as Peakfade\'s rule',()=>{
  const min=SIGNAL_METADATA.thresholds.minimum_baseline_values;
  assert.deepEqual([min.value,min.rule,min.reason],[3,MIN_RULE,MIN_REASON]);assert.match(min.note,/Section 11 sets no minimum; this minimum is Peakfade's\./);
  assert.match(SIGNAL_METADATA.rules[MIN_RULE],/^Peakfade rule: HRV and resting HR need at least 3 valid values/);
  // Body status 2: the short help names the minimum once as a Peakfade rule (Intervals.icu 2: the only one left).
  assert.match(SIGNAL_HELP,/Peakfade adds one rule: a normal needs at least 3 values\./);
  assert.match(MCP_INSTRUCTIONS,/HRV and resting HR need at least 3 values in the 7-day window before a colour; this minimum is Peakfade's, not Section 11's\./);
  assert.match(SIGNAL_METADATA_COMPACT.rules.minimum_baseline_values,/^Peakfade rule, not Section 11/);
  const readme=readFileSync(new URL('../README.md',import.meta.url),'utf8');assert.match(readme,/HRV and resting HR need at least 3 values in the 7-day window before a colour, a minimum that is Peakfade's, not Section 11's\./);
  // The compact MCP form keeps the count and reason that explain a short baseline.
  const rows=series('hrv',[50,48]),s=signals(rows),compact=compactSignals(s,{hrv:{effective:rows.at(-1)}});
  assert.deepEqual(compact.hrv,{status:'unavailable',baseline_7d:49,baseline_values:2,reason:MIN_REASON});assert.deepEqual(compact.ri,{status:'unavailable',reason:'needs_hrv_and_resting_hr'});
  assert.ok(!JSON.stringify(SIGNAL_METADATA).includes('no_baseline'),'the unreachable round-1 reason is gone');
});
test('1c minimum: the cell has no colour, the no-signal symbol and a spoken reason; the dialog says how many values are missing',()=>{
  const data=signalsFixture('start'),html=renderRecap(data,recapOptions),part=measurements(html);
  const cell=day=>part.match(new RegExp(`<button type="button" class="measurement-day[^"]*" data-recap-day="${day}" data-recap-cell="measurement-hrv-${day}"[^>]*>[\\s\\S]*?</button>`))[0];
  assert.match(cell('2026-11-16'),/class="measurement-day signal-unavailable"/);assert.match(cell('2026-11-16'),/Wellness signal: no 7-day normal yet, 1 of the 3 values needed\. View day details\./);assert.match(cell('2026-11-16'),/<span class="signal-mark"> –<\/span>/);
  assert.match(cell('2026-11-18'),/signal-green/,'the third value gives a colour');
  const day=recapDay(data,'2026-11-17',recapOptions),details=day.slice(day.indexOf('<section class="signal-details">'));
  // Body status 1 named the source whose earlier values were missing (137b); Intervals.icu 2: values from every
  // source count. Only the day’s measured value names its source (an SDNN normal says SDNN).
  assert.match(details,/<dt>HRV<\/dt><dd><span class="signal-badge signal-unavailable"><span aria-hidden="true">– <\/span>No signal<\/span> 50 ms · RMSSD · Garmin\. HRV: not enough earlier values to compare yet \(2 of 3, Peakfade&#39;s rule\)\.<\/dd>/);
  assert.match(details,/<dt>Resting heart rate<\/dt><dd>[\s\S]*?58 bpm · Garmin\. Resting heart rate: not enough earlier values to compare yet \(2 of 3, Peakfade&#39;s rule\)\.<\/dd>/);
  assert.doesNotMatch(details,/Recovery Index/);
  // Body status 5 (149a): Section 11's go with both normals building is Pending, with its one short line.
  assert.match(details,/<dt>Body status<\/dt><dd><span class="signal-badge signal-pending"><span aria-hidden="true">… <\/span>Pending<\/span> Needs 3 days: HRV 2, resting HR 2\.<\/dd>/,'Pending instead of Good');
  assert.match(details,/<dt>Sleep<\/dt><dd><span class="signal-badge signal-amber">/,'sleep keeps its absolute thresholds');
});

// Wellness signals 1c, B: Section 11 persistence (sync.py counters), context only.
test('1c persistence: HRV and resting HR runs of 1, 2 and 3 days against day D\'s baseline',()=>{
  for(const [values,days] of [[[60,60,60,60,60,60,30],1],[[60,60,60,60,60,30,30],2],[[60,60,60,60,30,30,30],3]]){
    const s=signals(series('hrv',values)).hrv;assert.deepEqual([s.status,s.persistence_days,s.persists_over_2_days],['red',days,days>2],'hrv '+days);
  }
  for(const [values,days] of [[[50,50,50,50,50,50,60],1],[[50,50,50,50,50,60,60],2],[[50,50,50,50,60,60,60],3]]){
    const s=signals(series('resting_hr',values)).resting_hr;assert.deepEqual([s.status,s.persistence_days,s.persists_over_2_days],['red',days,days>2],'rhr '+days);
  }
  // A green day has a zero run; the colour never changes with the run.
  assert.deepEqual([signals(series('hrv',[50,50,50])).hrv.persistence_days,signals(series('hrv',[50,50,50])).hrv.persists_over_2_days],[0,false]);
});
test('1c persistence: the exact 0.8 x baseline edge and the resting HR rounding edge follow sync.py',()=>{
  // Baseline exactly 100.0: 80 ms is delta -20.0 % (red) but not strictly below 0.8 x 100, so no run.
  const edge=signals(series('hrv',[100,100,100,100,100,120,80])).hrv;assert.deepEqual([edge.baseline_7d,edge.delta_pct,edge.status,edge.persistence_days],[100,-20,'red',0]);
  const below=signals(series('hrv',[100,100,100,100,100,120,79.9])).hrv;assert.deepEqual([below.baseline_7d,below.status,below.persistence_days],[100,'red',1]);
  // Resting HR counts at or above baseline + 5 on the unrounded value; the colour uses the rounded delta.
  const at=signals(series('resting_hr',[60,60,60,60,60,55,65])).resting_hr;assert.deepEqual([at.baseline_7d,at.delta_bpm,at.status,at.persistence_days],[60,5,'red',1]);
  const rounded=signals(series('resting_hr',[60,60,60,60,60,55.04,64.96])).resting_hr;assert.deepEqual([rounded.baseline_7d,rounded.delta_bpm,rounded.status,rounded.persistence_days],[60,5,'red',0]);
});
// Intervals.icu 2: this test pinned "a source switch counts only D's source" (Device B only: 40, red, run 2).
// Each day now counts its own value, whatever its source.
test('1c persistence: a missing or invalid day ends the run; a source switch counts each day\'s own value; no colour, no run',()=>{
  assert.equal(signals(series('hrv',[60,60,60,60,30,null,30])).hrv.persistence_days,1,'calendar days: the missing day ends it (sync.py would count both records)');
  assert.equal(signals(series('hrv',[60,60,60,60,30,5,30])).hrv.persistence_days,1,'an invalid HRV value ends it');
  assert.equal(signals(series('resting_hr',[50,50,50,50,60,null,60])).resting_hr.persistence_days,1);
  const a={source:'key:a',label:'Device A'},b={source:'key:b',label:'Device B'};
  const rows=[...series('hrv',[null,null,25,25,25,null,null],a),...series('hrv',[60,null,null,null,null,30,30],b)];
  const s=signals(rows).hrv;assert.deepEqual([s.source_id,s.baseline_7d,s.status,s.persistence_days],['key:b',32.5,'green',0],'Device A\'s values join the normal: (60 + 3 x 25 + 30 + 30) / 6');
  // A low day from another source now extends the run: D-2 (Device A), D-1 and D (Device B).
  const joined=signals([...series('hrv',[null,null,null,null,20,null,null],a),...series('hrv',[60,60,60,60,null,20,20],b)]).hrv;
  assert.deepEqual([joined.baseline_7d,joined.persistence_days,joined.persists_over_2_days],[42.9,3,true]);
  for(const value of [[30,30],[60,60,60,60,60,60,300]]){const u=signals(series('hrv',value)).hrv;assert.equal(u.status,'unavailable');assert.deepEqual([u.persistence_days,u.persists_over_2_days],[null,null]);}
  assert.deepEqual([signals(series('hrv',[30,30])).ri.persistence_days],[null]);
});
test('1c persistence: Recovery Index below 0.7 for 2 versus 3 days, each day against day D\'s baselines',()=>{
  const two=signals([...series('hrv',[60,60,60,60,60,40,40]),...series('resting_hr',[50,50,50,50,50,55,55])]).ri;
  assert.deepEqual([two.status,two.persistence_days,two.persists_over_2_days],['amber',2,false]);
  const three=signals([...series('hrv',[60,60,60,60,36,36,36]),...series('resting_hr',[50,50,50,50,58,58,58])]).ri;
  assert.deepEqual([three.status,three.persistence_days,three.persists_over_2_days],['amber',3,true]);
  assert.equal(three.previous_day_value<0.7,true);
  const single=signals([...series('hrv',[60,60,60,60,60,60,41]),...series('resting_hr',[50,50,50,50,50,50,56])]).ri;assert.deepEqual([single.status,single.value,single.persistence_days],['green',0.65,1],'a single-day dip stays green');
  const high=signals([...series('hrv',[50,50,50]),...series('resting_hr',[58,58,58])]).ri;assert.deepEqual([high.persistence_days,high.persists_over_2_days],[0,false]);
});
test('1c persistence: the dialog and spoken name state runs of more than 2 days as plain facts; metadata says context',()=>{
  const data=signalsFixture('run'),html=renderRecap(data,recapOptions),part=measurements(html);
  assert.match(part,/data-recap-cell="measurement-hrv-2026-11-18"[^>]*aria-label="18 Nov: HRV, 30 ms · RMSSD\. Wellness signal: very low, 3 days in a row\. View day details\."/);
  assert.match(part,/data-recap-cell="measurement-hrv-2026-11-17"[^>]*aria-label="17 Nov: HRV, 30 ms · RMSSD\. Wellness signal: very low\. View day details\."/,'2 days: no persistence line');
  const day=recapDay(data,'2026-11-18',recapOptions),details=day.slice(day.indexOf('<section class="signal-details">'));
  // Body status 7 (161a): the run names the direction per metric.
  assert.match(details,/<dt>HRV<\/dt><dd>[^]*?28\.4% below\. Very low, 3 days in a row\.<\/dd>/);
  assert.match(details,/<dt>Resting heart rate<\/dt><dd>[^]*?6\.4 bpm above\. Very high, 3 days in a row\.<\/dd>/);
  // Body status 1: P0 by the HRV and resting HR tier-1 alarms; the RI row is gone. Round 7: one sentence per item.
  assert.match(details,/<dt>Body status<\/dt><dd><span class="signal-badge signal-red"><span aria-hidden="true">↓↓ <\/span>Strain<\/span> HRV low, 3 days in a row\. Resting HR high, 3 days in a row\.<\/dd>/);
  assert.doesNotMatch(details,/Recovery Index/);
  const words=details.replace(/<[^>]*>/g,' ')+' '+[...part.matchAll(/aria-label="([^"]*)"/g)].map(m=>m[1]).join(' ');
  assert.doesNotMatch(words,/alarm|deload|warning|action|should|monitor/i,'no alarm, action or advice words');
  const p=SIGNAL_METADATA.thresholds.persistence;assert.deepEqual([p.context_only,p.affects_colour],[true,false]);assert.match(p.hrv,/strictly below 0\.8 x day D baseline_7d/);assert.match(p.resting_hr,/at or above day D baseline_7d \+ 5/);
  assert.match(SIGNAL_METADATA_COMPACT.rules.persistence,/context only/);assert.match(MCP_INSTRUCTIONS,/persistence_days counts consecutive days as Section 11 does and is context only\./);
});
test('1c REST and MCP: persistence and the minimum are additive fields; golden byte-identity still holds',async t=>{
  const {f,owner}=await seeded(t),r=await f.call('/v1/subjects/self/period?from=2026-10-17&to=2026-11-16',owner.key);
  assert.equal(sha(withoutSignals({status:r.status,data:r.body.data})),GOLDEN.rest_period);
  const s=r.body.data.days.find(d=>d.day==='2026-11-15').signals;
  assert.deepEqual(Object.keys(s.hrv).slice(-3),['reason','persistence_days','persists_over_2_days']);assert.deepEqual([s.hrv.persistence_days,s.hrv.persists_over_2_days,s.ri.persistence_days],[1,false,1]);
  assert.equal(r.body.data.signal_metadata.thresholds.minimum_baseline_values.value,3);assert.equal(r.body.data.signal_metadata.thresholds.persistence.context_only,true);
  // The first two seeded days have short windows: no colour, count visible.
  const first=r.body.data.days[0].signals;assert.equal(first.hrv.status,'green','17 Oct already has 7 earlier seeded values');
  const early=await f.call('/v1/subjects/self/period?from=2026-10-08&to=2026-10-10',owner.key),days=early.body.data.days.map(d=>[d.day,d.signals.hrv.status,d.signals.hrv.baseline_values,d.signals.hrv.reason]);
  assert.deepEqual(days,[['2026-10-08','unavailable',1,MIN_REASON],['2026-10-09','unavailable',2,MIN_REASON],['2026-10-10',days[2][1],3,days[2][3]]]);assert.notEqual(days[2][1],'unavailable');
});

// dose-reports-1 (Glemway/CagriSema step 7, PLAN CP8), with the switch on (test/combination-fixture.mjs historyAccount): a
// Glemway dose gives one dose-context row, with its own amount and its product as the last dose: no cagrilintide row and no
// summed amount. After a switch from Wegovy the one row follows the latest dose. dose-api-1 (step 8, Daniel's P20) changes
// this check on purpose: the row is keyed by its product (semaglutide+cagrilintide, with its components), no longer by the
// substance it stores, and the switch has its own product_change. dose_change still compares numbers only.
test('dose-reports-1, dose-api-1: Glemway doses give one dose-context row keyed by product, never one per substance and never a sum',async t=>{
  // The day after Glemway's change from 1.7 to 2.4, and the day after the switch from Wegovy 2.4 to Glemway 2.4 (the same number).
  const product={date:'2026-11-10',previous_medication_id:'wegovy',previous_dose:2.4,medication_id:'glemway',dose:2.4,unit:'mg'};
  for(const [doses,day,expected] of [[GLEMWAY_ONLY,'2026-11-25',[['semaglutide+cagrilintide',1,'glemway',2.4,'2026-11-24',1.7,null]]],[SWITCHER,'2026-11-11',[['semaglutide+cagrilintide',1,'glemway',2.4,null,null,product]]]]){
    const {data}=await historyAccount(t,{doses}),rows=signalContext(data,{now:PLAN_NOW}).day(day).dose_context;
    assert.deepEqual(rows.map(r=>[r.medication_id,r.days_since_last_dose,r.last_dose.brand_id,r.last_dose.dose,r.dose_change?.date??null,r.dose_change?.previous_dose??null,r.product_change??null]),expected);
    assert.deepEqual([rows[0].components,rows[0].dose_basis],[['semaglutide','cagrilintide'],'per_component']);
  }
});

// dose-api-1 (Glemway/CagriSema step 8, Daniel's P20): in the app's day view a change of product is a dose-context line of its
// own ("Changed from Wegovy 2.4 mg to Glemway 2.4 mg/2.4 mg on 10 Nov."), and a Glemway amount change is paired as on its pen.
// Wegovy to Ozempic is one product: its line is the amount change it always was, and no product line is added.
const manualSleep=(data,days)=>({...data,metric_period:{status:'ready',from:days[0],to:days.at(-1)},daily_metric_values:[...(data.daily_metric_values??[]),...days.map(day=>({id:'sleep-'+day,source_id:'manual',source_kind:'manual',source_label:'Manual',metric:'sleep_hours',
  local_date:day,timezone:data.settings.timezone,observed_at:null,value:7.5,unit:'h',original_value:7.5,original_unit:'h',hrv_type:null,scale_max:null,created_at:PLAN_NOW,updated_at:PLAN_NOW}))]});
const doseLines=html=>[...html.matchAll(/<li>([^<]*)<\/li>/g)].map(m=>m[1].replaceAll(' ',' ').replaceAll('&#39;',"'"));
test('dose-api-1 (P20): the app shows a product change as its own line, pairs a Glemway amount change, and keeps Wegovy to Ozempic as before',async t=>{
  const view=async(doses,day)=>{const {data}=await historyAccount(t,{doses});return doseLines(metricDayView(manualSleep(data,[day]),day,{now:PLAN_NOW}).html);};
  const switched=await view(SWITCHER,'2026-11-11');
  assert.equal(switched.length,2,switched.join(' | '));assert.match(switched[0],/^Glemway: Day 1 after dose \(logged [^)]+\)\.$/);
  assert.match(switched[1],/^Changed from Wegovy 2\.4 mg to Glemway 2\.4 mg\/2\.4 mg on .+\.$/);
  const amount=await view(GLEMWAY_ONLY,'2026-11-25');
  assert.equal(amount.length,1,amount.join(' | '));assert.match(amount[0],/^Glemway: Day 1 after dose \(logged [^)]+\)\. Dose amount changed from 1\.7 mg\/1\.7 mg to 2\.4 mg\/2\.4 mg on .+\.$/);
  const same=await view([['wegovy','2026-10-27T08:00:00.000Z',2.4],['wegovy','2026-11-03T08:00:00.000Z',2.4],['ozempic','2026-11-10T08:00:00.000Z',1]],'2026-11-11');
  assert.equal(same.length,1,same.join(' | '));assert.match(same[0],/^Ozempic: Day 1 after dose \(logged [^)]+\)\. Dose amount changed from 2\.4 mg to 1 mg on .+\.$/);
  // Outside D-6..D the product change is history: the line goes, as an amount change's does.
  assert.deepEqual((await view(SWITCHER,'2026-11-18')).filter(line=>/^Changed from/.test(line)),[]);
});
