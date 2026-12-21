import { amountWithUnit, keepMg, escapeHTML as e } from './chart.js';
import { dateFormat, numberFormat } from './time.js';
import { WATCH, WATCH_SETTLING, DEFAULT_TIPS, PRODUCT_WATCH } from './phases.js';
import { i18nOf, phaseLabel, routeLabel } from './i18n/labels.js';
import { siteGuide } from './site-guide.js';
import { COMBINATIONS, MEDICATIONS, SUBSTANCES, productTitle } from './catalog.js';
import { doseText, sameProduct } from './composition.js';
import { listsProduct } from './reference.js';

// i18n-3-9: the Facts and sources page says its words through the catalog (sources.*), in the translator the
// data carries; without one it is English. The checked dates follow settings.locale. Data, not catalog text: the
// medical texts of phases.js (Watch lists, the settling line, the tips), the citations' names and sections, the
// medicines' names, sources and warnings, and DELETED_DATA (as decided). CHECKED, DELETED_DATA, REFERENCES and
// WEIGHT_FACTS keep their English exports for the code and the website build that use them; test/i18n.test.mjs
// holds WEIGHT_FACTS and the checked dates equal to the catalog.
export const CHECKED = 'Checked 11 Nov 2026';
export const DELETED_DATA = "Deleting an entry removes it straight away. When you delete a single item, what it contained can stay in your own change history for up to 30 days, visible only to you; after that only a note that it was deleted remains. Delete all entries removes your entries and that history straight away. Delete account removes your account data, including that history, straight away. Cloudflare also keeps a recovery history of the database (D1 Time Travel) for up to 30 days, so deleted data can remain there until it expires. Copies you have downloaded or that another service has received cannot be recalled.";
// Fact mappings supplied by Daniel and Coach after their source audit.
export const REFERENCES = {
  wegovyTabletsUS:{name:'Wegovy tablets US PI, DailyMed, 30 Jun 2026',url:'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=ee06186f-2aa3-4990-a760-757579d8f77b'},
  rybelsusUS:{name:'Rybelsus/Ozempic tablets US PI, DailyMed, 19 Aug 2026',url:'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=27f15fac-7d98-4114-a2ec-92494a91da98'},
  foundayoUS:{name:'Foundayo US PI, DailyMed, 13 Aug 2026',url:'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=8ac446c5-feba-474f-a103-23facb9b5c62'},
  wegovyEU:{name:'Wegovy EU SmPC',url:'https://www.ema.europa.eu/en/documents/product-information/wegovy-epar-product-information_en.pdf'},
  mounjaroEU:{name:'Mounjaro EU SmPC',url:'https://www.ema.europa.eu/en/documents/product-information/mounjaro-epar-product-information_en.pdf'},
  wegovyUS:{name:'Wegovy US PI',url:'https://www.novo-pi.com/wegovy.pdf'},
  ozempicUS:{name:'Ozempic US PI',url:'https://www.accessdata.fda.gov/drugsatfda_docs/label/2025/209637s025lbl.pdf'},
  zepboundUS:{name:'Zepbound US PI',url:'https://pi.lilly.com/us/zepbound-uspi.pdf'},
  mounjaroUS:{name:'Mounjaro US PI',url:'https://pi.lilly.com/us/mounjaro-uspi.pdf'},
  surmount1:{name:'SURMOUNT-1, NEJM 2022;387:205–216',url:'https://doi.org/10.1056/NEJMoa2206038'},
  step1:{name:'STEP 1, NEJM 2021;384:989–1002',url:'https://doi.org/10.1056/NEJMoa2032183'},
  proWegovy:{name:'pro.medicin.dk, Wegovy',url:'https://pro.medicin.dk/Medicin/Praeparater/10247'},
  proMounjaro:{name:'pro.medicin.dk, Mounjaro',url:'https://pro.medicin.dk/Medicin/Praeparater/10641'},
  urva:{name:'Urva et al., Lancet 2022, PMID 36354040',url:'https://pubmed.ncbi.nlm.nih.gov/36354040/'},
  triumph1:{name:'Jastreboff AM et al. Retatrutide, a Triple Hormone Receptor Agonist, for Treatment of Obesity (TRIUMPH-1). N Engl J Med 2026;395(18):1781-1793',url:'https://doi.org/10.1056/NEJMoa2604169'},
  retaPhase2:{name:'Jastreboff AM et al. Triple-Hormone-Receptor Agonist Retatrutide for Obesity: A Phase 2 Trial. N Engl J Med 2023;389(6):514-526',url:'https://doi.org/10.1056/NEJMoa2301972'},
  retaResults:{name:'ClinicalTrials.gov NCT04881760, posted results (event names)',url:'https://clinicaltrials.gov/study/NCT04881760?tab=results'},
  sick:{name:'NHS, Feeling sick',url:'https://www.nhs.uk/symptoms/feeling-sick-nausea/'},
  constipation:{name:'NHS, Constipation',url:'https://www.nhs.uk/conditions/constipation/'},
  vomiting:{name:'NHS, Diarrhoea and vomiting',url:'https://www.nhs.uk/conditions/diarrhoea-and-vomiting/'},
  nutrition:{name:'GLP-1 nutrition advisory (ACLM, ASN, OMA, TOS), 2025',url:'https://nutrition.org/nutritional-priorities-to-support-glp-1-therapy-for-obesity/'},
  whoBMI:{name:'WHO, Obesity and overweight',url:'https://www.who.int/news-room/fact-sheets/detail/obesity-and-overweight'},
  cloudflareTimeTravel:{name:'Cloudflare, D1 Time Travel',url:'https://developers.cloudflare.com/d1/reference/time-travel/'},
  cloudflareD1:{name:'Cloudflare, D1 Data location',url:'https://developers.cloudflare.com/d1/configuration/data-location/'},
  // site-guide-1 (Coach, checked 18 Dec 2026). The leaflet is in the same EMA document as mounjaroEU, whose name says
  // SmPC; the Ozempic label is novo-pi.com's, not ozempicUS's FDA copy. Wegovy's US documents are wegovyUS.
  mounjaroEULeaflet:{name:'Mounjaro EU package leaflet',url:'https://www.ema.europa.eu/en/documents/product-information/mounjaro-epar-product-information_en.pdf'},
  mounjaroUSIFU:{name:'Mounjaro US Instructions for Use',url:'https://pi.lilly.com/us/mounjaro-us-ifu.pdf'},
  mounjaroUSMG:{name:'Mounjaro US Medication Guide',url:'https://pi.lilly.com/us/mounjaro-us-mg.pdf'},
  ozempicUSLabel:{name:'Ozempic US prescribing information',url:'https://www.novo-pi.com/ozempic.pdf'},
};
export const WATCH_SOURCES = {
  semaglutide:[['wegovyEU','4.8'],['wegovyUS','6.1'],['proWegovy','']],
  tirzepatide:[['mounjaroEU','4.8'],['zepboundUS','6.1'],['proMounjaro','']],
  retatrutide:[['triumph1',''],['retaPhase2',''],['retaResults','']],
  settling:[['wegovyEU','4.8'],['ozempicUS','5'],['surmount1',''],['step1','']],
};
export const TIP_SOURCES = [[['sick','']],[['constipation','']],[['vomiting','']],[['nutrition','']],
  [['wegovyEU','4.4'],['zepboundUS','17'],['constipation','']]];
