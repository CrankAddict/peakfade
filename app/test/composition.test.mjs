import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SUBSTANCES, MEDICATIONS, hasLevel } from '../public/lib/catalog.js';
import { DAY } from '../public/lib/engine.js';
import { occurrence, projectedJabs } from '../public/lib/planner.js';
import { componentsOf, expandDoses, doseText, lineName } from '../public/lib/composition.js';
import { engineJabs } from '../public/lib/render.js';
import { graphData } from '../public/lib/planner-ui.js';
import { SHELL_PATHS, SHELL_VERSION } from '../public/lib/shell-cache.js';
import { medicationModel } from '../server/read-models.js';
import { COMBINATION_PRODUCTS } from '../server/combination.js';
import { fixture, plannerFixture, oralFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';

// composition-1 (Glemway/CagriSema step 1, Daniel's decisions of 18 Dec 2026): one helper answers
// "what does this dose contain". Every product today contains one substance and keeps the rule it
// always had; no catalog entry, migration or visible behaviour changes in this step.
const NB='\u00a0',AT='2030-03-14T09:00:00.000Z';
const CUSTOM={id:'custom-0b7c3a52-5f6e-4d7a-9a51-2f1e6b9c4d10',name:'My medicine',route:'Injection',half_life:100,tmax:20,bioavailability:.5,dose_unit:'mg',unit_locked:0};
// The catalog as the app and the Worker load it (read-models.js), with one custom medicine. dose-catalog-1: catalog.js
// lists CagriSema and Glemway since step 11; this is the catalog of the products of one substance, as with the switch off.
const SINGLE=MEDICATIONS.filter(m=>!Object.hasOwn(COMBINATION_PRODUCTS,m.id));
const model=()=>medicationModel(SUBSTANCES.map(s=>({id:s.id,name:s.name,route:s.route,half_life:s.halfLife,tmax:s.tmax,bioavailability:s.F,source:s.source,source_url:s.url,warning:s.warning})),[],[CUSTOM],SINGLE);
const record=choice=>choice.custom?{brand_id:null,substance_id:null,custom_id:choice.id}:{brand_id:choice.id,substance_id:choice.substance_id,custom_id:null};
const plan=(id,medication)=>({id,medication_id:medication.brand_id??medication.custom_id,...medication,rule:'interval',interval_days:7,local_time:'09:00',timezone:'UTC',
  start_date:'2030-03-14',end_date:null,max_count:null,dose:1.7,weekdays:[],dates:[],steps:[],fold:'earlier',valid_from_at:null,valid_until_at:null});
// The rule every dose-to-substance mapping used before this step.
const stored=row=>row.substance_id??row.custom_id;

test('composition-1: every catalog medicine and a custom one map exactly as substance_id ?? custom_id',()=>{
  const data=model();
  assert.equal(data.choices.length,SINGLE.length+1);assert.ok(data.choices.some(choice=>choice.id===CUSTOM.id&&choice.custom));
  for(const choice of data.choices){
    const jab={id:'dose-'+choice.id,occurred_at:AT,...record(choice),dose:1.7},saved=plan('plan-'+choice.id,record(choice)),planned=occurrence(saved,'2030-03-14');
    assert.ok(stored(jab),choice.id);
    for(const row of [jab,saved])assert.deepEqual(componentsOf(data,row),[stored(row)],choice.id);
    // A planned dose (planner.js), a bare medicine id and the choice itself resolve to the same substance.
    for(const row of [planned,{medication_id:choice.id},choice])assert.deepEqual(componentsOf(data,row),[stored(jab)],choice.id);
    // One contribution: the record as the engine read it before, now naming its event.
    assert.deepEqual(expandDoses(data,[jab]),[{...jab,at:Date.parse(AT),substance:stored(jab),event_id:jab.id}],choice.id);
    assert.deepEqual(expandDoses(data,[planned]),[{...planned,event_id:planned.id}],choice.id);
  }
  // Without the catalog (the downloads, or a model without choices) a stored record keeps its rule.
  for(const choice of data.choices)assert.deepEqual(componentsOf(null,record(choice)),[stored(record(choice))]);
  // This step adds no catalog entry and no composition to any existing one. dose-catalog-1: catalog.js names no
  // composition; only the Worker's choices of CagriSema and Glemway carry one (read-models.js), in label order.
  assert.ok(MEDICATIONS.every(m=>!('components' in m))&&data.choices.every(m=>!('components' in m)));
  const full=medicationModel([],[],[],MEDICATIONS);
  assert.deepEqual(full.choices.filter(m=>'components' in m).map(m=>[m.id,m.components]),[['cagrisema',['semaglutide','cagrilintide']],['glemway',['semaglutide','cagrilintide']]]);
});

// Test only: one combination product with two catalog entries and one composition, as Daniel decided
// (a drug-name entry and a brand). No such entry exists in the catalog in this step.
const COMBO=['semaglutide','cagrilintide'];
function combination(){
  const data=model();
  data.choices=[...data.choices,{id:'test-cagrisema',name:'CagriSema',substance_id:'semaglutide',route:'Injection',dose_unit:'mg',components:COMBO},
    {id:'test-glemway',name:'Glemway',substance_id:'semaglutide',route:'Injection',dose_unit:'mg',components:COMBO.map(substance_id=>({substance_id}))}];
  return data;
}

test('composition-1: a synthetic two-component choice gives two contributions with one event_id',()=>{
  const data=combination(),jab={id:'combo-dose',occurred_at:AT,brand_id:'test-glemway',substance_id:'semaglutide',custom_id:null,dose:1.7},before=structuredClone(jab);
  const parts=expandDoses(data,[jab]);
  assert.deepEqual(parts.map(p=>[p.event_id,p.id,p.substance,p.dose,p.at]),[['combo-dose','combo-dose','semaglutide',1.7,Date.parse(AT)],['combo-dose','combo-dose','cagrilintide',1.7,Date.parse(AT)]]);
  assert.equal(new Set(parts.map(p=>p.event_id)).size,1);assert.deepEqual(jab,before,'the record is not changed');
  // Either entry, a plan, a planned dose and a bare id name the same composition; the first part is the stored substance.
  const saved=plan('combo-plan',{brand_id:'test-cagrisema',substance_id:'semaglutide',custom_id:null}),planned=occurrence(saved,'2030-03-14');
  for(const row of [jab,{...jab,brand_id:'test-cagrisema'},saved,planned,{medication_id:'test-glemway'},data.choices.at(-1)])assert.deepEqual(componentsOf(data,row),COMBO);
  assert.equal(componentsOf(data,jab)[0],jab.substance_id);
  assert.deepEqual(expandDoses(data,[planned]).map(p=>[p.event_id,p.substance,p.dose]),[[planned.id,'semaglutide',1.7],[planned.id,'cagrilintide',1.7]]);
  // An unrelated dose at the same instant stays its own event with its own substance.
  const other={...jab,id:'other-dose',brand_id:'wegovy'};
  assert.deepEqual(expandDoses(data,[jab,other]).map(p=>[p.event_id,p.substance]),[['combo-dose','semaglutide'],['combo-dose','cagrilintide'],['other-dose','semaglutide']]);
});

test('composition-1: doseText writes the pen\'s pair, never a sum, with a decimal comma, 3 decimals and IU',()=>{
  assert.equal(doseText(1.7,['semaglutide']),`1.7${NB}mg`);
  assert.equal(doseText(1.7,COMBO),`1.7${NB}mg/1.7${NB}mg`);
  assert.equal(doseText(1.7,COMBO,'mg','da-DK'),`1,7${NB}mg/1,7${NB}mg`);
  assert.equal(doseText(2.4,COMBO,'mg','de-DE'),`2,4${NB}mg/2,4${NB}mg`);
  assert.equal(doseText(0.125,COMBO,'mg','da-DK'),`0,125${NB}mg/0,125${NB}mg`);
  assert.equal(doseText(1.23456,COMBO),`1.235${NB}mg/1.235${NB}mg`);
  assert.equal(doseText(0.25,['semaglutide'],'mg','en-GB'),`0.25${NB}mg`);
  assert.equal(doseText('1.7',COMBO),`1.7${NB}mg/1.7${NB}mg`,'a stored text amount');
  assert.equal(doseText(10,[CUSTOM.id],'IU'),`10${NB}IU`);
  assert.equal(doseText(1250,[CUSTOM.id],'IU','en-GB'),`1,250${NB}IU`);
  assert.equal(doseText(1250,['a','b'],'IU','da-DK'),`1.250${NB}IU/1.250${NB}IU`);
  // Without a composition it is one amount.
  assert.equal(doseText(1.7,[]),`1.7${NB}mg`);assert.equal(doseText(1.7),`1.7${NB}mg`);
  // Never a sum of the parts.
  for(const [amount,locale] of [[1.7,'en-GB'],[1.7,'da-DK'],[2.4,'en-GB'],[0.25,'de-DE']]){
    const text=doseText(amount,COMBO,'mg',locale),sum=doseText(amount*2,['x'],'mg',locale).split(NB)[0];
    assert.equal(text.split('/').length,2);assert.ok(!text.includes(sum),text);
  }
});

test('composition-1: lineName names a line by its substance, with the drug-name product in brackets',()=>{
  const data=combination(),sema=SUBSTANCES.find(s=>s.id==='semaglutide'),cagri={id:'cagrilintide',name:'Cagrilintide'};
  // Without a combination product the name is the substance's own, as the graph shows it today.
  for(const fed of [[],['wegovy'],['wegovy','ozempic','semaglutide']])assert.equal(lineName(data,sema,fed),'Semaglutide');
  assert.equal(lineName(data,SUBSTANCES.find(s=>s.id==='tirzepatide'),['mounjaro']),'Tirzepatide');
  assert.equal(lineName(data,{id:CUSTOM.id,name:CUSTOM.name},[CUSTOM.id]),CUSTOM.name);
  // Whichever entry was logged, also beside Wegovy or Ozempic doses on the one semaglutide line.
  for(const fed of [['test-glemway'],['test-cagrisema'],['wegovy','test-glemway'],['test-glemway','test-cagrisema','ozempic']]){
    assert.equal(lineName(data,sema,fed),'Semaglutide (CagriSema)',String(fed));assert.equal(lineName(data,cagri,fed),'Cagrilintide (CagriSema)',String(fed));
  }
  // Entries with one composition share the drug name: the first in catalog order (drug names before brands), not by name.
  const ranked={choices:[{id:'zepbound',name:'Alpha',components:COMBO},{id:'retatrutide',name:'Zeta',components:COMBO}]};
  assert.equal(lineName(ranked,sema,['zepbound']),'Semaglutide (Zeta)');
});

test('composition-1: the app\'s level inputs on the shared fixtures are the old ones, each naming its event',()=>{
  const withEvent=rows=>rows.map(row=>({...row,event_id:row.id})),end=FIXTURE_NOW+30*DAY;
  for(const data of [fixture(),fixture(true),plannerFixture(),plannerFixture(true),oralFixture()]){
    const old=data.jabs.filter(j=>hasLevel(data.substances.find(s=>s.id===stored(j)))).map(j=>({...j,at:Date.parse(j.occurred_at),substance:stored(j)}));
    assert.deepEqual(engineJabs(data),withEvent(old));
    const jabs=data.jabs.map(j=>({...j,at:Date.parse(j.occurred_at),substance:stored(j)})).filter(j=>j.at<=FIXTURE_NOW),planned=projectedJabs(data,FIXTURE_NOW,end);
    const substances=data.substances.filter(s=>hasLevel(s)&&[...jabs,...planned].some(j=>j.substance===s.id)),ids=new Set(substances.map(s=>s.id));
    assert.deepEqual(graphData(data,FIXTURE_NOW,end),{jabs:withEvent(jabs.filter(j=>ids.has(j.substance))),planned:withEvent(planned.filter(j=>ids.has(j.substance))),substances});
  }
});

test('composition-1: the shell caches and preloads the helper under the new version',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);assert.ok(SHELL_PATHS.includes('/lib/composition.js'));
  assert.match(readFileSync(new URL('../public/index.html',import.meta.url),'utf8'),/<link rel="modulepreload" href="\/lib\/composition\.js">/);
});

