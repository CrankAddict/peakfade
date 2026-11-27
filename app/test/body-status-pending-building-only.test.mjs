import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { signalContext,computeReadinessDecision,generateAlerts,BODY_STATUS_NAME,MIN_RULE,MIN_REASON,SAME_SOURCE_RULE,SDNN_RULE,NO_SIGNALS_RULE,NO_SIGNALS_REASON,NO_LOAD_REASON,PENDING_RULE,PENDING_REASON,PENDING_REPLACES } from '../public/lib/wellness-signals.js';
import { bodyStatusText,overviewBodyStatusView } from '../public/lib/metric-ui.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: Recap's day cells open the shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now,staticOpen:options.staticOpen});
import { renderHome,shell } from '../public/lib/render.js';
import { followedShell } from '../public/lib/coach-view.js';
import { compactSignals } from '../server/mcp-compact.js';
import { signalsFixture,SIGNALS_NOW,PENDING_ONLY_DAY,BODY_STATUS_PENDING_ONLY_VARIANTS,OVERVIEW_BODY_STATUS_VARIANTS,overviewBodyStatusFixture } from '../scripts/signals-fixtures.mjs';
import { seedSignals } from './wellness-signals-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';

// Body status 6 (153b): a day whose only values are still building (every readiness signal unavailable,
// HRV and/or resting HR with a value but fewer than 3) is Pending too; readiness_decision keeps its no-signals result.
const ZONE='Europe/Copenhagen',NOW=Date.parse('2026-11-19T20:00:00Z'),D='2026-11-19';
const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const unit={sleep_hours:'h',hrv:'ms',resting_hr:'bpm'};
const row=(day,metric,value,{source='key:a',label='Device A',type='RMSSD',kind='api_key'}={})=>({id:`${source}|${metric}|${day}`,source_id:source,source_kind:kind,source_label:label,metric,local_date:day,timezone:ZONE,observed_at:null,value,unit:unit[metric],hrv_type:metric==='hrv'?type:null});
const series=(metric,values,options)=>values.map((value,i)=>value===null?null:row(shift(D,i-values.length+1),metric,value,options)).filter(Boolean);
const context=rows=>signalContext({settings:{timezone:ZONE},daily_metric_values:rows,jabs:[]},{now:NOW,zone:ZONE});
const day=rows=>context(rows).day(D);
// Today's (round 5) no-signals readiness_decision, rebuilt from sync.py's output for the same inputs.
const plain=decision=>({...decision,signals:Object.fromEntries(Object.entries(decision.signals).map(([key,{reason,...value}])=>[key,reason&&![NO_LOAD_REASON,MIN_REASON].includes(reason)?{...value,reason}:value]))});
const noSignals=(ctx,date)=>{const i=ctx.inputs(date),alerts=generateAlerts(i.derived_metrics,i.alerts_args.wellness_7d),d=computeReadinessDecision(i.derived_metrics,alerts,i.latest_wellness,i.activities,i.race_calendar,i.current_tsb);
  return {...d,recommendation:null,priority:null,modification:null,reason:NO_SIGNALS_REASON,alarm_refs:[]};};

