import { MEDICATIONS, SUBSTANCES, COMBINATIONS, orderedMedications, productTitle } from './catalog.js';

// Plain ES module shared by the app and, later, the website. Times are hours.
// F is the absorbed fraction of the entered amount, including for ester injections.
// dose-catalog-1: 'approved only in combination' is a substance approved only as part of a combination product, which the
// entry names (`product`): cagrilintide, only within Glemway (CagriSema). It is never 'approved' on its own.
export const REFERENCE_STATUSES = ['approved', 'not approved', 'research only', 'supplement', 'approved only in combination'];
const dailyMed = id => 'https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=' + id;
const label = (name, url) => ({ name, url });
const reviewed = '2026-11-25';
// 50a: one hour is singular ("peak 1 hour"). This English source text is shared with the website,
// which reaches no catalog, so the plural is chosen here; it is translated with the medical texts.
const hours = n => `${n} ${n === 1 ? 'hour' : 'hours'}`;
const modelText = ({halfLife, tmax, F}) => `Model values: half-life ${hours(halfLife)}, peak ${hours(tmax)}, bioavailability ${F}.`;

const builtInEvidence = {
  semaglutide: ['Wegovy EU product information', label('Ozempic US prescribing information', 'https://www.accessdata.fda.gov/drugsatfda_docs/label/2025/209637s025lbl.pdf')],
  tirzepatide: ['Mounjaro EU product information', label('Zepbound US prescribing information', 'https://pi.lilly.com/us/zepbound-uspi.pdf')],
  retatrutide: ['Urva et al., Lancet (2022)'],
  'semaglutide-oral': ['Wegovy tablets US prescribing information', label('Rybelsus and Ozempic tablets US prescribing information', dailyMed('27f15fac-7d98-4114-a2ec-92494a91da98'))],
  'semaglutide-oral-3-7-14': ['Rybelsus and Ozempic tablets US prescribing information'],
  orforglipron: ['Foundayo US prescribing information'],
  cagrilintide: ['Glemway US prescribing information'],
};
// dose-catalog-1: a combination product's entries (CagriSema, Glemway) store their first substance, but they are not
// that substance's names: Semaglutide's terms leave them out. A substance that only a combination contains is found by
// the product's entry names and stands for the product (`product`, "Glemway (CagriSema)"), so searches for CagriSema,
// Glemway and cagrilintide all lead to the one product.
const combined = id => COMBINATIONS.some(c => c.entries.includes(id));
const onlyWithin = id => MEDICATIONS.some(m => m.substance_id === id && !combined(m.id)) ? null
  : COMBINATIONS.find(c => c.components.includes(id)) ?? null;
const builtIns = SUBSTANCES.map(({ id, name, route, halfLife, tmax, F, source, url, warning }) => {
  const [first, ...others] = builtInEvidence[id];
  const within = onlyWithin(id), entries = within ? orderedMedications(MEDICATIONS.filter(m => within.entries.includes(m.id))) : [];
  const terms = within ? entries.map(m => m.name) : MEDICATIONS.filter(m => m.substance_id === id && m.name !== name && !combined(m.id)).map(m => m.name);
  if (id.startsWith('semaglutide-oral')) terms.push('Ozempic tablets');
  return { id, name, terms, route, halfLife, tmax, F, builtIn: true,
    status: id === 'retatrutide' ? 'research only' : within ? 'approved only in combination' : 'approved',
    ...(within ? { product: productTitle(entries) } : {}),
    checked: within ? '2026-12-18' : route === 'By mouth' ? '2026-11-12' : '2026-11-11',
    sourceText: id === 'retatrutide' ? source + ' ' + modelText({halfLife, tmax, F}) : source,
    sources: [label(first, url), ...others], warning };
});

