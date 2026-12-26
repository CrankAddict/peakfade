import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { installCoachHarness } from './coach-client-harness.mjs';
import { formValues, FakeFormData } from './plan-form-fixture.mjs';
import { noteFixture, okay, NOW as SERVER_NOW } from './coach-notes-fixtures.mjs';
import { createApp } from '../server/worker.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as planner from '../public/lib/planner.js';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as chart from '../public/lib/chart.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as sessionUI from '../public/lib/session.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as setupUI from '../public/lib/setup.js';
import { parseDecimal } from '../public/lib/decimal.js';
import { callbackMessage } from '../public/lib/garmin-ui.js';
import { callbackMessage as intervalsCallbackMessage } from '../public/lib/intervals-ui.js';
import { editedInstant, formatTime } from '../public/lib/time.js';
import { DAY, levelAt } from '../public/lib/engine.js';
import { levelText } from '../public/lib/catalog.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { editedPlan } from '../scripts/plan-moves-previews.mjs';
import { PLAN_COMPARE_NOW as NOW, PLAN_COMPARE_PAGES, SPLIT_CHANGE, REPLACE_DATE, INSPECTED_AT, weeklySemaglutideFixture } from '../scripts/plan-compare-previews.mjs';
import { combinationAccount, glemwayPlanAccount, PLAN_NOW, COMBO_PLANS, WEGOVY_BEFORE } from './combination-fixture.mjs';

// plan-compare-1 (Daniel 459a). Made-up data from scripts/plan-compare-previews.mjs, seen on
// Sat 28 Nov 2026 at 14:00 (Europe/Copenhagen, CET): semaglutide 1 mg every 7 days on
// Saturdays at 09:00, every dose logged at 09:10 up to today; the change is 0.5 mg every
// 3.5 days (Fixed weekdays, Wednesday and Saturday).
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const NBSP = ' ', cet = (day, time) => Date.parse(`${day}T${time}:00+01:00`);
const SEMA = weeklySemaglutideFixture().substances.find(s => s.id === 'semaglutide');
// The expected doses, written out by hand (not from the projection).
const SATURDAYS = ['2026-10-03', '2026-10-10', '2026-10-17', '2026-10-24', '2026-10-31', '2026-11-07', '2026-11-14', '2026-11-21', '2026-11-28'];
const LOGGED = SATURDAYS.map(day => ({substance:'semaglutide', dose:1, at:Date.parse(`${day}T09:10:00${day < '2026-10-25' ? '+02:00' : '+01:00'}`)}));
const doses = (days, dose) => days.map(day => ({substance:'semaglutide', dose, at:cet(day, '09:00')}));
const WEEKLY = doses(['2026-12-05', '2026-12-12', '2026-12-19', '2026-12-26'], 1);
const SPLIT = doses(['2026-12-02', '2026-12-05', '2026-12-09', '2026-12-12', '2026-12-16', '2026-12-19', '2026-12-23', '2026-12-26'], .5);
const levelOf = (planned, time) => levelAt([...LOGGED, ...planned], 'semaglutide', time, SEMA);
const shownLevel = (planned, time) => `${levelText(levelOf(planned, time), SEMA)}${NBSP}mg`;
const setup = (change = SPLIT_CHANGE, options = {}) => {
  const data = weeklySemaglutideFixture(), plan = data.plans[0], draft = editedPlan(plan, change);
  return {data, plan, draft, plot:plannerUI.draftPlot(data, draft, {now:NOW, oldId:plan.id, chartWidth:350, ...options})};
};
// The preview markup before 459a, from the unchanged chart.js helpers.
const before = (plot, time = null) => chart.renderKey(plot.substances, plot.settings) + '<div class="chart" data-draft-graph tabindex="0" role="group" aria-label="Point, tap or use the arrow keys to inspect.">' + chart.renderChart({...plot, crosshair:time}) +
  '</div><div class="readout" data-draft-readout aria-live="polite">' + chart.renderReadout(time ?? plot.now + 14 * DAY, plot.jabs, plot.substances, plot.settings, plot.planned) + '</div><p class="fine">Estimate, not a measured blood level.</p>';
