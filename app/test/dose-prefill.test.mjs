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
import { preferredOtherSupplies, usedSupplyIds } from '../public/lib/logs.js';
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
