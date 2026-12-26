import { shell, renderJabForm } from '../public/lib/render.js';
import { renderAllLogs } from '../public/lib/logs-ui.js';
import { plannedLink, medicineUnlinks, medicineLinkText, medicineLinkNote, savedDoseText, withoutLink } from '../public/lib/jab-controller.js';
import { escapeHTML as e } from '../public/lib/chart.js';
import { doseLinkFixture } from './dose-link-previews.mjs';
import { EARLY_JAB, EARLY_NOW } from './early-dose-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// dose-medicine-1 review pages, with the made-up account of scripts/early-dose-previews.mjs: weekly tirzepatide on Fridays
// at 17:00 Copenhagen time, and a dose logged on Fri 25 Dec 2026 at 14:34 that counts as that day's planned dose. At 14:37
// it is changed to Ozempic, 1 mg, in Edit dose, opened from All entries.
export const DOSE_MEDICINE_PAGES=['01-medicine-changed','02-medicine-changed-dark','03-after-saving'];
const OTHER={medication_id:'ozempic',brand_id:'ozempic',substance_id:'semaglutide',custom_id:null,dose:1};
// The app shows the message at the bottom of the screen for seven seconds. Here it stays, at the bottom of the window the
// page is looked at in, also where the page is longer.
export const DOSE_MEDICINE_CSS='.preview-scene>.message{display:block;position:sticky;bottom:24px;left:auto;transform:none;grid-area:1/1;align-self:end;justify-self:center;margin:0}';
const caption=(theme,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · Fri 25 Dec 2026, 14:37 · ${text}</div>`;
export function doseMedicinePages() {
  const now=EARLY_NOW,data=doseLinkFixture(),jab=data.jabs.find(j=>j.id===EARLY_JAB),o=plannedLink(data,jab);
  if(!o||!medicineUnlinks(data,o,jab,OTHER.medication_id)||medicineUnlinks(data,o,jab,'tirzepatide'))throw Error('Dose medicine preview: only another medicine should remove the link.');
  // Before saving: the window for the dose with the chosen medicine, and what bindPlannedLink's change handler does to the line.
  const {medication_id,...stored}=OTHER,place='<div role="status" data-medicine-link></div>',button=' data-remove-link>';
  let dialog=renderJabForm(data,{jab:{...jab,...stored},now,staticOpen:true});
  for(const [from,to] of [[place,place.replace('></div>',()=>'>'+medicineLinkNote(medicineLinkText(data,o,now))+'</div>')],[button,' data-remove-link hidden>']]){
    if(dialog.split(from).length!==2)throw Error('Dose medicine preview: Edit dose should show the planned dose once.');
    dialog=dialog.replace(from,()=>to);
  }
  const open=`<div class="preview-scene">${shell('<header class="page-heading"><h1>All entries</h1></header>','all-entries')}<div class="static-overlay">${dialog}</div></div>`;
  // After saving: the page read again, with the message built from what the server answered.
  const saved={...withoutLink(data,o),jabs:data.jabs.map(j=>j.id===jab.id?{...j,...stored}:j)};
  const after=`<div class="preview-scene">${shell(renderAllLogs(saved,{now}),'all-entries')}<div class="message" role="status">${e(savedDoseText(saved,o.id,now))}</div></div>`;
  const before=theme=>caption(theme,'Edit dose for the dose logged at 14:34, planned as Tirzepatide for 17:00, after Ozempic and 1 mg were entered and before saving')+open;
  return [
    [DOSE_MEDICINE_PAGES[0],1440,'light',before('light')],
    [DOSE_MEDICINE_PAGES[1],1440,'dark',before('dark')],
    [DOSE_MEDICINE_PAGES[2],1440,'light',caption('light','All entries just after saving; in the app the message shows for seven seconds')+after],
  ];
}
export function buildDoseMedicinePreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),doseMedicinePages(),css,captureCss+DOSE_MEDICINE_CSS);
  for(const name of DOSE_MEDICINE_PAGES)console.log(`Generated previews/${name}.html`);
}
