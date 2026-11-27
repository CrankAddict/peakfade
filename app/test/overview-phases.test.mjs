import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { renderHome } from '../public/lib/render.js';
import { renderPhases, renderAllPhases, graphData, ALL_PHASES_OPEN_QUERY } from '../public/lib/planner-ui.js';
import { phaseAt } from '../public/lib/phases.js';
import { plannerFixture, withLogs, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { bootApp } from './load-harness.mjs';

// Daniel 57652: All phases starts unfolded on desktop-width screens and folded on phones.
const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
const OPEN=/<details class="all-phases" open>/g,FOLDED=/<details class="all-phases">/g;
const count=(html,re)=>[...html.matchAll(re)].length;

test('the desktop breakpoint is the app\'s own: min-width 1000 px, where Overview gets its laptop columns',()=>{
  assert.equal(ALL_PHASES_OPEN_QUERY,'(min-width:1000px)');
  assert.ok(css.includes('@media(min-width:1000px)'),'the stylesheet uses the same breakpoint');
  assert.match(css,/@media\(min-width:1000px\)\{[^@]*\.home-summary\{[^}]*grid-template-columns/,'Overview columns start there');
});

test('renderers: All phases stays folded unless asked; asked, every medication\'s list starts open',()=>{
  for(const two of [false,true]){
    const data=withLogs(plannerFixture(two)),meds=two?2:1;
    assert.equal(count(renderHome(data,{now:FIXTURE_NOW}),FOLDED),meds);assert.equal(count(renderHome(data,{now:FIXTURE_NOW}),OPEN),0);
    assert.equal(renderHome(data,{now:FIXTURE_NOW}),renderHome(data,{now:FIXTURE_NOW,phasesOpen:false}),'phones: byte-identical to before');
    const open=renderHome(data,{now:FIXTURE_NOW,phasesOpen:true});
    assert.equal(count(open,OPEN),meds);assert.equal(count(open,FOLDED),0);
    assert.equal(open.replaceAll('<details class="all-phases" open>','<details class="all-phases">'),renderHome(data,{now:FIXTURE_NOW}),'only the open attribute differs');
    assert.equal(renderPhases(data,FIXTURE_NOW),renderPhases(data,FIXTURE_NOW,{phasesOpen:false}));
  }
  const data=plannerFixture(),g=graphData(data,FIXTURE_NOW,FIXTURE_NOW+30*86400000),state=phaseAt(g.jabs,g.planned,g.substances[0],FIXTURE_NOW,data.settings);
  assert.ok(renderAllPhases(state,data.settings,FIXTURE_NOW).startsWith('<details class="all-phases"><summary class="disclosure-toggle">All phases ('));
  assert.ok(renderAllPhases(state,data.settings,FIXTURE_NOW,{open:true}).startsWith('<details class="all-phases" open><summary class="disclosure-toggle">All phases ('));
});

// The app itself: the load harness answers the API; window.matchMedia stands for the screen width.
async function overview(desktop){
  const h=await bootApp(new URL('../public/app.js',import.meta.url),{hash:'#home'});
  h.run(`window.matchMedia=query=>({matches:${desktop}&&query===${JSON.stringify(ALL_PHASES_OPEN_QUERY)}})`);
  await h.finish();h.run('draw()');assert.ok(h.shown());
  return h;
}
const summaryClick=open=>({target:{closest:selector=>selector==='details.all-phases > summary'?{parentElement:{open}}:null}});

test('the app: phones start folded, desktop-width screens start unfolded, and a fold or unfold survives redraws',async()=>{
  const phone=await overview(false);
  assert.ok(count(phone.root.innerHTML,FOLDED)>=1);assert.equal(count(phone.root.innerHTML,OPEN),0);
  // Unfolding on a phone holds across redraws.
  phone.root.dispatch('click',summaryClick(false));phone.run('draw()');
  assert.equal(count(phone.root.innerHTML,FOLDED),0);assert.ok(count(phone.root.innerHTML,OPEN)>=1);
  const desktop=await overview(true);
  assert.ok(count(desktop.root.innerHTML,OPEN)>=1);assert.equal(count(desktop.root.innerHTML,FOLDED),0);
  // The person can still fold it on desktop, and a redraw keeps it folded.
  desktop.root.dispatch('click',summaryClick(true));desktop.run('draw()');
  assert.ok(count(desktop.root.innerHTML,FOLDED)>=1);assert.equal(count(desktop.root.innerHTML,OPEN),0);
  // Other clicks do not change the choice.
  desktop.root.dispatch('click',{target:{closest:()=>null}});desktop.run('draw()');assert.equal(count(desktop.root.innerHTML,OPEN),0);
  // Without matchMedia (older browsers, the static previews): folded, as before.
  const plain=await overview(false);plain.run('window.matchMedia=undefined');plain.run('draw()');assert.equal(count(plain.root.innerHTML,OPEN),0);
});

test('preview: overview-phases.html shows Overview folded at 360 px and unfolded at 1440 px',()=>{
  const path=new URL('../../preview/overview-phases.html',import.meta.url);assert.ok(existsSync(path));
  const html=readFileSync(path,'utf8'),frames=html.split('<div class="preview-frame"').slice(1);
  assert.deepEqual(frames.map(f=>/--preview-width:(\d+)px/.exec(f)[1]),['360','1440']);
  assert.ok(count(frames[0],FOLDED)>=1);assert.equal(count(frames[0],OPEN),0);
  assert.ok(count(frames[1],OPEN)>=1);assert.equal(count(frames[1],FOLDED),0);
  assert.equal([...html.matchAll(/<h1(?:\s[^>]*)?>/g)].length,1);assert.doesNotMatch(html,/<script|<form|href="[#/]/);
  const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);
});