test('(b) days: HRV only, resting HR only and both building, with nothing else, are Pending with the same line',()=>{
  const cases=[['HRV only',series('hrv',[50]),[['hrv',1]],'Needs 3 days: HRV 1.'],['resting HR only',series('resting_hr',[58,58]),[['resting_hr',2]],'Needs 3 days: resting HR 2.'],
    ['both',[...series('hrv',[50]),...series('resting_hr',[58])],[['hrv',1],['resting_hr',1]],'Needs 3 days: HRV 1, resting HR 1.']];
  for(const [name,rows,building,line] of cases){
    const ctx=context(rows),s=ctx.day(D);
    // Intervals.icu 2: the retired same-source rule (SAME_SOURCE_RULE) is no longer listed.
    assert.deepEqual(s.body_status,{name:BODY_STATUS_NAME,level:null,status:'pending',reason:PENDING_REASON,building:building.map(([metric,baseline_values])=>({metric,baseline_values,needed:3})),peakfade_rules:[MIN_RULE,PENDING_RULE,NO_SIGNALS_RULE]},name);
    assert.equal(s.body_status.peakfade_rules.includes(SAME_SOURCE_RULE),false,name);
    assert.equal(s.readiness_decision.signal_summary.green+s.readiness_decision.signal_summary.amber+s.readiness_decision.signal_summary.red,0,name+': every signal unavailable');
    // readiness_decision on a (b) day is exactly today's no-signals result.
    assert.deepEqual(plain(s.readiness_decision),plain(noSignals(ctx,D)),name);
    assert.deepEqual([s.readiness_decision.recommendation,s.readiness_decision.priority,s.readiness_decision.reason,s.readiness_decision.modification,s.readiness_decision.alarm_refs],[null,null,NO_SIGNALS_REASON,null,[]],name);
    assert.deepEqual(bodyStatusText(s),{status:'pending',word:'Pending',line,overview:line,limited:''},name);
  }
  // SDNN building: its rule is listed too; an out-of-range HRV beside a building resting HR still gives Pending from the resting HR.
  assert.deepEqual(day(series('hrv',[56],{type:'SDNN'})).body_status.peakfade_rules,[MIN_RULE,SDNN_RULE,PENDING_RULE,NO_SIGNALS_RULE]);
  const mixed=day([row(D,'hrv',270),...series('resting_hr',[58])]);assert.deepEqual([mixed.body_status.status,mixed.body_status.building.map(b=>b.metric)],['pending',['resting_hr']]);
});
test('nothing building still means no result: nothing recorded, not recorded on D, or only out-of-range values',()=>{
  for(const [name,rows] of [['nothing',[]],['not recorded on D',[row(shift(D,-1),'hrv',50),row(shift(D,-1),'resting_hr',58)]],['out of range only',[row(D,'hrv',270),row(D,'sleep_hours',0)]]]){
    const s=day(rows);
    assert.deepEqual([s.body_status.level,s.body_status.status,s.body_status.reason,s.body_status.building],[null,'unavailable',NO_SIGNALS_REASON,undefined],name);
    assert.ok(s.body_status.peakfade_rules.includes(NO_SIGNALS_RULE)&&!s.body_status.peakfade_rules.includes(PENDING_RULE),name);
    assert.deepEqual(compactSignals(s,{})?.body_status??null,rows.length&&name!=='not recorded on D'?{level:null,status:'unavailable',reason:NO_SIGNALS_REASON}:null,name);
  }
});
test('one place decides: (a) Section 11\'s go in PENDING_REPLACES, or (b) every signal unavailable; the precedence stays [\'go\'] (152a)',()=>{
  assert.deepEqual(PENDING_REPLACES,['go']);
  const source=readFileSync(new URL('../public/lib/wellness-signals.js',import.meta.url),'utf8');
  assert.equal(source.split('const pending=').length,2,'one decision');assert.ok(source.includes('const pending=building.length>0&&(none||PENDING_REPLACES.includes(decision.recommendation));'));
  // Watch and Strain with a building normal stay (round 5); a (b) day has no Watch or Strain to keep.
  const watch=day([...series('hrv',[50]),...series('resting_hr',[58,58,58,58,58,58,64])]);assert.deepEqual([watch.body_status.level,watch.body_status.status],['watch','available']);
});
async function seeded(t){
  const f=await mcpFixture(t);seedSignals(f.db);
  // The first two seeded days without sleep: HRV and resting HR building only.
  f.db.sqlite.prepare("DELETE FROM daily_metric_values WHERE metric='sleep_hours' AND local_date IN ('2026-10-08','2026-10-09')").run();
  const link=f.link();return {f,link,owner:await f.key('owner'),coach:await f.key('coach',{people:['coach:'+link]}),c:await f.connect({bits:['can_read']})};
}
test('REST, coach REST and MCP: building-only days are Pending, readiness_decision keeps no_signals, both rules are listed',async t=>{
  const {f,link,owner,coach,c}=await seeded(t);
  const period=(await f.call('/v1/subjects/self/period?from=2026-10-08&to=2026-10-10',owner.key)).body.data,days=Object.fromEntries(period.days.map(d=>[d.day,d.signals]));
  assert.deepEqual(days['2026-10-08'].body_status,{name:BODY_STATUS_NAME,level:null,status:'pending',reason:PENDING_REASON,building:[{metric:'hrv',baseline_values:1,needed:3},{metric:'resting_hr',baseline_values:1,needed:3}],peakfade_rules:[MIN_RULE,PENDING_RULE,NO_SIGNALS_RULE]});
  for(const date of ['2026-10-08','2026-10-09'])assert.deepEqual([days[date].readiness_decision.recommendation,days[date].readiness_decision.priority,days[date].readiness_decision.reason],[null,null,NO_SIGNALS_REASON],date);
  assert.equal(days['2026-10-10'].body_status.status,'available','sleep and three values each: a result');
  const coachRead=(await f.call('/v1/subjects/'+encodeURIComponent('coach:'+link)+'/period?from=2026-10-08&to=2026-10-10',coach.key)).body.data;
  assert.deepEqual(coachRead.days.map(d=>[d.signals.body_status,d.signals.readiness_decision]),period.days.map(d=>[d.signals.body_status,d.signals.readiness_decision]),'coach context');
  const r=await f.tool(c.access_token,'get_period_insight',{from:'2026-10-08',to:'2026-10-10'},{modern:true}),compact=Object.fromEntries(r.body.result.structuredContent.data.days.map(d=>[d.day,d.signals]));
  assert.deepEqual(compact['2026-10-08'].body_status,{level:null,status:'pending',reason:PENDING_REASON,building:[{metric:'hrv',baseline_values:1},{metric:'resting_hr',baseline_values:1}]});
  // The compact day keeps readiness_decision so the no-signals rule shows where it applies.
  assert.deepEqual(compact['2026-10-08'].readiness_decision,{recommendation:null,priority:null,reason:NO_SIGNALS_REASON});
  assert.equal(compact['2026-10-10'].readiness_decision,undefined,'a plain P3 is still left out');
});
const line=html=>html.match(/<button type="button" class="body-status-line"[\s\S]*?<\/button>/)?.[0]??null;
const LINE='Needs 3 days: HRV 1, resting HR 1.';
test('Overview, grid cell and day pop-up show Pending on a (b) day, for the owner and a coach',()=>{
  const {data,now}=overviewBodyStatusFixture('pending-only'),week={now:SIGNALS_NOW,period:'week',anchor:''};
  const button=line(renderHome(data,{now}));
  assert.equal(button,`<button type="button" class="body-status-line" data-recap-day="${PENDING_ONLY_DAY}" data-recap-cell="overview-body-status" data-overview-body-status aria-haspopup="dialog" aria-label="Body status today: Pending. ${LINE} View day details."><span class="body-status-line-label">Body status</span> <span class="signal-badge signal-pending"><span aria-hidden="true">… </span>Pending</span> <span class="body-status-line-reason">${LINE}</span></button>`);
  const recap=renderRecap(data,week);
  assert.match(recap,new RegExp(`<button type="button" class="measurement-day signal-pending" data-recap-day="${PENDING_ONLY_DAY}" data-recap-cell="measurement-body_status-${PENDING_ONLY_DAY}" aria-haspopup="dialog" aria-label="16 Nov: Body status, Pending\\. Needs 3 days: HRV 1, resting HR 1\\. View day details\\."`));
  assert.match(recap,/aria-label="17 Nov: Body status, Pending\. Needs 3 days: HRV 2, resting HR 2\. View day details\."/);
  const popup=recapDay(data,PENDING_ONLY_DAY,{...week,staticOpen:true});
  assert.ok(popup.includes(`<dt>Body status</dt><dd><span class="signal-badge signal-pending"><span aria-hidden="true">… </span>Pending</span> ${LINE}</dd>`));
  assert.match(popup,/<dt>Sleep<\/dt><dd><span class="signal-badge signal-unavailable"><span aria-hidden="true">– <\/span>No signal<\/span> Not recorded\.<\/dd>/);
  // Intervals.icu 2: earlier values from every source count, so the line names no source.
  assert.match(popup,/HRV: not enough earlier values to compare yet \(1 of 3, Peakfade&#39;s rule\)\./);
  // Negative control: before 153b this day had no result, so Overview showed no line.
  assert.ok(overviewBodyStatusView(data,{now}).html);
  for(const role of ['watch','planning']){
    const coach={...data,view_context:{id:'coach:00000000-0000-4000-8000-000000000019',shared_name:'Alex',coach_rename:null,picker_code:'S1G9',role,link_version:1,subject_revision:1,checked_at:SIGNALS_NOW}};
    assert.equal(line(followedShell(shell(renderHome(coach,{now}),'home'),coach.view_context,[])),button,role);assert.equal(recapDay(coach,PENDING_ONLY_DAY,{...week,staticOpen:true}),popup,role);
  }
});
test('previews: the (b) day on Overview (390 light and dark), its pop-up (390 light) and the Recap week (1440 light)',()=>{
  const overview=OVERVIEW_BODY_STATUS_VARIANTS.filter(v=>v.state==='pending-only');
  assert.deepEqual(overview.map(v=>[v.width,v.theme]),[[390,'light'],[390,'dark']]);assert.equal(BODY_STATUS_PENDING_ONLY_VARIANTS.length,2);
  for(const {name,width,theme,page} of [...overview,...BODY_STATUS_PENDING_ONLY_VARIANTS]){
    const html=readFileSync(new URL(`../../preview/${name}.html`,import.meta.url),'utf8');
    assert.ok(html.includes(`--preview-width:${width}px`)&&html.includes(`data-theme="${theme}"`),name);assert.doesNotMatch(html,/<script\b|undefined|NaN/,name);
    if(!page)assert.ok(html.includes(`<span class="body-status-line-reason">${LINE}</span>`),name);
    if(page==='day')assert.ok(html.includes(`Pending</span> ${LINE}</dd>`),name);
    if(page==='recap')assert.match(html,/class="measurement-day signal-pending" data-recap-day="2026-11-16"/,name);
  }
});
