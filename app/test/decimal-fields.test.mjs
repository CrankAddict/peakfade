import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';
import * as plannerUI from '../public/lib/planner-ui.js';
import { decimalMark, decimalText, parseDecimal, supplyPrice } from '../public/lib/decimal.js';
import { renderLogForm, profileSettings, supplyFields, supplyPriceFields } from '../public/lib/logs-ui.js';
import { openLog, profilePayload } from '../public/lib/logs-controller.js';
import { pkFields, customMedicationFields, medicationPayload, renderMedicationDialog, refreshDosePreviews, updateDoseLabels } from '../public/lib/medication-ui.js';
import { renderJabForm } from '../public/lib/render.js';
import { MiniDocument } from './mini-dom.mjs';
import { renderReferenceAdd, renderMedicinesAndLists } from '../public/lib/settings-ui.js';
import { bindReferenceAdd } from '../public/lib/reference-ui.js';
import { REFERENCE } from '../public/lib/reference.js';
import { medicationDialog } from '../public/lib/coach-view.js';
import { settingsPage } from '../public/lib/render.js';
import { setupProfileFields } from '../public/lib/setup.js';
import { renderWellnessForm, wellnessPayload, wellnessValues } from '../public/lib/wellness.js';
import { kgToUnit } from '../public/lib/logs.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { withLogs, plannerFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { coachPlanningFixture } from '../scripts/coach-fixtures.mjs';
import { DECIMAL_FIELDS_PAGES, DECIMAL_FIELDS_NOW as NOW, commaSupplyFixture, commaSettingsFixture } from '../scripts/decimal-fields-previews.mjs';

// decimal-fields-1 (Daniel 467a). Every decimal input that opens with a saved number shows it
// with the device's decimal mark, every digit kept; an untouched field saves the same number.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const ZONE='Europe/Copenhagen',LOCALES=['en-GB','da-DK'],VALUES=[2.5,0.125,84.9,172.5,0.000001];
const decode=text=>text.replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');
// What a browser submits for the first form in the markup, read from the markup alone.
function fields(html) {
  const start=html.indexOf('<form'),form=html.slice(html.indexOf('>',start)+1,html.indexOf('</form>',start)),values={};
  assert.ok(start>=0&&form.length>50,'a form is rendered');
  for(const [,attrs] of form.matchAll(/<input\b([^>]*)>/g)){
    const name=/\bname="([^"]+)"/.exec(attrs)?.[1],type=/\btype="([^"]+)"/.exec(attrs)?.[1]??'text';
    if(!name||/\sdisabled\b/.test(attrs)||['checkbox','radio'].includes(type)&&!/\schecked\b/.test(attrs))continue;
    values[name]=decode(/\svalue="([^"]*)"/.exec(attrs)?.[1]??'');
  }
  for(const [,attrs,name,options] of form.matchAll(/<select\b([^>]*\bname="([^"]+)"[^>]*)>([\s\S]*?)<\/select>/g)){
    if(/\sdisabled\b/.test(attrs))continue;
    const all=[...options.matchAll(/<option\b([^>]*)>([^<]*)/g)],picked=all.find(o=>/\sselected\b/.test(o[1]))??all[0];
    values[name]=decode(/\svalue="([^"]*)"/.exec(picked[1])?.[1]??picked[2]);
  }
  for(const [,name,text] of form.matchAll(/<textarea\b[^>]*\bname="([^"]+)"[^>]*>([^<]*)<\/textarea>/g))values[name]=decode(text);
  return values;
}
const shown=(html,...names)=>names.map(name=>decode(html.match(new RegExp(`<input[^>]*name="${name}"[^>]*\\svalue="([^"]*)"`))[1]));
// The comma page is the point page with only its values changed.
function sameButMark(point,comma,names) {
  let html=comma;
  for(const name of names){
    const tag=new RegExp(`<input[^>]*name="${name}"[^>]*>`),from=comma.match(tag)[0],to=point.match(tag)[0];
    assert.equal(from.replace(/value="[^"]*"/,''),to.replace(/value="[^"]*"/,''),name);
    html=html.replace(from,()=>to);
  }
  assert.notEqual(comma,point);assert.equal(html,point);
}

test('467a the existing helpers moved to decimal.js; planner-ui still exports the same two functions',()=>{
  assert.equal(plannerUI.decimalMark,decimalMark);assert.equal(plannerUI.decimalText,decimalText);
  assert.deepEqual(['da-DK','en-GB','not a locale!'].map(decimalMark),[',','.','.']);
  for(const [value,dot,comma] of [[2.5,'2.5','2,5'],[0.125,'0.125','0,125'],[84.9,'84.9','84,9'],[172.5,'172.5','172,5'],[0.000001,'0.000001','0,000001'],[1/3,'0.3333333333333333','0,3333333333333333'],[1e-7,'1e-7','1e-7'],[1.5e-7,'1.5e-7','1,5e-7'],[1e5,'100000','100000'],[0,'0','0']]){
    assert.equal(decimalText(value,decimalMark('en-GB')),dot);assert.equal(decimalText(value,decimalMark('da-DK')),comma);
    for(const text of [dot,comma])assert.equal(parseDecimal(text),value,text);
  }
  for(const value of [null,undefined,NaN,''])assert.equal(decimalText(value,','),'');
});

