import test from 'node:test';
import { renderWellness } from '../public/lib/wellness.js';
import * as logsController from '../public/lib/logs-controller.js';
import { i18nOf } from '../public/lib/i18n/labels.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderPlan,orderedPlans} from '../public/lib/planner-ui.js';

import {renderHome,renderJabs,renderSettings} from '../public/lib/render.js';
import {renderCheckIns,renderCheckInHistory} from '../public/lib/check-ins-ui.js';
import {sideEffectDays} from '../public/lib/logs.js';
import {round8Fixture,ROUND8_NOW as now,ROUND8_VARIANTS} from '../scripts/entries-round8-fixtures.mjs';
import {formatReviewPreview} from '../scripts/preview-format.mjs';
import {ROUND5_VARIANTS,ROW_ACTION_VARIANTS} from '../scripts/entries-round5-fixtures.mjs';
import {ROUND7_VARIANTS} from '../scripts/entries-round7-fixtures.mjs';
const read=p=>readFileSync(new URL(previewName(p),import.meta.url),'utf8'),css=read('../public/styles.css'),opts={now,month:'2026-11'};
const plansSection=html=>html.match(/<section class="panel plan-plans">[\s\S]*?<\/section>/)[0];
const rowIds=html=>[...plansSection(html).matchAll(/<button data-plan-edit="([^"]+)"/g)].map(m=>m[1]);
function mediaBlock(source,width){return source.match(new RegExp('@media\\(min-width:'+width+'px\\)\\{\\n  \\.page-jabs[\\s\\S]*?\\n\\}'))?.[0];}
test('K/L: phone reading order is Plans, calendar with logged list, Upcoming; existing laptop breakpoint places columns',()=>{
  const html=renderPlan(round8Fixture(),opts);
  const order=['<h2>Plans</h2>','class="month-grid"','class="month-entries"','<h2>Upcoming</h2>'].map(s=>html.indexOf(s));
  assert.ok(order.every((v,i)=>v>=0&&(!i||v>order[i-1])));
  assert.equal((html.match(/class="panel plan-upcoming"/g)||[]).length,1);
  const block=mediaBlock(css,1000);assert.ok(block);
  assert.match(block,/\.page-plan:has\(>\.plan-calendar\)\{display:grid;grid-template-columns:minmax\(0,1fr\) 400px;column-gap:32px;align-items:start\}/);
  assert.match(block,/\.page-plan>\.plan-calendar\{grid-column:1;grid-row:2\}/);
  assert.match(block,/\.page-plan>\.plan-plans\{grid-column:2;grid-row:2\}/);
  assert.match(block,/\.page-plan>\.plan-upcoming\{grid-column:1;grid-row:3\}/);
  assert.doesNotMatch(css.replace(block,''),/\.page-plan>\.plan-(calendar|plans|upcoming)\{/);
  assert.equal(mediaBlock(css.replace(block,block.replace('min-width:1000px','min-width:760px')),1000),undefined);
  assert.match(css,/\.plans-list>\.plan-row\{display:block;padding-block:12px\}/);
  assert.match(css,/\.plan-row>\.button-row\{flex-wrap:wrap;justify-content:flex-start;align-items:center;margin:12px 0 0\}/);
  assert.match(css,/\.plan-row>\.button-row>button\{white-space:nowrap\}/);
});
test('M: soonest future planned dose orders plans, with expired plans last and no input mutation',()=>{
  const data=round8Fixture(),before=structuredClone(data);
  assert.deepEqual(orderedPlans(data,now).map(p=>p.id),['soonest','second','third','later','ended']);
  assert.deepEqual(rowIds(renderPlan(data,opts)),['soonest','second','third','later']);
  assert.deepEqual(data,before);
});
test('M: skipped, done, moved, exact-now and far-future slots sort by their actual planned instant',()=>{
  const data=round8Fixture('plans-one'),p=data.plans[0];
  data.plans=[
    {...p,id:'only-skipped',dates:['2026-11-14']},
    {...p,id:'far',dates:['2130-01-01']},
    {...p,id:'done',dates:['2026-11-15']},
    {...p,id:'moved',dates:['2026-10-03']},
    {...p,id:'now',dates:['2026-11-14'],local_time:'12:00'},
    {...p,id:'tomorrow',dates:['2026-11-15']},
  ];
  data.occurrence_overrides=[
    {plan_id:'only-skipped',original_date:'2026-11-14',status:'skipped'},
    {plan_id:'done',original_date:'2026-11-15',status:'done'},
    {plan_id:'moved',original_date:'2026-10-03',status:'planned',scheduled_at:'2026-11-14T12:00:00Z'},
  ];
  assert.deepEqual(orderedPlans(data,now).map(p=>p.id),['now','moved','tomorrow','far','only-skipped','done']);
});
test('M: recurring schedules honor limits, revisions and linked history without an Upcoming horizon cutoff',()=>{
  const data=round8Fixture('plans-one'),p=data.plans[0];
  data.plans=[
    {...p,id:'limited',rule:'interval',interval_days:7,start_date:'2026-10-01',max_count:1},
    {...p,id:'far-recurring',rule:'interval',interval_days:90,start_date:'2130-01-01'},
    {...p,id:'past',valid_until_at:'2026-11-01T00:00:00Z'},
    {...p,id:'replacement',replaces_id:'parent',rule:'weekdays',weekdays:[0,6],start_date:'2026-11-14'},
    {...p,id:'parent',active:0},
    {...p,id:'other',dates:['2026-11-15'],local_time:'09:00'},
  ];
  data.occurrence_overrides=[{plan_id:'parent',original_date:'2026-11-14',status:'done'}];
  assert.deepEqual(orderedPlans(data,now).map(p=>p.id),['other','replacement','far-recurring','limited','past','parent']);
});
test('M: CSS caps use one DOM list, 3 on phone and laptop; disclosure appears only above each cap',()=>{
  const phone=css.match(/\.plans-list:not\(:has\(>\[data-plans-all\]\[aria-expanded="true"\]\)\)>\.plan-row:nth-of-type\(n\+(\d+)\)\{display:none\}/);
  const laptop=css.match(/\.plans-list:not\(:has\(>\[data-plans-all\]\[aria-expanded="true"\]\)\)>\.plan-row:nth-of-type\(-n\+(\d+)\)\{display:block\}/);
  assert.equal(Number(phone?.[1]),4);assert.equal(Number(laptop?.[1]),3);
  const desktop=css.slice(css.indexOf('@media(min-width:761px){\n  [data-compact-entry].occurrence-row:has'));
  assert.ok(desktop.includes(laptop[0]));assert.match(desktop,/\.plans-list:not\(\.has-more-laptop\)>\[data-plans-all\]\{display:none\}/);
  for(const total of [0,1,2,3,4,5]){
    const data=round8Fixture();data.plans=data.plans.slice(0,total);
    const section=plansSection(renderPlan(data,opts));
    assert.equal((section.match(/class="occurrence-row plan-row"/g)||[]).length,total);
    assert.equal(section.includes('data-plans-all='),total>3);
    assert.equal(section.includes('has-more-laptop'),total>3);
    if(total>3)assert.match(section,new RegExp(`aria-expanded="false">Show all ${total}</button>`));
    else if(!total)assert.match(section,/<p>No plans\.<\/p>/);
    // Expected CSS visibility through repeated resizing, with the same DOM.
    for(const width of [364,1440,760,761,390,1280]){
      const cap=width<=760?Number(phone[1])-1:Number(laptop[1]);
      assert.equal(Math.min(total,cap),Math.min(total,3));
      assert.equal(total>cap,total>3);
    }
  }
});
test('M: Show all toggles only disclosure state and text, without rerender, viewport state or API writes',()=>{
  const source=read('../public/app.js'),body=source.match(/if\(button.hasAttribute\('data-plans-all'\)\)\{([^\n]+)\}/)[1];
  assert.doesNotMatch(body,/draw\(|api\(|innerHTML|matchMedia|innerWidth/);
  const focus=[];const button={focus:options=>focus.push(['focus',options]),scrollIntoView:options=>focus.push(['scroll',options]),dataset:{plansAll:'5'},expanded:'false',getAttribute(){return this.expanded;},setAttribute(key,value){assert.equal(key,'aria-expanded');this.expanded=value;}};
  // i18n-4-1: the words come from the data's translator (i18nOf(data)), English here.
  const toggle=new Function('button','logsController','i18nOf','data',body);
  toggle(button,logsController,i18nOf,null);assert.equal(button.expanded,'true');assert.equal(button.textContent,'Show fewer');
  toggle(button,logsController,i18nOf,null);assert.equal(button.expanded,'false');assert.equal(button.textContent,'Show all 5');
  assert.deepEqual(focus,[['focus',{preventScroll:true}],['scroll',{block:'nearest',inline:'nearest'}],['focus',{preventScroll:true}],['scroll',{block:'nearest',inline:'nearest'}]]);
});
test('N: only wide laptop panels add 16 px before history and symmetric 18 px summary spacing',()=>{
  const block=css.match(/@media\(min-width:761px\)\{\n  \.checkin-panel\[data-checkin-layout="wide"\][\s\S]*?\n\}/)[0];
  assert.match(block,/\.page-layout \.checkin-panel\[data-checkin-layout="wide"\]:has\(>details\)\{padding-bottom:0\}/);
  assert.match(block,/\.checkin-panel\[data-checkin-layout="wide"\]>details\{margin-top:16px;padding:18px 0\}/);
  const data=round8Fixture('jabs'),jabs=renderWellness(data,opts),history=renderCheckIns(data,{...opts,history:true});
  const panel=html=>html.match(/<section class="feeling-panel checkin-panel"[\s\S]*?<\/section>/)[0];
  // Wellness layout 1: the panel leads without history; the shared history markup follows in History.
  assert.equal(panel(jabs),renderCheckIns(data,opts));assert.equal(panel(history),panel(jabs).replace(/<\/section>$/,renderCheckInHistory(data,opts)+'</section>'));
  assert.match(jabs,/<div class="checkin-history"><h3>Check-ins<\/h3>/);
  assert.doesNotMatch(renderHome(data,opts),/data-checkin-layout="wide"/);
  assert.doesNotMatch(css.replace(block,''),/data-checkin-layout="wide"[^{}]*\{[^}]*margin-top:16px/);
});
test('O: Settings custom-effects section contains add and preserves active/archived rows',()=>{
  for(const kind of ['effects-none','effects-two']){
    const data=round8Fixture(kind),html=renderSettings(data,opts),section=html.split('<section class="panel own-effects">')[1];
    assert.ok(section);assert.doesNotMatch(html,/Your effect list/);
    assert.match(section,/^<details id="custom-effects"><summary class="disclosure-toggle">Custom effects \(\d+\)<\/summary><p class="fine">Side effects you added yourself\. Archiving keeps your history\.<\/p><form class="new-effect" data-form="effect-type"><label>Add new effect<input name="name" required maxlength="80"><\/label><button>Add effect<\/button><\/form>/);
    assert.ok(section.includes('Archiving keeps your history.'));
    assert.equal((section.match(/>Rename<\/button>/g)||[]).length,kind==='effects-two'?2:0);
    if(kind==='effects-two'){assert.match(section,/>Dry mouth<\/h3>/);assert.match(section,/>Restless sleep<\/h3>/);assert.match(section,/<span class="pill">Archived/);}
    assert.match(renderJabs(data,opts),/data-log-new="effect">Log side effect/);
  }
  const rules=css.slice(css.indexOf('@media(min-width:761px){\n  [data-compact-entry].occurrence-row:has'));
  assert.match(rules,/\.own-effects \.new-effect\{display:flex;align-items:flex-end;gap:12px\}/);
  assert.match(rules,/\.own-effects \.new-effect>label\{flex:1;min-width:0;margin:0\}/);
});
test('K-P: all 28 requested pages use the real renderers, both themes, declared widths and no scripts',()=>{
  assert.equal(ROUND8_VARIANTS.length,28);
  for(const {name,width,theme,kind}of ROUND8_VARIANTS){
    const html=read(`../../preview/${name}.html`),body=html.slice(html.indexOf('<body>'));
    assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));
    assert.doesNotMatch(html,/<script\b|<link\b|<form\b|@import/);
    if(kind.startsWith('plans')){
      assert.equal((body.match(/class="occurrence-row plan-row"/g)||[]).length,kind==='plans-one'?1:5);
      assert.equal(body.includes('Show all 5'),kind==='plans-five');
      assert.ok(body.indexOf('<h2>Plans')<body.indexOf('class="month-grid"'));
      assert.ok(body.indexOf('class="month-entries"')<body.indexOf('<h2>Upcoming'));
    }else if(kind==='jabs'){assert.doesNotMatch(body,/data-checkin-layout="wide"/);assert.match(body,/<h2>Dose entries<\/h2>/);}
    else{assert.doesNotMatch(body,/own-effects|Your own effects/);assert.match(body,/<h1>Doses<\/h1>/);assert.match(body,/>Manage custom effects<\/span>/);}
  }
});
test('K-P packaging: added families reproduce from full CSS with identical bodies and only unused rules removed',()=>{
  const fullCss=read('../../preview/home-desktop.html').match(/<style>([\s\S]*?)<\/style>/)[1];
  let saved=0;
  for(const {name}of [...ROUND5_VARIANTS,...ROW_ACTION_VARIANTS,...ROUND7_VARIANTS,...ROUND8_VARIANTS]){
    const html=read(`../../preview/${name}.html`),full=html.replace(/<style>[\s\S]*?<\/style>/,`<style>${fullCss}</style>`);
    assert.equal(formatReviewPreview(full,{requiredTokens:true}),html,name);
    assert.equal(full.slice(full.indexOf('<body>')),html.slice(html.indexOf('<body>')));
    saved+=Buffer.byteLength(formatReviewPreview(full))-Buffer.byteLength(html);
  }
  assert.ok(saved>(ROUND5_VARIANTS.length+ROW_ACTION_VARIANTS.length+ROUND7_VARIANTS.length+ROUND8_VARIANTS.length)*2000,`retained added files must save at least 2 KB per page on average; saved ${saved}`);
});
test('K-P packaging: descendant pruning requires absent mandatory tokens; functional and escaped selectors remain',()=>{
  const html='<html><style>.present .absent{color:red}.present>#missing{color:red}.present:not(.absent){color:blue}:is(.absent,.present) .child{margin:1px}.present:has(.absent){margin:2px}.present[data-label=".absent"]{margin:3px}.present\\:special .absent{margin:4px}</style><body><div class="present" data-label=".absent"><p class="child">Keep text</p></div></body></html>';
  const result=formatReviewPreview(html,{requiredTokens:true});
  assert.doesNotMatch(result,/color:red/);
  for(const value of ['color:blue','margin:1px','margin:2px','margin:3px','margin:4px'])assert.ok(result.includes(value));
  assert.equal(result.slice(result.indexOf('<body>')),html.slice(html.indexOf('<body>')));
  const nearby=formatReviewPreview(html.replace('class="child"','class="child absent" id="missing"'),{requiredTokens:true});
  assert.equal((nearby.match(/color:red/g)||[]).length,2,'present descendant classes and IDs must retain their rules');
  assert.equal(formatReviewPreview(result,{requiredTokens:true}),result);
  const themes='<html data-theme="light"><style>:root[data-theme="dark"]{color:red}@media(prefers-color-scheme:dark){:root:not([data-theme="light"]){color:red}}[data-missing]{color:red}[data-present]{color:blue}:is([data-missing],.present){margin:1px}</style><body><div data-present class="present"></div></body></html>';
  const light=formatReviewPreview(themes,{requiredTokens:true});assert.doesNotMatch(light,/color:red/);assert.match(light,/color:blue/);assert.match(light,/margin:1px/);
  const dark=formatReviewPreview(themes.replace('<html data-theme="light">','<html data-theme="dark">').replace('data-present class','data-present data-missing class'),{requiredTokens:true});
  assert.equal((dark.match(/color:red/g)||[]).length,3,'matching theme and present attribute selectors survive');
  assert.match(formatReviewPreview('<html><style>details[open]>summary{color:blue}</style><body><details><summary>Show all</summary>Text</details></body></html>',{requiredTokens:true}),/details\[open\]>summary\{color:blue\}/,'native details may open without JavaScript');
});
import { previewName } from '../scripts/recap-fixtures.mjs';
