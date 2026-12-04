import test from 'node:test';
import { installCoachHarness } from './coach-client-harness.mjs';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import * as logs from '../public/lib/logs.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as planner from '../public/lib/planner.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as chart from '../public/lib/chart.js';
import * as setupUI from '../public/lib/setup.js';
import * as sessionUI from '../public/lib/session.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as sourcesUI from '../public/lib/sources.js';
import {DAY} from '../public/lib/engine.js';
import {calendarLogsFixture,logsFixture,oralFixture,FIXTURE_NOW} from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const opts={now:FIXTURE_NOW};
const empty=()=>({...calendarLogsFixture(),jabs:[],weights:[],side_effects:[],feelings:[],vials:[],plans:[],occurrence_overrides:[]});
const rowCount=html=>[...html.matchAll(/data-log-kind=|class="occurrence-row"/g)].length;

// Controller harness copied from logs-calendar.test.mjs, with a start hash.
function controller(data,t,confirm=()=>true,hash='#all-entries') {
  const nodes={},windows={},location={hash},requests=[];
  const element=()=>({innerHTML:'',textContent:'',dataset:{},hidden:false,listeners:{},setAttribute(){},focus(){},scrollIntoView(){},contains(){return true;},addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);},async fire(type,event){for(const fn of this.listeners[type]??[])await fn(event);},querySelector(){return null;}});
  for(const id of ['#app','#dialog-root','#message'])nodes[id]=element();
  const dialogs={};
  for(const id of ['#day-view','#jab-dialog','#log-dialog']){
    const controls=Object.fromEntries(['[type="submit"]','.repeat-jab','#repeat-plan','#jab-error','[role="alert"]'].map(key=>[key,element()]));
    const form={...element(),values:{},querySelector:s=>controls[s]??null,querySelectorAll:()=>[]};
    dialogs[id]={...element(),form,showModal(){this.open=true;},close(){this.open=false;return this.fire('close');},querySelector:s=>s==='form'?form:s==='[data-action="close"]'?{}:element()};
  }
  nodes['#dialog-root'].contains=node=>Object.entries(dialogs).some(([id,d])=>d===node&&nodes['#dialog-root'].innerHTML.includes('id="'+id.slice(1)+'"'));
  const document={querySelector:s=>dialogs[s]?(nodes['#dialog-root'].innerHTML.includes('id="'+s.slice(1)+'"')?dialogs[s]:null):nodes[s]??null,querySelectorAll:()=>[],addEventListener(){}};
  const previous=globalThis.document;globalThis.document=document;t.after(()=>globalThis.document=previous);
  const context=createContext({...render,...dueUI,...chart,entryTime,setupUI,plannerUI,planner,logsUI,logsController,jabController,sessionUI,sourcesUI,DAY,BRAND:{name:'Peakfade'},location,document,
    window:{PeakfadeTheme:{apply(){}},addEventListener(k,fn){windows[k]=fn;}},Date:class extends Date{static now(){return FIXTURE_NOW;}},setInterval(){},clearInterval(){},setTimeout(){},clearTimeout(){},confirm,
    fetch:async(path,options)=>{requests.push({path,options});return Response.json(path==='/api/bootstrap'?structuredClone(data):{saved:true});},
  });
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm,''),context);
  const click=(dataset,attributes=[])=>nodes['#app'].fire('click',{preventDefault(){},target:{closest:selector=>selector==='[data-see-logs]'?(dataset.seeLogs?{dataset}:null):{dataset,hasAttribute:name=>attributes.includes(name)}}});
  return {nodes,dialogs,requests,windows,location,click};
}

