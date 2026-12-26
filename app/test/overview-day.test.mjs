import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createContext, runInContext } from 'node:vm';
import { installCoachHarness } from './coach-client-harness.mjs';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as chart from '../public/lib/chart.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as planner from '../public/lib/planner.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as setupUI from '../public/lib/setup.js';
import * as sessionUI from '../public/lib/session.js';
import * as sourcesUI from '../public/lib/sources.js';
import { renderWellness, loadWellness } from '../public/lib/wellness.js';
import { hasAppMeasurements, metricDayView, SIGNAL_HELP, BODY_STATUS_SOURCE } from '../public/lib/metric-ui.js';
import { renderDayView, dayViewBody, DAY_VIEW_ID } from '../public/lib/day-view.js';
import { phaseTexts, recentEffect, recentEffectTip, DEFAULT_TIPS, WATCH, WATCH_SETTLING, FLUID_TIP } from '../public/lib/phases.js';
import { readOnlyMarkup, viewAction, banner } from '../public/lib/coach-view.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { DAY } from '../public/lib/engine.js';
import { withLogs, plannerFixture } from '../scripts/fixtures.mjs';
import { overviewDayFixture, personalFixture, usageFixture, watchOnlyFixture, tipOnlyFixture, OVERVIEW_DAY_NOW as NOW, TODAY_NOW, OVERVIEW_DAY_PAGES } from '../scripts/overview-day-previews.mjs';
import { garminValues } from '../scripts/garmin-fixtures.mjs';

// overview-day-1 (Daniel 27 Nov 2026: 405c, 407a, 410a, 411a; 418a, 419a, 420a) and overview-day-2
// (430a laptop columns, 431a Tip reason, 432a phase card order and fold). Synthetic data only.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const { renderHome, renderJabs } = render;
const css=read('../public/styles.css');
const text=html=>html.replace(/<[^>]+>/g,' ').replace(/[ \t\n]+/g,' ');
const card=(html,name)=>html.split('<article class="phase-row">').slice(1).find(part=>part.startsWith(`<h2>${name}`))??'';
const ZONE='Europe/Copenhagen',at=(day,time)=>new Date(Date.parse(`${day}T${time}:00+01:00`)).toISOString();
const effect=(id,day,time,effectId,type)=>({id,occurred_at:at(day,time),timezone:ZONE,effect_id:effectId,type,severity:1,notes:''});

