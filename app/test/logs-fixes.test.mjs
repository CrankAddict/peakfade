import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as entry from '../public/lib/entry-time.js';
import * as logs from '../public/lib/logs.js';
import * as ui from '../public/lib/logs-ui.js';
import * as plan from '../public/lib/planner-ui.js';
import * as render from '../public/lib/render.js';
import {calendarLogsFixture,FIXTURE_NOW} from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
const opts={now:FIXTURE_NOW},zone='Europe/Copenhagen';
const timeInput=html=>html.match(/<input name="(?:time|local_time)" type="time"[^>]*>/)[0];
function timeForm(time='',editable=true){
  const fields={date:{value:'2030-10-27'},time:{value:time,validity:{badInput:false}},fold:{value:'reject'},...(editable?{timezone:{value:zone,innerHTML:'',focus(){}}}:{})};
  const events={},host={dataset:{}},label={textContent:'',setAttribute(){}},picker={hidden:true},question={innerHTML:''};
  const nodes={'[data-time-empty]':host,'[data-zone-toggle]':editable?label:null,'[data-zone-label]':editable?null:label,'[data-zone-picker]':picker,'[data-clock-question]':question};
  const form={querySelector:s=>s.startsWith('[name=')?fields[s.match(/"([^"]+)"/)[1]]:nodes[s],querySelectorAll:()=>[],addEventListener:(type,fn)=>events[type]=fn,dispatchEvent:event=>events[event.type]?.(event)};
  const click=(attribute,answer)=>events.click({target:{closest:()=>({dataset:answer?{clockAnswer:answer}:{},hasAttribute:name=>name===attribute,setAttribute(){}})}});
  entry.bindTimeFields(form,{settings:{timezone:zone,time_format:'24'},now:()=>Date.parse('2030-10-27T01:30:42.123Z')});
  return {fields,host,label,picker,events,click};
}
test('P1 all native time forms use the app-format description without a time value',()=>{
  for(const format of ['24','12']){
    const data=calendarLogsFixture();data.settings.time_format=format;
    const example=format==='12'?'e.g. 2:30 PM':'e.g. 14:30';
    const forms=[render.renderJabForm(data,opts),render.renderJabForm(data,{...opts,at:FIXTURE_NOW+86400000}),ui.renderLogForm('weight',data,opts),ui.renderLogForm('weight',data,{...opts,quick:true}),ui.renderLogForm('effect',data,opts),plan.renderPlanEditor(data,opts),plan.renderMoveForm(data,{...data.plans[0],at:null,original_date:'2030-03-15',local_time:''}),ui.renderEntryZoneForm('weight',data,data.weights.find(w=>w.date_only),FIXTURE_NOW)];
    for(const html of forms){
      const input=timeInput(html),id=input.match(/aria-describedby="([^"]+)"/)[1];
      assert.match(input,/value=""/);assert.doesNotMatch(input,/placeholder=|value="(?:14:30|2:30 PM)"/);
      assert.match(html,/data-time-empty="true"/);
      assert.ok(html.includes(`<span class="time-example" aria-hidden="true">${example}</span>`));
      assert.ok(html.includes(`<span class="visually-hidden" id="${id}">${example}</span>`));
      assert.match(html,/data-time-now>Now/);
    }
    assert.doesNotMatch(timeInput(forms[2]),/required/);assert.match(timeInput(forms[3]),/required/);
  }
});
test('P1 typed, picked, partially typed, cleared and Now states update without inventing a time',()=>{
  const h=timeForm();assert.equal(h.fields.time.value,'');assert.equal(h.host.dataset.timeEmpty,'true');
  h.fields.time.validity.badInput=true;h.events.input();assert.equal(h.host.dataset.timeEmpty,'false','Partial native keyboard input must stay visible');
  h.fields.time.validity.badInput=false;h.fields.time.value='14:31';h.events.input();assert.equal(h.host.dataset.timeEmpty,'false');assert.equal(h.fields.time.value,'14:31');
  h.fields.time.value='15:42';h.events.change();assert.equal(h.host.dataset.timeEmpty,'false');assert.equal(h.fields.time.value,'15:42');
  h.fields.time.value='';h.events.input();assert.equal(h.host.dataset.timeEmpty,'true');
  h.click('data-time-now');assert.equal(h.fields.time.value,'02:30');assert.equal(h.fields.fold.value,'later');assert.equal(h.host.dataset.timeEmpty,'false');
  h.fields.time.value='';h.events.change();assert.equal(h.host.dataset.timeEmpty,'true');
});
test('P1 editing and Mark as taken retain stored times and repeated-hour seconds',()=>{
  const data=calendarLogsFixture(),item={...data.jabs[0],occurred_at:'2030-10-27T01:30:42.123Z',timezone:zone};
  const occurrence={...data.plans[0],at:Date.parse(item.occurred_at),scheduled_at:item.occurred_at};
  // 438a item 2: Mark as taken keeps the planned time when catching up an earlier day (here the next day).
  for(const html of [render.renderJabForm(data,{jab:item}),render.renderJabForm(data,{occurrence,now:Date.parse('2030-10-28T12:00:00Z')}),ui.renderLogForm('weight',data,{item:{...item,kg:81,date_only:0}}),ui.renderLogForm('effect',data,{item}),plan.renderPlanEditor(data,{plan:{...data.plans[0],local_time:'02:30'}}),plan.renderMoveForm(data,occurrence),ui.renderEntryZoneForm('jab',data,item)]){
    assert.match(timeInput(html),/value="02:30"/);assert.match(html,/data-time-empty="false"/);
  }
  assert.equal(entry.entryInstant(item.occurred_at,{date:'2030-10-27',time:'02:30',timezone:zone,fold:'later'},data.settings),item.occurred_at);
});
test('P1 native empty text is hidden, the grey hint cannot intercept the picker, and populated input is unmasked',()=>{
  const css=read('../public/styles.css');
  for(const suffix of ['', '::-webkit-datetime-edit','::-webkit-date-and-time-value'])assert.ok(css.includes(`.time-input[data-time-empty="true"] input${suffix}{color:var(--clear)}`));
  assert.match(css,/\.time-example\{[^}]*color:var\(--muted\)[^}]*pointer-events:none/);
  assert.match(css,/\.time-example\{display:none/);assert.match(css,/\.time-input\[data-time-empty="true"\] \.time-example\{display:block/);
  assert.doesNotMatch(css,/\.time-input input\{[^}]*color:var\(--clear\)/);
});
test('P2 calendar is always below filters, above the list, marks the active type, today and selected day',()=>{
  const data=calendarLogsFixture(),html=ui.renderAllLogs(data,{...opts,filter:'weight',date:'2030-03-10'});
  assert.ok(html.indexOf('class="log-filter"')<html.indexOf('class="panel logs-calendar"'));
  assert.ok(html.indexOf('class="panel logs-calendar"')<html.indexOf('class="log-day"'));
  assert.doesNotMatch(html,/Go to date|logs_date|<details/);
  assert.equal([...html.matchAll(/data-logs-day=/g)].length,42);
  assert.deepEqual([...html.matchAll(/class="weekday">([^<]+)/g)].map(m=>m[1]),['Mon','Tue','Wed','Thu','Fri','Sat','Sun']);
  assert.match(html,/data-logs-day="2030-03-14"[^>]*aria-current="date"/);
  assert.match(html,/data-logs-day="2030-03-10"[^>]*aria-pressed="true"/);
  assert.match(html,/data-logs-month="-1"/);assert.match(html,/data-logs-month="1"/);
  assert.match(html,/No matching entries on 10 Mar\. Showing 7 Mar\./);
  for(const row of logs.allLogEntries(data,opts).filter(row=>row.kind==='weight'&&row.day.startsWith('2030-03'))){
    const cell=html.match(new RegExp(`<button[^>]*data-logs-day="${row.day}"[^>]*>[\\s\\S]*?<\\/button>`))[0];
    assert.match(cell,/weight entr/);assert.match(cell,/data-log-mark="weight"/);assert.doesNotMatch(cell,/data-log-mark="(?:jab|effect|feeling)"/);
  }
  assert.match(ui.renderAllLogs({...data,jabs:[],weights:[],side_effects:[],feelings:[],vials:[]},opts),/class="panel logs-calendar"/);
});
test('P2 month navigation changes only the calendar, and empty/no-earlier filters retain the selection',()=>{
  const data=calendarLogsFixture(),base=ui.renderAllLogs(data,opts),next=ui.renderAllLogs(data,{...opts,month:'2030-04'});
  assert.match(next,/class="month-title"[^>]*>April 2030</);
  assert.equal(base.slice(base.indexOf('<p role="status"')),next.slice(next.indexOf('<p role="status"')));
  for(const [filter]of logs.LOG_FILTERS){
    const html=ui.renderAllLogs(data,{...opts,filter,date:'1900-01-01'});
    assert.match(html,new RegExp(`<option value="${filter}" selected>`));assert.match(html,/on or before 1 Jan 1900\./);assert.match(html,/data-logs-day="1900-01-01"[^>]*aria-pressed="true"/);
  }
});
test('P3 the Logs row is one line with shrinkable sideways overflow at 360 and 390 px',()=>{
  const css=read('../public/styles.css');
  const nowrap=rule=>/display:flex/.test(rule)&&/flex-wrap:nowrap/.test(rule)&&!/flex-wrap:wrap(?:;|$)/.test(rule);
  for(const selector of ['log-navigation']){
    const rule=css.match(new RegExp(`\\.${selector}\\{([^}]+)\\}`))[1];assert.ok(nowrap(rule));assert.equal(nowrap(rule.replace('nowrap','wrap')),false);
  }
  assert.match(css,/\.scroll-row \[data-scroll-strip\]\{[^}]*min-width:0[^}]*max-width:100%[^}]*overflow-x:auto/);
  for(const selector of ['log-navigation a'])assert.ok(css.includes(`.${selector}{flex:0 0 auto;white-space:nowrap;`));
  for(const width of [360,390]){
    const strip=width-40-24-4;assert.ok(strip>=292);
    assert.deepEqual(ui.scrollEdges({scrollLeft:0,scrollWidth:strip,clientWidth:strip}),{start:false,end:false});
    assert.deepEqual(ui.scrollEdges({scrollLeft:0,scrollWidth:strip+80,clientWidth:strip}),{start:false,end:true});
  }
});
test('P2 Today follows local midnight without changing selection, and calendar dates retain the allowed range',()=>{
  const buttons=['2030-10-27','2030-10-28'].map(day=>({dataset:{logsDay:day},attributes:{'aria-label':day,'aria-pressed':String(day==='2030-10-27')},getAttribute(name){return this.attributes[name];},setAttribute(name,value){this.attributes[name]=value;},removeAttribute(name){delete this.attributes[name];}}));
  const root={querySelectorAll:selector=>selector==='[data-logs-day]'?buttons:[]},midnight=Date.parse('2030-10-27T23:00:00Z');
  ui.refreshLogHeadings(root,{timezone:zone},midnight-1);assert.equal(buttons[0].attributes['aria-current'],'date');
  ui.refreshLogHeadings(root,{timezone:zone},midnight);assert.equal(buttons[0].attributes['aria-current'],undefined);assert.equal(buttons[1].attributes['aria-current'],'date');
  assert.equal(buttons[0].attributes['aria-pressed'],'true');assert.equal(buttons[1].attributes['aria-pressed'],'false');
  assert.equal(buttons[0].attributes['aria-label'],'2030-10-27');assert.equal(buttons[1].attributes['aria-label'],'2030-10-28, Today');
  const html=ui.renderAllLogs(calendarLogsFixture(),{...opts,month:'2199-12'});
  assert.match(html,/data-logs-day="2200-01-01"[^>]* disabled/);assert.doesNotMatch(html.match(/data-logs-day="2199-12-31"[^>]*>/)[0],/disabled/);
  // L4 permits compact All entries cells only in the laptop two-column block.
  const css=read('../public/styles.css'),compact=css.indexOf('.logs-calendar .month-day{min-height');
  const enclosing=css.lastIndexOf('@media(',compact);
  assert.ok(compact>=0&&enclosing>=0);assert.ok(css.slice(enclosing).startsWith('@media(min-width:1000px){'));
  assert.equal([...css.slice(enclosing,compact)].reduce((depth,c)=>depth+(c==='{'?1:c==='}'?-1:0),0),1);
});
test('P3 indicators track both edges, fitting rows, elastic overscroll and the pointed end',()=>{
  for(const [scrollLeft,expected]of [[0,{start:false,end:true}],[50,{start:true,end:true}],[100,{start:true,end:false}],[-20,{start:false,end:true}],[120,{start:true,end:false}]])assert.deepEqual(ui.scrollEdges({scrollLeft,scrollWidth:400,clientWidth:300}),expected);
  assert.deepEqual(ui.scrollEdges({scrollLeft:0,scrollWidth:250,clientWidth:300}),{start:false,end:false});
  const css=read('../public/styles.css');
  assert.match(css,/\.scroll-row\{display:grid;grid-template-columns:12px minmax\(0,1fr\) 12px/);
  assert.match(css,/\.scroll-cue\{visibility:hidden;color:var\(--muted\);[^}]*pointer-events:none/);
  assert.doesNotMatch(css.match(/\.scroll-cue\{[^}]+\}/)[0],/absolute|fixed/);
  for(const theme of ['light','dark'])assert.ok(css.includes(`color-scheme:${theme};`)&&css.includes('--muted:'),'Both theme palettes supply the cue colour');
});
test('P3 real binding reveals current tab horizontally, updates on scroll/resize and cleans up',()=>{
  const events={},windows={},row={dataset:{}},item={getBoundingClientRect:()=>({left:360-strip.scrollLeft,right:430-strip.scrollLeft})};
  const strip={scrollLeft:0,clientWidth:300,scrollWidth:430,children:[item],querySelector:()=>item,getBoundingClientRect:()=>({left:0,right:300}),addEventListener:(type,fn)=>events[type]=fn,removeEventListener:type=>delete events[type]};
  row.querySelector=()=>strip;let resize,disconnected=false;const observed=[];
  class Observer{constructor(fn){resize=fn;}observe(item){observed.push(item);}disconnect(){disconnected=true;}}
  const viewport={addEventListener:(type,fn)=>windows[type]=fn,removeEventListener:type=>delete windows[type]};
  const cleanup=ui.bindScrollRows({querySelectorAll:()=>[row]},{viewport,Observer});
  assert.equal(strip.scrollLeft,130);assert.deepEqual(row.dataset,{hiddenStart:'true',hiddenEnd:'false'});assert.deepEqual(observed,[strip,item]);
  strip.scrollLeft=0;events.scroll();assert.deepEqual(row.dataset,{hiddenStart:'false',hiddenEnd:'true'});
  strip.scrollLeft=50;events.scroll();assert.deepEqual(row.dataset,{hiddenStart:'true',hiddenEnd:'true'});
  strip.clientWidth=500;strip.scrollLeft=0;resize();assert.deepEqual(row.dataset,{hiddenStart:'false',hiddenEnd:'false'});
  cleanup();assert.ok(disconnected);assert.deepEqual(events,{});assert.deepEqual(windows,{});
});
test('P4 date-only weights, feelings and first-use rows have no zone; since Daniel 55003 they show their date under a day heading too',()=>{
  const data=calendarLogsFixture(),rows=logs.allLogEntries(data,opts).filter(r=>r.at==null);
  assert.deepEqual(new Set(rows.map(r=>r.kind)),new Set(['weight','checkin','vial']));
  for(const row of rows){
    const grouped=ui.renderLogRow(data,row,{...opts,dayHeading:true}),ungrouped=ui.renderLogRow(data,row,opts);
    assert.equal(grouped,ungrouped);assert.doesNotMatch(grouped,/CET|CEST|GMT|UTC|zone-button/);
    assert.ok(ungrouped.includes(`<span class="entry-date fine">${ui.calendarLabel(row.day,data.settings,FIXTURE_NOW)}${row.kind==='checkin'?' · Time not set':''}</span>`));
    assert.doesNotMatch(ungrouped,/CET|CEST|GMT|UTC|zone-button/);
    assert.ok(ui.renderDayLogs(data,row.day,opts).includes(ui.renderLogRow(data,row,{...opts,dayHeading:true,showSource:true})));
    if(row.day.startsWith('2030-03'))assert.equal(plan.renderMonthEntries(data,'2030-03',opts).includes(ungrouped),logs.monthLogEntries(data,'2030-03',opts).slice(0,3).some(r=>r.kind===row.kind&&r.id===row.id));
  }
  const dateOnly=data.weights.find(w=>w.date_only),solo={...data,weights:[dateOnly],jabs:[]};
  for(const html of [ui.renderWeight(solo,opts),ui.renderHomeWeight(solo,opts),ui.settingsWeight(solo,FIXTURE_NOW),ui.renderWeightChart(solo,opts),ui.renderFeelings(data,{...opts,history:true}),ui.renderVials(data,opts)])assert.doesNotMatch(html,/CET|CEST|GMT|UTC|data-entry-zone="weight"/);
  const weight=ui.renderWeight(solo,opts);assert.match(weight,/data-log-edit="weight"/);assert.match(weight,/data-log-delete="weight"/);assert.match(weight,/<p class="entry-date">14 Mar<\/p>/);
});
test('P4/P5 timed list rows keep their short entry-zone labels',()=>{
  const data=calendarLogsFixture(),row=logs.allLogEntries(data,opts).find(r=>r.kind==='weight'&&r.at!=null);
  assert.match(ui.renderLogRow(data,row,opts),/CET/);assert.doesNotMatch(ui.renderLogRow(data,row,opts),/UTC\+1/);
  assert.match(entry.entryStamp(row.item,data.settings,'weight'),/>CET<\/button>/);
});
test('P5 every time form matches the zone dropdown for the entered winter/summer instant',()=>{
  for(const [date,label]of [['2030-01-10','CET (UTC+1)'],['2030-07-10','CEST (UTC+2)']]){
    const data=calendarLogsFixture(),at=Date.parse(date+'T12:00:00Z'),item={...data.jabs[0],occurred_at:new Date(at).toISOString(),timezone:zone};
    assert.ok(entry.zoneOptionLabel(zone,at).endsWith(label));
    const forms=[render.renderJabForm(data,{now:at}),ui.renderLogForm('weight',data,{now:at}),ui.renderLogForm('weight',data,{now:at,quick:true}),ui.renderLogForm('effect',data,{now:at}),plan.renderPlanEditor(data,{now:at}),plan.renderMoveForm(data,{...data.plans[0],at}),ui.renderEntryZoneForm('jab',data,item)];
    for(const html of forms)assert.ok(html.includes(`>${label}</`));
  }
  assert.equal(entry.formZoneLabel(FIXTURE_NOW,'Asia/Kathmandu'),'UTC+5:45');assert.equal(entry.formZoneLabel(FIXTURE_NOW,'UTC'),'UTC');
});
test('P5 editable and fixed-zone labels follow the repeated-hour answer, dates and Now',()=>{
  for(const editable of [true,false]){
    const h=timeForm('02:30',editable);assert.equal(h.label.textContent,'CEST (UTC+2)');
    h.click('','later');assert.equal(h.label.textContent,'CET (UTC+1)');
    h.click('','earlier');assert.equal(h.label.textContent,'CEST (UTC+2)');
    h.fields.date.value='2030-07-10';h.events.input();assert.equal(h.label.textContent,'CEST (UTC+2)');
    h.click('data-time-now');assert.equal(h.label.textContent,'CET (UTC+1)');
  }
});
test('P6 one main navigation supplies Overview, Logs, Plan, Settings on phone and desktop',()=>{
  const html=render.shell('<h1>Example</h1>','weight'),nav=html.match(/<nav aria-label="Main navigation">([\s\S]*?)<\/nav>/)[1];
  assert.deepEqual([...nav.matchAll(/>([^<]+)<\/a>/g)].map(m=>m[1]),['Overview','Logbook','Plan','Settings']);
  assert.match(nav,/href="#doses" aria-current="page"/);
  const css=read('../public/styles.css');assert.match(css,/@media\(min-width:761px\)\{[\s\S]*?\.sidebar nav\{flex-direction:row/);assert.match(css,/@media\(max-width:760px\)\{[^\n]*\.sidebar nav\{flex-direction:row/);
});
test('P1-P6 static previews expose the empty example, calendar and both theme scroll states without scripts',()=>{
  for(const name of ['log-jab','log-jab-zone-phone']){const html=read('../../preview/'+name+'.html');assert.match(html,/data-time-empty="true"/);assert.match(html,/>e\.g\. 14:30<\/span>/);assert.match(html,/>CET \(UTC\+1\)<\/button>/);}
  const all=read('../../preview/all-logs-phone.html');assert.match(all,/data-logs-day=/);assert.match(all,/data-id="round4-date-only"><span class="entry-heading"><span class="log-entry-title"><strong>Weight<\/strong> · <span class="entry-unit">[^<]+<\/span><\/span><span class="entry-date fine">[^<]+<\/span><\/span><\/button>/);
  const scroll=read('../../preview/logs-scroll-phone.html');assert.doesNotMatch(scroll,/<script|<form\b/);
  for(const theme of ['light','dark'])for(const width of [360,390])assert.ok(scroll.includes(`class="preview-scroll-theme" data-theme="${theme}" style="--sample-width:${width}px"`));
  assert.equal([...scroll.matchAll(/data-hidden-end="true"/g)].length,5,'Four static overflowing Logs rows plus their shared CSS selector');
  assert.match(scroll,/>Fits<\/h3>/);assert.match(scroll,/>Larger text · scroll right<\/h3>/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
