import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { signalContext,computeReadinessDecision,generateAlerts,SIGNAL_METADATA,READINESS_METADATA,BODY_STATUS_NAME,MIN_RULE,MIN_REASON,SAME_SOURCE_RULE,NO_SIGNALS_RULE,NO_SIGNALS_REASON,NO_LOAD_REASON,PENDING_RULE,PENDING_REASON,PENDING_REPLACES } from '../public/lib/wellness-signals.js';
import { bodyStatusText,overviewBodyStatusView,pendingText,BODY_STATUS_WORDS,BODY_STATUS_MARKS,SIGNAL_HELP } from '../public/lib/metric-ui.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: Recap's day cells open the shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now,staticOpen:options.staticOpen});
import { renderWellness } from '../public/lib/wellness.js';
import { renderHome,shell } from '../public/lib/render.js';
import { followedShell } from '../public/lib/coach-view.js';
import { compactSignals,READINESS_METADATA_COMPACT } from '../server/mcp-compact.js';
import { MCP_READINESS_INSTRUCTIONS } from '../server/mcp.js';
import { signalsFixture,SIGNALS_NOW,PENDING_DAY,BODY_STATUS_PENDING_VARIANTS,OVERVIEW_BODY_STATUS_VARIANTS,overviewBodyStatusFixture } from '../scripts/signals-fixtures.mjs';
import { seedSignals } from './wellness-signals-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';

// Body status 5 (owner decisions 149a, 150a): Pending while a 7-day normal is still building.
const ZONE='Europe/Copenhagen',NOW=Date.parse('2026-11-19T20:00:00Z'),D='2026-11-19';
const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const unit={sleep_hours:'h',hrv:'ms',resting_hr:'bpm'};
const row=(day,metric,value,{source='key:a',label='Device A',type='RMSSD',kind='api_key'}={})=>({id:`${source}|${metric}|${day}`,source_id:source,source_kind:kind,source_label:label,metric,local_date:day,timezone:ZONE,observed_at:null,value,unit:unit[metric],hrv_type:metric==='hrv'?type:null});
const series=(metric,values,options)=>values.map((value,i)=>value===null?null:row(shift(D,i-values.length+1),metric,value,options)).filter(Boolean);
const context=rows=>signalContext({settings:{timezone:ZONE},daily_metric_values:rows,jabs:[]},{now:NOW,zone:ZONE});
const day=(rows,date=D)=>context(rows).day(date);
const week7=(metric,v)=>series(metric,Array(7).fill(v));
const pendingOf=s=>[s.body_status.level,s.body_status.status,s.body_status.reason,s.body_status.building?.map(b=>[b.metric,b.baseline_values,b.needed])];
// sync.py's own output for the day's inputs, with only the labelled Peakfade reasons removed.
const plain=decision=>({...decision,signals:Object.fromEntries(Object.entries(decision.signals).map(([key,{reason,...value}])=>[key,reason&&![NO_LOAD_REASON,MIN_REASON].includes(reason)?{...value,reason}:value]))});
const syncPy=(ctx,date)=>{const i=ctx.inputs(date),alerts=generateAlerts(i.derived_metrics,i.alerts_args.wellness_7d);return computeReadinessDecision(i.derived_metrics,alerts,i.latest_wellness,i.activities,i.race_calendar,i.current_tsb);};

