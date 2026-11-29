import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { signalContext,bodyStatusSources,SIGNAL_METADATA,READINESS_METADATA,BODY_STATUS_NAME,MIN_RULE,MIN_REASON,SDNN_RULE,SAME_SOURCE_RULE,NO_SIGNALS_RULE,NO_SIGNALS_REASON,NO_LOAD_REASON,PENDING_RULE } from '../public/lib/wellness-signals.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: Recap's day cells open the shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now});
import { renderWellness } from '../public/lib/wellness.js';
import { bodyStatusText,BODY_STATUS_WORDS,BODY_STATUS_MARKS,SIGNAL_HELP,SDNN_SIGNAL_NOTE } from '../public/lib/metric-ui.js';
import { renderGarminSettings } from '../public/lib/garmin-ui.js';
import { MCP_INSTRUCTIONS,MCP_READINESS_INSTRUCTIONS,MCP_DATA_INSTRUCTIONS } from '../server/mcp.js';
import { MCP_TOOLS,MCP_TOOLS_GARMIN,MCP_VALIDATION_TOOLS,BODY_STATUS_NOTE } from '../server/mcp-tools.js';
import { compactSignals,READINESS_METADATA_COMPACT,SIGNAL_METADATA_COMPACT } from '../server/mcp-compact.js';
import { signalsFixture,SIGNALS_NOW,BODY_STATUS_VARIANTS,BODY_STATUS_NARROW_VARIANTS,BODY_STATUS_DIALOG_DAYS,BODY_STATUS_WEEK } from '../scripts/signals-fixtures.mjs';
import { seedSignals } from './wellness-signals-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';

// Body status 1: Section 11's combined readiness per day (owner decisions 132-137b).
const ZONE='Europe/Copenhagen',NOW=Date.parse('2026-11-19T20:00:00Z'),D='2026-11-19';
const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const unit={sleep_hours:'h',hrv:'ms',resting_hr:'bpm'};
const row=(day,metric,value,{source='key:a',label='Device A',type='RMSSD',kind='api_key'}={})=>({id:`${source}|${metric}|${day}`,source_id:source,source_kind:kind,source_label:label,metric,local_date:day,timezone:ZONE,observed_at:null,value,unit:unit[metric],hrv_type:metric==='hrv'?type:null});
const series=(metric,values,options)=>values.map((value,i)=>value===null?null:row(shift(D,i-values.length+1),metric,value,options)).filter(Boolean);
const day=(rows,{day:date=D}={})=>signalContext({settings:{timezone:ZONE},daily_metric_values:rows,jabs:[]},{now:NOW,zone:ZONE}).day(date);
const normal=[...series('hrv',[50,50,50,50,50,50,50]),...series('resting_hr',[58,58,58,58,58,58,58]),row(D,'sleep_hours',7.5)];

