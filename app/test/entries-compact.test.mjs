import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderJabs } from '../public/lib/render.js';
import { renderWeightEntries, renderEffects, renderAllLogs, renderLogRow } from '../public/lib/logs-ui.js';
import { renderPlan, renderMonthEntries, renderAllPhases } from '../public/lib/planner-ui.js';
import { renderCheckIns } from '../public/lib/check-ins-ui.js';
import { entryUnits } from '../public/lib/entry-time.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { compactFixture, COMPACT_VARIANTS, LONG_NOTE, LONG_SITE, LONG_MEDICINE, LONGEST_MEDICINE } from '../scripts/compact-fixtures.mjs';
import { FIXTURE_NOW as now } from '../scripts/fixtures.mjs';
const opts={now},read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8'),css=read('../public/styles.css');
const articles=html=>[...html.matchAll(/<article class="(?:jab|occurrence)-row" data-compact-entry>[\s\S]*?<\/article>/g)].map(m=>m[0]);
function rowContract(html){
  const rows=articles(html);assert.ok(rows.length);
  for(const row of rows){
    assert.equal((row.match(/class="entry-heading"/g)||[]).length,1,'one primary group');
    assert.ok((row.match(/class="entry-details muted"/g)||[]).length<=1,'at most one detail group');
    assert.doesNotMatch(row,/<br\b|<p class="notes"|<p class="fine"/,'no forced third text block');
    assert.ok(row.includes('class="entry-date"'));
    assert.ok(row.indexOf('class="entry-heading"')<row.indexOf('class="row-actions"')||row.indexOf('class="entry-heading"')<row.indexOf('class="button-row"'));
  }
}
for(const [name,render] of [['Weight',renderWeightEntries],['Doses',renderJabs],['Side effects',renderEffects],['Check-ins',d=>renderCheckIns(d,{...opts,history:true})],['Upcoming',d=>renderPlan(d,{...opts,month:'2030-03'})]]){
  test(`compact ${name}: one primary group, optional details and preserved actions`,()=>rowContract(render(compactFixture(),opts)));
}
test('structure guard rejects a third text block but permits a long note in the detail group',()=>{
  const html=renderJabs(compactFixture(),opts);rowContract(html);
  assert.throws(()=>rowContract(html.replace('class="entry-content">','class="entry-content"><p class="notes">duplicate</p>')),/third text block/);
  assert.ok(html.includes(`<span class="notes">${LONG_NOTE}</span>`));assert.equal(LONG_NOTE.length,500);
});
test('full medicine, site, note, units and zone editing survive the clean list grouping',()=>{
  const data=compactFixture(),jabs=renderJabs(data,opts),weight=renderWeightEntries(data,opts),effects=renderEffects(data,opts);
  for(const value of [LONG_SITE,LONG_MEDICINE,LONGEST_MEDICINE.name.replace(' mg','\u00a0mg'),LONG_NOTE,'Moderate'])assert.ok(jabs.includes(value),value);
  assert.match(weight,/<span class="entry-unit">[\d.]+\u00a0lb<\/span>/);assert.ok(articles(weight).every(row=>!row.includes('Imported scale')));
  for(const [html,kind] of [[weight,'weight'],[jabs,'jab'],[effects,'effect']]){
    assert.ok(html.includes(LONG_NOTE));assert.ok(html.includes(`data-entry-zone="${kind}"`));
    assert.match(html,/<div class="row-actions"><button[^>]+>Edit<\/button><button[^>]+>Delete<\/button>/);
  }
  data.jabs[0].notes='<script>alert("x")</script>\nKeep this line';
  const safe=renderJabs(data,opts);assert.doesNotMatch(safe,/<script>/);assert.ok(safe.includes('&lt;script&gt;'));assert.ok(safe.includes('\nKeep this line'));
});
test('empty details disappear and earlier side effects use the same two groups',()=>{
  const data=compactFixture();data.weights=data.weights.slice(0,1);
  assert.doesNotMatch(renderWeightEntries(data,opts),/entry-details/);
  data.side_effects=Array.from({length:10},(_,i)=>({...data.side_effects[0],id:`e-${i}`,notes:i===9?LONG_NOTE:''}));
  const html=renderEffects(data,opts);assert.equal(articles(html).length,10);rowContract(html);assert.ok(html.includes(LONG_NOTE));
});
test('check-in rating phrases and unknown time remain intact and in the original order',()=>{
  const html=renderCheckIns(compactFixture(),{...opts,history:true});
  assert.match(html,/<span class="entry-unit">Mood: Poor<\/span> · <span class="entry-unit">Hunger: Strong<\/span> · <span class="entry-unit">Cravings: Strong<\/span> · <span class="entry-unit">Energy: Low<\/span>/);
  assert.match(html,/<p class="entry-date">[^<]*Time not set<\/p>/);
  assert.equal(entryUnits('1.25 mg · Skipped'),'<span class="entry-unit">1.25 mg</span> · <span class="entry-unit">Skipped</span>');
});
test('Upcoming keeps moved/skipped text and all controls in their existing order',()=>{
  const html=renderPlan(compactFixture(),{...opts,month:'2030-03'}),rows=articles(html);
  const moved=rows.find(r=>r.includes('Moved from')),skipped=rows.find(r=>r.includes('>Skipped</span>'));
  assert.ok(moved);assert.ok(skipped);assert.doesNotMatch(moved,/<br/);
  assert.deepEqual([...moved.matchAll(/data-occ-action="([^"]+)"/g)].map(m=>m[1]),['move','reset','skip','taken']);
  assert.deepEqual([...skipped.matchAll(/data-occ-action="([^"]+)"/g)].map(m=>m[1]),['move','reset']);
  assert.match(moved,/<span class="entry-status muted">Moved from [^<]+<\/span>/);
});
test('All entries and month entries share one subject/date/status group and optional muted note',()=>{
  const data=compactFixture();
  for(const html of [renderAllLogs(data,opts),renderMonthEntries(data,'2030-03',{...opts,showAll:true})]){
    const rows=[...html.matchAll(/<button type="button" class="log-entry"[^>]*>[\s\S]*?<\/button>/g)].map(m=>m[0]);assert.ok(rows.length);
    for(const row of rows){assert.match(row,/<span class="entry-heading"><span class="log-entry-title">/);assert.match(row,/class="entry-date fine"/);assert.doesNotMatch(row,/<br\b/);assert.ok((row.match(/class="entry-details muted"/g)||[]).length<=1);}
    if(html.includes('<h1>All entries</h1>')){assert.ok(html.includes(LONG_NOTE));assert.match(html,/data-log-kind="checkin"/);}else{assert.equal(rows.length,3);assert.match(html,/All March entries/);}
  }
  const moved=renderLogRow(data,{kind:'occurrence',id:'p',day:'2030-03-21',at:now,item:{medication_id:'tirzepatide',dose:1,status:'skipped',moved:true,original_date:'2030-03-20',at:now}},opts);
  assert.match(moved,/<span class="entry-unit">Skipped<\/span> · <span class="entry-unit">Moved from [^<]+<\/span>/);
});
test('phase name retains Current; curve times and next planned instant remain complete units',()=>{
  const state={phase:'Rising',phaseStarts:[{phase:'Rising',at:now},{phase:'Peak',at:now+86400000}],next:{planned:true,at:Date.parse('2030-03-20T16:00:00Z')}};
  const html=renderAllPhases(state,compactFixture().settings,now);
  assert.match(html,/<li aria-current="step"><span class="phase-name"><strong>Rising<\/strong> <span>Current<\/span><\/span><time/);
  assert.match(html,/<span class="phase-name">Next planned dose<\/span><time datetime="2030-03-20T16:00:00.000Z">[^<]*20 Mar[^<]*17:00<\/time>/);
  assert.doesNotMatch(html,/<br\b/);assert.equal((html.match(/around/g)||[]).length,2);
});
// Small bounded CSS parser: exact selectors are chosen explicitly by the test.
// This proves breakpoint declarations, not browser layout or font metrics.
function rules(source,width){
  const out=[];function visit(text){text=text.replace(/\/\*[\s\S]*?\*\//g,'');let start=0;
    while(start<text.length){const open=text.indexOf('{',start);if(open<0)break;let end=open+1,depth=1;
      while(depth&&end<text.length){const c=text[end++];if(c==='{')depth++;if(c==='}')depth--;}assert.equal(depth,0);
      const selector=text.slice(start,open).trim(),body=text.slice(open+1,end-1);start=end;
      if(selector.startsWith('@')){const min=selector.match(/min-width:(\d+)px/),max=selector.match(/max-width:(\d+)px/);if((!min||width>=+min[1])&&(!max||width<=+max[1]))visit(body);}
      else{const selectors=selector.split(/,(?![^()]*\))/).map(s=>s.trim()),values=Object.fromEntries(body.split(';').filter(v=>v.includes(':')).map(v=>{const i=v.indexOf(':');return[v.slice(0,i).trim(),v.slice(i+1).trim()];}));out.push({selectors,values});}
    }
  }visit(source);return out;
}
function layoutContract(source,width){
  const r=rules(source,width),style=q=>Object.assign({},...r.filter(rule=>rule.selectors.includes(q)).map(rule=>rule.values));
  assert.deepEqual([style('[data-compact-entry] .entry-heading').display,style('[data-compact-entry] .entry-heading')['flex-wrap']],['flex','wrap']);
  for(const q of ['[data-compact-entry] .entry-date','[data-compact-entry] .entry-status','[data-compact-entry] .entry-unit','.all-phases .phase-name','.all-phases time'])assert.equal(style(q)['white-space'],'nowrap',q);
  assert.equal(style('[data-compact-entry] .entry-date').flex,'0 0 auto');
  for(const q of ['[data-compact-entry].jab-row','[data-compact-entry].occurrence-row']){
    assert.equal(style(q).display,width<761?'block':'flex');
    if(width>=761)assert.deepEqual([style(q)['flex-direction'],style(q)['align-items']],['row','center']);
  }
  for(const q of ['[data-compact-entry]>.row-actions','[data-compact-entry]>.button-row']){
    assert.equal(style(q).margin,width<761?'8px 0 0':'0');
    if(width>=761){assert.equal(style(q)['justify-content'],'flex-end');assert.equal(style(q)['max-width'],'clamp(140px,calc(100% - 372px),44%)');}
  }
  assert.equal(style('[data-compact-entry] .entry-date>.zone-button')['min-height'],'44px');
  assert.equal(style('[data-compact-entry] .entry-date>.zone-button')['min-width'],'44px');
  assert.equal(style('button')['min-height'],'44px');
  assert.equal(style('[data-compact-entry] .entry-details')['font-size'],'14px');
  assert.equal(style('[data-compact-entry] .entry-heading>.entry-subject')['font-size'],'14px');
  assert.equal(style('.all-phases li')['flex-wrap'],'wrap');
  assert.equal(style('.all-phases .phase-name')['min-width'],width<761?undefined:'126px');
  assert.equal(style('.notes')['white-space'],'pre-wrap');
}
test('compact breakpoints keep phone actions below, laptop actions at right, and whole wrap units in both themes',()=>{
  for(const theme of ['light','dark'])for(const width of [360,364,390,760,761,768,1000,1280,1440])layoutContract(css,width);
});
test('layout guard rejects a broken date or phone/laptop action placement and accepts a nearby safe change',()=>{
  assert.throws(()=>layoutContract(css+'[data-compact-entry] .entry-date{white-space:normal}',364),/entry-date/);
  assert.throws(()=>layoutContract(css+'@media(min-width:761px){[data-compact-entry].jab-row{flex-direction:column}}',768));
  assert.throws(()=>layoutContract(css+'@media(max-width:760px){[data-compact-entry]>.row-actions{margin:0}}',364));
  layoutContract(css+'@media(min-width:761px){[data-compact-entry].jab-row{padding:12px 0}}',768);
});
test('all 80 compact review pages declare their width/theme, full content and static markup',()=>{
  assert.equal(COMPACT_VARIANTS.length,80);
  for(const {name,width,theme,list} of COMPACT_VARIANTS){
    const html=read(`../../preview/${name}.html`);assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));
    assert.doesNotMatch(html,/<script\b|<form\b|@media\((min|max)-width/);assert.match(html,/@container preview \(min-width:761px\)/);
    if(['weight','effects','jabs','all-logs'].includes(list))assert.ok(html.includes(LONG_NOTE),name);
    if(list==='phases')assert.match(html,/class="all-phases" open/);
    if(list==='upcoming'){assert.ok(html.includes(LONGEST_MEDICINE.name));assert.match(html,/Moved from/);assert.match(html,/>Skipped</);}
  }
  const scoped=css.slice(css.indexOf('/* Compact entries:'),css.indexOf('.supply-jab-choice input'));
  assert.doesNotMatch(scoped,/text-overflow|line-clamp|overflow\s*:\s*hidden|font-size:1[0-3]px/);
});
test('compact shell retains the 92-path allowlist including recap modules',()=>{assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);});
import { previewName } from '../scripts/recap-fixtures.mjs';

