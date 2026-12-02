// i18n-1: the string catalog. English is the only language; the checks run for every
// language folder there is, and a test-only pseudo-language proves the converted areas.
// i18n-2: the stored words, counts and error texts are catalog texts too; what the app does
// with the codes behind them is in test/i18n-codes.test.mjs.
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
import { profileSettings, weightRecency } from '../public/lib/logs-ui.js';
import { REFERENCE } from '../public/lib/reference.js';
import { settingsLayoutFixture } from '../scripts/settings-layout-fixtures.mjs';
import { catalogProblems, leftoverEnglish, pluralForms, pseudoCatalog, pseudoText, usageProblems } from './i18n-check.mjs';
import { codePages, mixedPages } from './i18n-pages.mjs';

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
const DATA=['Peakfade','support@peakfade.com','mg','IU','kg','lb'],LOCALE='el';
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
    'Medicines, planning coach':panel(view(coach('planning')).html,'medicines'),
    'Medicines, watch only':panel(view(coach('watch')).html,'medicines'),
    'Custom medicine form':customMedicationFields({},undefined,i18n)+customMedicationFields(substances[2],undefined,i18n),
    'Custom medicine errors':[message(()=>medicationPayload({name:'Ψι',route:'Injection',halfLife:'5',tmax:'',F:''},i18n)),message(()=>medicationPayload({name:'Ψι',route:'x',halfLife:'',tmax:'',F:''},i18n))].map(text=>`<p>${text}</p>`).join(''),
    'Medicine search':['','anastrozole','testosterone','semaglutide','zzzz'].map(query=>renderReferenceAdd({query,i18n})).join(''),
    'Medicine search, picked':renderReferenceSearch({picked:entry,i18n})+renderReferenceSearch({picked:{...entry,builtIn:true},i18n})+referenceSource(entry,i18n),
    'Medicine search, live':searchMessages(i18n),
    ...codePages(i18n),
  };
}
// Medicine facts, allowed on the search pages alone: names, aliases and source texts. The status is a label since round 2.
const FACTS=REFERENCE.flatMap(item=>[item.name,...item.terms,item.sourceText,item.warning,...item.sources.map(source=>source.name)]).filter(Boolean);
const left=(html,name='')=>leftoverEnglish(html,name.startsWith('Medicine search')?[...DATA,...FACTS]:DATA);

test('Pseudo-language: the converted areas hold no literal English, and every key is drawn',()=>{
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
test('English is the default everywhere, byte for byte, and the tab pairs keep their shape',()=>{
  const named=pages(english),bare=pages(undefined);
  for(const name of Object.keys(named))assert.equal(bare[name],named[name],name);
  assert.deepEqual(SETTINGS_TABS,[['general','General'],['reminders','Reminders'],['medicines','Medicines'],['connections','Connections'],['report','Report'],['account','Account']]);
  assert.deepEqual(settingsTabs().map(([id])=>id),settingsTabs(createTranslator('xx',pseudoCatalog())).map(([id])=>id),'addresses do not follow the language');
  assert.equal(weightRecency({occurred_at:'2026-11-29T08:00:00.000Z',kg:80,timezone:'UTC'},'UTC',NOW),'2 days ago');
});
test('The shell caches and preloads every catalog file under the new version',()=>{
  const files=listJs('../public/lib/i18n/').map(name=>'/lib/i18n/'+name),html=read('../public/index.html');
  assert.equal(files.length,10);assert.equal(SHELL_PATHS.filter(path=>path.startsWith('/lib/i18n/')).length,10);
  for(const path of files){assert.ok(SHELL_PATHS.includes(path),path);assert.ok(html.includes(`<link rel="modulepreload" href="${path}">`),path);assert.ok(existsSync(at('../public'+path)));}
  // Test-only: the pseudo-language is not shipped.
  for(const path of files)assert.doesNotMatch(read('../public'+path),/pseudo/i,path);
});
