import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays } from '../public/lib/planner.js';
import { recap, recapNavigation, changeRecap } from '../public/lib/recap.js';
import { renderRecap, renderRecapPickerBody, renderSignalGrid } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { readOnlyMarkup } from '../public/lib/coach-view.js';
import { signalsFixture } from '../scripts/signals-fixtures.mjs';

const at=day=>Date.parse(day+'T12:00:00Z');
const daysBetween=(start,count)=>Array.from({length:count},(_,i)=>addDays(start,i));
const recent=()=>signalsFixture();
for(const [today,week,month] of [
  ['2026-11-23','2026-11-17','2026-10-27'], // Monday
  ['2026-11-22','2026-11-16','2026-10-26'], // Sunday
  ['2027-01-01','2026-12-26','2026-12-05'],
  ['2024-03-01','2024-02-24','2024-02-03'],
])test('default ranges end on '+today+', including sparse and empty histories',()=>{
  for(const [period,start,count] of [['week',week,7],['month',month,28]]){
    for(const data of [{settings:{timezone:'UTC'}},{settings:{timezone:'UTC'},weights:[{date_only:1,entry_date:today,kg:75}]}]){
      const options={period,now:at(today)},p=recapNavigation(data,options);
      assert.deepEqual(p.days,daysBetween(start,count));assert.equal(p.end,today);assert.equal(p.reached,count);
      assert.equal(p.rolling,true);assert.equal(p.canNext,false);assert.equal(p.canPrevious,false);
      assert.deepEqual(changeRecap(data,options,'step',-1),{period,anchor:''});
      const html=renderRecap(data,options);
      assert.ok(html.includes(period==='week'?'Last 7 days':'Last 4 weeks'));
      assert.doesNotMatch(html,/not reached yet|data-recap-current/i);
    }
  }
});

test('picker and arrows retain a calendar choice even when its dates equal the rolling window',()=>{
  const d=recent(),now=at('2027-02-28'); // Sunday and the end of a 28-day month
  for(const [period,previous,start] of [['week','2027-02-15','2027-02-22'],['month','2027-01-01','2027-02-01']]){
    const opts={period,now},rolling=recapNavigation(d,opts);
    assert.deepEqual(changeRecap(d,opts,'step',-1),{period,anchor:previous});
    const selected=changeRecap(d,opts,'pick','2027-02-28');
    assert.deepEqual(selected,{period,anchor:start});
    assert.deepEqual(changeRecap(d,{...opts,anchor:previous},'step',1),selected);
    const calendar=recapNavigation(d,{...opts,...selected});
    assert.deepEqual(calendar.days,rolling.days);assert.equal(calendar.rolling,false);
    assert.equal(calendar.label,'This '+period);assert.match(renderRecap(d,{...opts,...selected}),/data-recap-current/);
    const reset=changeRecap(d,{...opts,...selected},'current');
    assert.deepEqual(reset,{period,anchor:''});assert.ok(recapNavigation(d,{...opts,...reset}).rolling);
    assert.equal(recapNavigation(d,{...selected,now:at('2027-03-01')}).start,start);
    assert.equal(recapNavigation(d,{...reset,now:at('2027-03-01')}).start,addDays(start,1));
  }
});

test('four weeks contain four once-weekly logs whether today is a dose day or the day before',()=>{
  const data=recent(),first='2026-10-22';
  data.jabs=Array.from({length:7},(_,i)=>({...data.jabs[0],occurred_at:addDays(first,7*i)+'T08:00Z'}));
  for(const today of ['2026-11-18','2026-11-19']){
    for(const [period,count] of [['week',1],['month',4]]){
      const model=recap(data,{period,now:at(today)});
      assert.equal(model.days.flatMap(day=>day.medicines).length,count);
    }
  }
});

test('rolling picker opens in the month of today across New Year; future dates stay unavailable',()=>{
  const data=recent(),now=at('2027-01-01');
  const week=renderRecapPickerBody(data,{now});
  assert.match(week,/January 2027/);assert.match(week,/data-recap-pick-day="2027-01-02"[^>]*disabled/);
  assert.match(renderRecapPickerBody(data,{period:'month',now}),/data-picker-month="2027-01"[^>]*aria-current/);
  assert.deepEqual(changeRecap(data,{now},'pick','2027-01-01'),{period:'week',anchor:'2026-12-28'});
});

