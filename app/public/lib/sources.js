import { amountWithUnit, keepMg, escapeHTML as e } from './chart.js';
import { WATCH, WATCH_SETTLING, DEFAULT_TIPS } from './phases.js';
import { SIGNAL_HELP } from './metric-ui.js';
import { i18nOf, phaseLabel, routeLabel } from './i18n/labels.js';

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
};
export const WATCH_SOURCES = {
  semaglutide:[['wegovyEU','4.8'],['wegovyUS','6.1'],['proWegovy','']],
  tirzepatide:[['mounjaroEU','4.8'],['zepboundUS','6.1'],['proMounjaro','']],
  retatrutide:[['triumph1',''],['retaPhase2',''],['retaResults','']],
  settling:[['wegovyEU','4.8'],['ozempicUS','5'],['surmount1',''],['step1','']],
};
export const TIP_SOURCES = [[['sick','']],[['constipation','']],[['vomiting','']],[['nutrition','']],
  [['wegovyEU','4.4'],['zepboundUS','17'],['constipation','']]];
const link=([key,section])=>{const ref=REFERENCES[key];return `<a href="${e(ref.url)}" target="_blank" rel="noopener noreferrer">${e(ref.name)}${section?` ${e(section)}`:''}</a>`;};
const citations=(refs,checked=CHECKED)=>`${refs.length?`<ul class="source-links">${refs.map(ref=>`<li>${link(ref)}</li>`).join('')}</ul>`:''}<p class="fine">${checked}</p>`;
const fact=(title,text,refs,checked)=>`<article class="source-fact"><h3>${e(keepMg(title))}</h3><p>${e(text)}</p>${citations(refs,checked)}</article>`;
const medicineName=(data,id)=>data.substances.find(s=>s.id===id)?.name??id;
function ownTexts(data,key) {
  return (data.phase_text_overrides??[]).filter(o=>o[key]).map(o=>`<article class="source-fact"><h3>${e(keepMg(medicineName(data,o.substance_key)))} · ${e(phaseLabel(o.phase,i18nOf(data)))}</h3><p class="fine">${data.view_context?'Saved text':'Your text'}</p>${o[key].split('\n').map(line=>`<p>${e(keepMg(line))}</p>`).join('')}</article>`).join('');
}
export function sourceTarget(hash) {
  const group=hash.split('/')[1];
  return ['medicine-values','side-effects',...Object.keys(WATCH).map(id=>`side-effects-${id}`),'tips','phases','wellness','weight-and-bmi','your-data',...Object.keys(WEIGHT_FACTS)].includes(group)?`source-${group}`:'source-top';
}
export function phaseSourceLink(substance,{th}=i18nOf()) {
  const group=Object.hasOwn(WATCH,substance)?`side-effects-${substance}`:'phases';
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
// 166a: with a unit, the number keeps the value size and the unit follows in
// smaller type; the two never split. The name says the spoken unit ("kg per week" for "kg/week").
export function weightFactLink(key,text,label,unit='',spoken=unit,{th}=i18nOf()) {
  const shown=unit?`<span class="weight-value">${e(text)}<span class="weight-unit">${amountWithUnit('',e(unit))}</span></span>`:e(text);
  return `<a class="weight-result" href="#sources/${key}" aria-label="${th('logbook.weight.factLink',{},{label,value:unit?`${text} ${spoken}`:text})}">${shown}</a>`;
}
export function renderSources(data) {
  return `<header class="page-heading"><h1 id="source-top" tabindex="-1">Facts and sources</h1></header>
    <section class="panel sources-purpose"><h2>What Peakfade does</h2><p>Peakfade is a precise record of your treatment and how your body responds: doses, plans, supplies, weight, side effects and how you feel. For medicines with published values, Peakfade draws the expected level curve from your own entries, using the half-life, time to peak and bioavailability from the product label or published studies, with every source linked. Your data stays yours: download it any time, share it with a coach, or connect your own AI.</p><p>Peakfade records, calculates and shows. It doesn't prescribe: doses and timing are decided by you and your prescriber.</p></section>
    <section class="panel sources-group"><h2 id="source-medicine-values" tabindex="-1">Medicine values</h2><p class="fine">These are default model values. ${data.view_context?'Saved overrides':'Your saved overrides'} remain in Settings.</p>
    ${fact('Semaglutide · half-life','About one week; the model uses 168 hours.',[['wegovyEU','5.2']])}
    ${fact('Semaglutide · time to peak','Reported peak 1–3 days; the model uses 48 hours.',[['ozempicUS','12.3']])}
    ${fact('Semaglutide · bioavailability','89%.',[['wegovyEU','5.2']])}
    ${fact('Tirzepatide · half-life','About 5 days in the EU information and 5–6 days in overweight or obesity in the US information. The model uses 132 hours (5.5 days).',[['mounjaroEU','5.2'],['zepboundUS','12.3']])}
    ${fact('Tirzepatide · time to peak','Reported peak 8–72 hours, with a median of 24 hours; the model uses 24 hours.',[['mounjaroEU','5.2'],['zepboundUS','12.3']])}
    ${fact('Tirzepatide · bioavailability','80%.',[['mounjaroEU','5.2'],['zepboundUS','12.3']])}
    ${fact('Retatrutide · half-life','Approximately 6 days; the model uses 144 hours.',[['urva','']])}
    <article class="source-fact"><h3>Retatrutide · time to peak and bioavailability</h3><p>Investigational. Peak 24 h and bioavailability 100% are unverified assumptions.</p><p class="fine">${CHECKED}</p></article>
    ${data.substances.filter(s=>!s.custom&&s.route==='By mouth').map(s=>`<article class="source-fact"><h3>${e(keepMg(s.name))} · ${e(routeLabel('By mouth',i18nOf(data)))}</h3><p>Default half-life ${s.defaults?.halfLife??s.halfLife} h · time to peak ${s.defaults?.tmax??s.tmax} h · bioavailability ${100*(s.defaults?.F??s.F)}%.</p><p>${e(keepMg(s.source))}</p>${citations((s.id==='semaglutide-oral'?['wegovyTabletsUS','rybelsusUS']:s.id==='semaglutide-oral-3-7-14'?['rybelsusUS']:['foundayoUS']).map(key=>[key,'12.3']),'Checked 12 Nov 2026')}<p>${e(s.warning)}</p></article>`).join('')}
    <article class="source-fact"><h3>Related product information</h3>${citations([['mounjaroUS','']])}</article></section>
    <section class="panel sources-group"><h2 id="source-side-effects" tabindex="-1">Side effects</h2><p class="fine">Default Watch text applies to the substance, including every brand and generic name.</p>
    ${Object.entries(WATCH).map(([id,text])=>`<div id="source-side-effects-${id}" tabindex="-1">${fact(medicineName(data,id),text,WATCH_SOURCES[id],id==='retatrutide'?'Checked 12 Nov 2026':CHECKED)}</div>`).join('')}
    ${fact('Starting the medicine or increasing the dose',WATCH_SETTLING,WATCH_SOURCES.settling)}${ownTexts(data,'watch_text')}</section>
    <section class="panel sources-group"><h2 id="source-tips" tabindex="-1">Tips</h2><p class="fine">The same five default tips apply to semaglutide, tirzepatide and retatrutide. Overview shows a tip only when it fits a side effect you logged in the last 2 days, or when you or your coach saved one for that phase.</p>${DEFAULT_TIPS.map((tip,i)=>fact(`Tip ${i+1}`,tip.text,TIP_SOURCES[i])).join('')}${ownTexts(data,'tip_text')}</section>
    <section class="panel sources-group"><h2 id="source-phases" tabindex="-1">Phases</h2><p>Calculated by Peakfade from the curve</p><p>The phase and Now times describe the estimated curve, not how you feel.</p><p class="fine">${CHECKED}</p>${ownTexts(data,'now_text')}</section>
    <section class="panel sources-group"><h2 id="source-wellness" tabindex="-1">Wellness</h2><p>Logbook &gt; Wellness brings together check-ins, weight, resting heart rate, HRV and sleep. You can also check in on Overview. Side effects stay with Doses.</p><p>Weight, resting heart rate, HRV and sleep can be entered by hand or come from Garmin or Intervals.icu. <a href="https://peakfade.com/#devices" target="_blank" rel="noreferrer">See which devices work</a>.</p><p>${e(SIGNAL_HELP)}</p></section>
    <section class="panel sources-group"><h2 id="source-weight-and-bmi" tabindex="-1">Weight and BMI</h2><p class="fine">Calculated by Peakfade from ${data.view_context?'the recorded':'your'} entries. Results are rounded only for display.</p>${Object.entries(WEIGHT_FACTS).map(([key,f])=>`<div id="source-${key}" tabindex="-1">${fact(f.title,f.text,f.refs??[],f.checked)}</div>`).join('')}</section>
    <section class="panel sources-group"><h2 id="source-your-data" tabindex="-1">Your data</h2><p>Accounts are deleted after 2 years without use, with warning emails 30 and 7 days before deletion.</p>${fact('Check-ins','Feel, Hunger, Cravings and Readiness are your own ratings. Recap counts each distinct answer on each calendar day in the Settings time zone. Different answers on one day each count, so counts can overlap. Missing answers are not the same as None. Tap a day for its exact entries.',[],'Checked 13 Nov 2026')}${fact('Where your data is stored',"Your data is stored in the EU. Peakfade's database runs in Cloudflare's EU jurisdiction. The app reaches you through the Cloudflare data centre nearest to you, which can be outside the EU depending on where you are.",[['cloudflareD1','']])}${fact('Deleted data',DELETED_DATA,[['cloudflareTimeTravel','']],'Checked 12 Nov 2026')}${fact('Your email address',`Your sign-in email receives invitations, support replies and reminders you choose. Change it in Settings after confirming the new address. The old address and any confirmed backup receive a seven-day undo link. A confirmed backup can also sign you in; Support cannot restore accounts. Codes and account notices use SMTP2GO.`,[],'Checked 16 Nov 2026')}${fact('Support messages',"Your support messages are saved in Peakfade's database in the EU and sent by email through SMTP2GO to Peakfade's support inbox, with a copy to your sign-in email after the support email is accepted. Deleting your account removes the database copies; emails already sent remain in the support inbox and your own inbox.",[],'Checked 13 Nov 2026')}${fact('Reminders and notifications',"Peakfade stores your preferences, a push subscription for each enabled device and a sent log kept for 90 days. Minimal duplicate-prevention keys and supply first-use markers remain until you delete all entries or your account. Push messages pass through your browser maker's push service. Emails go through SMTP2GO and always use neutral text. Push can show full details only if you switch that on. Exports include preferences, never push endpoints or keys. Sign out removes this device's subscription; Delete all entries and account deletion remove all reminder data.",[],'Checked 15 Nov 2026')}</section>`;
}
