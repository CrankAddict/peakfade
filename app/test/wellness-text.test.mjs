import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext,runInContext } from 'node:vm';
import { renderWellness,loadWellness } from '../public/lib/wellness.js';
import { i18nOf } from '../public/lib/i18n/labels.js';
import { wellnessFixture,WELLNESS_NOW,WELLNESS_PAGE_KINDS } from '../scripts/wellness-fixtures.mjs';
import { calendarLogsFixture,FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { hasAppMeasurements } from '../public/lib/metric-ui.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { listRemainder } from '../public/lib/list-disclosure.js';
import { SHELL_VERSION } from '../public/lib/shell-cache.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as render from '../public/lib/render.js';
import * as planner from '../public/lib/planner.js';
import * as coachView from '../public/lib/coach-view.js';
import * as coachUI from '../public/lib/coach-ui.js';
import * as coachHistory from '../public/lib/coach-history.js';

// Wellness text 1 (47c, 47b): Wellness History lists keep the shared "Show all N" label,
// and an empty Wellness page says "No weights logged." once, in History.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const opts={now:WELLNESS_NOW},EMPTY='No weights logged.';
const count=(html,text)=>html.split(text).length-1;
const withWeights=(data,n)=>{const first=data.weights[0];data.weights=Array.from({length:n},(_,i)=>({...first,id:'w-'+i,kg:84-i/2,occurred_at:new Date(Date.parse('2026-11-18T07:00:00Z')-i*86400000).toISOString()}));return data;};
const asCoach=(data,role)=>({...data,view_context:{...wellnessFixture(role).view_context}});
const page=data=>{const html=renderWellness(data,opts);return data.view_context?coachView.followedShell(render.shell(html,'wellness'),data.view_context,[]):html;};
const views=data=>[['owner',data],['watch',asCoach(data,'watch')],['planning',asCoach(data,'planning')]];
const historyOf=html=>html.slice(html.indexOf('id="wellness-history"'));
const weightBlockOf=html=>{
  const start=html.indexOf('<section class="page-weight wellness-weight" id="wellness-weight"');
  const next=html.indexOf('<section class="panel recap-panel wellness-signals"',start);
  return html.slice(start,next>=0?next:html.indexOf('<section class="wellness-history"',start));
};
const sectionOf=(html,id)=>{const start=html.indexOf(`<section class="wellness-measurement" id="${id}"`);assert.ok(start>=0,id);return html.slice(start,html.indexOf('</section>',start)+10);};
const toggles=html=>[...html.matchAll(/<button type="button" class="disclosure-toggle" data-list-toggle="(\d+)" aria-controls="([^"]+)" aria-expanded="(true|false)">([^<]*)<\/button>/g)].map(([,total,id,expanded,label])=>({total,id,expanded,label}));

// The app's click route for these buttons is the shared toggleList; drive it on a bounded DOM model.
function openAndClose(html,{total,id,label}){
  const rest={hidden:html.includes(`<div class="list-remainder" id="${id}" hidden>`)},attrs={'aria-controls':id,'aria-expanded':'false'};
  const button={dataset:{listToggle:total},textContent:label,getAttribute:k=>attrs[k],setAttribute:(k,v)=>{attrs[k]=v;},focus(){},scrollIntoView(){}};
  const root={querySelector:s=>s==='#'+id?rest:null},seen=[[button.textContent,attrs['aria-expanded'],rest.hidden]];
  for(let i=0;i<2;i++){logsController.toggleList(root,button);seen.push([button.textContent,attrs['aria-expanded'],rest.hidden]);}
  return seen;
}

test('Wellness text 1: shell version and the shared disclosure are unchanged apart from the version bump',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');
  assert.equal(listRemainder('sample-more',7,'<p>rest</p>'),'<div class="list-remainder" id="sample-more" hidden><p>rest</p></div><button type="button" class="disclosure-toggle" data-list-toggle="7" aria-controls="sample-more" aria-expanded="false">Show all 7</button>');
  assert.match(read('../public/app.js'),/if\(button\.hasAttribute\('data-list-toggle'\)\)\{event\.preventDefault\(\);logsController\.toggleList\(root,button,i18nOf\(data\)\);return;\}/,'every list button uses the shared toggle');
  // The Wellness-only relabel is gone, with no option left behind for it.
  for(const file of ['../public/lib/wellness.js','../public/lib/logs-ui.js']){const source=read(file);assert.doesNotMatch(source,/showMore|'Show more'/,file);}
  // i18n-3-1: that button's words are the catalog's logbook.all.more.
  assert.equal(count(read('../public/lib/logs-ui.js'),"th('logbook.all.more')"),1,'only the All entries batch button keeps Show more');
  assert.match(logsUI.renderAllLogs(calendarLogsFixture(),{now:FIXTURE_NOW,limit:2}),/data-logs-more aria-controls="logs-list" aria-expanded="false">Show more<\/button>/);
});
test('Wellness text 1: every Wellness History list shows Show all N when drawn and again after open and close, for owner and both coaches',()=>{
  const expected={'check-ins-more':'4','wellness-weight-more':'5','wellness-resting_hr-more':'5','wellness-hrv-more':'5','wellness-sleep_hours-more':'5'};
  for(const [view,data] of views(withWeights(wellnessFixture(),5))){
    const html=page(data),history=historyOf(html),buttons=toggles(history);
    assert.deepEqual(Object.fromEntries(buttons.map(b=>[b.id,b.total])),expected,view);
    assert.equal(toggles(html).length,buttons.length,'no other disclosure on the page');
    for(const b of buttons){
      assert.equal(b.label,'Show all '+b.total,`${view} ${b.id} when drawn`);assert.equal(b.expanded,'false');
      assert.deepEqual(openAndClose(history,b),[['Show all '+b.total,'false',true],['Show fewer','true',false],['Show all '+b.total,'false',true]],`${view} ${b.id} open and close`);
    }
    assert.doesNotMatch(html,/Show more/,view);
  }
  // The real coach fixtures (their own data) also use only the shared label.
  for(const role of ['watch','planning']){
    const html=page(wellnessFixture(role)),buttons=toggles(html);
    assert.ok(buttons.length>=4,role);for(const b of buttons)assert.equal(b.label,'Show all '+b.total,`${role} ${b.id}`);
    assert.doesNotMatch(html,/Show more/,role);
  }
  // Negative control: the old first-draw relabel is caught.
  const owner=historyOf(page(withWeights(wellnessFixture(),5)));
  const relabelled=owner.replace('aria-expanded="false">Show all 5</button>','aria-expanded="false">Show more</button>');
  assert.notEqual(relabelled,owner);assert.ok(toggles(relabelled).some(b=>b.label!=='Show all '+b.total));
});
test('Wellness text 1: the Wellness Weight list matches the Weight page Entries list, disclosure included',()=>{
  const data=withWeights(wellnessFixture(),5),list=sectionOf(renderWellness(data,opts),'wellness-weight-entries');
  const entries=logsUI.weightEntryList(withEffectiveWeights(data),{now:WELLNESS_NOW,id:'wellness-weight-more',subject:true});
  assert.ok(list.includes(entries));
  // Same disclosure markup as the Weight page Entries list, apart from its id.
  const disclosure=html=>html.slice(html.indexOf('<button type="button" class="disclosure-toggle"'));
  assert.equal(disclosure(entries),disclosure(logsUI.renderWeightEntries(withEffectiveWeights(data),opts)).replace('weight-entries-more','wellness-weight-more').replace('</section>',''));
  assert.match(disclosure(entries),/>Show all 5<\/button><\/div><\/div>$/);
});
test('Wellness text 1: the All entries batch button still says Show more',()=>{
  const data=calendarLogsFixture();
  data.weights=Array.from({length:101},(_,i)=>({...data.weights[0],id:'w'+i,occurred_at:new Date(FIXTURE_NOW-i*60000).toISOString()}));
  const html=logsUI.renderAllLogs(data,{now:FIXTURE_NOW});
  assert.match(html,/<button[^>]*data-logs-more[^>]*>Show more<\/button>/);
  assert.doesNotMatch(html.match(/<button[^>]*data-logs-more[^>]*>[^<]*<\/button>/)[0],/data-list-toggle|Show all/);
});
test('Wellness text 1: an empty Wellness page says No weights logged once, in History, for owner and both coaches',()=>{
  const empty=wellnessFixture('empty');
  for(const [view,data] of views(empty)){
    const html=page(data),block=weightBlockOf(html),list=sectionOf(html,'wellness-weight-entries');
    assert.equal(count(html,EMPTY),1,view);assert.equal(count(list,EMPTY),1,view+' History');
    assert.doesNotMatch(block,/No weights|id="weight-chart"|class="weight-history"|weight-latest|weight-readout/,view);
    // The Weight block keeps its heading, Change facts and layout wrappers.
    assert.match(block,/^<section class="page-weight wellness-weight" id="wellness-weight" aria-label="Weight"><header class="page-heading"><h2>Weight<\/h2><\/header><section class="panel"><div class="weight-summary"><div class="weight-results"><h2>Change<\/h2><dl class="weight-facts">/,view);
    for(const fact of ['Since start','Over the last 4 weeks','Percent since start','Average per week'])assert.match(block,new RegExp(`<dt>${fact}</dt><dd class="no-value">Not enough entries</dd>`),`${view} ${fact}`);
    assert.match(block,/<\/div><\/div><\/section><\/section>$/,view+' the summary and panel close as before');
  }
  // Negative control: the previous Weight block copy is caught.
  const before=page(empty).replace('<h2>Change</h2>','<h2>Change</h2><div id="weight-chart"><p>No weights logged.</p></div>');
  assert.equal(count(before,EMPTY),2);
});
test('Wellness text 1: only the graph area leaves the empty Weight block; goal, BMI and a page with weights are unchanged',()=>{
  const panelOf=html=>{const start=html.indexOf('<section class="panel">'),end=html.indexOf('<section class="panel weight-entries">');return html.slice(start,end<0?undefined:end);};
  const graphArea='<div class="weight-history"><div id="weight-chart"><p>No weights logged.</p></div></div>';
  const goal=data=>{data.settings={...data.settings,height_cm:180,goal_weight_kg:78};return data;};
  for(const data of [wellnessFixture('empty'),goal(wellnessFixture('empty')),asCoach(goal(wellnessFixture('empty')),'watch')]){
    const weightPage=logsUI.renderWeight(data,opts),section=logsUI.renderWeight(data,{...opts,section:true});
    assert.ok(panelOf(weightPage).includes(graphArea),'the Weight page keeps its empty graph text');
    assert.equal(panelOf(section),panelOf(weightPage).replace(graphArea,''),'same facts, goal and wrappers without the graph area');
    if(data.settings.goal_weight_kg){assert.match(section,/<dt>Goal<\/dt><dd>/);assert.match(section,/<dt>Current BMI<\/dt><dd class="no-value">Not enough entries<\/dd>/);}
  }
  for(const data of [wellnessFixture(),withWeights(wellnessFixture(),5),goal(withWeights(wellnessFixture(),1)),asCoach(wellnessFixture(),'planning')]){
    const section=logsUI.renderWeight(data,{...opts,section:true});
    assert.equal(panelOf(section),panelOf(logsUI.renderWeight(data,opts)),'with weights the Wellness Weight block equals the Weight page panel');
    assert.match(section,/<div class="weight-history"><p class="weight-latest" aria-label="Latest weight">[^<]+<\/p>(?:<p class="fine">[^<]*<\/p>)?<div id="weight-chart" class="chart" tabindex="0" role="group"[^>]*><svg class="weight-chart"/);
    assert.match(section,/id="weight-readout"/);
    const html=renderWellness(data,opts);assert.equal(count(html,EMPTY),0);assert.ok(weightBlockOf(html).includes(section));
  }
});
test('Wellness text 1: other no-weight texts stay as they were',()=>{
  const data=wellnessFixture('empty');
  assert.match(logsUI.renderWeight(data,opts),/<div id="weight-chart"><p>No weights logged\.<\/p><\/div><\/div><\/div><\/section><section class="panel weight-entries"><h2>Entries<\/h2><div class="entry-list-container"><div class="entry-list"><p>No weights logged\.<\/p><\/div><\/div><\/section>$/,'Weight page and inspect view');
  assert.equal(logsUI.renderWeightChart(data,opts),'<p>No weights logged.</p>');assert.equal(logsUI.renderWeightReadout(data),EMPTY);
  assert.equal(logsUI.renderHomeWeight(data,opts),'<div class="home-weight"><button class="text-action" data-quick-weight="true">Log weight</button></div>','Overview');
});

