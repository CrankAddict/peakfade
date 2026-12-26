import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { installCoachHarness } from './coach-client-harness.mjs';
import { formValues, FakeFormData } from './plan-form-fixture.mjs';
import { noteFixture, okay, NOW } from './coach-notes-fixtures.mjs';
import { writeFixture, planned, dose as apiDose, intent } from './api-write-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';
import { allRights, keyOK } from './mcp-key-fixtures.mjs';
import { createApp } from '../server/worker.js';
import { plannerState, endKeptMoves } from '../server/planner-api.js';
import { reminderCandidates } from '../server/reminders.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as planner from '../public/lib/planner.js';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as chart from '../public/lib/chart.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as jabController from '../public/lib/jab-controller.js';
import { jabFlow, repeatCarry, repeatReplacementDate, FUTURE_LOG_ERROR } from '../public/lib/jab-flow.js';
import * as sessionUI from '../public/lib/session.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as setupUI from '../public/lib/setup.js';
import * as coachView from '../public/lib/coach-view.js';
import { historyPanel } from '../public/lib/coach-history.js';
import { dueOccurrences } from '../public/lib/due.js';
import { parseDecimal } from '../public/lib/decimal.js';
import { callbackMessage } from '../public/lib/garmin-ui.js';
import { callbackMessage as intervalsCallbackMessage } from '../public/lib/intervals-ui.js';
import { editedInstant } from '../public/lib/time.js';
import { DAY } from '../public/lib/engine.js';
import { NEXT_DOSES_PAGES, NEXT_DOSES_NOW, MOVED_ACROSS_NOW, MOVED_ACROSS_CHANGE, REPLACE_FROM, nextDosesFixture, movedAcrossFixture, repeatFixture, repeatBody } from '../scripts/plan-next-doses-previews.mjs';
import { editedPlan, savedEdit } from '../scripts/plan-moves-previews.mjs';
import { glemwayPlanAccount, PLAN_NOW, LINKED_DATES } from './combination-fixture.mjs';

// 391a (plan-next-doses-1). A weekly plan on Thursdays at 10:00 UTC from Thu
// 7 Mar 2030: 0.8 mg, then 1 mg from 21 Mar (a dose change from a date). Seen on
// Thu 14 Mar 2030 at 12:00 (NOW); FRIDAY is a day later. 7 Mar is logged on time;
// the missed 14 Mar dose was moved to Sat 16 Mar 09:00; 21 Mar was moved to
// Fri 22 Mar 09:00; 28 Mar is skipped; 4 Apr was logged early (linked).
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const PLAN = {medication_id:'ozempic', rule:'interval', interval_days:7, local_time:'10:00', timezone:'UTC', start_date:'2030-03-07', dose:.8, weekdays:[], dates:[], steps:[{from_date:'2030-03-21', dose:1}], fold:'earlier'};
const FRIDAY = NOW + DAY, NBSP = ' ';
const JAB = {timezone:'UTC', medication_id:'ozempic', dose:.8, site_id:'site', notes:''};
async function nextFixture(t, extra = []) {
  const f = noteFixture(t), owner = (path, method = 'GET', body) => f.call(path, method, body, {actor:'owner'});
  f.DB.sqlite.exec("INSERT INTO sites(user_id,id,name,position) VALUES('owner','site','Left thigh',0)");
  const id = (await okay(await owner('plans', 'POST', PLAN), 201)).id;
  for (const [date, body] of [['2030-03-14', {action:'move', date:'2030-03-16', time:'09:00'}], ['2030-03-21', {action:'move', date:'2030-03-22', time:'09:00'}], ['2030-03-28', {action:'skip'}], ...extra])
    await okay(await owner(`occurrences/${id}:${date}`, 'PUT', body));
  for (const [date, at] of [['2030-03-07', '2030-03-07T10:05:00.000Z'], ['2030-04-04', '2030-03-14T11:30:00.000Z']])
    await okay(await owner(`occurrences/${id}:${date}`, 'POST', {jab:{...JAB, occurred_at:at}}), 201);
  const sql = f.DB.sqlite;
  const rows = planId => sql.prepare('SELECT original_date,scheduled_at,status,logged_jab_id FROM occurrence_overrides WHERE user_id=? AND plan_id=? ORDER BY original_date').all('owner', planId).map(r => [r.original_date, r.scheduled_at, r.status, r.logged_jab_id]);
  const successor = (of = id) => sql.prepare('SELECT id FROM plans WHERE user_id=? AND replaces_id=?').get('owner', of)?.id;
  // Logged and linked rows, and every jab: these must never change.
  const linked = () => JSON.stringify([sql.prepare("SELECT plan_id,original_date,scheduled_at,status,logged_jab_id FROM occurrence_overrides WHERE status='done' OR logged_jab_id IS NOT NULL ORDER BY plan_id,original_date").all(), sql.prepare("SELECT * FROM jabs WHERE user_id='owner' ORDER BY id").all()]);
  const state = () => ['plans', 'occurrence_overrides', 'jabs', 'plan_steps'].map(name => JSON.stringify(sql.prepare(`SELECT * FROM ${name} WHERE user_id='owner' ORDER BY 2`).all())).join('\n');
  return {...f, owner, id, rows, successor, linked, state, bootstrap:async () => okay(await owner('bootstrap'))};
}
// [original date, time, amount, status, moved, revision] for a listed or saved slot.
const shape = (o, oldId) => [o.original_date, o.at, o.dose, o.status, o.moved, o.plan_id === oldId ? 'old' : 'new'];
// The saved plan's own slots from a start, as the Plan page projects them: its revisions only, logged slots left out.
function savedSlots(after, planId, start) {
  const own = new Set([planId]);
  for (let p = after.plans.find(v => v.id === planId); p?.replaces_id; p = after.plans.find(v => v.id === p.replaces_id)) own.add(p.replaces_id);
  return planner.occurrences({...after, plans:after.plans.filter(p => own.has(p.id))}, start, start + planner.UPCOMING_DAYS * DAY)
    .filter(o => ['planned', 'skipped'].includes(o.status)).slice(0, plannerUI.NEXT_DOSES_COUNT);
}

test('391a: Next doses is the saved projection for Edit plan, Replace from date and a new plan, and agrees with the curve', async t => {
  const cases = [
    {name:'Edit plan with a dose change from a date', plan:{...PLAN, steps:[{from_date:'2030-03-21', dose:1.2}]}},
    {name:'Edit plan, every 14 days', plan:{...PLAN, interval_days:14}, removed:['2030-03-28']},
    {name:'Replace from date', plan:{...PLAN, steps:[{from_date:'2030-03-21', dose:1.2}]}, from_date:'2030-03-27'},
    {name:'New plan starting in the future', create:{...PLAN, medication_id:'wegovy', start_date:'2030-03-20', steps:[], dose:1.7}},
    {name:'New IU plan with a past start', create:{...PLAN, interval_days:3, start_date:'2030-03-01', steps:[], dose:250}, iu:true},
  ];
  for (const c of cases) {
    const f = await nextFixture(t), linked = f.linked();
    let medicine = null;
    if (c.iu) medicine = (await okay(await f.owner('medications', 'POST', {name:'Example IU medicine', route:'Injection', halfLife:36, tmax:24, F:.4, dose_unit:'IU'}), 201)).id;
    const data = await f.bootstrap(), body = c.create ? {...c.create, ...(medicine ? {medication_id:medicine, dose_unit:'IU'} : {})} : c.plan;
    const draft = planner.validatePlan(body), oldId = c.create ? undefined : f.id, fromDate = c.from_date ?? null, replace = !!c.from_date;
    const list = plannerUI.nextDoses(data, draft, {now:NOW, oldId, fromDate, replace});
    const counted = list.rows.filter(r => r.kind !== 'removed'), lost = list.rows.filter(r => r.kind === 'removed');
    assert.equal(counted.length, 5, c.name);
    assert.deepEqual(lost.map(r => r.o.original_date), c.removed ?? [], c.name);
    assert.equal(list.start, replace ? Date.parse(fromDate + 'T00:00:00Z') : NOW, c.name + ': starts at the cutoff');
    // Save what the editor would send, through the real worker and D1.
    const response = c.create ? await f.owner('plans', 'POST', body) : await f.owner(`plans/${f.id}`, 'PUT', {plan:replace ? plannerUI.replacementDoses(draft, fromDate) : draft, ...(replace ? {from_date:fromDate} : {})});
    assert.equal(response.status, c.create ? 201 : 200, c.name);
    const saved = await response.json(), after = await f.bootstrap();
    assert.deepEqual(counted.map(r => shape(r.o, oldId)), savedSlots(after, saved.id, list.start).map(o => shape(o, oldId)), c.name + ': the list is the saved projection');
    for (const date of c.removed ?? []) assert.equal(planner.occurrences(after, NOW, NOW + 90 * DAY).some(o => o.original_date === date), false, date + ' is gone after the save');
    // The curve draws the same planned doses at the same times and amounts.
    const plot = plannerUI.draftPlot(data, draft, {now:NOW, oldId, fromDate, chartWidth:316}), own = new Set(['draft', ...(oldId ? [oldId] : [])]);
    const last = counted.at(-1).o.at, drawn = plot.planned.filter(o => own.has(o.plan_id) && o.at >= list.start && o.at <= last).map(o => [o.original_date, o.at, o.dose]);
    assert.deepEqual(drawn, counted.filter(r => ['planned', 'moved'].includes(r.kind) && r.o.at <= plot.end).map(r => [r.o.original_date, r.o.at, r.o.dose]), c.name + ': list and curve agree');
    assert.equal(f.linked(), linked, c.name + ': logged and linked rows unchanged');
  }
});

