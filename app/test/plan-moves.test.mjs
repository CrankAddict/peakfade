import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { installCoachHarness } from './coach-client-harness.mjs';
import { formValues, FakeFormData } from './plan-form-fixture.mjs';
import { noteFixture, okay, NOW } from './coach-notes-fixtures.mjs';
import { writeFixture, planned, intent } from './api-write-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';
import { allRights, keyOK } from './mcp-key-fixtures.mjs';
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
import { historyPanel } from '../public/lib/coach-history.js';
import { callbackMessage } from '../public/lib/garmin-ui.js';
import { callbackMessage as intervalsCallbackMessage } from '../public/lib/intervals-ui.js';
import { editedInstant } from '../public/lib/time.js';
import { DAY } from '../public/lib/engine.js';
import { PLAN_MOVES_PAGES, PLAN_MOVES_NOW, planMovesFixture, savedEdit, editedPlan } from '../scripts/plan-moves-previews.mjs';

// 390a and 390b (plan-moves-1). A weekly plan on Thursdays at 10:00 UTC from
// 7 Mar 2030, seen on Thu 14 Mar 2030 at 12:00 (NOW). Before the edit: 7 Mar
// logged on time, 14 Mar skipped (before the cutoff), 21 Mar moved to Fri 22 Mar
// 09:00, 28 Mar skipped, 4 Apr logged early (linked before the cutoff).
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const PLAN = {medication_id:'ozempic', rule:'interval', interval_days:7, local_time:'10:00', timezone:'UTC', start_date:'2030-03-07', dose:.8, weekdays:[], dates:[], steps:[], fold:'earlier'};
const WINDOW = 'occurrences?from=2030-03-01T00:00:00Z&to=2030-05-31T00:00:00Z';
async function movesFixture(t, extra = []) {
  const f = noteFixture(t), owner = (path, method = 'GET', body) => f.call(path, method, body, {actor:'owner'});
  f.DB.sqlite.exec("INSERT INTO sites(user_id,id,name,position) VALUES('owner','site','Left thigh',0)");
  const id = (await okay(await owner('plans', 'POST', PLAN), 201)).id;
  for (const [date, body] of [['2030-03-14', {action:'skip'}], ['2030-03-21', {action:'move', date:'2030-03-22', time:'09:00'}], ['2030-03-28', {action:'skip'}], ...extra])
    await okay(await owner(`occurrences/${id}:${date}`, 'PUT', body));
  for (const [date, at] of [['2030-03-07', '2030-03-07T10:05:00.000Z'], ['2030-04-04', '2030-03-14T11:30:00.000Z']])
    await okay(await owner(`occurrences/${id}:${date}`, 'POST', {jab:{occurred_at:at, timezone:'UTC', medication_id:'ozempic', dose:.8, site_id:'site', notes:''}}), 201);
  const rows = planId => f.DB.sqlite.prepare('SELECT original_date,scheduled_at,status,logged_jab_id FROM occurrence_overrides WHERE user_id=? AND plan_id=? ORDER BY original_date').all('owner', planId).map(r => [r.original_date, r.scheduled_at, r.status, r.logged_jab_id]);
  const table = name => JSON.stringify(f.DB.sqlite.prepare(`SELECT * FROM ${name} WHERE user_id='owner' ORDER BY 2`).all());
  const state = () => ['plans', 'occurrence_overrides', 'jabs', 'plan_steps'].map(table).join('\n');
  const successor = () => f.DB.sqlite.prepare('SELECT id FROM plans WHERE user_id=? AND replaces_id=?').get('owner', id)?.id;
  const list = async () => okay(await owner(WINDOW));
  const linked = () => f.DB.sqlite.prepare("SELECT original_date,logged_jab_id FROM occurrence_overrides WHERE status='done' ORDER BY original_date").all().map(r => [r.original_date, r.logged_jab_id]);
  return {...f, owner, id, rows, state, successor, list, linked, jabs:() => table('jabs')};
}
const at = (rows, date) => rows.filter(o => o.original_date === date);
function assertLinkedUnchanged(f, before, list, oldId) {
  assert.deepEqual(f.rows(oldId).filter(r => r[2] === 'done'), before.filter(r => r[2] === 'done'));
  for (const date of ['2030-03-07', '2030-04-04']) {
    const shown = at(list, date);
    assert.deepEqual(shown.map(o => [o.plan_id, o.status]), [[oldId, 'done']], date + ': one logged entry on the old revision, never planned again');
  }
}

