import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {renderHome,renderJabs} from '../public/lib/render.js';
import {renderCheckIns,renderCheckInHistory} from '../public/lib/check-ins-ui.js';
import {renderWellness} from '../public/lib/wellness.js';
import {formatReviewPreview} from '../scripts/preview-format.mjs';
import {overviewCorrectionFixture,OVERVIEW_NOW as now,COMPACT_VARIANTS,OVERVIEW_VARIANTS,CHECKIN_VARIANTS} from '../scripts/compact-fixtures.mjs';
const read=p=>readFileSync(new URL(previewName(p),import.meta.url),'utf8'),css=read('../public/styles.css');
const data=overviewCorrectionFixture();
const wideRules=source=>source.match(/@media\(min-width:761px\)\{\n  \.checkin-panel\[data-checkin-layout="wide"\][\s\S]*?\n\}/)?.[0];
test('G: only wide check-in panels get the laptop notes column, while shared notes retain their phone order',()=>{
  const home=renderHome(data,{now}),jabs=renderWellness(data,{now}),history=renderCheckIns(data,{now,history:true});
  assert.doesNotMatch(home,/data-checkin-layout="wide"/);
  const panel=html=>html.match(/<section class="feeling-panel checkin-panel"[\s\S]*?<\/section>/)[0];
  // Wellness layout 1: the shared panel leads without history; the same history markup sits in History.
  assert.equal(panel(jabs),renderCheckIns(data,{now}));assert.match(jabs,/class="feeling-panel checkin-panel" data-checkin-layout="wide"/);
  assert.equal(panel(history),panel(jabs).replace(/<\/section>$/,renderCheckInHistory(data,{now})+'</section>'));
  assert.ok(jabs.indexOf(renderCheckInHistory(data,{now}))>jabs.indexOf('id="wellness-weight"'));
  const notes=html=>html.match(/<div class="checkin-notes">[\s\S]*?<\/div>/)[0];
  assert.equal(notes(jabs),notes(home));assert.ok(notes(jabs).indexOf('Tap a selected')<notes(jabs).indexOf('Latest check-in'));
  const rules=wideRules(css);assert.ok(rules);assert.match(rules,/grid-template-columns:minmax\(0,410px\) minmax\(0,1fr\);column-gap:24px;align-items:start/);
  assert.match(rules,/>\.checkin-controls\{grid-column:1;grid-row:2\}/);assert.match(rules,/>\.checkin-notes\{grid-column:2;grid-row:2;display:flex;flex-direction:column;margin-top:8px\}/);
  assert.match(rules,/\.latest-checkin\{order:-1\}/);assert.doesNotMatch(css.replace(rules,''),/data-checkin-layout[^{}]*\\{[^}]*grid-/);
  assert.match(css.replace(rules,''),/\.checkin-notes\{margin-top:4px\}/);
  assert.equal(wideRules(css.replace('min-width:761px){\n  .checkin-panel','min-width:760px){\n  .checkin-panel')),undefined,'reject a phone-affecting breakpoint');
});
test('H: static CSS pruning keeps uncertain selectors and matching rules in order without touching markup',()=>{
  const body='<body><main id="main" class="present"><p class="fine">Text <span>stays together</span>.</p></main></body>';
  const html=`<html><style>.absent{color:red}.present:not(.missing){color:blue}#absent{margin:1px}dialog{color:red}.absent,.fine{font-size:14px}:is(.missing,.present){padding:0}.present::after{content:"{a,b}"}@media(min-width:761px){.absent{color:red}.fine{margin:0}}@container preview (max-width:760px){#main{padding:2px}}/* keep uncertain */.absent{display:block}</style>${body}</html>`;
  const result=formatReviewPreview(html);
  assert.ok(result.endsWith(body+'</html>'));assert.doesNotMatch(result,/color:red|margin:1px/);
  assert.ok(result.includes('.present:not(.missing){color:blue}'));assert.ok(result.includes('.fine{font-size:14px}'));assert.ok(result.includes(':is(.missing,.present){padding:0}'));
  assert.ok(result.includes('content:"{a,b}"'));assert.ok(result.includes('/* keep uncertain */.absent{display:block}'));
  assert.ok(result.indexOf('color:blue')<result.indexOf('font-size:14px'));assert.equal(formatReviewPreview(result),result);
  assert.ok(formatReviewPreview(html.replace('class="present"','class="present absent"')).includes('.absent{color:red}'),'nearby present class must retain its rules');
});
test('H: every added review page reproduces from full inline CSS with unchanged body and no external assets',()=>{
  const fullCss=read('../../preview/home-desktop.html').match(/<style>([\s\S]*?)<\/style>/)[1];
  let savings=0;
  for(const {name}of [...COMPACT_VARIANTS,...OVERVIEW_VARIANTS,...CHECKIN_VARIANTS]){
    const html=read(`../../preview/${name}.html`),full=html.replace(/<style>[\s\S]*?<\/style>/,`<style>${fullCss}</style>`);
    assert.equal(formatReviewPreview(full),html,name);assert.equal(html.slice(html.indexOf('<body>')),full.slice(full.indexOf('<body>')));
    assert.doesNotMatch(html,/<script\b|<link\b[^>]*rel="stylesheet"|@import/);savings+=Buffer.byteLength(full)-Buffer.byteLength(html);
  }
  assert.ok(savings>2000000,'at least 2 MB of static-only CSS avoided');
});
test('F/G: existing 364/390 and 1280/1440 light/dark previews cover the final laptop and phone output',()=>{
  assert.equal(readdirSync(new URL(previewName('../../preview/'),import.meta.url)).length,2430);
  for(const width of [364,390,1280,1440])for(const theme of ['light','dark']){
    const home=read(`../../preview/overview-summary-injection-${width}-${theme}.html`),jabs=read(`../../preview/jabs-checkin-${width}-${theme}.html`);
    assert.doesNotMatch(home,/id="checkin-graph"|class="checkin-graph"|data-checkin-label=/);
    assert.ok(home.includes(`--preview-width:${width}px`));assert.ok(jabs.includes(`--preview-width:${width}px`));
    assert.doesNotMatch(jabs.slice(jabs.indexOf('<body>')),/data-checkin-layout="wide"/);assert.doesNotMatch(home.slice(home.indexOf('<body>')),/data-checkin-layout="wide"/);
  }
});
import { previewName } from '../scripts/recap-fixtures.mjs';
