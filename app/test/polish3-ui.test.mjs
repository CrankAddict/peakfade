import test from 'node:test';
import { renderWellness,loadWellness } from '../public/lib/wellness.js';
import { hasAppMeasurements } from '../public/lib/metric-ui.js';
import { installCoachHarness } from './coach-client-harness.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as chart from '../public/lib/chart.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as planner from '../public/lib/planner.js';
import * as sourcesUI from '../public/lib/sources.js';
import * as sessionUI from '../public/lib/session.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as setupUI from '../public/lib/setup.js';
import { BRAND, pageTitle } from '../public/lib/brand.js';
import { DAY } from '../public/lib/engine.js';
import { loginDocument, renderLogin } from '../public/lib/login-ui.js';
import { calendarLogsFixture, weightPreviewFixture, FIXTURE_NOW as now } from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8'),css=read('../public/styles.css');
const cell=(html,date,attribute='calendar-day')=>html.match(new RegExp(`<button[^>]*data-${attribute}="${date}"[^>]*>[\\s\\S]*?<\\/button>`))?.[0];
const kinds=html=>[...html.matchAll(/data-log-mark="([^"]+)"/g)].map(m=>m[1]);
test('polish3 calendar types have distinct theme tokens and at least 3:1 cell contrast',t=>{
  const tokens=rule=>Object.fromEntries([...rule.matchAll(/(--[\w-]+):([^;}]+)/g)].map(m=>[m[1],m[2]]));
  const light=tokens(css.match(/:root\{color-scheme:light;[^}]+/)[0]);
  const dark=tokens(css.match(/:root\[data-theme="dark"\]\{[^}]+/)[0]);
  const automatic=tokens(css.match(/:root:not\(\[data-theme="light"\]\)\{[^}]+/)[0]);
  const resolve=(palette,key)=>palette[key].startsWith('var(')?resolve(palette,palette[key].slice(4,-1)):palette[key];
  const luminance=hex=>hex.slice(1).match(/../g).map(v=>{
    const s=parseInt(v,16)/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4;
  }).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
  const contrast=(a,b)=>(Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
  const check=palette=>{
    const colours=logsUI.LOG_MARKS.map(({kind})=>{
      const key='--log-'+kind;assert.ok(Object.hasOwn(palette,key),key);
      assert.ok(css.includes('.log-mark[data-log-mark="'+kind+'"]{color:var('+key+')}'));
      return resolve(palette,key);
    });
    assert.equal(new Set(colours).size,4);assert.equal(colours[0],palette['--accent']);
    return Object.fromEntries(logsUI.LOG_MARKS.map(({kind},i)=>[kind,Object.fromEntries(['paper','hover','control','future'].map(background=>{
      const ratio=contrast(colours[i],palette['--'+background]);assert.ok(ratio>=3,kind+' on '+background+': '+ratio);
      return [background,Number(ratio.toFixed(3))];
    }))]));
  };
  const measurements={light:check(light),dark:check(dark)};
  assert.deepEqual(automatic,dark);check(automatic);
  assert.throws(()=>check({...light,'--log-weight':light['--paper']}),'low-contrast mark must fail');
  assert.throws(()=>check({...dark,'--log-checkin':dark['--log-weight']}),'duplicate colour must fail');
  t.diagnostic('Calendar contrast ratios: '+JSON.stringify(measurements));
});
test('polish3 shared shape marks have fixed order, one per type and exact accessible counts in both calendars',()=>{
  const data=calendarLogsFixture(),all=logsUI.renderAllLogs(data,{now}),plan=plannerUI.renderPlan(data,{now,month:'2030-03'});
  for(const [html,attribute] of [[all,'logs-day'],[plan,'calendar-day']]){
    const today=cell(html,'2030-03-14',attribute);assert.ok(today);
    assert.deepEqual(kinds(today),['jab','weight','effect','checkin']);
    assert.match(today,/1 logged dose, 2 weight entries, 2 side effects, 1 check-in/);
    assert.match(html,/aria-label="Entry types"/);
    assert.deepEqual(kinds(html.match(/<p class="calendar-log-key"[\s\S]*?<\/p>/)[0]),['jab','weight','effect','checkin']);
  }
  const shapes=logsUI.LOG_MARKS.map(m=>m.shape);assert.equal(new Set(shapes).size,4);
  assert.match(shapes[0],/<circle/);assert.match(shapes[1],/M4 0L8 8H0Z/);assert.match(shapes[2],/H8V5H5/);assert.match(shapes[3],/M4 0L8 4L4 8L0 4Z/);
  assert.match(css,/\.log-mark\{[^}]*fill:currentColor/);
  const empty={...data,jabs:[],weights:[],side_effects:[],feelings:[],check_ins:[]};assert.deepEqual(kinds(cell(logsUI.renderAllLogs(empty,{now}),'2030-03-14','logs-day')),[]);
});
test('polish3 calendar follows every active filter, including days with other logs only',()=>{
  const data=calendarLogsFixture();
  for(const kind of ['jab','weight','effect','checkin']){
    const html=logsUI.renderAllLogs(data,{now,filter:kind}),grid=html.match(/<div class="month-grid">([\s\S]*?)<\/div>/)[1];
    assert.ok(kinds(grid).length);assert.ok(kinds(grid).every(mark=>mark===kind));
    assert.deepEqual(kinds(cell(html,'2030-03-14','logs-day')),[kind]);
  }
  const weight=logsUI.renderAllLogs(data,{now,filter:'weight'});
  assert.deepEqual(kinds(cell(weight,'2030-03-12','logs-day')),[],'Feel-only day is unmarked under Weight');
  assert.match(weight,/<option value="weight" selected>Weight/);
});
test('polish3 360/390 px calendar budgets keep four marks in one row without clipping or dose truncation',()=>{
  const width=Number(css.match(/\.log-mark\{[^}]*width:(\d+)px/)[1]),gap=Number(css.match(/\.calendar-log-marks\{[^}]*gap:(\d+)px/)[1]);
  const padding=Number(css.match(/\.weekday,\.month-day\{padding:(\d+)px/)[1]);
  const check=markWidth=>{for(const phone of [360,390])assert.ok(4*markWidth+3*gap<=(phone-40-1)/7-2*padding-1);};
  check(width);assert.throws(()=>check(12));
  assert.match(css,/\.calendar-log-marks\{display:flex;flex-wrap:nowrap/);
  for(const selector of ['calendar-entry','calendar-dose','calendar-status','calendar-log-marks','month-day'])for(const rule of css.matchAll(new RegExp(`\\.${selector}\\{([^}]+)\\}`,'g')))assert.doesNotMatch(rule[1],/overflow:hidden|text-overflow:ellipsis/);
  const data=calendarLogsFixture();data.plans[0].dose=100000.123456;
  const html=plannerUI.renderPlan(data,{now,month:'2030-03'}),planned=cell(html,'2030-03-15');
  assert.match(planned,/Ozempic 100000.123456\u00a0mg, Planned/);assert.match(planned,/title="Ozempic: 100000.123456\u00a0mg, Planned"/);
  assert.match(planned,/aria-label="Planned">□/);assert.match(planned,/<span class="calendar-dose">100000\.123456<\/span> /);assert.doesNotMatch(planned,/\d+ jabs? ●/);
  assert.match(css,/\.calendar-entry\{[^}]*white-space:normal;word-break:normal;overflow-wrap:anywhere/);
  assert.match(css,/\.calendar-status\{display:inline/);
  assert.match(html,/Doses in mg\. Tap a day for details and entries\./);
  const laptopRule=css.match(/@media\(min-width:1000px\)\{\.calendar-log-marks \.log-mark,\.calendar-log-key \.log-mark\{width:(\d+)px;height:\d+px/);
  assert.ok(laptopRule);for(const calendar of [360,400])assert.ok(4*Number(laptopRule[1])+3*gap<=(calendar-1)/7-2*padding-1);
});
test('facts preserve medicine checked dates and explain deletion and current account email controls',()=>{
  const data=calendarLogsFixture(),own=sourcesUI.renderSources({...data,auth_mode:'own'}),access=sourcesUI.renderSources({...data,auth_mode:'access'});
  const text=chart.escapeHTML(sourcesUI.DELETED_DATA);
  for(const html of [own,access,...['account','entries'].map(logsUI.renderDeleteDialog)])assert.ok(html.includes(text));
  assert.match(own,/Codes and account notices use SMTP2GO/);assert.match(own,/seven-day undo link/);assert.match(own,/Support cannot restore accounts/);
  for(const html of [own,access])assert.match(html,/<h3>Support messages<\/h3>[\s\S]*SMTP2GO/);
  for(const html of [own,access]){assert.match(html,/Your sign-in email receives invitations, support replies and reminders you choose/);assert.match(html,/https:\/\/developers.cloudflare.com\/d1\/reference\/time-travel\//);}
  assert.equal(sourcesUI.CHECKED,'Checked 11 Nov 2026');
  assert.match(own,/Retatrutide · half-life[\s\S]*?Checked 11 Nov 2026/);
  assert.match(own,/Retatrutide · time to peak and bioavailability[\s\S]*?Checked 11 Nov 2026/);
});
test('polish3 Weight explains unavailable four-week values and omits spans for every unavailable result',()=>{
  const data=weightPreviewFixture(),populated=logsUI.renderWeight(data,{now});
  assert.match(populated,/Over the last 4 weeks[\s\S]*?From 14 Feb to 13 Mar/);
  assert.doesNotMatch(populated,/The 4-week change uses/);
  data.weights=data.weights.slice(0,1);const one=logsUI.renderWeight(data,{now});
  assert.match(one,/Needs an entry from 14 Feb or earlier/);
  for(const match of one.matchAll(/<dd class="no-value">Not enough entries<\/dd>([\s\S]*?)<\/div>/g))assert.doesNotMatch(match[1],/From \d/);
  data.weights=data.weights.map(w=>({...w,occurred_at:'2030-02-01T12:00:00.000Z'}));
  assert.match(logsUI.renderWeight(data,{now}),/Needs an entry after 14 Feb/);
  const phone=logsUI.renderWeightChart(data,{now,width:320}),tall=logsUI.renderWeightChart(data,{now,width:600,height:430});
  assert.match(phone,/viewBox="0 0 320 202"/);assert.match(tall,/viewBox="0 0 600 430"/);assert.match(tall,/y="420"/);
  assert.match(css,/\.page-weight:has\(\.weight-chart\) \.weight-summary\{[^}]*align-items:stretch/);
  assert.match(css,/\.page-weight #weight-chart:has\(\.weight-chart\)\{position:relative;flex:1;min-height:202px/);
  assert.match(css,/\.phase-row h2\{font-size:20px;font-weight:650\}/);
  assert.match(css,/\.phase-texts\{[^}]*grid-template-columns:4em minmax\(0,1fr\);gap:16px 12px;[^}]*font-size:15px/);
});
test('polish3 Feel names are consistent and entry Delete buttons preserve destructive-dialog styles',()=>{
  const data=calendarLogsFixture(),html=renderWellness(data,{now})+logsUI.renderAllLogs(data,{now})+logsUI.exportSettings();
  assert.match(html,/<h3>Check-ins<\/h3>/);assert.match(html,/Mood: OK/);assert.match(html,/Check-ins · CSV<\/a><a href="\/api\/export\/daily-metrics.csv" download>Daily measurements · CSV<\/a><a href="\/api\/export\/supplies.csv" download>Supplies · CSV/);
  assert.doesNotMatch(html,/>Feelings?<|Earlier feelings|No feelings logged/);assert.match(html,/How do you feel right now\?/);
  assert.match(logsUI.renderFeelings({...data,check_ins:[]},{now,history:true}),/Nothing logged yet/);
  for(const row of render.renderJabs(data,{now}).matchAll(/<div class="row-actions">([\s\S]*?)<\/div>/g)){assert.match(row[1],/>Delete<\/button>/);assert.doesNotMatch(row[1],/class="danger"/);}
  assert.match(logsUI.exportSettings(),/class="danger" data-delete-data="entries"/);
  assert.match(logsUI.renderDeleteDialog('account'),/type="submit" class="danger" disabled/);
  for(const mode of ['account','entries']){
    const dialog=logsUI.renderDeleteDialog(mode);assert.match(dialog,/side effects, check-ins \(Mood, Hunger, Cravings and Energy\), supplies and plans/);assert.doesNotMatch(dialog,/Feel entries|Mood entries/);
  }
});
test('polish3 empty Weight has no date request or reserved desktop chart height',()=>{
  const data={...weightPreviewFixture(),weights:[]},html=logsUI.renderWeight(data,{now});
  assert.match(html,/<div id="weight-chart"><p>No weights logged\.<\/p><\/div>/);
  assert.match(html,/Over the last 4 weeks<\/dt><dd class="no-value">Not enough entries<\/dd><\/div>/);
  assert.doesNotMatch(html,/Needs an entry|class="weight-chart"/);
  const check=source=>{
    const hostRules=[...source.matchAll(/([^{}]*#weight-chart[^{}]*)\{([^}]+)\}/g)];
    assert.ok(hostRules.length);
    for(const [,selector,declarations] of hostRules)if(/height:|flex:/.test(declarations))assert.ok(selector.includes(':has(.weight-chart)'),selector);
    assert.match(source,/\.page-weight:has\(\.weight-chart\) \.weight-history\{display:flex;flex-direction:column\}/);
  };
  check(css);assert.throws(()=>check(css.replace('#weight-chart:has(.weight-chart)','#weight-chart')));
  assert.match(logsUI.renderWeight(weightPreviewFixture(),{now}),/class="weight-chart"/,'populated chart still stretches');
});
function controller(data){
  const windows={},location={hash:'#all-entries'};
  const element=()=>({innerHTML:'',listeners:{},querySelector(selector){return selector==='h1'?{textContent:this.innerHTML.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1]}:null;},querySelectorAll(){return [];},addEventListener(k,fn){this.listeners[k]=fn;}});
  const root=element(),nodes={'#app':root,'#dialog-root':element(),'#message':element()};
  const document={title:'Peakfade',querySelector:s=>nodes[s]??null,querySelectorAll:()=>[],getElementById:()=>null,addEventListener(){}};
  const context=createContext({renderWellness,loadWellness,hasAppMeasurements,...render,...dueUI,...chart,logsUI,logsController,jabController,plannerUI,planner,sourcesUI,sessionUI,entryTime,setupUI,BRAND,DAY,document,location,history:{replaceState(_state,_title,value){location.hash=value;}},
    window:{PeakfadeTheme:{apply(){}},addEventListener(k,fn){windows[k]=fn;}},Date:class extends Date{static now(){return now;}},
    setInterval(){},setTimeout(){},clearTimeout(){},fetch:async()=>Response.json(structuredClone(data))});
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm,''),context);
  return {context,document,root,location,windows};
}
for(const [hash,heading] of [['home','Overview'],['plan','Plan'],['plan/new','New plan'],['all-entries','All entries'],['jabs','Doses'],['weight','Wellness'],['wellness','Wellness'],['recap','Recap'],['vials','Supplies'],['settings','Settings'],['sources/your-data','Facts and sources']]){
  test(`polish3 actual navigation sets ${hash} document title from its visible heading`,async()=>{
    const data=calendarLogsFixture();data.settings.setup_completed_at='2030-01-01T00:00:00Z';const h=controller(data);await new Promise(setImmediate);
    assert.equal(h.document.title,'All entries · Peakfade');h.location.hash='#'+hash;h.windows.hashchange();
    const actual=h.root.querySelector('h1').textContent;assert.equal(actual,heading);assert.equal(h.document.title,heading+' · Peakfade');
  });
}
test('polish3 actual Weight controller redraws for height and width changes and keeps the phone height',async()=>{
  const data=calendarLogsFixture();data.settings.setup_completed_at='2030-01-01T00:00:00Z';
  const h=controller(data);await new Promise(setImmediate);
  const host={innerHTML:'',clientWidth:600,clientHeight:440,listeners:new Map(),addEventListener(name,fn){this.listeners.set(name,fn);},removeEventListener(name){this.listeners.delete(name);}},original=h.document.querySelector;
  h.document.querySelector=selector=>selector==='#weight-chart'?host:original(selector);
  let resized,laptop=true;
  h.context.window.matchMedia=()=>({matches:laptop});
  h.context.ResizeObserver=class {constructor(callback){resized=callback;}observe(){}disconnect(){}};
  h.location.hash='#weight';h.windows.hashchange();assert.match(host.innerHTML,/viewBox="0 0 600 440"/);
  host.clientHeight=510;resized();assert.match(host.innerHTML,/viewBox="0 0 600 510"/);
  host.clientWidth=500;resized();assert.match(host.innerHTML,/viewBox="0 0 500 510"/);
  laptop=false;host.clientWidth=320;resized();assert.match(host.innerHTML,/viewBox="0 0 320 202"/);
});
test('polish3 title exceptions and Plan editor headings use the same visible title',async()=>{
  const h=controller({...calendarLogsFixture(),settings:{...calendarLogsFixture().settings,setup_completed_at:null}});await new Promise(setImmediate);
  assert.equal(h.root.querySelector('h1').textContent,'Set up Peakfade');assert.equal(h.document.title,'Set up · Peakfade');
  assert.match(loginDocument('synthetic'),/<title>Sign in · Peakfade<\/title>/);
  assert.equal(pageTitle(renderLogin().match(/<h1>([^<]+)<\/h1>/)[1],'login'),'Sign in · Peakfade');
  for(const [options,title] of [[{},'New plan'],[{plan:calendarLogsFixture().plans[0]},'Edit plan'],[{plan:calendarLogsFixture().plans[0],replace:true},'Replace plan']]){
    const html=plannerUI.renderPlanEditor(calendarLogsFixture(),{now,...options}),heading=html.match(/<h1>([^<]+)<\/h1>/)[1];assert.equal(heading,title);assert.equal(pageTitle(heading),title+' · Peakfade');
  }
});
test('polish3 preview set includes 54 retained pages and two new states with current CSS, marks and titles',()=>{
  const names=readdirSync(new URL(previewName('../../preview/'),import.meta.url));assert.equal(names.length,2430);
  for(const name of names){const html=read('../../preview/'+name);assert.doesNotMatch(html,/font-size:13px/);assert.match(html,/<title>[^<]+ · Peakfade<\/title>/);assert.doesNotMatch(html,/<script|<form\b/);}
  const filter=read('../../preview/all-logs-filter-phone.html');assert.match(filter,/--preview-width:360px/);assert.match(filter,/<option value="weight" selected>/);
  assert.ok(kinds(filter.match(/<div class="month-grid">([\s\S]*?)<\/div>/)[1]).every(kind=>kind==='weight'));
  const dark=read('../../preview/calendar-dark-phone.html');assert.match(dark,/data-theme="dark"/);assert.deepEqual(kinds(cell(dark,'2030-03-14')),['jab','weight','effect','checkin']);
});
test('polish3 desktop Plan preview covers multi-week Upcoming and the two-column calendar with doses and logs',()=>{
  const html=read('../../preview/plan-desktop.html'),upcoming=html.match(/<section class="panel plan-upcoming"><h2>Upcoming<\/h2>([\s\S]*?)<\/section>/)[1];
  assert.ok([...upcoming.matchAll(/class="occurrence-row"/g)].length>=2);
  assert.doesNotMatch(upcoming,/Week of|class="week-heading"/);
  assert.match(html,/\.page-plan:has\(>\.plan-calendar\)\{display:grid;grid-template-columns:minmax\(0,1fr\) 400px/);
  assert.deepEqual(kinds(cell(html,'2030-03-14')),['jab','weight','effect','checkin']);
  for(const day of ['2030-03-15','2030-03-22','2030-03-29'])assert.match(cell(html,day),/class="calendar-dose">0\.8<\/span> <span class="calendar-status"[^>]*>□/);
  const empty=read('../../preview/weight-empty-desktop.html');assert.match(empty,/No weights logged/);assert.doesNotMatch(empty,/Needs an entry|class="weight-chart"/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