for (const actor of ['owner', 'coach']) test(`390a: a real Edit plan by the ${actor === 'owner' ? 'owner' : 'planning coach'} carries the future move and skip through the worker and D1, with the same original date, status and moved time`, async t => {
  const f = await movesFixture(t), before = f.rows(f.id), jabs = f.jabs(), linked = f.linked();
  const response = await f.call(`plans/${f.id}`, 'PUT', {plan:{...PLAN, dose:1}}, {actor});
  assert.equal(response.status, 200, await response.clone().text());
  const next = f.successor(), revision = f.DB.sqlite.prepare('SELECT valid_from_at FROM plans WHERE id=?').get(next).valid_from_at;
  assert.equal(revision, new Date(NOW).toISOString(), 'An edit ends the old revision now');
  assert.deepEqual(f.rows(next), [['2030-03-21', '2030-03-22T09:00:00.000Z', 'planned', null], ['2030-03-28', null, 'skipped', null]]);
  assert.deepEqual(f.rows(f.id), before, 'The old revision keeps every row');
  assert.equal(f.jabs(), jabs); assert.deepEqual(f.linked(), linked);
  const list = await f.list();
  const moved = at(list, '2030-03-21'), skipped = at(list, '2030-03-28');
  assert.deepEqual(moved.map(o => [o.plan_id, o.moved, o.scheduled_at, o.dose]), [[next, true, '2030-03-22T09:00:00.000Z', 1]], 'The move keeps its time; its dose follows the new revision');
  assert.deepEqual(skipped.map(o => [o.plan_id, o.status, o.dose]), [[next, 'skipped', 1]]);
  assert.deepEqual(at(list, '2030-03-14').map(o => [o.plan_id, o.status]), [[f.id, 'skipped']], 'A skip before the cutoff stays on the old revision');
  assert.deepEqual(at(list, '2030-04-11').map(o => [o.plan_id, o.status, o.moved, o.dose]), [[next, 'planned', false, 1]]);
  assertLinkedUnchanged(f, before, list, f.id);
});

test('390a: Replace from date carries the moves and skips from the replace date on and leaves earlier ones on the old revision', async t => {
  // 11 Apr is moved to 27 Mar, before the cutoff: the old revision still shows it there, so the new one must not plan 11 Apr again.
  const f = await movesFixture(t, [['2030-04-11', {action:'move', date:'2030-03-27', time:'09:00'}], ['2030-04-18', {action:'skip'}]]);
  const before = f.rows(f.id), jabs = f.jabs();
  const response = await f.owner(`plans/${f.id}`, 'PUT', {plan:{...PLAN, dose:1}, from_date:'2030-03-28'});
  assert.equal(response.status, 200, await response.clone().text());
  const next = f.successor();
  assert.equal(f.DB.sqlite.prepare('SELECT valid_from_at FROM plans WHERE id=?').get(next).valid_from_at, '2030-03-28T00:00:00.000Z');
  assert.deepEqual(f.rows(next), [['2030-03-28', null, 'skipped', null], ['2030-04-11', '2030-03-27T09:00:00.000Z', 'planned', null], ['2030-04-18', null, 'skipped', null]]);
  assert.deepEqual(f.rows(f.id), before); assert.equal(f.jabs(), jabs);
  const list = await f.list();
  assert.deepEqual(at(list, '2030-03-21').map(o => [o.plan_id, o.moved, o.scheduled_at]), [[f.id, true, '2030-03-22T09:00:00.000Z']], 'An earlier move stays on the old revision');
  assert.deepEqual(at(list, '2030-03-14').map(o => [o.plan_id, o.status]), [[f.id, 'skipped']]);
  assert.deepEqual(at(list, '2030-03-28').map(o => [o.plan_id, o.status]), [[next, 'skipped']], 'A skip on the replace date belongs to the new revision');
  assert.deepEqual(at(list, '2030-04-11').map(o => [o.plan_id, o.scheduled_at]), [[f.id, '2030-03-27T09:00:00.000Z']], 'Shown once, where it was moved');
  assert.deepEqual(at(list, '2030-04-18').map(o => [o.plan_id, o.status]), [[next, 'skipped']]);
  assertLinkedUnchanged(f, before, list, f.id);
});