test('467a Edit supply fills amounts and price with the device mark, for vials, pens, packs and IU',()=>{
  const data=withLogs(plannerFixture(true)),form=(item,locale)=>renderLogForm('vial',data,{item,now:FIXTURE_NOW,locale});
  const vial={...data.vials[1],total_mg:2.5,total_ml:0.125,price:'300.50',currency:'DKK',price_order:1};
  assert.deepEqual(shown(form(vial,'da-DK'),'total_mg','total_ml','price'),['2,5','0,125','300,50']);
  assert.deepEqual(shown(form(vial,'en-GB'),'total_mg','total_ml','price'),['2.5','0.125','300.50']);
  assert.deepEqual(shown(form(vial),'total_mg','total_ml','price'),[2.5,0.125].map(v=>decimalText(v,decimalMark())).concat('300.50'.replace('.',decimalMark())));
  sameButMark(form(vial,'en-GB'),form(vial,'da-DK'),['total_mg','total_ml','price']);
  // The readout is text outside an input: the same strength, in the app's own format.
  for(const locale of LOCALES)assert.match(form(vial,locale),/<p id="strength-readout" aria-live="polite">Strength: 20\s*mg\/mL<\/p>/,locale);
  const pack={id:'p',type:'Pack',name:'',active:1,brand_id:'rybelsus-3-7-14',tablets_per_pack:30,mg_per_tablet:0.000001,price:null,currency:null};
  assert.deepEqual(shown(form(pack,'da-DK'),'tablets_per_pack','mg_per_tablet','price'),['30','0,000001','']);
  sameButMark(form(pack,'en-GB'),form(pack,'da-DK'),['mg_per_tablet']);
  data.choices=[...data.choices,{id:'iu',name:'IU medicine',custom:true,dose_unit:'IU',route:'Injection'}];
  const iu={id:'i',type:'Vial',name:'',active:1,custom_id:'iu',dose_unit:'IU',total_iu:172.5,total_ml:2.5};
  assert.deepEqual(shown(form(iu,'da-DK'),'total_iu','total_ml'),['172,5','2,5']);
  // The price stays the stored two-place text: no digit passes through a floating-point number.
  const exact='12345678901234567.89',text=shown(form({...vial,price:exact},'da-DK'),'price')[0];
  assert.equal(text,'12345678901234567,89');assert.deepEqual(supplyPrice(text,'DKK'),{price:exact,currency:'DKK'});
  // Left as they were: an empty new supply, whole pieces and How many.
  for(const locale of LOCALES)assert.deepEqual(shown(renderLogForm('vial',data,{now:FIXTURE_NOW,supplyType:'Vial',locale}),'total_mg','total_ml','price','how_many'),['','','','1'],locale);
  const other={id:'o',type:'Other',name:'Needles',pieces:100,active:1};
  assert.equal(form(other,'da-DK'),form(other,'en-GB'));assert.match(form(other,'da-DK'),/name="pieces" type="number" inputmode="numeric"[^>]*value="100"/);
});

test('467a Edit weight and Manual correction fill kg and lb with the device mark; the quick form stays empty',()=>{
  const data=withLogs(plannerFixture()),item={...data.weights[0],kg:84.9};
  const form=(options,unit='kg')=>renderLogForm('weight',{...data,settings:{...data.settings,weight_unit:unit}},{now:FIXTURE_NOW,...options});
  assert.deepEqual(LOCALES.map(locale=>shown(form({item,locale}),'weight')[0]),['84.9','84,9']);
  sameButMark(form({item,locale:'en-GB'}),form({item,locale:'da-DK'}),['weight']);
  assert.equal(shown(form({item}),'weight')[0],decimalText(84.9,decimalMark()));
  const lb=String(kgToUnit(84.9,'lb'));assert.match(lb,/^187\.1724\d+$/);
  assert.deepEqual(LOCALES.map(locale=>shown(form({item,locale},'lb'),'weight')[0]),[lb,lb.replace('.',',')]);
  const imported={...item,daily_metric:true};assert.match(form({item:imported,locale:'da-DK'}),/<h2 id="log-title">Manual correction<\/h2>[\s\S]*name="weight"[^>]*value="84,9"/);
  // Examples are not filled numbers: the quick form is empty with the same placeholder.
  assert.equal(form({quick:true,locale:'da-DK'}),form({quick:true,locale:'en-GB'}));assert.match(form({quick:true,locale:'da-DK'}),/name="weight"[^>]*value="" placeholder="e\.g\. 84\.9"/);
  for(const unit of ['kg','lb'])assert.doesNotMatch(setupProfileFields(unit),/value=/);
});

