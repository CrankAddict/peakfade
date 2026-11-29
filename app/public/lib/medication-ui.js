import { keepMg, escapeHTML as e } from './chart.js';
import { doseUnit, ROUTES, orderedMedications } from './catalog.js';
import { validatePK } from './engine.js';
import { bindReferenceAdd, referenceSource, renderReferenceSearch } from './reference-ui.js';
import { parseDecimal, decimalMark, decimalText } from './decimal.js';

export function updateDoseLabels(form,unit) {
  for(const input of form.querySelectorAll('[name="dose"],[name="step_dose"]')){
    const label=input.closest('label').firstChild,text=`Dose (${unit})`;
    if(label.nodeValue!==text){input.value='';label.nodeValue=text;}
  }
}

export function medicationOptions(choices,id='') {
  const ordered=orderedMedications(choices),routes=ROUTES.filter(route=>ordered.some(m=>(m.route??'Injection')===route));
  const options=list=>list.map(m=>`<option value="${e(m.id)}"${m.id===id?' selected':''}>${e(keepMg(m.name))}</option>`).join('');
  return '<option value="">Choose medication</option>'+(routes.length>1?routes.map(route=>`<optgroup label="${route}">${options(ordered.filter(m=>(m.route??'Injection')===route))}</optgroup>`).join(''):options(ordered));
}
export function medicationSelect(choices,id='') {
  return `<label>Medication<select name="medication_id" required>${medicationOptions(choices,id)}</select></label><p class="fine"><a href="#add-medication" data-add-medication>Add your own medication</a></p>`;
}
export function routeField(route='Injection') {
  return `<label>How it's taken<select name="route" required>${ROUTES.map(r=>`<option${r===route?' selected':''}>${r}</option>`).join('')}</select></label>`;
}
export function pkFields(s={},optional=false,locale) {
  const required=optional?'':' required',mark=decimalMark(locale);
  return `${optional?'<p class="fine">Leave all three level fields empty to log usage without a level estimate.</p>':''}<div class="form-grid"><label>Half-life (hours)<input name="halfLife" type="text" inputmode="decimal"${required} value="${decimalText(s.halfLife,mark)}"></label><label>Time to peak (hours)<input name="tmax" type="text" inputmode="decimal"${required} value="${decimalText(s.tmax,mark)}"></label></div><label>Bioavailability (0–1)<input name="F" type="text" inputmode="decimal" value="${decimalText(s.F,mark)}"></label>`;
}
function unitField(s) {
  if (s.unit_locked) return `<p>Dose unit: <strong>${doseUnit(s)}</strong></p><p class="fine">The dose unit is locked because this medicine has doses, plans or supplies.</p>`;
  return `<label>Dose unit<select name="dose_unit">${['mg','IU'].map(unit=>`<option${unit===doseUnit(s)?' selected':''}>${unit}</option>`).join('')}</select></label>`;
}
export function customMedicationFields(s={},locale) {
  return `<label>Name<input name="name" maxlength="80" required value="${e(s.name??'')}"></label>${routeField(s.route)}${unitField(s)}${pkFields(s,true,locale)}`;
}
export function referenceMedicationFields(picked,locale) {
  return customMedicationFields(picked && !picked.builtIn ? picked : {},locale) + `<div data-reference-source>${referenceSource(picked)}</div>`;
}
export function medicationPayload(fields) {
  const custom=fields.name!==undefined,values=['halfLife','tmax','F'].map(k=>fields[k]==null||String(fields[k]).trim()===''?null:parseDecimal(fields[k],{min:k==='halfLife'?.01:.000001}));
  if(custom&&values.some(v=>v===null)&&!values.every(v=>v===null))throw new Error('Enter all three level fields, or leave all three empty.');
  const pk={halfLife:values[0],tmax:values[1],F:custom?values[2]:values[2]??1};
  if(!custom||!values.every(v=>v===null))validatePK(pk);
  if(custom&&!ROUTES.includes(fields.route??'Injection'))throw new Error('Choose Injection or By mouth.');
  return {...(custom?{name:fields.name,route:fields.route??'Injection',...(fields.dose_unit===undefined?{}:{dose_unit:fields.dose_unit})}:{}),...pk};
}
export function renderMedicationDialog({staticOpen=false,query='',picked=null,locale}={}) {
  return `<dialog id="medication-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="medication-title"><div class="dialog-heading"><h2 id="medication-title">Add your own medication</h2><button type="button" data-action="close" data-medication-close aria-label="Close medication dialog">×</button></div>${renderReferenceSearch({query,picked})}<form>${referenceMedicationFields(picked,locale)}<p class="fine">Time to peak must be less than about 1.44 times the half-life. Edit or delete your medicines in Settings.</p><p role="alert"></p><button class="primary" type="submit">Add medication</button></form></dialog>`;
}
// Append a sibling dialog: never redraw or replace the caller's form.
export function openMedicationDialog({data,select,dialogRoot,api,current=()=>true,onSelected=()=>{}}) {
  if(dialogRoot.querySelector('#medication-dialog'))return;
  dialogRoot.insertAdjacentHTML('beforeend',renderMedicationDialog());
  const dialog=dialogRoot.querySelector('#medication-dialog'),form=dialog.querySelector('form');
  bindReferenceAdd(dialog,()=>dialog.open&&current());
  let savedId=null;
  dialog.addEventListener('close',()=>{dialog.remove();if(select.isConnected)select.focus();});
  dialog.querySelector('[data-medication-close]').onclick=()=>dialog.close();
  form.addEventListener('submit',async event=>{
    event.preventDefault();event.stopPropagation();const button=form.querySelector('[type="submit"]');button.disabled=true;
    try{
      if(!savedId)savedId=(await api('medications','POST',medicationPayload(Object.fromEntries(new FormData(form))))).id;
      const catalog=await api('medications');Object.assign(data,catalog);
      select.innerHTML=medicationOptions(data.choices,savedId);select.value=savedId;
      select.dispatchEvent(new Event('change',{bubbles:true}));select.dispatchEvent(new Event('input',{bubbles:true}));
      onSelected(savedId);dialog.close();
    }catch(error){form.querySelector('[role="alert"]').textContent=error.message;button.textContent=savedId?'Load saved medication':'Add medication';button.disabled=false;}
  });
  dialog.showModal();
}
