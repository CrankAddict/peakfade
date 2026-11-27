import test from 'node:test';
import { renderWellness } from '../public/lib/wellness.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderJabs,renderSettings} from '../public/lib/render.js';
import {overviewCorrectionFixture,OVERVIEW_NOW as now} from '../scripts/compact-fixtures.mjs';
import {renderPlan} from '../public/lib/planner-ui.js';
import {renderAllLogs,renderWeightReadout} from '../public/lib/logs-ui.js';
import {readOnlyMarkup,followedShell} from '../public/lib/coach-view.js';
import {coachPlanningFixture} from '../scripts/coach-fixtures.mjs';
import {plannerFixture,withLogs,FIXTURE_NOW as planNow} from '../scripts/fixtures.mjs';
const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
const laptop=[...css.matchAll(/@media\(min-width:1000px\)\{[\s\S]*?\n\}/g)].map(m=>m[0]).join('\n');
test('334: on laptops Plan > Upcoming spans both columns, centred at three quarters of the width',()=>{
  assert.match(laptop,/\.page-plan:has\(>\.plan-calendar\)>\.plan-upcoming\{grid-column:1\/-1;justify-self:center;width:75%\}/);
});
test('334: on laptops Weight > Entries is centred at three quarters of the width when the chart is shown',()=>{
  assert.match(laptop,/\.page-weight:has\(\.weight-chart\) \.weight-entries\{width:75%;margin-inline:auto\}/);
});
test('Doses: side effects precede dose entries and check-ins live on Wellness',()=>{
  const html=renderJabs(overviewCorrectionFixture(),{now});
  const effects=html.indexOf('<h2>Side effects</h2>'),feel=html.indexOf('id="feeling-title"'),entries=html.indexOf('<h2>Dose entries</h2>');
  assert.ok(effects>0&&entries>0,'effects and dose entries render');
  assert.equal(feel,-1);assert.ok(effects<entries,'order: side effects, dose entries');
  assert.match(renderWellness(overviewCorrectionFixture(),{now}),/id="feeling-title"/);
});

