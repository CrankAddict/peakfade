import { shell, renderJabForm, renderJabSite, renderJabPain } from '../public/lib/render.js';
import { penField, usedSupplyField } from '../public/lib/logs-ui.js';
import { lastAmount } from '../public/lib/jab-controller.js';
import { medicationUnit } from '../public/lib/catalog.js';
import { overviewDayFixture } from './overview-day-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// dose-prefill-1 (454a, 456b) review pages. Made-up data in Europe/Copenhagen (CET), all
// seen on Sat 28 Nov 2026 at 14:00. 2026 puts every date on the weekday named.
// - Semaglutide (the plain semaglutide choice) from a 5 mg / 2 mL vial, logged on
//   Saturdays at 09:10: 0.25 mg on 31 Oct, 7 Nov and 14 Nov, then 0.5 mg on 21 Nov.
// - Mounjaro (tirzepatide) from scripts/overview-day-previews.mjs: 2.5 mg on Saturdays
//   from 3 Oct, then 5 mg from 31 Oct, logged at 09:10.
// - A first dose: nothing logged yet.
const ZONE='Europe/Copenhagen';
const at=(day,time)=>new Date(Date.parse(`${day}T${time}:00${day<'2026-10-25'?'+02:00':'+01:00'}`)).toISOString();
export const DOSE_PREFILL_NOW=Date.parse('2026-11-28T14:00:00+01:00');
export const DOSE_PREFILL_PAGES=['01-edit-dose-prefilled-phone','02-edit-dose-prefilled-comma-dark','03-log-dose-last-amount-phone','04-log-dose-first-dose-phone'];
export const VIAL_ID='sample-semaglutide-vial';
export const SEMA_EDIT_ID='sample-semaglutide-2026-11-14',TIRZ_EDIT_ID='sample-dose-2026-10-24';
export function semaglutideFixture() {
  const data=overviewDayFixture(),days=['2026-10-31','2026-11-07','2026-11-14','2026-11-21'];
  data.plans=[];data.occurrence_overrides=[];data.side_effects=[];
  data.vials=[{id:VIAL_ID,type:'Vial',name:'Semaglutide vial',brand_id:'semaglutide',substance_id:'semaglutide',custom_id:null,total_mg:5,total_ml:2,active:1,first_used_override:null}];
  data.jabs=days.map((day,i)=>({id:`sample-semaglutide-${day}`,user_id:'synthetic-review',occurred_at:at(day,'09:10'),timezone:ZONE,substance_id:'semaglutide',brand_id:'semaglutide',custom_id:null,
    dose:day<'2026-11-21'?0.25:0.5,site_id:data.sites[i%6].id,pain:'None',notes:'',vial_id:VIAL_ID})).reverse();
  return data;
}
export const tirzepatideFixture=()=>overviewDayFixture();
export function firstDoseFixture() {
  const data=overviewDayFixture();
  data.jabs=[];data.plans=[];data.occurrence_overrides=[];data.side_effects=[];
  return data;
}
// 04: with nothing logged, Log dose opens without a medicine; shown once Mounjaro is chosen.
// The app then redraws the medicine's own fields, which are the same as before for an
// injection without supplies, and the amount stays empty (no earlier dose to start from).
export function firstDoseDialog(data,now) {
  const form=renderJabForm(data,{now,staticOpen:true}),from='<option value="mounjaro">';
  const medicines=form.match(/<select name="medication_id" required>[\s\S]*?<\/select>/)?.[0]??'';
  if(!medicines.includes(from)||medicines.includes(' selected')||!form.includes('name="dose" required autocomplete="off">'))throw Error('Dose prefill preview: the Log dose form changed.');
  // What the app's medicine change redraws (app.js openJab) must be the same for Mounjaro.
  const warning=data.substances.find(s=>s.id==='tirzepatide')?.warning??'';
  const same=[[renderJabSite(data,'',''),renderJabSite(data,'mounjaro','')],[renderJabPain(data,''),renderJabPain(data,'mounjaro')],[penField(data,'',null),penField(data,'mounjaro',null)],
    [usedSupplyField(data,''),usedSupplyField(data,'mounjaro')],[medicationUnit(data,''),medicationUnit(data,'mounjaro')],[warning,''],[lastAmount(data,'mounjaro',now),'']];
  if(same.some(([a,b])=>a!==b))throw Error('Dose prefill preview: choosing Mounjaro would change more than the medicine.');
  return form.replace(from,()=>'<option value="mounjaro" selected>');
}
const caption=(theme,width,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · Sat 28 Nov 2026, 14:00 · ${text}</div>`;
const scene=(page,dialog)=>`<div class="preview-scene">${page}<div class="static-overlay">${dialog}</div></div>`;
const heading=title=>`<header class="page-heading"><h1>${title}</h1></header>`;
export function dosePrefillPages() {
  const now=DOSE_PREFILL_NOW,sema=semaglutideFixture(),tirz=tirzepatideFixture(),first=firstDoseFixture();
  const edit=(data,id,locale)=>renderJabForm(data,{jab:data.jabs.find(j=>j.id===id),now,staticOpen:true,locale});
  return [
    [DOSE_PREFILL_PAGES[0],390,'light',caption('light',390,'Edit dose for the 0.25 mg semaglutide dose of Sat 14 Nov from the vial, as it opens')+scene(shell(heading('Doses'),'jabs'),edit(sema,SEMA_EDIT_ID))],
    [DOSE_PREFILL_PAGES[1],390,'dark',caption('dark',390,'Device with a decimal comma (da-DK): Edit dose for the 2.5 mg Mounjaro (tirzepatide) dose of Sat 24 Oct, as it opens')+scene(shell(heading('Doses'),'jabs'),edit(tirz,TIRZ_EDIT_ID,'da-DK'))],
    [DOSE_PREFILL_PAGES[2],390,'light',caption('light',390,'Log dose from Overview for semaglutide; the last dose, Sat 21 Nov, was 0.5 mg')+scene(shell(heading('Overview'),'home'),renderJabForm(sema,{now,staticOpen:true}))],
    [DOSE_PREFILL_PAGES[3],360,'light',caption('light',360,'Log dose from Overview for a first dose, with Mounjaro chosen; nothing logged yet')+scene(shell(heading('Overview'),'home'),firstDoseDialog(first,now))],
  ];
}
export function buildDosePrefillPreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),dosePrefillPages(),css,captureCss);
  for(const name of DOSE_PREFILL_PAGES)console.log(`Generated previews/${name}.html`);
}
