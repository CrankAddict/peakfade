import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { renderCoachNote,renderDoseNotes,noteDialog } from '../public/lib/coach-notes.js';
import { renderPlan,renderNext } from '../public/lib/planner-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderDueCard } from '../public/lib/due-ui.js';
import { renderUsage } from '../public/lib/render.js';
import { planningDialog,readOnlyMarkup } from '../public/lib/coach-view.js';
import { occurrences,localDate } from '../public/lib/planner.js';
import { notePreviewData } from '../scripts/coach-notes-fixtures.mjs';
import { FIXTURE_NOW } from '../scripts/fixtures.mjs';

const paragraphs=html=>[...html.matchAll(/<p class="notes fine">([\s\S]*?)<\/p>/g)].map(m=>m[1]);
function pair(html,p,o,role){
  const notes=paragraphs(html),plan=notes.find(n=>n.startsWith('Plan note from ')),dose=notes.find(n=>n.startsWith('Note on this dose from '));
  assert.ok(plan);assert.ok(dose);
  for(const [text,kind,id,label] of [[plan,'plan',p.id,'plan note'],[dose,'occurrence',o.id,'note on this dose']]){
    const buttons=[...text.matchAll(/<button\b([^>]*)>([^<]+)<\/button>/g)];
    assert.deepEqual(buttons.map(m=>m[2]),role==='planning'?['Edit','Remove']:role==='owner'?['Remove']:[]);
    for(const b of buttons){assert.ok(b[1].includes(`data-note-kind="${kind}"`));assert.ok(b[1].includes(`data-note-id="${id}"`));assert.ok(b[1].includes(`aria-label="${b[2]} ${label}"`));}
  }
}
for(const role of ['owner','planning','watch'])test('plan and dose text each own their exact controls: '+role,()=>{
  const {data,p,o}=notePreviewData(role==='owner'?'owner-plan':role==='watch'?'watch':'coach-plan');
  const html=renderDoseNotes(data,o);pair(html,p,o,role);
  assert.doesNotMatch(html,/Remove coach note|Edit coach note|<p class="notes fine">Note from /);
  const watch=readOnlyMarkup(html,false);assert.equal(paragraphs(watch).length,2);assert.doesNotMatch(watch,/data-note-action/);
  assert.match(noteDialog(data,'plan',p.id),/<h2>Edit coach note<\/h2>/);
  data.coach_notes=[];
  assert.match(noteDialog(data,'plan',p.id),/<h2>Add coach note<\/h2>/);
  if(role==='planning'){
    assert.match(renderCoachNote(data,'plan',p.id),/>Add plan note<\/button>/);
    assert.match(renderDoseNotes(data,o),/>Add note on this dose<\/button>/);
  }else assert.doesNotMatch(renderDoseNotes(data,o),/data-note-action/);
});
test('Upcoming shows each plan note once across visible and Show all rows, retaining every dose note',()=>{
  const {data,p}=notePreviewData('owner-plan');
  Object.assign(p,{rule:'interval',interval_days:1,start_date:localDate(FIXTURE_NOW,p.timezone),end_date:null,local_time:'17:00',max_count:8,valid_from_at:null,valid_until_at:null,replaces_id:null,dates:[],weekdays:[]});
  const q={...p,id:'second-note-plan',local_time:'18:00'};data.plans=[p,q];data.occurrence_overrides=[];
  const rows=occurrences(data,FIXTURE_NOW,FIXTURE_NOW+60*86400000).filter(o=>o.status==='planned');assert.ok(rows.length>5);
  data.coach_notes=[...data.plans.map(plan=>({plan_id:plan.id,original_date:'',text:'PLAN_'+plan.id,attribution:'Anna',occurred_at:FIXTURE_NOW})),
    ...rows.map(o=>({plan_id:o.plan_id,original_date:o.original_date,text:'DOSE_'+o.id,attribution:'Anna',occurred_at:FIXTURE_NOW}))];
  const whole=renderPlan(data,{now:FIXTURE_NOW}),html=whole.slice(whole.indexOf('<section class="panel plan-upcoming">'),whole.indexOf('<section class="panel plan-history">'));
  const rendered=[...html.matchAll(/<article class="occurrence-row" data-compact-entry>([\s\S]*?)<\/article>/g)].map(m=>m[1]);
  assert.equal(rendered.length,rows.length);assert.match(html,/id="upcoming-more"/);
  for(const plan of data.plans){
    assert.equal(html.split('PLAN_'+plan.id).length-1,1);
    const first=rows.findIndex(o=>o.plan_id===plan.id);assert.ok(rendered[first].includes('PLAN_'+plan.id));
    for(let i=first+1;i<rows.length;i++)if(rows[i].plan_id===plan.id)assert.ok(!rendered[i].includes('PLAN_'+plan.id));
  }
  for(const row of rows)assert.equal(html.split('DOSE_'+row.id).length-1,1);
  assert.ok(renderNext(data,FIXTURE_NOW).includes('PLAN_'+p.id),'deduplication does not persist into another render');
});
test('day view, Overview next dose and due card retain both note identities and their owner controls',()=>{
  const {data,p,o}=notePreviewData('owner-plan');
  pair(renderDayView(data,localDate(o.at,data.settings.timezone),{now:FIXTURE_NOW}),p,o,'owner');
  pair(renderNext(data,FIXTURE_NOW),p,o,'owner');
  const substance=data.substances.find(s=>s.id===(p.substance_id??p.custom_id));assert.ok(substance);substance.halfLife=null;
  pair(renderUsage(data,FIXTURE_NOW),p,o,'owner');
  const due=notePreviewData('owner-due');pair(renderDueCard(due.data,{now:FIXTURE_NOW}),due.p,due.o,'owner');
});
test('long and literal text still wraps as text; read-only log contexts suppress every control',()=>{
  const {data,p,o}=notePreviewData('long');
  assert.ok(renderCoachNote(data,'plan',p.id).includes('A'.repeat(200)));
  data.coach_notes[0].text='<b>Literal</b> https://example.test';
  const html=renderDoseNotes(data,o,{controls:false});assert.match(html,/&lt;b&gt;Literal&lt;\/b&gt;/);assert.doesNotMatch(html,/<b>|<a\b|data-note-action/);
});
test('production edit note uses the modal top-layer path; static preview alone supplies open',()=>{
  const {data,p}=notePreviewData('coach-edit'),content=noteDialog(data,'plan',p.id),html=planningDialog(data,content);
  assert.match(html,/^<dialog id="coach-edit-dialog">/);assert.doesNotMatch(html,/static-dialog/);
  assert.match(planningDialog(data,content,{staticOpen:true}),/^<dialog id="coach-edit-dialog" open class="static-dialog">/);
  const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  assert.ok(source.includes('showPlanningDialog(coachView.planningDialog(data,coachNotes.noteDialog(data,kind,id)))'));
  const implementation=source.slice(source.indexOf('function showPlanningDialog('),source.indexOf('async function pageClick('));
  let opened=0;const dialog={showModal(){opened++;},addEventListener(){}};
  const host={innerHTML:'',querySelector(selector){assert.equal(selector,'dialog');return dialog;}};
  const context={canPlan:()=>true,dialogRoot:host,dataGeneration:1};
  runInNewContext(implementation+';showPlanningDialog('+JSON.stringify(html)+');',context);
  assert.equal(opened,1);assert.equal(host.innerHTML,html);
  context.canPlan=()=>false;runInNewContext('showPlanningDialog("not permitted");',context);assert.equal(opened,1);assert.equal(host.innerHTML,html);
});
