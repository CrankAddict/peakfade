import { shell, renderJabForm } from '../public/lib/render.js';
import { plannedOccurrence } from './log-dose-previews.mjs';
import { overviewDayFixture } from './overview-day-previews.mjs';
import { semaglutideFixture, VIAL_ID } from './dose-prefill-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// planned-decimal-1 (462a) review pages. Made-up data in Europe/Copenhagen (CET), all seen
// on Sat 28 Nov 2026 at 14:00. 2026 puts every date on the weekday named.
// - 01: Mounjaro (tirzepatide) 2.5 mg every 7 days on Saturdays at 09:00 from Sat 3 Oct,
//   logged at 09:10 up to Sat 21 Nov, so today's 09:00 dose is still planned. Device with
//   a decimal comma (da-DK).
// - 02: semaglutide (the plain semaglutide choice) 0.25 mg every 7 days on Fridays at 18:00
//   from Fri 6 Nov, from a 5 mg / 2 mL vial, logged at 18:10 up to Fri 20 Nov, so Fri 27 Nov
//   is caught up today. Device with a decimal point (en-GB).
const ZONE='Europe/Copenhagen';
const at=(day,time)=>new Date(Date.parse(`${day}T${time}:00+01:00`)).toISOString();
export const PLANNED_DECIMAL_NOW=Date.parse('2026-11-28T14:00:00+01:00');
export const PLANNED_DECIMAL_PAGES=['01-log-planned-comma-dark','02-log-planned-dot-phone'];
export function mounjaroFixture() {
  const data=overviewDayFixture();
  data.plans[0]={...data.plans[0],dose:2.5,steps:[]};
  for(const jab of data.jabs)jab.dose=2.5;
  return data;
}
const FRIDAYS=['2026-11-06','2026-11-13','2026-11-20'];
export function fridaySemaglutideFixture() {
  const data=semaglutideFixture();
  data.plans=[{id:'sample-friday-semaglutide',active:1,medication_id:'semaglutide',substance_id:'semaglutide',custom_id:null,rule:'interval',interval_days:7,local_time:'18:00',timezone:ZONE,start_date:FRIDAYS[0],end_date:null,max_count:null,
    dose:0.25,weekdays:[],dates:[],steps:[],fold:'earlier',valid_from_at:null,valid_until_at:null,replaces_id:null}];
  data.jabs=FRIDAYS.map((day,i)=>({id:`sample-semaglutide-${day}`,user_id:'synthetic-review',occurred_at:at(day,'18:10'),timezone:ZONE,substance_id:'semaglutide',brand_id:'semaglutide',custom_id:null,
    dose:0.25,site_id:data.sites[i%6].id,pain:'None',notes:'',vial_id:VIAL_ID})).reverse();
  data.occurrence_overrides=FRIDAYS.map(day=>({plan_id:data.plans[0].id,original_date:day,scheduled_at:null,status:'done',logged_jab_id:`sample-semaglutide-${day}`}));
  return data;
}
// The form as Log as done (day view) and Mark as taken (Plan list) open it: openJab(null,o),
// with the device's locale standing for the browser's.
export const plannedDialog=(data,o,locale,now=PLANNED_DECIMAL_NOW)=>renderJabForm(data,{occurrence:o,now,staticOpen:true,locale});
const caption=(theme,width,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · Sat 28 Nov 2026, 14:00 · ${text}</div>`;
const scene=(page,dialog)=>`<div class="preview-scene">${page}<div class="static-overlay">${dialog}</div></div>`;
const heading=title=>`<header class="page-heading"><h1>${title}</h1></header>`;
export function plannedDecimalPages() {
  const mounjaro=mounjaroFixture(),semaglutide=fridaySemaglutideFixture();
  const today=plannedOccurrence(mounjaro,'2026-11-28'),earlier=plannedOccurrence(semaglutide,'2026-11-27');
  if(today.at!==Date.parse('2026-11-28T09:00:00+01:00')||today.dose!==2.5||today.status!=='planned')throw Error('Planned decimal preview: the Mounjaro dose moved.');
  if(earlier.at!==Date.parse('2026-11-27T18:00:00+01:00')||earlier.dose!==0.25||earlier.status!=='planned')throw Error('Planned decimal preview: the semaglutide dose moved.');
  return [
    [PLANNED_DECIMAL_PAGES[0],390,'dark',caption('dark',390,'Device with a decimal comma (da-DK): Log as done in the day view for today’s 2.5 mg Mounjaro (tirzepatide) dose planned at 09:00')+scene(shell(heading('Plan'),'plan'),plannedDialog(mounjaro,today,'da-DK'))],
    [PLANNED_DECIMAL_PAGES[1],390,'light',caption('light',390,'Device with a decimal point (en-GB): Mark as taken in the Plan list for the 0.25 mg semaglutide dose from the vial planned Fri 27 Nov at 18:00, caught up today')+scene(shell(heading('Plan'),'plan'),plannedDialog(semaglutide,earlier,'en-GB'))],
  ];
}
export function buildPlannedDecimalPreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),plannedDecimalPages(),css,captureCss);
  for(const name of PLANNED_DECIMAL_PAGES)console.log(`Generated previews/${name}.html`);
}