test('467a Settings height and goal weight use the device mark in kg and lb; whole feet stay as they were',()=>{
  const settings={timezone:ZONE,time_format:'24',weight_unit:'kg',height_cm:172.5,goal_weight_kg:84.9};
  const form=(locale,changes={})=>profileSettings({settings:{...settings,...changes},weights:[]},NOW,locale);
  assert.deepEqual(shown(form('da-DK'),'height_cm','goal_weight'),['172,5','84,9']);assert.deepEqual(shown(form('en-GB'),'height_cm','goal_weight'),['172.5','84.9']);
  assert.deepEqual(shown(profileSettings({settings,weights:[]},NOW),'height_cm','goal_weight'),[172.5,84.9].map(v=>decimalText(v,decimalMark())));
  sameButMark(form('en-GB'),form('da-DK'),['height_cm','goal_weight']);
  const lb={weight_unit:'lb'};
  assert.deepEqual(shown(form('da-DK',lb),'height_feet','height_inches','goal_weight'),['5','7,91','187,2']);assert.deepEqual(shown(form('en-GB',lb),'height_feet','height_inches','goal_weight'),['5','7.91','187.2']);
  for(const unit of ['kg','lb'])for(const locale of LOCALES)assert.deepEqual([...form(locale,{weight_unit:unit,height_cm:null,goal_weight_kg:null}).matchAll(/inputmode="decimal" value="([^"]*)"/g)].map(m=>m[1]),['',''],`${unit} ${locale}`);
  // The Settings page passes the locale on; in the app it is the device's.
  const data=commaSettingsFixture(),page=settingsPage(data,{now:NOW,locale:'da-DK'});
  assert.deepEqual(shown(page,'height_cm','goal_weight'),['172,5','74,5']);assert.match(page,/Latest weight 84\.9\s*kg/);
});

test('467a medicine values use the device mark: custom medicines, models, the coach\'s dialog and a picked reference',()=>{
  const values={halfLife:172.5,tmax:2.5,F:0.125},names=['halfLife','tmax','F'],comma=['172,5','2,5','0,125'],dot=['172.5','2.5','0.125'];
  for(const [locale,expected] of [['da-DK',comma],['en-GB',dot],[undefined,names.map(k=>decimalText(values[k],decimalMark()))]]){
    assert.deepEqual(shown(pkFields(values,false,locale),...names),expected);assert.deepEqual(shown(customMedicationFields({name:'Own',...values},locale),...names),expected);
  }
  sameButMark(customMedicationFields({name:'Own',...values},'en-GB'),customMedicationFields({name:'Own',...values},'da-DK'),names);
  for(const empty of [{},{halfLife:null,tmax:null,F:null}])assert.deepEqual(shown(pkFields(empty,true,'da-DK'),...names),['','','']);
  const custom={id:'custom-preview',name:'Own',route:'Injection',custom:true,source:'',warning:'',...values},data=withLogs(plannerFixture());
  data.substances=[...data.substances,custom];
  const section=id=>html=>html.slice(html.indexOf(`data-id="${id}"`)).split('</form>')[0],medicines=renderMedicinesAndLists(data,{locale:'da-DK'});
  assert.deepEqual(shown(section('custom-preview')(medicines),...names),comma);assert.deepEqual(shown(section('semaglutide')(medicines),...names),['168','48','0,89']);
  // Text outside inputs keeps its format.
  assert.match(medicines,/Defaults: half-life 168 h · peak 48 h · F 0\.89\./);
  const coach=coachPlanningFixture(),shared=coach.substances.find(s=>s.custom);Object.assign(shared,values);
  assert.deepEqual(shown(medicationDialog(coach,shared.id,{locale:'da-DK'}),...names),comma);assert.deepEqual(shown(medicationDialog(coach,shared.id,{locale:'en-GB'}),...names),dot);
  const picked=REFERENCE.find(r=>r.id==='dulaglutide');
  for(const html of [renderReferenceAdd({picked,locale:'da-DK'}),renderMedicationDialog({picked,locale:'da-DK'}),medicationDialog(coach,'',{picked,locale:'da-DK'})])assert.deepEqual(shown(html,...names),['120','48','0,47']);
});

// The live reference picker fills the form's fields by script.
function picker(locale) {
  const node=(extra={})=>({value:'',listeners:{},addEventListener(type,fn){this.listeners[type]=fn;},dispatchEvent(){},focus(){},...extra});
  const inputs=Object.fromEntries(['name','route','dose_unit','halfLife','tmax','F'].map(key=>[key,node()])),input=node(),list=node({querySelectorAll:()=>[]}),search=node({querySelector:s=>({input,ul:list,'[role="status"]':node()}[s])});
  bindReferenceAdd({querySelector:s=>s==='form'?{elements:{namedItem:key=>inputs[key]},querySelector:()=>node()}:search},()=>true,...(locale?[locale]:[]));
  return {pick(query,id){input.value=query;input.listeners.input();list.listeners.click({target:{closest:()=>({dataset:{referenceId:id}})}});return Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.value]));}};
}
test('467a picking a reference fills its numbers with the device mark, and saving them sends the same numbers',()=>{
  for(const entry of REFERENCE.filter(r=>!r.builtIn)){
    for(const locale of [...LOCALES,undefined]){
      const got=picker(locale).pick(entry.name,entry.id),mark=decimalMark(locale);
      assert.deepEqual(got,{name:entry.name,route:entry.route,dose_unit:entry.dose_unit??'mg',halfLife:decimalText(entry.halfLife,mark),tmax:decimalText(entry.tmax,mark),F:decimalText(entry.F,mark)},entry.id);
      assert.deepEqual(medicationPayload(got),{name:entry.name,route:entry.route,dose_unit:entry.dose_unit??'mg',halfLife:entry.halfLife,tmax:entry.tmax,F:entry.F},entry.id);
    }
  }
  assert.equal(picker('da-DK').pick('Trulicity','dulaglutide').F,'0,47');
});

