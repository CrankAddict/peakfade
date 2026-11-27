import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { renderHome } from '../public/lib/render.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import { phaseAt } from '../public/lib/phases.js';
import { plannerFixture, withLogs, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { bootApp } from './load-harness.mjs';

const { renderPhases, renderAllPhases, graphData, phasesOpenByRule } = plannerUI;
// 405c (reverses Daniel 57652): one rule at every width. 432a: All phases sits directly under Now
// and is open when its card shows neither Watch nor Tip, folded when it shows either; per card.
const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const OPEN=/<details class="all-phases"[^>]* open>/g,FOLDED=/<details class="all-phases"(?: data-phases="[^"]*")?>/g;
const count=(html,re)=>[...html.matchAll(re)].length;
const cards=html=>html.split('<article class="phase-row">').slice(1).map(c=>c.split('</article>')[0]);
const ruleHolds=html=>cards(html).length>0&&cards(html).every(c=>/<details class="all-phases"[^>]* open>/.test(c)===!/<dt>(?:Watch|Tip)<\/dt>/.test(c));

test('405c: no width query decides All phases any more; Overview keeps its 1000 px laptop columns',()=>{
  assert.equal(plannerUI.ALL_PHASES_OPEN_QUERY,undefined);
  assert.doesNotMatch(app,/ALL_PHASES_OPEN_QUERY|matchMedia\?\.\(plannerUI/);
  assert.match(css,/@media\(min-width:1000px\)\{[^@]*\.home-summary\{[^}]*grid-template-columns/,'Overview columns start there');
});

test('renderers: All phases follows the 432a rule per card unless the session chose otherwise',()=>{
  assert.equal(phasesOpenByRule({watch_text:'',tips:[]}),true);
  assert.equal(phasesOpenByRule({watch_text:'A line',tips:[]}),false);assert.equal(phasesOpenByRule({watch_text:'',tips:[{text:'A tip'}]}),false);
  for(const two of [false,true]){
    const data=withLogs(plannerFixture(two)),meds=two?2:1;
    const home=renderHome(data,{now:FIXTURE_NOW});
    assert.equal(cards(home).length,meds);assert.ok(ruleHolds(home));
    // Direct violation: forcing every card open breaks the rule here, since these cards show Watch and Tip.
    assert.equal(ruleHolds(renderHome(data,{now:FIXTURE_NOW,phasesOpen:true})),false);
    const open=renderHome(data,{now:FIXTURE_NOW,phasesOpen:true}),folded=renderHome(data,{now:FIXTURE_NOW,phasesOpen:false});
    assert.equal(count(open,OPEN),meds);assert.equal(count(folded,FOLDED),meds);assert.equal(count(folded,OPEN),0);
    assert.equal(folded.replace(/(<details class="all-phases"[^>]*)>/g,'$1 open>'),open,'only the open attribute differs');
    assert.equal(renderPhases(data,FIXTURE_NOW),renderPhases(data,FIXTURE_NOW,{phasesOpen:{}}),'no choice: the rule');
  }
  // A session choice is per card: the other card keeps the rule.
  const two=withLogs(plannerFixture(true)),ids=[...renderHome(two,{now:FIXTURE_NOW}).matchAll(/data-phases="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,2);
  const mixed=renderHome(two,{now:FIXTURE_NOW,phasesOpen:{[ids[0]]:true}});
  assert.match(mixed,new RegExp(`data-phases="${ids[0]}" open>`));assert.equal(new RegExp(`data-phases="${ids[1]}" open>`).test(mixed),!/<dt>(?:Watch|Tip)<\/dt>/.test(cards(mixed)[1]),'the second card keeps the rule');
  const data=plannerFixture(),g=graphData(data,FIXTURE_NOW,FIXTURE_NOW+30*86400000),state=phaseAt(g.jabs,g.planned,g.substances[0],FIXTURE_NOW,data.settings);
  assert.ok(renderAllPhases(state,data.settings,FIXTURE_NOW).startsWith('<details class="all-phases"><summary class="disclosure-toggle">All phases ('));
  assert.ok(renderAllPhases(state,data.settings,FIXTURE_NOW,{open:true}).startsWith('<details class="all-phases" open><summary class="disclosure-toggle">All phases ('));
});

// The app itself: the load harness answers the API; window.matchMedia stands for the screen width.
async function overview(desktop){
  const h=await bootApp(new URL('../public/app.js',import.meta.url),{hash:'#home'});
  h.run(`window.matchMedia=query=>({matches:${desktop}&&query==='(min-width:1000px)'})`);
  await h.finish();h.run('draw()');assert.ok(h.shown());
  return h;
}
const summaryClick=(open,id)=>({target:{closest:selector=>selector==='details.all-phases > summary'?{parentElement:{open,dataset:{phases:id}}}:null}});

test('the app: phones and desktop-width screens start by the rule, and a fold or unfold survives redraws until a reload',async()=>{
  for(const desktop of [false,true]){
    const h=await overview(desktop),start=h.root.innerHTML;
    assert.ok(ruleHolds(start));
    const id=/data-phases="([^"]+)"/.exec(start)[1],isOpen=()=>new RegExp(`data-phases="${id}" open>`).test(h.root.innerHTML),was=isOpen();
    // The person toggles it, and a redraw keeps the choice; toggling back holds too.
    h.root.dispatch('click',summaryClick(was,id));h.run('draw()');assert.equal(isOpen(),!was);
    // Other clicks, and a summary without a card id, do not change the choice.
    h.root.dispatch('click',{target:{closest:()=>null}});h.run('draw()');assert.equal(isOpen(),!was);
    h.root.dispatch('click',summaryClick(!was));h.run('draw()');assert.equal(isOpen(),!was);
    h.root.dispatch('click',summaryClick(!was,id));h.run('draw()');assert.equal(isOpen(),was);
    // A reload starts from the rule again: the choice lives only in this page load.
    h.root.dispatch('click',summaryClick(was,id));const again=await overview(desktop);assert.equal(again.root.innerHTML.includes(`data-phases="${id}" open>`),was);
  }
  assert.doesNotMatch(app,/allPhasesChoice[^\n]*(?:localStorage|sessionStorage)|(?:localStorage|sessionStorage)[^\n]*allPhases/);
  // Without matchMedia (older browsers): the same rule.
  const plain=await overview(false);plain.run('window.matchMedia=undefined');plain.run('draw()');assert.ok(ruleHolds(plain.root.innerHTML));
});

test('preview: overview-phases.html shows the 432a rule at 360 px and at 1440 px (the card shows Watch and Tip: folded)',()=>{
  const path=new URL('../../preview/overview-phases.html',import.meta.url);assert.ok(existsSync(path));
  const html=readFileSync(path,'utf8'),frames=html.split('<div class="preview-frame"').slice(1);
  assert.deepEqual(frames.map(f=>/--preview-width:(\d+)px/.exec(f)[1]),['360','1440']);
  for(const frame of frames){assert.ok(ruleHolds(frame));assert.match(frame,/<dt>Watch<\/dt>/);assert.equal(count(frame,OPEN),0);assert.ok(count(frame,FOLDED)>=1);}
  assert.equal([...html.matchAll(/<h1(?:\s[^>]*)?>/g)].length,1);assert.doesNotMatch(html,/<script|<form|href="[#/]/);
  const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
});