test('391a: list rows read like the Plan page, with the plan unit, the device decimal mark and Change dose from here on each row of the edited schedule', async t => {
  const f = await nextFixture(t), data = await f.bootstrap();
  const draft = planner.validatePlan({...PLAN, steps:[{from_date:'2030-03-21', dose:1.2}]});
  const html = plannerUI.renderNextDoses(data, draft, {now:NOW, oldId:f.id, locale:'da-DK'});
  // plan-tidy-1 (398a item 3): the visible label is "Change from here"; the accessible name is unchanged.
  const button = (date, day) => `<button type="button" data-editor-add="step" data-step-date="${date}" aria-label="Change dose from ${day}">Change from here</button>`;
  assert.equal(html, '<ol class="next-dose-list" aria-labelledby="plan-next-doses-title">' +
    // Item 2: the dose moved from before the edit stays on the earlier revision with its own amount; this editor cannot change it.
    `<li class="next-dose-row" data-next-dose="moved"><p class="next-dose-text"><strong>Thu 14 Mar</strong>, moved to Sat 16 Mar 09:00, 0,8${NBSP}mg</p></li>` +
    `<li class="next-dose-row" data-next-dose="moved"><p class="next-dose-text"><strong>Thu 21 Mar</strong>, moved to Fri 22 Mar 09:00, 1,2${NBSP}mg</p>${button('2030-03-21', 'Thu 21 Mar')}</li>` +
    `<li class="next-dose-row" data-next-dose="skipped"><p class="next-dose-text"><strong>Thu 28 Mar</strong> <span class="next-dose-status">Skipped</span></p>${button('2030-03-28', 'Thu 28 Mar')}</li>` +
    // 4 Apr was logged early: logged slots stay out, as on Upcoming.
    `<li class="next-dose-row" data-next-dose="planned"><p class="next-dose-text"><strong>Thu 11 Apr</strong>, 10:00, 1,2${NBSP}mg</p>${button('2030-04-11', 'Thu 11 Apr')}</li>` +
    `<li class="next-dose-row" data-next-dose="planned"><p class="next-dose-text"><strong>Thu 18 Apr</strong>, 10:00, 1,2${NBSP}mg</p>${button('2030-04-18', 'Thu 18 Apr')}</li></ol>`);
  assert.match(plannerUI.renderNextDoses(data, draft, {now:NOW, oldId:f.id, locale:'en-GB'}), /Thu 11 Apr<\/strong>, 10:00, 1\.2 mg/);
  // A same-day move names only the new time; the 12-hour setting is followed.
  const sameDay = {...data, settings:{...data.settings, time_format:'12'}, occurrence_overrides:data.occurrence_overrides.map(o => o.original_date === '2030-03-21' ? {...o, scheduled_at:'2030-03-21T18:30:00.000Z'} : o)};
  assert.match(plannerUI.renderNextDoses(sameDay, draft, {now:NOW, oldId:f.id, locale:'en-GB'}), /<strong>Thu 21 Mar<\/strong>, moved to 6:30 pm, 1\.2 mg/);
  // IU plans show IU. The draft is on the account's clock, as the editor makes a new plan (plan-zone-1 names any other).
  const iu = {...nextDosesFixture(), choices:[...nextDosesFixture().choices, {id:'custom-iu', name:'Example IU', substance_id:'custom-iu', route:'Injection', dose_unit:'IU', custom:true}]};
  assert.match(plannerUI.renderNextDoses(iu, planner.validatePlan({...PLAN, timezone:iu.settings.timezone, medication_id:'custom-iu', dose_unit:'IU', dose:312.5, steps:[]}), {now:NOW, locale:'da-DK'}), /<strong>Thu 21 Mar<\/strong>, 10:00, 312,5 IU<\/p>/);
  // The editor places the list directly under the Doses list, above the end fields and Save plan, with its heading.
  const editor = plannerUI.renderPlanEditor(data, {plan:data.plans.find(p => p.id === f.id), now:NOW});
  assert.match(editor, /<\/ol><button type="button" data-editor-add="step">New dose from a date<\/button>\s*<section class="next-doses" aria-labelledby="plan-next-doses-title"><h3 id="plan-next-doses-title">Next doses<\/h3><div id="plan-next-doses"><p class="fine">Fill in the schedule to see the next doses\.<\/p><\/div><\/section>\s*<div class="form-grid date-time-grid"><label>End date/);
  assert.ok(editor.indexOf('id="plan-next-doses"') < editor.indexOf(plannerUI.SAVE_BUTTON));
  // The planning coach's plan form shares the editor, the list and the button.
  const coach = coachView.planDialog({...data, view_context:{role:'planning', shared_name:'Alex'}}, {id:f.id}, {now:NOW});
  assert.match(coach, /<h3 id="plan-next-doses-title">Next doses<\/h3><div id="plan-next-doses">/);
  assert.equal(coachView.planningAction({hasAttribute:name => name === 'data-editor-add', dataset:{editorAdd:'step', stepDate:'2030-04-11'}}), true);
  // Phone layout: rows wrap; no fixed widths or nowrap that could scroll a 360 px screen sideways.
  const line = read('../public/styles.css').split('\n').find(l => l.startsWith('.next-doses{'));
  assert.match(line, /\.next-dose-row\{display:flex;flex-wrap:wrap;/); assert.match(line, /\.next-dose-text\{[^}]*min-width:0;overflow-wrap:anywhere\}/);
  assert.doesNotMatch(line, /nowrap|min-width:[1-9]|width:\d+px|vw|vh/);
});

test('391a: moves and skips the save would remove appear by time within the five, are not counted, carry no button and use the notice words', () => {
  const data = nextDosesFixture(), plan = data.plans[0], now = NEXT_DOSES_NOW;
  data.occurrence_overrides.push({plan_id:plan.id, original_date:'2026-01-22', scheduled_at:null, status:'skipped', logged_jab_id:null});
  const draft = editedPlan(plan, {interval_days:10}), {removed} = plannerUI.planCarry(data, draft, {now, oldId:plan.id});
  const notice = plannerUI.saveNoticeText(data, removed, now);
  assert.equal(notice, '3 moved or skipped doses no longer fit the new schedule and will be removed: 4 Dec (moved to 5 Dec), 11 Dec (skipped), 22 Jan 2026 (skipped). Save anyway?');
  const list = plannerUI.nextDoses(data, draft, {now, oldId:plan.id});
  assert.deepEqual(list.rows.map(r => [r.kind, r.o.original_date]), [['removed', '2025-12-04'], ['planned', '2025-12-06'], ['removed', '2025-12-11'], ['planned', '2025-12-16'], ['planned', '2025-12-26'], ['planned', '2026-01-05'], ['planned', '2026-01-15']],
    'Five counted rows; 22 Jan lies after the fifth row, so only the notice names it');
  const html = plannerUI.renderNextDoses(data, draft, {now, oldId:plan.id, locale:'en-GB'});
  const marked = [...html.matchAll(/<li class="next-dose-row" data-next-dose="removed"><p class="next-dose-text"><span>([^<]+)<\/span> <span class="next-dose-status">Will be removed<\/span><\/p><\/li>/g)].map(m => m[1]);
  assert.deepEqual(marked, ['4 Dec (moved to 5 Dec)', '11 Dec (skipped)']);
  for (const text of marked) assert.ok(notice.includes(text), text + ' is worded as in the notice');
  assert.equal((html.match(/>Change from here<\/button>/g) ?? []).length, 5);
  // Nearby case: with nothing removed, no row is marked.
  assert.doesNotMatch(plannerUI.renderNextDoses(data, editedPlan(plan, {}), {now, oldId:plan.id}), /Will be removed/);
});

