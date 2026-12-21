// dose-api-1 (Glemway/CagriSema step 8, PLAN section 4): what a dose-bearing API record contains, and what a dose
// written through the API means. Only while the combination switch is on; off, every record and body is untouched.
// Read: every dose, plan (and its steps), planned dose and waiting dose carries dose_basis 'per_component' and its
// ordered components, each with the record's own amount (dose_mg, or dose_iu for an IU medicine), never a sum or a
// share. A combination product's record shows substance_id (a planned dose: substance) null, not the anchor it
// stores, so a consumer keyed on that field sees an unknown medicine rather than half of the product.
// Write: one numeric dose per record, the amount of each ingredient; a combination product's dose must say so with
// dose_basis 'per_component'. The amount is stored as sent: the server never halves a presumed total.
import { apiFail } from './api-errors.js';
import { COMBINATION_PRODUCTS,COMBINATION_SUBSTANCES } from './combination.js';
import { storedSubstance } from '../public/lib/composition.js';
import { MEDICATIONS } from '../public/lib/catalog.js';

export const DOSE_BASIS='per_component';
export const isCombination=id=>typeof id==='string'&&Object.hasOwn(COMBINATION_PRODUCTS,id);
const productOf=row=>row?.medication_id??row?.brand_id??null;
const parts=(row,dose)=>{
  // A planned dose names its substance as `substance` (planner.js occurrence); a stored row as composition.js reads it.
  const key=row.dose_unit==='IU'?'dose_iu':'dose_mg',ids=isCombination(productOf(row))?COMBINATION_PRODUCTS[productOf(row)]:[storedSubstance(row)??row.substance];
  return ids.map(substance_id=>({substance_id,[key]:dose}));
};
export function apiDose(row,enabled){
  if(!enabled||!row||typeof row!=='object'||!Object.hasOwn(row,'dose'))return row;
  const out={...row,dose_basis:DOSE_BASIS,components:parts(row,row.dose)};
  if(isCombination(productOf(row))){
    if(Object.hasOwn(out,'substance_id'))out.substance_id=null;
    if(Object.hasOwn(out,'substance'))out.substance=null;
  }
  if(Array.isArray(row.steps))out.steps=row.steps.map(step=>({...step,dose_basis:DOSE_BASIS,components:parts(row,step.dose)}));
  if(row.matching_dose&&typeof row.matching_dose==='object')out.matching_dose=apiDose(row.matching_dose,enabled);
  return out;
}
export const apiDoses=(rows,enabled)=>enabled&&Array.isArray(rows)?rows.map(row=>apiDose(row,enabled)):rows;

// dose-pens-1 (Glemway/CagriSema step 10): a supply record that names a medicine states its basis and components too, as
// the step 8 records do: each component carries the record's own amount, never a sum or a share. A supply's own amount is
// its stored total, so a single product's one component is {substance_id, total_mg} (total_iu for an IU medicine); the
// record keeps its fields and gains no substance_id of its own, as it never had one. A CagriSema or Glemway pen lists each
// ingredient at its per-pen strength (mg_per_pen) with that ingredient's total over its pens, and shows substance_id null,
// so a consumer keyed on a substance sees an unknown medicine rather than half of the product. Other supplies (pieces)
// name no medicine and are unchanged.
const substanceOf=row=>row.custom_id??MEDICATIONS.find(m=>m.id===row.brand_id)?.substance_id??null;
export function apiSupply(row,enabled){
  if(!enabled||!row||typeof row!=='object'||row.type==='Other'||row.brand_id==null&&row.custom_id==null)return row;
  if(isCombination(row.brand_id))return {...row,substance_id:null,dose_basis:DOSE_BASIS,
    components:COMBINATION_PRODUCTS[row.brand_id].map(substance_id=>({substance_id,mg_per_pen:row.mg_per_pen??null,total_mg:row.total_mg}))};
  const key=Object.hasOwn(row,'total_iu')?'total_iu':'total_mg';
  return {...row,dose_basis:DOSE_BASIS,components:[{substance_id:substanceOf(row),[key]:row[key]}]};
}
export const apiSupplies=(rows,enabled)=>enabled&&Array.isArray(rows)?rows.map(row=>apiSupply(row,enabled)):rows;

// The substances only a combination contains are listed for the estimates they have, with this source note.
export const COMBINATION_SOURCE_WARNING='Used only within CagriSema and Glemway, one injection that also contains semaglutide; it is never logged on its own.';
export function apiCatalog(model,enabled){
  if(!enabled)return model;
  model.substances=model.substances.map(s=>COMBINATION_SUBSTANCES.includes(s.id)?{...s,source_warning:COMBINATION_SOURCE_WARNING}:s);
  return model;
}

// A dose-bearing write body: a dose or plan, which always names its medicine (the app handlers require
// medication_id, also on an update). A combination product's dose needs dose_basis 'per_component'; any other
// medicine may send it. Any other value is refused. The field is removed before the shared app handler sees the
// body, which stores the amount as sent.
function basis(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return value;
  const {dose_basis,...rest}=value;
  if(dose_basis!==undefined&&dose_basis!==DOSE_BASIS)apiFail(400,'invalid_dose_basis');
  if(dose_basis===undefined&&Object.hasOwn(rest,'dose')&&isCombination(rest.medication_id))apiFail(400,'dose_basis_required');
  return dose_basis===undefined?value:rest;
}
// `target` is the app resource the API write reaches: jabs, plans, dose-actions or occurrences.
export function doseBasisBody(target,body,enabled){
  if(!enabled||!body||typeof body!=='object'||Array.isArray(body))return body;
  if(target==='jabs'||target==='plans'&&!Object.hasOwn(body,'plan'))return basis(body);
  if(target==='plans')return {...body,plan:basis(body.plan)};
  if(['dose-actions','occurrences'].includes(target)&&Object.hasOwn(body,'jab'))return {...body,jab:basis(body.jab)};
  return body;
}
