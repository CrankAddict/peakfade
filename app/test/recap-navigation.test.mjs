import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { recap, recapNavigation, recapHistoryStart, recapPeriod, changeRecap } from '../public/lib/recap.js';
import { renderRecap, renderRecapPicker, renderRecapPickerBody, openRecapPicker } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: Recap's day cells open the shared day view; its "Doses taken" section lists the medicines.
const doses=(data,day,now)=>renderDayView(data,day,{now}).split('<h3>Doses taken</h3>')[1].split('</section>')[0];
const text=html=>html.replace(/<[^>]+>/g,'').replace(/[ \t\n]+/g,' ');
import { renderMonthPicker } from '../public/lib/logs-ui.js';
import { readOnlyMarkup, viewAction } from '../public/lib/coach-view.js';
import { recapFixture, RECAP_NOW as now } from '../scripts/recap-fixtures.mjs';
import { recapBuild2Fixture, RETIRED_RECAP_PREVIEWS } from '../scripts/recap-previews.mjs';
const empty=()=>({...recapFixture('empty'),jabs:[],plans:[]});
const history=()=>{const d=empty();d.weights=[{id:'first',date_only:1,entry_date:'2025-12-31',occurred_at:'2025-12-31T12:00Z',kg:70}];return d;};
const buttons=html=>[...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(m=>({attrs:m[1],body:m[2]}));
const find=(html,marker)=>buttons(html).find(b=>b.attrs.includes(marker));
for(const [mode,at,start,previous] of [
  ['week','2027-01-04T12:00Z','2027-01-04','2026-12-28'],
  ['week','2026-03-30T12:00Z','2026-03-30','2026-03-23'],
  ['week','2026-10-26T12:00Z','2026-10-26','2026-10-19'],
  ['month','2027-01-31T12:00Z','2027-01-01','2026-12-01'],
  ['month','2026-03-31T12:00Z','2026-03-01','2026-02-01'],
])test(mode+' steps by calendar period across '+at,()=>{
  const data=history(),opts={period:mode,now:Date.parse(at)};
  assert.equal(recapNavigation(data,opts).current,start);
  const earlier=changeRecap(data,opts,'step',-1);assert.equal(recapNavigation(data,{...opts,...earlier}).start,previous);
  const later=changeRecap(data,{...opts,...earlier},'step',1);
  assert.equal(recapNavigation(data,{...opts,...later}).start,start);assert.equal(later.anchor,start);
  assert.deepEqual(changeRecap(data,{...opts,...later},'step',1),later);
});
test('Settings zone selects current week and month across midnight and year',()=>{
  const d=history(),at=Date.parse('2027-01-03T23:30Z');
  d.settings.timezone='Europe/Copenhagen';assert.equal(recapNavigation(d,{now:at}).start,'2026-12-29');
  d.settings.timezone='America/Los_Angeles';assert.equal(recapNavigation(d,{now:at}).start,'2026-12-28');
  const turn=Date.parse('2026-12-31T23:30Z');d.settings.timezone='Europe/Copenhagen';
  assert.equal(recapNavigation(d,{period:'month',now:turn}).start,'2026-12-05');
  d.settings.timezone='America/Los_Angeles';assert.equal(recapNavigation(d,{period:'month',now:turn}).start,'2026-12-04');
});
test('earliest uses every entry kind; date-only values retain their dates and future entries cannot extend bounds',()=>{
  for(const [key,row,day] of [
    ['jabs',{id:'j',occurred_at:'2026-10-01T23:30Z'},'2026-10-02'],
    ['weights',{id:'w',date_only:1,entry_date:'2026-09-30',occurred_at:'2026-10-01T23:30Z',kg:70},'2026-09-30'],
    ['check_ins',{id:'c',time_not_set:1,local_date:'2026-09-29',occurred_at:null,hunger:'none'},'2026-09-29'],
    ['side_effects',{id:'e',occurred_at:'2026-10-01T23:30Z',severity:1},'2026-10-02'],
  ]){
    const d=empty();d[key]=[row];assert.equal(recapHistoryStart(d,now),day);
    const p=recapNavigation(d,{now,anchor:'1900-01-01'});assert.equal(p.minStart,recapPeriod('week',now,d.settings.timezone,day).start);
    assert.equal(p.start,p.minStart);assert.equal(p.canPrevious,false);assert.equal(p.canNext,true);
    assert.equal(recapNavigation(d,{now,period:'month',anchor:'1900-01-01'}).start,day.slice(0,7)+'-01');
    d[key].push({...row,id:'future',occurred_at:'2099-01-01T00:00Z',local_date:'2099-01-01',entry_date:'2099-01-01'});assert.equal(recapHistoryStart(d,now),day);
  }
  const d=empty();d.jabs=[{occurred_at:'invalid'}];d.plans=[{start_date:'2020-01-01'}];assert.equal(recapHistoryStart(d,now),'');
});
test('no history disables arrows and picker while Week/Month remains usable',()=>{
  for(const period of ['week','month']){
    const d=empty(),html=renderRecap(d,{now,period});
    for(const attr of ['data-recap-step="-1"','data-recap-step="1"','data-recap-picker'])assert.match(find(html,attr).attrs,/\bdisabled\b/);
    for(const attr of ['data-recap-period="week"','data-recap-period="month"'])assert.doesNotMatch(find(html,attr).attrs,/\bdisabled\b/);
    assert.match(html,/No entries yet/);assert.doesNotMatch(html,/data-recap-current/);
    assert.equal(openRecapPicker({data:d,period,now,dialogRoot:{}}),null);
  }
});
test('current, previous and older wording, current-only notes, return shortcut and mode changes',()=>{
  const d=history();
  for(const period of ['week','month']){
    const current=recapNavigation(d,{now,period}),previous=changeRecap(d,{now,period},'step',-1);
    assert.equal(current.label,period==='week'?'Last 7 days':'Last 4 weeks');assert.equal(recapNavigation(d,{now,...previous}).label,'Previous '+period);
    assert.match(renderRecap(d,{now,period}),/today is still in progress/);
    const old={period,anchor:'2026-09-14',now},p=recapNavigation(d,old),html=renderRecap(d,old);
    assert.equal(p.label,period==='month'?'September 2026':'14–20 Sept 2026');
    assert.doesNotMatch(html,/today is still in progress|Not reached yet|dates not reached yet/);assert.equal(p.partial,false);
    assert.ok(p.canPrevious&&p.canNext);assert.match(html,new RegExp('Back to '+current.label.toLowerCase()));
    assert.deepEqual(changeRecap(d,old,'current'),{period,anchor:''});
  }
  assert.deepEqual(changeRecap(d,{now,period:'week'},'mode','month'),{period:'month',anchor:''});
  assert.deepEqual(changeRecap(d,{now,anchor:'2026-09-14'},'mode','month'),{period:'month',anchor:'2026-09-01'});
});
test('current follows midnight, older selection stays fixed, deletion clamps to the new bounds',()=>{
  const d=history(),monday=Date.parse('2026-11-16T00:00Z');
  assert.equal(recapNavigation(d,{now:monday}).start,'2026-11-10');
  assert.equal(recapNavigation(d,{now:monday,anchor:'2026-09-14'}).start,'2026-09-14');
  d.weights=[];assert.equal(recapNavigation(d,{now:monday,anchor:'2026-09-14'}).start,'2026-11-16');
});
test('medicine row visibility follows personal history and plans, not global catalog choices',()=>{
  const d=empty();assert.deepEqual(recap(d,{now}).medicines,[]);
  d.plans=[{medication_id:'daily-pill',active:1}];assert.deepEqual(recap(d,{now}).medicines.map(r=>r.label),['By mouth']);
  d.plans=[];d.jabs=[{id:'j',brand_id:'weekly-a',occurred_at:'2026-09-01T08:00Z',dose:1}];
  const m=recap(d,{now});assert.deepEqual(m.medicines.map(r=>r.label),['Injections']);assert.ok(m.medicines[0].cells.every(c=>c.count===0));
  d.plans=[{medication_id:'daily-pill',active:0}];assert.deepEqual(recap(d,{now}).medicines.map(r=>r.label),['Injections','By mouth']);
});
test('one and several doses count entries by type and Settings day without mutating data',()=>{
  const d=empty(),entry=(id,brand_id,at,dose=1)=>({id,brand_id,occurred_at:at,dose});
  d.jabs=[entry('1','weekly-a','2026-11-13T23:30Z'),entry('2','weekly-b','2026-11-14T08:00Z',7),entry('3','daily-pill','2026-11-14T08:00Z'),entry('4','daily-pill','2026-11-13T08:00Z'),entry('future','daily-pill','2026-11-14T22:00Z')];
  const before=structuredClone(d),m=recap(d,{now});
  assert.equal(m.medicines[0].cells[6].count,2);assert.equal(m.medicines[1].cells[6].count,1);assert.equal(m.medicines[1].cells[5].count,1);assert.deepEqual(d,before);
  const html=renderRecap(d,{now});assert.match(html,/Injections: 2 logged doses/);assert.match(html,/By mouth: 1 logged dose/);
  assert.match(html,/recap-medicine-mark logged" aria-hidden="true">2</);assert.match(html,/recap-medicine-mark logged" aria-hidden="true">◆</);
  assert.ok(html.indexOf('<h2>Medicines</h2>')>html.indexOf('Tap a day square'));assert.ok(html.indexOf('<h2>Medicines</h2>')<html.indexOf('<h3>Mood</h3>'));
  assert.doesNotMatch(html,/Preview only|Taken by mouth:|Doses:/);
});
test('date-only check-ins/weights are not doses; a date-only medicine value never invents a time',()=>{
  const d=empty();d.check_ins=[{local_date:'2026-11-13',time_not_set:1,hunger:'none'}];d.weights=[{date_only:1,entry_date:'2026-11-13',kg:70,occurred_at:'2026-11-14T23:00Z'}];
  assert.deepEqual(recap(d,{now}).medicines,[]);assert.equal(recap(d,{now}).checkinDays,1);
  d.jabs=[{id:'date-only',brand_id:'daily-pill',occurred_at:'2026-11-13',dose:2}];d.settings.timezone='America/Los_Angeles';
  const m=recap(d,{now});assert.equal(m.medicines[0].cells[5].count,1);assert.equal(m.medicines[0].cells[4].count,0);
  const section=doses(d,'2026-11-13',now);
  assert.match(text(section),/Daily pill · 2\u00a0mg/);assert.match(section,/<span class="entry-date fine">13 Nov<\/span>/);assert.doesNotMatch(section,/\d\d:\d\d/);
  assert.doesNotMatch(renderDayView(d,'2026-11-12',{now}),/Daily pill/,'not moved to the previous day by the Los Angeles zone');
});
test('medicine rows in the day view show each recorded name, dose and Settings time once, escaped and editable',()=>{
  const d=recapBuild2Fixture('dialog-medicines');d.choices[0].name='<img src=x>';
  const section=doses(d,'2026-11-14',now);
  assert.equal((section.match(/<button/g)??[]).length,4);for(const time of ['08:00','09:00','18:00','19:00'])assert.ok(section.includes(time));
  assert.match(section,/&lt;img src=x&gt;/);assert.doesNotMatch(section,/<img|<form|data-(?:delete|log-new)/);
  // 410a: logged entries stay editable as in the Plan pop-up.
  assert.equal((section.match(/data-edit="/g)??[]).length,4);
});
test('bounded month/year reuse and Monday-first, labelled week selection',()=>{
  const d=history();
  for(const period of ['week','month']){
    const html=renderRecapPicker(d,{now,period});assert.match(html,/<dialog id="recap-picker-dialog"/);assert.match(html,/aria-labelledby="recap-picker-title"/);
    assert.doesNotMatch(html,/<form|<input|tabindex="-1"/);
    if(period==='week'){
      assert.match(html,/Monday to Sunday week/);assert.equal((html.match(/data-recap-pick-day=/g)??[]).length,42);
      assert.equal(buttons(html).filter(b=>b.attrs.includes('aria-pressed="true"')).length,7);
      assert.match(find(html,'data-recap-pick-day="2026-11-15"').attrs,/disabled/);assert.doesNotMatch(find(html,'data-recap-pick-day="2026-11-14"').attrs,/disabled/);
    }else{
      assert.match(find(html,'data-picker-month="2026-12"').attrs,/disabled/);assert.doesNotMatch(find(html,'data-picker-month="2026-11"').attrs,/disabled/);
      const old=renderRecapPickerBody(d,{now,period,year:2025});assert.match(find(old,'data-picker-month="2025-11"').attrs,/disabled/);assert.doesNotMatch(find(old,'data-picker-month="2025-12"').attrs,/disabled/);
      assert.ok(html.includes(renderMonthPicker('2026-11',2026,'2026-11','recap',{min:'2025-12',max:'2026-11'})));
    }
  }
  const first=renderRecapPickerBody(d,{now,anchor:'2025-12-29'});
  assert.doesNotMatch(find(first,'data-recap-pick-day="2025-12-29"').attrs,/disabled/);assert.match(find(first,'data-recap-pick-day="2025-12-28"').attrs,/disabled/);
});
function pickerHarness(period='week',isCurrent=true){
  const data=history(),focuses=[],picked=[],body={innerHTML:''};let closed=0,removed=0,modal=0,closeHandler;
  const dialog={querySelector:s=>s==='[data-recap-picker-body]'?body:{focus:()=>focuses.push(s)},
    addEventListener(type,fn){assert.equal(type,'close');closeHandler=fn;},remove(){removed++;},showModal(){modal++;},close(){closed++;closeHandler();}};
  const root={innerHTML:'',querySelector:()=>dialog},trigger={isConnected:true,focus:()=>focuses.push('trigger')};
  openRecapPicker({data,period,now,dialogRoot:root,trigger,current:()=>isCurrent,onSelect:day=>picked.push(day)});
  return {root,dialog,body,focuses,picked,stats:()=>({closed,removed,modal}),click(dataset,disabled=false){let stopped=false;dialog.onclick({target:{closest:()=>({dataset,disabled})},stopPropagation(){stopped=true;}});assert.ok(stopped);}};
}
test('picker interactions navigate months/years and select a week or month without bubbling into Plan',()=>{
  const week=pickerHarness();week.click({recapPickerMonth:'-1'});assert.match(week.body.innerHTML,/October 2026/);
  week.click({monthPicker:'recap-picker-month'});assert.match(week.body.innerHTML,/Choose month and year/);
  week.click({pickerYears:'2026'});assert.match(week.body.innerHTML,/Choose year/);
  week.click({pickerYear:'2026'});week.click({pickerMonth:'2026-09'});assert.match(week.body.innerHTML,/September 2026/);
  week.click({recapPickDay:'2026-09-16'});assert.deepEqual(week.picked,['2026-09-16']);assert.deepEqual(week.stats(),{closed:1,removed:1,modal:1});
  const month=pickerHarness('month');month.click({pickerMonth:'2026-09'});assert.deepEqual(month.picked,['2026-09-01']);
});
test('native Escape/close and buttons restore trigger; stale, disabled and out-of-bounds selections do nothing',()=>{
  for(const method of ['native','button','escape'])for(const current of [true,false]){
    const h=pickerHarness('week',current);
    if(method==='button'&&current)h.click({action:'close'});else if(method==='escape'){let prevented=false,stopped=false;h.dialog.onkeydown({key:'Escape',preventDefault(){prevented=true;},stopPropagation(){stopped=true;}});assert.ok(prevented&&stopped);}else h.dialog.close();
    assert.equal(h.focuses.includes('trigger'),current);assert.equal(h.picked.length,0);
  }
  const h=pickerHarness();h.click({recapPickDay:'2099-01-01'});h.click({recapPickDay:'2026-11-13'},true);h.click({pickerMonth:'1900-01'});assert.equal(h.picked.length,0);
  const banner=pickerHarness();let bubbled=true;banner.dialog.onclick({target:{closest:()=>({dataset:{viewSelf:''}})},stopPropagation(){bubbled=false;}});assert.ok(bubbled,'Back to my data retains the app context-switch handler');
  const stale=pickerHarness('month',false);stale.click({pickerMonth:'2026-09'});assert.equal(stale.picked.length,0);assert.equal(stale.stats().closed,0);
});
test('both coach roles retain identical Recap view controls with no owner write path',()=>{
  const d=history();d.jabs=recapFixture().jabs;const html=renderRecap(d,{now,anchor:'2026-10-12'});
  for(const planning of [false,true]){
    assert.equal(readOnlyMarkup(html,planning),html);
    const picker=renderRecapPicker(d,{now,period:'week'});assert.equal(readOnlyMarkup(picker,planning),picker);
    assert.doesNotMatch(html+picker,/data-(?:edit|delete|log-new|log-edit|log-delete|occ-action)|<form/);
    for(const attr of ['data-recap-step','data-recap-current','data-recap-picker','data-recap-picker-month','data-recap-pick-day','data-recap-day'])assert.equal(viewAction({hasAttribute:n=>n===attr,dataset:{}}),true);
    assert.equal(viewAction({hasAttribute:n=>n==='data-log-new',dataset:{}}),false);
  }
});
test('retired alternatives are absent and real previews cover every size/theme',()=>{
  const names=readdirSync(new URL('../../preview/',import.meta.url));
  for(const name of RETIRED_RECAP_PREVIEWS)assert.ok(!names.includes(name),name);
  for(const kind of ['week-heavy','week-older','month-heavy','picker-week','picker-month','earliest','dialog-medicines','no-history','logged-doses','coach-watch-recap','coach-planning-recap'])for(const width of [360,390,1280,1440])for(const theme of ['light','dark']){
    const name='recap-'+kind+'-'+width+'-'+theme+'.html';assert.ok(names.includes(name),name);
    assert.doesNotMatch(readFileSync(new URL('../../preview/'+name,import.meta.url),'utf8'),/Preview only|Medicine rows for decision/);
  }
});