test('391a: one short line replaces the list until the editor values form a schedule; a schedule with no further dose says so', () => {
  const data = nextDosesFixture(), plan = data.plans[0], now = NEXT_DOSES_NOW;
  const editor = plannerUI.renderPlanEditor({...data, plans:[]}, {now});
  assert.ok(editor.includes(`<div id="plan-next-doses">${plannerUI.NEXT_DOSES_PENDING}</div>`), 'A new plan starts with the line');
  assert.equal(plannerUI.NEXT_DOSES_PENDING, '<p class="fine">Fill in the schedule to see the next doses.</p>');
  // Replace from date needs a replace date that a save accepts (today or later).
  for (const fromDate of [null, '', '2025-11-26']) assert.equal(plannerUI.renderNextDoses(data, editedPlan(plan, {}), {now, oldId:plan.id, replace:true, fromDate}), plannerUI.NEXT_DOSES_PENDING, String(fromDate));
  assert.match(plannerUI.renderNextDoses(data, editedPlan(plan, {}), {now, oldId:plan.id, replace:true, fromDate:'2025-11-27'}), /^<ol class="next-dose-list"/, 'Today is accepted');
  // A valid schedule whose doses all lie before now (no move or skip to remove).
  const logged = {...data, occurrence_overrides:data.occurrence_overrides.filter(o => o.status === 'done')};
  assert.equal(plannerUI.renderNextDoses(logged, editedPlan(plan, {end_date:'2025-11-20'}), {now, oldId:plan.id}), '<p>No dose planned.</p>');
  // app.js shows the same line whenever the form does not read as a plan (the curve shows the reason).
  // i18n-4-1: the same line, in the data's translator (plannerUI.nextDosesPending, whose English is NEXT_DOSES_PENDING).
  // i18n-4-2: the reason is said by its code where the app knows it (sessionUI.errorText), otherwise as its message.
  assert.match(read('../public/app.js'), /catch\(error\)\{host\.textContent=sessionUI\.errorText\(error,i18nOf\(data\)\);if\(next\)next\.innerHTML=plannerUI\.nextDosesPending\(i18nOf\(data\)\);\}/);
});

// The real app.js controller (plan-moves pattern) answered by the real worker and D1.
// Timers are queued and run on demand, so the editor's debounced preview can be awaited.
async function appHarness(f, clock = () => NOW) {
  const worker = createApp({authenticate:async () => ({email:'owner@example.test', verified:true}), now:clock});
  const calls = [], nodes = {}, timers = [];
  const el = () => ({contains() { return true; }, querySelector() { return null; }, innerHTML:'', textContent:'', hidden:false, clientWidth:316, listeners:{}, addEventListener(k, v) { this.listeners[k] = v; }});
  for (const key of ['#app', '#dialog-root', '#message', '#plan-preview', '#plan-error', '#plan-next-doses']) nodes[key] = el();
  const document = {querySelector:s => nodes[s] ?? null, querySelectorAll:() => [], addEventListener() {}}, location = {hash:'#plan'};
  const forwarded = url => url === '/api/bootstrap' || /^\/api\/(?:plans|occurrences|add-jab)(?:[/?]|$)/.test(url);
  const context = createContext({...render, ...dueUI, ...chart, plannerUI, planner, logsUI, logsController, jabController, sessionUI, entryTime, setupUI, editedInstant, parseDecimal, DAY, document, location, BRAND:{name:'Peakfade'}, callbackMessage, intervalsCallbackMessage,
    window:{PeakfadeTheme:{apply() {}}, addEventListener() {}}, Date:class extends Date { static now() { return clock(); } },
    setInterval() {}, setTimeout(fn) { return timers.push(fn); }, clearTimeout(id) { if (id) timers[id - 1] = null; },
    confirm:() => { throw Error('The save notice is in the page, not a native confirm'); }, FormData:FakeFormData,
    fetch:async (url, options = {}) => {
      calls.push([url, options.method ?? 'GET', options.body ? JSON.parse(options.body) : null]);
      return forwarded(url) ? worker.fetch(new Request('https://peakfade.test' + url, {method:options.method ?? 'GET', headers:options.headers, body:options.body}), {DB:f.DB}) : Response.json({saved:true});
    }});
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm, ''), context);
  for (let i = 0; i < 500 && !nodes['#app'].innerHTML.includes('<h1>Plan</h1>'); i++) await new Promise(resolve => setImmediate(resolve));
  assert.match(nodes['#app'].innerHTML, /<h1>Plan<\/h1>/);
  const page = nodes['#app'].listeners, dialogs = nodes['#dialog-root'].listeners;
  const click = (dataset, target, root = page) => root.click({target:{closest:() => ({dataset, hasAttribute:() => false, closest:() => target})}});
  // Run only the timers queued since a mark (the editor preview), never unrelated ones.
  const flush = from => { for (let i = from; i < timers.length; i++) { const fn = timers[i]; timers[i] = null; fn?.(); } };
  const settle = async () => { for (let i = 0; i < 100; i++) await new Promise(resolve => setImmediate(resolve)); };
  return {nodes, page, dialogs, click, flush, settle, timers, writes:() => calls.filter(c => c[1] !== 'GET')};
}
// A plan form fake: the values a browser would submit and the Doses rows the click handler reads.
function planForm(html) {
  const values = formValues(html), focused = [];
  const input = (name, index) => ({name, focus() { focused.push([name, index]); }, setAttribute() {}, get value() { return values[name]?.[index]; }});
  const rows = () => [{dataset:{doseRow:'start'}, querySelector:s => s.includes('[name="dose"]') ? input('dose', 0) : null},
    ...(values.step_date ?? []).map((_, i) => ({dataset:{doseRow:''}, querySelector:s => s === '[name="step_date"]' ? input('step_date', i) : s.includes('step_dose') ? input('step_dose', i) : null}))];
  const button = {disabled:false, hidden:false, textContent:'Save plan', focus() {}, insertAdjacentHTML() {}};
  const form = {id:'plan-form', values, dataset:{}, focused, elements:{medication_id:{value:values.medication_id[0]}}, closest:() => form,
    querySelector:s => s === '[name="start_date"]' ? input('start_date', 0) : s === '[name="dose"]' ? input('dose', 0) : s === '[type="submit"]' ? button : null,
    querySelectorAll:s => s === '[data-dose-row]' ? rows() : []};
  const doses = {added:[], get lastElementChild() { return rows().at(-1); },
    insertAdjacentHTML(where, html) {
      assert.equal(where, 'beforeend'); doses.added.push(html);
      (values.step_date ??= []).push(/name="step_date" value="([^"]*)"/.exec(html)[1]);
      (values.step_dose ??= []).push(/name="step_dose"[^>]*\bvalue="([^"]*)"/.exec(html)?.[1] ?? '');
    }};
  return {form, doses};
}

test('391a: Change dose from here adds a dose row on that slot date, focuses its amount, updates the list once typed, and never adds a duplicate', async t => {
  const f = await nextFixture(t), h = await appHarness(f), saved = f.state(), data = await f.bootstrap();
  await h.click({planEdit:f.id});
  assert.match(h.nodes['#app'].innerHTML, /<h1>Edit plan<\/h1>[\s\S]*<div id="plan-next-doses"><p class="fine">Fill in the schedule to see the next doses\.<\/p><\/div>/);
  const {form, doses} = planForm(h.nodes['#app'].innerHTML);
  h.nodes['#plan-form'] = form; h.nodes['#plan-doses'] = doses;
  const type = () => { const mark = h.timers.length; h.page.input({target:{closest:() => form}}); h.flush(mark); };
  const expected = () => plannerUI.renderNextDoses(data, plannerUI.readPlanFields(new FakeFormData(form), data.settings, data), {now:NOW, oldId:f.id});
  type();
  const first = h.nodes['#plan-next-doses'].innerHTML;
  assert.equal(first, expected(), 'The editor lists the same rows as the shared function');
  assert.match(first, /data-step-date="2030-04-11" aria-label="Change dose from Thu 11 Apr">Change from here<\/button>/);
  // Change dose from here on 11 Apr: a new row with that date, its amount focused.
  await h.click({editorAdd:'step', stepDate:'2030-04-11'}, form);
  assert.deepEqual(doses.added, [plannerUI.stepRow('2030-04-11', '', 'mg', {settings:data.settings, now:NOW})]);
  assert.match(doses.added[0], /<input type="date" name="step_date" value="2030-04-11">[\s\S]*aria-label="Dose from 11 Apr \(mg\)"/);
  assert.deepEqual(form.focused.at(-1), ['step_dose', 1], 'Focus moves to the new row\'s amount field');
  assert.equal(h.nodes['#plan-next-doses'].innerHTML, plannerUI.NEXT_DOSES_PENDING, 'Until the amount is typed the schedule is incomplete');
  // Typing the amount updates the list from that date on.
  form.values.step_dose[1] = '1.5'; type();
  const updated = h.nodes['#plan-next-doses'].innerHTML;
  assert.equal(updated, expected());
  assert.match(updated, /<strong>Thu 11 Apr<\/strong>, 10:00, 1\.5 mg[\s\S]*<strong>Thu 18 Apr<\/strong>, 10:00, 1\.5 mg/);
  assert.match(updated, /<strong>Thu 21 Mar<\/strong>, moved to Fri 22 Mar 09:00, 1 mg/, 'Earlier rows keep their amount');
  // Again on 11 Apr, and on 21 Mar (a saved row): no duplicate, that row's amount is focused instead.
  await h.click({editorAdd:'step', stepDate:'2030-04-11'}, form);
  await h.click({editorAdd:'step', stepDate:'2030-03-21'}, form);
  assert.equal(doses.added.length, 1);
  assert.deepEqual(form.focused.slice(-2), [['step_dose', 1], ['step_dose', 0]]);
  // The first row follows Start date.
  assert.equal(plannerUI.doseInputFor(form, '2030-03-07').name, 'dose'); assert.equal(plannerUI.doseInputFor(form, '2030-03-08'), null);
  // Nothing is sent by showing or using the list.
  assert.deepEqual(h.writes(), []); assert.equal(f.state(), saved);
});