// 405c: Overview's phase card keeps only what is about you.
test('405c: without an own pattern, a recent side effect or saved text there is no Watch and no Tip; the general texts are gone',()=>{
  const data=overviewDayFixture(),html=renderHome(data,{now:NOW}),phase=card(html,'Tirzepatide');
  assert.ok(phase,'the phase card is there');assert.match(phase,/<h2>Tirzepatide · Low<\/h2>/);
  assert.doesNotMatch(phase,/<dt>Watch<\/dt>|<dt>Tip<\/dt>/);
  for(const general of [WATCH.tirzepatide,WATCH_SETTLING,FLUID_TIP,...DEFAULT_TIPS.map(t=>t.text)])assert.ok(!html.includes(chart.escapeHTML(general)),general);
  // Direct violation: the baseline's general Watch would be caught by the same check.
  assert.throws(()=>assert.doesNotMatch(phase.replace('</dl>',`<dt>Watch</dt><dd class="watch-lines"><p>${WATCH.tirzepatide}</p></dd></dl>`),/<dt>Watch<\/dt>/));
});
test('405c: the own-pattern Watch and a Tip for a side effect today or yesterday stay; two days ago, another medicine or a dose increase give none',()=>{
  const data=personalFixture(),phase=card(renderHome(data,{now:NOW}),'Tirzepatide');
  assert.match(phase,/<dt>Watch<\/dt><dd class="watch-lines"><p>After your recent doses you logged nausea on day 6, 3 of 7 times\.<\/p><\/dd>/);
  assert.match(phase,/<dt>Tip<\/dt><dd class="tip-lines"><p>Constipated\? Drink plenty of water/);
  const g=plannerUI.graphData(data,NOW,NOW+30*DAY),state={phase:'Low',day:6};
  assert.equal(recentEffectTip(data,'tirzepatide',NOW),DEFAULT_TIPS[1]);
  // Yesterday counts (Thu 26 Nov); two days ago (Wed 25 Nov) does not.
  const moved={...data,side_effects:data.side_effects.map(e=>e.id==='sample-effect-1126'?{...e,occurred_at:at('2026-11-25','21:00')}:e)};
  assert.equal(recentEffectTip(moved,'tirzepatide',NOW),null);assert.doesNotMatch(card(renderHome(moved,{now:NOW}),'Tirzepatide'),/<dt>Tip<\/dt>/);
  // Another medicine's side effect, or no effect at all after a dose increase, gives no tip.
  assert.equal(recentEffectTip(data,'semaglutide',NOW),null);
  const increased=overviewDayFixture();increased.jabs[0]={...increased.jabs[0],dose:7.5};
  assert.equal(phaseTexts(increased,'tirzepatide',{...state,last:{at:Date.parse(increased.jabs[0].occurred_at)}},NOW).tips.length,0);
  assert.ok(g.substances.length);
});
test('405c: a Watch or Tip text you or your coach saved for the phase is shown with "Your text"',()=>{
  const data=overviewDayFixture();data.phase_text_overrides=[{substance_key:'tirzepatide',phase:'Low',now_text:'',watch_text:'My own watch line',tip_text:'My own tip line'}];
  const phase=card(renderHome(data,{now:NOW}),'Tirzepatide');
  assert.match(phase,/<dt>Watch<\/dt><dd class="watch-lines"><p>My own watch line<\/p><small>Your text<\/small><\/dd>/);
  assert.match(phase,/<dt>Tip<\/dt><dd class="tip-lines"><p>My own tip line<\/p><small>Your text<\/small><\/dd>/);
});
// 432a: heading, day line, progress, Next, Now, All phases, Watch with its "Your logs" line, Tip (431a reason), Day 0 note, Facts and sources.
const inOrder=(html,parts)=>{const positions=parts.map(part=>html.indexOf(part));assert.ok(positions.every(p=>p>=0),JSON.stringify(positions));assert.deepEqual([...positions].sort((a,b)=>a-b),positions);};
test('432a: card order is heading, day line, progress, Next, Now, All phases, Watch, Your logs, Tip and its reason, the Day 0 note and Facts and sources',()=>{
  const phase=card(renderHome(personalFixture(),{now:NOW}),'Tirzepatide');
  inOrder(phase,['<h2>Tirzepatide · Low</h2>','Day 6 since dose','class="phase-progress"','class="next-phase"','<dt>Now</dt>','<details class="all-phases" data-phases="tirzepatide">','<dt>Watch</dt>','<dt>Tip</dt>','<small class="tip-reason">','Day 0 is the dose day','>Facts and sources</a>']);
  // All phases follows Now directly: nothing but whitespace between the Now list and the disclosure.
  assert.match(phase,/<dt>Now<\/dt><dd>[^<]*<\/dd><\/dl>\s*<details class="all-phases"/);
  // A saved Watch keeps the own-pattern line as "Your logs" right under it, before the Tip
  // (one more day-6 nausea, Fri 16 Oct, makes the pattern 4 of 7 doses).
  const saved=personalFixture();saved.side_effects.push(effect('sample-nausea-1016','2026-10-16','19:30','effect-1','Nausea'));
  saved.phase_text_overrides=[{substance_key:'tirzepatide',phase:'Low',now_text:'',watch_text:'My own watch line',tip_text:''}];
  inOrder(card(renderHome(saved,{now:NOW}),'Tirzepatide'),['<dt>Now</dt>','<details class="all-phases"','<dt>Watch</dt>','My own watch line','<p class="your-logs">Your logs: nausea on day 6 after 4 of your last 7 doses.</p>','<dt>Tip</dt>','Day 0 is the dose day']);
  // Direct violation: the overview-day-1 order (Watch before All phases) fails the same check.
  const day1=phase.replace(/(<details class="all-phases"[\s\S]*?<\/details>)(\s*)(<dl class="phase-texts phase-watch">[\s\S]*?<\/dl>)/,'$3$2$1');
  assert.notEqual(day1,phase);assert.throws(()=>inOrder(day1,['<dt>Now</dt>','<details class="all-phases"','<dt>Watch</dt>']));
});
const fold=(html,name)=>{const m=card(html,name).match(/<details class="all-phases" data-phases="[^"]+"( open)?>/);assert.ok(m,name);return m[1]?'open':'folded';};
const savedText=(key,text)=>{const d=overviewDayFixture();d.phase_text_overrides=[{substance_key:'tirzepatide',phase:'Low',now_text:'',watch_text:'',tip_text:'',[key]:text}];return d;};
test('432a: All phases is open without Watch or Tip and folded with either, saved texts included, per card and at every width',()=>{
  const cases=[['none',overviewDayFixture(),'open'],['Watch only',watchOnlyFixture(),'folded'],['Tip only',tipOnlyFixture(),'folded'],['both',personalFixture(),'folded'],
    ['saved Watch',savedText('watch_text','My own watch line'),'folded'],['saved Tip',savedText('tip_text','My own tip line'),'folded'],['saved Now only (nearby valid case)',savedText('now_text','My own now line'),'open']];
  for(const [label,data,expected] of cases)for(const width of [360,390,1440])assert.equal(fold(renderHome(data,{now:NOW,chartWidth:width}),'Tirzepatide'),expected,`${label} at ${width} px`);
  // Per card: the own pattern is on Mounjaro only; the new Ozempic card shows neither and stays open.
  const two=renderHome(withSema(watchOnlyFixture()),{now:NOW});
  assert.doesNotMatch(card(two,'Semaglutide'),/<dt>(?:Watch|Tip)<\/dt>/);
  assert.equal(fold(two,'Tirzepatide'),'folded');assert.equal(fold(two,'Semaglutide'),'open');
  // Direct violation: the overview-day-1 start (always open) is not what the rule gives a Watch card.
  assert.equal(fold(renderHome(watchOnlyFixture(),{now:NOW,phasesOpen:true}),'Tirzepatide'),'open');
  assert.notEqual(fold(renderHome(watchOnlyFixture(),{now:NOW}),'Tirzepatide'),'open');
});
test('432a: no divider and no extra gap above All phases; other disclosures keep their line',()=>{
  const check=source=>{
    const block=source.slice(source.indexOf('/* Overview day 1'),source.indexOf('/* Wellness: the quick check-in'));
    for(const rule of ['.phase-texts.phase-now{margin-bottom:8px}','.phase-row .all-phases{border-top:0;padding-top:0}'])assert.ok(block.includes(rule),rule);
    // Same specificity as the laptop .home-summary rules, so these must come later in the file.
    assert.ok(source.indexOf('.phase-row .all-phases{border-top:0;padding-top:0}')>source.indexOf('.home-summary .all-phases{padding:8px 0}'));
    assert.ok(source.indexOf('.phase-texts.phase-now{margin-bottom:8px}')>source.indexOf('.home-summary .phase-texts{margin:18px 0;row-gap:16px}'));
  };
  check(css);
  assert.throws(()=>check(css.replace('.phase-row .all-phases{border-top:0;padding-top:0}','')),'without the rule the generic details line returns');
  assert.ok(css.includes('details{border-top:1px solid var(--border);padding:18px 0}'),'the generic disclosure line stays for everything else');
});

// 431a: the Tip says why it is shown.
const reason=html=>card(html,'Tirzepatide').match(/<small class="tip-reason">([^<]*)<\/small>/)?.[1];
test('431a: a Tip from a recent side effect says why: the newest triggering entry, lowercased, today or yesterday',()=>{
  const tip=tipOnlyFixture();
  assert.match(card(renderHome(tip,{now:NOW}),'Tirzepatide'),/<dt>Tip<\/dt><dd class="tip-lines"><p>Constipated\? [^<]*<\/p><small class="tip-reason">Because you logged constipation yesterday\.<\/small><\/dd><\/dl>/);
  assert.ok(css.includes('.phase-texts small{display:block;color:var(--muted)}'),'the existing small muted style');
  // The same entry earlier today.
  const today=tipOnlyFixture();today.side_effects=today.side_effects.map(e=>e.id==='sample-effect-1126'?{...e,occurred_at:at('2026-11-27','10:00')}:e);
  assert.equal(reason(renderHome(today,{now:NOW})),'Because you logged constipation today.');
  // The newest triggering entry decides: nausea at 12:00 today after yesterday's constipation.
  const newest=tipOnlyFixture();newest.side_effects.push(effect('sample-nausea-1127','2026-11-27','12:00','effect-1','Nausea'));
  const r=recentEffect(newest,'tirzepatide',NOW);
  assert.deepEqual([r.name,r.when,r.reason],['nausea','today','Because you logged nausea today.']);assert.equal(r.tip,recentEffectTip(newest,'tirzepatide',NOW));
  assert.equal(reason(renderHome(newest,{now:NOW})),'Because you logged nausea today.');assert.match(card(renderHome(newest,{now:NOW}),'Tirzepatide'),/<p>Feeling sick\?/);
  // Lowercased as Watch does, whatever the stored effect name looks like.
  const named=tipOnlyFixture();named.effect_types=named.effect_types.map(t=>t.id==='effect-4'?{...t,name:'Constipation'}:t);
  assert.equal(recentEffect(named,'tirzepatide',NOW).name,'constipation');
  // Nearby valid cases: no recent entry gives no Tip and no reason; two days ago is too old.
  assert.equal(recentEffect(overviewDayFixture(),'tirzepatide',NOW),null);assert.doesNotMatch(renderHome(overviewDayFixture(),{now:NOW}),/tip-reason|Because you logged/);
  const old=tipOnlyFixture();old.side_effects=old.side_effects.map(e=>e.id==='sample-effect-1126'?{...e,occurred_at:at('2026-11-25','21:00')}:e);
  assert.equal(reason(renderHome(old,{now:NOW})),undefined);
});
test('431a: a saved Tip keeps "Your text" and gets no reason line; coach views show the same card; API and MCP never computed the Tip',()=>{
  const saved=tipOnlyFixture();saved.phase_text_overrides=[{substance_key:'tirzepatide',phase:'Low',now_text:'',watch_text:'',tip_text:'My own tip line'}];
  const phase=card(renderHome(saved,{now:NOW}),'Tirzepatide');
  assert.match(phase,/<dt>Tip<\/dt><dd class="tip-lines"><p>My own tip line<\/p><small>Your text<\/small><\/dd><\/dl>/);assert.doesNotMatch(phase,/tip-reason|Because you logged/);
  // Read-only coach views (watch and planning) keep the Tip and its reason.
  for(const planning of [false,true]){
    const shared=readOnlyMarkup(renderHome({...tipOnlyFixture(),view_context:{role:planning?'plan':'watch',shared_name:'Alex',picker_code:'K4P8'}},{now:NOW}),planning);
    assert.equal(reason(shared),'Because you logged constipation yesterday.',planning?'planning':'watch');
  }
  // REST and MCP read only saved phase texts; the computed Tip and its reason never reach them.
  const files=[...readdirSync(new URL('../server/',import.meta.url)).filter(n=>n.endsWith('.js')).map(n=>'../server/'+n),'../mcp-ui/view.js','../mcp-ui/charts.js'];
  for(const file of files)assert.doesNotMatch(read(file),/\b(?:recentEffect|recentEffectTip|tip_reason|phaseTexts)\b/,file);
});
test('405c: the Doses Side effects panel links "Common side effects and tips" to Facts and sources, for owners and coaches',()=>{
  for(const viewer of [{},{view_context:{role:'watch',shared_name:'Alex',picker_code:'K4P8'}}]){
    const panel=renderJabs({...personalFixture(),...viewer},{now:NOW}).split('<section class="panel jabs-effects">')[1].split('</section>')[0];
    assert.match(panel,/<p class="fine"><a href="#sources\/side-effects">Common side effects and tips<\/a><\/p>/);
    assert.equal(panel.includes('Manage custom effects'),!viewer.view_context);
  }
  assert.equal(sourcesUI.sourceTarget('#sources/side-effects'),'source-side-effects');
  assert.match(sourcesUI.renderSources(personalFixture()),/<h2 id="source-side-effects" tabindex="-1">Side effects<\/h2>[\s\S]*<h2 id="source-tips" tabindex="-1">Tips<\/h2>/);
});
test('405c: REST and MCP never used the general texts; server code reads only saved phase texts and the phase label',()=>{
  const files=readdirSync(new URL('../server/',import.meta.url)).filter(n=>n.endsWith('.js')).map(n=>'../server/'+n);
  for(const file of files)assert.doesNotMatch(read(file),/\b(?:phaseTexts|defaultPhaseTexts|recentEffectTip|dailyTip|DEFAULT_TIPS|WATCH_SETTLING|FLUID_TIP)\b/,file);
  assert.doesNotMatch(read('../public/lib/phases.js'),/dailyTip/);
});

// 419a and 418a: Facts and sources changes only its Tips sentence and gains the Wellness anchor with the Body status help.
test('419a and 418a: Facts and sources is unchanged apart from the Tips sentence and the Wellness anchor and help text',()=>{
  // Golden hashes of the due-match-1 (baseline) renderSources output for the same fixture, owner and coach.
  // dose-enable-1: the fixture's catalog follows the switch (on); these bytes are the page with it off, without 0040's entries
  // (test/medicine-reference.test.mjs reads the page with them).
  const off=data=>({...data,choices:data.choices.filter(m=>!['cagrisema','glemway'].includes(m.id)),substances:data.substances.filter(s=>s.id!=='cagrilintide')});
  for(const [viewer,golden] of [[{},'74b1b5f0ed0dda5229a416c650f142ad851fae6edc92d71e8b2151ffb45ade83'],[{view_context:{role:'watch'}},'7cb65821c9745ae9052c0a070da72ede8f37a4e9b07eaad9d395642b214d32a9']]){
    const html=sourcesUI.renderSources({...off(withLogs(plannerFixture())),...viewer});
    assert.ok(html.includes('The same five default tips apply to semaglutide, tirzepatide and retatrutide. Overview shows a tip only when it fits a side effect you logged in the last 2 days, or when you or your coach saved one for that phase.'));
    assert.doesNotMatch(html,/Overview shows one at a time/);
    const wellness=html.split('<h2 id="source-wellness" tabindex="-1">Wellness</h2>')[1].split('</section>')[0];assert.ok(wellness.endsWith(`<p>${chart.escapeHTML(SIGNAL_HELP)}</p>`));
    const undone=html.replace('Overview shows a tip only when it fits a side effect you logged in the last 2 days, or when you or your coach saved one for that phase.','Overview shows one at a time.')
      .replace('<h2 id="source-wellness" tabindex="-1">Wellness</h2>','<h2>Wellness</h2>').replace(`<p>${chart.escapeHTML(SIGNAL_HELP)}</p></section>`,'</section>')
      // 525a (29 Nov 2026): the Wellness sentence names weight, Garmin and Intervals.icu and links to the device list.
      .replace("<p>Weight, resting heart rate, HRV and sleep can be entered by hand or come from Garmin or Intervals.icu. <a href=\"https://peakfade.com/#devices\" target=\"_blank\" rel=\"noreferrer\">See which devices work</a>.</p>","<p>Resting heart rate, HRV and sleep can be entered by hand or come from a connected source.</p>")
      // Round 5 part 2a (134c): the check-in names Mood and Energy.
      .replace('Mood, Hunger, Cravings and Energy are your own ratings.','Feel, Hunger, Cravings and Readiness are your own ratings.')
      // site-guide-1 (18 Dec 2026): the Injection sites section after Phases is the only addition.
      .replace(/\n    <section class="panel sources-group"><h2 id="source-injection-sites" tabindex="-1">[\s\S]*?<\/section>/,'');
    assert.equal(createHash('sha256').update(undone).digest('hex'),golden);
  }
  assert.equal(BODY_STATUS_SOURCE,'wellness');assert.equal(sourcesUI.sourceTarget('#sources/wellness'),'source-wellness');
});

// 420a: each level medicine card shows its own newest dose.
const lastLine=html=>html.match(/<p class="last-jab-line">[\s\S]*?<\/p>/g)??[];
const plain=html=>text(html).replace(/ /g,' ').replace(/ +/g,' ').trim();
test('420a: a level card keeps its Last dose line when a usage-only medicine was logged after it (direct negative control)',()=>{
  const data=usageFixture(),html=renderHome(data,{now:NOW}),level=html.split('<div class="levels-grid">')[1].split('</div>')[0];
  const newest=[...data.jabs].sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at))[0];assert.equal(newest.custom_id,'custom-metformin','the newest dose is the usage-only tablet');
  assert.deepEqual(lastLine(level).map(plain),['Last dose: 5 mg Mounjaro · Sat 21 Nov 09:10 CET · Abdomen Above Navel']);
  assert.match(level,/<p class="last-jab-line">[^]*<\/p><\/article>/,'inside the Tirzepatide card');
  // Negative control: the baseline rule (show the line only when the newest dose overall has a level) hides it here.
  const baselineRule=hasLevelOfNewest=>hasLevelOfNewest?html:html.replace(/<p class="last-jab-line">[\s\S]*?<\/p>/,'');
  assert.equal(lastLine(baselineRule(false).split('<div class="levels-grid">')[1].split('</div>')[0]).length,0);
  assert.throws(()=>assert.equal(lastLine(baselineRule(false).split('<div class="levels-grid">')[1].split('</div>')[0]).length,1));
  // The usage-only card keeps its own Last dose and Next dose lines.
  assert.match(html,/<h3>Metformin<\/h3><p class="fine">By mouth<\/p><p>Last dose: 500 mg · 25 Nov 2026, 20:05[^]*?Next dose: 500 mg · 27 Nov 2026, 20:00/);
});
test('420a: two level medicines each show their own newest dose and site; a medicine with only a plan shows none',()=>{
  const data=overviewDayFixture(),sema={...data.jabs[0],id:'sample-sema',substance_id:'semaglutide',brand_id:'ozempic',dose:0.5,site_id:'site-3',occurred_at:at('2026-11-25','08:00')};
  data.jabs=[sema,...data.jabs];
  const html=renderHome(data,{now:NOW}),grid=html.split('<div class="levels-grid">')[1].split('</div>')[0];
  const cards=grid.split('<article class="level-card">').slice(1);
  const lines=cards.map(c=>plain(lastLine(c)[0]??''));
  assert.deepEqual(lines.sort(),['Last dose: 0.5 mg Ozempic · Wed 25 Nov 08:00 CET · Abdomen Upper Right','Last dose: 5 mg Mounjaro · Sat 21 Nov 09:10 CET · Abdomen Above Navel'].sort());
  for(const one of cards)assert.equal(lastLine(one).length,1,'each card its own line');
  const planned=overviewDayFixture();planned.jabs=[];
  assert.equal(lastLine(renderHome(planned,{now:NOW})).length,0);
});