test('203a Settings offers Install Peakfade only when the browser can install, otherwise a hint, and says when installed', async t => {
  const data = calendarLogsFixture();
  const hint = render.renderSettings(data, { now: FIXTURE_NOW });
  assert.ok(hint.includes('<section class="panel"><h2>Install Peakfade</h2><div id="install-app">'));
  assert.ok(hint.indexOf('Install Peakfade') < hint.indexOf('Download your data'));
  assert.match(hint, /install icon in the address bar/);
  assert.doesNotMatch(hint, /data-install-app/);
  assert.match(render.renderSettings(data, { now: FIXTURE_NOW, install: 'ready' }), /<button class="primary" data-install-app="prompt">Install Peakfade<\/button>/);
  const done = render.renderSettings(data, { now: FIXTURE_NOW, install: 'installed' });
  assert.match(done, /Peakfade is installed on this device/); assert.doesNotMatch(done, /data-install-app|address bar/);
  const h = controller(calendarLogsFixture(), t, () => true, '#settings'); await new Promise(setImmediate);
  assert.match(h.nodes['#app'].innerHTML, /<div id="install-app"><p class="fine">Chrome or Edge/);
  h.nodes['#install-app'] = { innerHTML: '' };
  let prompted = 0;
  const event = { prompt: async () => { prompted++; }, userChoice: Promise.resolve({ outcome: 'accepted' }), preventDefault() { throw new Error('Keep the browser install banner'); } };
  h.windows.beforeinstallprompt(event);
  assert.match(h.nodes['#install-app'].innerHTML, /data-install-app="prompt"/);
  await h.click({ installApp: 'prompt' });
  assert.equal(prompted, 1);
  assert.match(h.nodes['#install-app'].innerHTML, /Peakfade is installed on this device/);
  await h.click({ installApp: 'prompt' }); assert.equal(prompted, 1);
  h.windows.appinstalled(); assert.match(h.nodes['#install-app'].innerHTML, /installed on this device/);
});
test('Plan Show all, Settings sites and All entries day groups have distinct separators', () => {
  const css = read('../public/styles.css');
  for (const rule of ['.month-entries>.disclosure-link{margin-top:12px}', '.panel>details:first-child{border-top:0;padding-top:0}', '.log-day{margin:0;padding:20px 0 0;border-top:1px solid var(--border)}', '.log-day>.log-entry:last-child{border-bottom:0}', '.logs-list>[data-logs-more]{margin-top:12px}', '.log-entry{border-radius:0px}']) assert.ok(css.includes(rule), rule);
  assert.match(render.renderSettings(calendarLogsFixture(), { now: FIXTURE_NOW }), /<section class="panel"><details id="injection-sites">/);
});

test('Graph readout keeps each level right next to its medicine name', () => {
  const css = read('../public/styles.css');
  // readout-range-1: one flex row per medicine: name, level, then the 7-day average; the average wraps as a whole.
  assert.ok(css.includes('.readout-values,.graph-panel .readout-values{display:grid;grid-template-columns:minmax(0,1fr);row-gap:0}'));
  assert.ok(css.includes('.readout-values strong{display:flex;flex-wrap:wrap;column-gap:8px;align-items:baseline;min-width:0}'));
  assert.ok(css.includes('.readout-average{white-space:nowrap}'));
});

test('Settings retains Install and Download before Support, with Facts and sources under Medicine model details', () => {
  const data = calendarLogsFixture();
  const html = render.renderSettings(data, { now: FIXTURE_NOW, extra: '<section class="panel"><h2>Phase texts</h2></section>' });
  const at = s => { const i = html.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at('<div class="profile-weight">') < at('<section class="panel settings-sources"><a href="#sources/medicine-values">Facts and sources</a></section>'));
  assert.ok(at('Medicine model details') < at('class="panel settings-sources"'));
  // Settings tabs: Install Peakfade is on General, before the Medicines tab; Your data is on Account.
  assert.ok(at('<h2>Install Peakfade</h2>') < at('Injection sites (') && at('Injection sites (') < at('<h2>Phase texts</h2>') && at('<h2>Phase texts</h2>') < at('<h2>Your data</h2>'));
  assert.ok(at('<h2>Your data</h2>') < at('<h2>Support</h2>'));
  assert.equal(html.lastIndexOf('<section'), html.indexOf('<section class="panel settings-support"><h2>Support</h2>'));
  assert.equal((html.match(/>Facts and sources</g) || []).length, 1);
  assert.ok(read('../public/styles.css').includes('.settings-sources a{font-size:17px;font-weight:600}'));
  assert.ok(read('../public/app.js').includes("install:installState(),extra:plannerUI.renderTextSettings(data)})"));
});

