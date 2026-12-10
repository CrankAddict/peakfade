import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { installCoachHarness } from './coach-client-harness.mjs';
import { formValues, FakeFormData, amounts } from './plan-form-fixture.mjs';
import { database } from './d1.mjs';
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
import * as coachView from '../public/lib/coach-view.js';
import { editedInstant } from '../public/lib/time.js';
import { DAY } from '../public/lib/engine.js';
import { coachPlanningFixture } from '../scripts/coach-fixtures.mjs';
import { iuFixture } from '../scripts/iu-previews.mjs';
import { planPrefillFixture, PLAN_PREFILL_NOW as now, PLAN_PREFILL_PAGES } from '../scripts/plan-prefill-previews.mjs';
import { PLAN_MOVES_PAGES } from '../scripts/plan-moves-previews.mjs';
import { NEXT_DOSES_PAGES } from '../scripts/plan-next-doses-previews.mjs';
import { PLAN_TIDY_PAGES } from '../scripts/plan-tidy-previews.mjs';
import { DUE_MATCH_PAGES } from '../scripts/due-match-previews.mjs';
import { OVERVIEW_DAY_PAGES } from '../scripts/overview-day-previews.mjs';
import { LOG_DOSE_PAGES } from '../scripts/log-dose-previews.mjs';
import { EDIT_DOSE_PAGES } from '../scripts/edit-dose-previews.mjs';
import { DOSE_PREFILL_PAGES } from '../scripts/dose-prefill-previews.mjs';
import { PLAN_COMPARE_PAGES } from '../scripts/plan-compare-previews.mjs';
import { PLANNED_DECIMAL_PAGES } from '../scripts/planned-decimal-previews.mjs';
import { OAUTH_OPEN_PAGES } from '../scripts/oauth-open-previews.mjs';
import { DECIMAL_FIELDS_PAGES } from '../scripts/decimal-fields-previews.mjs';
import { DOSE_OPTIONS_PAGES } from '../scripts/dose-options-previews.mjs';

const { renderPlanEditor, readPlanFields, samePlan, replacementDoses, decimalMark, decimalText, stepRow, syncDoseRows } = plannerUI;
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const doseList = html => html.match(/<h2 id="plan-doses-title">Doses<\/h2>[\s\S]*?<\/ol><button type="button" data-editor-add="step">New dose from a date<\/button>/)?.[0];

