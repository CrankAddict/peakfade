import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';
import * as jabController from '../public/lib/jab-controller.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as logsUI from '../public/lib/logs-ui.js';
import { renderJabForm, renderJabSite, renderJabPain } from '../public/lib/render.js';
import { renderPlanEditor, stepRow, decimalMark, decimalText } from '../public/lib/planner-ui.js';
import { medicationUnit, customDoseUnit } from '../public/lib/catalog.js';
import { updateDoseLabels } from '../public/lib/medication-ui.js';
import { parseDecimal } from '../public/lib/decimal.js';
import { preferredOtherSupplies, usedSupplyIds, medicationOf } from '../public/lib/logs.js';
import { doseComponents, sameProduct } from '../public/lib/composition.js';
import { iuFixture } from '../scripts/iu-previews.mjs';
import { FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { i18nOf } from '../public/lib/i18n/labels.js';
import { saturdayFixture, plannedOccurrence } from '../scripts/log-dose-previews.mjs';
import { DOSE_PREFILL_NOW as NOW, DOSE_PREFILL_PAGES, VIAL_ID, SEMA_EDIT_ID, TIRZ_EDIT_ID, semaglutideFixture, tirzepatideFixture, firstDoseFixture } from '../scripts/dose-prefill-previews.mjs';

// dose-prefill-1 (Daniel 454a, 456b). Made-up data from scripts/dose-prefill-previews.mjs,
// seen on Sat 28 Nov 2026 at 14:00 (Europe/Copenhagen, CET). Peakfade never suggests a dose;
// the person's own saved values are always shown.
const { lastJab, lastAmount, followLastAmount } = jabController;
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const ZONE='Europe/Copenhagen',MINUTE=60000;
const doseInput=html=>{const all=html.match(/<input[^>]*name="dose"[^>]*>/g);assert.equal(all.length,1);return all[0];};
const doseValue=html=>doseInput(html).match(/\svalue="([^"]*)"/)?.[1]??null;
const label=html=>html.match(/<label>Dose \(([^)]*)\)<input/)[1];
const vialLine=html=>html.match(/<p class="fine" data-vial-units[^>]*>[^<]*<\/p>/)?.[0]??null;
const edit=(data,id,locale)=>renderJabForm(data,{jab:data.jabs.find(j=>j.id===id),now:NOW,locale});

test('454a Edit dose opens with the saved amount: every digit, the device decimal mark, the dose\'s own unit',()=>{
  const sema=semaglutideFixture(),tirz=tirzepatideFixture();
  // The same formatting as Edit plan (375a): decimalText with decimalMark of the device locale.
  assert.deepEqual([decimalMark('en-GB'),decimalMark('da-DK')],['.',',']);
  for(const [locale,sema025,tirz25] of [['en-GB','0.25','2.5'],['da-DK','0,25','2,5'],[undefined,decimalText(0.25,decimalMark()),decimalText(2.5,decimalMark())]]){
    assert.equal(doseValue(edit(sema,SEMA_EDIT_ID,locale)),sema025,String(locale));assert.equal(doseValue(edit(tirz,TIRZ_EDIT_ID,locale)),tirz25,String(locale));
  }
  // Many digits are kept, never rounded to the display precision.
  for(const [dose,dot,comma] of [[0.125,'0.125','0,125'],[2.3456789,'2.3456789','2,3456789'],[0.000001,'0.000001','0,000001'],[12,'12','12']]){
    const data=semaglutideFixture();data.jabs.find(j=>j.id===SEMA_EDIT_ID).dose=dose;
    assert.equal(doseValue(edit(data,SEMA_EDIT_ID,'en-GB')),dot);assert.equal(doseValue(edit(data,SEMA_EDIT_ID,'da-DK')),comma);
  }
  // A custom medicine in IU: the amount in IU, under the IU label.
  const {data:iu,jab}=iuFixture();
  for(const locale of ['en-GB','da-DK']){const html=renderJabForm(iu,{jab,now:FIXTURE_NOW,locale});assert.equal(label(html),'IU');assert.equal(doseValue(html),'250');}
  const fraction={...jab,dose:12.5},html=renderJabForm({...iu,jabs:[fraction,...iu.jabs.filter(j=>j.id!==jab.id)]},{jab:fraction,now:FIXTURE_NOW,locale:'da-DK'});
  assert.equal(label(html),'IU');assert.equal(doseValue(html),'12,5');
  // The fields stay ordinary: required, decimal keyboard, no hints.
  assert.match(doseInput(edit(sema,SEMA_EDIT_ID)),/^<input type="text" inputmode="decimal" name="dose" required autocomplete="off" value="[^"]+">$/);
});

