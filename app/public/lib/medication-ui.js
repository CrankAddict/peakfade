import { keepMg, escapeHTML as e } from './chart.js';
import { doseUnit, ROUTES, orderedMedications, productTitle, SUBSTANCES } from './catalog.js';
import { validatePK } from './engine.js';
import { bindReferenceAdd, referenceSource, renderReferenceSearch } from './reference-ui.js';
import { fold } from './reference.js';
import { parseDecimal, decimalMark, decimalText } from './decimal.js';
import { typedDoseText } from './composition.js';
import { readAmount } from './amount-field.js';
import { english } from './i18n/translator.js';
import { i18nOf, routeLabel, codeOption, unitAttribute, labelUnit } from './i18n/labels.js';
import { errorText } from './session.js';

// The label of a dose amount, up to its input; its unit is read back with labelUnit.
// dose-entry-1 (Glemway/CagriSema step 3): a combination product's amount is the dose of each of its ingredients
// (components, doseComponents), and its label says so. data-dose-each names the ingredients' substances, which tells
// the field apart from a product of one substance in the same unit. Any other medicine's label is unchanged.
export function doseLabel(unit,i18n=english,className='',components=[]) {
  const each=components.length>1,text=each?i18n.t('values.doseFieldEach',{unit}):i18n.t('values.doseField',{unit});
  return `<label${className?` class="${className}"`:''}${unitAttribute(unit,text)}${each?` data-dose-each="${e(components.join(' '))}"`:''}>${e(text)}`;
}
// A medicine with another unit empties a typed amount. The unit is compared, never the label's text.
// dose-entry-1: so do other ingredients, even in the same unit: a product of one substance and a combination never
// share an amount, in either direction. Two entries of one combination (CagriSema and Glemway) keep it.
export function updateDoseLabels(form,unit,i18n=english,components=[]) {
  const each=components.length>1?components.join(' '):'';
  for(const input of form.querySelectorAll('[name="dose"],[name="step_dose"]')){
    const label=input.closest('label'),text=each?i18n.t('values.doseFieldEach',{unit}):i18n.t('values.doseField',{unit});
    if(labelUnit(label)===unit&&(label.dataset?.doseEach??'')===each)continue;
    input.value='';label.firstChild.nodeValue=text;
    if(label.dataset){
      if(unitAttribute(unit,text))label.dataset.unit=unit;else delete label.dataset.unit;
      if(label.dataset.doseEach)previewOf(label)?.remove();
      if(each)label.dataset.doseEach=each;else delete label.dataset.doseEach;
    }
  }
  refreshDosePreviews(form);
}
// dose-entry-1: under a combination product's dose field, what the typed amount is as the pen states it,
// "= 1.7 mg/1.7 mg": the person's own digits and decimal mark, once for each ingredient, never a sum. Hidden while the
// field has no amount to show. Nothing for any other medicine. In the plan's dose rows (inline) it is inside the
// label after the field, which the row's aria-label names; in Log dose it is a line under the label, as the vial line is.
const previewText=(text,unit,components)=>{
  const typed=String(text??'').trim();
  return typed&&Number.isFinite(parseDecimal(typed,{min:.000001,max:1e6}))?`= ${typedDoseText(typed,components,unit)}`:'';
};
export function dosePreview(text,unit,components=[],inline=false) {
  if(components.length<2)return '';
  const shown=previewText(text,unit,components),tag=inline?'span':'p';
  return `<${tag} class="fine" data-dose-each-preview aria-live="polite"${shown?'':' hidden'}>${e(shown)}</${tag}>`;
}
const isPreview=node=>!!node?.hasAttribute?.('data-dose-each-preview');
const previewOf=label=>label.querySelector?.('[data-dose-each-preview]')??[...label.parentElement?.children??[]].find(isPreview)??null;
// The text each preview shows, so an unchanged one is not written (and announced) again.
const previewTexts=new WeakMap();
// Keeps the preview of each combination dose field in a form with its field: as typed (an amount not answered yet
// shows none), filled, emptied or relabelled. Fields of other medicines are left alone.
export function refreshDosePreviews(form) {
  for(const input of form?.querySelectorAll?.('[name="dose"],[name="step_dose"]')??[]){
    const label=input.closest?.('label'),each=label?.dataset?.doseEach;
    if(!each)continue;
    const inline=!!label.classList?.contains('dose-amount'),unit=labelUnit(label),components=each.split(' ');
    let preview=previewOf(label);
    if(!preview){(inline?input:label).insertAdjacentHTML('afterend',dosePreview('',unit,components,inline));preview=previewOf(label);}
    if(!previewTexts.has(preview))previewTexts.set(preview,preview.textContent);
    const reading=readAmount(input),text=previewText(reading.kind==='known'?reading.text:'',unit,components);
    if(previewTexts.get(preview)!==text){preview.textContent=text;previewTexts.set(preview,text);}
    preview.hidden=!text;
  }
}

