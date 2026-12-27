import test from 'node:test';
import { renderAllLogs } from '../public/lib/logs-ui.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as view from '../public/lib/coach-view.js';
import { renderPlan, renderPlanEditor } from '../public/lib/planner-ui.js';
import { shell, renderSettings } from '../public/lib/render.js';
import { attribution, historyPanel, ownerAttribution } from '../public/lib/coach-history.js';
import { coachPlanningFixture } from '../scripts/coach-fixtures.mjs';
import { FIXTURE_NOW } from '../scripts/fixtures.mjs';
const forbidden=/data-(?:plan-delete|med-delete|log-new|day-log|delete-data|sign-out|vial-status)=|data-occ-action="taken"|href="(?:#support|\/api\/export)/;
test('planning controls contain only approved actions; watch controls remain read only and new actions fail closed',()=>{
  const d=coachPlanningFixture(),page=shell(renderPlan(d,{now:FIXTURE_NOW,month:'2030-03'}),'plan');
  const planning=view.followedShell(page,d.view_context,[],false,d);
  for(const control of ['data-action="plan-new"','data-plan-edit','data-plan-end','data-occ-action="move"','data-occ-action="skip"','data-occ-action="reset"'])assert.ok(planning.includes(control),control);
  assert.doesNotMatch(planning,forbidden);assert.match(planning,/Moved by you \(planning coach\)/);
  d.view_context.role='watch';const watch=view.followedShell(page,d.view_context,[],false,d);
  assert.doesNotMatch(watch,/data-action="plan-new"|data-plan-edit|data-plan-end|data-occ-action|data-coach-medication|data-coach-taxonomy/);
  assert.equal(view.readOnlyMarkup('<button data-future-write>Bad</button><button data-occ-action="move">Move</button>',true),'<button data-occ-action="move">Move</button>');
  const unknown=view.neutral('unknown');assert.match(unknown,/Save not confirmed/);assert.match(unknown,/Reload shared data and review Change history/);assert.doesNotMatch(unknown,/Alex|K4P8|data-coach-form|data-occ-action/);
});
test('planning dialogs repeat the subject at save, require typed doses and explain custom level recalculation before saving',()=>{
  const d=coachPlanningFixture();
  for(const html of [view.planDialog(d,{}, {now:FIXTURE_NOW}),view.planDialog(d,{id:d.plans[0].id},{now:FIXTURE_NOW}),view.medicationDialog(d,'custom-preview'),view.taxonomyDialog(d,'sites'),view.taxonomyDialog(d,'effects')]){
    assert.match(html,/Viewing Alex, running group · K4P8/);assert.match(html,/Saving for Alex, running group · K4P8 · Planning coach/);assert.doesNotMatch(html,forbidden);
  }
  const plan=view.planDialog(d,{}, {now:FIXTURE_NOW});assert.doesNotMatch(plan,/name="dose"[^>]*value=/);assert.match(plan,/name="dose"[^>]*required/);
  assert.match(plan,/Enter the schedule and every dose\./);assert.match(plan,/New plans use this person's time zone\./);assert.doesNotMatch(plan,/Enter your own schedule|New plans use the time zone in Settings/);
  const owner=renderPlanEditor(coachPlanningFixture(true),{now:FIXTURE_NOW});assert.match(owner,/Enter your own schedule and every dose\./);assert.match(owner,/New plans use the time zone in Settings\./);
  const medication=view.medicationDialog(d,'custom-preview');assert.ok(medication.indexOf('Level fields recalculate the entire history for that medicine.')<medication.indexOf('>Save medicine<'));
  for(const resource of ['sites','effects']){const html=view.taxonomyDialog(d,resource);assert.deepEqual([...html.matchAll(/name="([^"]+)"/g)].map(m=>m[1]),['name']);assert.match(html,/maxlength="80"/);}
});
test('owner attribution includes private snapshots and deleted-coach history; coach history excludes private attribution',()=>{
  const own=coachPlanningFixture(true),coach=coachPlanningFixture();
  const html=ownerAttribution(renderSettings(own),own)+renderPlan(own,{now:FIXTURE_NOW})+renderAllLogs(own,{now:FIXTURE_NOW});
  assert.match(html,/Edited by Anna, dietitian ·/);assert.doesNotMatch(html,/Anna, dietitian \(anna@example.test\)/);assert.match(html,/Deleted coach D4L8/);
  const history=historyPanel(own);assert.match(history,/<details><summary>Change details<\/summary><p class="fine">Coach email: anna@example.test<\/p>/);
  assert.doesNotMatch(history.replace(/<details>[\s\S]*?<\/details>/g,''),/anna@example.test/);assert.match(history,/<h3>Planned dose · Moved/);assert.match(history,/<h3>Injection site · Added/);
  assert.doesNotMatch(historyPanel(coach),/anna@example|dietitian|actor_id|request_digest/);
  own.change_history.events[0].actor_label='<img src=x>';assert.doesNotMatch(historyPanel(own),/<img/);assert.match(historyPanel(own),/&lt;img/);
  own.change_history.events[0].actor_label='';assert.match(historyPanel(own),/Edited by Coach C7Q2 ·/);assert.doesNotMatch(historyPanel(own).replace(/<details>[\s\S]*?<\/details>/g,''),/anna@example.test/);
});
test('owner rows omit missing and owner stamps; only coaches keep an empty history section',()=>{
  for(const own of [true,false]){
    const d=coachPlanningFixture(own);d.change_attribution=[];d.change_history={events:[],next_cursor:null};
    const html=renderPlan(d,{now:FIXTURE_NOW});assert.doesNotMatch(html,/Created before change history was available|change-attribution/);
    if(own)assert.doesNotMatch(html,/Change history|No changes recorded yet/);else assert.match(historyPanel(d),/No changes recorded yet/);
  }
  const own=coachPlanningFixture(true),event=own.change_attribution[0];event.actor_kind='owner';event.attribution='You';event.actor_email=null;event.actor_label=null;
  assert.equal(attribution(own,event.entity_kind,event.entity_id),'');assert.match(historyPanel(own),/Edited by You/);
  event.actor_kind='deleted_coach';event.attribution='Deleted coach D4L8';assert.match(attribution(own,event.entity_kind,event.entity_id),/Deleted coach D4L8/);
});
function visibleStamps(html){
  const closed=[],stamps=[];
  for(const match of html.matchAll(/<(\/?)details\b([^>]*)>|<p class="fine change-attribution">([^<]*)<\/p>/g)){
    if(match[3]!==undefined){if(!closed.some(Boolean))stamps.push(match[3]);}
    else if(match[1])closed.pop();else closed.push(!/\bopen\b/.test(match[2]));
  }
  return stamps;
}
test('27 planning previews use shared renderers, inert controls, 360/390 phones, laptop and dark main page',()=>{
  for(const name of [...['plan','create','edit','move','occurrences','medication','site','effect','denied','owner-plan','owner-settings','owner-effects'].flatMap(kind=>[360,390].map(w=>`${kind}-${w}`)),'plan-laptop','plan-dark','denied-laptop']){
    const html=readFileSync(new URL(previewName('../../preview/coach-write-'+name+'.html'),import.meta.url),'utf8');
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.doesNotMatch(html,/<script|<form\b|href="[#/]|<link/);
    if(!name.startsWith('owner-')){assert.doesNotMatch(html,forbidden);assert.match(html,/Planning coach/);}
    if(name.startsWith('medication-'))assert.match(html,/Level fields recalculate the entire history/);
    if(name.startsWith('denied-')){assert.match(html,/<header class="page-heading"><h1>Plan<\/h1><button[^>]*>Plan doses<\/button><p class="role-line fine">[^<]+<\/p><\/header><p class="notice coach-action-notice" role="alert">This action is not available while viewing shared data\.<\/p>/);assert.match(html,/\.page-plan>\.coach-action-notice\{grid-column:1\/-1;margin:0 0 20px\}/);}
    if(name.startsWith('owner-settings-')){assert.equal(visibleStamps(html).length,2);assert.ok(visibleStamps(html).every(s=>s.includes('by Anna, dietitian ·')));}
    if(name.startsWith('owner-effects-')){assert.equal(visibleStamps(html).length,1);assert.match(visibleStamps(html)[0],/Added by Anna, dietitian ·/);}
    if(name.endsWith('360'))assert.match(html,/360 px/);if(name.endsWith('390'))assert.match(html,/390 px/);
    if(name.endsWith('laptop'))assert.match(html,/1280 px/);if(name==='plan-dark')assert.match(html,/data-theme="dark"/);
  }
});

test('owner effect attribution survives compact rendering, Rename and Cancel without another write',async()=>{
  const data=coachPlanningFixture(true),event=data.change_attribution.find(e=>e.entity_kind==='effect'),effect=data.effect_types.find(e=>e.id===event.entity_id);
  const {renderOwnEffectRow}=await import('../public/lib/logs-ui.js'),{logClick}=await import('../public/lib/logs-controller.js');
  const stamp=attribution(data,'effect',effect.id),row={dataset:{effectType:effect.id},querySelector:()=>({focus(){}})};
  row.parentElement={querySelectorAll:()=>[row]};
  for(const renaming of [false,true]){
    const html=renderOwnEffectRow(effect,{data,renaming});
    assert.equal(html.split(stamp).length-1,1);assert.ok(html.indexOf(stamp)<html.indexOf('class="row-actions"'));
  }
  for(const key of ['effectRename','effectCancel']){
    await logClick({dataset:{[key]:effect.id},closest:()=>row},{data,api(){assert.fail('Rename/Cancel must not write');}});
    assert.equal(row.outerHTML.split(stamp).length-1,1);assert.equal(row.outerHTML.includes('data-form="effect-rename"'),key==='effectRename');
  }
  assert.doesNotMatch(renderOwnEffectRow(effect),/change-attribution/,'ordinary owner rows have no invented stamp');
});
import { previewName } from '../scripts/recap-fixtures.mjs';
