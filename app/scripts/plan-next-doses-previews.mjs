import { plannerFixture, FIXTURE_NOW } from './fixtures.mjs';
import { shell, renderJabForm } from '../public/lib/render.js';
import { renderPlan, renderPlanEditor, renderDraftCurve, renderNextDoses, planCarry, renderSaveNotice, withSaveNotice, NEXT_DOSES_PENDING } from '../public/lib/planner-ui.js';
import { renderAllLogs } from '../public/lib/logs-ui.js';
import { repeatRemoved } from '../public/lib/jab-controller.js';
import { editedPlan, savedEdit } from './plan-moves-previews.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// 391a (plan-next-doses-1). A made-up weekly Ozempic plan on Thursdays at 17:00
// Copenhagen time from Thu 6 Nov 2025: 1 mg, then 1.2 mg from Thu 27 Nov (a
// dose change from a date). Seen on Thu 27 Nov 2025 at 09:00. 2025 is used so
// that the dates in the request fall on those weekdays (Thu 27 Nov, Thu 4 Dec,
// Fri 5 Dec, Thu 11 Dec). 6, 13 and 20 Nov are logged; before the editor opens,
// the 4 Dec dose was moved to Fri 5 Dec 08:00 and the 11 Dec dose was skipped.
export const NEXT_DOSES_NOW=Date.parse('2025-11-27T08:00:00Z');
// Page 05 is seen on Fri 28 Nov 2025 at 10:00, after an edit made at that time.
export const MOVED_ACROSS_NOW=Date.parse('2025-11-28T09:00:00Z');
export const NEXT_DOSES_PAGES=['01-next-doses-edit-phone','02-next-doses-removed-dark-phone','03-change-dose-from-here-phone','04-replace-from-date-next-doses-phone',
  '05-moved-across-edit-plan-phone','06-log-dose-repeat-notice-phone','07-history-no-empty-later-doses-phone'];