test('391a: an untouched Edit plan with the list shown still saves nothing', async t => {
  const f = await nextFixture(t), h = await appHarness(f), saved = f.state();
  await h.click({planEdit:f.id});
  const {form, doses} = planForm(h.nodes['#app'].innerHTML);
  h.nodes['#plan-form'] = form; h.nodes['#plan-doses'] = doses;
  const mark = h.timers.length; h.page.input({target:{closest:() => form}}); h.flush(mark);
  assert.match(h.nodes['#plan-next-doses'].innerHTML, /^<ol class="next-dose-list"/);
  await h.page.submit({target:form, preventDefault() {}});
  assert.deepEqual(h.writes(), []); assert.equal(h.nodes['#message'].textContent, 'No changes to save.'); assert.equal(f.state(), saved);
});

// Item 2: on Thursday the missed 14 Mar dose is moved to Saturday; the plan is edited on Friday.
const movedOn = list => list.find(o => o.original_date === '2030-03-14');
for (const actor of ['owner', 'coach']) test(`391a item 2: after an Edit plan on Friday by the ${actor === 'owner' ? 'owner' : 'planning coach'}, Thursday's dose moved to Saturday is still planned there with Thursday's amount`, async t => {
  const f = await nextFixture(t), linked = f.linked(), before = f.rows(f.id);
  f.set(FRIDAY);
  for (const [label, plan] of [['dose change', {...PLAN, steps:[{from_date:'2030-03-21', dose:1.2}]}], ['every 14 days', {...PLAN, interval_days:14, steps:[]}]]) {
    const old = f.successor() ?? f.id, response = await f.call(`plans/${old}`, 'PUT', {plan}, {actor});
    assert.equal(response.status, 200, label + ': ' + await response.clone().text());
    const after = await f.bootstrap(), shown = planner.occurrences(after, FRIDAY, FRIDAY + 60 * DAY), kept = movedOn(shown);
    assert.deepEqual([kept.plan_id, kept.status, kept.moved, kept.scheduled_at, kept.dose], [f.id, 'planned', true, '2030-03-16T09:00:00.000Z', .8], label);
    assert.equal(shown.filter(o => o.original_date === '2030-03-14').length, 1, label + ': shown once');
    assert.deepEqual(f.rows(f.id), before, label + ': the first revision keeps its rows');
    assert.equal(f.linked(), linked, label + ': logged and linked rows unchanged');
    // The edit's response, editor list and curve agree with it.
    assert.ok(plannerUI.graphData(after, FRIDAY, FRIDAY + 30 * DAY).planned.some(o => o.original_date === '2030-03-14' && o.at === Date.parse('2030-03-16T09:00:00Z') && o.dose === .8));
  }
  // On Saturday it waits like any planned dose and is logged on its own slot.
  const saturday = Date.parse('2030-03-16T10:00:00Z'); f.set(saturday);
  assert.deepEqual(dueOccurrences(await f.bootstrap(), saturday).map(o => [o.id, o.dose]), [[`${f.id}:2030-03-14`, .8]]);
  if (actor === 'owner') {
    await okay(await f.owner(`occurrences/${f.id}:2030-03-14`, 'POST', {jab:{...JAB, occurred_at:'2030-03-16T09:05:00.000Z'}}), 201);
    const logged = movedOn(planner.occurrences(await f.bootstrap(), NOW, saturday + 30 * DAY));
    assert.deepEqual([logged.plan_id, logged.status, logged.scheduled_at], [f.id, 'done', '2030-03-16T09:00:00.000Z']);
  }
});

test('391a item 2: the editor list, curve and notice show the moved dose as the save keeps it; the notice never names it', async t => {
  const f = await nextFixture(t); f.set(FRIDAY);
  const data = await f.bootstrap();
  for (const change of [{steps:[{from_date:'2030-03-21', dose:1.2}]}, {interval_days:14, steps:[]}, {interval_days:10}]) {
    const draft = planner.validatePlan({...PLAN, ...change}), carry = plannerUI.planCarry(data, draft, {now:FRIDAY, oldId:f.id});
    assert.equal(carry.removed.some(o => o.original_date === '2030-03-14'), false, JSON.stringify(change));
    const row = plannerUI.nextDoses(data, draft, {now:FRIDAY, oldId:f.id}).rows[0];
    assert.deepEqual([row.kind, row.o.original_date, row.o.at, row.o.dose, row.change], ['moved', '2030-03-14', Date.parse('2030-03-16T09:00:00Z'), .8, false], JSON.stringify(change));
    assert.ok(plannerUI.draftPlot(data, draft, {now:FRIDAY, oldId:f.id, chartWidth:316}).planned.some(o => o.original_date === '2030-03-14' && o.at === row.o.at && o.dose === .8));
  }
});

test('391a item 2: a later move, Overview, the plan line and reminders treat the kept dose as planned; deleting the plan ends it', async t => {
  const f = await nextFixture(t), linked = f.linked(); f.set(FRIDAY);
  assert.equal((await f.owner(`plans/${f.id}`, 'PUT', {plan:{...PLAN, steps:[{from_date:'2030-03-21', dose:1.2}]}})).status, 200);
  const next = f.successor(), after = await f.bootstrap();
  assert.match(plannerUI.renderNext(after, FRIDAY), new RegExp(`Next dose: 0\\.8${NBSP}mg Ozempic[\\s\\S]*Sat 16 Mar 09:00`));
  assert.match(plannerUI.renderPlanLine(after, FRIDAY), new RegExp(`Next planned dose: <strong>0\\.8${NBSP}mg Ozempic</strong>, Sat 16 Mar 09:00`));
  // Reminders come from the first revision, which still holds the dose.
  const snapshot = async () => { const state = await plannerState(f.DB, 'owner'), plan = state.plans.find(p => p.id === f.id);
    return {plan:{...plan, user_id:'owner'}, overrides:state.occurrence_overrides.filter(o => o.plan_id === f.id), root:f.id, prefs:{enabled:1, lead_minutes:0, again:0, enabled_at:0}, schedule:{enabled:1}}; };
  assert.deepEqual((await snapshot()).plan.active, 1);
  assert.deepEqual(reminderCandidates(await snapshot(), FRIDAY).map(e => [e.kind, e.original_date, e.scheduled_at]), [['reminder', '2030-03-14', Date.parse('2030-03-16T09:00:00Z')]]);
  // It can be moved again, also later than the edit (the first revision owns the slot).
  assert.equal((await f.owner(`occurrences/${f.id}:2030-03-14`, 'PUT', {action:'move', date:'2030-03-17', time:'08:00'})).status, 200);
  assert.equal(movedOn(planner.occurrences(await f.bootstrap(), FRIDAY, FRIDAY + 9 * DAY)).scheduled_at, '2030-03-17T08:00:00.000Z');
  // Nearby case: a slot the first revision does not own (28 Mar, after the cutoff) still cannot move there.
  assert.equal((await f.owner(`occurrences/${f.id}:2030-03-28`, 'PUT', {action:'move', date:'2030-03-29', time:'08:00'})).status, 404);
  // Deleting a plan whose kept dose is already past ends nothing else.
  const state = await plannerState(f.DB, 'owner');
  assert.deepEqual(endKeptMoves(f.DB, 'owner', state, state.plans.find(p => p.id === next), '2030-03-18T00:00:00.000Z'), []);
  // Delete plan on Friday: the plan's future ends as a whole, the kept dose too.
  assert.equal((await f.owner(`plans/${next}`, 'DELETE')).status, 200);
  const deleted = await f.bootstrap();
  assert.equal(planner.occurrences(deleted, FRIDAY, FRIDAY + 60 * DAY).some(o => o.status === 'planned'), false);
  assert.deepEqual(deleted.plans.map(p => [p.id === f.id ? 'first' : 'second', p.active]).sort(), [['first', 0], ['second', 0]]);
  assert.deepEqual(reminderCandidates(await snapshot(), FRIDAY), []);
  assert.equal((await f.owner(`occurrences/${f.id}:2030-03-14`, 'PUT', {action:'move', date:'2030-03-18', time:'08:00'})).status, 404, 'An ended plan keeps no moved dose');
  assert.equal(f.rows(f.id).find(r => r[0] === '2030-03-14')[1], '2030-03-17T08:00:00.000Z', 'Its history row stays');
  assert.equal(f.linked(), linked);
});

