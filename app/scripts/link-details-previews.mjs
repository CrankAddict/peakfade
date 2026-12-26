import { shell, renderJabForm } from '../public/lib/render.js';
import { followedShell, detail } from '../public/lib/coach-view.js';
import { plannedLink } from '../public/lib/jab-controller.js';
import { coachFixture } from './coach-fixtures.mjs';
import { COACH_LINK_CONTEXT } from './coach-link-previews.mjs';
import { doseLinkFixture } from './dose-link-previews.mjs';
import { EARLY_JAB } from './early-dose-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// link-details-1 review pages, with the made-up account of scripts/early-dose-previews.mjs on a trip: weekly tirzepatide on
// Fridays at 17:00 in New York, and a dose logged in Copenhagen on Fri 25 Dec 2026 at 22:52 that counts as that day's
// planned dose, which is 23:00 there. Seen at 22:55: Edit dose, where the dose is Ozempic, and a coach's details of the
// same dose with the planned medicine.
export const LINK_DETAILS_PAGES=['01-edit-dose-zone-medicine','02-edit-dose-zone-medicine-dark','03-coach-dose-zone'];
export const LINK_DETAILS_NOW=Date.parse('2026-12-25T21:55:00Z');
const OZEMPIC={brand_id:'ozempic',substance_id:'semaglutide',custom_id:null,dose:1};
export function linkDetailsFixture({other=true}={}) {
  const data=doseLinkFixture();
  data.plans=data.plans.map(plan=>({...plan,timezone:'America/New_York'}));
  data.jabs=data.jabs.map(jab=>jab.id===EARLY_JAB?{...jab,occurred_at:'2026-12-25T21:52:00.000Z',timezone:'Europe/Copenhagen',dose:2.5,...(other?OZEMPIC:{})}
    :{...jab,occurred_at:jab.occurred_at.slice(0,10)+'T22:02:00.000Z',timezone:'America/New_York'});
  return data;
}
// The app's open dialog is above everything on the page. Here the coach bar has a level of its own (z-index 20) above the
// overlay's, so the page behind is one layer.
export const LINK_DETAILS_CSS='.preview-scene>.app-shell{isolation:isolate}';
const caption=(theme,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · Fri 25 Dec 2026, 22:55 in Copenhagen · ${text}</div>`;
const scene=(page,dialog)=>`<div class="preview-scene">${page}<div class="static-overlay">${dialog}</div></div>`;
const heading='<header class="page-heading"><h1>All entries</h1></header>';
export function linkDetailsPages() {
  const now=LINK_DETAILS_NOW,data=linkDetailsFixture(),jab=data.jabs.find(j=>j.id===EARLY_JAB);
  if(plannedLink(data,jab)?.at!==Date.parse('2026-12-25T22:00:00Z'))throw Error('Link details preview: the dose should be linked to 17:00 in New York.');
  const edit=theme=>caption(theme,'Edit dose for the Ozempic logged at 22:52, which counts as the Tirzepatide planned for 17:00 in New York, 23:00 in Copenhagen')+scene(shell(heading,'all-entries'),renderJabForm(data,{jab,now,staticOpen:true}));
  // What the server sends a coach has neither the links of the old planned list nor the answers "No, keep the planned dose".
  const {legacy_jab_links,kept_doses,...shared}=linkDetailsFixture({other:false}),coached={...shared,view_context:COACH_LINK_CONTEXT};
  const coach=caption('light','A coach’s details of the dose logged at 22:52, which counts as the dose planned for 17:00 in New York, 23:00 in Copenhagen')
    +scene(followedShell(shell(heading,'all-entries'),COACH_LINK_CONTEXT,coachFixture().following),detail(coached,'jab',EARLY_JAB,{now,staticOpen:true}));
  return [
    [LINK_DETAILS_PAGES[0],1440,'light',edit('light')],
    [LINK_DETAILS_PAGES[1],1440,'dark',edit('dark')],
    [LINK_DETAILS_PAGES[2],1440,'light',coach],
  ];
}
export function buildLinkDetailsPreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),linkDetailsPages(),css,captureCss+LINK_DETAILS_CSS);
  for(const name of LINK_DETAILS_PAGES)console.log(`Generated previews/${name}.html`);
}
