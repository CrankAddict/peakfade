// Glemway/CagriSema step 2 (CP3): combination products ship dark behind one switch, as Garmin did.
// Migration 0040 adds the catalog rows below. While COMBINATION_ENABLED is false they stay out of every
// medicine list, catalog read and download, and a write that names one is refused as an unknown
// medicine is. An account whose own records already name one (only possible after a later switch-off)
// still reads the rows, so its saved entries keep working; it cannot add new ones. CP13 turns it on.
// dose-enable-1 (Glemway/CagriSema step 12, PLAN CP13): on. Rollback is this one line set to false again (DEPLOY.md); no
// row is ever deleted for it.
export const COMBINATION_ENABLED=true;

// The products 0040 adds and their components in label order, each at the full recorded dose. Two
// catalog entries, a drug name and a brand, share one composition (Daniel 63715). The first component
// is the substance the brand row stores (its anchor). migrations/0040_combination_products.sql writes the
// same rows into brand_components; test/combination.test.mjs keeps the two equal.
export const COMBINATION_PRODUCTS=Object.freeze({
  cagrisema:Object.freeze(['semaglutide','cagrilintide']),
  glemway:Object.freeze(['semaglutide','cagrilintide']),
});
// The substances only these products contain.
export const COMBINATION_SUBSTANCES=Object.freeze(['cagrilintide']);
const BRANDS=Object.freeze(Object.keys(COMBINATION_PRODUCTS));
const quoted=ids=>ids.map(id=>`'${id}'`).join(',');

// Whether a write may name this catalog id (a brand or a substance).
export const released=(id,enabled=COMBINATION_ENABLED)=>enabled||!(BRANDS.includes(id)||COMBINATION_SUBSTANCES.includes(id));

// The WHERE clause of one subject's catalog read of `substances` or `brands`, and its arguments. Nothing
// while the switch is on. Off, it leaves the unreleased rows out unless the subject's own doses, plans,
// supplies, model overrides or phase texts already name one. It reads no table 0040 adds, so a Worker
// deployed before the migration answers as before (DEPLOY.md: Worker first, then 0040).
export function catalogFilter(table,subject='?',args=[],enabled=COMBINATION_ENABLED){
  if(enabled)return {where:'',args:[]};
  const brands=quoted(BRANDS),substances=quoted(COMBINATION_SUBSTANCES);
  const named=[['jabs','brand_id',brands],['plans','brand_id',brands],['vials','brand_id',brands],
    ['pk_overrides','substance_id',substances],['phase_text_overrides','substance_key',substances]]
    .map(([name,column,ids])=>`EXISTS(SELECT 1 FROM ${name} WHERE user_id=${subject} AND ${column} IN (${ids}))`);
  return {where:` WHERE (id NOT IN (${table==='brands'?brands:substances}) OR ${named.join(' OR ')})`,args:named.flatMap(()=>args)};
}

// A combination product's catalog choice carries its components; every other choice is unchanged.
export const components=id=>Object.hasOwn(COMBINATION_PRODUCTS,id)?{components:[...COMBINATION_PRODUCTS[id]]}:{};
// dose-pens-1 (Glemway/CagriSema step 10): two catalog entries of one combination are one product for supplies (a
// CagriSema-logged dose may use a Glemway-logged pen); a brand of one substance never matches one, as 0041's triggers say.
export const sameProduct=(a,b)=>a===b||Object.hasOwn(COMBINATION_PRODUCTS,a)&&Object.hasOwn(COMBINATION_PRODUCTS,b)&&COMBINATION_PRODUCTS[a].join('+')===COMBINATION_PRODUCTS[b].join('+');
// One single-dose pen holds 0.75 mL (PI section 3); a supply has 1 to 100 of them (0041).
export const PEN_ML=0.75,MAX_PENS=100;
// Migration 0041 adds pens and mg_per_pen to every supply row. While the switch is off, the app, its downloads and the
// API read a supply (SELECT *) as before, without the two keys. With it on, the app's own reads (its bootstrap, Supplies and
// the coach view) name them only for a CagriSema or Glemway supply, so every other supply reads as before; the downloads
// (format 10 and 2) and the API's records list both for every supply.
export const supplyRow=(row,enabled=COMBINATION_ENABLED)=>{
  if(!row||typeof row!=='object'||enabled&&(row.pens!=null||row.mg_per_pen!=null))return row;
  const {pens,mg_per_pen,...rest}=row;return rest;
};

// dose-export-1 (Glemway/CagriSema step 9): the downloads' catalog.brand_components, the rows of migration 0040's
// table for the catalog brands a download lists, from the constant above (test/combination.test.mjs keeps the two equal).
export const brandComponents=brands=>brands.filter(b=>Object.hasOwn(COMBINATION_PRODUCTS,b.id))
  .flatMap(b=>COMBINATION_PRODUCTS[b.id].map((substance_id,i)=>({brand_id:b.id,substance_id,position:i+1})));