// API fixture: weekly from Mon 16 Nov 2026 09:00 Copenhagen, now 16 Nov 12:00 UTC.
// The missed 16 Nov dose was moved to Tue 17 Nov 10:00 before the update.
const ACROSS = "INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) VALUES('owner','plan','2026-11-16','2026-11-17T09:00:00.000Z','planned',NULL),('owner','plan','2026-11-30',NULL,'skipped',NULL)";
const apiRows = (f, planId) => f.db.sqlite.prepare('SELECT original_date,scheduled_at,status,logged_jab_id FROM occurrence_overrides WHERE plan_id=? ORDER BY original_date').all(planId).map(r => [r.original_date, r.scheduled_at, r.status, r.logged_jab_id]);
async function keptOnApi(f) {
  const state = await plannerState(f.db, 'owner'), shown = planner.occurrences(state, f.now(), f.now() + 30 * DAY);
  return shown.filter(o => o.original_date === '2026-11-16').map(o => [o.plan_id, o.status, o.scheduled_at, o.dose]);
}
test('391a item 2: an API plan update keeps the dose moved past the update time at its moved time and does not list it as removed', async t => {
  const f = writeFixture(t), sql = f.db.sqlite; sql.exec(ACROSS);
  const key = (await f.key('owner', {can_write:true})).key, before = apiRows(f, 'plan'), jabs = JSON.stringify(sql.prepare('SELECT * FROM jabs').all());
  const r = await f.save(key, 'records/plans/plan', {plan:{...planned, dose:2}}, {method:'PUT', id:intent(f.now()), token:await f.version(key)});
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.removed_overrides, []);
  assert.deepEqual(await keptOnApi(f), [['plan', 'planned', '2026-11-17T09:00:00.000Z', 1]]);
  assert.deepEqual(apiRows(f, 'plan'), before); assert.equal(JSON.stringify(sql.prepare('SELECT * FROM jabs').all()), jabs);
});
test('391a item 2: an MCP save_record plan update keeps it the same way', async t => {
  const f = await mcpFixture(t), sql = f.db.sqlite; sql.exec(ACROSS);
  const k = await f.key('owner', {...allRights, name:'Agent'});
  const data = keyOK(await f.tool(k.key, 'save_record', {type:'plans', action:'update', id:'plan', record:{plan:{...planned, interval_days:14, dose:2}}, idempotency_key:intent(f.now()), expected_version:await f.version(k.key)}));
  assert.deepEqual(data.removed_overrides, []);
  assert.deepEqual(await keptOnApi(f), [['plan', 'planned', '2026-11-17T09:00:00.000Z', 1]]);
});

// Item 3: Log dose with Repeat every 14 days on Thu 14 Mar 12:00 starts a series on 28 Mar and replaces the plan from 28 Mar.
// Extra rows: 21 Mar is moved across that cutoff (to Fri 29 Mar), 11 Apr is moved to 12 Apr, 18 Apr is skipped.
const REPEAT_ROWS = [['2030-03-21', {action:'move', date:'2030-03-29', time:'09:00'}], ['2030-04-11', {action:'move', date:'2030-04-12', time:'08:00'}], ['2030-04-18', {action:'skip'}]];
const repeat = {jab:{...JAB, occurred_at:new Date(NOW).toISOString()}, repeat_days:14};
test('391a item 3: Log dose with Repeat carries the moves and skips that fit, keeps the move across the cutoff, and the client names the same removed rows', async t => {
  const f = await nextFixture(t, REPEAT_ROWS), linked = f.linked(), before = f.rows(f.id), data = await f.bootstrap();
  const client = jabController.repeatRemoved(data, repeat, NOW);
  assert.deepEqual(client.map(o => [o.original_date, o.status]), [['2030-04-18', 'skipped']]);
  assert.equal(plannerUI.saveNoticeText(data, client, NOW), '1 skipped dose no longer fits the new schedule and will be removed: 18 Apr. Save anyway?');
  assert.equal((await f.owner('add-jab', 'POST', repeat)).status, 201);
  const next = f.successor(), plan = {...f.DB.sqlite.prepare('SELECT valid_from_at,start_date,local_time,interval_days FROM plans WHERE id=?').get(next)};
  assert.deepEqual(plan, {valid_from_at:'2030-03-28T00:00:00.000Z', start_date:'2030-03-28', local_time:'12:00', interval_days:14});
  assert.deepEqual(f.rows(next), [['2030-03-28', null, 'skipped', null], ['2030-04-11', '2030-04-12T08:00:00.000Z', 'planned', null]], 'Carried in the same save: the skip and the move that still fit');
  assert.deepEqual(f.rows(f.id), before, 'The old revision keeps every row');
  const shown = planner.occurrences(await f.bootstrap(), NOW, NOW + 60 * DAY), on = date => shown.filter(o => o.original_date === date).map(o => [o.plan_id === f.id ? 'old' : 'new', o.status, o.scheduled_at, o.dose]);
  assert.deepEqual(on('2030-03-21'), [['old', 'planned', '2030-03-29T09:00:00.000Z', 1]], 'Item 2: moved across the cutoff, kept with its amount');
  assert.deepEqual(on('2030-04-11'), [['new', 'planned', '2030-04-12T08:00:00.000Z', .8]]);
  assert.deepEqual(on('2030-04-18'), [], 'Removed');
  assert.deepEqual(on('2030-04-04').map(r => r.slice(0, 2)), [['old', 'done']], 'The early-logged slot stays logged on the old revision, never planned again');
  assert.equal(JSON.parse(f.linked())[0].length, JSON.parse(linked)[0].length, 'No logged or linked row added or changed');
  assert.deepEqual(JSON.parse(f.linked())[0], JSON.parse(linked)[0]);
});

test('391a item 3: a concurrent move between read and save stops Log dose with Repeat with a conflict; nothing is saved', async t => {
  const f = await nextFixture(t, REPEAT_ROWS), saved = f.state();
  let injected = 0;
  const DB = {prepare:f.DB.prepare, sqlite:f.DB.sqlite, batch:statements => {
    if (!injected && statements.some(s => s.sql?.startsWith('UPDATE plans SET valid_until_at'))) { injected++; f.DB.sqlite.prepare("UPDATE occurrence_overrides SET scheduled_at='2030-04-13T08:00:00.000Z' WHERE plan_id=? AND original_date='2030-04-11'").run(f.id); }
    return f.DB.batch(statements);
  }};
  const worker = createApp({authenticate:async () => ({email:'owner@example.test', verified:true}), now:() => NOW});
  const response = await worker.fetch(new Request('https://peakfade.test/api/add-jab', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(repeat)}), {DB});
  assert.equal(injected, 1); assert.equal(response.status, 409, await response.clone().text());
  assert.equal(f.successor(), undefined);
  assert.equal(f.state(), saved.replace('"scheduled_at":"2030-04-12T08:00:00.000Z"', '"scheduled_at":"2030-04-13T08:00:00.000Z"'), 'Only the concurrent move landed');
});