test('454a the vial mL/units line shows for the saved amount when Edit dose opens',()=>{
  const sema=semaglutideFixture();
  // 0.25 mg from a 5 mg / 2 mL vial is 0.1 mL, 10 units on a U-100 syringe, in either decimal mark.
  for(const locale of ['en-GB','da-DK'])assert.equal(vialLine(edit(sema,SEMA_EDIT_ID,locale)),'<p class="fine" data-vial-units title="U-100 syringe scale" aria-live="polite">= 10 units (0.1 mL)</p>');
  const {data:iu,jab}=iuFixture();assert.match(vialLine(renderJabForm(iu,{jab,now:FIXTURE_NOW})),/aria-live="polite">= 5 units \(0\.05 mL\)<\/p>$/);
  // The app's refresh reads the field as it opens and keeps the same line; a cleared field still names the logged amount.
  const output={},dose={value:'0,25'},select={value:VIAL_ID},form={querySelector:key=>({'[data-vial-units]':output,'[name="vial_id"]':select,'[name="dose"]':dose}[key])},original=sema.jabs.find(j=>j.id===SEMA_EDIT_ID);
  jabController.refreshVialUnits(form,sema,original);assert.deepEqual([output.textContent,output.hidden],['= 10 units (0.1 mL)',false]);
  dose.value='';jabController.refreshVialUnits(form,sema,original);assert.match(output.textContent,/^Logged: 0\.25\s*mg = 10 units \(0\.1 mL\)$/);
});

// The app's own routes for one person in Europe/Copenhagen, with the clock at 14:00.
async function appCase(t) {
  const DB=database();t.after(()=>DB.close());
  const app=createApp({authenticate:async()=>({email:'dose-prefill@example.test',verified:true}),now:()=>NOW});
  const call=async(path,method='GET',body)=>{
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{DB});
    return {status:response.status,data:await response.json()};
  };
  await call('settings','PUT',{timezone:ZONE,time_format:'24'});
  return {DB,call,stored:id=>DB.sqlite.prepare('SELECT dose,typeof(dose) AS kind FROM jabs WHERE id=?').get(id).dose};
}
// openJab as app.js runs it for Edit dose (as in test/edit-dose.test.mjs), submitting the
// fields exactly as the form shows them: nothing typed. locale stands for the device's.
function openEdit(t,data,id,{locale,reply=async()=>({})}={}) {
  const requests=[],jab=data.jabs.find(j=>j.id===id),render=(d,o)=>renderJabForm(d,{...o,locale}),html=render(data,{jab,now:NOW});
  const field=name=>html.match(new RegExp(`name="${name}" type="[a-z]+" required value="([^"]*)"`))[1];
  const values={date:field('date'),time:field('time'),timezone:ZONE,fold:'reject',medication_id:jab.brand_id??jab.custom_id,dose:doseValue(html),site_id:jab.site_id??'',notes:jab.notes??'',vial_id:jab.vial_id??''};
  const node=(extra={})=>({hidden:false,disabled:false,textContent:'',innerHTML:'',dataset:{},attributes:{},listeners:{},
    setAttribute(k,v){this.attributes[k]=String(v);},getAttribute(k){return this.attributes[k]??null;},removeAttribute(k){delete this.attributes[k];},
    insertAdjacentHTML(){},addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);},focus(){},...extra});
  const button=node(),error=node(),handlers={},form={values,dataset:{},addEventListener(type,fn){(handlers[type]??=[]).push(fn);},
    fire(type,event={}){let result;for(const fn of handlers[type]??[])result=fn({target:form,...event});return result;},
    querySelector:s=>({'[type="submit"]':button,'#jab-error':error,'.time-input input':node(),'[data-clock-question]':node()}[s]??null),querySelectorAll:()=>[]};
  const dialog=node({open:false,showModal(){this.open=true;},close(){this.open=false;for(const fn of this.listeners.close??[])fn();},querySelector:s=>s==='form'?form:node()});
  class FormDataDouble{constructor(f){this.values=Object.entries(f.values);}getAll(){return [];}[Symbol.iterator](){return this.values[Symbol.iterator]();}}
  const old=globalThis.FormData;globalThis.FormData=FormDataDouble;t.after(()=>{globalThis.FormData=old;});
  const api=async(path,method='GET',body)=>{requests.push([path,method,body]);return reply(path,method,body);};
  const context=createContext({viewer:{followed:false,interactive:true},dataGeneration:0,deletionComplete:false,data,dialogRoot:{innerHTML:'',contains:()=>true},document:{querySelector:()=>dialog},
    Date:class extends Date{static now(){return NOW;}},renderJabForm:render,renderJabSite,renderJabPain,updateDoseLabels,medicationUnit,customDoseUnit,logsUI,parseDecimal,FormData:FormDataDouble,
    jabController:{...jabController,bindSiteManagement(){},bindSupplyManagement(){}},entryTime:{...entryTime,bindTimeFields(){}},api,dueApi:api,load:async()=>{},message(){},draw(){},session:{status:'ready'},
    setInterval(){return 1;},clearInterval(){},location:{hash:'#jabs'},confirm:()=>true,id,i18nOf});
  const source=read('../public/app.js'),start=source.indexOf('function openJab('),end=source.indexOf('\nfunction ',start+1);
  runInContext(source.slice(start,end),context);runInContext('openJab(id)',context);
  return {values,error,dialog,requests,submit:()=>form.fire('submit',{preventDefault(){},currentTarget:form})};
}
test('454a an untouched Edit dose saves exactly the stored dose, in either decimal mark, through the server',async t=>{
  const h=await appCase(t);
  for(const dose of [0.125,2.5,0.25,2.3456789,0.000001,7]){
    const created=await h.call('jabs','POST',{medication_id:'mounjaro',occurred_at:'2026-11-21T08:10:00.000Z',timezone:ZONE,dose,site_id:'site-1',notes:''});
    assert.equal(created.status,201,JSON.stringify(created.data));const id=created.data.id;
    for(const locale of ['en-GB','da-DK']){
      const data=(await h.call('bootstrap')).data;
      const e=openEdit(t,data,id,{locale,reply:async(path,method,body)=>{const r=await h.call(path,method,body);if(r.status>=400)throw new Error(r.data.error);return r.data;}});
      assert.equal(e.values.dose,decimalText(dose,decimalMark(locale)),`${dose} ${locale}`);
      await e.submit();assert.equal(e.error.textContent,'',`${dose} ${locale}`);assert.equal(e.dialog.open,false);
      assert.equal(e.requests.length,1);assert.equal(e.requests[0][1],'PUT');assert.equal(e.requests[0][2].dose,dose,'the payload is the stored number');
      assert.equal(h.stored(id),dose,`stored ${dose} after ${locale}`);
    }
  }
  // The rule holds for every stored number: the shown text reads back to the same number.
  for(const dose of [0.1,0.3,1/3,0.30000000000000004,123.456,1e-6,99.99])for(const mark of ['.',','])assert.equal(parseDecimal(decimalText(dose,mark),{min:.000001}),dose,`${dose} ${mark}`);
});
test('454a an untouched Edit dose of an IU medicine sends its own IU amount',async t=>{
  const {data,jab}=iuFixture();
  for(const locale of ['en-GB','da-DK']){
    const e=openEdit(t,data,jab.id,{locale});assert.equal(e.values.dose,'250');await e.submit();
    assert.equal(e.requests.length,1);assert.deepEqual([e.requests[0][2].dose,e.requests[0][2].dose_unit,e.requests[0][2].medication_id],[250,'IU',jab.custom_id]);
  }
});

