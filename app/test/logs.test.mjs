import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY } from '../public/lib/engine.js';
import { phaseAt } from '../public/lib/phases.js';
import { parseLocal } from '../public/lib/time.js';
import { kgToUnit, unitToKg, weightFacts, daySince, attributeEffect, cycleGrid, yourLogs, completedCycles, vialFacts, preferredVial } from '../public/lib/logs.js';
import { logsFixture, plannerFixture, withLogs, FIXTURE_NOW } from '../scripts/fixtures.mjs';
const zone='Europe/Copenhagen',settings={timezone:zone,time_format:'24'};
test('kg and lb round trips retain precision across the accepted weight range',()=>{
  for(const kg of [20,20.01,72.345,100,399.99,400])for(const unit of ['kg','lb'])assert.ok(Math.abs(unitToKg(kgToUnit(kg,unit),unit)-kg)<1e-12);
  assert.equal(unitToKg(1,'lb'),.45359237);
});
test('weight facts use chronological entries and a disclosed last-on-or-before anchor',()=>{
  const d=withLogs(plannerFixture()),f=weightFacts(d.weights,FIXTURE_NOW,zone);
  assert.ok(Math.abs(f.sinceFirst+1.5)<1e-10);assert.ok(Math.abs(f.fourWeeks+1.2)<1e-10);
  assert.equal(f.cutoff,'2030-02-14');assert.equal(weightFacts([],FIXTURE_NOW,zone).sinceFirst,null);
  assert.equal(weightFacts([d.weights[0]],FIXTURE_NOW,zone).sinceFirst,null);
  assert.equal(weightFacts(d.weights.slice(0,2),FIXTURE_NOW,zone).fourWeeks,null);
  const sparse=d.weights.filter(w=>w!==f.anchor);assert.equal(weightFacts(sparse,FIXTURE_NOW,zone).anchor.id,f.first.id);
  const onlyOld=d.weights.slice(-2);assert.equal(weightFacts(onlyOld,FIXTURE_NOW,zone).fourWeeks,null);
  const noTime={...d.weights[0],date_only:1,entry_date:'2030-01-01'};
  assert.equal(weightFacts([noTime,d.weights[1]],FIXTURE_NOW,zone).first.id,noTime.id);
});
test('attribution selects the latest preceding jab of each substance and never a future jab',()=>{
  const jabs=[{id:'s1',substance_id:'semaglutide',occurred_at:'2030-03-01T11:00:00Z'},{id:'s2',substance_id:'semaglutide',occurred_at:'2030-03-08T11:00:00Z'},
    {id:'t1',substance_id:'tirzepatide',occurred_at:'2030-03-06T11:00:00Z'},{id:'t2',substance_id:'tirzepatide',occurred_at:'2030-03-10T11:00:00Z'}];
  const a=attributeEffect({occurred_at:'2030-03-08T11:00:00Z'},jabs,zone);
  assert.deepEqual(a,[{substance:'semaglutide',jab_id:'s2',day:0},{substance:'tirzepatide',jab_id:'t1',day:2}]);
  assert.deepEqual(attributeEffect({occurred_at:'2030-02-28T11:00:00Z'},jabs,zone),[]);
  assert.equal(attributeEffect({occurred_at:'2030-03-08T10:59:59Z'},jabs,zone)[0].jab_id,'s1');
});
test('day-since-jab agrees with the phase card across midnight, spring and autumn DST',()=>{
  const s=plannerFixture().substances[0];
  for(const [date,time,nextDate,nextTime,fold] of [['2026-03-28','23:59','2026-03-29','00:00','earlier'],['2026-03-29','00:30','2026-03-30','00:01','earlier'],['2026-10-25','00:30','2026-10-26','00:01','later'],['2026-10-25','02:30','2026-10-25','02:30','later']]){
    const raw=parseLocal(date,time,settings,'earlier'),at=Date.parse(parseLocal(nextDate,nextTime,settings,fold)),j={id:'j',occurred_at:raw,substance_id:s.id,dose:.8};
    const d=daySince(j,at,zone),phase=phaseAt([{...j,at:Date.parse(raw),substance:s.id}],[],s,at,settings);
    assert.equal(d,date===nextDate?0:1);assert.equal(d,phase.day);
  }
});
test('Overview exact-day history counts cycles once, keeps severity and excludes the incomplete cycle',()=>{
  const data=logsFixture(),g=cycleGrid(data,'semaglutide',{now:FIXTURE_NOW}),nausea=g.rows.find(r=>r.id==='effect-1');
  assert.equal(g.count,4);assert.equal(nausea.exact.get(3).cycles.size,4);assert.equal(nausea.exact.get(3).severity,3);
  data.side_effects.push({...data.side_effects.find(s=>s.effect_id==='effect-1'&&Date.parse(s.occurred_at)<FIXTURE_NOW),id:'repeat',severity:1});
  assert.equal(cycleGrid(data,'semaglutide',{now:FIXTURE_NOW}).rows.find(r=>r.id==='effect-1').exact.get(3).cycles.size,4);
  assert.equal(cycleGrid(data,'semaglutide',{now:FIXTURE_NOW,count:2}).count,2);
  assert.throws(()=>cycleGrid(data,'semaglutide',{count:33}));
  const duplicate={...data.jabs[0],id:'same-instant'};assert.equal(completedCycles([...data.jabs,duplicate],'semaglutide',FIXTURE_NOW).length,4);
});
test('Your logs retains long-interval exact days without a display bucket',()=>{
  const data=logsFixture(),old=data.jabs.at(-1);data.jabs=data.jabs.slice(0,1).concat({...old,occurred_at:new Date(FIXTURE_NOW-150*DAY).toISOString()});
  data.jabs.push({...old,id:'earlier-long-interval',occurred_at:new Date(FIXTURE_NOW-230*DAY).toISOString()});
  data.side_effects=[{id:'long',effect_id:'effect-1',type:'Nausea',severity:2,occurred_at:new Date(FIXTURE_NOW-10*DAY).toISOString()}];
  const g=cycleGrid(data,'semaglutide',{now:FIXTURE_NOW}),r=g.rows.find(r=>r.id==='effect-1');assert.equal(r.exact.get(140).cycles.size,1);assert.equal(g.terminal,undefined);assert.equal(r.cells,undefined);
});
test('Your logs requires three completed cycles and at least half, with precise factual wording',()=>{
  const data=logsFixture(),completed=data.side_effects.filter(s=>s.effect_id==='effect-1'&&Date.parse(s.occurred_at)<FIXTURE_NOW);
  data.side_effects=completed.slice(0,1);assert.deepEqual(yourLogs(data,'semaglutide',3,FIXTURE_NOW),[]);
  data.side_effects=completed.slice(0,2);assert.equal(yourLogs(data,'semaglutide',3,FIXTURE_NOW)[0].text,'Your logs: nausea on day 3 after 2 of your last 4 doses.');
  assert.deepEqual(yourLogs(data,'semaglutide',2,FIXTURE_NOW),[]);
  assert.deepEqual(yourLogs(data,'semaglutide',3,FIXTURE_NOW,2),[]);
  assert.equal(yourLogs(data,'semaglutide',3,FIXTURE_NOW,3)[0].total,3);
  const line=yourLogs(data,'semaglutide',3,FIXTURE_NOW)[0].text;assert.doesNotMatch(line,/\b(?:mg|ml|dose|should|take|skip|stop|start|urgent|recommend)\b/i);
  data.effect_types[0].name='Take 2 mg';assert.deepEqual(yourLogs(data,'semaglutide',3,FIXTURE_NOW),[]);
});
test('two-substance switch retains separate cycles and counts',()=>{
  const data=logsFixture(true);assert.equal(cycleGrid(data,'semaglutide',{now:FIXTURE_NOW}).count,4);assert.equal(cycleGrid(data,'tirzepatide',{now:FIXTURE_NOW}).count,4);
  const entry=data.side_effects[0],active=attributeEffect(entry,data.jabs,zone);assert.equal(active.length,1);assert.equal(active[0].substance,'tirzepatide');
});
test('vial strength, fractional use, last-dose estimate and first used derive from actual links',()=>{
  const data=withLogs(plannerFixture()),v=data.vials[0],f=vialFacts(v,data,FIXTURE_NOW);
  assert.ok(Math.abs(f.strength-6.4/1.2)<1e-12);assert.ok(Math.abs(f.mg-3.2)<1e-12);assert.equal(f.ml,.6);assert.equal(f.dosesLeft,4);
  assert.equal(f.firstUsed,'2030-02-18');assert.equal(f.daysUsed,24);assert.equal(f.until,Date.parse('2030-04-05T15:00:00Z'));
  assert.equal(vialFacts({...v,first_used_override:'2030-02-17'},data,FIXTURE_NOW).daysUsed,25);
  data.jabs[0].dose=.1;assert.ok(Math.abs(vialFacts(v,data,FIXTURE_NOW).mg-3.9)<1e-12);
  data.jabs.shift();assert.ok(Math.abs(vialFacts(v,data,FIXTURE_NOW).mg-4)<1e-12);
  data.jabs[0].dose=100;assert.equal(vialFacts(v,data,FIXTURE_NOW).mg,0);assert.equal(vialFacts(v,data,FIXTURE_NOW).ml,0);
});
test('plan run-out uses moved dates, steps and skips without deducting projections',()=>{
  const data=withLogs(plannerFixture()),v=data.vials[0];
  data.plans[0].steps=[{from_date:'2030-03-22',dose:1.2}];
  data.occurrence_overrides=[{plan_id:data.plans[0].id,original_date:'2030-03-22',status:'skipped'},{plan_id:data.plans[0].id,original_date:'2030-03-29',status:'planned',scheduled_at:'2030-03-30T16:00:00Z'}];
  const f=vialFacts(v,data,FIXTURE_NOW);assert.equal(f.mg,3.2);assert.equal(f.until,Date.parse('2030-04-05T15:00:00Z'));
  data.plans[0].dose=10;assert.equal(vialFacts(v,data,FIXTURE_NOW).until,null);
});
test('From preselects only the last used active item for the exact medication',()=>{
  const data=withLogs(plannerFixture());assert.equal(preferredVial(data,'ozempic'),'synthetic-pen');assert.equal(preferredVial(data,'wegovy'),null);
  data.vials[0].active=0;assert.equal(preferredVial(data,'ozempic'),null);
  data.vials[0].active=1;assert.equal(preferredVial(data,'ozempic'),'synthetic-pen');
});
test('an unused item uses the latest dose for its medication, never another substance',()=>{
  const data=withLogs(plannerFixture()),v={...data.vials[0],id:'new-pen'};
  const f=vialFacts(v,data,FIXTURE_NOW);assert.equal(f.mg,6.4);assert.equal(f.dosesLeft,8);assert.equal(f.lastDose,.8);assert.equal(f.firstUsed,null);
  const other=vialFacts({...v,brand_id:'mounjaro'},data,FIXTURE_NOW);assert.equal(other.dosesLeft,null);
});