test('Pending with HRV building, with resting HR building and with both; readiness_decision stays sync.py\'s go',()=>{
  const cases=[
    ['HRV building',[...series('hrv',[50]),...week7('resting_hr',58),row(D,'sleep_hours',7.5)],[['hrv',1,3]]],
    ['resting HR building',[...week7('hrv',50),...series('resting_hr',[58,58]),row(D,'sleep_hours',7.5)],[['resting_hr',2,3]]],
    ['both building',[...series('hrv',[50]),...series('resting_hr',[58,58]),row(D,'sleep_hours',6.5)],[['hrv',1,3],['resting_hr',2,3]]],
  ];
  for(const [name,rows,building] of cases){
    const ctx=context(rows),s=ctx.day(D);
    assert.deepEqual(pendingOf(s),[null,'pending',PENDING_REASON,building],name);
    // Intervals.icu 2: the retired same-source rule is no longer listed.
    assert.deepEqual(s.body_status,{name:BODY_STATUS_NAME,level:null,status:'pending',reason:PENDING_REASON,building:building.map(([metric,baseline_values,needed])=>({metric,baseline_values,needed})),peakfade_rules:[MIN_RULE,PENDING_RULE]},name+': field order');
    assert.equal(s.body_status.peakfade_rules.includes(SAME_SOURCE_RULE),false,name);
    assert.equal(s.readiness_decision.recommendation,'go',name);assert.equal(s.readiness_decision.priority,3,name);
    assert.deepEqual(plain(s.readiness_decision),syncPy(ctx,D),name+': readiness_decision exactly as sync.py computes it');
  }
  // Daniel's live day (21 Nov): HRV 1, resting HR 2, one amber sleep: P3 go, shown as Pending with the target line.
  const live=day([...series('hrv',[50]),...series('resting_hr',[58,58]),row(D,'sleep_hours',6.5)]);
  assert.equal(bodyStatusText(live).line,'Needs 3 days: HRV 1, resting HR 2.');assert.equal(pendingText([{metric:'hrv',baseline_values:1}]),'Needs 3 days: HRV 1.');
  // Negative control: with 3 values each the same week is Good again, without the rule.
  const three=day([...series('hrv',[50,50,50]),...series('resting_hr',[58,58,58]),row(D,'sleep_hours',7.5)]);
  assert.deepEqual([three.body_status.level,three.body_status.status],['good','available']);assert.ok(!three.body_status.peakfade_rules.includes(PENDING_RULE));assert.equal(three.body_status.building,undefined);
});
test('Watch and Strain from the remaining signals stay, with their reasons; Pending only replaces Good (one switch)',()=>{
  assert.deepEqual(PENDING_REPLACES,['go'],'Coach\'s precedence: one constant decides it');
  const watch=day([...series('hrv',[50]),...series('resting_hr',[58,58,58,58,58,58,64]),row(D,'sleep_hours',7.5)]);
  assert.deepEqual([watch.body_status.level,watch.body_status.status,watch.body_status.reason],['watch','available',null]);assert.ok(!watch.body_status.peakfade_rules.includes(PENDING_RULE));
  // Body status 7 (158a, 159a): the reason names the signal and its direction.
  assert.deepEqual(bodyStatusText(watch),{status:'amber',word:'Watch',line:'Resting HR high.',overview:'Resting HR high.',limited:''});
  const strain=day([...series('resting_hr',[58,58]),...series('hrv',[50,50,50,50,50,50,37]),row(D,'sleep_hours',4.5)]);
  assert.deepEqual([strain.body_status.level,strain.body_status.status],['strain','available']);assert.equal(bodyStatusText(strain).line,'Sleep under 5 h, HRV low.');
  assert.ok(strain.body_status.peakfade_rules.includes(MIN_RULE)&&!strain.body_status.peakfade_rules.includes(PENDING_RULE),'the minimum is still labelled');
});
test('no Pending when a signal is simply not recorded, or its value is outside the valid range',()=>{
  const base=[...week7('resting_hr',58),row(D,'sleep_hours',7.5)];
  for(const [name,rows] of [['no HRV at all',base],['earlier HRV values but none on D',[...series('hrv',[50,50,null]),...base]],['HRV outside 10 to 250 ms on D',[row(D,'hrv',270),...base]]]){
    const s=day(rows);assert.deepEqual([s.body_status.level,s.body_status.status],['good','available'],name);assert.ok(!s.body_status.peakfade_rules.includes(PENDING_RULE),name);
    assert.notEqual(s.hrv.reason,MIN_REASON,name);
  }
});
test('no signals with nothing building still means no result, never Pending; a building-only day is Pending (153b)',()=>{
  for(const rows of [[],[row(D,'hrv',270)],[row(shift(D,-1),'hrv',50)]]){
    const s=day(rows);
    assert.deepEqual([s.body_status.level,s.body_status.status,s.body_status.reason],[null,'unavailable',NO_SIGNALS_REASON]);
    assert.ok(s.body_status.peakfade_rules.includes(NO_SIGNALS_RULE)&&!s.body_status.peakfade_rules.includes(PENDING_RULE));assert.equal(s.readiness_decision.recommendation,null);
  }
  // Body status 6 (153b): the two building-only days this test pinned as no result in round 5.
  for(const [rows,building] of [[series('hrv',[50,50]),[['hrv',2,3]]],[[...series('hrv',[50]),...series('resting_hr',[58])],[['hrv',1,3],['resting_hr',1,3]]]]){
    const s=day(rows);
    assert.deepEqual(pendingOf(s),[null,'pending',PENDING_REASON,building]);assert.ok(s.body_status.peakfade_rules.includes(NO_SIGNALS_RULE)&&s.body_status.peakfade_rules.includes(PENDING_RULE));
    assert.equal(s.readiness_decision.recommendation,null);assert.equal(s.readiness_decision.reason,NO_SIGNALS_REASON);
  }
  // Overview still shows no line for no result.
  const {data,now}=overviewBodyStatusFixture('none');assert.equal(overviewBodyStatusView(data,{now}).html,'');
});
// Intervals.icu 2 (Daniel, 22 Nov 2026) replaces "the first day of a new source after a switch is Pending
// until the new source has 3 values": each day's own value counts, so a switch does not pause Body status.
test('a switch of source does not pause Body status: the normal continues with each day\'s own value',()=>{
  const a={source:'key:a',label:'Device A'},b={source:'key:b',label:'Device B'};
  const rows=[...series('hrv',[50,50,50,50,50,null,null],a),...series('resting_hr',[58,58,58,58,58,null,null],a),...series('hrv',[null,null,null,null,null,52,51],b),...series('resting_hr',[null,null,null,null,null,57,58],b),
    ...[-6,-5,-4,-3,-2,-1,0].map(n=>row(shift(D,n),'sleep_hours',7.5,b))];
  const ctx=context(rows);
  assert.deepEqual([ctx.day(shift(D,-2)).body_status.level,ctx.day(shift(D,-2)).hrv.source_id],['good','key:a'],'the old source on its last day');
  for(const [date,values] of [[shift(D,-1),6],[D,7]]){
    const s=ctx.day(date);
    assert.deepEqual([s.body_status.level,s.body_status.status,s.body_status.building,s.hrv.source_id,s.hrv.baseline_values,s.resting_hr.baseline_values],['good','available',undefined,'key:b',values,values],date);
  }
  assert.equal(ctx.day(D).hrv.baseline_7d,50.4,'(5 x 50 + 52 + 51) / 7, from both sources');
  // A source with only occasional values stays Pending on its days and does not affect days without a value.
  const sparse=context([...series('hrv',[50,null,null,null,null,null,52]),...week7('resting_hr',58),row(D,'sleep_hours',7.5),row(shift(D,-1),'sleep_hours',7.5)]);
  assert.deepEqual(pendingOf(sparse.day(D)).slice(0,2),[null,'pending']);assert.equal(sparse.day(shift(D,-1)).body_status.level,'good','no HRV that day: not Pending');
});
test('metadata: the rule, the full and compact readiness metadata and the MCP instructions state Pending plainly',()=>{
  assert.match(SIGNAL_METADATA.rules[PENDING_RULE],/^Peakfade rule: while HRV or resting HR has a value on D but fewer than 3 valid values in D-6\.\.D, a Body status that would be Good, or no result because every signal is unavailable, is Pending/);
  assert.match(READINESS_METADATA.body_status.pending,/level null, status pending, reason baseline_building/);assert.match(READINESS_METADATA.body_status.pending,/readiness_decision is unchanged/);
  assert.match(READINESS_METADATA_COMPACT.body_status,/status pending, reason baseline_building instead of good/);assert.match(READINESS_METADATA_COMPACT.omitted,/peakfade_pending_baseline as status pending/);
  assert.match(MCP_READINESS_INSTRUCTIONS,/a result that would be good, or no result, is level null, status pending\./);assert.match(MCP_READINESS_INSTRUCTIONS,/peakfade_pending_baseline and peakfade_no_signals are Peakfade rules/);
  assert.ok(MCP_READINESS_INSTRUCTIONS.length<1200&&!MCP_READINESS_INSTRUCTIONS.includes(String.fromCharCode(0x2014)));
  for(const text of [SIGNAL_METADATA.rules[PENDING_RULE],READINESS_METADATA.body_status.pending,READINESS_METADATA_COMPACT.body_status])assert.ok(!text.includes(String.fromCharCode(0x2014)));
  // SIGNAL_HELP is unchanged: the Pending line explains itself.
  assert.match(SIGNAL_HELP,/^Body status combines sleep, HRV and resting heart rate as Section 11 does: Good, Watch or Strain\./);assert.doesNotMatch(SIGNAL_HELP,/Pending/);
});
async function seeded(t){const f=await mcpFixture(t);seedSignals(f.db);const link=f.link();return {f,link,owner:await f.key('owner'),coach:await f.key('coach',{people:['coach:'+link]}),c:await f.connect({bits:['can_read']})};}
test('REST and MCP: the first seeded days are Pending with their building counts; the next day is not',async t=>{
  const {f,link,owner,coach,c}=await seeded(t);
  const period=(await f.call('/v1/subjects/self/period?from=2026-10-08&to=2026-10-10',owner.key)).body.data,days=Object.fromEntries(period.days.map(d=>[d.day,d.signals]));
  assert.deepEqual(days['2026-10-08'].body_status,{name:BODY_STATUS_NAME,level:null,status:'pending',reason:PENDING_REASON,building:[{metric:'hrv',baseline_values:1,needed:3},{metric:'resting_hr',baseline_values:1,needed:3}],peakfade_rules:[MIN_RULE,PENDING_RULE]});
  assert.deepEqual(days['2026-10-09'].body_status.building.map(b=>b.baseline_values),[2,2]);
  for(const date of ['2026-10-08','2026-10-09'])assert.equal(days[date].readiness_decision.recommendation,'go',date);
  assert.equal(days['2026-10-10'].body_status.status,'available');assert.equal(days['2026-10-10'].body_status.building,undefined);
  assert.equal(period.signal_metadata.rules[PENDING_RULE],SIGNAL_METADATA.rules[PENDING_RULE]);assert.equal(period.signal_metadata.readiness.body_status.pending,READINESS_METADATA.body_status.pending);
  const coachRead=(await f.call('/v1/subjects/'+encodeURIComponent('coach:'+link)+'/period?from=2026-10-08&to=2026-10-10',coach.key)).body.data;
  assert.deepEqual(coachRead.days.map(d=>d.signals.body_status),period.days.map(d=>d.signals.body_status),'coach context: the same Body status');
  const r=await f.tool(c.access_token,'get_period_insight',{from:'2026-10-08',to:'2026-10-10'},{modern:true}),data=r.body.result.structuredContent.data;
  const compact=Object.fromEntries(data.days.map(d=>[d.day,d.signals]));
  assert.deepEqual(compact['2026-10-08'].body_status,{level:null,status:'pending',reason:PENDING_REASON,building:[{metric:'hrv',baseline_values:1},{metric:'resting_hr',baseline_values:1}]});
  assert.equal(compact['2026-10-08'].readiness_decision.recommendation,'go','the decision stays as computed');
  assert.deepEqual(compact['2026-10-10'].body_status.status,undefined);assert.deepEqual(data.signal_metadata.readiness,READINESS_METADATA_COMPACT);
  assert.deepEqual(compactSignals(signalContext(signalsFixture('pending'),{now:SIGNALS_NOW}).day(PENDING_DAY),{}).body_status,{level:null,status:'pending',reason:PENDING_REASON,building:[{metric:'hrv',baseline_values:1},{metric:'resting_hr',baseline_values:2}]});
});

