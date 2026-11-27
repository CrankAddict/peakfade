import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bodyStatusText,overviewBodyStatusView,runText,SIGNAL_WORDS,HRV_SIGNAL_WORDS,RESTING_HR_SIGNAL_WORDS,SLEEP_SIGNAL_WORDS,SIGNAL_HELP } from '../public/lib/metric-ui.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: Recap's day cells open the shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now});
import { renderWellness } from '../public/lib/wellness.js';
import { renderHome } from '../public/lib/render.js';
import { signalsFixture,SIGNALS_NOW,overviewBodyStatusFixture,OVERVIEW_BODY_STATUS_VARIANTS } from '../scripts/signals-fixtures.mjs';

// Body status 7 (157a-161a): the Overview reason on its own line; short direction wording.
// Synthetic Section 11 shapes: bodyStatusText reads only priority, the signal statuses, the alerts and the summary.
const mk=({priority,level,statuses={},alerts=[],unavailable=3,pending=null})=>({
  body_status:pending?{level:null,status:'pending',building:pending}:{level,status:level?'available':'unavailable'},
  readiness_decision:{priority,signals:{sleep:{status:statuses.sleep??'unavailable'},hrv:{status:statuses.hrv??'unavailable'},rhr:{status:statuses.rhr??'unavailable'},ri:{status:statuses.ri??'unavailable'}},signal_summary:{unavailable}},alerts});
const run=(metric,severity,days)=>({metric,severity,persistence_days:days});
const OLD=/well off|a bit off|within range|resting heart rate|\bRHR\b/;