test('467a Edit HRV uses the device mark; resting heart rate and sleep are whole numbers and unchanged',()=>{
  const data=withLogs(plannerFixture()),row=(metric,value,unit)=>({id:metric,metric,value,unit,local_date:'2030-03-13',timezone:ZONE,source_id:'manual',source_kind:'manual',source_label:'Manual',hrv_type:metric==='hrv'?'RMSSD':null});
  const form=(metric,value,unit,locale)=>renderWellnessForm(data,{metric,item:row(metric,value,unit),now:FIXTURE_NOW,locale});
  assert.deepEqual(LOCALES.map(locale=>shown(form('hrv',42.5,'ms',locale),'value')[0]),['42.5','42,5']);sameButMark(form('hrv',42.5,'ms','en-GB'),form('hrv',42.5,'ms','da-DK'),['value']);
  assert.equal(shown(form('hrv',42.5,'ms'),'value')[0],decimalText(42.5,decimalMark()));
  assert.equal(form('resting_hr',60,'bpm','da-DK'),form('resting_hr',60,'bpm','en-GB'));assert.equal(form('sleep_hours',7.5,'h','da-DK'),form('sleep_hours',7.5,'h','en-GB'));
  for(const metric of ['hrv','resting_hr'])assert.equal(shown(renderWellnessForm(data,{metric,now:FIXTURE_NOW,locale:'da-DK'}),'value')[0],'');
});

// openLog as the app runs it, with the DOM reduced to what it touches.
class FormDataDouble{constructor(form){this.values=Object.entries(form.values);}[Symbol.iterator](){return this.values[Symbol.iterator]();}}
function dialogDouble(t,controls={}) {
  const old={document:globalThis.document,FormData:globalThis.FormData};t.after(()=>Object.assign(globalThis,old));
  const node=()=>({textContent:'',innerHTML:'',hidden:false,disabled:false,required:false,addEventListener(){}});
  const error=node(),button=node(),form={values:{},handlers:{},addEventListener(type,fn){this.handlers[type]=fn;},querySelector:s=>s in controls?controls[s]:s==='[role="alert"]'?error:s==='[type="submit"]'?button:s.startsWith('[name=')||s==='#strength-readout'?null:node()};
  const dialog={open:false,listeners:{},showModal(){this.open=true;},close(){this.open=false;},addEventListener(){},querySelector:s=>s==='form'?form:node()};
  Object.assign(globalThis,{document:{querySelector:()=>dialog},FormData:FormDataDouble});
  return {form,dialog,error,node};
}
async function submitLog(t,kind,id,data,html,call) {
  const {form,dialog,error}=dialogDouble(t),requests=[];
  openLog(kind,id,{data,dialogRoot:{innerHTML:'',contains:()=>true},load:async()=>{},message(){},api:async(path,method,body)=>{requests.push([path,method,body]);const r=await call(path,method,body);if(r.status>=400)throw new Error(r.data.error);return r.data;}});
  form.values=fields(html);await form.handlers.submit({preventDefault(){}});
  assert.equal(error.textContent,'');assert.equal(dialog.open,false);assert.equal(requests.length,1);return requests[0];
}
// The app's own routes and SQLite for one person in Europe/Copenhagen, Sat 28 Nov 14:00.
async function serverCase(t) {
  const DB=database();t.after(()=>DB.close());
  const app=createApp({authenticate:async()=>({email:'decimal-fields@example.test',verified:true}),now:()=>NOW});
  const call=async(path,method='GET',body)=>{
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{DB});
    return {status:response.status,data:await response.json()};
  };
  const ok=async(...args)=>{const r=await call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;};
  await ok('settings','PUT',{timezone:ZONE,time_format:'24'});
  const row=(table,id)=>({...DB.sqlite.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id)});
  return {DB,call,ok,row,settings:()=>({...DB.sqlite.prepare('SELECT * FROM settings').get()})};
}

