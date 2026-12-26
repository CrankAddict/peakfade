import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { MiniEvent, choose, paste, type } from './mini-dom.mjs';
import { bootApp, settle } from './amount-app.mjs';
import * as jabController from '../public/lib/jab-controller.js';
import { formZoneLabel, offsetMinutes, shortZone, zoneOptionLabel, zoneOptions } from '../public/lib/entry-time.js';
import { wallInstant } from '../public/lib/planner.js';
import { EN } from '../public/lib/i18n/en/index.js';
import { keyUIState, renderKeySettings } from '../public/lib/api-keys-ui.js';
import { newCoachState, renderCoachSettings } from '../public/lib/coach-ui.js';
import { renderConsent } from '../public/lib/oauth-consent.js';
import { renderSupplyLinkDialog } from '../public/lib/logs-ui.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';

// zone-short-1: a time zone's short name is the usual one, also for American zones (EST and EDT for New York), wherever the
// app writes one; and a planned dose names its plan's zone by it, in Log dose too, when the dose's own clock shows another
// time at the planned moment. Edit dose and a coach's dose details are in test/link-details.test.mjs. The main case: a weekly
// dose on Fridays at 17:00 in New York, and Log dose in Copenhagen on Fri 25 Dec 2026 at 22:52, eight minutes before it.
const HOME='Europe/Copenhagen',NY='America/New_York',NBSP='\u00a0';
const WINTER=Date.parse('2026-12-25T22:00:00Z'),SUMMER=Date.parse('2026-06-26T21:00:00Z');
const iso=value=>new Date(value).toISOString(),plain=text=>(text??'').replace(/\s+/g,' ').trim(),source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const british=(at,zone)=>new Intl.DateTimeFormat('en-GB',{timeZone:zone,timeZoneName:'short'}).formatToParts(new Date(at)).find(p=>p.type==='timeZoneName').value;
const ZONES=['UTC',...Intl.supportedValuesOf('timeZone')],isOffset=name=>/^GMT[+-]\d/.test(name);

test('short names: British English first, then US English, and an offset when neither has a name',()=>{
  for(const [zone,winter,summer] of [[HOME,'CET','CEST'],['Europe/London','GMT','BST'],['Europe/Lisbon','WET','WEST'],['Europe/Athens','EET','EEST'],['UTC','UTC','UTC'],
    [NY,'EST','EDT'],['America/Toronto','EST','EDT'],['America/Chicago','CST','CDT'],['America/Denver','MST','MDT'],['America/Phoenix','MST','MST'],['America/Los_Angeles','PST','PDT'],['America/Anchorage','AKST','AKDT'],['Pacific/Honolulu','HST','HST'],['America/Halifax','AST','ADT'],
    ['Asia/Tokyo','GMT+9','GMT+9'],['Asia/Kolkata','GMT+5:30','GMT+5:30'],['America/Argentina/Buenos_Aires','GMT-3','GMT-3'],['Australia/Sydney','GMT+11','GMT+10']])
    assert.deepEqual([shortZone(WINTER,zone),shortZone(SUMMER,zone)],[winter,summer],zone);
  // The moment decides, to the minute the clocks change.
  assert.deepEqual(['2026-11-01T05:59:00Z','2026-11-01T06:00:00Z'].map(at=>shortZone(Date.parse(at),NY)),['EDT','EST']);
});
test('every zone of the device: a British name stays, only an offset can become a name, and no name stands for two offsets',()=>{
  const offsets=new Map();
  for(let month=0;month<12;month++)for(const zone of ZONES){
    const at=Date.UTC(2026,month,15,12),name=shortZone(at,zone),before=british(at,zone);
    if(!isOffset(before))assert.equal(name,before,zone);else if(name!==before)assert.match(name,/^[A-Z]{2,5}$/,zone);
    if(!offsets.has(name))offsets.set(name,new Set());offsets.get(name).add(offsetMinutes(at,zone));
  }
  // So when two clocks differ the names differ, and a planned time never gets the name of the clock beside it.
  for(const [name,found] of offsets)assert.equal(found.size,1,`${name}: ${[...found]}`);
  assert.ok(offsets.has('EST')&&offsets.has('GMT+9'));
});
test('the zone button and the zone list',()=>{
  const label=(at,zone)=>[formZoneLabel(at,zone),zoneOptionLabel(zone,at)];
  assert.deepEqual(label(WINTER,NY),['EST (UTC-5)','New York, EST (UTC-5)']);assert.deepEqual(label(SUMMER,NY),['EDT (UTC-4)','New York, EDT (UTC-4)']);
  for(const [at,zone,button,option] of [[WINTER,HOME,'CET (UTC+1)','Copenhagen, CET (UTC+1)'],[SUMMER,HOME,'CEST (UTC+2)','Copenhagen, CEST (UTC+2)'],[WINTER,'Europe/London','UTC','London (UTC)'],[SUMMER,'Europe/London','BST (UTC+1)','London, BST (UTC+1)'],
    [WINTER,'Asia/Tokyo','UTC+9','Tokyo (UTC+9)'],[WINTER,'UTC','UTC','UTC']])assert.deepEqual(label(at,zone),[button,option],zone);
  const list=zoneOptions(NY,WINTER),values=[...list.matchAll(/<option value="([^"]+)"/g)].map(m=>m[1]);
  assert.ok(list.includes('<option value="America/New_York" selected>New York, EST (UTC-5)</option>'));assert.ok(list.includes('<option value="Asia/Tokyo">Tokyo (UTC+9)</option>'));
  assert.equal(new Set(values).size,values.length);assert.ok(ZONES.every(zone=>values.includes(zone)));
});

