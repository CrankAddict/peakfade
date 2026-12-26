import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { bootApp, respond, settle, A, meta } from './load-harness.mjs';
import { reportModel, reportPeriod, newReportState, dayStart, amountRuns, planSpacing, usableSignal, REPORT_PERIODS, WEEKLY_FROM_DAYS } from '../public/lib/report.js';
import { renderReport, renderReportSheet, renderReportOptions, renderTimeline, renderKeyFor, reportSettings, reportTitle, reportHeading, scheduleText, rangeText, bindReport, clockSpan, intervalText,
  WIDE, NARROW, TIMELINE_GROUPS, PAPERS, REPORT_FOOTER, REPORT_MADE, REPORT_NAME, PRIVATE_FIELDS, NOTES_HELP, STEPS_WEIGHT } from '../public/lib/report-ui.js';
import { reportFixture, reportDose, at, REPORT_NOW as now, REPORT_NOTES, REPORT_ZONE } from '../scripts/report-fixtures.mjs';
import { stressFixture } from '../scripts/report-stress-fixtures.mjs';
import { REPORT_PAGES, REPORT_NAME_SAMPLE, REPORT_NOTE_SAMPLE, printRules, withoutViewportHeight } from '../scripts/report-previews.mjs';
import { formatClock } from '../public/lib/time.js';
import { renderSettings, shell } from '../public/lib/render.js';
import { readPage } from '../public/lib/coach-view.js';
import { localDate, addDays } from '../public/lib/planner.js';
import { levelAt, summary, sevenDayAverage as levelAverage } from '../public/lib/engine.js';
import { weightFacts, dailyAverages, firstDoseDate, kgToUnit } from '../public/lib/logs.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { signalContext } from '../public/lib/wellness-signals.js';
import { SHELL_PATHS, SHELL_VERSION, shellType } from '../public/lib/shell-cache.js';
import { levelText } from '../public/lib/catalog.js';
import { historyAccount, GLEMWAY_ONLY, BOTH_ENTRIES, nauseaAfter, PLAN_NOW } from './combination-fixture.mjs';

// pdf-report-1: the report for a doctor or coach. Made-up data (scripts/report-fixtures.mjs).
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const state=(values={})=>({...newReportState(),...values});
const model=(kind,values={},clock=now)=>reportModel(typeof kind==='string'?reportFixture(kind):kind,state(values),clock);
const sheet=(kind,values={},clock=now)=>{const data=typeof kind==='string'?reportFixture(kind):kind,options=state(values);return renderReportSheet(data,reportModel(data,options,clock),options,{now:clock});};
const text=html=>html.replace(/<svg[\s\S]*?<\/svg>/g,' ').replace(/<[^>]+>/g,' ').replace(/ /g,' ').replace(/\s+/g,' ').trim();
const sections=html=>[...html.matchAll(/data-report-section="([a-z]+)"/g)].map(m=>m[1]);
const ALL_SECTIONS=['plan','doses','amounts','level','weight','effects','feelings','body','notes'];

// --- Period ---
test('the period is whole local days that end today: 4 weeks by default, 12 weeks, since the first dose, or custom dates',()=>{
  const data=reportFixture('full');
  assert.deepEqual(REPORT_PERIODS.map(([key,label])=>[key,label]),[['4w','Last 4 weeks'],['12w','Last 12 weeks'],['first','Since first dose'],['custom','Custom dates']]);
  assert.equal(newReportState().period,'4w');
  const p=reportPeriod(data,state(),now);assert.deepEqual([p.from,p.to,p.days.length,p.current,p.asOf],['2026-11-03','2026-11-30',28,true,now]);
  const q=reportPeriod(data,state({period:'12w'}),now);assert.deepEqual([q.from,q.days.length],['2026-09-08',84]);
  const first=reportPeriod(data,state({period:'first'}),now);assert.deepEqual([first.from,first.to],['2026-08-08','2026-11-30']);
  const past=reportPeriod(data,state({period:'custom',from:'2026-10-01',to:'2026-10-31'}),now);
  assert.deepEqual([past.from,past.to,past.current],['2026-10-01','2026-10-31',false]);assert.equal(past.asOf,Date.parse('2026-11-01T00:00:00+01:00')-1);
  assert.equal(past.start,Date.parse('2026-10-01T00:00:00+02:00'));assert.equal(past.end-past.start,(31*24+1)*3600000,'the clock-change month has one more hour');
  assert.equal(reportPeriod(data,state({period:'custom',from:'2026-11-29',to:'2027-02-01'}),now).to,'2026-11-30','never past today');
  for(const [values,message] of [[{from:'',to:''},/Choose a From and a To date/],[{from:'2026-11-30',to:'2026-11-29'},/on or before the To date/],[{from:'2026-12-01',to:'2026-12-02'},/up to today/],[{from:'2010-01-01',to:'2026-11-30'},/at most 10 years/],[{from:'2026-02-30',to:'2026-03-01'},/Choose a From and a To date/]])
    assert.match(reportModel(data,state({period:'custom',...values}),now).error,message);
  assert.match(model('empty',{period:'first'}).error,/No doses logged yet/);assert.match(reportPeriod(data,state({period:'year'}),now).error,/Choose a period/);
  const error=sheet('empty',{period:'first'});assert.match(error,/<p role="status">No doses logged yet\.<\/p>/);assert.doesNotMatch(error,/report-summary/);
});
test('entries are filtered at the day edges in the person\'s own time zone, also across a clock change',()=>{
  for(const [zone,days] of [['Europe/Copenhagen',['2026-10-25','2026-11-21']],['America/Los_Angeles',['2026-11-01','2026-11-21']],['Pacific/Auckland',['2026-09-27','2026-11-21']],['Asia/Kolkata',['2026-11-03','2026-11-21']]]){
    const [from,to]=days,data=reportFixture('empty');data.settings.timezone=zone;
    const start=dayStart(from,zone),end=dayStart(addDays(to,1),zone);
    assert.equal(localDate(start,zone),from);assert.equal(localDate(start-1,zone),addDays(from,-1));assert.equal(localDate(end-1,zone),to);assert.equal(localDate(end,zone),addDays(to,1));
    const iso=time=>new Date(time).toISOString(),dose=(id,time)=>({...reportDose('2026-11-07','09:10',1,1),id,occurred_at:iso(time),timezone:zone});
    data.jabs=[dose('before',start-60000),dose('first',start),dose('last',end-60000),dose('after',end)];
    data.side_effects=data.jabs.map(j=>({id:'e-'+j.id,occurred_at:j.occurred_at,effect_id:'effect-1',type:'Nausea',severity:1,notes:'note '+j.id}));
    data.weights=data.jabs.map((j,i)=>({id:'w-'+j.id,occurred_at:j.occurred_at,timezone:zone,kg:90-i,date_only:0,source:'manual',notes:''}));
    data.check_ins=data.jabs.map(j=>({id:'c-'+j.id,occurred_at:j.occurred_at,local_date:'',timezone:zone,time_not_set:0,feeling:'Good',hunger:null,cravings:null,readiness:null}));
    const m=reportModel(withEffectiveWeights({...data,raw_weights:undefined}),state({period:'custom',from,to,notes:true}),Date.parse('2026-11-30T12:00:00Z'));
    assert.deepEqual(m.rows.map(r=>r.at),[start,end-60000],zone);assert.deepEqual([...m.effects.days].sort(),[from,to],zone);
    assert.deepEqual(m.weight.days,[from,to],zone);assert.equal(m.feelings[0].recorded,2,zone);assert.deepEqual(m.notes.map(n=>n.text),['note first','note last'],zone);
  }
});
test('negative control: the same entries grouped by UTC day would differ for these zones',()=>{
  const start=dayStart('2026-11-01','America/Los_Angeles');assert.notEqual(new Date(start-60000).toISOString().slice(0,10),'2026-10-31');
  assert.equal(new Date(dayStart('2026-09-27','Pacific/Auckland')).toISOString().slice(0,10),'2026-09-26');
});
test('nothing after the report\'s moment counts: a later dose today, and everything after a past period',()=>{
  const data=reportFixture('full');data.jabs=[reportDose('2026-11-30','21:00',1,1,{id:'later-today'}),...data.jabs];
  assert.equal(reportModel(data,state(),now).rows.some(r=>r.at>now),false);
  const past=reportModel(data,state({period:'custom',from:'2026-10-01',to:'2026-10-30'}),now);
  assert.deepEqual(past.meds.map(m=>[m.label,m.last.day,m.next,m.plans.length]),[['Ozempic','2026-10-24',null,0]]);
  assert.equal(past.weight.facts.last.id,data.weights.find(w=>w.id<='weight-2026-10-30').id);
  const html=sheet(data,{period:'custom',from:'2026-10-01',to:'2026-10-30'});assert.doesNotMatch(html,/Next planned|data-report-section="plan"/);
  assert.equal(past.levels[0].level,levelAt(past.levels[0].jabs,'semaglutide',past.period.asOf,past.levels[0].substance));assert.equal(past.levels[0].jabs.every(j=>j.at<=past.period.asOf),true);
});