// The Log dose dialog fake: the values a browser would submit and the parts its handlers touch.
function jabDialog(values) {
  const listeners = {}, notice = {html:null, focused:false};
  const stub = () => ({hidden:false, textContent:'', innerHTML:'', dataset:{}, disabled:false, addEventListener() {}, setAttribute() {}});
  const button = {disabled:false, hidden:false, textContent:'Log dose', focused:0, insertAdjacentHTML(where, html) { assert.equal(where, 'beforebegin'); notice.html = html; }, focus() { this.focused++; }};
  const parts = {'.repeat-jab':stub(), '#repeat-plan':stub(), '#jab-error':stub()};
  const form = {values, dataset:{}, closest:() => form, addEventListener(k, fn) { (listeners[k] ??= []).push(fn); }, querySelectorAll:() => [],
    querySelector:s => s === '[type="submit"]' ? button : s === '[data-plan-save-notice]' ? (notice.html ? {remove() { notice.html = null; }, focus() { notice.focused = true; }} : null) : parts[s] ?? null,
    requestSubmit() { form.pending = Promise.all((listeners.submit ?? []).map(fn => fn({currentTarget:form, preventDefault() {}}))); }};
  const dialog = {open:false, showModal() { dialog.open = true; }, close() { dialog.open = false; }, addEventListener() {},
    querySelector:s => s === 'form' ? form : ['[name="medication_id"]', '[name="dose"]', '[data-action="close"]'].includes(s) ? stub() : null};
  return {dialog, form, button, notice, parts, listeners, submit:async () => { form.requestSubmit(); await form.pending; }, input:() => (listeners.input ?? []).forEach(fn => fn({}))};
}
test('391a item 3: the Log dose dialog shows the save notice before saving; Cancel changes nothing; Save anyway saves once', async t => {
  const f = await nextFixture(t, REPEAT_ROWS), h = await appHarness(f), saved = f.state(), linked = f.linked();
  // jab-controller.js runs as a real module here, outside the VM: it reads the same form fake.
  const RealFormData = globalThis.FormData; globalThis.FormData = FakeFormData; t.after(() => { globalThis.FormData = RealFormData; });
  const d = jabDialog({medication_id:'ozempic', dose:'0.8', date:'2030-03-14', time:'12:00', timezone:'UTC', site_id:'site', pain:'', notes:'', vial_id:'', repeat_days:'14'});
  h.nodes['#jab-dialog'] = d.dialog;
  await h.click({dayLog:'2030-03-14'});
  assert.equal(d.dialog.open, true); assert.match(h.nodes['#dialog-root'].innerHTML, /id="jab-dialog"/);
  const text = '1 skipped dose no longer fits the new schedule and will be removed: 18 Apr. Save anyway?';
  await d.submit();
  assert.match(d.parts['#repeat-plan'].innerHTML, /Replaces your current plan for this medicine from 28 Mar/);
  assert.ok(d.notice.html?.includes(`<p id="plan-save-notice-text">${text}</p>`), `${d.notice.html} | ${d.parts['#jab-error'].textContent} | ${h.nodes['#message'].textContent}`);
  assert.match(d.notice.html, /data-plan-save="anyway"[^>]*>Save anyway<\/button><button type="button" data-plan-save="cancel">Cancel<\/button>/);
  assert.deepEqual([d.button.hidden, d.button.disabled, d.notice.focused], [true, false, true]);
  assert.deepEqual(h.writes(), [], 'Nothing is sent before the answer'); assert.equal(f.state(), saved);
  // Cancel: the dialog stays open with its values; nothing is saved.
  await h.click({planSave:'cancel'}, d.form, h.dialogs);
  assert.deepEqual([d.notice.html, d.button.hidden, d.button.focused, d.form.dataset.saveAnyway, d.dialog.open], [null, false, 1, undefined, true]);
  assert.deepEqual(h.writes(), []); assert.equal(f.state(), saved);
  // A change closes the notice; asking again shows it again; Save anyway sends once.
  await d.submit(); assert.ok(d.notice.html); d.input(); assert.equal(d.notice.html, null, 'Any change closes the notice');
  await d.submit(); assert.ok(d.notice.html.includes(text));
  await h.click({planSave:'anyway'}, d.form, h.dialogs); await d.form.pending; await h.settle();
  assert.deepEqual(h.writes().map(c => [c[0], c[1], c[2].repeat_days]), [['/api/add-jab', 'POST', 14]]);
  assert.equal(d.dialog.open, false);
  assert.deepEqual(f.rows(f.successor()), [['2030-03-28', null, 'skipped', null], ['2030-04-11', '2030-04-12T08:00:00.000Z', 'planned', null]]);
  assert.deepEqual(JSON.parse(f.linked())[0], JSON.parse(linked)[0], 'Logged and linked rows unchanged');
  // Nearby case: without Repeat nothing is replaced and no notice shows.
  assert.deepEqual(jabController.repeatRemoved(await f.bootstrap(), {jab:repeat.jab, repeat_days:null}, NOW), []);
});

test('391a item 3: a planned first dose with Repeat (the API and MCP plan action since 438a) is the user\'s own entry; a move or skip on that date is not carried onto it but listed', () => {
  const data = nextDosesFixture(), plan = data.plans[0], now = NEXT_DOSES_NOW;
  // Plan dose on Thu 11 Dec 17:00 with Repeat every 7 days: the old 11 Dec skip would otherwise skip the new dose.
  const body = {jab:{occurred_at:'2025-12-11T16:00:00.000Z', timezone:'Europe/Copenhagen', medication_id:'ozempic', dose:1.2, site_id:null, notes:''}, repeat_days:7};
  // 438a: Log dose never plans, so the app refuses that first dose before any notice.
  assert.throws(() => jabController.repeatRemoved(data, body, now), {message:FUTURE_LOG_ERROR});
  // The planned branch server/add-jab.js keeps for the plan action: the same carry as repeatRemoved, with the planned flow.
  const flow = jabFlow(body.jab, 7, data.settings, now, {plan:true}), {from} = plannerUI.planCarry(data, flow.plan, {now, oldId:plan.id, fromDate:repeatReplacementDate(flow, data.settings, plan)});
  assert.deepEqual(repeatCarry(plan, flow, 'draft', data.occurrence_overrides, Date.parse(from)).removed.map(o => [o.original_date, o.status]), [['2025-12-11', 'skipped']]);
  // Logged now: every 10 days (series from 7 Dec) has no 11 Dec slot; every 7 days (from 4 Dec) carries both rows as ordinary later slots.
  assert.deepEqual(jabController.repeatRemoved(data, repeatBody(now), now).map(o => o.original_date), ['2025-12-11']);
  assert.deepEqual(jabController.repeatRemoved(data, {...repeatBody(now), repeat_days:7}, now), []);
  assert.equal(plan.id, 'sample-weekly-plan');
});

// API and MCP: Log dose with Repeat every 14 days on Mon 16 Nov replaces the plan from 30 Nov.
// 16 Nov is logged and linked; 23 Nov moved across the cutoff to Wed 2 Dec; 30 Nov and 7 Dec skipped.
const REPEAT_API_ROWS = "INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) VALUES('owner','plan','2026-11-16',NULL,'done','dose'),('owner','plan','2026-11-23','2026-12-02T09:00:00.000Z','planned',NULL),('owner','plan','2026-11-30',NULL,'skipped',NULL),('owner','plan','2026-12-07',NULL,'skipped',NULL)";
const removedSkip = [{occurrence_id:'plan:2026-12-07', original_date:'2026-12-07', kind:'skipped'}];
const repeatApi = {action:'log_and_plan', jab:{...apiDose, notes:''}, repeat_days:14, replace_plan_id:'plan'};
function assertRepeatSaved(f) {
  const sql = f.db.sqlite, next = sql.prepare("SELECT id FROM plans WHERE replaces_id='plan'").get().id;
  assert.deepEqual(apiRows(f, next), [['2026-11-30', null, 'skipped', null]]);
  assert.deepEqual(apiRows(f, 'plan')[0], ['2026-11-16', null, 'done', 'dose'], 'The linked row is untouched');
  return next;
}
test('391a item 3: API dose-actions log_and_plan carries the same way and returns the removed list additively, also on replay', async t => {
  const f = writeFixture(t), sql = f.db.sqlite; sql.exec(REPEAT_API_ROWS);
  const key = (await f.key('owner', {can_write:true})).key, id = intent(f.now()), token = await f.version(key);
  const r = await f.save(key, 'dose-actions', repeatApi, {id, token});
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.saved, true);
  assert.deepEqual(r.body.removed_overrides, removedSkip);
  assertRepeatSaved(f);
  const state = await plannerState(f.db, 'owner'), kept = planner.occurrences(state, f.now(), f.now() + 30 * DAY).filter(o => o.original_date === '2026-11-23');
  assert.deepEqual(kept.map(o => [o.plan_id, o.status, o.scheduled_at, o.dose]), [['plan', 'planned', '2026-12-02T09:00:00.000Z', 1]], 'Item 2 inside item 3');
  const replay = await f.save(key, 'dose-actions', repeatApi, {id, token});
  assert.deepEqual([replay.status, replay.body.replayed, replay.body.removed_overrides], [200, true, removedSkip]);
  // Nearby case: a repeat for a medicine with no current plan replaces nothing and has no such field.
  const plain = await f.save(key, 'dose-actions', {action:'log_and_plan', jab:{...apiDose, medication_id:'wegovy', notes:''}, repeat_days:14}, {token:r.body.expected_version});
  assert.equal(plain.status, 200, JSON.stringify(plain.body)); assert.equal(Object.hasOwn(plain.body, 'removed_overrides'), false);
});
test('391a item 3: MCP save_record dose_action returns the same removed list', async t => {
  const f = await mcpFixture(t), sql = f.db.sqlite; sql.exec(REPEAT_API_ROWS);
  const k = await f.key('owner', {...allRights, name:'Agent'});
  const data = keyOK(await f.tool(k.key, 'save_record', {type:'dose_action', record:repeatApi, idempotency_key:intent(f.now()), expected_version:await f.version(k.key)}));
  assert.deepEqual(data.removed_overrides, removedSkip);
  assertRepeatSaved(f);
});