test('P2: red then amber phrases, joined with commas; the badge carries the strength',()=>{
  const p2=statuses=>bodyStatusText(mk({priority:2,level:'strain',statuses:{ri:'green',...statuses}})).line;
  assert.equal(p2({hrv:'red',rhr:'red',sleep:'amber'}),'HRV low, resting HR high, sleep under 7 h.');
  assert.equal(p2({sleep:'red',hrv:'amber',rhr:'green'}),'Sleep under 5 h, HRV low.');
  assert.equal(p2({rhr:'red',hrv:'green',sleep:'green'}),'Resting HR high.');
  assert.equal(p2({hrv:'amber',rhr:'amber',sleep:'green'}),'HRV low, resting HR high.','amber and red share the phrase');
});
test('P0 and P1: one sentence per item in the existing order; persistence and the Recovery Index in plain words',()=>{
  const t=args=>bodyStatusText(mk({level:'strain',...args}));
  assert.equal(t({priority:0,statuses:{ri:'red'}}).line,'HRV and resting HR together off normal.');
  assert.equal(t({priority:0,statuses:{ri:'red'},alerts:[run('hrv','alarm',3),run('rhr','alarm',3)]}).line,'HRV and resting HR together off normal. HRV low, 3 days in a row. Resting HR high, 3 days in a row.');
  assert.equal(t({priority:0,statuses:{ri:'green'},alerts:[run('rhr','alarm',3)]}).line,'Resting HR high, 3 days in a row.');
  assert.equal(t({priority:1,statuses:{ri:'amber'},alerts:[run('recovery_index','warning',3),run('rhr','warning',2)]}).line,'HRV and resting HR together off normal, 3 days in a row. Resting HR high, 2 days in a row.');
  assert.equal(t({priority:1,statuses:{ri:'amber'},alerts:[run('recovery_index','warning',3)]}).line,'HRV and resting HR together off normal, 3 days in a row.');
  // Runs below 2 days are not named, as before.
  assert.equal(t({priority:1,statuses:{ri:'amber'},alerts:[run('recovery_index','warning',1),run('hrv','warning',1)]}).line,'HRV and resting HR together off normal.');
});
test('160a: with several P0 or P1 items Overview shows only the first; the pop-up keeps the full text',()=>{
  const several=bodyStatusText(mk({priority:1,level:'strain',statuses:{ri:'amber'},alerts:[run('recovery_index','warning',3),run('rhr','warning',2)]}));
  assert.equal(several.overview,'HRV and resting HR together off normal, 3 days in a row.');assert.notEqual(several.line,several.overview);
  const single=bodyStatusText(mk({priority:2,level:'strain',statuses:{hrv:'red',rhr:'red',sleep:'amber',ri:'green'}}));assert.equal(single.overview,single.line,'one item: the same text');
  // On real data: the run fixture's 17 Nov is P1 with three items.
  const {data,now}=overviewBodyStatusFixture('first-item'),html=renderHome(data,{now});
  assert.ok(html.includes('aria-label="Body status today: Strain. HRV and resting HR together off normal, 2 days in a row. View day details."'));
  assert.ok(html.includes('<span class="body-status-line-reason">HRV and resting HR together off normal, 2 days in a row.</span>'));
  const popup=recapDay(data,'2026-11-17',{now,period:'week',anchor:'2026-11-17'});
  assert.ok(popup.includes('Strain</span> HRV and resting HR together off normal, 2 days in a row. HRV low, 2 days in a row. Resting HR high, 2 days in a row.</dd>'));
});
test('P3, Pending, no status and the limited-data note',()=>{
  const p3=statuses=>bodyStatusText(mk({priority:3,level:'good',statuses}));
  assert.equal(p3({sleep:'green',hrv:'green',rhr:'green'}).line,'Sleep, HRV and resting HR in range.');
  assert.equal(p3({sleep:'green',hrv:'green'}).line,'Sleep and HRV in range.');assert.equal(p3({sleep:'green'}).line,'Sleep in range.');
  assert.equal(p3({sleep:'amber',hrv:'green',rhr:'green'}).line,'Sleep under 7 h. HRV and resting HR in range.');
  assert.equal(p3({sleep:'green',hrv:'amber',rhr:'green'}).line,'HRV low. Sleep and resting HR in range.');
  assert.equal(p3({sleep:'amber'}).line,'Sleep under 7 h.');
  assert.equal(bodyStatusText(mk({pending:[{metric:'hrv',baseline_values:1},{metric:'resting_hr',baseline_values:2}]})).line,'Needs 3 days: HRV 1, resting HR 2.');
  assert.equal(bodyStatusText(mk({priority:null,level:null})).line,'No signal for sleep, HRV or resting HR.');
  assert.equal(bodyStatusText(mk({priority:3,level:'good',statuses:{sleep:'green'},unavailable:5})).limited,'Limited data: sleep only.');
  assert.equal(bodyStatusText(mk({priority:3,level:'good',statuses:{sleep:'green',hrv:'green'},unavailable:4})).limited,'Limited data: sleep and HRV only.');
  // No reason the builder can produce uses the old words (every P0-P3 shape, as in REPORT.md).
  const states=['green','amber','red','unavailable'],texts=[];
  for(const sleep of states)for(const hrv of states)for(const rhr of states)for(const priority of [0,1,2,3]){
    const s=bodyStatusText(mk({priority,level:'watch',statuses:{sleep,hrv,rhr,ri:priority===0?'red':'amber'},alerts:[run('recovery_index','warning',2),run('hrv','alarm',3),run('rhr','warning',2)],unavailable:5}));texts.push(s.line,s.overview,s.limited);}
  for(const text of texts)assert.doesNotMatch(text,OLD,text);
});
test('161a: per-signal words per metric, the key and persistence',()=>{
  assert.deepEqual(HRV_SIGNAL_WORDS,{green:'Within your normal',amber:'Low',red:'Very low',unavailable:'No signal'});
  assert.deepEqual(RESTING_HR_SIGNAL_WORDS,{green:'Within your normal',amber:'High',red:'Very high',unavailable:'No signal'});
  assert.deepEqual(SLEEP_SIGNAL_WORDS,{green:'7 h or more',amber:'Under 7 h',red:'Under 5 h',unavailable:'No signal'},'sleep unchanged');
  assert.deepEqual(SIGNAL_WORDS,{green:'Within your normal',amber:'Low / high',red:'Very low / very high',unavailable:'No signal'});
  const html=renderRecap(signalsFixture(),{now:SIGNALS_NOW,period:'week',anchor:''});
  assert.ok(html.includes('<span><span class="signal-chip signal-green" aria-hidden="true">✓</span>Within your normal</span><span><span class="signal-chip signal-amber" aria-hidden="true">↓ ↑</span>Low / high</span><span><span class="signal-chip signal-red" aria-hidden="true">↓↓ ↑↑</span>Very low / very high</span><span><span class="signal-chip signal-unavailable" aria-hidden="true">–</span>No signal</span>'),'the key, same marks');
  assert.match(html,/data-recap-cell="measurement-resting_hr-2026-11-17"[^>]*aria-label="17 Nov: Resting heart rate, 63 bpm\. Wellness signal: (high|very high)\. View day details\."/);
  assert.equal(runText('hrv',{persists_over_2_days:true,persistence_days:3}),'Very low, 3 days in a row.');assert.equal(runText('resting_hr',{persists_over_2_days:true,persistence_days:4}),'Very high, 4 days in a row.');
  assert.equal(runText('ri',{persists_over_2_days:true,persistence_days:3}),'Below 0.70 for 3 days in a row.','Recovery Index text unchanged');
  // No old words on Recap, Wellness, the day pop-up or Overview for the signal fixtures; the help and grid explanation stay.
  for(const kind of ['recap-week','run','sdnn','body','start','pending','coach']){
    const data=signalsFixture(kind),week={now:SIGNALS_NOW,period:'week',anchor:''};
    for(const page of [renderRecap(data,week),renderWellness(data,{...week,periodNow:SIGNALS_NOW}),recapDay(data,'2026-11-18',week),renderHome(data,{now:SIGNALS_NOW})])
      assert.doesNotMatch(page.replaceAll(SIGNAL_HELP.replaceAll("'",'&#39;'),''),/well off|a bit off|within range/i,kind);
  }
  assert.ok(renderRecap(signalsFixture('body'),{now:SIGNALS_NOW,period:'week',anchor:'2026-11-09'}).includes('<p class="fine">Sleep, HRV and resting heart rate together.</p>'),'grid explanation unchanged');
});
test('157a: the reason starts on its own line under "Body status" and the badge, inside the one button; no mid-word break at 360 or 390 px',()=>{
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8'),block=css.slice(css.indexOf('/* Wellness signals:'),css.indexOf('/* End wellness signals */'));
  assert.match(block,/\n\.body-status-line-reason\{display:block;margin-top:2px;text-decoration:underline;text-underline-offset:4px\}\n/);
  assert.match(block,/\.body-status-line\{display:block;width:100%;min-height:44px;[^}]*overflow-wrap:normal;word-break:normal;hyphens:manual\}/,'tap target and word wrapping kept');
  const {data,now}=overviewBodyStatusFixture('pending'),button=overviewBodyStatusView(data,{now}).html;
  assert.match(button,/^<button type="button" class="body-status-line"[^>]*><span class="body-status-line-label">Body status<\/span> <span class="signal-badge signal-pending">[\s\S]*?<\/span> <span class="body-status-line-reason">Needs 3 days: HRV 1, resting HR 2\.<\/span><\/button>$/);
  assert.equal((button.match(/<button/g)??[]).length,1,'one button');
  // Words: the longest in any Overview reason is "together" (8 letters); a 320 px line holds many.
  for(const state of ['good','watch','strain','pending','pending-only','first-item']){const {data,now}=overviewBodyStatusFixture(state),reason=overviewBodyStatusView(data,{now}).html.match(/body-status-line-reason">([^<]+)</)[1];
    assert.ok(Math.max(...reason.split(/\s+/).map(w=>w.length))<=9,state);assert.doesNotMatch(reason,/&shy;|­|​/,state);}
  // Previews at 360 and 390 (and 1440) carry the own-line rule for the longest P2 reason, Pending and the first P1 item.
  for(const {name,state,width} of OVERVIEW_BODY_STATUS_VARIANTS.filter(v=>['strain','pending','first-item'].includes(v.state))){
    const html=readFileSync(new URL(`../../preview/${name}.html`,import.meta.url),'utf8');
    assert.match(html,/\.body-status-line-reason\{display:block;margin-top:2px;/,name);assert.ok(html.includes(`--preview-width:${width}px`),name);
    assert.match(html,{strain:/>HRV low, resting HR high, sleep under 7 h\.<\/span><\/button>/,pending:/>Needs 3 days: HRV 1, resting HR 2\.<\/span><\/button>/,'first-item':/>HRV and resting HR together off normal, 2 days in a row\.<\/span><\/button>/}[state],name);
  }
});