// Two brands of one substance, a custom medicine, a dose logged ahead and a tie, all on Sat 28 Nov.
function choicesFixture() {
  const data=semaglutideFixture(),custom={id:'sample-own',name:'Own medicine',route:'Injection',halfLife:24,tmax:4,F:1,dose_unit:'IU',custom:true};
  data.substances=[...data.substances,custom];data.choices=[...data.choices,{...custom,substance_id:custom.id}];
  const jab=(id,at,medication,dose,extra={})=>({id,user_id:'synthetic-review',occurred_at:new Date(at).toISOString(),timezone:ZONE,substance_id:medication==='sample-own'?null:'semaglutide',
    brand_id:medication==='sample-own'?null:medication,custom_id:medication==='sample-own'?medication:null,dose,site_id:'site-1',pain:null,notes:'',vial_id:null,...extra});
  data.jabs.push(jab('ozempic-1',Date.parse('2026-11-20T09:00:00+01:00'),'ozempic',1),jab('ozempic-2',Date.parse('2026-11-27T09:00:00+01:00'),'ozempic',1.7),
    jab('own-1',Date.parse('2026-11-25T20:00:00+01:00'),'sample-own',250),jab('own-2',Date.parse('2026-11-26T20:00:00+01:00'),'sample-own',300),
    // Logged ahead, 20 minutes after now: not yet an earlier dose.
    jab('sema-ahead',NOW+20*MINUTE,'semaglutide',0.75,{vial_id:VIAL_ID}));
  return data;
}
test('456b a new Log dose starts from the last amount of the exact medicine; none means empty',()=>{
  const data=choicesFixture();
  assert.deepEqual(['semaglutide','ozempic','sample-own','wegovy','mounjaro',''].map(m=>lastAmount(data,m,NOW,'en-GB')),['0.5','1.7','300','','','']);
  assert.deepEqual(['semaglutide','ozempic','sample-own'].map(m=>lastAmount(data,m,NOW,'da-DK')),['0,5','1,7','300']);
  // The form opens with the medicine of the latest dose (Ozempic, Fri 27 Nov) and its amount.
  const html=renderJabForm(data,{now:NOW,locale:'da-DK'});assert.match(html,/<option value="ozempic" selected>/);assert.equal(doseValue(html),'1,7');
  // Only doses at or before now count: at 14:30 the dose logged ahead is the last one.
  assert.equal(lastAmount(data,'semaglutide',NOW+30*MINUTE,'en-GB'),'0.75');
  // Before any dose of anything, there is no medicine and no amount.
  const first=renderJabForm(firstDoseFixture(),{now:NOW});assert.equal(doseValue(first),null);assert.doesNotMatch(first.match(/<select name="medication_id"[\s\S]*?<\/select>/)[0],/ selected/);
  // From a date in the day view the amount is still the last one up to now.
  assert.equal(doseValue(renderJabForm(semaglutideFixture(),{now:NOW,date:'2026-11-26'})),'0.5');
  // The vial line follows the amount it opens with: 0.5 mg is 0.2 mL, 20 units.
  assert.match(vialLine(renderJabForm(semaglutideFixture(),{now:NOW})),/aria-live="polite">= 20 units \(0\.2 mL\)<\/p>$/);
});
test('456b the last dose is chosen as Used supplies chooses it: latest at or before now, ties by id',()=>{
  const data=choicesFixture();
  data.vials.push({id:'needles',type:'Other',name:'Needles',pieces:100,active:1},{id:'swabs',type:'Other',name:'Swabs',pieces:100,active:1});
  // Two Ozempic doses at the same instant: the later id is the last one, for both rules.
  const tie=Date.parse('2026-11-27T09:00:00+01:00');
  data.jabs.push({...data.jabs.find(j=>j.id==='ozempic-2'),id:'ozempic-3',dose:2.25});
  data.jab_supply_uses=[{jab_id:'ozempic-2',supply_id:'needles'},{jab_id:'ozempic-3',supply_id:'swabs'},{jab_id:'own-2',supply_id:'needles'}];
  for(const medication of ['ozempic','semaglutide','sample-own','wegovy']){
    const last=lastJab(data,medication,NOW);
    assert.deepEqual(preferredOtherSupplies(data,medication,NOW),last?usedSupplyIds(data,last.id):[],medication);
  }
  assert.equal(lastJab(data,'ozempic',NOW).id,'ozempic-3');assert.equal(Date.parse(lastJab(data,'ozempic',NOW).occurred_at),tie);assert.equal(lastAmount(data,'ozempic',NOW,'en-GB'),'2.25');
  assert.equal(lastJab(data,'wegovy',NOW),null);
});