test('467a an untouched supply saves exactly what is stored, in either mark, through the server',async t=>{
  const h=await serverCase(t),iu=(await h.ok('medications','POST',{name:'IU medicine',route:'Injection',halfLife:36,tmax:24,F:.4,dose_unit:'IU'})).id;
  for(const value of VALUES)for(const body of [{type:'Vial',medication_id:'ozempic',total_mg:value,total_ml:2.5,price:'300.5',currency:'DKK'},{type:'Pen',medication_id:'ozempic',total_mg:2.5,total_ml:value,price:'0,01',currency:'€'},
    {type:'Pack',medication_id:'rybelsus',tablets_per_pack:30,mg_per_tablet:value,price:'12345678901234567.89',currency:'kr.'},{type:'Vial',medication_id:iu,total_iu:value,total_ml:0.125}]){
    const id=(await h.ok('vials','POST',{name:'',first_used_override:null,...body})).id,before=h.row('vials',id);
    for(const locale of LOCALES){
      const name=`${value} ${body.type} ${body.medication_id} ${locale}`,data=await h.ok('bootstrap'),item=data.vials.find(v=>v.id===id),html=renderLogForm('vial',data,{item,now:NOW,locale});
      const decimals=[...html.matchAll(/inputmode="decimal"[^>]*\svalue="([^"]*)"/g)].map(m=>m[1]);
      assert.ok(decimals.length>=3,name);assert.ok(decimals.every(text=>!text.includes(locale==='da-DK'?'.':',')),`${name}: ${decimals}`);
      const [path,method,sent]=await submitLog(t,'vial',id,data,html,h.call);
      assert.deepEqual([path,method],['vials/'+id,'PUT'],name);
      for(const key of ['total_mg','total_iu','total_ml','tablets_per_pack','mg_per_tablet'])if(key in body)assert.equal(sent[key],body[key],`${name} ${key}`);
      // Every stored column is the same, the price text and its order included.
      assert.deepEqual(h.row('vials',id),before,name);
    }
  }
});

test('467a an untouched weight saves exactly the stored kg, in kg and lb, in either mark, through the server',async t=>{
  const h=await serverCase(t);
  for(const unit of ['kg','lb']){
    await h.ok('settings','PUT',{timezone:ZONE,time_format:'24',weight_unit:unit});
    for(const kg of [84.9,172.5,84.123456789,100.000001]){
      const id=(await h.ok('weights','POST',{date:'2026-11-27',occurred_at:'2026-11-27T06:30:42.123Z',timezone:ZONE,kg,notes:'',source:'manual'})).id,before=h.row('weights',id);assert.equal(before.kg,kg);
      for(const locale of LOCALES){
        const name=`${kg} ${unit} ${locale}`,data=await h.ok('bootstrap'),item=data.weights.find(w=>w.id===id),html=renderLogForm('weight',data,{item,now:NOW,locale});
        assert.equal(shown(html,'weight')[0],decimalText(kgToUnit(kg,unit),decimalMark(locale)),name);
        const [,method,sent]=await submitLog(t,'weight',id,data,html,h.call);
        assert.equal(method,'PUT');assert.equal(sent.kg,kg,name);assert.deepEqual(h.row('weights',id),before,name);
      }
    }
  }
});

test('467a an untouched profile saves exactly the stored height and goal, in kg and lb, in either mark, through the server',async t=>{
  // The Settings submit in app.js (i18n-4-1: with the data's translator for its refusal).
  assert.ok(read('../public/app.js').includes("const {setup_completed_at,...settings}=data.settings;await api('settings','PUT',{...settings,...logsController.profilePayload(f,data.settings,i18nOf(data))});"));
  const h=await serverCase(t);
  for(const unit of ['kg','lb'])for(const [height_cm,goal_weight_kg] of [[172.5,84.9],[100.125,172.5],[180,84.95],[200.000001,60.000001]]){
    await h.ok('settings','PUT',{timezone:ZONE,time_format:'24',weight_unit:unit,height_cm,goal_weight_kg});const before=h.settings();
    assert.deepEqual([before.height_cm,before.goal_weight_kg],[height_cm,goal_weight_kg]);
    for(const locale of LOCALES){
      const name=`${height_cm} ${goal_weight_kg} ${unit} ${locale}`,data=await h.ok('bootstrap'),html=profileSettings(data,NOW,locale),values=fields(html);
      if(unit==='kg')assert.equal(values.height_cm,decimalText(height_cm,decimalMark(locale)),name);
      const {setup_completed_at,...settings}=data.settings;
      await h.ok('settings','PUT',{...settings,...profilePayload(values,data.settings)});
      assert.deepEqual(h.settings(),before,name);
    }
  }
});

test('467a untouched medicine values save exactly what is stored, custom and model, in either mark, through the server',async t=>{
  const h=await serverCase(t);
  for(const [halfLife,tmax,F] of [[2.5,0.125,0.125],[172.5,84.9,0.000001],[84.9,0.000001,1],[0.125,0.0625,1/3]]){
    const body={halfLife,tmax,F},id=(await h.ok('medications','POST',{name:`Own ${halfLife}`,route:'By mouth',...body})).id;await h.ok('medications/semaglutide','PUT',body);
    const override=()=>({...h.DB.sqlite.prepare("SELECT * FROM pk_overrides WHERE substance_id='semaglutide'").get()}),before=[h.row('custom_medications',id),override()];
    for(const locale of LOCALES)for(const key of [id,'semaglutide']){
      const name=`${halfLife} ${key} ${locale}`,data=await h.ok('bootstrap'),html=renderMedicinesAndLists(data,{locale}),values=fields(html.slice(html.indexOf(`<form data-form="medication" data-id="${key}">`)));
      assert.deepEqual([values.halfLife,values.tmax,values.F],[halfLife,tmax,F].map(v=>decimalText(v,decimalMark(locale))),name);
      await h.ok('medications/'+key,'PUT',medicationPayload(values));assert.deepEqual([h.row('custom_medications',id),override()],before,name);
    }
  }
});

