import { shell, renderJabForm } from '../public/lib/render.js';
import { plannedLink, plannedLinkHTML, canRemoveLink, removedLinkText, plannedLinkDone, plannedLinkError } from '../public/lib/jab-controller.js';
import { i18nOf } from '../public/lib/i18n/labels.js';
import { earlyDoseFixture, EARLY_JAB, EARLY_NOW } from './early-dose-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// dose-link-1 review pages, with the made-up account of scripts/early-dose-previews.mjs: weekly tirzepatide on Fridays at
// 17:00 Copenhagen time, and a dose logged on Fri 25 Dec 2026 at 14:34 that counts as that day's planned dose. All seen
// at 14:37 in Edit dose, opened from All entries.
export const DOSE_LINK_PAGES=['01-edit-dose-linked','02-edit-dose-linked-dark','03-link-removed','04-link-cannot-be-removed'];
// editedAfter: the plan was edited at 14:36, after the dose was linked, so the new plan has the 17:00 dose.
export function doseLinkFixture({editedAfter=false}={}) {
  const data=earlyDoseFixture({linked:true,edited:editedAfter});
  if(editedAfter)data.occurrence_overrides.find(o=>o.logged_jab_id===EARLY_JAB).plan_id='sample-early-plan';
  return data;
}
const caption=(theme,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · Fri 25 Dec 2026, 14:37 · ${text}</div>`;
const scene=dialog=>`<div class="preview-scene">${shell('<header class="page-heading"><h1>All entries</h1></header>','all-entries')}<div class="static-overlay">${dialog}</div></div>`;
export function doseLinkPages() {
  const now=EARLY_NOW,data=doseLinkFixture(),edited=doseLinkFixture({editedAfter:true});
  // Edit dose as it opens, or with what bindPlannedLink puts in the line's place after Remove link was pressed.
  const dialog=(d,after=line=>line)=>{
    const jab=d.jabs.find(j=>j.id===EARLY_JAB),line=plannedLinkHTML(d,jab,now),form=renderJabForm(d,{jab,now,staticOpen:true});
    if(!line||!form.includes(line))throw Error('Dose link preview: Edit dose should show the planned dose.');
    return form.replace(line,()=>after(line,plannedLink(d,jab),jab));
  };
  const removed=(line,o,jab)=>{if(!canRemoveLink(data,o))throw Error('Dose link preview: this link should be removable.');return `<div id="planned-link">${plannedLinkDone(removedLinkText(data,o,jab,now))}</div>`;};
  const refused=(line,o)=>{if(canRemoveLink(edited,o))throw Error('Dose link preview: this link should not be removable.');return line.replace(/<\/div>$/,()=>plannedLinkError(i18nOf(edited).t('logbook.plannedLink.refused'))+'</div>');};
  return [
    [DOSE_LINK_PAGES[0],1440,'light',caption('light','Edit dose for the dose logged at 14:34, which counts as the dose planned for 17:00')+scene(dialog(data))],
    [DOSE_LINK_PAGES[1],1440,'dark',caption('dark','Edit dose for the dose logged at 14:34, which counts as the dose planned for 17:00')+scene(dialog(data))],
    [DOSE_LINK_PAGES[2],1440,'light',caption('light','After Remove link: the window stays open, and the logged dose is unchanged')+scene(dialog(data,removed))],
    [DOSE_LINK_PAGES[3],1440,'light',caption('light','After Remove link when the plan was edited at 14:36, after the dose was linked')+scene(dialog(edited,refused))],
  ];
}
export function buildDoseLinkPreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),doseLinkPages(),css,captureCss);
  for(const name of DOSE_LINK_PAGES)console.log(`Generated previews/${name}.html`);
}
