import test from 'node:test';
import { installCoachHarness } from './coach-client-harness.mjs';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import * as logs from '../public/lib/logs.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import * as planner from '../public/lib/planner.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as render from '../public/lib/render.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as chart from '../public/lib/chart.js';
import * as setupUI from '../public/lib/setup.js';
import * as sessionUI from '../public/lib/session.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as sourcesUI from '../public/lib/sources.js';
import {DAY} from '../public/lib/engine.js';
import {calendarLogsFixture,logsFixture,FIXTURE_NOW} from '../scripts/fixtures.mjs';
const read=path=>readFileSync(new URL(previewName(path),import.meta.url),'utf8');
const opts={now:FIXTURE_NOW};
const empty=()=>({...calendarLogsFixture(),jabs:[],weights:[],side_effects:[],feelings:[],check_ins:[],vials:[],plans:[],occurrence_overrides:[]});
const rowCount=html=>[...html.matchAll(/data-log-kind=|class="occurrence-row"/g)].length;

test('R1 pure days data uses exactly the last eight completed cycles per substance',()=>{
  const data=empty(),base=calendarLogsFixture().jabs[0],end=FIXTURE_NOW-DAY;
  data.jabs=Array.from({length:11},(_,i)=>({...base,id:'j'+i,occurred_at:new Date(end-(10-i)*7*DAY).toISOString()}));
  const effect=(cycle,id,severity=1)=>({id,effect_id:'effect-1',type:'Nausea',severity,occurred_at:new Date(Date.parse(data.jabs[cycle].occurred_at)+DAY).toISOString()});
  data.side_effects=[effect(0,'excluded-old',3),effect(2,'included'),effect(2,'duplicate',3),effect(9,'recent',2),effect(10,'excluded-open',3)];
  const before=structuredClone(data),summary=logs.sideEffectDays(data,opts)[0];
  assert.equal(summary.count,8);assert.equal(summary.exactDays.find(row=>row.day===1).effects[0].count,2);assert.equal(summary.exactDays.find(row=>row.day===1).effects[0].highestSeverity,3);
  assert.equal(summary.exactDays.some(row=>row.day===0),false);assert.equal(summary.days,undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(summary)),summary);assert.deepEqual(data,before);
  assert.doesNotMatch(logsUI.renderEffects(data,opts),/completed jab cycles/);
  const other={...base,id:'other',substance_id:'tirzepatide',brand_id:'mounjaro'};
  data.jabs.push(other);
  assert.equal(logs.sideEffectDays(data,opts).find(s=>s.substance==='tirzepatide').count,0);
});
test('R2 merges all kinds, derives first use without writes and keeps date-only entries untimed',()=>{
  const data=calendarLogsFixture(),before=structuredClone(data),rows=logs.allLogEntries(data,opts);
  assert.deepEqual(new Set(rows.map(r=>r.kind)),new Set(['jab','weight','effect','checkin','vial']));
  assert.equal(rows.filter(r=>r.kind==='vial').length,3);
  assert.equal(rows.find(r=>r.kind==='vial'&&r.id==='synthetic-vial').day,'2030-03-14');
  assert.equal(rows.find(r=>r.kind==='vial'&&r.id==='synthetic-pen').day,'2030-02-18');
  const unused={...data.vials[1],id:'unused',first_used_override:null};data.vials.push(unused);
  assert.ok(!logs.allLogEntries(data,opts).some(r=>r.id==='unused'));data.vials.pop();
  assert.deepEqual(data,before);
  data.weights=[{id:'date',kg:80,date_only:1,entry_date:'2030-03-01',entry_timezone:'Pacific/Kiritimati',occurred_at:'2030-02-28T10:00:00Z'}];
  const date=logs.allLogEntries(data,opts).find(r=>r.id==='date');assert.equal(date.day,'2030-03-01');assert.equal(date.at,null);
  assert.doesNotMatch(logsUI.renderLogRow(data,date,opts),/\d\d:\d\d/);
});
test('R2 Settings-day grouping and relative headings cross midnight, year and a 25-hour day',()=>{
  const data=empty(),base=calendarLogsFixture().jabs[0];
  data.jabs=[['late','2030-10-27T23:30:00Z'],['second','2030-10-27T01:30:00Z'],['first','2030-10-27T00:30:00Z']].map(([id,occurred_at])=>({...base,id,occurred_at,timezone:'America/New_York'}));
  const now=Date.parse('2030-10-28T00:10:00Z'),groups=logs.logPage(data,{now}).groups;
  assert.deepEqual(groups.map(g=>g.day),['2030-10-28','2030-10-27']);
  assert.deepEqual(groups[1].entries.map(r=>r.id),['second','first']);
  assert.equal(logsUI.logDayLabel(groups[0].day,data.settings,now),'Today');
  assert.equal(logsUI.logDayLabel(groups[1].day,data.settings,now),'Yesterday');
  assert.equal(logsUI.logDayLabel('2030-10-26',data.settings,now),'Sat 26 Oct');
  assert.equal(logsUI.logDayLabel('2029-11-10',data.settings,now),'Sat 10 Nov 2029');
  const html=logsUI.renderAllLogs(data,{now});assert.match(html,/27 Oct, 19:30 GMT-4/);assert.doesNotMatch(html,/UTC-4|America\/New_York/);
  const midnight=Date.parse('2030-10-27T23:00:00Z');
  assert.equal(logsUI.logDayLabel('2030-10-27',data.settings,midnight-1),'Today');
  assert.equal(logsUI.logDayLabel('2030-10-27',data.settings,midnight),'Yesterday');
  const heading={textContent:''},section={id:'logs-2030-10-27',querySelector:()=>heading};
  logsUI.refreshLogHeadings({querySelectorAll:selector=>selector==='.log-day'?[section]:[]},data.settings,midnight-1);assert.equal(heading.textContent,'Today');
  logsUI.refreshLogHeadings({querySelectorAll:selector=>selector==='.log-day'?[section]:[]},data.settings,midnight);assert.equal(heading.textContent,'Yesterday');
});
test('R2 each filter, bounded batches and go-to-date include empty and older-than-history cases',()=>{
  const data=calendarLogsFixture();
  Object.assign(data.check_ins.find(row=>row.local_date==='2030-03-14'),{hunger:'some',cravings:'strong',readiness:'ok'});
  for(const [filter]of logs.LOG_FILTERS){const page=logs.logPage(data,{...opts,filter});assert.ok(page.shown);for(const g of page.groups)for(const row of g.entries)assert.ok(logs.matchesLogFilter(row,filter));}
  const exact=logs.logPage(data,{...opts,date:'2030-03-14'});assert.equal(exact.target,'2030-03-14');assert.equal(exact.missing,false);
  const gap=logs.logPage(data,{...opts,date:'2030-03-10'});assert.equal(gap.target,'2030-03-07');assert.equal(gap.missing,true);
  assert.match(logsUI.renderAllLogs(data,{...opts,date:'2030-03-10'}),/Nothing logged on 10 Mar\. Showing 7 Mar\./);
  assert.match(logsUI.renderAllLogs(data,{...opts,date:'1900-01-01'}),/Nothing logged on or before 1 Jan 1900/);
  data.weights=Array.from({length:101},(_,i)=>({...data.weights[0],id:'w'+i,occurred_at:new Date(FIXTURE_NOW-i*60000).toISOString()}));
  assert.equal(logs.logPage(data,opts).shown,40);assert.equal(logs.logPage(data,opts).more,true);
  assert.equal(logs.logPage(data,{...opts,limit:80}).shown,80);
  assert.match(logsUI.renderAllLogs(data,opts),/data-logs-more[^>]*>Show more/);
  assert.throws(()=>logs.logPage(data,{date:'2030-02-30'}),/valid date/);
  assert.throws(()=>logs.logPage(data,{filter:'vial'}),/filter/);
});
test('R2/R3 shared compact rows route each kind, escape names and day view and calendar share all four log types',()=>{
  // 410a: the shared day view replaces the Plan day menu.
  const data=calendarLogsFixture(),rows=logs.allLogEntries(data,opts),menu=renderDayView(data,'2030-03-14',opts);
  for(const kind of ['jab','weight','effect','checkin','vial']){
    const row=rows.find(r=>r.kind===kind&&r.day==='2030-03-14'),html=logsUI.renderLogRow(data,row,{...opts,dayHeading:true,showSource:true});assert.ok(menu.includes(html));
    const attribute=kind==='jab'?'data-edit':kind==='checkin'?'data-log-edit':'data-log-edit';assert.ok(html.includes(attribute+'='));
  }
  assert.match(menu,/href="#all-entries\/2030-03-14"[^>]*>See in All entries/);
  assert.match(menu,/Log another dose/);assert.doesNotMatch(menu,/UTC\+1/);
  data.vials[1].name='<img src=x onerror=alert(1)>';assert.match(renderDayView(data,'2030-03-14',opts),/Started using<\/strong> &lt;img/);
  const cells=html=>html.match(/<div class="month-grid">([\s\S]*?)<\/div>/)[1];
  const marked=cells(plannerUI.renderPlan(data,opts)),jabsOnly=cells(plannerUI.renderPlan({...data,weights:[],side_effects:[],feelings:[],check_ins:[],vials:[]},opts));
  assert.notEqual(marked,jabsOnly);for(const kind of ['weight','effect','checkin']){assert.ok(marked.includes(`data-log-mark="${kind}"`));assert.ok(!jabsOnly.includes(`data-log-mark="${kind}"`));}
});
test('month history merges logged entries and past occurrence states, limits to three and avoids linked duplicates',()=>{
  const data=calendarLogsFixture(),p=data.plans[0];
  p.dates=['2030-03-10','2030-03-11','2030-03-12','2030-03-13','2030-03-18'];
  data.occurrence_overrides=[{plan_id:p.id,original_date:'2030-03-11',scheduled_at:'2030-03-12T16:00:00Z',status:'planned'},{plan_id:p.id,original_date:'2030-03-13',status:'skipped',scheduled_at:null},{plan_id:p.id,original_date:'2030-03-18',status:'done',logged_jab_id:data.jabs[0].id,scheduled_at:null}];
  const entries=logs.monthLogEntries(data,'2030-03',opts),planned=entries.filter(r=>r.kind==='occurrence');
  assert.ok(planned.some(r=>r.item.moved));assert.ok(planned.some(r=>r.item.status==='skipped'));assert.ok(planned.some(r=>r.day<'2030-03-14'));assert.ok(planned.every(r=>r.at<=FIXTURE_NOW));
  assert.ok(!planned.some(r=>r.item.status==='done'));
  for(let i=1;i<entries.length;i++)assert.ok(entries[i-1].day>=entries[i].day);
  const short=plannerUI.renderMonthEntries(data,'2030-03',opts),full=plannerUI.renderMonthEntries(data,'2030-03',{...opts,showAll:true});
  assert.equal(rowCount(short),3);assert.match(short,/data-see-logs="2030-03-31">All March entries/);assert.equal(full,short);
  for(const label of ['Moved','Skipped','Not logged'])assert.ok(entries.map(row=>logsUI.renderLogRow(data,row,opts)).join('').includes(label));assert.doesNotMatch(full,/>Planned</);
  assert.match(plannerUI.renderMonthEntries(empty(),'2030-03',opts),/Nothing yet in March\. See Upcoming and the calendar for planned doses\./);
});
test('R4 month boundaries use Settings instants across DST and extreme offsets',()=>{
  for(const [zone,start,end] of [['Europe/Copenhagen','2030-02-28T23:00:00Z','2030-03-31T22:00:00Z'],['Pacific/Kiritimati','2030-02-28T10:00:00Z','2030-03-31T10:00:00Z'],['America/St_Johns','2030-03-01T03:30:00Z','2030-04-01T02:30:00Z']]){
    const data=empty();data.settings.timezone=zone;
    data.weights=[['before',Date.parse(start)-1],['start',Date.parse(start)],['last',Date.parse(end)-1],['after',Date.parse(end)]].map(([id,at])=>({id,occurred_at:new Date(at).toISOString(),kg:80}));
    assert.deepEqual(logs.monthLogEntries(data,'2030-03',{now:Date.parse(end)}).map(r=>r.id),['last','start'],zone);
  }
  const data=empty();data.settings.timezone='UTC';
  data.plans=[{...calendarLogsFixture().plans[0],timezone:'Pacific/Kiritimati',start_date:'2030-02-28',local_time:'00:30',dates:['2030-02-28','2030-03-01']}];
  data.occurrence_overrides=[{plan_id:data.plans[0].id,original_date:'2030-02-28',scheduled_at:'2030-03-01T00:00:00Z',status:'planned'}];
  const rows=logs.monthLogEntries(data,'2030-03',opts);assert.equal(rows.length,1);assert.equal(rows[0].item.original_date,'2030-02-28');assert.equal(rows[0].day,'2030-03-01');
});
test('R5 choice labels include instant-specific positive, negative, half-hour, 45-minute and zero offsets',()=>{
  const winter=Date.parse('2030-01-10T12:00Z'),summer=Date.parse('2030-07-10T12:00Z');
  for(const [zone,expected]of [['UTC','UTC'],['Europe/Copenhagen','UTC+1'],['America/St_Johns','UTC-3:30'],['Asia/Kolkata','UTC+5:30'],['Asia/Kathmandu','UTC+5:45'],['Pacific/Chatham','UTC+13:45'],['America/New_York','UTC-5']])assert.equal(entryTime.utcOffset(winter,zone),expected);
  assert.equal(entryTime.zoneOptionLabel('Europe/Copenhagen',winter),'Copenhagen, CET (UTC+1)');
  assert.equal(entryTime.zoneOptionLabel('Europe/Copenhagen',summer),'Copenhagen, CEST (UTC+2)');
  for(const [at,label]of [['2030-10-27T00:30Z','CEST (UTC+2)'],['2030-10-27T01:30Z','CET (UTC+1)']])assert.ok(entryTime.zoneOptionLabel('Europe/Copenhagen',Date.parse(at)).endsWith(label));
  const data=calendarLogsFixture();assert.match(render.renderSettings(data,{now:summer}),/value="Europe\/Copenhagen" selected>Copenhagen, CEST \(UTC\+2\)/);
  const row={...data.jabs[0],occurred_at:'2030-10-27T01:30:42.123Z',timezone:'Europe/Copenhagen'};
  assert.match(logsUI.renderEntryZoneForm('jab',data,row,winter),/value="Europe\/Copenhagen" selected>Copenhagen, CET \(UTC\+1\)/);
  assert.match(entryTime.entryStamp(row,data.settings,'jab'),/>CET<\/button>/);assert.doesNotMatch(entryTime.entryStamp(row,data.settings,'jab'),/UTC\+/);
});
test('R5 live zone chooser refreshes options and short label when repeated-hour answer changes',()=>{
  const fields={date:{value:'2030-10-27'},time:{value:'02:30'},timezone:{value:'Europe/Copenhagen',innerHTML:'',focus(){}},fold:{value:'reject'}},events={};
  const picker={hidden:false},label={textContent:'',setAttribute(){}},question={innerHTML:''};
  const form={querySelector:s=>s.startsWith('[name=')?fields[s.match(/"([^"]+)"/)[1]]:s==='[data-zone-picker]'?picker:s==='[data-zone-toggle]'?label:s==='[data-clock-question]'?question:null,addEventListener:(type,fn)=>events[type]=fn,dispatchEvent:()=>events.input(),querySelectorAll:()=>[]};
  entryTime.bindTimeFields(form,{settings:{timezone:'Europe/Copenhagen'},original:'2030-10-27T01:30:42.123Z',now:()=>FIXTURE_NOW});
  assert.match(fields.timezone.innerHTML,/selected>Copenhagen, CET \(UTC\+1\)/);assert.equal(label.textContent,'CET (UTC+1)');
  events.click({target:{closest:()=>({dataset:{clockAnswer:'earlier'},hasAttribute:()=>false})}});
  assert.match(fields.timezone.innerHTML,/selected>Copenhagen, CEST \(UTC\+2\)/);assert.equal(label.textContent,'CEST (UTC+2)');
});

function controller(data,t,confirm=()=>true) {
  const nodes={},windows={},location={hash:'#all-entries'},requests=[];
  const element=()=>({innerHTML:'',textContent:'',dataset:{},hidden:false,listeners:{},setAttribute(){},focus(){},scrollIntoView(){},contains(){return true;},addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);},async fire(type,event){for(const fn of this.listeners[type]??[])await fn(event);},querySelector(){return null;}});
  for(const id of ['#app','#dialog-root','#message'])nodes[id]=element();
  const dialogs={};
  for(const id of ['#day-view','#jab-dialog','#log-dialog']){
    const controls=Object.fromEntries(['[type="submit"]','#planned-jab-note','#repeat-plan','#jab-error','[role="alert"]'].map(key=>[key,element()]));
    const form={...element(),values:{},querySelector:s=>controls[s]??null,querySelectorAll:()=>[]};
    dialogs[id]={...element(),form,showModal(){this.open=true;},close(){this.open=false;return this.fire('close');},querySelector:s=>s==='form'?form:s==='[data-action="close"]'?{}:element()};
  }
  nodes['#dialog-root'].contains=node=>Object.entries(dialogs).some(([id,d])=>d===node&&nodes['#dialog-root'].innerHTML.includes('id="'+id.slice(1)+'"'));
  const document={querySelector:s=>dialogs[s]?(nodes['#dialog-root'].innerHTML.includes('id="'+s.slice(1)+'"')?dialogs[s]:null):nodes[s]??null,querySelectorAll:()=>[],addEventListener(){}};
  const previous=globalThis.document;globalThis.document=document;t.after(()=>globalThis.document=previous);
  const context=createContext({...render,...dueUI,...chart,entryTime,setupUI,plannerUI,planner,logsUI,logsController,jabController,sessionUI,sourcesUI,DAY,BRAND:{name:'Peakfade'},location,document,
    window:{PeakfadeTheme:{apply(){}},addEventListener(k,fn){windows[k]=fn;}},Date:class extends Date{static now(){return FIXTURE_NOW;}},setInterval(){},clearInterval(){},setTimeout(){},clearTimeout(){},confirm,
    fetch:async(path,options)=>{requests.push({path,options});return Response.json(path==='/api/bootstrap'?structuredClone(data):{saved:true});},
  });
  installCoachHarness(context);
  runInContext(read('../public/app.js').replace(/^import .*;\n/gm,''),context);
  const click=(dataset,attributes=[])=>nodes['#app'].fire('click',{preventDefault(){},target:{closest:selector=>selector==='[data-see-logs]'?(dataset.seeLogs?{dataset}:null):{dataset,hasAttribute:name=>attributes.includes(name)}}});
  return {nodes,dialogs,requests,windows,location,click};
}
test('P8 real jab controller cancels leaving with inputs, then opens and focuses Settings sites',async t=>{
  let accept=false,asked=0,scrolled=0,focused=0;
  const h=controller(calendarLogsFixture(),t,()=>{asked++;return accept;});await new Promise(setImmediate);
  h.nodes['#injection-sites']={scrollIntoView(){scrolled++;},querySelector(){return {focus(){focused++;}};}};
  await h.click({edit:'round2-jab'});const dialog=h.dialogs['#jab-dialog'];
  dialog.form.values={dose:'0.8',notes:'Keep this'};await dialog.form.fire('input',{});
  const event={preventDefault(){},target:{closest:s=>s==='[data-manage-sites]'?{}:null}};
  await dialog.fire('click',event);assert.equal(asked,1);assert.equal(dialog.open,true);assert.equal(h.location.hash,'#all-entries');assert.equal(dialog.form.values.notes,'Keep this');
  accept=true;await dialog.fire('click',event);assert.equal(dialog.open,false);assert.equal(h.location.hash,'#settings/sites');h.windows.hashchange();
  assert.match(h.nodes['#app'].innerHTML,/<details id="injection-sites" open>/);assert.equal(scrolled,1);assert.equal(focused,1);
  assert.equal(h.requests.length,1,'Leaving a draft does not save or refetch');
});
test('R2/R3 real controller routes all five edits and calendar link to the selected day',async t=>{
  const data=calendarLogsFixture(),h=controller(data,t);await new Promise(setImmediate);
  assert.match(h.nodes['#app'].innerHTML,/<h1>All entries/);
  await h.click({edit:'round2-jab'});assert.equal(h.dialogs['#jab-dialog'].open,true);assert.match(h.nodes['#dialog-root'].innerHTML,/Edit dose/);
  for(const [kind,id,title]of [['weight','round2-weight','Edit weight'],['effect','round2-effect','Edit side effect'],['vial','synthetic-vial','Edit supply']]){
    await h.click({calendarDay:'2030-03-14'});assert.equal(h.dialogs['#day-view'].open,true);
    await h.click({logEdit:kind,id});assert.equal(h.dialogs['#day-view'].open,false);assert.equal(h.dialogs['#log-dialog'].open,true);assert.ok(h.nodes['#dialog-root'].innerHTML.includes(title));
  }
  await h.click({logEdit:'checkin',id:'legacy:2030-03-12'});assert.equal(h.dialogs['#log-dialog'].open,true);assert.match(h.nodes['#dialog-root'].innerHTML,/Edit check-in/);assert.match(h.nodes['#dialog-root'].innerHTML,/Time not set/);
  await h.click({calendarDay:'2030-03-14'});await h.click({seeLogs:'2030-03-14'});h.windows.hashchange();assert.equal(h.dialogs['#day-view'].open,false);assert.match(h.nodes['#app'].innerHTML,/id="logs-2030-03-14"/);
  assert.equal(h.requests.length,1,'Viewing and opening edits does not write or refetch');
});
test('R2/R4 real controller handles filters, calendar-day selection, batches and month navigation',async t=>{
  const data=calendarLogsFixture();data.weights=Array.from({length:50},(_,i)=>({...data.weights[0],id:'extra'+i}));
  Object.assign(data.check_ins.find(row=>row.local_date==='2030-03-14'),{hunger:'some',cravings:'strong',readiness:'ok'});
  const h=controller(data,t);await new Promise(setImmediate);assert.equal(rowCount(h.nodes['#app'].innerHTML),40);
  await h.click({},['data-logs-more']);assert.ok(rowCount(h.nodes['#app'].innerHTML)>40);
  for(const [filter]of logs.LOG_FILTERS){await h.nodes['#app'].fire('change',{target:{name:'log_filter',value:filter}});const kinds=[...h.nodes['#app'].innerHTML.matchAll(/data-log-kind="([^"]+)"/g)].map(m=>m[1]);assert.ok(kinds.length);assert.ok(filter==='all'||kinds.every(k=>k===(['feeling','hunger','cravings','readiness'].includes(filter)?'checkin':filter)));}
  await h.nodes['#app'].fire('change',{target:{name:'log_filter',value:'feeling'}});
  // 410a: a calendar day opens the day view in place; its See in All entries link jumps the list and keeps the filter.
  await h.click({logsDay:'2030-03-10'});assert.equal(h.dialogs['#day-view'].open,true);assert.equal(h.location.hash,'#all-entries');
  await h.click({seeLogs:'2030-03-10'});h.windows.hashchange();assert.equal(h.dialogs['#day-view'].open,false);assert.match(h.nodes['#app'].innerHTML,/No matching entries on 10 Mar/);assert.match(h.nodes['#app'].innerHTML,/<option value="feeling" selected>/);
  await h.click({},['data-logs-newest']);h.windows.hashchange();assert.doesNotMatch(h.nodes['#app'].innerHTML,/Nothing logged on/);
  h.location.hash='#plan';h.windows.hashchange();let html=h.nodes['#app'].innerHTML.split('<section class="month-entries">')[1].split('</section>')[0];assert.equal(rowCount(html),3);
  await h.click({seeLogs:'2030-03-31'});assert.equal(h.location.hash,'#all-entries/2030-03-31');h.windows.hashchange();assert.match(h.nodes['#app'].innerHTML,/<h1>All entries<\/h1>/);assert.match(h.nodes['#app'].innerHTML,/<option value="all" selected>/);
  await h.click({logDay:'2030-03-15'});assert.equal(h.dialogs['#day-view'].open,true);assert.match(h.nodes['#dialog-root'].innerHTML,/Log as done/);
});
test('R1-R5 and Overview previews are self-contained with mixed-history examples',()=>{
  const directory=new URL(previewName('../../preview/'),import.meta.url),names=readdirSync(directory);assert.equal(names.length,2430);
  for(const name of names){const html=readFileSync(new URL(name,directory),'utf8');assert.equal([...html.matchAll(/<h1(?:\s[^>]*)?>/g)].length,1,name);assert.doesNotMatch(html,/<script|<form\b|<link|\ssrc=|href="[#/]|\son\w+=|@import|url\(/i);assert.match(html,/Synthetic preview/);}
  assert.match(read('../../preview/all-logs-phone.html'),/class="panel logs-calendar"/);
  const menu=read('../../preview/plan-day-menu-phone.html');for(const kind of ['jab','weight','effect','checkin','vial'])assert.ok(menu.includes('data-log-kind="'+kind+'"'));
  assert.match(menu,/See in All entries/);
  const month=read('../../preview/plan-month-entries-phone.html').split('<section class="month-entries">')[1].split('</section>')[0];assert.equal(rowCount(month),3);assert.match(month,/All March entries/);
  assert.match(read('../../preview/recap-week-heavy-390-light.html'),/<h1>Recap<\/h1>/);
});
test('P2 real calendar handlers keep filter, select and scroll to exact or earlier day without changing Plan month',async t=>{
  const h=controller(calendarLogsFixture(),t);await new Promise(setImmediate);
  let scrolled=0,focused=0;
  h.nodes['#app'].querySelector=s=>s==='.log-day'?{scrollIntoView(){scrolled++;},focus(){focused++;}}:null;
  await h.nodes['#app'].fire('change',{target:{name:'log_filter',value:'weight'}});
  // 410a: the calendar day opens the day view; See in All entries in it selects and scrolls to the day.
  await h.click({logsDay:'2030-03-14'});assert.equal(h.dialogs['#day-view'].open,true);assert.equal(scrolled,0,'opening the day view leaves the list where it is');
  await h.click({seeLogs:'2030-03-14'});h.windows.hashchange();
  assert.match(h.nodes['#app'].innerHTML,/data-logs-day="2030-03-14"[^>]*aria-pressed="true"/);
  assert.match(h.nodes['#app'].innerHTML,/<option value="weight" selected>/);
  assert.equal(scrolled,1);assert.equal(focused,1);
  await h.click({logsDay:'2030-03-10'});await h.click({seeLogs:'2030-03-10'});h.windows.hashchange();
  assert.match(h.nodes['#app'].innerHTML,/No matching entries on 10 Mar\. Showing 7 Mar\./);
  assert.match(h.nodes['#app'].innerHTML,/data-logs-day="2030-03-10"[^>]*aria-pressed="true"/);
  assert.equal(scrolled,2);
  await h.click({logsMonth:'1'});assert.match(h.nodes['#app'].innerHTML,/class="month-title"[^>]*>April 2030</);
  assert.match(h.nodes['#app'].innerHTML,/<option value="weight" selected>/);
  await h.click({logsMonth:'-1'});assert.match(h.nodes['#app'].innerHTML,/class="month-title"[^>]*>March 2030</);
  h.location.hash='#plan';h.windows.hashchange();assert.match(h.nodes['#app'].innerHTML,/class="month-title"[^>]*>March 2030</);
  assert.equal(h.requests.length,1);
});

test('Coach: month picker choice moves only its own calendar and ignores out-of-range months',async t=>{
  const h=controller(calendarLogsFixture(),t);await new Promise(setImmediate);
  const html=()=>h.nodes['#app'].innerHTML;
  await h.click({pickerMonth:'2031-07',pickerFor:'logs-month'});assert.match(html(),/data-month-picker="logs-month" data-shown-month="2031-07"/);
  await h.click({pickerMonth:'1899-12',pickerFor:'logs-month'});assert.match(html(),/data-shown-month="2031-07"/);
  await h.click({pickerMonth:'2200-01',pickerFor:'logs-month'});assert.match(html(),/data-shown-month="2031-07"/);
  h.location.hash='#plan';h.windows.hashchange();assert.match(html(),/data-month-picker="month" data-shown-month="2030-03"/);
  await h.click({pickerMonth:'2030-09',pickerFor:'month'});assert.match(html(),/data-month-picker="month" data-shown-month="2030-09"/);assert.match(html(),/September 2030/);
  assert.equal(h.requests.length,1);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
