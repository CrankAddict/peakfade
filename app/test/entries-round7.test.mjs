import test from 'node:test';
import { renderWellness } from '../public/lib/wellness.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderHome,renderJabs} from '../public/lib/render.js';
import {renderPlan,renderMonthEntries} from '../public/lib/planner-ui.js';
import {renderDayView} from '../public/lib/day-view.js';
import {renderRecap} from '../public/lib/recap-ui.js';
import {renderEffects,calendarLogDays,renderLogRow} from '../public/lib/logs-ui.js';
import {allLogEntries,monthLogEntries,newestLogFirst} from '../public/lib/logs.js';
import {renderCheckIns} from '../public/lib/check-ins-ui.js';
import {occurrences,localDate,UPCOMING_DAYS} from '../public/lib/planner.js';
import {DAY} from '../public/lib/engine.js';
import {CHECK_IN_ROWS} from '../public/lib/check-ins.js';
import {round7Fixture,ROUND7_NOW as now,ROUND7_VARIANTS} from '../scripts/entries-round7-fixtures.mjs';
import {appetiteFixture,FIXTURE_NOW} from '../scripts/fixtures.mjs';
const opts={now},read=p=>readFileSync(new URL(previewName(p),import.meta.url),'utf8');
const logRows=html=>[...html.matchAll(/<button type="button" class="log-entry"[^]*?<\/button>/g)].map(m=>m[0]);
const monthSection=html=>html.match(/<section class="month-entries">[^]*?<\/section>/)?.[0];
test('H: phone and laptop Overview remove the entire graph slot while retaining check-in choices and Level controls',()=>{
  const data=round7Fixture(),before=structuredClone(data);
  for(const width of [324,350,1136]){
    const html=renderHome(data,{now,chartWidth:width});
    assert.doesNotMatch(html,/checkin-graph|checkin-plot|Daily values|Filled dot|<h3>Check-ins<\/h3>/);
    assert.match(html,/How do you feel right now\?/);assert.match(html,/class="home-summary"/);
    for(const row of CHECK_IN_ROWS)assert.equal((html.match(new RegExp(`data-checkin="${row.key}"`,'g'))||[]).length,3);
    for(const token of ['Level graph','id="chart"','id="readout"','id="pan"','data-range="All"','data-action="pan-left"','data-action="zoom-in"'])assert.ok(html.includes(token));
    assert.match(html,/keeps substances separate\.<\/p><p class="fine">Estimate, not a measured blood level\.<\/p><\/section>$/,'no empty graph wrapper remains');
  }
  assert.deepEqual(data,before);
  const source=read('../public/lib/check-ins-ui.js')+read('../public/lib/render.js')+read('../public/app.js')+read('../public/styles.css');
  assert.doesNotMatch(source,/renderCheckInGraph|checkInGraphGroups|compactCheckIns|checkin-graph|checkin-plot/);
});
test('H: history, day details, calendar check-ins and calendar recap remain available',()=>{
  const data=round7Fixture();
  for(const html of [renderWellness(data,opts),renderCheckIns(data,{now,history:true}),renderDayView(data,'2026-11-14',opts)]){
    assert.match(html,/Readiness: High/);assert.match(html,/Time not set/);assert.match(html,/round7-checkin-/);
  }
  assert.ok(calendarLogDays(data,opts).get('2026-11-14').checkin>=2);
  assert.match(renderPlan(data,{now,month:'2026-11'}),/2 check-ins/);
  const effects=renderRecap(appetiteFixture(),{now:FIXTURE_NOW});
  assert.match(effects,/<h1>Recap<\/h1>/);assert.match(effects,/Counts can overlap/);assert.match(effects,/Readiness/);
});
test('I: current-month history includes every logged kind and past skipped/moved/not-logged occurrences only',()=>{
  const data=round7Fixture(),before=structuredClone(data),rows=monthLogEntries(data,'2026-11',opts);
  assert.deepEqual(new Set(rows.map(r=>r.kind)),new Set(['jab','weight','effect','checkin','vial','occurrence']));
  for(const id of ['round7-plan:2026-11-07','round7-plan:2026-11-12','round7-plan:2026-11-13','round7-jab-today','round7-date-only','round7-checkin-now','round7-checkin-untimed','round7-pen'])assert.ok(rows.some(r=>r.id===id),id);
  for(const date of ['2026-11-14','2026-11-15','2026-11-16','2026-11-21'])assert.ok(!rows.some(r=>r.id==='round7-plan:'+date),date);
  assert.deepEqual(rows,[...rows].sort(newestLogFirst));
  const html=rows.map(row=>renderLogRow(data,row,opts)).join('');
  assert.match(html,/Skipped/);assert.match(html,/Moved from/);assert.match(html,/Not logged/);assert.doesNotMatch(html,/>Planned</);
  assert.deepEqual(data,before);
  const calendar=renderPlan(data,{now,month:'2026-11'}).split('<section class="month-entries">')[0];
  assert.match(calendar,/data-calendar-day="2026-11-15"/);assert.match(calendar,/aria-label="Skipped"/);
});
test('I: inclusive instant boundary excludes every timed kind one millisecond later, including planned doses later today',()=>{
  const data=round7Fixture();data.occurrence_overrides.push({plan_id:'round7-plan',original_date:'2026-11-14',status:'planned',scheduled_at:new Date(now).toISOString()});
  for(const [key,kind]of [['jabs','jab'],['weights','weight'],['side_effects','effect'],['check_ins','checkin']]){
    const source=data[key].find(item=>!item.date_only&&!item.time_not_set);
    data[key].push(...[-1,0,1].map(delta=>({...source,id:`boundary-${kind}-${delta}`,occurred_at:new Date(now+delta).toISOString(),local_date:'2026-11-14'})));
  }
  const rows=monthLogEntries(data,'2026-11',opts);
  for(const kind of ['jab','weight','effect','checkin']){
    for(const delta of [-1,0])assert.ok(rows.some(r=>r.id===`boundary-${kind}-${delta}`));
    assert.ok(!rows.some(r=>r.id===`boundary-${kind}-1`));
  }
  assert.ok(rows.some(r=>r.id==='round7-plan:2026-11-14'));
  data.occurrence_overrides.at(-1).scheduled_at=new Date(now+1).toISOString();
  assert.ok(!monthLogEntries(data,'2026-11',opts).some(r=>r.id==='round7-plan:2026-11-14'));
  assert.ok(allLogEntries(data,opts).some(r=>r.id==='boundary-jab-1'),'All entries is not given a new cutoff');
});
test('I: moved occurrences follow their effective instant across the past/future boundary',()=>{
  const data=round7Fixture();
  data.occurrence_overrides.push(
    {plan_id:'round7-plan',original_date:'2026-11-07',status:'planned',scheduled_at:'2026-11-21T16:00:00.000Z'},
    {plan_id:'round7-plan',original_date:'2026-11-21',status:'planned',scheduled_at:'2026-11-14T09:30:00.000Z'}
  );
  const rows=monthLogEntries(data,'2026-11',opts);
  assert.ok(!rows.some(r=>r.id==='round7-plan:2026-11-07'),'past origin moved into future is excluded');
  assert.ok(rows.some(r=>r.id==='round7-plan:2026-11-21'&&r.day==='2026-11-14'),'future origin moved into past is included');
  const upcoming=occurrences(data,now,now+UPCOMING_DAYS*DAY);
  assert.ok(upcoming.some(o=>o.id==='round7-plan:2026-11-07'));assert.ok(!upcoming.some(o=>o.id==='round7-plan:2026-11-21'));
});
test('I: date-only check-ins, weights and started-using entries use today in Settings, without inventing a time',()=>{
  const data=round7Fixture();data.settings.timezone='Pacific/Kiritimati';
  const today=localDate(now,data.settings.timezone);assert.equal(today,'2026-11-15');
  data.weights=[];data.check_ins=[];data.vials=[];
  for(const day of ['2026-11-14',today,'2026-11-16']){
    data.weights.push({id:'weight-'+day,date_only:1,entry_date:day,occurred_at:day+'T23:59:00Z',kg:72});
    data.check_ins.push({id:'checkin-'+day,time_not_set:1,local_date:day,occurred_at:null,feeling:'Good'});
    data.vials.push({id:'supply-'+day,type:'Other',name:'Needles',pieces:10,active:1,first_used_override:day});
  }
  const rows=monthLogEntries(data,'2026-11',opts);
  for(const kind of ['weight','checkin','supply'])for(const day of ['2026-11-14',today,'2026-11-16'])assert.equal(rows.some(r=>r.id===kind+'-'+day),day<=today);
  assert.ok(rows.filter(r=>['weight','checkin','vial'].includes(r.kind)).every(r=>r.at==null));
});
test('I: past month is complete, newest first, newest three with month link; future month has one short guidance line',()=>{
  const data=round7Fixture(),rows=monthLogEntries(data,'2026-10',opts),short=renderMonthEntries(data,'2026-10',opts),full=renderMonthEntries(data,'2026-10',{now,showAll:true});
  assert.equal(rows.length,6);assert.deepEqual(rows,[...rows].sort(newestLogFirst));
  const logged=rows.filter(r=>r.kind!=='occurrence');assert.equal(logged.length,3);
  assert.deepEqual(logRows(short),logged.slice(0,3).map(r=>renderLogRow(data,r,opts)));assert.deepEqual(logRows(full),logged.slice(0,3).map(r=>renderLogRow(data,r,opts)));
  assert.match(short,/>Logged in October<\/h2>/);assert.doesNotMatch(short,/data-see-logs/);assert.equal(full,short);
  data.weights.push({...data.weights.at(-1),id:'fourth-october-log'});
  assert.match(renderMonthEntries(data,'2026-10',opts),/data-see-logs="2026-10-31">All October entries<\/a>/);
  const empty=renderMonthEntries(data,'2026-12',opts);
  assert.deepEqual(monthLogEntries(data,'2026-12',opts),[]);assert.match(empty,/Logged in December/);
  assert.match(empty,/<p>Nothing yet in December\. See Upcoming and the calendar for planned doses\.<\/p>/);
  assert.equal((empty.match(/<p>/g)||[]).length,1);assert.doesNotMatch(empty,/data-month-all|data-log-kind/);
});
test('J: Upcoming retains date ordering, five-row initial limit and complete window and all actions without week headings',()=>{
  const data=round7Fixture();data.plans[0]={...data.plans[0],rule:'interval',interval_days:1,start_date:'2026-11-01',dates:[]};
  const html=renderPlan(data,{now,month:'2026-11'}),upcoming=html.split('<h2>Upcoming</h2>')[1].split('</section>')[0];
  const expected=occurrences(data,now,now+UPCOMING_DAYS*DAY).filter(o=>o.status==='planned'||o.status==='skipped');
  const rows=[...upcoming.matchAll(/<article class="occurrence-row" data-compact-entry>[^]*?<\/article>/g)].map(m=>m[0]);
  assert.equal((upcoming.split('<div class="list-remainder"')[0].match(/<article/g)||[]).length,5);assert.equal(rows.length,expected.length);assert.deepEqual(rows.map(row=>row.match(/data-occurrence="([^"]+)"/)[1]),expected.map(o=>o.id));
  assert.doesNotMatch(upcoming,/Week of|week-heading|<h3/);
  for(const row of rows){assert.match(row,/class="entry-date"/);assert.match(row,/data-occ-action="move"/);}
  assert.ok(rows.some(r=>r.includes('>Restore</button>')));assert.ok(rows.some(r=>r.includes('>Reset</button>')));
  assert.doesNotMatch(read('../public/styles.css'),/week-heading/);
});
test('H-J: all requested round-7 pages show the real renderers at both device sizes and themes',()=>{
  assert.equal(ROUND7_VARIANTS.length,8);
  for(const {name,width,theme,kind,month}of ROUND7_VARIANTS){
    const html=read(`../../preview/${name}.html`),body=html.slice(html.indexOf('<body>'));
    assert.ok(html.includes(`--preview-width:${width}px`));assert.ok(html.includes(`data-theme="${theme}"`));
    assert.doesNotMatch(html,/<script\b|<link\b|<form\b|@import|checkin-graph|checkin-plot/);
    if(kind==='overview'){assert.match(body,/How do you feel right now/);assert.match(body,/Level graph/);}
    else{
      assert.doesNotMatch(body,/Week of|week-heading/);
      const section=monthSection(body);assert.equal(section,renderMonthEntries(round7Fixture(),month,opts));
      assert.ok(body.indexOf('class="month-grid"')<body.indexOf('class="month-entries"'));assert.ok(body.indexOf('<h2>Plans</h2>')<body.indexOf('class="month-grid"'));
    }
  }
});
import { previewName } from '../scripts/recap-fixtures.mjs';