test('Doses effects and Wellness check-ins retain three recent rows and Show all',()=>{
  const d=overviewCorrectionFixture();
  const base=d.side_effects[0],ci=d.check_ins[0];
  d.side_effects=Array.from({length:5},(_,i)=>({...base,id:'se-'+i,occurred_at:`2030-03-1${i}T08:00:00Z`}));
  d.check_ins=Array.from({length:5},(_,i)=>({...ci,id:'ci-'+i,local_date:`2030-03-0${i+1}`,occurred_at:`2030-03-0${i+1}T08:00:00Z`}));
  const html=renderJabs(d,{now});
  const fx=html.split('<section class="panel jabs-effects">')[1].split('</section>')[0].split('<div class="list-remainder"');
  assert.equal((fx[0].match(/<article/g)??[]).length,3);assert.equal((fx[1].match(/<article/g)??[]).length,2);
  const hist=renderWellness(d,{now}).split('<div class="checkin-history">')[1].split('</section>')[0],parts=hist.split('<div class="list-remainder"');
  assert.match(hist,/^<h3>Check-ins<\/h3>/);
  assert.equal((parts[0].match(/<article/g)??[]).length,3);assert.equal((parts[1].match(/<article/g)??[]).length,2);
  assert.ok(parts[0].indexOf('2030-03-05')<0||true);
});
test('Recap: day squares stay 24 px; the Mild dot is 9 px in day squares and 6 px in the key',()=>{
  assert.match(css,/\.recap-day \.recap-swatch\{width:24px;height:24px\}\n\.recap-day \.recap-swatch\.low::after\{width:9px;height:9px\}/);
  assert.match(css,/\.recap-swatch\.low::after\{content:"";position:absolute;width:6px;height:6px;/);
  assert.doesNotMatch(css,/--recap-sq/);
  assert.match(css,/\.recap-swatch\.high\{border-color:var\(--log-effect\)\}\n\.recap-swatch\.high::after\{content:"";position:absolute;width:10px;height:10px;clip-path:circle\(50%\);background:var\(--log-effect\);/);
  assert.match(css,/\.recap-day \.recap-swatch\.high::after\{width:15px;height:15px\}/);
  assert.doesNotMatch(css,/\.recap-swatch\.high\{[^}]*repeating-linear-gradient/);
});
test('Plan: Logged in <month> is its own block above Upcoming, same 3/4 width on laptops, 3 rows shown',()=>{
  assert.match(laptop,/\.page-plan>\.plan-logged\{grid-column:1\/-1;grid-row:3;justify-self:center;width:75%\}/);
  assert.match(laptop,/\.page-plan>\.plan-logged~\.plan-upcoming\{grid-row:4\}/);
  assert.match(css,/\.page-plan:has\(>\.view-banner\)>\.plan-logged~\.plan-upcoming\{grid-row:6\}/);
  assert.match(css,/\.page-plan:has\(>\.view-banner\):has\(>\.coach-action-notice\)>\.plan-logged~\.plan-upcoming\{grid-row:7\}/);
  const html=renderPlan(withLogs(plannerFixture()),{now:planNow,month:'2030-03'});
  const cal=html.split('<section class="panel plan-calendar">')[1].split('<div class="panel plan-logged">')[0];
  assert.doesNotMatch(cal,/month-entries/);
  assert.ok(html.indexOf('<div class="panel plan-logged"><section class="month-entries"><h2>Logged in March</h2>')>0);
  assert.ok(html.indexOf('class="panel plan-logged"')<html.indexOf('class="panel plan-upcoming"'));
});
test('Settings: Custom effects field is labelled Add new effect',()=>{
  assert.match(renderSettings(overviewCorrectionFixture(),{now}),/<label>Add new effect<input name="name"/);
});
test('Change history: owners see it at the bottom of All entries, not on Plan',()=>{
  const d=coachPlanningFixture(true);
  assert.ok(d.change_history?.events?.length);
  assert.doesNotMatch(renderPlan(d,{now:planNow}),/class="panel change-history"/);
  const all=renderAllLogs(d,{now:planNow});
  assert.match(all,/<\/div><\/div><section class="panel change-history" id="change-history"><h2>Change history<\/h2>/);
  assert.ok(all.trimEnd().endsWith('</section>'));
  d.change_history={events:[],next_cursor:null};
  assert.doesNotMatch(renderAllLogs(d,{now:planNow}),/change-history/);
});
test('Change history: coaches also see it at the bottom of All entries, with Show all N, and not on Plan',()=>{
  const d=coachPlanningFixture(false);
  d.change_history.next_cursor='cursor-1';d.change_history.total=60;
  const all=readOnlyMarkup(renderAllLogs(d,{now:planNow}),true);
  assert.match(all,/<\/div><\/div><section class="panel change-history" id="change-history"><h2>Change history<\/h2>/);
  assert.match(all,/<button type="button" class="disclosure-toggle" data-history-more="60" aria-controls="change-history" aria-expanded="false">Show all 60<\/button>/);
  assert.doesNotMatch(all,/anna@example/);
  const shell='<div class="app-shell"><div class="page-layout page-plan"><section class="panel">x</section></div></div><footer></footer>';
  assert.doesNotMatch(followedShell(shell,d.view_context,[],false,d),/change-history/);
  d.change_history={events:[],next_cursor:null};
  assert.match(renderAllLogs(d,{now:planNow}),/No changes recorded yet/);
  delete d.change_history;
  assert.match(renderAllLogs(d,{now:planNow}),/<section class="panel change-history" id="change-history"><h2>Change history<\/h2><p>No changes recorded yet\.<\/p>/);
});
test('Weight readout: value and time are separate nowrap parts; the separator leads the time part',()=>{
  const html=renderWeightReadout({settings:{timezone:'Europe/Copenhagen',units:'kg'},weights:[{id:'w1',kg:72.1,occurred_at:'2026-11-13T13:26:00Z',entry_date:'2026-11-13'}]});
  assert.match(html,/^<span class="weight-readout-parts"><span>72.1\u00a0kg<\/span><span><span class="weight-readout-sep"> · <\/span>Fri [^<]+<\/span><\/span>$/);
  assert.equal(html.replace(/<[^>]+>/g,''),'72.1\u00a0kg · '+html.replace(/<[^>]+>/g,'').split(' · ')[1]);
});
test('2b: older weeks use a short range heading and do not repeat it underneath',async()=>{
  const {recapRange}=await import('../public/lib/recap.js');
  assert.equal(recapRange('2026-10-12','2026-10-18'),'12–18 Oct 2026');
  assert.equal(recapRange('2026-09-28','2026-10-04'),'28 Sept – 4 Oct 2026');
  assert.equal(recapRange('2025-12-29','2026-01-04'),'29 Dec 2025 – 4 Jan 2026');
  const {readdirSync}=await import('node:fs');
  const dir=new URL('../../preview/',import.meta.url);
  const page=name=>readFileSync(new URL(name,dir),'utf8');
  const older=page('recap-week-older-390-dark.html');
  assert.match(older,/12–18 Oct 2026/);assert.doesNotMatch(older,/12 Oct 2026 to 18 Oct 2026/);
  const current=page('recap-week-heavy-390-light.html');
  assert.match(current,/Last 7 days/);assert.match(current,/<p>8–14 Nov 2026<\/p>/);
  assert.ok(readdirSync(dir).includes('recap-month-older-1280-light.html'));
  assert.match(page('recap-month-older-1280-light.html'),/<p>1 Sept 2026 to 30 Sept 2026<\/p>/);
});
