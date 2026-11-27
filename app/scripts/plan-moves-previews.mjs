import { plannerFixture, FIXTURE_NOW } from './fixtures.mjs';
import { iuFixture } from './iu-previews.mjs';
import { shell } from '../public/lib/render.js';
import { renderPlan, renderPlanEditor, renderDraftCurve, planCarry, renderSaveNotice, withSaveNotice } from '../public/lib/planner-ui.js';
import { renderAllLogs } from '../public/lib/logs-ui.js';
import { carryOverrides, validatePlan } from '../public/lib/planner.js';
import { writeReviewPages } from './weight-source-previews.mjs';

// 390a and 390b. A made-up weekly Ozempic plan on Thursdays at 08:00, seen on
// Thu 27 Nov 2025 at 13:00 Copenhagen time. 2025 is used so that 4 Dec is a
// Thursday, as in the request. The 4 Dec dose was moved to Fri 5 Dec 08:00 and
// the 11 Dec dose was skipped before the plan was edited.
export const PLAN_MOVES_NOW=Date.parse('2025-11-27T12:00:00Z');
export const PLAN_MOVES_PAGES=['01-edit-plan-moves-kept-phone','02-edit-plan-moves-lost-notice-phone','03-history-iu-label-phone'];
export function planMovesFixture() {
  const data=plannerFixture(),jab=data.jabs[0],plan={...data.plans[0],id:'sample-thursday-plan',start_date:'2025-11-06',local_time:'08:00',dose:1,valid_from_at:'2025-11-06T07:00:00.000Z'};
  data.jabs=['06','13','20','27'].map(day=>({...jab,id:'sample-nov-'+day,occurred_at:`2025-11-${day}T07:05:00.000Z`,dose:1,pain:null,notes:''})).reverse();
  data.plans=[plan];
  data.occurrence_overrides=[...data.jabs.map(j=>({plan_id:plan.id,original_date:j.occurred_at.slice(0,10),scheduled_at:null,status:'done',logged_jab_id:j.id})),
    {plan_id:plan.id,original_date:'2025-12-04',scheduled_at:'2025-12-05T07:00:00.000Z',status:'planned',logged_jab_id:null},
    {plan_id:plan.id,original_date:'2025-12-11',scheduled_at:null,status:'skipped',logged_jab_id:null}];
  return data;
}
// The editor's fields as a save reads them, with one change applied.
export const editedPlan=(plan,change)=>validatePlan({medication_id:plan.medication_id,rule:plan.rule,interval_days:plan.interval_days,local_time:plan.local_time,timezone:plan.timezone,
  start_date:plan.start_date,end_date:plan.end_date,max_count:plan.max_count,dose:plan.dose,weekdays:plan.weekdays,dates:plan.dates,steps:plan.steps,fold:plan.fold,...change});
// The state a real edit saves (server/planner-api.js): the old revision ends at
// the cutoff, the new one starts there and receives the carried rows.
export function savedEdit(data,change,now) {
  const old=data.plans[0],next={...editedPlan(old,change),id:'sample-thursday-plan-2',active:1,substance_id:old.substance_id,
    replaces_id:old.id,valid_from_at:new Date(now).toISOString(),valid_until_at:null};
  const {carried,removed}=carryOverrides(old,next,data.occurrence_overrides,now);
  return {data:{...data,plans:[{...old,valid_until_at:next.valid_from_at},next],occurrence_overrides:[...data.occurrence_overrides,...carried.map(o=>({...o,plan_id:next.id}))]},carried,removed};
}
const caption=(theme,width,date)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · ${date}</div>`;
export function buildPlanMovesPreviews(css,captureCss) {
  const now=PLAN_MOVES_NOW,data=planMovesFixture(),plan=data.plans[0],chartWidth=316;
  // 01: after saving a dose change from 1 mg to 2 mg, the move and the skip are still shown.
  const kept=savedEdit(data,{dose:2},now);
  if(kept.carried.length!==2||kept.removed.length)throw Error('Plan moves preview: both rows should carry.');
  // 02: every 7 days changed to every 10 days; the save notice names both rows before anything is sent.
  const draft=editedPlan(plan,{interval_days:10}),{removed}=planCarry(data,draft,{now,oldId:plan.id});
  if(removed.length!==2)throw Error('Plan moves preview: both rows should be named.');
  const empty='<p>Complete the schedule and dose to see the curve.</p>',form=renderPlanEditor(data,{plan:{...plan,interval_days:10},now,chartWidth,locale:'en-GB'});
  if(!form.includes(empty))throw Error('Plan editor curve placeholder missing.');
  const notice=withSaveNotice(form.replace(empty,()=>renderDraftCurve(data,draft,{now,chartWidth,oldId:plan.id})),renderSaveNotice(data,removed,now));
  if(notice===form)throw Error('Plan save notice missing.');
  // 03: plan change history for an IU medicine, its details open. The edit set
  // 250 IU with a later 300 IU dose; the event facts are what an edit stores.
  const iu=iuFixture(),history=iu.data,at=FIXTURE_NOW-3*3600000,steps=[{from_date:'2030-04-11',dose:300}];
  history.plans=history.plans.map(p=>p.id===iu.plan.id?{...p,steps,valid_from_at:new Date(at).toISOString()}:p);
  const identity={brand_id:null,custom_id:iu.plan.custom_id,substance_id:null,dose:250,rule:'interval',interval_days:7,local_time:'11:00',timezone:'Europe/Copenhagen',start_date:'2030-03-14',weekdays:[],dates:[]};
  history.change_history={events:[{id:'sample-iu-plan-edit',request_id:'sample-request',entity_kind:'plan',entity_id:iu.plan.id,action:'edited',actor_kind:'owner',attribution:'You',occurred_at:at,purged:0,
    before_json:JSON.stringify({dose:200,steps:[],valid_from_at:'2030-03-07T10:00:00.000Z'}),after_json:JSON.stringify({dose:250,steps,valid_from_at:new Date(at).toISOString()}),identity_json:JSON.stringify(identity)}]};
  const log=shell(renderAllLogs(history,{now:FIXTURE_NOW,month:'2030-03'}),'all-entries').replace('<details><summary>Change details</summary>','<details open><summary>Change details</summary>');
  writeReviewPages(new URL('../../previews/',import.meta.url),[
    [PLAN_MOVES_PAGES[0],390,'light',caption('light',390,'27 Nov 2025')+shell(renderPlan(kept.data,{now}),'plan')],
    [PLAN_MOVES_PAGES[1],390,'dark',caption('dark',390,'27 Nov 2025')+shell(notice,'plan')],
    [PLAN_MOVES_PAGES[2],360,'light',caption('light',360,'14 Mar 2030')+log],
  ],css,captureCss);
}