const absorption = label('Nebido UK product information, section 5.2', 'https://www.medicines.org.uk/emc/product/14631/smpc');
const esterNote = 'The model assumes complete absorption (F = 1). The Nebido label says the injection avoids first pass and the ester is almost completely split into testosterone. Peakfade shows mg of the ester you inject. The website TRT calculator shows mg of testosterone.';
const esters = [
  {
    id: 'testosterone-cypionate', name: 'Testosterone cypionate', terms: ['Depo-Testosterone', 'Azmiro', 'TRT', 'test cypionate'],
    halfLife: 192, tmax: 72,
    reported: 'Half-life is about 8 days. The median peak after a muscle injection was 71.7 hours (range 24 to 191).',
    sources: [label('Azmiro US prescribing information, section 12.3', dailyMed('235b5625-570d-3fba-e063-6394a90aa2d1'))],
  },
  {
    id: 'testosterone-enanthate', name: 'Testosterone enanthate', terms: ['Xyosted', 'Primoteston Depot', 'Testoviron Depot', 'TRT', 'test enanthate'],
    halfLife: 158, tmax: 41,
    reported: 'After a muscle injection, the mean half-life was 6.6 days and the mean time to peak was 1.7 days.',
    warning: 'Injections under the skin once a week peak earlier (about 12 hours in the Xyosted label).',
    sources: [label('Ichihara et al. (2020), table 3', 'https://doi.org/10.1089/andro.2020.0002'),
      label('Xyosted US prescribing information, section 12.3', dailyMed('8a3d204c-be26-49e0-8599-0ac12a272e81'))],
  },
  {
    id: 'testosterone-propionate', name: 'Testosterone propionate', terms: ['TRT', 'test propionate'],
    halfLife: 19.2, tmax: 14,
    reported: 'Published values after a muscle injection were 0.8 days for half-life and 14 hours to peak.',
    sources: [label('Behre et al., Pharmacology of testosterone preparations (2004)', 'https://doi.org/10.1017/CBO9780511545221.015'),
      label('Nieschlag et al. (1976)', 'https://pubmed.ncbi.nlm.nih.gov/1002121/')],
  },
  {
    id: 'testosterone-undecanoate', name: 'Testosterone undecanoate', terms: ['Nebido', 'Aveed', 'Reandron', 'TRT'],
    halfLife: 1272, tmax: 168,
    reported: 'Reandron studies found a half-life of about 53 days and peaks at about 7 and 14 days. For Aveed the median peak was 7 days (range 4 to 42).',
    sources: [label('Reandron 1000 Australian product information', 'https://www.ebs.tga.gov.au/ebs/picmi/picmirepository.nsf/pdf?OpenAgent&id=CP-2024-PI-02502-1'),
      label('Aveed US prescribing information, section 12.3', dailyMed('f80f025b-17d8-40af-8739-20ce07902045'))],
  },
  {
    id: 'sustanon-250', name: 'Sustanon 250', terms: ['testosterone blend', 'four-ester mix', 'TRT'],
    halfLife: 168, tmax: 36,
    reported: 'The blend peaks in 24 to 48 hours. Its level returns to the lower normal limit in about 21 days. The model half-life is fitted to that decline.',
    warning: 'A mix of four esters, shown as one curve.',
    sources: [label('Sustanon 250 UK product information, section 5.2', 'https://www.medicines.org.uk/emc/product/5373/smpc'),
      label('Cantrill et al. (1984)', 'https://pubmed.ncbi.nlm.nih.gov/6467640/')],
  },
].map(entry => ({ ...entry, route: 'Injection', F: 1, status: 'approved', checked: reviewed,
  reported: entry.reported + ' ' + esterNote, sources: [...entry.sources, absorption] }));