test('Footer keeps the disclaimer and adds open source, AGPL-3.0 licence, source code, EU data and contact links', () => {
  const html = render.shell('<h1>Test</h1>', 'settings');
  const f = html.match(/<footer>([\s\S]*?)<\/footer>/)[1];
  assert.ok(f.startsWith('<p>Not medical advice.</p><p class="footer-links"><span>Free and open source</span>'));
  assert.ok(f.includes('<a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noopener noreferrer">AGPL-3.0 licence</a>'));
  assert.doesNotMatch(html, /MIT/);
  assert.ok(f.includes('<a href="https://github.com/CrankAddict/peakfade" target="_blank" rel="noopener noreferrer">Source code</a>'));
  assert.ok(f.includes('<a href="#sources/your-data">Data stored in the EU</a>'));
  assert.ok(f.includes('<a href="mailto:support@peakfade.com">support@peakfade.com</a>'));
  assert.equal((html.match(/<footer>/g) || []).length, 1);
  // The licence file comes with the clean public snapshot at launch, not this private source.
  assert.throws(() => read('../LICENSE'), /ENOENT/);
  // i18n-3-9: Facts and sources says its words through the catalog (sources.data.stored.text); the page draws the sentence under Your data.
  assert.match(sourcesUI.renderSources(oralFixture()), /id="source-your-data"[^]*Your data is stored in the EU\./);
  assert.match(read('../public/lib/i18n/en/sources.js'), /'sources\.data\.stored\.text':"Your data is stored in the EU\./);
  for (const rule of ['.footer-links{display:flex;flex-wrap:wrap;row-gap:2px}', '.footer-links>span::before{content:"·";display:inline-block;width:15px;text-align:center}']) assert.ok(read('../public/styles.css').includes(rule), rule);
});

test('Main menu Logs opens Doses, the first Logs tab, and stays marked on every Logs page', () => {
  for (const tab of ['all-entries', 'jabs', 'weight', 'recap', 'vials']) {
    const nav = render.shell('<h1>x</h1>', tab).match(/<nav aria-label="Main navigation">([\s\S]*?)<\/nav>/)[1];
    assert.match(nav, /<a href="#doses" aria-current="page">Logbook<\/a>/);
    assert.doesNotMatch(nav, /#all-entries/);
  }
  const home = render.shell('<h1>x</h1>', 'home').match(/<nav aria-label="Main navigation">([\s\S]*?)<\/nav>/)[1];
  assert.match(home, /<a href="#doses" >Logbook<\/a>/);
});

test('Coach: footer separators start each item and the first one on every line is clipped, so no line ends with a dot', () => {
  const css = read('../public/styles.css');
  assert.ok(css.includes('.footer-links{margin-left:-15px;clip-path:inset(-8px -8px -8px 10px)}'));
  assert.doesNotMatch(css, /\.footer-links>span[^{]*::after/);
});

test('Coach plus polish: laptop Weight keeps readable chart text and marks missing values', async () => {
  const css = read('../public/styles.css');
  const block = css.slice(css.indexOf('/* Weight chart coordinates'));
  assert.match(block, /@media\(min-width:761px\)\{[^]*\.page-weight \.weight-chart \.axis\{font-size:14px\}/);
  const { renderWeight } = await import('../public/lib/logs-ui.js');
  const { weightPreviewFixture, FIXTURE_NOW } = await import('../scripts/fixtures.mjs');
  const one = weightPreviewFixture(); one.weights = one.weights.slice(0, 1);
  assert.match(renderWeight(one, { now: FIXTURE_NOW }), /<dd class="no-value">Not enough entries<\/dd>/);
  assert.doesNotMatch(renderWeight(weightPreviewFixture(), { now: FIXTURE_NOW }), /<dd class="no-value">[^<]*<a/);
});

test('Coach: calendar month title opens a quick month and year choice on both calendars', async () => {
  const { renderMonthCalendar, renderMonthPicker } = await import('../public/lib/logs-ui.js');
  const plan = renderMonthCalendar('2030-03', () => ({}));
  assert.match(plan, /<h2><button type="button" class="month-title" data-month-picker="month" data-shown-month="2030-03" aria-expanded="false">March 2030<span class="visually-hidden">, choose month and year<\/span>/);
  assert.match(renderMonthCalendar('2030-03', () => ({}), { monthAttribute: 'logs-month', dayAttribute: 'logs-day' }), /data-month-picker="logs-month"/);
  assert.match(plan, /data-month="-1"[^]*data-month="1"/);
  const p = renderMonthPicker('2030-03', 2030, '2026-11');
  assert.equal((p.match(/data-picker-month="2030-\d\d"/g) || []).length, 12);
  assert.match(p, /data-picker-month="2030-03" data-picker-for="month" aria-label="March 2030" aria-current="true">Mar</);
  assert.equal((p.match(/aria-current/g) || []).length, 1);
  assert.match(p, /data-picker-year="2029" data-picker-for="month" aria-label="Previous year">/);
  assert.match(renderMonthPicker('2030-03', 2030, '2026-11', 'logs-month'), /class="month-picker" data-picker-for="logs-month"/);
  assert.match(p, /data-picker-month="2026-11" data-picker-for="month">This month</);
  assert.match(renderMonthPicker('1900-01', 1850, '2026-11'), /data-picker-year="1899" data-picker-for="month" aria-label="Previous year" disabled/);
  assert.match(renderMonthPicker('2199-12', 2400, '2026-11'), /data-picker-year="2200" data-picker-for="month" aria-label="Next year" disabled/);
  assert.match(renderMonthPicker('2026-11', 2026, '2026-11'), /data-picker-month="2026-11" data-picker-for="month" aria-label="November 2026" aria-current="true" class="picker-today">Nov/);
  const css = read('../public/styles.css'), base = css.slice(0, css.indexOf('/* Laptop round 2.'));
  for (const rule of ['.month-grid[hidden]{display:none}', '.picker-months{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))']) assert.ok(base.includes(rule), rule);
  const app = read('../public/app.js');
  for (const part of ['button.dataset.monthPicker', 'button.dataset.pickerYear', 'button.dataset.pickerMonth', "value<'1900-01'||value>'2199-12'", "if(kind==='logs-month')logsMonth=value;else{month=value;", "event.key!=='Escape'"]) assert.ok(app.includes(part), part);
});
