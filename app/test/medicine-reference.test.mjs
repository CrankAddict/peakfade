import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SUBSTANCES, MEDICATIONS } from '../public/lib/catalog.js';
import { validatePK } from '../public/lib/engine.js';
import { REFERENCE, REFERENCE_STATUSES, searchReference } from '../public/lib/reference.js';
import { renderReferenceAdd } from '../public/lib/settings-ui.js';
import { referenceRows, referenceSource, bindReferenceAdd } from '../public/lib/reference-ui.js';
import { medicationPayload, customMedicationFields } from '../public/lib/medication-ui.js';
import { settingsPage } from '../public/lib/render.js';
import { SHELL_PATHS } from '../public/lib/shell-cache.js';
import { oralFixture } from '../scripts/fixtures.mjs';
import { PLAN_PREFILL_PAGES } from '../scripts/plan-prefill-previews.mjs';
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
import { decimalMark, decimalText } from '../public/lib/decimal.js';

const find = id => REFERENCE.find(row => row.id === id);
const pk = ({halfLife, tmax, F}) => ({halfLife, tmax, F});

test('every record has valid hours, absorption, route, provenance and status', () => {
  assert.equal(new Set(REFERENCE.map(row => row.id)).size, REFERENCE.length);
  assert.deepEqual(REFERENCE_STATUSES, ['approved', 'not approved', 'research only', 'supplement']);
  for (const row of REFERENCE) {
    assert.deepEqual(validatePK(row), pk(row));
    assert.ok(REFERENCE_STATUSES.includes(row.status), row.id);
    assert.ok(['Injection', 'By mouth'].includes(row.route));
    assert.match(row.checked, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(row.sourceText && row.sources.length && row.sources.every(s => s.name && new URL(s.url).protocol === 'https:'));
  }
  const bound = find('caffeine').halfLife / Math.LN2;
  assert.throws(() => validatePK({...find('caffeine'), tmax: bound}), RangeError);
  assert.doesNotThrow(() => validatePK({...find('caffeine'), tmax: bound - 0.01}));
  for (const s of SUBSTANCES) {
    const row = find(s.id);
    assert.equal(row.builtIn, true);
    assert.deepEqual(pk(row), pk(s));
    for (const m of MEDICATIONS.filter(m => m.substance_id === s.id))
      assert.ok(searchReference(m.name).includes(row), m.name);
  }
  assert.equal(find('retatrutide').status, 'research only');
  for (const [id, halfLife, tmax, F] of [
    ['testosterone-cypionate',192,72,1], ['testosterone-enanthate',158,41,1],
    ['testosterone-propionate',19.2,14,1], ['testosterone-undecanoate',1272,168,1],
    ['sustanon-250',168,36,1], ['liraglutide',13,10,0.55], ['dulaglutide',120,48,0.47],
    ['caffeine',5,1,1], ['anastrozole',50,2,1], ['enclomiphene',9,2,1], ['estradiol-oral',13,4,0.05],
    ['estradiol-valerate-oral',14,6,0.03], ['estradiol-valerate-injection',84,48,1], ['estradiol-cypionate-injection',202,50,1],
  ]) assert.deepEqual(pk(find(id)), {halfLife,tmax,F});
  assert.equal(find('enclomiphene').status, 'not approved');
  for (const id of ['anastrozole','enclomiphene']) assert.match(find(id).warning, /Absorption has not been measured/);
  assert.match(find('enclomiphene').warning, /Not the same as clomiphene \(Clomid\)/);
  assert.match(find('estradiol-cypionate-injection').warning, /water-based suspension/);
  assert.equal(find('caffeine').status, 'supplement');
  assert.match(referenceSource(find('caffeine')), /food and supplement ingredient/);
  assert.match(find('caffeine').warning, /varies widely/);
  assert.match(find('dulaglutide').sources[0].name, /Lilly, 17 Nov 2026/);
  assert.match(find('dulaglutide').sources[0].url, /463050bd-2b1c-40f5-b3c3-0a04bb433309/);
});

test('treatment words and common short forms find the medicines (381a)', () => {
  const ids = query => searchReference(query).map(r => r.id).sort();
  const testosterone = ['sustanon-250', 'testosterone-cypionate', 'testosterone-enanthate', 'testosterone-propionate', 'testosterone-undecanoate'];
  for (const query of ['TRT', 'trt', ' Trt ']) assert.deepEqual(ids(query), testosterone);
  const estradiol = ['estradiol-cypionate-injection', 'estradiol-oral', 'estradiol-valerate-injection', 'estradiol-valerate-oral'];
  for (const query of ['HRT', 'hrt']) assert.deepEqual(ids(query), estradiol);
  assert.deepEqual(ids('test cyp'), ['testosterone-cypionate']);
  assert.deepEqual(ids('test c'), ['testosterone-cypionate']);
  assert.deepEqual(ids('test e'), ['testosterone-enanthate']);
  assert.deepEqual(ids('test enan'), ['testosterone-enanthate']);
  assert.deepEqual(ids('test prop'), ['testosterone-propionate']);
  const row = referenceRows(searchReference('trt'), 'trt');
  assert.match(row, /Testosterone cypionate \(TRT\) · Injection/);
  assert.doesNotMatch(referenceRows(searchReference('testo'), 'testo'), /\(TRT\)/);
});

test('search waits for two letters, folds case and accents, caps the results and escapes displayed data', () => {
  for (const query of ['', ' ', ' é ', '1', '25', 'c1', '!?', '\u0301']) assert.deepEqual(searchReference(query), []);
  assert.equal(searchReference('cYp')[0].id, 'testosterone-cypionate');
  assert.equal(searchReference(' TrÚLiCiTy ')[0].id, 'dulaglutide');
  assert.equal(searchReference('CAFE')[0].id, 'caffeine');
  assert.equal(searchReference('sústanon')[0].id, 'sustanon-250');
  const rows = Array.from({length:10}, (_,i) => ({...find('caffeine'), id: String(i), name: 'Café '+i}));
  assert.deepEqual(searchReference('ca', rows), rows.slice(0, 8));
  for (const query of ['erythropoietin','patch','gel']) assert.deepEqual(searchReference(query), []);
  assert.deepEqual(searchReference('estradiol').map(row => row.id), ['estradiol-oral','estradiol-valerate-oral','estradiol-valerate-injection','estradiol-cypionate-injection']);
  assert.deepEqual(searchReference('clomiphene').map(row => row.id), ['enclomiphene']);
  assert.equal(searchReference('Arimidex')[0].id, 'anastrozole');
  assert.equal(searchReference('oestradiol')[0].id, 'estradiol-oral');
  assert.equal(searchReference('Depo-Estradiol')[0].id, 'estradiol-cypionate-injection');
  // "epo" is also a substring of "Depot". Neither those matches nor their aliases are EPO.
  assert.ok(!REFERENCE.some(row => [row.id,row.name,...row.terms].some(value => value.toLowerCase() === 'epo')));
  const encoded = referenceRows([{...rows[0], name:'A < B & "C"', id:'a"b'}]);
  assert.match(encoded, /A &lt; B &amp; &quot;C&quot;/);
  assert.match(encoded, /data-reference-id="a&quot;b"/);
});

test('in Settings only the owner add disclosure has the search, with local shell assets', () => {
  const data = oralFixture(), add = renderReferenceAdd();
  assert.ok(settingsPage(data, {tab:'medicines'}).includes(add));
  for (const role of ['watch','planning']) assert.doesNotMatch(settingsPage({...data,view_context:{role}}, {tab:'medicines'}), /data-reference-search/);
  assert.match(add, /label for="medicine-reference-query">Fill from reference list/);
  assert.match(add, /<ul id="medicine-reference-results" aria-label="Matching medicines" hidden><\/ul>/);
  assert.match(add, /Not listed\? Enter the values from your label or prescriber\./);
  assert.match(add, /not affiliated/);
  assert.ok(add.indexOf('type="search"') < add.indexOf('<form'));
  assert.ok(add.includes(customMedicationFields()));
  assert.ok(SHELL_PATHS.includes('/lib/reference.js') && SHELL_PATHS.includes('/lib/reference-ui.js'));
});

function harness() {
  let focused, active = true;
  const events = [];
  function node() {
    const listeners = new Map();
    return {value:'', addEventListener:(type,fn) => listeners.set(type,fn),
      fire:(type,event) => listeners.get(type)(event), focus(){ focused = this; },
      dispatchEvent(event){ events.push(event.type); }};
  }
  const search = node(), input = node(), status = node(), source = node(), list = node();
  const fields = Object.fromEntries(['name','route','dose_unit','halfLife','tmax','F'].map(k => [k,node()]));
  const form = {elements:{namedItem:k => fields[k]},querySelector:() => source};
  let buttons = [];
  Object.defineProperty(list,'innerHTML',{set(html){
    buttons = Array.from(html.matchAll(/data-reference-id="([^"]+)"/g), ([,id]) => {
      const button = node(); button.dataset = {referenceId:id}; button.closest = () => button; return button;
    });
  }});
  list.querySelectorAll = () => buttons;
  search.querySelector = selector => ({input,ul:list,'[role="status"]':status})[selector];
  bindReferenceAdd({querySelector:s => s === 'form' ? form : search}, () => active);
  return {input, source, status, events, fields, list, buttons:() => buttons, focus:() => focused,
    type(value){input.value = value;input.fire('input');},
    key(key, target=input){let prevented=false;search.fire('keydown',{key,target,preventDefault(){prevented=true;}});return prevented;},
    pick(i=0){list.fire('click',{target:buttons[i]});}, suspend(){active=false;},
    values(){return Object.fromEntries(Object.entries(fields).map(([k,v]) => [k,v.value]));}};
}