// The person's own app with one plan. now: the moment they open Log dose. seed: after the plan is made, five days before
// its first planned dose; made.at is that dose's address.
const PLAN={medication_id:'tirzepatide',rule:'interval',interval_days:7,local_time:'17:00',timezone:NY,start_date:'2026-12-25',dose:2.5};
async function boot(t,{now='2026-12-25T21:52:20Z',plan={},settings={},seed=async()=>{},hash='#jabs'}={}) {
  const made={plan:{...PLAN,...plan}};made.slot=wallInstant(made.plan.start_date,made.plan.local_time,made.plan.timezone);let clock=Date.parse(now);
  const h=await bootApp(t,{now:clock,hash,app:{now:()=>clock},seed:async s=>{
    const ok=async(...args)=>{const r=await s.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},open=clock;
    if(Object.keys(settings).length)await ok('settings','PUT',{timezone:HOME,time_format:'24',weight_unit:'kg',...settings});
    clock=made.slot-5*86400000;made.id=(await ok('plans','POST',made.plan)).id;made.at=`occurrences/${made.id}:${made.plan.start_date}`;
    await seed({ok,made,set:value=>{clock=value;}});clock=open;
  }});
  return Object.assign(h,{made,
    async log({date=now.slice(0,10),time='22:52',zone=null}={}) {
      h.$('[data-action="log"]').click();await settle();
      const form=h.$('#jab-form'),field=name=>h.$(`[name="${name}"]`,form),host=()=>h.$('#planned-dose-field',form),inputs=kind=>form.querySelectorAll(`input[type="${kind}"]`).filter(i=>i.name==='planned_dose'),said=i=>plain(i.closest('label').textContent);
      const l={form,field,host,
        async set(name,value){(['date','time'].includes(name)?paste:type)(field(name),value);field(name).dispatchEvent(new MiniEvent('change',{bubbles:true}));await settle();},
        async zone(value){choose(field('timezone'),value);await settle();},
        box(){const box=inputs('checkbox')[0];return box?[said(box),box.checked]:null;},
        choices(){return inputs('radio').length?inputs('radio').map(i=>[said(i),i.checked]):null;},
        // A browser clears the other choices of a group by itself; this small DOM does not.
        async pick(i){const all=inputs('radio').length?inputs('radio'):inputs('checkbox');for(const other of all)other.checked=false;all[i].checked=true;all[i].focus();for(const event of ['input','change'])all[i].dispatchEvent(new MiniEvent(event,{bubbles:true}));await settle();return all[i];},
        async save(){const from=h.writes().length;h.$('[type="submit"],button.primary',form).click();await settle();return h.writes().slice(from).map(r=>[r.method,r.path,r.body,r.status]);}};
      choose(field('medication_id'),'tirzepatide');await settle();if(zone)await l.zone(zone);await l.set('date',date);await l.set('time',time);await l.set('dose','2.5');return l;
    }});
}
const MINE='This is my planned dose for ',NONE='None of these',WHEN='Fri 25 Dec · 17:00 EST',JUNE={start_date:'2026-06-26'},IN_JUNE={now:'2026-06-26T20:52:20Z',plan:JUNE};