// --- Doses, planned doses and amounts ---
test('doses list what was taken with its site, and mark skipped, moved and not logged planned doses',()=>{
  const m=model('full',{period:'12w'});
  assert.deepEqual(m.counts,{taken:10,skipped:1,missed:1,moved:1});
  assert.deepEqual(m.rows.filter(r=>r.kind!=='taken').map(r=>[r.kind,r.day]),[['missed','2026-09-19'],['skipped','2026-11-14']]);
  const moved=m.rows.find(r=>r.movedFrom);assert.deepEqual([moved.day,moved.movedFrom,moved.kind],['2026-11-22','2026-11-21','taken']);
  // 10 Oct was logged without a link; the app's own matching rule counts its planned slot as taken.
  assert.equal(m.rows.filter(r=>r.day==='2026-10-10').length,1);
  const html=text(sheet('full',{period:'12w'}));
  assert.match(html,/22 Nov to 28 Nov 2026 between 09:10 and 10:40 Ozempic 1 mg 2 Every 6 days Abdomen Lower Left, Abdomen Left of Navel Taken, 15 days after the previous dose, 22 Nov 2026 moved from 21 Nov 2026/);assert.match(html,/14 Nov 2026, 09:10 Ozempic 1 mg 1 Skipped/);
  assert.match(html,/19 Sept? 2026, 09:10 Ozempic 0\.5 mg 1 Not logged/);assert.match(html,/31 Oct to 7 Nov 2026 at 09:10 Ozempic 1 mg 2 Weekly Abdomen Lower Right, Abdomen Below Navel Taken/);
  assert.match(html,/10 taken 1 skipped, 1 moved, 1 not logged/);
});
test('a dose moved ahead shows as moved on its original day; one moved out of a past period and taken later still shows there',()=>{
  const data=reportFixture('full');
  data.occurrence_overrides.push({plan_id:'plan-ozempic',original_date:'2026-12-05',scheduled_at:at('2026-12-07','09:10'),status:'planned',logged_jab_id:null});
  assert.equal(reportModel(data,state(),now).rows.some(r=>r.kind==='moved'),false,'its original day is after the period');
  const ahead=reportFixture('full');ahead.jabs=ahead.jabs.filter(j=>j.id!=='dose-2026-11-28');ahead.occurrence_overrides=ahead.occurrence_overrides.filter(o=>o.original_date!=='2026-11-28');
  ahead.occurrence_overrides.push({plan_id:'plan-ozempic',original_date:'2026-11-28',scheduled_at:at('2026-12-01','09:10'),status:'planned',logged_jab_id:null});
  const m=reportModel(ahead,state(),now),row=m.rows.find(r=>r.kind==='moved');
  assert.deepEqual([row.day,row.movedTo,m.counts.moved],['2026-11-28',Date.parse(at('2026-12-01','09:10')),2]);assert.match(text(sheet(ahead)),/28 Nov 2026, 09:10 Ozempic 1 mg 1 Moved to 1 Dec 2026, 09:10/);
  const past=reportModel(reportFixture('full'),state({period:'custom',from:'2026-11-15',to:'2026-11-21'}),now);
  assert.deepEqual(past.rows.map(r=>[r.kind,r.day]),[['moved','2026-11-21']]);
});
test('a not logged dose stays unmatched when the nearest dose is too far away (negative control for the matching rule)',()=>{
  const data=reportFixture('full');data.jabs.find(j=>j.id==='dose-2026-10-10').occurred_at=at('2026-10-14','09:10');
  assert.equal(reportModel(data,state({period:'12w'}),now).counts.missed,2);
});
test('time on the current dose, last dose and next planned dose come from the person\'s own entries and plan',()=>{
  const m=model('full'),med=m.meds[0];
  assert.deepEqual([med.label,med.step.dose,med.step.from,med.step.doses.length,med.last.day,med.next.dose,new Date(med.next.at).toISOString()],['Ozempic',1,'2026-10-31',4,'2026-11-28',1,at('2026-12-05','09:10')]);
  const html=text(sheet('full'));assert.match(html,/Ozempic 1 mg Semaglutide Every 7 days \(Saturday\) at 09:10 4 weeks Since 31 Oct 2026, 4 doses 28 Nov 2026, 09:10 1 mg 5 Dec 2026, 09:10/);
  assert.match(html,/Planned changes .*2 mg from 2 Jan 2027/);
  assert.equal(reportHeading(m),'Ozempic summary');assert.equal(reportHeading(model('two')),'Medicine summary');assert.equal(reportHeading(model('empty')),'Medicine summary');
});
test('two brands of one substance share its name; schedules read as the plan says',()=>{
  const data=reportFixture('full');data.jabs.find(j=>j.id==='dose-2026-11-28').brand_id='wegovy';
  assert.equal(reportModel(data,state(),now).meds[0].label,'Semaglutide');assert.equal(reportHeading(reportModel(data,state(),now)),'Semaglutide summary');
  const settings={timezone:REPORT_ZONE,time_format:'12'},plan=reportFixture('full').plans[0];
  assert.match(scheduleText({...plan,interval_days:1},settings),/^Every day at 9:10 ?am$/);assert.match(scheduleText({...plan,interval_days:10},settings),/^Every 10 days at/);
  assert.match(scheduleText({...plan,rule:'weekdays',weekdays:[0,4,1]},settings),/^Every Monday, Thursday and Sunday at/);
  assert.match(scheduleText({...plan,rule:'single',dates:['2026-12-01','2026-12-02']},settings),/^On 2 chosen dates at/);assert.match(scheduleText({...plan,timezone:'America/New_York'},settings),/\(New York \(America\)\)$/);
});
test('amounts: runs of the same dose, weight change between the nearest weigh-ins, side-effect days, and a plain not-additive note',()=>{
  const m=model('full',{period:'first'});
  assert.deepEqual(m.steps.map(s=>[s.dose,s.from,s.to,s.doses.length]),[[.25,'2026-08-08','2026-09-04',4],[.5,'2026-09-05','2026-10-30',7],[1,'2026-10-31','2026-11-30',4]]);
  const data=reportFixture('full'),kg=day=>data.weights.find(w=>w.id===`weight-${day}`)?.kg;
  for(const step of m.steps){
    const start=[0,1,2,3,4,5,6,7].map(n=>addDays(step.from,-n)).find(kg),end=[0,1,2,3].map(n=>addDays(step.to,-n)).find(kg);
    assert.equal(step.weight,kg(end)-kg(start),step.from);
    assert.equal(step.effectDays,new Set(data.side_effects.map(e=>localDate(Date.parse(e.occurred_at),REPORT_ZONE)).filter(d=>d>=step.from&&d<=step.to)).size);
  }
  const total=m.weight.change,sum=m.steps.reduce((s,x)=>s+x.weight,0);assert.notEqual(Math.round(sum*100),Math.round(total*100),'the changes need not add up');
  const html=text(sheet('full',{period:'first'}));assert.ok(html.includes(STEPS_WEIGHT));assert.match(STEPS_WEIGHT,/do not add up to the total/);
  // Going back to an earlier amount starts a new run; another unit too.
  const dose=(day,amount,unit='mg')=>({jab:{dose:amount},day,at:Date.parse(day),unit});
  assert.deepEqual(amountRuns([dose('2026-01-01',1),dose('2026-01-08',2),dose('2026-01-15',1),dose('2026-01-22',1,'IU')],'2026-01-31').map(r=>[r.dose,r.unit,r.from,r.to]),[[1,'mg','2026-01-01','2026-01-07'],[2,'mg','2026-01-08','2026-01-14'],[1,'mg','2026-01-15','2026-01-21'],[1,'IU','2026-01-22','2026-01-31']]);
  // Without weigh-ins or side effects the columns and their notes are left out.
  const sparse=text(sheet('sparse'));assert.doesNotMatch(sparse,/Weight change|Side-effect days|add up/);
});
test('the medicine filter: all with doses by default; leaving one out removes its rows, level, amounts and notes',()=>{
  const data=reportFixture('two');data.jabs.find(j=>j.id==='tablet-2026-11-05').notes='With breakfast';
  const all=reportModel(data,state({notes:true}),now);assert.deepEqual(all.choices.map(c=>[c.label,c.selected]),[['Metformin',true],['Ozempic',true]]);
  const one=reportModel(data,state({notes:true,excluded:new Set(['custom-metformin'])}),now);
  assert.deepEqual(one.choices.map(c=>[c.label,c.selected]),[['Metformin',false],['Ozempic',true]]);
  assert.equal(one.rows.every(r=>r.key==='semaglutide'),true);assert.equal(reportHeading(one),'Ozempic summary');assert.equal(one.notes.some(n=>n.text==='With breakfast'),false);assert.equal(all.notes.some(n=>n.text==='With breakfast'),true);
  assert.doesNotMatch(sheet(data,{notes:true,excluded:new Set(['custom-metformin'])}),/Metformin|breakfast/);
  const tablets=reportModel(data,state({excluded:new Set(['semaglutide'])}),now);assert.deepEqual(tablets.levels,[],'usage only: no level');assert.equal(reportHeading(tablets),'Metformin summary');
  const none=reportModel(data,state({excluded:new Set(['semaglutide','custom-metformin'])}),now);assert.equal(none.rows.length,0);assert.equal(sections(sheet(data,{excluded:new Set(['semaglutide','custom-metformin'])})).includes('doses'),false);
  // A medicine without a dose or planned dose in the period is not listed.
  data.jabs.push(reportDose('2026-07-01','09:00',2.5,null,{id:'old',substance_id:'tirzepatide',brand_id:'mounjaro'}));assert.equal(reportModel(data,state(),now).choices.length,2);
});

// --- Grouped doses (round 4) ---
const person=(doses,values={})=>{const data=reportFixture('empty');data.jabs=doses.map(([day,dose=1,time='08:00',extra={}],i)=>reportDose(day,time,dose,null,{id:`d${i}`,...extra}));return Object.assign(data,values);};
const every=(from,count,step=1,dose=1,time='08:00')=>Array.from({length:count},(_,i)=>[addDays(from,i*step),dose,time]);
const lines=(data,values={period:'first'},clock=now)=>model(data,values,clock).groups.map(g=>[g.kind,g.from,g.to,g.rows.length,g.after]);
const doseText=(data,values={period:'first'},clock=now)=>{const html=sheet(data,values,clock),from=html.indexOf('data-report-section="doses"');return from<0?'':text(html.slice(from,html.indexOf('</section>',from)));};
const dailyPlan=(values={})=>({id:'plan-daily',active:1,medication_id:'ozempic',substance_id:'semaglutide',custom_id:null,rule:'interval',interval_days:1,local_time:'08:00',timezone:REPORT_ZONE,start_date:'2026-11-01',end_date:null,max_count:null,dose:1,weekdays:[],dates:[],steps:[],fold:'earlier',valid_from_at:null,valid_until_at:null,replaces_id:null,...values});
const linked=(data,plan)=>data.jabs.map(j=>({plan_id:plan.id,original_date:localDate(Date.parse(j.occurred_at),REPORT_ZONE),scheduled_at:null,status:'done',logged_jab_id:j.id}));