// 411a: one Last 7 days row on Overview.
const row=html=>html.split('<section class="last-days"')[1]?.split('</section>')[0]??'';
const rowDays=html=>[...row(html).matchAll(/data-day-view="([^"]+)"/g)].map(m=>m[1]);
const cellOf=(html,attr,date)=>{const m=html.match(new RegExp(`<button type="button" data-${attr}="${date}"[^>]*><span>\\d+</span>([\\s\\S]*?)</button>`));return m?.[1];};
test('411a: seven local days ending today, today marked, each cell the same as the Plan month cell, both keys',()=>{
  const data=usageFixture(),html=renderHome(data,{now:NOW});
  assert.deepEqual(rowDays(html),['2026-11-21','2026-11-22','2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27']);
  assert.match(row(html),/data-day-view="2026-11-27" class="month-day today" aria-haspopup="dialog" aria-label="Friday, 27 November 2026[^"]*, Today" aria-current="date"/);
  assert.equal((row(html).match(/aria-current="date"/g)??[]).length,1);
  const plan=plannerUI.renderPlan(data,{now:NOW,month:'2026-11'});
  for(const date of rowDays(html))assert.equal(cellOf(row(html),'day-view',date),cellOf(plan,'calendar-day',date),date);
  for(const key of ['Doses','Weight','Side effects','Check-ins','Planned','Moved','Skipped','Not logged'])assert.ok(row(html).includes(key),key);
  assert.match(row(html),/aria-label="Skipped">×<\/span>[^]*aria-label="Not logged">·<\/span>[^]*aria-label="Planned">□<\/span>/);
  assert.match(row(html),/<p class="fine">Doses in mg\. Tap a day for details and entries\.<\/p>/);
});
test('411a: the row follows the Settings zone east of UTC near midnight, and spans a month change like the Plan calendar',()=>{
  const data=overviewDayFixture();data.settings={...data.settings,timezone:'Pacific/Kiritimati'};
  const late=Date.parse('2026-11-27T10:30:00Z');assert.equal(planner.localDate(late,'Pacific/Kiritimati'),'2026-11-28');
  assert.deepEqual(rowDays(renderHome(data,{now:late})),['2026-11-22','2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27','2026-11-28']);
  const december=Date.parse('2026-12-02T12:00:00+01:00'),html=renderHome(overviewDayFixture(),{now:december});
  assert.deepEqual(rowDays(html),['2026-11-26','2026-11-27','2026-11-28','2026-11-29','2026-11-30','2026-12-01','2026-12-02']);
  for(const [date,month] of [['2026-11-28','2026-11'],['2026-12-01','2026-12']])assert.equal(cellOf(row(html),'day-view',date),cellOf(plannerUI.renderPlan(overviewDayFixture(),{now:december,month}),'calendar-day',date),date);
});
test('411a: hidden for an empty account, shown to coaches with days that stay openable, and no week strip remains',()=>{
  const empty=overviewDayFixture();for(const key of ['jabs','plans','weights','side_effects','check_ins'])empty[key]=[];
  assert.equal(row(renderHome(empty,{now:NOW})),'');assert.equal(plannerUI.hasEntries(empty),false);
  for(const key of ['jabs','plans','weights','side_effects','check_ins']){const one=overviewDayFixture();for(const other of ['jabs','plans','weights','side_effects','check_ins'])if(other!==key)one[other]=[];assert.ok(plannerUI.hasEntries(one),key);}
  const coach={...overviewDayFixture(),view_context:{role:'watch',shared_name:'Alex',picker_code:'K4P8'}};
  const shared=readOnlyMarkup(renderHome(coach,{now:NOW}));assert.equal([...shared.matchAll(/data-day-view="/g)].length,7);
  assert.ok(viewAction({hasAttribute:name=>name==='data-day-view',dataset:{}}),'the coach allowlist keeps the day cells');
  assert.doesNotMatch(renderHome(usageFixture(),{now:NOW}),/usage-week|This week/);
  assert.doesNotMatch(css,/\.usage-week/);
});

// 430a: laptop balance with two column containers (replaces the 407a grid row spans).
const columns=html=>({left:html.split('<div class="home-levels">')[1].split('<div class="home-side">')[0],right:html.split('<div class="home-side">')[1].split('<section class="panel graph-panel">')[0]});
const blocks=part=>[...part.matchAll(/<section class="(levels|feeling-panel checkin-panel|phase-list|last-days)"/g)].map(m=>m[1].split(' ').pop());
const withSema=data=>{data.jabs=[{...data.jabs[0],id:'sample-sema',substance_id:'semaglutide',brand_id:'ozempic',dose:0.5,site_id:'site-3',occurred_at:at('2026-11-25','08:00')},...data.jabs];return data;};
const pillOnly=()=>{const d=usageFixture();d.jabs=d.jabs.filter(j=>j.custom_id);d.plans=d.plans.filter(p=>p.custom_id);d.occurrence_overrides=d.occurrence_overrides.filter(o=>o.plan_id==='sample-daily-pill');return d;};
test('430a: reading order Now, check-in (left column), then the phase card(s) and Last 7 days (right column)',()=>{
  const one=renderHome(overviewDayFixture(),{now:NOW});
  assert.deepEqual(blocks(columns(one).left),['levels','checkin-panel']);assert.deepEqual(blocks(columns(one).right),['phase-list','last-days']);
  inOrder(one,['<section class="levels"','<section class="feeling-panel checkin-panel"','<section class="phase-list"','<section class="last-days"','<section class="panel graph-panel"']);
  // Two level medicines: both cards in the right column (that column is longer, accepted).
  const two=renderHome(withSema(personalFixture()),{now:NOW});
  assert.deepEqual(blocks(columns(two).right),['phase-list','last-days']);assert.equal((columns(two).right.match(/<article class="phase-row">/g)??[]).length,2);
  // No level medicine: Now on the left; Last 7 days and then the check-in on the right.
  const pill=renderHome(pillOnly(),{now:NOW});
  assert.match(pill,/<div class="home-summary usage-only">/);assert.deepEqual(blocks(columns(pill).left),['levels']);assert.deepEqual(blocks(columns(pill).right),['last-days','checkin-panel']);
  // A level medicine that is only planned has no phase card yet: the check-in moves right too (nearby case).
  const plannedOnly=overviewDayFixture();plannedOnly.jabs=[];plannedOnly.occurrence_overrides=[];
  const planned=renderHome(plannedOnly,{now:NOW});assert.doesNotMatch(planned,/<article class="phase-row">/);
  assert.deepEqual(blocks(columns(planned).left),['levels']);assert.deepEqual(blocks(columns(planned).right),['phase-list','last-days','checkin-panel']);
  // First use: nothing logged, so no Last 7 days; the check-in is the right column.
  const empty=overviewDayFixture();for(const key of ['jabs','plans','weights','side_effects','check_ins'])empty[key]=[];
  const first=renderHome(empty,{now:NOW});assert.deepEqual(blocks(columns(first).left),['levels']);assert.deepEqual(blocks(columns(first).right),['checkin-panel']);
  // Coaches see the same columns.
  const coach=readOnlyMarkup(renderHome({...overviewDayFixture(),view_context:{role:'watch',shared_name:'Alex',picker_code:'K4P8'}},{now:NOW}));
  assert.deepEqual(blocks(columns(coach).left),['levels','checkin-panel']);assert.deepEqual(blocks(columns(coach).right),['phase-list','last-days']);
});
test('430a and 434a: CSS: two column containers from 1000 px, each stacking from the top; below it the phone order Now, phases, check-in, Last 7 days',()=>{
  const verify=source=>{
    const block=source.slice(source.indexOf('/* Overview day 1'),source.indexOf('/* Wellness: the quick check-in'));
    const phone=block.match(/@media\(max-width:999px\)\{([^@]*?)\n\}/)?.[1]??'',laptop=block.match(/@media\(min-width:1000px\)\{([^@]*?)\n\}/)?.[1]??'';
    for(const rule of ['.home-summary{display:flex;flex-direction:column}','.home-side{display:contents}','.home-summary .levels{order:1}','.home-summary .phase-list{order:2}','.home-summary .checkin-panel{order:3}','.home-summary .last-days{order:4}'])assert.ok(phone.includes(rule),rule);
    assert.ok(laptop.includes('.home-summary .home-levels,.home-summary .home-side{display:block;min-width:0}'),'two block columns');
    assert.doesNotMatch(block,/grid-row|grid-column/,'no row spans: each column stacks on its own');
  };
  verify(css);
  // Negative controls: the overview-day-2 phone order, or the day-1 dissolved left column, fail.
  assert.throws(()=>verify(css.replace('.home-summary .last-days{order:4}','.home-summary .last-days{order:2}')));
  assert.throws(()=>verify(css.replace('.home-summary .home-levels,.home-summary .home-side{display:block;min-width:0}','.home-summary .home-levels{display:contents}')));
  assert.match(css,/@media\(min-width:1000px\)\{\n  \.home-summary\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\);gap:32px;align-items:start\}/,'the two-column grid itself is unchanged');
  assert.ok(css.includes('.home-levels>:is(.levels,.feeling-panel),.home-side>:is(.feeling-panel,.last-days)'),'each column block gets the block line');
});
// 434a: below 1000 px the shown order is Now, phase card(s), check-in, Last 7 days in every case (CSS `order`
// on the unchanged markup); the reading and focus order stays the markup order.
const phoneOrder=source=>{
  const block=source.slice(source.indexOf('/* Overview day 1'),source.indexOf('/* Wellness: the quick check-in'));
  const phone=block.match(/@media\(max-width:999px\)\{([^@]*?)\n\}/)?.[1]??'';
  return Object.fromEntries([...phone.matchAll(/\.home-summary \.(levels|phase-list|checkin-panel|last-days)\{order:(\d+)\}/g)].map(m=>[m[1],Number(m[2])]));
};
const summaryBlocks=html=>blocks(html.split('<div class="home-summary')[1].split('<section class="panel graph-panel">')[0]);
const shown=(html,source=css)=>{const order=phoneOrder(source);return summaryBlocks(html).map((b,i)=>[b,i]).sort((a,b)=>order[a[0]]-order[b[0]]||a[1]-b[1]).map(([b])=>b);};
test('434a: phone order Now, phase card(s), check-in, Last 7 days in every case; the markup and reading order are unchanged',()=>{
  const plannedOnly=overviewDayFixture();plannedOnly.jabs=[];plannedOnly.occurrence_overrides=[];
  const empty=overviewDayFixture();for(const key of ['jabs','plans','weights','side_effects','check_ins'])empty[key]=[];
  const coach=readOnlyMarkup(renderHome({...personalFixture(),view_context:{role:'watch',shared_name:'Alex',picker_code:'K4P8'}},{now:NOW}));
  const cases=[
    ['one medicine, no Watch or Tip',renderHome(overviewDayFixture(),{now:NOW}),['levels','phase-list','checkin-panel','last-days'],['levels','checkin-panel','phase-list','last-days']],
    ['one medicine, Watch and Tip',renderHome(personalFixture(),{now:NOW}),['levels','phase-list','checkin-panel','last-days'],['levels','checkin-panel','phase-list','last-days']],
    ['two level medicines',renderHome(withSema(personalFixture()),{now:NOW}),['levels','phase-list','checkin-panel','last-days'],['levels','checkin-panel','phase-list','last-days']],
    ['usage-only medicine, no phase card',renderHome(pillOnly(),{now:NOW}),['levels','checkin-panel','last-days'],['levels','last-days','checkin-panel']],
    ['level medicine only planned (empty phase list)',renderHome(plannedOnly,{now:NOW}),['levels','phase-list','checkin-panel','last-days'],['levels','phase-list','last-days','checkin-panel']],
    ['first use',renderHome(empty,{now:NOW}),['levels','checkin-panel'],['levels','checkin-panel']],
    ['coach view',coach,['levels','phase-list','checkin-panel','last-days'],['levels','checkin-panel','phase-list','last-days']],
  ];
  for(const [label,html,visual,reading] of cases){
    assert.deepEqual(shown(html),visual,label);assert.deepEqual(summaryBlocks(html),reading,label);
    // The level graph stays after the whole summary (outside the reordered flex column).
    if(html.includes('graph-panel'))assert.ok(html.indexOf('<section class="panel graph-panel">')>html.lastIndexOf('<section class="last-days"'),label);
  }
  // Two cards stay together in the one phase list.
  assert.equal((cases[2][1].split('<section class="phase-list"')[1].split('</section>')[0].match(/<article class="phase-row">/g)??[]).length,2);
  // Direct violation: the overview-day-2 order values give Now, Last 7 days, check-in, phases.
  const day2=css.replace('.home-summary .phase-list{order:2}','.home-summary .phase-list{order:4}').replace('.home-summary .last-days{order:4}','.home-summary .last-days{order:2}');
  assert.deepEqual(shown(cases[0][1],day2),['levels','last-days','checkin-panel','phase-list']);assert.throws(()=>assert.deepEqual(shown(cases[0][1],day2),cases[0][2]));
});

// 410a: one day view. 418a: each body value once.
function pastDay(){
  const data={...overviewDayFixture(),garmin_enabled:true,metric_sources:[{id:'garmin',kind:'provider',label:'Garmin',hrv_type:'RMSSD',created_at:Date.parse('2026-10-27T09:12:00Z')}],metric_preferences:[],
    daily_metric_values:garminValues({from:'2026-10-28',to:'2026-11-27'}).filter(r=>r.metric!=='weight'),garmin_cycles:[],garmin_cycle_days:[],garmin_pregnancy:null};
  data.side_effects.push(effect('sample-effect-1121','2026-11-21','20:15','effect-12','Injection site reaction'));
  data.check_ins.push({id:'sample-checkin-1121',occurred_at:at('2026-11-21','21:00'),local_date:'2026-11-21',timezone:ZONE,feeling:'OK',hunger:'none',cravings:null,readiness:null,quick:0,time_not_set:0});
  data.vials=[{id:'sample-pen',type:'Pen',name:'New pen',brand_id:'mounjaro',custom_id:null,total_mg:20,total_ml:2.4,active:1,first_used_override:'2026-11-21'}];
  data.plans=[...data.plans,{...data.plans[0],id:'sample-once',rule:'single',start_date:'2026-11-21',dates:['2026-11-21'],local_time:'22:00',dose:2.5,steps:[]}];
  return data;
}
test('410a: the day view lists planned doses, doses taken, check-ins, side effects, weight, supplies, then body values, actions and See in All entries',()=>{
  const html=renderDayView(pastDay(),'2026-11-21',{now:NOW});
  assert.match(html,new RegExp(`^<dialog id="${DAY_VIEW_ID}" class="day-view" aria-labelledby="day-view-title"><div class="dialog-heading"><h2 id="day-view-title">Sat 21 Nov 2026</h2>`));
  const order=['Includes data from Garmin','<h3>Planned</h3>','<h3>Doses taken</h3>','<h3>Check-ins</h3>','<h3>Side effects</h3>','<h3>Weight</h3>','<h3>Supplies</h3>','<h3>Wellness signals</h3>','data-day-log="2026-11-21"','>See in All entries</a>'].map(part=>html.indexOf(part));
  assert.ok(order.every(p=>p>=0),JSON.stringify(order));assert.deepEqual([...order].sort((a,b)=>a-b),order);
  const planned=html.split('<h3>Planned</h3>')[1].split('</section>')[0];
  for(const control of ['data-occ-action="move"','data-occ-action="skip"','>Log as done<','data-plan-edit="sample-once"'])assert.ok(planned.includes(control),control);
  for(const control of ['data-edit="sample-dose-2026-11-21"','data-log-edit="checkin"','data-log-edit="effect"','data-log-edit="weight"','data-log-edit="vial"'])assert.ok(html.includes(control),control);
  assert.match(html,/>Log another dose<\/button>/);assert.doesNotMatch(html,/Start a plan|Plan a dose on this day/,'a past day offers Log another dose only');
  assert.doesNotMatch(html,/recap-day-dialog|id="day-menu"|>Close<\/button>/);
});
test('410a: today, a future day with a plan and an empty future day keep the Plan pop-up\'s actions',()=>{
  const today=renderDayView(overviewDayFixture(),'2026-11-27',{now:NOW});
  assert.match(today,/<button data-day-log="2026-11-27">Log dose<\/button><button data-day-plan="2026-11-27" data-day-rule="interval">Start a plan from today<\/button>/);
  const planned=renderDayView(overviewDayFixture(),'2026-12-05',{now:NOW});assert.match(planned,/<h3>Planned<\/h3>/);assert.match(planned,/<div class="button-row day-view-actions"><\/div>/);
  const empty=renderDayView(overviewDayFixture(),'2026-12-01',{now:NOW});assert.match(empty,/Nothing planned on this day\./);
  assert.match(empty,/<button data-day-plan="2026-12-01" data-day-rule="single">Plan a dose on this day<\/button><button data-day-plan="2026-12-01" data-day-rule="interval">Start a plan from this day<\/button>/);
  assert.match(renderDayView(overviewDayFixture(),'2026-11-23',{now:NOW}),/Nothing logged on this day\./);
});
test('418a: a body value whose Wellness signals line has the number and source appears only there; Measurements is dropped when empty; one help link',()=>{
  const html=renderDayView(pastDay(),'2026-11-21',{now:NOW}),signals=html.split('<section class="signal-details">')[1];
  assert.doesNotMatch(html,/<h3>Measurements<\/h3>/,'every value is in its signal line here');
  for(const value of ['7 h 24 min · Garmin.','51 ms · RMSSD · Garmin.','58 bpm · Garmin.']){assert.ok(signals.includes(value),value);assert.equal(text(html).split(value.split(' · ')[0]).length-1,1,value);}
  assert.match(signals,/<dt>Dose context<\/dt><dd><ul><li>Mounjaro: Dose day\.<\/li><\/ul><p class="fine">Context only; it never changes a colour or the Body status\.<\/p><\/dd>/);
  assert.match(signals,/<\/dl><p class="fine"><a href="#sources\/wellness">How Body status works<\/a><\/p><\/section>/);
  assert.ok(!html.includes(chart.escapeHTML(SIGNAL_HELP)),'the long help paragraph is gone from the day view');
  // Nearby case: an HRV outside 10 to 250 ms gives a signal line without the value, so HRV stays under Measurements.
  const odd=pastDay();odd.daily_metric_values=odd.daily_metric_values.map(r=>r.metric==='hrv'&&r.local_date==='2026-11-21'?{...r,value:300,original_value:300}:r);
  const outside=renderDayView(odd,'2026-11-21',{now:NOW});
  assert.match(outside,/<section class="measurement-details"><h3>Measurements<\/h3><dl><dt>HRV<\/dt><dd><span>300 ms · RMSSD<\/span><span class="measurement-source">Garmin<\/span><\/dd><\/dl><\/section>/);
  assert.match(outside,/HRV outside 10 to 250 ms\./);
  // The Recap and Wellness pages keep their own help text.
  assert.ok(renderWellness(pastDay(),{now:NOW,periodNow:NOW}).includes(`<p class="fine signal-help">${chart.escapeHTML(SIGNAL_HELP)}</p>`));
  assert.equal(metricDayView({...pastDay(),daily_metric_values:[]},'2026-11-21',{now:NOW}).html,'','no measurements, no section');
});
test('410a: coach roles: watch only sees rows to view and no actions; a planning coach keeps the Plan pop-up\'s planning controls',()=>{
  const html=renderDayView(pastDay(),'2026-11-21',{now:NOW});
  const watch=readOnlyMarkup(html,false);
  assert.doesNotMatch(watch,/data-day-log|data-day-plan|data-occ-action|data-plan-edit|data-edit=|data-log-edit=|<form/);
  assert.ok((watch.match(/data-view-entry="/g)??[]).length>=5);assert.match(watch,/See in All entries/);
  const planning=readOnlyMarkup(html,true);
  for(const control of ['data-occ-action="move"','data-occ-action="skip"','data-plan-edit="sample-once"'])assert.ok(planning.includes(control),control);
  assert.doesNotMatch(planning,/data-occ-action="taken"|data-day-log/);
  assert.match(banner({shared_name:'Alex',picker_code:'K4P8',role:'watch'}),/Viewing Alex · K4P8/);
});
test('410a: the old dialogs are gone: no renderer, CSS rule or app path uses them',()=>{
  for(const file of ['../public/app.js','../public/lib/planner-ui.js','../public/lib/recap-ui.js','../public/styles.css'])assert.doesNotMatch(read(file),/renderDayMenu\(|renderRecapDay\(|openRecapDay\(|openPlanDay\(|id="day-menu"|#day-menu|recap-day-dialog/,file);
  assert.equal(plannerUI.renderDayMenu,undefined);
  for(const file of readdirSync(new URL('../scripts/',import.meta.url)).filter(n=>n.endsWith('.mjs')))assert.doesNotMatch(read('../scripts/'+file),/renderDayMenu|renderRecapDay|openRecapDay/,file);
});

// The app: every entry point opens the day view in place; follow-on dialogs, focus and stale state.
function app(data,{hash='#home'}={}){
  const nodes={},windows={},location={hash},requests=[];
  const element=()=>({innerHTML:'',textContent:'',dataset:{},hidden:false,listeners:{},setAttribute(){},focus(){},scrollIntoView(){},contains(){return true;},addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);},async fire(type,event){for(const fn of this.listeners[type]??[])await fn(event);},querySelector(){return null;},querySelectorAll(){return [];}});
  for(const id of ['#app','#dialog-root','#message'])nodes[id]=element();
  const dialogs={};
  for(const id of ['#day-view','#jab-dialog','#log-dialog']){
    const controls=Object.fromEntries(['[type="submit"]','.repeat-jab','#repeat-plan','#jab-error','[role="alert"]'].map(key=>[key,element()]));
    const form={...element(),values:{},querySelector:s=>controls[s]??null,querySelectorAll:()=>[]};
    dialogs[id]={...element(),focused:0,form,showModal(){this.open=true;},close(){this.open=false;return this.fire('close');},querySelector:s=>s==='form'?form:s==='.dialog-heading [data-action="close"]'?{focus:()=>{dialogs[id].focused++;}}:element()};
  }
  nodes['#dialog-root'].contains=node=>Object.entries(dialogs).some(([id,d])=>d===node&&nodes['#dialog-root'].innerHTML.includes('id="'+id.slice(1)+'"'));
  const document={querySelector:s=>dialogs[s]?(nodes['#dialog-root'].innerHTML.includes('id="'+s.slice(1)+'"')?dialogs[s]:null):nodes[s]??null,querySelectorAll:()=>[],addEventListener(){}};
  const previous=globalThis.document;globalThis.document=document;
  const history={replaceState(state,title,value){location.hash=value.includes('#')?'#'+value.split('#')[1]:'';}};
  const context=createContext({...render,...dueUI,...chart,entryTime,setupUI,plannerUI,planner,logsUI,logsController,jabController,sessionUI,sourcesUI,DAY,BRAND:{name:'Peakfade'},location,document,history,
    renderWellness,loadWellness,hasAppMeasurements,
    window:{PeakfadeTheme:{apply(){}},addEventListener(k,fn){windows[k]=fn;},matchMedia:()=>({matches:true})},Date:class extends Date{static now(){return NOW;}},setInterval(){},clearInterval(){},setTimeout(){},clearTimeout(){},confirm:()=>true,
    fetch:async(path,options)=>{requests.push({path,options});return Response.json(path==='/api/bootstrap'?structuredClone(data):{saved:true});},
  });
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm,''),context);
  const trigger=(dataset,attributes=[])=>({dataset,isConnected:true,focused:0,focus(){this.focused++;},hasAttribute:name=>attributes.includes(name)});
  const click=(target,inDialog=false)=>nodes[inDialog?'#dialog-root':'#app'].fire('click',{preventDefault(){},target:{closest:selector=>selector==='[data-see-logs]'?(target.dataset.seeLogs?target:null):target}});
  return {nodes,dialogs,requests,windows,location,click,trigger,run:code=>runInContext(code,context),restore(){globalThis.document=previous;}};
}
test('410a app: Plan, Recap, Wellness, Body status, All entries, planned rows and Last 7 days open the day view where you are',async t=>{
  const cases=[['#home',{dayView:'2026-11-21'}],['#home',{recapDay:'2026-11-27',recapCell:'overview-body-status'},['data-overview-body-status']],['#plan',{calendarDay:'2026-11-21'}],['#recap',{recapDay:'2026-11-25',recapCell:'0-2026-11-25'}],['#wellness',{recapDay:'2026-11-25',recapCell:'measurement-sleep_hours-2026-11-25'}],['#all-entries',{logsDay:'2026-11-21'}],['#all-entries',{logDay:'2026-11-21'}]];
  for(const [hash,dataset,attributes=[]] of cases){
    const h=app(overviewDayFixture(),{hash});t.after(()=>h.restore());await new Promise(setImmediate);
    const before=h.requests.length,date=Object.values(dataset).find(v=>/^\d{4}-\d{2}-\d{2}$/.test(v));
    await h.click(h.trigger(dataset,attributes));
    assert.equal(h.dialogs['#day-view'].open,true,hash+' '+JSON.stringify(dataset));assert.equal(h.location.hash,hash,'no jump to another page');
    assert.match(h.nodes['#dialog-root'].innerHTML,new RegExp(`<h2 id="day-view-title">${renderDayView(overviewDayFixture(),date,{now:NOW}).match(/id="day-view-title">([^<]+)</)[1]}</h2>`));
    assert.equal(h.dialogs['#day-view'].focused,1,'the close button gets focus');assert.equal(h.requests.length,before,'opening reads nothing new');
  }
});
test('410a app: closing returns focus to the cell only while the data is current; a follow-on dialog keeps its focus',async t=>{
  const h=app(overviewDayFixture());t.after(()=>h.restore());await new Promise(setImmediate);
  const cell=h.trigger({dayView:'2026-11-21'});await h.click(cell);await h.dialogs['#day-view'].close();assert.equal(cell.focused,1);
  const stale=h.trigger({dayView:'2026-11-21'});await h.click(stale);h.run('dataGeneration++');await h.dialogs['#day-view'].close();assert.equal(stale.focused,0,'a stale view does not move focus');
  const follow=h.trigger({dayView:'2026-11-21'});await h.click(follow);
  await h.click(h.trigger({dayLog:'2026-11-21'}),true);assert.equal(h.dialogs['#jab-dialog'].open,true);assert.equal(h.dialogs['#day-view'].open,false);
  assert.match(h.nodes['#dialog-root'].innerHTML,/name="date"[^>]+value="2026-11-21"/);assert.equal(follow.focused,0,'Log dose keeps the focus in its own dialog');
});
test('410a app: from Overview, Plan a dose and Edit plan open the plan editor on Plan; See in All entries jumps the list',async t=>{
  const h=app(overviewDayFixture());t.after(()=>h.restore());await new Promise(setImmediate);
  await h.click(h.trigger({dayView:'2026-12-01'}));await h.click(h.trigger({dayPlan:'2026-12-01',dayRule:'single'}),true);
  assert.equal(h.location.hash,'#plan');assert.match(h.nodes['#app'].innerHTML,/id="plan-form"/);assert.match(h.nodes['#app'].innerHTML,/name="dates"[^>]+value="2026-12-01"/);
  const e=app(overviewDayFixture());t.after(()=>e.restore());await new Promise(setImmediate);
  await e.click(e.trigger({dayView:'2026-12-05'}));await e.click(e.trigger({planEdit:'sample-weekly'}),true);
  assert.equal(e.location.hash,'#plan');assert.match(e.nodes['#app'].innerHTML,/<h1>Edit plan<\/h1>/);
  const s=app(overviewDayFixture());t.after(()=>s.restore());await new Promise(setImmediate);
  await s.click(s.trigger({dayView:'2026-11-21'}));await s.click(s.trigger({seeLogs:'2026-11-21'}));
  assert.equal(s.location.hash,'#all-entries/2026-11-21');assert.equal(s.dialogs['#day-view'].open,false);
});

// Shell and review pages.
test('shell: dose-options-1 is the cache version; the day view module stays in the cached shell and the preload list',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.ok(SHELL_PATHS.includes('/lib/day-view.js'));assert.equal(SHELL_PATHS.length,92);
  assert.ok(read('../public/index.html').includes('<link rel="modulepreload" href="/lib/day-view.js">'));
  assert.match(read('../public/app.js'),/^import \* as dayView from '\.\/lib\/day-view\.js';$/m);
});
test('the twelve review pages: names, widths, themes, one h1, no form or vh units, and 2026 dates on the weekdays named',()=>{
  const frames={'01-overview-weekly-phone':[390,'light'],'02-overview-personal-narrow-dark':[360,'dark'],'03-overview-desktop':[1440,'light'],'04-overview-usage-only-desktop-dark':[1440,'dark'],
    '05-day-view-today-phone':[390,'light'],'06-day-view-past-desktop-dark':[1440,'dark'],'07-day-view-future-phone-dark':[390,'dark'],'08-day-view-coach-watch-phone':[390,'light'],'09-doses-side-effects-link-phone':[390,'light'],
    '10-overview-desktop-watch-tip':[1440,'light'],'11-overview-desktop-tip-only-dark':[1440,'dark'],'12-overview-no-phase-card-phone':[390,'light']};
  assert.deepEqual(OVERVIEW_DAY_PAGES,Object.keys(frames));
  const pages={};
  for(const [name,[width,theme]] of Object.entries(frames)){
    const html=read(`../../previews/${name}.html`);pages[name]=html;
    assert.ok(html.includes(`--preview-width:${width}px`),name);assert.match(html,new RegExp(`<html lang="en" data-theme="${theme}">`),name);
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.doesNotMatch(html,/<form\b|<script\b|\d(?:d|s|l)?vh\b/,name);
    for(const [,weekday,day,month] of html.matchAll(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d{1,2}) (Nov|Dec) 2026\b/g)){
      const date=new Date(`${month==='Nov'?'2026-11':'2026-12'}-${day.padStart(2,'0')}T12:00:00Z`);
      assert.equal(new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'}).format(date),weekday,`${name}: ${weekday} ${day} ${month}`);
    }
  }
  const OPEN='<details class="all-phases" data-phases="tirzepatide" open>',FOLDED='<details class="all-phases" data-phases="tirzepatide">',REASON='<small class="tip-reason">Because you logged constipation yesterday.</small>';
  assert.doesNotMatch(pages['01-overview-weekly-phone'],/<dt>Watch<\/dt>|<dt>Tip<\/dt>/);assert.ok(pages['01-overview-weekly-phone'].includes(OPEN));assert.match(pages['01-overview-weekly-phone'],/<h2 id="last-days-title">Last 7 days<\/h2>/);
  assert.match(pages['02-overview-personal-narrow-dark'],/After your recent doses you logged nausea on day 6/);assert.match(pages['02-overview-personal-narrow-dark'],/<dt>Tip<\/dt>/);
  assert.ok(pages['02-overview-personal-narrow-dark'].includes(FOLDED));assert.ok(pages['02-overview-personal-narrow-dark'].includes(REASON));
  // 430a, 431a, 432a on the laptop pages: the check-in in the left column, All phases by the rule, the Tip reason.
  for(const name of ['03-overview-desktop','04-overview-usage-only-desktop-dark','10-overview-desktop-watch-tip','11-overview-desktop-tip-only-dark']){
    assert.deepEqual(blocks(columns(pages[name]).left),['levels','checkin-panel'],name);assert.deepEqual(blocks(columns(pages[name]).right),['phase-list','last-days'],name);
  }
  assert.ok(pages['03-overview-desktop'].includes(OPEN));assert.doesNotMatch(pages['03-overview-desktop'],/<dt>Watch<\/dt>|<dt>Tip<\/dt>/);
  assert.match(pages['10-overview-desktop-watch-tip'],/<dt>Watch<\/dt>[^]*<dt>Tip<\/dt>/);assert.ok(pages['10-overview-desktop-watch-tip'].includes(FOLDED));assert.ok(pages['10-overview-desktop-watch-tip'].includes(REASON));
  assert.doesNotMatch(pages['11-overview-desktop-tip-only-dark'],/<dt>Watch<\/dt>/);assert.ok(pages['11-overview-desktop-tip-only-dark'].includes(FOLDED));assert.ok(pages['11-overview-desktop-tip-only-dark'].includes(REASON));
  // 434a on the phone pages: the inlined frame rules give Now, phase card, check-in, Last 7 days; 12 has no phase card.
  for(const name of ['01-overview-weekly-phone','02-overview-personal-narrow-dark','12-overview-no-phase-card-phone']){
    for(const rule of ['.home-summary .levels{order:1}','.home-summary .checkin-panel{order:3}','.home-summary .last-days{order:4}'])assert.ok(pages[name].includes(rule),`${name}: ${rule}`);
  }
  for(const name of ['01-overview-weekly-phone','02-overview-personal-narrow-dark']){assert.ok(pages[name].includes('.home-summary .phase-list{order:2}'),name);assert.deepEqual(shown(pages[name]),['levels','phase-list','checkin-panel','last-days'],name);}
  assert.match(pages['12-overview-no-phase-card-phone'],/<div class="home-summary usage-only">/);assert.doesNotMatch(pages['12-overview-no-phase-card-phone'].slice(pages['12-overview-no-phase-card-phone'].indexOf('<body>')),/class="phase-list"|class="phase-row"|graph-panel/);
  assert.match(pages['12-overview-no-phase-card-phone'],/<h3>Metformin<\/h3>/);assert.deepEqual(shown(pages['12-overview-no-phase-card-phone']),['levels','checkin-panel','last-days']);
  assert.match(pages['04-overview-usage-only-desktop-dark'],/Last dose: 5 mg Mounjaro/);
  for(const name of ['05-day-view-today-phone','06-day-view-past-desktop-dark','08-day-view-coach-watch-phone']){
    assert.doesNotMatch(pages[name],/<h3>Measurements<\/h3>|Body status combines/,name);assert.match(pages[name],/How Body status works/,name);
  }
  assert.match(pages['05-day-view-today-phone'],/>Log as done<[^]*data-preview-link>See in All entries/);
  assert.match(pages['07-day-view-future-phone-dark'],/Plan a dose on this day/);
  assert.match(pages['08-day-view-coach-watch-phone'],/Viewing Alex/);assert.doesNotMatch(pages['08-day-view-coach-watch-phone'],/data-day-log|data-log-edit/);
  assert.match(pages['09-doses-side-effects-link-phone'],/data-preview-link>Common side effects and tips<\/span>/);
});