test('Log dose with one planned dose names the plan’s zone, by its name at the planned moment',async t=>{
  const h=await boot(t),l=await h.log();assert.deepEqual(l.box(),[MINE+WHEN,true]);assert.equal(l.choices(),null);
  assert.equal(h.$('[data-zone-toggle]',l.form).textContent,'CET (UTC+1)','the clock of the time that is entered');assert.deepEqual(h.writes(),[]);
  const summer=await (await boot(t,IN_JUNE)).log();assert.deepEqual(summer.box(),[MINE+'Fri 26 Jun · 17:00 EDT',true]);
  // Other plans, seen from another zone chosen in the window: a European name, UTC and an offset.
  for(const [timezone,name] of [[HOME,'CET'],['UTC','UTC'],['Asia/Tokyo','GMT+9']]){
    const slot=wallInstant('2026-12-25','17:00',timezone),there=await (await boot(t,{now:iso(slot-480000),plan:{timezone}})).log({zone:NY,...local(slot-480000,NY)});assert.deepEqual(there.box(),[`${MINE}Fri 25 Dec · 17:00 ${name}`,true],timezone);
  }
  const cest=wallInstant('2026-06-26','17:00',HOME),away=await (await boot(t,{now:iso(cest-480000),plan:{...JUNE,timezone:HOME}})).log({zone:NY,...local(cest-480000,NY)});assert.deepEqual(away.box(),[MINE+'Fri 26 Jun · 17:00 CEST',true]);
});
// A moment as Log dose's date and time fields have it in a zone.
function local(at,zone) {
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at)).map(v=>[v.type,v.value]));
  return {date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute}`};
}
test('the same clock at the planned moment, also under another zone name: the words and the markup of before',async t=>{
  // [plan, the zone chosen for the dose, when]. Oslo has Copenhagen's names too; Chicago's CDT and Cancun's EST are one clock.
  const winter={},summer=JUNE;
  for(const [timezone,zone,part,day] of [[HOME,HOME,winter,'Fri 25 Dec'],['Europe/Oslo',HOME,winter,'Fri 25 Dec'],[NY,'America/Toronto',winter,'Fri 25 Dec'],['UTC','Europe/London',winter,'Fri 25 Dec'],['America/Denver','America/Phoenix',winter,'Fri 25 Dec'],['America/Cancun','America/Chicago',summer,'Fri 26 Jun']]){
    const slot=wallInstant(part.start_date??PLAN.start_date,'17:00',timezone),h=await boot(t,{now:iso(slot-480000),plan:{timezone,...part}}),l=await h.log({zone,...local(slot-480000,zone)});
    assert.deepEqual(l.box(),[`${MINE}${day} · 17:00`,true],`${timezone} beside ${zone}`);
    assert.equal(l.host().outerHTML,`<label class="supply-jab-choice" id="planned-dose-field" data-planned-key="${l.host().getAttribute('data-planned-key').replaceAll('"','&quot;')}"><input type="checkbox" name="planned_dose" value="${h.made.id}:${h.made.plan.start_date}" data-scheduled-at="${iso(h.made.slot)}" checked><span>${MINE}${day} · 17:00</span></label>`);
  }
});
test('zones that differ only part of the year: named in that part, each choice by its own planned moment',async t=>{
  for(const [timezone,zone,name] of [['America/Denver','America/Phoenix','MDT'],['America/Phoenix','America/Denver','MST'],['Europe/London','UTC','BST']]){
    const slot=wallInstant('2026-06-26','17:00',timezone),l=await (await boot(t,{now:iso(slot-480000),plan:{timezone,...JUNE}})).log({zone,...local(slot-480000,zone)});assert.deepEqual(l.box(),[`${MINE}Fri 26 Jun · 17:00 ${name}`,true],timezone);
  }
  // Denver's clocks went back on Sun 1 Nov 2026, between the two planned doses.
  const slot=wallInstant('2026-11-06','17:00','America/Phoenix'),h=await boot(t,{now:iso(slot-480000),plan:{timezone:'America/Phoenix',start_date:'2026-10-30'}}),l=await h.log({zone:'America/Denver',...local(slot-480000,'America/Denver')});
  assert.deepEqual(l.choices(),[['Fri 30 Oct · 17:00 MST',false],['Fri 6 Nov · 17:00',false],[NONE,true]]);
});
test('the 12-hour clock, and a moved planned dose with its current day and time',async t=>{
  const twelve=await (await boot(t,{settings:{time_format:'12'}})).log();assert.deepEqual(twelve.box(),[MINE+'Fri 25 Dec · 5:00 pm EST',true]);
  const move=async({ok,made})=>{await ok(made.at,'PUT',{action:'move',date:'2026-12-26',time:'09:30'});};
  const h=await boot(t,{seed:move}),l=await h.log();assert.deepEqual(l.box(),[MINE+'Sat 26 Dec · 09:30 EST',true]);
  const at=iso(wallInstant('2026-12-26','09:30',NY)),[[method,path,body,status]]=await l.save();assert.deepEqual([method,path,body.scheduled_at,status],['POST',h.made.at,at,201]);
});
// Two Fridays: last week's dose is not answered yet.
const TWO={plan:{start_date:'2026-12-18'}},LAST='Fri 18 Dec · 17:00',NEXT='Fri 25 Dec · 17:00';
test('Log dose with a choice names each planned dose’s zone; the question and None of these stay as they are',async t=>{
  const h=await boot(t,TWO),l=await h.log();assert.deepEqual(l.choices(),[[LAST+' EST',false],[NEXT+' EST',false],[NONE,true]]);assert.equal(l.box(),null);
  assert.equal(h.$('legend',l.host()).textContent,'Which planned dose is this?');
  // The clocks agree: to the letter as before.
  await l.zone(NY);await l.set('time','16:52');const at=date=>iso(wallInstant(date,'17:00',NY)),id=date=>`${h.made.id}:${date}`,option=(attributes,text)=>`<label class="supply-jab-choice"><input type="radio" name="planned_dose" ${attributes}><span>${text}</span></label>`;
  const data=(await h.call('bootstrap')).data,dose=jabController.plannedDose(data,{medication_id:'tirzepatide',date:'2026-12-25',time:'16:52',timezone:NY},Date.parse('2026-12-25T21:52:20Z'));
  assert.equal(jabController.plannedDoseHTML(data,dose,WINTER,NY),`<fieldset id="planned-dose-field" data-planned-key="${JSON.stringify(dose.choices.map(o=>[o.id,o.scheduled_at])).replaceAll('"','&quot;')}"><legend>Which planned dose is this?</legend>${option(`value="${id('2026-12-18')}" data-scheduled-at="${at('2026-12-18')}"`,LAST)}${option(`value="${id('2026-12-25')}" data-scheduled-at="${at('2026-12-25')}"`,NEXT)}${option('value="" checked',NONE)}</fieldset>`);
  assert.deepEqual(l.choices(),[[LAST,false],[NEXT,false],[NONE,true]]);
});
test('the zone changed in Log dose: the words follow, and the person’s choice, the focus and the field itself stay',async t=>{
  // 16:40 is before now in both zones, and nearest to the same two planned doses.
  const h=await boot(t,TWO),l=await h.log({time:'16:40'}),field=l.host(),chosen=await l.pick(0);assert.deepEqual(l.choices(),[[LAST+' EST',true],[NEXT+' EST',false],[NONE,false]]);
  await l.zone(NY);assert.deepEqual(l.choices(),[[LAST,true],[NEXT,false],[NONE,false]],'New York’s own clock');
  chosen.focus();await l.zone('America/Toronto');assert.deepEqual(l.choices(),[[LAST,true],[NEXT,false],[NONE,false]]);await l.zone('Europe/Oslo');assert.deepEqual(l.choices(),[[LAST+' EST',true],[NEXT+' EST',false],[NONE,false]]);
  assert.equal(l.host(),field,'the same field');assert.equal(l.host().querySelectorAll('input')[0],chosen);
  assert.deepEqual(h.writes(),[],'choosing asks the server nothing');
  const [[method,path,body,status],...more]=await l.save();assert.deepEqual([method,path,body.scheduled_at,body.jab.timezone,status,more],['POST',`occurrences/${h.made.id}:2026-12-18`,iso(wallInstant('2026-12-18','17:00',NY)),'Europe/Oslo',201,[]]);
});
test('the zone changed in Log dose: the tick stays while the entered moment is the same',async t=>{
  // New York and Cancun have the same clock from 1 Nov 2026, not on Fri 30 Oct. The dose of that Friday is still open on the Sunday.
  const h=await boot(t,{now:'2026-11-01T18:00:00Z',plan:{start_date:'2026-10-30'}}),l=await h.log({zone:'America/Cancun',time:'12:30'});assert.deepEqual(l.box(),[MINE+'Fri 30 Oct · 17:00 EDT',true]);
  const box=h.$('input',l.host());box.checked=false;box.dispatchEvent(new MiniEvent('change',{bubbles:true}));await settle();
  await l.zone(NY);assert.deepEqual(l.box(),[MINE+'Fri 30 Oct · 17:00',false]);await l.zone('America/Cancun');assert.deepEqual(l.box(),[MINE+'Fri 30 Oct · 17:00 EDT',false]);
  await l.pick(0);await l.zone(NY);assert.deepEqual(l.box(),[MINE+'Fri 30 Oct · 17:00',true]);assert.equal(h.$('input',l.host()),box,'the same checkbox');
  // Without a time there is no moment yet: not ticked in advance, and a tick stays through any zone.
  const empty=await boot(t,{now:'2026-12-26T12:00:00Z'}),e=await empty.log({time:'12:30'});await e.set('time','');assert.deepEqual(e.box(),[MINE+WHEN,false]);
  await e.pick(0);await e.zone(NY);assert.deepEqual(e.box(),[MINE+'Fri 25 Dec · 17:00',true]);await e.zone('Asia/Tokyo');assert.deepEqual(e.box(),[MINE+WHEN,true]);
  // Another zone makes the entered time another moment: the checkbox starts again as it does for another time, as before.
  const moved=await boot(t),m=await moved.log({time:'16:40'}),tick=moved.$('input',m.host());tick.checked=false;tick.dispatchEvent(new MiniEvent('change',{bubbles:true}));await settle();
  assert.deepEqual(m.box(),[MINE+WHEN,false]);await m.zone(NY);assert.deepEqual(m.box(),[MINE+'Fri 25 Dec · 17:00',true]);
});
test('saving from Log dose sends the same request, whether the zone is named or not',async t=>{
  const sent=[];
  for(const [zone,time] of [[HOME,'22:52'],[NY,'16:52']]){
    const h=await boot(t),l=await h.log({zone,time});assert.equal(l.box()[0].endsWith(' EST'),zone===HOME);
    const [[method,path,body,status],...more]=await l.save();assert.deepEqual([method,path,status,more],['POST',h.made.at,201,[]]);sent.push({...body,jab:{...body.jab,timezone:null}});
  }
  assert.deepEqual(sent[0],sent[1]);assert.equal(sent[0].scheduled_at,iso(WINTER));assert.equal(sent[0].jab.occurred_at,'2026-12-25T21:52:00.000Z');
});