export const REPLACE_FROM='2025-12-10';
export function nextDosesFixture() {
  const data=plannerFixture(),jab=data.jabs[0];
  const plan={...data.plans[0],id:'sample-weekly-plan',start_date:'2025-11-06',local_time:'17:00',dose:1,steps:[{from_date:'2025-11-27',dose:1.2}],valid_from_at:'2025-11-06T16:00:00.000Z'};
  data.jabs=['06','13','20'].map(day=>({...jab,id:'sample-nov-'+day,occurred_at:`2025-11-${day}T16:05:00.000Z`,dose:1,pain:null,notes:''})).reverse();
  data.plans=[plan];
  data.occurrence_overrides=[...data.jabs.map(j=>({plan_id:plan.id,original_date:j.occurred_at.slice(0,10),scheduled_at:null,status:'done',logged_jab_id:j.id})),
    {plan_id:plan.id,original_date:'2025-12-04',scheduled_at:'2025-12-05T07:00:00.000Z',status:'planned',logged_jab_id:null},
    {plan_id:plan.id,original_date:'2025-12-11',scheduled_at:null,status:'skipped',logged_jab_id:null}];
  return data;
}
// Page 05: the 27 Nov dose was missed and moved to Sat 29 Nov 10:00 on Thursday
// evening; on Friday the plan was edited with a dose change to 1.4 mg from 4 Dec.
export function movedAcrossFixture() {
  const data=nextDosesFixture();
  data.occurrence_overrides.push({plan_id:data.plans[0].id,original_date:'2025-11-27',scheduled_at:'2025-11-29T09:00:00.000Z',status:'planned',logged_jab_id:null});
  return data;
}
export const MOVED_ACROSS_CHANGE={steps:[{from_date:'2025-11-27',dose:1.2},{from_date:'2025-12-04',dose:1.4}]};
// Page 06: a dose logged now with Repeat every 10 days replaces the plan from 7 Dec.
export const REPEAT_DAYS=10;
export function repeatFixture() {
  const data=nextDosesFixture();
  data.occurrence_overrides.push({plan_id:data.plans[0].id,original_date:'2025-12-18',scheduled_at:'2025-12-19T07:00:00.000Z',status:'planned',logged_jab_id:null});
  return data;
}
export const repeatBody=now=>({jab:{occurred_at:new Date(now).toISOString(),timezone:'Europe/Copenhagen',medication_id:'ozempic',dose:1.2,site_id:null,notes:''},repeat_days:REPEAT_DAYS});
const caption=(theme,width,date,text='')=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · ${date}${text?` · ${text}`:''}</div>`;
const EMPTY_CURVE='<p>Complete the schedule and dose to see the curve.</p>';
// The editor as the app shows it once its preview has run: the same list and curve calls as previewPlan.
function editor(data,shown,draft,{now,replace=false,fromDate=null}) {
  const oldId=data.plans[0].id,form=renderPlanEditor(data,{plan:shown,replace,now,chartWidth:316,locale:'en-GB'});
  if(!form.includes(EMPTY_CURVE)||!form.includes(NEXT_DOSES_PENDING))throw Error('Plan editor placeholders missing.');
  return form.replace(NEXT_DOSES_PENDING,()=>renderNextDoses(data,draft,{now,oldId,fromDate,replace,locale:'en-GB'}))
    .replace(EMPTY_CURVE,()=>renderDraftCurve(data,draft,{now,chartWidth:316,oldId,fromDate}));
}
export function buildPlanNextDosesPreviews(css,captureCss) {
  const now=NEXT_DOSES_NOW,data=nextDosesFixture(),plan=data.plans[0];
  // 01: Edit plan as it opens; Next doses has five rows, the carried move and skip among them.
  const page1=editor(data,plan,editedPlan(plan,{}),{now});
  // 02: every 7 days changed to every 10 days; the move and the skip are marked and named in the notice.
  const ten=editedPlan(plan,{interval_days:10}),{removed}=planCarry(data,ten,{now,oldId:plan.id});
  if(removed.length!==2)throw Error('Next doses preview: both rows should be removed.');
  const page2=withSaveNotice(editor(data,{...plan,interval_days:10},ten,{now}),renderSaveNotice(data,removed,now));
  // 03: Change dose from here on the third row (Thu 11 Dec) added a row from 11 Dec; 1.5 is typed and the field keeps focus.
  const steps=[...plan.steps,{from_date:'2025-12-11',dose:1.5}],page3=editor(data,{...plan,steps},editedPlan(plan,{steps}),{now});
  const focused=page3.replace(/(<li class="dose-row" data-dose-row>(?:(?!<\/li>)[\s\S])*?value="2025-12-11"(?:(?!<\/li>)[\s\S])*?<input type="text" inputmode="decimal" name="step_dose")/,'$1 data-preview-focus');
  if(focused===page3)throw Error('Next doses preview: the new row is missing.');
  // 04: Replace from date 10 Dec; the list starts there.
  const page4=editor(data,plan,editedPlan(plan,{}),{now,replace:true,fromDate:REPLACE_FROM}).replace('<input name="from_date" type="date" required>',`<input name="from_date" type="date" value="${REPLACE_FROM}" required>`);
  // 05: the Plan page after the Friday edit; the dose moved from Thursday to Saturday is still listed.
  const across=savedEdit(movedAcrossFixture(),MOVED_ACROSS_CHANGE,MOVED_ACROSS_NOW);
  // 06: Log dose with Repeat every 10 days; the dialog names the move and the skip that no longer fit.
  const repeat=repeatFixture(),lost=repeatRemoved(repeat,repeatBody(now),now);
  if(lost.length!==2)throw Error('Next doses preview: the repeat should remove two rows.');
  const submit='<button class="primary full" type="submit">Log dose</button>',dialog=renderJabForm(repeat,{now,at:now,repeatDays:REPEAT_DAYS,staticOpen:true}).replace(/name="dose" required autocomplete="off"(?: value="[^"]*")?/,'name="dose" value="1.2" required autocomplete="off"');
  if(!dialog.includes(submit))throw Error('Log dose button missing.');
  const page6=dialog.replace(submit,()=>renderSaveNotice(repeat,lost,now)+submit.replace('type="submit"','type="submit" hidden'));
  // 07: plan change history whose before side has no later doses; details open.
  const history=plannerFixture(),at=FIXTURE_NOW-3*3600000,after=[{from_date:'2030-04-11',dose:1}];
  history.plans=history.plans.map(p=>({...p,steps:after,valid_from_at:new Date(at).toISOString()}));
  const identity={brand_id:'ozempic',custom_id:null,substance_id:'semaglutide',dose:.8,rule:'interval',interval_days:7,local_time:'17:00',timezone:'Europe/Copenhagen',start_date:'2030-03-08',weekdays:[],dates:[]};
  history.change_history={events:[{id:'sample-plan-edit',request_id:'sample-request',entity_kind:'plan',entity_id:'synthetic-plan',action:'edited',actor_kind:'owner',attribution:'You',occurred_at:at,purged:0,
    before_json:JSON.stringify({dose:.8,steps:[],valid_from_at:'2030-03-08T16:00:00.000Z'}),after_json:JSON.stringify({dose:.8,steps:after,valid_from_at:new Date(at).toISOString()}),identity_json:JSON.stringify(identity)}]};
  const log=shell(renderAllLogs(history,{now:FIXTURE_NOW,month:'2030-03'}),'all-entries').replace('<details><summary>Change details</summary>','<details open><summary>Change details</summary>');
  // The focus ring the app draws for a focused field (styles.css :focus-visible), shown statically.
  const focusCss='\n[data-preview-focus]{outline:2px solid var(--accent);outline-offset:3px}';
  writeReviewPages(new URL('../../previews/',import.meta.url),[
    [NEXT_DOSES_PAGES[0],390,'light',caption('light',390,'Thu 27 Nov 2025, 09:00')+shell(page1,'plan')],
    [NEXT_DOSES_PAGES[1],390,'dark',caption('dark',390,'Thu 27 Nov 2025, 09:00','Every 10 days, Save plan pressed')+shell(page2,'plan')],
    [NEXT_DOSES_PAGES[2],360,'light',caption('light',360,'Thu 27 Nov 2025, 09:00','Change from here on Thu 11 Dec, then 1.5 typed; the field keeps focus')+shell(focused,'plan')],
    [NEXT_DOSES_PAGES[3],390,'light',caption('light',390,'Thu 27 Nov 2025, 09:00','Replace from 10 Dec')+shell(page4,'plan')],
    [NEXT_DOSES_PAGES[4],390,'light',caption('light',390,'Fri 28 Nov 2025, 10:00','Edited today; Thursday’s dose was moved to Saturday')+shell(renderPlan(across.data,{now:MOVED_ACROSS_NOW}),'plan')],
    [NEXT_DOSES_PAGES[5],390,'dark',caption('dark',390,'Thu 27 Nov 2025, 09:00','Repeat every 10 days, Log dose pressed')+shell('<header class="page-heading"><h1>Log dose</h1></header>'+page6,'jabs')],
    [NEXT_DOSES_PAGES[6],360,'light',caption('light',360,'14 Mar 2030')+log],
  ],css+focusCss,captureCss);
}