test('391a: plan change history hides "Later doses" on a side that has none and keeps a non-empty one unchanged', async t => {
  const f = noteFixture(t), owner = (path, method = 'GET', body) => f.call(path, method, body, {actor:'owner'});
  const id = (await okay(await owner('plans', 'POST', {...PLAN, steps:[]}), 201)).id;
  await okay(await owner(`plans/${id}`, 'PUT', {plan:{...PLAN, steps:[{from_date:'2030-03-21', dose:1}]}}));
  const second = f.DB.sqlite.prepare('SELECT id FROM plans WHERE replaces_id=?').get(id).id;
  await okay(await owner(`plans/${second}`, 'PUT', {plan:{...PLAN, steps:[{from_date:'2030-03-21', dose:1}, {from_date:'2030-04-04', dose:1.2}]}}));
  const data = await okay(await owner('bootstrap')), page = await okay(await owner('coach-changes'));
  const edits = page.events.filter(e => e.entity_kind === 'plan' && e.action === 'edited').sort((a, b) => a.occurred_at - b.occurred_at || (a.entity_id === second ? -1 : 1));
  assert.equal(edits.length, 2);
  const sides = event => historyPanel({...data, change_history:{events:[event]}}).match(/<h4>Before<\/h4>([\s\S]*?)<h4>After<\/h4>([\s\S]*?)(?:<\/details>|$)/).slice(1);
  const later = side => [...side.matchAll(/<dt>Later doses<\/dt><dd class="notes">([^<]*)<\/dd>/g)].map(m => m[1].replaceAll(NBSP, ' '));
  const [first, next] = [edits.find(e => e.entity_id === second), edits.find(e => e.entity_id !== second)];
  assert.deepEqual(sides(first).map(later), [[], ['21 Mar 2030: 1 mg']], 'No empty line on the side without later doses');
  assert.deepEqual(sides(next).map(later), [['21 Mar 2030: 1 mg'], ['21 Mar 2030: 1 mg; 4 Apr 2030: 1.2 mg']], 'Non-empty lines unchanged');
  assert.doesNotMatch(historyPanel({...data, change_history:{events:edits}}), /<dt>Later doses<\/dt><dd class="notes"><\/dd>/);
});

test('plan-next-doses-1 previews: seven standalone pages show Next doses, Change dose from here, Replace from date, the kept move, the Log dose notice and history', () => {
  const root = new URL('../../previews/', import.meta.url), themes = ['light', 'dark', 'light', 'light', 'light', 'dark', 'light'], widths = [390, 390, 360, 390, 390, 390, 360];
  const pages = NEXT_DOSES_PAGES.map((name, i) => {
    const html = readFileSync(new URL(name + '.html', root), 'utf8');
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1, name);
    assert.ok(html.includes(`<html lang="en" data-theme="${themes[i]}">`), name);
    assert.ok(html.includes(`--preview-width:${widths[i]}px`), name);
    assert.doesNotMatch(html, /<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i, name);
    assert.match(html, /Synthetic preview/, name);
    return html.split('<body>')[1];
  });
  const rows = page => [...page.matchAll(/<li class="next-dose-row" data-next-dose="(\w+)"><p class="next-dose-text">([\s\S]*?)<\/p>(<button[^>]*>Change from here<\/button>)?<\/li>/g)].map(m => [m[1], m[2].replace(/<[^>]+>/g, '').replaceAll(NBSP, ' '), !!m[3]]);
  // 01: five rows with a carried move and a carried skip, each with Change dose from here.
  assert.match(pages[0], /<h1>Edit plan<\/h1>/);
  assert.deepEqual(rows(pages[0]), [['planned', 'Thu 27 Nov, 17:00, 1.2 mg', true], ['moved', 'Thu 4 Dec, moved to Fri 5 Dec 08:00, 1.2 mg', true], ['skipped', 'Thu 11 Dec Skipped', true], ['planned', 'Thu 18 Dec, 17:00, 1.2 mg', true], ['planned', 'Thu 25 Dec, 17:00, 1.2 mg', true]]);
  assert.match(pages[0], /aria-label="Change dose from Thu 4 Dec">Change from here/);
  assert.match(pages[0], /<label class="dose-date">From<input type="date" name="step_date" value="2025-11-27">/, 'The plan has a dose change from a date');
  // 02: every 10 days; the new dates and both rows marked, plus the save notice.
  assert.match(pages[1], /name="interval_days" type="number" min="1" max="90" value="10"/);
  assert.deepEqual(rows(pages[1]).map(r => r.slice(0, 2)), [['removed', '4 Dec (moved to 5 Dec) Will be removed'], ['planned', 'Sat 6 Dec, 17:00, 1.2 mg'], ['removed', '11 Dec (skipped) Will be removed'], ['planned', 'Tue 16 Dec, 17:00, 1.2 mg'], ['planned', 'Fri 26 Dec, 17:00, 1.2 mg'], ['planned', 'Mon 5 Jan 2026, 17:00, 1.2 mg'], ['planned', 'Thu 15 Jan 2026, 17:00, 1.2 mg']]);
  assert.ok(pages[1].includes('<p id="plan-save-notice-text">2 moved or skipped doses no longer fit the new schedule and will be removed: 4 Dec (moved to 5 Dec), 11 Dec (skipped). Save anyway?</p>'));
  assert.match(pages[1], /data-plan-save="cancel">Cancel<\/button><\/div><\/section><button class="primary" type="submit" hidden>Save plan<\/button>/);
  // 03: the new row from 11 Dec in the Doses list, its amount focused, the list updated from 11 Dec on.
  assert.match(pages[2], /<li class="dose-row" data-dose-row><label class="dose-date">From<input type="date" name="step_date" value="2025-12-11"><\/label><label class="dose-amount">Dose \(mg\)<input type="text" inputmode="decimal" name="step_dose" data-preview-focus autocomplete="off" value="1.5" aria-label="Dose from 11 Dec \(mg\)"><\/label><button type="button" data-editor-remove aria-label="Remove dose from 11 Dec">Remove<\/button><\/li><\/ol>/);
  assert.equal((pages[2].match(/data-preview-focus/g) ?? []).length, 1);
  assert.ok(readFileSync(new URL(NEXT_DOSES_PAGES[2] + '.html', root), 'utf8').includes('[data-preview-focus]{outline:2px solid var(--accent);outline-offset:3px}'));
  assert.deepEqual(rows(pages[2]).map(r => r[1]), ['Thu 27 Nov, 17:00, 1.2 mg', 'Thu 4 Dec, moved to Fri 5 Dec 08:00, 1.2 mg', 'Thu 11 Dec Skipped', 'Thu 18 Dec, 17:00, 1.5 mg', 'Thu 25 Dec, 17:00, 1.5 mg']);
  // 04: Replace from date 10 Dec; the list starts at the replace date.
  assert.match(pages[3], /<h1>Replace plan<\/h1>[\s\S]*<input name="from_date" type="date" value="2025-12-10" required>/);
  assert.deepEqual(rows(pages[3]).map(r => r[1]), ['Thu 11 Dec Skipped', 'Thu 18 Dec, 17:00, 1.2 mg', 'Thu 25 Dec, 17:00, 1.2 mg', 'Thu 1 Jan 2026, 17:00, 1.2 mg', 'Thu 8 Jan 2026, 17:00, 1.2 mg']);
  // 05: the Plan page after Friday's edit; Thursday's dose moved to Saturday is listed first, with Thursday's 1.2 mg.
  assert.match(pages[4], /<h1>Plan<\/h1>[\s\S]*Earlier revision/);
  assert.match(pages[4], /<h2>Upcoming<\/h2><article class="occurrence-row" data-compact-entry><div class="entry-content"><div class="entry-heading"><strong class="entry-subject">Ozempic · <span class="entry-unit">1\.2 mg<\/span><\/strong><span class="entry-date">29 Nov 2025, 10:00<\/span><span class="entry-status muted">Moved from Thu 27 Nov<\/span>/);
  assert.match(pages[4], /entry-unit">1\.4 mg<\/span><\/strong><span class="entry-date">5 Dec 2025, 08:00<\/span><span class="entry-status muted">Moved from Thu 4 Dec<\/span>/);
  const across = savedEdit(movedAcrossFixture(), MOVED_ACROSS_CHANGE, MOVED_ACROSS_NOW);
  assert.deepEqual(across.carried.map(o => o.original_date), ['2025-12-04', '2025-12-11'], 'The page is the state a save leaves');
  // 06: Log dose with Repeat every 10 days, the notice in place of the Log dose button.
  assert.match(pages[5], /name="repeat_days"[^>]*value="10">[\s\S]*Replaces your current plan for this medicine from 7 Dec/);
  assert.ok(pages[5].includes('<p id="plan-save-notice-text">2 moved or skipped doses no longer fit the new schedule and will be removed: 11 Dec (skipped), 18 Dec (moved to 19 Dec). Save anyway?</p>'));
  assert.match(pages[5], /data-plan-save="cancel">Cancel<\/button><\/div><\/section><button class="primary full" type="submit" hidden>Log dose<\/button>/);
  assert.deepEqual(jabController.repeatRemoved(repeatFixture(), repeatBody(NEXT_DOSES_NOW), NEXT_DOSES_NOW).map(o => o.original_date), ['2025-12-11', '2025-12-18']);
  // 07: history; the before side has no later doses and shows no such line.
  assert.match(pages[6], /<details open><summary>Change details<\/summary><h4>Before<\/h4><dl><dt>Dose \(mg\)<\/dt><dd class="notes">0\.8<\/dd><dt>Revision starts<\/dt>[\s\S]*?<h4>After<\/h4><dl><dt>Dose \(mg\)<\/dt><dd class="notes">0\.8<\/dd><dt>Later doses<\/dt><dd class="notes">11 Apr 2030: 1 mg<\/dd>/);
  assert.equal((pages[6].match(/<dt>Later doses<\/dt>/g) ?? []).length, 1);
  assert.equal(REPLACE_FROM, '2025-12-10');
});

