import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SUBSTANCES, MEDICATIONS, COMBINATIONS, MEDICATION_ORDER, productTitle } from '../public/lib/catalog.js';
import { COMBINATION_PRODUCTS } from '../server/combination.js';
import { renderMedicinesAndLists } from '../public/lib/settings-ui.js';
import { medicationOptions, openMedicationDialog, renderMedicationDialog } from '../public/lib/medication-ui.js';
import { listedReference } from '../public/lib/reference.js';
import { renderReferenceSearch } from '../public/lib/reference-ui.js';
import { renderJabForm } from '../public/lib/render.js';
import { renderPlanEditor } from '../public/lib/planner-ui.js';
import * as coachView from '../public/lib/coach-view.js';
import { FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { referenceForm } from './reference-form-fixture.mjs';
import { productName, productOf } from '../public/lib/logs.js';
import { lineName } from '../public/lib/composition.js';
import { renderSources, watchProducts } from '../public/lib/sources.js';
import { defaultPhaseTexts, PHASES, WATCH, PRODUCT_WATCH } from '../public/lib/phases.js';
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
import { EARLY_DOSE_PAGES } from '../scripts/early-dose-previews.mjs';
import { DOSE_LINK_PAGES } from '../scripts/dose-link-previews.mjs';
import { DOSE_MEDICINE_PAGES } from '../scripts/dose-medicine-previews.mjs';
import { COACH_LINK_PAGES } from '../scripts/coach-link-previews.mjs';
import { LINK_DETAILS_PAGES } from '../scripts/link-details-previews.mjs';
import { ZONE_SHORT_PAGES } from '../scripts/zone-short-previews.mjs';
import { OVERVIEW_ZONE_PAGES } from '../scripts/overview-zone-previews.mjs';
import { OVERVIEW_ZONE_2_PAGES } from '../scripts/overview-zone-2-previews.mjs';
import { PLAN_ZONE_PAGES } from '../scripts/plan-zone-previews.mjs';
import { PLAN_EDIT_ZONE_PAGES } from '../scripts/plan-edit-zone-previews.mjs';
import { decimalMark, decimalText } from '../public/lib/decimal.js';

const find = id => REFERENCE.find(row => row.id === id);
const pk = ({halfLife, tmax, F}) => ({halfLife, tmax, F});

test('every record has valid hours, absorption, route, provenance and status', () => {
  assert.equal(new Set(REFERENCE.map(row => row.id)).size, REFERENCE.length);
  assert.deepEqual(REFERENCE_STATUSES, ['approved', 'not approved', 'research only', 'supplement', 'approved only in combination']);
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
    // dose-catalog-1: CagriSema and Glemway store semaglutide but lead to their own product (tested below).
    for (const m of MEDICATIONS.filter(m => m.substance_id === s.id && !COMBINATIONS.some(c => c.entries.includes(m.id))))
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

// dose-catalog-1 r2: `choices` is the catalog the live search is bound with (app.js passes data.choices).
function harness(choices) {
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
  bindReferenceAdd({querySelector:s => s === 'form' ? form : search}, () => active, undefined, undefined, choices);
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
  assert.match(pages[2], /Planning coach[\s\S]*Add custom medicine[\s\S]*Fill from reference list[\s\S]*data-coach-form="medication"/);
  assert.match(pages[3], /<code>#doses<\/code>/);
  assert.match(pages[3], /aria-current="page" data-preview-link>Doses<\/span>[\s\S]*?data-preview-link>Supplies<\/span>/);
});

test('seven script-free Settings previews show the real search and filled source states', () => {
  const root = new URL('../../previews/',import.meta.url);
  // plan-prefill-2 and plan-moves-1 each add three numbered review pages beside these, plan-next-doses-1 seven, plan-tidy-1 four, due-match-1 three, overview-day-1 nine, log-dose-1 five, edit-dose-1 four, dose-prefill-1 four, plan-compare-1 four, planned-decimal-1 two, oauth-open-1 six, decimal-fields-1 two, dose-options-1 four, early-dose-1 seven, dose-link-1 four, dose-medicine-1 three, coach-link-1 two, link-details-1 three, zone-short-1 three, overview-zone-1 three, overview-zone-2 three, plan-zone-1 three and plan-edit-zone-1 three;test/plan-prefill.test.mjs checks the whole folder.
  const names = readdirSync(root).filter(n => /^0[1-7]-.+\.html$/.test(n) && ![...PLAN_PREFILL_PAGES, ...PLAN_MOVES_PAGES, ...NEXT_DOSES_PAGES, ...PLAN_TIDY_PAGES, ...DUE_MATCH_PAGES, ...OVERVIEW_DAY_PAGES, ...LOG_DOSE_PAGES, ...EDIT_DOSE_PAGES, ...DOSE_PREFILL_PAGES, ...PLAN_COMPARE_PAGES, ...PLANNED_DECIMAL_PAGES, ...OAUTH_OPEN_PAGES, ...DECIMAL_FIELDS_PAGES, ...DOSE_OPTIONS_PAGES, ...EARLY_DOSE_PAGES, ...DOSE_LINK_PAGES, ...DOSE_MEDICINE_PAGES, ...COACH_LINK_PAGES, ...LINK_DETAILS_PAGES, ...ZONE_SHORT_PAGES, ...OVERVIEW_ZONE_PAGES, ...OVERVIEW_ZONE_2_PAGES, ...PLAN_ZONE_PAGES, ...PLAN_EDIT_ZONE_PAGES].includes(n.slice(0, -5))).sort();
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

// dose-catalog-1 (Glemway/CagriSema step 11, PLAN CP12). The catalog as the Worker sends it with the switch on: 0040's two
// entries with their components (combination.js), and cagrilintide's default model.
// dose-enable-1: the fixtures' catalog follows the switch, which is on now. Off (a rollback, for an account whose records
// name neither entry) the Worker sends neither 0040 entry nor cagrilintide.
function switchedOff(data = oralFixture()) {
  return {...data, substances: data.substances.filter(s => s.id !== 'cagrilintide'), choices: data.choices.filter(m => !Object.hasOwn(COMBINATION_PRODUCTS, m.id))};
}
function switchedOn(data = oralFixture()) {
  const cagri = SUBSTANCES.find(s => s.id === 'cagrilintide');
  data = switchedOff(data);
  return {...data, substances: [...data.substances, {...cagri, dose_unit: 'mg', defaults: pk(cagri), overridden: false}],
    choices: [...data.choices, ...MEDICATIONS.filter(m => Object.hasOwn(COMBINATION_PRODUCTS, m.id)).map(m => ({...m, dose_unit: 'mg', components: [...COMBINATION_PRODUCTS[m.id]]}))]};
}
const customMedicine = (id, name) => ({id, name, route: 'Injection', custom: true, halfLife: 168, tmax: 48, F: 0.8, dose_unit: 'mg', unit_locked: false, source: 'User-entered PK', warning: ''});
const withCustom = (data, ...items) => ({...data, substances: [...data.substances, ...items],
  choices: [...data.choices, ...items.map(s => ({id: s.id, name: s.name, substance_id: s.id, route: s.route, dose_unit: 'mg', custom: true}))]});

test('dose-catalog-1: the module loads with cagrilintide, approved only within Glemway (CagriSema), never on its own', () => {
  for (const s of SUBSTANCES) assert.equal(find(s.id)?.builtIn, true, s.id);
  const cagri = find('cagrilintide'), s = SUBSTANCES.find(s => s.id === 'cagrilintide');
  assert.deepEqual({...cagri}, {id: 'cagrilintide', name: 'Cagrilintide', terms: ['CagriSema', 'Glemway'], route: 'Injection', halfLife: 168, tmax: 48, F: 0.82,
    builtIn: true, status: 'approved only in combination', product: 'Glemway (CagriSema)', checked: '2026-12-18', sourceText: s.source,
    sources: [{name: 'Glemway US prescribing information', url: 'https://www.novo-pi.com/glemway.pdf'}], warning: ''});
  assert.ok(REFERENCE_STATUSES.includes(cagri.status)); assert.notEqual(cagri.status, 'approved');
  // Only cagrilintide: no other entry names a product or has that status, and the other built-ins keep theirs.
  assert.deepEqual(REFERENCE.filter(row => row.product).map(row => row.id), ['cagrilintide']);
  assert.deepEqual(REFERENCE.filter(row => row.status === 'approved only in combination').map(row => row.id), ['cagrilintide']);
  for (const id of ['semaglutide', 'tirzepatide', 'semaglutide-oral', 'semaglutide-oral-3-7-14', 'orforglipron']) assert.equal(find(id).status, 'approved', id);
  // The composition catalog.js keeps for the search and Facts is the Worker's (combination.js), entry for entry.
  for (const c of COMBINATIONS) for (const id of c.entries) assert.deepEqual(COMBINATION_PRODUCTS[id], c.components, id);
  assert.deepEqual(COMBINATIONS.flatMap(c => c.entries).sort(), Object.keys(COMBINATION_PRODUCTS).sort());
});

test('dose-catalog-1: searches for CagriSema, Glemway and cagrilintide all lead to the one product', () => {
  for (const query of ['CagriSema', 'cagrisema', ' GLEMWAY ', 'Glemway', 'glem', 'cagrilintide', 'Cagrilintide', 'cagri'])
    assert.deepEqual(searchReference(query).map(row => row.id), ['cagrilintide'], query);
  // Semaglutide keeps its own names: CagriSema and Glemway store semaglutide but are not its brands.
  assert.deepEqual(find('semaglutide').terms, ['Ozempic', 'Wegovy']);
  for (const query of ['Ozempic', 'Wegovy', 'semaglutide']) assert.ok(!searchReference(query).some(row => row.id === 'cagrilintide'), query);
  const rows = query => referenceRows(searchReference(query), query);
  for (const query of ['CagriSema', 'Glemway'])
    assert.equal(rows(query), '<li><button type="button" data-reference-id="cagrilintide">Glemway (CagriSema) · Injection · Already in Peakfade</button></li>', query);
  assert.equal(rows('cagrilintide'), '<li><button type="button" data-reference-id="cagrilintide">Cagrilintide in Glemway (CagriSema) · Injection · Already in Peakfade</button></li>');
  // Picked, it says that the product is in the list, and the draft stays (r2: in a catalog that lists the product).
  for (const query of ['Glemway', 'cagrilintide']) {
    const h = harness(switchedOn().choices); h.fields.name.value = 'Draft'; h.type(query); h.pick();
    assert.equal(h.status.textContent, 'Glemway (CagriSema) is already in the medicine list. Choose it there when logging a dose.', query);
    assert.equal(h.fields.name.value, 'Draft'); assert.deepEqual(h.events, []);
  }
});

test('dose-catalog-1: the picker lists CagriSema after Retatrutide and Glemway after Zepbound; a medicine with both is CagriSema by rule', () => {
  const data = switchedOn(), injection = medicationOptions(data.choices).match(/<optgroup label="Injection">([\s\S]*?)<\/optgroup>/)[1];
  const order = ['semaglutide', 'tirzepatide', 'retatrutide', 'cagrisema', 'ozempic', 'wegovy', 'mounjaro', 'zepbound', 'glemway'];
  assert.deepEqual([...injection.matchAll(/value="([^"]+)"/g)].map(m => m[1]), order);
  assert.deepEqual(MEDICATION_ORDER.slice(0, order.length), order);
  const key = productOf(data, {medication_id: 'glemway'});
  assert.equal(key, 'semaglutide+cagrilintide'); assert.equal(productName(data, key), 'CagriSema');
  // The rule (the drug name before its brands, MEDICATION_ORDER), not the names' alphabetical order or the list's order:
  // renamed so that the brand sorts first, and listed brand first, the drug-name entry still names the product.
  const renamed = {...data, choices: [...data.choices].reverse().map(m => m.id === 'cagrisema' ? {...m, name: 'Zeta'} : m.id === 'glemway' ? {...m, name: 'Alpha'} : m)};
  assert.equal(productName(renamed, key), 'Zeta');
  assert.equal(lineName(renamed, SUBSTANCES[0], ['glemway']), 'Semaglutide (Zeta)');
  assert.equal(productTitle(renamed.choices.filter(m => Object.hasOwn(COMBINATION_PRODUCTS, m.id))), 'Alpha (Zeta)');
  assert.deepEqual(watchProducts(renamed), [{id: 'glemway', name: 'Alpha (Zeta)'}]);
  // Negative control: without the two entries in MEDICATION_ORDER (step 10's catalog) the name followed the alphabet.
  const saved = [...MEDICATION_ORDER];
  try {
    MEDICATION_ORDER.splice(0, MEDICATION_ORDER.length, ...saved.filter(id => !Object.hasOwn(COMBINATION_PRODUCTS, id)));
    assert.equal(productName(renamed, key), 'Alpha');
  } finally { MEDICATION_ORDER.splice(0, MEDICATION_ORDER.length, ...saved); }
  assert.equal(productName(renamed, key), 'Zeta');
});

test('dose-catalog-1: Settings says cagrilintide comes with Glemway (CagriSema); a custom CagriSema or Cagrilintide gets a note while the product is listed', () => {
  const customs = [customMedicine('custom-a', 'CagriSema'), customMedicine('custom-b', 'cagrilintide'), customMedicine('custom-c', 'Glemway 2.4'),
    customMedicine('custom-d', 'Semaglutide'), customMedicine('custom-e', 'Cagri'), customMedicine('custom-f', 'My medicine')];
  const on = withCustom(switchedOn(), ...customs), before = structuredClone(on), html = renderMedicinesAndLists(on);
  assert.deepEqual(on, before, 'nothing is merged or moved');
  // r1: the line opens the row; the summary is the name with its kind and route, as every other row's.
  assert.ok(html.includes('<summary>Cagrilintide <span class="muted">Default model · Injection</span></summary><p>Comes with Glemway (CagriSema).</p>'));
  assert.equal(html.match(/Comes with/g).length, 1, 'only the substance that only the product contains');
  const note = '<p class="notice">Glemway (CagriSema) is now in the medicine list. This custom medicine and its entries stay as they are.</p>';
  const noted = customs.filter(s => html.includes(`${s.name} <span class="muted">Custom · Injection</span></summary>`) && html.split(`>${s.name} <span class="muted">Custom`)[1].split('</details>')[1].startsWith(note)).map(s => s.id);
  assert.deepEqual(noted, ['custom-a', 'custom-b', 'custom-c']);
  assert.equal(html.split(note).length - 1, 3);
  // With the switch off the Worker sends neither the product nor cagrilintide: no note and no line, the same customs.
  const off = renderMedicinesAndLists(withCustom(switchedOff(), ...customs));
  assert.doesNotMatch(off, /is now in the medicine list|Comes with/);
  // A coach sees the same line and note, in the same words.
  const coach = renderMedicinesAndLists({...on, view_context: {id: 'coach:x', role: 'watch', shared_name: 'Kim'}});
  assert.equal(coach.split(note).length - 1, 3); assert.match(coach, /Comes with Glemway \(CagriSema\)/);
});

// dose-catalog-1 r1 (Coach review): in Medicine model details a medicine's name must never break inside a word at 360 or
// 390 px. Without a browser this holds the cause: each row's summary is the name and the same short muted text as before
// step 11 (its kind and route), never a longer text beside the name that squeezes it. A product's line opens the row.
test('dose-catalog-1 r1: every model row summary is its name with only its kind and route, as before step 11', () => {
  const SHAPE = /^<summary>[^<]+ <span class="muted">(?:Default model|Your override|Saved override|Custom|Usage only, no level estimate) · (?:Injection|By mouth)<\/span><\/summary>$/;
  const rows = html => [...html.matchAll(/<summary>[^<]+ <span class="muted">[^<]*<\/span><\/summary>/g)].map(m => m[0]);
  const longest = html => Math.max(...rows(html).map(summary => summary.split('<span class="muted">')[1].length));
  const custom = customMedicine('custom-a', 'CagriSema');
  for (const view of [{}, {view_context: {id: 'coach:x', role: 'watch', shared_name: 'Kim'}}, {view_context: {id: 'coach:y', role: 'planning', shared_name: 'Kim'}}]) {
    const on = renderMedicinesAndLists({...withCustom(switchedOn(), custom), ...view}), off = renderMedicinesAndLists({...withCustom(switchedOff(), custom), ...view});
    assert.equal(rows(on).length, rows(off).length + 1, 'every row, cagrilintide included');
    for (const summary of rows(on)) assert.match(summary, SHAPE, summary);
    assert.ok(rows(on).includes('<summary>Cagrilintide <span class="muted">Default model · Injection</span></summary>'));
    assert.equal(longest(on), longest(off), 'no muted text is longer than before');
  }
  // Negative control: the first step 11 candidate put the product into the summary, which this shape refuses.
  assert.doesNotMatch('<summary>Cagrilintide <span class="muted">Default model · Injection · Comes with Glemway (CagriSema)</span></summary>', SHAPE);
});

test('dose-catalog-1: Facts and sources has the Glemway (CagriSema) entry from its label while the product is listed, and cagrilintide has no Watch or Tip', () => {
  const NB = ' ', off = renderSources(switchedOff()), on = renderSources(switchedOn());
  const entry = html => html.split('<h3>Glemway (CagriSema)</h3>')[1].split('</article>')[0];
  // r2 (Daniel 64221): with the switch off the Worker sends no product, and the page names none (overview-day.test.mjs
  // 419a holds that page's bytes). The same account with the switch on lists the entry once.
  assert.doesNotMatch(off, /Glemway|CagriSema|cagrilintide/);
  assert.equal(on.split('<h3>Glemway (CagriSema)</h3><p>One prefilled').length - 1, 1);
  for (const html of [on]) {
    const part = entry(html);
    assert.match(part, /^<p>One prefilled single-dose pen with two chambers: semaglutide in 0\.5 mL and cagrilintide in 0\.25 mL, 0\.75 mL in all\. One pen gives one injection, and a carton holds 4 pens\.<\/p>/);
    assert.ok(part.includes(`for example 1.7${NB}mg/1.7${NB}mg. Peakfade records that amount once for each ingredient and never adds the two together.`));
    assert.ok(part.includes('<p>Semaglutide: half-life about 1 week, peak 1 to 3 days after a dose, bioavailability 89%. The model uses half-life 168 h, time to peak 48 h and bioavailability 89%.</p>'));
    assert.ok(part.includes('<p>Cagrilintide: half-life about 1 week, peak 1 to 3 days after a dose, bioavailability 82%. The model uses half-life 168 h, time to peak 48 h and bioavailability 82%.</p>'));
    assert.match(part, /Semaglutide uses the same model as Wegovy and Ozempic, because this label gives the same values/);
    assert.ok(part.includes('<a href="https://www.novo-pi.com/glemway.pdf" target="_blank" rel="noopener noreferrer">Glemway US PI 2.1, 3, 11, 12.3, 16</a>'));
    assert.match(part, /<p class="fine">Checked 18 Dec 2026<\/p>$/);
    assert.ok(html.indexOf('Retatrutide · time to peak and bioavailability') < html.indexOf('<h3>Glemway (CagriSema)</h3>'), 'after the injected medicines');
    assert.ok(html.indexOf('<h3>Glemway (CagriSema)</h3>') < html.indexOf('id="source-side-effects"'), 'in Medicine values');
  }
  // The models are the catalog's: an override in Settings does not change the defaults shown here.
  assert.equal(entry(renderSources({...switchedOn(), substances: switchedOn().substances.map(s => s.id === 'cagrilintide' ? {...s, F: 0.5, overridden: true} : s)})), entry(on));
  // Step 6's product Watch text stays the only side-effect text of the product, and only while the product is listed.
  assert.doesNotMatch(off, /id="source-side-effects-glemway"/); assert.match(on, /id="source-side-effects-glemway"/);
  // No Watch or Tip on cagrilintide: no default text in any phase, and no Facts entry of its own.
  for (const phase of PHASES) { const t = defaultPhaseTexts('cagrilintide', phase); assert.equal(t.watch_text, ''); assert.equal(t.tip_text, ''); assert.deepEqual(t.tips, []); }
  assert.ok(!Object.hasOwn(WATCH, 'cagrilintide') && !Object.hasOwn(PRODUCT_WATCH, 'cagrilintide'));
  assert.doesNotMatch(on, /source-side-effects-cagrilintide/);
});

// dose-catalog-1 r2 (Daniel 64221, 1a): the search offers the product only while the person's catalog lists it. These are
// the results before step 11 (baseline reference.js), which the switch-off search must give exactly.
const BEFORE_STEP_11 = {CagriSema: [], Glemway: [], cagrilintide: [], cagri: [], glem: [],
  sema: ['semaglutide', 'semaglutide-oral', 'semaglutide-oral-3-7-14']};
const SEMA_ROWS = '<li><button type="button" data-reference-id="semaglutide">Semaglutide · Injection · Already in Peakfade</button></li><li><button type="button" data-reference-id="semaglutide-oral">Oral semaglutide · By mouth · Already in Peakfade</button></li><li><button type="button" data-reference-id="semaglutide-oral-3-7-14">Oral semaglutide (3/7/14 mg tablets) · By mouth · Already in Peakfade</button></li>';
// The real "Add your own medicine" dialog of the medicine select (medication-ui.js openMedicationDialog), with its live search.
function pickerDialog(data) {
  let made = null;
  const dialogRoot = {querySelector: selector => selector === '#medication-dialog' ? made?.dialog ?? null : null, insertAdjacentHTML(where, html) { made = referenceForm(html); }};
  openMedicationDialog({data, select: {focus() {}, isConnected: true}, dialogRoot, api: async () => ({})});
  return made;
}

test('dose-catalog-1 r2: with the switch off the medicine search finds what it found before step 11, in Settings, the select dialog and the planning coach dialog', () => {
  const off = switchedOff(), on = switchedOn(), coach = role => ({...off, view_context: {id: 'coach:x', role, shared_name: 'Kim'}});
  const staticIds = (html) => [...(html.match(/<ul id="medicine-reference-results"[^>]*>([\s\S]*?)<\/ul>/)?.[1] ?? '').matchAll(/data-reference-id="([^"]+)"/g)].map(m => m[1]);
  // Every path where a search exists: Settings (owner, drawn and live), the select's dialog (drawn and live) and the planning
  // coach's medicine dialog (live; it is drawn with no query). A watching coach has no search.
  assert.doesNotMatch(settingsPage(coach('watch'), {tab: 'medicines'}), /data-reference-search/);
  assert.match(coachView.medicationDialog(coach('planning'), ''), /<div data-reference-search>/);
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /bindReferenceAdd\(referenceAdd,live,undefined,i18nOf\(data\),data\.choices\)/, 'Settings binds the person\'s catalog');
  assert.match(app, /bindReferenceAdd\(dialog,\(\)=>dialog\.open&&current\(\)&&canPlan\(\)&&session\.status==='ready',undefined,i18nOf\(data\),data\.choices\)/, 'so does the planning coach');
  assert.equal(renderMedicinesAndLists(off).split('<div data-reference-search>').length - 1, 1);
  for (const [query, ids] of Object.entries(BEFORE_STEP_11)) {
    const status = ids.length ? `${ids.length} matches shown.` : 'No matches.';
    assert.deepEqual(staticIds(renderReferenceAdd({query, choices: off.choices})), ids, 'Settings ' + query);
    assert.deepEqual(staticIds(renderMedicationDialog({query, choices: off.choices})), ids, 'select dialog ' + query);
    for (const data of [off, coach('planning')]) {
      const h = harness(data.choices); h.type(query);
      assert.deepEqual(h.buttons().map(b => b.dataset.referenceId), ids, 'live ' + query); assert.equal(h.status.textContent, status, query);
    }
    const dialog = pickerDialog(off);
    assert.deepEqual(dialog.type(query), ids, 'select dialog live ' + query); assert.equal(dialog.status.textContent, status, query);
    // Negative control: the same paths with the switch on (the catalog lists the product) find it.
    if (query !== 'sema') {
      assert.deepEqual(staticIds(renderReferenceAdd({query, choices: on.choices})), ['cagrilintide'], 'on ' + query);
      assert.deepEqual(pickerDialog(on).type(query), ['cagrilintide'], 'on live ' + query);
    }
  }
  assert.equal(referenceRows(searchReference('sema', listedReference(off.choices)), 'sema'), SEMA_ROWS);
  assert.deepEqual(pickerDialog(on).type('sema'), ['semaglutide', 'cagrilintide', 'semaglutide-oral', 'semaglutide-oral-3-7-14']);
  // Without a catalog, or with the entries but none of the Worker's components, the product stays out too.
  for (const choices of [undefined, [], MEDICATIONS]) assert.deepEqual(listedReference(choices).filter(entry => entry.product), [], String(choices?.length));
  // "Is already in the medicine list" never appears for a product the catalog does not list, even when drawn as picked.
  const cagri = find('cagrilintide');
  assert.doesNotMatch(renderReferenceSearch({query: 'Glemway', picked: cagri, choices: off.choices}), /already in the medicine list/);
  assert.match(renderReferenceSearch({query: 'Glemway', picked: cagri, choices: on.choices}), /Glemway \(CagriSema\) is already in the medicine list/);
});

// dose-catalog-1 r2 (Daniel 64218, 2a): with the switch on, the select marks an account's own medicine that the P5 rule
// matches as its own, in Settings' word. Every other option, and every option with the switch off, is as before.
test('dose-catalog-1 r2: the select marks a custom CagriSema, Glemway or Cagrilintide as Custom while the product is listed', () => {
  const customs = [customMedicine('custom-a', 'CagriSema'), customMedicine('custom-b', 'cagrilintide'), customMedicine('custom-c', 'Glemway 2.4'),
    customMedicine('custom-d', 'Semaglutide'), customMedicine('custom-e', 'Cagri'), customMedicine('custom-f', 'My medicine')];
  const on = withCustom(switchedOn(), ...customs), off = withCustom(switchedOff(), ...customs);
  const option = (html, id) => html.match(new RegExp(`<option value="${id}"[^>]*>([^<]*)</option>`))[1];
  const onOptions = medicationOptions(on.choices), offOptions = medicationOptions(off.choices);
  assert.deepEqual(customs.map(s => option(onOptions, s.id)), ['CagriSema · Custom', 'cagrilintide · Custom', 'Glemway 2.4 · Custom', 'Semaglutide', 'Cagri', 'My medicine']);
  // The catalog's entries keep their names, so the two "CagriSema" options now differ.
  assert.equal(option(onOptions, 'cagrisema'), 'CagriSema'); assert.equal(option(onOptions, 'glemway'), 'Glemway');
  assert.equal(onOptions.split(' · Custom').length - 1, 3);
  // Negative control: with the switch off no option is marked, and every option is its name, as before.
  assert.deepEqual(customs.map(s => option(offOptions, s.id)), customs.map(s => s.name));
  assert.doesNotMatch(offOptions, / · Custom/);
  // In the real forms: Log dose and the plan editor.
  for (const html of [renderJabForm(on, {now: FIXTURE_NOW}), renderPlanEditor(on)]) assert.match(html, /<option value="custom-a">CagriSema · Custom<\/option>/);
  for (const html of [renderJabForm(off, {now: FIXTURE_NOW}), renderPlanEditor(off)]) assert.match(html, /<option value="custom-a">CagriSema<\/option>/);
});
