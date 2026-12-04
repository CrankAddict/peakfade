import test from 'node:test';
import { renderWellness,loadWellness } from '../public/lib/wellness.js';
import { hasAppMeasurements } from '../public/lib/metric-ui.js';
import { i18nOf } from '../public/lib/i18n/labels.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import * as logsUI from '../public/lib/logs-ui.js';
import * as render from '../public/lib/render.js';
import * as planner from '../public/lib/planner.js';
import * as coachView from '../public/lib/coach-view.js';
import * as coachUI from '../public/lib/coach-ui.js';
import * as coachHistory from '../public/lib/coach-history.js';
import { weightGraphFixture, WEIGHT_GRAPH_NOW as now } from '../scripts/weight-graph-fixtures.mjs';

const plain=html=>html.replace(/<[^>]+>/g,'');
const points=(data,width=350,height=202)=>[...logsUI.renderWeightChart(data,{now,width,height}).matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="3"/g)].slice(0,data.weights.length).map(m=>({x:+m[1],y:+m[2]}));
test('Weight snaps to the nearest logged point, clamps at either end and preserves all same-day entries',()=>{
  const data=weightGraphFixture();data.weights=data.weights.slice(2);
  for(const width of [320,350,600]){
    const p=points(data,width);
    p.forEach((v,i)=>assert.equal(logsUI.hitTestWeight(data,v.x,width),data.weights[i].id));
    const middle=(p[0].x+p[1].x)/2;
    assert.equal(logsUI.hitTestWeight(data,middle-.01,width),'weight-morning');
    assert.equal(logsUI.hitTestWeight(data,middle+.01,width),'weight-selected');
    assert.equal(logsUI.hitTestWeight(data,-100,width),'weight-morning');
    assert.equal(logsUI.hitTestWeight(data,1000,width),'weight-latest');
  }
});
test('date-only points snap without inventing a time, and coincident entries remain individually reachable',()=>{
  const data=weightGraphFixture(),p=points(data);
  assert.equal(logsUI.hitTestWeight(data,p[1].x,350),'weight-day');
  assert.equal(plain(logsUI.renderWeightReadout(data,'weight-day')),'72.5\u00a0kg · Thu 12 Nov 2026');
  data.weights=[{...data.weights[3],id:'a',kg:71},{...data.weights[3],id:'b',kg:73},{...data.weights[3],id:'c',kg:73}];
  const coincident=points(data);
  assert.equal(logsUI.hitTestWeight(data,coincident[0].x,350,{y:coincident[0].y}),'a');
  assert.equal(logsUI.hitTestWeight(data,coincident[1].x,350,{y:coincident[1].y}),'b');
  assert.equal(logsUI.stepWeight(data,'a','ArrowRight'),'b');
  assert.equal(logsUI.stepWeight(data,'b','ArrowRight'),'c');
});
test('readout uses Settings units/time format and the saved entry zone, including legacy zone and DST',()=>{
  const data=weightGraphFixture();data.settings.timezone='Pacific/Auckland';
  assert.equal(plain(logsUI.renderWeightReadout(data,'weight-selected')),'72.1\u00a0kg · Fri 13 Nov 2026, 14:26 CET');
  assert.equal(plain(logsUI.renderWeightReadout(data)),'72.2\u00a0kg · Fri 13 Nov 2026, 15:15 GMT-5');
  data.settings.weight_unit='lb';data.settings.time_format='12';
  assert.equal(plain(logsUI.renderWeightReadout(data,'weight-selected')),'158.953\u00a0lb · Fri 13 Nov 2026, 2:26 pm CET');
  delete data.weights[3].timezone;data.weights[3].entry_timezone='Europe/Copenhagen';
  assert.match(plain(logsUI.renderWeightReadout(data,'weight-selected')),/, 2:26 pm CET$/);
  data.weights[3].occurred_at='2026-07-13T13:26:00Z';
  assert.match(plain(logsUI.renderWeightReadout(data,'weight-selected')),/, 3:26 pm CEST$/);
});
test('keyboard starts at the default latest entry, steps through every identity and stops at both ends',()=>{
  const data=weightGraphFixture(),ids=data.weights.map(w=>w.id);
  assert.equal(logsUI.stepWeight(data,null,'ArrowRight'),ids.at(-1));
  assert.equal(logsUI.stepWeight(data,null,'ArrowLeft'),ids.at(-2));
  let selected=ids[0];for(const id of ids.slice(1)){selected=logsUI.stepWeight(data,selected,'ArrowRight');assert.equal(selected,id);}
  assert.equal(logsUI.stepWeight(data,selected,'ArrowRight'),selected);
  for(const id of ids.slice(0,-1).reverse()){selected=logsUI.stepWeight(data,selected,'ArrowLeft');assert.equal(selected,id);}
  assert.equal(logsUI.stepWeight(data,selected,'ArrowLeft'),selected);
  assert.equal(logsUI.stepWeight(data,selected,'Tab'),selected);
});
test('default has no crosshair, stale IDs clear, and empty/one-entry states work',()=>{
  const data=weightGraphFixture();
  assert.doesNotMatch(logsUI.renderWeightChart(data,{now}),/data-weight-crosshair/);
  assert.doesNotMatch(logsUI.renderWeightChart(data,{now,crosshair:'deleted'}),/data-weight-crosshair/);
  assert.equal(logsUI.renderWeightReadout(data,'deleted'),logsUI.renderWeightReadout(data));
  assert.match(logsUI.renderWeight(data,{now}),/id="weight-readout"[^>]+aria-live="polite"[^>]+aria-atomic="true"/);
  data.weights=data.weights.slice(0,1);
  assert.equal(logsUI.hitTestWeight(data,0,350),'weight-first');
  assert.equal(logsUI.stepWeight(data,null,'ArrowLeft'),'weight-first');
  assert.match(logsUI.renderWeightChart(data,{now,crosshair:'weight-first'}),/data-weight-crosshair="weight-first"/);
  assert.doesNotMatch(logsUI.renderWeightChart(data,{now}),/NaN|Infinity/);
  data.weights=[];
  assert.equal(logsUI.hitTestWeight(data,120,350),null);
  assert.equal(logsUI.stepWeight(data,null,'ArrowRight'),null);
  assert.equal(logsUI.renderWeightReadout(data),'No weights logged.');
  assert.doesNotMatch(logsUI.renderWeight(data,{now}),/data-weight-crosshair|id="weight-readout"|id="weight-chart"[^>]+tabindex/);
});

