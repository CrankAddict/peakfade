import { shell } from '../public/lib/render.js';
import { renderPlan, renderPlanEditor, renderDraftCurve, renderNextDoses, NEXT_DOSES_PENDING } from '../public/lib/planner-ui.js';
import { editedPlan, savedEdit } from './plan-moves-previews.mjs';
import { NEXT_DOSES_NOW, MOVED_ACROSS_NOW, MOVED_ACROSS_CHANGE, nextDosesFixture, movedAcrossFixture } from './plan-next-doses-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// 398a (plan-tidy-1). The same made-up weekly Ozempic plan as plan-next-doses-1:
// Thursdays at 17:00 Copenhagen time from Thu 6 Nov 2025, 1 mg, then 1.2 mg from
// Thu 27 Nov. 2025 is used so that the dates fall on the weekdays named (Thu 27 Nov,
// Fri 28 Nov, Sat 29 Nov, Thu 4 Dec, Fri 5 Dec, Thu 11 Dec).
// 01 is seen on Fri 28 Nov 2025 at 10:00, after an edit made then; Thursday's missed
// dose had been moved to Sat 29 Nov 10:00. 02 to 04 are seen on Thu 27 Nov 2025 at
// 09:00; the 4 Dec dose was moved to Fri 5 Dec 08:00 and the 11 Dec dose skipped.
export const PLAN_TIDY_PAGES=['01-plan-page-kept-dose-phone','02-next-doses-compact-phone','03-next-doses-compact-narrow-dark','04-replace-no-date-phone'];
// 03: Edit plan with every 14 days. The 4 Dec move still fits (a long moved row); the 11 Dec skip does not.
export const NARROW_CHANGE={interval_days:14};
const caption=(theme,width,date,text='')=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · ${date}${text?` · ${text}`:''}</div>`;
const EMPTY_CURVE='<p>Complete the schedule and dose to see the curve.</p>';
// The editor as the app shows it once its preview has run: the same list and curve calls as previewPlan.
function editor(data,shown,draft,{now,replace=false,fromDate=null}) {
  const oldId=data.plans[0].id,form=renderPlanEditor(data,{plan:shown,replace,now,chartWidth:316,locale:'en-GB'});
  if(!form.includes(EMPTY_CURVE)||!form.includes(NEXT_DOSES_PENDING))throw Error('Plan editor placeholders missing.');
  return form.replace(NEXT_DOSES_PENDING,()=>renderNextDoses(data,draft,{now,oldId,fromDate,replace,locale:'en-GB'}))
    .replace(EMPTY_CURVE,()=>renderDraftCurve(data,draft,{now,chartWidth:316,oldId,fromDate,replace}));
}
export function buildPlanTidyPreviews(css,captureCss) {
  // 01: the Plan page after Friday's edit. One plan line; the kept Saturday dose leads Upcoming with its own actions.
  const across=savedEdit(movedAcrossFixture(),MOVED_ACROSS_CHANGE,MOVED_ACROSS_NOW);
  const page1=renderPlan(across.data,{now:MOVED_ACROSS_NOW});
  if((page1.match(/<article class="occurrence-row plan-row">/g)??[]).length!==1)throw Error('Plan tidy preview: one plan line expected.');
  // 02: Edit plan as it opens, with the dose change from 27 Nov, the carried move and the carried skip.
  const now=NEXT_DOSES_NOW,data=nextDosesFixture(),plan=data.plans[0];
  const page2=editor(data,plan,editedPlan(plan,{}),{now});
  // 03: every 14 days at 360 px, dark: the long moved row and one row marked Will be removed.
  const page3=editor(data,{...plan,...NARROW_CHANGE},editedPlan(plan,NARROW_CHANGE),{now});
  if(!page3.includes('data-next-dose="removed"'))throw Error('Plan tidy preview: a removed row is expected.');
  // 04: Replace from date as it opens, before a replace date is chosen: both the list and the curve wait.
  const page4=editor(data,plan,editedPlan(plan,{}),{now,replace:true,fromDate:null});
  if(!page4.includes('<input name="from_date" type="date" required>'))throw Error('Plan tidy preview: the replace date should be empty.');
  writeReviewPages(new URL('../../previews/',import.meta.url),[
    [PLAN_TIDY_PAGES[0],390,'light',caption('light',390,'Fri 28 Nov 2025, 10:00','Edited today; Thursday’s dose was moved to Saturday')+shell(page1,'plan')],
    [PLAN_TIDY_PAGES[1],390,'light',caption('light',390,'Thu 27 Nov 2025, 09:00','Edit plan as it opens')+shell(page2,'plan')],
    [PLAN_TIDY_PAGES[2],360,'dark',caption('dark',360,'Thu 27 Nov 2025, 09:00','Every 14 days')+shell(page3,'plan')],
    [PLAN_TIDY_PAGES[3],390,'light',caption('light',390,'Thu 27 Nov 2025, 09:00','Replace from date, no date chosen yet')+shell(page4,'plan')],
  ],css,captureCss);
}