test('467a an untouched HRV saves exactly the stored value, in either mark, through the server',async t=>{
  const h=await serverCase(t);
  for(const [i,value] of VALUES.entries()){
    await h.ok('daily-metrics','POST',{metric:'hrv',date:`2026-11-${20+i}`,timezone:ZONE,value,unit:'ms',type:'RMSSD'});
    for(const locale of LOCALES){
      const data=await h.ok('bootstrap'),item=wellnessValues(data).find(row=>row.metric==='hrv'&&row.value===value),html=renderWellnessForm(data,{metric:'hrv',item,now:NOW,locale});
      assert.equal(shown(html,'value')[0],decimalText(value,decimalMark(locale)));
      await h.ok('daily-metrics/'+encodeURIComponent(item.id),'PUT',wellnessPayload(data,'hrv',fields(html),item,NOW));
      assert.deepEqual({...h.DB.sqlite.prepare('SELECT value,typeof(value) AS kind,unit FROM daily_metric_values WHERE id=?').get(item.id)},{value,kind:'real',unit:'ms'});
    }
  }
});

test('467a changing the type of a supply keeps the text as typed or filled, with its strength, in either mark',async t=>{
  const data=withLogs(plannerFixture(true)),vial=Object.assign(data.vials[1],{total_mg:2.5,total_ml:0.5,price:'300.50',currency:'DKK',price_order:1});
  for(const locale of LOCALES){
    const amounts={innerHTML:''},type={value:'Vial',options:[]},medicine={value:vial.brand_id,disabled:false};
    const {form,node}=dialogDouble(t,{'#supply-amounts':amounts,'[name="type"]':type,'[name="medication_id"]':medicine,'[name="name"]':{},'#supply-medicine':{},'#supply-name-label':{}});
    assert.ok(node);openLog('vial',vial.id,{data,dialogRoot:{innerHTML:'',contains:()=>true}});
    const change=async(to,values)=>{form.values=values;type.value=to;await form.handlers.change({target:{name:'type',value:to}});};
    const filled=fields(renderLogForm('vial',data,{item:vial,now:FIXTURE_NOW,locale}));assert.deepEqual([filled.total_mg,filled.total_ml,filled.price],locale==='da-DK'?['2,5','0,5','300,50']:['2.5','0.5','300.50']);
    await change('Pen',filled);
    assert.deepEqual(shown(amounts.innerHTML,'total_mg','total_ml','price'),[filled.total_mg,filled.total_ml,filled.price],locale);
    assert.match(amounts.innerHTML,/Strength: 5\s*mg\/mL/,locale);
    // Text typed with the other mark is not rewritten.
    const typed={...filled,type:'Pen',total_mg:locale==='da-DK'?'7.5':'7,5',price:locale==='da-DK'?'12.5':'12,5'};
    await change('Pack',typed);assert.deepEqual(shown(amounts.innerHTML,'tablets_per_pack','mg_per_tablet','price'),['','',typed.price],locale);
    await change('Vial',{type:'Pack',tablets_per_pack:'30',mg_per_tablet:'0,5',price:typed.price,currency:'DKK'});
    assert.deepEqual(shown(amounts.innerHTML,'total_mg','total_ml','price'),[typed.total_mg,filled.total_ml,typed.price],locale);assert.match(amounts.innerHTML,/Strength: 15\s*mg\/mL/,locale);
    await change('Pack',{...typed,type:'Vial'});assert.deepEqual(shown(amounts.innerHTML,'mg_per_tablet'),['0,5'],locale);
  }
  // Without a mark (a draft) the two field builders keep text as it is; they never invent a value.
  for(const text of ['2,5','2.5','','abc'])assert.deepEqual(shown(supplyFields('Vial',{total_mg:text,total_ml:text})+supplyPriceFields(data,'Vial',{price:text}),'total_mg','total_ml','price'),[text,text,text]);
  for(const item of [null,{total_mg:'',total_ml:''},{total_mg:'abc',total_ml:'2'},{total_mg:'2,5',total_ml:'0'},{total_mg:null,total_ml:null}])assert.match(supplyFields('Vial',item),/Enter totals to show strength\./);
});