const additional = [
  {
    id: 'liraglutide', name: 'Liraglutide', terms: ['Victoza', 'Saxenda'], route: 'Injection',
    halfLife: 13, tmax: 10, F: 0.55, status: 'approved', checked: reviewed,
    reported: 'The Victoza label reports a half-life of 13 hours, a peak at 8 to 12 hours and 55% absorption.',
    sources: [label('Victoza US prescribing information, section 12.3', dailyMed('5a9ef4ea-c76a-4d34-a604-27c5b505f5a4'))],
  },
  {
    id: 'dulaglutide', name: 'Dulaglutide', terms: ['Trulicity'], route: 'Injection',
    halfLife: 120, tmax: 48, F: 0.47, status: 'approved', checked: reviewed,
    reported: 'Lilly reports a half-life of about 5 days. At steady state the median peak was 48 hours (range 24 to 72). Mean absorption was 47% at 1.5 mg and 65% at 0.75 mg.',
    sources: [label('Trulicity US prescribing information, Lilly, 17 Nov 2026, version 63, section 12.3', dailyMed('463050bd-2b1c-40f5-b3c3-0a04bb433309'))],
  },
  {
    id: 'caffeine', name: 'Caffeine', terms: ['coffee', 'tea', 'café'], route: 'By mouth',
    halfLife: 5, tmax: 1, F: 1, status: 'supplement', checked: '2026-11-24',
    reported: 'Caffeine is listed here as a food and supplement ingredient. The supplement label does not indicate medicine approval. Typical adult half-life is 4 to 6 hours, the peak is at 30 to 120 minutes, and absorption is close to 100%.',
    warning: 'Half-life varies widely among adults, from about 1.5 to 10 hours.',
    sources: [label('Guest et al. (2021)', 'https://doi.org/10.1186/s12970-020-00383-4'),
      label('Grzegorzewski et al. (2022)', 'https://doi.org/10.3389/fphar.2021.752826')],
  },
];
const batch2 = '2026-11-26';
const unmeasured = 'Absorption has not been measured; the model assumes all of it is absorbed.';
const progynova = label('Progynova UK product information, section 5.2', 'https://www.medicines.org.uk/emc/product/1415/smpc');
const oriowo = label('Oriowo et al. (1980)', 'https://pubmed.ncbi.nlm.nih.gov/7389356/');
const batchTwo = [
  {
    id: 'hcg', name: 'hCG (human chorionic gonadotropin)', terms: ['Pregnyl','Ovitrelle','Novarel','choriogonadotropin'], route: 'Injection',
    dose_unit: 'IU', halfLife: 36, tmax: 24, F: 0.4, status: 'approved', checked: reviewed,
    reported: 'After an injection under the skin, the Ovitrelle label gives a terminal half-life of about 30 hours and about 40% absorption. A 2022 study measured 37 to 39 hours and a median peak at 16 to 24 hours.',
    sources: [label('Ovitrelle UK product information, section 5.2', 'https://www.medicines.org.uk/emc/product/5527/smpc'),
      label('Radicioni et al. (2022)', 'https://pubmed.ncbi.nlm.nih.gov/35137345/')],
  },
  {
    id: 'anastrozole', name: 'Anastrozole', terms: ['Arimidex'], route: 'By mouth',
    halfLife: 50, tmax: 2, F: 1, status: 'approved', checked: batch2,
    reported: 'The labels report a half-life of 40 to 50 hours and a peak within 2 hours on an empty stomach (5 hours after food). They say radiolabel studies show it is well absorbed but give no figure.',
    warning: unmeasured,
    sources: [label('Arimidex US prescribing information, section 12.3', dailyMed('acbfaaa9-503c-4691-9828-76a7146ed6de')),
      label('Arimidex UK product information, section 5.2', 'https://www.medicines.org.uk/emc/product/2199/smpc')],
  },
  {
    id: 'enclomiphene', name: 'Enclomiphene', terms: ['enclomifene', 'Androxal', 'EnCyzix'], route: 'By mouth',
    halfLife: 9, tmax: 2, F: 1, status: 'not approved', checked: batch2,
    reported: 'The EU assessment report gives a plasma half-life of 8 to 10 hours and a median peak at 2 hours on an empty stomach (2.5 hours after food). The EU refused authorisation in 2018.',
    warning: 'Not the same as clomiphene (Clomid), which also contains the much longer-lasting zuclomiphene. ' + unmeasured,
    sources: [label('EnCyzix EU public assessment report (EMA/88321/2018)', 'https://www.ema.europa.eu/en/documents/assessment-report/encyzix-epar-public-assessment-report_en.pdf')],
  },
  {
    id: 'estradiol-oral', name: 'Estradiol tablets', terms: ['oestradiol', 'Estrofem', 'Estrace', 'Zumenon', 'Elleste Solo', 'HRT'], route: 'By mouth',
    halfLife: 13, tmax: 4, F: 0.05, status: 'approved', checked: batch2,
    reported: 'The Zumenon label reports a mean peak at 3.9 hours at steady state and a half-life of 10 to 16 hours. Only a small share reaches the blood as estradiol: the Progynova label gives 3 to 5% of an estradiol valerate dose, which is about 5% of the estradiol it contains.',
    warning: 'The absorption figure comes from estradiol valerate tablets; the Zumenon label gives none.',
    sources: [label('Zumenon UK product information, section 5.2', 'https://www.medicines.org.uk/emc/product/1173/smpc'), progynova],
  },
  {
    id: 'estradiol-valerate-oral', name: 'Estradiol valerate tablets', terms: ['Progynova', 'HRT'], route: 'By mouth',
    halfLife: 14, tmax: 6, F: 0.03, status: 'approved', checked: batch2,
    reported: 'The Natazia label reports an estradiol half-life of about 14 hours, a median peak at about 6 hours (1.5 to 12) and about 3% of the dose reaching the blood as estradiol. The Progynova label describes a first peak at 0.5 to 3 hours, a second at 6 to 8 hours, and 3 to 5% absorption. In a 2024 study with Progynova 1 mg the half-life was 14.5 hours and the median peak 10 hours.',
    sources: [label('Natazia US prescribing information, section 12.3', dailyMed('02c91fba-9c47-43ef-ac78-e82369798834')), progynova,
      label('Zhang et al. (2024)', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11246651/')],
  },
  {
    id: 'estradiol-valerate-injection', name: 'Estradiol valerate injection', terms: ['Delestrogen', 'Progynon Depot', 'HRT'], route: 'Injection',
    halfLife: 84, tmax: 48, F: 1, status: 'approved', checked: batch2,
    reported: 'After a 10 mg muscle injection in 24 women the half-life was about 3.5 days (1.2 to 7.2). After 5 mg, levels peaked at about 2 days. Injections avoid first pass, so the model assumes complete absorption.',
    sources: [label('Schug et al. (2012)', 'https://pubmed.ncbi.nlm.nih.gov/22257576/'), oriowo],
  },
  {
    id: 'estradiol-cypionate-injection', name: 'Estradiol cypionate injection', terms: ['Depo-Estradiol', 'HRT'], route: 'Injection',
    halfLife: 202, tmax: 50, F: 1, status: 'approved', checked: batch2,
    reported: 'In the Lunelle label (5 mg every month, 14 women) estradiol peaked at a mean of 2.1 days (1 to 7) with a half-life of 8.4 days (2.6 to 20.4). Injections avoid first pass, so the model assumes complete absorption.',
    warning: 'Measured with a water-based suspension. In oil (Depo-Estradiol), levels peaked at about 4 days after 5 mg.',
    sources: [label('Lunelle US prescribing information (2000), clinical pharmacology', 'https://www.accessdata.fda.gov/drugsatfda_docs/label/2000/20874lbl.pdf'), oriowo],
  },
];
export const REFERENCE = [...builtIns, ...[...esters, ...additional, ...batchTwo].map(({ reported, ...entry }) => ({
  ...entry, builtIn: false,
  sourceText: reported + ' ' + modelText(entry),
}))];

export const fold = text => text.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export function canSearch(query) {
  return (fold(query).match(/\p{L}/gu) ?? []).length >= 2;
}
export function matchingName(entry, query) {
  const term = fold(query);
  return [entry.name, ...entry.terms].find(value => fold(value).includes(term));
}
// dose-catalog-1 r2 (Daniel 64221, 1a): the app shows a combination product only while the person's catalog lists it: one of
// its entries is a choice the Worker sent with its components, which it does only while its switch is on.
export const listsProduct = (choices, combination) => (choices ?? []).some(m => combination.entries.includes(m.id) && m.components?.length > 1);
// The entries the app's search offers: all of them, except a substance that only a combination contains (`product`) while
// the catalog does not list that combination. Without choices, never those.
export const listedReference = (choices, entries = REFERENCE) => entries.filter(entry => !entry.product
  || COMBINATIONS.some(c => c.components.includes(entry.id) && listsProduct(choices, c)));
export function searchReference(query, entries = REFERENCE) {
  if (!canSearch(query)) return [];
  return entries.filter(entry => matchingName(entry, query)).slice(0, 8);
}