// Grep acceptance: no dose-to-substance mapping (substance_id ?? custom_id) outside the helper. dose-graph-1 (step 5)
// moved the two modules the AI chart inlines, planner.js and logs.js, onto it (composition.js storedSubstance) and
// rebuilt mcp-ui/resource.json, which now inlines the helper too (scripts/build-mcp-chart.mjs).
test('composition-1: no substance_id ?? custom_id outside the helper, and the AI chart inlines the helper',()=>{
  const files=[...readdirSync(new URL('../public/lib/',import.meta.url),{recursive:true}).map(String).filter(n=>n.endsWith('.js')).map(n=>'public/lib/'+n.replaceAll('\\','/')),'public/app.js',
    ...readdirSync(new URL('../server/',import.meta.url),{recursive:true}).map(String).filter(n=>n.endsWith('.js')).map(n=>'server/'+n.replaceAll('\\','/'))];
  const found=files.filter(path=>/substance_id\s*\?\?\s*[\w$]*\.?custom_id/.test(readFileSync(new URL('../'+path,import.meta.url),'utf8')));
  assert.deepEqual(found.sort(),['public/lib/composition.js']);
  const chart=readFileSync(new URL('../mcp-ui/resource.json',import.meta.url),'utf8');
  for(const path of ['public/lib/logs.js','public/lib/planner.js','public/lib/composition.js'])assert.ok(chart.includes(JSON.stringify('modules["'+path+'"]').slice(1,-1)),path+' is inlined in the AI chart');
});