test('467a no decimal input in the app fills a number without the device mark',()=>{
  const dir=new URL('../public/',import.meta.url),files=['app.js','login.js',...readdirSync(new URL('lib/',dir)).filter(n=>n.endsWith('.js')).map(n=>'lib/'+n)],found=[];
  for(const file of files){
    const source=readFileSync(new URL(file,dir),'utf8');
    for(const match of source.matchAll(/inputmode="(?:decimal|\$\{[^"]*'decimal'\})"/g)){
      const start=source.lastIndexOf('<input',match.index),tag=source.slice(start,source.indexOf('</label>',start)),name=/\bname="([^"]+)"/.exec(tag)[1],value=/\svalue="(\$\{.*?\})"/.exec(tag)?.[1]??'';
      found.push(`${file} ${name}`);
      // Tablets per pack is a whole number (the server refuses anything else), so it has no mark.
      if(name==='tablets_per_pack')assert.equal(value,"${e(item?.tablets_per_pack??'')}");
      else if(value)assert.match(value,/decimalText\(|amountText\(.*mark\)|replace\('\.',mark\)|^\$\{e\((?:amount|dose)\)\}$/,`${file} ${name}: ${value}`);
      else assert.ok(/value=""|placeholder=/.test(tag),`${file} ${name} is empty`);
    }
  }
  // Every decimal input there is; a new one must be added here and use the mark.
  assert.deepEqual(found.sort(),['lib/logs-ui.js ${unit===\'IU\'?\'total_iu\':\'total_mg\'}','lib/logs-ui.js goal_weight','lib/logs-ui.js height_cm','lib/logs-ui.js height_inches','lib/logs-ui.js mg_per_pen','lib/logs-ui.js mg_per_tablet','lib/logs-ui.js price','lib/logs-ui.js tablets_per_pack','lib/logs-ui.js total_ml','lib/logs-ui.js weight','lib/logs-ui.js weight',
    'lib/medication-ui.js F','lib/medication-ui.js halfLife','lib/medication-ui.js tmax','lib/planner-ui.js dose','lib/planner-ui.js step_dose','lib/render.js dose','lib/setup.js ${name}','lib/setup.js height_cm','lib/setup.js height_inches','lib/wellness.js value'].sort());
  // The app's own calls pass no locale, so the mark is the device's. i18n-3-7: the medication dialog gets the
  // viewer's translator, and still no locale. i18n-4-1: so does app.js's medicine search (the data's translator).
  // dose-catalog-1 r2: the two medicine searches also get the person's catalog (data.choices) after it, still no locale.
  for(const [file,call] of [['app.js','bindReferenceAdd(referenceAdd,live,undefined,i18nOf(data),data.choices)'],['app.js','settingsView(data,{now:clock,tab:settingsRoute(location.hash)'],['app.js','coachView.medicationDialog(data,id)'],['lib/logs-controller.js','renderLogForm(kind,data,{item,quick,now:openedAt})'],['lib/wellness.js','renderWellnessForm(data,{metric,item})'],['lib/medication-ui.js',"insertAdjacentHTML('beforeend',renderMedicationDialog({i18n}))"],['lib/medication-ui.js','bindReferenceAdd(dialog,()=>dialog.open&&current(),undefined,i18n,data.choices)']])
    assert.ok(readFileSync(new URL(file,dir),'utf8').includes(call),call);
});