// Every page with a zone name on it, for an account in New York and for the same one in Copenhagen.
test('every page of the app says EST for New York, and CET for Copenhagen as before',async t=>{
  const PAGES=['#home','#jabs','#wellness','#all-entries','#vials','#plan','#recap','#report','#settings','#settings/connections','#settings/reminders'],found={};
  for(const [timezone,name] of [[NY,'EST'],[HOME,'CET']]){
    const at=(date,time)=>wallInstant(date,time,timezone),h=await boot(t,{hash:'#home',now:iso(at('2026-12-26','12:00')),plan:{timezone},settings:{timezone},seed:async({ok,set})=>{
      const jab=async(date,time)=>{set(at(date,time));await ok('jabs','POST',{medication_id:'tirzepatide',occurred_at:iso(at(date,time)),timezone,dose:2.5,site_id:null,notes:''});};await jab('2026-12-21','08:00');
      set(at('2026-12-26','07:00'));await ok('weights','POST',{date:'2026-12-26',occurred_at:iso(at('2026-12-26','06:30')),timezone,kg:80,notes:'',source:'manual'});await ok('check-ins','POST',{request_id:'5d6f0c1e-0b52-4d6b-9f0f-2d6f0a7c9e11',mode:'quick',readiness:'ok'});
    }});
    for(const page of PAGES){
      // Settings' own list of all zones is the list tested above.
      await h.go(page);const text=plain(h.$('#app').innerHTML.replace(/<select name="timezone">[\s\S]*?<\/select>/g,'').replace(/<[^>]+>/g,' '));assert.doesNotMatch(text,timezone===NY?/GMT-\d|\bCET\b/:/GMT\+\d|\bEST\b/,`${page} in ${timezone}`);
      (found[page]??=[]).push(text.split(new RegExp(`\\b${name}\\b`)).length-1);
    }
  }
  // As many names on each page in both, and there is one wherever the app writes one.
  for(const [page,[ny,home]] of Object.entries(found))assert.equal(ny,home,page);
  for(const page of ['#home','#jabs','#wellness','#all-entries','#plan','#report'])assert.ok(found[page][0]>0,page);
});
test('the pages that take their zone from the account or a dose, drawn by themselves: American names, European ones unchanged',()=>{
  const settings=timezone=>({timezone,time_format:'24',weight_unit:'kg'}),link={id:'i1',email:'sample@example.test',state:'pending',shared_name:'Sample',private_label:'',can_plan:0,email_state:'sent',expires_at:WINTER};
  const jab={id:'j1',substance_id:'tirzepatide',brand_id:'tirzepatide',custom_id:null,occurred_at:iso(WINTER),dose:2.5,site_id:null,notes:'',vial_id:null,used_supply_ids:[]},supply={id:'v1',type:'Pen',name:'Sample pen',brand_id:'tirzepatide',substance_id:'tirzepatide',custom_id:null,total_mg:10,total_ml:2,active:1,created_at:iso(WINTER-9*86400000)};
  const drawn=(timezone,at)=>({
    'API keys':renderKeySettings(keyUIState({grants:[],usage:{reset_at:at,used:0,remaining:2000},counters:{minute:0,hour:0},available_people:[]}),settings(timezone),{now:at}),
    Coaching:renderCoachSettings({...newCoachState(),loaded:true,invites:[{...link,expires_at:at}]},settings(timezone),{now:at-86400000}),
    'AI approval':renderConsent({client_label:'Sample app',client_host:'example.test',redirect_host:'example.test',scopes:['peakfade:read'],timezone,now:at}),
    'Link earlier doses':renderSupplyLinkDialog({settings:settings(HOME),choices:[{id:'tirzepatide',name:'Tirzepatide',substance_id:'tirzepatide',route:'Injection'}],medications:[],sites:[],plans:[],vials:[supply],jabs:[{...jab,occurred_at:iso(at),timezone}]},supply,{now:at+86400000,selectedIds:[]}),
  });
  for(const [timezone,at,name] of [[NY,WINTER,'EST'],[NY,SUMMER,'EDT'],[HOME,WINTER,'CET'],[HOME,SUMMER,'CEST'],['Asia/Tokyo',WINTER,'GMT+9']])
    for(const [page,html] of Object.entries(drawn(timezone,at))){
      // A zone choice writes an offset as UTC+9 alone.
      const choice=['API keys','AI approval'].includes(page);assert.ok(plain(html.replace(/<[^>]+>/g,' ')).includes(choice&&name==='GMT+9'?'Tokyo (UTC+9)':choice?`${timezone===NY?'New York':'Copenhagen'}, ${name} (`:name),`${page}: ${name}`);
      if(timezone!=='Asia/Tokyo')assert.doesNotMatch(html,/GMT[+-]\d/,page);
    }
});