test('grouping loses no dose: every row is in exactly one line, in order, and the counts stay',()=>{
  for(const kind of ['full','two','year','sparse','empty'])for(const period of ['4w','12w','first']){
    const m=model(kind,{period});if(m.error)continue;
    assert.deepEqual(new Set(m.groups.flatMap(g=>g.rows)),new Set(m.rows),kind);assert.equal(m.groups.reduce((n,g)=>n+g.rows.length,0),m.rows.length,kind);
    for(const kindOf of ['taken','skipped','missed'])assert.equal(m.groups.filter(g=>g.kind===kindOf).reduce((n,g)=>n+g.rows.length,0),m.counts[kindOf],kind+kindOf);
    for(const med of m.meds){const at=m.groups.filter(g=>g.key===med.key).flatMap(g=>g.rows.map(r=>r.at));assert.deepEqual(at,[...at].sort((a,b)=>a-b),kind);}
    // One medicine and amount per line; the lines of one medicine stand together.
    for(const g of m.groups)assert.equal(new Set(g.rows.map(r=>[r.kind,r.key,r.medication_id,r.dose,r.unit].join())).size,1);
    assert.deepEqual([...new Set(m.groups.map(g=>g.key))],m.groups.map(g=>g.key).filter((key,i,list)=>key!==list[i-1]),kind);
  }
});
test('a year of daily tablets: 365 planned days in nine lines, with each amount, not logged and skipped day and the odd time',()=>{
  const m=model('year',{period:'first',notes:true});assert.equal(m.rows.length,365);
  assert.deepEqual(m.groups.map(g=>[g.kind,g.dose,g.from,g.to,g.rows.length,g.after]),[['taken',3,'2025-12-01','2025-12-30',30,null],['taken',7,'2025-12-31','2026-01-29',30,null],['taken',14,'2026-01-30','2026-02-13',15,null],
    ['missed',14,'2026-02-14','2026-02-14',1,null],['taken',14,'2026-02-15','2026-04-02',47,2],['missed',14,'2026-04-03','2026-04-04',2,null],['taken',14,'2026-04-05','2026-06-07',64,3],
    ['skipped',14,'2026-06-08','2026-06-10',3,null],['taken',14,'2026-06-11','2026-11-30',173,4]]);
  const html=sheet('year',{period:'first',notes:true}),words=doseText(reportFixture('year'),{period:'first',notes:true});
  assert.equal((html.slice(html.indexOf('data-report-section="doses"'),html.indexOf('data-report-section="amounts"')).match(/<tr><td/g)??[]).length,9);
  for(const part of ['1 Dec to 30 Dec 2025 between 06:55 and 07:10 Rybelsus 3/7/14 mg 3 mg 30 Daily By mouth Taken','31 Dec 2025 to 29 Jan 2026','14 Feb 2026, 07:00 Rybelsus 3/7/14 mg 14 mg 1 Not logged','15 Feb to 2 Apr 2026 between 06:55 and 07:10 Rybelsus 3/7/14 mg 14 mg 47 Daily By mouth Taken, 2 days after the previous dose',
    '3 Apr to 4 Apr 2026 at 07:00 Rybelsus 3/7/14 mg 14 mg 2 Daily Not logged','8 Jun to 10 Jun 2026 at 07:00 Rybelsus 3/7/14 mg 14 mg 3 Daily Skipped','usually between 06:55 and 07:10, 23 Aug 2026 at 21:40','1 with a note (see Notes)',
    'A new line starts when the medicine, the amount or the interval changes'])assert.ok(words.includes(part),part);
  // The same year without a plan: the missed days show as late doses instead.
  const free=reportFixture('year');free.plans=[];free.occurrence_overrides=[];
  assert.deepEqual(lines(free).map(l=>l[4]),[null,null,null,2,3,4]);
});
test('weekly injections share a line with their sites; a dose a day late stays in it, two days late starts a new one',()=>{
  const weekly=person(every('2026-09-05',13,7));assert.deepEqual(lines(weekly),[['taken','2026-09-05','2026-11-28',13,null]]);assert.match(doseText(weekly),/5 Sept? to 28 Nov 2026 at 08:00 Ozempic 1 mg 13 Weekly Taken/);
  const late=n=>person([...every('2026-09-05',6,7),...every(addDays('2026-10-17',n),6,7)]);
  assert.deepEqual(lines(late(1)).map(l=>l[3]),[12]);assert.match(doseText(late(1)),/12 Weekly, 7 to 8 days apart Taken/);
  assert.deepEqual(lines(late(2)).map(l=>[l[3],l[4]]),[[6,null],[6,9]]);assert.match(doseText(late(2)),/Taken, 9 days after the previous dose/);
  // Sites: names alone when each was used once, counts when one came back, and doses without a site stay visible.
  const sited=reportFixture('full');assert.match(doseText(sited,{period:'12w'}),/5 Weekly Abdomen Left of Navel, Abdomen Upper Left, Abdomen Above Navel, Abdomen Upper Right, Abdomen Right of Navel Taken/);
  const rotate=person(every('2026-09-05',6,7));rotate.jabs.forEach((j,i)=>{j.site_id=['site-9','site-10','site-9',null,'site-10','site-9'][i];});assert.match(doseText(rotate),/6 Weekly Arm Left 3, Arm Right 2, Not recorded 1 Taken/);
});
test('an amount change, another brand or another unit starts a new line',()=>{
  assert.deepEqual(lines(person([...every('2026-11-02',7,1,.5),...every('2026-11-09',22,1,1)])).map(l=>[l[1],l[3]]),[['2026-11-02',7],['2026-11-09',22]]);
  const brand=person(every('2026-09-05',13,7));brand.jabs.slice(6).forEach(j=>{j.brand_id='wegovy';});const words=doseText(brand);
  assert.deepEqual(lines(brand).map(l=>l[3]),[6,7]);assert.match(words,/Ozempic 1 mg 6 Weekly/);assert.match(words,/Wegovy 1 mg 7 Weekly/);
});
test('a missed dose shows: planned as Not logged, unplanned as a late next dose; consecutive ones share a line',()=>{
  const taken=every('2026-11-01',30).filter(([day])=>!['2026-11-10','2026-11-20','2026-11-21'].includes(day)),free=person(taken);
  assert.deepEqual(lines(free),[['taken','2026-11-01','2026-11-09',9,null],['taken','2026-11-11','2026-11-19',9,2],['taken','2026-11-22','2026-11-30',9,3]]);
  const plan=dailyPlan(),planned=person(taken,{plans:[plan]});planned.occurrence_overrides=linked(planned,plan);
  assert.deepEqual(lines(planned),[['taken','2026-11-01','2026-11-09',9,null],['missed','2026-11-10','2026-11-10',1,null],['taken','2026-11-11','2026-11-19',9,2],['missed','2026-11-20','2026-11-21',2,null],['taken','2026-11-22','2026-11-30',9,3]]);
  // Several misses close together are each named; the neighbours do not turn into a new usual interval.
  const gappy=every('2026-10-01',61).filter(([day])=>!['2026-11-08','2026-11-10','2026-11-12','2026-11-13','2026-11-15'].includes(day));
  assert.deepEqual(lines(person(gappy)).map(l=>[l[1],l[2],l[4]]),[['2026-10-01','2026-11-07',null],['2026-11-09','2026-11-09',2],['2026-11-11','2026-11-11',2],['2026-11-14','2026-11-14',3],['2026-11-16','2026-11-30',2]]);
  // Nothing logged at all in a planned month is one line, not thirty.
  const none=person([['2026-10-31']],{plans:[plan]});assert.deepEqual(lines(none,{period:'4w'}),[['missed','2026-11-03','2026-11-30',28,null]]);assert.match(doseText(none,{period:'4w'}),/3 Nov to 30 Nov 2026 at 08:00 Ozempic 1 mg 28 Daily Not logged/);
  // Negative control: a complete month has one line and no gap text.
  const whole=person(every('2026-11-01',30));assert.equal(lines(whole).length,1);assert.doesNotMatch(doseText(whole),/after the previous dose|No dose in/);
});
test('planned doses that were moved keep their own lines, each with its own new time',()=>{
  const plan=dailyPlan(),data=person(every('2026-11-01',28),{plans:[plan]});data.occurrence_overrides=[...linked(data,plan),...[['2026-11-29','2026-12-03','08:00'],['2026-11-30','2026-12-04','09:30']].map(([day,to,time])=>({plan_id:plan.id,original_date:day,scheduled_at:at(to,time),status:'planned',logged_jab_id:null}))];
  assert.deepEqual(lines(data),[['taken','2026-11-01','2026-11-28',28,null],['moved','2026-11-29','2026-11-29',1,null],['moved','2026-11-30','2026-11-30',1,null]]);
  const words=doseText(data);assert.match(words,/29 Nov 2026, 08:00 Ozempic 1 mg 1 Moved to 3 Dec 2026, 08:00/);assert.match(words,/30 Nov 2026, 08:00 Ozempic 1 mg 1 Moved to 4 Dec 2026, 09:30/);
  // A moved dose that was then not logged stands alone next to one that was simply not logged.
  const missed=person(every('2026-11-01',27),{plans:[plan]});missed.occurrence_overrides=[...linked(missed,plan),{plan_id:plan.id,original_date:'2026-11-28',scheduled_at:at('2026-11-28','18:00'),status:'planned',logged_jab_id:null}];
  assert.deepEqual(lines(missed).map(l=>[l[0],l[1],l[3]]),[['taken','2026-11-01',27],['missed','2026-11-28',1],['missed','2026-11-29',2]]);assert.match(doseText(missed),/28 Nov 2026, 18:00 Ozempic 1 mg 1 Not logged, moved from 28 Nov 2026/);
});
test('a late first dose of the period is measured from the dose before it, and an open end is named',()=>{
  const data=person([...every('2026-09-05',8,7),...every('2026-11-14',2,7)]);
  assert.deepEqual(lines(data,{period:'4w'}),[['taken','2026-11-14','2026-11-21',2,21]]);
  const open=person(every('2026-09-05',8,7));assert.deepEqual(model(open,{period:'first'}).groups.map(g=>g.open),[37]);assert.match(doseText(open),/Taken No dose in the 37 days to 30 Nov 2026/);
  // Not yet due: the day before the next weekly dose, and a daily dose not taken yet this morning.
  assert.deepEqual(model(person(every('2026-09-05',12,7).concat([['2026-11-24']])),{period:'first'}).groups.at(-1).open,null);
  assert.deepEqual(model(person(every('2026-11-01',29)),{period:'first'},Date.parse(at('2026-11-30','06:00'))).groups.map(g=>g.open),[null]);
  // With a plan the not logged slots say it, so the open end is not repeated.
  const plan=dailyPlan(),stopped=person(every('2026-11-01',10),{plans:[plan]});stopped.occurrence_overrides=linked(stopped,plan);assert.deepEqual(model(stopped,{period:'first'}).groups.map(g=>[g.kind,g.open]),[['taken',null],['missed',null]]);
});
test('a change of interval starts a new line without calling either dose late',()=>{
  assert.deepEqual(lines(person([...every('2026-09-05',6,7),...every('2026-10-11',51)])),[['taken','2026-09-05','2026-10-10',6,null],['taken','2026-10-11','2026-11-30',51,null]]);
  assert.deepEqual(lines(person([...every('2026-09-01',30),...every('2026-10-07',8,7)])).map(l=>[l[1],l[3],l[4]]),[['2026-09-01',30,null],['2026-10-07',8,null]]);
  // Regular patterns stay in one line: Monday and Thursday, and Monday, Wednesday and Friday.
  for(const days of [['2026-10-05','2026-10-08'],['2026-10-05','2026-10-07','2026-10-09']])assert.equal(lines(person(Array.from({length:8},(_,w)=>days.map(d=>[addDays(d,7*w)])).flat())).length,1);
});
test('the plan in force decides what is late: its own spacing, also for weekdays, and only while it runs',()=>{
  const spacing=(plan,day)=>planSpacing([plan],'semaglutide',day,Date.parse(day));
  assert.equal(spacing(dailyPlan({interval_days:10}),'2026-11-20'),10);assert.equal(spacing(dailyPlan({rule:'weekdays',weekdays:[1,3,5]}),'2026-11-20'),3);assert.equal(spacing(dailyPlan({rule:'weekdays',weekdays:[6]}),'2026-11-20'),7);
  assert.equal(spacing(dailyPlan({rule:'single',dates:['2026-11-20']}),'2026-11-20'),null);assert.equal(spacing(dailyPlan({end_date:'2026-11-10'}),'2026-11-20'),null);assert.equal(spacing(dailyPlan({valid_until_at:at('2026-11-10','08:00')}),'2026-11-20'),null);assert.equal(spacing(dailyPlan(),'2026-10-20'),null);
  // Weekday tablets, Monday to Friday: the weekend is not late with that plan.
  const days=every('2026-11-02',29).filter(([day])=>![0,6].includes(new Date(day).getUTCDay())),plan=dailyPlan({rule:'weekdays',weekdays:[1,2,3,4,5]}),data=person(days,{plans:[plan]});data.occurrence_overrides=linked(data,plan);
  assert.deepEqual(lines(data).map(l=>[l[3],l[4]]),[[21,null]]);assert.match(doseText(data),/21 Daily, 1 to 3 days apart Taken/);
});
test('several doses a day, doses around midnight and a clock change read correctly',()=>{
  const twice=person(every('2026-11-10',21).flatMap(([day])=>[[day,1,'08:00'],[day,1,'20:00']]));assert.deepEqual(lines(twice).map(l=>l[3]),[42]);assert.match(doseText(twice),/between 08:00 and 20:00 Ozempic 1 mg 42 2 a day Taken/);
  const once=person(every('2026-11-10',21).flatMap(([day],i)=>i===5?[[day,1,'08:00']]:[[day,1,'08:00'],[day,1,'20:00']]));assert.match(doseText(once),/41 1 to 2 a day Taken/);
  // 23:55 and 00:10 two calendar dates later are one day apart, not a missed day.
  const night=person([['2026-11-26',1,'23:50'],['2026-11-27',1,'23:55'],['2026-11-29',1,'00:10'],['2026-11-30',1,'00:05']]);assert.deepEqual(lines(night).map(l=>[l[3],l[4]]),[[4,null]]);assert.match(doseText(night),/between 23:50 and 00:10/);
  assert.deepEqual(lines(person(every('2026-10-18',44))).map(l=>l[3]),[44],'daily across the clock change on 25 Oct');
  assert.deepEqual(lines(person(every('2026-03-22',14)),{period:'custom',from:'2026-03-22',to:'2026-04-04'}).map(l=>l[3]),[14],'daily across the clock change on 29 Mar');
  // A few odd times are named by date; when they are many the line shows the whole span.
  const span=rows=>clockSpan(rows.map(([day,time])=>({day,at:Date.parse(at(day,time))})),{timezone:REPORT_ZONE,time_format:'24'});
  const morning=every('2026-11-01',20).map(([day])=>[day,'07:00']);assert.equal(span([['2026-11-01','07:00']]),'at 07:00');assert.equal(span(morning),'at 07:00');
  assert.equal(span([...morning,['2026-11-21','22:30']]),'usually at 07:00, 21 Nov 2026 at 22:30');assert.equal(span([...morning,...every('2026-11-21',5).map(([day])=>[day,'22:30'])]),'between 22:30 and 07:00');
});
test('interval text: daily, weekly, other intervals, ranges and doses a day',()=>{
  const line=(days,perDay=1)=>({rows:days.flatMap(day=>Array.from({length:Array.isArray(perDay)?perDay[days.indexOf(day)]:perDay},()=>({day}))),days,gaps:days.slice(1).map((day,i)=>(Date.parse(day)-Date.parse(days[i]))/86400000)});
  const cases=[[['2026-11-01'],1,''],[['2026-11-01','2026-11-02','2026-11-03'],1,'Daily'],[['2026-11-01','2026-11-08','2026-11-15'],1,'Weekly'],[['2026-11-01','2026-11-11','2026-11-21'],1,'Every 10 days'],[['2026-11-01','2026-11-08','2026-11-14','2026-11-21'],1,'Weekly, 6 to 7 days apart'],
    [['2026-11-01','2026-11-02'],2,'2 a day'],[['2026-11-01','2026-11-02'],[1,3],'1 to 3 a day'],[['2026-11-01'],2,'2 a day'],[['2026-11-01','2026-11-08'],2,'Weekly, 2 a day']];
  for(const [days,perDay,expected] of cases)assert.equal(intervalText(line(days,perDay)),expected,expected||'one dose');
});
test('notes keep what a grouped line only counts: the dose\'s own time, amount and site; without notes nothing hints at them',()=>{
  const words=text(sheet('full',{period:'12w',notes:true}));assert.ok(words.includes(`7 Nov 2026, 09:10 · Ozempic 1 mg · Abdomen Below Navel ${REPORT_NOTES[0]}`),words.slice(-900));assert.ok(words.includes('1 with a note (see Notes)'));
  assert.ok(text(sheet('year',{period:'first',notes:true})).includes(`23 Aug 2026, 21:40 · Rybelsus 3/7/14 mg 14 mg ${REPORT_NOTES[1]}`),'no site for a dose by mouth');
  for(const kind of ['full','year'])assert.doesNotMatch(sheet(kind,{period:'first'}),/with a note/);
  assert.equal(model('full',{period:'12w'}).rows.some(row=>row.noted),false);
});