// dose-catalog-1 (Glemway/CagriSema step 11): the combination products of this catalog (the Worker sends them only while
// its switch is on), each with its name ("Glemway (CagriSema)"), the substances only it contains (cagrilintide) and the
// names a person may have given it: its entries' names and those substances' names. r2: here, not in settings-ui.js, so
// that Settings and the medicine select share one rule; `data` is {choices, substances}.
export function combinationProducts(data) {
  const choices=data.choices??[],ids=m=>(m.components??[]).map(part=>part?.substance_id??part),combined=choices.filter(m=>ids(m).length>1);
  return [...new Set(combined.map(m=>ids(m).join('+')))].map(key=>{
    const entries=combined.filter(m=>ids(m).join('+')===key),own=key.split('+').filter(id=>!choices.some(m=>ids(m).length<2&&m.substance_id===id));
    return {name:productTitle(entries),own,names:[...entries.map(m=>m.name),...own.map(id=>data.substances?.find(s=>s.id===id)?.name).filter(Boolean)]};
  });
}
// Daniel's P5: a custom medicine an account made for the product before it was listed (named CagriSema, Glemway or
// Cagrilintide) stays as it is, with no merge or move. While the product is in the catalog, Settings notes it.
export const listedProduct=(data,s)=>s.custom?combinationProducts(data).find(p=>p.names.some(name=>fold(s.name??'').includes(fold(name))))?.name??null:null;
// dose-catalog-1 r2 (Daniel 64218, 2a): in the select, such a custom medicine says it is the person's own, in Settings' word
// ("CagriSema · Custom"), so it is not taken for the catalog's CagriSema. An option holds text only, so the word joins its
// name as Settings writes it. The select has the choices, not the substances: a substance's name is the catalog's.
const ownLookalike=(choices,m,{t})=>listedProduct({choices,substances:SUBSTANCES},m)?` · ${t('medicines.model.custom')}`:'';
export function medicationOptions(choices,id='',i18n=english) {
  const ordered=orderedMedications(choices),routes=ROUTES.filter(route=>ordered.some(m=>(m.route??'Injection')===route));
  const options=list=>list.map(m=>`<option value="${e(m.id)}"${m.id===id?' selected':''}>${e(keepMg(m.name))}${e(ownLookalike(choices,m,i18n))}</option>`).join('');
  return `<option value="">${i18n.th('medicines.select.choose')}</option>`+(routes.length>1?routes.map(route=>`<optgroup label="${e(routeLabel(route,i18n))}">${options(ordered.filter(m=>(m.route??'Injection')===route))}</optgroup>`).join(''):options(ordered));
}
export function medicationSelect(choices,id='',i18n=english) {
  return `<label>${i18n.th('medicines.select.label')}<select name="medication_id" required>${medicationOptions(choices,id,i18n)}</select></label><p class="fine"><a href="#add-medication" data-add-medication>${i18n.th('medicines.select.addOwn')}</a></p>`;
}
export function routeField(route='Injection',i18n=english) {
  return `<label>${i18n.th('medicines.form.route')}<select name="route" required>${ROUTES.map(r=>codeOption(r,routeLabel(r,i18n),r===route)).join('')}</select></label>`;
}
export function pkFields(s={},optional=false,locale,{th}=english) {
  const required=optional?'':' required',mark=decimalMark(locale);
  return `${optional?`<p class="fine">${th('medicines.form.usageOnly')}</p>`:''}<div class="form-grid"><label>${th('medicines.form.halfLife')}<input name="halfLife" type="text" inputmode="decimal"${required} value="${decimalText(s.halfLife,mark)}"></label><label>${th('medicines.form.peak')}<input name="tmax" type="text" inputmode="decimal"${required} value="${decimalText(s.tmax,mark)}"></label></div><label>${th('medicines.form.bioavailability')}<input name="F" type="text" inputmode="decimal" value="${decimalText(s.F,mark)}"></label>`;
}
function unitField(s,{th}) {
  if (s.unit_locked) return `<p>${th('medicines.form.unitFixed',{b:text=>`<strong>${text}</strong>`},{unit:doseUnit(s)})}</p><p class="fine">${th('medicines.form.unitLocked')}</p>`;
  return `<label>${th('medicines.form.unit')}<select name="dose_unit">${['mg','IU'].map(unit=>`<option${unit===doseUnit(s)?' selected':''}>${unit}</option>`).join('')}</select></label>`;
}
export function customMedicationFields(s={},locale,i18n=english) {
  return `<label>${i18n.th('medicines.form.name')}<input name="name" maxlength="80" required value="${e(s.name??'')}"></label>${routeField(s.route,i18n)}${unitField(s,i18n)}${pkFields(s,true,locale,i18n)}`;
}
export function referenceMedicationFields(picked,locale,i18n=english) {
  return customMedicationFields(picked && !picked.builtIn ? picked : {},locale,i18n) + `<div data-reference-source>${referenceSource(picked,i18n)}</div>`;
}
export function medicationPayload(fields,i18n=english) {
  const {t}=i18n;
  const custom=fields.name!==undefined,values=['halfLife','tmax','F'].map(k=>fields[k]==null||String(fields[k]).trim()===''?null:parseDecimal(fields[k],{min:k==='halfLife'?.01:.000001}));
  if(custom&&values.some(v=>v===null)&&!values.every(v=>v===null))throw new Error(t('medicines.form.levelFields'));
  const pk={halfLife:values[0],tmax:values[1],F:custom?values[2]:values[2]??1};
  // i18n-4-2b: engine.js's refusal (the server's pk_range) in the reader's words; engine.js stays as the website copies it.
  if(!custom||!values.every(v=>v===null))try{validatePK(pk);}catch{throw Object.assign(new RangeError(errorText({code:'pk_range'},i18n)),{code:'pk_range'});}
  if(custom&&!ROUTES.includes(fields.route??'Injection'))throw new Error(t('medicines.form.chooseRoute',{injection:routeLabel(ROUTES[0],i18n),byMouth:routeLabel(ROUTES[1],i18n)}));
  return {...(custom?{name:fields.name,route:fields.route??'Injection',...(fields.dose_unit===undefined?{}:{dose_unit:fields.dose_unit})}:{}),...pk};
}
// i18n-3-7: the "Add your own medication" dialog of the medicine select, drawn and bound with the viewer's
// translator (the loaded data's). Its title is the select's own link text, and its peak rule and button the
// Settings form's words.
// dose-catalog-1 r2: `choices`, the person's catalog, decides which products the search finds (reference-ui.js).
export function renderMedicationDialog({staticOpen=false,query='',picked=null,locale,i18n=english,choices}={}) {
  const {th}=i18n;
  return `<dialog id="medication-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="medication-title"><div class="dialog-heading"><h2 id="medication-title">${th('medicines.select.addOwn')}</h2><button type="button" data-action="close" data-medication-close aria-label="${th('medicines.dialog.close')}">×</button></div>${renderReferenceSearch({query,picked,i18n,choices})}<form>${referenceMedicationFields(picked,locale,i18n)}<p class="fine">${th('medicines.custom.peakRule')} ${th('medicines.dialog.settings')}</p><p role="alert"></p><button class="primary" type="submit">${th('medicines.add.submit')}</button></form></dialog>`;
}
// Append a sibling dialog: never redraw or replace the caller's form.
export function openMedicationDialog({data,select,dialogRoot,api,current=()=>true,onSelected=()=>{}}) {
  if(dialogRoot.querySelector('#medication-dialog'))return;
  const i18n=i18nOf(data);
  dialogRoot.insertAdjacentHTML('beforeend',renderMedicationDialog({i18n}));
  const dialog=dialogRoot.querySelector('#medication-dialog'),form=dialog.querySelector('form');
  bindReferenceAdd(dialog,()=>dialog.open&&current(),undefined,i18n,data.choices);
  let savedId=null;
  dialog.addEventListener('close',()=>{dialog.remove();if(select.isConnected)select.focus();});
  dialog.querySelector('[data-medication-close]').onclick=()=>dialog.close();
  form.addEventListener('submit',async event=>{
    event.preventDefault();event.stopPropagation();const button=form.querySelector('[type="submit"]');button.disabled=true;
    try{
      if(!savedId)savedId=(await api('medications','POST',medicationPayload(Object.fromEntries(new FormData(form)),i18n))).id;
      const catalog=await api('medications');Object.assign(data,catalog);
      select.innerHTML=medicationOptions(data.choices,savedId,i18nOf(data));select.value=savedId;
      select.dispatchEvent(new Event('change',{bubbles:true}));select.dispatchEvent(new Event('input',{bubbles:true}));
      onSelected(savedId);dialog.close();
    }catch(error){form.querySelector('[role="alert"]').textContent=errorText(error,i18n);button.textContent=i18n.t(savedId?'medicines.dialog.loadSaved':'medicines.add.submit');button.disabled=false;}
  });
  dialog.showModal();
}
