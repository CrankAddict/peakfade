import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { listsFixture, LISTS_NOW as now, LISTS_VARIANTS } from '../scripts/lists-fixtures.mjs';
import { renderJabs } from '../public/lib/render.js';
import { renderWeightEntries, renderEffects, effectPicker } from '../public/lib/logs-ui.js';
import { renderCheckIns } from '../public/lib/check-ins-ui.js';
import { renderPlan } from '../public/lib/planner-ui.js';
import { readOnlyMarkup, viewAction } from '../public/lib/coach-view.js';
import { toggleList, focusListToggle } from '../public/lib/list-disclosure.js';
import { bindEffectPicker } from '../public/lib/logs-controller.js';
import { dueFixture } from '../scripts/fixtures.mjs';
import { renderDueCard, createDueController } from '../public/lib/due-ui.js';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const section=(html,cls)=>html.split('class="panel '+cls+'">')[1].split('</section>')[0];
const rows=html=>[...html.matchAll(/<article\b[\s\S]*?<\/article>|<label><input type="radio"[^>]*name="effect_id"[\s\S]*?<\/label>/g)].map(m=>m[0]);
// A small DOM boundary double: hidden changes the exposed row inventory;
// the actual shipped handler owns state, labels, focus and scrolling.
function control(html) {
  const marker=/<div class="list-remainder" id="([^"]+)"( hidden)?>/.exec(html);
  assert.ok(marker);
  const match=/<button type="button" class="disclosure-toggle" data-list-toggle="(\d+)" aria-controls="([^"]+)" aria-expanded="(true|false)">([^<]+)<\/button>/.exec(html);
  assert.ok(match);assert.equal(match[2],marker[1]);assert.ok(match.index>marker.index);
  const before=html.slice(0,marker.index),restHTML=html.slice(marker.index+marker[0].length,match.index),after=html.slice(match.index+match[0].length);
  assert.deepEqual(rows(after),[],'toggle ends the list in DOM order');
  const attrs={'aria-controls':match[2],'aria-expanded':match[3]},events=[],rest={hidden:!!marker[2]};
  const button={dataset:{listToggle:match[1]},textContent:match[4],
    hasAttribute:n=>n==='data-list-toggle',getAttribute:n=>attrs[n],setAttribute(n,v){attrs[n]=v;},
    focus(options){events.push(['focus',options,rest.hidden]);},scrollIntoView(options){events.push(['scroll',options,rest.hidden]);}};
  const root={querySelector:s=>s==='#'+marker[1]?rest:null};
  return {root,button,rest,events,all:rows(before+restHTML),visible:()=>rows(before+(rest.hidden?'':restHTML))};
}
const cases=[
  ['Dose entries',5,d=>section(renderJabs(d,{now}),'jab-history')],
  ['Side effects',3,d=>renderEffects(d,{now})],
  ['Check-ins',3,d=>renderCheckIns(d,{now,history:true}).split('<div class="checkin-history">')[1]],
  ['Weight entries',3,d=>renderWeightEntries(d,{now})],
  ['Upcoming',5,d=>section(renderPlan(d,{now}),'plan-upcoming')],
  ['Effect picker',6,d=>effectPicker(d)],
];
for(const [name,cap,render] of cases)test(name+': end button reveals all rows in order and collapses with visible focus',()=>{
  for(const role of name==='Effect picker'?['self']:['self','watch','planning']){
    const raw=render(listsFixture(role)),html=role==='self'?raw:readOnlyMarkup(raw,role==='planning'),h=control(html);
    assert.equal(h.visible().length,cap);assert.ok(h.all.length>cap);
    assert.equal(viewAction(h.button),true);
    toggleList(h.root,h.button);
    assert.equal(h.button.getAttribute('aria-expanded'),'true');assert.equal(h.button.textContent,'Show fewer');
    assert.deepEqual(h.visible(),h.all);
    toggleList(h.root,h.button);
    assert.equal(h.button.getAttribute('aria-expanded'),'false');assert.equal(h.button.textContent,'Show all '+h.all.length);
    assert.deepEqual(h.visible(),h.all.slice(0,cap));
    assert.deepEqual(h.events,[['focus',{preventScroll:true},false],['scroll',{block:'nearest',inline:'nearest'},false],['focus',{preventScroll:true},true],['scroll',{block:'nearest',inline:'nearest'},true]]);
  }
});
test('effect form dispatch toggles without submitting or changing the selected later option',()=>{
  const html=effectPicker(listsFixture(),{effect_id:'own-two'}),h=control(html),listeners={};
  assert.equal(h.rest.hidden,false);assert.match(html,/value="own-two" required checked/);
  const form={querySelector:h.root.querySelector,addEventListener:(name,fn)=>listeners[name]=fn};
  bindEffectPicker(form,{data:listsFixture(),api(){assert.fail('View toggle must not save');}});
  let prevented=0;
  const event={target:{closest:()=>h.button},preventDefault(){prevented++;}};
  listeners.click(event);assert.equal(h.visible().length,6);
  listeners.click(event);assert.deepEqual(h.visible(),h.all);assert.equal(prevented,2);
});
test('Plans keeps its control after all rows in either state, at the three-row CSS boundary',()=>{
  const html=section(renderPlan(listsFixture(),{now}),'plan-plans');
  assert.ok(html.lastIndexOf('class="occurrence-row plan-row"')<html.indexOf('data-plans-all='));
  assert.match(html,/data-plans-all="4" aria-controls="plans-list" aria-expanded="false">Show all 4<\/button><\/div>/);
  assert.match(read('../public/styles.css'),/\.plans-list:not\(:has\(>\[data-plans-all\]\[aria-expanded="true"\]\)\)>\.plan-row:nth-of-type\(n\+4\)\{display:none\}/);
});
test('Did you take it ends all rows with its toggle and restores three rows on collapse',()=>{
  const d=dueFixture('group'),clock=Date.parse('2030-03-14T12:00:00Z'),controller=createDueController({getData:()=>d,changed(){}});
  const count=html=>(html.match(/class="due-row"/g)||[]).length;
  const closed=renderDueCard(d,{now:clock});assert.equal(count(closed),3);
  controller.expand();const open=renderDueCard(d,{now:clock,...controller.state});assert.ok(count(open)>3);
  for(const html of [closed,open])assert.ok(html.lastIndexOf('class="due-row"')<html.indexOf('data-due-more'));
  assert.match(open,/aria-expanded="true">Show fewer<\/button>/);
  controller.expand();assert.equal(count(renderDueCard(d,{now:clock,...controller.state})),3);
  assert.match(read('../public/app.js'),/dueController\.expand\(\);logsController\.focusListToggle\(root\.querySelector\('\[data-due-more\]'\)\)/);
  const events=[];focusListToggle({focus:o=>events.push(o),scrollIntoView:o=>events.push(o)});
  assert.deepEqual(events,[{preventScroll:true},{block:'nearest',inline:'nearest'}]);
});
test('all 16 coach list previews carry the synthetic picker code, never undefined',()=>{
  const variants=LISTS_VARIANTS.filter(v=>v.kind.startsWith('coach-'));assert.equal(variants.length,16);
  for(const v of variants){const html=read('../../preview/'+v.name+'.html');assert.match(html,/aria-label="Coach mode · Preview person · L1S7"/);assert.doesNotMatch(html,/Preview person · undefined/);}
});
test('open review pages end each affected list with Show fewer and expose the remaining rows',()=>{
  for(const v of LISTS_VARIANTS.filter(v=>['jabs-open','plan-open'].includes(v.kind))){
    const html=read('../../preview/'+v.name+'.html');
    assert.doesNotMatch(html,/<div class="list-remainder" id="[^"]+" hidden>/);
    assert.doesNotMatch(html,/data-list-toggle="\d+"[^>]*aria-expanded="false"/);
    const panels=v.kind==='plan-open'?['plan-upcoming']:['jabs-effects','jab-history'];
    for(const panel of panels){
      const part=section(html,panel);
      assert.ok(part.lastIndexOf('data-compact-entry')<part.indexOf('data-list-toggle='));
      assert.match(part,/aria-expanded="true">Show fewer<\/button>/);
    }
  }
});
