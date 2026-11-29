import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { createContext,runInContext } from 'node:vm';
import { installCoachHarness } from './coach-client-harness.mjs';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as planner from '../public/lib/planner.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as chart from '../public/lib/chart.js';
import * as setupUI from '../public/lib/setup.js';
import * as sessionUI from '../public/lib/session.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as sourcesUI from '../public/lib/sources.js';
import { DAY } from '../public/lib/engine.js';
import { calendarLogsFixture,FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { SHELL_VERSION } from '../public/lib/shell-cache.js';
import { renderWellness } from '../public/lib/wellness.js';
import { wellnessFixture,WELLNESS_NOW,WELLNESS_PAGE_KINDS } from '../scripts/wellness-fixtures.mjs';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { followedShell } from '../public/lib/coach-view.js';
import { renderKeySettings,CONNECT_GUIDE_ROUTE,PEOPLE_HELP } from '../public/lib/api-keys-ui.js';
import { renderConsent,WHOSE_DATA_LEAVES } from '../public/lib/oauth-consent.js';
import { settingsFixFixture,SETTINGS_FIX_VARIANTS,SETTINGS_FIX_NOW } from '../scripts/settings-fixes-fixtures.mjs';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const css=read('../public/styles.css'),opts={now:WELLNESS_NOW};
const { renderWeight,renderWeightEntries,weightEntryList,canonicalLogHash,renderLogForm }=logsUI;

// Bounded source cascade (viewport media conditions, source order), as in the Wellness layout tests.
function activeRules(source,width){
  const rules=[];
  const visit=text=>{
    text=text.replace(/\/\*[\s\S]*?\*\//g,'');let start=0;
    while(start<text.length){
      const open=text.indexOf('{',start);if(open<0)break;
      let end=open+1,depth=1;while(depth&&end<text.length){const c=text[end++];if(c==='{')depth++;if(c==='}')depth--;}
      const header=text.slice(start,open).trim(),body=text.slice(open+1,end-1);start=end;
      if(header.startsWith('@container'))continue;
      if(header.startsWith('@')){const min=header.match(/min-width:\s*(\d+)px/),max=header.match(/max-width:\s*(\d+)px/);if((!min||width>=Number(min[1]))&&(!max||width<=Number(max[1]))&&!header.includes('prefers-color-scheme'))visit(body);}
      else rules.push({selectors:header.split(/,(?![^(]*\))/).map(s=>s.trim()),declarations:Object.fromEntries(body.split(';').filter(s=>s.includes(':')).map(s=>{const i=s.indexOf(':');return [s.slice(0,i).trim(),s.slice(i+1).trim()];}))});
    }
  };
  visit(source);return rules;
}
const computed=(rules,...selectors)=>Object.assign({},...rules.filter(r=>r.selectors.some(s=>selectors.includes(s))).map(r=>r.declarations));
const sectionOf=(html,id)=>{const start=html.indexOf(`<section class="wellness-measurement" id="${id}"`);assert.ok(start>=0,id);return html.slice(start,html.indexOf('</section>',start)+10);};
const withWeights=(data,n)=>{const first=data.weights[0];data.weights=Array.from({length:n},(_,i)=>({...first,id:'w-'+i,kg:84-i/2,occurred_at:new Date(Date.parse('2026-11-18T07:00:00Z')-i*86400000).toISOString()}));return data;};
const coach=(data,role='watch')=>followedShell(render.shell(renderWellness({...data,view_context:wellnessFixture(role).view_context},opts),'wellness'),wellnessFixture(role).view_context,[]);

test('Merge: the Wellness layout and the Settings/Replace key lines coexist in one tree',()=>{
  assert.equal(SHELL_VERSION,'intervals-brands-3');
  const wellness=css.indexOf('/* Wellness: the quick check-in'),settings=css.indexOf('.page-settings>.panel,.page-settings>.settings-shared,.page-settings>.settings-tab>.panel,.page-settings>.settings-tab>.settings-shared{'),replace=css.indexOf('.page-settings .api-keys .key-row-actions{');
  assert.ok(wellness>0&&settings>wellness&&replace>settings,'Wellness block, then Settings layout, then Replace key rules');
  const page=renderWellness(wellnessFixture(),opts);assert.match(page,/id="wellness-summary"/);assert.match(page,/id="wellness-history"/);
  const settingsPage=render.renderSettings(settingsFixFixture(),{now:SETTINGS_FIX_NOW});assert.match(settingsPage,/data-key-action="create">New key</);assert.match(settingsPage,/data-key-replace=/);
});
test('History rows keep Edit and Delete side by side on tablet and laptop, in both History columns',()=>{
  for(const width of [768,1000,1440]){
    const rules=activeRules(css,width),actions=computed(rules,'[data-compact-entry]>.row-actions','.wellness-history [data-compact-entry]>.row-actions');
    assert.equal(actions['max-width'],'none',width);assert.equal(actions['flex-wrap'],'nowrap',width);
    assert.match(computed(rules,'[data-compact-entry]>.row-actions')['max-width'],/calc\(100% - 372px\)/,'the shared cap elsewhere is unchanged');
  }
  // Every owner History row, Check-ins and Weight included, has its actions as the direct row child the rule targets.
  const history=renderWellness(withWeights(wellnessFixture(),5),opts).split('id="wellness-history"')[1];
  const rows=[...history.matchAll(/<article class="jab-row" data-compact-entry>[\s\S]*?<\/article>/g)].map(m=>m[0]);
  assert.ok(rows.length>=20);for(const row of rows)assert.match(row,/<\/div><div class="row-actions"><button[^>]*>(?:Edit|Manual correction)<\/button>(?:<button[^>]*>Delete<\/button>)?<\/div><\/article>$/);
});
test('Weight entries are a History list named Weight with its unit, right after Check-ins, and leave the Weight block',()=>{
  const data=withWeights(wellnessFixture(),5),page=renderWellness(data,opts),history=page.slice(page.indexOf('id="wellness-history"'));
  const order=['class="wellness-checkins"','id="wellness-weight-entries"','id="wellness-resting_hr"','id="wellness-hrv"','id="wellness-sleep_hours"'].map(s=>history.indexOf(s));
  assert.deepEqual([...order].sort((a,b)=>a-b),order);assert.ok(order[0]>0);
  const list=sectionOf(page,'wellness-weight-entries');
  assert.match(list,/^<section class="wellness-measurement" id="wellness-weight-entries" aria-labelledby="wellness-weight-entries-title"><h3 id="wellness-weight-entries-title">Weight <span class="measurement-unit">kg<\/span><\/h3>/);
  assert.equal((list.match(/<article class="jab-row" data-compact-entry>/g)||[]).length,5);
  assert.match(list,/<div class="list-remainder" id="wellness-weight-more" hidden>[\s\S]*<\/div><button type="button" class="disclosure-toggle" data-list-toggle="5" aria-controls="wellness-weight-more" aria-expanded="false">Show all 5<\/button>/);
  // The rows and their Edit and Delete are the Weight page's own; only the value is the row subject, as in the other History lists.
  const entries=renderWeightEntries(withEffectiveWeights(data),opts).replace(/<h3 class="log-value">([\s\S]*?)<\/h3>/g,'<p class="entry-subject">$1</p>').replaceAll('weight-entries-more','wellness-weight-more');
  assert.ok(entries.includes(list.slice(list.indexOf('<div class="entry-list-container">'),-'</section>'.length)),'same rows, actions and disclosure');
  assert.match(list,/data-log-edit="weight" data-id="w-0">Edit<\/button><button data-log-delete="weight" data-id="w-0">Delete<\/button>/);
  const weight=page.slice(page.indexOf('id="wellness-weight"'),page.indexOf('id="wellness-history"'));
  assert.doesNotMatch(weight,/weight-entries|data-log-edit|<h2>Entries<\/h2>/);assert.match(weight,/<div id="weight-chart" class="chart" tabindex="0" role="group"/);assert.match(weight,/id="weight-readout"/);
  // Outside Wellness the Weight page keeps its Entries; #weight still lands on Wellness.
  assert.match(renderWeight(data,opts),/<section class="panel weight-entries"><h2>Entries<\/h2>/);assert.equal(canonicalLogHash('#weight'),'#wellness');
  const pounds=withWeights(wellnessFixture(),2);pounds.settings.weight_unit='lb';
  assert.match(sectionOf(renderWellness(pounds,opts),'wellness-weight-entries'),/Weight <span class="measurement-unit">lb<\/span>[\s\S]*lb<\/span>/);
});
test('Weight in History: Edit opens the existing dialog; coaches see rows without log, edit or delete; empty keeps its text',async t=>{
  const data=withWeights(wellnessFixture(),5),previous={document:globalThis.document,now:Date.now};t.after(()=>{globalThis.document=previous.document;Date.now=previous.now;});
  Date.now=()=>WELLNESS_NOW;
  const form={listeners:{},values:{},addEventListener(n,fn){this.listeners[n]=fn;},querySelector:()=>null,querySelectorAll:()=>[]};
  const dialog={listeners:{},showModal(){this.open=true;},close(){this.open=false;},addEventListener(n,fn){this.listeners[n]=fn;},querySelector:s=>s==='form'?form:{}};
  globalThis.document={querySelector:s=>s==='#log-dialog'?dialog:null};
  const dialogRoot={innerHTML:'',querySelector:()=>dialog,contains:()=>true};
  const edit=sectionOf(renderWellness(data,opts),'wellness-weight-entries').match(/<button (data-log-edit="weight" data-id="w-1")>Edit<\/button>/);assert.ok(edit);
  assert.equal(await logsController.logClick({dataset:{logEdit:'weight',id:'w-1'}},{data,dialogRoot,canSubmit:()=>true,api:async()=>{},load:async()=>{},message:()=>{}}),true);
  assert.equal(dialog.open,true);assert.equal(dialogRoot.innerHTML,renderLogForm('weight',data,{item:data.weights[1],quick:false,now:WELLNESS_NOW}));
  for(const role of ['watch','planning']){
    const list=sectionOf(coach(data,role),'wellness-weight-entries');
    assert.equal((list.match(/<article class="jab-row" data-compact-entry>/g)||[]).length,5);
    assert.equal((list.match(/data-view-entry="weight"/g)||[]).length,5);assert.doesNotMatch(list,/data-log-(?:edit|delete|new)|data-metric-delete|>Delete</);
    assert.match(list,/>Show all 5<\/button>/);
  }
  const empty=renderWellness(wellnessFixture('empty'),opts);
  assert.match(sectionOf(empty,'wellness-weight-entries'),/<h3 id="wellness-weight-entries-title">Weight <span class="measurement-unit">kg<\/span><\/h3><div class="entry-list-container"><div class="entry-list"><p>No weights logged\.<\/p><\/div><\/div><\/section>$/);
});
test('Laptop History: Check-ins spans and four lists sit two by two; tablet and phone stay one column',()=>{
  for(const width of [390,768])assert.notEqual(computed(activeRules(css,width),'.wellness-history').display,'grid',width);
  for(const width of [1000,1440]){
    const rules=activeRules(css,width),grid=computed(rules,'.wellness-history');
    assert.equal(grid.display,'grid');assert.equal(grid['grid-template-columns'],'minmax(0,1fr) minmax(0,1.2fr)');
    assert.equal(computed(rules,'.wellness-history>.wellness-checkins')['grid-column'],'1/-1');
    for(const s of ['.wellness-history>.wellness-measurement'])assert.equal(computed(rules,s)['grid-column'],undefined,'measurement lists flow two by two');
  }
  const history=renderWellness(wellnessFixture(),opts).split('id="wellness-history"')[1];
  assert.deepEqual([...history.matchAll(/<(?:section|header) class="([^"]+)"(?: id="([^"]+)")?/g)].slice(0,6).map(m=>m[2]??m[1]),['page-heading','wellness-checkins','wellness-weight-entries','wellness-resting_hr','wellness-hrv','wellness-sleep_hours']);
});
test('Laptop Settings tabs: General sets Time and display beside Profile; Reminders has its own tab; 768 stays one column',()=>{
  const at768=activeRules(css,768);assert.notEqual(computed(at768,'.page-settings').display,'grid');assert.equal(computed(at768,'.page-settings>.settings-tab').display,undefined);
  for(const width of [1000,1440]){
    const rules=activeRules(css,width),grid=computed(rules,'.page-settings');
    assert.equal(grid.display,'grid');assert.equal(grid['grid-template-columns'],'minmax(0,1fr) minmax(0,1fr)');assert.equal(grid['grid-template-rows'],undefined);
    assert.equal(computed(rules,'.page-settings>.settings-tab').display,'contents','the open tab\'s sections are the page grid\'s items');
    assert.deepEqual(['settings-display','profile-panel','reminders-panel','settings-shared'].map(c=>computed(rules,'.page-settings>.settings-tab>*','.page-settings>.settings-tab>.'+c)['grid-column']),['auto','auto','1/-1','1/-1']);
    assert.equal(computed(rules,'.page-settings>.settings-tab>.panel','.page-settings>.settings-tab>.profile-panel')['margin-top'],'0','Profile top lines up with Time and display');
  }
  // A hidden tab stays hidden at every width, after the grid rule.
  for(const width of [390,768,1000,1440])assert.equal(computed(activeRules(css,width),'.page-settings>.settings-tab','.page-settings>.settings-tab[hidden]').display,'none',width);
  const html=render.renderSettings(settingsFixFixture(),{now:SETTINGS_FIX_NOW}),general=html.slice(0,html.indexOf('data-settings-tab="reminders"'));
  const at=['<header class="page-heading">','<div class="settings-tab" id="settings-tab-general" data-settings-tab="general">','<section class="panel settings-display">','<section class="panel profile-panel">','<h2>Install Peakfade</h2>'].map(s=>general.indexOf(s));
  assert.ok(at[0]===0&&at.every((n,i)=>i===0||n>at[i-1]),'heading, then General: Time and display, Profile, Install Peakfade, in reading order');
  assert.match(html,/<div class="settings-tab" id="settings-tab-reminders" data-settings-tab="reminders" hidden><section class="panel reminders-panel"[^>]*>/);
});
// The app's own router, run in the Node harness with a start hash.
function settingsApp(t,hash){
  const nodes={},location={hash},replaced=[],guide={tabIndex:0,scrolled:0,focused:0,scrollIntoView(o){this.scrolled++;this.block=o?.block;},focus(o){this.focused++;this.preventScroll=o?.preventScroll;}};
  const element=()=>({innerHTML:'',textContent:'',dataset:{},hidden:false,listeners:{},setAttribute(){},focus(){},scrollIntoView(){},contains(){return true;},addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);},querySelector(s){return s==='#api-connect-guide'&&this.innerHTML.includes('id="api-connect-guide"')?guide:null;},querySelectorAll(){return [];}});
  for(const id of ['#app','#dialog-root','#message'])nodes[id]=element();
  const document={querySelector:s=>nodes[s]??null,querySelectorAll:()=>[],addEventListener(){}};
  const previous=globalThis.document;globalThis.document=document;t.after(()=>globalThis.document=previous);
  const data={...calendarLogsFixture(),api_enabled:true};
  const context=createContext({...render,...dueUI,...chart,entryTime,setupUI,plannerUI,planner,logsUI,logsController,jabController,sessionUI,sourcesUI,DAY,BRAND:{name:'Peakfade'},location,document,
    history:{replaceState(state,title,url){replaced.push(url);location.hash=url;}},
    window:{PeakfadeTheme:{apply(){}},addEventListener(){}},Date:class extends Date{static now(){return FIXTURE_NOW;}},setInterval(){},clearInterval(){},setTimeout(){},clearTimeout(){},confirm:()=>true,
    fetch:async path=>Response.json(path==='/api/bootstrap'?structuredClone(data):{saved:true})});
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm,''),context);
  return {nodes,guide,replaced,location};
}
const settle=async app=>{for(let i=0;i<20&&!app.nodes['#app'].innerHTML;i++)await new Promise(setImmediate);await new Promise(setImmediate);};
test('Reconnect opens the connection guide on the Connections tab, brings it into view once and leaves #settings/connections behind',async t=>{
  assert.equal(CONNECT_GUIDE_ROUTE,'#settings/connect');assert.ok(read('../public/app.js').includes(`location.hash==='${CONNECT_GUIDE_ROUTE}'`),'app.js handles the same route');
  const data=settingsFixFixture(),keys=renderKeySettings(data.api_keys,data.settings,{now:SETTINGS_FIX_NOW});
  assert.match(keys,/<p class="fine"><a href="#settings\/connect">Reconnect<\/a> to allow Write or Delete\.<\/p>/);assert.doesNotMatch(keys,/href="#api-connect-guide"/);
  assert.equal(canonicalLogHash(CONNECT_GUIDE_ROUTE),CONNECT_GUIDE_ROUTE);
  const app=settingsApp(t,CONNECT_GUIDE_ROUTE);await settle(app);
  assert.match(app.nodes['#app'].innerHTML,/<h1>Settings<\/h1>/);assert.match(app.nodes['#app'].innerHTML,/<p id="api-connect-guide">To connect, add/);
  assert.match(app.nodes['#app'].innerHTML,/<div class="settings-tab" id="settings-tab-connections" data-settings-tab="connections">/);
  assert.deepEqual(app.replaced,['#settings/connections']);assert.equal(app.location.hash,'#settings/connections');
  assert.deepEqual({tabIndex:app.guide.tabIndex,scrolled:app.guide.scrolled,block:app.guide.block,focused:app.guide.focused,preventScroll:app.guide.preventScroll},{tabIndex:-1,scrolled:1,block:'start',focused:1,preventScroll:true});
  // Nearby cases: plain #settings neither jumps nor rewrites; the old bare id fell back to Overview.
  const plain=settingsApp(t,'#settings');await settle(plain);assert.match(plain.nodes['#app'].innerHTML,/<h1>Settings<\/h1>/);assert.deepEqual(plain.replaced,[]);assert.equal(plain.guide.focused,0);
  const old=settingsApp(t,'#api-connect-guide');await settle(old);assert.match(old.nodes['#app'].innerHTML,/<h1>Overview<\/h1>/);assert.equal(old.guide.focused,0);
});
test('Consent screen and What leaves Peakfade use the Whose data wording; consent choices are unchanged',()=>{
  const people=[{context:'self',label:'Your data'},{context:'coach:example',label:'Morgan · Watch only'}];
  const html=renderConsent({client_label:'Claude',client_host:'claude.ai',redirect_host:'claude.ai',scopes:['peakfade:read','peakfade:write'],selected:['self'],people,timezone:'Europe/Copenhagen',email:'alex@example.test',now:SETTINGS_FIX_NOW});
  assert.match(html,/<fieldset><legend>Whose data this connection can reach<\/legend><label class="oauth-check"><input type="checkbox" name="people" value="self" checked> <span>Your data<\/span><\/label><label class="oauth-check"><input type="checkbox" name="people" value="coach:example"> <span>Morgan · Watch only<\/span><\/label><\/fieldset><p class="fine">Your data, plus any coaching client who has allowed API\/AI access for you as their coach\. New clients are never added to a connection automatically\.<\/p>/);
  assert.ok(html.includes(`<p>${WHOSE_DATA_LEAVES}</p>`));assert.doesNotMatch(html,/People included|Only selected people|Only currently allowed people|New relationships/);
  assert.ok(PEOPLE_HELP.startsWith('Your data, plus any coaching client who has allowed API/AI access for you as their coach.'),'same opening as the key form help');
  const controls=[...html.matchAll(/<(?:input|button)\b([^>]*)>/g)].map(m=>m[1]).filter(a=>/\bname="/.test(a)).map(a=>a.match(/\bname="([^"]*)"/)[1]+'='+(a.match(/\bvalue="([^"]*)"/)?.[1]??'')+(/ checked/.test(a)?' checked':'')+(/ disabled/.test(a)?' disabled':''));
  assert.deepEqual(controls,['request_id=','csrf=','people=self checked','people=coach:example','can_read=1 checked','can_write=1','can_delete=1 disabled','expiry_date=','decision=deny','decision=allow']);
  const self=renderConsent({client_label:'Claude',client_host:'claude.ai',redirect_host:'claude.ai',scopes:['peakfade:read'],now:SETTINGS_FIX_NOW});assert.ok(!self.includes(WHOSE_DATA_LEAVES),'shown only when a coaching client is offered, as before');
  const data=settingsFixFixture(),keys=renderKeySettings(data.api_keys,data.settings,{now:SETTINGS_FIX_NOW});
  assert.ok(keys.includes(`<details><summary>What leaves Peakfade</summary><p>`)&&keys.includes(`<p>${WHOSE_DATA_LEAVES}</p></details>`));assert.doesNotMatch(keys,/Only selected people/);
});
test('Previews: Wellness pages carry the Weight list in History, and the 6 Settings fixes pages show Reconnect on Connections',()=>{
  const directory=new URL('../../preview/',import.meta.url),names=new Set(readdirSync(directory));
  for(const kind of WELLNESS_PAGE_KINDS)for(const width of [390,768,1440])for(const theme of ['light','dark']){
    const html=read(`../../preview/wellness-${kind}-${width}-${theme}.html`),body=html.slice(html.indexOf('<body>'));
    assert.ok(body.indexOf('class="wellness-checkins"')<body.indexOf('id="wellness-weight-entries"'),kind);assert.doesNotMatch(body,/class="panel weight-entries"/,kind);
  }
  assert.equal(SETTINGS_FIX_VARIANTS.length,6);
  for(const v of SETTINGS_FIX_VARIANTS){
    assert.ok(names.has(v.name+'.html'),v.name);const html=read(`../../preview/${v.name}.html`);
    assert.match(html,new RegExp(`--preview-width:${v.width}px`));assert.match(html,new RegExp(`data-theme="${v.theme}"`));
    assert.doesNotMatch(html,/<script\b|<form\b|\shref="[#/]|undefined|NaN/);assert.equal((html.match(/<h1\b/g)??[]).length,1);
    // Settings tabs: the page opens on Connections, where Reconnect is; Reminders has its own tab, hidden here.
    const shown=html.split('data-settings-tab="connections">')[1]?.split('data-settings-tab="account"')[0]??'';
    assert.match(shown,/<span data-preview-link>Reconnect<\/span> to allow Write or Delete\./);assert.match(html,/<span aria-current="page" data-preview-link>Connections<\/span>/);
    assert.match(html,/data-settings-tab="reminders" hidden><section class="panel reminders-panel"/);
    assert.match(html,/\.page-settings>\.settings-tab\[hidden\]\{(?:\/\*[^*]*\*\/)?display:none\}/);
  }
});
test('Check-ins in History use the full History width like the other lists, so their actions sit at the right edge',()=>{
  // The shared wide-list rule sizes lists to their rows inside a wide container; History lists opt out.
  assert.match(css,/@container entry-list \(min-width:801px\)\{\n    \.entry-list\{width:fit-content;max-width:min\(100%,800px\)\}/,'the shared rule itself is unchanged');
  assert.match(css,/\n\.wellness-checkins \.entry-list\{width:auto;max-width:none\}\n/);
  for(const width of [390,768,1000,1440]){
    const rules=activeRules(css,width),checkins=computed(rules,'.entry-list','.wellness-checkins .entry-list'),measurement=computed(rules,'.entry-list','.wellness-measurement .entry-list');
    assert.deepEqual([checkins.width,checkins['max-width']],['auto','none'],width);assert.deepEqual([checkins.width,checkins['max-width']],[measurement.width,measurement['max-width']],'same as the other History lists');
  }
  // Specificity beats the shared .entry-list rule inside the container query; only the Wellness History check-ins match.
  for(const html of [renderWellness(wellnessFixture(),opts),coach(wellnessFixture(),'watch'),coach(wellnessFixture(),'planning')]){
    const block=html.slice(html.indexOf('<section class="wellness-checkins">'));
    assert.match(block,/^<section class="wellness-checkins"><div class="checkin-history"><h3>Check-ins<\/h3><div class="entry-list-container"><div class="entry-list"><article class="jab-row" data-compact-entry>/);
    assert.match(block,/<div class="row-actions"><button [^>]*(?:data-log-edit|data-view-entry)="checkin"/);
  }
  for(const page of [render.renderHome(wellnessFixture(),opts),render.renderJabs(wellnessFixture(),opts)])assert.doesNotMatch(page,/wellness-checkins/,'Overview and Doses check-ins are not affected');
});