// --- Values are the app's own ---
test('level, weight and body values equal the app\'s own calculations',()=>{
  const data=reportFixture('full'),m=reportModel(data,state({period:'12w'}),now),level=m.levels[0],jabs=data.jabs.map(j=>({...j,at:Date.parse(j.occurred_at),substance:'semaglutide'})).sort((a,b)=>a.at-b.at),s=data.substances.find(x=>x.id==='semaglutide');
  assert.equal(level.level,levelAt(jabs,'semaglutide',now,s));assert.equal(level.average,levelAverage(jabs,'semaglutide',now,s));assert.equal(level.percent,summary(jabs,'semaglutide',now,s).percent);
  for(const p of level.points.slice(0,40))assert.equal(p.level,levelAt(level.jabs,'semaglutide',p.time,s));
  const facts=weightFacts(data.weights,now,REPORT_ZONE,data.settings,firstDoseDate(data.jabs,REPORT_ZONE));assert.deepEqual(m.weight.facts,facts);assert.equal(m.weight.average.kg,facts.average7d);
  assert.deepEqual(m.weight.averages,dailyAverages(data.weights,REPORT_ZONE).filter(a=>a.day>='2026-09-08'),'the first days use the days before the period');
  const signals=signalContext(data,{now});
  for(const metric of m.body.metrics)for(const p of metric.points){const signal=signals.day(p.day)[metric.metric];assert.equal(p.value,signal.value);assert.equal(p.status,signal.status);}
  assert.equal(m.body.counts.good+m.body.counts.watch+m.body.counts.strain+m.body.counts.pending,m.period.days.filter(d=>signals.day(d).body_status.level||signals.day(d).body_status.status==='pending').length);
});
test('HRV types never mix, and a normal shows only from 3 values',()=>{
  const data=reportFixture('full');data.metric_sources.push({id:'key:watch',kind:'api_key',label:'Watch',hrv_type:'SDNN',created_at:now});
  data.wellness_values=data.wellness_values.filter(r=>!(r.metric==='hrv'&&r.local_date>='2026-11-20'));
  for(const [day,value] of [['2026-11-20',80],['2026-11-21',82],['2026-11-22',81],['2026-11-23',60]])data.wellness_values.push({id:'sdnn-'+day,source_id:'key:watch',source_kind:'api_key',source_label:'Watch',metric:'hrv',local_date:day,timezone:REPORT_ZONE,value,unit:'ms',hrv_type:'SDNN',created_at:now,updated_at:now});
  const m=reportModel(data,state(),now),hrv=m.body.metrics.filter(x=>x.metric==='hrv');assert.deepEqual(hrv.map(x=>[x.type,x.count]),[['RMSSD',data.wellness_values.filter(r=>r.metric==='hrv'&&r.hrv_type==='RMSSD'&&r.local_date>='2026-11-03').length],['SDNN',4]]);
  assert.deepEqual(hrv[1].points.map(p=>p.normal!=null),[false,false,true,true]);assert.equal(m.body.sdnn,true);
  const html=text(sheet(data));assert.match(html,/HRV \(RMSSD\)/);assert.match(html,/HRV \(SDNN\)/);assert.match(html,/SDNN HRV is compared only with SDNN values/);assert.match(html,/Includes data from Garmin.*Includes data from Watch/);
  assert.equal(usableSignal({value:270,status:'unavailable',reason:'outside_valid_range'}),false);assert.equal(usableSignal({value:50,status:'unavailable',reason:'baseline_below_peakfade_minimum'}),true);
});
test('side effects: days, strongest severity and the days after a dose; a daily medicine has no days after a dose',()=>{
  const m=model('full'),row=name=>m.effects.rows.find(r=>r.label===name);
  assert.deepEqual([row('Nausea').days.size,row('Nausea').strongest,row('Nausea').after[0].counts],[3,2,[[1,2],[2,1]]]);assert.deepEqual([row('Constipation').days.size,row('Constipation').strongest],[3,2]);
  assert.equal(row('Heartburn').strongest,0);assert.match(text(sheet('full')),/Heartburn 1 Not recorded/);
  assert.equal(m.effects.recentDays,9);assert.match(text(sheet('full')),/Side effects 9 days in this period Constipation 3, Nausea 3, Burping 1/);
  assert.match(text(sheet('full',{period:'12w'})),/Side effects 9 days in the last 4 weeks of the period/);
  assert.equal(model('two').effects.rows.flatMap(r=>r.after.map(a=>a.key)).includes('custom-metformin'),false);
});
test('check-ins count days per answer as Recap does, with all four ratings when recorded',()=>{
  const m=model('full');assert.deepEqual(m.feelings.map(f=>[f.key,f.recorded]),[['feeling',21],['hunger',21],['cravings',21],['readiness',21]]);
  for(const f of m.feelings)assert.equal(f.counts.reduce((s,c)=>s+c.days,0),f.recorded);
  const data=reportFixture('empty');data.check_ins=[['a','10:00','Good'],['b','20:00','Poor']].map(([id,time,feeling])=>({id,occurred_at:at('2026-11-20',time),local_date:'2026-11-20',timezone:REPORT_ZONE,time_not_set:0,feeling,hunger:null,cravings:null,readiness:null}));
  data.check_ins.push({id:'c',occurred_at:null,local_date:'2026-11-21',timezone:REPORT_ZONE,time_not_set:1,feeling:'OK',hunger:null,cravings:null,readiness:null});
  const n=reportModel(data,state(),now);assert.deepEqual(n.feelings.map(f=>[f.key,f.recorded,f.counts.map(c=>c.days)]),[['feeling',2,[1,1,1]]]);
});

