import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { renderHome, renderJabForm, renderUsage, renderUsageWeek, usageWeek, shell, footer } from '../public/lib/render.js';
import { renderDraftCurve, renderPlanEditor, STATUS_MARKERS } from '../public/lib/planner-ui.js';
import { renderSources } from '../public/lib/sources.js';
import { historyPanel } from '../public/lib/coach-history.js';
import { localDate } from '../public/lib/planner.js';
import { DAY } from '../public/lib/engine.js';
import { SHELL_PATHS, SHELL_VERSION } from '../public/lib/shell-cache.js';
import { overviewAllFixture, renderOverviewAllPreview, OVERVIEW_ALL_NOW as now, OVERVIEW_ALL_VARIANTS } from '../scripts/overview-all-fixtures.mjs';

const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const visible=html=>html.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/g,'').replace(/<[^>]+>/g,' ');
function doseWording(html) {
  const text=visible(html),match=/\bjabs?\b/i.exec(text);
  assert.ok(!match,match?text.slice(Math.max(0,match.index-60),match.index+80):'dose wording');
  for(const match of html.matchAll(/\b(?:aria-label|title|alt|placeholder)="([^"]*)"/g))assert.doesNotMatch(match[1],/\bjabs?\b/i);
}
test('dose wording guard covers every preview, accessible labels and first-use Add without changing identifiers',()=>{
  const wordingErrors=[];
  for(const file of readdirSync(new URL('../../preview/',import.meta.url)))try{doseWording(read('../../preview/'+file));}catch(error){wordingErrors.push(file+': '+error.message);}
  assert.deepEqual(wordingErrors,[]);
  const data=overviewAllFixture('first-use'),home=renderHome(data,{now}),form=renderJabForm(data,{now});
  assert.match(home,/>Add dose<\/button>/);assert.match(home,/>No doses logged<\/h3>/);
  assert.match(home,/any medicine or supplement/);assert.match(form,/>Add dose<\/h2>/);
  assert.doesNotMatch(home,/Level graph|aria-label="Phases"|measured blood level/);
  assert.match(form,/id="jab-form"/);assert.match(form,/Injection site/);
  assert.match(read('../public/app.js'),/confirm\('Delete this dose\?'\)/);
  assert.match(read('../public/lib/logs-ui.js'),/href="\/api\/export\/jabs\.csv" download>Doses · CSV/);
  const history=historyPanel({...data,change_history:{events:[{entity_kind:'occurrence',action:'moved',occurred_at:now,attribution:'you',after_json:JSON.stringify({interval_days:7,max_count:4})}]}});
  doseWording(history);assert.match(history,/Planned dose/);assert.match(history,/Days between doses/);assert.match(history,/Number of doses/);
  doseWording('<a href="#doses" class="jab-row">Doses</a>');
  assert.throws(()=>doseWording('<button>Add jab</button>'));
  assert.throws(()=>doseWording('<button aria-label="Log jab">Add dose</button>'));
});
test('usage-only and first-use laptops use both columns; phone DOM order and modelled phases stay intact',()=>{
  const css=read('../public/styles.css');
  assert.match(css,/@media\(min-width:1000px\)\{\.home-summary\.usage-only \.home-levels\{display:contents\}/);
  assert.doesNotMatch(css,/\.home-summary\.usage-only\{[^}]*max-width:800px/);
  assert.match(css,/@media\(min-width:761px\) and \(max-width:999px\)\{\.home-summary \.usage-medicines \.levels-grid\{grid-template-columns:minmax\(0,1fr\)\}/);
  for(const kind of ['tablets','first-use','watch-tablets','planning-tablets']) {
    const html=renderOverviewAllPreview({kind,width:1440});
    assert.match(html,/class="home-summary usage-only"/);
    assert.ok(html.indexOf('class="levels"')<html.indexOf('class="feeling-panel checkin-panel"'));
    assert.doesNotMatch(html,/class="phase-list"/);
  }
  for(const kind of ['glp1','testosterone','testosterone-no-plan','mixed']) {
    const html=renderHome(overviewAllFixture(kind),{now});
    assert.match(html,/class="home-summary"/);assert.match(html,/class="phase-list"/);
    assert.ok(html.indexOf('class="checkin-controls"')<html.indexOf('class="phase-list"'));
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
test('C1 mixed Overview keeps the modelled last and next dose immediately before usage-only medicines',()=>{
  const verify=html=>{
    const level=html.indexOf('of latest-dose peak'),last=html.indexOf('class="last-jab-line"'),next=html.indexOf('class="next-plans"'),usage=html.indexOf('class="usage-medicines"');
    assert.ok(level>=0&&level<last&&last<next&&next<usage,'level, modelled last dose, modelled next dose, then usage-only medicines');
    assert.match(html,/<\/article><\/div><p class="last-jab-line">/);
    assert.match(html,/Last dose: 0\.6\u00a0mg Tirzepatide/);assert.match(html,/Next dose: 1\u00a0mg Tirzepatide/);
  };
  for(const width of [360,390,1280,1440])verify(renderOverviewAllPreview({kind:'mixed',width}));
  const data=overviewAllFixture('mixed'),html=renderHome(data,{now}),usage=renderUsage(data,now);
  const summary=html.match(/<p class="last-jab-line">[^]*?<\/p><div class="next-plans">[^]*?<\/div>/)[0];
  assert.throws(()=>verify(html.replace(summary,'').replace(usage,usage+summary)),'the former placement after the usage legend must fail');
});
test('C2 first-use Plan link follows its introduction without an empty spacer or wrapper bottom padding',()=>{
  const css=read('../public/styles.css'),intro='Add a dose of any medicine or supplement to start your record.';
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
test('This week is seven calendar days with Plan markers, blanks and one accessible 44px link per day',()=>{
  const data=overviewAllFixture('tablets'),days=usageWeek(data,'enclomiphene',now);
  assert.deepEqual(days.map(day=>day.date),['2026-11-07','2026-11-08','2026-11-09','2026-11-10','2026-11-11','2026-11-12','2026-11-13']);
  assert.deepEqual(days.map(day=>day.status),[null,'Logged','Not logged','Logged','Skipped','Not logged','Logged']);
  assert.equal(usageWeek(data,'vitamin-d',now).at(-1).status,'Planned');
  const html=renderUsageWeek(data,data.substances.find(s=>s.id==='enclomiphene'),now);
  assert.equal((html.match(/class="usage-week-day"/g)||[]).length,7);
  assert.equal((html.match(/aria-current="date"/g)||[]).length,1);
  assert.match(html,/href="#plan\/2026-11-07" aria-label="Enclomiphene: Saturday, 7 November 2026, No entry"/);
  assert.match(html,/aria-label="Enclomiphene: Friday, 13 November 2026, 1 logged"/);
  for(const status of ['Logged','Skipped','Not logged','Planned'])assert.ok(renderHome(data,{now}).includes(`${STATUS_MARKERS[status]}</span> ${status}`));
  const css=read('../public/styles.css');assert.match(css,/\.usage-week-day\{[^}]*min-width:44px;min-height:44px/);
  assert.match(css,/\.usage-week-day\{[^}]*font-size:14px/);
  assert.match(css,/\.usage-week-days\{display:grid;grid-template-columns:repeat\(7,minmax\(0,1fr\)\);gap:0\}/);
  assert.ok(7*44<=360-2*20,'seven targets fit the narrowest requested content width');
});
test('weekly marks preserve partial days and actual linked dates, ignore future logs and other medicines',()=>{
  const data=overviewAllFixture('tablets'),before=JSON.stringify(data);
  const initial=usageWeek(data,'enclomiphene',now);assert.equal(JSON.stringify(data),before);
  const sample=data.jabs.find(j=>j.custom_id==='enclomiphene');
  data.jabs.push({...sample,id:'extra-dose',occurred_at:'2026-11-09T08:00:00.000Z'});
  data.jabs.push({...sample,id:'future-dose',occurred_at:'2026-11-13T22:00:00.000Z'});
  const partial=usageWeek(data,'enclomiphene',now);assert.equal(partial[2].status,'Not logged');assert.deepEqual(partial[2].counts,{'Logged':1,'Not logged':1});
  assert.deepEqual(partial.at(-1),initial.at(-1));
  const linked=data.jabs.find(j=>j.id==='enclomiphene-08');linked.occurred_at='2026-11-07T21:00:00.000Z';
  const moved=usageWeek(data,'enclomiphene',now);assert.equal(moved[0].status,'Logged');assert.equal(moved[1].status,null);
  data.jabs=data.jabs.filter(j=>j.custom_id!=='vitamin-d');assert.deepEqual(usageWeek(data,'enclomiphene',now),moved);
});
test('weekly dates respect Settings DST and midnight, moved occurrences and unavailable plan times',()=>{
  const data=overviewAllFixture('tablets');data.jabs=[];data.occurrence_overrides=[];
  data.settings.timezone='Europe/Copenhagen';const at=Date.parse('2026-03-29T22:30:00Z');
  assert.equal(localDate(at,data.settings.timezone),'2026-03-30');
  data.plans=[{...data.plans[0],rule:'single',start_date:'2026-03-01',dates:['2026-03-01','2026-03-29'],local_time:'02:30',timezone:'Europe/Copenhagen'}];
  data.occurrence_overrides=[{plan_id:data.plans[0].id,original_date:'2026-03-01',scheduled_at:'2026-03-30T08:00:00Z',status:'planned'}];
  data.jabs=[{id:'local-first',custom_id:'enclomiphene',dose:1,occurred_at:'2026-03-23T23:00:00Z'}, {id:'too-old',custom_id:'enclomiphene',dose:1,occurred_at:'2026-03-23T22:59:59Z'}];
  const days=usageWeek(data,'enclomiphene',at);
  assert.deepEqual(days.map(d=>d.date),['2026-03-24','2026-03-25','2026-03-26','2026-03-27','2026-03-28','2026-03-29','2026-03-30']);
  assert.deepEqual(days[0].counts,{Logged:1});assert.equal(days[5].clockGap,true);assert.equal(days[5].status,'Planned');assert.equal(days[6].status,'Planned');
  assert.match(renderUsageWeek(data,data.substances.find(s=>s.id==='enclomiphene'),at),/clock-change time unavailable/);
});
test('custom medicines retain phases, all check-ins and user text without GLP-1 default Watch or Tips',()=>{
  const data=overviewAllFixture('testosterone'),html=renderHome(data,{now});
  assert.match(html,/Day 0 since dose/);assert.match(html,/Day 0 is the dose day/);
  assert.doesNotMatch(html,/<dt>Watch<|<dt>Tip</);
  for(const kind of ['glp1','testosterone','tablets','mixed','first-use']) {
    const page=renderHome(overviewAllFixture(kind),{now});for(const label of ['Feel','Hunger','Cravings','Readiness'])assert.match(page,new RegExp('aria-label="'+label+'"'));
  }
  data.phase_text_overrides=['Rising','Peak','Falling','Low'].map(phase=>({substance_key:'overview-testosterone',phase,now_text:'My curve note',watch_text:'My observation',tip_text:'My personal text'}));
  const own=renderHome(data,{now});for(const text of ['My curve note','My observation','My personal text'])assert.ok(own.includes(text));
  assert.match(renderHome(overviewAllFixture('glp1'),{now}),/<dt>Watch<\/dt>/);
});
test('Facts and sources contains the exact owner purpose statement and preserves account facts',()=>{
  const html=renderSources(overviewAllFixture('first-use'));
  assert.ok(html.includes('Peakfade is a precise record of your treatment and how your body responds: doses, plans, supplies, weight, side effects and how you feel. For medicines with published values, Peakfade draws the expected level curve from your own entries, using the half-life, time to peak and bioavailability from the product label or published studies, with every source linked. Your data stays yours: download it any time, share it with a coach, or connect your own AI.'));
  assert.ok(html.includes("Peakfade records, calculates and shows. It doesn't prescribe: doses and timing are decided by you and your prescriber."));
  assert.match(html,/A confirmed backup can also sign you in; Support cannot restore accounts/);
});
test('80 added previews cover all four widths and both themes; shell identifiers and 50 assets remain stable',()=>{
  assert.equal(OVERVIEW_ALL_VARIANTS.length,80);assert.equal(SHELL_VERSION,'plan-next-doses-1');assert.equal(SHELL_PATHS.length,63);
  for(const {name,width,theme,kind} of OVERVIEW_ALL_VARIANTS) {
    const html=read('../../preview/'+name+'.html');assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));
    assert.doesNotMatch(html,/<script\b|<form\b|href="[#/]/);
    if(kind==='doses')assert.match(html,/<h1>Doses<\/h1>/);
    if(kind.endsWith('-tablets'))assert.doesNotMatch(html,/data-action="log"|data-quick-checkin|data-delete=/);
  }
});