test('the live picker fills editable fields in hours and fractions, preserves drafts on built-in picks and never submits', () => {
  const h = harness();
  h.type('ozem');assert.equal(h.buttons().length,3);h.pick();
  assert.deepEqual(h.values(),{name:'',route:'',dose_unit:'',halfLife:'',tmax:'',F:''});
  assert.deepEqual(h.events,[]);
  h.type('trúl'); assert.equal(h.buttons().length,1);
  assert.ok(h.key('ArrowDown')); assert.equal(h.focus(),h.buttons()[0]);
  assert.equal(h.key('Tab',h.focus()),false);
  assert.equal(h.key('Enter',h.focus()),false); // Let a focused native button activate its click.
  assert.ok(h.key('ArrowUp',h.focus())); assert.equal(h.focus(),h.input);
  assert.ok(h.key('Enter'));
  assert.deepEqual(h.values(), {name:'Dulaglutide',route:'Injection',dose_unit:'mg',halfLife:'120',tmax:'48',F:decimalText(0.47,decimalMark())});
  assert.equal(h.focus(),h.fields.name); assert.match(h.source.innerHTML,/Reference for Dulaglutide/);
  assert.ok(h.list.hidden); h.fields.F.value='0.5';
  const draft=h.values(), source=h.source.innerHTML;
  h.type('ozem'); h.pick();
  assert.match(h.status.textContent,/Semaglutide is already in the medicine list/);
  assert.deepEqual(h.values(),draft); assert.equal(h.source.innerHTML,source);
  assert.deepEqual(medicationPayload(h.values()),{name:'Dulaglutide',route:'Injection',dose_unit:'mg',halfLife:120,tmax:48,F:0.5});
  h.key('Escape',h.buttons()[0]);assert.ok(h.list.hidden);assert.equal(h.focus(),h.input);
  h.type('cafe');h.pick();assert.equal(h.fields.route.value,'By mouth');assert.equal(h.fields.F.value,'1');
  h.type('xyxyz');assert.equal(h.buttons().length,0);assert.match(h.status.textContent,/No matches/);
  h.type('Saxenda');h.suspend();h.pick();assert.equal(h.fields.name.value,'Caffeine');
  assert.deepEqual(h.events,['input','input']);
  const iu=harness();iu.type('Pregnyl');iu.pick();
  const hcg=find('hcg');
  assert.deepEqual(iu.values(), {name:hcg.name,route:hcg.route,dose_unit:'IU',halfLife:String(hcg.halfLife),tmax:String(hcg.tmax),F:decimalText(hcg.F,decimalMark())});
  assert.equal(iu.source.innerHTML,referenceSource(hcg));
  iu.type('trul');iu.pick();assert.equal(iu.fields.dose_unit.value,'mg');
});