// --- Sections ---
test('every section shows with data, and a section without data in the period is left out',()=>{
  const full=sheet('full',{notes:true});assert.deepEqual(sections(full),ALL_SECTIONS);
  assert.match(full,/class="report-timeline"/);assert.match(full,/<dl class="report-tiles">/);assert.match(full,/Self-reported data/);
  const sparse=sheet('sparse',{notes:true});assert.deepEqual(sections(sparse),['doses','amounts','level']);
  for(const absent of ['BMI','Weigh-in','Side effects','Body status','Sleep','HRV','Check-ins','Notes','Planned dose'])assert.equal(text(sparse).includes(absent),false,absent);
  const empty=sheet('empty',{notes:true});assert.deepEqual(sections(empty),[]);assert.match(empty,/Nothing logged in this period\./);assert.doesNotMatch(empty,/report-timeline|report-tiles|report-details/);
  // Leaving out one kind of data removes exactly its own section (and its place in the summary).
  for(const [strip,id] of [[d=>{d.weights=[];d.raw_weights=[];},'weight'],[d=>{d.side_effects=[];},'effects'],[d=>{d.check_ins=[];},'feelings'],[d=>{d.wellness_values=[];},'body'],[d=>{d.plans=[];},'plan']]){
    const data=reportFixture('full');strip(data);assert.deepEqual(sections(sheet(withEffectiveWeights({...data,raw_weights:undefined}),{notes:true})),ALL_SECTIONS.filter(s=>s!==id),id);
  }
  // Data only outside the period, before it or not, counts as none.
  const earlier=reportFixture('full');
  for(const key of ['weights','side_effects','check_ins','wellness_values'])earlier[key]=earlier[key].filter(row=>(row.local_date??localDate(Date.parse(row.occurred_at),REPORT_ZONE))<'2026-11-03');
  assert.deepEqual(sections(sheet(withEffectiveWeights({...earlier,raw_weights:undefined}),{notes:true})),['plan','doses','amounts','level','notes']);
  assert.deepEqual(sections(sheet('full',{period:'custom',from:'2026-06-01',to:'2026-06-30',notes:true})),[]);
});
test('page 1 is the summary and carries the footer; the details carry it again, and one page has it once',()=>{
  const full=sheet('full'),first=full.slice(0,full.indexOf('class="report-details"'));
  assert.ok(first.includes(REPORT_FOOTER)&&first.includes(REPORT_MADE));assert.equal(full.split(REPORT_FOOTER).length-1,2);assert.equal(sheet('empty').split(REPORT_FOOTER).length-1,1);
  assert.equal(REPORT_FOOTER,'Estimates from published half-life values, not measured blood levels. Not medical advice.');assert.equal(REPORT_MADE,'Made with Peakfade, peakfade.com');
  for(const part of ['Ozempic summary','3 Nov to 30 Nov 2026','Last 4 weeks','Self-reported data','Generated 30 Nov 2026, 20:15 CET','Times in Copenhagen (Europe)','Includes data from Garmin'])assert.ok(text(first).includes(part),part);
});
test('printed on one line, the footer keeps a space between its two sentences',()=>{
  // Print sets the paragraphs inline, so the printed text is the markup with its tags removed and nothing put in their place.
  assert.match(printCss,/\.report-footer p\{display:inline\}/);
  const printed=html=>[...html.matchAll(/<div class="report-footer">([\s\S]*?)<\/div>/g)].map(m=>m[1].replace(/<[^>]+>/g,''));
  for(const [kind,count] of [['full',2],['two',2],['sparse',2],['empty',1]]){
    const lines=printed(sheet(kind));assert.equal(lines.length,count,kind);for(const line of lines)assert.equal(line,`${REPORT_FOOTER} ${REPORT_MADE}`,kind);
  }
  assert.deepEqual(printed('<div class="report-footer"><p>Not medical advice.</p><p>Made with</p></div>'),['Not medical advice.Made with'],'negative control: the earlier markup ran together');
});
test('the weight tile and section: latest, since the first dose with percent, 4 weeks per week, and BMI only with a height',()=>{
  const html=text(sheet('full'));assert.match(html,/Weight 85\.8 kg 30 Nov 2026 -7\.3 kg \(-7\.8%\) since first dose, 8 Aug 2026 4 weeks: -0\.4 kg a week BMI 27\.1, 29\.4 at start/);
  assert.match(html,/Start of period 88\.0 kg 3 Nov 2026 End of period 85\.8 kg 30 Nov 2026 Change -2\.2 kg -2\.5% 7-day average 86\.4 kg/);
  const data=reportFixture('full');data.settings.height_cm=null;assert.doesNotMatch(text(sheet(data)),/BMI/);data.settings.weight_change_start='first_weigh_in';assert.match(text(sheet(data)),/since first weigh-in, 6 Aug 2026/);
  const one=reportFixture('empty');one.weights=[{id:'w',occurred_at:at('2026-11-20','07:00'),timezone:REPORT_ZONE,kg:80,date_only:0,source:'manual',notes:''}];
  const single=text(sheet(withEffectiveWeights({...one,raw_weights:undefined})));assert.match(single,/Start of period 80\.0 kg/);assert.doesNotMatch(single,/End of period|Change -|NaN|undefined/);
});

// --- Units and formats ---
test('units and formats follow the person\'s settings: kg or lb, 24 or 12 hours, time zone',()=>{
  const metric=text(sheet('full')),data=reportFixture('full');Object.assign(data.settings,{weight_unit:'lb',time_format:'12'});const imperial=text(sheet(data));
  assert.match(metric,/85\.8 kg/);assert.doesNotMatch(metric,/ lb\b| am\b| pm\b/);
  assert.match(imperial,new RegExp(kgToUnit(85.8,'lb').toFixed(1).replace('.','\\.')+' lb'));assert.doesNotMatch(imperial,/ kg\b/);assert.match(imperial,/7 Nov 2026, 0?9:10 ?am/);assert.match(imperial,/Generated 30 Nov 2026, 0?8:15 ?pm/);assert.match(imperial,/at 9:10 ?am/);
  assert.match(renderTimeline(reportModel(data,state(),now),data.settings,{width:WIDE}).svg,/Weight, lb/);
  data.settings.timezone='America/New_York';const away=text(sheet(data));assert.match(away,/Times in New York \(America\)/);assert.match(away,/7 Nov 2026, 0?3:10 ?am/);
  assert.equal(rangeText('2026-11-03','2026-11-30'),'3 Nov to 30 Nov 2026');assert.equal(rangeText('2025-12-20','2026-01-10'),'20 Dec 2025 to 10 Jan 2026');assert.equal(rangeText('2026-11-30','2026-11-30'),'30 Nov 2026');
});
test('12-hour times read the same everywhere in the report, as formatClock writes them; 24-hour times are unchanged',()=>{
  const twelve={timezone:REPORT_ZONE,time_format:'12'},morning=formatClock(Date.parse(at('2026-11-05','07:30')),twelve);assert.match(morning,/^7:30\sam$/);
  const data=reportFixture('two');data.jabs.find(j=>j.id==='tablet-2026-11-05').notes='With breakfast';
  data.occurrence_overrides=data.occurrence_overrides.filter(o=>o.original_date!=='2026-11-28');data.jabs=data.jabs.filter(j=>j.id!=='dose-2026-11-28');
  data.occurrence_overrides.push({plan_id:'plan-ozempic',original_date:'2026-11-28',scheduled_at:at('2026-12-01','09:10'),status:'planned',logged_jab_id:null});
  // A report made in the morning: the generated time and the level's time have one-digit hours too.
  const early=Date.parse(at('2026-11-30','08:05')),html=sheet(data,{notes:true},early),words=text(html).replace(/\s/g,' ');
  for(const part of ['3 Nov to 30 Nov 2026 at 7:30 am Metformin 500 mg 28 Daily','Every day at 7:30 am','Every 7 days (Saturday) at 9:10 am','22 Nov 2026, 10:40 am Ozempic','Moved to 1 Dec 2026, 9:10 am','Generated 30 Nov 2026, 8:05 am CET','On 30 Nov 2026, 8:05 am:','5 Nov 2026, 7:30 am · Metformin'])assert.ok(words.includes(part),part);
  assert.doesNotMatch(html,/\b0\d:\d\d\s?[ap]m/i);assert.ok((html.match(/\b\d{1,2}:\d\d\s[ap]m/g)??[]).length>12);
  const full=text(sheet('full',{notes:true}));for(const part of ['7 Nov 2026, 09:10 Ozempic','Generated 30 Nov 2026, 20:15 CET','On 30 Nov 2026, 20:15:','23 Nov 2026, 07:05 · Weight'])assert.ok(full.includes(part),part);
});
test('an IU medicine keeps its unit and whole-number level',()=>{
  const data=reportFixture('empty'),custom={id:'custom-iu',name:'Test hormone',route:'Injection',custom:true,halfLife:48,tmax:12,F:1,dose_unit:'IU',warning:''};
  data.substances.push(custom);data.choices=[...data.choices,{id:custom.id,name:custom.name,substance_id:custom.id,route:'Injection',custom:true,dose_unit:'IU'}];
  data.jabs=[{...reportDose('2026-11-20','08:00',1500,1),id:'iu',substance_id:null,brand_id:null,custom_id:custom.id,dose_unit:'IU'}];
  const html=text(sheet(data));assert.match(html,/Test hormone 1,500 IU/);assert.doesNotMatch(html,/ mg\b/);assert.match(html,/: \d+ IU/);
});

