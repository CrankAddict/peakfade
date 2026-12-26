import { plannerFixture, withLogs } from './fixtures.mjs';
import { shell, renderHome, renderJabForm } from '../public/lib/render.js';
import { plannedDose, plannedDoseHTML, refreshVialUnits } from '../public/lib/jab-controller.js';
import { escapeHTML } from '../public/lib/chart.js';
import { writeReviewPages } from './weight-source-previews.mjs';

// 404a (due-match-1). The real case with made-up ids: a weekly Mounjaro plan on
// Fridays at 17:00 Copenhagen time from Fri 20 Nov 2026, 2.5 mg. The 20 Nov dose
// is logged and linked to its slot. On Thu 26 Nov at 20:15 the plan was edited to
// 5 mg, which ended that revision and started a new one (replaces_id) whose first
// dose is Fri 27 Nov. Doses on 1, 7 and 13 Nov predate the plan and are linked to
// no slot. Seen on Fri 27 Nov 2026 at 17:02. 2026 is used so that the dates fall
// on the weekdays named (Fri 13, 20 and 27 Nov, Thu 26 Nov, Mon 23 Nov).
export const DUE_MATCH_NOW=Date.parse('2026-11-27T16:02:30Z');
export const DUE_MATCH_CUTOFF='2026-11-26T19:15:00.000Z';
export const DUE_MATCH_PAGES=['01-due-card-after-edit-phone','02-add-dose-planned-ticked-phone','03-add-dose-planned-unticked-dark'];
export function dueMatchFixture() {
  const data=withLogs(plannerFixture(true)),jab=data.jabs.find(j=>j.brand_id==='mounjaro');
  const plan={...data.plans[0],id:'sample-weekly-plan',start_date:'2026-11-20',local_time:'17:00',dose:2.5,replaces_id:null,valid_from_at:null,valid_until_at:DUE_MATCH_CUTOFF};
  data.plans=[plan,{...plan,id:'sample-weekly-plan-2',dose:5,replaces_id:plan.id,valid_from_at:DUE_MATCH_CUTOFF,valid_until_at:null}];
  data.jabs=[['01','09:30'],['07','10:15'],['13','13:50'],['20','16:05']].map(([day,time],i)=>({...jab,id:'sample-nov-'+day,occurred_at:`2026-11-${day}T${time}:00.000Z`,dose:2.5,site_id:`site-${i+1}`,pain:null,notes:''})).reverse();
  data.occurrence_overrides=[{plan_id:plan.id,original_date:'2026-11-20',scheduled_at:null,status:'done',logged_jab_id:'sample-nov-20'}];
  data.weights=[['27',87.9],['20',88.4]].map(([day,kg])=>({id:'sample-weight-'+day,occurred_at:`2026-11-${day}T07:30:00.000Z`,kg,date_only:0,source:'manual',notes:''}));
  data.side_effects=[];data.feelings=[];data.check_ins=[];
  return data;
}
// The Log dose (Add dose until 440a) form fields as the person has filled them (FormData names).
export const addDoseFields=(date,time)=>({date,time,timezone:'Europe/Copenhagen',medication_id:'mounjaro',dose:'5',repeat_days:''});
const caption=(theme,width,date,text='')=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · ${date}${text?` · ${text}`:''}</div>`;
// Log dose as the app shows it once the fields are filled and its refresh has run:
// the same checkbox state and markup, added before Repeat (where the planned-dose note was until 438a).
export function addDoseDialog(data,fields,now) {
  const dose=plannedDose(data,fields,now),repeat='<div class="repeat-jab">';
  let form=renderJabForm(data,{now,staticOpen:true});
  for(const [from,to] of [['data-time-empty="true"','data-time-empty="false"'],['name="time" type="time" required value=""',`name="time" type="time" required value="${fields.time}"`],
    [/name="date" type="date" required value="[^"]*"/,`name="date" type="date" required value="${fields.date}"`],[/name="dose" required autocomplete="off"(?: value="[^"]*")?/,`name="dose" value="${fields.dose}" required autocomplete="off"`],[repeat,(dose?plannedDoseHTML(data,dose,now,fields.timezone):'')+repeat]]){
    if(!(typeof from==='string'?form.includes(from):from.test(form)))throw Error('Due match preview: the Log dose form changed.');
    form=form.replace(from,()=>to);
  }
  // dose-prefill-1: the form opens with the last amount; the vial line then follows the amount entered, as refreshVialUnits shows it.
  const line=/(<p class="fine" data-vial-units title="U-100 syringe scale" aria-live="polite")(?: hidden)?>[^<]*<\/p>/,output={textContent:'',hidden:true};
  if(line.test(form)){
    const vial=form.match(/<select name="vial_id">[\s\S]*?<option value="([^"]*)" selected>/)?.[1]??'';
    refreshVialUnits({querySelector:s=>({'[data-vial-units]':output,'[name="vial_id"]':{value:vial,disabled:false},'[name="dose"]':{value:fields.dose}}[s])},data);
    form=form.replace(line,(_,open)=>`${open}${output.hidden?' hidden':''}>${escapeHTML(output.textContent)}</p>`);
  }
  return {dose,form};
}
export function buildDueMatchPreviews(css,captureCss) {
  const now=DUE_MATCH_NOW,data=dueMatchFixture(),home=renderHome(data,{now,chartWidth:350});
  // 01: the card for the new revision's first dose offers no earlier dose and keeps Taken.
  if(/You logged one/.test(home)||!/data-due-action="taken"[^>]*>Taken</.test(home))throw Error('Due match preview: the card should show Taken.');
  // 02: Log dose at 17:02, two minutes after the planned 17:00: the checkbox is shown and ticked.
  const ticked=addDoseDialog(data,addDoseFields('2026-11-27','17:02'),now);
  if(!ticked.dose?.checked)throw Error('Due match preview: 17:02 should be ticked.');
  // 03: the same medicine on Mon 23 Nov at 09:00, more than 3.5 days before it: shown, unticked.
  const unticked=addDoseDialog(data,addDoseFields('2026-11-23','09:00'),now);
  if(!unticked.dose||unticked.dose.checked)throw Error('Due match preview: 23 Nov should be unticked.');
  const page=form=>shell('<header class="page-heading"><h1>Overview</h1></header>'+form,'home');
  writeReviewPages(new URL('../../previews/',import.meta.url),[
    [DUE_MATCH_PAGES[0],390,'light',caption('light',390,'Fri 27 Nov 2026, 17:02','Plan edited Thu 26 Nov at 20:15; doses on 1, 7 and 13 Nov are linked to no planned dose')+shell(home,'home')],
    [DUE_MATCH_PAGES[1],390,'light',caption('light',390,'Fri 27 Nov 2026, 17:02','Log dose with 17:02 entered')+page(ticked.form)],
    [DUE_MATCH_PAGES[2],360,'dark',caption('dark',360,'Fri 27 Nov 2026, 17:02','Log dose with Mon 23 Nov, 09:00 entered')+page(unticked.form)],
  ],css,captureCss);
}
