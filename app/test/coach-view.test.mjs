import test from 'node:test';
import { renderWellness } from '../public/lib/wellness.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as view from '../public/lib/coach-view.js';
import { modeBar, selector } from '../public/lib/view-mode.js';
import { shell, renderHome, renderJabs, renderSettings } from '../public/lib/render.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderAllLogs, renderWeight, renderEffects, renderVials, renderFeelings } from '../public/lib/logs-ui.js';
import { renderPlan, renderPlanEditor } from '../public/lib/planner-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderSources } from '../public/lib/sources.js';
import { SHELL_PATHS, SHELL_VERSION } from '../public/lib/shell-cache.js';
import { appetiteFixture, dueMatchedFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { siteName } from '../public/lib/i18n/labels.js';
const context={id:'coach:11111111-1111-4111-8111-111111111111',shared_name:'Alex',coach_rename:'Alex, running group',picker_code:'K4P8',role:'watch',link_version:1,subject_revision:0,checked_at:FIXTURE_NOW};
const forbidden=/<form\b|data-(?:action="(?:log|plan-new)|(?:edit|delete|log-edit|log-new|feeling|appetite|entry-zone|plan-edit|plan-replace|plan-end|plan-delete|occurrence|coach-medication|coach-taxonomy|vial-status|link-jabs|delete-data|sign-out|install-app)=)|href="(?:\/api\/|#(?:support|invitations)|#plan\/new)/;
// Replace from date is the existing plan-edit revision variant. No planning
// button is exempted outside Plan; denied operations still match after removal.
const allowedPlanButtons=/<button\b(?=[^>]*(?:data-action="plan-new"|data-plan-(?:edit|replace|end)="|data-occ-action="(?:move|skip|reset)"|data-coach-(?:medication|taxonomy)="))[^>]*>[\s\S]*?<\/button>/g;
test('every shared page and day dialog retains health facts while owner mutations and forbidden mutations are absent',()=>{
  const d=appetiteFixture();d.view_context=context;d.jabs[0].notes='Complete shared note';
  const opts={now:FIXTURE_NOW,month:'2030-03'},pages=[['home',renderHome],['jabs',renderJabs],['all-entries',renderAllLogs],['wellness',renderWellness],['recap',renderRecap],['vials',renderVials],['plan',renderPlan],['sources',renderSources]];
  for(const role of ['watch','planning'])for(const [page,render] of pages){
    d.view_context={...context,role};
    const html=view.followedShell(shell(render(d,opts),page),d.view_context,[],false,page==='plan'?d:null);
    assert.doesNotMatch(role==='planning'&&page==='plan'?html.replace(allowedPlanButtons,''):html,forbidden,role+' '+page);assert.match(html,/aria-label="Coach mode · Alex, running group · K4P8"/);assert.match(html,/role-line/);assert.match(html,/Back to my data/);
    if(role==='planning'&&page==='plan')for(const control of ['data-action="plan-new"','data-plan-edit=','data-plan-end=','data-occ-action="move"','data-occ-action="skip"'])assert.ok(html.includes(control),control);
  }
  assert.match('<button data-occurrence="x" data-occ-action="taken">Log</button>'.replace(allowedPlanButtons,''),forbidden);
  const jabs=view.readOnlyMarkup(renderJabs(d,opts));for(const j of d.jabs.filter(j=>j.notes))assert.ok(jabs.includes(j.notes),j.notes);
  assert.match(jabs,/data-view-entry="jab"/);assert.doesNotMatch(jabs,/data-view-entry="checkin"/);assert.match(view.readOnlyMarkup(renderWellness(d,opts)),/data-view-entry="checkin"/);assert.doesNotMatch(jabs,/Tap a selected|How do you feel/);
  assert.doesNotMatch(view.readOnlyMarkup(renderDayView(d,'2030-03-13',opts)),forbidden);
  assert.doesNotMatch(view.readOnlyMarkup(renderPlanEditor(d,opts)),/<form\b|<input\b|<textarea\b/);
  assert.doesNotMatch(view.readOnlyMarkup(renderSettings(d,opts)),forbidden);
  const detail=view.detail(d,'jab',d.jabs[0].id);assert.match(detail,/Alex, running group · K4P8/);assert.match(detail,/Date/);assert.match(detail,/Notes/);assert.doesNotMatch(detail,forbidden);
  // Round 5 part 2a (135a): a default site shows its catalog name (the navel names), not the stored one.
  const refs=renderSettings(d);for(const row of d.sites)assert.ok(refs.includes(siteName(row)),siteName(row));for(const row of d.effect_types)assert.ok(refs.includes(row.name));
  const overview=view.readOnlyMarkup(renderHome(d,opts));assert.match(overview,/<div class="home-weight"><p class="weight-now"[^>]*>[^<]+<\/p><p class="weight-context fine">[^<]+<\/p><span class="home-weight-label fine">Weight<\/span>/);assert.doesNotMatch(overview,/Log weight/);
});
test('shared plan history uses readable calendar dates and only the person\'s used, custom or overridden models',()=>{
  const d=appetiteFixture();d.jabs=[{brand_id:'ozempic'}];
  d.plans=[{...d.plans[0],substance_id:null,medication_id:'mounjaro',start_date:'2030-03-10',end_date:'2031-01-01',dates:['2030-03-12'],steps:[{from_date:'2030-03-14',dose:.8}],timezone:'America/Los_Angeles'}];
  d.substances.find(s=>s.id==='retatrutide').overridden=true;
  d.substances.push({id:'custom-usage',name:'Custom usage',custom:true,route:'By mouth',halfLife:null,tmax:null,F:null,source:'User-entered'});
  const html=view.planDetails(d);assert.doesNotMatch(html,/<h2>Medications/);
  const meds=renderSettings(d);for(const name of ['Semaglutide','Tirzepatide','Retatrutide','Custom usage'])assert.ok(meds.includes(name));
  for(const date of ['10 Mar 2030','1 Jan 2031','12 Mar 2030','14 Mar 2030'])assert.ok(html.includes(date),date);
  assert.doesNotMatch(html,/2030-03-10|2031-01-01|2030-03-12|2030-03-14/);
  const empty=view.planDetails({...d,jabs:[],plans:[],substances:d.substances.filter(s=>!s.custom&&!s.overridden)});
  assert.doesNotMatch(empty,/<summary>/);
});
test('shared check-ins retain all four ratings and recap facts, omit due actions and remove the Support footer separator',()=>{
  for(const role of ['watch','planning']){
    const d=appetiteFixture();d.view_context={...context,role};
    for(const render of [renderHome,renderWellness,renderAllLogs,renderRecap]){
      const html=view.followedShell(shell(render(d,{now:FIXTURE_NOW}),'home'),d.view_context,[]);
      assert.doesNotMatch(html,/due-card-slot|class="due-card|data-due-|data-checkin-(?:field|choice)|data-log-new=|>Support<|<span><\/span>/);
      assert.match(html,/Energy/);
    }
    const row=d.check_ins.find(r=>r.occurred_at),detail=view.detail(d,'checkin',row.id);
    for(const label of ['Mood','Hunger','Cravings','Energy'])assert.ok(detail.includes(label));
    assert.doesNotMatch(detail,/<form|data-log-edit|data-log-delete/);
  }
});
test('coach Overview shares polished lines, weight and phase notes with a compact read-only check-in block',()=>{
  const css=readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8');
  assert.match(css,/\.checkin-panel \.readonly-rating\{padding:0\}/);
  for(const role of ['watch','planning']){
    const d=dueMatchedFixture();d.view_context={...context,role};
    for(const chartWidth of [320,350,1136]){
      const html=view.followedShell(shell(renderHome(d,{now:FIXTURE_NOW,chartWidth}),'home'),d.view_context,[]);
      assert.doesNotMatch(html,/due-card-slot|class="due-card|data-due-|Was that it\?|Logged ·|data-checkin=|data-rating=|data-log-new=|Tap a selected|Log an earlier/);
      assert.match(html,/<p class="last-jab-line"><span class="jab-summary-unit">Last dose:/);assert.doesNotMatch(html,/View doses|checkin-graph|data-checkin-summary/);
      assert.match(html,/<div class="next-plans"><p><span class="jab-summary-unit"><strong><a[^>]+>Next dose:/);
      assert.match(html,/<div class="home-weight"><p class="weight-now"[^>]*>72.1\u00a0kg<\/p><p class="weight-context fine">[^<]+<\/p><span class="home-weight-label fine">Weight<\/span>/);
      // 405c: a personal Tip, when there is one, sits between All phases and the notes.
      assert.match(html,/<\/details>\s*(?:<dl class="phase-texts phase-tip">(?:(?!<\/dl>)[\s\S])*<\/dl>\s*)?<div class="phase-notes"><p class="fine">Day 0 is the dose day/);
      assert.match(html,/<section class="feeling-panel checkin-panel"[^>]+><h2 id="feeling-title">Latest check-in<\/h2><div class="checkin-controls">/);
      for(const label of ['Mood','Hunger','Cravings','Energy'])assert.ok(html.includes('<span>'+label+'</span><span class="readonly-rating">'));
    }
  }
  const owner=renderHome(dueMatchedFixture(),{now:FIXTURE_NOW});
  assert.doesNotMatch(owner,/shared-checkin|readonly-rating/);assert.match(owner,/Was that it\?|Yes, that was it/);
});
test('shared Plan identity and added history and references stay inside its page column',()=>{
  const d=appetiteFixture();d.view_context=context;
  const links=[{id:context.id.slice(6),...context}],html=view.followedShell(shell(renderPlan(d,{now:FIXTURE_NOW,month:'2030-03'}),'plan'),context,links,false,d);
  assert.match(html,/<section class="panel plan-history">/);assert.doesNotMatch(html,/Sites and side-effect names|data-coach-taxonomy/);
  assert.doesNotMatch(html,/<section class="panel (?:planning-tools|shared-references)">|<section[^>]*>\s*<\/section>/);
  const stack=[];
  for(const match of html.matchAll(/<(\/?)(div|section|aside|details|header|main|footer)\b([^>]*)>/g)){
    if(match[1]){assert.equal(stack.pop()?.tag,match[2]);continue;}
    if(/class="panel plan-history/.test(match[3]))assert.ok(stack.some(n=>n.attrs.includes('page-layout page-plan')),match[0]);
    stack.push({tag:match[2],attrs:match[3]});
  }
  assert.equal(stack.length,0);
});
test('presentation allowlist denies a new write control while retaining a nearby view control and escaping notes',()=>{
  assert.equal(view.readOnlyMarkup('<button data-future-write="yes">Write</button><button data-range="1m">Month</button>'),'<button data-range="1m">Month</button>');
  assert.equal(view.readOnlyMarkup('<button data-entry-zone="jab" data-id="1">CET</button>'),'<span>CET</span>');
  assert.equal(view.readOnlyMarkup('<a href="#plan/2030-03-15">Next dose</a>'),'<a href="#plan" data-view-plan="2030-03-15">Next dose</a>');
  const d=appetiteFixture();d.view_context=context;d.jabs[0].notes='<button data-action="log">Injected</button>';
  assert.match(view.detail(d,'jab',d.jabs[0].id),/&lt;button/);
  assert.doesNotMatch(view.detail(d,'jab',d.jabs[0].id),/<button data-action="log"/);
  assert.doesNotMatch(view.readOnlyMarkup(renderFeelings(d,{now:FIXTURE_NOW})),/data-appetite=|data-feeling=|aria-describedby="appetite-clear-hint"/);
});
test('picker uses stable links, sorts effective names then codes, puts self first and renders rename/shared name once',()=>{
  assert.equal(modeBar(),'');
  const links=[{id:'b',shared_name:'Sam',picker_code:'R9M3'},{id:'a',shared_name:'Sam',picker_code:'A2F6'},{id:'c',shared_name:'Zulu',coach_rename:'Alex',picker_code:'K4P8',can_plan:1}];
  const html=selector({links,selected:'coach:c',busy:true});
  assert.deepEqual([...html.matchAll(/data-view-select="([^"]+)"/g)].map(m=>m[1]),['self','coach:c','coach:a','coach:b']);
  assert.equal((html.match(/Shared as Zulu/g)??[]).length,1);assert.equal((html.match(/ disabled/g)??[]).length,4);
  assert.doesNotMatch(selector({links:[{...links[0],shared_name:'<img src=x>'}]}),/<img/);
  assert.equal(view.readPage('settings'),true);
  for(const page of ['settings/sites','support','invitations','plan/new','delete-account'])assert.equal(view.readPage(page),false,page);
  for(const state of ['loading','unavailable','connect'])assert.doesNotMatch(view.neutral(state),/Alex|K4P8|notes|settings|support|api\//);
  assert.doesNotMatch(view.coverView(),/Alex|K4P8|settings|support|api\//);
  for(const state of ['loading','unavailable','connect']){const html=view.neutral(state);assert.match(html,/<header class="sidebar">.*Peakfade/);assert.doesNotMatch(html,/<nav|href=/);}
  assert.match(view.neutral('connect'),/Check your connection, then try again\./);assert.match(view.neutral('connect'),/class="primary" data-view-retry/);
  assert.match(view.neutral('unavailable'),/This person may have stopped sharing, or you left\./);assert.match(view.neutral('unavailable'),/class="primary" data-view-self/);
  assert.match(view.coverView(),/Checking access…/);assert.doesNotMatch(view.coverView(),/class="empty|Connect to check access/);
});
test('coach modules are nonpersonal shell assets; cache policy still excludes all context-bearing API URLs',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');for(const path of ['/lib/coach-context.js','/lib/coach-view.js','/lib/coach-history.js'])assert.ok(SHELL_PATHS.includes(path));
  assert.ok(!SHELL_PATHS.some(path=>/\/api(?:\/|$)|coach:|K4P8/.test(path)));
  for(const file of ['coach-context.js','coach-view.js','coach-history.js'])assert.doesNotMatch(readFileSync(new URL(previewName('../public/lib/'+file),import.meta.url),'utf8'),/localStorage|sessionStorage|indexedDB|cache\.put|history\.(?:replaceState|pushState)|location\./);
});
test('28 shared previews cover roles, phone widths, lifecycle states, details, laptop and dark mode without active operations',()=>{
  const names=[...['watch','planning'].flatMap(role=>['home','logs','plan'].flatMap(page=>[360,390].map(w=>`coach-read-${role}-${page}-${w}`))),...['picker','loading','unavailable','connect','cover','switch','detail'].flatMap(state=>[360,390].map(w=>`coach-view-${state}-${w}`)),'coach-read-planning-plan-laptop','coach-read-watch-home-dark'];
  for(const name of names){
    const html=readFileSync(new URL(previewName('../../preview/'+name+'.html'),import.meta.url),'utf8');
    assert.doesNotMatch(html,/<script|<form\b|href="[#/]|<link/);assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    if(name.includes('coach-read')){assert.match(html,/Alex, running group · K4P8/);assert.match(html,/<title>[^<]*K4P8/);assert.doesNotMatch(html,/data-(?:log-new|delete)=/);if(!name.includes('-planning-'))assert.doesNotMatch(html,/data-plan-edit=/);}
    if(name.includes('view-picker')){assert.match(html,/<h1>Overview<\/h1>/);assert.match(html,/Alex, running group · K4P8/);assert.match(html,/<dialog id="mode-selector" class="mode-selector static-dialog" open/);assert.equal((html.match(/id="mode-selector-title"/g)??[]).length,1);}
    if(name.includes('view-cover'))assert.match(html,/<div class="static-overlay"><dialog[^>]+>.*Checking access…/);
  }
});

test('entries merge keeps shared Plans columns, disclosure, text and only existing planning actions',()=>{
  const css=readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8');
  assert.doesNotMatch(css,/shared-plan-summary/);
  for(const role of ['watch','planning']){
    const d=appetiteFixture();d.view_context={...context,role};d.plans=[d.plans[0],{...d.plans[0],id:'second-plan'}];
    const links=[{...context,id:context.id.slice(6)}],html=view.followedShell(shell(renderPlan(d,{now:FIXTURE_NOW,month:'2030-03'}),'plan'),d.view_context,links,false,d);
    const order=['class="mode-bar mode-coach"','<h1>Plan</h1>','class="panel plan-plans"','class="panel plan-calendar"','Logged in March','class="panel plan-upcoming"'].map(s=>html.indexOf(s));
    assert.ok(order.every((n,i)=>n>=0&&(!i||n>order[i-1])));
    assert.doesNotMatch(html,/data-plans-all=/);assert.doesNotMatch(html,/Week of|data-occ-action="taken"|data-plan-delete=/);
    assert.equal(view.viewAction({hasAttribute:name=>name==='data-plans-all',dataset:{}}),true);
    if(role==='planning'){assert.match(html,/data-plan-edit=/);assert.match(html,/data-plan-end=/);}
    else{assert.doesNotMatch(html,/data-plan-edit=|data-plan-end=/);assert.match(html,/<span class="plan-laptop-zone">CET<\/span>/);}
    const logs=view.readOnlyMarkup(renderAllLogs(d,{now:FIXTURE_NOW}));
    assert.match(logs,/<button type="button" class="log-entry" data-compact-entry data-view-entry=/);
  }
});
test('entries owner effect controls remain absent from both coach roles while name-only planning tools survive',()=>{
  const d=appetiteFixture();d.effect_types.push({id:'own-new',name:'Own symptom',active:1,builtin:0});
  const owner=renderJabs(d,{now:FIXTURE_NOW});
  assert.match(owner,/data-log-new="effect"/);for(const marker of ['data-form="effect-type"','data-effect-rename=','data-effect-status='])assert.ok(renderSettings(d,{now:FIXTURE_NOW}).includes(marker));
  for(const role of ['watch','planning']){
    d.view_context={...context,role};
    const html=view.followedShell(shell(renderJabs(d,{now:FIXTURE_NOW}),'jabs'),d.view_context,[]);
    assert.doesNotMatch(html,/own-effects|Your own effects|Own symptom/);assert.doesNotMatch(html,/<form|data-effect-(?:rename|status|cancel|add)|data-log-new=|data-log-delete=/);
    const plan=view.followedShell(shell(renderPlan(d,{now:FIXTURE_NOW}),'plan'),d.view_context,[],false,d);
    assert.doesNotMatch(plan,/Sites and side-effect names|Own symptom/);
    const tools=renderSettings(d);assert.match(tools,/Own symptom/);assert.equal(tools.includes('data-coach-taxonomy="effects"'),role==='planning');
    if(role==='planning'){const dialog=view.taxonomyDialog(d,'effects');assert.match(dialog,/name="name"/);assert.doesNotMatch(dialog,/name="active"|name="severity"/);}
  }
});

test('followed Doses omits the entire own-effects section with empty or populated lists',()=>{
  for(const ownCount of [0,2]){
    const d=appetiteFixture();d.effect_types=d.effect_types.filter(t=>t.builtin);
    for(let i=0;i<ownCount;i++)d.effect_types.push({id:'own-'+i,name:'Own symptom '+i,builtin:0,active:i});
    const owner=renderJabs(d,{now:FIXTURE_NOW});
    assert.doesNotMatch(owner,/own-effects/);assert.match(renderSettings(d,{now:FIXTURE_NOW}),/<details id="custom-effects"><summary class="disclosure-toggle">Custom effects/);
    for(const role of ['watch','planning']){
      d.view_context={...context,role};
      const html=view.readOnlyMarkup(renderJabs(d,{now:FIXTURE_NOW}));
      assert.doesNotMatch(html,/own-effects|Your own effects|data-form="effect-type"/);
      assert.match(html,/<h1>Doses<\/h1>/);assert.doesNotMatch(html,/Which days after a dose/);
    }
    delete d.view_context;assert.equal(renderJabs(d,{now:FIXTURE_NOW}),owner);
  }
});


// Bounded source cascade, not browser geometry. Callers provide exact matching
// selectors in specificity order, as in the existing laptop layout checks.
function sharedRules(source,width,theme) {
  const rules=[];
  const visit=text=>{
    text=text.replace(/\/\*[\s\S]*?\*\//g,'');
    let start=0;
    while(start<text.length){
      const open=text.indexOf('{',start);if(open<0)break;
      let end=open+1,depth=1;
      while(depth&&end<text.length){const c=text[end++];if(c==='{')depth++;if(c==='}')depth--;}
      assert.equal(depth,0,'Balanced CSS');
      const selector=text.slice(start,open).trim(),body=text.slice(open+1,end-1);start=end;
      if(selector.startsWith('@')){
        const min=selector.match(/min-width:\s*(\d+)px/),max=selector.match(/max-width:\s*(\d+)px/);
        if((!min||width>=Number(min[1]))&&(!max||width<=Number(max[1]))&&(!selector.includes('prefers-color-scheme:dark')||theme==='dark'))visit(body);
      }else rules.push({selectors:selector.split(',').map(s=>s.trim()),declarations:Object.fromEntries(body.split(';').filter(s=>s.includes(':')).map(s=>{const i=s.indexOf(':');return [s.slice(0,i).trim(),s.slice(i+1).trim()];}))});
    }
  };
  visit(source);return (...selectors)=>Object.assign({},...selectors.flatMap(selector=>rules.filter(r=>r.selectors.includes(selector)).map(r=>r.declarations)));
}
function compactSharedRows(css,width,theme) {
  const style=sharedRules(css,width,theme),row=style('.daily-rating','.checkin-panel .daily-rating'),value=style('.readonly-rating','.checkin-panel .readonly-rating');
  assert.equal(row['grid-template-columns'],'74px minmax(0,1fr)');assert.equal(row.gap,'8px');assert.equal(value.padding,'0');
}
test('followed Overview and Wellness share compact read-only rows at both breakpoints and in both themes',()=>{
  const css=readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8');
  for(const width of [360,390,760,761,1280,1440])for(const theme of ['light','dark'])compactSharedRows(css,width,theme);
  assert.throws(()=>compactSharedRows(css.replace('.checkin-panel .readonly-rating{padding:0}','.checkin-panel .readonly-rating{padding:10px 0}'),1280,'light'));
  for(const role of ['watch','planning'])for(const render of [renderHome,renderWellness]){
    const d=appetiteFixture();d.view_context={...context,role};
    const html=view.readOnlyMarkup(render(d,{now:FIXTURE_NOW}));
    assert.match(html,/<section class="feeling-panel checkin-panel"[^>]+><h2 id="feeling-title">Latest check-in<\/h2><div class="checkin-controls">/);
    assert.equal((html.match(/class="readonly-rating"/g)||[]).length,4);
    assert.doesNotMatch(html,/data-checkin-(?:field|choice)|data-feeling=|data-appetite=/);
  }
});
test('followed Wellness check-in history has equal disclosure padding without extra panel padding below',()=>{
  const css=readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8');
  for(const width of [390,760,761,1280,1440])for(const theme of ['light','dark']){
    const style=sharedRules(css,width,theme);
    assert.equal(style('.list-remainder:not([hidden])').display,'contents');
  }
  for(const role of ['watch','planning']){
    const d=appetiteFixture();d.view_context={...context,role};
    assert.match(view.readOnlyMarkup(renderWellness(d,{now:FIXTURE_NOW})),/<div class="checkin-history"><h3>Check-ins<\/h3>/);
    assert.doesNotMatch(view.readOnlyMarkup(renderHome(d,{now:FIXTURE_NOW})),/class="checkin-history"/);
  }
});
import { previewName } from '../scripts/recap-fixtures.mjs';

// dose-text-1 (Glemway/CagriSema step 4, PLAN CP5), with the switch on as in CP3 and CP4 (test/combination-fixture.mjs).
import { combinationAccount, COMBO_NOW, NBSP } from './combination-fixture.mjs';
import { historyPanel } from '../public/lib/coach-history.js';
test('dose-text-1: a coach sees a combination dose as on the pen, its substances in the entry detail, and the pair in change history',async t=>{
  const a=await combinationAccount(t),now=COMBO_NOW,data={...a.data,view_context:context};
  const detail=id=>view.detail(data,'jab',a.ids[id],{staticOpen:true});
  assert.ok(detail('glemway').includes(`<dt>Dose</dt><dd class="notes">1.7${NBSP}mg/1.7${NBSP}mg<ul class="entry-details muted dose-parts"><li>Semaglutide 1.7${NBSP}mg</li><li>Cagrilintide 1.7${NBSP}mg</li></ul></dd>`));
  assert.ok(detail('cagrisema').includes(`<dd class="notes">1${NBSP}mg/1${NBSP}mg<ul class="entry-details muted dose-parts"><li>Semaglutide 1${NBSP}mg</li>`));
  assert.ok(detail('wegovy').includes(`<dt>Dose</dt><dd class="notes">2.4${NBSP}mg</dd>`),'another medicine is unchanged');assert.doesNotMatch(detail('wegovy'),/dose-parts/);
  // The coach's Doses list and day view read the same.
  assert.ok(view.readOnlyMarkup(renderJabs(data,{now})).includes(`<h2>Glemway <span class="pill">1.7${NBSP}mg/1.7${NBSP}mg</span></h2>`));
  assert.ok(renderDayView(data,'2026-11-30',{now}).includes(`Semaglutide 1.7${NBSP}mg<br>Cagrilintide 1.7${NBSP}mg`));
  // Change history: the server's own plan events, and dose edits in the shape it records them (server/change-history.js:
  // a dose's brand, substance, dose, time and zone). Each names its pair; a plan's dose and later doses too.
  const edit=id=>{const j=a.jab(id),facts={brand_id:j.brand_id,custom_id:null,substance_id:j.substance_id,dose:j.dose,occurred_at:j.occurred_at,timezone:j.timezone};
    return {id:'edit-'+id,request_id:'request-'+id,actor_kind:'owner',actor_ref:'',occurred_at:now,action:'edited',entity_kind:'doses',entity_id:j.id,purged:0,attribution:'You',actor:{code:'you'},
      identity_json:JSON.stringify(facts),before_json:JSON.stringify(facts),after_json:JSON.stringify({...facts,dose:2})};};
  const events=[...(await a.call('coach-changes?limit=20')).data.events,...['glemway','cagrisema','wegovy'].map(edit)],panel=historyPanel({...data,change_history:{events}});
  assert.match(panel,new RegExp(`<p class="change-identity">Glemway 1\\.7${NBSP}mg/1\\.7${NBSP}mg, Every 7 days at 12:30, from 1 Dec 2026</p>`));
  assert.match(panel,new RegExp(`<p class="change-identity">Glemway 1\\.7${NBSP}mg/1\\.7${NBSP}mg, 30 Nov 2026, 09:00</p>`));
  assert.match(panel,new RegExp(`<p class="change-identity">CagriSema 1${NBSP}mg/1${NBSP}mg, 23 Nov 2026, 09:00</p>`));
  assert.match(panel,new RegExp(`<p class="change-identity">Wegovy 2\\.4${NBSP}mg, 16 Nov 2026, 09:00</p>`),'another medicine is unchanged');
  assert.match(panel,new RegExp(`<p class="change-identity">Wegovy 2\\.4${NBSP}mg, Every 7 days at 12:45, from 1 Dec 2026</p>`));
  // A dose field is the pair under a name that says the unit; later doses carry theirs.
  for(const dd of ['1.7/1.7','2/2','1/1','2.4','2'])assert.ok(panel.includes(`<dd class="notes">${dd}</dd>`),dd);
  assert.ok(panel.includes(`<dd class="notes">15 Dec 2026: 2.4${NBSP}mg/2.4${NBSP}mg</dd>`));
  assert.doesNotMatch(panel,/2\.4\/2\.4(?! )|(?<![\d.])3[.,]4(?!\d)/);
});
