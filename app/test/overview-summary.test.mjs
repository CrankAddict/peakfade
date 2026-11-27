import test from 'node:test';
import { renderWellness } from '../public/lib/wellness.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderHome, renderJabs } from '../public/lib/render.js';
import { renderNext } from '../public/lib/planner-ui.js';
import { renderCheckIns, renderCheckInForm } from '../public/lib/check-ins-ui.js';
import { overviewCorrectionFixture, OVERVIEW_NOW as now, OVERVIEW_VARIANTS, CHECKIN_VARIANTS, LONG_SITE } from '../scripts/compact-fixtures.mjs';
const opts={now},read=p=>readFileSync(new URL(previewName(p),import.meta.url),'utf8'),css=read('../public/styles.css');
const text=html=>html.replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim();
const lastLine=html=>html.match(/<p class="last-jab-line">[\s\S]*?<\/p>/)?.[0];
function lastContract(html){
  const line=lastLine(html);assert.ok(line);assert.doesNotMatch(line,/<a\b|<br\b/,'no link or forced break in Last dose');
  assert.deepEqual([...line.matchAll(/<span class="jab-summary-unit">([^<]*)<\/span>/g)].map(m=>m[1]),[
    'Last dose: 0.6\u00a0mg Tirzepatide','Fri 13 Nov 14:50 CET',
  ]);
  assert.match(line,/<span class="jab-summary-break"> · <\/span><span class="jab-summary-details">/);
  assert.match(line,/<span class="jab-summary-unit"><span class="jab-summary-separator" aria-hidden="true"> · <\/span>Abdomen Lower Right<\/span>/);
}
function headingContract(html){
  const cards=[...html.matchAll(/<article class="level-card">[\s\S]*?<\/article>/g)].map(m=>m[0]);assert.ok(cards.length);
  for(const card of cards){
    assert.match(card,/^<article class="level-card"><h3>[^<]+<\/h3>/);
  }
  assert.doesNotMatch(html,/View doses|medicine-heading/);
  return cards.length;
}
test('A/D: live-length Last and Next dose keep their text and whole units with responsive separators',()=>{
  const html=renderHome(overviewCorrectionFixture(),opts);lastContract(html);
  assert.equal(text(lastLine(html)),'Last dose: 0.6 mg Tirzepatide · Fri 13 Nov 14:50 CET · Abdomen Lower Right');
  const next=renderNext(overviewCorrectionFixture(),now);
  assert.equal(text(next),'Next dose: 1 mg Tirzepatide · Fri 20 Nov 17:00 CET · in 7 days');
  assert.match(next,/<span class="jab-summary-unit"><strong><a href="#plan\/2026-11-20">Next dose: 1\u00a0mg Tirzepatide<\/a><\/strong><\/span><span class="jab-summary-break"> · <\/span>/);
  assert.match(next,/<span class="jab-summary-unit">Fri 20 Nov 17:00 CET<\/span>/);assert.doesNotMatch(next,/<br\b/);
});
test('A: every modelled, oral and usage-only substance keeps its heading without View doses',()=>{
  assert.equal(headingContract(renderHome(overviewCorrectionFixture(),opts)),1);
  assert.equal(headingContract(renderHome(overviewCorrectionFixture('multi'),opts)),2);
  const oral=overviewCorrectionFixture('oral');assert.equal(headingContract(renderHome(oral,opts)),2);
  assert.match(lastLine(renderHome(oral,opts)),/<span class="jab-summary-separator" aria-hidden="true"> · <\/span>By mouth<\/span>/);
  oral.jabs=oral.jabs.filter(j=>j.custom_id);oral.plans=oral.plans.filter(p=>p.custom_id);
  assert.equal(headingContract(renderHome(oral,opts)),1);assert.match(renderHome(oral,opts),/Usage only, no level estimate/);
});
test('A: missing last jab, plans and escaped names keep the existing content boundaries',()=>{
  const data=overviewCorrectionFixture();data.jabs=[];data.plans=[];
  const empty=renderHome(data,opts);assert.doesNotMatch(empty,/class="last-jab-line"|>View doses<\/a>/);assert.match(empty,/No doses logged/);
  const hostile=overviewCorrectionFixture();hostile.substances=hostile.substances.map(s=>({...s,name:'<img src=x>'}));hostile.choices=hostile.choices.map(m=>({...m,name:'<img src=x>'}));
  const safe=renderHome(hostile,opts);assert.doesNotMatch(safe,/<img\b/);assert.match(safe,/&lt;img src=x&gt;/);
});
test('A/D: whole units retain their font and the redundant heading styles are removed',()=>{
  assert.match(css,/\.jab-summary-details>\.jab-summary-unit\{display:inline-block;white-space:nowrap;overflow-wrap:normal\}/);
  assert.doesNotMatch(css,/medicine-heading/);
  assert.match(css,/\.text-action\{[^}]*font-size:14px;[^}]*color:var\(--muted\);text-decoration:underline/);
  assert.doesNotMatch(css,/\.last-jab-line\{[^}]*white-space:nowrap|\.last-jab-line a\{/);
});
function panelContract(html){
  assert.match(html,/role="group" aria-label="Readiness" aria-describedby="readiness-panel-hint"/);
  assert.equal((html.match(/id="readiness-panel-hint"/g)||[]).length,1);
  assert.match(html,/<p id="readiness-panel-hint" class="visually-hidden">Do you feel powerful\?<\/p>/);
  assert.doesNotMatch(html,/<p id="readiness-(?:panel-)?hint"[^>]*(?:aria-hidden| hidden)/);
  assert.equal((html.match(/Do you feel powerful\?/g)||[]).length,1);
}
test('B: Overview, Wellness and the shared panel/history retain only the hidden Readiness description',()=>{
  const data=overviewCorrectionFixture();
  for(const html of [renderHome(data,opts),renderWellness(data,opts),renderCheckIns(data,opts),renderCheckIns(data,{...opts,history:true})])panelContract(html);
  assert.match(css,/\.visually-hidden\{[^}]*position:absolute;[^}]*width:1px;height:1px;[^}]*clip-path:inset\(50%\)/);
  assert.doesNotMatch(css,/#readiness-(?:panel-)?hint/,'obsolete hint spacing is removed');
});
test('B: Log and Edit dialogs keep their visible hint and a distinct description ID',()=>{
  const data=overviewCorrectionFixture();
  for(const item of [null,data.check_ins[0]]){
    const form=renderCheckInForm(data,{...opts,item});
    assert.match(form,/select name="readiness" aria-describedby="readiness-hint"/);
    assert.match(form,/<p id="readiness-hint" class="fine">Do you feel powerful\?<\/p>/);
    assert.doesNotMatch(form,/readiness-panel-hint/);
    const combined=renderHome(data,opts)+form;
    for(const id of ['readiness-hint','readiness-panel-hint'])assert.equal((combined.match(new RegExp(`id="${id}"`,'g'))||[]).length,1);
  }
});
test('A/B guards reject any Overview View doses link and a visible panel hint',()=>{
  const html=renderHome(overviewCorrectionFixture(),opts);lastContract(html);headingContract(html);panelContract(html);
  assert.throws(()=>lastContract(html.replace('Last dose:','<a href="#doses">View doses</a>Last dose:')),/no link/);
  assert.throws(()=>headingContract(html.replace('</h3>','</h3><a href="#doses">View doses</a>')));
  assert.throws(()=>panelContract(html.replace('id="readiness-panel-hint" class="visually-hidden"','id="readiness-panel-hint" class="fine"')));
  panelContract(html.replace('Latest check-in today:','Latest check-in today: '));
});
test('A/B/D: all eighteen real-length and oral/multi review pages retain their width/theme and shared output',()=>{
  assert.equal(OVERVIEW_VARIANTS.length,18);
  for(const {name,width,theme,kind} of OVERVIEW_VARIANTS){
    const html=read(`../../preview/${name}.html`);assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));assert.ok(html.includes('13 Nov 2026'));
    assert.doesNotMatch(html,/<script\b|<form\b|@media\((min|max)-width/);
    if(kind==='injection'){lastContract(html);assert.ok(html.includes('Next dose: 1\u00a0mg Tirzepatide'));}
    panelContract(html);headingContract(html);
  }
});