// Whether one subject's own doses, plans or supplies name a combination product: one row, `present` 1 or 0. The CSV
// downloads add their dose_basis and components columns only then, as an IU medicine adds the unit column.
// dose-enable-1: or for a subject given as SQL with its arguments (a coach's scope, view-context.js coachScope).
export function combinationRecords(db,uid,{subject='?',args=[uid]}={}){
  const named=['jabs','plans','vials'].map(table=>`EXISTS(SELECT 1 FROM ${table} WHERE user_id=${subject} AND brand_id IN (${quoted(BRANDS)}))`);
  return db.prepare(`SELECT (${named.join(' OR ')}) AS present`).bind(...named.flatMap(()=>args));
}

// dose-enable-1 (PLAN section 2, "Old app windows"): from this release the app sends this header on every /api call
// (public/lib/session.js APP_CAPABILITIES). An app window opened before it cannot show a combination product, so the app's
// own API (worker.js) answers a request without it 409 app_update_required, a JSON error whose sentence an older window
// shows (with Reload on its loading screen), when the request reads a subject (own or coached) whose doses, plans or
// supplies name CagriSema or Glemway, or when it writes either product. Every other request without the header is
// answered as before. This does not depend on the switch, so after a rollback an old window still never shows half of a
// saved product. The public API and MCP have no app window and are not gated.
export const CAPABILITY_HEADER='X-Peakfade-Capabilities',APP_CAPABILITY='combination-1';
export const capableClient=request=>(request.headers.get(CAPABILITY_HEADER)??'').split(',').some(token=>token.trim()===APP_CAPABILITY);
// The medicine an app write names: a dose, a supply or a new plan (medication_id), a plan edit (plan) or a logged dose (jab).
export const namesCombination=body=>!!body&&typeof body==='object'&&[body,body.jab,body.plan]
  .some(part=>!!part&&typeof part==='object'&&typeof part.medication_id==='string'&&Object.hasOwn(COMBINATION_PRODUCTS,part.medication_id));

// dose-enable-1 (Daniel 34b): a CagriSema or Glemway supply stores total_mg as pens x mg_per_pen exactly (0041's trigger
// checks that product), which can be a float such as 7.199999999999999 for 3 x 2.4. Every download (data.json, the API and
// MCP exports, the shared export and supplies.csv) shows that total rounded to 15 significant digits, the rule logs.js
// already uses for syringe units, so it reads 7.2. A supply is a pen supply by its product (0041 gives every CagriSema or
// Glemway supply pens), so this holds in format 9 and 1 too, which leave the pens out. Other supplies and the stored value
// are unchanged.
export const penTotal=row=>row&&typeof row==='object'&&typeof row.brand_id==='string'&&Object.hasOwn(COMBINATION_PRODUCTS,row.brand_id)&&typeof row.total_mg==='number'?{...row,total_mg:Number(row.total_mg.toPrecision(15))}:row;
// dose-enable-1b (Daniel 64283, 1b): the same rule wherever a reader receives a pen supply's total, with the switch on or off:
// API and MCP records and their components (api-reads.js, api-read-data.js), the changes feed (api-feed.js), the app's and
// the coach view's supplies (logs-api.js, subject-reads.js) and the change history's before and after values
// (change-history.js, and coach-lifecycle.js for the downloads). Only on output: stored values, versions, guards and
// comparisons keep the exact product. An audit side is JSON text that holds only what changed, so a pen supply is known
// there by its pens, its strength per pen or its product. Only its total_mg number is rewritten, and only when rounding
// changes it, so every other byte, and every other supply's text, stays as stored. The text is a flat row: one total_mg key,
// whose number is the parsed one; anything else is left as it is.
const KEY='"total_mg":',TOTAL_MG=/"total_mg":(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][-+]?\d+)?)/;
export function penTotalText(text){
  if(typeof text!=='string'||!text.includes(KEY))return text;
  let value;try{value=JSON.parse(text);}catch{return text;}
  const pen=!!value&&typeof value==='object'&&(value.pens!=null||value.mg_per_pen!=null||typeof value.brand_id==='string'&&Object.hasOwn(COMBINATION_PRODUCTS,value.brand_id));
  if(!pen||typeof value.total_mg!=='number'||text.indexOf(KEY)!==text.lastIndexOf(KEY)||Number(TOTAL_MG.exec(text)?.[1])!==value.total_mg)return text;
  const rounded=Number(value.total_mg.toPrecision(15));
  return rounded===value.total_mg?text:text.replace(TOTAL_MG,KEY+rounded);
}
// A change-history event (change-history.js historyProjection, coach-lifecycle.js coachExport); any other event is unchanged.
export function penTotalEvent(event){
  if(event?.entity_kind!=='supplies')return event;
  const before=penTotalText(event.before_json),after=penTotalText(event.after_json);
  return before===event.before_json&&after===event.after_json?event:{...event,before_json:before,after_json:after};
}
