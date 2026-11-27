import { coachPlanningFixture } from './coach-fixtures.mjs';
import { FIXTURE_NOW,dueFixture } from './fixtures.mjs';
import { occurrences,localDate } from '../public/lib/planner.js';
import { renderPlan,renderNext } from '../public/lib/planner-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { noteDialog } from '../public/lib/coach-notes.js';
import { renderDueCard } from '../public/lib/due-ui.js';
import { dueOccurrences } from '../public/lib/due.js';
import { shell } from '../public/lib/render.js';
import { followedShell,planningDialog,moveDialog } from '../public/lib/coach-view.js';

export const NOTE_KINDS=['owner-plan','owner-day','owner-next','owner-due','coach-plan','coach-add','coach-edit','coach-move','coach-skip','watch','long'];
export const NOTE_VARIANTS=NOTE_KINDS.flatMap(kind=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({kind,width,theme,name:`coach-note-${kind}-${width}-${theme}`}))));
export function notePreviewData(kind){
  const own=kind.startsWith('owner')||kind==='long',data=kind==='owner-due'?dueFixture():coachPlanningFixture(own);
  const o=kind==='owner-due'?dueOccurrences(data,FIXTURE_NOW)[0]:occurrences(data,FIXTURE_NOW,FIXTURE_NOW+60*86400000).find(o=>o.status==='planned');
  const p=data.plans.find(p=>p.id===o.plan_id);
  data.coach_notes=[{plan_id:p.id,original_date:'',text:kind==='long'?'A'.repeat(200):'Keep this schedule around the race weekend.',occurred_at:FIXTURE_NOW,attribution:own?'Anna':kind==='watch'?'coach C7Q2':'you (planning coach)'},
    {plan_id:p.id,original_date:o.original_date,text:'Moved to Saturday because of the race.',occurred_at:FIXTURE_NOW,attribution:own?'Anna':kind==='watch'?'coach C7Q2':'you (planning coach)'}];
  if(kind==='watch')data.view_context.role='watch';
  if(kind==='coach-add')data.coach_notes=[];
  return {data,o,p};
}
export function renderNotePreview({kind}){
  const {data,o,p}=notePreviewData(kind),opts={now:FIXTURE_NOW,month:localDate(o.at,data.settings.timezone).slice(0,7)},shared=!!data.view_context;
  let body=kind==='owner-next'?`<header class="page-heading"><h1>Upcoming dose</h1></header>${renderNext(data,FIXTURE_NOW)}`:kind==='owner-due'?`<header class="page-heading"><h1>Overview</h1></header>${renderDueCard(data,{now:FIXTURE_NOW})}`:renderPlan(data,opts);
  body=shell(body,kind.startsWith('owner-')&&['owner-next','owner-due'].includes(kind)?'home':'plan');
  if(shared)body=followedShell(body,data.view_context,[]);
  let dialog='';
  if(kind==='owner-day')dialog=renderDayView(data,localDate(o.at,data.settings.timezone),{now:FIXTURE_NOW,staticOpen:true});
  if(['coach-add','coach-edit','coach-skip'].includes(kind))dialog=planningDialog(data,noteDialog(data,kind==='coach-skip'?'occurrence':'plan',kind==='coach-skip'?o.id:p.id,{action:kind==='coach-skip'?'skip':'note'}),{staticOpen:true});
  if(kind==='coach-move')dialog=moveDialog(data,o,{staticOpen:true});
  return dialog?`<div class="preview-scene">${body}<div class="static-overlay">${dialog}</div></div>`:body;
}