test('the four standalone previews show the requested live forms, reference states and Doses address', () => {
  const dir = new URL('../../previews/search-addresses/',import.meta.url);
  const names = [
    '01-log-dose-add-medication-search-phone', '02-plan-add-medication-filled-phone',
    '03-coach-add-medication-search-desktop', '04-doses-address-desktop',
  ];
  assert.deepEqual(readdirSync(dir).sort(), names.map(name => name + '.html'));
  const pages = names.map((name, i) => {
    const html = readFileSync(new URL(name + '.html', dir), 'utf8');
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
    assert.ok(html.includes('data-theme="' + (i === 1 ? 'dark' : 'light') + '"'));
    assert.ok(html.includes('--preview-width:' + (i < 2 ? 390 : 1440) + 'px'));
    assert.doesNotMatch(html, /<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)/i);
    return html.split('<body>')[1];
  });
  assert.match(pages[0], /id="jab-dialog"[\s\S]*id="medication-dialog"[\s\S]*value="hcg"[\s\S]*data-reference-id="hcg"/);
  assert.match(pages[1], /id="plan-form"[\s\S]*id="medication-dialog"[\s\S]*Reference values filled/);
  assert.ok(pages[1].includes('Reference for Testosterone cypionate'));
  assert.match(pages[1], /name="halfLife"[^>]*value="192"/);
  assert.match(pages[2], /Planning coach[\s\S]*Add custom medication[\s\S]*Fill from reference list[\s\S]*data-coach-form="medication"/);
  assert.match(pages[3], /<code>#doses<\/code>/);
  assert.match(pages[3], /aria-current="page" data-preview-link>Doses<\/span>[\s\S]*?data-preview-link>Supplies<\/span>/);
});

