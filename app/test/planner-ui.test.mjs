import test from 'node:test';
import { installCoachHarness } from './coach-client-harness.mjs';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as sessionUI from '../public/lib/session.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as setupUI from '../public/lib/setup.js';
import * as planner from '../public/lib/planner.js';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as chart from '../public/lib/chart.js';
import { editedInstant, duration, formatPhaseTime, formatCurveTime, formatTime } from '../public/lib/time.js';
import { phaseAt, phaseTexts, DEFAULT_TIPS } from '../public/lib/phases.js';
import { DAY, levelAt } from '../public/lib/engine.js';
import { plannerFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
const data=plannerFixture();
test('Add and Edit plan explain Number of doses with an associated hint and unchanged field bounds',()=>{
  const hint='The plan stops after this many doses. Skipped and moved doses count too.';
  for(const plan of [null,{...data.plans[0],max_count:1},{...data.plans[0],max_count:10000}]){
    const html=plannerUI.renderPlanEditor(data,{plan,now:FIXTURE_NOW});
    const input=html.match(/<label>Number of doses \(optional\)(<input[^>]+>)<\/label>/)?.[1];
    assert.ok(input);assert.match(input,/name="max_count" type="number" min="1" max="10000"/);
    assert.ok(input.includes(`value="${plan?.max_count??''}"`));assert.doesNotMatch(input,/required/);
    const hintId=input.match(/aria-describedby="([^"]+)"/)?.[1];assert.ok(hintId);
    assert.ok(html.includes(`<p id="${hintId}" class="fine">${hint}</p>`));
    assert.equal(html.split(`id="${hintId}"`).length-1,1);assert.doesNotMatch(html,/Count \(optional\)/);
  }
  const preview=readFileSync(new URL(previewName('../../preview/plan-editor-phone.html'),import.meta.url),'utf8');
  assert.match(preview,/Number of doses \(optional\)/);assert.ok(preview.includes(hint));
});
test('new plans require typed doses without any interval or dose preset; edited plans show only their own saved amounts (375a)',()=>{
  for(const plan of [null,{...data.plans[0],steps:[{from_date:'2030-03-22',dose:.6}]}]){
    const html=plannerUI.renderPlanEditor(data,{plan,now:FIXTURE_NOW,locale:'en-GB'}),inputs=[...html.matchAll(/<input\b[^>]*name="(dose|step_dose)"[^>]*>/g)];
    for(const input of inputs)assert.doesNotMatch(input[0],plan?/placeholder=|list=/:/value=|placeholder=|list=/);
    if(plan)assert.deepEqual(inputs.map(m=>[m[1],m[0].match(/value="([^"]*)"/)?.[1]]),[['dose','0.8'],['step_dose','0.6']]);
    assert.doesNotMatch(html,/datalist|titration|recommended dose/i);
    if(!plan){assert.equal(inputs.length,1);assert.match(html,/name="interval_days"[^>]*value=""/);assert.match(html,/name="local_time"[^>]*value=""/);}
  }
  const o=planner.occurrence(data.plans[0],'2030-03-08'),html=render.renderJabForm(data,{occurrence:o,now:FIXTURE_NOW});
  assert.match(html,/Mark as taken/);assert.match(html,/name="dose"[^>]*value="0.8"/);assert.match(html,/name="time"[^>]*value="17:00"/);
  assert.match(html,/value="ozempic" selected/);
  // dose-prefill-1 (454a, 456b): outside a plan the jab dialog shows only the person's own amounts:
  // Edit dose the dose's saved amount, and a new Log dose the last amount for that medicine.
  const last=data.jabs.filter(j=>j.brand_id==='ozempic'&&Date.parse(j.occurred_at)<=FIXTURE_NOW).sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)).at(-1);
  for(const [params,amount] of [[{},String(last.dose)],[{jab:{...data.jabs[0],dose:1.234}},'1.234']])
    assert.ok(render.renderJabForm(data,{...params,now:FIXTURE_NOW}).match(/<input[^>]*name="dose"[^>]*>/)[0].endsWith(` autocomplete="off" value="${amount}">`),amount);
});
test('plan page has grouped upcoming, month, moved, skipped and Not logged with actions',()=>{
  const view={...data,occurrence_overrides:[{plan_id:'synthetic-plan',original_date:'2030-03-15',scheduled_at:'2030-03-16T16:00:00Z',status:'planned'},{plan_id:'synthetic-plan',original_date:'2030-03-22',status:'skipped'}]};
  const html=plannerUI.renderPlan(view,{now:FIXTURE_NOW,month:'2030-03'});
  for(const text of ['Upcoming','March 2030','Moved','Skipped','Not logged','Replace from date','Edit plan','Delete plan','Mark as taken'])assert.ok(html.includes(text),text);
  assert.equal([...html.matchAll(/class="month-day/g)].length,42);
  assert.match(plannerUI.renderNext(data,FIXTURE_NOW),/Next dose/);assert.match(plannerUI.renderNext(data,FIXTURE_NOW),/in 1 day/);
});
test('shared graph includes planned doses only after their instant, distinct markers and labeled crosshair',()=>{
  const end=FIXTURE_NOW+20*DAY,g=plannerUI.graphData(data,FIXTURE_NOW,end),s=g.substances[0],first=g.planned[0];
  assert.equal(levelAt([...g.jabs,...g.planned],s.id,first.at-1,s),levelAt(g.jabs,s.id,first.at-1,s));
  assert.ok(levelAt([...g.jabs,...g.planned],s.id,first.at+DAY,s)>levelAt(g.jabs,s.id,first.at+DAY,s));
  const svg=chart.renderChart({...g,now:FIXTURE_NOW,start:FIXTURE_NOW-7*DAY,end,settings:data.settings,crosshair:first.at+DAY});
  assert.match(svg,/data-planned-marker=/);assert.match(svg,/data-jab-marker=/);assert.match(svg,/class="projection"/);
  assert.match(chart.renderReadout(first.at+DAY,g.jabs,g.substances,data.settings,g.planned),/Planned estimate/);
  assert.doesNotMatch(chart.renderReadout(first.at-1,g.jabs,g.substances,data.settings,g.planned),/Planned estimate/);
});
test('draft curve preserves history, replaces future once and immediately reflects a lower entered dose',()=>{
  const p=data.plans[0],next={...p,dose:.4},start=FIXTURE_NOW+4*DAY;
  const a=plannerUI.draftData(data,next,FIXTURE_NOW,p.id),b=plannerUI.draftData(data,{...next,dose:.9},FIXTURE_NOW,p.id);
  assert.deepEqual(a.jabs,data.jabs);assert.equal(planner.occurrences(a,FIXTURE_NOW,FIXTURE_NOW+DAY*8).length,1);
  const ga=plannerUI.graphData(a,FIXTURE_NOW,start),gb=plannerUI.graphData(b,FIXTURE_NOW,start),s=ga.substances[0];
  assert.ok(levelAt([...ga.jabs,...ga.planned],s.id,start,s)<levelAt([...gb.jabs,...gb.planned],s.id,start,s));
  assert.notEqual(plannerUI.renderDraftCurve(data,next,{now:FIXTURE_NOW,oldId:p.id}),plannerUI.renderDraftCurve(data,{...next,dose:.9},{now:FIXTURE_NOW,oldId:p.id}));
});
test('phase rendering stays per substance, escapes overrides, and uses a single configurable Tip label',()=>{
  const both=plannerFixture(true),html=plannerUI.renderPhases(both,FIXTURE_NOW);assert.match(html,/Semaglutide/);assert.match(html,/Tirzepatide/);assert.match(html,/Day 3 since dose/);assert.doesNotMatch(html,/% of cycle peak/);
  const states=['Rising','Peak','Falling','Low'].map(phase=>({substance_key:'semaglutide',phase,now_text:'<img src=x>',watch_text:'My note',tip_text:''}));
  const escaped=plannerUI.renderPhases({...data,phase_text_overrides:states},FIXTURE_NOW);assert.match(escaped,/&lt;img/);assert.doesNotMatch(escaped,/<img/);assert.match(escaped,/Your text/);
  const custom={...both,substances:both.substances.map(s=>s.id==='tirzepatide'?{...s,id:'custom-one'}:s),jabs:both.jabs.map(j=>j.substance_id==='tirzepatide'?{...j,substance_id:null,custom_id:'custom-one',brand_id:null}:j),plans:[]};
  const view=plannerUI.renderPhases(custom,FIXTURE_NOW),section=view.slice(view.indexOf('Tirzepatide'));
  assert.doesNotMatch(section,/<dt>Watch<\/dt>|<dt>Tip<\/dt>/);
});
test('native plan and move times retain wall time independently of 12-hour display',()=>{
  const settings={...data.settings,time_format:'12'};
  assert.equal(plannerUI.canonicalTime('5:00 PM','12'),'17:00');assert.equal(plannerUI.canonicalTime('12:00 AM','12'),'00:00');
  assert.throws(()=>plannerUI.canonicalTime('17:00','12'));
  assert.match(plannerUI.renderPlanEditor({...data,settings},{plan:data.plans[0]}),/name="local_time"[^>]*value="17:00"/);
  assert.match(plannerUI.renderMoveForm({...data,settings},planner.occurrence(data.plans[0],'2030-03-15')),/name="time"[^>]*value="17:00"/);
});
test('real controller saves a user-entered plan, previews drafts and wires occurrence skip/reset',async()=>{
  const handlers={},windowHandlers={},calls=[],nodes={};let server=plannerFixture();
  const el=()=>({contains(){return true;},innerHTML:'',textContent:'',hidden:false,clientWidth:316,listeners:{},addEventListener(k,v){this.listeners[k]=v;}});
  for(const key of ['#app','#dialog-root','#message','#plan-preview','#plan-error'])nodes[key]=el();
  const document={querySelector:s=>nodes[s]??null,querySelectorAll:()=>[],addEventListener(){}},location={hash:'#plan'};
  const timers=new Map();let timer=0;
  const context=createContext({...render,...dueUI,...chart,plannerUI,planner,logsUI,logsController,jabController,sessionUI,entryTime,setupUI,editedInstant,DAY,document,location,BRAND:{name:'Peakfade'},
    window:{PeakfadeTheme:{apply(){}},addEventListener(k,v){windowHandlers[k]=v;}},Date:class extends Date{static now(){return FIXTURE_NOW;}},
    setInterval(){},setTimeout(fn){timers.set(++timer,fn);return timer;},clearTimeout(id){timers.delete(id);},confirm:()=>true,
    FormData:class{constructor(form){this.values=Object.entries(form.values).flatMap(([k,v])=>Array.isArray(v)?v.map(x=>[k,String(x)]):[[k,String(v)]]);}get(k){return this.values.find(v=>v[0]===k)?.[1]??null;}getAll(k){return this.values.filter(v=>v[0]===k).map(v=>v[1]);}[Symbol.iterator](){return this.values[Symbol.iterator]();}},
    fetch:async(url,options)=>{calls.push([url,options.method,options.body?JSON.parse(options.body):null]);return Response.json(url==='/api/bootstrap'?structuredClone(server):{saved:true});},
  });
  const source=readFileSync(new URL(previewName('../public/app.js'),import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
  installCoachHarness(context);
  runInContext(source,context);await new Promise(resolve=>setImmediate(resolve));Object.assign(handlers,nodes['#app'].listeners);
  const click=dataset=>handlers.click({target:{closest:()=>({dataset,hasAttribute:()=>false})}});
  await click({action:'plan-new'});assert.match(nodes['#app'].innerHTML,/id="plan-form"/);
  const button={disabled:false},values={...data.plans[0],dose:'0.6',start_date:'2030-03-15',end_date:'',max_count:'',weekdays:[],dates:[],step_date:['2030-03-22'],step_dose:['0.8']};
  const form={id:'plan-form',values,querySelector:()=>button};nodes['#plan-form']=form;
  handlers.input({target:{closest:()=>form}});for(const fn of timers.values())fn();timers.clear();assert.match(nodes['#plan-preview'].innerHTML,/<svg/);
  await handlers.submit({target:form,preventDefault(){}});const save=calls.find(c=>c[0]==='/api/plans');assert.equal(save[2].dose,.6);assert.equal(save[2].steps[0].dose,.8);
  await click({occurrence:'synthetic-plan:2030-03-15',occAction:'skip'});await click({occurrence:'synthetic-plan:2030-03-15',occAction:'reset'});
  assert.deepEqual(calls.filter(c=>c[0].startsWith('/api/occurrences/')).map(c=>c[2].action),['skip','reset']);
});
test('preview set retains planner states and includes the L3 desktop replacement',()=>{
  const read=name=>readFileSync(new URL(previewName(`../../preview/${name}.html`),import.meta.url),'utf8');
  assert.equal(existsSync(new URL(previewName('../../preview/home-desktop.html'),import.meta.url)),true);
  for(const text of ['Moved','Skipped','Not logged'])assert.ok(read('plan-phone').includes(text));
  assert.match(read('plan-editor-phone'),/Preview curve/);assert.match(read('plan-editor-phone'),/name="interval_days"[^>]*value="7"/);assert.match(read('graph-desktop'),/Planned estimate/);
});
test('All phases uses native collapsed details, one current phase, local times and the next jab last',()=>{
  const g=plannerUI.graphData(data,FIXTURE_NOW,FIXTURE_NOW+30*DAY),s=g.substances[0],state=phaseAt(g.jabs,g.planned,s,FIXTURE_NOW,data.settings);
  for(const settings of [data.settings,{timezone:'America/New_York',time_format:'12'}]){
    const html=plannerUI.renderAllPhases(state,settings,FIXTURE_NOW);assert.ok(html.startsWith(`<details class="all-phases"><summary class="disclosure-toggle">All phases (${state.phaseStarts.length})</summary>`));assert.doesNotMatch(html,/<details[^>]*open/);
    assert.equal([...html.matchAll(/aria-current="step"/g)].length,1);assert.match(html,new RegExp(`aria-current="step"><span class="phase-name"><strong>${state.phase}</strong>`));
    for(const p of state.phaseStarts)assert.ok(html.includes(formatCurveTime(p.at,settings,FIXTURE_NOW)));
    assert.match(html,/<li><span class="phase-name">Next planned dose<\/span><time[^>]+>[^<]+<\/time><\/li><\/ol><\/details>$/);
    const logged=plannerUI.renderAllPhases({...state,next:{...state.next,planned:false}},settings,FIXTURE_NOW);assert.match(logged,/Next logged dose/);
  }
  const noNext=plannerUI.renderAllPhases({...state,next:null},data.settings,FIXTURE_NOW);assert.doesNotMatch(noNext,/Next (?:logged|planned) jab/);
});
test('Home uses dynamic phase copy and retains its phase fine print',()=>{
  const html=render.renderHome(data,{now:FIXTURE_NOW}),phase=plannerUI.renderPhases(data,FIXTURE_NOW);
  assert.match(phase,/Day 0 is the dose day\. Phases describe the curve, not how you feel\./);
  assert.doesNotMatch(phase,/% of cycle peak|<p class="fine">Next planned dose/);
  assert.match(html,/Day 3 since dose · 3 d/);assert.doesNotMatch(html,/3d 0h ago|Projection extends up to/);
  assert.equal(duration(3600000),'Last dose 1 hour ago');assert.equal(duration(23*3600000),'Last dose 23 hours ago');assert.equal(duration(DAY),'Last dose 1 day ago');
});
test('daily phase text has one Sources link and no external source clutter',()=>{
  const html=plannerUI.renderPhases(data,FIXTURE_NOW);
  // 405c: no default tip without a side effect logged in the last 2 days; with one, exactly one.
  assert.equal(DEFAULT_TIPS.filter(tip=>html.includes(chart.escapeHTML(tip.text))).length,0);
  const recent=plannerUI.renderPhases({...data,effect_types:[{id:'effect-1',name:'Nausea',active:1,builtin:1}],side_effects:[{id:'recent-nausea',effect_id:'effect-1',type:'Nausea',severity:1,occurred_at:new Date(FIXTURE_NOW-3600000).toISOString()}]},FIXTURE_NOW);
  assert.equal(DEFAULT_TIPS.filter(tip=>recent.includes(chart.escapeHTML(tip.text))).length,1);
  assert.match(html,/href="#sources\/side-effects-semaglutide">Facts and sources<\/a>/);assert.doesNotMatch(html,/href="https:|NHS,|US PI|EU SmPC/);
  const overrides=['Rising','Peak','Falling','Low'].map(phase=>({substance_key:'semaglutide',phase,now_text:'Mine',watch_text:'My observation',tip_text:'First note\nSecond note\nThird note\nFourth note'}));
  const custom=plannerUI.renderPhases({...data,phase_text_overrides:overrides},FIXTURE_NOW);assert.doesNotMatch(custom,/nhs\.uk|nutrition\.org|US PI/);assert.match(custom,/Fourth note/);assert.equal([...custom.matchAll(/<small>Your text<\/small>/g)].length,3);
  const reset=plannerUI.renderPhases({...data,phase_text_overrides:[]},FIXTURE_NOW);assert.equal(DEFAULT_TIPS.filter(tip=>reset.includes(chart.escapeHTML(tip.text))).length,0);assert.match(reset,/>Facts and sources<\/a>/);
});
test('405c and 432a: every Overview preview and the live render follow the All phases rule per card; pages without a phase card have none',()=>{
  // 432a: open when the card shows neither Watch nor Tip, folded when it shows either.
  const cards=html=>html.split('<article class="phase-row">').slice(1).map(c=>c.split('</article>')[0]);
  const ruleHolds=html=>cards(html).every(c=>/<details class="all-phases"[^>]* open>/.test(c)===!/<dt>(?:Watch|Tip)<\/dt>/.test(c));
  for(const [name,phaseCards] of [['home-phone',1],['plan-phone',0],['plan-editor-phone',0],['graph-desktop',1],['log-jab',1],['switch-drugs',2]]){
    const html=readFileSync(new URL(previewName(`../../preview/${name}.html`),import.meta.url),'utf8');
    assert.equal(cards(html).length,phaseCards,name);assert.equal((html.match(/<details class="all-phases"/g)??[]).length,phaseCards,name);
    assert.ok(ruleHolds(html),name);
  }
  // The live render follows the rule; forcing the opposite start breaks it (direct negative control).
  const live=render.renderHome(data,{now:FIXTURE_NOW}),open=/<details class="all-phases"[^>]* open>/.test(live);
  assert.equal(cards(live).length,1);assert.ok(ruleHolds(live));
  assert.equal(ruleHolds(render.renderHome(data,{now:FIXTURE_NOW,phasesOpen:!open})),false);
});
test('phase starts are approximate whole hours while both planned and logged dose times stay exact',()=>{
  const at=Date.parse('2030-03-13T14:49:00Z'),nextAt=Date.parse('2030-03-15T16:17:00Z');
  for(const time_format of ['24','12'])for(const planned of [false,true]){
    const settings={timezone:'Europe/Copenhagen',time_format};
    const state={phase:'Falling',phaseStarts:[{phase:'Falling',at}],next:{at:nextAt,planned}};
    const html=plannerUI.renderAllPhases(state,settings,FIXTURE_NOW),entries=[...html.matchAll(/<time[^>]*>([^<]+)<\/time>/g)].map(m=>m[1]);
    assert.deepEqual(entries,[time_format==='24'?'Wed 13 Mar, around 16:00':'Wed 13 Mar, around 4:00 pm',time_format==='24'?'Fri 15 Mar, 17:17':'Fri 15 Mar, 5:17 pm']);
    const t=phaseTexts({settings},'semaglutide',{...state,peakAt:at,percent:64,last:{brand_id:'ozempic'}},FIXTURE_NOW);
    assert.equal(t.now_text,'64% of peak and falling');
  }
});
test('upcoming shows skipped rows with Restore and readable moved dates and dose separators',()=>{
  const view={...data,occurrence_overrides:[{plan_id:'synthetic-plan',original_date:'2030-03-15',scheduled_at:'2030-03-16T16:00:00Z',status:'planned'},{plan_id:'synthetic-plan',original_date:'2030-03-22',status:'skipped'}]};
  const html=plannerUI.renderPlan(view,{now:FIXTURE_NOW,month:'2030-03'}),upcoming=html.split('<h2>Upcoming</h2>')[1].split('</section>')[0];
  assert.doesNotMatch(upcoming,/Week of|week-heading/);assert.match(upcoming,/Moved from Fri 15 Mar/);assert.doesNotMatch(upcoming,/originally|2030-03-15<|Ozempic - /);
  const rows=[...upcoming.matchAll(/<article class="occurrence-row" data-compact-entry>[\s\S]*?<\/article>/g)].map(m=>m[0]);assert.equal((upcoming.split('<div class="list-remainder"')[0].match(/<article/g)||[]).length,5);assert.ok(rows.length>8);
  for(const row of rows)assert.match(row,/<strong class="entry-subject">Ozempic · <span class="entry-unit">[\d.]+\u00a0mg<\/span><\/strong>/);
  const skipped=rows.find(row=>row.includes('>Skipped<'));assert.ok(skipped);assert.match(skipped,/data-occurrence="synthetic-plan:2030-03-22" data-occ-action="reset">Restore<\/button>/);assert.doesNotMatch(skipped,/Mark as taken|>Skip<\/button>/);
  const restored=plannerUI.renderPlan({...view,occurrence_overrides:view.occurrence_overrides.filter(o=>o.status!=='skipped')},{now:FIXTURE_NOW,month:'2030-03'}).split('<h2>Upcoming</h2>')[1].split('</section>')[0];
  assert.doesNotMatch(restored,/>Skipped<|>Restore</);assert.match(restored,/synthetic-plan:2030-03-22" data-occ-action="taken"/);
  assert.equal(plannerUI.graphData(view,FIXTURE_NOW,FIXTURE_NOW+9*DAY).planned.some(j=>j.at===Date.parse('2030-03-22T16:00:00Z')),false);
});
test('draft curve displays its readout timestamp once in live markup and the generated preview',()=>{
  const stamp=formatTime(FIXTURE_NOW+14*DAY,data.settings);
  for(const html of [plannerUI.renderDraftCurve(data,data.plans[0],{now:FIXTURE_NOW}),readFileSync(new URL(previewName('../../preview/plan-editor-phone.html'),import.meta.url),'utf8')]){
    assert.equal(html.split(stamp).length-1,1);assert.match(html,/Planned estimate/);
  }
});
test('Upcoming omits week headings in the current year and the next year',()=>{
  for(const start_date of ['2030-03-08','2031-01-10']){
    const view={...data,plans:[{...data.plans[0],start_date,max_count:1}]};
    assert.doesNotMatch(plannerUI.renderPlan(view,{now:FIXTURE_NOW,month:start_date.slice(0,7)}),/Week of|week-heading/);
  }
});
test('calendar cells show doses and accessible status marks with full labels and a wrapping legend',()=>{
  const view={...data,occurrence_overrides:[{plan_id:'synthetic-plan',original_date:'2030-03-15',scheduled_at:'2030-03-16T16:00:00Z',status:'planned'},{plan_id:'synthetic-plan',original_date:'2030-03-22',status:'skipped'}]};
  const html=plannerUI.renderPlan(view,{now:FIXTURE_NOW,month:'2030-03'}),cells=[...html.matchAll(/<span class="calendar-entry"[^>]*>([\s\S]*?)<\/span><\/span>/g)];assert.ok(cells.length);
  for(const cell of cells){assert.match(cell[0],/title="[^"]+: [\d.]+\u00a0mg, /);assert.match(cell[0],/class="calendar-dose">[\d.]+<\/span> /);assert.match(cell[0],/class="calendar-status" role="img" aria-label="[^"]+">[●□↗×·◇]</);assert.doesNotMatch(cell[1].replace(/<[^>]*>/g,''),/Planned|Moved|Skipped|Not logged/);}
  assert.equal([...html.matchAll(/class="calendar-log-key calendar-legend"/g)].length,1);assert.match(html,/Doses in mg\. Tap a day for details and entries\./);
});
test('360px structural layout gives date/time controls full-width rows and permits long calendar doses to wrap',()=>{
  const css=readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8');
  const verify=source=>{
    const mobile=source.match(/@media\(max-width:760px\)\{([\s\S]*)\}\s*$/)?.[1];assert.ok(mobile);
    for(const selector of ['date-time-grid','editor-row'])assert.match(mobile,new RegExp(`\\.${selector}\\{[^}]*grid-template-columns:minmax\\(0,1fr\\)`));
    assert.match(mobile,/input\[type="date"\],input\[name="time"\],input\[name="local_time"\]\{min-inline-size:0;max-width:100%;width:100%\}/);
    assert.match(source,/\.calendar-entry\{[^}]*white-space:normal;word-break:normal;overflow-wrap:anywhere/);
    assert.match(source,/\.calendar-legend\{[^}]*flex-wrap:nowrap;[^}]*white-space:nowrap/);
  };
  verify(css);assert.throws(()=>verify(css.replace('grid-template-columns:minmax(0,1fr);gap:0}.editor-row','grid-template-columns:1fr 1fr;gap:0}.editor-row')));
  assert.throws(()=>verify(css.replace('white-space:normal;word-break:normal;overflow-wrap:anywhere','white-space:nowrap;word-break:normal;overflow-wrap:normal')));
  const plan={...data.plans[0],end_date:'2030-12-31',dates:['2030-03-15'],steps:[{from_date:'2030-03-22',dose:.8}]};
  for(const time_format of ['24','12']){
    const d={...data,settings:{...data.settings,time_format}},editor=plannerUI.renderPlanEditor(d,{plan,replace:true,now:FIXTURE_NOW}),jab=render.renderJabForm(d,{now:FIXTURE_NOW});
    for(const name of ['from_date','dates','start_date','end_date','step_date','local_time'])assert.match(editor,new RegExp(`name="${name}"`));
    assert.match(editor,/<div class="form-grid date-time-grid"><label>Start date/);assert.match(editor,/<div class="form-grid date-time-grid"><label>End date/);
    assert.match(jab,/<div class="form-grid date-time-grid"><label>Date/);
    const move=plannerUI.renderMoveForm(d,planner.occurrence(plan,'2030-03-15'));assert.match(move,/<label>Date<input name="date" type="date"/);assert.match(move,/<label>Time<span class="time-input"[^>]*><input name="time" type="time"/);
  }
});
import { previewName } from '../scripts/recap-fixtures.mjs';
