import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { renderHome } from '../public/lib/render.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import { phaseAt } from '../public/lib/phases.js';
import { plannerFixture, withLogs, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { bootApp } from './load-harness.mjs';
import { DEFAULT_TIPS, PRODUCT_WATCH, WATCH, WATCH_SETTLING } from '../public/lib/phases.js';
import { escapeHTML } from '../public/lib/chart.js';
import { combinationAccount, glemwayPlanAccount, PLAN_NOW } from './combination-fixture.mjs';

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

// dose-plans-1 (Glemway/CagriSema step 6, Daniel P3 and P17 a), with the switch on (test/combination-fixture.mjs): a Glemway
// history whose doses are logged from the plan (linked), one moved and one skipped. One phase row per line, named by line.
// 405c is kept: Watch and Tip are personal (the day pattern, a tip for nausea logged today, saved texts); the product's
// default Watch text is in Facts and sources, where the semaglutide row's link opens it. Nothing on the cagrilintide row.
const times=(html,text)=>html.split(text).length-1;
test('dose-plans-1: a Glemway history has two phase rows; Watch and Tip once, on the semaglutide row; nothing on the cagrilintide row',async t=>{
  const {data}=await glemwayPlanAccount(t),html=renderPhases(data,PLAN_NOW),[sema,cagri]=cards(html);
  assert.equal(cards(html).length,2);
  assert.match(sema,/^<h2>Semaglutide \(CagriSema\) · Peak<\/h2>/);assert.match(cagri,/^<h2>Cagrilintide \(CagriSema\) · Peak<\/h2>/);
  assert.equal(count(html,/<dt>Watch<\/dt>/g),1);assert.equal(count(html,/<dt>Tip<\/dt>/g),1);
  assert.ok(sema.includes('<dt>Watch</dt><dd class="watch-lines"><p>After your recent doses you logged nausea on day 1, 3 of 3 times.</p></dd>'));
  assert.equal(times(html,`<p>${escapeHTML(DEFAULT_TIPS[0].text)}</p>`),1);assert.ok(sema.includes(`<p>${escapeHTML(DEFAULT_TIPS[0].text)}</p>`));
  assert.doesNotMatch(cagri,/<dt>(?:Watch|Tip)<\/dt>|your-logs|tip-reason|Feeling sick/);
  // Each row has one Facts and sources link: the product's Watch text for semaglutide, Phases for cagrilintide.
  assert.deepEqual(cards(html).map(c=>[...c.matchAll(/class="fine source-link" href="([^"]+)"/g)].map(m=>m[1])),[['#sources/side-effects-glemway'],['#sources/phases']]);
  for(const text of [PRODUCT_WATCH.glemway,WATCH.semaglutide,WATCH_SETTLING])assert.equal(times(html,escapeHTML(text)),0,text);
  assert.ok(ruleHolds(html));
  // The next dose is the moved one (Wed 9 Dec 18:00); the skipped one (15 Dec) is no next dose.
  for(const card of cards(html))assert.ok(card.includes('<li><span class="phase-name">Next planned dose</span><time datetime="2026-12-09T17:00:00.000Z">'));
  // Direct violation for the check: the product text copied onto the cagrilintide row is found.
  assert.throws(()=>assert.doesNotMatch(cagri.replace('</h2>',`</h2><dl class="phase-texts phase-watch"><dt>Watch</dt><dd>${PRODUCT_WATCH.glemway}</dd></dl>`),/<dt>(?:Watch|Tip)<\/dt>/));
});
test('dose-plans-1: someone who switches sees one Watch text, the latest dose\'s product\'s, on one semaglutide row; Settings likewise',async t=>{
  const settingsOf=data=>Object.fromEntries(plannerUI.renderTextSettings(data).split('<details><summary>').slice(1).map(d=>[d.split('<')[0],d.split('</details>')[0]]));
  const glemway=escapeHTML(PRODUCT_WATCH.glemway),semaglutide=escapeHTML(WATCH.semaglutide);
  // Wegovy, then Glemway: one semaglutide line from both products, its link to the product's text.
  const toGlemway=(await glemwayPlanAccount(t,{wegovy:true})).data,[sema,cagri]=cards(renderPhases(toGlemway,PLAN_NOW));
  assert.equal(cards(renderPhases(toGlemway,PLAN_NOW)).length,2);
  assert.match(sema,/^<h2>Semaglutide \(CagriSema\) · /);assert.equal(times(sema,'class="fine source-link" href="#sources/side-effects-glemway"'),1);assert.equal(times(sema,'side-effects-semaglutide'),0);
  assert.doesNotMatch(cagri,/<dt>(?:Watch|Tip)<\/dt>/);assert.match(cagri,/href="#sources\/phases"/);
  // Glemway, then Wegovy: back to semaglutide's text; cagrilintide decays alone, still with nothing.
  const toWegovy=(await combinationAccount(t,{now:PLAN_NOW,doses:[['glemway','2026-11-17T08:00:00.000Z',1.7],['glemway','2026-11-24T08:00:00.000Z',1.7],['wegovy','2026-12-01T08:00:00.000Z',2.4]],plans:[]})).data;
  const back=cards(renderPhases(toWegovy,PLAN_NOW));
  assert.equal(back.length,2);assert.match(back[0],/^<h2>Semaglutide \(CagriSema\) · /);assert.equal(times(back[0],'href="#sources/side-effects-semaglutide"'),1);assert.equal(times(back[0],'side-effects-glemway'),0);
  assert.match(back[1],/^<h2>Cagrilintide \(CagriSema\) · /);assert.doesNotMatch(back[1],/<dt>(?:Watch|Tip)<\/dt>/);assert.match(back[1],/href="#sources\/phases"/);
  // Settings > Medicines: each phase's default Watch is one text, by the same rule; none on Cagrilintide.
  const onGlemway=settingsOf(toGlemway),onWegovy=settingsOf(toWegovy);
  assert.deepEqual([times(onGlemway.Semaglutide,glemway),times(onGlemway.Semaglutide,semaglutide),times(onGlemway.Semaglutide,escapeHTML(WATCH_SETTLING))],[4,0,4]);
  assert.deepEqual([times(onWegovy.Semaglutide,glemway),times(onWegovy.Semaglutide,semaglutide)],[0,4]);
  for(const shown of [onGlemway,onWegovy]){assert.equal(times(shown.Cagrilintide,glemway)+times(shown.Cagrilintide,escapeHTML(DEFAULT_TIPS[0].text)),0);assert.equal(times(shown.Cagrilintide,'placeholder=""'),8);}
});
test('dose-plans-1: saved Watch and Tip texts keep working on each row, as the person\'s own words',async t=>{
  const a=await glemwayPlanAccount(t);
  for(const [id,watch,tip] of [['semaglutide','My watch','My tip'],['cagrilintide','Their own watch','']]){
    const saved=await a.call(`phase-texts/${id}`,'PUT',{phase:'Peak',now_text:'',watch_text:watch,tip_text:tip});assert.equal(saved.status,200,JSON.stringify(saved.data));
  }
  const html=renderPhases((await a.call('bootstrap')).data,PLAN_NOW),[sema,cagri]=cards(html);
  assert.ok(sema.includes('<dt>Watch</dt><dd class="watch-lines"><p>My watch</p><small>Your text</small></dd>'));assert.ok(sema.includes('<p>My tip</p><small>Your text</small>'));
  assert.ok(cagri.includes('<dt>Watch</dt><dd class="watch-lines"><p>Their own watch</p><small>Your text</small></dd>'));assert.doesNotMatch(cagri,/<dt>Tip<\/dt>/);
  assert.equal(times(html,escapeHTML(PRODUCT_WATCH.glemway)),0);
});