// App: Overview, grid cells, key, day pop-up and coach view.
const line=html=>html.match(/<button type="button" class="body-status-line"[\s\S]*?<\/button>/)?.[0]??null;
const REASON='Needs 3 days: HRV 1, resting HR 2.';
const week={now:SIGNALS_NOW,period:'week',anchor:''};
const grid=html=>html.slice(html.indexOf('<section class="recap-measurements"'),html.indexOf('<p class="fine signal-help">'));
const bodyCell=(html,date)=>grid(html).match(new RegExp(`<button type="button" class="measurement-day[^"]*" data-recap-day="${date}" data-recap-cell="measurement-body_status-${date}"[^>]*>[\\s\\S]*?</button>`))[0];
const coach=(data,role)=>({...data,view_context:{id:'coach:00000000-0000-4000-8000-000000000019',shared_name:'Alex',coach_rename:null,picker_code:'S1G9',role,link_version:1,subject_revision:1,checked_at:SIGNALS_NOW}});
test('Overview shows the Pending line, the same as the pop-up\'s first row, and opens today\'s pop-up',()=>{
  const {data,now}=overviewBodyStatusFixture('pending'),html=renderHome(data,{now}),button=line(html);
  assert.equal(button,`<button type="button" class="body-status-line" data-recap-day="${PENDING_DAY}" data-recap-cell="overview-body-status" data-overview-body-status aria-haspopup="dialog" aria-label="Body status today: Pending. ${REASON} View day details."><span class="body-status-line-label">Body status</span> <span class="signal-badge signal-pending"><span aria-hidden="true">… </span>Pending</span> <span class="body-status-line-reason">${REASON}</span></button>`);
  const popup=recapDay(data,PENDING_DAY,{now,period:'week',anchor:PENDING_DAY});
  assert.ok(popup.includes(`<dt>Body status</dt><dd><span class="signal-badge signal-pending"><span aria-hidden="true">… </span>Pending</span> ${REASON}</dd>`),'the pop-up\'s first row, without the limited-data note');
  assert.doesNotMatch(popup,/Limited data/);
  // The per-signal rows keep their "not enough earlier values" texts; Intervals.icu 2: no source is named.
  assert.match(popup,/HRV: not enough earlier values to compare yet \(1 of 3, Peakfade&#39;s rule\)\./);assert.match(popup,/Resting heart rate: not enough earlier values to compare yet \(2 of 3, Peakfade&#39;s rule\)\./);
  // 116c unchanged: Pending from Garmin values gives Overview its one Garmin line.
  const garmin=structuredClone(data);garmin.garmin_enabled=true;for(const r of garmin.daily_metric_values)Object.assign(r,{source_id:'garmin',source_kind:'provider',source_label:'Garmin'});garmin.metric_sources=[{id:'garmin',kind:'provider',label:'Garmin',hrv_type:'RMSSD',created_at:SIGNALS_NOW-60*86400000}];
  assert.ok(overviewBodyStatusView(garmin,{now}).garmin);assert.equal((renderHome(garmin,{now}).match(/class="source-attribution"/g)??[]).length,1);
  assert.equal(overviewBodyStatusView(data,{now}).garmin,false,'the key is identified independently of its display label');
  assert.match(renderHome(data,{now}),/Includes data from Garmin/);
});
test('grid cells (narrow and wide markup), the key and the day pop-up show Pending with its own symbol and spoken reason',()=>{
  const data=signalsFixture('pending');
  for(const [name,html] of [['recap week',renderRecap(data,week)],['wellness week',renderWellness(data,{...week,periodNow:SIGNALS_NOW})],['recap month',renderRecap(data,{...week,period:'month'})]]){
    const cell=bodyCell(html,PENDING_DAY);
    assert.equal(cell,`<button type="button" class="measurement-day signal-pending" data-recap-day="${PENDING_DAY}" data-recap-cell="measurement-body_status-${PENDING_DAY}" aria-haspopup="dialog" aria-label="17 Nov: Body status, Pending. ${REASON} View day details."><span class="measurement-date" aria-hidden="true">17<span class="signal-mark"> …</span></span><span class="body-status-word" aria-hidden="true">Pending</span></button>`,name);
    assert.match(bodyCell(html,'2026-11-16'),/aria-label="16 Nov: Body status, Pending\. Needs 3 days: resting HR 1\. View day details\."/,name);
    assert.match(bodyCell(html,'2026-11-18'),/aria-label="18 Nov: Body status, Pending\. Needs 3 days: HRV 2\. View day details\."/,name);
    assert.match(bodyCell(html,'2026-11-19'),/class="measurement-day signal-green"[^>]*aria-label="19 Nov: Body status, Good\. View day details\."/,name+': no reason in other cells');
    assert.ok(html.includes('<span><span class="signal-chip signal-pending" aria-hidden="true">…</span>Pending</span>'),name+': key entry');
  }
  assert.notEqual(BODY_STATUS_MARKS.pending,BODY_STATUS_MARKS.unavailable);assert.equal(BODY_STATUS_WORDS.pending,'Pending');
  // Neutral colour from the theme tokens, distinct from the dotted no-status style.
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8'),block=css.slice(css.indexOf('/* Wellness signals:'),css.indexOf('/* End wellness signals */'));
  assert.match(block,/\n\.measurement-day\.signal-pending\{border-color:var\(--muted\);background:color-mix\(in srgb,var\(--muted\) 10%,var\(--paper\)\)\}\n/);
  assert.match(block,/\n\.signal-chip\.signal-pending,\.signal-badge\.signal-pending\{border-color:var\(--muted\);background:color-mix\(in srgb,var\(--muted\) 10%,var\(--paper\)\)\}\n/);
  assert.doesNotMatch(block.match(/\.measurement-day\.signal-pending\{[^}]*\}/)[0],/dotted|dashed/);
});
test('no mid-word break at 360, 364 and 390 px: the symbol alone in phone grids, a nowrap word elsewhere, a short reason on Overview',()=>{
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8'),block=css.slice(css.indexOf('/* Wellness signals:'),css.indexOf('/* End wellness signals */'));
  const shown=[...block.matchAll(/@container recap \(min-width:(\d+)px\)(?: and \(max-width:(\d+)px\))?\{\.body-status-word\{display:inline\}\}/g)].map(m=>[Number(m[1]),m[2]?Number(m[2]):Infinity]);
  const cell=width=>((width>=720?(width-24)/2:width)-6*2)/7;
  for(const viewport of [360,364,390])assert.ok(!shown.some(([from,to])=>viewport-40>=from&&viewport-40<=to),viewport+': symbol alone');
  // Where the word shows, the narrowest cell is 60.9 px: 56.9 px inside its 1 px border and 1 px padding.
  const narrowest=Math.min(...shown.map(([from])=>cell(from)));assert.ok(narrowest-4>=56.8,narrowest.toFixed(1));
  assert.match(block,/\n\.measurement-day \.body-status-word\{white-space:nowrap\}\n/,'the word never breaks inside a cell');
  assert.match(block,/\.signal-chip,\.signal-badge\{[^}]*white-space:nowrap/,'the Overview and pop-up badge never wraps');
  const {data,now}=overviewBodyStatusFixture('pending'),reason=line(renderHome(data,{now})).match(/body-status-line-reason">([^<]+)</)[1];
  assert.equal(reason,REASON);assert.ok(Math.max(...reason.split(/\s+/).map(w=>w.length))<=9,'short words only, as round 3 requires');
});
test('coach view: the same Pending line, cells and pop-up as the owner, for both roles',()=>{
  const owner=signalsFixture('pending'),now=Date.parse('2026-11-17T20:00:00Z');
  const ownerLine=line(renderHome(owner,{now})),ownerGrid=grid(renderRecap(owner,week)),ownerDay=recapDay(owner,PENDING_DAY,week);
  assert.match(ownerLine,/Pending<\/span> <span class="body-status-line-reason">Needs 3 days/);assert.match(ownerGrid,/class="measurement-day signal-pending"/);assert.match(ownerDay,/<dd><span class="signal-badge signal-pending">/);
  for(const role of ['watch','planning']){
    const data=coach(owner,role);
    assert.equal(line(followedShell(shell(renderHome(data,{now}),'home'),data.view_context,[])),ownerLine,role);
    assert.equal(grid(renderRecap(data,week)),ownerGrid,role);assert.equal(recapDay(data,PENDING_DAY,week),ownerDay,role);
    assert.ok(grid(renderWellness(data,{...week,periodNow:SIGNALS_NOW})).includes('class="measurement-day signal-pending"'),role+' Wellness');
  }
});
test('previews: Pending on Overview (360, 364, 390, 1440), the Recap week grid, Wellness and the day pop-up (390, 1440), light and dark',()=>{
  assert.equal(BODY_STATUS_PENDING_VARIANTS.length,12);
  const overview=OVERVIEW_BODY_STATUS_VARIANTS.filter(v=>v.state==='pending');assert.deepEqual([...new Set(overview.map(v=>v.width))],[360,364,390,1440]);assert.equal(overview.length,8);
  for(const {name,width,theme,page} of [...BODY_STATUS_PENDING_VARIANTS,...overview]){
    const html=readFileSync(new URL(`../../preview/${name}.html`,import.meta.url),'utf8');
    assert.ok(html.includes(`--preview-width:${width}px`)&&html.includes(`data-theme="${theme}"`),name);assert.doesNotMatch(html,/<script\b|undefined|NaN/,name);
    assert.match(html,/\.signal-badge\.signal-pending|\.measurement-day\.signal-pending/,name+': its CSS');
    if(!page)assert.ok(html.includes(`<span class="body-status-line-reason">${REASON}</span>`),name);
    else{assert.match(html,/class="measurement-day signal-pending"/,name);assert.equal(/id="wellness-signals"/.test(html),page==='wellness',name);}
    if(page==='day')assert.ok(html.includes(`Pending</span> ${REASON}</dd>`),name);
  }
});