// The actual app draw and paint functions with a bounded DOM model (wiring only, not browser layout).
function wellnessApp(data){
  const nodes={},observers=[],timers=new Map();let serial=0;
  const host=()=>({innerHTML:'',clientWidth:350,clientHeight:202,listeners:[],addEventListener(name){this.listeners.push(name);},removeEventListener(){}});
  const root={_html:'',querySelectorAll:()=>[],querySelector:s=>s==='h1'?{textContent:'Wellness'}:null,
    get innerHTML(){return this._html;},set innerHTML(html){this._html=html;delete nodes['#weight-chart'];delete nodes['#weight-readout'];
      if(html.includes('id="weight-chart"'))nodes['#weight-chart']=host();
      if(html.includes('id="weight-readout"'))nodes['#weight-readout']={innerHTML:''};
    }};
  const context=createContext({renderWellness,loadWellness,hasAppMeasurements,i18nOf,...render,logsUI,planner,coachView,coachHistory,data,root,tab:null,now:WELLNESS_NOW,range:null,label:'1m',crosshair:null,
    weightCrosshair:null,clearWeightChart:()=>{},chartObserver:null,clearScrollRows:()=>{},clearOverviewMenu:()=>{},resizeTimer:null,
    dataGeneration:1,deletionComplete:false,session:{status:'ready'},viewer:{followed:!!data.view_context,interactive:true,busy:false},
    setupUI:{needsSetup:()=>false},location:{hash:'#wellness'},history:{replaceState(){}},
    month:null,planHash:null,following:[],incomingInvitations:[],editor:null,focusLogs:false,recapPeriod:'week',recapAnchor:'',
    invitationPage:'#wellness',actorCoaching:coachUI.newCoachState(),coachUI,dialogRoot:{querySelector:()=>null},
    paintDue(){},dueWatch:{schedule(){}},ownPicker(){},viewState(){},sessionState(){},paintGraph(){},
    document:{querySelector:s=>nodes[s]??null,activeElement:null},window:{matchMedia:()=>({matches:false})},
    ResizeObserver:class{constructor(fn){this.fn=fn;observers.push(this);}observe(target){this.target=target;}disconnect(){}},
    setTimeout(fn){timers.set(++serial,fn);return serial;},clearTimeout(id){timers.delete(id);},
  });
  const source=read('../public/app.js');
  runInContext(source.slice(source.indexOf('function paintWeightChart()'),source.indexOf('async function load(')),context);
  const run=code=>runInContext(code,context);run('draw()');
  return {run,root,nodes,observers,timers,host};
}
test('Wellness text 1: the app does not repaint a Weight block empty text, for owner and both coaches',()=>{
  for(const [view,data] of views(wellnessFixture('empty'))){
    const h=wellnessApp(data);
    assert.match(h.root.innerHTML,/<h1>Wellness<\/h1>/,view);assert.equal(count(h.root.innerHTML,EMPTY),1,view);
    assert.equal(h.nodes['#weight-chart'],undefined,view+': no graph host to paint into');assert.equal(h.observers.length,0,view);
    h.run('paintWeightChart()');h.run('scheduleGraphResize()');for(const fn of h.timers.values())fn();
    assert.equal(count(h.root.innerHTML,EMPTY),1,view+' after paint and resize');
    // Negative control: a graph host here would be painted with the duplicate text.
    const probe=h.host();h.nodes['#weight-chart']=probe;h.run('paintWeightChart()');assert.equal(probe.innerHTML,'<p>No weights logged.</p>');
  }
  for(const [view,data] of views(wellnessFixture())){
    const h=wellnessApp(data);
    assert.ok(h.nodes['#weight-chart'],view+': a page with weights keeps its graph');assert.match(h.nodes['#weight-chart'].innerHTML,/<svg class="weight-chart"/,view);
    assert.equal(h.observers.length,1,view);assert.equal(count(h.root.innerHTML,EMPTY),0,view);
  }
});
test('Wellness text 1 previews: list buttons say Show all N and an empty page says No weights logged once',()=>{
  for(const kind of WELLNESS_PAGE_KINDS)for(const width of [390,768,1440])for(const theme of ['light','dark']){
    const name=`wellness-${kind}-${width}-${theme}`,html=read(`../../preview/${name}.html`),body=html.slice(html.indexOf('<body>'));
    assert.doesNotMatch(body,/Show more/,name);for(const b of toggles(body))assert.equal(b.label,'Show all '+b.total,`${name} ${b.id}`);
    if(kind==='empty'){
      assert.equal(count(body,EMPTY),1,name);assert.ok(body.indexOf(EMPTY)>body.indexOf('id="wellness-weight-entries"'),name);
      assert.doesNotMatch(weightBlockOf(body),/id="weight-chart"|class="weight-history"/,name);
    }else{
      assert.ok(toggles(body).length>=4,name);assert.equal(count(body,EMPTY),0,name);assert.match(weightBlockOf(body),/<svg class="weight-chart"/,name);
    }
  }
});
