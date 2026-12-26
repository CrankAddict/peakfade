import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { database } from './d1.mjs';
import { installCoachHarness } from './coach-client-harness.mjs';
import { formValues, FakeFormData } from './plan-form-fixture.mjs';
import { noteFixture, okay, NOW } from './coach-notes-fixtures.mjs';
import { writeFixture, intent } from './api-write-fixtures.mjs';
import { createApp } from '../server/worker.js';
import { REMINDER_DEFAULTS } from '../public/lib/reminders.js';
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
import { parseDecimal } from '../public/lib/decimal.js';
import { callbackMessage } from '../public/lib/garmin-ui.js';
import { callbackMessage as intervalsCallbackMessage } from '../public/lib/intervals-ui.js';
import { editedInstant } from '../public/lib/time.js';
import { DAY } from '../public/lib/engine.js';
import { SHELL_VERSION } from '../public/lib/shell-cache.js';
import { PLAN_TIDY_PAGES, NARROW_CHANGE } from '../scripts/plan-tidy-previews.mjs';
import { NEXT_DOSES_NOW, nextDosesFixture } from '../scripts/plan-next-doses-previews.mjs';
import { editedPlan } from '../scripts/plan-moves-previews.mjs';

// 398a (plan-tidy-1). The 391a fixture: a weekly plan on Thursdays at 10:00 UTC from
// Thu 7 Mar 2030, 0.8 mg, then 1 mg from 21 Mar. On Thu 14 Mar 2030 (NOW, 12:00) the
// missed 14 Mar dose is moved to Sat 16 Mar 09:00; on Friday (a day later) the plan is
// edited with a dose change. The first revision keeps the moved dose (391a item 2).
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const PLAN = {medication_id:'ozempic', rule:'interval', interval_days:7, local_time:'10:00', timezone:'UTC', start_date:'2030-03-07', dose:.8, weekdays:[], dates:[], steps:[{from_date:'2030-03-21', dose:1}], fold:'earlier'};
const EDIT = {...PLAN, steps:[{from_date:'2030-03-21', dose:1.2}]};
const FRIDAY = NOW + DAY, SATURDAY = Date.parse('2030-03-16T09:00:00Z'), NEXT_THURSDAY = Date.parse('2030-03-21T10:00:00Z'), NBSP = ' ';
const MOVE = {action:'move', date:'2030-03-16', time:'09:00'};
test('398a: the example dates fall on the weekdays named', () => {
  for (const [date, day] of [['2030-03-14', 4], ['2030-03-15', 5], ['2030-03-16', 6], ['2025-11-27', 4], ['2025-11-28', 5], ['2025-11-29', 6], ['2025-12-04', 4], ['2025-12-05', 5], ['2025-12-11', 4]]) assert.equal(new Date(date).getUTCDay(), day, date);
  assert.equal(SHELL_VERSION, 'plan-edit-zone-1');
});

async function keptFixture(t) {
  const f = noteFixture(t), owner = (path, method = 'GET', body) => f.call(path, method, body, {actor:'owner'});
  const id = (await okay(await owner('plans', 'POST', PLAN), 201)).id;
  await okay(await owner(`occurrences/${id}:2030-03-14`, 'PUT', MOVE));
  f.set(FRIDAY);
  await okay(await owner(`plans/${id}`, 'PUT', {plan:EDIT}));
  const next = f.DB.sqlite.prepare('SELECT id FROM plans WHERE user_id=? AND replaces_id=?').get('owner', id).id;
  return {...f, owner, id, next, bootstrap:async (actor = 'owner') => okay(await f.call('bootstrap', 'GET', undefined, {actor}))};
}
const section = (html, name) => html.match(new RegExp(`<section class="panel ${name}">[\\s\\S]*?</section>`))?.[0] ?? '';
const planRows = html => [...section(html, 'plan-plans').matchAll(/<article class="occurrence-row plan-row">[\s\S]*?<\/article>/g)].map(m => m[0]);
const buttons = html => [...html.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)].map(m => m[2]);
const upcoming = html => [...section(html, 'plan-upcoming').matchAll(/<article class="occurrence-row" data-compact-entry>[\s\S]*?<\/article>/g)].map(m => m[0]);
const revisions = html => [...section(html, 'plan-history').matchAll(/<details><summary>([^<]*)<\/summary>/g)].map(m => m[1]);

