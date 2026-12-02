import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { listsFixture, LISTS_NOW as now, LISTS_VARIANTS } from '../scripts/lists-fixtures.mjs';
import { renderJabs, renderSettings } from '../public/lib/render.js';
import { renderWeightEntries, renderEffects, renderOwnEffects, effectPicker, renderAllLogs, renderLogForm } from '../public/lib/logs-ui.js';
import { renderCheckIns } from '../public/lib/check-ins-ui.js';
import { renderPlan, renderMonthEntries, monthEndDate } from '../public/lib/planner-ui.js';
import { renderRecapPickerBody } from '../public/lib/recap-ui.js';
import { occurrences, UPCOMING_DAYS } from '../public/lib/planner.js';
import { DAY } from '../public/lib/engine.js';
import { monthLogEntries } from '../public/lib/logs.js';
import { readOnlyMarkup, viewAction } from '../public/lib/coach-view.js';
import { bindEffectManagement } from '../public/lib/jab-controller.js';
import { focusAddedRows } from '../public/lib/logs-controller.js';
import { renderDueCard, createDueController } from '../public/lib/due-ui.js';
import { historyPanel } from '../public/lib/coach-history.js';
import { dueFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
const opts={now},read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const count=(html,re)=>(html.match(re)||[]).length;
const section=(html,cls)=>html.split(`class="panel ${cls}">`)[1].split('</section>')[0];
const initial=html=>html.split('<div class="list-remainder"')[0];
function disclosure(html,total){
  assert.match(html,/<div class="list-remainder" id="[^"]+" hidden>/);
  assert.ok(html.includes(`data-list-toggle="${total}"`));
  assert.ok(html.includes(`aria-expanded="false">Show all ${total}</button>`));
}
test('list boundaries: zero, exact limit and one beyond preserve rows and expose one end button',()=>{
  for(const [key,limit,render,row] of [
    ['jabs',5,d=>section(renderJabs(d,opts),'jab-history'),/data-compact-entry/g],
    ['weights',3,d=>renderWeightEntries(d,opts),/data-compact-entry/g],
    ['side_effects',3,d=>renderEffects(d,opts),/data-compact-entry/g],
    ['check_ins',3,d=>renderCheckIns(d,{...opts,history:true}).split('<div class="checkin-history">')[1],/data-compact-entry/g],
  ])for(const total of [0,limit,limit+1]){
    const d=listsFixture();d[key]=d[key].slice(0,total);const html=render(d);
    assert.equal(count(initial(html),row),Math.min(total,limit),key);
    assert.equal(count(html,row),total,key);
    if(total>limit)disclosure(html,total);else assert.doesNotMatch(html,/Show all|Show fewer/);
  }
});
test('Upcoming shows five then all of the existing window; Plans shows three at every breakpoint',()=>{
  const d=listsFixture(),html=renderPlan(d,{...opts,month:'2026-11'}),upcoming=section(html,'plan-upcoming');
  const total=occurrences(d,now,now+UPCOMING_DAYS*DAY).filter(o=>o.status==='planned'||o.status==='skipped').length;
  assert.ok(total>8);assert.equal(count(initial(upcoming),/data-compact-entry/g),5);assert.equal(count(upcoming,/data-compact-entry/g),total);disclosure(upcoming,total);
  for(const n of [0,3,4]){
    d.plans=listsFixture().plans.slice(0,n);const plans=section(renderPlan(d,opts),'plan-plans');
    assert.equal(count(plans,/class="occurrence-row plan-row"/g),n);assert.equal(plans.includes('data-plans-all'),n>3);
  }
  const css=read('../public/styles.css');
  assert.match(css,/\.plans-list:not\(:has\(>\[data-plans-all\]\[aria-expanded="true"\]\)\)>\.plan-row:nth-of-type\(n\+4\)\{display:none\}/);
  assert.doesNotMatch(css,/plan-row:nth-of-type\(n\+2\)/);
});
test('month link always keeps newest three, only appears beyond three, and uses existing date routing',()=>{
  const d=listsFixture();d.plans=[];d.jabs=[];d.side_effects=[];d.check_ins=[];d.vials=[];
  for(const n of [0,3,4]){
    d.weights=listsFixture().weights.slice(0,n);const html=renderMonthEntries(d,'2026-11',opts);
    assert.equal(count(html,/data-log-kind=/g),Math.min(n,3));assert.equal(html.includes('All November entries'),n>3);
    if(n>3){assert.match(html,/href="#all-entries\/2026-11-30" data-see-logs="2026-11-30"/);assert.equal(html,renderMonthEntries(d,'2026-11',{...opts,showAll:true}));}
    if(!n)assert.match(html,/Nothing yet in November\. See Upcoming and the calendar for planned doses\./);
  }
  assert.equal(monthEndDate('2024-02'),'2024-02-29');assert.equal(monthEndDate('2026-12'),'2026-12-31');
  const rows=monthLogEntries(d,'2026-11',opts);for(const row of rows.slice(0,3))assert.ok(renderMonthEntries(d,'2026-11',opts).includes(`data-id="${row.id}"`));
  for(const role of ['watch','planning']){
    d.view_context={role};const html=readOnlyMarkup(renderMonthEntries(d,'2026-11',opts),role==='planning');
    assert.match(html,/href="#all-entries" data-see-logs="2026-11-30">All November entries/);assert.doesNotMatch(html,/data-log-edit|data-month-all/);
  }
});
test('all three calendars share headers, today/selected classes; Recap has no marks or key',()=>{
  const d=listsFixture(),pages=[renderAllLogs(d,{...opts,month:'2026-11',date:'2026-11-14'}),renderPlan(d,{...opts,month:'2026-11',selectedDay:'2026-11-14'}),renderRecapPickerBody(d,opts)];
  for(const html of pages){
    assert.match(html,/<div class="month-heading">/);assert.match(html,/aria-label="Previous month"/);assert.match(html,/aria-label="Next month"/);
    assert.match(html,/class="month-title"[^>]+>November 2026/);
    assert.match(html,/class="month-day today selected"[^>]*aria-pressed="true" aria-current="date"/);
  }
  for(const html of pages.slice(0,2))for(const kind of ['jab','weight','effect','checkin'])assert.match(html,new RegExp(`data-log-mark="${kind}"`));
  assert.doesNotMatch(pages[2],/data-log-mark|calendar-log-key|calendar-entry/);
  assert.match(pages[2],/data-recap-pick-day="2026-11-15"[^>]* disabled/);
  assert.doesNotMatch(pages[2].match(/<button[^>]*data-recap-pick-day="2026-11-14"[^>]*>/)[0],/ disabled/);
  const css=read('../public/styles.css');assert.match(css,/\.month-day\[aria-pressed="true"\]\{background:var\(--hover\);outline:2px solid var\(--accent\)/);
  assert.match(css,/\.logs-calendar \.month-day\{min-height:52px/);assert.match(css,/#recap-picker-dialog \.month-day\{min-height:44px/);
});
test('Settings owns custom effects, including archive count; Doses has only the management link',()=>{
  const d=listsFixture(),closed=renderSettings(d,opts),open=renderSettings(d,{...opts,effectsOpen:true});
  assert.match(closed,/<details id="custom-effects"><summary class="disclosure-toggle">Custom effects \(2\)/);
  assert.match(open,/<details id="custom-effects" open>/);assert.match(open,/Side effects you added yourself\. Archiving keeps your history\./);
  assert.match(open,/data-effect-status="own-two">Restore/);assert.match(open,/data-effect-status="own-one">Archive/);assert.match(open,/data-effect-rename="own-one">Rename/);assert.match(open,/data-form="effect-type"/);
  assert.ok(closed.indexOf('id="injection-sites"')<closed.indexOf('id="custom-effects"'));
  const jabs=renderJabs(d,opts),form=renderLogForm('effect',d,{...opts,effectAddOpen:true});
  assert.doesNotMatch(jabs,/own-effects|custom-effects|data-form="effect-type"/);
  for(const html of [jabs,form])assert.equal(count(html,/>Manage custom effects<\/a>/g),1);
  assert.match(form,/<label>Add new effect<input name="new_effect_name"/);assert.match(form,/data-effect-add-toggle aria-expanded="true"/);
  for(const role of ['watch','planning']){
    d.view_context={role};assert.match(renderOwnEffects(d),/id="custom-effects"/);
    for(const html of [readOnlyMarkup(renderJabs(d,opts),role==='planning'),effectPicker(d)])assert.doesNotMatch(html,/Manage custom effects|id="custom-effects"/);
    const shared=renderSettings(d,opts);assert.match(shared,/Injection sites|Standard side-effect names/);
    assert.equal(shared.includes('Add side-effect type'),role==='planning');
  }
});
test('effect picker has six options initially, expands a selected later/archived value, and uses the total',()=>{
  const d=listsFixture(),html=effectPicker(d),active=d.effect_types.filter(t=>t.active).length;
  assert.equal(count(initial(html),/name="effect_id"/g),6);assert.equal(count(html,/name="effect_id"/g),active);disclosure(html,active);
  const archived=effectPicker(d,{effect_id:'own-two'});assert.match(archived,/id="effect-options-more">/);assert.match(archived,/value="own-two" required checked/);
});
test('Manage custom effects follows Manage sites: clean close, dirty confirmation, cancel retains form',()=>{
  for(const dirty of [false,true])for(const approved of [false,true]){
    const listeners={},formListeners={},questions=[];let closed=0,navigated=0;
    const form={addEventListener(type,fn){formListeners[type]=fn;}},dialog={querySelector:()=>form,addEventListener(type,fn){listeners[type]=fn;},close(){closed++;}};
    bindEffectManagement(dialog,{navigate:()=>navigated++,confirmLeave:message=>{questions.push(message);return approved;}});
    if(dirty)formListeners.input();let prevented=false;
    listeners.click({target:{closest:s=>s==='[data-manage-effects]'?{}:null},preventDefault(){prevented=true;}});
    assert.equal(prevented,true);assert.equal(closed,Number(!dirty||approved));assert.equal(navigated,closed);
    assert.deepEqual(questions,dirty?['Leave this unsaved side effect to manage custom effects?']:[]);
  }
});
test('paging focuses the first newly revealed row or last available row, including a final page',()=>{
  const rows=Array.from({length:5},()=>({focus(options){this.focused=options;}}));
  focusAddedRows({querySelectorAll:()=>rows},'.log-entry',3);assert.deepEqual(rows[3].focused,{preventScroll:false});assert.equal(rows[3].tabIndex,-1);
  focusAddedRows({querySelectorAll:()=>rows},'.change-event',5);assert.ok(rows[4].focused);
  assert.doesNotThrow(()=>focusAddedRows({querySelectorAll:()=>[]},'.change-event',0));
});
test('Did you take it toggles both ways with total count and keeps the three-row limit',()=>{
  const d=dueFixture(),clock=Date.parse('2030-03-14T12:00:00Z');
  const control=createDueController({getData:()=>d,changed(){}});
  const html=renderDueCard(d,{now:clock});assert.ok(count(html,/class="due-row"/g)<=3);
  control.expand();assert.equal(control.state.expanded,true);control.expand();assert.equal(control.state.expanded,false);
  // i18n-3-2: the card uses the shared list control's words (list-disclosure.js toggleText), Show all N and Show fewer.
  const source=read('../public/lib/due-ui.js');assert.ok(source.includes('toggleText(expanded,rows.length,i18n)'));
  const group=dueFixture('group');assert.match(renderDueCard(group,{now:FIXTURE_NOW}),/aria-expanded="false">Show all \d+<\/button>/);assert.match(renderDueCard(group,{now:FIXTURE_NOW,expanded:true}),/aria-expanded="true">Show fewer<\/button>/);
});
test('2430 previews retain the 582 originals and add every requested width/theme/state',()=>{
  const names=readdirSync(new URL('../../preview/',import.meta.url));assert.equal(names.length,2430);assert.equal(LISTS_VARIANTS.length,104);
  for(const v of LISTS_VARIANTS){const html=read(`../../preview/${v.name}.html`);assert.match(html,new RegExp(`data-theme="${v.theme}"`));assert.match(html,new RegExp(`--preview-width:${v.width}px`));assert.doesNotMatch(html,/<script\b/);}
});
test('label inventory uses only the two disclosure patterns and paging label, with shared arrow placement',()=>{
  const d=listsFixture();d.change_history={events:[],next_cursor:'older',total:3};d.view_context={role:'watch'};
  const history=historyPanel(d);assert.match(history,/data-history-more="3"[^>]*aria-expanded="false">Show all 3</);
  d.change_history.expanded=true;assert.match(historyPanel(d),/aria-expanded="true">Show fewer</);
  delete d.view_context;
  const pages=renderJabs(d,opts)+renderWeightEntries(d,opts)+renderPlan(d,opts)+renderSettings(d,opts)+effectPicker(d)+history;
  assert.doesNotMatch(pages,/Earlier entries<|Hide earlier|Show all \(|Show earlier changes|<summary>More</);
  assert.match(pages,/Custom effects \(2\)/);assert.match(pages,/Injection sites \(\d+\)/);
  const css=read('../public/styles.css');
  assert.match(css,/summary::after\{content:"";width:9px;height:9px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate\(-45deg\);margin:0 6px 0 0;flex:none\}/);
  assert.match(css,/\.disclosure-toggle::after\{content:"";width:9px;height:9px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate\(-45deg\);margin:0 6px 0 0;flex:none\}/);
});
