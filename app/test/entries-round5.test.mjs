import test from 'node:test';
import { renderWellness } from '../public/lib/wellness.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderHome,renderJabs} from '../public/lib/render.js';
import {renderWeightEntries,renderLogForm,renderVials,calendarLogLabel} from '../public/lib/logs-ui.js';
import {renderPlan} from '../public/lib/planner-ui.js';
import {renderCheckIns,renderCheckInForm} from '../public/lib/check-ins-ui.js';
import {CHECK_IN_ROWS} from '../public/lib/check-ins.js';
import {english} from '../public/lib/i18n/translator.js';
import {round5Fixture,ROUND5_NOW as now,ROUND5_VARIANTS} from '../scripts/entries-round5-fixtures.mjs';
import {LONGEST_MEDICINE} from '../scripts/compact-fixtures.mjs';
const read=p=>readFileSync(new URL(previewName(p),import.meta.url),'utf8'),css=read('../public/styles.css'),opts={now};
const wideBlock=source=>source.slice(source.indexOf('/* Wide lists'),source.indexOf('.supply-jab-choice input'));
test('A: wide-list sizing is shared, content-sized and inactive on phones or existing narrow columns',()=>{
  const verify=source=>{
    const block=wideBlock(source);
    assert.match(block,/@media\(min-width:761px\)/);
    assert.match(block,/@container entry-list \(min-width:801px\)/);
    assert.match(block,/\.entry-list\{width:fit-content;max-width:min\(100%,800px\)\}/);
    assert.match(block,/\.entry-list \[data-compact-entry\]>\.row-actions\{max-width:none;flex-wrap:nowrap\}/);
    assert.doesNotMatch(block,/page-weight|page-jabs|page-effects|overflow:hidden|text-overflow/);
  };
  verify(css);
  assert.throws(()=>verify(css.replace('min-width:801px','min-width:800px')),'800 px Doses list must be unaffected');
  assert.throws(()=>verify(css.replace('width:fit-content;max-width:min(100%,800px)','width:100%;max-width:min(100%,800px)')),'wide gap must not return');
  assert.throws(()=>verify(css.replace(wideBlock(css),wideBlock(css).replace('@media(min-width:761px)','@media(min-width:760px)'))));
  for(const width of [364,390,760,761,800,1280,1440])for(const container of [400,552,704,800,1136]){
    const active=width>=761&&container>=801;
    assert.equal(active,width>760&&container>800);
  }
});
test('A: recent and expanded Weight share one width; check-in history uses the same list wrapper',()=>{
  const weight=renderWeightEntries(round5Fixture('weight-expanded'),opts),history=renderCheckIns(round5Fixture(),{...opts,history:true});
  assert.equal((weight.match(/class="entry-list-container"/g)||[]).length,1);
  assert.equal((weight.match(/class="entry-list"/g)||[]).length,1);
  assert.equal((weight.match(/data-compact-entry/g)||[]).length,6);
  assert.match(weight,/<div class="list-remainder" id="weight-entries-more" hidden>[\s\S]*data-log-edit="weight"[\s\S]*<\/div><button[^>]*data-list-toggle=[^>]*>Show all 6<\/button><\/div><\/div>/);
  assert.match(history,/<h3>Check-ins<\/h3><div class="entry-list-container"><div class="entry-list">/);
  assert.doesNotMatch(renderCheckIns(round5Fixture(),{...opts,overview:true}),/entry-list-container/);
});
const planRows=html=>[...html.matchAll(/<article class="occurrence-row plan-row">[\s\S]*?<\/article>/g)].map(m=>m[0]);
test('B carried forward into K: Plans retain text, revisions and actions in stacked rows',()=>{
  const html=renderPlan(round5Fixture('plans-two'),{...opts,month:'2026-11'}),rows=planRows(html);
  assert.equal(rows.length,2);assert.match(rows[0],/Tirzepatide<\/strong> · <span class="plan-recurrence">Every 7 days/);
  assert.match(rows[0],/plan-laptop-separator" aria-hidden="true"> · <\/span><span class="plan-time">17:00/);
  assert.match(rows[0],/class="text-action zone-button plan-laptop-zone" data-plan-edit=/);
  assert.deepEqual([...rows[0].matchAll(/<button data-plan-(\w+)=[^>]*>([^<]+)/g)].map(m=>m.slice(1)),[['edit','Edit plan'],['replace','Replace from date'],['delete','Delete plan']]);
  assert.ok(rows[1].includes(LONGEST_MEDICINE.name.replace(' mg','\u00a0mg')));assert.match(rows[1],/plan-revision">Earlier revision/);
  assert.doesNotMatch(rows[1],/<button/,'earlier revisions do not gain write controls');
  assert.match(css,/\.plans-list\{display:block\}/);
  assert.match(css,/\.plans-list>\.plan-row\{display:block;padding-block:12px\}/);
  assert.match(css,/\.plan-phone-zone\{display:none\}/);
  assert.match(css,/\.plan-time\{display:inline-block;white-space:nowrap\}/);
});
test('B: phone Plans retain the old paragraph, break and below-row action structure',()=>{
  const data=round5Fixture('plans-two'),rows=planRows(renderPlan(data,{...opts,month:'2026-11'}));
  const phone=html=>html.replace('<div class="plan-content">','').replace('</p></div>','</p>')
    .replace(' class="plan-name"','').replace(/<span class="plan-recurrence">([^]*?)<\/span>/,'$1')
    .replace(' class="plan-heading"','').replaceAll('<br class="plan-phone-break">','<br>')
    .replace(/<span class="plan-laptop-separator"[^>]*>[\s\S]*?<\/span>/g,'')
    .replace(/<(button|span)[^>]*class="[^"]*plan-laptop-zone"[^>]*>[\s\S]*?<\/\1>/g,'')
    .replace(/<span class="plan-time">([^]*?)<span class="plan-phone-zone">([^<]*)<\/span><\/span>/g,'$1$2')
    .replace('<span class="plan-revision">Earlier revision</span>','Earlier revision');
  assert.match(phone(rows[0]),/<p><strong>Tirzepatide<\/strong> · Every 7 days<br>17:00 CET<\/p><div class="button-row">/);
  assert.match(phone(rows[1]),/days<br>17:00 CET<br>Earlier revision<\/p><\/article>/);
  assert.match(css,/\.entry-list-container,\.entry-list,\.plans-list,\.plan-content\{display:contents\}/);
  assert.match(css,/\.plan-laptop-separator,\.plan-laptop-zone\{display:none\}/);
});
const expected={feeling:['Good','OK','Poor'],hunger:['none','some','strong'],cravings:['none','some','strong'],readiness:['high','ok','low']};
function choiceOrder(html,select=false){
  for(const [key,values]of Object.entries(expected)){
    const actual=select?[...html.match(new RegExp('<select name="'+key+'"[^>]*>([^]*?)</select>'))[1].matchAll(/<option value="([^"]+)"/g)].map(m=>m[1]):
      [...html.matchAll(new RegExp('data-checkin="'+key+'" data-rating="([^"]+)"','g'))].map(m=>m[1]);
    assert.deepEqual(actual,values,key);
  }
}
test('C: all panels offer best to worst in DOM order with unchanged values, names and description',()=>{
  const data=round5Fixture();
  for(const html of [renderHome(data,opts),renderWellness(data,opts),renderCheckIns(data,{...opts,history:true})]){
    // Round 5 part 2a: Readiness is shown as Energy (134c) and its "Do you feel powerful?" hint is gone (134e).
    choiceOrder(html);assert.match(html,/aria-label="Energy">/);assert.doesNotMatch(html,/readiness-panel-hint|powerful/);
    assert.match(html,/data-rating="high" aria-pressed="true">High/);
  }
  assert.throws(()=>choiceOrder(renderWellness(data,opts).replace('data-rating="high"','data-rating="low"')));
  assert.deepEqual(CHECK_IN_ROWS.find(r=>r.key==='readiness').values,['low','ok','high']);
});
test('C: new, timed-edit and unknown-time forms retain selected answers and accessible field hints',()=>{
  const data=round5Fixture();
  for(const item of [null,data.check_ins[0],{...data.check_ins[0],time_not_set:1,occurred_at:null,readiness:'low'}]){
    for(const html of [renderCheckInForm(data,{...opts,item}),renderLogForm('checkin',data,{...opts,item})]){
      choiceOrder(html,true);assert.doesNotMatch(html,/readiness-hint|powerful/);
      if(item)assert.ok(html.includes(`<option value="${item.readiness}" selected>`));
      assert.doesNotMatch(html,/tabindex="[1-9]/);
    }
  }
});
test('D: shared count helper handles zero, singular, plural and irregular entry wording',()=>{
  for(const [n,text]of [[0,'0 entries'],[1,'1 entry'],[2,'2 entries']]){
    assert.equal(english.tn('counts.entry',n),text);
    const data=round5Fixture();data.jabs=Array.from({length:n},(_,i)=>({...data.jabs[0],id:'count-'+i}));
    assert.ok(renderJabs(data,opts).includes(`<p class="muted">${text}</p>`));
  }
  assert.equal(english.tn('counts.tablet',1),'1 tablet');assert.equal(english.tn('counts.tablet',1.5),'1.5 tablets');assert.equal(english.tn('counts.tablet','1'),'1 tablet');assert.equal(english.tn('counts.tablet','1,000'),'1,000 tablets');
  assert.equal(english.tn('counts.piece',-1),'-1 pieces','below zero as before, where plural rules say one');
  assert.equal(calendarLogLabel({weight:1,jab:2}),', 2 logged doses, 1 weight entry');
  const data=round5Fixture();data.plans[0].interval_days=1;
  const plan=renderPlan(data,{...opts,month:'2026-11'});
  assert.match(plan,/Every day</);assert.match(plan,/, 1 planned entry:/);assert.doesNotMatch(plan,/1 planned entries|Every 1 days/);
  data.vials=[{id:'single-pack',active:1,type:'Pack',name:'Single tablet',medication_id:'tirzepatide',brand_id:'tirzepatide',substance_id:'tirzepatide',tablets_per_pack:1,mg_per_tablet:1,total_mg:1,total_ml:1}];
  data.jabs=[];data.plans=[];
  const supplies=renderVials(data,opts);assert.match(supplies,/1 tablet per pack/);assert.match(supplies,/1 tablet left/);
});
test('A-D: all new review variants contain the real shared renderers and inline-only assets',()=>{
  assert.equal(ROUND5_VARIANTS.length,16);
  for(const {name,width,theme,kind}of ROUND5_VARIANTS){
    const html=read(`../../preview/${name}.html`),body=html.slice(html.indexOf('<body>'));
    assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));
    assert.doesNotMatch(html,/<script\b|<link\b|<form\b|@import/);
    if(kind.startsWith('weight')){assert.equal((body.match(/data-compact-entry/g)||[]).length,kind==='weight-three'?3:6);if(kind==='weight-expanded')assert.match(body,/id="weight-entries-more">/);}
    else if(kind.startsWith('plans'))assert.equal(planRows(body).length,kind==='plans-one'?1:2);
    else choiceOrder(body,true);
  }
});
import { previewName } from '../scripts/recap-fixtures.mjs';
