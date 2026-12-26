// i18n-1: the string catalog. English is the only language; the checks run for every
// language folder there is, and a test-only pseudo-language proves the converted areas.
// i18n-2: the stored words, counts and error texts are catalog texts too; what the app does
// with the codes behind them is in test/i18n-codes.test.mjs.
// i18n-3-1: the Overview, the day view, the check-ins and the Logbook, with the weight chart and the
// Logbook's run-time words, and the 50a plurals.
// i18n-3-4: the change-history panel and the change lines that rows show.
// i18n-3-5: Recap, the coach view and the planner dialogs.
// i18n-3-6: the report for a doctor or coach, on screen, in print and on a phone.
// i18n-3-7: the Plan tab page, the phase texts, the "Add your own medication" dialog and the amount question.
// i18n-3-8: Settings > Reminders, Connections and Coaching, the demo account's note, the Support panel, and the
// coach mode bar with its role line and data selector.
// i18n-3-9: the Support page, Facts and sources, first-run setup and page titles, the AI connection approval page,
// and the load, offline and signed-out states with their refusals.
// i18n-4-1: app.js's own words, the sign-in page, Settings > Account sign-in and backup email with the undo page, the
// consent screen, and the connect and Garmin data-sharing consents; and 87b, the names of "Whose data".
// i18n-4-2: the server's words the app shows, by their codes, and the shared checks' refusals; 87b's height and profile
// sentences and 91a's three wordings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createTranslator, english } from '../public/lib/i18n/translator.js';
import * as translatorModule from '../public/lib/i18n/translator.js';
import { EN } from '../public/lib/i18n/en/index.js';
import { SHELL_PATHS } from '../public/lib/shell-cache.js';
import { footer, installBody, installSettings, settingsPage, settingsSources, settingsView, settingsNavigation, shell } from '../public/lib/render.js';
import { settingsTabs, renderMedicinesAndLists, renderReferenceAdd, SETTINGS_TABS } from '../public/lib/settings-ui.js';
import { customMedicationFields, medicationPayload } from '../public/lib/medication-ui.js';
import { bindReferenceAdd, referenceSource, renderReferenceSearch } from '../public/lib/reference-ui.js';
import { profileSettings, renderAllLogs, renderMonthPicker, renderVials, renderWeight, weightRecency } from '../public/lib/logs-ui.js';
import { REFERENCE } from '../public/lib/reference.js';
import { settingsLayoutFixture } from '../scripts/settings-layout-fixtures.mjs';
import { catalogProblems, leftoverEnglish, pluralForms, pseudoCatalog, pseudoText, usageProblems } from './i18n-check.mjs';
import { codePages, connectionCounts, convertedPages, convertedPages2, convertedPages3, convertedPages4, convertedPages5, convertedPages6, convertedPages7, convertedPages8, convertedPages9, convertedPages41, CONSENT_RECORD41, dataTexts, DETAILS9, historyTexts, mixedPages, part9Texts, reminderData, reportTexts, runtimeTexts, runtimeTexts3, runtimeTexts4, runtimeTexts5, runtimeTexts6, runtimeTexts7, runtimeTexts8, runtimeTexts9, runtimeTexts41, settingsTexts, typedTexts, zoneNames, zonePlaces } from './i18n-pages.mjs';
import { ACCOUNT_CODES42, ACTORS42, convertedPages42, LOGIN_CODES42, runtimeTexts42 } from './i18n-pages.mjs';
import { demoRefusal, runtimeTexts42b } from './i18n-pages.mjs';
import { completeSetup } from '../server/setup.js';
import { DEMO_KEYS, ERROR_KEYS, errorText } from '../public/lib/session.js';
import { loginRefusal } from '../public/lib/login-ui.js';
import { TIME_TEXT } from '../public/lib/time.js';
import { PLAN_TEXT } from '../public/lib/planner.js';
import { DOSE_TEXT } from '../public/lib/jab-flow.js';
import { PRICE_TEXT } from '../public/lib/decimal.js';
import { HEIGHT_LIMITS, LOGS_TEXT } from '../public/lib/logs.js';
import { actorName, CATALOGS, translatorFor, viewerTranslator } from '../public/lib/i18n/labels.js';
import { deviceLanguage, pageTranslator } from '../public/lib/language.js';
import { APPROVAL_LANGUAGES, DEVICE_APP } from '../public/lib/oauth-consent.js';
import { createApiClient } from '../public/lib/session.js';
import { CONSENT_TEXT, CONSENT_WORDS, consentLine, renderConsent as renderTermsConsent } from '../public/lib/consent.js';
import { LOGIN_TEXT, loginDocument, renderLogin } from '../public/lib/login-ui.js';
import { ACCOUNT_TEXT, renderAccountEmail, undoDocument } from '../public/lib/account-email-ui.js';
import { renderIntervalsSettings } from '../public/lib/intervals-ui.js';
import { renderKeySettings, keyUIState } from '../public/lib/api-keys-ui.js';
import { SUPPORT_FAILED, SUPPORT_NOTE, SUPPORT_PROBLEMS, SUPPORT_TOPICS, SUPPORT_WAIT, appDetailsText } from '../public/lib/support.js';
import { detailsText, renderSupport } from '../public/lib/support-ui.js';
import { CHECKED, DELETED_DATA, WEIGHT_FACT_KEYS, WEIGHT_FACTS, checkedText, renderSources } from '../public/lib/sources.js';
import { BRAND_TEXT, pageTitle } from '../public/lib/brand.js';
import { APPROVAL_TEXT, DATA_LEAVES, UNVERIFIED_TAG, WHOSE_DATA_LEAVES, consentDocument, renderConsent } from '../public/lib/oauth-consent.js';
import { METRIC_LOAD_TEXT } from '../public/lib/daily-metrics.js';
import { COLD_OFFLINE, SIGNED_OUT } from '../public/lib/session.js';
import { PREVIEW_DAYS, REMINDER_UNCONFIRMED, renderReminders } from '../public/lib/reminders-ui.js';
import { PUSH_DEVICE_LABELS } from '../public/lib/reminders.js';
import { MAIN_SOURCE_TEXT, SOURCE_RULE_TEXT } from '../public/lib/metric-ui.js';
import { PEOPLE_HELP, PEOPLE_LABEL } from '../public/lib/api-keys-ui.js';
import { PLANNING_HELP, renderCoachSettings } from '../public/lib/coach-ui.js';
import { QUESTION, readAmount } from '../public/lib/amount-field.js';
import { GARMIN_COUNTS, GARMIN_CREATE, GARMIN_LEAVES, GARMIN_TEXT, garminCreate, garminLeaves, renderGarminSettings } from '../public/lib/garmin-ui.js';
import { LEVEL_TEXT } from '../public/lib/chart.js';
import { ENTRY_TEXT } from '../public/lib/entry-time.js';
import { SIGNAL_HELP, SOURCE_HINT_TEXT } from '../public/lib/metric-ui.js';
import { HRV_HELP } from '../public/lib/wellness.js';
import { yourLogs, yourLogsText } from '../public/lib/logs.js';
import { dayPatternText } from '../public/lib/phases.js';
import { signalsFixture } from '../scripts/signals-fixtures.mjs';
import { appetiteFixture, FIXTURE_NOW, logsFixture, oralFixture, otherSuppliesFixture } from '../scripts/fixtures.mjs';
import { weightTrendFixture } from '../scripts/weight-trend-fixtures.mjs';

const at=path=>new URL(path,import.meta.url),read=path=>readFileSync(at(path),'utf8');
const listJs=dir=>readdirSync(at(dir),{recursive:true}).map(name=>name.replaceAll('\\','/')).filter(name=>name.endsWith('.js')).sort();
// The labels of the stored words name their keys, as the app's other code does.
const sources=Object.fromEntries(listJs('../public/').filter(name=>!name.startsWith('lib/i18n/')||name==='lib/i18n/labels.js').map(name=>[name,read('../public/'+name)]));
const languages=readdirSync(at('../public/lib/i18n/'),{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name);
const has=(problems,pattern)=>assert.ok(problems.some(problem=>pattern.test(problem)),`${pattern} in ${JSON.stringify(problems)}`);

test('t is plain text, th escapes text and values and takes its tags from the code, tn follows the plural rules',()=>{
  const {t,th,tn}=createTranslator('en',{'a.plain':"It's <b>{name}</b> & more",'a.many':{one:'{count} day of {total}',other:'{count} days of {total}'}});
  assert.equal(t('a.plain',{name:'<i>'}),"It's <b><i></b> & more",'the caller escapes');
  assert.equal(th('a.plain',{b:html=>`<strong class="x">${html}</strong>`},{name:`<i>"'`}),"It's <strong class=\"x\">&lt;i&gt;&quot;&#39;</strong> &amp; more");
  // A tag the code does not supply keeps its text; a value it does not supply keeps its name. Nothing disappears.
  assert.equal(th('a.plain'),"It's {name} &amp; more");assert.equal(t('a.plain'),"It's <b>{name}</b> & more");
  // A catalog cannot bring an address or an attribute: only the code's own functions write markup.
  const hostile=createTranslator('xx',{'a.link':'<link>Go</link> <a href="https://elsewhere.test">x</a> <script>y</script>'});
  assert.equal(hostile.th('a.link',{link:html=>`<a href="#support">${html}</a>`}),'<a href="#support">Go</a> &lt;a href=&quot;https://elsewhere.test&quot;&gt;x y');
  // Values never act as tags or placeholders.
  assert.equal(th('a.plain',{b:html=>html},{name:'{name} <b>'}),"It's {name} &lt;b&gt; &amp; more");
  assert.equal(tn('a.many',1,{total:3}),'1 day of 3');assert.equal(tn('a.many',0,{total:3}),'0 days of 3');assert.equal(tn('a.many',1.5,{total:3}),'1.5 days of 3');
});
test('A missing key shows English with English plural rules, and nobody sees a key',()=>{
  const spanish=createTranslator('es',{'common.save':'Guardar','common.daysAgo':{one:'hace {count} día',other:'hace {count} días'}});
  assert.equal(spanish.t('common.save'),'Guardar');assert.equal(spanish.t('common.cancel'),'Cancel');assert.equal(spanish.th('settings.display.title'),'Time &amp; display');
  assert.equal(spanish.tn('common.daysAgo',1),'hace 1 día');assert.equal(spanish.tn('common.daysAgo',1000000),'hace 1000000 días','"many" falls back to other');
  assert.equal(spanish.tn('medicines.reference.matches',1),'1 match shown.');assert.equal(spanish.tn('medicines.reference.matches',4),'4 matches shown.');
  for(const value of [english.t('no.such.key'),english.th('no.such.key'),english.tn('no.such.key',1),english.t('common.daysAgo'),english.tn('common.save',2)])assert.equal(value,'');
  assert.equal(english.t('toString'),'');
});
test('No language is kept anywhere: translators are separate and frozen, and shared modules default to English',()=>{
  assert.deepEqual(Object.keys(translatorModule).sort(),['createTranslator','english']);
  const other=createTranslator('xx',{'common.save':'X'});
  assert.equal(other.t('common.save'),'X');assert.equal(english.t('common.save'),'Save');assert.equal(other.t('common.save'),'X');
  assert.ok(Object.isFrozen(english)&&Object.isFrozen(other)&&Object.isFrozen(EN));assert.equal(english.lang,'en');
  for(const entry of Object.values(EN))assert.ok(typeof entry==='string'||Object.isFrozen(entry));
  // The server names no catalog, and the modules the website copies import none.
  for(const name of listJs('../server/'))assert.doesNotMatch(read('../server/'+name),/i18n/,name);
  for(const name of ['engine','chart','time','catalog','planner','logs','check-ins','entry-time','decimal','reference'])assert.doesNotMatch(read(`../public/lib/${name}.js`),/from '[^']*i18n/,name);
  // The locale of dates and numbers comes with the translator; English keeps British English.
  assert.equal(english.locale,'en-GB');assert.equal(createTranslator('es',{}).locale,'es');assert.equal(createTranslator('es',{},'es-MX').locale,'es-MX');
});