const values = readout => [...readout.matchAll(/<strong class="(series-\d)"><span>([^<]*)<\/span><b>([^<]*)<\/b>/g)].map(m => [m[1], m[2], m[3]]);
const paths = svg => [...svg.matchAll(/<path class="([^"]+)" data-(substance|plan-current)="([^"]*)" d="([^"]*)"/g)].map(m => ({kind:m[1], attr:m[2], id:m[3], points:m[4].split(' ').map(s => s.slice(1).split(',').map(Number))}));
const markers = svg => [...svg.matchAll(/<(circle data-jab-marker|rect data-planned-marker)="[^"]*" (?:cx|x)="([^"]*)"[^>]*><title>([^<]*)<\/title>/g)].map(m => [m[1], m[2], m[3]]);
const xAt = (plot, time) => { const b = chart.chartBounds(plot.width); return b.left + (time - plot.start) / (plot.end - plot.start) * (b.right - b.left); };
const timeAt = (plot, x) => { const b = chart.chartBounds(plot.width); return plot.start + (x - b.left) / (b.right - b.left) * (plot.end - plot.start); };
const yOn = (points, x) => { const i = points.findIndex(p => p[0] >= x); if (i <= 0 || points[i][0] === x) return points[Math.max(0, i)][1]; const [x0, y0] = points[i - 1], [x1, y1] = points[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); };
const keyLine = current => `<svg class="key-symbol" viewBox="0 0 28 12" aria-hidden="true"><line x1="1" x2="27" y1="6" y2="6" stroke="var(--series-0)" stroke-width="2.5" class="projection${current ? ' plan-current' : ''}" stroke-dasharray="5 3"/></svg>`;
const readoutOf = html => html.match(/data-draft-readout aria-live="polite">([\s\S]*?)<\/div><p class="fine">/)[1];

test('459a Edit plan with a changed schedule draws the saved plan as a fainter line beside the draft, named Current plan and With this change, each with its own values', () => {
  const {plot} = setup(), html = plannerUI.draftPlotMarkup(plot);
  assert.equal(plot.compare.from, NOW, 'An edit applies from now, the save\'s cutoff');
  // Each line is its own schedule's graphData projection, by time and amount.
  assert.deepEqual(plot.compare.planned.map(j => [j.at, j.dose]), WEEKLY.map(j => [j.at, j.dose]));
  assert.deepEqual(plot.planned.map(j => [j.at, j.dose]), SPLIT.map(j => [j.at, j.dose]));
  const svg = html.match(/<svg xmlns[\s\S]*?<\/svg>/)[0], lines = paths(svg);
  assert.deepEqual(lines.map(l => [l.kind, l.attr, l.id]), [['projection plan-current', 'plan-current', 'semaglutide'], ['history', 'substance', 'semaglutide'], ['projection', 'substance', 'semaglutide']], 'The current plan lies under the draft, which is drawn as before');
  assert.doesNotMatch(svg, /plan-current:/, 'No trace of the twin series is left');
  assert.match(svg, /<path class="projection plan-current" data-plan-current="semaglutide" d="[^"]+" fill="none" stroke="var\(--series-0\)" stroke-width="2\.5" stroke-dasharray="5 3"\/>/, 'The medicine\'s colour and the projection dash, faded by CSS');
  assert.match(read('../public/styles.css'), /\n\.chart \.projection\.plan-current,\.legend \.plan-current\{opacity:\.5\}\n/);
  assert.match(svg, /aria-label="Estimated drug amount in milligrams over time\. Solid history and faded projection\. A fainter line shows the current plan\."/);
  // The geometry: every point of each projection is its own schedule's level, on the chart's one scale.
  const [current, , change] = lines, b = chart.chartBounds(plot.width), scale = (b.bottom - change.points[0][1]) / levelOf([], NOW);
  for (const [line, planned] of [[current, WEEKLY], [change, SPLIT]]) {
    assert.ok(line.points.length > 100);
    for (const [x, y] of line.points) assert.ok(Math.abs(b.bottom - levelOf(planned, timeAt(plot, x)) * scale - y) < .1, `${x}`);
  }
  assert.ok(Math.min(...current.points.map(p => p[1])) >= b.top && Math.min(...current.points.map(p => p[1])) < Math.min(...change.points.map(p => p[1])), 'The scale fits the weekly peaks, which are higher here');
  // The key names both lines in text, after the medicine's own key.
  assert.ok(html.startsWith(chart.renderKey(plot.substances, plot.settings) + `<div class="legend plan-compare"><span class="series-0">${keyLine(true)}Current plan</span><span class="series-0">${keyLine(false)}With this change</span></div><div class="chart"`));
  // The readout at its default time, now + 14 days: both values, the current plan first.
  const t = NOW + 14 * DAY, both = values(readoutOf(html));
  assert.deepEqual(both, [['series-0', 'Semaglutide · Current plan', shownLevel(WEEKLY, t)], ['series-0', 'Semaglutide · With this change', shownLevel(SPLIT, t)]]);
  assert.notEqual(both[0][2], both[1][2]);
  assert.ok(readoutOf(html).startsWith(`<span>${chart.escapeHTML(formatTime(t, plot.settings))}</span><div class="readout-values">`)); assert.equal((readoutOf(html).match(/<span>[^<]*, 14:00<\/span>/g) ?? []).length, 1, 'One time for both values');
});

test('459a an untouched Edit plan draws one line and no comparison key, exactly as before; one changed field compares', () => {
  const {data, plan, plot} = setup({});
  assert.equal(plot.compare, undefined); assert.equal(plannerUI.planComparison(data, editedPlan(plan, {}), {now:NOW, oldId:plan.id}), null);
  for (const time of [null, NOW + 3 * DAY, NOW - 3 * DAY]) assert.equal(plannerUI.draftPlotMarkup(plot, time), before(plot, time), String(time));
  assert.doesNotMatch(plannerUI.draftPlotMarkup(plot, NOW + 3 * DAY), /plan-compare|plan-current|Current plan|With this change|fainter line/);
  // The editor's own first curve (renderPlanEditor with draft) for the saved plan: one line too.
  assert.doesNotMatch(plannerUI.renderPlanEditor(data, {plan, draft:true, now:NOW, chartWidth:350}), /plan-compare|plan-current/);
  // Nearby: a dose change alone, or a time change alone, is a change.
  for (const change of [{dose:.75}, {local_time:'10:00'}]) assert.ok(setup(change).plot.compare, JSON.stringify(change));
});

test('459a Replace from date: the comparison starts at the replace date, where both lines meet; before it there is one line and one value; the waiting line is unchanged', () => {
  const {data, plan, draft, plot} = setup(SPLIT_CHANGE, {fromDate:REPLACE_DATE}), from = cet(REPLACE_DATE, '00:00');
  assert.equal(plot.compare.from, from);
  // Before the replace date both lines hold the saved plan's doses (Sat 5 Dec, 1 mg); from it, each its own.
  const early = list => list.filter(j => j.at < from).map(j => [j.at, j.dose]), late = list => list.filter(j => j.at >= from).map(j => [j.at, j.dose]);
  assert.deepEqual(early(plot.planned), [[cet('2026-12-05', '09:00'), 1]]); assert.deepEqual(early(plot.compare.planned), early(plot.planned));
  assert.deepEqual(late(plot.planned), late(SPLIT)); assert.deepEqual(late(plot.compare.planned), late(WEEKLY));
  const svg = plannerUI.draftChart(plot), [current, , change] = paths(svg), x = xAt(plot, from);
  assert.ok(Math.abs(current.points[0][0] - x) < .006, 'The current-plan line starts at the replace date');
  assert.ok(current.points.every(([px]) => px >= x - .006));
  assert.ok(Math.abs(current.points[0][1] - yOn(change.points, current.points[0][0])) < .02, 'There it meets the draft line');
  assert.ok(change.points[0][0] < x, 'The draft is drawn from now, as before');
  // One value before the replace date (as before), both from it; the hollow current-plan point likewise.
  const between = cet('2026-12-04', '12:00'), after = cet('2026-12-10', '12:00');
  assert.equal(plannerUI.draftReadout(plot, between), chart.renderReadout(between, plot.jabs, plot.substances, plot.settings, plot.planned));
  assert.deepEqual(values(plannerUI.draftReadout(plot, after)), [['series-0', 'Semaglutide · Current plan', shownLevel(WEEKLY, after)], ['series-0', 'Semaglutide · With this change', shownLevel([WEEKLY[0], ...SPLIT.filter(j => j.at >= from)], after)]]);
  assert.doesNotMatch(plannerUI.draftChart(plot, between), /<circle data-plan-current/); assert.equal((plannerUI.draftChart(plot, between).match(/ r="4\.5"/g) ?? []).length, 1);
  assert.match(plannerUI.draftChart(plot, after), /<circle data-plan-current="semaglutide" cx="[^"]+" cy="[^"]+" r="4\.5" stroke="var\(--series-0\)" stroke-width="2" fill="var\(--paper\)"\/>/);
  // 398a item 4 unchanged: no date or a past date waits, in the curve as in the list.
  for (const fromDate of [null, '', '2026-11-27']) assert.equal(plannerUI.renderDraftCurve(data, draft, {now:NOW, oldId:plan.id, fromDate, replace:true}), plannerUI.REPLACE_CURVE_PENDING, String(fromDate));
  // Untouched with a date, or a replace date after the 30-day window: one line.
  assert.equal(setup({}, {fromDate:REPLACE_DATE}).plot.compare, undefined);
  assert.equal(setup(SPLIT_CHANGE, {fromDate:'2027-01-04'}).plot.compare, undefined);
});

test('459a a new plan has no comparison, also beside an active plan of the same medicine (deferred); nor a change to another medicine', () => {
  const data = weeklySemaglutideFixture(), fresh = {...editedPlan(data.plans[0], SPLIT_CHANGE), start_date:'2026-11-30'};
  const plot = plannerUI.draftPlot(data, fresh, {now:NOW, chartWidth:350});
  assert.equal(plot.compare, undefined); assert.equal(plannerUI.planComparison(data, fresh, {now:NOW}), null);
  assert.equal(plannerUI.draftPlotMarkup(plot), before(plot));
  assert.equal(setup({...SPLIT_CHANGE, medication_id:'mounjaro'}).plot.compare, undefined, 'Another medicine: no same-medicine line to compare');
  assert.equal(setup({...SPLIT_CHANGE, medication_id:'ozempic'}).plot.compare.substance, 'semaglutide', 'Another brand of the same medicine still compares');
});

test('459a a change that leaves the medicine without doses in the window still names both lines: the change at 0', () => {
  // Nothing logged yet; the change moves the start after the 30-day window.
  const data = weeklySemaglutideFixture(); data.jabs = []; data.occurrence_overrides = [];
  const plan = data.plans[0], draft = editedPlan(plan, {start_date:'2027-02-06'}), plot = plannerUI.draftPlot(data, draft, {now:NOW, oldId:plan.id, chartWidth:350});
  assert.deepEqual([plot.planned.length, plot.jabs.length, plot.substances.map(s => s.id)], [0, 0, ['semaglutide']]);
  const t = NOW + 14 * DAY;
  assert.deepEqual(values(plannerUI.draftReadout(plot, t)), [['series-0', 'Semaglutide · Current plan', `${levelText(levelAt(WEEKLY, 'semaglutide', t, SEMA), SEMA)}${NBSP}mg`], ['series-0', 'Semaglutide · With this change', `0.00${NBSP}mg`]]);
  assert.deepEqual(paths(plannerUI.draftChart(plot)).map(l => l.kind), ['projection plan-current'], 'Only the current-plan line has doses to draw');
  assert.match(plannerUI.draftKey(plot), /Current plan<\/span><span class="series-0">[\s\S]*With this change<\/span><\/div>$/);
});

test('459a the logged doses are the same under both lines: drawn once, and both projections start from them', () => {
  const {plot} = setup(), svg = plannerUI.draftChart(plot), alone = chart.renderChart({...plot, crosshair:null});
  const sorted = list => list.map(j => [j.at, j.dose, j.id]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(sorted(plot.compare.jabs), sorted(plot.jabs)); assert.deepEqual(sorted(plot.jabs).map(j => [j[0], j[1]]), LOGGED.map(j => [j.at, j.dose]));
  assert.deepEqual(markers(svg), markers(alone), 'The same dose markers, once each: no markers for the current plan');
  assert.deepEqual(markers(svg).map(m => m[0]).filter(m => m.startsWith('circle')).length, 2, 'Sat 21 Nov and Sat 28 Nov are in the window');
  const [current, history, change] = paths(svg);
  assert.equal(paths(svg).filter(l => l.kind.includes('history')).length, 1, 'One history line');
  assert.ok(history.points.every(([x]) => x <= xAt(plot, NOW) + .006));
  assert.deepEqual(current.points[0], change.points[0], 'Both projections start at now from the same logged doses');
  // With the 7-day average on, the average is the draft's only, as before.
  const on = {...plot, settings:{...plot.settings, level_average:'on'}}, averaged = plannerUI.draftChart(on);
  assert.deepEqual(paths(averaged).map(l => [l.kind, l.attr]), [['projection plan-current', 'plan-current'], ['level-average history', 'substance'], ['level-average projection', 'substance'], ['history', 'substance'], ['projection', 'substance']]);
});

test('459a other plans and other medicines draw as before; the compared medicine keeps its own colour, also on its own unit chart', () => {
  // A custom hCG plan in IU beside the semaglutide plan: editing it compares on the IU chart only.
  const data = weeklySemaglutideFixture(), ZONE = 'Europe/Copenhagen';
  const hcg = {id:'sample-hcg', name:'hCG', route:'Injection', halfLife:33, tmax:6, F:1, dose_unit:'IU', custom:true};
  data.substances.push(hcg); data.choices.push({...hcg, substance_id:hcg.id});
  data.plans.push({id:'sample-hcg-plan', active:1, medication_id:hcg.id, substance_id:null, custom_id:hcg.id, brand_id:null, dose_unit:'IU', rule:'interval', interval_days:2, local_time:'11:00', timezone:ZONE, start_date:'2026-11-26',
    end_date:null, max_count:null, dose:250, weekdays:[], dates:[], steps:[], fold:'earlier', valid_from_at:null, valid_until_at:null, replaces_id:null});
  data.jabs.unshift({id:'sample-hcg-dose', occurred_at:'2026-11-26T10:00:00.000Z', timezone:ZONE, substance_id:null, brand_id:null, custom_id:hcg.id, dose:250, dose_unit:'IU', site_id:null, pain:null, notes:'', vial_id:null});
  data.occurrence_overrides.push({plan_id:'sample-hcg-plan', original_date:'2026-11-26', scheduled_at:null, status:'done', logged_jab_id:'sample-hcg-dose'});
  const snapshot = JSON.stringify(data), plan = data.plans[1], draft = editedPlan(plan, {dose:500, dose_unit:'IU'});
  const plot = plannerUI.draftPlot(data, draft, {now:NOW, oldId:plan.id, chartWidth:350});
  assert.equal(JSON.stringify(data), snapshot, 'The preview changes nothing in the data');
  assert.deepEqual(plot.substances.map(s => s.id), ['semaglutide', 'sample-hcg']); assert.equal(plot.compare.substance, 'sample-hcg');
  // The twin's dose instants are added to the shared sample times; here they repeat existing ones, so only repeated points differ.
  const once = svg => svg.replace(/ d="([^"]*)"/g, (m, d) => ` d="${d.split(' ').filter((s, i, all) => !i || s.slice(1) !== all[i - 1].slice(1)).join(' ')}"`);
  const [mg, iu] = plannerUI.draftChart(plot).split(/(?<=<\/svg>)/), [mgAlone, iuAlone] = chart.renderChart({...plot, crosshair:null}).split(/(?<=<\/svg>)/);
  assert.equal(once(mg), once(mgAlone), 'The semaglutide chart is drawn as before');
  assert.match(iu, /<path class="projection plan-current" data-plan-current="sample-hcg" d="[^"]+" fill="none" stroke="var\(--series-1\)"/);
  assert.deepEqual(markers(iu), markers(iuAlone));
  const t = NOW + 3 * DAY, rows = values(plannerUI.draftReadout(plot, t)), alone = values(chart.renderReadout(t, plot.jabs, plot.substances, plot.settings, plot.planned));
  assert.deepEqual(rows.map(r => r.slice(0, 2)), [['series-0', 'Semaglutide'], ['series-1', 'hCG · Current plan'], ['series-1', 'hCG · With this change']]);
  assert.deepEqual(rows[0], alone[0], 'The other medicine\'s value is unchanged');
  assert.deepEqual(rows[2][2], alone[1][2]); assert.match(rows[1][2], new RegExp(`^\\d+${NBSP}IU$`));
  assert.match(plannerUI.draftKey(plot), /<div class="legend plan-compare"><span class="series-1"><svg class="key-symbol" viewBox="0 0 28 12" aria-hidden="true"><line [^>]*stroke="var\(--series-1\)"[^>]*class="projection plan-current"/);
  // Editing the semaglutide plan instead leaves the hCG line, markers and value as they were.
  const sema = plannerUI.draftPlot(data, editedPlan(data.plans[0], SPLIT_CHANGE), {now:NOW, oldId:data.plans[0].id, chartWidth:350});
  const [, iuOther] = plannerUI.draftChart(sema).split(/(?<=<\/svg>)/), [, iuOtherAlone] = chart.renderChart({...sema, crosshair:null}).split(/(?<=<\/svg>)/);
  assert.equal(once(iuOther), once(iuOtherAlone));
  assert.deepEqual(values(plannerUI.draftReadout(sema, t)).at(-1), values(chart.renderReadout(t, sema.jabs, sema.substances, sema.settings, sema.planned)).at(-1));
});

test('dose-readout-1: the Plan preview names each line\'s dose under its value; the ring marks the draft\'s dose, never the current-plan twin', () => {
  const {plot} = setup(), doseLines = html => [...html.matchAll(/<small class="readout-note readout-dose">([^<]*)<\/small>/g)].map(m => m[1]);
  // Wed 2 Dec: the saved plan's last dose is still the logged Sat 28 Nov; the change has a planned 0.5 mg that morning.
  const wed = cet('2026-12-02', '12:00'), sat = cet('2026-12-05', '12:00');
  assert.deepEqual(values(plannerUI.draftReadout(plot, wed)).map(v => v[1]), ['Semaglutide · Current plan', 'Semaglutide · With this change']);
  assert.deepEqual(doseLines(plannerUI.draftReadout(plot, wed)), [`Dose: 1${NBSP}mg · Sat 28 Nov`, `Planned dose: 0.5${NBSP}mg · Wed 2 Dec`]);
  assert.deepEqual(doseLines(plannerUI.draftReadout(plot, sat)), [`Planned dose: 1${NBSP}mg · Sat 5 Dec`, `Planned dose: 0.5${NBSP}mg · Sat 5 Dec`]);
  assert.equal((plannerUI.draftReadout(plot, sat).match(/<strong class="series-0">/g) ?? []).length, 2, 'Each line keeps its own row');
  // The draft medicine's ring sits on its own planned square; the twin has neither markers nor a ring.
  const svg = plannerUI.draftChart(plot, wed), rings = [...svg.matchAll(/<circle data-dose-ring="([^"]*)" cx="([^"]*)" cy="224" r="7\.5" fill="none" stroke="var\(--series-0\)" stroke-width="2"\/>/g)];
  assert.deepEqual(rings.map(m => m[1]), ['semaglutide']); assert.doesNotMatch(svg, /plan-current:/);
  const square = markers(svg).find(m => m[2] === `Planned: Semaglutide, 0.5 mg, ${formatTime(cet('2026-12-02', '09:00'), plot.settings)}`);
  assert.ok(square && Math.abs(Number(square[1]) + 4 - Number(rings[0][2])) < 1e-9);
  assert.deepEqual(markers(svg), markers(plannerUI.draftChart(plot)), 'Markers and titles as without a crosshair');
  assert.doesNotMatch(plannerUI.draftChart(plot), /data-dose-ring/, 'No ring until inspecting');
  // Before the cutoff (Replace from date) the one line is renderReadout's own, dose line included.
  const replace = setup(SPLIT_CHANGE, {fromDate:REPLACE_DATE}).plot, between = cet('2026-12-04', '12:00');
  assert.equal(plannerUI.draftReadout(replace, between), chart.renderReadout(between, replace.jabs, replace.substances, replace.settings, replace.planned));
  assert.deepEqual(doseLines(plannerUI.draftReadout(replace, between)), [`Dose: 1${NBSP}mg · Sat 28 Nov`]);
});

// The real app.js controller with the server, as test/plan-tidy.test.mjs, plus an
// inspectable graph and readout. A weekly Ozempic plan on Thursdays at 10:00 UTC from
// Thu 28 Feb 2030, 1 mg; three doses logged, and the 21 Mar dose moved to Fri 22 Mar 09:00.
// Seen on Thu 14 Mar 2030 at 12:00; the change is 0.5 mg every 3 days.
const PLAN = {medication_id:'ozempic', rule:'interval', interval_days:7, local_time:'10:00', timezone:'UTC', start_date:'2030-02-28', dose:1, weekdays:[], dates:[], steps:[], fold:'earlier'};
async function editorFixture(t) {
  const f = noteFixture(t), owner = (path, method = 'GET', body) => f.call(path, method, body, {actor:'owner'});
  f.DB.sqlite.exec("INSERT INTO sites(user_id,id,name,position) VALUES('owner','site','Left thigh',0)");
  const id = (await okay(await owner('plans', 'POST', PLAN), 201)).id;
  for (const date of ['2030-02-28', '2030-03-07', '2030-03-14'])
    await okay(await owner(`occurrences/${id}:${date}`, 'POST', {jab:{timezone:'UTC', medication_id:'ozempic', dose:1, site_id:'site', notes:'', occurred_at:`${date}T10:05:00.000Z`}}), 201);
  await okay(await owner(`occurrences/${id}:2030-03-21`, 'PUT', {action:'move', date:'2030-03-22', time:'09:00'}));
  const state = () => ['plans', 'occurrence_overrides', 'jabs', 'plan_steps'].map(name => JSON.stringify(f.DB.sqlite.prepare(`SELECT * FROM ${name} WHERE user_id='owner' ORDER BY 2`).all())).join('\n');
  return {...f, owner, id, state, bootstrap:async () => okay(await owner('bootstrap'))};
}
async function appHarness(f) {
  const worker = createApp({authenticate:async () => ({email:'owner@example.test', verified:true}), now:() => SERVER_NOW});
  const calls = [], nodes = {}, timers = [];
  const el = () => ({contains() { return true; }, querySelector() { return null; }, innerHTML:'', textContent:'', hidden:false, clientWidth:316, listeners:{}, addEventListener(k, v) { this.listeners[k] = v; }});
  for (const key of ['#app', '#dialog-root', '#message', '#plan-preview', '#plan-error', '#plan-next-doses']) nodes[key] = el();
  const graph = {...el(), dataset:{}, getBoundingClientRect:() => ({left:0, width:316})}, readout = el();
  nodes['#plan-preview'].querySelector = s => s === '[data-draft-graph]' ? graph : s === '[data-draft-readout]' ? readout : null;
  const document = {querySelector:s => nodes[s] ?? null, querySelectorAll:() => [], addEventListener() {}}, location = {hash:'#plan'};
  const forwarded = url => url === '/api/bootstrap' || /^\/api\/(?:plans|occurrences|add-jab)(?:[/?]|$)/.test(url);
  const context = createContext({...render, ...dueUI, ...chart, plannerUI, planner, logsUI, logsController, jabController, sessionUI, entryTime, setupUI, editedInstant, parseDecimal, DAY, document, location, BRAND:{name:'Peakfade'}, callbackMessage, intervalsCallbackMessage,
    window:{PeakfadeTheme:{apply() {}}, addEventListener() {}}, Date:class extends Date { static now() { return SERVER_NOW; } },
    setInterval() {}, setTimeout(fn) { return timers.push(fn); }, clearTimeout(id) { if (id) timers[id - 1] = null; },
    confirm:() => { throw Error('No native confirm'); }, FormData:FakeFormData,
    fetch:async (url, options = {}) => {
      calls.push([url, options.method ?? 'GET', options.body ? JSON.parse(options.body) : null]);
      return forwarded(url) ? worker.fetch(new Request('https://peakfade.test' + url, {method:options.method ?? 'GET', headers:options.headers, body:options.body}), {DB:f.DB}) : Response.json({saved:true});
    }});
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm, ''), context);
  for (let i = 0; i < 500 && !nodes['#app'].innerHTML.includes('<h1>Plan</h1>'); i++) await new Promise(resolve => setImmediate(resolve));
  assert.match(nodes['#app'].innerHTML, /<h1>Plan<\/h1>/);
  const page = nodes['#app'].listeners;
  const click = (dataset, target) => page.click({target:{closest:() => ({dataset, hasAttribute:() => false, closest:() => target})}});
  const flush = from => { for (let i = from; i < timers.length; i++) { const fn = timers[i]; timers[i] = null; fn?.(); } };
  return {nodes, page, click, flush, timers, graph, readout, writes:() => calls.filter(c => c[1] !== 'GET')};
}
async function editorFor(h, f, action) {
  await h.click({[action]:f.id});
  const values = formValues(h.nodes['#app'].innerHTML), input = (name, index) => ({name, focus() {}, setAttribute() {}, get value() { return values[name]?.[index]; }});
  const button = {disabled:false, hidden:false, textContent:'Save plan', focus() {}, insertAdjacentHTML() {}};
  const form = {id:'plan-form', values, dataset:{}, elements:{medication_id:{value:values.medication_id[0]}}, closest:() => form,
    querySelector:s => s === '[name="start_date"]' ? input('start_date', 0) : s === '[name="dose"]' ? input('dose', 0) : s === '[type="submit"]' ? button : null, querySelectorAll:() => []};
  h.nodes['#plan-form'] = form;
  const type = () => { const mark = h.timers.length; h.page.input({target:{closest:() => form}}); h.flush(mark); };
  return {form, type, curve:() => h.nodes['#plan-preview'].innerHTML};
}