// --- Privacy ---
test('notes are left out by default and shown only when ticked, escaped, without coach notes or cycle data',()=>{
  const data=reportFixture('full');data.jabs.find(j=>j.id==='dose-2026-11-07').notes='<b>tender</b>';
  data.coach_notes=[{id:'n',plan_id:'plan-ozempic',original_date:'',text:'Coach says rest',attribution:'Coach',occurred_at:at('2026-11-10','10:00')}];
  data.garmin_cycle_days=[{local_date:'2026-11-10',phase:'LUTEAL'}];data.garmin_cycles=[{id:'c',start_date:'2026-11-01'}];
  assert.equal(newReportState().notes,false);assert.deepEqual(model(data).notes,[]);
  const without=sheet(data);for(const note of [...REPORT_NOTES,'tender'])assert.equal(without.includes(note),false,note);
  const shown=sheet(data,{notes:true});for(const note of [REPORT_NOTES[1],REPORT_NOTES[2],'&lt;b&gt;tender&lt;/b&gt;'])assert.ok(shown.includes(note),note);
  for(const html of [without,shown])assert.doesNotMatch(html,/Coach says rest|LUTEAL|<b>tender|[Cc]ycle/);
  assert.match(renderReportOptions(model(data),state()),/<input type="checkbox" data-report-field="notes" aria-describedby="report-notes-help"><span>Include notes<\/span>/);assert.ok(renderReportOptions(model(data),state()).includes(NOTES_HELP));
});
test('the name and note appear only on the sheet, escaped; the model, the page title and the file name never have them',()=>{
  const values={name:'  Alex <Example> ',note:'Line one\nLine "two"'},html=sheet('full',values);
  assert.match(html,/<div data-report-name><p class="report-name">Alex &lt;Example&gt;<\/p><\/div>/);assert.match(html,/<section data-report-note><h3>Note for the doctor or coach<\/h3><p class="notes">Line one\nLine &quot;two&quot;<\/p><\/section>/);
  assert.ok(html.indexOf('data-report-note')<html.indexOf('report-details'),'on page 1');
  const without=sheet('full');assert.match(without,/<div data-report-name hidden><p class="report-name"><\/p><\/div>/);assert.match(without,/<section data-report-note hidden>/);
  const m=model('full',values);assert.doesNotMatch(JSON.stringify(m,(key,value)=>value instanceof Map||value instanceof Set?[...value]:value),/Alex|Line one/);assert.equal(reportTitle(m),'Report 3 Nov to 30 Nov 2026');
  // No form and no field names: nothing can be submitted or kept by a form.
  const page=renderReport(reportFixture('full'),state(values),{now});assert.doesNotMatch(page,/<form\b|\sname="/);assert.equal((page.match(/autocomplete="off"/g)??[]).length,2);assert.ok(page.includes(PRIVATE_FIELDS));
});
test('the report modules make no request and touch no storage, and nothing on the page loads from elsewhere',()=>{
  for(const file of ['report.js','report-ui.js']){
    const source=read('../public/lib/'+file).replace(/^\s*\/\/.*$/gm,'');
    assert.doesNotMatch(source,/\bfetch\b|XMLHttpRequest|sendBeacon|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|\bcaches\b|document\.cookie|BroadcastChannel|postMessage|\bapi\(|https?:(?!\/\/www\.w3\.org\/2000\/svg)|import\(/,file);
    for(const match of source.matchAll(/from '([^']+)'/g))assert.match(match[1],/^\.\/(?:i18n\/)?[a-z-]+\.js$/,'same-origin modules only');
  }
  for(const kind of ['full','two','sparse','empty']){
    const html=renderReport(reportFixture(kind),state({notes:true,period:kind==='full'?'first':'4w'}),{now});
    assert.doesNotMatch(html,/<(?:script|img|iframe|link|object|embed|source|video|audio|image|use)\b|\sstyle="|\son[a-z]+="|url\(|undefined|NaN|\[object/i,kind);
    assert.deepEqual([...html.matchAll(/(?:href|src)="([^"]+)"/g)].map(m=>m[1]).filter(u=>!u.startsWith('#')),[],kind);
    assert.deepEqual([...new Set([...html.matchAll(/https?:\/\/[^"\s<]+/g)].map(m=>m[0]))].filter(u=>u!=='http://www.w3.org/2000/svg'),[],kind);
  }
  assert.doesNotMatch(read('../public/report.css'),/url\(|@import|https?:/);
});
test('app.js: the report draws for the owner, keeps the name in this window only, and no request ever carries it',async()=>{
  const h=await bootApp(new URL('../public/app.js',import.meta.url),{hash:'#report'});
  for(let i=0;i<6&&h.pending.length;i++)await h.wave();await settle();
  assert.match(h.root.innerHTML,new RegExp(`<h1>${REPORT_NAME}</h1>`));assert.match(h.root.innerHTML,/<a href="#settings" aria-current="page">Settings<\/a>/);assert.match(h.document.title,/^Report .* · Peakfade$/);
  const before=h.issued.length;
  h.run(`reportState.name='Alex Example';reportState.note='Private question';draw();`);
  assert.match(h.root.innerHTML,/Alex Example/);assert.match(h.root.innerHTML,/Private question/);assert.doesNotMatch(h.document.title,/Alex|Private/);
  assert.equal(h.issued.length,before,'drawing the report asks the server for nothing');
  // Leaving and returning keeps it in memory; a reload of the data does too. Neither sends it.
  h.location.hash='#home';h.run('draw()');assert.doesNotMatch(h.root.innerHTML,/Alex Example/);h.location.hash='#report';h.run('draw()');assert.match(h.root.innerHTML,/Alex Example/);
  const loading=h.run('load()');for(let i=0;i<6&&h.pending.length;i++)await h.wave();await settle();await Promise.race([loading,settle(40)]);
  for(const entry of h.issued)assert.doesNotMatch(JSON.stringify([entry.path,entry.body??'']),/Alex|Private question/);
  assert.equal(h.issued.filter(entry=>entry.method&&entry.method!=='GET').length,0);
  // Switching the viewed person, signing out or deleting drops it with the rest of the viewed data.
  h.run('clearViewedData()');assert.equal(h.run('reportState'),null);
  const g=await bootApp(new URL('../public/app.js',import.meta.url),{hash:'#report'});for(let i=0;i<6&&g.pending.length;i++)await g.wave();await settle();
  g.run(`reportState.name='Alex Example';finishDeletion('sign-out')`);assert.equal(g.run('reportState'),null);
  for(const line of read('../public/app.js').split('\n').filter(l=>l.includes('reportState')))assert.doesNotMatch(line,/localStorage|sessionStorage|api\(/);
});
test('owner only: a followed person\'s view has no report page, and their Settings has no entry',()=>{
  assert.equal(readPage('report'),false);assert.equal(readPage('settings'),true);
  const data=reportFixture('full');data.auth_mode='access';data.coaching={links:[],invites:[],following:[],invitations:[]};data.reminders={loading:true};
  data.view_context=meta();assert.doesNotMatch(renderSettings(data,{now}),/Report for your doctor or coach|#report/);
  assert.equal(reportSettings(),`<section class="panel settings-report"><h2>${REPORT_NAME}</h2><p>A summary of your doses, estimated level, weight, side effects and body data to print or save as PDF. <a href="#report">Open the report</a>.</p></section>`);
});
test('app.js: #report in a followed person\'s view shows Overview, never the report',async()=>{
  const h=await bootApp(new URL('../public/app.js',import.meta.url),{hash:'#report',options:{},answer:(path,context)=>respond(path,context,{following:[meta()]})});
  for(let i=0;i<6&&h.pending.length;i++)await h.wave();await settle();
  assert.match(h.root.innerHTML,/report-page/);
  h.run(`reportState.name='Alex Example'`);const select=h.run(`viewer.select(${JSON.stringify(A)},{confirmed:true})`);
  for(let i=0;i<8&&h.pending.length;i++){await h.wave();await settle();}
  await Promise.race([select,settle(40)]);
  h.location.hash='#report';h.run('if(data)draw()');assert.doesNotMatch(h.root.innerHTML,/report-page|Alex Example/);assert.equal(h.run('reportState'),null);
});

// --- Controls ---
function controls(data,options){
  const listeners={},nodes={},node=key=>nodes[key]??={hidden:false,textContent:'',innerHTML:'',disabled:false,value:'',p:{textContent:''},querySelector(){return this.p;}};
  const sheetNode=node('#report-sheet');Object.defineProperty(sheetNode,'outerHTML',{set(html){this.html=html;this.paints=(this.paints??0)+1;}});
  const page={addEventListener:(type,fn)=>{listeners[type]=fn;},querySelector:node},titles=[],prints=[];
  bindReport({querySelector:s=>s==='.report-page'?page:null},{data,state:options,now:()=>now,print:()=>prints.push(sheetNode.html),retitle:t=>titles.push(t)});
  const target=(field,value={})=>({dataset:{reportField:field},closest:()=>null,...value});
  return {node,sheetNode,titles,prints,change:(field,value)=>listeners.change({target:target(field,value)}),input:(field,value)=>listeners.input({target:target(field,{value})}),press:()=>listeners.click({target:{closest:s=>s==='[data-report-print]'?{}:null}})};
}
test('options repaint the sheet in place; typing a name or note only changes that text; printing repaints first',()=>{
  const data=reportFixture('two'),options=newReportState(),c=controls(data,options);
  c.input('name','Alex Example');c.input('note','Question');assert.equal(c.sheetNode.paints,undefined,'typing repaints nothing');
  assert.deepEqual([c.node('[data-report-name]').p.textContent,c.node('[data-report-name]').hidden,c.node('[data-report-note]').p.textContent],['Alex Example',false,'Question']);
  c.input('name','  ');assert.equal(c.node('[data-report-name]').hidden,true);c.input('name','Alex Example');
  c.change('period',{value:'12w'});assert.equal(options.period,'12w');assert.match(c.sheetNode.html,/Last 12 weeks/);assert.match(c.sheetNode.html,/Alex Example/);assert.equal(c.titles.at(-1),'Report 8 Sept to 30 Nov 2026'.replace('Sept',new Intl.DateTimeFormat('en-GB',{month:'short',timeZone:'UTC'}).format(new Date('2026-09-08'))));
  c.change('medicine',{value:'custom-metformin',checked:false});assert.equal(options.excluded.has('custom-metformin'),true);assert.doesNotMatch(c.sheetNode.html,/Metformin/);c.change('medicine',{value:'custom-metformin',checked:true});assert.match(c.sheetNode.html,/Metformin/);
  c.change('notes',{checked:true});assert.match(c.sheetNode.html,/data-report-section="notes"/);
  c.change('period',{value:'custom'});assert.equal(c.node('[data-report-dates]').hidden,false);assert.deepEqual([options.from,options.to],['2026-11-03','2026-11-30']);
  c.change('from',{value:'2026-12-09'});assert.match(c.node('[data-report-error]').textContent,/on or before/);assert.equal(c.node('[data-report-print]').disabled,true);c.press();assert.equal(c.prints.length,0,'nothing prints with an error');
  c.change('from',{value:'2026-11-20'});assert.equal(c.node('[data-report-error]').textContent,'');assert.equal(c.node('[data-report-print]').disabled,false);
  c.press();assert.equal(c.prints.length,1);assert.match(c.prints[0],/20 Nov to 30 Nov 2026/);assert.match(c.prints[0],/Alex Example/);
});
test('without a .report-page, or once another view is shown, the controls do nothing',()=>{
  bindReport({querySelector:()=>null},{data:reportFixture('full'),state:newReportState()});
  const listeners={},page={addEventListener:(t,f)=>{listeners[t]=f;},querySelector(){throw new Error('touched');}},options=newReportState();
  bindReport({querySelector:()=>page},{data:reportFixture('full'),state:options,current:()=>false,print(){throw new Error('printed');}});
  listeners.input({target:{dataset:{reportField:'name'},value:'x'}});listeners.change({target:{dataset:{reportField:'period'},value:'12w'}});listeners.click({target:{closest:()=>({})}});assert.deepEqual([options.name,options.period],['','4w']);
});

// --- Timeline ---
const CASES=[['full','4w'],['full','12w'],['full','first'],['two','4w'],['sparse','4w']];
test('the timeline shares one date axis and reads without colour: shapes, heights, dashes and labels',()=>{
  const data=reportFixture('full'),t=renderTimeline(model(data,{period:'4w'}),data.settings,{width:WIDE});
  for(const lane of ['Dose','Est. level, mg','Weight, kg','Constipation','Nausea','HRV, ms','Resting HR, bpm','Sleep, h'])assert.ok(t.svg.includes(`>${lane}</text>`),lane);
  assert.match(t.svg,/role="img" aria-label="Graph from 3 Nov to 30 Nov 2026: doses, estimated level, weight, side effects, HRV \(RMSSD\), Resting heart rate, Sleep\."/);
  // The dose on 28 Nov and the weigh-in of that day share an x position to within half a day cell.
  const cell=(WIDE-8-112)/28,x=112+25*cell;assert.ok([...t.svg.matchAll(/<circle cx="([\d.]+)"/g)].some(m=>Math.abs(Number(m[1])-(x+cell*9.17/24))<1),'dose time on the axis');assert.ok([...t.svg.matchAll(/<circle cx="([\d.]+)"/g)].some(m=>Math.abs(Number(m[1])-(x+cell/2))<.1),'weigh-in day on the same axis');
  const key=renderKeyFor(t.used,model(data),data.settings);for(const word of ['Taken','Skipped','Moved','Mild','Moderate','Own 7-day normal','Low or high','Very low or very high'])assert.ok(key.includes(word),word);
  // Only neutral colours and one series colour; severity is the height, never the colour alone.
  assert.deepEqual([...new Set([...t.svg.matchAll(/(?:fill|stroke)="([^"]+)"/g)].map(m=>m[1]))].sort(),['none','var(--border)','var(--future)','var(--muted)','var(--paper)','var(--series-0)','var(--text)'].filter(c=>t.svg.includes(`"${c}"`)).sort());
  assert.equal(new Set([2.5,3.5,7,10.5]).size,4);assert.match(t.svg,/height="10.5"|height="7"/);assert.match(renderTimeline(model('full',{period:'12w'}),data.settings,{width:WIDE}).svg,/height="10.5"/);
});
// A phone draws each row group on its own, and print draws the timeline at other heights.
const DRAWINGS=[{width:WIDE},{width:NARROW},...TIMELINE_GROUPS.map(only=>({width:NARROW,only})),{width:WIDE,fill:340},{width:WIDE,fill:560}];
test('no label overlaps another or leaves the graph at the screen, print and phone sizes',()=>{
  for(const [kind,period] of [...CASES,[stressFixture(),'first'],[stressFixture(),'12w']])for(const drawing of DRAWINGS){
    const {width}=drawing,data=typeof kind==='string'?reportFixture(kind):kind,{svg}=renderTimeline(model(data,{period}),data.settings,drawing);if(drawing.only&&!svg)continue;
    const boxes=[...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*?(text-anchor="end")?>([^<]*)<\/text>/g)].map(m=>{const w=[...m[4]].length*6,x=Number(m[1]);return {l:m[3]?x-w:x,r:m[3]?x:x+w,t:Number(m[2])-8.5,b:Number(m[2])+1,text:m[4]};});
    assert.ok(boxes.length>4);
    for(const [i,a] of boxes.entries()){assert.ok(a.l>=-.5&&a.r<=width+.5,`${kind} ${period} ${width}: ${a.text}`);for(const b of boxes.slice(i+1))assert.ok(!(a.l<b.r-.5&&b.l<a.r-.5&&a.t<b.b-.5&&b.t<a.b-.5),`${kind} ${period} ${width}: ${a.text} / ${b.text}`);}
    const [,,w,h]=/viewBox="(\S+) (\S+) (\S+) (\S+)"/.exec(svg).map(Number);assert.equal(/viewBox="0 0 (\d+)/.exec(svg)[1],String(width));
    for(const m of svg.matchAll(/\b(?:cx|x1|x2)="([-\d.]+)"/g))assert.ok(Number(m[1])>=-.5&&Number(m[1])<=width+.5,m[0]);
    for(const m of svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g))assert.ok(Number(m[1])+Number(m[3])<=width+1,m[0]);
  }
});
test('a long period uses one mark per week and says so; very long names are cut, not drawn over the graph',()=>{
  const data=reportFixture('full');data.jabs.push(reportDose('2026-02-07','09:10',.25,1,{id:'early'}));
  const m=model(data,{period:'first'});assert.ok(m.period.days.length>=WEEKLY_FROM_DAYS);const t=renderTimeline(m,data.settings,{width:WIDE});
  assert.ok(t.used.has('weekly')&&t.used.has('week')&&!t.used.has('value')&&!t.used.has('normal'));assert.match(renderKeyFor(t.used,m,data.settings),/Side effects and body data: each mark is one week\./);
  assert.equal(renderTimeline(model('full',{period:'12w'}),data.settings,{width:WIDE}).used.has('weekly'),false);
  const long=reportFixture('full');long.effect_types.push({id:'own',name:'A very long name for a side effect of my own',active:1,builtin:0});for(const e of long.side_effects)e.effect_id='own';
  assert.match(renderTimeline(model(long),long.settings,{width:WIDE}).svg,/>A very long name…<\/text>/);
  // A phone has the whole width for the name; a longer one is cut there too.
  assert.match(renderTimeline(model(long),long.settings,{width:NARROW}).svg,/>A very long name for a side effect of my own<\/text>/);
  long.effect_types.at(-1).name='x'.repeat(80);assert.match(renderTimeline(model(long),long.settings,{width:NARROW}).svg,/>x{51}…<\/text>/);
});
test('each level medicine has its own lane and its own sentence, so no line needs a colour to be told apart',()=>{
  const data=reportFixture('full');data.jabs.push(reportDose('2026-11-20','08:30',2.5,9,{id:'second',substance_id:'tirzepatide',brand_id:'mounjaro'}));
  const m=model(data),t=renderTimeline(m,data.settings,{width:WIDE});assert.equal(m.levels.length,2);assert.equal((t.svg.match(/>level, mg<\/text>/g)??[]).length,2);
  const html=sheet(data),level=html.slice(html.indexOf('data-report-section="level"'),html.indexOf('data-report-section="weight"'));
  assert.equal((level.match(/<h4>/g)??[]).length,2);assert.equal((level.match(/<p>On 30 Nov 2026, 20:15: <strong>/g)??[]).length,2);assert.doesNotMatch(level,/<svg/);
});

// --- Print ---
const css=read('../public/report.css'),{inner:printCss,a4:a4Css,rest:screenCss}=printRules(css);
test('the print stylesheet: any paper size, light whatever the theme, no controls, rows and headings kept together',()=>{
  assert.match(css,/@page report\{margin:/);assert.doesNotMatch(css,/@page[^{]*\{[^}]*[{;]\s*size:/,'A4 and US Letter: the paper is the person\'s choice');
  assert.match(printCss,/:root:has\(\.report-page\) body\{page:report/);
  const light=/:root:has\(\.report-page\)\{([^}]*)\}/.exec(printCss)[1];assert.match(light,/color-scheme:light/);assert.match(light,/--paper:#ffffff/);assert.match(light,/--text:#292928/);
  // The same specificity as the app's dark palettes (two classes) and a later stylesheet, so it wins.
  const index=read('../public/index.html');assert.ok(index.indexOf('href="/report.css"')>index.indexOf('href="/styles.css"'));
  for(const token of [...read('../public/styles.css').matchAll(/^:root\[data-theme="dark"\]\{([^}]*)\}/gm)][0][1].matchAll(/--(paper|text|muted|border|control|hover|accent|on-accent|future|series-0|now|crosshair):/g))assert.match(light,new RegExp(`--${token[1]}:`),token[1]);
  const hidden=/:root:has\(\.report-page\) :is\(([^{]*)\)\{display:none\}/.exec(printCss)[1];for(const part of ['.sidebar','.mode-bar','main>footer','#message','#connection-state','#dialog-root','.report-options','.report-page>.page-heading'])assert.ok(hidden.split(',').includes(part),part);
  assert.match(printCss,/\.report-table tr,[^{]*\{break-inside:avoid\}/);assert.match(printCss,/\.report-sheet svg/);assert.match(printCss,/thead\{display:table-header-group;/);assert.match(printCss,/\.report-section>h3\{break-inside:avoid;break-after:avoid\}/);assert.match(printCss,/\.report-summary:not\(:last-child\)\{break-after:page\}/);
  assert.match(printCss,/\.report-wide\{display:block\}/);assert.match(printCss,/\.report-narrow\{display:none\}/);
});
test('every control on the page is inside a part that print leaves out',()=>{
  const html=shell(renderReport(reportFixture('full'),state({name:'A',note:'B'}),{now}),'report'),sheetHtml=html.slice(html.indexOf('<article class="report-sheet"'),html.indexOf('</article>'));
  assert.doesNotMatch(sheetHtml,/<(?:button|input|select|textarea|a|summary|details)\b|tabindex/);
  const options=html.slice(html.indexOf('<section class="panel report-options"'),html.indexOf('<article class="report-sheet"'));assert.match(options,/data-report-print>Print or save as PDF<\/button>/);
});
test('report.css touches only the report, so other pages and their printing are unchanged',()=>{
  const selectors=[...(screenCss+printCss+a4Css).replace(/\/\*[\s\S]*?\*\//g,'').replace(/@page[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g,'').matchAll(/(?:^|[{}])\s*([^{}@]+)\{/g)].map(m=>m[1].trim());
  assert.ok(selectors.length>60);for(const selector of selectors)assert.match(selector,/\.report-/,selector);
  assert.doesNotMatch(read('../public/styles.css'),/report-|@media print|@page/);
  // Same two line types as the rest of the app, and no inline style needed under the CSP.
  for(const m of css.matchAll(/(?<!-)\bborder(?:-(?:top|right|bottom|left))?:([^;}]+)/g))assert.ok(['0','1px solid var(--border)','2px solid var(--muted)'].includes(m[1]),m[0]);
  assert.doesNotMatch(screenCss,/#[0-9a-f]{3,8}\b/i,'screen colours come from the theme');
});
test('page 1 holds the summary with a filled timeline on A4 and US Letter, by a second, generous height estimate',()=>{
  // Heights in CSS px at the print sizes of report.css (10pt = 13.3px; small text 8.5pt at 1.35 = 15.3px).
  const small=15.3,pt=4/3;
  const lines=(text,px)=>Math.max(1,Math.ceil([...text].length*5.7/px));
  // The height of everything but the timeline's drawing, and the drawing made for that paper.
  function heights(kind,values,paper){
    const width=PAPERS[paper].width*96/25.4,data=reportFixture(kind),options=state(values),m=reportModel(data,options,now),html=renderReportSheet(data,m,options,{now}),page=html.slice(0,html.indexOf('class="report-details"'));
    const box=Number(new RegExp(`class="report-print report-print-${paper}"><svg[^>]*viewBox="0 0 700 (\\d+)"`).exec(html)[1]);
    const tiles=[...page.slice(page.indexOf('report-tiles')).split('</dl>')[0].matchAll(/<div>([\s\S]*?)<\/div>/g)].map(t=>{const fine=[...t[1].matchAll(/<dd class="fine">([\s\S]*?)<\/dd>/g)].map(d=>text(d[1]));return small+21+fine.reduce((s,f)=>s+lines(f,144)*small,0)+13;});
    const row=3*small+8,note=options.note?17+options.note.split('\n').reduce((s,l)=>s+Math.ceil(([...l].length||1)*6.2/664)*16.8,0)+20:0;
    const head=24+29+19+26+18,medicines=(small+8)+m.meds.length*row+16*pt,key=Math.ceil(13*105/width)*18+small+8;
    return {rest:head+note+medicines+Math.max(...tiles)+12*pt+12*pt+22+key+6*pt+2*small,drawing:box*width/700};
  }
  const PAGE={a4:(297-26)*96/25.4,letter:(279.4-26)*96/25.4};
  for(const paper of ['a4','letter'])for(const [kind,values] of [['full',{}],['full',{period:'12w'}],['full',{period:'first'}],['full',{period:'12w',note:REPORT_NOTE_SAMPLE}],['full',{period:'12w',note:'x y '.repeat(100)}],['two',{}]]){
    // Close to the page: at most 4% over by this generous estimate (report.css then draws it a little smaller), and no more than 12% of the page left.
    const {rest,drawing}=heights(kind,values,paper),total=rest+drawing,page=PAGE[paper];
    assert.ok(total<=page*1.04&&total>=page*.88,`${paper} ${kind} ${JSON.stringify(values)}: ${rest.toFixed(0)} + ${drawing.toFixed(0)} of ${page.toFixed(0)}`);
    assert.ok(PAPERS[paper].height*96/25.4<=page,'the summary\'s own height is inside the margins');
  }
});

// --- Shell, previews and wording ---
test('shell: the report\'s files are cached and preloaded under the new version',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);for(const path of ['/report.css','/lib/report.js','/lib/report-ui.js'])assert.ok(SHELL_PATHS.includes(path),path);
  assert.equal(shellType('/report.css','text/css; charset=utf-8'),true);const index=read('../public/index.html');assert.match(index,/<link rel="modulepreload" href="\/lib\/report\.js">/);assert.match(index,/<link rel="modulepreload" href="\/lib\/report-ui\.js">/);
  // No server file knows the report: no endpoint, no migration.
  const walk=dir=>readdirSync(new URL(dir,import.meta.url),{withFileTypes:true}).flatMap(f=>f.isDirectory()?walk(dir+f.name+'/'):[dir+f.name]);
  for(const file of walk('../server/'))assert.doesNotMatch(read(file),/lib\/report|report-ui|#report|\/report\b/,file);assert.equal(readdirSync(new URL('../migrations/',import.meta.url)).length,42,'0039 is i18n-4-3, 0040 composition-2, 0041 dose-pens-1, 0042 early-dose-1');
});
test('previews: eighteen report pages, static, with every section on the full print page and none of the absent ones on the sparse page',()=>{
  const dir=new URL('../../previews/report/',import.meta.url);assert.deepEqual(readdirSync(dir).filter(n=>n.endsWith('.html')).sort(),REPORT_PAGES.map(([name])=>name+'.html').sort());
  const pages=Object.fromEntries(REPORT_PAGES.map(([name])=>[name,readFileSync(new URL(name+'.html',dir),'utf8')]));
  for(const [name,html] of Object.entries(pages)){assert.doesNotMatch(html,/<script\b|<form\b|\shref="|\ssrc="|undefined|NaN|\[object/,name);assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.match(html,/Not medical advice\./,name);}
  const body=name=>pages[name].slice(pages[name].indexOf('<body>'));assert.deepEqual(sections(body('04-report-print-a4')),ALL_SECTIONS);assert.deepEqual(sections(body('06-report-print-a4-sparse')),['doses','amounts','level']);
  for(const name of ['04-report-print-a4','08-report-live-print-full']){assert.ok(pages[name].includes(REPORT_NAME_SAMPLE));assert.ok(pages[name].includes(REPORT_NOTE_SAMPLE.split('\n')[0]));}
  assert.match(pages['04-report-print-a4'],/--preview-width:210mm/);assert.match(pages['05-report-print-letter-two-medicines'],/--preview-width:215\.9mm/);assert.match(pages['05-report-print-letter-two-medicines'],/data-theme="dark"/);
  for(const name of ['04-report-print-a4','05-report-print-letter-two-medicines','06-report-print-a4-sparse']){assert.match(pages[name],/:root:has\(\.report-page\)\{color-scheme:light/);assert.doesNotMatch(pages[name],/@media print\{/);}
  // A year of daily tablets fits nine grouped lines.
  const year=body('11-report-print-a4-year-of-tablets'),doses=year.slice(year.indexOf('data-report-section="doses"'),year.indexOf('data-report-section="amounts"'));
  assert.equal((doses.match(/<tr><td/g)??[]).length,9);assert.match(text(doses),/11 Jun to 30 Nov 2026 usually between 06:55 and 07:10, 23 Aug 2026 at 21:40 Rybelsus 3\/7\/14 mg 14 mg 173 Daily/);
  // Print emulation: the paper keeps its width and scrolls in its own box on a narrower screen; the app itself has no such box.
  for(const name of ['04-report-print-a4','05-report-print-letter-two-medicines','06-report-print-a4-sparse']){assert.match(pages[name],/<body><div class="report-paper"><div class="preview-frame" style="--preview-width:[\d.]+mm">/,name);assert.match(pages[name],/\.report-paper\{overflow-x:auto\}\s*\.report-paper>\.preview-frame\{max-width:none\}/,name);}
  assert.doesNotMatch(css+read('../public/styles.css')+read('../public/lib/report-ui.js'),/report-paper/);
  // Live pages: the live stylesheets, with only the sizes that follow the viewport height taken out of styles.css.
  const live=read('../public/styles.css');assert.match(live,/min-height:100dvh/);
  const LIVE=REPORT_PAGES.filter(([,{live}])=>live).map(([name])=>name);assert.equal(LIVE.length,8);
  for(const name of LIVE){assert.ok(pages[name].includes(`${withoutViewportHeight(live)}${css}`),name);assert.doesNotMatch(pages[name],/\d(?:d|s|l)?vh\b/,name);}
  const changed=live.split('\n').filter((l,i)=>l!==withoutViewportHeight(live).split('\n')[i]);assert.ok(changed.length>0&&changed.every(l=>/\d(?:d|s|l)?vh\b/.test(l)));assert.equal(withoutViewportHeight(css),css,'report.css has none');
  assert.match(pages['01-report-phone-390'],/@container preview \(max-width:640px\)/);assert.match(pages['10-settings-report-entry-390'],/<div class="settings-tab" id="settings-tab-report" data-settings-tab="report"><section class="panel settings-report"><h2>Report for your doctor or coach<\/h2>/);
});
test('wording: British English, no em dash, no exclamation mark, no advice, and the app\'s own words',()=>{
  for(const file of ['report.js','report-ui.js']){const source=read('../public/lib/'+file);assert.doesNotMatch(source,/\u2014|dose[ -]?steps?\b/i,file);for(const m of source.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g))assert.doesNotMatch(m[1]??m[2],/[a-z]!(?:\s|$)|\bcolor(?!-|:)\b|\bmedication is|\bshould\b/i,m[0]);}
  for(const kind of ['full','two','sparse','empty']){const words=text(renderReport(reportFixture(kind),state({notes:true}),{now}));assert.doesNotMatch(words,/\u2014|!|\b(?:should|must|recommend|increase|decrease|stop taking)\b/i,kind);}
  assert.doesNotMatch(css,/\u2014/);
});

// dose-reports-1 (Glemway/CagriSema step 7, PLAN CP8), with the switch on (test/combination-fixture.mjs historyAccount):
// one report group per product, each injection counted once, a level line per substance, the dose as on the pen, no sum.
const comboReport=async(t,doses,after,values={period:'first'})=>{
  const {data}=await historyAccount(t,{doses,nausea:nauseaAfter(doses,after)}),options=state(values),m=reportModel(data,options,PLAN_NOW);
  return {data,m,html:renderReportSheet(data,m,options,{now:PLAN_NOW})};
};
test('dose-reports-1: a Glemway history is one product group, each injection counted once, with a level line per substance and no sum',async t=>{
  const {data,m,html}=await comboReport(t,GLEMWAY_ONLY,{glemway:1}),words=text(html);
  assert.deepEqual(m.choices.map(c=>[c.key,c.label]),[['semaglutide+cagrilintide','Glemway']]);
  assert.deepEqual([m.counts.taken,m.rows.length,m.meds.length,m.meds[0].all.length],[6,6,1,6],'six injections, six entries');
  assert.deepEqual(m.groups.map(g=>[g.label,g.dose,g.parts,g.rows.length]),[['Glemway',1.7,2,4],['Glemway',2.4,2,2]]);
  assert.deepEqual(m.steps.map(s=>[s.dose,s.parts,s.doses.length]),[[1.7,2,4],[2.4,2,2]]);
  // A level line per substance, named as the graph names it, each its own engine level.
  assert.deepEqual(m.levels.map(l=>[l.key,l.label,l.jabs.length]),[['semaglutide','Semaglutide (CagriSema)',6],['cagrilintide','Cagrilintide (CagriSema)',6]]);
  for(const l of m.levels)assert.equal(l.level,summary(l.jabs,l.key,PLAN_NOW,l.substance).level,l.key);
  // The sheet: the dose as on the pen, the substances under the product, both lines named, no summed amount or count.
  assert.match(words,/Glemway 2\.4 mg\/2\.4 mg Semaglutide and Cagrilintide/);
  assert.match(words,/Doses in this period 6 taken/);
  assert.match(words,/27 Oct to 17 Nov 2026 at 09:00 Glemway 1\.7 mg\/1\.7 mg 4 Weekly/);
  assert.match(words,/1\.7 mg\/1\.7 mg 27 Oct to 17 Nov 2026 4 4 2\.4 mg\/2\.4 mg 24 Nov to 1 Dec 2026 2 2/);
  assert.match(words,/Estimated level Semaglutide \(CagriSema\) On 2 Dec 2026, 13:00: [\d.]+ mg[^]*Cagrilintide \(CagriSema\) On 2 Dec 2026, 13:00: [\d.]+ mg/);
  const sum=levelText(m.levels[0].level+m.levels[1].level,m.levels[0].substance);
  assert.ok(!words.includes(`${sum} mg`),'no summed level');assert.doesNotMatch(words,/3\.4 mg|4\.8 mg|12 taken/);
  // The timeline names each level lane, as it does with several medicines.
  const svg=renderTimeline(m,data.settings,{width:WIDE}).svg;
  for(const name of ['Semaglutide (CagriSema)','Cagrilintide (CagriSema)'])assert.ok(svg.includes(name),name);
});
test('dose-reports-1: CagriSema and Glemway doses are one product: one group and one dose line, named by the product',async t=>{
  const {m,html}=await comboReport(t,BOTH_ENTRIES,{cagrisema:1,glemway:1});
  assert.deepEqual(m.choices.map(c=>[c.key,c.label]),[['semaglutide+cagrilintide','CagriSema']]);
  assert.deepEqual(m.groups.map(g=>[g.label,g.dose,g.rows.length,[...new Set(g.rows.map(r=>r.medication_id))]]),[['CagriSema',1.7,4,['cagrisema','glemway']]]);
  assert.equal(m.counts.taken,4);assert.equal(m.levels.length,2);
  assert.match(text(html),/10 Nov to 1 Dec 2026 at 09:00 CagriSema 1\.7 mg\/1\.7 mg 4 Weekly/);
  // Nearby: two brands of one substance stay two lines of one medicine, as before (composition.js sameProduct).
  const two=model('full'),brands=new Set(two.groups.map(g=>g.medication_id));
  for(const group of two.groups)assert.equal(new Set(group.rows.map(r=>r.medication_id)).size,1,[...brands].join());
});