// dose-entry-1 (Glemway/CagriSema step 3). With the switch on (createApp combinationEnabled, as in CP3's
// tests), a combination product's amounts open in the device mark, and so does their "= 1.7 mg/1.7 mg";
// what a person types keeps its own mark and digits.
test('dose-entry-1 (switch on): the dose of each ingredient opens in the device mark with its preview; on a comma device only the amounts differ; typed text keeps its mark',async t=>{
  const DB=database();t.after(()=>DB.close());
  const app=createApp({authenticate:async()=>({email:'decimal-entry@example.test',verified:true}),now:()=>NOW,combinationEnabled:true});
  // dose-enable-1: as the app calls (session.js), with its capability header.
  const call=async(path,method='GET',body)=>{const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),'X-Peakfade-Capabilities':'combination-1'},body:body?JSON.stringify(body):undefined}),{DB});return {status:response.status,data:await response.json()};};
  await call('settings','PUT',{timezone:ZONE,time_format:'24'});
  assert.equal((await call('jabs','POST',{medication_id:'cagrisema',occurred_at:'2026-11-21T08:00:00.000Z',timezone:ZONE,dose:2.25,site_id:null,notes:''})).status,201);
  assert.equal((await call('plans','POST',{medication_id:'glemway',rule:'interval',interval_days:7,local_time:'09:00',timezone:ZONE,start_date:'2026-12-02',end_date:null,max_count:null,dose:0.25,fold:'earlier',weekdays:[],dates:[],steps:[{from_date:'2026-12-30',dose:1.7}]})).status,201);
  const data=(await call('bootstrap')).data,nb=' ';
  const forms={'Edit dose':locale=>renderJabForm(data,{jab:data.jabs[0],now:NOW,locale}),'Edit plan':locale=>plannerUI.renderPlanEditor(data,{plan:data.plans[0],now:NOW,locale})};
  const expected={'Edit dose':[['2.25','2,25']],'Edit plan':[['0.25','0,25'],['1.7','1,7']]};
  const parts=html=>[...html.matchAll(/<input[^>]*name="(?:dose|step_dose)"[^>]*>|<(p|span) class="fine" data-dose-each-preview[^>]*>[^<]*<\/\1>/g)].map(match=>match[0]);
  for(const [name,render] of Object.entries(forms)){
    const point=render('en-GB'),comma=render('da-DK');
    for(const [html,i] of [[point,0],[comma,1]]){
      const values=expected[name].map(pair=>pair[i]);
      assert.deepEqual(parts(html).filter(part=>part.startsWith('<input')).map(part=>decode(/\svalue="([^"]*)"/.exec(part)[1])),values,name);
      assert.deepEqual(parts(html).filter(part=>!part.startsWith('<input')).map(part=>part.replace(/<[^>]*>/g,'')),values.map(value=>`= ${value}${nb}mg/${value}${nb}mg`),name);
    }
    // The comma page is the point page with only the amounts and their previews changed.
    let html=comma;const from=parts(comma),to=parts(point);assert.equal(from.length,to.length);
    from.forEach((part,i)=>{html=html.replace(part,()=>to[i]);});
    assert.notEqual(comma,point);assert.equal(html,point,name);
  }
  // Typed text keeps its own mark and digits on a comma device; an emptied field hides the preview.
  const page=new MiniDocument(forms['Edit dose']('da-DK')),form=page.querySelector('#jab-form'),dose=form.querySelector('[name="dose"]'),preview=()=>{const p=form.querySelector('[data-dose-each-preview]');return p.hidden?'hidden':p.textContent.replaceAll(nb,' ');};
  for(const [typed,shown] of [['1.7','= 1.7 mg/1.7 mg'],['1,70','= 1,70 mg/1,70 mg'],['0,0625','= 0,0625 mg/0,0625 mg'],['','hidden'],['0','hidden'],['abc','hidden']]){dose.value=typed;refreshDosePreviews(form);assert.equal(preview(),shown,typed);}
  // The field follows the medicine both ways: a product of one substance has no preview, a combination gets it back, empty.
  dose.value='2,25';updateDoseLabels(form,'mg',undefined,[]);assert.deepEqual([dose.value,dose.closest('label').firstChild.nodeValue,!!form.querySelector('[data-dose-each],[data-dose-each-preview]')],['','Dose (mg)',false]);
  dose.value='2,4';updateDoseLabels(form,'mg',undefined,['semaglutide','cagrilintide']);assert.deepEqual([dose.value,dose.closest('label').firstChild.nodeValue,dose.closest('label').dataset.doseEach,preview()],['','Dose of each ingredient (mg)','semaglutide cagrilintide','hidden']);
  dose.value='2,4';refreshDosePreviews(form);assert.equal(preview(),'= 2,4 mg/2,4 mg');
  updateDoseLabels(form,'mg',undefined,['semaglutide','cagrilintide']);assert.deepEqual([dose.value,preview()],['2,4','= 2,4 mg/2,4 mg'],'the same product keeps it');
});

test('decimal-fields-1: the shell version; nothing under server/ names the mark',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);
  for(const path of ['decimal','logs-ui','medication-ui','planner-ui','reference-ui','settings-ui','coach-view','wellness','render'])assert.ok(SHELL_PATHS.includes(`/lib/${path}.js`),path);
  for(const name of readdirSync(new URL('../server/',import.meta.url),{recursive:true}).filter(n=>n.endsWith('.js')))assert.doesNotMatch(read('../server/'+name),/decimalMark|decimalText/,name);
});

test('decimal-fields-1 review pages: names, widths, themes, one h1, no form, script or vh units, 14:00 captions and the fields asked for',()=>{
  const frames={'01-supply-edit-comma-phone':[390,'light'],'02-weight-settings-comma-dark':[390,'dark']},pages={};
  assert.deepEqual(DECIMAL_FIELDS_PAGES,Object.keys(frames));
  for(const [name,[width,theme]] of Object.entries(frames)){
    const html=read(`../../previews/${name}.html`);pages[name]=html.split('<body>')[1];
    assert.ok(html.includes(`--preview-width:${width}px`),name);assert.ok(html.includes(`<html lang="en" data-theme="${theme}">`),name);
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.doesNotMatch(html,/<form\b|<script\b|\d(?:[dsl]?vh|vmin|vmax)\b|undefined|NaN|\[object Object\]/,name);
    assert.match(pages[name],/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · 390 px · Sat 28 Nov 2026, 14:00 · Device with a decimal comma \(da-DK\): /,name);
  }
  const [supply,weight]=Object.values(pages),item=commaSupplyFixture().vials[0];
  assert.deepEqual([item.total_mg,item.total_ml,item.price,item.currency],[5,2,'300.50','DKK']);
  assert.match(supply,/<h1>Supplies<\/h1>[\s\S]*<h2 id="log-title">Edit supply<\/h2>/);assert.deepEqual(shown(supply,'total_mg','total_ml','price','currency'),['5','2','300,50','DKK']);assert.match(supply,/Strength: 2\.5\s*mg\/mL/);
  assert.match(weight,/<h2 id="log-title">Edit weight<\/h2>[\s\S]*<h1>Settings<\/h1>[\s\S]*<h2>Profile<\/h2>/);assert.deepEqual(shown(weight,'weight','height_cm','goal_weight'),['84,9','172,5','74,5']);
});