test('459a in the app: Edit plan compares once changed, the saved plan with its move; keyboard and tap inspection repaint both lines and both values', async t => {
  const f = await editorFixture(t), h = await appHarness(f), data = await f.bootstrap();
  const e = await editorFor(h, f, 'planEdit');
  e.type();
  assert.match(e.curve(), /data-draft-graph/); assert.doesNotMatch(e.curve(), /plan-compare|plan-current/, 'Untouched: one line, no comparison key');
  e.form.values.interval_days = ['3']; e.form.values.dose = ['0.5']; e.type();
  const p = plannerUI.readPlanFields(new FakeFormData(e.form), data.settings, data), plot = plannerUI.draftPlot(data, p, {now:SERVER_NOW, oldId:f.id, fromDate:null, chartWidth:316});
  assert.equal(e.curve(), plannerUI.draftPlotMarkup(plot));
  assert.match(e.curve(), /<div class="legend plan-compare">[\s\S]*Current plan[\s\S]*With this change/); assert.match(e.curve(), /data-plan-current="semaglutide"/);
  // The current plan is the revision being edited with its existing move (21 Mar to Fri 22 Mar 09:00).
  assert.deepEqual(plot.compare.planned.map(j => new Date(j.at).toISOString()), ['2030-03-22T09:00:00.000Z', '2030-03-28T10:00:00.000Z', '2030-04-04T10:00:00.000Z', '2030-04-11T10:00:00.000Z']);
  // Keyboard: one step right from the default time; then a tap.
  const step = (plot.end - plot.start) / 100, first = SERVER_NOW + 14 * DAY + step;
  h.graph.onkeydown({key:'ArrowRight', preventDefault() {}});
  assert.equal(h.graph.dataset.time, String(first));
  assert.equal(h.graph.innerHTML, plannerUI.draftChart(plot, first)); assert.equal(h.readout.innerHTML, plannerUI.draftReadout(plot, first));
  assert.match(h.graph.innerHTML, /<path class="projection plan-current"[\s\S]*<circle data-plan-current="semaglutide"/);
  assert.deepEqual(values(h.readout.innerHTML).map(v => v[1]), [`${plot.substances[0].name} · Current plan`, `${plot.substances[0].name} · With this change`]);
  const tap = chart.hitTest(200, 316, plot.start, plot.end, [], []).time;
  h.graph.onpointerdown({type:'pointerdown', pointerType:'touch', buttons:1, clientX:200});
  assert.equal(h.graph.innerHTML, plannerUI.draftChart(plot, tap)); assert.equal(h.readout.innerHTML, plannerUI.draftReadout(plot, tap));
  // Inspecting the logged history: one line, one value, as before.
  const past = plot.start + DAY;
  h.graph.onpointerdown({type:'pointerdown', pointerType:'touch', buttons:1, clientX:chart.chartBounds(316).left + (past - plot.start) / (plot.end - plot.start) * (chart.chartBounds(316).right - chart.chartBounds(316).left)});
  assert.equal(values(h.readout.innerHTML).length, 1); assert.doesNotMatch(h.graph.innerHTML, /<circle data-plan-current/);
  assert.deepEqual(h.writes(), [], 'Preview and inspection send nothing');
});

