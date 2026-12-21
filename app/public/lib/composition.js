import { orderedMedications } from './catalog.js';
import { amountWithUnit } from './chart.js';
import { numberFormat } from './time.js';

// composition-1 (Glemway/CagriSema step 1): the one answer to "what does this dose contain".
// A dose, a plan or a planned dose names one medicine, its catalog choice. Every product today
// contains one substance. A combination product's choice lists its `components` in label order,
// each at the full recorded dose, so a dose of 1.7 is 1.7 mg of each ("1.7 mg/1.7 mg"). One
// injection stays one entry, one marker and one pen; only the level lines split, one per
// substance, and every product that contains a substance feeds that substance's one line
// (Daniel's decisions, 18 Dec 2026). Two catalog entries, a drug name and a brand, can share
// one composition. The Worker bundles this module too.

// The catalog choice a record names: its brand or custom medicine, or a planned dose's medicine
// (as logs.js medicationOf).
const choiceOf=(data,row)=>{
  const id=row?.medication_id??row?.brand_id??row?.custom_id;
  return id==null?undefined:(data?.choices??[]).find(m=>m.id===id);
};
// Components are substance ids, or {substance_id} rows as an API record lists them.
const substanceIds=parts=>parts.map(part=>typeof part==='string'?part:part.substance_id);
// The substance a stored dose, plan or supply keeps: its own substance, or else its custom medicine. A combination
// product's rows store their first component (the anchor). logs.js (symptom history) and planner.js (a planned dose's
// substance) read it here since step 5, when the AI chart began inlining this module.
export const storedSubstance=row=>row.substance_id??row.custom_id;

// The substances a dose, plan, planned dose or catalog choice contains, in label order. With a
// combination choice, its components, whichever of its entries the record names. Otherwise a
// stored record keeps the rule it always had: its substance, or else its custom medicine. A
// planned dose (planner.js occurrence) carries its plan's substance, and a bare medicine id
// resolves through its choice. A combination's first component is the substance its rows store.
export function componentsOf(data,row){
  const choice=choiceOf(data,row),parts=choice?.components??row.components;
  if(parts?.length)return substanceIds(parts);
  if('substance_id' in row||'custom_id' in row)return [storedSubstance(row)];
  return [row.substance??choice?.substance_id];
}

// One engine contribution for each substance of each dose or planned dose: the record itself,
// with its time (`at`), the substance it adds to (`substance`) and its event (`event_id`, the
// record's id), so the parts of one injection stay one event.
// dose-graph-1 (step 5): a combination's contributions also carry how many substances it has (`parts`) and its
// product's name (`product`), so the graph marks the injection once and states its pair. Others are unchanged.
export function expandDoses(data,rows){
  return rows.flatMap(row=>{
    const at=row.occurred_at!=null?Date.parse(row.occurred_at):row.at,parts=componentsOf(data,row);
    const pair=parts.length>1?{parts:parts.length,product:choiceOf(data,row)?.name}:{};
    return parts.map(substance=>({...row,at,substance,event_id:row.id,...pair}));
  });
}

// A dose as its pen states it: the recorded amount once for each substance, "1.7 mg" or
// "1.7 mg/1.7 mg", never a sum. Each amount as the Logbook writes it (logs-ui.js): the viewer's
// locale and decimal mark, up to 3 decimals, and a no-break space before mg or IU.
export function doseText(amount,components,unit='mg',locale){
  const one=amountWithUnit(numberFormat({maximumFractionDigits:3},locale).format(Number(Number(amount).toFixed(3))),unit);
  return Array(Math.max(1,components?.length??0)).fill(one).join('/');
}

// dose-entry-1 (Glemway/CagriSema step 3): the substances a medicine's dose field is for when there are two or more,
// a combination choice's components; none for a product of one substance, whose field is unchanged.
export function doseComponents(data,id){
  const parts=(data?.choices??[]).find(m=>m.id===id)?.components;
  return parts?.length>1?substanceIds(parts):[];
}
// Whether a person's own amount of one medicine may fill the dose field of another: the same medicine, or two
// entries of one combination (CagriSema and Glemway). A product of one substance and a combination never share one.
export function sameProduct(data,a,b){
  if(a===b)return true;
  const parts=doseComponents(data,a);
  return parts.length>0&&parts.join('\n')===doseComponents(data,b).join('\n');
}
// A typed amount as the dose field's preview shows it: the person's own digits and decimal mark, unchanged, once for
// each substance ("1.7 mg/1.7 mg"), never a sum.
export const typedDoseText=(text,components,unit='mg')=>Array(Math.max(1,components?.length??0)).fill(amountWithUnit(text,unit)).join('/');

// dose-text-1 (Glemway/CagriSema step 4): the one paired-dose text, wherever a dose is shown. `one` is the dose as
// that place already shows it (its own number format, with or without its unit). A combination product repeats it
// once per substance, as on the pen: "1.7 mg/1.7 mg", or "1.7/1.7" where the place leaves the unit out; never a sum.
// Any other medicine's text is `one`, unchanged. `row` is a dose, plan, planned dose or recorded value naming its medicine.
const recordComponents=(data,row)=>doseComponents(data,row?.medication_id??row?.brand_id??row?.custom_id);
export function pairedDose(data,row,one){
  const parts=recordComponents(data,row);
  return parts.length?parts.map(()=>one).join('/'):one;
}
// Where there is room (Daniel's P7): a combination dose's substances as sub-items, each with `one` as the place shows
// it, "Semaglutide 1.7 mg" and "Cagrilintide 1.7 mg". None for any other medicine.
export function doseParts(data,row,one){
  return recordComponents(data,row).map(id=>`${(data?.substances??[]).find(s=>s.id===id)?.name??id} ${one}`);
}

// dose-graph-1 (step 5): the order of the graph's lines (and Now cards). The data's own order, except that a
// combination's later substances follow its first: "Semaglutide (CagriSema)", then "Cagrilintide (CagriSema)". So a
// line keeps its colour when a person switches from a product of one substance to the combination. `medications` are
// the catalog ids whose doses feed the graph. Without a combination the order is unchanged.
export function lineOrder(data,lines,medications=[]){
  const ordered=[...lines],at=id=>ordered.findIndex(line=>line.id===id);
  for(const id of medications){
    const parts=doseComponents(data,id);
    for(let i=1;i<parts.length;i++){
      const later=at(parts[i]);
      if(later<0||at(parts[i-1])<0||later===at(parts[i-1])+1)continue;
      const [line]=ordered.splice(later,1);ordered.splice(at(parts[i-1])+1,0,line);
    }
  }
  return ordered;
}

// A level line's name: the substance's own name, with the drug name of each combination product
// that feeds the line in brackets. "Semaglutide (CagriSema)" whichever of its entries was logged,
// also when Wegovy or Ozempic doses feed the same line; plain "Semaglutide" when no combination
// does. `medications` are the catalog ids whose doses feed the line. Entries with one composition
// share one drug name: the first of them in catalog order, where drug names come before brands
// (MEDICATION_ORDER), as Semaglutide comes before Wegovy.
export function lineName(data,substance,medications=[]){
  const choices=data?.choices??[],combined=m=>m?.components?.length>1,key=m=>substanceIds(m.components).join('\n'),names=[];
  for(const id of medications){
    const choice=choices.find(m=>m.id===id);
    if(!combined(choice))continue;
    const name=orderedMedications(choices.filter(m=>combined(m)&&key(m)===key(choice)))[0].name;
    if(!names.includes(name))names.push(name);
  }
  return names.length?`${substance.name} (${names.join(', ')})`:substance.name;
}
