import { shell, renderHome, renderJabForm } from '../public/lib/render.js';
import { occurrence } from '../public/lib/planner.js';
import { plannedDose, futureErrorHTML, TIME_ERROR_ID } from '../public/lib/jab-controller.js';
import { overviewDayFixture } from './overview-day-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// log-dose-1 (438a, 439, 440a) review pages. Made-up data in Europe/Copenhagen (CET),
// all seen on Sat 28 Nov 2026 at 11:30. 2026 puts every date on the weekday named:
// Fri 27 Nov, Sat 28 Nov, Fri 4 Dec. Two weekly Mounjaro (tirzepatide) plans from
// scripts/overview-day-previews.mjs: Saturdays at 09:00, logged up to Sat 21 Nov, so
// today's 09:00 dose is still planned; and Fridays at 17:00, logged up to Fri 20 Nov,
// so Fri 27 Nov is caught up today and Fri 4 Dec is still ahead.
export const LOG_DOSE_NOW=Date.parse('2026-11-28T11:30:00+01:00');
export const LOG_DOSE_PAGES=['01-log-dose-future-error-phone','02-log-planned-today-phone','03-log-planned-earlier-phone','04-log-planned-later-phone','05-overview-log-dose-laptop'];
export const saturdayFixture=()=>overviewDayFixture();
export const fridayFixture=()=>overviewDayFixture({weekday:'friday'});
// The planned dose as GET /api/occurrences/:id returns it to the form.
export function plannedOccurrence(data,date) {
  const plan=data.plans[0];
  return {...occurrence(plan,date,data.occurrence_overrides),site_id:plan.jab_site_id??'',notes:plan.jab_notes??''};
}
// Log dose from Overview with the fields filled in, after its refresh has run and a
// save was refused: the time error as showTimeError adds it, under the date and time.
export function futureErrorDialog(data,fields,now) {
  if(plannedDose(data,fields,now))throw Error('Log dose preview: no planned-dose checkbox for a refused time.');
  let form=renderJabForm(data,{now,staticOpen:true});
  for(const [from,to] of [['data-time-empty="true"','data-time-empty="false"'],
    ['name="time" type="time" required value="" aria-describedby="jab-time-example"',`name="time" type="time" required value="${fields.time}" aria-describedby="jab-time-example ${TIME_ERROR_ID}" aria-invalid="true"`],
    [/name="date" type="date" required value="[^"]*"/,`name="date" type="date" required value="${fields.date}"`],
    // dose-prefill-1 (456b): the amount the form starts from (the last one, if any) is replaced by the one entered.
    [/name="dose" required autocomplete="off"(?: value="[^"]*")?/,`name="dose" value="${fields.dose}" required autocomplete="off"`],
    ['<div data-clock-question aria-live="polite"></div>','<div data-clock-question aria-live="polite"></div>'+futureErrorHTML()]]){
    if(!(typeof from==='string'?form.includes(from):from.test(form)))throw Error('Log dose preview: the Log dose form changed.');
    form=form.replace(from,()=>to);
  }
  return form;
}
const caption=(theme,width,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · Sat 28 Nov 2026, 11:30 · ${text}</div>`;
const scene=(page,dialog)=>`<div class="preview-scene">${page}<div class="static-overlay">${dialog}</div></div>`;
const heading=title=>`<header class="page-heading"><h1>${title}</h1></header>`;
export function logDosePages() {
  const now=LOG_DOSE_NOW,saturday=saturdayFixture(),friday=fridayFixture();
  const today=plannedOccurrence(saturday,'2026-11-28'),earlier=plannedOccurrence(friday,'2026-11-27'),later=plannedOccurrence(friday,'2026-12-04');
  if(today.at!==Date.parse('2026-11-28T09:00:00+01:00')||earlier.at!==Date.parse('2026-11-27T17:00:00+01:00')||later.at!==Date.parse('2026-12-04T17:00:00+01:00'))throw Error('Log dose preview: the planned doses moved.');
  const dialog=o=>renderJabForm(o.data,{occurrence:o.o,now,staticOpen:true});
  return [
    [LOG_DOSE_PAGES[0],390,'light',caption('light',390,'Log dose from Overview with 13:30 entered, 2 hours ahead, after Log dose was pressed')+scene(shell(heading('Overview'),'home'),futureErrorDialog(saturday,{date:'2026-11-28',time:'13:30',timezone:'Europe/Copenhagen',medication_id:'mounjaro',dose:'5',repeat_days:''},now))],
    [LOG_DOSE_PAGES[1],390,'dark',caption('dark',390,'Log as done in the day view for today’s dose planned at 09:00')+scene(shell(heading('Plan'),'plan'),dialog({data:saturday,o:today}))],
    [LOG_DOSE_PAGES[2],360,'light',caption('light',360,'Taken on the “Did you take it?” card for the dose planned Fri 27 Nov at 17:00, caught up today')+scene(shell(heading('Overview'),'home'),dialog({data:friday,o:earlier}))],
    [LOG_DOSE_PAGES[3],390,'light',caption('light',390,'Log as done in the day view for the dose planned Fri 4 Dec at 17:00')+scene(shell(heading('Plan'),'plan'),dialog({data:friday,o:later}))],
    [LOG_DOSE_PAGES[4],1440,'light',caption('light',1440,'Overview heading with Log dose and the Log menu open')+shell(renderHome(saturday,{now,chartWidth:1136,logMenuOpen:true}),'home')],
  ];
}
export function buildLogDosePreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),logDosePages(),css,captureCss);
  for(const name of LOG_DOSE_PAGES)console.log(`Generated previews/${name}.html`);
}