test('375a: Edit plan and Replace from date open with every saved amount for mg and IU, owner and planning coach, with the device decimal mark', () => {
  assert.equal(decimalMark('da-DK'), ','); assert.equal(decimalMark('de-DE'), ','); assert.equal(decimalMark('en-GB'), '.'); assert.equal(decimalMark('en-US'), '.');
  // Only the two marks the shared parser accepts are ever shown.
  assert.equal(decimalMark('ar-EG'), '.'); assert.equal(decimalMark('not a locale!'), '.');
  assert.equal(decimalText(1.2, ','), '1,2'); assert.equal(decimalText(0.3333333333333333, ','), '0,3333333333333333'); assert.equal(decimalText(250, ','), '250');
  assert.equal(decimalText(null, ','), ''); assert.equal(decimalText(undefined), ''); assert.equal(decimalText(NaN), '');
  const mg = planPrefillFixture(), iu = iuFixture().data;
  iu.plans = iu.plans.map(p => p.id === 'sample-iu-plan' ? {...p, steps:[{from_date:'2030-03-21', dose:312.5}, {from_date:'2030-03-28', dose:375}]} : p);
  const coach = coachPlanningFixture(), coachPlan = {...coach.plans[0], dose:0.25, steps:[{from_date:addDays(coach.plans[0].start_date, 14), dose:0.3333333333333333}]};
  coach.plans = [coachPlan, ...coach.plans.slice(1)];
  const cases = [
    ['mg owner', mg, mg.plans[0], 'mg', {en:[['dose','1'],['step_dose','1.2']], da:[['dose','1'],['step_dose','1,2']]}, now],
    ['IU owner', iu, iu.plans.find(p => p.id === 'sample-iu-plan'), 'IU', {en:[['dose','250'],['step_dose','312.5'],['step_dose','375']], da:[['dose','250'],['step_dose','312,5'],['step_dose','375']]}, Date.parse('2030-03-14T11:00:00Z')],
    ['mg planning coach', coach, coachPlan, 'mg', {en:[['dose','0.25'],['step_dose','0.3333333333333333']], da:[['dose','0,25'],['step_dose','0,3333333333333333']]}, Date.parse('2030-03-14T11:00:00Z')],
  ];
  for (const [label, data, plan, unit, expected, at] of cases) for (const [key, locale] of [['en', 'en-GB'], ['da', 'da-DK']]) for (const replace of [false, true]) {
    const html = label.includes('coach') ? coachView.planDialog(data, {id:plan.id, replace}, {now:at, locale}) : renderPlanEditor(data, {plan, replace, now:at, locale});
    const name = `${label} ${locale}${replace ? ' replace' : ''}`;
    assert.deepEqual(amounts(html), expected[key], name);
    assert.equal((html.match(new RegExp(`>Dose \\(${unit}\\)<input`, 'g')) ?? []).length, 1 + plan.steps.length, name);
    assert.match(html, replace ? /<h2>Replace plan<\/h2>|<h1>Replace plan<\/h1>/ : /<h2>Edit plan<\/h2>|<h1>Edit plan<\/h1>/, name);
    assert.match(html, /<p class="fine">Change what's different\. Logged doses stay unchanged\.<\/p>/, name);
    assert.doesNotMatch(html, /Enter (?:your own|the) schedule and every dose|<datalist|titration|recommended dose/i, name);
    for (const input of html.matchAll(/<input\b[^>]*\bname="(?:dose|step_dose)"[^>]*>/g)) assert.doesNotMatch(input[0], /placeholder=|list=/, name);
    if (replace) assert.match(html, /<label>Replace from date<input name="from_date" type="date" required><\/label>/, name);
    // The form reads back as the exact saved dose and steps, with either mark.
    const p = readPlanFields(new FakeFormData(formValues(html)), data.settings, data);
    assert.equal(p.dose, plan.dose, name); assert.deepEqual(p.steps, plan.steps, name);
    if (label.includes('coach')) { assert.match(html, /Saving for .+ · Planning coach/, name); assert.doesNotMatch(html, /Plans use the time zone in Settings/, name); }
  }
});

test('375a: New plan still opens with an empty dose, no later doses and its own intro, for the owner, the day menu and the planning coach', () => {
  const data = planPrefillFixture(), coach = coachPlanningFixture();
  for (const html of [renderPlanEditor(data, {now}), renderPlanEditor(data, {now, date:'2026-12-01', rule:'single'}), renderPlanEditor(data, {now, date:'2026-12-01'}), coachView.planDialog(coach, {}, {now})]) {
    assert.deepEqual(amounts(html), [['dose', '']]);
    assert.doesNotMatch(html.match(/<input\b[^>]*\bname="dose"[^>]*>/)[0], /\bvalue=|placeholder=|list=/);
    assert.match(html, /<h[12]>New plan<\/h[12]>/);
    assert.match(html, /Enter (?:your own|the) schedule and every dose\. Changes leave logged doses unchanged\./);
    assert.doesNotMatch(html, /Change what's different/);
    assert.match(doseList(html), /<li class="dose-row" data-dose-row="start">/); assert.doesNotMatch(doseList(html), /data-dose-row>/);
  }
});

test('386a: the editor shows one Doses list: first row is the start date with the main dose, later rows are the saved steps', () => {
  const data = planPrefillFixture(), plan = {...data.plans[0], steps:[{from_date:'2026-11-27', dose:1.2}, {from_date:'2027-01-08', dose:1.5}]};
  const html = renderPlanEditor(data, {plan, now, locale:'en-GB'}), list = doseList(html);
  assert.ok(list); assert.equal(html.split('<ol id="plan-doses"').length, 2); assert.equal(html.split('name="dose"').length, 2);
  assert.match(list, /^<h2 id="plan-doses-title">Doses<\/h2><p class="fine">Each dose applies from its date until the next one, for example when your dose goes up every 4 weeks\.<\/p>/);
  assert.doesNotMatch(list.match(/<p class="fine">[^<]*<\/p>/)[0], /\d[.,]\d/, 'No decimal numbers in the hint');
  const rows = [...list.matchAll(/<li class="dose-row"[\s\S]*?<\/li>/g)].map(m => m[0]);
  assert.equal(rows.length, 3);
  assert.equal(rows[0], '<li class="dose-row" data-dose-row="start"><p class="dose-date"><span class="dose-date-label">From</span><span class="dose-start" data-dose-start>20 Nov</span></p><label class="dose-amount">Dose (mg)<input name="dose" type="text" inputmode="decimal" required autocomplete="off" value="1" aria-label="Dose from 20 Nov (mg)"></label></li>');
  assert.doesNotMatch(rows[0], /data-editor-remove|type="date"/, 'The first row follows Start date and cannot be removed');
  assert.equal(rows[1], '<li class="dose-row" data-dose-row><label class="dose-date">From<input type="date" name="step_date" value="2026-11-27"></label><label class="dose-amount">Dose (mg)<input type="text" inputmode="decimal" name="step_dose" autocomplete="off" value="1.2" aria-label="Dose from 27 Nov (mg)"></label><button type="button" data-editor-remove aria-label="Remove dose from 27 Nov">Remove</button></li>');
  assert.match(rows[2], /value="2027-01-08"[\s\S]*value="1.5" aria-label="Dose from 8 Jan 2027 \(mg\)"[\s\S]*aria-label="Remove dose from 8 Jan 2027"/);
  // The list sits with the start date, before the optional end fields; the old separate field and section are gone.
  assert.ok(html.indexOf('name="start_date"') < html.indexOf('id="plan-doses-title"') && html.indexOf('id="plan-doses-title"') < html.indexOf('name="end_date"'));
  assert.doesNotMatch(html, /dose steps?|Add dose step|Each step applies|Enter every amount|Dose from start date|id="plan-steps"/i);
  // New dose from a date adds an empty row with names for a row without a date.
  assert.equal(stepRow('', '', 'IU', {settings:data.settings, now}), '<li class="dose-row" data-dose-row><label class="dose-date">From<input type="date" name="step_date" value=""></label><label class="dose-amount">Dose (IU)<input type="text" inputmode="decimal" name="step_dose" autocomplete="off" aria-label="New dose (IU)"></label><button type="button" data-editor-remove aria-label="Remove new dose">Remove</button></li>');
  // Saving maps the rows back to the same stored dose and steps, in date order.
  const values = formValues(html);
  values.step_date = ['2027-01-08', '2026-11-27']; values.step_dose = ['1.5', '1,2'];
  const saved = readPlanFields(new FakeFormData(values), data.settings, data);
  assert.equal(saved.dose, 1); assert.deepEqual(saved.steps, plan.steps);
  assert.ok(samePlan(plan, saved), 'Reordered rows with the other decimal mark are still the saved plan');
});

test('386a: existing ordering and date checks remain, with messages for the Doses list', () => {
  const data = planPrefillFixture(), values = formValues(renderPlanEditor(data, {plan:data.plans[0], now}));
  const attempt = change => () => readPlanFields(new FakeFormData({...values, ...change}), data.settings, data);
  assert.throws(attempt({dose:['']}), /^RangeError: Enter a positive dose\.$/);
  assert.throws(attempt({step_date:['']}), /^RangeError: Choose a date for each later dose\.$/);
  assert.throws(attempt({step_date:['2026-11-13']}), /^RangeError: Choose dates on or after the start date for later doses\.$/);
  assert.throws(attempt({step_dose:['']}), /^RangeError: Enter a positive dose for each date\.$/);
  assert.throws(attempt({step_dose:['0']}), /^RangeError: Enter a positive dose for each date\.$/);
  assert.throws(attempt({step_date:['2026-11-27', '2026-11-27'], step_dose:['1.2', '1.4']}), /^RangeError: Use a different date for each dose\.$/);
  const many = Array.from({length:101}, (_, i) => planner.addDays('2026-11-21', i));
  assert.throws(attempt({step_date:many, step_dose:many.map(() => '1')}), /^RangeError: Use up to 100 later doses\.$/);
  assert.equal(attempt({step_date:many.slice(0, 100), step_dose:many.slice(0, 100).map(() => '1')})().steps.length, 100);
  // Nearby valid cases keep the existing rules: a later dose on the start date, and any order of rows.
  assert.deepEqual(attempt({step_date:['2026-11-20']})().steps, [{from_date:'2026-11-20', dose:1.2}]);
  assert.throws(attempt({medication_id:['']}), /^RangeError: Choose a medicine\.$/, 'Earlier checks still come first');
  // The shared check for API and MCP callers keeps its own wording and fields.
  // Round 5 part 2a (131a): without a translator it says "medicine" too, as the app does.
  assert.throws(() => planner.validatePlan({medication_id:'', rule:'interval', interval_days:7, start_date:'2026-11-20', local_time:'17:00', timezone:'UTC', dose:1, steps:[]}), /^RangeError: Choose a medicine\.$/);
  assert.throws(() => planner.validatePlan({...data.plans[0], id:undefined}), /Unknown plan fields/);
  assert.throws(() => planner.validatePlan({medication_id:'ozempic', rule:'interval', interval_days:7, start_date:'2026-11-20', local_time:'17:00', timezone:'UTC', dose:1, steps:[{from_date:'', dose:1}]}), /^RangeError: Use up to 100 dated steps with positive doses\.$/);
});

test('375a: an untouched prefilled form is the saved plan; any real change is not', () => {
  const data = planPrefillFixture(), plan = data.plans[0];
  const variants = [plan, {...plan, end_date:'2027-03-01', max_count:12, fold:'later'}, {...plan, rule:'weekdays', interval_days:null, weekdays:[1, 5]},
    {...plan, rule:'single', interval_days:null, dates:['2026-11-20', '2026-12-02'], steps:[]},
    // Fields of another rule are not stored for this one (validatePlan), so leftovers do not count as a change.
    {...plan, rule:'single', interval_days:7, dates:['2026-11-20', '2026-12-02'], steps:[]}, {...plan, weekdays:[2], dates:['2026-11-20']}];
  for (const saved of variants) for (const locale of ['en-GB', 'da-DK']) for (const replace of [false, true]) {
    const values = formValues(renderPlanEditor({...data, plans:[saved]}, {plan:saved, replace, now, locale}));
    if (replace) values.from_date = ['2026-12-04'];
    const readForm = change => readPlanFields(new FakeFormData({...values, ...change}), data.settings, data);
    assert.ok(samePlan(saved, readForm({})), `${saved.rule} ${locale}`);
    // The zone is not an editor field: a Settings zone different from the plan's still leaves an untouched form unchanged.
    assert.ok(samePlan({...saved, timezone:'America/New_York'}, readForm({})));
    const laterDose = saved.steps.length ? {step_dose:['1.3']} : {step_date:['2026-12-30'], step_dose:['2']};
    for (const change of [{dose:['1.1']}, {local_time:['17:30']}, {start_date:['2026-11-19']}, {end_date:['2027-04-01']}, {max_count:['13']}, laterDose, {medication_id:['wegovy']}])
      assert.equal(samePlan(saved, readForm(change)), false, `${saved.rule} ${JSON.stringify(change)}`);
  }
  assert.equal(samePlan(null, plan), false); assert.equal(samePlan(plan, null), false);
});

test('375a Replace from date: it opens with all saved amounts; on save the amount in effect on the replace date becomes the dose', () => {
  const data = planPrefillFixture(), plan = data.plans[0];
  const html = renderPlanEditor(data, {plan, replace:true, now, locale:'en-GB'});
  assert.deepEqual(amounts(html), [['dose', '1'], ['step_dose', '1.2']]);
  assert.match(html, /<input name="from_date" type="date" required>/, 'The replace date starts empty');
  const p = readPlanFields(new FakeFormData(formValues(html)), data.settings, data);
  const cases = [
    ['2026-11-26', 1, [{from_date:'2026-11-27', dose:1.2}]],
    ['2026-11-27', 1.2, []],
    ['2026-12-04', 1.2, []],
  ];
  for (const [from, dose, steps] of cases) {
    const folded = replacementDoses(p, from);
    assert.deepEqual([folded.dose, folded.steps], [dose, steps], from);
    assert.deepEqual({...folded, dose:0, steps:[]}, {...p, dose:0, steps:[]}, 'Only the doses change');
    // From the replace date on, every dose day and amount stays as the form says.
    for (let day = from; day <= '2027-03-01'; day = planner.addDays(day, 1))
      assert.deepEqual(planner.occurrence({...folded, id:'x'}, day)?.dose, planner.occurrence({...p, id:'x'}, day)?.dose, from + ' ' + day);
  }
  const later = {...p, start_date:'2026-12-10', steps:[{from_date:'2026-12-24', dose:1.5}]};
  assert.equal(replacementDoses(later, '2026-12-01'), later, 'A plan starting after the replace date keeps its rows');
  assert.equal(replacementDoses(p, ''), p); assert.equal(replacementDoses(p, '2026-02-30'), p);
  const changed = {...p, steps:[{from_date:'2026-11-27', dose:1.4}, {from_date:'2026-12-18', dose:1.6}]};
  assert.deepEqual(replacementDoses(changed, '2026-12-04'), {...p, dose:1.4, steps:[{from_date:'2026-12-18', dose:1.6}]}, 'A changed earlier row applies from the replace date');
});

test('386a: row names follow the dates while editing', () => {
  const settings = {timezone:'Europe/Copenhagen'}, attrs = () => ({attrs:{}, setAttribute(k, v) { this.attrs[k] = v; }});
  const start = {value:'2026-11-20'}, first = {dataset:{doseRow:'start'}, shown:{textContent:'20 Nov'}, input:attrs()};
  first.querySelector = s => s === '[data-dose-start]' ? first.shown : s.includes('dose') ? first.input : null;
  const later = {dataset:{doseRow:''}, date:{value:'2026-11-27'}, input:attrs(), remove:attrs()};
  later.querySelector = s => s === '[name="step_date"]' ? later.date : s === '[data-editor-remove]' ? later.remove : s.includes('step_dose') ? later.input : null;
  const form = {querySelectorAll:s => s === '[data-dose-row]' ? [first, later] : [], querySelector:s => s === '[name="start_date"]' ? start : null};
  start.value = '2026-12-04'; later.date.value = '2027-01-15';
  syncDoseRows(form, {settings, now, unit:'IU'});
  assert.equal(first.shown.textContent, '4 Dec'); assert.equal(first.input.attrs['aria-label'], 'Dose from 4 Dec (IU)');
  assert.equal(later.input.attrs['aria-label'], 'Dose from 15 Jan 2027 (IU)'); assert.equal(later.remove.attrs['aria-label'], 'Remove dose from 15 Jan 2027');
  start.value = ''; later.date.value = '';
  syncDoseRows(form, {settings, now, unit:'mg'});
  assert.equal(first.shown.textContent, 'Start date'); assert.equal(first.input.attrs['aria-label'], 'Dose from start date (mg)');
  assert.equal(later.input.attrs['aria-label'], 'New dose (mg)'); assert.equal(later.remove.attrs['aria-label'], 'Remove new dose');
  assert.doesNotThrow(() => syncDoseRows({}, {settings})); assert.doesNotThrow(() => syncDoseRows(null));
  const app = read('../public/app.js');
  assert.match(app, /addEventListener\('input',event=>\{const form=event\.target\.closest\('#plan-form'\);if\(form\)\{syncDoseRows\(form\);/);
  assert.match(app, /updateDoseLabels\(event\.target\.form,medicationUnit\(data,event\.target\.value\),data\.i18n\);syncDoseRows\(event\.target\.form\);/);
});

// The real app.js controller with the owner's data (planner-ui test harness pattern).
async function ownerApp(server) {
  const handlers = {}, calls = [], nodes = {};
  const el = () => ({contains() { return true; }, innerHTML:'', textContent:'', hidden:false, clientWidth:316, listeners:{}, addEventListener(k, v) { this.listeners[k] = v; }});
  for (const key of ['#app', '#dialog-root', '#message', '#plan-preview', '#plan-error']) nodes[key] = el();
  nodes['#plan-doses'] = {added:'', insertAdjacentHTML(where, html) { assert.equal(where, 'beforeend'); this.added += html; }};
  const document = {querySelector:s => nodes[s] ?? null, querySelectorAll:() => [], addEventListener() {}}, location = {hash:'#plan'};
  const context = createContext({...render, ...dueUI, ...chart, plannerUI, planner, logsUI, logsController, jabController, sessionUI, entryTime, setupUI, editedInstant, DAY, document, location, BRAND:{name:'Peakfade'},
    window:{PeakfadeTheme:{apply() {}}, addEventListener() {}}, Date:class extends Date { static now() { return now; } },
    setInterval() {}, setTimeout() { return 0; }, clearTimeout() {}, confirm:() => true, FormData:FakeFormData,
    fetch:async (url, options) => { calls.push([url, options.method, options.body ? JSON.parse(options.body) : null]); return Response.json(url === '/api/bootstrap' ? structuredClone(server) : {saved:true}); }});
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm, ''), context); await new Promise(resolve => setImmediate(resolve));
  Object.assign(handlers, nodes['#app'].listeners);
  const click = dataset => handlers.click({target:{closest:() => ({dataset, hasAttribute:() => false, closest:() => ({elements:{medication_id:{value:'ozempic'}}})})}});
  const submit = async values => { const form = {id:'plan-form', values, querySelector:() => ({disabled:false})}; nodes['#plan-form'] = form; await handlers.submit({target:form, preventDefault() {}}); delete nodes['#plan-form']; };
  const writes = () => calls.filter(c => c[1] && c[1] !== 'GET');
  return {nodes, calls, click, submit, writes};
}
test('375a: the owner saving an untouched Edit plan or Replace from date sends nothing; moves, skips and doses stay; a real change saves', async () => {
  const server = planPrefillFixture(), id = server.plans[0].id, mark = decimalMark();
  server.occurrence_overrides = [{plan_id:id, original_date:'2026-11-20', scheduled_at:'2026-11-21T17:00:00.000Z', status:'planned'},
    {plan_id:id, original_date:'2026-12-04', scheduled_at:'2026-12-05T17:00:00.000Z', status:'planned'}, {plan_id:id, original_date:'2026-12-11', scheduled_at:null, status:'skipped'}];
  const h = await ownerApp(server), page = h.nodes['#app'].innerHTML;
  assert.match(page, /<h1>Plan<\/h1>/); for (const text of ['Moved', 'Skipped']) assert.ok(page.includes(text), text);
  const before = planner.occurrences(server, now - 30 * DAY, now + 60 * DAY);
  for (const action of ['planEdit', 'planReplace']) {
    await h.click({[action]:id});
    const html = h.nodes['#app'].innerHTML, values = formValues(html);
    assert.deepEqual(amounts(html), [['dose', '1'], ['step_dose', decimalText(1.2, mark)]], action);
    if (action === 'planReplace') values.from_date = ['2026-12-04'];
    await h.submit(values);
    assert.deepEqual(h.writes(), [], action + ': no request');
    assert.equal(h.nodes['#message'].textContent, 'No changes to save.');
    assert.equal(h.nodes['#app'].innerHTML, page, action + ': the same plan page, moves and skips');
  }
  assert.deepEqual(planner.occurrences(server, now - 30 * DAY, now + 60 * DAY), before);
  // A real edit through the list still saves, mapping the rows to the stored dose and steps.
  await h.click({planEdit:id});
  const edit = formValues(h.nodes['#app'].innerHTML); edit.step_dose = [decimalText(1.4, mark)];
  await h.submit(edit);
  const [url, method, body] = h.writes()[0];
  assert.deepEqual([url, method, Object.keys(body)], [`/api/plans/${id}`, 'PUT', ['plan']]);
  assert.deepEqual([body.plan.dose, body.plan.steps, body.plan.start_date, body.plan.interval_days, body.plan.local_time], [1, [{from_date:'2026-11-27', dose:1.4}], '2026-11-20', 7, '17:00']);
  assert.equal(h.nodes['#message'].textContent, 'Plan saved.');
  // A real Replace from date sends the amount in effect on that date as the dose.
  await h.click({planReplace:id});
  const replace = formValues(h.nodes['#app'].innerHTML);
  Object.assign(replace, {from_date:['2026-12-04'], step_date:['2026-11-27', '2026-12-18'], step_dose:[decimalText(1.2, mark), decimalText(1.6, mark)]});
  await h.submit(replace);
  const [, , replaced] = h.writes()[1];
  assert.deepEqual([replaced.from_date, replaced.plan.dose, replaced.plan.steps], ['2026-12-04', 1.2, [{from_date:'2026-12-18', dose:1.6}]]);
  // New dose from a date appends an empty row with its names.
  await h.click({planEdit:id}); await h.click({editorAdd:'step'});
  assert.match(h.nodes['#plan-doses'].added, /^<li class="dose-row" data-dose-row><label class="dose-date">From<input type="date" name="step_date" value=""><\/label><label class="dose-amount">Dose \(mg\)<input [^>]*name="step_dose" autocomplete="off" aria-label="New dose \(mg\)">/);
  assert.equal(h.writes().length, 2);
});

test('375a: a real edit through the Doses list stores the rows and keeps earlier moves and skips exactly as before; untouched forms match the stored plan', async t => {
  const DB = database(); t.after(() => DB.close());
  let clock = Date.parse('2026-11-12T12:00:00Z');
  const call = async (path, method = 'GET', body) => {
    const app = createApp({authenticate:async () => ({email:'prefill@example.test', verified:true}), now:() => clock});
    const response = await app.fetch(new Request(`https://peakfade.test/api/${path}`, {method, headers:body ? {'Content-Type':'application/json'} : {}, body:body ? JSON.stringify(body) : undefined}), {DB});
    return {status:response.status, data:await response.json()};
  };
  const timezone = (await call('bootstrap')).data.settings.timezone;
  const created = await call('plans', 'POST', {medication_id:'ozempic', rule:'interval', interval_days:7, local_time:'17:00', timezone, start_date:'2026-11-13', dose:1, steps:[{from_date:'2026-11-27', dose:1.2}], weekdays:[], dates:[], fold:'earlier'});
  assert.equal(created.status, 201); const id = created.data.id;
  clock = Date.parse('2026-11-26T12:00:00Z');
  for (const [date, body] of [['2026-11-13', {action:'move', date:'2026-11-14', time:'18:00'}], ['2026-11-20', {action:'skip'}], ['2026-12-04', {action:'move', date:'2026-12-05', time:'18:00'}], ['2026-12-11', {action:'skip'}]])
    assert.equal((await call(`occurrences/${id}:${date}`, 'PUT', body)).status, 200, date);
  const window = 'occurrences?from=2026-11-01T00:00:00Z&to=2027-01-31T00:00:00Z', list = async () => (await call(window)).data;
  const data = (await call('bootstrap')).data, saved = data.plans.find(p => p.id === id), before = await list();
  // Every untouched prefilled form, with either mark, is the stored plan, so the editor sends nothing.
  for (const locale of ['en-GB', 'da-DK']) for (const replace of [false, true]) {
    const values = formValues(renderPlanEditor(data, {plan:saved, replace, now:clock, locale}));
    if (replace) values.from_date = ['2026-12-04'];
    assert.ok(samePlan(saved, readPlanFields(new FakeFormData(values), data.settings, data)), locale + replace);
  }
  assert.deepEqual(await list(), before);
  // A real edit (only the later dose changes), sent exactly as the editor sends it.
  const values = formValues(renderPlanEditor(data, {plan:saved, now:clock, locale:'da-DK'}));
  values.step_dose = ['1,4'];
  const edited = readPlanFields(new FakeFormData(values), data.settings, data);
  assert.equal(samePlan(saved, edited), false);
  const response = await call(`plans/${id}`, 'PUT', {plan:edited});
  assert.equal(response.status, 200);
  assert.deepEqual([response.data.dose, response.data.steps, response.data.start_date, response.data.replaces_id], [1, [{from_date:'2026-11-27', dose:1.4}], '2026-11-13', id]);
  const after = await list(), at = (rows, date) => rows.find(o => o.original_date === date);
  // Earlier moves and skips stay on the earlier revision, unchanged.
  for (const date of ['2026-11-13', '2026-11-20']) assert.deepEqual(at(after, date), at(before, date), date);
  assert.equal(at(after, '2026-11-13').moved, true); assert.equal(at(after, '2026-11-20').status, 'skipped');
  // 390a (plan-moves-1): a real edit starts a new revision now and carries its later move and skip (README: Plans and projection).
  assert.deepEqual([at(after, '2026-12-04').plan_id, at(after, '2026-12-04').status, at(after, '2026-12-04').moved, at(after, '2026-12-04').scheduled_at], [response.data.id, 'planned', true, at(before, '2026-12-04').scheduled_at]);
  assert.deepEqual([at(after, '2026-12-11').plan_id, at(after, '2026-12-11').status], [response.data.id, 'skipped']);
  assert.deepEqual(['2026-11-27', '2026-12-18'].map(date => at(after, date).dose), [1.4, 1.4]);
  // A real Replace from date stores the amount in effect on the replace date as the dose; every later amount is unchanged.
  const current = (await call('bootstrap')).data, revision = current.plans.find(p => p.id === response.data.id);
  const replaceValues = formValues(renderPlanEditor(current, {plan:revision, replace:true, now:clock, locale:'en-GB'}));
  Object.assign(replaceValues, {from_date:['2026-12-04'], step_date:['2026-11-27', '2026-12-18'], step_dose:['1.4', '1.6']});
  const form = readPlanFields(new FakeFormData(replaceValues), current.settings, current), sent = replacementDoses(form, '2026-12-04');
  const replaced = await call(`plans/${revision.id}`, 'PUT', {plan:sent, from_date:'2026-12-04'});
  assert.equal(replaced.status, 200); assert.deepEqual([replaced.data.dose, replaced.data.steps], [1.4, [{from_date:'2026-12-18', dose:1.6}]]);
  const final = await list();
  assert.deepEqual(['2026-11-27', '2026-12-04', '2026-12-11', '2026-12-18', '2027-01-01'].map(date => [at(final, date).plan_id, at(final, date).dose]),
    [[revision.id, 1.4], [replaced.data.id, 1.4], [replaced.data.id, 1.4], [replaced.data.id, 1.6], [replaced.data.id, 1.6]]);
  for (const date of ['2026-11-13', '2026-11-20']) assert.deepEqual(at(final, date), at(before, date), date);
});

test('374a tidy-up: every dialog heading has a gap, a wrapping title and a 44 px close button', () => {
  const css = read('../public/styles.css');
  const verify = source => {
    assert.match(source, /\.dialog-heading\{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px\}/);
    const title = source.match(/\.dialog-heading h2\{([^}]*)\}/)[1], button = source.match(/\.dialog-heading button\{([^}]*)\}/)[1];
    assert.match(title, /(?:^|;)flex:1 1 auto(?:;|$)/); assert.match(title, /(?:^|;)min-width:0(?:;|$)/); assert.match(title, /overflow-wrap:break-word/); assert.doesNotMatch(title, /nowrap|flex:none|flex-shrink:0/);
    assert.match(button, /(?:^|;)width:44px(?:;|$)/); assert.match(button, /(?:^|;)flex:none(?:;|$)/);
  };
  verify(css);
  assert.throws(() => verify(css.replace('align-items:center;gap:12px;margin-bottom:14px', 'align-items:center;margin-bottom:14px')));
  assert.throws(() => verify(css.replace('font-size:24px;flex:1 1 auto;min-width:0;', 'font-size:24px;')));
  assert.throws(() => verify(css.replace('width:44px;padding:0;flex:none', 'width:44px;padding:0')));
  assert.match(css, /(?:^|[}\n])button\{cursor:pointer;[^}]*min-height:44px/);
  // Each heading has its title, then one close button: nothing else shares the row.
  const sources = [...readdirSync(new URL('../public/lib/', import.meta.url)).filter(f => f.endsWith('.js')).map(f => '../public/lib/' + f), '../public/app.js'];
  let headings = 0;
  for (const file of sources) for (const [, inner] of read(file).matchAll(/class="dialog-heading">(?=<h2)([\s\S]*?)<\/div>/g)) {
    // i18n-3-1: a converted dialog names its close label by catalog key ("Close dialog"); i18n-3-5: also
    // Recap's picker ("Close picker", logbook.recap.picker.closeLabel); i18n-3-7: also the medication dialog
    // ("Close medication dialog", medicines.dialog.close); i18n-3-8: also the data selector ("Close selector",
    // coach.mode.close).
    headings++; assert.match(inner, /^<h2\b[^>]*>[\s\S]*?<\/h2><button type="button" (?:data-action="close"(?: data-medication-close)?|data-mode-close) aria-label="(?:Close (?:dialog|picker|selector|medication dialog)|\$\{(?:i18nOf\(data\)\.)?th\('(?:common\.closeDialog|logbook\.recap\.picker\.closeLabel|medicines\.dialog\.close|coach\.mode\.close)'\)\})">×<\/button>$/, file);
  }
  assert.ok(headings >= 18, String(headings));
});

