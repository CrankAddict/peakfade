import test from 'node:test';
import { renderSettings } from '../public/lib/render.js';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { recap, recapPeriod, recapMedicine, RECAP_ROWS } from '../public/lib/recap.js';
import { historyAccount, SWITCHER, PLAN_NOW } from './combination-fixture.mjs';
import { renderRecap, renderRecapDates, recapWeight, answerClauses, effectSentence } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { canonicalLogHash, logNavigation } from '../public/lib/logs-ui.js';
import { renderJabs, shell } from '../public/lib/render.js';
import * as coachView from '../public/lib/coach-view.js';
import { recapFixture, RECAP_NOW } from '../scripts/recap-fixtures.mjs';
import { RECAP_VARIANTS } from '../scripts/recap-previews.mjs';
const now=RECAP_NOW,opts={now,anchor:'2026-11-14'},empty=()=>({...recapFixture('empty'),jabs:[]});
// 410a: Recap's day cells open the shared day view (day-view.js); its sections hold the Plan rows.
const recapDayView=(data,day,options={})=>renderDayView(data,day,{now:options.now??now});
const daySection=(html,title)=>html.split(`<h3>${title}</h3>`)[1]?.split('</section>')[0]??'';
const check=(id,day,values={},time='08:00:00Z')=>({id,local_date:day,time_not_set:time?0:1,occurred_at:time?`${day}T${time}`:null,...values});

