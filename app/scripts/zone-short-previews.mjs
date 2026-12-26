import { shell, renderJabForm } from '../public/lib/render.js';
import { plannedLink } from '../public/lib/jab-controller.js';
import { addDoseDialog } from './due-match-previews.mjs';
import { doseLinkFixture } from './dose-link-previews.mjs';
import { EARLY_JAB, earlyDoseFields, earlyDoseFixture, missedWeekFixture } from './early-dose-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// zone-short-1 review pages, with the made-up account of scripts/early-dose-previews.mjs on a trip. 01 and 02: weekly
// tirzepatide on Fridays at 17:00 in New York, and Log dose in Copenhagen on Fri 25 Dec 2026 at 22:52, which is 16:52 in New
// York. 03: the plan is in Copenhagen, and the dose that counts as its planned dose was logged in New York at 10:52, which is
// 16:52 in Copenhagen, as Ozempic.
export const ZONE_SHORT_PAGES=['01-log-dose-zone','02-log-dose-zone-choice-dark','03-edit-dose-zone-short'];
const NY='America/New_York',LOG_NOW=Date.parse('2026-12-25T21:52:20Z'),EDIT_NOW=Date.parse('2026-12-25T15:55:00Z');
const inNewYork=data=>({...data,plans:data.plans.map(plan=>({...plan,timezone:NY})),jabs:data.jabs.map(jab=>({...jab,occurred_at:jab.occurred_at.slice(0,10)+'T22:02:00.000Z',timezone:NY}))});
const caption=(theme,time,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · Fri 25 Dec 2026, ${time} · ${text}</div>`;
const scene=(title,tab,dialog)=>`<div class="preview-scene">${shell(`<header class="page-heading"><h1>${title}</h1></header>`,tab)}<div class="static-overlay">${dialog}</div></div>`;
export function zoneShortPages() {
  const log=(data,ids)=>{
    const {dose,form}=addDoseDialog(inNewYork(data),earlyDoseFields('2026-12-25','22:52'),LOG_NOW);
    if((dose?.choices??[dose?.o]).map(o=>o?.id).join()!==ids.join())throw Error('Zone preview: Log dose should offer '+ids.join(' and ')+'.');
    return scene('Overview','home',form);
  };
  const linked=doseLinkFixture(),abroad={occurred_at:'2026-12-25T15:52:00.000Z',timezone:NY,brand_id:'ozempic',substance_id:'semaglutide',custom_id:null,dose:1};
  linked.jabs=linked.jabs.map(jab=>jab.id===EARLY_JAB?{...jab,...abroad}:jab);
  const jab=linked.jabs.find(j=>j.id===EARLY_JAB);
  if(plannedLink(linked,jab)?.at!==Date.parse('2026-12-25T16:00:00Z'))throw Error('Zone preview: the dose should be linked to 17:00 in Copenhagen.');
  return [
    [ZONE_SHORT_PAGES[0],1440,'light',caption('light','22:52 in Copenhagen','Log dose with 22:52 entered; the dose is planned for 17:00 in New York')+log(earlyDoseFixture({logged:false,edited:false}),['sample-early-plan:2026-12-25'])],
    [ZONE_SHORT_PAGES[1],1440,'dark',caption('dark','22:52 in Copenhagen','The same while last Friday’s dose is not answered yet')+log(missedWeekFixture(),['sample-early-plan:2026-12-18','sample-early-plan:2026-12-25'])],
    [ZONE_SHORT_PAGES[2],1440,'light',caption('light','10:55 in New York','Edit dose for the Ozempic logged there at 10:52, which counts as the Tirzepatide planned for 17:00 in Copenhagen')+scene('All entries','all-entries',renderJabForm(linked,{jab,now:EDIT_NOW,staticOpen:true}))],
  ];
}
export function buildZoneShortPreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),zoneShortPages(),css,captureCss);
  for(const name of ZONE_SHORT_PAGES)console.log(`Generated previews/${name}.html`);
}