// dose-plans-1 (Glemway/CagriSema step 6): a combination product's Watch text (phases.js PRODUCT_WATCH) and its label,
// checked 19 Dec 2026 (Daniel P17 a). The Watch text is listed only when the Worker sends the product, so they stay apart
// from REFERENCES, which this page and the website build always list in full. dose-catalog-1 (step 11): the product's
// Medicine values entry (PRODUCT_FACTS) cites the same label, also only while the product is listed (r2).
export const PRODUCT_REFERENCES = {
  glemwayUS:{name:'Glemway US PI',url:'https://www.novo-pi.com/glemway.pdf'},
};
export const PRODUCT_WATCH_SOURCES = {
  glemway:[['glemwayUS','6.1']],
};
const PRODUCT_CHECKED_ON='2026-12-19';
// The products with a Watch text that this person's catalog has (none while the switch is off), each with its entries'
// names: the brand, then the drug name in brackets, "Glemway (CagriSema)".
export function watchProducts(data) {
  return Object.keys(PRODUCT_WATCH).flatMap(id=>{
    const entries=(data?.choices??[]).filter(m=>sameProduct(data,m.id,id));
    return entries.length?[{id,name:productTitle(entries)}]:[];
  });
}
// dose-catalog-1 (Glemway/CagriSema step 11): the combination product's Medicine values entry, from its label (Glemway US
// PI, checked 18 Dec 2026, sections 2.1, 3, 11, 12.3 and 16): the pen, the dose of each ingredient, each ingredient's
// level model with the default values the catalog uses, and why those models. r2 (Daniel 64221): listed only while the
// person's catalog lists the product, as the Watch text is; its title is the product's entries in the catalog. Each text
// names its ingredient, as VALUE_FACTS' titles do.
const PRODUCT_FACTS=Object.freeze([
  {...COMBINATIONS[0],texts:['sources.values.glemway.pen','sources.values.glemway.dose'],
    models:[['semaglutide','sources.values.glemway.semaglutide'],['cagrilintide','sources.values.glemway.cagrilintide']],
    note:'sources.values.glemway.note',refs:[['glemwayUS','2.1, 3, 11, 12.3, 16']]},
]);
const PRODUCT_FACTS_CHECKED_ON='2026-12-18';
const link=([key,section])=>{const ref=REFERENCES[key]??PRODUCT_REFERENCES[key];return `<a href="${e(ref.url)}" target="_blank" rel="noopener noreferrer">${e(ref.name)}${section?` ${e(section)}`:''}</a>`;};
// The day each fact was checked; CHECKED and WEIGHT_FACTS say the same days in English.
const CHECKED_ON='2026-11-11';
export const checkedText=(on=CHECKED_ON,{t}=i18nOf(),locale)=>t('sources.checked',{date:dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'},locale).format(new Date(on+'T12:00:00Z'))});
const medicineName=(data,id)=>data.substances.find(s=>s.id===id)?.name??id;
function ownTexts(data,key) {
  return (data.phase_text_overrides??[]).filter(o=>o[key]).map(o=>`<article class="source-fact"><h3>${e(keepMg(medicineName(data,o.substance_key)))} · ${e(phaseLabel(o.phase,i18nOf(data)))}</h3><p class="fine">${i18nOf(data).th(data.view_context?'medicines.phaseTexts.saved':'overview.phases.yourText')}</p>${o[key].split('\n').map(line=>`<p>${e(keepMg(line))}</p>`).join('')}</article>`).join('');
}
// The medicine values' facts: title and text keys, citations and the day checked.
const VALUE_FACTS=Object.freeze([
  ['sources.values.semaglutide.halfLife.title','sources.values.semaglutide.halfLife.text',[['wegovyEU','5.2']]],
  ['sources.values.semaglutide.peak.title','sources.values.semaglutide.peak.text',[['ozempicUS','12.3']]],
  ['sources.values.semaglutide.bioavailability.title','sources.values.semaglutide.bioavailability.text',[['wegovyEU','5.2']]],
  ['sources.values.tirzepatide.halfLife.title','sources.values.tirzepatide.halfLife.text',[['mounjaroEU','5.2'],['zepboundUS','12.3']]],
  ['sources.values.tirzepatide.peak.title','sources.values.tirzepatide.peak.text',[['mounjaroEU','5.2'],['zepboundUS','12.3']]],
  ['sources.values.tirzepatide.bioavailability.title','sources.values.tirzepatide.bioavailability.text',[['mounjaroEU','5.2'],['zepboundUS','12.3']]],
  ['sources.values.retatrutide.halfLife.title','sources.values.retatrutide.halfLife.text',[['urva','']]],
  ['sources.values.retatrutide.assumed.title','sources.values.retatrutide.assumed.text',[]],
]);
// Your data's facts, after the account line. The text of Deleted data is DELETED_DATA (null here).
const DATA_FACTS=Object.freeze([
  ['sources.data.checkIns.title','sources.data.checkIns.text',[],'2026-11-13'],
  ['sources.data.stored.title','sources.data.stored.text',[['cloudflareD1','']]],
  ['sources.data.deleted.title',null,[['cloudflareTimeTravel','']],'2026-11-12'],
  ['sources.data.email.title','sources.data.email.text',[],'2026-11-16'],
  ['sources.data.support.title','sources.data.support.text',[],'2026-11-13'],
  ['sources.data.reminders.title','sources.data.reminders.text',[],'2026-11-15'],
]);
// site-guide-1: the Injection sites facts, all checked 18 Dec 2026 (Coach). The sections are data, as the citations' names.
export const SITE_FACTS=Object.freeze([
  ['sources.sites.areas.title','sources.sites.areas.text',[['mounjaroEULeaflet','section 3'],['mounjaroUSIFU','step 1'],['ozempicUSLabel','section 2.1'],['wegovyUS','Instructions for Use (single-dose pen), step 2']]],
  ['sources.sites.rule.title','sources.sites.rule.text',[['mounjaroEULeaflet','section 3'],['mounjaroUSIFU','step 1'],['mounjaroUSMG',''],['wegovyUS','with Medication Guide and Instructions for Use'],['ozempicUSLabel','section 2.1, Medication Guide and Instructions for Use']]],
]);
const SITES_CHECKED_ON='2026-12-18';
// dose-plans-1: a product's entry is a target only where the page lists it (watchProducts).
export function sourceTarget(hash,data) {
  const group=hash.split('/')[1];
  return ['medicine-values','side-effects',...Object.keys(WATCH).map(id=>`side-effects-${id}`),...watchProducts(data).map(p=>`side-effects-${p.id}`),'tips','phases','injection-sites','wellness','weight-and-bmi','your-data',...Object.keys(WEIGHT_FACTS)].includes(group)?`source-${group}`:'source-top';
}
// dose-plans-1: `product` (phases.js watchProduct) points the link at that product's Watch text instead.
export function phaseSourceLink(substance,{th}=i18nOf(),product=null) {
  const group=Object.hasOwn(PRODUCT_WATCH,product??'')?`side-effects-${product}`:Object.hasOwn(WATCH,substance)?`side-effects-${substance}`:'phases';
  return `<a class="fine source-link" href="#sources/${group}">${th('overview.phases.sources')}</a>`;
}
export const WEIGHT_FACTS = {
  'weight-same-day':{title:'Several entries on the same day',text:'If you log several weights on one day, the latest one counts. Entries with a time are ordered by that time. An entry without a time counts from when you saved it if it is for today, or from the start of an earlier day where possible.',checked:'Checked 13 Nov 2026'},
  'weight-since-first':{title:'Since start',text:'Latest weight minus start weight, converted to your display unit. Choose your start in Settings under Profile. The default is your first dose, or your first weigh-in if you have no logged doses.'},
  'weight-four-weeks':{title:'Over the last 4 weeks',text:'Latest weight minus the last entry on or before today minus 28 local calendar days. The latest entry must be after that cutoff. The displayed dates are the actual entries used; no values are interpolated.'},
  'weight-percent':{title:'Percent change since start',text:'(Latest weight minus start weight) divided by start weight, multiplied by 100. Calculated from stored kg; changing the display unit does not change the percentage.'},
  'weight-weekly':{title:'Average per week since start',text:'Change since start divided by the number of weeks from the start date to the latest weigh-in. This needs two weights and at least 7 local calendar days in the displayed span. This is the average over the displayed span, not a prediction.'},
  // 155a: Section 11's body weight rules (Body Weight Handling), as decided 21 Nov 2026.
  'weight-average-7d':{title:'7-day average',text:'Mean of one weight per day over today and the 6 days before it, in local calendar days. Each day with entries counts once, with the weight that counts for that day. At least 4 of those 7 days need a weigh-in; with fewer there is no value. Calculated from stored kg and rounded to 0.1 in your display unit. This follows Section 11\'s body weight rules. It describes the trend, not a prediction.',checked:'Checked 21 Nov 2026'},
  'weight-trend-28d':{title:'Trend (28 days)',text:'Ordinary least-squares slope of the day weights against the day number over today and the 27 days before it, multiplied by 7 to give kg per week. One weight per day counts, as for the 7-day average. At least 14 of those 28 days need a weigh-in; with fewer there is no value. Stored to 3 decimals in kg per week and shown to 1 decimal in your display unit. This follows Section 11\'s body weight rules. It describes the trend, not a prediction.',checked:'Checked 21 Nov 2026'},
  'weight-bmi':{title:'BMI',text:'Weight in kg divided by height in metres squared. Current BMI uses the latest weight entry and start BMI uses the start weight; change is current minus start, before rounding. The same saved height is used for both. These WHO definitions apply to adults only: overweight is a BMI of 25 or more and obesity is 30 or more. Children need age-specific references.',refs:[['whoBMI','']]},
  'weight-goal':{title:'Goal difference',text:'Latest weight minus your saved goal weight, converted to your display unit. At or below the goal, the difference is zero and the page says Goal reached. Clearing the goal removes the goal display.'},
};
// The page's words for WEIGHT_FACTS: title and text keys, and the day checked when it is not CHECKED's.
export const WEIGHT_FACT_KEYS = Object.freeze({
  'weight-same-day':['sources.weight.sameDay.title','sources.weight.sameDay.text','2026-11-13'],
  'weight-since-first':['sources.weight.sinceStart.title','sources.weight.sinceStart.text'],
  'weight-four-weeks':['sources.weight.fourWeeks.title','sources.weight.fourWeeks.text'],
  'weight-percent':['sources.weight.percent.title','sources.weight.percent.text'],
  'weight-weekly':['sources.weight.weekly.title','sources.weight.weekly.text'],
  'weight-average-7d':['sources.weight.average7d.title','sources.weight.average7d.text','2026-11-21'],
  'weight-trend-28d':['sources.weight.trend28d.title','sources.weight.trend28d.text','2026-11-21'],
  'weight-bmi':['sources.weight.bmi.title','sources.weight.bmi.text'],
  'weight-goal':['sources.weight.goal.title','sources.weight.goal.text'],
});
// 166a: with a unit, the number keeps the value size and the unit follows in
// smaller type; the two never split. The name says the spoken unit ("kg per week" for "kg/week").
export function weightFactLink(key,text,label,unit='',spoken=unit,{th}=i18nOf()) {
  const shown=unit?`<span class="weight-value">${e(text)}<span class="weight-unit">${amountWithUnit('',e(unit))}</span></span>`:e(text);
  return `<a class="weight-result" href="#sources/${key}" aria-label="${th('logbook.weight.factLink',{},{label,value:unit?`${text} ${spoken}`:text})}">${shown}</a>`;
}
export function renderSources(data) {
  const i18n=i18nOf(data),{t,th}=i18n,locale=data.settings?.locale;
  const citations=(refs,on)=>`${refs.length?`<ul class="source-links">${refs.map(ref=>`<li>${link(ref)}</li>`).join('')}</ul>`:''}<p class="fine">${e(checkedText(on,i18n,locale))}</p>`;
  const fact=(title,text,refs,on)=>`<article class="source-fact"><h3>${e(keepMg(title))}</h3><p>${e(text)}</p>${citations(refs,on)}</article>`;
  // dose-plans-1: with the switch on, each combination product's own Watch text follows the substances' (once per product),
  // and the note says that this text belongs to the product as a whole.
  const products=watchProducts(data);
  const effectsNote=products.length?th('sources.effects.noteProduct',{},{product:products.map(p=>p.name).join(', ')}):th('sources.effects.note');
  // dose-catalog-1: a combination product's Medicine values entry (PRODUCT_FACTS), with the catalog's default models. r2
  // (Daniel 64221): only while the catalog lists the product (reference.js listsProduct); otherwise the page is as before.
  const model=([id,key])=>{const s=SUBSTANCES.find(v=>v.id===id);return `<p>${th(key,{},{halfLife:`${s.halfLife}`,peak:`${s.tmax}`,percent:numberFormat({maximumFractionDigits:1},locale).format(100*s.F)})}</p>`;};
  const productFact=p=>`<article class="source-fact"><h3>${e(productTitle(MEDICATIONS.filter(m=>p.entries.includes(m.id))))}</h3>${p.texts.map(key=>`<p>${th(key,{},{example:doseText(1.7,p.components,'mg',locale)})}</p>`).join('')}${p.models.map(model).join('')}<p>${th(p.note)}</p>${citations(p.refs,PRODUCT_FACTS_CHECKED_ON)}</article>`;
  return `<header class="page-heading"><h1 id="source-top" tabindex="-1">${th('sources.title')}</h1></header>
    <section class="panel sources-purpose"><h2>${th('sources.purpose.title')}</h2><p>${th('sources.purpose.record')}</p><p>${th('sources.purpose.noPrescribe')}</p></section>
    <section class="panel sources-group"><h2 id="source-medicine-values" tabindex="-1">${th('sources.values.title')}</h2><p class="fine">${th(data.view_context?'sources.values.noteCoach':'sources.values.note')}</p>
    ${VALUE_FACTS.map(([title,text,refs])=>fact(t(title),t(text),refs)).join('\n    ')}${PRODUCT_FACTS.filter(p=>listsProduct(data.choices,p)).map(p=>'\n    '+productFact(p)).join('')}
    ${data.substances.filter(s=>!s.custom&&s.route==='By mouth').map(s=>`<article class="source-fact"><h3>${e(keepMg(s.name))} · ${e(routeLabel('By mouth',i18n))}</h3><p>${th('sources.values.oral',{},{halfLife:`${s.defaults?.halfLife??s.halfLife}`,peak:`${s.defaults?.tmax??s.tmax}`,percent:`${100*(s.defaults?.F??s.F)}`})}</p><p>${e(keepMg(s.source))}</p>${citations((s.id==='semaglutide-oral'?['wegovyTabletsUS','rybelsusUS']:s.id==='semaglutide-oral-3-7-14'?['rybelsusUS']:['foundayoUS']).map(key=>[key,'12.3']),'2026-11-12')}<p>${e(s.warning)}</p></article>`).join('')}
    <article class="source-fact"><h3>${th('sources.values.related')}</h3>${citations([['mounjaroUS','']])}</article></section>
    <section class="panel sources-group"><h2 id="source-side-effects" tabindex="-1">${th('sources.effects.title')}</h2><p class="fine">${effectsNote}</p>
    ${Object.entries(WATCH).map(([id,text])=>`<div id="source-side-effects-${id}" tabindex="-1">${fact(medicineName(data,id),text,WATCH_SOURCES[id],id==='retatrutide'?'2026-11-12':undefined)}</div>`).join('')}
    ${products.map(p=>`<div id="source-side-effects-${p.id}" tabindex="-1">${fact(p.name,PRODUCT_WATCH[p.id],PRODUCT_WATCH_SOURCES[p.id],PRODUCT_CHECKED_ON)}</div>`).join('')}${fact(t('sources.effects.settling'),WATCH_SETTLING,WATCH_SOURCES.settling)}${ownTexts(data,'watch_text')}</section>
    <section class="panel sources-group"><h2 id="source-tips" tabindex="-1">${th('sources.tips.title')}</h2><p class="fine">${th('sources.tips.note')}</p>${DEFAULT_TIPS.map((tip,i)=>fact(t('sources.tips.tip',{number:i+1}),tip.text,TIP_SOURCES[i])).join('')}${ownTexts(data,'tip_text')}</section>
    <section class="panel sources-group"><h2 id="source-phases" tabindex="-1">${th('sources.phases.title')}</h2><p>${th('sources.phases.calculated')}</p><p>${th('sources.phases.text')}</p><p class="fine">${e(checkedText(undefined,i18n,locale))}</p>${ownTexts(data,'now_text')}</section>
    <section class="panel sources-group"><h2 id="source-injection-sites" tabindex="-1">${th('sources.sites.title')}</h2><p class="fine">${th('sources.sites.note')}</p>${siteGuide({i18n,id:'source-site'})}${SITE_FACTS.map(([title,text,refs])=>fact(t(title),t(text),refs,SITES_CHECKED_ON)).join('')}</section>
    <section class="panel sources-group"><h2 id="source-wellness" tabindex="-1">${th('sources.wellness.title')}</h2><p>${th('sources.wellness.together',{},{separator:'>'})}</p><p>${th('sources.wellness.sources',{link:html=>`<a href="https://peakfade.com/#devices" target="_blank" rel="noreferrer">${html}</a>`})}</p><p>${e(t('wellness.signalHelp'))}</p></section>
    <section class="panel sources-group"><h2 id="source-weight-and-bmi" tabindex="-1">${th('sources.weight.title')}</h2><p class="fine">${th(data.view_context?'sources.weight.noteCoach':'sources.weight.note')}</p>${Object.entries(WEIGHT_FACTS).map(([key,f])=>`<div id="source-${key}" tabindex="-1">${fact(t(WEIGHT_FACT_KEYS[key][0]),t(WEIGHT_FACT_KEYS[key][1]),f.refs??[],WEIGHT_FACT_KEYS[key][2])}</div>`).join('')}</section>
    <section class="panel sources-group"><h2 id="source-your-data" tabindex="-1">${th('sources.data.title')}</h2><p>${th('sources.data.inactive')}</p>${DATA_FACTS.map(([title,text,refs,on])=>fact(t(title),text?t(text):DELETED_DATA,refs,on)).join('')}</section>`;
}