function chartHost(data,width=350,height=202){
  const listeners=new Map(),captures=new Set();
  const host={innerHTML:logsUI.renderWeightChart(data,{now,width,height}),clientWidth:width,clientHeight:height,listeners,captures,
    rect:{left:10,top:20,width,height},
    addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},
    removeEventListener(name,fn){listeners.get(name)?.delete(fn);},
    setPointerCapture(id){captures.add(id);},hasPointerCapture(id){return captures.has(id);},releasePointerCapture(id){captures.delete(id);},
    querySelector(){const m=/viewBox="0 0 (\d+) (\d+)"/.exec(this.innerHTML);return m?{viewBox:{baseVal:{width:+m[1],height:+m[2]}},getBoundingClientRect:()=>this.rect}:null;},
    emit(name,event={}){for(const fn of listeners.get(name)??[])fn({pointerId:1,pointerType:'mouse',...event});},
  };return host;
}
test('real binding hovers, captures touch drag, leaves uncaptured touch alone and releases on cancel',()=>{
  const data=weightGraphFixture(),host=chartHost(data),p=points(data);let selected=null,calls=0,allowed=true;
  const stop=logsUI.bindWeightChart(host,{data,getSelection:()=>selected,canInspect:()=>allowed,onInspect:id=>{selected=id;calls++;host.innerHTML=logsUI.renderWeightChart(data,{now,crosshair:id});}});
  const at=i=>({clientX:p[i].x+10,clientY:p[i].y+20});
  host.emit('pointermove',{...at(1),pointerType:'touch'});assert.equal(selected,null);
  host.emit('pointermove',at(3));assert.equal(selected,'weight-selected');
  host.emit('pointerdown',{...at(0),pointerType:'touch'});assert.equal(selected,'weight-first');assert.ok(host.captures.has(1));
  host.emit('pointermove',{...at(4),pointerType:'touch'});assert.equal(selected,'weight-latest');
  host.emit('pointercancel');assert.equal(host.captures.size,0);
  host.emit('pointermove',{...at(1),pointerType:'touch'});assert.equal(selected,'weight-latest');
  let prevented=0;host.emit('keydown',{key:'ArrowLeft',preventDefault(){prevented++;}});assert.equal(selected,'weight-selected');assert.equal(prevented,1);
  host.emit('keydown',{key:'ArrowUp',preventDefault(){prevented++;}});assert.equal(prevented,1);
  allowed=false;const before=calls;host.emit('pointermove',at(0));host.emit('keydown',{key:'ArrowLeft'});assert.equal(calls,before);
  const queued=[...host.listeners.get('pointermove')][0];stop();queued(at(0));assert.equal(calls,before);
  assert.ok([...host.listeners.values()].every(set=>set.size===0));
});
test('pointer coordinates follow the actual SVG scale and letterboxing, including max-width graphs',()=>{
  const data=weightGraphFixture(),host=chartHost(data,600,430),p=points(data,600,430);let selected=null;
  const stop=logsUI.bindWeightChart(host,{data,getSelection:()=>selected,onInspect:id=>{selected=id;}});
  host.rect={left:40,top:80,width:300,height:430};
  host.emit('pointermove',{clientX:40+p[3].x/2,clientY:80+107.5+p[3].y/2});assert.equal(selected,'weight-selected');
  host.rect={left:40,top:80,width:700,height:430};
  host.emit('pointermove',{clientX:40+50+p[1].x,clientY:80+p[1].y});assert.equal(selected,'weight-day');stop();
});
test('binding cleanup and repeated SVG paints leave exactly one listener set',()=>{
  const data=weightGraphFixture(),host=chartHost(data);let selected=null,calls=0;
  for(let cycle=0;cycle<30;cycle++){
    const stop=logsUI.bindWeightChart(host,{data,getSelection:()=>selected,onInspect:id=>{selected=id;calls++;}});
    for(let paint=0;paint<10;paint++)host.innerHTML=logsUI.renderWeightChart(data,{now,width:600,crosshair:selected});
    assert.ok([...host.listeners.values()].every(set=>set.size===1));
    host.emit('keydown',{key:'ArrowLeft',preventDefault(){}});assert.equal(calls,cycle+1);stop();
    assert.ok([...host.listeners.values()].every(set=>set.size===0));
  }
});