// The amount and medicine fields as the browser runs them: listeners per event, events carrying their target.
function fieldsDouble(medication,dose) {
  const node=value=>({value,listeners:{},addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);},fire(type){for(const fn of this.listeners[type]??[])fn({target:this});}});
  const fields={'[name="medication_id"]':node(medication),'[name="dose"]':node(dose)};
  const root={querySelector:s=>fields[s]??null},medicine=fields['[name="medication_id"]'],amount=fields['[name="dose"]'];
  return {root,amount,choose(id){medicine.value=id;medicine.fire('input');medicine.fire('change');},type(text){amount.value=text;amount.fire('input');}};
}
test('456b changing the medicine before typing follows it; once an amount is typed it is never overwritten',()=>{
  const data=choicesFixture(),html=renderJabForm(data,{now:NOW});
  const f=fieldsDouble('ozempic',doseValue(html));followLastAmount(f.root,data,{now:()=>NOW,locale:'en-GB'});
  assert.equal(f.amount.value,'1.7','as it opens');
  f.choose('semaglutide');assert.equal(f.amount.value,'0.5');
  f.choose('wegovy');assert.equal(f.amount.value,'','no earlier Wegovy dose');
  f.choose('sample-own');assert.equal(f.amount.value,'300');
  f.type('320');f.choose('ozempic');assert.equal(f.amount.value,'320','typed');
  f.choose('wegovy');assert.equal(f.amount.value,'320');
  // Typing and clearing the field also counts as typed: it stays empty.
  const cleared=fieldsDouble('ozempic','1.7');followLastAmount(cleared.root,data,{now:()=>NOW,locale:'en-GB'});
  cleared.type('');cleared.choose('semaglutide');assert.equal(cleared.amount.value,'');
  // In the app: the device's decimal mark, the live clock, and only for a new Log dose.
  const comma=fieldsDouble('ozempic','1,7');followLastAmount(comma.root,data,{now:()=>NOW,locale:'da-DK'});comma.choose('semaglutide');assert.equal(comma.amount.value,'0,5');
  const source=read('../public/app.js'),open=source.slice(source.indexOf('function openJab('),source.indexOf('\nfunction ',source.indexOf('function openJab(')+1));
  assert.equal(open.match(/followLastAmount/g).length,1);
  const branch=open.slice(open.indexOf('if(!original&&!occurrence){'),open.indexOf('}else{',open.indexOf('if(!original&&!occurrence){')));
  assert.ok(branch.includes('jabController.followLastAmount(dialog,data,{current});'),'bound for a new Log dose only, not for Edit dose or a planned dose');
  // Like every handler of the dialog, it does nothing once the viewed data was cleared (sign-out, account switch).
  let live=true;const stale=fieldsDouble('ozempic','1.7');followLastAmount(stale.root,data,{now:()=>NOW,locale:'en-GB',current:()=>live});
  live=false;stale.choose('semaglutide');assert.equal(stale.amount.value,'1.7');live=true;stale.choose('semaglutide');assert.equal(stale.amount.value,'0.5');
});
test('456b logging a planned dose keeps the plan\'s amount, whatever the last dose (462a: in the device decimal mark)',()=>{
  const data=saturdayFixture(),o=plannedOccurrence(data,'2026-11-28');
  // The person's last Mounjaro dose differs from the plan's 5 mg.
  data.jabs.find(j=>j.id==='sample-dose-2026-11-21').dose=4.5;assert.equal(lastAmount(data,'mounjaro',NOW,'en-GB'),'4.5');assert.equal(o.dose,5);
  for(const occurrence of [o,{...o,dose:2.5}]){
    const html=renderJabForm(data,{occurrence,now:NOW,locale:'en-GB'});assert.equal(doseValue(html),String(occurrence.dose));
    // planned-decimal-1 (462a): only the amount's decimal mark follows the device, as in Edit dose.
    const comma=renderJabForm(data,{occurrence,now:NOW,locale:'da-DK'});assert.equal(doseValue(comma),String(occurrence.dose).replace('.',','));
    assert.equal(comma.replace(doseInput(comma),()=>doseInput(html)),html,'nothing else differs');
    assert.match(html,/Mark as taken\. Filled from your plan/);
  }
  // The due card's Taken writes the plan's amount itself (due-ui.js), not the last one.
  assert.match(read('../public/lib/due-ui.js'),/dose:o\.dose/);
});
test('dose-prefill-1: a new plan\'s dose fields stay empty; the catalog, API and new plans offer no amounts',()=>{
  const data=semaglutideFixture();
  for(const options of [{now:NOW},{now:NOW,date:'2026-11-30'},{now:NOW,rule:'single',date:'2026-11-30'},{now:NOW,locale:'da-DK'}]){
    const html=renderPlanEditor(data,options),inputs=html.match(/<input[^>]*name="(?:dose|step_dose)"[^>]*>/g);
    assert.equal(inputs.length,1);assert.doesNotMatch(inputs[0],/\s(?:value|placeholder|list)=/);
  }
  assert.doesNotMatch(stepRow('','','mg'),/name="step_dose"[^>]*\svalue=/);
  // Edit plan still opens with its own saved amounts (375a).
  const plan={id:'sample-plan',medication_id:'semaglutide',rule:'interval',interval_days:7,local_time:'09:00',timezone:ZONE,start_date:'2026-11-28',dose:0.5,steps:[]};
  assert.match(renderPlanEditor({...data,plans:[plan]},{plan,now:NOW,locale:'da-DK'}),/name="dose"[^>]*value="0,5"/);
  // The fill reuses Edit plan's helpers; no other number formatting was added to the jab dialog.
  const render=read('../public/lib/render.js'),controller=read('../public/lib/jab-controller.js');
  assert.match(render,/jab \? decimalText\(jab\.dose,decimalMark\(locale\)\) : lastAmount\(data,medId,now,locale\)/);
  assert.match(controller,/export const lastAmount=\(data,medication,now,locale\)=>decimalText\(lastJab\(data,medication,now\)\?\.dose,decimalMark\(locale\)\);/);
  for(const source of [render,controller])assert.doesNotMatch(source,/toLocaleString|toFixed\([^)]*\)\.replace|NumberFormat\([^)]*locale/);
});