// dose-text-1 (Glemway/CagriSema step 4, PLAN CP5), with the switch on as in CP3 and CP4 (test/combination-fixture.mjs).
// Daniel's P7: compact rows and calendar cells keep one line, "Glemway 1.7 mg/1.7 mg"; where there is room (upcoming
// doses, plan steps, the day view and the entry detail) the two substances are listed as sub-items.
import { combinationAccount, COMBO_NOW, NBSP } from './combination-fixture.mjs';
import { renderNextDoses } from '../public/lib/planner-ui.js';
const pair=amount=>`${amount}${NBSP}mg/${amount}${NBSP}mg`,parts=amount=>`<ul class="entry-details muted dose-parts"><li>Semaglutide ${amount}${NBSP}mg</li><li>Cagrilintide ${amount}${NBSP}mg</li></ul>`;
test('dose-text-1: compact rows keep their two groups with the pair on the line; Upcoming, plan steps and Next doses list the substances',async t=>{
  const a=await combinationAccount(t),{data}=a,now=COMBO_NOW;
  // The Doses list: one entry per injection, the pair in its pill, no third block.
  const jabs=renderJabs(data,{now});rowContract(jabs);assert.equal(articles(jabs).length,3);
  assert.ok(jabs.includes(`<h2>Glemway <span class="pill">${pair('1.7')}</span></h2>`));assert.ok(jabs.includes(`<h2>Wegovy <span class="pill">2.4${NBSP}mg</span></h2>`));
  assert.doesNotMatch(jabs,/dose-parts/);
  // Plan's Upcoming: each planned injection once, its pair on the line and its substances under it.
  const plan=renderPlan(data,{now}),upcoming=plan.slice(plan.indexOf('<section class="panel plan-upcoming">'),plan.indexOf('</section>',plan.indexOf('<section class="panel plan-upcoming">')));
  rowContract(upcoming);
  const glemway=articles(upcoming).find(row=>row.includes('Glemway')),wegovy=articles(upcoming).find(row=>row.includes('Wegovy'));
  assert.ok(glemway.includes(`Glemway · <span class="entry-unit">${pair('1.7')}</span></strong>`));assert.ok(glemway.includes(`</div>${parts('1.7')}</div><div class="button-row">`));
  assert.ok(wegovy.includes(`Wegovy · <span class="entry-unit">2.4${NBSP}mg</span></strong>`));assert.doesNotMatch(wegovy,/dose-parts/);
  // A calendar cell stays one line: the pair without its unit, as the cell writes other doses; its title names it whole.
  assert.ok(plan.includes(`<span class="calendar-entry" title="Glemway: ${pair('1.7')}, Planned"><span class="calendar-dose">1.7/1.7</span> `));
  assert.ok(plan.includes(`<span class="calendar-entry" title="Wegovy: 2.4${NBSP}mg, Planned"><span class="calendar-dose">2.4</span> `));
  // Plan details: the dose and each later dose with their substances.
  const details=plan.slice(plan.indexOf('<section class="panel plan-history">'));
  assert.ok(details.includes(`<p>${pair('1.7')}</p>${parts('1.7')}`));assert.ok(details.includes(`<li>15 Dec 2026: ${pair('2.4')}${parts('2.4')}</li>`));
  assert.ok(details.includes(`<p>2.4${NBSP}mg</p><p>Revision starts`));
  // Next doses in the plan editor: each row's pair, with its substances on lines under it.
  const next=renderNextDoses(data,a.plan('glemway'),{now,oldId:a.plan('glemway').id});
  assert.ok(next.includes(`<strong>Tue 8 Dec</strong>, 12:30, ${pair('1.7')}<br><span class="entry-details muted dose-parts">Semaglutide 1.7${NBSP}mg<br>Cagrilintide 1.7${NBSP}mg</span></p>`));
  assert.ok(next.includes(`<strong>Tue 15 Dec</strong>, 12:30, ${pair('2.4')}<br>`));
  assert.doesNotMatch(renderNextDoses(data,a.plan('wegovy'),{now,oldId:a.plan('wegovy').id}),/dose-parts|\/2\.4/);
  // Nowhere a summed amount.
  assert.doesNotMatch(jabs+plan+next,/(?<![\d.])(?:3[.,]4|4[.,]8)(?!\d)/);
});