test('386a: no user-facing "dose step" remains; other step labels say Later doses', () => {
  const pattern = /dose[ -]?steps?\b|add dose step/i, files = [];
  const walk = dir => { for (const entry of readdirSync(new URL(dir, import.meta.url), {withFileTypes:true})) entry.isDirectory() ? walk(dir + entry.name + '/') : files.push(dir + entry.name); };
  walk('../public/'); files.push('../mcp-ui/resource.json', '../mcp-ui/view.js');
  for (const file of files.filter(f => /\.(?:js|html|json|webmanifest)$/.test(f))) assert.doesNotMatch(read(file), pattern, file);
  assert.match(read('../public/lib/coach-history.js'), /steps:'logbook\.history\.field\.steps'/); assert.match(read('../public/lib/i18n/en/logbook.js'), /'logbook\.history\.field\.steps':'Later doses'/);
  for (const dir of ['../../preview/', '../../previews/']) for (const name of readdirSync(new URL(dir, import.meta.url)).filter(n => n.endsWith('.html'))) assert.doesNotMatch(read(dir + name), pattern, dir + name);
});

test('plan-prefill-2 previews: three standalone pages show the prefilled Doses list and the clear dialog title', () => {
  const root = new URL('../../previews/', import.meta.url);
  // plan-moves-1 adds its three pages to the folder, plan-next-doses-1 its seven, plan-tidy-1 its four, due-match-1 its three, log-dose-1 its five, edit-dose-1 its four, dose-prefill-1 its four, plan-compare-1 its four, planned-decimal-1 its two, oauth-open-1 its six, decimal-fields-1 its two and dose-options-1 its four; test/dose-options.test.mjs, test/decimal-fields.test.mjs, test/oauth-open.test.mjs, test/plan-moves.test.mjs, test/plan-next-doses.test.mjs, test/plan-tidy.test.mjs, test/due-match.test.mjs, test/log-dose.test.mjs, test/edit-dose.test.mjs, test/dose-prefill.test.mjs, test/plan-compare.test.mjs and test/planned-decimal.test.mjs check their content.
  assert.deepEqual(readdirSync(root).filter(n => n.endsWith('.html')).sort(), [...PLAN_PREFILL_PAGES.map(n => n + '.html'), ...PLAN_MOVES_PAGES.map(n => n + '.html'), ...NEXT_DOSES_PAGES.map(n => n + '.html'), ...PLAN_TIDY_PAGES.map(n => n + '.html'), ...DUE_MATCH_PAGES.map(n => n + '.html'), ...OVERVIEW_DAY_PAGES.map(n => n + '.html'), ...LOG_DOSE_PAGES.map(n => n + '.html'), ...EDIT_DOSE_PAGES.map(n => n + '.html'), ...DOSE_PREFILL_PAGES.map(n => n + '.html'), ...PLAN_COMPARE_PAGES.map(n => n + '.html'), ...PLANNED_DECIMAL_PAGES.map(n => n + '.html'), ...OAUTH_OPEN_PAGES.map(n => n + '.html'), ...DECIMAL_FIELDS_PAGES.map(n => n + '.html'), ...DOSE_OPTIONS_PAGES.map(n => n + '.html'), '01-search-typing-phone.html', '02-filled-enanthate-phone.html', '03-built-in-ozempic-phone.html', '04-not-listed-dark-phone.html', '05-filled-dulaglutide-desktop.html', '06-search-estradiol-phone.html', '07-filled-enclomiphene-phone.html'].sort());
  const pages = PLAN_PREFILL_PAGES.map((name, i) => {
    const html = readFileSync(new URL(name + '.html', root), 'utf8');
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1, name);
    assert.ok(html.includes(`data-theme="${i === 1 ? 'dark' : 'light'}"`), name);
    assert.ok(html.includes(`--preview-width:${i === 2 ? 360 : 390}px`), name);
    assert.doesNotMatch(html, /<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i, name);    return html.split('<body>')[1];
  });
  for (const [i, mark] of [[0, '.'], [1, ',']]) {
    const page = pages[i], list = doseList(page);
    assert.match(page, i ? /<h1>Replace plan<\/h1>[\s\S]*name="from_date"/ : /<h1>Edit plan<\/h1>/);
    assert.match(page, /value="ozempic" selected/); assert.match(page, /name="interval_days" type="number" min="1" max="90" value="7"/);
    assert.match(page, /name="start_date" type="date" required value="2026-11-20"/); assert.match(page, /name="local_time" type="time" required value="17:00"/);
    assert.match(list, /Each dose applies from its date until the next one, for example when your dose goes up every 4 weeks\./);
    assert.match(list, /<span class="dose-date-label">From<\/span><span class="dose-start" data-dose-start>20 Nov<\/span>[\s\S]*name="dose"[^>]*value="1" aria-label="Dose from 20 Nov \(mg\)"/);
    assert.ok(list.includes(`name="step_date" value="2026-11-27"`) && list.includes(`name="step_dose" autocomplete="off" value="1${mark}2" aria-label="Dose from 27 Nov (mg)"`));
    assert.match(page, /Device decimal mark: (?:point|comma)/); assert.match(page, /data-draft-graph/, 'The prefilled curve shows');
  }
  assert.match(pages[2], /<div class="dialog-heading"><h2 id="medication-title">Add your own medicine<\/h2><button type="button" data-action="close" data-medication-close aria-label="Close medicine dialog">×<\/button><\/div>/);
  assert.match(pages[2], /<h1>Edit plan<\/h1>/);
  const css = readFileSync(new URL(PLAN_PREFILL_PAGES[2] + '.html', root), 'utf8').split('<body>')[0];
  assert.ok(css.includes('.dialog-heading{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}'));
});
function addDays(date, count) { return planner.addDays(date, count); }