test('dose-prefill-1: no generated page gives a dose field two amounts (preview builders that enter an amount replace the filled one)',()=>{
  let fields=0;
  for(const folder of ['../../preview/','../../previews/']){
    const root=new URL(folder,import.meta.url);
    for(const name of readdirSync(root,{recursive:true}).filter(n=>n.endsWith('.html'))){
      for(const input of read(folder+name).match(/<input\b[^>]*\bname="(?:dose|step_dose)"[^>]*>/g)??[]){fields++;assert.ok((input.match(/\svalue=/g)??[]).length<=1,`${folder}${name}: ${input}`);}
    }
  }
  assert.ok(fields>=50,`${fields} dose fields scanned`);
});

test('dose-prefill-1 review pages: names, widths, themes, one h1, no form, script or vh units, 14:00 captions and the states asked for',()=>{
  const frames={'01-edit-dose-prefilled-phone':[390,'light'],'02-edit-dose-prefilled-comma-dark':[390,'dark'],'03-log-dose-last-amount-phone':[390,'light'],'04-log-dose-first-dose-phone':[360,'light']};
  assert.deepEqual(DOSE_PREFILL_PAGES,Object.keys(frames));
  const pages={};
  for(const [name,[width,theme]] of Object.entries(frames)){
    const html=read(`../../previews/${name}.html`);pages[name]=html.split('<body>')[1];
    assert.ok(html.includes(`--preview-width:${width}px`),name);assert.ok(html.includes(`<html lang="en" data-theme="${theme}">`),name);
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.doesNotMatch(html,/<form\b|<script\b|\d(?:[dsl]?vh|vmin|vmax)\b/,name);
    assert.match(pages[name],/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · \d+ px · Sat 28 Nov 2026, 14:00 · /,name);
    for(const [,weekday,day,month] of html.matchAll(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d{1,2}) (Oct|Nov|Dec)\b/g)){
      const date=new Date(`2026-${{Oct:'10',Nov:'11',Dec:'12'}[month]}-${day.padStart(2,'0')}T12:00:00Z`);
      assert.equal(new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'}).format(date),weekday,`${name}: ${weekday} ${day} ${month}`);
    }
    // Quiet: no new line in the dialog, and no plan line outside a planned dose.
    assert.doesNotMatch(pages[name].slice(pages[name].indexOf('<dialog')),/Filled from|last amount|last dose|Mark as taken|suggest/i,name);
  }
  const [editVial,editComma,logLast,logFirst]=Object.values(pages);
  for(const page of [editVial,editComma])assert.match(page,/<h2 id="dialog-title">Edit dose<\/h2>[\s\S]*type="submit">Save changes<\/button>/);
  for(const page of [logLast,logFirst])assert.match(page,/<h2 id="dialog-title">Log dose<\/h2>[\s\S]*type="submit">Log dose<\/button>/);
  assert.ok(editVial.includes('<option value="semaglutide" selected>Semaglutide</option>')&&editVial.includes('name="date" type="date" required value="2026-11-14"'));
  assert.ok(editVial.includes('<label>Dose (mg)<input type="text" inputmode="decimal" name="dose" required autocomplete="off" value="0.25"></label>'));
  assert.ok(editVial.includes('<p class="fine" data-vial-units title="U-100 syringe scale" aria-live="polite">= 10 units (0.1 mL)</p>'));
  assert.ok(editComma.includes('<option value="mounjaro" selected>Mounjaro</option>')&&editComma.includes('name="date" type="date" required value="2026-10-24"'));
  assert.ok(editComma.includes('name="dose" required autocomplete="off" value="2,5">'));assert.match(editComma,/decimal comma/);
  assert.ok(logLast.includes('<option value="semaglutide" selected>Semaglutide</option>')&&logLast.includes('name="dose" required autocomplete="off" value="0.5">'));
  assert.ok(logLast.includes('aria-live="polite">= 20 units (0.2 mL)</p>'));
  assert.ok(logFirst.includes('<option value="mounjaro" selected>Mounjaro</option>')&&logFirst.includes('name="dose" required autocomplete="off">'));
  assert.equal((logFirst.match(/ selected>/g)??[]).length,(renderJabForm(firstDoseFixture(),{now:NOW}).match(/ selected>/g)??[]).length+1,'only the chosen medicine differs from the form as it opens');
});