test('The check passes: keys, placeholders, tags and plural forms of every language, and the code against English',async()=>{
  // English itself is sound, each key is in its area's file, and every language folder matches English.
  assert.ok(languages.includes('en'));
  for(const lang of languages){const [catalog]=Object.values(await import(`../public/lib/i18n/${lang}/index.js`));assert.deepEqual(catalogProblems(catalog,lang),[],lang);}
  let total=0;
  for(const name of listJs('../public/lib/i18n/en/').filter(name=>name!=='index.js')) {
    const area=name.replace('.js',''),keys=[...read('../public/lib/i18n/en/'+name).matchAll(/^ {2}'([^']+)':/gm)].map(m=>m[1]);
    assert.ok(keys.length>0,name);assert.deepEqual(keys,[...keys].sort(),name+' is in key order');assert.equal(new Set(keys).size,keys.length,name);
    for(const key of keys){assert.match(key,new RegExp(`^${area}(?:\\.[a-z][A-Za-z0-9]*)+$`));assert.ok(Object.hasOwn(EN,key),key);}
    total+=keys.length;
  }
  assert.equal(total,Object.keys(EN).length,'every key is in an area file that index.js joins');
  assert.deepEqual(usageProblems(sources),[]);
  assert.deepEqual(catalogProblems(pseudoCatalog(),'xx'),[],'the pseudo-language is a complete language');
});
test('The check fails for each fault: key, kind, placeholder, tag and plural form',()=>{
  const without=(key,catalog=pseudoCatalog())=>{const {[key]:gone,...rest}=catalog;assert.ok(gone,key);return rest;};
  const changed=(key,entry)=>({...pseudoCatalog(),[key]:entry});
  has(catalogProblems(without('settings.profile.save'),'es'),/^missing settings\.profile\.save$/);
  has(catalogProblems({...pseudoCatalog(),'settings.profile.extra':'x'},'es'),/^extra settings\.profile\.extra$/);
  has(catalogProblems(changed('settings.profile.save',{other:'x'}),'es'),/^kind settings\.profile\.save$/);
  has(catalogProblems(changed('settings.profile.save',' '),'es'),/^no text settings\.profile\.save$/);
  has(catalogProblems(changed('settings.profile.goal','Peso (kg)'),'es'),/^placeholders settings\.profile\.goal$/);
  has(catalogProblems(changed('settings.profile.goal','Peso ({unidad})'),'es'),/^placeholders settings\.profile\.goal$/);
  has(catalogProblems(changed('medicines.form.unitFixed','Unidad: {unit}'),'es'),/^tags medicines\.form\.unitFixed$/);
  has(catalogProblems(changed('medicines.form.unitFixed','Unidad: <b>{unit}'),'es'),/^tags not in flat pairs medicines\.form\.unitFixed$/);
  has(catalogProblems(changed('medicines.form.unitFixed','<b>Unidad <b>{unit}</b></b>'),'es'),/^tags not in flat pairs/);
  has(catalogProblems(changed('medicines.form.unitFixed','Unidad: <b class="x">{unit}</b>'),'es'),/^a loose < > \{ or \} medicines\.form\.unitFixed$/);
  has(catalogProblems(changed('common.daysAgo',{other:'hace {count} días'}),'es'),/^plural form one of common\.daysAgo$/);
  has(catalogProblems(changed('common.daysAgo',{one:'hace {count} día'}),'es'),/^plural form other of common\.daysAgo$/);
  has(catalogProblems(changed('common.daysAgo',{one:'x',few:'{count}',other:'{count}'}),'es'),/^unknown plural form few of common\.daysAgo$/);
  has(catalogProblems(changed('common.daysAgo',{one:'un día',other:'hace días'}),'es'),/^placeholders common\.daysAgo \(other\)$/);
  // Valid neighbours: a spelled-out "one", Spanish "many", and a Polish catalog that needs more forms.
  assert.deepEqual(catalogProblems(changed('common.daysAgo',{one:'hace un día',many:'hace {count} de días',other:'hace {count} días'}),'es'),[]);
  assert.deepEqual([...pluralForms('es').needed].sort(),['one','other']);assert.ok(pluralForms('es').known.has('many'));
  has(catalogProblems(pseudoCatalog(),'pl'),/^plural form few of common\.daysAgo$/);
});
test('The check fails for each fault in the code: unknown, unused and computed keys, the wrong function, missing values and tags',()=>{
  const file='lib/settings-ui.js',edit=(from,to)=>{assert.ok(sources[file].includes(from),from);return {...sources,[file]:sources[file].replace(from,to)};};
  has(usageProblems(edit("th('medicines.sites.add')","th('medicines.sites.addd')")),/^unknown medicines\.sites\.addd in lib\/settings-ui\.js$/);
  has(usageProblems(edit("th('medicines.sites.add')","th('medicines.sites.addd')")),/^unused medicines\.sites\.add$/);
  has(usageProblems(edit("${th('medicines.sites.add')}",'Add site')),/^unused medicines\.sites\.add$/);
  has(usageProblems(sources,{...EN,'settings.old':'Old'}),/^unused settings\.old$/);
  has(usageProblems(edit("th('medicines.sites.add')","th(`medicines.sites.${x}`)")),/^computed key in lib\/settings-ui\.js/);
  has(usageProblems(edit("th('medicines.sites.add')","th('medicines.sites.'+x)")),/^computed key in lib\/settings-ui\.js/);
  has(usageProblems(edit("tn('medicines.values.hours',s.halfLife)","th('medicines.values.hours')")),/^th for medicines\.values\.hours/);
  has(usageProblems(edit("th('medicines.sites.add')","tn('medicines.sites.add',1)")),/^tn for medicines\.sites\.add/);
  has(usageProblems(edit("th('medicines.sites.title',{},{count:data.sites.length})","th('medicines.sites.title')")),/^no value count for medicines\.sites\.title/);
  const medication='lib/medication-ui.js',bare=sources[medication].replace(/th\('medicines\.form\.unitFixed',\{b:[^}]*\}<\/strong>`\},/,"th('medicines.form.unitFixed',{},");
  assert.notEqual(bare,sources[medication]);has(usageProblems({...sources,[medication]:bare}),/^no tags for medicines\.form\.unitFixed in lib\/medication-ui\.js$/);
});

// What is not text on these pages: brand and address, and unit symbols. Since round 2 the stored
// words (Injection, By mouth) are catalog texts and dates follow the translator's locale. Fixture
// names are Greek, so they are not English; so is the pseudo-language's locale.
// i18n-4-2: also cm, a unit symbol the code gives the height message (87b), as it gives kg and lb.
const DATA=['Peakfade','support@peakfade.com','mg','IU','kg','lb','cm'],LOCALE='el';
const NOW=Date.parse('2026-12-01T12:00:00Z');
const entry={id:'x',builtIn:false,name:'Ψι',route:'Injection',halfLife:5,tmax:1,F:.5,status:'Ωμ',checked:'2026-11-25',sourceText:'Πηγή.',warning:'Προσοχή.',sources:[{name:'Φι',url:'https://example.test/'}]};
const substances=[
  {id:'a',name:'Άλφα',route:'Injection',halfLife:168,tmax:1,F:.5,source:'Πηγή',url:'https://example.test/',warning:'Προσοχή',defaults:{halfLife:168,tmax:1,F:.5},overridden:true},
  {id:'b',name:'Βήτα',route:'By mouth',halfLife:2,tmax:1,F:1,source:'Πηγή'},
  {id:'c',name:'Γάμα',route:'Injection',custom:true,halfLife:2,tmax:1,F:1,source:'Πηγή',unit_locked:1,dose_unit:'IU'},
  {id:'d',name:'Δέλτα',route:'By mouth',custom:true,halfLife:null,tmax:null,F:null,source:'Πηγή'},
];
function fixture(change={}) {
  const data=settingsLayoutFixture('owner');
  Object.assign(data,{substances,choices:substances.map(s=>({id:s.id,name:s.name,route:s.route,substance_id:s.id})),jabs:[],plans:[],occurrence_overrides:[],vials:[],side_effects:[],daily_metric_values:[],change_attribution:[],
    sites:[{id:'s1',name:'Σίγμα',position:1,active:1},{id:'s2',name:'Ταυ',position:2,active:0}],
    effect_types:[{id:'e1',name:'Έψιλον',active:1,builtin:1},{id:'e2',name:'Ζήτα',active:0,builtin:1},{id:'e3',name:'Ήτα',active:1,builtin:0},{id:'e4',name:'Θήτα',active:0,builtin:0}],
    weights:[{id:'w1',occurred_at:'2026-11-28T12:00:00.000Z',kg:80,timezone:'UTC'}]});
  Object.assign(data.settings,{timezone:'UTC',weight_unit:'kg',height_cm:180,goal_weight_kg:78,weight_change_start:null});
  for(const [key,value] of Object.entries(change))data[key]=key==='settings'?{...data.settings,...value}:value;
  return data;
}
// dose-catalog-1: the catalog with a combination product, in Greek as the fixture: its two entries with their components,
// the substance only it contains, and a custom medicine with the product's name.
function combinationFixture() {
  const parts=['a','ω'],only={id:'ω',name:'Ωμέγα',route:'Injection',halfLife:168,tmax:48,F:.82,source:'Πηγή',url:'https://example.test/',warning:'',defaults:{halfLife:168,tmax:48,F:.82}};
  const custom={id:'κ',name:'Κάγκρι',route:'Injection',custom:true,halfLife:2,tmax:1,F:1,source:'Πηγή'};
  return fixture({substances:[...substances,only,custom],choices:[...substances.map(s=>({id:s.id,name:s.name,route:s.route,substance_id:s.id})),{id:custom.id,name:custom.name,route:custom.route,substance_id:custom.id,custom:true},
    {id:'cagrisema',name:'Κάγκρι',route:'Injection',substance_id:'a',components:parts},{id:'glemway',name:'Γκλέμ',route:'Injection',substance_id:'a',components:parts}]});
}
const panel=(html,tab)=>{const part=html.split(`id="settings-tab-${tab}"`)[1].split('<div class="settings-tab"')[0];return part.slice(part.indexOf('>')+1);};
const message=run=>{try{run();}catch(error){return error.message;}return assert.fail('no error');};
// The live search's own messages, from its event handlers.
function searchMessages(i18n) {
  const listeners={},node=extra=>({addEventListener(type,run){listeners[type]=run;},dispatchEvent(){},focus(){},querySelectorAll:()=>[],value:'',...extra});
  const input=node(),results=node({innerHTML:'',hidden:true}),status=node({textContent:''}),source=node({innerHTML:''}),field=node();
  const search=node({querySelector:selector=>selector==='input'?input:selector==='ul'?results:status});
  bindReferenceAdd({querySelector:selector=>selector==='form'?{elements:{namedItem:()=>field},querySelector:()=>source}:search},()=>true,undefined,i18n);
  const said=[];
  for(const [query,id] of [['anastrozole','anastrozole'],['testosterone','testosterone-cypionate'],['semaglutide','semaglutide'],['zzzz',null]]) {
    input.value=query;listeners.input();said.push(status.textContent,results.innerHTML);
    if(id){listeners.click({target:{closest:()=>({dataset:{referenceId:id}})}});said.push(status.textContent,source.innerHTML);}
  }
  return said.map(text=>`<p>${text}</p>`).join('');
}
// Every state of the converted areas, drawn with the given translator.
function pages(i18n) {
  const view=(data,options={})=>settingsView(data,{now:NOW,i18n,...options}),owner=fixture(),coach=role=>fixture({view_context:{id:'coach:x',role,shared_name:'Κάπα'}});
  return {
    'shell, signed in':shell('','home',{i18n}),
    'shell, signed out':shell('','settings',{i18n,signedIn:false}),
    'footer':footer(true,i18n),
    'Settings menu':settingsNavigation('general',undefined,i18n)+settingsNavigation('general',view(owner).tabs,i18n),
    'Settings title':view(owner).html.split('<div class="settings-tab"')[0],
    'Settings page frame':settingsPage(owner,{now:NOW,i18n}).split('<div class="settings-tab"')[0],
    'General':panel(view(owner).html,'general'),
    'General, lb, 12-hour, chosen start':panel(view(fixture({settings:{weight_unit:'lb',time_format:'12',theme:'dark',weight_change_start:'2026-10-01'}}),{install:'ready'}).html,'general'),
    'General, no weight, first weigh-in':panel(view(fixture({weights:[],settings:{weight_change_start:'first_weigh_in'}}),{install:'installed'}).html,'general'),
    'Profile, weight today and yesterday':['2026-12-01T08:00:00.000Z','2026-11-30T08:00:00.000Z'].map(occurred_at=>profileSettings(fixture({weights:[{id:'w',occurred_at,kg:80,timezone:'UTC'}]}),NOW,undefined,i18n)).join(''),
    'Install':['hint','ready','installed'].map(state=>installSettings(state,i18n)+installBody(state,i18n)).join(''),
    'Medicines':panel(view(owner,{sitesOpen:true,effectsOpen:true,renamingEffect:'e3'}).html,'medicines'),
    'Medicines, none custom':renderMedicinesAndLists(fixture({substances:substances.slice(0,2)}),{i18n,sources:settingsSources(i18n)}),
    // dose-catalog-1: with the switch on, the substance only a combination contains says which product it comes with, and
    // a custom medicine named after the product says that the product is now listed.
    'Medicines, combination product':renderMedicinesAndLists(combinationFixture(),{i18n,sources:settingsSources(i18n)}),
    'Medicines, planning coach':panel(view(coach('planning')).html,'medicines'),
    'Medicines, watch only':panel(view(coach('watch')).html,'medicines'),
    'Custom medicine form':customMedicationFields({},undefined,i18n)+customMedicationFields(substances[2],undefined,i18n),
    'Custom medicine errors':[message(()=>medicationPayload({name:'Ψι',route:'Injection',halfLife:'5',tmax:'',F:''},i18n)),message(()=>medicationPayload({name:'Ψι',route:'x',halfLife:'',tmax:'',F:''},i18n))].map(text=>`<p>${text}</p>`).join(''),
    // dose-catalog-1 r2: in a catalog that lists the combination product (combinationFixture's entries), as the search finds it.
    'Medicine search':['','anastrozole','testosterone','semaglutide','cagrilintide','glemway','zzzz'].map(query=>renderReferenceAdd({query,i18n,choices:combinationFixture().choices})).join(''),
    'Medicine search, picked':renderReferenceSearch({picked:entry,i18n})+renderReferenceSearch({picked:{...entry,builtIn:true},i18n})+referenceSource(entry,i18n),
    'Medicine search, live':searchMessages(i18n),
    ...codePages(i18n),
  };
}
// Medicine facts, allowed on the search pages alone: names, aliases and source texts. The status is a label since round 2.
const FACTS=REFERENCE.flatMap(item=>[item.name,...item.terms,item.sourceText,item.warning,...item.sources.map(source=>source.name)]).filter(Boolean);
const left=(html,name='')=>leftoverEnglish(html,name.startsWith('Medicine search')?[...DATA,...FACTS]:DATA);
// i18n-3-1, the Overview and the Logbook: also mL and the time zone symbols, what the fixtures' people
// typed with their medicine facts (i18n-pages typedTexts), and on Your data the word DELETE, which a
// person types to confirm. Parts that later parts convert are cut out in i18n-pages.mjs.
// i18n-3-2: also ms, bpm and the HRV types, the names Garmin, Garmin Connect and Section 11, the measurement
// sources of the signal fixtures, and the medical texts of phases.js and the coach notes (i18n-pages dataTexts).
// With the date and time fields, also UTC of the zone button and the zones' tz place names (typedTexts).
const SYMBOLS=['mL','CET','CEST','UTC','ms','bpm','RMSSD','SDNN','Section 11','Garmin Connect','Garmin'];
const TYPED=[...new Set([logsFixture(),oralFixture(),appetiteFixture(),otherSuppliesFixture(),weightTrendFixture('shown'),...['recap-week','run','pending','pending-only','body'].map(kind=>signalsFixture(kind))].flatMap(typedTexts)),...dataTexts()];
// i18n-3-4: on the change-history pages, also who made each change as the server words it ("You", "via
// API key", "Deleted coach D4L8": round 4) and a coach's label and email (i18n-pages historyTexts).
const HISTORY=historyTexts(),HISTORY_PAGES=['Change history','Change history, coach','Change history, states','Change history, plan schedules','Rows with change lines','Run time 4'];
// i18n-3-5: Recap and the coach's entry details show a zone by its stored tz database name (zoneNames).
const ZONES=zoneNames(),ZONE_PAGES=['Recap','Coach details'];
// link-details-1: Edit dose and the coach's dose details name the plan's zone by its place (zonePlaces).
const PLACES=zonePlaces(),PLACE_PAGES=['Log dose dialog','Coach details'];
// i18n-3-6: the report pages show the report fixtures' own names, notes, sources and zones (i18n-pages reportTexts).
const REPORTED=reportTexts(),REPORT_PAGES=['Report','Report, heavy data','Report, little data and refusals','Report, states','Report settings','Run time 6'];
// i18n-3-8: the Settings pages also show the partner's name, the MCP address, the tz database's place names, the
// server's codes of key events and the word DELETE (i18n-pages settingsTexts).
const SETTINGS8=settingsTexts(),SETTINGS_PAGES=['Reminders','Garmin','Intervals.icu','Measurements and sources','Keys and AI connections','Coaching','Invitations','Coach mode bar','Demo account and Support','Settings tabs'];
// i18n-3-9: the Support page, Facts and sources and Keys also show the browser and system names of the app details, the
// citations' names and the MCP address (i18n-pages part9Texts).
const PART9=part9Texts(),PART9_PAGES=['Support page','Facts and sources','Keys, unverified connections','Run time 9'];
// i18n-4-2: the feet and inches symbols the code gives the height message in feet and inches (87b), on the pages that
// show it, and the Keys pages' data (settingsTexts) on the part's Keys page.
const FEET=['ft','in'],FEET_PAGES=['Server refusals','Run time 4-2'];
// i18n-4-2b: also the word DELETE, which a person types to confirm, in the server's refusal of another word (type_delete).
const DELETE_PAGES=['Server refusals','Run time 4-2b'];
const leftArea=(html,name='')=>leftoverEnglish(html,[...DATA,...SYMBOLS,...TYPED,...(name==='Your data'||DELETE_PAGES.includes(name)?['DELETE']:[]),...(HISTORY_PAGES.includes(name)?HISTORY:[]),...(ZONE_PAGES.includes(name)?ZONES:[]),...(PLACE_PAGES.includes(name)?PLACES:[]),...(REPORT_PAGES.includes(name)?REPORTED:[]),...([...SETTINGS_PAGES,'Keys, access history and limit line'].includes(name)?SETTINGS8:[]),...(PART9_PAGES.includes(name)?PART9:[]),...(FEET_PAGES.includes(name)?FEET:[])]);

test('Pseudo-language: the converted areas hold no literal English, and every key is drawn',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=new Set();
  const recording=Object.freeze({lang:'xx',locale:LOCALE,...Object.fromEntries(['t','th','tn'].map(name=>[name,(key,...rest)=>{drawn.add(key);return pseudo[name](key,...rest);}]))});
  for(const [name,html] of Object.entries(pages(recording))) {
    assert.deepEqual(left(html,name),[],name);
    assert.doesNotMatch(html,/\{[a-z][A-Za-z]*\}|undefined|\[object|NaN/,name+': every placeholder is filled');
    assert.ok(html.includes('ō'),name+' is drawn from the catalog');
  }
  // Pages whose other text waits for its own round: the stored words and counts on them come from
  // the catalog already. Which words, and where, is checked in test/i18n-codes.test.mjs.
  for(const [name,html] of Object.entries(mixedPages(recording))) {
    assert.doesNotMatch(html,/>[^<]*\{(?:count|unit|what)\}|undefined|\[object|NaN/,name+': every placeholder is filled');
    assert.ok(html.includes('ō'),name+' draws its codes from the catalog');
  }
  // i18n-3-1: every state of the Overview, the day view, the check-ins and the Logbook, and the
  // Logbook's own words at run time. i18n-3-3: also the Log dose dialog, the Doses and Wellness tabs.
  // i18n-3-4: also the change-history panel, the rows with a change line and the panel's run-time words.
  // i18n-3-5: also Recap, the coach view and the planner dialogs, and the plan form's run-time words.
  // i18n-3-6: also the report, its Settings section, and its title and refusals at run time.
  // i18n-3-7: also the Plan tab page, the phase texts, the "Add your own medication" dialog and the amount question,
  // with the question and the dialog's button at run time.
  // i18n-3-8: also Settings > Reminders, Connections and Coaching with the incoming invitations, the demo account's
  // note, the Support panel and the coach mode bar, with the Settings controls' words at run time.
  // i18n-3-9: also the Support page, Facts and sources, first-run setup, the page titles, the AI connection approval
  // page, Keys' unverified connections and the load and offline states, with their refusals at run time.
  // i18n-4-1: also app.js's words, the consent screen, the sign-in page and its recovery state, Settings > Account sign-in
  // and backup email and the undo page, with their messages at run time; the connect consents and the Garmin
  // data-sharing consent are drawn whole on the Garmin, Intervals.icu, Keys and approval pages.
  // i18n-4-2: also the server's refusals by their codes (app.js, sign-in, Settings > Account, the consent screen and the
  // Support page), the approval page's error page and Your data, Keys' access history and limit line, change history's
  // and coach notes' actors, and the shared checks' refusals at run time; Coaching's confirmation label is drawn whole.
  // site-guide-1: also the site guide dialog, its links, the Facts and sources section and its leave question at run time.
  for(const [name,html] of Object.entries({...convertedPages(recording),...convertedPages2(recording),...convertedPages3(recording),...convertedPages4(recording),...convertedPages5(recording),...convertedPages6(recording),...convertedPages7(recording),...convertedPages8(recording),...convertedPages9(recording),...convertedPages41(recording),...convertedPages42(recording),'Run time':await runtimeTexts(recording),'Run time 3':await runtimeTexts3(recording),'Run time 4':await runtimeTexts4(recording),'Run time 5':await runtimeTexts5(recording),'Run time 6':await runtimeTexts6(recording),'Run time 7':await runtimeTexts7(recording),'Run time 8':await runtimeTexts8(recording),'Run time 9':await runtimeTexts9(recording),'Run time 4-1':await runtimeTexts41(recording),'Run time 4-2':await runtimeTexts42(recording),'Run time 4-2b':await runtimeTexts42b(recording)})) {
    assert.deepEqual(leftArea(html,name),[],name);
    assert.doesNotMatch(html,/\{[a-z][A-Za-z]*\}|undefined|\[object|NaN/,name+': every placeholder is filled');
    assert.ok(html.includes('ō'),name+' is drawn from the catalog');
  }
  assert.deepEqual(Object.keys(EN).filter(key=>!drawn.has(key)),[],'every catalog text is on one of these pages');
  // About 35% longer.
  const length=catalog=>Object.values(catalog).flatMap(entry=>typeof entry==='string'?[entry]:Object.values(entry)).join('').length,growth=length(pseudoCatalog())/length(EN);
  assert.ok(growth>1.34&&growth<1.4,String(growth));assert.equal(pseudoText('Save {x} <b>a</b>'),'Śáṽé {x} <b>á</b>'+'ō'.repeat(6));
});
test('Pseudo-language controls: a removed key, a leftover literal, an attribute and an English part are all found',()=>{
  const {['settings.profile.save']:gone,...missing}=pseudoCatalog();assert.ok(gone);
  assert.deepEqual(left(pages(createTranslator('xx',missing,LOCALE))['General']),['Save','profile'],'the fallback is English, so a removed key shows');
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=pages(pseudo);
  const put=(page,key,literal)=>{const text=pseudo.th(key);assert.ok(drawn[page].includes(text),key);return drawn[page].replace(text,literal);};
  assert.deepEqual(left(put('Medicines','medicines.sites.add','Add site')),['Add','site']);
  assert.deepEqual(left(put('shell, signed in','shell.menu.label','Main navigation')),['Main','navigation'],'a text attribute counts');
  assert.deepEqual(left(drawn['Custom medicine form'].replace('placeholder','title').replace('<input','<input placeholder="Name it"')),['Name','it']);
  // i18n-2: a removed label, a stored word shown as it is stored, and a date in British English are found.
  const {['values.route.byMouth']:oral,...unlabelled}=pseudoCatalog();assert.ok(oral);
  assert.deepEqual([...new Set(left(pages(createTranslator('xx',unlabelled,LOCALE))['Medicines']))],['By','mouth']);
  assert.deepEqual(left(put('Stored words','values.phase.rising','Rising')),['Rising']);
  assert.ok(left(pages(createTranslator('xx',pseudoCatalog(),'en-GB'))['Medicine search, picked'],'Medicine search').includes('Nov'));
  assert.deepEqual(left(drawn['Medicine search, picked'],'Medicine search'),[]);
  // A part drawn without the translator is English throughout.
  assert.ok(left(profileSettings(fixture(),NOW)).length>20);assert.ok(left(shell('','home')).includes('Logbook'));
  // And English drawn through the catalog is English, so the check does not pass by accident.
  for(const [name,html] of Object.entries(pages(english)))assert.ok(left(html,name).length>0,name);
  // An allowed word does not hide a longer one, and medicine facts are allowed on the search pages alone.
  assert.deepEqual(leftoverEnglish('<p>kgs 5 kg Injections Injection</p>',[...DATA,'Injection']),['kgs','Injections']);
  assert.deepEqual(left('<p>Testosterone cypionate</p>'),['Testosterone','cypionate']);assert.deepEqual(left('<p>Testosterone cypionate</p>','Medicine search'),[]);
});
test('i18n-3-1 controls: a removed key, a literal put back, a page without its translator and a word only Your data may hold are found',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=convertedPages(pseudo);
  const {['logbook.weight.title']:gone,...missing}=pseudoCatalog();assert.ok(gone);
  assert.ok(leftArea(convertedPages(createTranslator('xx',missing,LOCALE))['Weight']).includes('Weight'),'the fallback is English, so a removed key shows');
  const put=(page,key,literal)=>{const text=pseudo.th(key);assert.ok(drawn[page].includes(text),key);return drawn[page].replace(text,literal);};
  assert.deepEqual(leftArea(put('Overview','overview.now','Now')),['Now']);
  assert.deepEqual(leftArea(put('Log forms','logbook.form.severity','Severity')),['Severity']);
  assert.deepEqual(leftArea(put('Day, today','overview.day.seeAll','See in All entries')),['See','in','All','entries']);
  assert.deepEqual(leftArea(put('Logbook menu','logbook.nav.label','Logbook')),['Logbook'],'a text attribute counts');
  assert.deepEqual(leftArea(put('Weight chart','chart.weight.weighIns','Weigh-ins')),['Weigh','ins']);
  assert.deepEqual(leftArea(drawn['Your data'],'Your data'),[]);assert.deepEqual(leftArea(drawn['Your data'],'Weight'),['DELETE','DELETE'],'DELETE is allowed on Your data alone');
  assert.deepEqual(leftArea('<p>Ozempic Nausea Morning entry</p>'),['Nausea'],'typed names and medicine names are data; a built-in effect is a label');
  // A screen drawn without its translator is English throughout, and so are the run-time texts.
  for(const [name,html] of Object.entries(convertedPages()))assert.ok(leftArea(html,name).length>0,name);
  assert.ok(leftArea(await runtimeTexts()).length>20);
});
test('50a: one day, one weight and one hour are singular in English, and two stay plural',()=>{
  const one=connectionCounts(english,1),two=connectionCounts(english,2);
  for(const text of ['1 day of sleep, HRV and resting heart rate · 1 weight','1 day of sleep, HRV and resting heart rate, 1 weight, and','1 day of sleep, HRV and resting heart rate and 1 weight.','· 1 day</dd>','>1 day</p>',' · period 1 day</p>','<dd>1 day · '])assert.ok(one.includes(text),text);
  assert.doesNotMatch(one,/\b1 (?:days|weights)\b/);
  for(const text of ['2 days of sleep, HRV and resting heart rate · 2 weights','· period 2 days','2 cycles · 2 days'])assert.ok(two.includes(text),text);
  // 59a (i18n-3-2): "1 cycles", listed in 50a, is now "1 cycle" too.
  assert.match(one,/1 cycle · 1 day/);assert.doesNotMatch(one,/\b1 cycles\b/);
  // Without a translator Garmin counts in the catalog's English forms: the Worker bundles garmin-ui and reaches no catalog.
  for(const [key,entry] of Object.entries(GARMIN_COUNTS))assert.deepEqual(entry,EN[key],key);
  assert.equal(connectionCounts(undefined,1),one);assert.equal(connectionCounts(undefined,2),two);
  // The medicine search: Caffeine's model values say "peak 1 hour"; no text says "1 hours".
  assert.match(REFERENCE.find(item=>item.id==='caffeine').sourceText,/Model values: half-life 5 hours, peak 1 hour, bioavailability 1\.$/);
  for(const item of REFERENCE)assert.doesNotMatch(item.sourceText,/\b1 hours\b/,item.id);
});
test('Round 2 leftovers: the Logbook\'s numbers, dates, months and weekdays follow the viewer\'s locale',()=>{
  const german=createTranslator('de',{},'de-DE'),data={...logsFixture(),i18n:german},local={...data,settings:{...data.settings,locale:'de-DE'}};
  const html=renderAllLogs(local,{now:FIXTURE_NOW})+renderWeight(local,{now:FIXTURE_NOW})+renderVials(local,{now:FIXTURE_NOW});
  for(const text of ['84,9 kg','5,33 mg/mL','März 2030'])assert.ok(html.includes(text),text);
  assert.match(html,/<span class="weekday">Mo\.?<\/span>/);assert.doesNotMatch(html,/84\.9 kg|5\.33 mg\/mL|>Mon<\/span>|March 2030/);
  assert.match(renderMonthPicker('2030-09',2030,'2030-03','logs-month',{i18n:german}),/aria-label="September 2030"/);
  // Without a locale every one of them is British English, as before.
  const english=renderAllLogs(logsFixture(),{now:FIXTURE_NOW})+renderWeight(logsFixture(),{now:FIXTURE_NOW});
  for(const text of ['84.9 kg','>Mon</span>','March 2030'])assert.ok(english.includes(text),text);
});
test('59a: "1 cycle", and the two sentences of logs.js and phases.js choose their form, though no screen can show one',()=>{
  const one=connectionCounts(english,1),two=connectionCounts(english,2);
  for(const text of ['1 cycle · 1 day</dd>','· 1 cycle, all marked Garmin','and 1 cycle of cycle data.'])assert.ok(one.includes(text),text);
  for(const text of ['2 cycles · 2 days</dd>','· 2 cycles, all marked Garmin','and 2 cycles of cycle data.'])assert.ok(two.includes(text),text);
  // logs.js and phases.js reach no catalog (the Worker, and for logs.js the website, use them): English chooses here.
  assert.equal(yourLogsText('nausea',3,1,1),'Your logs: nausea on day 3 after each of your last 1 dose.');
  assert.equal(yourLogsText('nausea',3,2,3),'Your logs: nausea on day 3 after 2 of your last 3 doses.');
  assert.equal(dayPatternText('nausea',3,1,1),'After your recent doses you logged nausea on day 3, 1 of 1 time.');
  assert.equal(dayPatternText('nausea',3,2,3),'After your recent doses you logged nausea on day 3, 2 of 3 times.');
  // No screen shows either at one: "Your logs" needs 3 or more doses (and the day pattern 3 doses and 2 days).
  assert.deepEqual(yourLogs(logsFixture(),'semaglutide',3,FIXTURE_NOW,2),[]);
  // The app says them through the catalog, in the same words.
  assert.equal(english.tn('overview.phases.yourLogsEach',1,{name:'nausea',day:3,hits:1}),yourLogsText('nausea',3,1,1));
  assert.equal(english.tn('overview.phases.yourLogsSome',3,{name:'nausea',day:3,hits:2}),yourLogsText('nausea',3,2,3));
  assert.equal(english.tn('overview.phases.pattern',1,{name:'nausea',day:3,hits:1}),dayPatternText('nausea',3,1,1));
  assert.equal(english.tn('overview.phases.pattern',3,{name:'nausea',day:3,hits:2}),dayPatternText('nausea',3,2,3));
  // The English copies kept beside modules that reach no catalog equal the catalog: Garmin's texts, the
  // level graph's and the date and time fields'.
  // i18n-3-9: also the page titles' (brand.js), the AI connection approval page's (oauth-consent.js) and weight
  // history's refusals (daily-metrics.js).
  // i18n-4-1: also the sign-in page's (login-ui.js), Settings > Account's and the undo page's (account-email-ui.js)
  // and the consent screen's (consent.js); GARMIN_TEXT now holds the Garmin consents too.
  // i18n-4-2: also the shared checks' (time.js, planner.js, jab-flow.js, decimal.js, logs.js), which the server and the
  // website say without a translator.
  for(const [key,text] of Object.entries({...GARMIN_TEXT,...LEVEL_TEXT,...ENTRY_TEXT,...BRAND_TEXT,...APPROVAL_TEXT,...METRIC_LOAD_TEXT,...LOGIN_TEXT,...ACCOUNT_TEXT,...CONSENT_WORDS,...TIME_TEXT,...PLAN_TEXT,...DOSE_TEXT,...PRICE_TEXT,...LOGS_TEXT}))assert.equal(text,EN[key],key);
  // Round 5 part 2a (131a): the shared check and the AI connection approval page say "medicine" too.
  assert.equal(PLAN_TEXT['errors.plan.medication'],'Choose a medicine.');assert.match(APPROVAL_TEXT['settings.keys.dataLeaves'],/including medicine, dose,/);
});
test('i18n-3-2 controls: a removed key, literals put back and pages without their translator are found',()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=convertedPages2(pseudo);
  const put=(page,key,literal)=>{const text=pseudo.th(key);assert.ok(drawn[page].includes(text),key);return drawn[page].replace(text,literal);};
  assert.deepEqual(leftArea(put('Due card','overview.due.title','Did you take it?')),['Did','you','take','it']);
  assert.deepEqual(leftArea(put('Phase cards','overview.phases.watch','Watch')),['Watch']);
  assert.deepEqual(leftArea(put('Level graph','overview.graph.projection','Dashed projection')),['Dashed','projection']);
  assert.deepEqual(leftArea(put('Day, signal lines','wellness.same','the same as it')),['the','same','as','it']);
  assert.deepEqual(leftArea(put('Day, cycle','wellness.cycle.dueDate','Due date')),['Due','date']);
  assert.deepEqual(leftArea(put('Date and time fields','common.time.before','Before')),['Before']);
  // The forms of convertedPages draw the date and time fields and the medicine select whole now.
  const forms=convertedPages(pseudo)['Log forms'],select=pseudo.th('medicines.select.addOwn'),now=pseudo.th('common.time.now');
  assert.ok(forms.includes(select)&&forms.includes(now));
  assert.deepEqual(leftArea(forms.replace(select,'Add your own medication')),['Add','your','own','medication']);
  assert.deepEqual(leftArea(forms.replace(now,'Now')),['Now']);
  const {['wellness.bodyStatus']:gone,...missing}=pseudoCatalog();assert.ok(gone);
  assert.ok(leftArea(convertedPages2(createTranslator('xx',missing,LOCALE))['Body status']).includes('Body'),'the fallback is English');
  for(const [name,html] of Object.entries(convertedPages2()))assert.ok(leftArea(html,name).length>0,name);
});
test('i18n-3-3 controls: literals put back, a removed key and pages without their translator are found',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=convertedPages3(pseudo);
  const put=(page,key,literal)=>{const text=pseudo.th(key);assert.ok(drawn[page].includes(text),key);return drawn[page].replace(text,literal);};
  assert.deepEqual(leftArea(put('Log dose dialog','logbook.dose.noSite','No site'),'Log dose dialog'),['No','site']);
  // link-details-1: the place of a plan's zone is allowed on its two pages alone, and the words around it are the catalog's.
  assert.deepEqual([...new Set(leftArea(drawn['Log dose dialog']))],['Copenhagen']);
  const {['common.time.atPlace']:clock,...unplaced}=pseudoCatalog();assert.ok(clock);assert.deepEqual([...new Set(leftArea(convertedPages3(createTranslator('xx',unplaced,LOCALE))['Log dose dialog'],'Log dose dialog'))],['time']);
  assert.deepEqual(leftArea(put('Doses tab','logbook.doses.entries','Dose entries')),['Dose','entries']);
  assert.deepEqual(leftArea(put('Wellness tab','wellness.tab.history','History')),['History']);
  assert.deepEqual(leftArea(put('Measurement grids','wellness.grid.bodyNote','Sleep, HRV and resting heart rate together.')),['Sleep','HRV','and','resting','heart','rate','together']);
  assert.deepEqual(leftArea(put('Wellness form','wellness.form.hours','Hours')),['Hours']);
  const {['wellness.grid.loading']:gone,...missing}=pseudoCatalog();assert.ok(gone);
  assert.ok(leftArea(convertedPages3(createTranslator('xx',missing,LOCALE))['Measurement grids']).includes('Loading'),'the fallback is English');
  for(const [name,html] of Object.entries({...convertedPages3(),'Run time 3':await runtimeTexts3()}))assert.ok(leftArea(html,name).length>0,name);
  // Constants other code still names keep the catalog's English words.
  assert.deepEqual([SOURCE_HINT_TEXT,SIGNAL_HELP,HRV_HELP],['wellness.tab.sourceHint','wellness.signalHelp','wellness.form.hrvHelp'].map(key=>english.t(key)));
  // The Wellness tab's cut-out removes only the cycle panel: the grid stays, and since i18n-3-5 so does Recap's wrapper.
  assert.match(drawn['Wellness tab'],/<section class="recap-measurements"/);assert.match(drawn['Wellness tab'],/recap-panel wellness-signals/);assert.doesNotMatch(drawn['Wellness tab'],/garmin-cycle/);
});
test('i18n-3-4 controls: literals put back, removed keys, the server\'s words elsewhere, weekdays in British English and pages without their translator are found',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=convertedPages4(pseudo);
  const put=(page,key,literal)=>{const text=pseudo.th(key);assert.ok(drawn[page].includes(text),key);return leftArea(drawn[page].replace(text,literal),page);};
  assert.deepEqual(put('Change history','logbook.history.details','Change details'),['Change','details']);
  assert.deepEqual(put('Change history','logbook.history.field.steps','Later doses'),['Later','doses']);
  assert.deepEqual(put('Change history','logbook.history.value.foldEarlier','earlier'),['earlier'],'a stored code shown as stored');
  // A whole line per kind: "Deleted dose" is found, and the server's "Deleted coach D4L8" does not hide it.
  assert.deepEqual(put('Change history','logbook.history.deleted.dose','Deleted dose'),['Deleted','dose']);
  assert.deepEqual(put('Change history, states','logbook.history.none','No changes recorded yet.'),['No','changes','recorded','yet']);
  assert.deepEqual(put('Change history, plan schedules','logbook.history.value.ruleSingle','Chosen dates'),['Chosen','dates']);
  // A removed key shows English: on the panel, on a row's change line and at run time.
  const without=key=>{const {[key]:gone,...missing}=pseudoCatalog();assert.ok(gone,key);return createTranslator('xx',missing,LOCALE);};
  assert.ok(leftArea(convertedPages4(without('logbook.history.title'))['Change history, states'],'Change history, states').includes('history'));
  assert.deepEqual(leftArea(convertedPages4(without('logbook.history.by.moved'))['Rows with change lines'],'Rows with change lines'),['Moved','by','Moved','by'],'in the owner\'s view and the coach\'s');
  assert.deepEqual(leftArea(await runtimeTexts4(without('logbook.history.failed')),'Run time 4'),['Change','history','could','not','be','loaded']);
  // A coach's label and email are allowed on these pages alone, and weekday names follow the locale like the dates.
  // i18n-4-2: who made a change is said by the server's code (actor); an event without it shows the server's words.
  assert.ok(leftArea(drawn['Change history'],'Weight').includes('anna'));
  assert.ok(leftArea(convertedPages4(pseudo)['Change history, coach'].replace(pseudo.t('logbook.history.actor.apiKey'),'via API key'),'Change history, coach').includes('via'));
  assert.equal(actorName({attribution:'via API key'},pseudo),'via API key');
  const british=leftArea(convertedPages4(createTranslator('xx',pseudoCatalog(),'en-GB'))['Change history, plan schedules'],'Change history, plan schedules');
  for(const word of ['Mon','Thu','Mar'])assert.ok(british.includes(word),word);
  for(const [name,html] of Object.entries({...convertedPages4(),'Run time 4':await runtimeTexts4()}))assert.ok(leftArea(html,name).length>0,name);
});
test('i18n-3-5 controls: literals put back, removed keys, zone names elsewhere, dates in British English and pages without their translator are found',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=convertedPages5(pseudo);
  const put=(page,key,literal)=>{const text=pseudo.th(key);assert.ok(drawn[page].includes(text),key);return leftArea(drawn[page].replace(text,literal),page);};
  assert.deepEqual(put('Recap','logbook.recap.title','Recap'),['Recap']);
  assert.deepEqual(put('Recap','logbook.recap.effects.own','Your effect'),['Your','effect']);
  assert.deepEqual(put('Recap picker','logbook.recap.picker.week','Choose week'),['Choose','week']);
  assert.deepEqual(put('Recap grid on Wellness','logbook.recap.grid.note','The Recap day grid'),['The','Recap','day','grid']);
  assert.deepEqual(put('Coach view','coach.banner.back','Back to my data'),['Back','to','my','data']);
  assert.deepEqual(put('Coach dialogs','coach.taxonomy.add','Add name'),['Add','name']);
  assert.deepEqual(put('Coach details','coach.detail.otherSupplies','Other supplies'),['Other','supplies']);
  assert.deepEqual(put('Coach details','coach.detail.feelTimeZone','Feel time zone'),['Feel','time','zone']);
  assert.deepEqual(put('Plan editor','plan.editor.recurrence','Recurrence'),['Recurrence']);
  assert.deepEqual(put('Next doses','plan.next.removed','Will be removed'),['Will','be','removed']);
  assert.deepEqual(put('Plan save notice','plan.notice.saveAnyway','Save anyway'),['Save','anyway']);
  assert.deepEqual(put('Comparison chart','plan.preview.estimate','Estimate'),['Estimate']);
  assert.deepEqual(put('Move dialog','plan.move.save','Save move'),['Save','move']);
  // A removed key shows English, in a whole sentence and at run time.
  const without=key=>{const {[key]:gone,...missing}=pseudoCatalog();assert.ok(gone,key);return createTranslator('xx',missing,LOCALE);};
  assert.ok(leftArea(convertedPages5(without('logbook.recap.feeling.goodDays'))['Recap'],'Recap').includes('Mood'));
  assert.ok(leftArea(convertedPages5(without('plan.notice.mixed'))['Plan save notice'],'Plan save notice').includes('skipped'));
  assert.ok(leftArea(await runtimeTexts5(without('plan.editor.chooseAmount')),'Run time 5').includes('amount'));
  // Zone names are allowed on their pages alone; with a British locale the dates and weekdays are English.
  assert.ok(leftArea(drawn['Recap'],'Weight').includes('Europe'));
  const british=leftArea(convertedPages5(createTranslator('xx',pseudoCatalog(),'en-GB'))['Recap'],'Recap');
  for(const word of ['Mar','Mon'])assert.ok(british.includes(word),word);
  for(const [name,html] of Object.entries({...convertedPages5(),'Run time 5':await runtimeTexts5()}))assert.ok(leftArea(html,name).length>0,name);
});
test('i18n-3-6 controls: literals put back, removed keys, the report\'s data elsewhere, dates in British English and pages without their translator are found',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=convertedPages6(pseudo);
  const put=(page,key,literal)=>{const text=pseudo.th(key);assert.ok(drawn[page].includes(text),key);return leftArea(drawn[page].replace(text,literal),page);};
  assert.deepEqual(put('Report','report.title','Report for your doctor or coach'),['Report','for','your','doctor','or','coach']);
  assert.deepEqual(put('Report','report.options.print','Print or save as PDF'),['Print','or','save','as','PDF']);
  assert.deepEqual(put('Report','report.timeline.title','Timeline'),['Timeline']);
  assert.deepEqual(put('Report','report.selfReported','Self-reported data'),['Self','reported','data']);
  assert.deepEqual(put('Report','report.status.skipped','Skipped'),['Skipped'],'a mark of the key, also a status in the doses table');
  assert.deepEqual(put('Report','report.body.lowestHighest','Lowest to highest'),['Lowest','to','highest']);
  assert.deepEqual(put('Report, heavy data','report.key.dense','Daily doses are not marked one by one.'),['Daily','doses','are','not','marked','one','by','one']);
  assert.deepEqual(put('Report, little data and refusals','report.error.period','Choose a period.'),['Choose','period']);
  assert.deepEqual(put('Report, states','report.doses.siteNotRecorded','Not recorded'),['Not','recorded']);
  assert.deepEqual(put('Report settings','report.title','Report for your doctor or coach'),['Report','for','your','doctor','or','coach']);
  // A removed key shows English: in a whole sentence, in a graph's spoken label, in a refusal and at run time.
  const without=key=>{const {[key]:gone,...missing}=pseudoCatalog();assert.ok(gone,key);return createTranslator('xx',missing,LOCALE);};
  assert.ok(leftArea(convertedPages6(without('report.medicines.since'))['Report'],'Report').includes('Since'));
  assert.ok(leftArea(convertedPages6(without('report.timeline.label'))['Report'],'Report').includes('Graph'),'an aria-label counts');
  assert.ok(leftArea(convertedPages6(without('report.error.dates'))['Report, little data and refusals'],'Report, little data and refusals').includes('From'));
  assert.ok(leftArea(await runtimeTexts6(without('report.labelRange')),'Run time 6').includes('Report'));
  // The report fixtures' own names are allowed on the report pages alone; with a British locale dates and weekdays are English.
  assert.ok(leftArea(drawn['Report, heavy data'],'Weight').includes('Levothyroxine'));
  const british=leftArea(convertedPages6(createTranslator('xx',pseudoCatalog(),'en-GB'))['Report'],'Report');
  for(const word of ['Nov','Saturday'])assert.ok(british.includes(word),word);
  for(const [name,html] of Object.entries({...convertedPages6(),'Run time 6':await runtimeTexts6()}))assert.ok(leftArea(html,name).length>0,name);
});
test('i18n-3-7 controls: literals put back, removed keys, weekdays in British English, pages without their translator and the English constants are found',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=convertedPages7(pseudo);
  const put=(page,key,literal)=>{const text=pseudo.th(key);assert.ok(drawn[page].includes(text),key);return leftArea(drawn[page].replace(text,literal),page);};
  assert.deepEqual(put('Plan page','plan.page.upcoming','Upcoming'),['Upcoming']);
  assert.deepEqual(put('Plan page','plan.details.title','Plan details and history'),['Plan','details','and','history']);
  assert.deepEqual(put('Plan page','plan.row.earlierRevision','Earlier revision'),['Earlier','revision']);
  assert.deepEqual(put('Plan page','plan.calendar.planZones','Times use each plan’s zone.'),['Times','use','each','plan','zone']);
  assert.deepEqual(put('Plan page, coach and empty','plan.page.end','End plan'),['End','plan']);
  assert.deepEqual(put('Plan page, coach and empty','overview.note.saved','Saved planned dose notes'),['Saved','planned','dose','notes']);
  assert.deepEqual(put('Phase texts','medicines.phaseTexts.save','Save texts'),['Save','texts']);
  assert.deepEqual(put('Phase texts','medicines.phaseTexts.default','Default text'),['Default','text'],'the coach\'s view');
  assert.deepEqual(put('Add your own medication','medicines.dialog.settings','Edit or delete your medicines in Settings.'),['Edit','or','delete','your','medicines','in','Settings']);
  assert.deepEqual(put('Amount question','common.amount.question','Which amount did you mean?'),['Which','amount','did','you','mean']);
  assert.deepEqual(put('Amount messages','common.amount.inches','Enter whole feet and inches from 0 to less than 12.'),['Enter','whole','feet','and','inches','from','to','less','than']);
  // A removed key shows English: in a whole sentence, an aria-label, a plural, a dialog and at run time.
  const without=key=>{const {[key]:gone,...missing}=pseudoCatalog();assert.ok(gone,key);return createTranslator('xx',missing,LOCALE);};
  assert.ok(leftArea(convertedPages7(without('plan.logged.none'))['Plan page, coach and empty'],'Plan page, coach and empty').includes('Nothing'));
  assert.ok(leftArea(convertedPages7(without('plan.row.editTime'))['Plan page'],'Plan page').includes('Edit'),'an aria-label counts');
  assert.ok(leftArea(convertedPages7(without('plan.row.every'))['Plan page'],'Plan page').includes('Every'));
  assert.ok(leftArea(convertedPages7(without('medicines.dialog.close'))['Add your own medication'],'Add your own medication').includes('Close'));
  assert.ok(leftArea(await runtimeTexts7(without('common.amount.using')),'Run time 7').includes('Using'));
  assert.ok(leftArea(await runtimeTexts7(without('medicines.dialog.loadSaved')),'Run time 7').includes('Load'));
  // With a British locale the plan details' weekdays and dates are English.
  const british=leftArea(convertedPages7(createTranslator('xx',pseudoCatalog(),'en-GB'))['Plan page'],'Plan page');
  for(const word of ['Monday','Thursday','Mar'])assert.ok(british.includes(word),word);
  for(const [name,html] of Object.entries({...convertedPages7(),'Run time 7':await runtimeTexts7()}))assert.ok(leftArea(html,name).length>0,name);
  // The exported question keeps the catalog's English, and readAmount keeps a range message in English for code that reads it.
  assert.equal(QUESTION,english.t('common.amount.question'));
  const weightInput={name:'weight',value:'1.000',defaultValue:'',getAttribute:()=>'decimal',closest:()=>null};
  assert.deepEqual(readAmount(weightInput),{kind:'range',message:english.t('common.amount.weight',{min:20,max:400,unit:'kg'})});
});
test('i18n-3-8 controls: literals put back, removed keys, data elsewhere, dates in British English, the parts still English, pages without their translator and the English constants are found',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=convertedPages8(pseudo);
  const put=(page,key,literal)=>{const text=pseudo.th(key);assert.ok(drawn[page].includes(text),key);return leftArea(drawn[page].replace(text,literal),page);};
  assert.deepEqual(put('Reminders','settings.reminders.title','Reminders and notifications'),['Reminders','and','notifications']);
  assert.deepEqual(put('Reminders','settings.reminders.kind.other','Another browser'),['Another','browser']);
  assert.deepEqual(put('Garmin','settings.garmin.intro','Connect your Garmin account once.'),['Connect','your','account','once']);
  assert.deepEqual(put('Intervals.icu','settings.intervals.lastChecked','Last checked'),['Last','checked']);
  assert.deepEqual(put('Measurements and sources','settings.measurements.title','Measurements and sources'),['Measurements','and','sources']);
  assert.deepEqual(put('Keys and AI connections','settings.keys.leaves','What leaves Peakfade'),['What','leaves']);
  assert.deepEqual(put('Keys and AI connections','settings.keys.right.write','Write'),['Write']);
  assert.deepEqual(put('Coaching','settings.coaching.allowApi','Allow API/AI access'),['Allow','API','AI','access']);
  assert.deepEqual(put('Invitations','coach.invitations.decline','Decline'),['Decline']);
  assert.deepEqual(put('Coach mode bar','coach.mode.choose','Choose data'),['Choose','data']);
  assert.deepEqual(put('Demo account and Support','settings.demo.text','Device connections are unavailable in the demo account.'),['Device','connections','are','unavailable','in','the','demo','account']);
  assert.deepEqual(put('Demo account and Support','settings.support.title','Support'),['Support']);
  // A removed key shows English: a sentence with its bold part, a plural, an aria-label, Garmin's own module and at run time.
  const without=key=>{const {[key]:gone,...missing}=pseudoCatalog();assert.ok(gone,key);return createTranslator('xx',missing,LOCALE);};
  assert.ok(leftArea(convertedPages8(without('settings.reminders.device.notSetUp'))['Reminders'],'Reminders').includes('Push'));
  assert.ok(leftArea(convertedPages8(without('settings.keys.notCarried'))['Keys and AI connections'],'Keys and AI connections').includes('carried'));
  assert.ok(leftArea(convertedPages8(without('coach.mode.dataMode'))['Coach mode bar'],'Coach mode bar').includes('Data'),'an aria-label counts');
  assert.ok(leftArea(convertedPages8(without('settings.garmin.cycle.shown'))['Garmin'],'Garmin').includes('recorded'));
  assert.ok(leftArea(await runtimeTexts8(without('settings.reminders.unconfirmed')),'Run time 8').includes('confirmed'));
  assert.ok(leftArea(await runtimeTexts8(without('settings.keys.copied')),'Run time 8').includes('copied'));
  // The address and the partner's name are allowed on the Settings pages alone; with a British locale dates are English.
  assert.ok(leftArea(drawn['Keys and AI connections'],'Weight').includes('mcp'));
  assert.ok(leftArea(drawn['Intervals.icu'],'Weight').includes('Intervals'));
  for(const page of ['Garmin','Keys and AI connections','Coaching'])assert.ok(leftArea(convertedPages8(createTranslator('xx',pseudoCatalog(),'en-GB'))[page],page).includes('Mar'),page);
  // What stays English is on the page before its cut-out: the reminder preview's email words. i18n-4-1: the connect
  // consent is the catalog's, with its English unchanged. i18n-4-2: the Coaching code finds its confirmation by its Confirm
  // button's action code, so the confirmation's label is the catalog's, in unchanged English.
  assert.match(renderGarminSettings({garmin_enabled:true,settings:{timezone:'UTC'},garmin:{state:'none'},i18n:english},{now:NOW}),/I consent to Peakfade receiving and storing my health data from Garmin/);
  assert.match(renderReminders(reminderData(pseudo,{prefs:{enabled:1,channel:'both'}}),{now:FIXTURE_NOW}),/<span class="mail-link">Open Peakfade<\/span>/);
  assert.ok(renderCoachSettings({loaded:true,invites:[],links:[],following:[],invitations:[],confirm:{text:'Ψ'}},undefined,{i18n:pseudo}).includes(`aria-label="${pseudo.th('settings.coaching.confirmLabel')}"`));
  assert.match(renderCoachSettings({loaded:true,invites:[],links:[],following:[],invitations:[],confirm:{text:'Ψ'}}),/aria-label="Confirm relationship action"/);
  assert.match(read('../public/lib/coach-ui.js'),/root\.querySelector\('\[data-coach-action="confirm"\]'\)\?\.closest\('\[role="region"\]'\)\?\.remove\(\)/);
  assert.doesNotMatch(read('../public/lib/coach-ui.js'),/Confirm relationship action/);
  for(const [name,html] of Object.entries({...convertedPages8(),'Run time 8':await runtimeTexts8()}))assert.ok(leftArea(html,name).length>0,name);
  // The exported constants keep the catalog's English, and the device families equal reminders.js's English names.
  assert.deepEqual([REMINDER_UNCONFIRMED,SOURCE_RULE_TEXT,MAIN_SOURCE_TEXT,PEOPLE_LABEL,PEOPLE_HELP,PLANNING_HELP],
    ['settings.reminders.unconfirmed','settings.measurements.rule','settings.measurements.mainRule','settings.keys.people','settings.keys.peopleHelp','settings.coaching.planningHelp'].map(key=>english.t(key)));
  for(const [kind,label] of Object.entries(PUSH_DEVICE_LABELS))assert.equal(english.t(`settings.reminders.kind.${kind}`),label,kind);
  assert.equal(english.t('settings.reminders.none',{days:PREVIEW_DAYS}),'No dose is planned in the next 60 days.');
});
test('i18n-3-9 controls: literals put back, removed keys, dates in British English, the parts still English, pages without their translator and the English copies are found',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=convertedPages9(pseudo);
  const put=(page,key,literal)=>{const text=pseudo.th(key);assert.ok(drawn[page].includes(text),key);return leftArea(drawn[page].replace(text,literal),page);};
  assert.deepEqual(put('Support page','settings.support.about','What is it about?'),['What','is','it','about']);
  assert.deepEqual(put('Support page','settings.support.topic.bug','Bug report'),['Bug','report']);
  assert.deepEqual(put('Facts and sources','sources.values.title','Medicine values'),['Medicine','values']);
  assert.deepEqual(put('Facts and sources','sources.weight.bmi.title','BMI'),['BMI']);
  assert.deepEqual(put('First-run setup','shell.setup.skip','Skip for now'),['Skip','for','now']);
  assert.deepEqual(put('Page titles','shell.title.setup','Set up'),['Set','up']);
  assert.deepEqual(put('AI connection approval page','settings.approval.notRequested','Not requested.'),['Not','requested']);
  assert.deepEqual(put('AI connection approval page','settings.keys.leaves','What leaves Peakfade'),['What','leaves']);
  assert.deepEqual(put('Keys, unverified connections','settings.keys.unverified','Unverified'),['Unverified']);
  assert.deepEqual(put('Load and offline states','shell.session.loadTitle','Could not load data'),['Could','not','load','data']);
  // A removed key shows English: a sentence with its link, one with a value, a label with its unit, the approval page and at run time.
  const without=key=>{const {[key]:gone,...missing}=pseudoCatalog();assert.ok(gone,key);return createTranslator('xx',missing,LOCALE);};
  assert.ok(leftArea(convertedPages9(without('settings.support.preferEmail'))['Support page'],'Support page').includes('Prefer'));
  assert.ok(leftArea(convertedPages9(without('sources.wellness.together'))['Facts and sources'],'Facts and sources').includes('Logbook'));
  assert.ok(leftArea(convertedPages9(without('shell.setup.heightIn'))['First-run setup'],'First-run setup').includes('Height'));
  assert.ok(leftArea(convertedPages9(without('settings.approval.returnTo'))['AI connection approval page'],'AI connection approval page').includes('Return'));
  assert.ok(leftArea(await runtimeTexts9(without('settings.support.problem.short')),'Run time 9').includes('Write'));
  assert.ok(leftArea(await runtimeTexts9(without('shell.session.connectToCheck')),'Run time 9').includes('Connect'));
  assert.ok(leftArea(await runtimeTexts9(without('wellness.error.weightHistory')),'Run time 9').includes('Weight'),'daily-metrics.js with a translator');
  // With a British locale the checked dates are English; the citations' names are allowed on their pages alone.
  assert.ok(leftArea(convertedPages9(createTranslator('xx',pseudoCatalog(),'en-GB'))['Facts and sources'],'Facts and sources').includes('Nov'));
  assert.ok(leftArea(drawn['Facts and sources'],'Weight').includes('DailyMed'));
  // What stays English is on the page before its cut-out: DELETED_DATA (as decided). i18n-4-1: the Garmin data-sharing
  // consent of the approval page is the catalog's, with its English unchanged. i18n-4-2: the approval page's error page
  // says its message by the server's code; a message without a known code is shown as the server sends it.
  assert.ok(renderSources({...oralFixture(),i18n:pseudo}).includes(`<p>${DELETED_DATA}</p>`));
  assert.ok(renderConsent({client_label:'Κλωντ',client_host:'κ',redirect_host:'κ',scopes:['peakfade:read'],garmin:true,i18n:english}).includes(GARMIN_LEAVES));
  assert.match(renderConsent({error:'The request is invalid, expired or unavailable. No access was granted.',i18n:pseudo}),/<p role="alert">The request is invalid/);
  assert.ok(renderConsent({error:'The request is invalid, expired or unavailable. No access was granted.',error_code:'oauth_request_unavailable',i18n:pseudo}).includes(`<p role="alert">${pseudo.th('settings.approval.error.unavailable')}</p>`));
  for(const [name,html] of Object.entries({...convertedPages9(),'Run time 9':await runtimeTexts9()}))assert.ok(leftArea(html,name).length>0,name);
  // The English that support.js, sources.js, oauth-consent.js and session.js keep for the server, the emails and other code equals the catalog's.
  for(const [code,label] of Object.entries(SUPPORT_TOPICS))assert.equal(english.t(`settings.support.topic.${code}`),label,code);
  for(const [code,text] of Object.entries(SUPPORT_PROBLEMS))assert.equal(english.t(`settings.support.problem.${code}`),text,code);
  assert.deepEqual([SUPPORT_FAILED,SUPPORT_WAIT,SUPPORT_NOTE],['settings.support.failed','settings.support.wait','settings.support.note'].map(key=>english.t(key)));
  for(const d of DETAILS9)assert.equal(detailsText(d,english),appDetailsText(d));
  for(const [key,fact] of Object.entries(WEIGHT_FACTS)){const [title,text,on]=WEIGHT_FACT_KEYS[key];assert.deepEqual([english.t(title),english.t(text),checkedText(on)],[fact.title,fact.text,fact.checked??CHECKED],key);}
  assert.equal(checkedText(),CHECKED);
  assert.deepEqual([DATA_LEAVES,WHOSE_DATA_LEAVES,UNVERIFIED_TAG],[english.t('settings.keys.dataLeaves'),english.t('settings.keys.whoseDataLeaves'),` <span class="pill">${english.th('settings.keys.unverified')}</span>`]);
  assert.deepEqual([SIGNED_OUT,COLD_OFFLINE],[english.t('shell.session.signedOut'),english.t('shell.session.coldOffline')]);
  assert.equal(pageTitle('Ψ','setup'),pageTitle('Ψ','setup',english));assert.equal(consentDocument({}),consentDocument({i18n:english}));
  assert.equal(renderSupport('α@δ'),renderSupport('α@δ',undefined,{i18n:english}));
});
test('i18n-4-1 controls: literals put back, removed keys, dates in British English, app.js\'s source, pages without their translator and the English copies are found',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=convertedPages41(pseudo);
  const put=(page,key,literal,pages=drawn)=>{const text=pseudo.th(key);assert.ok(pages[page].includes(text),key);return leftArea(pages[page].replace(text,literal),page);};
  assert.deepEqual(put('Consent screen','shell.consent.startTitle','Before you start'),['Before','you','start']);
  assert.deepEqual(put('Sign-in page','shell.login.sendCode','Send code'),['Send','code']);
  assert.deepEqual(put('Sign-in recovery','shell.login.recovery.changed','Your email was changed'),['Your','email','was','changed']);
  assert.deepEqual(put('Account sign-in and backup email','settings.account.backupTitle','Backup email'),['Backup','email']);
  assert.deepEqual(put('Undo page','settings.account.undo.title','Undo email change'),['Undo','email','change']);
  assert.deepEqual(put('app.js words','shell.consent.loading','Loading consent...'),['Loading','consent']);
  const settings=convertedPages8(pseudo),approval=convertedPages9(pseudo);
  assert.deepEqual(put('Keys and AI connections','settings.garmin.shareLegend','Garmin data',settings),['data']);
  assert.deepEqual(put('Keys and AI connections','settings.garmin.confirmShareLabel','Confirm sharing Garmin data',settings),['Confirm','sharing','data']);
  assert.deepEqual(put('AI connection approval page','settings.garmin.shareWhat','Needs Read.',approval),['Needs','Read']);
  // A removed key shows English: a consent sentence with its link, the sign-in page's tagged email, the account panel,
  // the undo page, the Intervals.icu connect consent and at run time (login.js, Settings > Account, the session).
  const without=key=>{const {[key]:gone,...missing}=pseudoCatalog();assert.ok(gone,key);return createTranslator('xx',missing,LOCALE);};
  assert.ok(leftArea(convertedPages41(without('shell.consent.agreed'))['Consent screen'],'Consent screen').includes('agreed'));
  assert.ok(leftArea(convertedPages41(without('shell.login.codeSent'))['Sign-in page'],'Sign-in page').includes('digit'));
  assert.ok(leftArea(convertedPages41(without('settings.account.emailHelp'))['Account sign-in and backup email'],'Account sign-in and backup email').includes('Confirm'));
  assert.ok(leftArea(convertedPages41(without('settings.account.undo.noscript'))['Undo page'],'Undo page').includes('JavaScript'));
  assert.ok(leftArea(convertedPages8(without('settings.intervals.consent'))['Intervals.icu'],'Intervals.icu').includes('consent'));
  assert.ok(leftArea(convertedPages8(without('settings.garmin.consent'))['Garmin'],'Garmin').includes('consent'));
  assert.ok(leftArea(await runtimeTexts41(without('shell.login.error.offline')),'Run time 4-1').includes('offline'));
  assert.ok(leftArea(await runtimeTexts41(without('settings.account.readBack')),'Run time 4-1').includes('Reload'));
  assert.ok(leftArea(await runtimeTexts41(without('shell.consent.required')),'Run time 4-1').includes('consent'));
  // The date of the agreed line follows the translator's locale: British English with en-GB.
  assert.ok(leftArea(consentLine(CONSENT_RECORD41,createTranslator('xx',pseudoCatalog(),'en-GB'))).includes('November'));
  // app.js says its words through the catalog: no question, notice or page title of its own is left in its source.
  const app=read('../public/app.js'),login=read('../public/login.js'),undo=read('../public/account-undo.js');
  for(const literal of ['Loading consent...','>Reload<','>Support<','Peakfade is taking longer','This relationship changed','the covered shared view',"'Planning coach'","'Watch only'","'My data'",
    "pageTitle('Invitations')","pageTitle('Support')",'This browser cannot print','All entries deleted.','Leave this unsaved dose','Dose saved.',"'On':'Off'",'Remove this coach note','End this plan for',
    'Recap period changed.',"'Show fewer'",'Delete the future plan','Delete this dose?','Dose deleted.','Reset this model','Medication updated.',"'Saving…'",'No changes to save.','Plan saved.',
    'Effect saved.','Settings saved.','Change units and clear','Choose today or a past day.',"'Coach mode · '"])assert.ok(!app.includes(literal),literal);
  assert.doesNotMatch(app,/(?:confirm|message)\(\s*['"`][A-Z]/,'no question or notice is written out');
  // account-undo.js's thrown "The request could not be confirmed." is never shown: its catch shows undoUnconfirmed().
  const NEVER_SHOWN="'The request could not be confirmed. Reopen the link to check before trying again.'";
  // i18n-4-3: in the page's language (the translator it loaded, English without one).
  assert.ok(undo.includes(NEVER_SHOWN)&&undo.includes("} catch {root.querySelector('[data-undo-error]').textContent=undoUnconfirmed(i18n);}"));
  for(const source of [login,undo.replace(NEVER_SHOWN,"''")])assert.doesNotMatch(source,/['"`][A-Z][a-z]+ [a-z]+[^'"`]*\.['"`]/,'login.js and account-undo.js say their sentences through login-ui.js and account-email-ui.js');
  // The time fields, the session and the shared view get their translator from app.js (i18n-4-3: the viewer's, viewerSay).
  for(const call of ['say:words.t','i18n:viewerSay, onState','hasDraft:()=>dirty||!!editor||!!supportDraft?.message||!!data?.coaching?.draft,i18n:viewerSay,'])assert.ok(app.includes(call),call);
  // Without a translator every new page is English, and the English copies equal the catalog (also the 59a test).
  for(const [name,html] of Object.entries({...convertedPages41(),'Run time 4-1':await runtimeTexts41()}))assert.ok(leftArea(html,name).length>0,name);
  assert.deepEqual([CONSENT_TEXT.terms,CONSENT_TEXT.health],[english.t('shell.consent.terms'),english.t('shell.consent.health')]);
  assert.deepEqual([GARMIN_CREATE,GARMIN_LEAVES],[garminCreate(english),garminLeaves(english)]);
  assert.equal(loginDocument('κ'),loginDocument('κ',english));assert.equal(undoDocument(),undoDocument(english));assert.equal(renderTermsConsent(),renderTermsConsent({i18n:english}));
  // Consent and legal wording is unchanged, in literal English.
  assert.equal(english.t('shell.consent.terms'),"I'm 18 or older and accept the terms of use.");
  assert.equal(english.t('shell.consent.health'),'I consent to Peakfade storing and processing the health data I enter, such as doses, weight, side effects and check-ins, as described in the privacy policy. I can withdraw at any time by deleting my data or my account.');
  assert.match(renderGarminSettings({garmin_enabled:true,settings:{timezone:'UTC'},garmin:{state:'none'}},{now:NOW}),/<span>I consent to Peakfade receiving and storing my health data from Garmin: resting heart rate, overnight HRV, sleep duration and weight from my Garmin scale and, if I allow cycle sharing in Garmin Connect, my menstrual cycle and pregnancy data, as described in the <a href="https:\/\/peakfade\.com\/privacy#garmin" target="_blank" rel="noreferrer">privacy policy<\/a>\. I can disconnect at any time\.<\/span>/);
  assert.match(renderIntervalsSettings({intervals_enabled:true,settings:{timezone:'UTC'},intervals:{state:'none'}},{now:NOW}),/<span>I consent to Peakfade reading and storing my health data from Intervals\.icu: weight, resting heart rate, HRV and sleep time from my wellness records, as described in the <a href="[^"]+" target="_blank" rel="noreferrer">privacy policy<\/a>\. I can disconnect at any time\.<\/span>/);
  assert.match(GARMIN_LEAVES,/^<p>Garmin data, including cycle and pregnancy data, is included only for keys and AI connections where you turned on Share Garmin data\. Values from Garmin are marked Garmin\.<\/p>$/);
  assert.match(GARMIN_CREATE,/Share my Garmin data with this key<\/label><\/fieldset><p class="fine">Off unless you tick it, and it needs Read\. Anything that uses this key, including an AI tool, then receives your resting heart rate, overnight HRV, sleep and scale weight from Garmin, wellness signals based on them, and your cycle and pregnancy data from Garmin, each marked Garmin\. Peakfade&#39;s terms forbid using Garmin data, or chats based on it, to train or evaluate AI models or build knowledge bases\.<\/p>$/);
  assert.ok(renderLogin().includes('<button class="primary full">Send code</button>')&&renderAccountEmail({auth_mode:'own',account_email_state:{email:'a@b.test'}}).includes('Signed in as a@b.test on this device.'));
});
test('87b and 90b: "Whose data" and the one-time key summary join every list with the language\'s "and", and a name holding ", " stays one name',()=>{
  // i18n-4-2: coaching clients' names (data); the person's own data is said by its context (self), so it is not one of them.
  const people=names=>names.map((label,i)=>({context:'coach:'+(i+1),label}));
  const row=names=>renderKeySettings(keyUIState({grants:[{id:'k',kind:'api_key',name:'K',can_read:1,can_write:0,can_delete:0,people:people(names),used:0,limited:0,last_used_at:null,version:1}]}),{timezone:'UTC',time_format:'24'},{now:NOW}).match(/Whose data: ([^<]*)<\/p>/)[1];
  const once=names=>renderKeySettings({...keyUIState({}),mode:'once',once:'k',onceDetails:{name:'K',can_read:true,can_write:false,can_delete:false,people:people(names),expiry_date:null,expires_at:null}},{timezone:'UTC',time_format:'24'},{now:NOW}).match(/<dt>Whose data<\/dt><dd>([^<]*)<\/dd>/)[1];
  for(const draw of [row,once]){
    // i18n-4-2 (90b): every list is joined as "Not carried over" joins it; one name stays as it is.
    assert.equal(draw(['Ann']),'Ann');assert.equal(draw(['Ann','Ben']),'Ann and Ben');assert.equal(draw(['Ann','Ben','Cara']),'Ann, Ben and Cara');
    // A name holding ", ": one name alone stays as it is; in a list, the language's "and" joins the last name.
    assert.equal(draw(['Smith, Ann']),'Smith, Ann');assert.equal(draw(['Ben','Smith, Ann']),'Ben and Smith, Ann');assert.equal(draw(['Smith, Ann','Ben','Cara']),'Smith, Ann, Ben and Cara');
    assert.equal(draw(['O\'Neil & Co','Smith, Ann']),'O&#39;Neil &amp; Co and Smith, Ann');
  }
  assert.equal(row([]),'No selected people available');
});
test('i18n-4-2 controls: literals put back, removed keys, codes the app does not know, pages without their translator and the approved sentences are found',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=convertedPages42(pseudo);
  const put=(page,key,literal,values={})=>{const text=pseudo.t(key,values);assert.ok(drawn[page].includes(e42(text)),key);return leftArea(drawn[page].replace(e42(text),literal),page);};
  assert.deepEqual(put('Server refusals','errors.server.methodNotAllowed','Method not allowed.'),['Method','not','allowed']);
  assert.deepEqual(put('Server refusals','errors.plan.dose','Enter a positive dose.'),['Enter','positive','dose']);
  assert.deepEqual(put('Sign-in refusals','errors.server.codeInvalid','That code is invalid or expired.'),['That','code','is','invalid','or','expired']);
  assert.deepEqual(put('Keys, access history and limit line','settings.keys.event.rightsChanged','rights changed'),['rights','changed']);
  assert.deepEqual(put('Keys, access history and limit line','settings.keys.deviceAppName','an app on this device'),['an','app','on','this','device']);
  assert.deepEqual(put('Change history actors','logbook.history.actor.deletedAccount','Deleted account'),['Deleted','account']);
  assert.deepEqual(put('Approval page, errors and Your data','settings.keys.yourData','Your data'),['Your','data']);
  // A removed key shows English: a server refusal, a shared check, the height in feet and inches, the Support page's demo
  // refusal, Settings > Account's message, the consent screen's refusal and an actor.
  const without=key=>{const {[key]:gone,...missing}=pseudoCatalog();assert.ok(gone,key);return createTranslator('xx',missing,LOCALE);};
  assert.ok(leftArea(convertedPages42(without('errors.server.routeInUse'))['Server refusals'],'Server refusals').includes('Route'));
  for(const [key,word] of [['errors.plan.dose','positive'],['common.amount.heightFeet','height'],['errors.server.demoSupport','demo'],['settings.account.message.requested','address'],['errors.server.consentUnticked','Tick'],['errors.check.time12','AM']])
    assert.ok(leftArea(await runtimeTexts42(without(key)),'Run time 4-2').includes(word),key);
  assert.ok(leftArea(convertedPages42(without('logbook.history.actor.owner'))['Change history actors'],'Change history actors').includes('owner'));
  // A code the app does not know, or none, shows the server's English; a known code shows the catalog's text, whatever words came with it.
  assert.equal(errorText({code:'unknown_code',message:'Some refusal.'},pseudo),'Some refusal.');assert.equal(errorText({message:'Some refusal.'},pseudo),'Some refusal.');
  assert.equal(errorText({code:'toString',message:'x'},pseudo),'x');assert.equal(errorText({code:'not_found',message:'Ψ'},pseudo),pseudo.t('errors.server.notFound'));
  assert.equal(errorText({code:'demo_restricted',message:'The demo account cannot send support email.'},pseudo),'The demo account cannot send support email.','its words depend on the screen');
  // i18n-4-2b (95c): the shared view's refusal has its period now and is said by its code; a demo refusal by its demo_code.
  assert.equal(errorText({code:'COACH_CONTEXT_UNAVAILABLE',message:'Access is no longer available.'},pseudo),pseudo.t('coach.context.noAccess'));
  // Sign-in and Settings > Account say the same codes as the app (session.js); without a translator, the server's English.
  for(const code of LOGIN_CODES42){assert.equal(loginRefusal({code,error:'Ψ'},pseudo),errorText({code,message:'Ψ'},pseudo),code);assert.equal(loginRefusal({code,error:'Ψ'}),'Ψ',code);}
  assert.equal(loginRefusal({}),'Sign-in could not be completed. Please try again.');
  for(const code of ACCOUNT_CODES42)assert.ok(Object.hasOwn(ERROR_KEYS,code),code);
  assert.deepEqual(ACTORS42.map(actor=>actor.code).sort(),['ai_connection','api_key','coach','coach_ref','deleted_account','deleted_coach','name','owner','planning_coach','via','you']);
  // Without a translator every new page is English.
  for(const [name,html] of Object.entries({...convertedPages42(),'Run time 4-2':await runtimeTexts42()}))assert.ok(leftArea(html,name).length>0,name);
  // 87b: the height message and the profile checks in the fields' sentences; 91a: the three wordings.
  assert.equal(english.t('common.amount.height',HEIGHT_LIMITS.cm),'Enter a height from 100 to 250 cm.');
  assert.equal(english.t('common.amount.heightFeet',HEIGHT_LIMITS.feet),'Enter a height from 3 ft 4 in to 8 ft 2 in.');
  assert.equal(english.t('common.amount.goalWeight',HEIGHT_LIMITS.goal),'Enter a goal weight from 20 to 400 kg.');
  assert.equal(english.t('common.amount.inches'),'Enter inches from 0 to less than 12.');
  assert.equal(english.t('shell.consent.loading'),'Loading consent…');
  assert.equal(english.t('shell.consent.required'),'Please agree to the terms and health data consent.');
  assert.equal(SIGNED_OUT,'Signed out. Sign in again.');
  // The shared checks' modules reach no catalog: the Worker bundles them and the website copies four of them.
  for(const name of ['time.js','planner.js','jab-flow.js','decimal.js','logs.js'])assert.doesNotMatch(read('../public/lib/'+name),/from '\.\/i18n\//,name);
});
const e42=text=>String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
test('i18n-4-2b controls: literals put back, removed keys, unknown demo codes, the page without its translator and the approved sentences are found',async()=>{
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE),drawn=await runtimeTexts42b(pseudo),page='Run time 4-2b';
  const put=(key,literal,values={})=>{const text=pseudo.t(key,values);assert.ok(drawn.includes(e42(text)),key);return leftArea(drawn.replace(e42(text),literal),page);};
  assert.deepEqual(put('errors.server.manualWeightOnly','Only manual weight entry is available.'),['Only','manual','weight','entry','is','available']);
  assert.deepEqual(put('settings.keys.coachingClient','Coaching client'),['Coaching','client']);
  assert.deepEqual(put('errors.server.demoDelete','The demo account cannot be deleted.'),['The','demo','account','cannot','be','deleted']);
  assert.deepEqual(put('errors.server.metricInvalidMetricValue','Enter a valid value.'),['Enter','valid','value']);
  assert.deepEqual(put('errors.server.typeDelete','Type DELETE to confirm.',{word:'DELETE'}),['Type','to','confirm']);
  // A removed key shows English: one per screen group of the part.
  const without=key=>{const {[key]:gone,...missing}=pseudoCatalog();assert.ok(gone,key);return createTranslator('xx',missing,LOCALE);};
  for(const [key,word] of [['errors.check.timezone','zone'],['errors.server.checkInNotFound','Check'],['errors.server.builtinEffect','Built'],['errors.server.doseAlreadyLinked','linked'],
    ['errors.server.keyPermissions','permission'],['errors.server.keyOwnerSession','Switch'],['errors.server.coachNameLength','characters'],['errors.server.emailDeliveryUnavailable','delivery'],
    ['errors.server.reminderLead','planned'],['errors.server.demoPushOnly','push'],['errors.server.intervalsChanged','Reload'],['errors.server.pkRange','bioavailability'],['errors.server.routeInUse','Route'],
    ['errors.server.occurrenceLinked','occurrence'],['errors.server.emailNotApproved','approved'],['coach.context.noAccess','Access'],['errors.metric.manualExists','Manual']])
    assert.ok(leftArea(await runtimeTexts42b(without(key)),page).includes(word),key);
  // A demo refusal without a demo_code the app knows, or a demo_code without the demo code, shows the server's English.
  assert.equal(errorText({code:'demo_restricted',demo_code:'άγνωστο',message:'Some refusal.'},pseudo),'Some refusal.');
  assert.equal(errorText({code:'demo_restricted',demo_code:'toString',message:'Some refusal.'},pseudo),'Some refusal.');
  assert.equal(errorText({code:'other',demo_code:'demo_delete',message:'Some refusal.'},pseudo),'Some refusal.');
  // A screen's own key still wins (Support, Settings > Account), and every demo_code is said by its own key.
  assert.equal(errorText(demoRefusal('demo_coaching'),pseudo,{demo_restricted:'errors.server.demoSupport'}),pseudo.t('errors.server.demoSupport'));
  for(const [demo,key] of Object.entries(DEMO_KEYS)){assert.equal(errorText(demoRefusal(demo),pseudo),pseudo.t(key),demo);assert.equal(errorText(demoRefusal(demo)),english.t(key),demo);}
  // Without a translator the page is English.
  assert.ok(leftArea(await runtimeTexts42b(),page).length>0);
  // 95b, 95c and 95d: the approved sentences, in the catalog and in the shared check's English copy.
  // 105: the four keys are one; each code says it.
  assert.equal(english.t('errors.check.timezone'),'Choose a valid time zone.');
  for(const key of ['errors.plan.timezone','errors.server.ianaTimezone','errors.server.ianaTimeZone','errors.server.invalidTimezone'])assert.ok(!Object.hasOwn(EN,key),key);
  for(const code of ['plan_timezone','iana_time_zone','iana_timezone','invalid_timezone'])assert.equal(errorText({code,message:'Ψ'}),'Choose a valid time zone.',code);
  assert.equal(PLAN_TEXT['errors.check.timezone'],'Choose a valid time zone.');assert.equal(english.t('errors.server.invalidTimeSettings'),'Invalid timezone or time format.','kept and listed');
  assert.equal(english.t('coach.context.noAccess'),'Access is no longer available.');assert.equal(english.t('coach.state.unavailableTitle'),'Access is no longer available','a heading keeps its form');
  // Round 5 part 2a (128f): a replacement whose midnight the clocks skip starts at the first existing minute, so its
  // refusal and both keys are gone.
  for(const key of ['errors.check.midnight','errors.server.replacementMidnight'])assert.ok(!Object.hasOwn(EN,key),key);
  // 95a (Daniel, 5 Dec): setup's weight refusal says the weight field's own sentence in kg, with its code (setup_weight).
  assert.equal(english.t('errors.server.setupWeight'),'Enter a weight from 20 to 400 kg.');
  assert.equal(english.t('errors.server.setupWeight'),english.t('common.amount.weight',{min:20,max:400,unit:'kg'}),'the field\'s sentence');
  assert.equal(errorText({code:'setup_weight',message:'Ψ'}),'Enter a weight from 20 to 400 kg.');
  assert.equal(errorText({code:'setup_weight',message:'Ψ'},pseudo),pseudo.t('errors.server.setupWeight'));
  // The same values are accepted and refused as before: 20 and 400 pass, just outside them and a non-number do not.
  const setupDb={prepare:()=>({bind:(...args)=>({args})}),batch:async statements=>statements.map(()=>({results:[],meta:{changes:1}}))};
  const setup=async kg=>{try{await completeSetup(setupDb,'u',{skip:false,time_format:'24',weight_unit:'kg',timezone:'UTC',current_weight_kg:kg},Date.parse('2030-03-14T12:00:00Z'));return 'accepted';}catch(error){return `${error.status} ${error.code} ${error.message}`;}};
  for(const kg of [20,20.0001,80,399.9999,400,null])assert.equal(await setup(kg),'accepted',String(kg));
  for(const kg of [19.9999,400.0001,0,-1,Infinity,'80'])assert.equal(await setup(kg),'400 setup_weight Enter a weight from 20 to 400 kg.',String(kg));
});
// i18n-4-3: the pseudo-language reaches the screens through the language choice itself (labels.js viewerTranslator and
// language.js deviceLanguage, with xx registered beside English), not by handing a translator over: after sign-in by the
// saved preference, before it by this device's remembered choice or the browser's languages.
test('i18n-4-3: the pseudo-language chosen by the saved preference, this device or the browser leaves no English on the converted screens, before and after sign-in',async()=>{
  const catalogs={...CATALOGS,xx:{catalog:pseudoCatalog(),locale:LOCALE}},store=value=>({getItem:()=>value,setItem(){},removeItem(){}});
  const chosen={
    'saved preference (after sign-in)':viewerTranslator({saved:'xx',storage:store('en'),browser:['en']},catalogs),
    'this device (a new account, or before sign-in)':viewerTranslator({saved:null,storage:store('xx'),browser:['en']},catalogs),
    'the browser':viewerTranslator({storage:store(null),browser:['xx-YY','en']},catalogs),
    'sign-in and undo pages (login.js, account-undo.js)':translatorFor(deviceLanguage({storage:store('xx'),navigator:{languages:['en']}},Object.keys(catalogs)),catalogs),
  };
  const pseudo=createTranslator('xx',pseudoCatalog(),LOCALE);
  for(const [name,i18n] of Object.entries(chosen)){
    assert.equal(i18n.lang,'xx',name);assert.equal(i18n.locale,LOCALE,name);
    for(const [key,entry] of Object.entries(EN))assert.equal(typeof entry==='string'?i18n.t(key):i18n.tn(key,2),typeof entry==='string'?pseudo.t(key):pseudo.tn(key,2),`${name}: ${key}`);
  }
  // English stays for an English saved preference (an existing account), whatever this device or the browser says.
  assert.equal(viewerTranslator({saved:'en',storage:store('xx'),browser:['xx']},catalogs),english);
  const i18n=chosen['saved preference (after sign-in)'],signIn=chosen['sign-in and undo pages (login.js, account-undo.js)'];
  for(const [name,html] of Object.entries(pages(i18n)))assert.deepEqual(left(html,name),[],name);
  const screens={...convertedPages(i18n),...convertedPages2(i18n),...convertedPages3(i18n),...convertedPages4(i18n),...convertedPages5(i18n),...convertedPages6(i18n),...convertedPages7(i18n),...convertedPages8(i18n),...convertedPages9(i18n),...convertedPages41(signIn),...convertedPages42(i18n),
    'Run time':await runtimeTexts(i18n),'Run time 3':await runtimeTexts3(i18n),'Run time 4':await runtimeTexts4(i18n),'Run time 5':await runtimeTexts5(i18n),'Run time 6':await runtimeTexts6(i18n),'Run time 7':await runtimeTexts7(i18n),
    'Run time 8':await runtimeTexts8(i18n),'Run time 9':await runtimeTexts9(i18n),'Run time 4-1':await runtimeTexts41(signIn),'Run time 4-2':await runtimeTexts42(i18n),'Run time 4-2b':await runtimeTexts42b(i18n)};
  for(const [name,html] of Object.entries(screens)){assert.deepEqual(leftArea(html,name),[],name);assert.ok(html.includes('ō'),name);}
  // The session client speaks the language the app passes it (app.js viewerSay, which follows the choice made later).
  let current=english;const say=Object.freeze({t:(...args)=>current.t(...args)});
  const client=createApiClient({fetch:async()=>{throw new TypeError('offline');},i18n:say});current=i18n;
  await assert.rejects(client.api('bootstrap'),{message:pseudo.t('shell.session.offline')});
  // The AI connection approval page has no script: the Worker draws it in the saved language, else the browser's, where it
  // holds that language's page texts (oauth-consent.js APPROVAL_LANGUAGES, language.js pageTranslator). English for now.
  const approval=i18n=>{const base={client_label:'Ψ',client_host:'ψ.δοκιμή',redirect_host:'ψ.δοκιμή',request_id:'r',csrf:'c',timezone:'UTC',email:'α@β.δοκιμή',now:NOW,...(i18n?{i18n}:{})};
    return [consentDocument({...base,scopes:['peakfade:read','peakfade:write','peakfade:delete'],people:[{context:'self',label:'Your data'},{context:'coach:1',label:'Πελάτης'}]}),
      consentDocument({...base,unverified:true,device:true,redirect_host:'δοκιμή:/',client_label:DEVICE_APP,scopes:['peakfade:read'],garmin:true}),
      ...['oauth_consent_required','oauth_request_unavailable'].map(error_code=>consentDocument({error:'Σφάλμα',error_code,...(i18n?{i18n}:{})}))].join('');};
  const PAGES={xx:{locale:LOCALE,texts:pseudoCatalog()}};
  assert.deepEqual(APPROVAL_LANGUAGES,{},'the Worker holds English only, the page\'s own copy');
  for(const choice of [{saved:'xx',acceptLanguage:'en'},{saved:null,acceptLanguage:'xx-YY, en;q=0.5'},{saved:'zz',acceptLanguage:'xx'}]){
    const words=pageTranslator(choice,PAGES);assert.equal(words.lang,'xx',JSON.stringify(choice));
    assert.deepEqual(leftArea(approval(words),'AI connection approval page'),[],JSON.stringify(choice));
    for(const key of ['settings.approval.title','shell.consent.agreed','settings.approval.signedIn'])assert.equal(words.th(key,{privacy:h=>`<a>${h}</a>`,terms:h=>`<b>${h}</b>`},{email:'α\'<>',date:'1'}),pseudo.th(key,{privacy:h=>`<a>${h}</a>`,terms:h=>`<b>${h}</b>`},{email:'α\'<>',date:'1'}),key);
  }
  for(const choice of [{},{saved:'en',acceptLanguage:'xx'},{acceptLanguage:'xx'}])assert.equal(pageTranslator(choice,choice.saved==='en'||!choice.acceptLanguage?PAGES:{}),undefined,JSON.stringify(choice));
  assert.equal(approval(pageTranslator({acceptLanguage:'xx'})),approval(undefined),'English is the page\'s own copy, byte for byte');
  // Controls: a key the language lacks shows English through the same choice, and data without a translator is English.
  const {['shell.login.sendCode']:gone,...missing}=pseudoCatalog();assert.ok(gone);
  const partial=translatorFor(deviceLanguage({storage:store('xx')},['en','xx']),{...CATALOGS,xx:{catalog:missing,locale:LOCALE}});
  assert.deepEqual([...new Set(leftArea(convertedPages41(partial)['Sign-in page'],'Sign-in page'))],['Send','code']);
  assert.ok(leftArea(convertedPages41(undefined)['Sign-in page'],'Sign-in page').length>0);
});
test('English is the default everywhere, byte for byte, and the tab pairs keep their shape',async()=>{
  const named=pages(english),bare=pages(undefined);
  for(const name of Object.keys(named))assert.equal(bare[name],named[name],name);
  const converted={...convertedPages(english),...convertedPages2(english),...convertedPages3(english),...convertedPages4(english),...convertedPages5(english),...convertedPages6(english),...convertedPages7(english),...convertedPages8(english),...convertedPages9(english),...convertedPages41(english),...convertedPages42(english)},plain={...convertedPages(undefined),...convertedPages2(undefined),...convertedPages3(undefined),...convertedPages4(undefined),...convertedPages5(undefined),...convertedPages6(undefined),...convertedPages7(undefined),...convertedPages8(undefined),...convertedPages9(undefined),...convertedPages41(undefined),...convertedPages42(undefined)};
  for(const name of Object.keys(converted))assert.equal(plain[name],converted[name],name);
  assert.equal(await runtimeTexts42(),await runtimeTexts42(english));
  assert.equal(await runtimeTexts42b(),await runtimeTexts42b(english));
  assert.equal(await runtimeTexts41(),await runtimeTexts41(english));
  assert.equal(await runtimeTexts9(),await runtimeTexts9(english));
  assert.equal(await runtimeTexts8(),await runtimeTexts8(english));
  assert.equal(await runtimeTexts7(),await runtimeTexts7(english));
  assert.equal(await runtimeTexts(),await runtimeTexts(english));
  assert.equal(await runtimeTexts3(),await runtimeTexts3(english));
  assert.equal(await runtimeTexts4(),await runtimeTexts4(english));
  assert.equal(await runtimeTexts5(),await runtimeTexts5(english));
  assert.equal(await runtimeTexts6(),await runtimeTexts6(english));
  assert.deepEqual(SETTINGS_TABS,[['general','General'],['reminders','Reminders'],['medicines','Medicines'],['connections','Connections'],['report','Report'],['account','Account']]);
  assert.deepEqual(settingsTabs().map(([id])=>id),settingsTabs(createTranslator('xx',pseudoCatalog())).map(([id])=>id),'addresses do not follow the language');
  assert.equal(weightRecency({occurred_at:'2026-11-29T08:00:00.000Z',kg:80,timezone:'UTC'},'UTC',NOW),'2 days ago');
});
test('The shell caches and preloads every catalog file under the new version',()=>{
  // i18n-3-9: 19 files, with sources.js (Facts and sources).
  const files=listJs('../public/lib/i18n/').map(name=>'/lib/i18n/'+name),html=read('../public/index.html');
  assert.equal(files.length,19);assert.equal(SHELL_PATHS.filter(path=>path.startsWith('/lib/i18n/')).length,19);
  for(const path of files){assert.ok(SHELL_PATHS.includes(path),path);assert.ok(html.includes(`<link rel="modulepreload" href="${path}">`),path);assert.ok(existsSync(at('../public'+path)));}
  // Test-only: the pseudo-language is not shipped.
  for(const path of files)assert.doesNotMatch(read('../public'+path),/pseudo/i,path);
});
