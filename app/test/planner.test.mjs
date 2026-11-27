import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlan, expandPlan, occurrence, projectedJabs, occurrenceStatus, wallInstant } from '../public/lib/planner.js';
import { localParts } from '../public/lib/time.js';
import { levelAt, DAY } from '../public/lib/engine.js';
import { SUBSTANCES } from '../public/lib/catalog.js';
export const input={medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'17:00',timezone:'Europe/Copenhagen',start_date:'2026-03-15',dose:.8,weekdays:[],dates:[],steps:[]};
const plan=changes=>({...validatePlan({...input,...changes}),id:'p',substance_id:'semaglutide'});
const expand=(p,from='2026-03-01',to='2026-04-30',overrides=[])=>expandPlan(p,Date.parse(from),Date.parse(to),overrides);
test('calendar intervals, count, inclusive end and date steps with non-seven-day intervals',()=>{
  const p=plan({interval_days:3,max_count:5,end_date:'2026-03-25',steps:[{from_date:'2026-03-20',dose:.6}]});
  const rows=expand(p);
  assert.deepEqual(rows.map(o=>o.original_date),['2026-03-15','2026-03-18','2026-03-21','2026-03-24']);
  assert.deepEqual(rows.map(o=>o.dose),[.8,.8,.6,.6]);
  assert.equal(expand(plan({max_count:1})).length,1);
  assert.equal(expand(plan({interval_days:1,max_count:90})).length,46);
  assert.equal(expand(plan({interval_days:90}), '2026-03-01','2027-01-01').length,4);
});
test('weekday ordinals and chosen dates honor count and steps without materializing earlier dates',()=>{
  const weekdays=plan({rule:'weekdays',weekdays:[1,4],max_count:5});
  assert.deepEqual(expand(weekdays).map(o=>o.original_date),['2026-03-16','2026-03-19','2026-03-23','2026-03-26','2026-03-30']);
  assert.deepEqual(expand(weekdays,'2026-03-25').map(o=>o.original_date),['2026-03-26','2026-03-30']);
  const single=plan({rule:'single',dates:['2026-03-17','2026-04-01'],steps:[{from_date:'2026-04-01',dose:.4}]});
  assert.deepEqual(expand(single).map(o=>o.dose),[.8,.4]);
});
test('Copenhagen spring and autumn transitions keep 17:00 and change UTC spacing',()=>{
  for(const [start,transition,hours] of [['2026-03-22','2026-03-29',167],['2026-10-18','2026-10-25',169]]){
    const rows=expand(plan({start_date:start,max_count:2}),start,start.slice(0,4)+'-12-31');
    assert.equal(rows[1].original_date,transition);assert.equal((rows[1].at-rows[0].at)/3600000,hours);
    for(const o of rows)assert.equal(localParts(o.at,input.timezone).hour,'17');
  }
});
test('gaps stay visible and folds are explicit; neither silently shifts wall time',()=>{
  const gap=occurrence(plan({start_date:'2026-03-29',local_time:'02:30'}),'2026-03-29');
  assert.equal(gap.at,null);assert.match(occurrenceStatus(gap,Date.parse('2026-03-29')),/unavailable/);
  const a=wallInstant('2026-10-25','02:30',input.timezone,'earlier'),b=wallInstant('2026-10-25','02:30',input.timezone,'later');
  assert.equal(b-a,3600000);
  const moved=occurrence(plan({start_date:'2026-03-29',local_time:'02:30'}),'2026-03-29',[{plan_id:'p',original_date:'2026-03-29',scheduled_at:'2026-03-29T01:30:00Z',status:'planned'}]);
  assert.equal(moved.clock_gap,false);assert.equal(localParts(moved.at,input.timezone).hour,'03');
});
test('moves into and out of a visible range, skip and reset preserve occurrence identity',()=>{
  const p=plan({}), override={plan_id:'p',original_date:'2026-03-15',scheduled_at:'2026-05-05T15:00:00Z',status:'planned'};
  assert.equal(expand(p,'2026-03-15','2026-03-16',[override]).length,0);
  const moved=expand(p,'2026-05-05','2026-05-06',[override]);
  assert.equal(moved.length,1);assert.equal(moved[0].id,'p:2026-03-15');
  assert.equal(occurrence(p,'2026-03-15',[{...override,status:'skipped'}]).status,'skipped');
  assert.equal(occurrence(p,'2026-03-15',[]).moved,false);
});
test('revision boundary retains past, including moved-in history and linked occurrences',()=>{
  const p=plan({});p.valid_until_at='2026-03-20T00:00:00Z';
  assert.deepEqual(expand(p).map(o=>o.original_date),['2026-03-15']);
  const overrides=[{plan_id:'p',original_date:'2026-03-22',scheduled_at:'2026-03-19T16:00:00Z',status:'planned'}];
  assert.equal(expand(p,'2026-03-18','2026-03-20',overrides).length,1);
  assert.equal(occurrence(p,'2026-03-22',[{plan_id:'p',original_date:'2026-03-22',status:'done',logged_jab_id:'j'}]).status,'done');
});
test('planned doses exclude past Not logged, skipped, linked and gap occurrences and never affect earlier levels',()=>{
  const now=Date.parse('2026-03-16T12:00:00Z'),p=plan({}),data={plans:[p],occurrence_overrides:[{plan_id:'p',original_date:'2026-03-22',status:'skipped'},{plan_id:'p',original_date:'2026-03-29',status:'done',logged_jab_id:'j'}]};
  const projected=projectedJabs(data,now,now+30*DAY);assert.ok(projected.length>0);assert.equal(projected[0].original_date,'2026-04-05');
  const s=SUBSTANCES[0],first=projected[0];assert.equal(levelAt(projected,s.id,first.at-1,s),0);assert.ok(levelAt(projected,s.id,first.at+DAY,s)>0);
  assert.equal(occurrenceStatus(occurrence(p,'2026-03-15'),now),'Not logged');
});
test('validation exercises invalid arguments and nearby valid boundaries',()=>{
  for(const change of [{interval_days:0},{interval_days:91},{interval_days:1.5},{dose:0},{dose:'1'},{dose:Infinity},{start_date:'2026-02-30'},{local_time:'24:00'},{timezone:'No/Zone'},{max_count:0},{rule:'single',dates:[]},{rule:'weekdays',weekdays:[2,2]},{steps:[{from_date:'2026-03-20',dose:0}]},{extra:1}])assert.throws(()=>validatePlan({...input,...change}));
  for(const interval_days of [1,90])assert.equal(validatePlan({...input,interval_days,dose:.00001}).interval_days,interval_days);
  assert.throws(()=>expandPlan(plan({}),0,NaN));assert.throws(()=>expandPlan(plan({}),0,3661*DAY));
});