// dose-entry-1 (Glemway/CagriSema step 3, PLAN CP4). The switch is on as in CP3's tests (createApp
// combinationEnabled): CagriSema and Glemway are two entries of one product, semaglutide and cagrilintide.
// A dose of 1.7 is 1.7 mg of each, shown as on the pen, never summed. No amount is ever suggested.
const PAIR=['semaglutide','cagrilintide'],NBSP=' ';
const COMBO_DOSES=[['cagrisema','2026-11-14T08:00:00.000Z',1],['glemway','2026-11-21T08:00:00.000Z',1.7],['wegovy','2026-11-27T08:00:00.000Z',2.4]];
async function comboData(t,doses=COMBO_DOSES) {
  const DB=database();t.after(()=>DB.close());
  const app=createApp({authenticate:async()=>({email:'dose-entry@example.test',verified:true}),now:()=>NOW,combinationEnabled:true});
  // dose-enable-1: as the app calls (session.js), with its capability header.
  const call=async(path,method='GET',body)=>{
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),'X-Peakfade-Capabilities':'combination-1'},body:body?JSON.stringify(body):undefined}),{DB});
    return {status:response.status,data:await response.json()};
  };
  await call('settings','PUT',{timezone:ZONE,time_format:'24'});
  for(const [medication_id,occurred_at,dose] of doses){const made=await call('jabs','POST',{medication_id,occurred_at,timezone:ZONE,dose,site_id:null,notes:''});assert.equal(made.status,201,JSON.stringify(made.data));}
  return (await call('bootstrap')).data;
}
const only=(data,keep)=>({...data,jabs:data.jabs.filter(j=>keep(medicationOf(j)))});
test('dose-entry-1 (switch on): a combination\'s own last amount fills it, from either of its entries; a product of one substance never fills it, nor the reverse',async t=>{
  const data=await comboData(t),combined=id=>!!doseComponents(data,id).length;
  assert.deepEqual(Object.fromEntries(data.choices.filter(m=>m.components).map(m=>[m.id,m.components])),{cagrisema:PAIR,glemway:PAIR});
  assert.deepEqual(['glemway','cagrisema','wegovy','semaglutide','ozempic'].map(id=>doseComponents(data,id)),[PAIR,PAIR,[],[],[]]);
  assert.deepEqual([['glemway','cagrisema'],['cagrisema','glemway'],['glemway','glemway'],['wegovy','wegovy'],['glemway','wegovy'],['wegovy','cagrisema'],['wegovy','semaglutide'],['ozempic','wegovy']].map(([a,b])=>sameProduct(data,a,b)),[true,true,true,true,false,false,false,false]);
  // Glemway's 1.7 is the product's latest dose, so CagriSema opens with it too; Wegovy keeps its own 2.4.
  const ids=['glemway','cagrisema','wegovy','semaglutide','ozempic'];
  assert.deepEqual(ids.map(id=>lastAmount(data,id,NOW,'en-GB')),['1.7','1.7','2.4','','']);
  assert.deepEqual(ids.map(id=>lastAmount(data,id,NOW,'da-DK')),['1,7','1,7','2,4','','']);
  assert.equal(medicationOf(lastJab(data,'cagrisema',NOW)),'glemway');
  // A first combination dose starts empty, however many semaglutide doses came before; the reverse too.
  assert.deepEqual(ids.map(id=>lastAmount(only(data,id=>!combined(id)),id,NOW,'en-GB')),['','','2.4','','']);
  assert.deepEqual(ids.map(id=>lastAmount(only(data,combined),id,NOW,'en-GB')),['1.7','1.7','','','']);
  // Only doses at or before now count, as for every medicine (456b).
  const ahead={...data.jabs.find(j=>medicationOf(j)==='glemway'),id:'combination-ahead',occurred_at:new Date(NOW+20*MINUTE).toISOString(),dose:2.4,brand_id:'cagrisema'};
  const later={...data,jabs:[...data.jabs,ahead]};
  assert.equal(lastAmount(later,'glemway',NOW,'en-GB'),'1.7');assert.equal(lastAmount(later,'glemway',NOW+30*MINUTE,'en-GB'),'2.4');
  // Used supplies still follows the exact entry (supplies by composition are a later step).
  assert.deepEqual(preferredOtherSupplies(data,'cagrisema',NOW),[]);
});