test('390a: carryOverrides keeps the stated rules for each kind of row', () => {
  const old = {id:'old', ...PLAN, fulfilled_dates:['2030-03-07']}, cutoff = NOW;
  const row = (original_date, status, scheduled_at = null, logged_jab_id = null, plan_id = 'old') => ({plan_id, original_date, status, scheduled_at, logged_jab_id});
  const rows = [row('2030-03-14', 'skipped'), row('2030-03-21', 'planned', '2030-03-22T09:00:00.000Z'), row('2030-03-28', 'skipped'),
    row('2030-04-04', 'done', null, 'jab'), row('2030-04-11', 'planned'), row('2030-04-18', 'planned', '2030-03-14T11:00:00.000Z'),
    row('2030-04-25', 'planned', '2030-03-14T11:30:00.000Z'), row('2030-05-02', 'skipped', null, null, 'other'), row('2030-03-07', 'skipped'), row('2030-03-22', 'skipped')];
  const same = planner.carryOverrides(old, {...PLAN, id:'new'}, rows, cutoff);
  // Future moves and skips carry, including slots moved to before the cutoff; never the logged row, the reset row,
  // another plan's row, a fulfilled date, a non-slot or anything before the cutoff.
  assert.deepEqual(same.carried.map(o => o.original_date), ['2030-03-21', '2030-03-28', '2030-04-18', '2030-04-25']); assert.deepEqual(same.removed, []);
  const fortnight = planner.carryOverrides(old, {...PLAN, id:'new', interval_days:14}, rows, cutoff);
  assert.deepEqual(fortnight.carried.map(o => o.original_date), ['2030-03-21', '2030-04-18']);
  // 25 Apr is no longer a slot but was moved to before the cutoff, so the old revision still shows it: it is not reported as removed.
  assert.deepEqual(fortnight.removed.map(o => o.original_date), ['2030-03-28']);
  const ended = planner.carryOverrides(old, {...PLAN, id:'new', end_date:'2030-03-20'}, rows, cutoff);
  assert.deepEqual([ended.carried, ended.removed.map(o => o.original_date)], [[], ['2030-03-21', '2030-03-28']]);
  // A clock-change gap uses local noon for its cutoff, as occurrence() does.
  const gap = {id:'gap', ...PLAN, timezone:'Europe/Copenhagen', local_time:'02:30', start_date:'2030-03-31'};
  assert.equal(planner.wallInstant('2030-03-31', '02:30', 'Europe/Copenhagen'), null);
  const gapRow = row('2030-03-31', 'skipped', null, null, 'gap');
  assert.equal(planner.carryOverrides(gap, {...gap, id:'next'}, [gapRow], Date.parse('2030-03-31T09:00:00Z')).carried.length, 1);
  assert.equal(planner.carryOverrides(gap, {...gap, id:'next'}, [gapRow], Date.parse('2030-03-31T11:00:00Z')).carried.length, 0);
  assert.equal(plannerUI.carryKey(fortnight.removed), 'old:2030-03-28:skipped:');
});

