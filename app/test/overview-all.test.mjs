import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { renderHome, renderJabForm, renderUsage, shell, footer } from '../public/lib/render.js';
import { renderDraftCurve, renderPlanEditor, renderLastDays, STATUS_MARKERS } from '../public/lib/planner-ui.js';
import { renderSources } from '../public/lib/sources.js';
import { historyPanel } from '../public/lib/coach-history.js';
import { exportSettings } from '../public/lib/logs-ui.js';
import { localDate } from '../public/lib/planner.js';
import { DAY } from '../public/lib/engine.js';
import { SHELL_PATHS, SHELL_VERSION } from '../public/lib/shell-cache.js';
import { english } from '../public/lib/i18n/translator.js';
import { overviewAllFixture, renderOverviewAllPreview, OVERVIEW_ALL_NOW as now, OVERVIEW_ALL_VARIANTS } from '../scripts/overview-all-fixtures.mjs';

const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const visible=html=>html.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/g,'').replace(/<[^>]+>/g,' ');
function doseWording(html) {
  const text=visible(html),match=/\bjabs?\b/i.exec(text);
  assert.ok(!match,match?text.slice(Math.max(0,match.index-60),match.index+80):'dose wording');
  for(const match of html.matchAll(/\b(?:aria-label|title|alt|placeholder)="([^"]*)"/g))assert.doesNotMatch(match[1],/\bjabs?\b/i);
}
test('dose wording guard covers every preview, accessible labels and first-use Log dose without changing identifiers',()=>{
  const wordingErrors=[];
  for(const file of readdirSync(new URL('../../preview/',import.meta.url)))try{doseWording(read('../../preview/'+file));}catch(error){wordingErrors.push(file+': '+error.message);}
  assert.deepEqual(wordingErrors,[]);
  const data=overviewAllFixture('first-use'),home=renderHome(data,{now}),form=renderJabForm(data,{now});
  // 440a: one name, Log dose, for the Overview button and the new-dose dialog.
  assert.match(home,/>Log dose<\/button>/);assert.match(home,/>No doses logged<\/h3>/);assert.doesNotMatch(home+form,/Add dose/);
  assert.match(home,/any medicine or supplement/);assert.match(form,/>Log dose<\/h2>/);
  assert.doesNotMatch(home,/Level graph|aria-label="Phases"|measured blood level/);
  assert.match(form,/id="jab-form"/);assert.match(form,/Injection site/);
  // i18n-4-1: the question is the catalog's (logbook.confirm.dose), in the same words.
  assert.match(read('../public/app.js'),/confirm\(i18nOf\(data\)\.t\('logbook\.confirm\.dose'\)\)/);assert.equal(english.t('logbook.confirm.dose'),'Delete this dose?');
  // i18n-3-1: the link's words come from the catalog, so the drawn link is checked.
  assert.match(exportSettings(null),/href="\/api\/export\/jabs\.csv" download>Doses · CSV/);
  const history=historyPanel({...data,change_history:{events:[{entity_kind:'occurrence',action:'moved',occurred_at:now,attribution:'you',after_json:JSON.stringify({interval_days:7,max_count:4})}]}});
  doseWording(history);assert.match(history,/Planned dose/);assert.match(history,/Days between doses/);assert.match(history,/Number of doses/);
  doseWording('<a href="#doses" class="jab-row">Doses</a>');
  assert.throws(()=>doseWording('<button>Add jab</button>'));
  assert.throws(()=>doseWording('<button aria-label="Log jab">Add dose</button>'));
});
test('usage-only and first-use laptops use both columns; phone DOM order and modelled phases stay intact',()=>{
  const css=read('../public/styles.css');
  // 430a: both columns are block containers on laptops; the usage-only one keeps no display:contents.
  assert.match(css,/@media\(min-width:1000px\)\{\n  \.home-summary \.home-levels,\.home-summary \.home-side\{display:block;min-width:0\}\n\}/);
  assert.doesNotMatch(css,/\.home-summary\.usage-only \.home-levels\{display:contents\}/);
  assert.doesNotMatch(css,/\.home-summary\.usage-only\{[^}]*max-width:800px/);
  assert.match(css,/@media\(min-width:761px\) and \(max-width:999px\)\{\.home-summary \.usage-medicines \.levels-grid\{grid-template-columns:minmax\(0,1fr\)\}/);
  // Without a phase card: Now on the left; Last 7 days (when there are entries) and then the check-in on the right.
  const side=html=>html.split('<div class="home-side">')[1]??'';
  for(const kind of ['tablets','first-use','watch-tablets','planning-tablets']) {
    const html=renderOverviewAllPreview({kind,width:1440});
    assert.match(html,/class="home-summary usage-only"/);
    assert.ok(html.indexOf('class="levels"')<html.indexOf('class="feeling-panel checkin-panel"'));
    assert.doesNotMatch(html,/class="phase-list"/);
    assert.match(side(html),/^(?:<section class="last-days"[\s\S]*?<\/section>)?<section class="feeling-panel checkin-panel"/,kind);
  }
  for(const kind of ['glp1','testosterone','testosterone-no-plan','mixed']) {
    const html=renderHome(overviewAllFixture(kind),{now});
    assert.match(html,/class="home-summary"/);assert.match(html,/class="phase-list"/);
    assert.ok(html.indexOf('class="checkin-controls"')<html.indexOf('class="phase-list"'));
    assert.match(side(html),/^<section class="phase-list"/,kind);assert.doesNotMatch(side(html),/checkin-panel/,kind);
  }
});
test('cleanup is per visible medicine and estimate; generic pages retain only the medical-advice footer',()=>{
  for(const kind of ['tablets','mixed']) {
    const html=renderHome(overviewAllFixture(kind),{now});
    assert.equal((html.match(/Usage only, no level estimate/g)||[]).length,1);
    assert.equal((html.match(/Last dose:/g)||[]).length,kind==='mixed'?3:2);
    assert.equal((html.match(/class="last-jab-line"/g)||[]).length,kind==='mixed'?1:0);
    assert.doesNotMatch(html,/medicines are tracked without level estimates/);
  }
  for(const kind of ['glp1','testosterone','mixed'])assert.equal((renderHome(overviewAllFixture(kind),{now}).match(/Estimate, not a measured blood level\./g)||[]).length,1);
  for(const kind of ['tablets','first-use'])assert.doesNotMatch(shell(renderHome(overviewAllFixture(kind),{now})),/measured blood level/);
  assert.match(footer(),/>Not medical advice\.<\/p>/);assert.doesNotMatch(footer(),/measured blood level/);
  const data=overviewAllFixture('testosterone');
  assert.match(renderDraftCurve(data,data.plans[0],{now}),/Estimate, not a measured blood level\./);
  assert.doesNotMatch(renderPlanEditor(data,{now}),/measured blood level/);
  const tablets=overviewAllFixture('tablets');assert.doesNotMatch(renderDraftCurve(tablets,tablets.plans[0],{now}),/measured blood level/);
});
test('C1 mixed Overview keeps the modelled last dose in its card (420a) and the next dose immediately before usage-only medicines',()=>{
  const verify=html=>{
    const level=html.indexOf('of latest-dose peak'),last=html.indexOf('class="last-jab-line"'),next=html.indexOf('class="next-plans"'),usage=html.indexOf('class="usage-medicines"');
    assert.ok(level>=0&&level<last&&last<next&&next<usage,'level, modelled last dose, modelled next dose, then usage-only medicines');
    assert.match(html,/<p class="last-jab-line">(?:(?!<\/article>)[^])*<\/p><\/article><\/div><div class="next-plans">/);
    assert.match(html,/Last dose: 0\.6\u00a0mg Tirzepatide/);assert.match(html,/Next dose: 1\u00a0mg Tirzepatide/);
  };
  for(const width of [360,390,1280,1440])verify(renderOverviewAllPreview({kind:'mixed',width}));
  const data=overviewAllFixture('mixed'),html=renderHome(data,{now}),usage=renderUsage(data,now);
  const line=html.match(/<p class="last-jab-line">[^]*?<\/p>/)[0];
  assert.throws(()=>verify(html.replace(line,'').replace(usage,usage+line)),'a placement after the usage medicines must fail');
});
test('C2 first-use Plan link follows its introduction without an empty spacer or wrapper bottom padding',()=>{
  const css=read('../public/styles.css'),intro='Log a dose of any medicine or supplement to start your record.';
  const verify=(html,style)=>{
    assert.match(html,/class="empty overview-first-use"/);
    assert.ok(html.includes(intro+'</p></div><p class="fine"><a href="#plan/new">Plan your doses</a></p>'));
    assert.doesNotMatch(html,/<div class="next-plans">\s*<\/div>/);
    assert.match(style,/\.levels>\.overview-first-use\{padding-bottom:0\}/);
  };
  for(const width of [360,390,1280,1440])verify(renderOverviewAllPreview({kind:'first-use',width}),css);
  const data=overviewAllFixture('first-use'),html=renderHome(data,{now});
  assert.throws(()=>verify(html.replace(intro+'</p></div>',intro+'</p></div><div class="next-plans"></div>'),css));
  assert.throws(()=>verify(html,css.replace('.levels>.overview-first-use{padding-bottom:0}','')));
  for(const kind of ['glp1','testosterone','testosterone-no-plan','tablets'])assert.doesNotMatch(renderHome(overviewAllFixture(kind),{now}),/overview-first-use/);
  assert.doesNotMatch(renderHome(data,{now,choosePerson:true}),/overview-first-use/);
  assert.doesNotMatch(renderHome({...data,view_context:{role:'watch'}},{now}),/overview-first-use/);
});
test('same-day threshold states a calculation without claiming no dose; planned and decayed cases remain distinct',()=>{
  const data=overviewAllFixture('testosterone-no-plan');
  const same=renderHome(data,{now});
  assert.match(same,/class="threshold-note">Without another dose, the estimated level falls below 10% of the latest-dose peak in about \d+ days\./);
  assert.doesNotMatch(same,/No (?:jab|dose) since|0 days/);
  assert.doesNotMatch(renderHome(overviewAllFixture('testosterone'),{now}),/class="threshold-note"/);
  assert.match(renderHome(data,{now:now+300*DAY}),/The estimated level is at or below 10% of the latest-dose peak\./);
});
// 411a: the usage cards' "This week" strips are replaced by one Last 7 days row
// (planner-ui renderLastDays, tested in test/overview-day.test.mjs). The cards keep
// their Last dose and Next dose lines.
test('411a: usage cards keep Last dose and Next dose and lose the week strip; one Last 7 days row shows every mark',()=>{
  const data=overviewAllFixture('tablets'),html=renderHome(data,{now});
  assert.doesNotMatch(html,/usage-week|This week/);
  for(const card of html.split('<article class="level-card">').slice(1)){assert.match(card,/Last dose: |No dose logged yet\./);assert.match(card,/Next dose: |No dose planned\./);}
  const row=html.split('<section class="last-days"')[1].split('</section>')[0];
  assert.deepEqual([...row.matchAll(/data-day-view="([^"]+)"/g)].map(m=>m[1]),['2026-11-07','2026-11-08','2026-11-09','2026-11-10','2026-11-11','2026-11-12','2026-11-13']);
  assert.equal((row.match(/aria-current="date"/g)||[]).length,1);assert.match(row,/data-day-view="2026-11-13" class="month-day today"/);
  for(const status of ['Skipped','Not logged','Planned'])assert.match(row,new RegExp(`aria-label="${status}">${STATUS_MARKERS[status]}</span>`));
  assert.match(row,/data-log-mark="jab"/);
  assert.equal((renderHome(data,{now}).match(/<section class="last-days"/g)||[]).length,1);
  assert.ok(7*44<=360-2*20,'seven targets fit the narrowest requested content width');
});
test('411a: Last 7 days follows Settings DST and midnight, moved occurrences and unavailable plan times',()=>{
  const data=overviewAllFixture('tablets');data.jabs=[];data.occurrence_overrides=[];
  data.settings.timezone='Europe/Copenhagen';const at=Date.parse('2026-03-29T22:30:00Z');
  assert.equal(localDate(at,data.settings.timezone),'2026-03-30');
  data.plans=[{...data.plans[0],rule:'single',start_date:'2026-03-01',dates:['2026-03-01','2026-03-29'],local_time:'02:30',timezone:'Europe/Copenhagen'}];
  data.occurrence_overrides=[{plan_id:data.plans[0].id,original_date:'2026-03-01',scheduled_at:'2026-03-30T08:00:00Z',status:'planned'}];
  data.jabs=[{id:'local-first',custom_id:'enclomiphene',dose:1,occurred_at:'2026-03-23T23:00:00Z'}, {id:'too-old',custom_id:'enclomiphene',dose:1,occurred_at:'2026-03-23T22:59:59Z'}];
  const row=renderLastDays(data,at),cell=date=>row.split(`data-day-view="${date}"`)[1].split('</button>')[0];
  assert.deepEqual([...row.matchAll(/data-day-view="([^"]+)"/g)].map(m=>m[1]),['2026-03-24','2026-03-25','2026-03-26','2026-03-27','2026-03-28','2026-03-29','2026-03-30']);
  assert.match(cell('2026-03-24'),/data-log-mark="jab"/,'00:00 local on 24 Mar counts');assert.doesNotMatch(row,/2026-03-23/);
  assert.match(cell('2026-03-29'),/aria-label="Clock-change time unavailable">◇/);assert.match(row,/Time unavailable/);
  assert.match(cell('2026-03-30'),/aria-label="Moved">↗/,'the move to 30 Mar shows there, as on the Plan calendar');
});
test('custom medicines retain phases, all check-ins and user text without GLP-1 default Watch or Tips',()=>{
  const data=overviewAllFixture('testosterone'),html=renderHome(data,{now});
  assert.match(html,/Day 0 since dose/);assert.match(html,/Day 0 is the dose day/);
  assert.doesNotMatch(html,/<dt>Watch<|<dt>Tip</);
  for(const kind of ['glp1','testosterone','tablets','mixed','first-use']) {
    const page=renderHome(overviewAllFixture(kind),{now});for(const label of ['Mood','Hunger','Cravings','Energy'])assert.match(page,new RegExp('aria-label="'+label+'"'));
  }
  data.phase_text_overrides=['Rising','Peak','Falling','Low'].map(phase=>({substance_key:'overview-testosterone',phase,now_text:'My curve note',watch_text:'My observation',tip_text:'My personal text'}));
  const own=renderHome(data,{now});for(const text of ['My curve note','My observation','My personal text'])assert.ok(own.includes(text));
  // 405c: a GLP-1 medicine without an own pattern or a recent side effect shows no default Watch or Tip either.
  assert.doesNotMatch(renderHome(overviewAllFixture('glp1'),{now}),/<dt>Watch<\/dt>|<dt>Tip<\/dt>/);
});
test('Facts and sources contains the exact owner purpose statement and preserves account facts',()=>{
  const html=renderSources(overviewAllFixture('first-use'));
  assert.ok(html.includes('Peakfade is a precise record of your treatment and how your body responds: doses, plans, supplies, weight, side effects and how you feel. For medicines with published values, Peakfade draws the expected level curve from your own entries, using the half-life, time to peak and bioavailability from the product label or published studies, with every source linked. Your data stays yours: download it any time, share it with a coach, or connect your own AI.'));
  assert.ok(html.includes("Peakfade records, calculates and shows. It doesn't prescribe: doses and timing are decided by you and your prescriber."));
  assert.match(html,/A confirmed backup can also sign you in; Support cannot restore accounts/);
});
test('80 added previews cover all four widths and both themes; shell identifiers and 50 assets remain stable',()=>{
  assert.equal(OVERVIEW_ALL_VARIANTS.length,80);assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);
  for(const {name,width,theme,kind} of OVERVIEW_ALL_VARIANTS) {
    const html=read('../../preview/'+name+'.html');assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));
    assert.doesNotMatch(html,/<script\b|<form\b|href="[#/]/);
    if(kind==='doses')assert.match(html,/<h1>Doses<\/h1>/);
    if(kind.endsWith('-tablets'))assert.doesNotMatch(html,/data-action="log"|data-quick-checkin|data-delete=/);
  }
});