test('459a no change to what is saved: Edit plan and Replace from date send the same plan as before, and an untouched form still saves nothing', async t => {
  for (const [action, fromDate] of [['planEdit', null], ['planReplace', '2030-03-20']]) {
    const f = await editorFixture(t), h = await appHarness(f), data = await f.bootstrap(), saved = f.state();
    const e = await editorFor(h, f, action);
    if (fromDate) e.form.values.from_date = [fromDate];
    e.type(); await h.page.submit({target:e.form, preventDefault() {}});
    assert.deepEqual(h.writes(), [], action); assert.equal(h.nodes['#message'].textContent, 'No changes to save.', action); assert.equal(f.state(), saved, action);
    const again = await editorFor(h, f, action);
    if (fromDate) again.form.values.from_date = [fromDate];
    again.form.values.interval_days = ['3']; again.form.values.dose = ['0.5']; again.type();
    assert.match(again.curve(), /<div class="legend plan-compare">/, action); assert.deepEqual(h.writes(), [], action);
    const p = plannerUI.readPlanFields(new FakeFormData(again.form), data.settings, data);
    await h.page.submit({target:again.form, preventDefault() {}});
    // The body is the plan the editor reads, as before 459a (Replace folds its earlier rows and sends its date).
    assert.deepEqual(h.writes(), [[`/api/plans/${f.id}`, 'PUT', fromDate ? {plan:plannerUI.replacementDoses(p, fromDate), from_date:fromDate} : {plan:p}]], action);
    const next = f.DB.sqlite.prepare('SELECT interval_days,dose,valid_from_at FROM plans WHERE user_id=? AND replaces_id=?').get('owner', f.id);
    assert.deepEqual({...next}, {interval_days:3, dose:.5, valid_from_at:fromDate ? `${fromDate}T00:00:00.000Z` : new Date(SERVER_NOW).toISOString()}, action);
  }
});