// The real app.js controller (plan-prefill test harness pattern), with plan and
// occurrence requests answered by the real worker and D1.
async function ownerApp(f) {
  const worker = createApp({authenticate:async () => ({email:'owner@example.test', verified:true}), now:() => NOW});
  const handlers = {}, calls = [], nodes = {};
  const el = () => ({contains() { return true; }, innerHTML:'', textContent:'', hidden:false, clientWidth:316, listeners:{}, addEventListener(k, v) { this.listeners[k] = v; }});
  for (const key of ['#app', '#dialog-root', '#message', '#plan-preview', '#plan-error']) nodes[key] = el();
  const document = {querySelector:s => nodes[s] ?? null, querySelectorAll:() => [], addEventListener() {}}, location = {hash:'#plan'};
  const forwarded = url => url === '/api/bootstrap' || /^\/api\/(?:plans|occurrences)(?:[/?]|$)/.test(url);
  // The real bootstrap includes the Garmin and Intervals.icu flags, so their callback readers are supplied too.
  const context = createContext({...render, ...dueUI, ...chart, plannerUI, planner, logsUI, logsController, jabController, sessionUI, entryTime, setupUI, editedInstant, DAY, document, location, BRAND:{name:'Peakfade'}, callbackMessage, intervalsCallbackMessage,
    window:{PeakfadeTheme:{apply() {}}, addEventListener() {}}, Date:class extends Date { static now() { return NOW; } },
    setInterval() {}, setTimeout() { return 0; }, clearTimeout() {}, confirm:() => { throw Error('The save notice is in the page, not a native confirm'); }, FormData:FakeFormData,
    fetch:async (url, options = {}) => {
      calls.push([url, options.method ?? 'GET', options.body ? JSON.parse(options.body) : null]);
      return forwarded(url) ? worker.fetch(new Request('https://peakfade.test' + url, {method:options.method ?? 'GET', headers:options.headers, body:options.body}), {DB:f.DB}) : Response.json({saved:true});
    }});
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm, ''), context);
  // The real worker answers asynchronously: wait until the Plan page is drawn.
  for (let i = 0; i < 500 && !nodes['#app'].innerHTML.includes('<h1>Plan</h1>'); i++) await new Promise(resolve => setImmediate(resolve));
  assert.match(nodes['#app'].innerHTML, /<h1>Plan<\/h1>/);
  Object.assign(handlers, nodes['#app'].listeners);
  const form = values => {
    const shown = {id:'plan-form', values, dataset:{}, notice:null};
    const button = {disabled:false, hidden:false, textContent:'Save plan', focused:0, insertAdjacentHTML(where, html) { assert.equal(where, 'beforebegin'); shown.notice = html; }, focus() { this.focused++; }};
    shown.button = button;
    shown.querySelector = s => s === '[type="submit"]' ? button : s === '[data-plan-save-notice]' && shown.notice ? {remove() { shown.notice = null; }, focus() { shown.noticeFocused = true; }} : null;
    shown.requestSubmit = () => { shown.pending = handlers.submit({target:shown, preventDefault() {}}); };
    return shown;
  };
  const click = (dataset, target = {elements:{medication_id:{value:'ozempic'}}}) => handlers.click({target:{closest:() => ({dataset, hasAttribute:() => false, closest:() => target})}});
  const submit = async shown => { nodes['#plan-form'] = shown; await handlers.submit({target:shown, preventDefault() {}}); };
  const writes = () => calls.filter(c => c[1] !== 'GET');
  return {nodes, click, form, submit, writes};
}
test('390a: a schedule change that drops moves or skips names them before saving; Cancel changes nothing; Save anyway removes only those', async t => {
  const f = await movesFixture(t, [['2030-04-11', {action:'move', date:'2030-04-12', time:'08:00'}]]);
  const h = await ownerApp(f), id = f.id, before = f.rows(id), saved = f.state();
  // An untouched save stays a no-op.
  await h.click({planEdit:id});
  const untouched = h.form(formValues(h.nodes['#app'].innerHTML));
  await h.submit(untouched);
  assert.deepEqual(h.writes(), []); assert.equal(h.nodes['#message'].textContent, 'No changes to save.'); assert.equal(untouched.notice, null);
  // Every 7 days becomes every 14 days: 28 Mar and 11 Apr are no longer slots; 21 Mar still is.
  await h.click({planEdit:id});
  const values = formValues(h.nodes['#app'].innerHTML); values.interval_days = ['14'];
  const shown = h.form(values);
  await h.submit(shown);
  const text = '2 moved or skipped doses no longer fit the new schedule and will be removed: 28 Mar (skipped), 11 Apr (moved to 12 Apr). Save anyway?';
  assert.ok(shown.notice?.includes(`<p id="plan-save-notice-text">${text}</p>`), shown.notice);
  assert.match(shown.notice, /<section class="notice plan-save-notice" role="region" aria-label="Confirm plan save" tabindex="-1" data-plan-save-notice>[\s\S]*<button type="button" class="primary" data-plan-save="anyway" aria-describedby="plan-save-notice-text">Save anyway<\/button><button type="button" data-plan-save="cancel">Cancel<\/button><\/div><\/section>$/);
  assert.deepEqual([shown.button.hidden, shown.button.disabled, shown.noticeFocused], [true, false, true]);
  assert.deepEqual(h.writes(), [], 'Nothing is sent before the answer'); assert.equal(f.state(), saved);
  // Cancel: the editor stays open with the change, and nothing is saved.
  await h.click({planSave:'cancel'}, shown);
  assert.deepEqual([shown.notice, shown.button.hidden, shown.button.focused, shown.dataset.saveAnyway], [null, false, 1, undefined]);
  assert.match(h.nodes['#app'].innerHTML, /<h1>Edit plan<\/h1>/); assert.deepEqual(h.writes(), []); assert.equal(f.state(), saved);
  // Asking again shows the same notice; Save anyway sends the edit once.
  await h.submit(shown); assert.ok(shown.notice.includes(text));
  await h.click({planSave:'anyway'}, shown); await shown.pending;
  assert.deepEqual(h.writes().map(c => [c[0], c[1], c[2].plan.interval_days]), [[`/api/plans/${id}`, 'PUT', 14]]);
  assert.equal(h.nodes['#message'].textContent, 'Plan saved.');
  const next = f.successor(), list = await f.list();
  assert.deepEqual(f.rows(next), [['2030-03-21', '2030-03-22T09:00:00.000Z', 'planned', null]], 'Only the move that still fits is carried');
  assert.deepEqual(f.rows(id), before, 'The old rows remain for history');
  for (const date of ['2030-03-28', '2030-04-11']) assert.deepEqual(at(list, date), [], date + ' is removed');
  assert.deepEqual(at(list, '2030-03-21').map(o => [o.plan_id, o.scheduled_at]), [[next, '2030-03-22T09:00:00.000Z']]);
  assertLinkedUnchanged(f, before, list, id);
});