// dose-plans-1 (Glemway/CagriSema step 6, PLAN CP7), with the switch on (test/combination-fixture.mjs glemwayPlanAccount): a
// weekly Glemway plan on Tuesdays at 09:00 (1.7, then 2.4 from 15 Dec) whose doses of 10 Nov to 1 Dec are logged from the
// plan (linked), 8 Dec is moved to Wed 9 Dec 18:00 and 15 Dec is skipped; seen on Wed 2 Dec 2026 at 13:00 in Copenhagen.
// Each injection is one occurrence wherever it is listed, its dose as on the pen, never a sum.
const pair = n => `${n}${NBSP}mg/${n}${NBSP}mg`, parts = n => `<ul class="entry-details muted dose-parts"><li>Semaglutide ${n}${NBSP}mg</li><li>Cagrilintide ${n}${NBSP}mg</li></ul>`;
test('dose-plans-1: Glemway occurrences, linked, moved and skipped: one occurrence per injection; projections per line', async t => {
  const {data} = await glemwayPlanAccount(t);
  const all = planner.occurrences(data, Date.parse('2026-11-09T00:00:00Z'), Date.parse('2026-12-31T00:00:00Z'));
  assert.deepEqual(all.map(o => [o.original_date, o.status, o.moved, !!o.logged_jab_id, o.dose, o.medication_id]), [
    ['2026-11-10', 'done', false, true, 1.7, 'glemway'], ['2026-11-17', 'done', false, true, 1.7, 'glemway'], ['2026-11-24', 'done', false, true, 1.7, 'glemway'], ['2026-12-01', 'done', false, true, 1.7, 'glemway'],
    ['2026-12-08', 'planned', true, false, 1.7, 'glemway'], ['2026-12-15', 'skipped', false, false, 2.4, 'glemway'], ['2026-12-22', 'planned', false, false, 2.4, 'glemway'], ['2026-12-29', 'planned', false, false, 2.4, 'glemway']]);
  assert.deepEqual(data.jabs.map(j => j.occurred_at).sort(), LINKED_DATES.map(day => `${day}T08:05:00.000Z`), 'One logged dose for each linked injection');
  // The projection: the moved dose at its new time, no skipped dose; each injection feeds both lines with its own amount.
  assert.deepEqual(planner.projectedJabs(data, PLAN_NOW, PLAN_NOW + 40 * DAY).map(o => [o.original_date, new Date(o.at).toISOString(), o.dose]),
    [['2026-12-08', '2026-12-09T17:00:00.000Z', 1.7], ['2026-12-22', '2026-12-22T08:00:00.000Z', 2.4], ['2026-12-29', '2026-12-29T08:00:00.000Z', 2.4]]);
  const g = plannerUI.graphData(data, PLAN_NOW, PLAN_NOW + 40 * DAY);
  assert.deepEqual(g.substances.map(s => s.name), ['Semaglutide (CagriSema)', 'Cagrilintide (CagriSema)']);
  assert.deepEqual(g.planned.map(j => [j.event_id.slice(-10), j.substance, j.dose]), [['2026-12-08', 'semaglutide', 1.7], ['2026-12-08', 'cagrilintide', 1.7], ['2026-12-22', 'semaglutide', 2.4], ['2026-12-22', 'cagrilintide', 2.4], ['2026-12-29', 'semaglutide', 2.4], ['2026-12-29', 'cagrilintide', 2.4]]);
  // Each line's 10% note follows the plan the same way: a next dose is planned and none was missed.
  assert.deepEqual(['semaglutide', 'cagrilintide'].map(id => render.thresholdVisible(data, id, PLAN_NOW)), [false, false]);
  // Overview's next dose and the Plan calendar name the moved injection once, as on the pen.
  assert.match(plannerUI.renderNext(data, PLAN_NOW), new RegExp(`<a href="#plan/2026-12-09">Next dose: ${pair(1.7)} Glemway</a>`));
  const cell = plannerUI.planDayCell(data, '2026-12-09', {now:PLAN_NOW, entries:all, logDays:new Map(), showUnits:false});
  assert.equal(cell.content, `<span class="calendar-entry" title="Glemway: ${pair(1.7)}, Moved"><span class="calendar-dose">1.7/1.7</span> <span class="calendar-status" role="img" aria-label="Moved">↗</span></span>`);
  assert.equal(plannerUI.planDayCell(data, '2026-12-15', {now:PLAN_NOW, entries:all, logDays:new Map(), showUnits:false}).label, `, 1 planned entry: Glemway ${pair(2.4)}, Skipped`);
});
test('dose-plans-1: Upcoming, plan details and Next doses list each Glemway injection once, with its pair and its two substances', async t => {
  const a = await glemwayPlanAccount(t), {data} = a;
  // Upcoming: the moved, skipped and planned injections, one row each; the linked (logged) ones are not upcoming.
  const upcoming = plannerUI.renderPlan(data, {now:PLAN_NOW}).split('<section class="panel plan-upcoming">')[1].split('</section>')[0], rows = upcoming.split('<article class="occurrence-row"').slice(1);
  assert.deepEqual(rows.map(r => [r.match(/<span class="entry-unit">([^<]*)</)[1], r.match(/<span class="entry-date">([^<]*)</)[1], [...r.matchAll(/<span class="entry-status muted">([^<]*)</g)].map(m => m[1]).join()]),
    [[pair(1.7), '9 Dec 2026, 18:00', 'Moved from Tue 8 Dec'], [pair(2.4), '15 Dec 2026, 09:00', 'Skipped'], [pair(2.4), '22 Dec 2026, 09:00', 'Planned'], [pair(2.4), '29 Dec 2026, 09:00', 'Planned']]);
  rows.forEach((row, i) => assert.equal(row.split('<ul class="entry-details muted dose-parts">').length - 1, 1, String(i)));
  rows.forEach((row, i) => assert.ok(row.includes(parts(i ? 2.4 : 1.7)), String(i)));
  // Plan details: the plan's dose and its later dose, each as on the pen with its substances.
  const details = plannerUI.renderPlanDetails(data);
  assert.ok(details.includes(`<p>${pair(1.7)}</p>${parts(1.7)}`)); assert.ok(details.includes(`<li>15 Dec 2026: ${pair(2.4)}${parts(2.4)}</li>`));
  // Next doses while editing the plan to 2.4 from now: the moved dose at its new time, the skipped one without an amount
  // (as for any medicine), the planned ones; no linked dose.
  const inline = n => `<br><span class="entry-details muted dose-parts">Semaglutide ${n}${NBSP}mg<br>Cagrilintide ${n}${NBSP}mg</span>`;
  const next = plannerUI.renderNextDoses(data, editedPlan(a.plan, {dose:2.4, steps:[]}), {now:PLAN_NOW, oldId:a.planId});
  assert.deepEqual([...next.matchAll(/data-next-dose="([^"]+)"><p class="next-dose-text">([\s\S]*?)<\/p>/g)].map(m => [m[1], m[2]]), [
    ['moved', `<strong>Tue 8 Dec</strong>, moved to Wed 9 Dec 18:00, ${pair(2.4)}${inline(2.4)}`], ['skipped', '<strong>Tue 15 Dec</strong> <span class="next-dose-status">Skipped</span>'],
    ['planned', `<strong>Tue 22 Dec</strong>, 09:00, ${pair(2.4)}${inline(2.4)}`], ['planned', `<strong>Tue 29 Dec</strong>, 09:00, ${pair(2.4)}${inline(2.4)}`]]);
  // No summed amount anywhere in these lists.
  for (const html of [upcoming, details, next]) assert.doesNotMatch(html, /3\.4|4\.8/);
});