test('review 1: month rows align every date Monday-Sunday without removing any dialog target',()=>{
  for(const [date,offset,count,weeks] of [['2026-11-14',6,30,6],['2024-02-14',3,29,5],['2021-02-14',0,28,4],['2026-08-14',5,31,6]]){
    const at=Date.parse(date+'T20:00Z'),period=recapPeriod('month',at,'Europe/Copenhagen',date);
    const grid=renderRecapDates(period,'Dates',day=>`<span data-test-day="${day}">${day}</span>`);
    assert.equal((grid.match(/class="recap-pad"/g)??[]).length,offset);
    assert.deepEqual([...grid.matchAll(/recap-weekdays[\s\S]*?<\/div>/g)][0][0].match(/>\w{3}</g),['>Mon<','>Tue<','>Wed<','>Thu<','>Fri<','>Sat<','>Sun<']);
    const days=[...grid.matchAll(/data-test-day="([^"]+)"/g)].map(m=>m[1]);assert.equal(days.length,count);assert.equal(Math.ceil((offset+count)/7),weeks);
    for(const [i,day] of days.entries())assert.equal((offset+i)%7,(new Date(day+'T12:00Z').getUTCDay()+6)%7);
    const html=renderRecap(empty(),{now:at,period:'month',anchor:date});
    assert.equal((html.match(/data-recap-day=/g)??[]).length,count*4);assert.doesNotMatch(html,/Scroll each strip|recap-strip-scroll/);
  }
  const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  assert.match(css,/\.recap-month \.recap-strip\{display:grid;grid-template-columns:repeat\(7,minmax\(0,1fr\)\)/);
  assert.match(css,/@container recap \(min-width:936px\)\{\s*\.recap-month:not\(\.recap-rolling\) \.recap-strip\{display:flex\}/);
  assert.match(css,/\.recap-month:not\(\.recap-rolling\) :is\(\.recap-weekdays,\.recap-pad\)\{display:none\}/);
  assert.ok(31*28+30*2+6<=936,'all 31 minimum-width cells and gaps fit the single-row threshold');
});
test('review 1: key uses severity names and retains the overlap explanation',()=>{
  const html=renderRecap(recapFixture(),opts),key=html.match(/<div class="recap-key"[\s\S]*?<\/div>/)[0];
  assert.deepEqual([...key.matchAll(/<\/span>([^<]+)<\/span>/g)].map(m=>m[1]),['Mild','Moderate','Severe','Not recorded','Not reached yet','Several answers']);
  assert.match(key,/describe side effects/);assert.doesNotMatch(key,/First answer|Middle answer|Last answer/);assert.match(html,/Counts can overlap/);
});
test('review 1: day details show each timed effect once and only answered check-in fields',()=>{
  const data=empty();data.check_ins=[check('first','2026-11-13',{hunger:'none'}),check('second','2026-11-13',{feeling:'Poor',readiness:'low'},'18:00:00Z')];
  data.side_effects=[{id:'e1',effect_id:'effect-1',type:'Nausea',severity:1,occurred_at:'2026-11-13T09:00:00Z',notes:'First note'},{id:'e2',effect_id:'effect-1',type:'Nausea',severity:2,occurred_at:'2026-11-13T18:30:00Z',notes:'Second note'}];
  const html=recapDayView(data,'2026-11-13',opts),checkins=daySection(html,'Check-ins'),effects=daySection(html,'Side effects');
  const records=[...checkins.matchAll(/<button[\s\S]*?<\/button>/g)].map(m=>m[0]);assert.equal(records.length,2);
  assert.match(records[0],/Hunger: None/);assert.doesNotMatch(records[0],/Mood:|Cravings:|Energy:/);assert.match(records[0],/09:00/);
  assert.match(records[1],/Mood: Poor/);assert.match(records[1],/Energy: Low/);assert.doesNotMatch(records[1],/Hunger:|Cravings:/);assert.doesNotMatch(records.join(''),/Not recorded/);
  assert.equal((effects.match(/<button/g)??[]).length,2);assert.equal((effects.match(/<strong>Nausea<\/strong>/g)??[]).length,2);
  assert.match(effects,/10:00/);assert.match(effects,/19:30/);assert.match(effects,/First note/);assert.match(effects,/Second note/);assert.doesNotMatch(effects,/, in \d+ entr/);
});
test('review 1: empty and sparse rows avoid repeated missing and zero-coverage copy',()=>{
  const html=renderRecap(empty(),opts);assert.match(html,/No check-ins or side effects logged in this period/);assert.doesNotMatch(html,/Check-ins on 0|<p class="fine">Not recorded<\/p>/);
  const data=empty();data.check_ins=[check('one','2026-11-13',{hunger:'none'})];const sparse=renderRecap(data,opts);
  assert.match(sparse,/Check-ins on 1 of 6 days so far/);assert.match(sparse,/Recorded on 1 of 6 days so far/);assert.doesNotMatch(sparse,/<p class="fine">Not recorded<\/p>/);
  assert.match(sparse,/Cravings weren(?:'|&#39;)t recorded in this period/);
});
test('review 1: owner and both coach Doses disclose only entries beyond the newest five',()=>{
  for(const role of ['self','watch','planning'])for(const count of [0,5,6,18]){
    const data=recapFixture();data.jabs=data.jabs.slice(0,count).reverse();const before=structuredClone(data.jabs);
    if(role!=='self')data.view_context={id:'coach:synthetic',shared_name:'Alex',role,picker_code:'A2F6'};
    let html=renderJabs(data,opts);if(role!=='self')html=coachView.readOnlyMarkup(html,role==='planning');
    const history=html.split('<section class="panel jab-history">')[1].split('</section>')[0],parts=history.split('<div class="list-remainder"');
    assert.equal((parts[0].match(/<article/g)??[]).length,Math.min(count,5));assert.equal(parts.length,count>5?2:1);
    if(count>5){assert.equal((parts[1].match(/<article/g)??[]).length,count-5);assert.doesNotMatch(history,/<details open/);}
    const ids=[...history.matchAll(role==='self'?/data-edit="([^"]+)"/g:/data-view-entry="jab" data-id="([^"]+)"/g)].map(m=>m[1]);
    assert.equal(new Set(ids).size,count);assert.deepEqual(ids,[...data.jabs].sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at)||a.id.localeCompare(b.id)).map(j=>j.id));
    if(role!=='self')assert.doesNotMatch(history,/data-edit=|data-delete=/);
    assert.deepEqual(data.jabs,before);
  }
});
test('Week and Month choices stay in one flexible row',()=>{
  const html=renderRecap(empty(),opts),css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
  assert.deepEqual([...html.matchAll(/data-recap-period="[^"]+"[^>]*>([^<]+)</g)].map(m=>m[1]),['Week','Month']);
  assert.match(css,/\.recap-periods\{display:flex;gap:4px;flex-wrap:nowrap/);
  assert.match(css,/\.recap-periods button\{flex:1 1 auto;min-width:0;white-space:nowrap;font-size:14px;padding:8px 4px;min-height:44px\}/);
});
test('all preview headings, titles and visible copy use current Logbook names',()=>{
  const root=new URL('../../preview/',import.meta.url);
  for(const file of readdirSync(root).filter(file=>file.endsWith('.html'))){
    const html=readFileSync(new URL(file,root),'utf8').replace(/<style[\s\S]*?<\/style>/g,'');
    assert.doesNotMatch(html,/<h1>Logs<\/h1>|<title>Logs ·|\bAll logs\b|\ball your logs and notes\b|<h1>Side effects<\/h1>|Which days after a dose/,file);
    if(/^coach-read-.*-recap-/.test(file))assert.match(html,/<title>Recap ·/,file);
    if(/^coach-read-.*-all-entries-/.test(file))assert.match(html,/<title>All entries ·/,file);
  }
});

test('selected calendar weeks run Monday to Sunday across year boundaries',()=>{
  const p=recapPeriod(undefined,Date.parse('2027-01-01T12:00Z'),'UTC','2027-01-01');
  assert.equal(p.start,'2026-12-28');assert.equal(p.end,'2027-01-03');assert.equal(p.reached,5);
  assert.equal(recapPeriod('week',Date.parse('2027-01-04T12:00Z'),'UTC','2027-01-01').end,'2027-01-03');
  assert.equal(recapPeriod('week',Date.parse('2026-11-15T23:30Z'),'Europe/Copenhagen','2026-11-16').start,'2026-11-16');
  for(const bad of ['day','today','previous','older','year',''])assert.throws(()=>recapPeriod(bad,now,'UTC'),RangeError);
});
for(const [day,count] of [['2025-02-14',28],['2024-02-14',29],['2026-11-14',30],['2026-12-14',31]])test(`month ${day} includes exactly ${count} dates`,()=>{
  const p=recapPeriod('month',Date.parse(day+'T12:00Z'),'Europe/Copenhagen',day);assert.equal(p.days.length,count);assert.equal(new Set(p.days).size,count);assert.equal(p.end,day.slice(0,7)+'-'+count);
});
// Round 5 part 2a (134c): the app says Mood and Energy; recap.js keeps its English for the Worker and the website.
const SHOWN={feeling:{empty:"Mood wasn't recorded in this period.",phrases:['Mood was good','Mood was OK','Mood was poor']},
  readiness:{empty:"Energy wasn't recorded in this period.",phrases:['Energy was high','Energy was OK','Energy was low']}};
const shown=row=>({...row,...SHOWN[row.key]});
test('empty and partial rows distinguish missing answers, None, unreached dates and today',()=>{
  const data=empty(),model=recap(data,opts),html=renderRecap(data,opts);
  assert.equal(model.period.reached,6);assert.equal(model.checkinDays,0);assert.equal(model.rows[0].cells.at(-1).state,'future');
  assert.doesNotMatch(html,/How you felt|Readiness wasn/);
  for(const row of RECAP_ROWS.map(shown))assert.ok(html.includes(row.empty.replaceAll("'",'&#39;'))||html.includes(row.empty));
  assert.match(html,/This does not tell us whether you had any/);assert.match(html,/today is still in progress/);assert.match(html,/No check-ins or side effects logged in this period/);
  assert.doesNotMatch(html,/No hunger on|medicine dates|Day \d+ since|<form|data-log-new|data-log-edit|data-log-delete|weight-chart/i);
  data.check_ins=[check('one','2026-11-13',{hunger:'none'})];
  const one=recap(data,opts);assert.equal(one.checkinDays,1);assert.equal(one.rows[1].recorded,1);assert.deepEqual(answerClauses(one.rows[1]),['No hunger on 1 day']);assert.equal(one.rows[2].recorded,0);
});
test('repeated identical answers count once; conflicting values all count and strip priority agrees',()=>{
  const data=empty();data.check_ins=[check('a','2026-11-13',{feeling:'Good',hunger:'none',readiness:'high'}),check('b','2026-11-13',{hunger:'none'}),check('c','2026-11-13',{feeling:'Poor',hunger:'strong',readiness:'low'})];
  const before=structuredClone(data),m=recap(data,opts);
  assert.deepEqual(m.rows[1].counts,[1,0,1]);assert.equal(m.rows[1].recorded,1);assert.equal(m.checkinDays,1);
  for(const index of [0,1,3]){const cell=m.rows[index].cells[4];assert.deepEqual(cell.values,[0,2]);assert.equal(cell.state,'high');assert.equal(cell.mixed,true);}
  assert.deepEqual(data,before);assert.match(renderRecap(data,opts),/Counts can overlap/);
  assert.match(recapDayView(data,'2026-11-13',opts),/Mood: Good/);assert.match(recapDayView(data,'2026-11-13',opts),/Mood: Poor/);
  data.check_ins.splice(2);assert.equal(recap(data,opts).rows[1].cells[4].mixed,false);
  data.check_ins.push(check('three','2026-11-13',{hunger:'some'}),check('four','2026-11-13',{hunger:'strong'}));assert.deepEqual(recap(data,opts).rows[1].counts,[1,1,1]);
});
test('all twelve wording clauses use singular/plural and omit zero clauses',()=>{
  const data=empty();data.check_ins=[];
  for(const row of RECAP_ROWS)for(const [i,value] of row.values.entries())for(const day of ['2026-11-12','2026-11-13'])data.check_ins.push(check(`${row.key}-${i}-${day}`,day,{[row.key]:value}));
  const m=recap(data,opts);
  for(const row of m.rows)assert.deepEqual(answerClauses(row),shown(row).phrases.map(text=>text+' on 2 days'));
  data.check_ins=data.check_ins.filter(row=>row.local_date==='2026-11-13');
  for(const row of recap(data,opts).rows)assert.deepEqual(answerClauses(row),shown(row).phrases.map(text=>text+' on 1 day'));
});
test('Settings timezone re-buckets instants; date-only records retain dates and future instants are excluded',()=>{
  const data=empty();data.settings.timezone='America/Los_Angeles';
  data.check_ins=[check('timed','2026-11-09',{hunger:'none'},'00:30:00Z'),check('untimed','2026-11-09',{hunger:'some'},null),check('future-time','2026-11-14',{hunger:'strong'},'23:30:00Z'),check('future-day','2026-11-15',{hunger:'strong'},null)];
  assert.deepEqual(recap(data,opts).rows[1].counts,[0,1,0]);
  data.settings.timezone='Europe/Copenhagen';assert.deepEqual(recap(data,opts).rows[1].counts,[1,1,0]);
  const d=recapDayView(data,'2026-11-09',opts);assert.match(d,/01:30/);assert.match(d,/Time not set/);
  data.settings.time_format='12';assert.match(recapDayView(data,'2026-11-09',opts),/1:30 am/i);
});
for(const [date,instants] of [['2026-03-29',['2026-03-29T00:30:00Z','2026-03-29T01:30:00Z']],['2026-10-25',['2026-10-25T00:30:00Z','2026-10-25T01:30:00Z']]])test(`DST ${date} counts one Settings date across clock changes`,()=>{
  const data=empty();data.check_ins=instants.map((occurred_at,i)=>({id:''+i,occurred_at,time_not_set:0,hunger:i?'strong':'none'}));
  const m=recap(data,{now:Date.parse(date+'T20:00Z')});assert.equal(m.checkinDays,1);assert.deepEqual(m.rows[1].counts,[1,0,1]);assert.equal(m.rows[1].cells.at(-1).mixed,true);assert.equal(m.period.days.length,7);
});
test('Monday first-day denominator, previous-week bounds and settings date crossover are exact',()=>{
  const data=empty(),monday=Date.parse('2026-11-16T00:30Z');
  data.check_ins=[check('sunday','2026-11-15',{hunger:'none'},'22:59:59Z'),check('monday','2026-11-15',{hunger:'some'},'23:00:00Z')];
  const current=recap(data,{now:monday,anchor:'2026-11-16'}),previous=recap(data,{now:monday,period:'week',anchor:'2026-11-09'});
  assert.equal(current.period.reached,1);assert.equal(current.rows[1].counts[1],1);assert.equal(previous.rows[1].counts[0],1);assert.equal(previous.rows[1].counts[1],0);assert.equal(previous.period.partial,false);
});
test('effect identities stay separate; repeated severity days and unknown severity are honest',()=>{
  const data=empty();data.effect_types=[{id:'one',name:'Same name',builtin:1},{id:'two',name:'Same name',builtin:0,active:0}];
  data.side_effects=[1,1,2,null].map((severity,i)=>({id:''+i,effect_id:'one',type:'old spelling',severity,occurred_at:'2026-11-13T08:00:00Z'}));
  data.side_effects.push({id:'custom',effect_id:'two',type:'Same name',severity:3,occurred_at:'2026-11-13T10:00:00Z'});
  const m=recap(data,opts);assert.equal(m.effects.length,2);assert.deepEqual(m.effects[0].counts,[1,1,0,1]);assert.equal(m.effects[0].recorded,1);assert.equal(m.effects[0].cells[4].state,'unknown');assert.equal(m.effects[1].own,true);
  assert.equal(effectSentence(m.effects[0]),'Same name on 1 day (mild on 1 day, moderate on 1 day, Severity not recorded on 1 day).');
  // 410a: the day view lists each entry with the All entries row: an effect without a severity says Recorded.
  const detail=recapDayView(data,'2026-11-13',opts);assert.doesNotMatch(detail,/in 4 entries/);assert.equal((detail.match(/<strong>Same name<\/strong>/g)??[]).length,5);assert.match(detail,/<strong>Same name<\/strong> · <span class="entry-unit">Recorded<\/span>/);
  data.effect_types[1].name='<script>bad</script>';data.side_effects[4].notes='<img onerror=bad>';
  assert.doesNotMatch(renderRecap(data,opts)+recapDayView(data,'2026-11-13',opts),/<script|<img/);
});
test('weight summary uses only reached period observations, units, single/same-day and date-only values',()=>{
  const data=empty();data.weights=[{id:'old',occurred_at:'2026-11-08T07:00:00Z',kg:90},{id:'first',occurred_at:'2026-11-09T07:00:00Z',kg:72.1},{id:'last',occurred_at:'2026-11-13T07:00:00Z',kg:71.4},{id:'future',occurred_at:'2026-11-14T22:00:00Z',kg:70}];
  let m=recap(data,opts);assert.equal(m.weights.length,2);assert.match(recapWeight(m,data.settings),/^72.1\u00a0kg .* to 71.4\u00a0kg .*2 weigh-ins$/);
  data.settings.weight_unit='lb';assert.match(recapWeight(m,data.settings),/^159.0\u00a0lb/);
  data.weights=data.weights.slice(1,2);assert.match(recapWeight(recap(data,opts),data.settings),/1 weigh-in$/);
  data.weights.push({...data.weights[0],id:'later',kg:70,occurred_at:'2026-11-09T10:00:00Z'});assert.doesNotMatch(recapWeight(recap(data,opts),data.settings),/ to /);assert.match(recapWeight(recap(data,opts),data.settings),/at 11:00/);
  data.weights=[{id:'date-only',occurred_at:'2026-11-16T12:00:00Z',entry_date:'2026-11-13',date_only:1,kg:72}];assert.equal(recap(data,opts).weights.length,1);assert.match(daySection(recapDayView(data,'2026-11-13',opts),'Weight'),/<strong>Weight<\/strong> · <span class="entry-unit">158\.733 lb<\/span>[^]*<span class="entry-date fine">13 Nov<\/span>/,'72 kg in the lb setting, on its saved date without a time');
  data.weights=[];assert.equal(recapWeight(recap(data,opts),data.settings),'');
});
test('answer counts refresh on edit/delete and stay independent of medicines or cycle closure',()=>{
  const data=recapFixture(),before=recap(data,opts);data.jabs=[];data.plans=[];data.substances=[];data.choices=[];for(const key of ['rows','effects','weights','checkinDays'])assert.deepEqual(recap(data,opts)[key],before[key]);
  data.check_ins=[];data.side_effects=[];assert.equal(recap(data,opts).checkinDays,0);assert.equal(recap(data,opts).effects.length,0);
  data.check_ins=[check('edit','2026-11-13',{hunger:'none'})];assert.equal(recap(data,opts).rows[1].counts[0],1);data.check_ins[0].hunger='strong';assert.deepEqual(recap(data,opts).rows[1].counts,[0,0,1]);
});
test('every week/month cell is a named native dialog button including missing and future days',()=>{
  for(const period of ['week','month']){
    const data=empty(),m=recap(data,{...opts,period}),html=renderRecap(data,{...opts,period});
    const cells=[...html.matchAll(/<button\b[^>]*data-recap-day="([^"]+)"[^>]*>/g)].map(m=>m[0]);assert.equal(cells.length,m.period.days.length*4);
    for(const cell of cells){assert.match(cell,/type="button"/);assert.match(cell,/aria-label="[^\"]+View day details\./);assert.match(cell,/aria-haspopup="dialog"/);assert.doesNotMatch(cell,/disabled|tabindex="-1"|aria-hidden/);}
    assert.deepEqual([...new Set(cells.map(cell=>cell.match(/data-recap-day="([^"]+)"/)[1]))],m.period.days);
  }
  // 410a: a future day shows its plan state, not empty-section lines; any day renders, inside or outside the shown period.
  const future=recapDayView(empty(),'2026-11-15',opts);assert.match(future,/Nothing planned on this day\./);assert.doesNotMatch(future,/wasn't|No side effects logged|Not reached yet/);
  assert.match(recapDayView(empty(),'2026-11-01',opts),/<h2 id="day-view-title">Sun 1 Nov 2026<\/h2>/);
});
// The day view's open, focus and close behaviour is tested with the app in test/overview-day.test.mjs.
test('Logbook menu order, aliases, section labels and owner Doses controls are exact',()=>{
  const nav=logNavigation('recap');assert.deepEqual([...nav.matchAll(/href="#([^"]+)"/g)].map(m=>m[1]),['doses','wellness','supplies','recap','all-entries']);
  assert.equal(canonicalLogHash('#effects'),'#recap');assert.equal(canonicalLogHash('#all-logs/2026-11-13'),'#all-entries/2026-11-13');assert.equal(canonicalLogHash('#effects-other'),'#effects-other');
  assert.match(shell('', 'recap'),/>Logbook<\/a>/);assert.match(shell('', 'recap'),/>Overview<\/a>/);
  const jabs=renderJabs(recapFixture(),opts);let previous=-1;for(const part of ['<h2>Side effects</h2>','<h2>Dose entries</h2>']){assert.ok(jabs.indexOf(part)>previous);previous=jabs.indexOf(part);}
  assert.doesNotMatch(jabs,/own-effects|data-effect-status=|data-effect-rename=/);assert.match(jabs,/>Manage custom effects<\/a>/);for(const marker of ['>Log dose</button>','>Log side effect</button>','data-log-edit="effect"','data-log-delete="effect"'])assert.ok(jabs.includes(marker),marker);
  assert.doesNotMatch(jabs,/Which days after a dose|Day \d+ since dose|attribution window|href="#recap"/);
});
test('both coach roles read Recap and Doses without owner controls; planning addition stays only on Plan',()=>{
  for(const role of ['watch','planning']){
    const d=recapFixture();d.view_context={id:'coach:synthetic',shared_name:'Alex',role,picker_code:'A2F6'};
    for(const [page,render] of [['recap',renderRecap],['jabs',renderJabs]]){
      assert.equal(coachView.readPage(page),true);const html=coachView.followedShell(shell(render(d,opts),page),d.view_context,[]);
      assert.doesNotMatch(html,/<form|data-(?:log-new|log-edit|log-delete|edit|delete|effect-rename|effect-status|effect-add|checkin)=|Your own effects|data-coach-taxonomy/);
      if(page==='recap'){assert.match(html,/data-recap-day=/);assert.match(html,/data-recap-period=/);}else assert.match(html,/data-view-entry="effect"/);
    }
    assert.equal(renderSettings(d).includes('Add side-effect type'),role==='planning');
  }
});
test('static preview matrix has heavy data, all sizes/themes, bounded days and real medicine rows',()=>{
  const data=recapFixture();assert.equal(new Set(data.jabs.map(j=>j.brand_id)).size,3);assert.ok(data.side_effects.length>=20);assert.equal(new Set(data.check_ins.map(c=>c.local_date)).size,14);
  for(const item of RECAP_VARIANTS){const html=readFileSync(new URL(`../../preview/${item.name}.html`,import.meta.url),'utf8');assert.ok(html.includes(`--preview-width:${item.width}px`));assert.ok(html.includes(`data-theme="${item.theme}"`));assert.doesNotMatch(html,/<script|<form\b|<link\b/);}
  for(const file of readdirSync(new URL('../public/lib/',import.meta.url)).filter(n=>n.startsWith('recap'))){const source=readFileSync(new URL('../public/lib/'+file,import.meta.url),'utf8');assert.doesNotMatch(source,/medicineDates|medicineRows|fetch\(|localStorage|sessionStorage/);}
});

// dose-reports-1 (Glemway/CagriSema step 7, PLAN CP8), with the switch on (test/combination-fixture.mjs historyAccount): Recap
// counts each CagriSema or Glemway injection once, in the one Injections row, names it by its product and never sums.
test('dose-reports-1: Recap has one entry per Glemway or CagriSema injection, named by its product, with no summed number',async t=>{
  const {data}=await historyAccount(t,{doses:[...SWITCHER,['cagrisema','2026-11-30T08:00:00.000Z',2.4]]}),m=recap(data,{period:'month',now:PLAN_NOW});
  assert.deepEqual(m.medicines.map(row=>[row.route,row.cells.filter(c=>c.count).map(c=>[c.day,c.count])]),
    [['Injection',[['2026-11-10',1],['2026-11-17',1],['2026-11-24',1],['2026-11-30',1],['2026-12-01',1]]]],'one per injection, never one per substance');
  for(const [id,name] of [['glemway','Glemway'],['cagrisema','CagriSema'],['wegovy','Wegovy']])assert.deepEqual(recapMedicine(data,data.jabs.find(j=>j.brand_id===id)),{name,route:'Injection'},id);
  const html=renderRecap(data,{period:'month',now:PLAN_NOW});
  assert.doesNotMatch(html,/data-recap-cell="medicine-[^"]*"[^>]*><span class="recap-swatch recap-medicine-mark logged" aria-hidden="true">2</);
  assert.equal((html.match(/recap-medicine-mark logged" aria-hidden="true">◆</g)??[]).length,5);
  assert.doesNotMatch(html,/Cagrilintide|4\.8|3\.4/);
});