test('seven script-free Settings previews show the real search and filled source states', () => {
  const root = new URL('../../previews/',import.meta.url);
  // plan-prefill-2 and plan-moves-1 each add three numbered review pages beside these, plan-next-doses-1 seven, plan-tidy-1 four, due-match-1 three, overview-day-1 nine, log-dose-1 five, edit-dose-1 four, dose-prefill-1 four, plan-compare-1 four, planned-decimal-1 two, oauth-open-1 six, decimal-fields-1 two and dose-options-1 four; test/plan-prefill.test.mjs checks the whole folder.
  const names = readdirSync(root).filter(n => /^0[1-7]-.+\.html$/.test(n) && ![...PLAN_PREFILL_PAGES, ...PLAN_MOVES_PAGES, ...NEXT_DOSES_PAGES, ...PLAN_TIDY_PAGES, ...DUE_MATCH_PAGES, ...OVERVIEW_DAY_PAGES, ...LOG_DOSE_PAGES, ...EDIT_DOSE_PAGES, ...DOSE_PREFILL_PAGES, ...PLAN_COMPARE_PAGES, ...PLANNED_DECIMAL_PAGES, ...OAUTH_OPEN_PAGES, ...DECIMAL_FIELDS_PAGES, ...DOSE_OPTIONS_PAGES].includes(n.slice(0, -5))).sort();
  assert.deepEqual(names, ['01-search-typing-phone.html','02-filled-enanthate-phone.html','03-built-in-ozempic-phone.html','04-not-listed-dark-phone.html','05-filled-dulaglutide-desktop.html','06-search-estradiol-phone.html','07-filled-enclomiphene-phone.html']);
  const pages = names.map((name,i) => {
    const html = readFileSync(new URL(name,root),'utf8');
    assert.equal([...html.matchAll(/<h1\b/g)].length,1);
    assert.doesNotMatch(html, /<script\b|<form\b|<(?:link|img|iframe)\b[^>]*(?:src|href)="(?:https?:|\/)|\d(?:dvh|svh|lvh|vh|vmin|vmax)\b|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i);
    assert.ok(html.includes(`--preview-width:${i===4?1440:390}px`));
    assert.ok(html.includes(`data-theme="${i===3?'dark':'light'}"`));
    const scene = html.split('<body>')[1];
    assert.match(scene, /<div data-preview-form data-form="medication">/);
    return scene.match(/<details data-reference-add open>([\s\S]*?)<\/details>/)[1];
  });
  assert.match(pages[0], /value="cyp"/); assert.match(pages[0], /data-reference-id="testosterone-cypionate"/);
  assert.match(pages[1], /name="halfLife"[^>]+value="158"/);assert.match(pages[1], /Reference for Testosterone enanthate/);
  assert.ok(pages[1].includes('href="https://doi.org/10.1089/andro.2020.0002"'));
  assert.match(pages[2], /value="ozem"/);assert.match(pages[2], /Semaglutide \(Ozempic\) · Injection · Already in Peakfade/);assert.match(pages[2], /already in the medicine list/);
  assert.match(pages[3], /No matches\./);assert.match(pages[3], /Not listed\?/);
  assert.match(pages[4], /name="F"[^>]+value="0.47"/);assert.match(pages[4], /Trulicity US prescribing information, Lilly, 17 Nov 2026/);
  assert.ok(pages[4].includes('href="' + find('dulaglutide').sources[0].url + '"'));
  for (const id of ['estradiol-oral','estradiol-valerate-oral','estradiol-valerate-injection','estradiol-cypionate-injection']) assert.match(pages[5], new RegExp(`data-reference-id="${id}"`));
  assert.match(pages[6], /Reference for Enclomiphene/); assert.match(pages[6], /Not the same as clomiphene/); assert.match(pages[6], /name="halfLife"[^>]+value="9"/);
});