test('no place name is left for a planned dose’s zone: the text and the code that wrote it are gone',()=>{
  assert.equal('common.time.atPlace' in EN,false);
  const files=readdirSync(new URL('../public/',import.meta.url),{recursive:true}).filter(name=>name.endsWith('.js'));assert.ok(files.length>60);
  for(const name of files)assert.equal(/time\.atPlace|New York time/.test(source('public/'+name)),false,name);
  assert.equal(/planClock|utcOffset|readableZone\(o\./.test(source('public/lib/jab-controller.js')),false);
});
test('zone-short-1 shell and wiring: the version, no new shell file, nothing asked for or kept',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);
  for(const file of ['entry-time.js'])assert.doesNotMatch(source('public/lib/'+file),/fetch\(|[lL]ocalStorage|sessionStorage|document\.cookie/,file);
});
test('zone-short-1 review pages: one h1, no script, form or vh units, the texts, in both themes',async()=>{
  const {ZONE_SHORT_PAGES}=await import('../scripts/zone-short-previews.mjs');assert.deepEqual(ZONE_SHORT_PAGES,['01-log-dose-zone','02-log-dose-zone-choice-dark','03-edit-dose-zone-short']);
  const texts=[[`<span>${MINE}${WHEN}</span>`,'>CET (UTC+1)</button>'],[`<span>${LAST} EST</span>`,`<span>${NEXT} EST</span>`,`<span>${NONE}</span>`,'<legend>Which planned dose is this?</legend>'],['<p class="fine">Counts as your planned dose for Fri 25 Dec · 17:00 CET (planned medicine: Tirzepatide)</p>','>EST (UTC-5)</button>']];
  ZONE_SHORT_PAGES.forEach((name,i)=>{
    const file=new URL(`../../previews/${name}.html`,import.meta.url);assert.ok(existsSync(file),name+': run scripts/preview.mjs first');
    const html=readFileSync(file,'utf8');assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.ok(html.includes(`<html lang="en" data-theme="${i===1?'dark':'light'}">`),name);assert.ok(html.includes('--preview-width:1440px'),'fills the window it is looked at in');
    assert.doesNotMatch(html,/<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    const body=html.split('<body>')[1],ids=[...body.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name+' duplicate id');
    assert.match(body,/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · Fri 25 Dec 2026, /);
    for(const text of texts[i])assert.ok(body.includes(text),`${name}: ${text}`);assert.doesNotMatch(body,/GMT-\d|New York time/,name);
  });
});
