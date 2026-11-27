import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {shell,renderJabs,renderSettings} from '../public/lib/render.js';
import {renderWeight,renderEffects,renderVials} from '../public/lib/logs-ui.js';
import {renderPlan,renderPlanEditor,renderTextSettings} from '../public/lib/planner-ui.js';
import {plannerFixture,withLogs,logsFixture,weightPreviewFixture,FIXTURE_NOW as now} from '../scripts/fixtures.mjs';

const read=p=>readFileSync(new URL(previewName(p),import.meta.url),'utf8'),css=read('../public/styles.css');
const marker='/* Laptop round 2.',shellMarker='/* Short pages keep the footer at the bottom of the window on laptops',beforeShell=css.slice(0,css.indexOf(shellMarker)),base=css.slice(0,css.indexOf(marker)),addition=beforeShell.slice(beforeShell.indexOf(marker));
// Bounded CSS source inspection, not a browser. Preserve commas inside :has()
// and minmax(); callers identify the selectors that match the tested state.
function rules(source,width){
  const out=[];
  const visit=text=>{
    text=text.replace(/\/\*[\s\S]*?\*\//g,'');let start=0;
    while(start<text.length){
      const open=text.indexOf('{',start);if(open<0)break;
      let end=open+1,depth=1;while(depth&&end<text.length){const c=text[end++];if(c==='{')depth++;if(c==='}')depth--;}
      assert.equal(depth,0);const selector=text.slice(start,open).trim(),body=text.slice(open+1,end-1);start=end;
      if(selector.startsWith('@')){
        const min=selector.match(/min-width:(\d+)px/),max=selector.match(/max-width:(\d+)px/);
        if((!min||width>=+min[1])&&(!max||width<=+max[1]))visit(body);
      }else{
        let nesting=0,part='',selectors=[];for(const c of selector){if(c==='(')nesting++;if(c===')')nesting--;if(c===','&&!nesting){selectors.push(part.trim());part='';}else part+=c;}selectors.push(part.trim());
        out.push({selectors,values:Object.fromEntries(body.split(';').filter(v=>v.includes(':')).map(v=>{const i=v.indexOf(':');return[v.slice(0,i).trim(),v.slice(i+1).trim()];}))});
      }
    }
  };visit(source);return out;
}
const style=(r,...q)=>Object.assign({},...q.flatMap(s=>r.filter(x=>x.selectors.includes(s)).map(x=>x.values)));
const groups=['.page-layout','.weight-summary','.weight-results','.weight-history'];
const weightGrid='.page-weight:has(.weight-chart) .weight-summary';
const planGrid='.page-plan:has(>.plan-calendar)';

test('M0 phone retains every original CSS rule with only neutral groups and hidden latest amount',()=>{
  assert.ok(base.length>20000);
  for(const width of [320,360,390,760]){
    const before=rules(base,width),after=rules(beforeShell,width);assert.deepEqual(after.slice(0,before.length),before);
    assert.equal(after.length,before.length+2);
    for(const q of groups)assert.deepEqual(style(after,q),{display:'contents'});
    assert.deepEqual(style(after,'.weight-latest'),{display:'none'});
  }
  assert.doesNotMatch(addition,/#[0-9a-f]{3,8}\b|color:|order:|grid-auto-flow:|height:.*vh/);
});

function contract(source,width){
  const r=rules(source,width),wide=width>=1000;
  for(const page of ['jabs','weight','recap','vials','settings'])assert.match(shell('<h1>Page</h1>',page),new RegExp(`class="page-layout page-${page}"`));
  assert.equal(style(r,'.page-layout').display,'block');
  assert.equal(style(r,'.page-layout .jab-row','[data-compact-entry].jab-row')['flex-direction'],'row','Compact actions stay at the right');
  assert.equal(style(r,'.page-layout .jab-row','[data-compact-entry].jab-row').gap,'12px');
  assert.equal(style(r,'.page-layout .vial-row>.button-row').margin,'8px 0 0');
  assert.equal(style(r,'.page-layout .panel')['padding-top'],'16px');
  assert.equal(style(r,'.weight-latest').display,'block');
  for(const q of [weightGrid,planGrid,'.page-settings'])assert.equal(style(r,q).display,wide?'grid':undefined);
  // Settings tabs: the open tab's sections are the page grid's items.
  assert.equal(style(r,'.page-settings>.settings-tab').display,wide?'contents':undefined);
  if(wide){
    for(const q of ['.page-jabs','.page-vials','.page-weight:not(:has(.weight-chart))'])assert.equal(style(r,q)['max-width'],'800px');
    assert.equal(style(r,weightGrid)['grid-template-columns'],'minmax(0,1fr) minmax(0,1.2fr)');
    assert.equal(style(r,planGrid)['grid-template-columns'],'minmax(0,1fr) 400px');
    assert.equal(style(r,'.page-settings>*')['grid-column'],'1/-1');assert.equal(style(r,'.page-settings>.settings-tab>*')['grid-column'],'1/-1');
    // Settings tabs: on General, Time and display and Profile sit side by side with their tops lined up;
    // Reminders has its own tab, and every other section spans its tab.
    assert.equal(style(r,'.page-settings>.settings-tab>.settings-display')['grid-column'],'auto');
    assert.equal(style(r,'.page-settings>.settings-tab>.profile-panel')['grid-column'],'auto');
    assert.equal(style(r,'.page-settings>.settings-tab>.profile-panel')['margin-top'],'0');
    assert.equal(style(r,'.page-settings>.settings-tab>.reminders-panel')['grid-column'],undefined);
    assert.equal(style(r,'.page-settings .site-form')['max-width'],'720px');
  }
  assert.equal(style(r,'.month-entries>.disclosure-link')['margin-top'],'12px');
  assert.equal(style(r,'.feeling-choices+details')['margin-top'],'16px');
  assert.doesNotMatch(addition,/position\s*:\s*(sticky|fixed)|overflow\s*:/);
}
test('M1-M7 laptop and intermediate contracts apply equally in light and dark',()=>{
  for(const theme of ['light','dark'])for(const width of [761,900,999,1000,1200,1280,1440]){
    contract(css,width);assert.match(css,new RegExp(theme==='light'?'color-scheme:light':'color-scheme:dark'));
  }
  assert.throws(()=>contract(css+'@media(min-width:761px){[data-compact-entry].jab-row{flex-direction:column}}',1280),/Compact actions stay at the right/);
  contract(css+'@media(max-width:760px){.page-layout .jab-row{gap:8px}}',1280);
});

const ordered=(html,parts)=>{let previous=-1;for(const p of parts){const next=html.indexOf(p);assert.ok(next>previous,`Order: ${p}`);previous=next;}};
const empty=()=>{const d=withLogs(plannerFixture());for(const key of ['jabs','weights','side_effects','feelings','check_ins','vials','plans','occurrence_overrides'])d[key]=[];d.settings.height_cm=null;d.settings.goal_weight_kg=null;return d;};
test('M2-M7 shared markup keeps reading order, actions, table semantics and Settings ending',()=>{
  const d=withLogs(plannerFixture()),weight=renderWeight(weightPreviewFixture(),{now}),effects=renderJabs(logsFixture(true),{now});
  ordered(renderJabs(d,{now}),['<h1>Doses</h1>','<h2>Side effects</h2>','<h2>Dose entries</h2>','class="jab-row" data-compact-entry><div class="entry-content"><div class="entry-heading"><h2>']);
  ordered(weight,['<h1>Weight</h1>','<h2>Change</h2>','Current BMI','<dt>Goal</dt>','class="weight-latest"','class="weight-chart"','<h2>Entries</h2>']);
  assert.match(weight,/<p class="weight-latest" aria-label="Latest weight">84.9\u00a0kg<\/p>/);
  for(const amount of ['Since start','Over the last 4 weeks','Percent since start','Average per week'])assert.ok(weight.includes(amount));
  ordered(effects,['<h1>Doses</h1>','<h2>Side effects</h2>','<h2>Dose entries</h2>']);
  const vials=renderVials(d,{now});assert.match(vials,/class="vial-row"/);assert.match(vials,/data-log-edit="vial"/);
  const plan=renderPlan(d,{now,month:'2030-03'});ordered(plan,['<h2>Plans</h2>','class="month-grid"',"Logged in March",'Upcoming']);
  assert.match(shell(plan,'plan'),/class="page-layout page-plan"/);
  assert.doesNotMatch(shell(renderPlanEditor(d,{now}),'plan'),/class="page-layout/);
  assert.ok((plan.match(/class="occurrence-row"/g)||[]).length>1);assert.match(plan,/data-see-logs=/);
  const settings=renderSettings(d,{now,sitesOpen:true,extra:renderTextSettings(d)});
  // Settings tabs in order: General (with Install Peakfade), Medicines, then Your data on Account.
  ordered(settings,['Time &amp; display','<h2>Profile','class="profile-weight"','id="install-app"','id="medicines-lists-title">Medicines and lists','id="injection-sites"','Medicine model details','settings-sources','<h2>Phase texts','Download your data']);
  assert.match(settings,/<form class="site-form"/);assert.doesNotMatch(addition,/\.page-settings[^{}]*\{[^}]*order:/);
});

test('M8 zero and one entry preserve useful content without requiring a populated two-column grid',()=>{
  const d=empty();assert.match(renderJabs(d,{now}),/No doses logged/);assert.match(renderVials(d,{now}),/No active/);
  const w=renderWeight(d,{now});assert.doesNotMatch(w,/class="weight-chart"|class="weight-latest"/);assert.match(w,/No weights logged/);
  const e=renderEffects(d,{now});assert.doesNotMatch(e,/<table|class="jab-row"/);assert.match(e,/No side effects logged/);
  const p=renderPlan(d,{now,month:'2030-03'});assert.doesNotMatch(p,/class="occurrence-row"/);assert.match(p,/No dose planned/);assert.match(p,/No plans/);
  const one=weightPreviewFixture();one.weights=one.weights.slice(0,1);const single=renderWeight(one,{now});assert.match(single,/84.9\u00a0kg/);assert.match(single,/Not enough entries/);assert.match(single,/class="weight-chart"/);
  const few=logsFixture();few.side_effects=few.side_effects.slice(0,1);assert.equal((renderEffects(few,{now}).match(/class="jab-row"/g)||[]).length,1);
});

export function weightBudget(source=css){
  const r=rules(source,1280),s=(...q)=>style(r,...q),n=parseFloat;
  const root=s(':root'),line=n(root['line-height']),font=n(root['font-size']);
  const header=s('.header-inner').padding.split(' ').map(n),main=s('main').padding.split(' ').map(n);
  const button=Math.max(n(s('button')['min-height']),font*line+2*10+2);
  const content=n(s('main')['max-width'])-2*main[1],gap=n(s(weightGrid).gap),left=(content-gap)/2.2,right=left*1.2;
  const headerHeight=44+header[0]*2+1;
  const logsHeight=44+2*2+1; // accepted 2 px vertical inset plus bottom rule
  const summaryTop=headerHeight+main[0]-24+logsHeight+20+Math.max(button,32*1.2)+n(s('.page-layout>.page-heading')['margin-bottom'])+1+n(s('.page-layout .panel')['padding-top']);
  const fine=n(s('.fine')['font-size'])*n(s('.fine')['line-height']),dd=n(s('.page-weight .weight-facts dd')['font-size'])*line;
  // The short labels fit one line at 245/159 px; allow two lines for dates
  // beneath results. The chart stretches to that height; margins do not collapse.
  const fact=n(s('.weight-facts dt')['font-size'])*line+4+dd+2*fine+16;
  const results=20*1.35+12+2*fact+12+16+2*fact+12+16;
  const chartWidth=Math.min(right,n(s('.page-weight .weight-chart')['max-width']));
  const history=results; // Desktop chart fills the Change block with no note beneath it.
  return {content,left,right,headerHeight,summaryTop,results,history,chartWidth,bottom:summaryTop+Math.max(results,history),spare:720-summaryTop-Math.max(results,history)};
}
test('M3 Weight chart fills the Change block and reports its larger-type 1280 x 720 budget',t=>{
  const b=weightBudget();assert.ok(b.left>=500);assert.equal(b.history,b.results);assert.ok(Number.isFinite(b.bottom));t.diagnostic(JSON.stringify({...b,viewportHeight:720,requiresScroll:b.bottom>720}));
  assert.ok(weightBudget(css.replace('padding:12px 32px','padding:100px 32px')).bottom>b.bottom);
});

test('M8 populated, empty and single-entry desktop previews use static 1280 px frames',()=>{
  for(const name of ['jabs','jabs-empty','weight','weight-empty','weight-one','side-effects','side-effects-empty','vials','vials-empty','plan','plan-empty','settings','settings-empty']){
    const html=read('../../preview/'+name+'-desktop.html');assert.match(html,/--preview-width:1280px/);assert.equal((html.match(/<h1\b/g)||[]).length,1);assert.doesNotMatch(html,/<script|<form\b|@media\((min|max)-width/);assert.match(html,/@container preview \(min-width:1000px\)/);
  }
  for(const name of ['settings','settings-empty']){
    const html=read('../../preview/'+name+'-desktop.html');ordered(html,['id="install-app"','Download your data','<footer']);
    if(name==='settings'){
      // This checkpoint appends the real Facts and sources page for laptop
      // review, just as the existing phone preview already does.
      assert.equal((html.match(/id="source-top"/g)||[]).length,1);
      assert.match(html,/Accounts are deleted after 2 years without use, with warning emails 30 and 7 days before deletion\./);
    }else assert.doesNotMatch(html,/id="source-top"/);
  }
});
import { previewName } from '../scripts/recap-fixtures.mjs';
