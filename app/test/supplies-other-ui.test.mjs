import { medicationUnit, customDoseUnit } from '../public/lib/catalog.js';
import { updateDoseLabels } from '../public/lib/medication-ui.js';
import { i18nOf } from '../public/lib/i18n/labels.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { otherSuppliesFixture, plannerFixture, withLogs, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { renderJabForm, renderJabSite, renderJabPain, engineJabs } from '../public/lib/render.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as entryTime from '../public/lib/entry-time.js';
import { openLog, logPayload, vialBody } from '../public/lib/logs-controller.js';
import { preferredOtherSupplies, otherSupplyFacts, usedSupplyIds, allLogEntries, compatibleSupplies, medicationOf, vialFacts } from '../public/lib/logs.js';
import { parseDecimal } from '../public/lib/decimal.js';
import { DAY } from '../public/lib/engine.js';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
const opts={now:FIXTURE_NOW};
test('empty Other cards hide only the estimate for unused, linked and overridden stock; reopening restores it',()=>{
  for(const history of ['unused','linked','override'])for(const pieces of [1,100]){
    const data=otherSuppliesFixture(),item=data.vials.find(v=>v.id==='needles');
    item.pieces=pieces;item.active=0;data.vials=[item];
    if(history==='unused')data.jab_supply_uses=[];
    if(history==='override')item.first_used_override='2030-03-01';
    const before=structuredClone(data),facts=otherSupplyFacts(item,data,FIXTURE_NOW);
    const empty=logsUI.renderVials(data,opts).match(/<article class="vial-row">[\s\S]*?<\/article>/)[0];
    assert.doesNotMatch(empty,/vial-remaining|left \(estimate\)/);
    assert.ok(empty.includes(`<p>${pieces} ${pieces===1?'piece':'pieces'} total</p>`));
    assert.match(empty,/<p class="muted">Other<\/p>/);assert.match(empty,/First used/);assert.match(empty,/>Edit<\/button>/);assert.match(empty,/>Reopen<\/button>/);
    const active=logsUI.renderVials({...data,vials:[{...item,active:1}]},opts).match(/<article class="vial-row">[\s\S]*?<\/article>/)[0];
    assert.ok(active.includes(`about ${facts.piecesLeft} piece`));
    assert.equal(empty,active.replace(/<p class="vial-remaining">[^<]*<\/p>/,'').replace('>Mark empty<','>Reopen<'));
    assert.deepEqual(otherSupplyFacts(item,data,FIXTURE_NOW),facts);assert.deepEqual(data,before);
  }
});
test('Used keeps active estimates and only an edited jab own empty selection, with escaped names',()=>{
  const data=otherSuppliesFixture(),old=data.jabs.at(-1),empty=data.vials.find(v=>v.id==='old-needles');
  empty.name='<Earlier & needles>';empty.pieces=100;
  const before=structuredClone(data),edit=logsUI.usedSupplyField(data,medicationOf(old),old,false,FIXTURE_NOW);
  assert.match(edit,/value="old-needles" checked/);
  assert.match(edit,/&lt;Earlier &amp; needles&gt; · Empty<\/span>/);
  assert.doesNotMatch(edit,/&lt;Earlier &amp; needles&gt; \(about/);
  assert.match(edit,/Pen needles \(about 99 left\)/);
  assert.doesNotMatch(logsUI.usedSupplyField(data,medicationOf(old),null,false,FIXTURE_NOW),/old-needles/);
  const unlinked={...old,id:'without-old-use'};
  assert.doesNotMatch(logsUI.usedSupplyField(data,medicationOf(old),unlinked,false,FIXTURE_NOW),/old-needles/);
  assert.deepEqual(data,before);
});
test('Used is absent with no active Other items, but an edit retains its own empty items',()=>{
  const base=withLogs(plannerFixture());assert.equal(logsUI.usedSupplyField(base,'ozempic',null,false,FIXTURE_NOW),'');
  assert.doesNotMatch(renderJabForm(base,opts),/Used|used_supply_ids|used-supplies/);
  const data=otherSuppliesFixture(),old=data.jabs.at(-1);
  data.vials.filter(v=>v.type==='Other').forEach(v=>{v.active=0;});
  assert.doesNotMatch(renderJabForm(data,opts),/Used|used_supply_ids|used-supplies/);
  const edit=renderJabForm(data,{...opts,jab:old});assert.match(edit,/Used/);assert.match(edit,/value="old-needles" checked/);assert.match(edit,/Earlier needles · Empty/);assert.doesNotMatch(edit,/Earlier needles \(about/);
  assert.doesNotMatch(edit,/value="needles"|value="swabs"/);
});
test('prefill uses latest actual instant of the exact medicine, deterministic ID ties, and never searches back past an unticked entry',()=>{
  const data=otherSuppliesFixture(),last=data.jabs[0],med=medicationOf(last);
  assert.deepEqual(preferredOtherSupplies(data,med,FIXTURE_NOW),['needles','swabs']);
  assert.deepEqual(preferredOtherSupplies(data,'new-medicine',FIXTURE_NOW),[]);
  data.jabs.push({...last,id:'unselected',occurred_at:new Date(FIXTURE_NOW).toISOString()});
  assert.deepEqual(preferredOtherSupplies(data,med,FIXTURE_NOW),[]);
  data.jabs.push({...last,id:'future',occurred_at:new Date(FIXTURE_NOW+DAY).toISOString()});data.jab_supply_uses.push({jab_id:'future',supply_id:'needles'});
  assert.deepEqual(preferredOtherSupplies(data,med,FIXTURE_NOW),[]);
  data.jabs.push({...last,id:'z-tie',occurred_at:new Date(FIXTURE_NOW).toISOString()});data.jab_supply_uses.push({jab_id:'z-tie',supply_id:'swabs'});
  assert.deepEqual(preferredOtherSupplies(data,med,FIXTURE_NOW),['swabs']);
  data.jabs.reverse();assert.deepEqual(preferredOtherSupplies(data,med,FIXTURE_NOW),['swabs']);
  data.jabs.push({...last,id:'brand',brand_id:'wegovy',occurred_at:new Date(FIXTURE_NOW).toISOString()});data.jab_supply_uses.push({jab_id:'brand',supply_id:'needles'});
  assert.deepEqual(preferredOtherSupplies(data,'wegovy',FIXTURE_NOW),['needles']);assert.deepEqual(preferredOtherSupplies(data,med,FIXTURE_NOW),['swabs']);
  data.vials.find(v=>v.id==='swabs').active=0;assert.deepEqual(preferredOtherSupplies(data,med,FIXTURE_NOW),[]);
});
test('Other accounting is one piece per ticked actual jab, independent of dose, plans and medicine stock',()=>{
  const data=otherSuppliesFixture(),supply=data.vials.find(v=>v.id==='needles'),pen=data.vials.find(v=>v.type==='Pen');
  const before=engineJabs(data),stock=pen?vialFacts(pen,data,FIXTURE_NOW):null;
  assert.equal(otherSupplyFacts(supply,data,FIXTURE_NOW).piecesLeft,99);
  const jab=data.jabs.at(-1);data.jab_supply_uses.push({jab_id:jab.id,supply_id:supply.id});
  assert.equal(otherSupplyFacts(supply,data,FIXTURE_NOW).piecesLeft,98);
  assert.deepEqual(engineJabs(data),before);if(pen)assert.deepEqual(vialFacts(pen,data,FIXTURE_NOW),stock);
  jab.dose=999;assert.equal(otherSupplyFacts(supply,data,FIXTURE_NOW).piecesLeft,98);
  assert.equal(otherSupplyFacts({...supply,pieces:1},data,FIXTURE_NOW).piecesLeft,-1,'Exact pieces minus uses, including overuse');
  const facts=otherSupplyFacts(supply,data,FIXTURE_NOW);assert.ok(facts.firstUsed);assert.ok(allLogEntries(data,opts).some(e=>e.kind==='vial'&&e.id===supply.id&&e.day===facts.firstUsed));
  assert.equal(otherSupplyFacts({...supply,first_used_override:'2030-03-01'},data,FIXTURE_NOW).firstUsed,'2030-03-01');
  data.jabs=data.jabs.filter(j=>j.id!==jab.id);assert.equal(otherSupplyFacts(supply,data,FIXTURE_NOW).piecesLeft,99);
  assert.deepEqual(compatibleSupplies(data,undefined),[]);
});
test('Other supply form and cards contain pieces without medicine or dosing controls, and escape user text',()=>{
  const data=otherSuppliesFixture(),v=data.vials.find(v=>v.type==='Other');
  const html=logsUI.renderLogForm('vial',data,{...opts,item:{...v,name:'<img src=x>'}});
  assert.match(html,/<option selected>Other/);assert.match(html,/id="supply-medicine" hidden/);assert.match(html,/<select disabled/);
  assert.match(html,/name="name" maxlength="80" required/);assert.match(html,/&lt;img src=x&gt;/);
  assert.doesNotMatch(logsUI.supplyFields('Other',v),/total_mg|total_ml|mg_per_tablet|tablets_per_pack|strength/);
  const card=logsUI.renderVials({...data,vials:[v]},opts);assert.match(card,/about 99 pieces left \(estimate\)/);assert.doesNotMatch(card,/Link earlier doses|doses left|planned doses|mg\/mL|Semaglutide|Ozempic/);
  assert.match(card,/Mark empty/);assert.match(logsUI.renderVials({...data,vials:[{...v,active:0}]},opts),/Empty \(1\)[\s\S]*Reopen/);
  const body={type:'Other',name:'Sharps bin',pieces:2,first_used_override:null,active:1};
  assert.deepEqual(vialBody(body),body);assert.deepEqual(logPayload('vial',{...body,pieces:'2'},data,null),body);
  assert.equal(logsUI.linkableJabs(data,v,opts).length,0);
});
test('Other cards use piece only for exactly 1 in total and remaining counts; Used labels stay unchanged',()=>{
  const data=otherSuppliesFixture(),v=data.vials.find(v=>v.id==='needles');
  for(const [pieces,unit] of [[1,'piece'],[0,'pieces'],[2,'pieces']]){
    const card=logsUI.renderVials({...data,vials:[{...v,pieces}],jab_supply_uses:[]},opts);
    assert.ok(card.includes(`<p>${pieces} ${unit} total</p>`),`Total ${pieces}`);
    assert.ok(card.includes(`about ${pieces} ${unit} left (estimate)`),`Remaining ${pieces}`);
  }
  for(const [pieces,left,unit] of [[2,1,'piece'],[1,0,'pieces'],[3,2,'pieces'],[0,-1,'pieces']]){
    const card=logsUI.renderVials({...data,vials:[{...v,pieces}]},opts);
    assert.ok(card.includes(`about ${left} ${unit} left (estimate)`),`Remaining ${left} after one use`);
  }
  assert.match(logsUI.usedSupplyField(data,medicationOf(data.jabs[0]),null,false,FIXTURE_NOW),/Pen needles \(about 99 left\)/);
});
// due-match-1: insertAdjacentHTML records what Add dose's planned-dose refresh adds beside a node.
const element=()=>({handlers:{},dataset:{},hidden:false,disabled:false,innerHTML:'',textContent:'',added:[],insertAdjacentHTML(position,html){this.added.push([position,html]);},addEventListener(type,fn){(this.handlers[type]??=[]).push(fn);},async fire(type,event={}){for(const fn of this.handlers[type]??[])await fn(event);}});
class FormDataDouble {
  constructor(form){this.values=Object.entries(form.values).flatMap(([key,value])=>Array.isArray(value)?value.map(v=>[key,v]):[[key,value]]);}
  getAll(key){return this.values.filter(([k])=>k===key).map(([,v])=>v);}
  [Symbol.iterator](){return this.values[Symbol.iterator]();}
}
test('supply type changes hide/disable medicine, require Other name, preserve drafts, and save only pieces',async t=>{
  const data=otherSuppliesFixture(),oldFormData=globalThis.FormData,oldDocument=globalThis.document;
  const controls=Object.fromEntries(['[type="submit"]','[role="alert"]','#supply-amounts','#supply-medicine','[name="medication_id"]','[name="name"]','#supply-name-label','#strength-readout'].map(k=>[k,element()]));
  const form={...element(),values:{type:'',name:'Needles',total_mg:'10',total_ml:'2'},querySelector:s=>controls[s]??null};
  const dialog={...element(),showModal(){},close(){},querySelector:s=>s==='form'?form:element()};
  globalThis.FormData=FormDataDouble;globalThis.document={querySelector:()=>dialog};t.after(()=>{globalThis.FormData=oldFormData;globalThis.document=oldDocument;});
  const saved=[];openLog('vial',null,{data,dialogRoot:{innerHTML:'',contains:()=>true},api:async(...a)=>saved.push(a),load:async()=>{},message(){}});
  await form.fire('change',{target:{name:'type',value:'Other'}});
  assert.equal(controls['#supply-medicine'].hidden,true);assert.equal(controls['[name="medication_id"]'].disabled,true);assert.equal(controls['[name="name"]'].required,true);
  assert.match(controls['#supply-amounts'].innerHTML,/name="pieces"/);
  form.values={type:'Other',name:'Needles',pieces:'20',first_used_override:''};await form.fire('input');
  await form.fire('change',{target:{name:'type',value:'Pen'}});assert.equal(controls['#supply-medicine'].hidden,false);assert.equal(controls['[name="medication_id"]'].disabled,false);assert.equal(controls['[name="name"]'].required,false);assert.match(controls['#supply-amounts'].innerHTML,/value="10"/);
  form.values={type:'Pen',name:'Needles',total_mg:'10',total_ml:'2'};await form.fire('change',{target:{name:'type',value:'Other'}});assert.match(controls['#supply-amounts'].innerHTML,/value="20"/);
  form.values={type:'Other',name:'Needles',pieces:'20',first_used_override:''};await form.fire('submit',{preventDefault(){}});
  assert.deepEqual(saved,[['vials','POST',{type:'Other',name:'Needles',pieces:20,first_used_override:null,active:1}]]);
});
test('the supply editor clears stock amounts across units, removes Pack for IU and restores it for mg',async t=>{
  const data=otherSuppliesFixture();
  data.choices=[...data.choices,{id:'hcg-test',name:'Example IU medicine',custom:true,dose_unit:'IU',route:'Injection'}];
  const medicine={name:'medication_id',value:'ozempic'};
  const type={name:'type',value:'Pack',options:[],add(option,before){this.options.splice(this.options.indexOf(before),0,option);}};
  class Option {
    constructor(text,value){this.value=value;}
    remove(){type.options.splice(type.options.indexOf(this),1);}
  }
  type.options=['Vial','Pen','Pack','Other'].map(value=>new Option(value,value));
  const controls={'[name="medication_id"]':medicine,'[name="type"]':type};
  const control=selector=>controls[selector]??=element();
  const form={...element(),querySelector:control,values:{type:'Pack',name:'Example',medication_id:'ozempic',tablets_per_pack:'50',mg_per_tablet:'2'}};
  const dialog={...element(),showModal(){},querySelector:s=>s==='form'?form:element()};
  const original={document:globalThis.document,Option:globalThis.Option,FormData:globalThis.FormData};
  Object.assign(globalThis,{document:{querySelector:()=>dialog},Option,FormData:FormDataDouble});
  t.after(()=>Object.assign(globalThis,original));
  openLog('vial',null,{data,dialogRoot:{innerHTML:''}});
  medicine.value='hcg-test';await form.fire('change',{target:medicine});
  assert.equal(type.value,'');assert.deepEqual(type.options.map(o=>o.value),['Vial','Pen','Other']);
  type.value='Vial';form.values={type:'Vial',medication_id:'hcg-test'};await form.fire('change',{target:type});
  const fields=control('#supply-amounts');assert.match(fields.innerHTML,/Total medicine \(IU\)/);assert.doesNotMatch(fields.innerHTML,/value="50"/);
  form.values={type:'Vial',medication_id:'hcg-test',total_iu:'5000',total_ml:'1'};
  await form.fire('input');assert.equal(control('#strength-readout').textContent,'Strength: 5000\u00a0IU/mL');
  medicine.value='ozempic';await form.fire('change',{target:medicine});
  assert.deepEqual(type.options.map(o=>o.value),['Vial','Pen','Pack','Other']);
  assert.match(fields.innerHTML,/Total medication \(mg\)/);assert.doesNotMatch(fields.innerHTML,/value="5000"/);
});
function jabHarness(data,t,id=null) {
  // 438a: '.repeat-jab' takes the planned-dose checkbox; the time error goes after '[data-clock-question]'.
  const controls=Object.fromEntries(['[type="submit"]','#jab-error','.repeat-jab','#repeat-plan','#used-supplies','[name="medication_id"]','#med-warning','#jab-site-field','#jab-pain-field','#pen-field','[data-clock-question]'].map(k=>[k,element()]));
  const used=controls['#used-supplies'];used.id='used-supplies';used.querySelector=()=>null;
  const form={...element(),values:{date:'2030-03-14',time:'10:00',timezone:'Europe/Copenhagen',medication_id:medicationOf(data.jabs[0]),dose:'0.8',site_id:'site-1',notes:'Keep',repeat_days:'',used_supply_ids:['needles','swabs']},querySelector:s=>controls[s]??null,querySelectorAll:s=>s==='[data-actual-only]'?[used]:[]};
  const dialog={...element(),showModal(){},close(){this.closed=true;},querySelector:s=>s==='form'?form:controls[s]??element()};
  const requests=[],oldFormData=globalThis.FormData;globalThis.FormData=FormDataDouble;t.after(()=>{globalThis.FormData=oldFormData;});
  const context=createContext({viewer:{followed:false,interactive:true},dataGeneration:0,deletionComplete:false,boundApi:()=>context.api,data,dialogRoot:{innerHTML:'',contains:()=>true},document:{querySelector:()=>dialog},Date:class extends Date{static now(){return FIXTURE_NOW;}},
    renderJabForm,renderJabSite,renderJabPain,updateDoseLabels,medicationUnit,customDoseUnit,logsUI,jabController:{...jabController,bindSiteManagement(){},bindSupplyManagement(){}},entryTime:{...entryTime,bindTimeFields(){}},FormData:FormDataDouble,parseDecimal,
    api:async(...args)=>{requests.push(args);return {kind:'logged'};},load:async()=>{},message(){},session:{status:'ready'},setInterval(){},clearInterval(){},location:{hash:'#doses'},confirm:()=>true,i18nOf});
  const source=read('../public/app.js'),start=source.indexOf('function openJab('),end=source.indexOf('\nfunction ',start+1);
  runInContext(source.slice(start,end),context);context.target=id;runInContext('openJab(target)',context);
  return {controls,form,dialog,requests,med:controls['[name="medication_id"]']};
}
test('real jab controller copies per-medicine ticks, preserves edits, submits multiple/empty sets and saves nothing for a future day',async t=>{
  const data=otherSuppliesFixture(),h=jabHarness(data,t);
  await h.med.fire('change',{target:{value:'wegovy'}});assert.doesNotMatch(h.controls['#used-supplies'].outerHTML,/ checked/);
  await h.med.fire('change',{target:{value:medicationOf(data.jabs[0])}});assert.equal((h.controls['#used-supplies'].outerHTML.match(/ checked/g)??[]).length,2);
  await h.form.fire('submit',{preventDefault(){},currentTarget:h.form});assert.deepEqual(Array.from(h.requests[0][2].jab.used_supply_ids),['needles','swabs']);
  await h.form.fire('submit',{preventDefault(){},currentTarget:h.form});assert.equal(h.requests.length,1,'A saved/closed dialog cannot submit twice');
  const empty=jabHarness(data,t);empty.form.values.used_supply_ids=[];await empty.form.fire('submit',{preventDefault(){},currentTarget:empty.form});assert.deepEqual(Array.from(empty.requests[0][2].jab.used_supply_ids),[]);
  // 438a: Log dose never plans. Tomorrow keeps Used visible and saving is refused on the time field with no request.
  const planned=jabHarness(data,t);planned.form.values.date='2030-03-15';planned.form.values.used_supply_ids=['needles'];await planned.form.fire('input');assert.equal(planned.controls['#used-supplies'].hidden,false);assert.equal(planned.controls['#used-supplies'].disabled,false);
  await planned.form.fire('submit',{preventDefault(){},currentTarget:planned.form});assert.deepEqual(planned.requests,[]);
  assert.deepEqual(planned.controls['[data-clock-question]'].added,[['afterend',jabController.futureErrorHTML()]]);assert.equal(planned.controls['#jab-error'].textContent,'');
  const returned=jabHarness(data,t);returned.form.values.date='2030-03-15';await returned.form.fire('input');returned.form.values.date='2030-03-14';await returned.form.fire('input');assert.equal(returned.controls['#used-supplies'].hidden,false);assert.equal(returned.controls['#used-supplies'].disabled,false);
  await returned.form.fire('submit',{preventDefault(){},currentTarget:returned.form});assert.deepEqual(Array.from(returned.requests[0][2].jab.used_supply_ids),['needles','swabs']);
  const edit=jabHarness(data,t,data.jabs.at(-1).id);edit.form.values.used_supply_ids=['old-needles'];
  await edit.med.fire('change',{target:{value:'wegovy'}});assert.equal(edit.controls['#used-supplies'].outerHTML,undefined,'Editing medicine never replaces historical ticks');
  await edit.form.fire('submit',{preventDefault(){},currentTarget:edit.form});assert.equal(edit.requests[0][1],'PUT');assert.deepEqual(Array.from(edit.requests[0][2].used_supply_ids),['old-needles']);
});
test('all 2430 previews render, including Other forms, two prefilled ticks and an empty historical use',()=>{
  const names=readdirSync(new URL(previewName('../../preview/'),import.meta.url));assert.equal(names.length,2430);
  for(const name of ['supplies-other-desktop','supplies-other-phone','add-supply-other-phone','log-jab-used-phone','edit-jab-used-phone']){
    const html=read('../../preview/'+name+'.html');assert.doesNotMatch(html,/<script|<form\b|\bNaN\b|\bundefined\b/);assert.equal((html.match(/<h1\b/g)??[]).length,1);
    if(name.startsWith('supplies-other')){
      assert.match(html,/class="empty-vials" open[\s\S]*Earlier needles/);
      const empty=html.match(/<article class="vial-row"><h2>Earlier needles<\/h2>[\s\S]*?<\/article>/)[0];
      assert.doesNotMatch(empty,/vial-remaining|left \(estimate\)/);assert.match(html,/about 99 pieces left \(estimate\)/);
    }
  }
  assert.match(read('../../preview/add-supply-other-phone.html'),/<option selected>Other/);
  const add=read('../../preview/log-jab-used-phone.html');assert.equal((add.match(/name="used_supply_ids"[^>]* checked/g)??[]).length,2);
  assert.match(read('../../preview/edit-jab-used-phone.html'),/value="old-needles" checked/);
  assert.match(read('../../preview/edit-jab-used-phone.html'),/Earlier needles · Empty<\/span>/);
  assert.doesNotMatch(read('../../preview/log-jab.html'),/used-supplies|used_supply_ids/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
