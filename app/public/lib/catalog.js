// Owner/Coach source audits, checked 11-12 Nov 2026. See Sources for fact mappings.
export const SUBSTANCES = [
  { id: 'semaglutide', name: 'Semaglutide', route: 'Injection', halfLife: 168, tmax: 48, F: 0.89,
    source: 'Wegovy EU SmPC 5.2: half-life about 1 week, F 89%. Ozempic US PI 12.3: peak 1–3 days. Model uses 168 h and 48 h. Checked 11 Nov 2026.',
    url: 'https://www.ema.europa.eu/en/documents/product-information/wegovy-epar-product-information_en.pdf', warning: '' },
  { id: 'tirzepatide', name: 'Tirzepatide', route: 'Injection', halfLife: 132, tmax: 24, F: 0.8,
    source: 'Mounjaro EU SmPC 5.2: half-life about 5 days, peak 8–72 h, F 80%. Zepbound US PI 12.3: half-life 5–6 days, median peak 24 h. Model uses 132 h (5.5 days) and 24 h. Checked 11 Nov 2026.',
    url: 'https://www.ema.europa.eu/en/documents/product-information/mounjaro-epar-product-information_en.pdf', warning: '' },
  { id: 'retatrutide', name: 'Retatrutide', route: 'Injection', halfLife: 144, tmax: 24, F: 1,
    source: 'Urva S et al. Lancet 2022;400:1869–81, PMID 36354040: half-life approximately 6 days. Peak and F not verified.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/36354040/', warning: 'Investigational. Peak 24 h and bioavailability 100% are unverified assumptions.' },
  // dose-catalog-1 (Glemway/CagriSema step 11): migration 0040's row, unchanged. Used only within CagriSema and Glemway
  // (COMBINATIONS below); no catalog entry is cagrilintide alone.
  { id: 'cagrilintide', name: 'Cagrilintide', route: 'Injection', halfLife: 168, tmax: 48, F: 0.82,
    source: 'Glemway PI 12.3 (Dec 2026, ref. 5923872): cagrilintide half-life about 1 week, peak 1–3 days, F 82%. Model uses 168 h, 48 h and F 82%. Checked 18 Dec 2026.',
    url: 'https://www.novo-pi.com/glemway.pdf', warning: '' },
  { id: 'semaglutide-oral', name: 'Oral semaglutide', route: 'By mouth', halfLife: 168, tmax: 1, F: 0.015,
    source: 'Wegovy tablets US PI 12.3, DailyMed, published 30 Jun 2026: half-life about 1 week, peak 1 h, F about 1–2%. Rybelsus/Ozempic tablets US PI 12.3, published 19 Aug 2026: 1.5/4/9 mg tablets, peak about 1 h, F about 1–2%. Model uses 168 h, 1 h and F 1.5%. Checked 12 Nov 2026. US labels verified; EMA PDFs unavailable (HTTP 429), no EU verification.',
    url: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=ee06186f-2aa3-4990-a760-757579d8f77b', warning: "A pill's level estimate is less certain, because how much is absorbed varies from dose to dose." },
  { id: 'semaglutide-oral-3-7-14', name: 'Oral semaglutide (3/7/14 mg tablets)', route: 'By mouth', halfLife: 168, tmax: 1, F: 0.007,
    source: 'Rybelsus/Ozempic tablets US PI 12.3, DailyMed, published 19 Aug 2026: half-life about 1 week, peak about 1 h, F about 0.4–1% for 3/7/14 mg tablets. Similar exposure to 1.5/4/9 mg tablets requires separate F. Model uses 168 h, 1 h and F 0.7%. Checked 12 Nov 2026. US label verified; EMA PDFs unavailable (HTTP 429), no EU verification.',
    url: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=27f15fac-7d98-4114-a2ec-92494a91da98', warning: "A pill's level estimate is less certain, because how much is absorbed varies from dose to dose." },
  { id: 'orforglipron', name: 'Orforglipron', route: 'By mouth', halfLife: 39, tmax: 6, F: 0.77,
    source: 'Foundayo US PI 12.3, DailyMed, published 13 Aug 2026: elimination half-life about 29–49 h, peak 4–8 h, geometric mean absolute F 77% at 0.8 mg. Model uses 39 h, 6 h and F 77%. Checked 12 Nov 2026. US label verified; no EU verification.',
    url: 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=8ac446c5-feba-474f-a103-23facb9b5c62', warning: "A pill's level estimate is less certain, because how much is absorbed varies from dose to dose." },
];
export const MEDICATIONS = [
  { id: 'ozempic', name: 'Ozempic', substance_id: 'semaglutide', route: 'Injection' },
  { id: 'wegovy', name: 'Wegovy', substance_id: 'semaglutide', route: 'Injection' },
  { id: 'mounjaro', name: 'Mounjaro', substance_id: 'tirzepatide', route: 'Injection' },
  { id: 'zepbound', name: 'Zepbound', substance_id: 'tirzepatide', route: 'Injection' },
  // dose-catalog-1: 0040's two entries of one product, each storing its first substance (the anchor).
  { id: 'glemway', name: 'Glemway', substance_id: 'semaglutide', route: 'Injection' },
  { id: 'semaglutide', name: 'Semaglutide', substance_id: 'semaglutide', route: 'Injection' },
  { id: 'tirzepatide', name: 'Tirzepatide', substance_id: 'tirzepatide', route: 'Injection' },
  { id: 'retatrutide', name: 'Retatrutide', substance_id: 'retatrutide', route: 'Injection' },
  { id: 'cagrisema', name: 'CagriSema', substance_id: 'semaglutide', route: 'Injection' },
  { id: 'semaglutide-oral', name: 'Oral semaglutide', substance_id: 'semaglutide-oral', route: 'By mouth' },
  { id: 'orforglipron', name: 'Orforglipron', substance_id: 'orforglipron', route: 'By mouth' },
  { id: 'wegovy-tablet', name: 'Wegovy tablet', substance_id: 'semaglutide-oral', route: 'By mouth' },
  { id: 'rybelsus', name: 'Rybelsus 1.5/4/9 mg', substance_id: 'semaglutide-oral', route: 'By mouth' },
  { id: 'rybelsus-3-7-14', name: 'Rybelsus 3/7/14 mg', substance_id: 'semaglutide-oral-3-7-14', route: 'By mouth' },
  { id: 'foundayo', name: 'Foundayo', substance_id: 'orforglipron', route: 'By mouth' },
];
export const PAINS = ['None', 'Mild', 'Moderate', 'Severe'];
// Within each route the drug names come first, then the brands. So where several entries are one product, the first in
// this order is its drug name, and that names the product: Semaglutide for Wegovy and Ozempic, CagriSema for Glemway
// (logs.js productName, composition.js lineName). dose-catalog-1: CagriSema and Glemway are listed, so this rule, not
// the alphabetical order of unlisted names, makes a medicine with both "CagriSema".
export const MEDICATION_ORDER = ['semaglutide','tirzepatide','retatrutide','cagrisema','ozempic','wegovy','mounjaro','zepbound','glemway','semaglutide-oral','orforglipron','wegovy-tablet','rybelsus','rybelsus-3-7-14','foundayo'];
export function orderedMedications(choices) {
  const rank=m=>m.custom?MEDICATION_ORDER.length:MEDICATION_ORDER.indexOf(m.id);
  return [...choices].sort((a,b)=>(rank(a)<0?MEDICATION_ORDER.length:rank(a))-(rank(b)<0?MEDICATION_ORDER.length:rank(b))||a.name.localeCompare(b.name,'en'));
}
// dose-catalog-1: each combination product's catalog entries and its substances in label order, as server/combination.js
// COMBINATION_PRODUCTS gives them to the Worker (test/medicine-reference.test.mjs keeps the two equal). The app's views
// read a product from the choices the Worker sends (`components`, only while its switch is on); this copy serves the
// reference search and the Facts entry, which do not depend on those choices.
export const COMBINATIONS = Object.freeze([
  Object.freeze({ entries: Object.freeze(['cagrisema','glemway']), components: Object.freeze(['semaglutide','cagrilintide']) }),
]);
// A product's name from its catalog entries: one entry's own name, or the brands with the drug name in brackets,
// "Glemway (CagriSema)".
export function productTitle(entries) {
  const [drug,...brands]=orderedMedications(entries);
  return brands.length?`${brands.map(m=>m.name).join(', ')} (${drug.name})`:drug?.name??'';
}
export const SUPPLIES_NAME = 'Supplies';
export const ROUTES = ['Injection','By mouth'];
export const hasLevel = s => s != null && [s.halfLife,s.tmax,s.F].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0);
export const medicationRoute = (data,id) => data.choices.find(m=>m.id===id)?.route ?? 'Injection';
export const doseUnit = medicine => medicine?.dose_unit === 'IU' ? 'IU' : 'mg';
export const levelDecimals = unit => unit === 'IU' ? 0 : 2;
export const levelText = (value, medicine) => value.toFixed(levelDecimals(doseUnit(medicine)));
export function medicationUnit(data, medication) {
  if (medication?.dose_unit === 'IU' || medication?.dose_unit === 'mg') return medication.dose_unit;
  const id = typeof medication === 'string' ? medication : medication?.medication_id ?? medication?.custom_id ?? medication?.brand_id ?? medication?.substance_id;
  return doseUnit(data.choices?.find(m => m.id === id) ?? data.substances?.find(m => m.id === id) ?? medication);
}
export function customDoseUnit(data,id) {
  const choice=data.choices?.find(m=>m.id===id);
  return choice?.custom ? {dose_unit:doseUnit(choice)} : {};
}
export const jabRoute = (data,jab) => medicationRoute(data,jab.brand_id??jab.custom_id);
export function latestMedication(data,now=Date.now()) {
  const last=[...data.jabs].filter(j=>Date.parse(j.occurred_at)<=now).sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at))[0];
  return last?.brand_id??last?.custom_id??'';
}
export const DEFAULT_SITES = [
  'Abdomen Upper Left', 'Abdomen Upper Mid', 'Abdomen Upper Right',
  'Abdomen Mid Right', 'Abdomen Lower Right', 'Abdomen Lower Mid',
  'Abdomen Lower Left', 'Abdomen Mid Left', 'Arm Left', 'Arm Right',
  'Thigh Left', 'Thigh Right', 'Flank Left', 'Flank Right',
];
