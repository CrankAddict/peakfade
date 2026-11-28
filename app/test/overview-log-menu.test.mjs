import test from 'node:test';
import { installCoachHarness } from './coach-client-harness.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as chart from '../public/lib/chart.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as planner from '../public/lib/planner.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as sessionUI from '../public/lib/session.js';
import * as setupUI from '../public/lib/setup.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as sourcesUI from '../public/lib/sources.js';
import {DAY} from '../public/lib/engine.js';
import {withLogs,plannerFixture,oralFixture,FIXTURE_NOW} from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
const opts={now:FIXTURE_NOW};
const sample=()=>withLogs(plannerFixture());
function usageOnly(){const data=oralFixture();data.jabs=data.jabs.filter(j=>j.custom_id);data.plans=data.plans.filter(p=>p.custom_id);return data;}

test('L1/L3/L5/L6 Overview keeps Log dose (Add dose until 440a) first, an outline Log menu and the existing weight and feeling actions',()=>{
  for(const data of [sample(),oralFixture(),usageOnly()]){
    const html=render.renderHome(data,opts),header=html.split('</header>')[0];
    assert.match(header,/<button class="primary" data-action="log">Log dose<\/button><div class="overview-log">/);
    assert.match(header,/<button type="button" id="overview-log-toggle" aria-haspopup="menu" aria-expanded="false" aria-controls="overview-log-menu">Log ▾<\/button>/);
    assert.match(header,/<div id="overview-log-menu" role="menu" aria-labelledby="overview-log-toggle" hidden>/);
    assert.deepEqual([...header.matchAll(/role="menuitem" tabindex="-1" data-log-new="([^"]+)">([^<]+)</g)].map(m=>m.slice(1)),[['weight','Weight'],['effect','Side effect'],['vial','Supply']]);
    // 440a: the primary action is exactly "Log dose"; any other primary "Log ..." still fails.
    assert.doesNotMatch(header,/Plan|Add pill|class="primary"[^>]*>Log(?! dose<)/);
    assert.equal((html.match(/data-quick-weight=/g)||[]).length,1);
    for(const label of ['How do you feel right now?','Good','OK','Poor'])assert.ok(html.includes(label));
  }
});

// Small event/focus doubles exercise the real handlers, without a browser or sockets.
function element(){return {innerHTML:'',dataset:{},listeners:{},attributes:{},hidden:false,disabled:false,
  addEventListener(k,fn){(this.listeners[k]??=[]).push(fn);},removeEventListener(k,fn){this.listeners[k]=(this.listeners[k]??[]).filter(f=>f!==fn);},
  async fire(k,event){for(const fn of [...this.listeners[k]??[]])await fn(event);},setAttribute(k,v){this.attributes[k]=v;},
  hasAttribute(){return false;},querySelector(){return null;},querySelectorAll(){return [];},contains(){return false;},focus(){this.focused=true;},scrollIntoView(){this.scrolled=true;}};}
function menuHarness(){
  const document=element(),host=element(),toggle=element(),menu=element(),items=['weight','effect','vial'].map(kind=>({...element(),dataset:{logNew:kind}}));
  menu.hidden=true;toggle.attributes['aria-expanded']='false';
  toggle.closest=s=>s==='button'?toggle:null;
  for(const item of items)item.closest=s=>['button','[role="menuitem"]'].includes(s)?item:null;
  for(const node of [toggle,...items])node.focus=()=>{document.activeElement=node;};
  host.contains=node=>[host,toggle,menu,...items].includes(node);
  host.querySelector=s=>s==='#overview-log-toggle'?toggle:menu;menu.querySelectorAll=()=>items;
  const root={querySelector:()=>host,ownerDocument:document};
  let allowed=true;const cleanup=logsController.bindOverviewLogMenu(root,{canOpen:()=>allowed});
  const key=async(key,target=document.activeElement??toggle)=>{const event={key,target,preventDefault(){this.prevented=true;}};await host.fire('keydown',event);return event;};
  return {document,host,toggle,menu,items,key,cleanup,allow:value=>allowed=value,click:target=>host.fire('click',{target})};
}
test('L4 menu opens from click or arrows, wraps, supports Home/End and returns focus on Escape',async()=>{
  const h=menuHarness();await h.click(h.toggle);assert.equal(h.menu.hidden,false);assert.equal(h.toggle.attributes['aria-expanded'],'true');assert.equal(h.document.activeElement,h.items[0]);
  await h.key('ArrowUp');assert.equal(h.document.activeElement,h.items[2]);
  await h.key('ArrowDown');assert.equal(h.document.activeElement,h.items[0]);
  await h.key('ArrowDown');assert.equal(h.document.activeElement,h.items[1]);
  await h.key('End');assert.equal(h.document.activeElement,h.items[2]);
  await h.key('Home');assert.equal(h.document.activeElement,h.items[0]);
  assert.equal((await h.key('Escape')).prevented,true);assert.equal(h.menu.hidden,true);assert.equal(h.document.activeElement,h.toggle);assert.equal(h.toggle.attributes['aria-expanded'],'false');
  await h.key('ArrowUp');assert.equal(h.document.activeElement,h.items[2]);await h.key('Escape');
  await h.key('ArrowDown');assert.equal(h.document.activeElement,h.items[0]);await h.click(h.toggle);assert.equal(h.menu.hidden,true);
  h.cleanup();
});
test('L4 outside clicks, Tab and focus leaving close the menu; redraw removes listeners and locked views cannot open it',async()=>{
  const h=menuHarness();await h.click(h.toggle);await h.document.fire('click',{target:h.items[0]});assert.equal(h.menu.hidden,false);
  const outside=element();h.document.activeElement=outside;await h.document.fire('click',{target:outside});assert.equal(h.menu.hidden,true);assert.equal(h.document.activeElement,outside);
  await h.click(h.toggle);const tab=await h.key('Tab');assert.equal(tab.prevented,undefined);assert.equal(h.menu.hidden,true);assert.equal(h.document.activeElement,h.toggle);
  await h.click(h.toggle);h.document.activeElement=outside;await h.document.fire('focusin',{target:outside});assert.equal(h.menu.hidden,true);assert.equal(h.document.activeElement,outside);
  h.allow(false);await h.key('ArrowDown',h.toggle);await h.click(h.toggle);assert.equal(h.menu.hidden,true);
  h.allow(true);h.toggle.disabled=true;await h.key('ArrowUp',h.toggle);assert.equal(h.menu.hidden,true);
  h.cleanup();for(const node of [h.host,h.document])for(const handlers of Object.values(node.listeners))assert.equal(handlers.length,0);
});
test('L1/L4 selecting a menu item closes and focuses its trigger before existing dialog dispatch',async()=>{
  const h=menuHarness();for(const item of h.items){await h.click(h.toggle);await h.click(item);assert.equal(h.menu.hidden,true);assert.equal(h.document.activeElement,h.toggle);assert.ok(item.dataset.logNew);}
  h.cleanup();
});
test('L2 source layout reserves one heading row at 320, 360 and 390 px without changing title size or touch height',()=>{
  const css=read('../public/styles.css');
  assert.match(css,/\.overview-heading\{flex-wrap:nowrap;gap:8px\}/);
  assert.match(css,/\.overview-actions\{display:flex;align-items:center;gap:8px;flex:none\}/);
  assert.match(css,/@media\(max-width:760px\)\{\.overview-actions\{gap:6px\}\.overview-actions button\{font-size:14px;padding:10px 8px\}\}/);
  // 175a: only below 300 px of layout width (a phone with a larger text size) may the heading wrap.
  const wrap175a='@media(max-width:300px){.overview-heading{flex-wrap:wrap}.overview-actions{margin-left:auto}.phase-list{grid-template-columns:minmax(0,1fr)}}';
  assert.ok(css.includes(wrap175a));
  assert.match(css,/button\{[^}]*min-height:44px/);assert.doesNotMatch(css.replace(wrap175a,''),/\.overview[^}]*\{[^}]*(?:min-height:0|font-size:0|flex-wrap:wrap)/);
  assert.match(css,/#overview-log-menu\{position:absolute;right:0;[^}]*width:176px/);assert.match(css,/#overview-log-menu\[hidden\]\{display:none\}/);
  // Conservative font-width assumptions, not measurements: title 132 px,
  // Log dose 50 px, Log caret 38 px, plus padding/borders and gaps = 270 px.
  const fits=(width,buttonPadding=8)=>132+50+38+4*buttonPadding+4+6+8<=width-40;
  for(const width of [320,360,390])assert.equal(fits(width),true);
  assert.equal(fits(320,15),false,'Nearby violation: old horizontal padding would exceed this budget');
});
test('L7 modelled Next dose links follow the actual planned day in the calendar timezone, including moves across months',()=>{
  const data=sample();assert.match(plannerUI.renderNext(data,FIXTURE_NOW),/href="#plan\/2030-03-15">Next dose: 0.8\u00a0mg Ozempic/);
  data.plans[0]={...data.plans[0],rule:'single',dates:['2030-03-15'],end_date:null};
  data.settings.timezone='Pacific/Kiritimati';
  data.occurrence_overrides=[{plan_id:'synthetic-plan',original_date:'2030-03-15',status:'planned',scheduled_at:'2030-03-31T23:30:00.000Z'}];
  assert.match(plannerUI.renderNext(data,FIXTURE_NOW),/href="#plan\/2030-04-01">Next dose: 0.8\u00a0mg Ozempic/);
  data.occurrence_overrides[0].status='skipped';const skipped=plannerUI.renderNext(data,FIXTURE_NOW);assert.doesNotMatch(skipped,/href="#plan\//);assert.match(skipped,/No dose planned/);
  assert.equal(plannerUI.planHref(data,{at:null,original_date:'2030-03-31'}),'#plan/2030-03-31');
});
test('L7 usage-only plans link from their card and suppress the single no-active-plan invitation',()=>{
  const data=usageOnly(),html=render.renderHome(data,opts);
  assert.match(html,/href="#plan\/2030-03-15">Next dose: 9\u00a0mg/);assert.doesNotMatch(html,/Plan your doses|id="chart"/);
  for(const plans of [[],data.plans.map(p=>({...p,active:0})),data.plans.map(p=>({...p,valid_until_at:new Date(FIXTURE_NOW).toISOString()}))]){
    const page=render.renderHome({...data,plans},opts);assert.equal((page.match(/href="#plan\/new">Plan your doses<\/a>/g)||[]).length,1);assert.doesNotMatch(page,/class="next-plans"/);
  }
  const ended=sample();ended.plans[0].end_date='2030-03-09';assert.doesNotMatch(render.renderHome(ended,opts),/Plan your doses/,'Preserve existing active-plan semantics even with no remaining occurrence');
  assert.equal((render.renderHome({...sample(),plans:[]},opts).match(/Plan your doses/g)||[]).length,1);
});
test('L7 Plan route accepts exact valid dates and the new-editor target, with safe fallback for invalid routes',()=>{
  assert.deepEqual(plannerUI.planRoute('#plan/2030-04-01'),{date:'2030-04-01',month:'2030-04'});
  assert.deepEqual(plannerUI.planRoute('#plan/new'),{create:true});
  for(const hash of ['#plan','#plan/2030-02-30','#plan/2030-04-01/extra','#plan/new/extra','#home/2030-04-01','#plan/<img>'])assert.deepEqual(plannerUI.planRoute(hash),{});
});

function controller(data,t,hash='#home'){
  t.mock.method(Date,'now',()=>FIXTURE_NOW);
  const nodes={'#app':element(),'#dialog-root':element(),'#message':element()},windows={},requests=[],location={hash};
  const document={...element(),querySelector:s=>nodes[s]??null,querySelectorAll:()=>[]};
  const old={document:globalThis.document,FormData:globalThis.FormData};
  class Form {constructor(form){this.values=Object.entries(form.values).flatMap(([k,v])=>Array.isArray(v)?v.map(x=>[k,String(x)]):[[k,String(v)]]);}get(k){return this.values.find(v=>v[0]===k)?.[1]??null;}getAll(k){return this.values.filter(v=>v[0]===k).map(v=>v[1]);}[Symbol.iterator](){return this.values[Symbol.iterator]();}}
  Object.assign(globalThis,{document,FormData:Form});t.after(()=>Object.assign(globalThis,old));
  const controls=Object.fromEntries(['[type="submit"]','[role="alert"]','#supply-amounts','#supply-medicine','[name="medication_id"]','[name="name"]','#supply-name-label'].map(key=>[key,element()]));
  const form={...element(),values:{},querySelector:s=>controls[s]??null};
  const dialog={...element(),showModal(){this.open=true;},close(){this.open=false;this.fire('close',{});},querySelector:s=>s==='form'?form:element()};
  document.querySelector=s=>['#log-dialog','#day-view'].includes(s)?(nodes['#dialog-root'].innerHTML.includes(`id="${s.slice(1)}"`)?dialog:null):nodes[s]??null;
  nodes['#dialog-root'].contains=()=>true;
  const day=element();nodes['#app'].querySelector=s=>s.startsWith('[data-calendar-day=')?day:null;
  let rejected=false;
  const context=createContext({...render,...dueUI,...chart,logsUI,logsController,plannerUI,planner,entryTime,sessionUI,setupUI,jabController,sourcesUI,DAY,BRAND:{name:'Peakfade'},document,location,FormData:Form,
    Date:class extends Date{static now(){return FIXTURE_NOW;}},window:{PeakfadeTheme:{apply(){}},addEventListener(k,fn){windows[k]=fn;}},setTimeout(){},clearTimeout(){},setInterval(){},clearInterval(){},
    fetch:async(path,options)=>{requests.push({path,...options});return rejected&&options.method==='POST'?Response.json({error:'Synthetic validation failure'},{status:400}):Response.json(path==='/api/bootstrap'?structuredClone(data):{saved:true});}
  });
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm,''),context);
  const click=dataset=>nodes['#app'].fire('click',{preventDefault(){},target:{closest:s=>s==='button'?{dataset,hasAttribute:()=>false}:null}});
  const go=hash=>{location.hash=hash;windows.hashchange();};
  return {nodes,form,controls,dialog,requests,location,day,click,go,reject:value=>rejected=value};
}
for(const [kind,endpoint,title,values]of [
  ['weight','weights','Log weight',{weight:'82',date:'2030-03-14',time:'',timezone:'Europe/Copenhagen',fold:'reject',notes:'Synthetic weight'}],
  ['effect','side-effects','Log side effect',{effect_id:'effect-1',severity:'2',date:'2030-03-14',time:'10:00',timezone:'Europe/Copenhagen',fold:'reject',notes:'Synthetic effect'}],
  ['vial','vials','Add supply',{type:'Pack',name:'Synthetic supply',medication_id:'rybelsus',tablets_per_pack:'30',mg_per_tablet:'6',first_used_override:''}],
])test(`L1 ${kind} menu item opens the existing full add dialog and saves/refreshes Overview without navigation`,async t=>{
  const data=oralFixture(),h=controller(data,t);await new Promise(setImmediate);
  const item=[...render.renderHome(data,opts).matchAll(/data-log-new="([^"]+)"/g)].find(m=>m[1]===kind);
  await h.click({logNew:item[1]});assert.equal(h.dialog.open,true);assert.match(h.nodes['#dialog-root'].innerHTML,new RegExp(title));
  assert.equal(h.nodes['#dialog-root'].innerHTML,logsUI.renderLogForm(kind,data,opts),'Same markup and defaults as Logs, not quick-weight defaults');
  if(kind==='vial')assert.match(h.nodes['#dialog-root'].innerHTML,/<option value="rybelsus" selected>/);
  h.form.values=values;await h.form.fire('submit',{preventDefault(){}});
  assert.equal(h.location.hash,'#home');assert.equal(h.dialog.open,false);assert.match(h.nodes['#app'].innerHTML,/<h1>Overview/);
  const saves=h.requests.filter(r=>r.method==='POST');assert.equal(saves.length,1);assert.equal(saves[0].path,'/api/'+endpoint);
  assert.deepEqual(JSON.parse(saves[0].body),logsController.logPayload(kind,values,data,null));assert.equal(h.requests.filter(r=>r.path==='/api/bootstrap').length,2);
});
test('L1 rejected add stays over Overview with its draft and cancel makes no extra request',async t=>{
  const h=controller(sample(),t);await new Promise(setImmediate);await h.click({logNew:'weight'});h.reject(true);
  h.form.values={weight:'82',date:'2030-03-14',time:'',timezone:'Europe/Copenhagen',fold:'reject',notes:'Keep my draft'};
  await h.form.fire('submit',{preventDefault(){}});assert.equal(h.dialog.open,true);assert.equal(h.form.values.notes,'Keep my draft');assert.equal(h.controls['[role="alert"]'].textContent,'Synthetic validation failure');assert.equal(h.controls['[type="submit"]'].disabled,false);assert.equal(h.location.hash,'#home');
  const count=h.requests.length;h.dialog.close();assert.equal(h.requests.length,count);assert.equal(h.requests.filter(r=>r.path==='/api/bootstrap').length,1);
});
test('L7 real hash navigation shows the planned month/day, closes on back and reuses the existing new-plan editor',async t=>{
  const h=controller(sample(),t);await new Promise(setImmediate);
  h.go('#plan/2030-04-01');assert.match(h.nodes['#app'].innerHTML,/data-shown-month="2030-04"/);assert.match(h.nodes['#dialog-root'].innerHTML,/Mon 1 Apr 2030/);assert.equal(h.dialog.open,true);assert.equal(h.day.focused,true);assert.equal(h.day.scrolled,true);
  h.go('#home');assert.equal(h.dialog.open,false);assert.match(h.nodes['#app'].innerHTML,/<h1>Overview/);
  h.go('#plan/new');assert.match(h.nodes['#app'].innerHTML,/id="plan-form"/);assert.doesNotMatch(h.nodes['#app'].innerHTML,/name="dose"[^>]*value="[^\"]+/);
  await h.click({action:'plan-cancel'});assert.doesNotMatch(h.nodes['#app'].innerHTML,/id="plan-form"/);assert.match(h.nodes['#app'].innerHTML,/<h1>Plan/);
  h.go('#home');h.go('#plan/new');assert.match(h.nodes['#app'].innerHTML,/id="plan-form"/);
  const button=element(),values={...sample().plans[0],dose:'0.7',start_date:'2030-04-01',end_date:'',max_count:'',step_date:[],step_dose:[]};
  await h.nodes['#app'].fire('submit',{preventDefault(){},target:{id:'plan-form',values,querySelector:()=>button}});
  assert.equal(JSON.parse(h.requests.find(r=>r.path==='/api/plans').body).dose,0.7);assert.doesNotMatch(h.nodes['#app'].innerHTML,/id="plan-form"/,'Save does not reopen the hash editor on refresh');
});
test('L7 direct reload at a dated Plan link initializes the month and day once',async t=>{
  const h=controller(sample(),t,'#plan/2030-05-02');await new Promise(setImmediate);
  assert.match(h.nodes['#app'].innerHTML,/data-shown-month="2030-05"/);assert.match(h.nodes['#dialog-root'].innerHTML,/Thu 2 May 2030/);h.dialog.close();
  await h.click({month:'1'});assert.match(h.nodes['#app'].innerHTML,/data-shown-month="2030-06"/);assert.equal(h.dialog.open,false);
});
test('L8 Pack hint appears for edits and type changes and disappears for fluid supplies',async t=>{
  const data=oralFixture();assert.match(logsUI.renderLogForm('vial',data,{...opts,item:data.vials[0]}),/<p class="fine">Blister pack or bottle<\/p>/);
  for(const type of ['','Pen','Vial'])assert.doesNotMatch(logsUI.supplyFields(type),/Blister pack or bottle/);
  const h=controller(data,t);await new Promise(setImmediate);await h.click({logNew:'vial'});
  for(const type of ['Pack','Pen','Pack','Vial']){h.form.values={type,tablets_per_pack:'30',mg_per_tablet:'6'};await h.form.fire('change',{target:{name:'type',value:type}});assert.equal(h.controls['#supply-amounts'].innerHTML.includes('Blister pack or bottle'),type==='Pack');}
  assert.deepEqual([...logsUI.renderLogForm('vial',data,opts).matchAll(/<option>(Vial|Pen|Pack)<\/option>/g)].map(m=>m[1]),['Vial','Pen','Pack']);
});
test('L1/L7/L8 new static previews show the open menu, no-plan link and Pack hint through shared renderers',()=>{
  for(const name of ['overview-log-menu-phone','overview-log-menu-desktop']){
    const html=read(`../../preview/${name}.html`);assert.match(html,/aria-expanded="true" aria-controls="overview-log-menu"/);assert.match(html,/role="menu" aria-labelledby="overview-log-toggle">/);
    for(const label of ['Weight','Side effect','Supply'])assert.ok(html.includes(`>${label}</button>`));
  }
  const empty=read('../../preview/overview-no-plan-phone.html');assert.equal((empty.match(/Plan your doses/g)||[]).length,1);assert.match(empty,/aria-expanded="false" aria-controls="overview-log-menu"/);
  assert.match(read('../../preview/supplies-pack-phone.html'),/<p class="fine">Blister pack or bottle<\/p>/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
