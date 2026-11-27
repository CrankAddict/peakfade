import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {openLog,saveEffectType,saveOwnEffect,logClick} from '../public/lib/logs-controller.js';
import { renderSettings as renderEffects } from '../public/lib/render.js';
import {effectPicker,renderLogForm,renderOwnEffectRow} from '../public/lib/logs-ui.js';
import {renderPlan} from '../public/lib/planner-ui.js';
import {renderCheckIns} from '../public/lib/check-ins-ui.js';
import {round9Fixture,ROUND9_NOW as now,ROUND9_VARIANTS,RETIRED_PLAN_PREVIEWS} from '../scripts/entries-round9-fixtures.mjs';
const read=p=>readFileSync(new URL(previewName(p),import.meta.url),'utf8'),css=read('../public/styles.css');
const event=(target,extra={})=>({target,prevented:false,stopped:false,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...extra});
// Bounded DOM doubles run the real handlers; native layout remains Coach's check.
function logHarness(t,{edit=false,api}={}) {
  const old={document:globalThis.document,FormData:globalThis.FormData};t.after(()=>Object.assign(globalThis,old));
  const data=round9Fixture('log-add'),calls=[],saved=[],form={listeners:{},values:{date:'2026-11-14',time:'10:15',timezone:'Europe/Copenhagen',fold:'earlier',severity:'2',notes:'Keep my note',effect_id:'effect-1'},addEventListener(k,fn){(this.listeners[k]??=[]).push(fn);},async emit(k,e){for(const fn of this.listeners[k]??[])await fn(e);}},mainError={textContent:''},save={disabled:false};
  let picker,htmlWrites=0;
  function makePicker(html){
    const input={name:'new_effect_name',value:'',disabled:true,focus(){this.focused=true;}},error={textContent:''};
    const panel={hidden:true,querySelector:()=>input};
    const button=key=>({disabled:false,hasAttribute:k=>k===key,closest(){return this;},setAttribute(k,v){this[k]=v;}}),toggle=button('data-effect-add-toggle'),add=button('data-effect-add-save');
    const checked=html.match(/name="effect_id" value="([^"]+)" required checked/)?.[1];if(checked)form.values.effect_id=checked;
    return {input,error,panel,toggle,add,html,querySelector:s=>({'[name="new_effect_name"]':input,'[data-effect-add-save]':add,'[data-effect-add-error]':error}[s]),set outerHTML(value){picker=makePicker(value);}};
  }
  form.querySelector=s=>s==='.effect-picker'?picker:s==='[data-effect-add]'?picker.panel:s==='.effect-picker input:checked'?{focus(){}}:s==='[type="submit"]'?save:s==='[role="alert"]'||s===':scope > [role="alert"]'?mainError:null;
  Object.defineProperty(form,'innerHTML',{set(){throw new Error('Do not rebuild the log form');}});
  const dialog={listeners:{},querySelector:s=>s==='form'?form:{},showModal(){this.open=true;},close(){this.open=false;},addEventListener(k,fn){this.listeners[k]=fn;}};
  const dialogRoot={contains:()=>true,set innerHTML(html){htmlWrites++;picker=makePicker(html);}};
  globalThis.document={querySelector:()=>dialog};
  globalThis.FormData=class{constructor(f){this.values=Object.entries(f.values);}[Symbol.iterator](){return this.values[Symbol.iterator]();}};
  let loads=0;
  const context={data,dialogRoot,api:async(...args)=>{calls.push(args);return api?api(...args):args[0]==='effects'?{id:'created',name:args[2].name.trim(),active:1,builtin:0}:{id:'logged'};},load:async()=>{loads++;},message(){},onEffectSaved:e=>saved.push({effect:e,own:renderEffects(data,{now})})};
  openLog('effect',edit?data.side_effects[0].id:null,context);
  return {data,form,dialog,mainError,save,calls,saved,context,get picker(){return picker;},get htmlWrites(){return htmlWrites;},get loads(){return loads;},async open(){await form.emit('click',event(picker.toggle));},async add(){await form.emit('click',event(picker.add));}};
}
test('Q: Log and Edit expose the add action after the list toggle, with a local inline field and independent validation',()=>{
  const data=round9Fixture();
  for(const item of [null,data.side_effects[0]]){
    const html=renderLogForm('effect',data,{now,item});
    assert.match(html,/<button[^>]*data-list-toggle=[^>]*>Show (?:all \d+|fewer)<\/button><button type="button" class="text-action" data-effect-add-toggle[^>]*>Not in the list\? Add it<\/button>/);
    assert.match(html,/<div id="effect-add" data-effect-add hidden>/);
    assert.match(html,/name="new_effect_name" maxlength="80" aria-required="true" aria-describedby="effect-add-error" disabled/);
    assert.match(html,/<button type="button" data-effect-add-save>Add<\/button>/);
    assert.equal((html.match(/<form>/g)||[]).length,1,'no nested form');
  }
  const open=renderLogForm('effect',data,{now,effectAddOpen:true});assert.match(open,/data-effect-add-toggle aria-expanded="true"/);assert.doesNotMatch(open,/name="new_effect_name"[^>]*\srequired(?:\s|>)/,'optional add field must not block saving an existing choice');
  assert.match(css,/\.effect-add-fields\{display:flex;align-items:flex-end;gap:8px;margin-top:8px\}/);
});
test('Q: creating selects the new effect without replacing Log/Edit fields, closing the dialog or saving a log',async t=>{
  for(const edit of [false,true]){
    const h=logHarness(t,{edit}),before={...h.form.values};await h.open();
    assert.equal(h.picker.panel.hidden,false);assert.equal(h.picker.input.disabled,false);assert.equal(h.picker.input.focused,true);
    h.picker.input.value=' After-meal headache ';await h.add();
    assert.deepEqual(h.calls,[['effects','POST',{name:' After-meal headache ',active:1}]]);
    assert.deepEqual(h.form.values,{...before,effect_id:'created'});assert.equal(h.dialog.open,true);assert.equal(h.htmlWrites,1);assert.equal(h.loads,0);
    assert.match(h.picker.html,/value="created" required checked/);assert.match(h.picker.html,/id="effect-options-more">/);
    assert.match(h.saved[0].own,/>After-meal headache<\/h3>/);assert.match(effectPicker(h.data),/value="created"/);
    await h.form.emit('submit',event(h.form));assert.equal(h.dialog.open,false);
    const [path,method,body]=h.calls[1];assert.equal(path,edit?'side-effects/'+h.data.side_effects[0].id:'side-effects');assert.equal(method,edit?'PUT':'POST');
    assert.equal(body.effect_id,'created');assert.equal(body.severity,2);assert.equal(body.notes,before.notes);assert.equal(body.occurred_at,'2026-11-14T09:15:00.000Z');
  }
});
test('Q: Enter adds once, never submits the log, and pending creation blocks a competing log save',async t=>{
  let resolve;const h=logHarness(t,{api:()=>new Promise(r=>resolve=r)});await h.open();h.picker.input.value='New effect';
  const e=event(h.picker.input,{key:'Enter'}),pending=h.form.emit('keydown',e);
  assert.equal(e.prevented,true);assert.equal(e.stopped,true);assert.equal(h.calls.length,1);assert.equal(h.picker.add.disabled,true);
  await h.form.emit('keydown',event(h.picker.input,{key:'Enter'}));await h.form.emit('submit',event(h.form));assert.equal(h.calls.length,1);
  resolve({id:'new',name:'New effect',active:1,builtin:0});await pending;assert.equal(h.dialog.open,true);assert.equal(h.form.values.effect_id,'new');
  const composing=event(h.picker.input,{key:'Enter',isComposing:true});await h.form.emit('keydown',composing);assert.equal(h.calls.length,1);
});
test('Q: required/80-character validation and returned duplicate/save errors stay beside the field, preserving the draft',async t=>{
  const h=logHarness(t,{api:async()=>{throw new Error('Effect already exists.');}});await h.open();
  const original=structuredClone(h.data),draft={...h.form.values};
  for(const name of ['','   ','x'.repeat(81),'Duplicate']){
    h.picker.input.value=name;await h.add();
    assert.equal(h.picker.error.textContent,name==='Duplicate'?'Effect already exists.':'Invalid effect name.');
    assert.equal(h.picker.input.value,name);assert.equal(h.picker.panel.hidden,false);assert.equal(h.picker.add.disabled,false);assert.equal(h.dialog.open,true);
    assert.deepEqual(h.form.values,draft);assert.deepEqual(h.data,original);assert.equal(h.mainError.textContent,'');
  }
  assert.equal(h.calls.length,1);let payload;
  await saveEffectType(async(...args)=>{payload=args;},{name:'x'.repeat(80)});assert.equal(payload[2].name.length,80);
});
function ownHarness({api}={}){
  const data=round9Fixture(),calls=[],parent={querySelectorAll:()=>[parent.row]};
  function row(html){
    const id=html.match(/data-effect-type="([^"]+)"/)[1],input={value:html.match(/name="name"[^>]*value="([^"]*)"/)?.[1]??'',focus(){this.focused=true;}},error={textContent:''};
    const node={html,dataset:{id,effectType:id},parentElement:parent,input,error,querySelector:s=>s==='[role="alert"]'?error:s==='input'||s==='[name="name"]'?input:buttons[0],querySelectorAll:()=>buttons,set outerHTML(v){parent.row=row(v);}};
    const buttons=[...html.matchAll(/<button([^>]*)>([^<]+)/g)].map(m=>({disabled:false,dataset:Object.fromEntries([...m[1].matchAll(/data-effect-(rename|cancel|status)="([^"]+)"/g)].map(x=>['effect'+x[1][0].toUpperCase()+x[1].slice(1),x[2]])),closest:()=>node,focus(){this.focused=true;}}));node.buttons=buttons;return node;
  }
  parent.row=row(renderOwnEffectRow(data.effect_types.find(e=>e.id==='own-one')));
  const context={data,api:async(...args)=>{calls.push(args);if(api)return api(...args);return {...data.effect_types.find(e=>args[0]==='effects/'+e.id),...args[2],name:args[2].name.trim()};},onEffectSaved:e=>parent.row=row(renderOwnEffectRow(e))};
  return {data,calls,context,get row(){return parent.row;}};
}
test('R: own effects are compact rows with name, archived pill and whole Rename/Archive/Restore buttons',()=>{
  const data=round9Fixture(),html=renderEffects(data,{now,renamingEffect:'own-rename'});
  assert.match(html,/<form class="new-effect" data-form="effect-type">/);assert.match(html,/Archiving keeps your history\./);
  const active=renderOwnEffectRow(data.effect_types.find(t=>t.id==='own-one')),archived=renderOwnEffectRow(data.effect_types.find(t=>t.id==='own-two'));
  for(const row of [active,archived]){assert.match(row,/class="jab-row own-effect-row" data-compact-entry/);assert.match(row,/<div class="row-actions"><button[^>]*>Rename<\/button><button/);assert.doesNotMatch(row,/<input|<select/);}
  assert.match(active,/>Archive<\/button>/);assert.doesNotMatch(active,/class="pill"/);
  assert.match(archived,/<span class="pill">Archived<\/span>/);assert.match(archived,/>Restore<\/button>/);
  assert.match(html,/data-form="effect-rename"[^]*?name="name" required maxlength="80"[^]*?>Save<\/button><button[^>]*>Cancel<\/button>/);
  assert.match(renderOwnEffectRow({id:'safe',name:'<b>Unsafe</b>',active:1}),/&lt;b&gt;Unsafe&lt;\/b&gt;/);
  assert.match(css,/:is\(\.jab-row,\.occurrence-row,\.vial-row\)>:is\(\.row-actions,\.button-row\)\{gap:8px;flex-wrap:wrap\}/);
  assert.match(css,/padding-inline:calc\(var\(--row-action-padding,15px\) - 4px\);min-height:44px;white-space:nowrap;flex:none/);
});
test('R: rename Cancel restores the original row without saving; Save uses the existing effect path and keeps status',async()=>{
  const h=ownHarness(),original=structuredClone(h.data.effect_types);
  await logClick(h.row.buttons[0],h.context);assert.match(h.row.html,/data-form="effect-rename"/);assert.equal(h.row.input.focused,true);
  h.row.input.value='Discarded';await logClick(h.row.buttons[1],h.context);assert.match(h.row.html,/>Dry mouth<\/h3>/);assert.equal(h.calls.length,0);assert.deepEqual(h.data.effect_types,original);
  await logClick(h.row.buttons[0],h.context);h.row.input.value='Renamed';await saveOwnEffect(h.row,h.context);
  assert.deepEqual(h.calls,[['effects/own-one','PUT',{name:'Renamed',active:1}]]);assert.match(h.row.html,/>Renamed<\/h3>/);
  assert.deepEqual(h.data.effect_types.map(e=>e.id),original.map(e=>e.id),'row order retained');
});
test('R: Archive and Restore retain the name; failures keep the row/draft and restore usable controls',async()=>{
  const h=ownHarness();await logClick(h.row.buttons[1],h.context);assert.match(h.row.html,/class="pill">Archived/);assert.match(h.row.html,/>Restore<\/button>/);
  await logClick(h.row.buttons[1],h.context);assert.doesNotMatch(h.row.html,/class="pill"/);assert.deepEqual(h.calls.map(c=>c[2]),[{name:'Dry mouth',active:0},{name:'Dry mouth',active:1}]);
  const failed=ownHarness({api:async()=>{throw new Error('Save failed.');}}),before=structuredClone(failed.data);
  await logClick(failed.row.buttons[1],failed.context);assert.equal(failed.row.error.textContent,'Save failed.');assert.ok(failed.row.buttons.every(b=>!b.disabled));assert.deepEqual(failed.data,before);
  await logClick(failed.row.buttons[0],failed.context);failed.row.input.value='Keep draft';await saveOwnEffect(failed.row,failed.context);assert.equal(failed.row.input.value,'Keep draft');assert.equal(failed.row.error.textContent,'Save failed.');assert.deepEqual(failed.data,before);
});
test('S: laptop Plans use inline whole units and normal 21 px text lines while retaining 44 px controls; phone CSS is unaffected',()=>{
  const html=renderPlan(round9Fixture(),{now,month:'2026-11'});
  assert.match(html,/<strong class="plan-name">Tirzepatide<\/strong> · <span class="plan-recurrence">Chosen dates<\/span><br class="plan-phone-break">/);
  const laptop=css.slice(css.indexOf('@media(min-width:761px){\n  [data-compact-entry].occurrence-row:has'));
  assert.match(laptop,/\.plan-phone-break\{display:none\}/);assert.match(laptop,/\.plan-laptop-separator\{display:inline\}/);
  assert.match(laptop,/\.plan-heading>\.plan-name,\.plan-recurrence\{display:inline-block;max-width:100%\}/);assert.match(laptop,/\.plan-time\{display:inline-block;white-space:nowrap\}/);
  assert.match(laptop,/\.plan-time \.zone-button\{padding:4px 0;min-width:44px;text-align:left;margin-block:-11.5px;vertical-align:baseline\}/);
  assert.equal(44-2*11.5,14*1.5,'zone hit target does not enlarge the text line');
  assert.match(laptop,/\.plans-list>\.plan-row\{display:block;padding-block:12px\}/);assert.match(laptop,/align-items:center;margin:12px 0 0/,'12 px reserves the 11.5 px hit target extension');
  const text='Tirzepatide · Chosen dates · 17:00 CET',estimate=text.length*14*.52+24;
  assert.ok(estimate<400,'source estimate of normal line fits Plans column');assert.ok(estimate>180,'narrow widths need wrapping between inline units');
});
test('T: phone wide panels remove only extra bottom padding; laptop 16/18 spacing and Overview remain intact',()=>{
  const phone=css.match(/@media\(max-width:760px\)\{\n  \.occurrence-row[^]*?\n\}/)[0];
  assert.match(phone,/\.page-layout \.checkin-panel\[data-checkin-layout="wide"\]:has\(>details\)\{padding-bottom:0\}/);
  assert.doesNotMatch(phone,/checkin-panel[^{}]*\{[^}]*padding-top|>details\{/);
  assert.match(css,/details\{border-top:1px solid var\(--border\);padding:18px 0\}/);
  assert.match(css,/\.checkin-panel\[data-checkin-layout="wide"\]>details\{margin-top:16px;padding:18px 0\}/);
  assert.doesNotMatch(renderCheckIns(round9Fixture(),{now,overview:true}),/data-checkin-layout="wide"/);
});
test('Q/R: production controller wires row submit, inline create refresh and the same save helper',()=>{
  const app=read('../public/app.js');assert.match(app,/onEffectSaved:effect=>\{if\(current\(\)\)effectSaved\(effect\);\}/);assert.match(app,/saveOwnEffect\(event.target,\{data,api:boundApi\(generation\),onEffectSaved:effect=>\{if\(current\(\)\)effectSaved\(effect\);\}\}\)/);assert.match(app,/function effectSaved\(effect\)\{logsController.rememberEffectType\(data,effect\);[^\n]+draw\(\);/);
  assert.match(app,/form.dataset.form==='effect-type'\)\{const effect=await logsController.saveEffectType/);
});
test('Q-T: 12 new self-contained previews cover open/selected Log effect and all three own-row states; 20 superseded pages retire',()=>{
  assert.equal(ROUND9_VARIANTS.length,12);assert.equal(RETIRED_PLAN_PREVIEWS.length,20);
  for(const name of RETIRED_PLAN_PREVIEWS)assert.equal(existsSync(new URL(previewName('../../preview/'+name),import.meta.url)),false,name);
  for(const {name,width,theme,kind}of ROUND9_VARIANTS){
    const html=read('../../preview/'+name+'.html'),body=html.slice(html.indexOf('<body>'));assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));assert.doesNotMatch(html,/<script\b|<form\b|<link\b|@import/);
    if(kind==='own-effects'){assert.match(body,/class="pill">Archived/);assert.match(body,/>Rename<\/button>/);assert.match(body,/>Restore<\/button>/);assert.match(body,/data-form="effect-rename"/);assert.match(body,/>Cancel<\/button>/);}
    else{assert.match(body,/id="log-title">Log side effect/);assert.match(body,/name="time"[^>]*value="10:15"/);assert.match(body,/<option value="2" selected>Moderate/);assert.match(body,/After breakfast\./);assert.match(body,/Not in the list\? Add it/);
      if(kind==='log-add')assert.match(body,/data-effect-add-toggle aria-expanded="true"/);else assert.match(body,/value="own-added" required checked/);
    }
  }
});
import { previewName } from '../scripts/recap-fixtures.mjs';