// Execute the actual app draw/paint/resize functions with a bounded DOM model.
// This exercises wiring and lifecycle, not browser layout or pointer dispatch.
function appHarness(role){
  const data=weightGraphFixture(role),nodes={},observers=[],timers=new Map();let serial=0;
  const root={_html:'',querySelectorAll:()=>[],querySelector:s=>s==='h1'?{textContent:'Weight'}:null,
    get innerHTML(){return this._html;},set innerHTML(html){this._html=html;delete nodes['#weight-chart'];delete nodes['#weight-readout'];
      if(html.includes('id="weight-chart"'))nodes['#weight-chart']=chartHost(data);
      if(html.includes('id="weight-readout"'))nodes['#weight-readout']={innerHTML:logsUI.renderWeightReadout(data)};
    }};
  const context=createContext({renderWellness,loadWellness,hasAppMeasurements,i18nOf,...render,logsUI,planner,coachView,coachHistory,data,root,tab:null,now,range:null,label:'1m',crosshair:null,
    weightCrosshair:null,clearWeightChart:()=>{},chartObserver:null,clearScrollRows:()=>{},clearOverviewMenu:()=>{},resizeTimer:null,
    dataGeneration:1,deletionComplete:false,session:{status:'ready'},viewer:{followed:role!=='self',interactive:true,busy:false},
    setupUI:{needsSetup:()=>false},location:{hash:'#weight'},history:{replaceState(){}},
    month:null,planHash:null,following:[],incomingInvitations:[],editor:null,focusLogs:false,recapPeriod:'week',recapAnchor:'',
    invitationPage:'#weight',actorCoaching:coachUI.newCoachState(),coachUI,dialogRoot:{querySelector:()=>null},
    paintDue(){},dueWatch:{schedule(){}},ownPicker(){},viewState(){},sessionState(){},paintGraph(){},
    document:{querySelector:s=>nodes[s]??null,activeElement:null},window:{matchMedia:()=>({matches:false})},
    ResizeObserver:class{constructor(fn){this.fn=fn;observers.push(this);}observe(host){this.host=host;}disconnect(){this.disconnected=true;}},
    setTimeout(fn){timers.set(++serial,fn);return serial;},clearTimeout(id){timers.delete(id);},
  });
  const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  runInContext(source.slice(source.indexOf('function paintWeightChart()'),source.indexOf('async function load(')),context);
  const run=code=>runInContext(code,context);run('draw()');
  return {run,root,nodes,observers,timers,context};
}
for(const role of ['self','watch','planning'])test(`actual app Weight wiring, read-only ${role} interaction and redraw cleanup`,()=>{
  const h=appHarness(role),host=h.nodes['#weight-chart'];
  assert.match(h.root.innerHTML,/id="weight-chart" class="chart" tabindex="0" role="group"/);
  if(role!=='self')assert.doesNotMatch(h.root.innerHTML,/data-log-new|data-log-edit|data-log-delete|data-entry-zone/);
  host.emit('keydown',{key:'ArrowLeft',preventDefault(){}});assert.equal(h.run('weightCrosshair'),'weight-selected');
  assert.match(h.nodes['#weight-readout'].innerHTML,/72.1\u00a0kg/);assert.match(host.innerHTML,/data-weight-crosshair="weight-selected"/);
  host.clientWidth=600;h.observers[0].fn();assert.match(host.innerHTML,/viewBox="0 0 600 202"/);
  assert.match(host.innerHTML,/data-weight-crosshair="weight-selected"/);
  for(let i=0;i<8;i++)h.run('scheduleGraphResize()');assert.equal(h.timers.size,1);
  for(const fn of h.timers.values())fn();assert.ok([...host.listeners.values()].every(s=>s.size===1));
  // Theme uses the same CSS variables and paints without adding handlers.
  h.context.data.settings.theme='dark';h.run('paintWeightChart()');
  assert.match(host.innerHTML,/stroke="var\(--crosshair\)"/);assert.equal(h.run('weightCrosshair'),'weight-selected');
  h.context.viewer.interactive=false;host.emit('keydown',{key:'ArrowLeft',preventDefault(){throw new Error('Covered view handled input');}});
  assert.equal(h.run('weightCrosshair'),'weight-selected');h.context.viewer.interactive=true;
  h.context.dataGeneration++;host.emit('keydown',{key:'ArrowLeft',preventDefault(){throw new Error('Stale view handled input');}});
  assert.equal(h.run('weightCrosshair'),'weight-selected');
  h.run('draw()');assert.equal(h.run('weightCrosshair'),null);assert.ok(h.observers[0].disconnected);
  assert.ok([...host.listeners.values()].every(s=>s.size===0));
  assert.doesNotMatch(h.nodes['#weight-chart'].innerHTML,/data-weight-crosshair/);
  const second=h.nodes['#weight-chart'];h.context.location.hash='#invitations';
  // A different, permitted page exercises cleanup before its early return.
  h.context.viewer.followed=false;h.context.coachUI={...coachUI,renderIncoming:()=>'<h1>Invitations</h1>'};h.context.bindCoachView=()=>{};
  h.run('draw()');assert.ok([...second.listeners.values()].every(s=>s.size===0));assert.equal(h.nodes['#weight-chart'],undefined);
});
test('readout reserves fixed space and keeps the original desktop summary and Entries proportions',()=>{
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  assert.match(css,/\.weight-readout\{min-height:1.5em;line-height:1.5;[^}]*overflow:hidden;/);
  assert.match(css,/\.weight-readout-parts\{display:flex;flex-wrap:wrap;margin-left:-1.5em\}/);
  assert.match(css,/\.weight-readout-parts>span:first-child\{margin-left:1.5em\}\n\.weight-readout-sep\{display:inline-block;width:1.5em;text-align:center\}/);
  assert.doesNotMatch(css,/\.weight-readout>span\{display:block\}/);
  assert.match(css,/\.chart\{[^}]*touch-action:pan-y/);
  assert.match(css,/\.page-weight:has\(\.weight-chart\) \.weight-summary\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1.2fr\);gap:32px/);
  assert.match(css,/\.page-weight:has\(\.weight-chart\) \.weight-entries\{width:75%;margin-inline:auto\}/);
});