test('459a wording and versions: short labels that name the two lines, no advice; the shell is dose-options-1 and chart.js (inlined in MCP) is unchanged', () => {
  assert.deepEqual([plannerUI.CURRENT_PLAN, plannerUI.WITH_CHANGE], ['Current plan', 'With this change']);
  const {plot} = setup(), html = plannerUI.draftPlotMarkup(plot, NOW + 5 * DAY), text = html.replace(/<[^>]+>/g, ' ');
  for (const words of ['Current plan', 'With this change', 'A fainter line shows the current plan.']) assert.ok(html.includes(words), words);
  // i18n-3-5: the two labels and the note are catalog texts (plan.compare.*).
  assert.doesNotMatch(text + read('../public/lib/i18n/en/plan.js').match(/'plan\.compare\.[^\n]+/g).join('\n'), /better|worse|recommend|suggest|should|advice|optimal|ideal|instead|try /i);
  assert.equal(SHELL_VERSION, 'plan-edit-zone-1'); assert.equal(SHELL_PATHS.length, 92);
  assert.doesNotMatch(read('../public/lib/chart.js'), /plan-current|459a/); assert.doesNotMatch(read('../mcp-ui/resource.json'), /plan-current|Current plan/);
});

test('plan-compare-1 review pages: names, widths, themes, one h1, no form, script or vh units, 14:00 captions and the states asked for', () => {
  const root = new URL('../../previews/', import.meta.url), widths = [390, 390, 360, 1440], themes = ['light', 'dark', 'light', 'light'];
  const pages = PLAN_COMPARE_PAGES.map((name, i) => {
    const html = readFileSync(new URL(name + '.html', root), 'utf8');
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1, name);
    assert.ok(html.includes(`<html lang="en" data-theme="${themes[i]}">`), name);
    assert.ok(html.includes(`--preview-width:${widths[i]}px`), name);
    assert.doesNotMatch(html, /<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i, name);
    assert.ok(html.includes(`Synthetic preview · ${themes[i] === 'dark' ? 'Dark' : 'Light'} theme · ${widths[i]} px · Sat 28 Nov 2026, 14:00 · `), name);
    assert.ok(html.includes('.chart .projection.plan-current,.legend .plan-current{opacity:.5}'), name + ': the faint line style is inlined');
    return html.split('<body>')[1];
  });
  assert.deepEqual(pages.map(p => p.match(/<h1>([^<]+)<\/h1>/)[1]), ['Edit plan', 'Replace plan', 'Edit plan', 'Edit plan']);
  assert.deepEqual(pages.map(p => p.includes('<div class="legend plan-compare">')), [true, true, false, true]);
  assert.deepEqual(pages.map(p => (p.match(/<path class="projection plan-current"/g) ?? []).length), [1, 1, 0, 1]);
  assert.deepEqual(pages.map(p => (p.match(/<path class="projection" data-substance="semaglutide"/g) ?? []).length), [1, 1, 1, 1]);
  // 01, 02 and 04 show the change: Fixed weekdays, Wednesday and Saturday, 0.5 mg; 03 the saved 1 mg every 7 days.
  for (const page of [pages[0], pages[1], pages[3]]) {
    assert.match(page, /<option value="weekdays" selected>Fixed weekdays<\/option>/); assert.match(page, /value="3" checked>Wed/); assert.match(page, /value="6" checked>Sat/); assert.match(page, /name="dose" type="text"[^>]*value="0\.5"/);
  }
  assert.match(pages[2], /<option value="interval" selected>Every N days<\/option>/); assert.match(pages[2], /name="interval_days" type="number" min="1" max="90" value="7"/); assert.match(pages[2], /name="dose" type="text"[^>]*value="1"/);
  // 02: from Mon 7 Dec; the current-plan line starts there (350 px chart).
  assert.match(pages[1], /<input name="from_date" type="date" required value="2026-12-07">/);
  const replace = setup(SPLIT_CHANGE, {fromDate:REPLACE_DATE}).plot, start = pages[1].match(/data-plan-current="semaglutide" d="M([\d.]+),/)[1];
  assert.equal(Number(start), Number(xAt(replace, cet(REPLACE_DATE, '00:00')).toFixed(2)));
  // 04: the readout at Sat 5 Dec 08:00 with both values and the two crosshair points.
  const readout = readoutOf(pages[3]);
  assert.match(readout, /^<span>[^<]*5 Dec 2026, 08:00<\/span>/);
  assert.deepEqual(values(readout), [['series-0', 'Semaglutide · Current plan', shownLevel(WEEKLY, INSPECTED_AT)], ['series-0', 'Semaglutide · With this change', shownLevel(SPLIT, INSPECTED_AT)]]);
  assert.match(pages[3], /<circle data-plan-current="semaglutide" cx="[^"]+" cy="[^"]+" r="4\.5"/);
  assert.equal((pages[3].match(/ r="4\.5"/g) ?? []).length, 2);
  // 01: the readout at its default time, Sat 12 Dec 14:00; 03: one value, no comparison words.
  assert.deepEqual(values(readoutOf(pages[0])).map(v => v[2]), [shownLevel(WEEKLY, NOW + 14 * DAY), shownLevel(SPLIT, NOW + 14 * DAY)]);
  assert.deepEqual(values(readoutOf(pages[2])).map(v => v[1]), ['Semaglutide']); assert.doesNotMatch(pages[2], /Current plan|With this change|plan-current/);
});

// dose-plans-1 (Glemway/CagriSema step 6, PLAN CP7), with the switch on (test/combination-fixture.mjs glemwayPlanAccount): a
// weekly Glemway plan whose doses of 10 Nov to 1 Dec are logged from the plan (linked), 8 Dec moved to Wed 9 Dec 18:00 and
// 15 Dec skipped, seen on Wed 2 Dec 2026 at 13:00 in Copenhagen. The change is 2.4 from now. Compare works per line.
const at = list => list.map(j => [new Date(j.at).toISOString(), j.substance, j.dose]);
const glemwayPlot = async (t, change = {dose:2.4, steps:[]}) => { const a = await glemwayPlanAccount(t); return {...a, plot:plannerUI.draftPlot(a.data, editedPlan(a.plan, change), {now:PLAN_NOW, oldId:a.planId, chartWidth:350})}; };
test('dose-plans-1: editing a Glemway plan compares both its lines, each with its own current-plan line and values, never a sum', async t => {
  const {plot} = await glemwayPlot(t);
  assert.deepEqual(plot.compare.lines.map(line => line.name), ['Semaglutide (CagriSema)', 'Cagrilintide (CagriSema)']); assert.equal(plot.compare.substance, 'semaglutide');
  assert.deepEqual(plot.substances.map(s => s.name), ['Semaglutide (CagriSema)', 'Cagrilintide (CagriSema)']);
  // Both projections: the moved dose at its new time, no skipped dose; each injection feeds each line once.
  const days = ['2026-12-09T17:00:00.000Z', '2026-12-22T08:00:00.000Z', '2026-12-29T08:00:00.000Z'], each = doses => days.flatMap((day, i) => ['semaglutide', 'cagrilintide'].map(id => [day, id, doses[i]]));
  assert.deepEqual(at(plot.compare.planned), each([1.7, 2.4, 2.4])); assert.deepEqual(at(plot.planned), each([2.4, 2.4, 2.4]));
  // The linked doses are the logged doses under both lines: four injections, each feeding both lines.
  const events = list => list.map(j => `${j.event_id}:${j.substance}`).sort();
  assert.deepEqual(events(plot.compare.jabs), events(plot.jabs)); assert.equal(new Set(plot.jabs.map(j => j.event_id)).size, 4); assert.equal(plot.jabs.length, 8);
  // The chart: a fainter current-plan line under each line, in its colour; the note once; markers as without the comparison.
  const svg = plannerUI.draftChart(plot);
  assert.deepEqual(paths(svg).map(l => [l.kind, l.id]), [['projection plan-current', 'semaglutide'], ['projection plan-current', 'cagrilintide'], ['history', 'semaglutide'], ['projection', 'semaglutide'], ['history', 'cagrilintide'], ['projection', 'cagrilintide']]);
  assert.match(svg, /data-plan-current="semaglutide" d="[^"]+" fill="none" stroke="var\(--series-0\)"/); assert.match(svg, /data-plan-current="cagrilintide" d="[^"]+" fill="none" stroke="var\(--series-1\)"/);
  assert.equal((svg.match(/A fainter line shows the current plan\./g) ?? []).length, 1); assert.doesNotMatch(svg, /plan-current:/);
  assert.deepEqual(markers(svg), markers(chart.renderChart({...plot, crosshair:null})));
  // The readout from the cutoff: each line's current plan before its change, each its own level; none is the two added.
  const time = PLAN_NOW + 10 * DAY, rows = values(plannerUI.draftReadout(plot, time)), [sema, cagri] = plot.substances;
  const level = (list, s) => levelAt(list, s.id, time, s), shown = (value, s) => `${levelText(value, s)}${NBSP}mg`;
  const current = [...plot.compare.jabs, ...plot.compare.planned], change = [...plot.jabs, ...plot.planned];
  assert.deepEqual(rows, [['series-0', 'Semaglutide (CagriSema) · Current plan', shown(level(current, sema), sema)], ['series-0', 'Semaglutide (CagriSema) · With this change', shown(level(change, sema), sema)],
    ['series-1', 'Cagrilintide (CagriSema) · Current plan', shown(level(current, cagri), cagri)], ['series-1', 'Cagrilintide (CagriSema) · With this change', shown(level(change, cagri), cagri)]]);
  for (const list of [current, change]) assert.ok(!rows.some(r => r[2] === shown(level(list, sema) + level(list, cagri), sema)), 'No summed value');
  assert.deepEqual([...plannerUI.draftReadout(plot, time).matchAll(/<small class="readout-note readout-dose">([^<]*)<\/small>/g)].map(m => m[1]),
    [`Planned dose: 1.7${NBSP}mg/1.7${NBSP}mg · Wed 9 Dec`, `Planned dose: 2.4${NBSP}mg/2.4${NBSP}mg · Wed 9 Dec`, `Planned dose: 1.7${NBSP}mg/1.7${NBSP}mg · Wed 9 Dec`, `Planned dose: 2.4${NBSP}mg/2.4${NBSP}mg · Wed 9 Dec`]);
  // Inspecting from the cutoff: one hollow current-plan point per line, in its colour.
  assert.deepEqual([...plannerUI.draftChart(plot, time).matchAll(/<circle data-plan-current="([^"]+)" cx="[^"]+" cy="[^"]+" r="4\.5" stroke="([^"]+)" stroke-width="2" fill="var\(--paper\)"\/>/g)].map(m => [m[1], m[2]]),
    [['semaglutide', 'var(--series-0)'], ['cagrilintide', 'var(--series-1)']]);
  // The key names the two line styles once, in the neutral colour of the key's other symbols.
  const muted = current => `<svg class="key-symbol" viewBox="0 0 28 12" aria-hidden="true"><line x1="1" x2="27" y1="6" y2="6" stroke="var(--muted)" stroke-width="2.5" class="projection${current ? ' plan-current' : ''}" stroke-dasharray="5 3"/></svg>`;
  assert.ok(plannerUI.draftKey(plot).endsWith(`<div class="legend plan-compare"><span class="muted">${muted(true)}Current plan</span><span class="muted">${muted(false)}With this change</span></div>`));
});
test('dose-plans-1: between Wegovy and Glemway only the semaglutide line compares, coloured as before; an untouched Glemway plan compares nothing', async t => {
  const {data, plan, planId, plot:toWegovy} = await glemwayPlot(t, {medication_id:'wegovy'});
  assert.deepEqual(toWegovy.compare.lines.map(line => line.id), ['semaglutide']);
  assert.deepEqual(paths(plannerUI.draftChart(toWegovy)).filter(l => l.attr === 'plan-current').map(l => l.id), ['semaglutide']);
  assert.ok(plannerUI.draftKey(toWegovy).endsWith(`<div class="legend plan-compare"><span class="series-0">${keyLine(true)}Current plan</span><span class="series-0">${keyLine(false)}With this change</span></div>`));
  assert.deepEqual(values(plannerUI.draftReadout(toWegovy, PLAN_NOW + 10 * DAY)).map(r => r[1]), ['Semaglutide (CagriSema) · Current plan', 'Semaglutide (CagriSema) · With this change', 'Cagrilintide (CagriSema)']);
  const untouched = plannerUI.draftPlot(data, editedPlan(plan, {}), {now:PLAN_NOW, oldId:planId, chartWidth:350});
  assert.equal(untouched.compare, undefined); assert.doesNotMatch(plannerUI.draftPlotMarkup(untouched), /plan-compare|plan-current/);
  // A Wegovy plan changed to Glemway: semaglutide compares; cagrilintide is the change's new line, with one value.
  const w = await combinationAccount(t, {now:PLAN_NOW, doses:WEGOVY_BEFORE, plans:[{...COMBO_PLANS[1], start_date:'2026-11-10', local_time:'09:00'}]}), saved = w.plan('wegovy');
  const toGlemway = plannerUI.draftPlot(w.data, editedPlan(saved, {medication_id:'glemway', dose:1.7}), {now:PLAN_NOW, oldId:saved.id, chartWidth:350});
  assert.deepEqual(toGlemway.compare.lines.map(line => line.id), ['semaglutide']); assert.deepEqual(toGlemway.substances.map(s => s.name), ['Semaglutide (CagriSema)', 'Cagrilintide (CagriSema)']);
  // The one semaglutide line keeps the name the graph gives it (a Glemway dose feeds it), under both plans.
  assert.deepEqual(values(plannerUI.draftReadout(toGlemway, PLAN_NOW + 10 * DAY)).map(r => r[1]), ['Semaglutide (CagriSema) · Current plan', 'Semaglutide (CagriSema) · With this change', 'Cagrilintide (CagriSema)']);
});