const notes=html=>html.match(/<div class="checkin-notes">[\s\S]*?<\/div>/)?.[0];
test('C: Overview, Wellness and history use exactly the same notes markup with latest time on its own line',()=>{
  for(const populated of [true,false]){
    const data=overviewCorrectionFixture();if(!populated)data.check_ins=[];
    const home=renderHome(data,opts),jabs=renderWellness(data,opts),history=renderCheckIns(data,{...opts,history:true});
    const expected=notes(home);assert.ok(expected);assert.equal(notes(jabs),expected);assert.equal(notes(history),expected);
    assert.match(expected,/^<div class="checkin-notes"><p class="fine">Tap a selected value to clear it\. <button type="button" class="text-action" data-log-new="checkin">Log an earlier check-in<\/button><\/p>/);
    assert.equal((expected.match(/class="fine latest-checkin"/g)||[]).length,populated?1:0);
    if(populated)assert.match(expected,/<\/p><p class="fine latest-checkin">Latest check-in today: 15:58 CET<\/p><\/div>$/);
    for(const html of [home,jabs,history])assert.equal((html.match(/Tap a selected value to clear it\./g)||[]).length,1);
  }
  assert.ok(css.includes('.checkin-notes{margin-top:4px}'));assert.ok(css.includes('.checkin-notes p{margin:0}'));assert.ok(css.includes('.checkin-notes button{display:inline;vertical-align:baseline}'));
  assert.doesNotMatch(css,/[.#][\w-]+ \.checkin-notes/,'no page-specific note margins');
});
test('C: historical Doses previews remove check-ins at each required width and theme',()=>{
  assert.equal(CHECKIN_VARIANTS.length,10);
  for(const {name,width,theme} of CHECKIN_VARIANTS){
    const html=read(`../../preview/${name}.html`);assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));
    assert.equal(notes(html),undefined);assert.doesNotMatch(html.slice(html.indexOf('<body>')),/checkin-panel|checkin-history/);
    assert.match(html,/<h1>Doses<\/h1>/);assert.doesNotMatch(html,/<script\b|<form\b/);
  }
});
function responsiveContract(source){
  const rule='@media(max-width:760px){.jab-summary-break{display:none}.jab-summary-details{display:flex}}';
  assert.ok(source.includes(rule),'phone-only separator break');
  assert.equal((source.match(/\.jab-summary-break\{/g)||[]).length,1,'no laptop separator hiding');
  assert.ok(source.includes('.jab-summary-details{display:inline-flex;flex-wrap:wrap;column-gap:12px;max-width:100%;min-width:min-content;overflow:hidden;vertical-align:bottom}'));
  assert.ok(source.includes('.jab-summary-details>.jab-summary-unit{position:relative;flex:none}'));
  assert.ok(source.includes('.jab-summary-separator{position:absolute;left:-12px;width:12px;text-align:center}'));
}
test('D: only phone forces the first break; wrapped separators stay outside text units and cannot dangle',()=>{
  responsiveContract(css);
  const phoneMax=Number(css.match(/@media\(max-width:(\d+)px\)\{\.jab-summary-break\{display:none\}/)[1]);
  for(const width of [360,364,390,760,761,768,1280,1440]){
    const phone=width<=phoneMax;assert.equal(phone,[360,364,390,760].includes(width));
    // Source contract: the media rule hides only the first separator; laptop keeps inline-flex details.
    const applicable=phone?css:css.replace('@media(max-width:760px){.jab-summary-break{display:none}.jab-summary-details{display:flex}}','');
    assert.equal(applicable.includes('.jab-summary-break{display:none}'),phone);
  }
  assert.throws(()=>responsiveContract(css.replace('max-width:760px){.jab-summary-break','max-width:761px){.jab-summary-break')),/phone-only/);
  assert.throws(()=>responsiveContract(css.replace('min-width:min-content;overflow:hidden','min-width:0;overflow:hidden')));
  responsiveContract(css.replace('.checkin-notes{margin-top:4px}', '.checkin-notes{margin-top:6px}'));
});
test('D: oral, missing-site, long-site and multi-plan summaries retain whole text and never add an empty tail separator',()=>{
  const data=overviewCorrectionFixture();const site=data.sites.find(s=>s.id===data.jabs[0].site_id);site.name=LONG_SITE;
  assert.ok(lastLine(renderHome(data,opts)).includes(`aria-hidden="true"> · </span>${LONG_SITE}</span>`));
  data.jabs[0].site_id=null;assert.doesNotMatch(lastLine(renderHome(data,opts)),/jab-summary-separator/);
  const multi=renderNext(overviewCorrectionFixture('multi'),now);
  assert.equal((multi.match(/class="jab-summary-break"/g)||[]).length,2);assert.equal((multi.match(/class="jab-summary-details"/g)||[]).length,2);
  const oral=lastLine(renderHome(overviewCorrectionFixture('oral'),opts));assert.match(oral,/>By mouth<\/span>/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
