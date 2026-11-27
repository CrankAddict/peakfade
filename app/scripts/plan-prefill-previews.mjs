import { plannerFixture } from './fixtures.mjs';
import { shell } from '../public/lib/render.js';
import { renderPlanEditor, renderDraftCurve, renderNextDoses, NEXT_DOSES_PENDING } from '../public/lib/planner-ui.js';
import { renderMedicationDialog } from '../public/lib/medication-ui.js';
import { writeReviewPages } from './weight-source-previews.mjs';

// 375a, 386a and the 374a tidy-up. A made-up weekly semaglutide plan seen on
// 26 Nov 2026: start 20 Nov at 17:00, 1 mg, then 1.2 mg from 27 Nov.
export const PLAN_PREFILL_NOW=Date.parse('2026-11-26T12:00:00Z');
export const PLAN_PREFILL_PAGES=['01-edit-plan-prefilled-phone','02-replace-plan-prefilled-phone','03-add-medication-dialog-title-phone'];
export const PLAN_PREFILL_REPLACE_FROM='2026-12-04';
export function planPrefillFixture() {
  const data=plannerFixture(),jab=data.jabs[0];
  data.jabs=[['06',.5],['13',.5],['20',1]].map(([day,dose])=>({...jab,id:'sample-nov-'+day,occurred_at:`2026-11-${day}T16:00:00.000Z`,dose,pain:null,notes:''})).reverse();
  data.plans=[{...data.plans[0],id:'sample-weekly-plan',start_date:'2026-11-20',dose:1,steps:[{from_date:'2026-11-27',dose:1.2}],valid_from_at:'2026-11-20T08:00:00.000Z'}];
  return data;
}
const caption=(theme,width,mark)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · 26 Nov 2026${mark?' · Device decimal mark: '+mark:''}</div>`;
export function buildPlanPrefillPreviews(css,captureCss) {
  const data=planPrefillFixture(),plan=data.plans[0],now=PLAN_PREFILL_NOW,chartWidth=316;
  // The live editor draws the prefilled curve as it opens, with the same cutoff as a save.
  // plan-tidy-1 (398a item 4): Replace from date draws its list and curve once a replace
  // date is chosen, so its page shows 4 Dec chosen (04-replace-no-date-phone shows the wait).
  const editor=options=>{
    const fromDate=options.replace?PLAN_PREFILL_REPLACE_FROM:null;
    let html=renderPlanEditor(data,{plan,now,chartWidth,...options});const empty='<p>Complete the schedule and dose to see the curve.</p>';
    if(!html.includes(empty)||!html.includes(NEXT_DOSES_PENDING))throw Error('Plan editor placeholders missing.');
    if(options.replace)html=html.replace('<input name="from_date" type="date" required>',`<input name="from_date" type="date" value="${fromDate}" required>`)
      .replace(NEXT_DOSES_PENDING,()=>renderNextDoses(data,plan,{now,oldId:plan.id,fromDate,replace:true,locale:options.locale}));
    return shell(html.replace(empty,()=>renderDraftCurve(data,plan,{now,chartWidth,oldId:plan.id,fromDate,replace:!!options.replace})),'plan');
  };
  // Only the foreground dialog sets the capture height; the calling Edit plan page stays visible behind it.
  const overlayCss='.medicine-scene{position:relative;overflow:hidden}.medicine-scene>.app-shell{position:absolute;inset:0;overflow:hidden}.preview-frame .medicine-scene>.static-overlay{background:var(--overlay);padding:64px 0 24px}';
  const dialog=`<div class="preview-scene medicine-scene">${editor({locale:'en-GB'})}<div class="static-overlay">${renderMedicationDialog({staticOpen:true})}</div></div>`;
  writeReviewPages(new URL('../../previews/',import.meta.url),[
    [PLAN_PREFILL_PAGES[0],390,'light',caption('light',390,'point (English)')+editor({locale:'en-GB'})],
    [PLAN_PREFILL_PAGES[1],390,'dark',caption('dark',390,'comma (Danish)')+editor({replace:true,locale:'da-DK'})],
    [PLAN_PREFILL_PAGES[2],360,'light',caption('light',360)+dialog],
  ],css,captureCss+overlayCss);
}