test('dose-entry-1 (switch on): Log dose and Edit dose of CagriSema or Glemway ask for the dose of each ingredient, "= 1.7 mg/1.7 mg" under it, every digit in the device mark',async t=>{
  const data=await comboData(t),combos=only(data,id=>id!=='wegovy');
  const field=(value,preview)=>`<label data-dose-each="semaglutide cagrilintide">Dose of each ingredient (mg)<input type="text" inputmode="decimal" name="dose" required autocomplete="off"${value===null?'':` value="${value}"`}></label><p class="fine" data-dose-each-preview aria-live="polite"${preview?'':' hidden'}>${preview}</p>`;
  for(const [locale,one,mg17]of [['en-GB','1','1.7'],['da-DK','1','1,7']]){
    // A new Log dose opens with the latest dose's medicine, Glemway, and its own amount.
    const log=renderJabForm(combos,{now:NOW,locale});
    assert.match(log,/<option value="glemway" selected>Glemway<\/option>/);assert.ok(log.includes(field(mg17,`= ${mg17}${NBSP}mg/${mg17}${NBSP}mg`)),locale);
    // Edit dose: the dose's own amount and entry.
    const cagri=combos.jabs.find(j=>medicationOf(j)==='cagrisema'),saved=renderJabForm(combos,{jab:cagri,now:NOW,locale});
    assert.match(saved,/<option value="cagrisema" selected>CagriSema<\/option>/);assert.ok(saved.includes(field(one,`= ${one}${NBSP}mg/${one}${NBSP}mg`)),locale);
    // Every digit is kept, also past the 3 decimals the Logbook shows.
    const exact={...cagri,dose:0.0625},many=renderJabForm({...combos,jabs:combos.jabs.map(j=>j.id===exact.id?exact:j)},{jab:exact,now:NOW,locale}),digits=locale==='da-DK'?'0,0625':'0.0625';
    assert.ok(many.includes(field(digits,`= ${digits}${NBSP}mg/${digits}${NBSP}mg`)),locale);
    // No strength list, suggestion or hint on any of these fields.
    for(const html of [log,saved,many])assert.doesNotMatch(html,/<datalist|\slist=|name="dose"[^>]*placeholder=|suggest|recommend/i,locale);
  }
  // A product of one substance keeps its label and gets no preview, also with the switch on.
  for(const html of [renderJabForm(only(data,id=>id==='wegovy'),{now:NOW}),edit(data,data.jabs.find(j=>medicationOf(j)==='wegovy').id,'da-DK')]){
    assert.ok(html.includes('<label>Dose (mg)<input type="text" inputmode="decimal" name="dose" required autocomplete="off" value="2'),html.match(/<label>Dose[^]*?<\/label>/)?.[0]);
    assert.doesNotMatch(html,/data-dose-each|each ingredient/);
  }
});