test('every day carries body_status, readiness_decision and alerts with Section 11 field names',()=>{
  const s=day(normal);
  assert.deepEqual(Object.keys(s).slice(-3),['body_status','readiness_decision','alerts']);
  // Intervals.icu 2: the retired same-source rule is no longer listed, so a plain Good lists no Peakfade rule.
  assert.deepEqual(s.body_status,{name:BODY_STATUS_NAME,level:'good',status:'available',reason:null,peakfade_rules:[]});
  assert.deepEqual(Object.keys(s.readiness_decision),['recommendation','priority','signals','signal_summary','phase_context','race_week_defers','modification','reason','alarm_refs']);
  assert.deepEqual(Object.keys(s.readiness_decision.signals),['hrv','rhr','sleep','acwr','ri','tsb'],'signals incl. tsb and acwr');
  assert.deepEqual(s.readiness_decision.signals.acwr,{status:'unavailable',value:null,scope:'start_of_day',as_of_date:null,current_day_load_included:false,reason:NO_LOAD_REASON});
  assert.deepEqual(s.readiness_decision.signals.tsb,{status:'unavailable',value:null,reason:NO_LOAD_REASON});
  assert.deepEqual([s.readiness_decision.recommendation,s.readiness_decision.priority,s.readiness_decision.reason],['go',3,'P3 green light. 4 green, 0 amber (threshold 2), 0 red.']);
  assert.deepEqual(s.alerts,[]);
});
test('ladder through Peakfade rows: P0 by RI and by a tier-1 alarm, P1, P2 two red, one red, two amber, P3, limited data, no signals',()=>{
  const cases=[
    ['P0 by RI',[...series('hrv',[50,50,50,50,50,50,28]),...series('resting_hr',[58,58,58,58,58,58,66])],'strain',0,/^P0 safety stop\. RI 0\.53 < 0\.6; tier-1 alarms: recovery_index\.$/],
    ['P0 by tier-1 alarm',[...series('hrv',[55,55,55,55,36,36,36]),...series('resting_hr',[58,58,58,58,58,58,58])],'strain',0,/^P0 safety stop\. tier-1 alarms: hrv\.$/],
    ['P1 RI below 0.7 with persistent tier-1 alert',[...series('hrv',[50,50,50,50,50,32,32]),...series('resting_hr',[58,58,58,58,58,64,64])],'strain',1,/^P1 acute overload\. RI 0\.66 < 0\.7 with persistent alerts: recovery_index, hrv\.$/],
    ['P2 two red',[...series('hrv',[50,50,50,50,50,50,37]),...series('resting_hr',[58,58,58,58,58,58,64])],'strain',2,/^P2 signal count\. 2 red \(hrv, rhr\), 0 amber \(\)\.$/],
    ['P2 one red',[...series('hrv',[50,50,50,50,50,50,37]),...series('resting_hr',[58,58,58,58,58,58,58])],'watch',2,/^P2 signal count\. 1 red \(hrv\), 0 amber \(\)\.$/],
    ['P2 two amber',[...series('hrv',[50,50,50,50,50,50,50]),...series('resting_hr',[60,60,60,60,60,57,63]),row(D,'sleep_hours',6.5)],'watch',2,/^P2 signal count\. 2 amber \(rhr, sleep\) >= threshold 2\.$/],
    ['P3',normal,'good',3,/^P3 green light\. 4 green, 0 amber \(threshold 2\), 0 red\.$/],
    ['P3 limited data',[row(D,'sleep_hours',7.5)],'good',3,/Note: 5 signals unavailable — limited data\.$/],
  ];
  for(const [name,rows,level,priority,reason] of cases){const s=day(rows);assert.equal(s.body_status.level,level,name);assert.equal(s.readiness_decision.priority,priority,name);assert.match(s.readiness_decision.reason,reason,name);}
  // Section 11 shape: P0 and P1 return before the TSB step, so they carry no tsb.
  assert.equal(day(cases[0][1]).readiness_decision.signals.tsb,undefined);assert.equal(day(cases[2][1]).readiness_decision.signals.tsb,undefined);
  assert.equal(day(cases[3][1]).readiness_decision.signals.tsb.reason,NO_LOAD_REASON,'P2 and P3 carry tsb');
});
test('Peakfade rule: no signals means no result, never Good or go',()=>{
  // Body status 6 (153b): a building-only day (series('hrv',[50,50])) is Pending now; its readiness_decision keeps this result.
  for(const [rows,status] of [[[],'unavailable'],[[row(D,'hrv',270)],'unavailable'],[series('hrv',[50,50]),'pending'],[[row(D,'sleep_hours',0)],'unavailable']]){
    const s=day(rows);
    if(status==='unavailable'){assert.deepEqual([s.body_status.level,s.body_status.status,s.body_status.reason],[null,'unavailable',NO_SIGNALS_REASON]);}
    else assert.deepEqual([s.body_status.level,s.body_status.status,s.body_status.reason],[null,'pending','baseline_building']);
    assert.ok(s.body_status.peakfade_rules.includes(NO_SIGNALS_RULE));
    assert.deepEqual([s.readiness_decision.recommendation,s.readiness_decision.priority,s.readiness_decision.reason,s.readiness_decision.modification,s.readiness_decision.alarm_refs],[null,null,NO_SIGNALS_REASON,null,[]]);
    assert.equal(s.readiness_decision.signal_summary.unavailable,6);assert.notEqual(s.readiness_decision.recommendation,'go');
  }
  // Negative control: one available signal gives a result.
  assert.equal(day([row(D,'sleep_hours',7.5)]).body_status.level,'good');
});
test('Peakfade rule 132: the minimum of 3 values gives readiness no baseline, so no colour, RI or alert, and is labelled',()=>{
  const two=day([...series('hrv',[60,30]),...series('resting_hr',[58,70]),row(D,'sleep_hours',7.5)]);
  assert.deepEqual(two.readiness_decision.signals.hrv,{status:'unavailable',value:30,baseline_7d:null,delta_pct:null,reason:MIN_REASON});
  assert.deepEqual(two.readiness_decision.signals.rhr,{status:'unavailable',value:70,baseline_7d:null,delta_bpm:null,reason:MIN_REASON});
  assert.equal(two.readiness_decision.signals.ri.status,'unavailable');assert.deepEqual(two.alerts,[],'a large change on two values raises no alert');
  // Body status 5 (149a): Section 11's go stays in readiness_decision; Body status is Pending instead of Good.
  assert.deepEqual(two.body_status.peakfade_rules,[MIN_RULE,PENDING_RULE]);assert.deepEqual([two.body_status.level,two.body_status.status],[null,'pending']);
  assert.equal(two.readiness_decision.recommendation,'go');assert.match(two.readiness_decision.reason,/limited data/);
  const three=day([...series('hrv',[60,60,30]),...series('resting_hr',[58,58,70]),row(D,'sleep_hours',7.5)]);
  assert.equal(three.readiness_decision.signals.hrv.status,'red');assert.ok(!three.body_status.peakfade_rules.includes(MIN_RULE));assert.ok(three.alerts.some(a=>a.metric==='hrv'));
});
// Intervals.icu 2 (Daniel, 22 Nov 2026): rule 133 is retired. This test pinned "Device B only: (60+30+30)/3,
// red, persistence 2"; the same rows now give a normal from both devices, each day's own value.
test('rule 133 retired: each day of the window counts its own value from any source, also for alerts and persistence; HRV types stay apart',()=>{
  const a={source:'key:a',label:'Device A'},b={source:'key:b',label:'Device B'};
  const rows=[...series('hrv',[25,25,25,25,null,null,null],a),...series('hrv',[null,null,null,null,60,30,30],b),...series('resting_hr',[58,58,58,58,58,58,58],b)];
  const s=day(rows),hrv=s.readiness_decision.signals.hrv;
  assert.deepEqual([hrv.baseline_7d,hrv.status,s.hrv.baseline_values],[31.4,'green',7],'Device A and B: (4 x 25 + 60 + 30 + 30) / 7');
  assert.equal(s.alerts.some(x=>x.metric==='hrv'),false,'30 ms is not 20% below 31.4 ms: no HRV alert');
  // Persistence walks the same per-day values: a run of low days from Device A then Device B is one run.
  const run=day([...series('hrv',[60,60,60,60,null,null,null],a),...series('hrv',[null,null,null,null,40,40,40],b),...series('resting_hr',[58,58,58,58,58,58,58],b)]);
  assert.deepEqual([run.hrv.baseline_7d,run.hrv.persistence_days],[51.4,3]);assert.equal(run.alerts.find(x=>x.metric==='hrv').persistence_days,run.hrv.persistence_days,'alert persistence equals the signal persistence');
  // A day with both types uses rMSSD; the SDNN values never enter the rMSSD baseline.
  const sdnn={source:'manual',label:'Manual',type:'SDNN',kind:'manual'},rmssd={source:'key:ring',label:'Ring',type:'RMSSD'};
  const mixed=day([...series('hrv',[90,90,90,90,90,90,90],sdnn),...series('hrv',[null,null,null,null,40,40,30],rmssd)]);
  assert.deepEqual([mixed.readiness_decision.signals.hrv.baseline_7d,mixed.readiness_decision.signals.hrv.value],[36.7,30]);
});
test('Peakfade rule 134b: SDNN-only HRV gets the same readiness thresholds against an SDNN-only baseline, labelled',()=>{
  const sdnn={source:'key:apple',label:'Apple Health',type:'SDNN'};
  const s=day([...series('hrv',[56,56,56,56,56,56,42],sdnn),...series('resting_hr',[58,58,58,58,58,58,58],sdnn)]);
  assert.deepEqual([s.readiness_decision.signals.hrv.status,s.readiness_decision.signals.hrv.baseline_7d],['red',54]);assert.deepEqual(s.body_status.peakfade_rules,[SDNN_RULE]);
  assert.equal(s.body_status.level,'watch');assert.match(SIGNAL_METADATA.rules[SDNN_RULE],/^Peakfade rule: .*also in readiness/);
});
test('sleep classifies as sync.py: whole seconds, hours rounded to 0.01, 0 s is no value; both sleep signals agree',()=>{
  for(const [seconds,status] of [[17990,'amber'],[17940,'red'],[18000,'amber'],[25190,'green'],[25140,'amber'],[25200,'green']]){
    const s=day([row(D,'sleep_hours',seconds/3600)]);assert.equal(s.sleep_hours.status,status,String(seconds));assert.equal(s.readiness_decision.signals.sleep.status,status,String(seconds));
  }
  // Old rule (hours < 5 on the raw value) would have said red at 4 h 59 min 50 s.
  assert.ok(17990/3600<5);
  const zero=day([row(D,'sleep_hours',0)]);assert.deepEqual([zero.sleep_hours.status,zero.sleep_hours.reason,zero.readiness_decision.signals.sleep.status],['unavailable','outside_valid_range','unavailable']);
});
test('readiness signal statuses equal the per-signal statuses on every fixture day (MCP relies on it)',()=>{
  for(const kind of ['recap-week','run','start','sdnn','body']){
    const ctx=signalContext(signalsFixture(kind),{now:SIGNALS_NOW});
    for(let date='2026-10-20';date<='2026-11-19';date=shift(date,1)){
      const s=ctx.day(date),r=s.readiness_decision.signals;
      assert.deepEqual([r.hrv.status,r.rhr.status,r.sleep.status,r.ri.status],[s.hrv.status,s.resting_hr.status,s.sleep_hours.status,s.ri.status],kind+' '+date);
    }
  }
});
test('metadata: Body status is Section 11\'s result; modification is training-layer data, never for doses, timing or treatment',()=>{
  assert.equal(SIGNAL_METADATA.readiness,READINESS_METADATA);assert.deepEqual(READINESS_METADATA.body_status.levels,{good:'go',watch:'modify',strain:'skip'});
  assert.match(READINESS_METADATA.modification,/training-layer data, relevant only when the person trains\. Never use it for doses, timing or treatment changes\./);
  for(const rule of [MIN_RULE,SDNN_RULE,NO_SIGNALS_RULE,PENDING_RULE])assert.match(SIGNAL_METADATA.rules[rule],/^Peakfade rule: /,rule);
  // Intervals.icu 2: the same-source rule left the rule list; its id resolves under retired_rules only.
  assert.equal(SIGNAL_METADATA.rules[SAME_SOURCE_RULE],undefined);assert.match(SIGNAL_METADATA.retired_rules[SAME_SOURCE_RULE],/^No longer applied since 22 Nov 2026/);
  assert.ok(!JSON.stringify(SIGNAL_METADATA).includes('no Go/Modify/Skip'),'the old statement is gone');
  const readme=readFileSync(new URL('../README.md',import.meta.url),'utf8');
  assert.doesNotMatch(readme.slice(readme.indexOf('## Prior candidate: wellness signals, round 1')),/there is no Go\/Modify\/Skip/);
  assert.match(readme,/## Current candidate: Soft launch \(Intervals.icu Coming soon, Overview phases open on desktop\)/);assert.match(readme,/## Prior candidate: Intervals.icu connection 4 \(193a, webhooks\)/);assert.match(readme,/## Prior candidate: Intervals.icu connection 3 \(190a, 191a\)/);assert.match(readme,/## Prior candidate: Intervals.icu connection 2 \(179a, source rule for Body status, 184a\)/);assert.match(readme,/## Prior candidate: Intervals.icu connection 1 \(177b\)/);assert.match(readme,/## Prior candidate: Weight trend \(155a\)/);assert.match(readme,/## Prior candidate: Body status, round 5 \(Pending, 149a and 150a\)/);assert.match(readme,/## Prior candidate: Body status, round 4 \(SDNN rule once, 143a\)/);assert.match(readme,/## Prior candidate: Body status, round 3 \(Overview line, 142a\)/);assert.match(readme,/## Prior candidate: Body status, round 2 \(on measurement sources round 3\)/);for(const rule of [MIN_RULE,SDNN_RULE,NO_SIGNALS_RULE,PENDING_RULE])assert.ok(readme.includes('`'+rule+'`'),rule);
  // The README names the same-source rule only as retired (Intervals.icu connection 2).
  for(const at of [...readme.matchAll(/`peakfade_same_source`/g)].map(m=>m.index))assert.match(readme.slice(at,at+120),/retired/,readme.slice(at,at+120));
});

// App: day pop-ups and the grid. Plain words; no training or advice words; no "alarm".
const FORBIDDEN=/\b(go|modify|skip|rest|rested|resting day|deload|training|train|trains|alarm|alarms|should|recommend\w*|advise\w*|try to|consider)\b/i;
const visible=html=>html.replace(/<[^>]+>/g,' ').replace(/&#39;/g,"'").replace(/Not medical advice\./g,'');
const options={now:SIGNALS_NOW,period:'week',anchor:BODY_STATUS_WEEK};
const details=html=>html.slice(html.indexOf('<section class="signal-details">'),html.indexOf('</section>',html.indexOf('<section class="signal-details">')));
test('day pop-ups: Body status first with one plain reason line, then Sleep, HRV and Resting heart rate; no Recovery Index row',()=>{
  const data=signalsFixture('body');
  // Body status 7 (158a-160a): short direction wording; the badge carries the strength.
  const lines={good:['green','✓','Good','Sleep, HRV and resting HR in range.'],watch:['amber','↓','Watch','Sleep under 7 h, resting HR high.'],
    'strain-ri':['red','↓↓','Strain','HRV and resting HR together off normal.'],limited:['green','✓','Good','Sleep in range.'],none:['unavailable','–','No status','No signal for sleep, HRV or resting HR.']};
  for(const [kind,[status,mark,word,line]] of Object.entries(lines)){
    const part=details(recapDay(data,BODY_STATUS_DIALOG_DAYS[kind],options));
    assert.ok(part.includes(`<dl><dt>Body status</dt><dd><span class="signal-badge signal-${status}"><span aria-hidden="true">${mark} </span>${word}</span> ${line}`),kind);
    assert.deepEqual([...part.matchAll(/<dt>([^<]+)/g)].map(m=>m[1].trim()),['Body status','Sleep','HRV','Resting heart rate','Sleep pattern',...(part.includes('<dt>Dose context')?['Dose context']:[])],kind);
    assert.doesNotMatch(part,/Recovery Index/,kind);assert.doesNotMatch(visible(part),FORBIDDEN,kind);
  }
  assert.match(details(recapDay(data,BODY_STATUS_DIALOG_DAYS.limited,options)),/<p class="fine">Limited data: sleep only\.<\/p>/);
  assert.doesNotMatch(details(recapDay(data,BODY_STATUS_DIALOG_DAYS.good,options)),/Limited data/,'full data: no note');
  // P0 and P1 by the RI, and the minimum with its source (decision 137b).
  const run=signalsFixture('run'),runOptions={now:SIGNALS_NOW,period:'week',anchor:''};
  assert.match(details(recapDay(run,'2026-11-16',runOptions)),/Strain<\/span> HRV and resting HR together off normal\.<\/dd>/);
  // P1 with three items: one sentence each, in the existing order; the pop-up keeps the full text (160a).
  assert.match(details(recapDay(run,'2026-11-17',runOptions)),/Strain<\/span> HRV and resting HR together off normal, 2 days in a row\. HRV low, 2 days in a row\. Resting HR high, 2 days in a row\.<\/dd>/);
  const manual={...signalsFixture('start'),daily_metric_values:signalsFixture('start').daily_metric_values.map(r=>({...r,source_id:'manual',source_kind:'manual',source_label:'Manual'}))};
  // Intervals.icu 2: earlier values from every source count, so the minimum line names no source.
  assert.match(details(recapDay(manual,'2026-11-17',runOptions)),/HRV: not enough earlier values to compare yet \(2 of 3, Peakfade&#39;s rule\)\./);
  // Sleep pattern and dose context stay context lines.
  const dose=details(recapDay(signalsFixture(),'2026-11-18',runOptions));assert.match(dose,/Context only; it never changes a colour or the Body status\./);assert.match(dose,/Sleep pattern <span class="fine">\(context, low confidence\)/);
  assert.match(SIGNAL_HELP,/^Body status combines sleep, HRV and resting heart rate as Section 11 does: Good, Watch or Strain\./);
  assert.doesNotMatch(visible(SIGNAL_HELP),FORBIDDEN);
});
const grid=html=>html.slice(html.indexOf('<section class="recap-measurements"'),html.indexOf('<p class="fine signal-help">'));
test('signal grid (Recap and Wellness, week and month): a Body status row first, one cell per day, same cell style and key',()=>{
  const data=signalsFixture('body');
  for(const [name,html] of [['recap week',renderRecap(data,options)],['wellness week',renderWellness(data,{...options,periodNow:SIGNALS_NOW})],['recap month',renderRecap(data,{...options,period:'month'})],['wellness month',renderWellness(data,{...options,period:'month',periodNow:SIGNALS_NOW})]]){
    const part=grid(html),rows=[...part.matchAll(/<section class="recap-metric measurement-metric( body-status-metric)?"><h3>([^<]+)/g)].map(m=>m[2].trim());
    assert.deepEqual(rows,['Body status','Sleep','HRV','Resting heart rate'],name);
    const cells=part.match(/data-recap-cell="measurement-body_status-/g).length,sleep=part.match(/data-recap-cell="measurement-sleep_hours-/g).length;assert.equal(cells,sleep,name+': one cell per day');
    assert.match(part,/<div class="signal-key" aria-label="Body status key"><span><span class="signal-chip signal-green" aria-hidden="true">✓<\/span>Good<\/span><span><span class="signal-chip signal-amber" aria-hidden="true">↓<\/span>Watch<\/span><span><span class="signal-chip signal-red" aria-hidden="true">↓↓<\/span>Strain<\/span><span><span class="signal-chip signal-pending" aria-hidden="true">…<\/span>Pending<\/span><span><span class="signal-chip signal-unavailable" aria-hidden="true">–<\/span>No status<\/span><\/div>/,name);
    assert.doesNotMatch(visible(part.replace(/aria-label="([^"]*)"/g,' $1 ')),FORBIDDEN,name);
  }
  const part=grid(renderRecap(data,options)),cell=date=>part.match(new RegExp(`<button type="button" class="measurement-day[^"]*" data-recap-day="${date}" data-recap-cell="measurement-body_status-${date}"[^>]*>[\\s\\S]*?</button>`))[0];
  assert.match(cell('2026-11-09'),/class="measurement-day signal-green"[^>]*aria-label="9 Nov: Body status, Good\. View day details\."/);assert.match(cell('2026-11-09'),/<span class="signal-mark"> ✓<\/span><\/span><span class="body-status-word" aria-hidden="true">Good<\/span>/);
  assert.match(cell('2026-11-11'),/signal-amber[^>]*aria-label="11 Nov: Body status, Watch\./);assert.match(cell('2026-11-13'),/signal-red[^>]*aria-label="13 Nov: Body status, Strain\./);
  assert.match(cell('2026-11-14'),/signal-green[^>]*aria-label="14 Nov: Body status, Good, limited data\./);assert.match(cell('2026-11-15'),/signal-unavailable[^>]*aria-label="15 Nov: Body status, No status\./);
  // The current week: future cells and days with nothing recorded get no colour.
  const week=grid(renderRecap(signalsFixture('start'),{now:SIGNALS_NOW,period:'week',anchor:'2026-11-19'}));
  assert.match(week,/class="measurement-day future" data-recap-day="2026-11-20" data-recap-cell="measurement-body_status-2026-11-20"[^>]*aria-label="20 Nov: Body status, Not reached yet\./);
  const month=grid(renderRecap(signalsFixture('start'),{now:SIGNALS_NOW,period:'month',anchor:''}));
  assert.match(month,/class="measurement-day missing" data-recap-day="2026-11-15" data-recap-cell="measurement-body_status-2026-11-15"[^>]*aria-label="15 Nov: Body status, no values recorded\./);
  // A week with no wellness value shows no Body status row.
  assert.doesNotMatch(renderRecap(signalsFixture('start'),{now:SIGNALS_NOW,period:'week',anchor:'2026-11-09'}),/Body status/);
  // Without any wellness value there is no Body status row.
  assert.doesNotMatch(renderRecap({...data,daily_metric_values:[]},options),/Body status/);
});
test('Garmin (116c): the one "Includes data from Garmin" line appears when a Body status uses Garmin values',()=>{
  const data=signalsFixture('body');data.garmin_enabled=true;
  for(const r of data.daily_metric_values)Object.assign(r,{source_id:'garmin',source_kind:'provider',source_label:'Garmin'});
  const ctx=signalContext(data,{now:SIGNALS_NOW}),s=ctx.day('2026-11-13');assert.ok(bodyStatusSources(s).every(r=>r.source_id==='garmin')&&bodyStatusSources(s).length===3);
  const dialog=recapDay(data,'2026-11-13',options);assert.equal((dialog.match(/class="source-attribution"/g)??[]).length,1);
  const page=renderWellness(data,{...options,periodNow:SIGNALS_NOW});assert.equal((page.match(/class="source-attribution"/g)??[]).length,1);
  assert.match(details(dialog),/· Garmin/,'day values identify their source');
});
test('Body status texts: words and levels; previews exist for every requested state at 390 and 1440, light and dark',()=>{
  assert.deepEqual(BODY_STATUS_WORDS,{green:'Good',amber:'Watch',red:'Strain',pending:'Pending',unavailable:'No status'});
  assert.deepEqual([...new Set(BODY_STATUS_VARIANTS.map(v=>v.kind))],['good','watch','strain-ri','limited','none','grid']);
  for(const {name,kind,width,theme} of BODY_STATUS_VARIANTS){
    assert.ok([390,1440].includes(width)&&['light','dark'].includes(theme),name);
    const html=readFileSync(new URL(`../../preview/${name}.html`,import.meta.url),'utf8');
    assert.ok(html.includes(`--preview-width:${width}px`)&&html.includes(`data-theme="${theme}"`),name);assert.doesNotMatch(html,/<script\b|undefined|NaN/,name);
    assert.match(html,/aria-label="Body status by day"/,name);
    if(kind!=='grid')assert.match(html,/<dt>Body status<\/dt>/,name);else assert.match(html,/id="wellness-signals"/,name);
  }
  // Negative control: the words check would catch a training word.
  assert.match('Skip today',FORBIDDEN);assert.match('deload',FORBIDDEN);assert.doesNotMatch('Resting heart rate',FORBIDDEN);
});

// Body status 2: no cell word breaks mid-word in the phone grids (360, 364 and 390 px).
const STYLES=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
const SIGNAL_BLOCK=STYLES.slice(STYLES.indexOf('/* Wellness signals:'),STYLES.indexOf('/* End wellness signals */'));
const WORD_SHOWN=[...SIGNAL_BLOCK.matchAll(/@container recap \(min-width:(\d+)px\)(?: and \(max-width:(\d+)px\))?\{\.body-status-word\{display:inline\}\}/g)].map(m=>[Number(m[1]),m[2]?Number(m[2]):Infinity]);
test('narrow grids: the cell word sits in its own span next to the symbol; the accessible name and the key keep the full word',()=>{
  const data=signalsFixture('body');
  for(const [name,html] of [['recap week',renderRecap(data,options)],['wellness week',renderWellness(data,{...options,periodNow:SIGNALS_NOW})],['recap month',renderRecap(data,{...options,period:'month'})],['wellness month',renderWellness(data,{...options,period:'month',periodNow:SIGNALS_NOW})]]){
    const part=grid(html),cells=[...part.matchAll(/<button type="button" class="measurement-day signal-(green|amber|red|unavailable)" data-recap-day="([^"]+)" data-recap-cell="measurement-body_status-[^"]+"[^>]*aria-label="([^"]*)"[^>]*>([\s\S]*?)<\/button>/g)];
    assert.ok(cells.length>=7,name);
    for(const [,status,date,label,inner] of cells){
      const word=BODY_STATUS_WORDS[status];
      assert.ok(label.includes(`Body status, ${word}`),name+' '+date);
      assert.equal(inner,`<span class="measurement-date" aria-hidden="true">${Number(date.slice(-2))}<span class="signal-mark"> ${BODY_STATUS_MARKS[status]}</span></span><span class="body-status-word" aria-hidden="true">${word}</span>`,name+' '+date);
    }
    for(const word of Object.values(BODY_STATUS_WORDS))assert.ok(part.includes(`</span>${word}</span>`),name+' key '+word);
  }
  assert.match(SIGNAL_BLOCK,/\.signal-mark\{[^}]*white-space:nowrap/,'the symbol never wraps');
});
test('narrow grids: the word shows only where every cell is 60 px or wider; at 360, 364 and 390 px the cell keeps the symbol alone',()=>{
  assert.match(SIGNAL_BLOCK,/\n\.body-status-word\{display:none\}\n/);assert.deepEqual(WORD_SHOWN,[[480,719],[900,Infinity]]);
  // Geometry from the same stylesheet: 7 columns with 2 px gaps; from 720 px two metric grids side by side with a 24 px gap.
  assert.ok(STYLES.includes('.measurement-weekdays,.measurement-grid{display:grid;grid-template-columns:repeat(7,minmax(44px,1fr));gap:2px}'));
  assert.ok(STYLES.includes('@container recap (min-width:720px){.measurement-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}'));assert.ok(STYLES.includes('.measurement-metrics{display:grid;gap:0 24px}'));
  const cell=width=>((width>=720?(width-24)/2:width)-6*2)/7;
  for(const [from] of WORD_SHOWN)assert.ok(cell(from)>=60,`cells are ${cell(from).toFixed(1)} px at ${from}`);
  assert.ok(cell(899)<61&&cell(479)<66.9,'just below each range the cells would be narrower');
  // Phones: main has 20 px side padding up to 760 px, so the recap container is the viewport minus 40.
  assert.ok(/@media\(max-width:760px\)\{[^\n]*main\{padding:22px 20px 18px\}/.test(STYLES));
  for(const viewport of [360,364,390]){const container=viewport-40;assert.ok(!WORD_SHOWN.some(([from,to])=>container>=from&&container<=to),String(viewport));assert.ok(cell(container)<50,String(viewport));}
  // Negative control: without the rule, "Watch" would sit in a cell narrower than 50 px at 390 px.
  assert.ok(cell(390-40)<50);
  // Previews: Recap and Wellness, week and month, 360, 364 and 390 px, light and dark.
  assert.equal(BODY_STATUS_NARROW_VARIANTS.length,24);
  for(const {name,page,period,width,theme} of BODY_STATUS_NARROW_VARIANTS){
    const html=readFileSync(new URL(`../../preview/${name}.html`,import.meta.url),'utf8');
    assert.ok(html.includes(`--preview-width:${width}px`)&&html.includes(`data-theme="${theme}"`),name);assert.doesNotMatch(html,/<script\b|undefined|NaN/,name);
    assert.match(html,/\.body-status-word\{display:none\}/,name);assert.match(html,/class="body-status-word" aria-hidden="true">Watch</,name);
    assert.equal(/id="wellness-signals"/.test(html),page==='wellness',name);assert.equal(/class="recap-month"/.test(html)||/recap-date-grid recap-month/.test(html),period==='month',name);
  }
});
test('help: one short constant under the grids and one link in the day view (418a); the SDNN sentence only in the HRV row of an SDNN day (143a)',()=>{
  // Intervals.icu 2: the same-source sentence is gone with the rule; the minimum stays.
  assert.equal(SIGNAL_HELP,"Body status combines sleep, HRV and resting heart rate as Section 11 does: Good, Watch or Strain. HRV and resting heart rate are compared with your own 7-day normal, sleep with 7 and 5 hours. Peakfade adds one rule: a normal needs at least 3 values. Dose days are context only. Not medical advice.");
  assert.doesNotMatch(SIGNAL_HELP,/same source/);
  assert.equal((SIGNAL_HELP.match(/Peakfade's rule/g)??[]).length,0);
  const help=SIGNAL_HELP.replaceAll("'",'&#39;'),sdnnNote=SDNN_SIGNAL_NOTE.replaceAll("'",'&#39;'),week={now:SIGNALS_NOW,period:'week',anchor:''};
  const plainGrid=renderRecap(signalsFixture(),week),plainDay=recapDay(signalsFixture(),'2026-11-18',week);
  // 418a: the grids keep the help text; the day view replaces it with one link to Facts and sources, Wellness.
  const link='<p class="fine"><a href="#sources/wellness">How Body status works</a></p>';
  assert.ok(plainGrid.includes(`<p class="fine signal-help">${help}</p>`));assert.ok(!plainDay.includes(help));assert.ok(plainDay.includes(link));
  assert.doesNotMatch(plainGrid+plainDay,/SDNN HRV/,'no SDNN values, no SDNN sentence');
  const sdnn=signalsFixture('sdnn');
  // Body status 4 (143a): the grid says the rule under the HRV heading, so its key help is the plain constant.
  const sdnnGrid=renderRecap(sdnn,week);assert.ok(sdnnGrid.includes(`<p class="fine signal-help">${help}</p>`));assert.ok(!sdnnGrid.includes(sdnnNote),'no SDNN sentence in the grid key help');
  const sdnnDay=recapDay(sdnn,'2026-11-18',week);assert.ok(sdnnDay.includes(sdnnNote),'the HRV row of an SDNN day');assert.ok(sdnnDay.includes(link));assert.ok(!sdnnDay.includes(help));
  // 146a: no "(Apple)", since SDNN values can come from any source.
  assert.equal(SDNN_SIGNAL_NOTE,"SDNN HRV is compared only with SDNN values: Peakfade's rule, not Section 11's.");
});
test('Garmin texts under 140a: your own entries count first; nothing says the person chooses which source counts',()=>{
  const base={garmin_enabled:true,settings:{timezone:'Europe/Copenhagen',time_format:'24'}};
  const connect=renderGarminSettings({...base,garmin:{state:'none'}},{now:SIGNALS_NOW});
  assert.ok(connect.includes('<p class="fine">Peakfade keeps one value per day for each measurement. Your own entries always count first.</p>'));
  const connected=renderGarminSettings({...base,garmin:{state:'active',connected_at:SIGNALS_NOW-10*86400000,last_received_at:SIGNALS_NOW-3600000,days:9,weights:2,cycles:0,shared_with:0,grants:1,cycle:'not-shared'}},{now:SIGNALS_NOW});
  assert.match(connected,/<p class="fine">Garmin sends new values after your watch or scale syncs\. Days before 9 Nov 2026 are not sent\.<\/p>/);
  for(const html of [connect,connected])assert.doesNotMatch(html,/choose which one counts|Change which source counts|which source counts/);
  // Negative control: the check would catch the old sentence.
  assert.match('Change which source counts in Measurements and sources.',/Change which source counts/);
});

// API and MCP.
async function seeded(t){const f=await mcpFixture(t);seedSignals(f.db);return {f,owner:await f.key('owner'),c:await f.connect({bits:['can_read']})};}
test('REST: daily and period reads return readiness in Section 11 shape, alerts and body_status with the rule labels',async t=>{
  const {f,owner}=await seeded(t);
  const period=(await f.call('/v1/subjects/self/period?from=2026-11-10&to=2026-11-16',owner.key)).body.data,snapshot=(await f.call('/v1/subjects/self/snapshot',owner.key)).body.data;
  for(const data of [period,snapshot])for(const d of data.days.filter(x=>x.signals)){
    assert.deepEqual(Object.keys(d.signals.readiness_decision),['recommendation','priority','signals','signal_summary','phase_context','race_week_defers','modification','reason','alarm_refs'],d.day);
    assert.equal(d.signals.body_status.name,BODY_STATUS_NAME);assert.ok(Array.isArray(d.signals.alerts));
  }
  assert.equal(period.signal_metadata.readiness.method,'section11_readiness_decision');
  const d15=period.days.find(x=>x.day==='2026-11-15').signals;
  assert.deepEqual([d15.body_status.level,d15.readiness_decision.recommendation,d15.readiness_decision.priority],['strain','skip',2]);
  assert.equal(d15.readiness_decision.reason,'P2 signal count. 2 red (hrv, rhr), 1 amber (sleep).');
  assert.deepEqual(d15.alerts.map(a=>[a.metric,a.severity,a.persistence_days,a.tier]),[['hrv','warning',1,1],['rhr','warning',1,1]]);
  assert.equal(period.days.find(x=>x.day==='2026-11-16').signals.readiness_decision.modification.suggested_adjustments.volume,'reduce');
});
test('MCP: compact days carry body_status; readiness_decision when it adds to it; explanation on the first page; texts and tool notes',async t=>{
  const {f,c}=await seeded(t);
  const r=await f.tool(c.access_token,'get_period_insight',{from:'2026-11-10',to:'2026-11-16'},{modern:true}),data=r.body.result.structuredContent.data;
  const d15=data.days.find(x=>x.day==='2026-11-15').signals,d10=data.days.find(x=>x.day==='2026-11-10').signals;
  assert.deepEqual(d15.body_status,{level:'strain'});assert.deepEqual(d15.readiness_decision,{recommendation:'skip',priority:2,reason:'P2 signal count. 2 red (hrv, rhr), 1 amber (sleep).'});
  assert.equal(d15.alerts.length,2);assert.deepEqual(d10.body_status,{level:'good'});assert.equal(d10.readiness_decision,undefined,'plain P3 is left out');
  assert.deepEqual(data.signal_metadata.readiness,READINESS_METADATA_COMPACT);assert.deepEqual(Object.keys(data.signal_metadata).filter(k=>k!=='readiness'),Object.keys(SIGNAL_METADATA_COMPACT));
  assert.match(READINESS_METADATA_COMPACT.modification,/never for doses, timing or treatment changes/);
  // The compact form keeps the REST decision on non-default days and states every left-out default.
  const rows=[...series('hrv',[50,50,50,50,50,50,37]),...series('resting_hr',[58,58,58,58,58,58,58])],full=day(rows),compact=compactSignals(full,{});
  assert.deepEqual(compact.readiness_decision,{recommendation:'modify',priority:2,reason:full.readiness_decision.reason,modification:full.readiness_decision.modification});
  for(const left of ['phase_context','race_week_defers','signal_summary','peakfade_sdnn_extension','derived_from_garmin'])assert.ok(READINESS_METADATA_COMPACT.omitted.includes(left),left);
  // Intervals.icu 2: the retired same-source rule is neither listed nor described in MCP texts.
  assert.ok(!READINESS_METADATA_COMPACT.omitted.includes('peakfade_same_source'));assert.doesNotMatch(SIGNAL_METADATA_COMPACT.rules.baseline_7d,/same-source/);
  // Body status 6 (153b): one HRV and one resting HR value only is Pending; a day with nothing building keeps no result.
  assert.deepEqual(compactSignals(day([row(D,'hrv',50),row(D,'resting_hr',58)]),{}).body_status,{level:null,status:'pending',reason:'baseline_building',building:[{metric:'hrv',baseline_values:1},{metric:'resting_hr',baseline_values:1}]});
  assert.deepEqual(compactSignals(day([row(D,'hrv',270)]),{}).body_status,{level:null,status:'unavailable',reason:NO_SIGNALS_REASON});
  // Instructions and tool descriptions name Body status and the modification rule.
  for(const phrase of ["Body status is Peakfade's name for it",'body_status.level good, watch or strain','never good or go','tsb and acwr are always unavailable',"modification is Section 11's training-layer data, relevant only when the person trains; never use it or any readiness result for doses, timing or treatment changes"])assert.ok(MCP_READINESS_INSTRUCTIONS.includes(phrase),phrase);
  assert.ok(MCP_READINESS_INSTRUCTIONS.startsWith(' ')&&MCP_READINESS_INSTRUCTIONS.length<1200&&!MCP_READINESS_INSTRUCTIONS.includes(String.fromCharCode(0x2014)));
  const init=await f.rpc(c.access_token,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Test',version:'1'}});assert.equal(init.body.result.instructions,MCP_INSTRUCTIONS+MCP_READINESS_INSTRUCTIONS+MCP_DATA_INSTRUCTIONS);
  for(const tools of [MCP_TOOLS,MCP_TOOLS_GARMIN]){assert.match(tools.find(x=>x.name==='get_daily_insight').description,/body_status is Section 11's readiness_decision; modification is training-only, never doses, timing or treatment\./);assert.match(tools.find(x=>x.name==='get_period_insight').description,/get_daily_insight's notes apply, also to body_status/);}
  for(const name of ['get_daily_insight','get_period_insight'])assert.ok(MCP_VALIDATION_TOOLS.find(x=>x.name===name).description.endsWith(BODY_STATUS_NOTE),name);
  const list=await f.rpc(c.access_token,'tools/list',{},{modern:true});assert.ok(Buffer.byteLength(list.text)<=25000);
});