test('all Recap rows, measurements, Wellness and coach day details use the same rolling dates',()=>{
  for(const [period,start,count] of [['week','2026-10-26',7],['month','2026-10-05',28]]){
    const today='2026-11-01',days=daysBetween(start,count),outside=[addDays(start,-1),addDays(today,1)];
    const data=recent(),opts={period,now:at(today)};
    const entries=[outside[0],start,today,outside[1]];
    data.check_ins=entries.map(day=>({local_date:day,time_not_set:1,feeling:'Good'}));
    data.weights=entries.map((day,i)=>({id:'w'+i,entry_date:day,date_only:1,occurred_at:day+'T08:00Z',kg:70+i}));
    data.side_effects=entries.map(day=>({type:'Example',severity:1,occurred_at:day+'T08:00Z'}));
    data.jabs=entries.map(day=>({...data.jabs[0],occurred_at:day+'T08:00Z'}));
    data.jabs.push({...data.jabs[0],occurred_at:today+'T23:00Z'});
    data.garmin_enabled=true;data.garmin_cycle_days=entries.map(local_date=>({local_date,day_in_cycle:5}));
    const model=recap(data,opts);
    assert.deepEqual(model.days.map(r=>r.day),days);
    assert.equal(model.checkinDays,2);assert.equal(model.effects[0].recorded,2);
    assert.deepEqual(model.weights.map(w=>w.id),['w1','w2']);
    assert.equal(model.medicines.flatMap(m=>m.cells).reduce((n,c)=>n+c.count,0),2);
    for(const role of ['self','watch','planning']){
      if(role!=='self')data.view_context={role,shared_name:'Alex'};
      const html=renderRecap(data,opts),grid=renderSignalGrid(data,opts);
      if(role!=='self')assert.equal(readOnlyMarkup(html,role==='planning'),html);
      assert.match(html,/Weight: 71.0\u00a0kg .* to 72.0\u00a0kg .*2 weigh-ins/);
      for(const page of [html,grid]){
        const groups=[...page.matchAll(/role="group" aria-label="([^"]+ by day)">([\s\S]*?)<\/div>/g)];
        assert.ok(groups.some(g=>g[1]==='Sleep by day'));assert.ok(groups.some(g=>g[1]==='Body status by day'));
        if(page===html)assert.ok(groups.some(g=>g[1]==='Menstrual cycle by day'));
        for(const [,name,cells] of groups)assert.deepEqual([...cells.matchAll(/data-recap-day="([^"]+)"/g)].map(m=>m[1]),days,name);
      }
      // 410a: the shared day view shows any day, so days outside the period render too (no RangeError).
      for(const day of [start,today])assert.match(renderDayView(data,day,{now:opts.now}),/Mood: Good/);
      for(const day of outside)assert.match(renderDayView(data,day,{now:opts.now}),/id="day-view-title"/);
    }
  }
});

test('midweek month grids keep weekday columns and month markers; weekly headers follow the actual dates',()=>{
  const data=recent(),now=at('2026-11-19');
  data.garmin_enabled=true;data.garmin_cycle_days=[{local_date:'2026-11-19',day_in_cycle:2}];
  const month=renderRecap(data,{period:'month',now});
  for(const [,name,markup] of month.matchAll(/role="group" aria-label="([^"]+ by day)">([\s\S]*?)<\/div>/g)){
    const [padding]=markup.split('<button');
    assert.equal((padding.match(/<span/g)??[]).length,4,name+' starts on Friday');
    const cells=[...markup.matchAll(/data-recap-day="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)];
    assert.equal(cells.length,28);
    assert.match(cells[0][2],/>23 Oct\b/);
    assert.match(cells.find(([_,day])=>day==='2026-11-01')[2],/>1 Nov\b/);
  }
  const weekly=renderRecap(data,{now});
  for(const [,h] of weekly.matchAll(/class="measurement-weekdays" aria-hidden="true">([\s\S]*?)<\/div>/g)){
    assert.deepEqual([...h.matchAll(/>([A-Z][a-z]{2})</g)].map(m=>m[1]),['Fri','Sat','Sun','Mon','Tue','Wed','Thu']);
  }
});