test('390a: the planning coach dialog uses the same save notice and buttons', () => {
  const data = planMovesFixture(), plan = data.plans[0], now = PLAN_MOVES_NOW;
  const dialog = coachView.planDialog({...data, view_context:{role:'planning', shared_name:'Alex'}}, {id:plan.id}, {now, locale:'en-GB'});
  assert.equal(dialog.split(plannerUI.SAVE_BUTTON).length, 2, 'One Save plan button for the notice to replace');
  const notice = plannerUI.renderSaveNotice(data, plannerUI.planCarry(data, editedPlan(plan, {interval_days:10}), {now, oldId:plan.id}).removed, now);
  assert.match(plannerUI.withSaveNotice(dialog, notice), /data-plan-save-notice[\s\S]*<button class="primary" type="submit" hidden>Save plan<\/button>/);
  for (const action of ['anyway', 'cancel']) assert.ok(coachView.planningAction({hasAttribute:name => name === 'data-plan-save', dataset:{planSave:action}}), action);
  const app = read('../public/app.js');
  assert.match(app, /if\(button\.dataset\.planSave\)\{const form=button\.closest\('form'\),key=plannerUI\.clearSaveNotice\(form\);/);
  assert.match(app, /addEventListener\('input',event=>\{const form=event\.target\.closest\('#plan-form'\);if\(form\)\{syncDoseRows\(form\);plannerUI\.clearSaveNotice\(form\);/);
  assert.doesNotMatch(app, /confirm\([^)]*no longer fit/);
});

test('390a: the editor preview curve shows carried moves and skips exactly as the saved plan does', async t => {
  for (const change of [{dose:1}, {interval_days:14}]) {
    const f = await movesFixture(t), data = (await okay(await f.owner('bootstrap'))), old = data.plans.find(p => p.id === f.id);
    const draft = {...PLAN, ...change}, plot = plannerUI.draftPlot(data, draft, {now:NOW, oldId:old.id, chartWidth:316});
    assert.equal((await f.owner(`plans/${f.id}`, 'PUT', {plan:draft})).status, 200);
    const after = await okay(await f.owner('bootstrap')), end = NOW + 30 * DAY, saved = plannerUI.graphData(after, NOW, end);
    const shape = rows => rows.map(o => [o.original_date, o.at, o.dose, o.moved, o.status]);
    assert.deepEqual(shape(plot.planned), shape(saved.planned), JSON.stringify(change));
    assert.deepEqual(plot.jabs.map(j => j.id), saved.jabs.map(j => j.id));
    assert.equal(plot.planned.some(o => o.original_date === '2030-03-21' && o.moved && o.at === Date.parse('2030-03-22T09:00:00Z')), true, 'The carried move is drawn at its moved time');
    assert.equal(plot.planned.some(o => ['2030-03-28', '2030-04-04'].includes(o.original_date)), false, 'Skipped and logged slots are not drawn as planned');
  }
});

test('390a: a move saved while the edit is being written stops the save with a conflict; nothing changes', async t => {
  const f = await movesFixture(t), saved = f.state();
  let injected = 0;
  const DB = {prepare:f.DB.prepare, sqlite:f.DB.sqlite, batch:statements => {
    if (!injected && statements.some(s => s.sql?.startsWith('UPDATE plans SET valid_until_at'))) { injected++; f.DB.sqlite.prepare("UPDATE occurrence_overrides SET scheduled_at='2030-03-23T09:00:00.000Z' WHERE plan_id=? AND original_date='2030-03-21'").run(f.id); }
    return f.DB.batch(statements);
  }};
  const worker = createApp({authenticate:async () => ({email:'owner@example.test', verified:true}), now:() => NOW});
  const response = await worker.fetch(new Request(`https://peakfade.test/api/plans/${f.id}`, {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({plan:{...PLAN, dose:1}})}), {DB});
  assert.equal(injected, 1); assert.equal(response.status, 409, await response.clone().text());
  assert.equal(f.successor(), undefined);
  assert.equal(f.state(), saved.replace('"scheduled_at":"2030-03-22T09:00:00.000Z"', '"scheduled_at":"2030-03-23T09:00:00.000Z"'), 'Only the concurrent move landed');
  // Nearby valid case: the same edit against the current rows saves and carries the new time.
  assert.equal((await f.owner(`plans/${f.id}`, 'PUT', {plan:{...PLAN, dose:1}})).status, 200);
  assert.deepEqual(f.rows(f.successor())[0], ['2030-03-21', '2030-03-23T09:00:00.000Z', 'planned', null]);
});

// API fixture: weekly from Mon 16 Nov 2026 09:00 Copenhagen, now 16 Nov 12:00 UTC.
// 16 Nov is logged and linked, 23 Nov moved to 24 Nov 10:00, 30 Nov skipped.
const API_ROWS = "INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) VALUES('owner','plan','2026-11-16',NULL,'done','dose'),('owner','plan','2026-11-23','2026-11-24T09:00:00.000Z','planned',NULL),('owner','plan','2026-11-30',NULL,'skipped',NULL)";
const apiRows = (f, planId) => f.db.sqlite.prepare('SELECT original_date,scheduled_at,status,logged_jab_id FROM occurrence_overrides WHERE plan_id=? ORDER BY original_date').all(planId).map(r => [r.original_date, r.scheduled_at, r.status, r.logged_jab_id]);
const removedMove = [{occurrence_id:'plan:2026-11-23', original_date:'2026-11-23', kind:'moved'}];
test('390a: API plan update carries the moves and skips that fit, reports the removed ones additively, and replays the same receipt', async t => {
  const f = writeFixture(t), sql = f.db.sqlite; sql.exec(API_ROWS);
  const key = (await f.key('owner', {can_write:true})).key, before = apiRows(f, 'plan'), jabs = JSON.stringify(sql.prepare('SELECT * FROM jabs').all());
  const id = intent(f.now()), body = {plan:{...planned, interval_days:14}}, token = await f.version(key);
  const r = await f.save(key, 'records/plans/plan', body, {method:'PUT', id, token});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.removed_overrides, removedMove);
  assert.equal(r.body.saved, true); assert.ok(Array.isArray(r.body.change_ids) && r.body.change_ids.length, 'Existing receipt fields stay');
  const next = sql.prepare("SELECT id FROM plans WHERE replaces_id='plan'").get().id;
  assert.deepEqual(apiRows(f, next), [['2026-11-30', null, 'skipped', null]]);
  assert.deepEqual(apiRows(f, 'plan'), before); assert.equal(JSON.stringify(sql.prepare('SELECT * FROM jabs').all()), jabs);
  // The receipt names the occurrence and what it held, never the moved time.
  const receipt = sql.prepare('SELECT outcome_json FROM api_write_receipts').get().outcome_json;
  assert.deepEqual(JSON.parse(receipt).removed_overrides, removedMove); assert.doesNotMatch(receipt, /2026-11-24T09/);
  const replay = await f.save(key, 'records/plans/plan', body, {method:'PUT', id, token});
  assert.deepEqual([replay.status, replay.body.replayed, replay.body.removed_overrides], [200, true, removedMove]);
  // Nothing removed: the field is an empty list; the skip carries again.
  const dose = await f.save(key, 'records/plans/' + next, {plan:{...planned, interval_days:14, dose:2}}, {method:'PUT', token:r.body.expected_version});
  assert.equal(dose.status, 200, JSON.stringify(dose.body)); assert.deepEqual(dose.body.removed_overrides, []);
  const third = sql.prepare('SELECT id FROM plans WHERE replaces_id=?').get(next).id;
  assert.deepEqual(apiRows(f, third), [['2026-11-30', null, 'skipped', null]]);
  // Creating a plan and ending one are unchanged: no new field.
  const created = await f.save(key, 'records/plans', planned, {token:dose.body.expected_version});
  assert.equal(created.status, 200); assert.equal(Object.hasOwn(created.body, 'removed_overrides'), false);
  const linked = sql.prepare("SELECT plan_id,original_date,logged_jab_id FROM occurrence_overrides WHERE status='done'").all().map(r => [r.plan_id, r.original_date, r.logged_jab_id]);
  assert.deepEqual(linked, [['plan', '2026-11-16', 'dose']]);
});

test('390a: MCP save_record plan update carries the same way and returns the removed list in its structured content', async t => {
  const f = await mcpFixture(t), sql = f.db.sqlite; sql.exec(API_ROWS);
  const k = await f.key('owner', {...allRights, name:'Agent'}), before = apiRows(f, 'plan');
  const args = {type:'plans', action:'update', id:'plan', record:{plan:{...planned, interval_days:14}}, idempotency_key:intent(f.now()), expected_version:await f.version(k.key)};
  const data = keyOK(await f.tool(k.key, 'save_record', args));
  assert.deepEqual(data.removed_overrides, removedMove);
  const next = sql.prepare("SELECT id FROM plans WHERE replaces_id='plan'").get().id;
  assert.deepEqual(apiRows(f, next), [['2026-11-30', null, 'skipped', null]]);
  assert.deepEqual(apiRows(f, 'plan'), before);
  assert.deepEqual(keyOK(await f.tool(k.key, 'save_record', args)).removed_overrides, removedMove, 'A replayed call returns the same list');
});

test('390b: plan history labels the dose with the plan\'s own unit, IU or mg, also when the event carries no identity facts', async t => {
  const f = noteFixture(t), owner = (path, method = 'GET', body) => f.call(path, method, body, {actor:'owner'});
  const medicine = (await okay(await owner('medications', 'POST', {name:'Example IU medicine', route:'Injection', halfLife:36, tmax:24, F:.4, dose_unit:'IU'}), 201)).id;
  const iu = (await okay(await owner('plans', 'POST', {...PLAN, medication_id:medicine, dose_unit:'IU', dose:250}), 201)).id;
  const mg = (await okay(await owner('plans', 'POST', {...PLAN, start_date:'2030-03-08'}), 201)).id;
  await okay(await owner(`plans/${iu}`, 'PUT', {plan:{...PLAN, medication_id:medicine, dose_unit:'IU', dose:300, steps:[{from_date:'2030-04-11', dose:350}]}}));
  await okay(await owner(`plans/${mg}`, 'PUT', {plan:{...PLAN, start_date:'2030-03-08', dose:1, steps:[{from_date:'2030-04-12', dose:1.5}]}}));
  const data = await okay(await owner('bootstrap')), page = await okay(await owner('coach-changes'));
  const edits = page.events.filter(e => e.entity_kind === 'plan' && e.action === 'edited');
  assert.equal(edits.length, 2);
  const facts = (event, history = {...data, change_history:{events:[event]}}) => [...historyPanel(history).matchAll(/<dt>([^<]*)<\/dt><dd class="notes">([^<]*)<\/dd>/g)].map(m => [m[1], m[2].replaceAll(' ', ' ')]);
  const byPlan = unit => edits.find(e => (data.plans.find(p => p.id === e.entity_id)?.dose_unit ?? 'mg') === unit);
  for (const [unit, before, after, later] of [['IU', '250', '300', '11 Apr 2030: 350 IU'], ['mg', '0.8', '1', '12 Apr 2030: 1.5 mg']]) {
    const event = byPlan(unit), shown = facts(event);
    assert.deepEqual(shown.filter(([label]) => label.startsWith('Dose')), [[`Dose (${unit})`, before], [`Dose (${unit})`, after]], unit);
    assert.ok(shown.some(([label, value]) => label === 'Later doses' && value === later), unit + ' later doses');
    // Direct case of the old fallback: no identity facts, as in a shared or older event.
    assert.deepEqual(facts({...event, identity_json:null}).filter(([label]) => label.startsWith('Dose')).map(([label]) => label), [`Dose (${unit})`, `Dose (${unit})`], unit + ' without identity');
  }
  assert.doesNotMatch(read('../public/lib/coach-history.js'), /Dose \(mg\)/);
});

test('plan-moves-1 previews: three standalone pages show the kept move and skip, the save notice and the IU label', () => {
  const root = new URL('../../previews/', import.meta.url);
  const pages = PLAN_MOVES_PAGES.map((name, i) => {
    const html = readFileSync(new URL(name + '.html', root), 'utf8');
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1, name);
    assert.ok(html.includes(`<html lang="en" data-theme="${i === 1 ? 'dark' : 'light'}">`), name);
    assert.ok(html.includes(`--preview-width:${i === 2 ? 360 : 390}px`), name);
    assert.doesNotMatch(html, /<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i, name);
    return html.split('<body>')[1];
  });
  // 01: the Plan page after the dose edit; the move and the skip still show, on the new revision's 2 mg.
  assert.match(pages[0], /<h1>Plan<\/h1>/); assert.match(pages[0], /Earlier revision/);
  assert.match(pages[0], /Ozempic · <span class="entry-unit">2 mg<\/span><\/strong><span class="entry-date">5 Dec 2025, 08:00<\/span><span class="entry-status muted">Moved from Thu 4 Dec<\/span>/);
  assert.match(pages[0], /Ozempic · <span class="entry-unit">2 mg<\/span><\/strong><span class="entry-date">11 Dec 2025, 08:00<\/span><span class="entry-status muted">Skipped<\/span>/);
  // The page is the state a save leaves, built by the same carry rule as the server.
  const data = planMovesFixture(), kept = savedEdit(data, {dose:2}, PLAN_MOVES_NOW);
  assert.deepEqual(kept.carried.map(o => [o.original_date, o.status, o.scheduled_at]), [['2025-12-04', 'planned', '2025-12-05T07:00:00.000Z'], ['2025-12-11', 'skipped', null]]);
  // 02: every 10 days; the notice names both rows, with Save anyway and Cancel in place of Save plan.
  assert.match(pages[1], /<h1>Edit plan<\/h1>/); assert.match(pages[1], /name="interval_days" type="number" min="1" max="90" value="10"/);
  assert.ok(pages[1].includes('<p id="plan-save-notice-text">2 moved or skipped doses no longer fit the new schedule and will be removed: 4 Dec (moved to 5 Dec), 11 Dec (skipped). Save anyway?</p>'));
  assert.match(pages[1], /data-plan-save="anyway"[^>]*>Save anyway<\/button><button type="button" data-plan-save="cancel">Cancel<\/button><\/div><\/section><button class="primary" type="submit" hidden>Save plan<\/button>/);
  assert.match(pages[1], /data-draft-graph/, 'The draft curve shows');
  assert.ok(readFileSync(new URL(PLAN_MOVES_PAGES[1] + '.html', root), 'utf8').split('<body>')[0].includes('#plan-form .plan-save-notice{margin:16px 0}'), 'The notice keeps its spacing in the form');
  // 03: the change history for an IU medicine, details open.
  assert.match(pages[2], /<h1>All entries<\/h1>[\s\S]*<h2>Change history<\/h2>[\s\S]*<h3>Plan · Edited<\/h3>/);
  assert.match(pages[2], /<details open><summary>Change details<\/summary>[\s\S]*<dt>Dose \(IU\)<\/dt><dd class="notes">200<\/dd>[\s\S]*<dt>Dose \(IU\)<\/dt><dd class="notes">250<\/dd><dt>Later doses<\/dt><dd class="notes">11 Apr 2030: 300 IU<\/dd>/);
  assert.doesNotMatch(pages[2], /Dose \(mg\)/);
});
