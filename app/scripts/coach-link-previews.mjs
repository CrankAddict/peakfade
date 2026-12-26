import { shell } from '../public/lib/render.js';
import { followedShell, detail } from '../public/lib/coach-view.js';
import { plannedLink } from '../public/lib/jab-controller.js';
import { coachFixture } from './coach-fixtures.mjs';
import { doseLinkFixture } from './dose-link-previews.mjs';
import { EARLY_JAB, EARLY_NOW } from './early-dose-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// coach-link-1 review pages, with the made-up account of scripts/early-dose-previews.mjs as a coach with Read only sees
// it: weekly tirzepatide on Fridays at 17:00 Copenhagen time, and a dose logged on Fri 25 Dec 2026 at 14:34 that counts
// as that day's planned dose. Seen at 14:37: the dose's details, opened from All entries.
export const COACH_LINK_PAGES=['01-coach-dose-linked','02-coach-dose-linked-dark'];
const followed=coachFixture().following,person=followed.find(r=>r.picker_code==='K4P8');
export const COACH_LINK_CONTEXT={id:'coach:'+person.id,shared_name:person.shared_name,coach_rename:person.coach_rename,picker_code:person.picker_code,role:'watch',link_version:1,subject_revision:0,checked_at:EARLY_NOW};
// What the server sends a coach has neither the links of the old planned list nor the answers "No, keep the planned dose".
export function coachLinkFixture(role='watch') {
  const {legacy_jab_links,kept_doses,...data}=doseLinkFixture();
  return {...data,view_context:{...COACH_LINK_CONTEXT,role}};
}
const caption=theme=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · Fri 25 Dec 2026, 14:37 · A coach’s details of the dose logged at 14:34, which counts as the dose planned for 17:00</div>`;
export function coachLinkPages() {
  const data=coachLinkFixture();if(!plannedLink(data,data.jabs.find(j=>j.id===EARLY_JAB)))throw Error('Coach link preview: the dose should have a planned dose.');
  const page=followedShell(shell('<header class="page-heading"><h1>All entries</h1></header>','all-entries'),data.view_context,followed);
  const scene=`<div class="preview-scene">${page}<div class="static-overlay">${detail(data,'jab',EARLY_JAB,{now:EARLY_NOW,staticOpen:true})}</div></div>`;
  return COACH_LINK_PAGES.map((name,i)=>{const theme=i?'dark':'light';return [name,1440,theme,caption(theme)+scene];});
}
export function buildCoachLinkPreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),coachLinkPages(),css,captureCss);
  for(const name of COACH_LINK_PAGES)console.log(`Generated previews/${name}.html`);
}
