import { keepMg, escapeHTML as e } from './chart.js';
import { doseUnit, ROUTES, orderedMedications } from './catalog.js';
import { validatePK } from './engine.js';
import { bindReferenceAdd, referenceSource, renderReferenceSearch } from './reference-ui.js';
import { parseDecimal, decimalMark, decimalText } from './decimal.js';
import { english } from './i18n/translator.js';
import { i18nOf, routeLabel, codeOption, unitAttribute, labelUnit } from './i18n/labels.js';
import { errorText } from './session.js';

// The label of a dose amount, up to its input; its unit is read back with labelUnit.
export function doseLabel(unit,i18n=english,className='') {
  const text=i18n.t('values.doseField',{unit});
  return `<label${className?` class="${className}"`:''}${unitAttribute(unit,text)}>${e(text)}`;
}
// A medicine with another unit empties a typed amount. The unit is compared, never the label's text.
export function updateDoseLabels(form,unit,i18n=english) {
  for(const input of form.querySelectorAll('[name="dose"],[name="step_dose"]')){
    const label=input.closest('label'),text=i18n.t('values.doseField',{unit});
    if(labelUnit(label)===unit)continue;
    input.value='';label.firstChild.nodeValue=text;
    if(label.dataset){if(unitAttribute(unit,text))label.dataset.unit=unit;else delete label.dataset.unit;}
  }
}

export function medicationOptions(choices,id='',i18n=english) {
  const ordered=orderedMedications(choices),routes=ROUTES.filter(route=>ordered.some(m=>(m.route??'Injection')===route));
  const options=list=>list.map(m=>`<option value="${e(m.id)}"${m.id===id?' selected':''}>${e(keepMg(m.name))}</option>`).join('');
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
export function renderMedicationDialog({staticOpen=false,query='',picked=null,locale,i18n=english}={}) {
  const {th}=i18n;
  return `<dialog id="medication-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="medication-title"><div class="dialog-heading"><h2 id="medication-title">${th('medicines.select.addOwn')}</h2><button type="button" data-action="close" data-medication-close aria-label="${th('medicines.dialog.close')}">×</button></div>${renderReferenceSearch({query,picked,i18n})}<form>${referenceMedicationFields(picked,locale,i18n)}<p class="fine">${th('medicines.custom.peakRule')} ${th('medicines.dialog.settings')}</p><p role="alert"></p><button class="primary" type="submit">${th('medicines.add.submit')}</button></form></dialog>`;
}
// Append a sibling dialog: never redraw or replace the caller's form.
export function openMedicationDialog({data,select,dialogRoot,api,current=()=>true,onSelected=()=>{}}) {
  if(dialogRoot.querySelector('#medication-dialog'))return;
  const i18n=i18nOf(data);
  dialogRoot.insertAdjacentHTML('beforeend',renderMedicationDialog({i18n}));
  const dialog=dialogRoot.querySelector('#medication-dialog'),form=dialog.querySelector('form');
  bindReferenceAdd(dialog,()=>dialog.open&&current(),undefined,i18n);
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