// The real app.js in mini-dom.mjs against the real server (test/amount-app.mjs), loaded only here: it sets the device locale.
test('dose-entry-1 (switch on): switching between Wegovy and CagriSema/Glemway in Log dose and Edit dose relabels and rechecks the amount, both ways, on a point and a comma device',async t=>{
  const {bootApp,settle}=await import('./amount-app.mjs'),{choose,type}=await import('./mini-dom.mjs');
  const plain=text=>(text??'').replaceAll(NBSP,' '),press=async button=>{button.click();await settle();};
  const each='Dose of each ingredient (mg)',one='Dose (mg)',pair=PAIR.join(' ');
  for(const [locale,mark] of [['en-GB','.'],['da-DK',',']]){
    const m=text=>text.replace('.',mark),ids={};
    const h=await bootApp(t,{locale,app:{combinationEnabled:true},seed:async({call})=>{for(const [medication_id,occurred_at,dose] of COMBO_DOSES)ids[medication_id]=(await call('jabs','POST',{medication_id,occurred_at,timezone:ZONE,dose,site_id:null,notes:''})).data.id;}});
    await press(h.$('[data-action="log"]'));
    let form=h.$('#jab-form'),dose=h.$('[name="dose"]',form),medicine=h.$('[name="medication_id"]',form);
    const state=()=>{const label=dose.closest('label'),preview=h.$('[data-dose-each-preview]',form);return [medicine.value,label.firstChild.nodeValue,label.dataset.doseEach??null,dose.value,preview?(preview.hidden?'hidden':plain(preview.textContent)):null];};
    const pick=async id=>{choose(medicine,id);await settle();};
    // It opens with the latest dose's medicine, Wegovy, as before.
    assert.deepEqual(state(),['wegovy',one,null,m('2.4'),null],locale);
    // Untyped, each medicine brings its own product's last amount: CagriSema and Glemway are one product.
    await pick('glemway');assert.deepEqual(state(),['glemway',each,pair,m('1.7'),`= ${m('1.7')} mg/${m('1.7')} mg`],locale);
    await pick('cagrisema');assert.deepEqual(state(),['cagrisema',each,pair,m('1.7'),`= ${m('1.7')} mg/${m('1.7')} mg`],locale);
    await pick('semaglutide');assert.deepEqual(state(),['semaglutide',one,null,'',null],locale);
    await pick('wegovy');assert.deepEqual(state(),['wegovy',one,null,m('2.4'),null],locale);
    // A typed amount is rechecked (emptied) on a switch to a combination, though the unit is the same.
    type(dose,m('2.5'));await pick('glemway');assert.deepEqual(state(),['glemway',each,pair,'','hidden'],locale);
    // The preview follows the typing, with the digits and the mark as typed, whichever the device's.
    type(dose,'1,70');assert.deepEqual(state().slice(3),['1,70','= 1,70 mg/1,70 mg'],locale);
    type(dose,'0.0625');assert.deepEqual(state().slice(3),['0.0625','= 0.0625 mg/0.0625 mg'],locale);
    // Between the two entries of one product the amount stays.
    await pick('cagrisema');assert.deepEqual(state(),['cagrisema',each,pair,'0.0625','= 0.0625 mg/0.0625 mg'],locale);
    // Back to a product of one substance: emptied again, the plain label, no preview.
    await pick('ozempic');assert.deepEqual(state(),['ozempic',one,null,'',null],locale);
    // An amount with two readings shows no preview until it is answered.
    await pick('glemway');type(dose,'1.250');assert.equal(state()[4],'hidden',locale);
    dose.blur();await settle();h.$('[data-amount-choice="1"]',form).click();await settle();
    assert.deepEqual(state().slice(3),[m('1.25'),`= ${m('1.25')} mg/${m('1.25')} mg`],locale);
    assert.ok(!form.querySelector('datalist')&&!dose.hasAttribute('list')&&!dose.hasAttribute('placeholder'),'no strength list or hint');
    // Saved as typed: the number, under the entry chosen.
    type(dose,'1,7');await press(h.$('[data-time-now]',form));form.querySelector('[type="submit"]').click();await settle();
    const saved=h.writes().at(-1);assert.deepEqual([saved.path,saved.body.jab.medication_id,saved.body.jab.dose],['add-jab','glemway',1.7],locale);
    // Edit dose of the CagriSema dose: its own amount, the label and the preview; a switch empties it, both ways.
    await press(h.$(`[data-edit="${ids.cagrisema}"]`));form=h.$('#jab-form');dose=h.$('[name="dose"]',form);medicine=h.$('[name="medication_id"]',form);
    assert.deepEqual(state(),['cagrisema',each,pair,'1','= 1 mg/1 mg'],locale);
    await pick('glemway');assert.deepEqual(state(),['glemway',each,pair,'1','= 1 mg/1 mg'],locale);
    await pick('wegovy');assert.deepEqual(state(),['wegovy',one,null,'',null],locale);
    type(dose,m('2.4'));await pick('cagrisema');assert.deepEqual(state(),['cagrisema',each,pair,'','hidden'],locale);
    form.closest('dialog').close();await settle();
    await press(h.$(`[data-edit="${ids.wegovy}"]`));form=h.$('#jab-form');dose=h.$('[name="dose"]',form);medicine=h.$('[name="medication_id"]',form);
    assert.deepEqual(state(),['wegovy',one,null,m('2.4'),null],locale);await pick('glemway');assert.deepEqual(state(),['glemway',each,pair,'','hidden'],locale);
    form.closest('dialog').close();await settle();
  }
  // With the switch off nobody sees anything new: no combination to choose, the same label. dose-enable-1: off explicitly,
  // as the deployed switch is on (a rollback).
  const off=await bootApp(t,{app:{combinationEnabled:false},seed:async({call})=>{await call('jabs','POST',{medication_id:'wegovy',occurred_at:'2026-11-27T08:00:00.000Z',timezone:ZONE,dose:2.4,site_id:null,notes:''});}});
  await press(off.$('[data-action="log"]'));const form=off.$('#jab-form');
  assert.deepEqual(off.$('[name="medication_id"]',form).options.map(o=>o.value).filter(v=>['glemway','cagrisema'].includes(v)),[]);
  assert.equal(off.$('[name="dose"]',form).closest('label').firstChild.nodeValue,one);assert.ok(!form.querySelector('[data-dose-each],[data-dose-each-preview]'));
});
