import { shell, renderJabForm } from '../public/lib/render.js';
import { editTimeErrorHTML, TIME_ERROR_ID } from '../public/lib/jab-controller.js';
import { saturdayFixture, fridayFixture, plannedOccurrence } from './log-dose-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// edit-dose-1 (451a) review pages. Made-up data in Europe/Copenhagen (CET), all seen on
// Sat 28 Nov 2026 at 10:40, with the weekly Mounjaro (tirzepatide) plans of
// scripts/log-dose-previews.mjs: Saturdays at 09:00 and Fridays at 17:00. For Edit dose,
// today's 09:00 dose was logged at 10:40 for 11:00 (20 minutes ahead, as Log dose allows)
// and marked as the planned dose.
export const EDIT_DOSE_NOW=Date.parse('2026-11-28T10:40:00+01:00');
export const EDIT_DOSE_PAGES=['01-edit-dose-logged-ahead-phone','02-edit-dose-too-late-phone','03-log-planned-now-phone','04-log-planned-earlier-phone'];
export const AHEAD_ID='sample-dose-ahead';
export function loggedAheadFixture() {
  const data=saturdayFixture();
  data.jabs.push({id:AHEAD_ID,user_id:'synthetic-review',occurred_at:'2026-11-28T10:00:00.000Z',timezone:'Europe/Copenhagen',substance_id:'tirzepatide',brand_id:'mounjaro',custom_id:null,dose:5,site_id:'site-2',pain:'None',notes:'',vial_id:null});
  data.occurrence_overrides.push({plan_id:'sample-weekly',original_date:'2026-11-28',scheduled_at:null,status:'done',logged_jab_id:AHEAD_ID});
  return data;
}
// Edit dose as it opens, with the amount typed again (Edit dose asks for it) and, for 02,
// the time moved and Save changes pressed: the time error as showTimeError adds it.
export function editDialog(data,{dose,time=null},now) {
  const jab=data.jabs.find(j=>j.id===AHEAD_ID);
  let form=renderJabForm(data,{jab,now,staticOpen:true});
  const swaps=[['name="dose" required',`name="dose" value="${dose}" required`]];
  if(time)swaps.push(['name="time" type="time" required value="11:00" aria-describedby="jab-time-example"',`name="time" type="time" required value="${time}" aria-describedby="jab-time-example ${TIME_ERROR_ID}" aria-invalid="true"`],
    ['<div data-clock-question aria-live="polite"></div>','<div data-clock-question aria-live="polite"></div>'+editTimeErrorHTML()]);
  for(const [from,to] of swaps){
    if(!form.includes(from))throw Error('Edit dose preview: the Edit dose form changed.');
    form=form.replace(from,()=>to);
  }
  return form;
}
const caption=(theme,width,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · Sat 28 Nov 2026, 10:40 · ${text}</div>`;
const scene=(page,dialog)=>`<div class="preview-scene">${page}<div class="static-overlay">${dialog}</div></div>`;
const heading=title=>`<header class="page-heading"><h1>${title}</h1></header>`;
export function editDosePages() {
  const now=EDIT_DOSE_NOW,ahead=loggedAheadFixture(),saturday=saturdayFixture(),friday=fridayFixture();
  const today=plannedOccurrence(saturday,'2026-11-28'),earlier=plannedOccurrence(friday,'2026-11-27');
  if(today.at!==Date.parse('2026-11-28T09:00:00+01:00')||earlier.at!==Date.parse('2026-11-27T17:00:00+01:00'))throw Error('Edit dose preview: the planned doses moved.');
  const dialog=(data,o)=>renderJabForm(data,{occurrence:o,now,staticOpen:true});
  return [
    [EDIT_DOSE_PAGES[0],390,'light',caption('light',390,'Edit dose for the dose logged for 11:00, time unchanged and the amount typed again')+scene(shell(heading('Doses'),'jabs'),editDialog(ahead,{dose:'5'},now))],
    [EDIT_DOSE_PAGES[1],390,'dark',caption('dark',390,'Edit dose for the dose logged for 11:00, with the time moved to 11:30, after Save changes was pressed')+scene(shell(heading('Doses'),'jabs'),editDialog(ahead,{dose:'5',time:'11:30'},now))],
    [EDIT_DOSE_PAGES[2],390,'light',caption('light',390,'Log as done in the day view for today’s dose planned at 09:00')+scene(shell(heading('Plan'),'plan'),dialog(saturday,today))],
    [EDIT_DOSE_PAGES[3],360,'light',caption('light',360,'Taken on the “Did you take it?” card for the dose planned Fri 27 Nov at 17:00, caught up today')+scene(shell(heading('Overview'),'home'),dialog(friday,earlier))],
  ];
}
export function buildEditDosePreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),editDosePages(),css,captureCss);
  for(const name of EDIT_DOSE_PAGES)console.log(`Generated previews/${name}.html`);
}
