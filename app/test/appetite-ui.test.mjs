import test from 'node:test';
import { renderWellness } from '../public/lib/wellness.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appetiteFixture, FIXTURE_NOW, logsFixture } from '../scripts/fixtures.mjs';
import { renderHome, renderJabs } from '../public/lib/render.js';
import { renderFeelings, renderAllLogs, calendarLogDays, calendarLogMarks, calendarLogLabel, LOG_MARKS, renderWeight, renderWeightChart, renderEffects, exportSettings, renderDeleteDialog } from '../public/lib/logs-ui.js';
import { allLogEntries, logPage, LOG_FILTERS, cycleGrid, sideEffectDays, yourLogs } from '../public/lib/logs.js';
import { logClick } from '../public/lib/logs-controller.js';
import { renderPhases } from '../public/lib/planner-ui.js';
import { renderSources } from '../public/lib/sources.js';
import { renderSupport } from '../public/lib/support-ui.js';
const opts={now:FIXTURE_NOW};
const css=readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8');
test('check-ins retain three optional Hunger and Cravings choices, with timed and copied history',()=>{
  const data=appetiteFixture(),html=renderFeelings(data,opts);
  for(const kind of ['hunger','cravings']){
    const buttons=[...html.matchAll(new RegExp('<button[^>]+data-checkin="'+kind+'"[^>]*>[^<]+</button>','g'))].map(m=>m[0]);
    assert.equal(buttons.length,3);assert.deepEqual(buttons.map(b=>b.match(/data-rating="([^"]+)"/)[1]),['none','some','strong']);assert.equal(buttons.filter(b=>b.includes('aria-pressed="true"')).length,1);
    for(const render of [renderHome,renderWellness])assert.ok(render(data,opts).includes('data-checkin="'+kind+'"'));
  }
  assert.doesNotMatch(html,/type="time"|textarea|craving.type|sweet|salty/);
  const history=renderFeelings(data,{...opts,history:true});assert.match(history,/Time not set/);assert.match(history,/<h3>Check-ins<\/h3>/);assert.match(history,/data-log-edit="checkin"/);
  const empty=renderFeelings({...data,check_ins:[]},{...opts,history:true});assert.doesNotMatch(empty,/aria-pressed="true"/);assert.match(empty,/Nothing logged yet/);
});
test('one-tap controller sets, changes and clears only the selected row with stable request references',async()=>{
  const data=appetiteFixture(),calls=[],messages=[];let loads=0;
  const context={data,now:()=>FIXTURE_NOW,api:async(...args)=>calls.push(args),load:async()=>{loads++;},message:m=>messages.push(m),canSubmit:()=>true};
  for(const [kind,value,expected] of [['hunger','none','none'],['hunger','some',null],['cravings','some','some'],['cravings','strong',null]]){
    const button={dataset:{checkin:kind,rating:value},disabled:false};
    assert.equal(await logClick(button,context),true);assert.equal(button.disabled,false);
    const [path,method,{request_id,...payload}]=calls.at(-1);assert.equal(path,'check-ins');assert.equal(method,'POST');assert.match(request_id,/^[0-9a-f-]{36}$/);assert.deepEqual(payload,{mode:'quick',[kind]:expected});
  }
  assert.equal(loads,4);assert.deepEqual(messages,Array(4).fill('Check-in saved.'));
  const button={dataset:{checkin:'hunger',rating:'some'},disabled:false};
  await logClick(button,{...context,canSubmit:()=>false});assert.equal(calls.length,4);
  const before=structuredClone(data);await assert.rejects(logClick(button,{...context,api:async()=>{throw new Error('synthetic');}}),/synthetic/);assert.equal(button.disabled,false);assert.deepEqual(data,before);
  let release;const one=logClick(button,{...context,api:()=>new Promise(resolve=>{release=resolve;})});assert.equal(button.disabled,true);await logClick(button,context);assert.equal(calls.length,4);release();await one;
});
test('single check-in rows, optional-value filters and four calendar types retain unknown local dates',()=>{
  const data=appetiteFixture();data.settings.timezone='America/Los_Angeles';
  const rows=allLogEntries(data,opts).filter(row=>row.kind==='checkin');
  assert.equal(rows.length,data.check_ins.length);assert.ok(rows.filter(row=>row.item.time_not_set).every(row=>row.at===null&&row.day===row.item.local_date));
  for(const kind of ['hunger','cravings','readiness']){
    assert.ok(LOG_FILTERS.some(([key])=>key===kind));const filtered=logPage(data,{...opts,filter:kind}).groups.flatMap(g=>g.entries);
    assert.ok(filtered.length);assert.ok(filtered.every(row=>row.kind==='checkin'&&row.item[kind]!=null));
    const html=renderAllLogs(data,{...opts,filter:kind});assert.match(html,/data-log-kind="checkin"/);assert.match(html,/data-log-edit="checkin"/);assert.doesNotMatch(html,/data-log-kind="(?:jab|weight|effect)"/);
  }
  assert.deepEqual(LOG_MARKS.map(mark=>mark.kind),['jab','weight','effect','checkin']);assert.equal(new Set(LOG_MARKS.map(m=>m.shape)).size,4);
  const counts=calendarLogDays(appetiteFixture(),opts).get('2030-03-14');assert.equal(counts.checkin,3);assert.match(calendarLogLabel(counts),/3 check-ins/);assert.match(calendarLogMarks(counts),/data-log-mark="checkin"/);
});
test('Hunger, Cravings and Readiness never change Watch, Tip, phases or Your logs',()=>{
  const data=appetiteFixture(),without={...data,check_ins:data.check_ins.map(row=>({...row,hunger:null,cravings:null,readiness:null}))};
  assert.deepEqual(sideEffectDays(data,opts),sideEffectDays(without,opts));assert.equal(renderPhases(data,FIXTURE_NOW),renderPhases(without,FIXTURE_NOW));
  for(let day=0;day<8;day++)assert.deepEqual(yourLogs(data,'semaglutide',day,FIXTURE_NOW),yourLogs(without,'semaglutide',day,FIXTURE_NOW));
});
test('Goal fills the next stats position with retained fact links, optional height, units and empty states',()=>{
  for(const height of [180,null])for(const unit of ['kg','lb']){
    const data=appetiteFixture();Object.assign(data.settings,{height_cm:height,weight_unit:unit});
    const html=renderWeight(data,opts),grids=[...html.matchAll(/<dl class="weight-facts[^>]*>[\s\S]*?<\/dl>/g)].map(m=>m[0]);
    const grid=height?grids[1]:grids[0];assert.match(grid,/<div class="weight-goal"><dt>Goal<\/dt><dd>/);assert.ok(grid.indexOf('class="weight-goal"')>grid.indexOf(height?'BMI change':'Average per week'));
    assert.match(grid,/#sources\/weight-goal/);assert.match(grid,/to go/);assert.doesNotMatch(html,/goal-fact/);
    const chart=renderWeightChart(data,opts);data.settings.goal_weight_kg=null;assert.equal(renderWeightChart(data,opts),chart);assert.doesNotMatch(renderWeight(data,opts),/class="weight-goal"/);
    data.settings.goal_weight_kg=400;assert.match(renderWeight(data,opts),/Goal reached/);data.weights=[];assert.match(renderWeight(data,opts),/class="weight-goal"[\s\S]*?Not enough entries/);
  }
});
test('entry headings group value and full timestamp while retaining zones, notes, sources and actions',()=>{
  const data=appetiteFixture();data.weights[0].source='Synthetic import';data.weights[0].notes='Keep weight note';data.jabs[0].notes='Keep jab note';data.side_effects[0].notes='Keep effect note';
  for(const [render,kind,note] of [[renderWeight,'weight','Keep weight note'],[renderJabs,'jab','Keep jab note'],[renderEffects,'effect','Keep effect note']]){
    const html=render(data,opts);assert.match(html,/<div class="entry-heading"><h[23][^>]*>[\s\S]*?<\/h[23]><p class="entry-date">/);
    assert.ok(html.includes(`data-entry-zone="${kind}"`));assert.ok(html.includes(note));assert.match(html,/<div class="row-actions"><button[^>]*>Edit<\/button><button[^>]*>Delete<\/button>/);
  }
  assert.match(renderWeight(data,opts),/Synthetic import/);
  assert.match(css,/\.entry-heading\{display:contents\}/);assert.match(css,/@media\(max-width:760px\)\{\s*\.entry-heading\{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px/);
  const rule=css.match(/\.entry-heading>h2[^}]+\}/)[0];assert.match(rule,/min-width:0;max-width:100%;overflow-wrap:anywhere/);assert.doesNotMatch(rule,/nowrap|hidden|ellipsis/);assert.match(css,/button\{[^}]*min-height:44px/);assert.match(css,/\.zone-button\{min-height:44px/);
});
test('new colours contrast in both themes and compact controls/marks have bounded phone widths',()=>{
  const lum=hex=>hex.match(/\w\w/g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
  for(const theme of ['light','dark']){
    const palette=css.match(theme==='light'?/:root\{color-scheme:light;([^}]+)\}/:/:root\[data-theme="dark"\]\{([^}]+)\}/)[1];
    const colors=Object.fromEntries([...palette.matchAll(/(--[\w-]+):#([a-f0-9]{6})/g)].map(m=>[m[1],m[2]]));
    for(const kind of ['hunger','cravings']){
      const color=colors['--log-'+kind];assert.ok(color);assert.ok(['--accent','--log-weight','--log-effect','--log-feeling'].every(key=>colors[key]!==color));
      for(const bg of ['--paper','--control','--hover']){const [a,b]=[lum(color),lum(colors[bg])].sort((a,b)=>b-a);assert.ok((a+.05)/(b+.05)>=4.5,`${theme} ${kind} ${bg}`);}
    }
    assert.notEqual(colors['--log-hunger'],colors['--log-cravings']);
  }
  assert.match(css,/\.daily-rating\{display:grid;grid-template-columns:66px minmax\(0,1fr\);gap:8px/);
  for(const width of [360,364,390]){
    const available=width-40,button=(available-66-8-2*6)/3;
    assert.ok(button>=68);assert.ok(3*7+2*2<available/7-8,'All six marks fit two rows within a calendar cell');
  }
  assert.match(css,/\.daily-rating \.feeling-choices button\{flex:1;min-width:0;padding:7px 6px;font-size:14px/);
});
test('data download, deletion wording, plain rating fact and truthful support copy confirmation',()=>{
  assert.match(exportSettings(),/check-ins.csv" download>Check-ins · CSV/);
  // Round 5 part 2a (134c): the check-in labels Mood and Energy.
  for(const type of ['entries','account'])assert.match(renderDeleteDialog(type),/Mood, Hunger, Cravings and Energy/);
  const source=renderSources(appetiteFixture());assert.match(source,/Mood, Hunger, Cravings and Energy are your own ratings\./);assert.match(source,/Recap counts each distinct answer on each calendar day/);
  assert.ok(source.indexOf('id="source-your-data"')<source.indexOf('<h3>Check-ins</h3>'));
  for(const [state,copy] of [['sent',false],['failed',false],['sending',true]])assert.doesNotMatch(renderSupport('a@example.test',{saved:{email_state:state,copy_sent:copy},error:''}),/A copy was sent/);
  const sent=renderSupport('<a@example.test>',{saved:{email_state:'sent',copy_sent:true},error:''});assert.match(sent,/A copy was sent to &lt;a@example.test&gt;\./);assert.doesNotMatch(sent,/<a@example/);
});
test('new preview matrix uses the shared views at 360/364/390 px, both themes and desktop',()=>{
  const read=name=>readFileSync(new URL(previewName(`../../preview/${name}.html`),import.meta.url),'utf8');
  for(const page of ['weight','jabs','side-effects'])for(const width of [360,364,390])for(const theme of ['light','dark']){
    const html=read(`${page}-entries-${width}-${theme}`);assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));assert.match(html,/<div class="entry-heading">/);assert.match(html,/class="row-actions"/);assert.doesNotMatch(html,/<script|<form\b|@media\((min|max)-width/);
    if(page==='weight')assert.match(html,/<div class="weight-goal"><dt>Goal/);
  }
  for(const name of ['checkin-overview-phone-light','checkin-overview-phone-dark','checkin-overview-desktop','wellness-owner-390-light','wellness-owner-390-dark']){
    const html=read(name);assert.equal((html.match(/data-checkin="hunger"/g)||[]).length,3);assert.equal((html.match(/data-checkin="cravings"/g)||[]).length,3);
    if(name.startsWith('wellness-')){assert.match(html,/<div class="checkin-history"><h3>Check-ins<\/h3>/);}
  }
  for(const name of ['appetite-all-logs-phone-light','appetite-all-logs-phone-dark','appetite-all-logs-desktop']){const html=read(name);assert.match(html,/data-log-kind="checkin"/);assert.match(html,/Hunger: Some/);assert.match(html,/Cravings: Strong/);}
  for(const theme of ['light','dark'])assert.match(read(`recap-week-heavy-360-${theme}`),/Counts can overlap/);
  assert.match(read('weight-goal-no-height-phone'),/class="weight-goal"/);assert.doesNotMatch(read('weight-goal-no-height-phone'),/<dt>Current BMI/);assert.match(read('weight-goal-desktop'),/--preview-width:1280px/);
  assert.match(read('settings-your-data-phone'),/Check-ins · CSV/);assert.match(read('support-sent-phone'),/A copy was sent to alex@example.test\./);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