// Item 1: the Plans list.
test('398a item 1: the owner\'s Plans list has one line for the edited plan; the kept dose stays in Upcoming with its actions; Plan details and history lists both revisions', async t => {
  const f = await keptFixture(t), data = await f.bootstrap(), before = structuredClone(data);
  const html = plannerUI.renderPlan(data, {now:FRIDAY, month:'2030-03'}), rows = planRows(html);
  assert.equal(rows.length, 1, 'One plan line');
  assert.ok(rows[0].includes(`data-plan-edit="${f.next}"`), 'The line is the current revision');
  assert.deepEqual(buttons(rows[0]).filter(label => !label.includes('CET') && !label.includes('UTC')), ['Edit plan', 'Replace from date', 'Delete plan']);
  assert.doesNotMatch(section(html, 'plan-plans'), /Earlier revision|plan-revision/);
  assert.ok(!section(html, 'plan-plans').includes(f.id + '"'), 'No line or control for the earlier revision');
  // Direct contrast: both revisions are still plans with an order; only the list leaves the replaced one out.
  assert.deepEqual(plannerUI.orderedPlans(data, FRIDAY).map(p => p.id).sort(), [f.id, f.next].sort());
  assert.deepEqual(plannerUI.planLines(data, FRIDAY).map(p => p.id), [f.next]);
  // The kept dose: first in Upcoming, on its moved time, with Move, Reset, Skip and Mark as taken.
  const first = upcoming(html)[0];
  assert.match(first, new RegExp(`Ozempic · <span class="entry-unit">0\\.8${NBSP}mg</span></strong><span class="entry-date">16 Mar 2030, 09:00</span><span class="entry-status muted">Moved from Thu 14 Mar</span>`));
  assert.deepEqual([...first.matchAll(/data-occurrence="([^"]+)" data-occ-action="(\w+)"/g)].map(m => [m[1], m[2]]), ['move', 'reset', 'skip', 'taken'].map(a => [`${f.id}:2030-03-14`, a]));
  // The calendar still marks it on Saturday.
  assert.match(html, new RegExp(`class="calendar-entry" title="Ozempic: 0\\.8${NBSP}mg, Moved"`));
  // Plan details and history: both revisions, the earlier one named (listed in stored order).
  assert.deepEqual(revisions(html).sort(), ['Ozempic · 7 Mar 2030', 'Ozempic · 7 Mar 2030 · Earlier revision']);
  // Overview and the plan line on Doses still name it as the plan's next dose (391a, unchanged).
  assert.match(plannerUI.renderNext(data, FRIDAY), /Sat 16 Mar 09:00/);
  assert.deepEqual(data, before, 'Rendering changes no data');
});

for (const actor of ['coach', 'watch']) test(`398a item 1: the ${actor === 'coach' ? 'planning coach' : 'watch-only coach'} sees the same single line, the kept dose in Upcoming and both revisions in Plan details`, async t => {
  const f = await keptFixture(t), data = await f.bootstrap(actor);
  assert.equal(data.view_context.role, actor === 'coach' ? 'planning' : 'watch');
  const html = coachView.followedShell(render.shell(plannerUI.renderPlan(data, {now:FRIDAY, month:'2030-03'}), 'plan'), data.view_context, [], false, data);
  const rows = planRows(html);
  assert.equal(rows.length, 1);
  assert.doesNotMatch(section(html, 'plan-plans'), /Earlier revision/);
  assert.deepEqual(buttons(rows[0]).filter(label => !label.includes('UTC')), actor === 'coach' ? ['Add plan note', 'Edit plan', 'Replace from date', 'End plan'] : []);
  const first = upcoming(html)[0];
  assert.match(first, /<span class="entry-date">16 Mar 2030, 09:00<\/span><span class="entry-status muted">Moved from Thu 14 Mar<\/span>/);
  assert.deepEqual(buttons(first).filter(label => ['Move', 'Reset', 'Skip', 'Mark as taken'].includes(label)), actor === 'coach' ? ['Move', 'Reset', 'Skip'] : [], 'The coach keeps the planning actions the coach view allows');
  assert.deepEqual(revisions(html).sort(), ['Ozempic · 7 Mar 2030', 'Ozempic · 7 Mar 2030 · Earlier revision']);
});

test('398a item 1: the plan\'s line sorts by the kept dose; a separate plan keeps its own line; a deleted plan keeps one line as before', async t => {
  const f = await keptFixture(t);
  const other = (await okay(await f.owner('plans', 'POST', {...PLAN, medication_id:'wegovy', start_date:'2030-03-18', steps:[]}), 201)).id;
  const data = await f.bootstrap();
  // Kept dose Sat 16 Mar < other plan Mon 18 Mar < the current revision's own next dose Thu 21 Mar.
  assert.deepEqual(plannerUI.planLines(data, FRIDAY).map(p => p.id), [f.next, other]);
  assert.equal(planRows(plannerUI.renderPlan(data, {now:FRIDAY, month:'2030-03'})).length, 2);
  // Once Saturday has passed the plan sorts by its own next dose.
  assert.deepEqual(plannerUI.planLines(data, Date.parse('2030-03-17T12:00:00Z')).map(p => p.id), [other, f.next]);
  // Deleting the plan: its line stays as an ended revision, still one line; the earlier revision still has none.
  assert.equal((await f.owner(`plans/${f.next}`, 'DELETE')).status, 200);
  const deleted = await f.bootstrap(), rows = planRows(plannerUI.renderPlan(deleted, {now:FRIDAY, month:'2030-03'}));
  assert.equal(rows.length, 2);
  assert.ok(rows.some(row => row.includes('<span class="plan-revision">Earlier revision</span>') && !row.includes('<button data-plan')));
  assert.ok(!rows.some(row => row.includes(f.id + '"')));
});

// Item 2: reminders through the real path (app API, D1 triggers and the scheduled handler).
async function reminderFixture(t, {offBeforeEdit = false} = {}) {
  const DB = database(); t.after(() => DB.close());
  // D1 serializes whole transactions (reminders.test.mjs pattern).
  const batch = DB.batch.bind(DB); let tail = Promise.resolve(); DB.batch = ops => { const result = tail.then(() => batch(ops)); tail = result.catch(() => {}); return result; };
  let time = NOW; const calls = [], env = {DB, SMTP2GO_API_KEY:'synthetic-test', COACH_APP_ROOT:'https://app.peakfade.com/'};
  const fetcher = async (url, init) => { calls.push({url, init}); return new Response(JSON.stringify({data:{succeeded:1, failed:0, failures:[]}}), {status:200}); };
  const app = createApp({authenticate:async () => ({email:'owner@example.test', verified:true}), now:() => time, reminderFetch:fetcher});
  const api = async (path, method = 'GET', body) => {
    const response = await app.fetch(new Request('https://app.peakfade.com/api/' + path, {method, headers:{'Content-Type':'application/json'}, ...(body === undefined ? {} : {body:JSON.stringify(body)})}), env);
    return {status:response.status, data:await response.json()};
  };
  const quiet = console.log; console.log = () => {}; t.after(() => { console.log = quiet; });
  assert.equal((await api('bootstrap')).status, 200);
  assert.equal((await api('reminders', 'PUT', {...REMINDER_DEFAULTS, enabled:1, channel:'email'})).status, 200);
  const tick = () => app.scheduled({}, env), set = at => { time = at; };
  const sql = DB.sqlite, id = (await api('plans', 'POST', PLAN)).data.id;
  const switchPlan = async (planId, enabled) => assert.equal((await api('plan-reminders/' + planId, 'PUT', {enabled})).status, 200);
  if (offBeforeEdit) await switchPlan(id, 0);
  assert.equal((await api(`occurrences/${id}:2030-03-14`, 'PUT', MOVE)).status, 200);
  await tick();
  set(FRIDAY);
  const edit = await api('plans/' + id, 'PUT', {plan:EDIT}); assert.equal(edit.status, 200, JSON.stringify(edit.data));
  const next = edit.data.id; await tick();
  // Each sent reminder by its original date (the event key names the plan's first revision).
  const sent = () => sql.prepare("SELECT event_key FROM reminder_deliveries WHERE state='sent' ORDER BY event_key").all().map(r => r.event_key.split(':').at(-1));
  const at = async when => { set(when); await tick(); await tick(); };
  const stored = planId => sql.prepare('SELECT enabled FROM reminder_plan_settings WHERE plan_id=?').get(planId).enabled;
  const rows = () => sql.prepare('SELECT plan_id FROM reminder_schedule ORDER BY plan_id').all().map(r => r.plan_id === id ? 'first' : r.plan_id === next ? 'current' : r.plan_id).sort();
  return {DB, api, tick, set, at, id, next, switchPlan, sent, stored, rows, calls};
}
test('398a item 2: after the edit, turning the plan\'s reminder off silences the kept dose and the plan\'s own doses', async t => {
  const h = await reminderFixture(t);
  await h.switchPlan(h.next, 0); await h.tick();
  assert.equal(h.stored(h.id), 1, 'The earlier revision\'s own stored switch is still on; it is not what decides');
  await h.at(SATURDAY); assert.deepEqual(h.sent(), [], 'Before 398a this sent the kept dose');
  await h.at(NEXT_THURSDAY); assert.deepEqual(h.sent(), [], 'An ordinary dose follows its plan\'s switch, as before');
  assert.equal(h.calls.length, 0);
});
test('398a item 2: off, a scheduled run, then on again: the kept dose and the plan\'s own doses remind', async t => {
  const h = await reminderFixture(t);
  await h.switchPlan(h.next, 0); await h.tick();
  assert.deepEqual(h.rows(), ['first'], 'The run removed the switched-off revision\'s scheduler row');
  h.set(FRIDAY + 3600000); await h.switchPlan(h.next, 1);
  assert.deepEqual(h.rows(), ['current', 'first'], 'Switching on restores the rows of the plan\'s revisions');
  await h.at(SATURDAY); assert.deepEqual(h.sent(), ['2030-03-14']);
  await h.at(NEXT_THURSDAY); assert.deepEqual(h.sent(), ['2030-03-14', '2030-03-21']);
  assert.equal(h.calls.length, 2);
});
test('398a item 2: a plan switched off before the edit and on after it reminds about the kept dose, whatever the earlier revision stored', async t => {
  const h = await reminderFixture(t, {offBeforeEdit:true});
  assert.deepEqual([h.stored(h.id), h.stored(h.next)], [0, 0], 'The new revision copied the switch at insert');
  await h.at(SATURDAY - 3600000); assert.deepEqual(h.sent(), []);
  h.set(SATURDAY - 1800000); await h.switchPlan(h.next, 1);
  assert.equal(h.stored(h.id), 0, 'The earlier revision still stores off');
  await h.at(SATURDAY); assert.deepEqual(h.sent(), ['2030-03-14'], 'Before 398a nothing was sent');
  await h.at(NEXT_THURSDAY); assert.deepEqual(h.sent(), ['2030-03-14', '2030-03-21']);
});
test('398a item 2: an ordinary dose is unchanged: an unedited plan follows only its own switch, and another plan\'s switch does not reach it', async t => {
  const h = await reminderFixture(t);
  const other = (await h.api('plans', 'POST', {...PLAN, medication_id:'wegovy', start_date:'2030-03-18', steps:[], local_time:'11:00'})).data.id;
  await h.switchPlan(h.next, 0); await h.tick();
  await h.at(Date.parse('2030-03-18T11:00:00Z')); assert.deepEqual(h.sent(), ['2030-03-18'], 'The other plan reminds while this plan is off');
  await h.switchPlan(other, 0); await h.tick();
  await h.at(Date.parse('2030-03-25T11:00:00Z')); assert.deepEqual(h.sent(), ['2030-03-18'], 'Off silences it');
  h.set(Date.parse('2030-03-25T12:00:00Z')); await h.switchPlan(other, 1); await h.tick();
  await h.at(Date.parse('2030-04-01T11:00:00Z')); assert.deepEqual(h.sent(), ['2030-03-18', '2030-04-01'], 'On again reminds');
});
test('398a item 2: a deleted plan\'s kept dose has no reminder, also with the switch on', async t => {
  const h = await reminderFixture(t);
  assert.equal((await h.api('plans/' + h.next, 'DELETE')).status, 200);
  await h.switchPlan(h.next, 1); await h.tick();
  await h.at(SATURDAY); assert.deepEqual(h.sent(), []);
  await h.at(NEXT_THURSDAY); assert.deepEqual(h.sent(), []);
});
test('398a item 2: the /v1 plan reminder write restores the scheduler row in its own transaction when switching on, and not when switching off', async t => {
  const f = writeFixture(t), sql = f.db.sqlite, key = (await f.key('owner', {can_write:true})).key;
  sql.exec("INSERT INTO reminder_preferences(user_id,enabled) VALUES('owner',1)");
  const row = () => sql.prepare("SELECT count(*) n FROM reminder_schedule WHERE user_id='owner' AND plan_id='plan'").get().n;
  assert.equal(row(), 1, 'Reminders on: the plan has its row');
  // A scheduled run while the switch was off removed the row.
  sql.exec("UPDATE reminder_plan_settings SET enabled=0 WHERE plan_id='plan'; DELETE FROM reminder_schedule WHERE plan_id='plan'");
  const off = await f.save(key, 'plan-reminders/plan', {enabled:0}, {method:'PUT', id:intent(f.now()), token:await f.version(key)});
  assert.equal(off.status, 200, JSON.stringify(off.body)); assert.equal(row(), 0, 'Off restores nothing');
  const on = await f.save(key, 'plan-reminders/plan', {enabled:1}, {method:'PUT', id:intent(f.now()), token:await f.version(key)});
  assert.equal(on.status, 200, JSON.stringify(on.body)); assert.equal(row(), 1, 'On restores the row');
  assert.equal(sql.prepare("SELECT enabled FROM reminder_plan_settings WHERE plan_id='plan'").get().enabled, 1);
});
test('398a item 2: the kept dose follows the current revision\'s switch in selection and at claim; the save path restores rows only when switching on', () => {
  const source = read('../server/reminders.js'), api = read('../server/reminders-api.js');
  assert.match(source, /const on=o=>o\.at>=until\?snapshot\.current\?\.enabled\?\?schedule\.enabled:schedule\.enabled;/);
  assert.match(source, /x\.plan_id IN \(s\.plan_id,\?\)/);
  assert.match(api, /\.\.\.\(body\.enabled\?\[restore\]:\[\]\)/);
  assert.equal(readdirSync(new URL('../migrations/', import.meta.url)).filter(n => n.endsWith('.sql')).sort().at(-1), '0042_kept_doses.sql', 'plan-tidy-1 adds no migration; 0037 is oauth-open-1, 0038 dose-options-1, 0039 i18n-4-3, 0040 composition-2, 0041 dose-pens-1 and 0042 early-dose-1');
});

// Item 3: compact Next doses rows.
const css = read('../public/styles.css');
function cssRules(source, width) {
  const out = [];
  const visit = text => {
    text = text.replace(/\/\*[^]*?\*\//g, ''); let start = 0;
    while (start < text.length) {
      const open = text.indexOf('{', start); if (open < 0) break;
      let end = open + 1, depth = 1; while (depth && end < text.length) { const c = text[end++]; if (c === '{') depth++; if (c === '}') depth--; }
      const selector = text.slice(start, open).trim(), body = text.slice(open + 1, end - 1); start = end;
      if (selector.startsWith('@')) {
        if (!selector.startsWith('@media')) continue;
        const min = selector.match(/min-width:(\d+)px/), max = selector.match(/max-width:(\d+)px/);
        if ((min || max) && (!min || width >= +min[1]) && (!max || width <= +max[1])) visit(body);
        continue;
      }
      let nesting = 0, part = ''; const selectors = [];
      for (const c of selector) { if (c === '(') nesting++; if (c === ')') nesting--; if (c === ',' && !nesting) { selectors.push(part.trim()); part = ''; } else part += c; }
      selectors.push(part.trim());
      out.push({selectors, values:Object.fromEntries(body.split(';').filter(v => v.includes(':')).map(v => { const i = v.indexOf(':'); return [v.slice(0, i).trim(), v.slice(i + 1).trim()]; }))});
    }
  };
  visit(source); return out;
}
const declared = (width, ...selectors) => Object.assign({}, ...cssRules(css, width).filter(r => r.selectors.some(s => selectors.includes(s))).map(r => r.values));
// The resolved button size, by the declarations that apply in source order (the later rules here are also the more specific ones).
function buttonSize(width, selectors, custom = {}) {
  const v = declared(width, 'button', ...selectors), [block, inline = block] = (v.padding ?? '').split(/\s+/);
  let paddingInline = (v['padding-inline'] ?? inline).replace(/var\(--row-action-padding,(\d+px)\)/, (_, fallback) => custom['--row-action-padding'] ?? fallback);
  const calc = /^calc\((\d+)px - (\d+)px\)$/.exec(paddingInline); if (calc) paddingInline = `${calc[1] - calc[2]}px`;
  return {'font-size':v['font-size'], 'padding-block':block, 'padding-inline':paddingInline, 'min-height':v['min-height']};
}
const UPCOMING = ['.occurrence-row button', ':is(.jab-row,.occurrence-row,.vial-row)>:is(.row-actions,.button-row)>button', '[data-compact-entry]>.button-row>button'];
// Bounded glyph estimate (the row-actions.test.mjs heuristic); it does not measure browser fonts or layout.
const plain = html => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const advance = (s, size, bold = false) => [...plain(s)].reduce((n, c) => n + (c === ' ' ? 0.28 : /[ilI.,:;'!|]/.test(c) ? 0.25 : /[mwMW@]/.test(c) ? 0.85 : /[A-Z]/.test(c) ? 0.65 : /[0-9]/.test(c) ? 0.56 : 0.50) * size, 0) * (bold ? 1.03 : 1);
const rowText = html => { const m = /<strong>([^<]*)<\/strong>([\s\S]*)$/.exec(html); return advance(m[1], 14, true) + advance(m[2], 14); };
const buttonWidth = (label, padding) => advance(label, 14, true) + 2 * padding + 2;

test('398a item 3: Next doses rows put the button in the row\'s own line, with the Upcoming row-action size; names, removed rows and the pending line are unchanged', () => {
  const data = nextDosesFixture(), plan = data.plans[0], now = NEXT_DOSES_NOW;
  const html = plannerUI.renderNextDoses(data, editedPlan(plan, {}), {now, oldId:plan.id, locale:'en-GB'});
  const rows = [...html.matchAll(/<li class="next-dose-row" data-next-dose="(\w+)">([\s\S]*?)<\/li>/g)].map(m => [m[1], m[2]]);
  assert.equal(rows.length, 5);
  for (const [kind, row] of rows) {
    const m = /^<p class="next-dose-text"><strong>([^<]+)<\/strong>[\s\S]*?<\/p><button type="button" data-editor-add="step" data-step-date="(\d{4}-\d{2}-\d{2})" aria-label="Change dose from ([^"]+)">Change from here<\/button>$/.exec(row);
    assert.ok(m, kind + ': text, then the button, both directly in the row');
    assert.equal(m[3], m[1], 'The accessible name still names the day');
  }
  assert.equal(plannerUI.CHANGE_FROM_HERE, 'Change from here');
  // No class on the button, as on the Upcoming row actions (Move, Skip, Mark as taken): the size comes from the row's rules.
  const upcomingButtons = [...plannerUI.renderPlan(data, {now, month:'2025-11'}).matchAll(/<button data-occurrence="[^"]+" data-occ-action="[^"]+">/g)];
  assert.ok(upcomingButtons.length > 0); assert.doesNotMatch(html, /<button[^>]*class=/);
  for (const width of [360, 390, 1280]) {
    const custom = {'--row-action-padding':declared(width, '.occurrence-row')['--row-action-padding']};
    const own = buttonSize(width, ['.next-dose-row>button']), row = buttonSize(width, UPCOMING, custom);
    assert.deepEqual(own, row, `${width} px: the same font size, padding and touch height as an Upcoming action`);
    assert.equal(own['min-height'], '44px'); assert.equal(declared(width, '.next-dose-row>button').flex, 'none');
  }
  assert.deepEqual(buttonSize(360, ['.next-dose-row>button']), {'font-size':'14px', 'padding-block':'8px', 'padding-inline':'6px', 'min-height':'44px'});
  // The row is one wrapping flex line: the text takes its own width and the button wraps under it only when both do not fit.
  const line = css.split('\n').find(l => l.startsWith('.next-doses{'));
  assert.match(line, /\.next-dose-row\{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 8px;/);
  assert.match(line, /\.next-dose-text\{flex:1 1 auto;min-width:0;overflow-wrap:anywhere\}/);
  assert.match(line, /\.next-dose-row>button\{flex:none;font-size:14px;padding:8px 10px\}/);
  // Removed rows and the pending line: the 391a markup, unchanged.
  const removed = plannerUI.renderNextDoses(data, editedPlan(plan, NARROW_CHANGE), {now, oldId:plan.id, locale:'en-GB'});
  assert.ok(removed.includes('<li class="next-dose-row" data-next-dose="removed"><p class="next-dose-text"><span>11 Dec (skipped)</span> <span class="next-dose-status">Will be removed</span></p></li>'));
  assert.equal(plannerUI.NEXT_DOSES_PENDING, '<p class="fine">Fill in the schedule to see the next doses.</p>');
  assert.equal(plannerUI.renderNextDoses(data, editedPlan(plan, {}), {now, oldId:plan.id, replace:true}), plannerUI.NEXT_DOSES_PENDING);
});

test('398a item 3: by the bounded glyph estimate, an ordinary row and its button share a line at 360 and 390 px, the long label would not fit at 360 px, and a long moved row wraps', () => {
  assert.equal(declared(360, 'main').padding, '22px 20px 18px', 'Phone pages keep a 20 px side padding');
  const gap = +declared(360, '.next-dose-row').gap.split(' ')[1].replace('px', ''), html = plannerUI.renderNextDoses(nextDosesFixture(), editedPlan(nextDosesFixture().plans[0], {}), {now:NEXT_DOSES_NOW, oldId:'sample-weekly-plan', locale:'en-GB'});
  const texts = [...html.matchAll(/<p class="next-dose-text">([\s\S]*?)<\/p>/g)].map(m => m[1]), [ordinary, moved] = [texts[0], texts[1]];
  assert.match(plain(ordinary), /^Thu 27 Nov, 17:00, 1\.2 mg$/); assert.match(plain(moved), /^Thu 4 Dec, moved to Fri 5 Dec 08:00, 1\.2 mg$/);
  const fits = (text, label, width, padding = 6) => rowText(text) + gap + buttonWidth(label, padding) <= width - 40;
  assert.equal(fits(ordinary, 'Change from here', 360), true);
  assert.equal(fits(ordinary, 'Change dose from here', 360), false, 'Hence the shorter visible label');
  assert.equal(fits(ordinary, 'Change from here', 390), true);
  assert.equal(fits(moved, 'Change from here', 360), false, 'The long moved row puts its button under the text');
  // Nearby contrast, the 391a rule: a 14em text basis with 12 px gap and 10 px padding left no room for the button at 390 px.
  assert.ok(14 * 14 + 12 + buttonWidth('Change dose from here', 10) > 390 - 40);
});

// Item 4: Replace from date without a date. The real app.js controller (plan-next-doses pattern).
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
  return {nodes, page, click, flush, timers, writes:() => calls.filter(c => c[1] !== 'GET')};
}
function planForm(html) {
  const values = formValues(html), input = (name, index) => ({name, focus() {}, setAttribute() {}, get value() { return values[name]?.[index]; }});
  const button = {disabled:false, hidden:false, textContent:'Save plan', focus() {}, insertAdjacentHTML() {}};
  const form = {id:'plan-form', values, dataset:{}, elements:{medication_id:{value:values.medication_id[0]}}, closest:() => form,
    querySelector:s => s === '[name="start_date"]' ? input('start_date', 0) : s === '[name="dose"]' ? input('dose', 0) : s === '[type="submit"]' ? button : null, querySelectorAll:() => []};
  return form;
}
async function editorFor(f, h, action) {
  await h.click({[action]:f.id});
  const form = planForm(h.nodes['#app'].innerHTML); h.nodes['#plan-form'] = form;
  const type = () => { const mark = h.timers.length; h.page.input({target:{closest:() => form}}); h.flush(mark); };
  return {form, type, curve:() => h.nodes['#plan-preview'].innerHTML, list:() => h.nodes['#plan-next-doses'].innerHTML};
}
async function editorFixture(t) {
  const f = noteFixture(t), owner = (path, method = 'GET', body) => f.call(path, method, body, {actor:'owner'});
  const id = (await okay(await owner('plans', 'POST', PLAN), 201)).id;
  await okay(await owner(`occurrences/${id}:2030-03-21`, 'PUT', {action:'move', date:'2030-03-22', time:'09:00'}));
  const state = () => ['plans', 'occurrence_overrides', 'jabs', 'plan_steps'].map(name => JSON.stringify(f.DB.sqlite.prepare(`SELECT * FROM ${name} WHERE user_id='owner' ORDER BY 2`).all())).join('\n');
  return {...f, owner, id, state, bootstrap:async () => okay(await owner('bootstrap'))};
}
test('398a item 4: Replace from date without a date shows the waiting line in Next doses and in the curve; with a date both start there as before', async t => {
  const f = await editorFixture(t), h = await appHarness(f), data = await f.bootstrap(), saved = f.state();
  const e = await editorFor(f, h, 'planReplace');
  assert.match(h.nodes['#app'].innerHTML, /<h1>Replace plan<\/h1>[\s\S]*<input name="from_date" type="date" required>/);
  e.type();
  assert.equal(e.list(), plannerUI.NEXT_DOSES_PENDING);
  assert.equal(e.curve(), plannerUI.REPLACE_CURVE_PENDING);
  assert.equal(plannerUI.REPLACE_CURVE_PENDING, '<p>Choose the date to replace from to see the preview.</p>');
  // A past date waits too, as the list did (a save rejects it).
  e.form.values.from_date = ['2030-03-13']; e.type();
  assert.deepEqual([e.list(), e.curve()], [plannerUI.NEXT_DOSES_PENDING, plannerUI.REPLACE_CURVE_PENDING]);
  // With today or a later date, both show the range they showed before 398a: the list from the replace date, the curve unchanged.
  for (const fromDate of ['2030-03-14', '2030-03-20']) {
    e.form.values.from_date = [fromDate]; e.type();
    const draft = plannerUI.readPlanFields(new FakeFormData(e.form), data.settings, data), options = {now:NOW, oldId:f.id, fromDate};
    assert.equal(e.list(), plannerUI.renderNextDoses(data, draft, {...options, replace:true}), fromDate);
    assert.equal(plannerUI.nextDoses(data, draft, {...options, replace:true}).start, Math.max(NOW, Date.parse(fromDate + 'T00:00:00Z')), 'The save\'s cutoff: the replace date, bounded below by now');
    assert.match(e.curve(), /data-draft-graph/);
    assert.equal(e.curve(), plannerUI.draftPlotMarkup(plannerUI.draftPlot(data, draft, {...options, chartWidth:316})), fromDate + ': the curve is the one drawn before');
  }
  assert.deepEqual(h.writes(), []); assert.equal(f.state(), saved);
});
test('398a item 4: Edit plan and a new plan are unchanged: their curve and list draw without any date', async t => {
  const f = await editorFixture(t), h = await appHarness(f), data = await f.bootstrap();
  const e = await editorFor(f, h, 'planEdit');
  e.type();
  assert.match(e.list(), /^<ol class="next-dose-list"/); assert.match(e.curve(), /data-draft-graph/);
  const draft = plannerUI.readPlanFields(new FakeFormData(e.form), data.settings, data);
  assert.equal(e.curve(), plannerUI.draftPlotMarkup(plannerUI.draftPlot(data, draft, {now:NOW, oldId:f.id, fromDate:null, chartWidth:316})));
  // The shared helpers: only a Replace from date without an accepted date waits.
  for (const options of [{}, {oldId:f.id}, {oldId:f.id, fromDate:'2030-03-20'}]) assert.equal(plannerUI.replaceDatePending(data, {now:NOW, ...options}), false, JSON.stringify(options));
  for (const fromDate of [null, '', '2030-03-13', 'not-a-date']) assert.equal(plannerUI.replaceDatePending(data, {now:NOW, oldId:f.id, fromDate, replace:true}), true, String(fromDate));
  assert.match(plannerUI.renderDraftCurve(data, draft, {now:NOW, chartWidth:316}), /data-draft-graph/, 'A new plan draws as before');
  assert.equal(plannerUI.renderDraftCurve(data, draft, {now:NOW, chartWidth:316, oldId:f.id, replace:true}), plannerUI.REPLACE_CURVE_PENDING);
});
test('398a: an untouched Edit plan or Replace from date still saves nothing', async t => {
  const f = await editorFixture(t), h = await appHarness(f), saved = f.state();
  for (const [action, fromDate] of [['planEdit', null], ['planReplace', '2030-03-20']]) {
    const e = await editorFor(f, h, action);
    if (fromDate) e.form.values.from_date = [fromDate];
    e.type();
    await h.page.submit({target:e.form, preventDefault() {}});
    assert.deepEqual(h.writes(), [], action); assert.equal(h.nodes['#message'].textContent, 'No changes to save.', action); assert.equal(f.state(), saved, action);
  }
});

test('plan-tidy-1 previews: four standalone pages show one plan line with the kept dose, compact Next doses rows and Replace from date waiting', () => {
  const root = new URL('../../previews/', import.meta.url), themes = ['light', 'light', 'dark', 'light'], widths = [390, 390, 360, 390];
  const pages = PLAN_TIDY_PAGES.map((name, i) => {
    const html = readFileSync(new URL(name + '.html', root), 'utf8');
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1, name);
    assert.ok(html.includes(`<html lang="en" data-theme="${themes[i]}">`), name);
    assert.ok(html.includes(`--preview-width:${widths[i]}px`), name);
    assert.doesNotMatch(html, /<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i, name);
    assert.match(html, /Synthetic preview/, name);
    assert.ok(html.includes('.next-dose-row>button{padding-inline:6px}') || i === 0, name + ': the phone row-action size is inlined');
    return html.split('<body>')[1];
  });
  const rows = page => [...page.matchAll(/<li class="next-dose-row" data-next-dose="(\w+)"><p class="next-dose-text">([\s\S]*?)<\/p>(<button type="button" data-editor-add="step" data-step-date="[^"]+" aria-label="([^"]+)">Change from here<\/button>)?<\/li>/g)].map(m => [m[1], plain(m[2]), m[4] ?? null]);
  // 01: one plan line; the Saturday dose moved from Thursday leads Upcoming with its actions; both revisions in Plan details.
  assert.match(pages[0], /<h1>Plan<\/h1>/);
  assert.equal(planRows(pages[0]).length, 1); assert.doesNotMatch(section(pages[0], 'plan-plans'), /Earlier revision/);
  assert.match(upcoming(pages[0])[0], new RegExp(`entry-unit">1\\.2${NBSP}mg</span></strong><span class="entry-date">29 Nov 2025, 10:00</span><span class="entry-status muted">Moved from Thu 27 Nov</span>`));
  assert.deepEqual(buttons(upcoming(pages[0])[0]), ['Move', 'Reset', 'Skip', 'Mark as taken']);
  assert.deepEqual(revisions(pages[0]), ['Ozempic · 6 Nov 2025 · Earlier revision', 'Ozempic · 6 Nov 2025']);
  // 02: Edit plan with the dose change, the carried move and the carried skip; every row has its button in the row.
  assert.match(pages[1], /<h1>Edit plan<\/h1>/); assert.match(pages[1], /name="step_date" value="2025-11-27"/);
  assert.deepEqual(rows(pages[1]), [['planned', 'Thu 27 Nov, 17:00, 1.2 mg', 'Change dose from Thu 27 Nov'], ['moved', 'Thu 4 Dec, moved to Fri 5 Dec 08:00, 1.2 mg', 'Change dose from Thu 4 Dec'], ['skipped', 'Thu 11 Dec Skipped', 'Change dose from Thu 11 Dec'], ['planned', 'Thu 18 Dec, 17:00, 1.2 mg', 'Change dose from Thu 18 Dec'], ['planned', 'Thu 25 Dec, 17:00, 1.2 mg', 'Change dose from Thu 25 Dec']]);
  // 03: 360 px dark, every 14 days: the long moved row with its button and one row marked Will be removed (no button).
  assert.match(pages[2], /name="interval_days" type="number" min="1" max="90" value="14"/);
  assert.deepEqual(rows(pages[2]).slice(0, 3), [['moved', 'Thu 4 Dec, moved to Fri 5 Dec 08:00, 1.2 mg', 'Change dose from Thu 4 Dec'], ['removed', '11 Dec (skipped) Will be removed', null], ['planned', 'Thu 18 Dec, 17:00, 1.2 mg', 'Change dose from Thu 18 Dec']]);
  assert.equal(rows(pages[2]).filter(r => r[0] === 'removed').length, 1);
  // 04: Replace from date with no date: the list and the curve both wait, with no chart drawn.
  assert.match(pages[3], /<h1>Replace plan<\/h1>[\s\S]*<input name="from_date" type="date" required>/);
  assert.ok(pages[3].includes(`<div id="plan-next-doses">${plannerUI.NEXT_DOSES_PENDING}</div>`));
  assert.ok(pages[3].includes(`<div id="plan-preview">${plannerUI.REPLACE_CURVE_PENDING}</div>`));
  assert.doesNotMatch(pages[3], /data-draft-graph/);
});
