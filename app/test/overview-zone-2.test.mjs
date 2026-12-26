import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { MiniEvent, choose, paste } from './mini-dom.mjs';
import { bootApp, settle } from './amount-app.mjs';
import * as plannerUI from '../public/lib/planner-ui.js';
import { renderChart } from '../public/lib/chart.js';
import { renderDueCard } from '../public/lib/due-ui.js';
import { expandDoses } from '../public/lib/composition.js';
import { phaseAt } from '../public/lib/phases.js';
import { wallInstant } from '../public/lib/planner.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';

// overview-zone-2: four more dose times on Overview name their time zone where another clock shows another time: the next
// dose in All phases and the title of a dose's dot in the level graph (both on the account's clock), and the next dose of a
// medicine without a level and the line after Taken or Not taken (both on the plan's clock). And after "Yes, that was it" the
// line follows the dose when it is changed in Edit dose. The real app.js, its modules, the server and a database.
const HOME='Europe/Copenhagen',NY='America/New_York',TOKYO='Asia/Tokyo',MIN=60000,DAY=86400000,NBSP='\u00a0';
const iso=value=>new Date(value).toISOString(),plain=text=>(text??'').replace(/\s+/g,' ').trim();
const ROLES=[['Read only',0],['Planning coach',1]];

// The person's account with plans on one clock, seen at 17:05 on it on the plans' first day: weekly tirzepatide at 17:00,
// logged at 17:02 and counted as the planned dose, and a daily tablet without a level at 17:00, not answered yet.
// zone: of the plans. dose: the zone the dose is logged with, null for an older dose without a saved one. logged: minutes
// from the planned time to the logged dose. after: to now. coach: a coach's role; the coach's own app is set to Tokyo.
async function boot(t,{zone=NY,dose=zone,date='2026-12-25',settings={},coach=null,medicine='tirzepatide',amount=2.5,logged=2,linked=true,tablet=true,after=5,seed=async()=>{}}={}) {
  const slot=wallInstant(date,'17:00',zone),now=slot+after*MIN,made={slot,at:slot+logged*MIN},time={now};let clock=now,link;
  const plan={rule:'interval',interval_days:7,local_time:'17:00',timezone:zone,start_date:date,medication_id:medicine,dose:amount};
  // The app redraws the page once a dialog is closed: it watches the dialogs, which is said here by calling its observers.
  const observers=new Set();globalThis.MutationObserver=class{constructor(fn){this.fn=fn;}observe(){observers.add(this.fn);}disconnect(){observers.delete(this.fn);}};t.after(()=>{delete globalThis.MutationObserver;});
  const h=await bootApp(t,{now,coach:coach!==null,hash:'#home',app:{now:()=>clock},seed:async s=>{
    const ok=async(...args)=>{const r=await s.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;};
    if(coach!==null)await ok('setup','POST',{timezone:TOKYO,time_format:'12',weight_unit:'kg',skip:true},{user:'coach'});
    if(Object.keys(settings).length)await ok('settings','PUT',{timezone:HOME,time_format:'24',weight_unit:'kg',...settings});
    clock=slot-5*DAY;made.plan=(await ok('plans','POST',plan)).id;
    if(tablet){
      await ok('medications','POST',{name:'Daily tablet',route:'By mouth',halfLife:null,tmax:null,F:null});made.tablet=(await ok('bootstrap')).choices.find(m=>m.name==='Daily tablet').id;
      made.tabletPlan=(await ok('plans','POST',{...plan,interval_days:1,medication_id:made.tablet,dose:9})).id;
    }
    await seed({ok,made,plan});
    clock=made.at;const jab={medication_id:medicine,occurred_at:iso(clock),timezone:dose??HOME,dose:amount,site_id:null,notes:''};
    made.dose=linked?(await ok(`occurrences/${made.plan}:${date}`,'POST',{jab,scheduled_at:iso(slot)})).logged_jab_id:(await ok('jabs','POST',jab)).id;
    if(dose===null)s.DB.sqlite.prepare('UPDATE jabs SET timezone=NULL WHERE id=?').run(made.dose);
    clock=now;if(coach===null)return;
    const uid=email=>s.DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(email).user_id;link=crypto.randomUUID();
    s.DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(link,uid('owner@example.test'),uid('coach@example.test'),'Sample person','',coach,'K4P8','WXYZ',now);
  }});
  const all=(selector,host=h.document)=>host.querySelectorAll(selector),card=()=>h.$('#due-card-slot'),text=selector=>plain(h.$(selector,card())?.textContent)||null;
  Object.assign(h,{made,time,
    ok:async(...args)=>{const r=await h.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},
    // The next dose in All phases of each medicine, the titles of the graph's dots, and the next dose of the tablet.
    places:()=>({next:all('.all-phases li').filter(li=>/^Next planned dose/.test(plain(li.textContent))).map(li=>plain(h.$('time',li).textContent)),
      dots:all('#chart title').map(n=>plain(n.textContent)),usage:plain(h.$('.usage-medicines a')?.textContent)||null}),
    line:()=>text('.due-confirmation p'),asked:()=>text('.due-match'),
    async press(selector){const from=h.requests.length;h.$(selector,card()).click();await settle();return h.requests.slice(from).map(r=>[r.method,r.path,r.body,r.status]);},
    // Change fields of the logged dose in Edit dose and save: opened from the day in Overview's Last 7 days, or with
    // entries from All entries and back to Overview afterwards.
    async edit(fields,{remove=false,entries=false}={}){
      const from=h.writes().length;if(entries)await h.go('#all-entries');else{all('[data-day-view]').find(b=>b.dataset.dayView===date).click();await settle();}
      all(`${entries?'':'#day-view '}[data-edit]`).find(b=>b.dataset.edit===made.dose).click();await settle();const form=h.$('#jab-form');
      if(remove){h.$('[data-remove-link]',form).click();await settle();h.$('#jab-dialog').close();for(const fn of [...observers])fn();await settle();}
      else{
        for(const [name,value] of Object.entries(fields)){const field=h.$(`[name="${name}"]`,form);if(['date','time'].includes(name)){paste(field,value);field.dispatchEvent(new MiniEvent('change',{bubbles:true}));}else choose(field,value);await settle();}
        h.$('button.primary',form).click();await settle();
      }
      if(entries)await h.go('#home');assert.equal(h.location.hash,'#home');return h.writes().slice(from).map(r=>[r.method,r.path,r.status]);
    }});
  if(coach!==null){h.$('#app').insertAdjacentHTML('beforeend',`<button type="button" data-view-select="coach:${link}">Open</button>`);h.$('[data-view-select]').click();await settle(120);}
  return h;
}
// The five times of one account: the next dose in All phases, the dots of the logged and the planned dose, the next tablet,
// and the line after answering today's tablet with Not taken.
const places=([next,logged,planned,usage])=>({next:[next],dots:[`Tirzepatide: 2.5 mg, ${logged}`,`Planned: Tirzepatide, 2.5 mg, ${planned}`],usage:`Next dose: 9 mg · ${usage}`});
async function check(t,options,times,label) {
  const h=await boot(t,options);assert.deepEqual(h.places(),places(times),label);
  await h.press('[data-due-action="skip"]');assert.equal(h.line(),`Daily tablet · Not taken · ${times[4]}`,label);return h;
}

test('a plan in New York and an account in Copenhagen: each time names the clock it is on, and only the dose times do',async t=>{
  const h=await check(t,{},['Fri 1 Jan 2027, 23:00 CET','25 Dec 2026, 23:02 CET','1 Jan 2027, 23:00 CET','26 Dec 2026, 17:00 EST','17:00 EST']);
  // The current phases and their starts are estimates on the account's clock: as before.
  const rows=h.document.querySelectorAll('.all-phases li').map(li=>plain(li.textContent));assert.ok(rows.length>3);for(const row of rows.slice(0,-1))assert.match(row,/^(?!.*(?:CET|EST)).* around \d\d:00$/);
  assert.doesNotMatch(plain(h.$('#readout').textContent),/CET|EST/);
});
test('the other way round: a plan at home and an account in New York',async t=>{
  await check(t,{zone:HOME,settings:{timezone:NY}},['Fri 1 Jan 2027, 11:00 EST','25 Dec 2026, 11:02 EST','1 Jan 2027, 11:00 EST','26 Dec 2026, 17:00 CET','17:00 CET']);
});
test('a zone without a name of its own is an offset; a time that falls on another day on the other clock has the day of its own clock',async t=>{
  await check(t,{zone:TOKYO},['Fri 1 Jan 2027, 09:00 CET','25 Dec 2026, 09:02 CET','1 Jan 2027, 09:00 CET','26 Dec 2026, 17:00 GMT+9','17:00 GMT+9']);
  await check(t,{zone:HOME,settings:{timezone:TOKYO}},['Sat 2 Jan 2027, 01:00 GMT+9','26 Dec 2026, 01:02 GMT+9','2 Jan 2027, 01:00 GMT+9','26 Dec 2026, 17:00 CET','17:00 CET']);
});
test('the 12-hour clock',async t=>{
  await check(t,{settings:{time_format:'12'}},['Fri 1 Jan 2027, 11:00 pm CET','25 Dec 2026, 11:02 pm CET','1 Jan 2027, 11:00 pm CET','26 Dec 2026, 5:00 pm EST','5:00 pm EST']);
});
const SAME=['Fri 1 Jan 2027, 17:00','25 Dec 2026, 17:02','1 Jan 2027, 17:00','26 Dec 2026, 17:00','17:00'];
test('the same clock, also under another zone name: the words of before',async t=>{
  for(const [zone,timezone] of [[HOME,HOME],['Europe/Oslo',HOME],[NY,'America/Toronto'],['UTC','Europe/London']])await check(t,{zone,settings:{timezone}},SAME,`${zone} beside ${timezone}`);
});
test('zones that differ only part of the year: each time by its own moment',async t=>{
  const zone='America/Phoenix',settings={timezone:'America/Denver'};await check(t,{zone,settings},SAME,'winter');
  await check(t,{zone,settings,date:'2026-06-26'},['Fri 3 Jul, 18:00 MDT','26 Jun 2026, 18:02 MDT','3 Jul 2026, 18:00 MDT','27 Jun 2026, 17:00 MST','17:00 MST'],'summer');
  // Denver's clocks go back on Sun 1 Nov 2026 and are Phoenix's from then on: the dose of 30 Oct is named, that of 6 Nov is not.
  await check(t,{zone,settings,date:'2026-10-30'},['Fri 6 Nov, 17:00','30 Oct 2026, 18:02 MDT','6 Nov 2026, 17:00','31 Oct 2026, 17:00 MST','17:00 MST'],'across the change');
});
test('a logged dose goes by its own zone, a planned one by its plan’s; an older dose without a saved zone has the account’s, so its dot names nothing',async t=>{
  const [next,,planned,usage]=['Fri 1 Jan 2027, 23:00 CET',null,'1 Jan 2027, 23:00 CET','26 Dec 2026, 17:00 EST'];
  for(const [dose,logged] of [[HOME,'23:02'],['Europe/Oslo','23:02'],[TOKYO,'23:02 CET'],[null,'23:02']])assert.deepEqual((await boot(t,{dose})).places(),places([next,'25 Dec 2026, '+logged,planned,usage]),String(dose));
  assert.deepEqual((await boot(t,{zone:HOME,dose:NY})).places(),places(['Fri 1 Jan 2027, 17:00','25 Dec 2026, 17:02 CET','1 Jan 2027, 17:00','26 Dec 2026, 17:00']),'the plan at home, the dose logged in New York');
});
test('a combination medicine: both of its rows name the zone, and its one dot does',async t=>{
  const h=await boot(t,{medicine:'glemway',amount:1.7,tablet:false}),{next,dots}=h.places();assert.deepEqual(next,Array(2).fill('Fri 1 Jan 2027, 23:00 CET'));
  assert.deepEqual(dots,['Glemway: 1.7 mg/1.7 mg, 25 Dec 2026, 23:02 CET','Planned: Glemway, 1.7 mg/1.7 mg, 1 Jan 2027, 23:00 CET']);
  const same=await boot(t,{medicine:'glemway',amount:1.7,tablet:false,zone:HOME});assert.deepEqual(same.places(),{next:Array(2).fill('Fri 1 Jan 2027, 17:00'),dots:['Glemway: 1.7 mg/1.7 mg, 25 Dec 2026, 17:02','Planned: Glemway, 1.7 mg/1.7 mg, 1 Jan 2027, 17:00'],usage:null});
});
test('medicines in mg and in IU: the dots of both graphs name the zone, also after the graph is redrawn',async t=>{
  const seed=async({ok,plan})=>{await ok('medications','POST',{name:'Sample units',route:'Injection',halfLife:30,tmax:10,F:1,dose_unit:'IU'});const {id}=(await ok('bootstrap')).choices.find(m=>m.name==='Sample units');await ok('plans','POST',{...plan,medication_id:id,dose:500,dose_unit:'IU'});};
  const h=await boot(t,{seed,tablet:false}),planned=()=>h.places().dots.filter(text=>text.startsWith('Planned: ')),expected=['Planned: Tirzepatide, 2.5 mg, 1 Jan 2027, 23:00 CET','Planned: Sample units, 500 IU, 1 Jan 2027, 23:00 CET'];
  assert.equal(h.document.querySelectorAll('#chart svg').length,2);assert.deepEqual(planned(),expected);
  h.$('[data-range="2w"]').click();await settle();assert.deepEqual(planned(),[]);h.$('[data-range="3m"]').click();await settle();const wide=planned();assert.ok(wide.length>4);for(const text of wide)assert.match(text,/, 23:00 CET$/);
});
test('both coach roles see the names by the person’s settings, not the coach’s own; Did you take it stays the person’s',async t=>{
  for(const [name,coach] of ROLES){
    const h=await boot(t,{coach});assert.deepEqual(h.places(),places(['Fri 1 Jan 2027, 23:00 CET','25 Dec 2026, 23:02 CET','1 Jan 2027, 23:00 CET','26 Dec 2026, 17:00 EST']),name);assert.equal(h.$('.due-card'),null,name);
    assert.deepEqual((await boot(t,{coach,zone:HOME})).places(),places(SAME),name);assert.deepEqual((await boot(t,{coach,zone:HOME,settings:{timezone:NY}})).places().next,['Fri 1 Jan 2027, 11:00 EST'],name);
  }
});

// Overview keeps no dose logged for later, so this row is drawn from the phases themselves.
test('Next logged dose, by the zone the dose is logged with',async t=>{
  const h=await boot(t,{tablet:false}),data=await h.ok('bootstrap'),[jab]=data.jabs,at=Date.parse('2027-01-01T22:00:00Z'),substance=data.substances.find(s=>s.id==='tirzepatide');
  const row=(timezone,settings=data.settings)=>{const state=phaseAt(expandDoses(data,[jab,{...jab,id:'later',occurred_at:iso(at),timezone}]),[],substance,h.time.now,settings);assert.equal(state.next.planned??false,false);return /<li><span class="phase-name">Next logged dose<\/span>.*?<\/li>/.exec(plannerUI.renderAllPhases(state,settings,h.time.now))[0];};
  const li=text=>`<li><span class="phase-name">Next logged dose</span><time datetime="2027-01-01T22:00:00.000Z">${text}</time></li>`;
  assert.equal(row(NY),li('Fri 1 Jan 2027, 23:00 CET'));assert.equal(row(HOME),li('Fri 1 Jan 2027, 23:00'));assert.equal(row('Europe/Oslo'),li('Fri 1 Jan 2027, 23:00'));assert.equal(row(null),li('Fri 1 Jan 2027, 23:00'));
  assert.equal(row(HOME,{...data.settings,timezone:NY}),li('Fri 1 Jan 2027, 17:00 EST'));
});
test('where the clocks agree the markup is to the letter what it was',async t=>{
  for(const zone of [HOME,'Europe/Oslo']){
    const h=await boot(t,{zone}),app=()=>h.$('#app').innerHTML;
    assert.ok(app().includes('<li><span class="phase-name">Next planned dose</span><time datetime="2027-01-01T16:00:00.000Z">Fri 1 Jan 2027, 17:00</time></li>'));
    assert.ok(app().includes('<title>Tirzepatide: 2.5 mg, 25 Dec 2026, 17:02</title></circle>'));assert.ok(app().includes('<title>Planned: Tirzepatide, 2.5 mg, 1 Jan 2027, 17:00</title></rect>'));
    assert.ok(app().includes(`<p><a href="#plan/2026-12-26">Next dose: 9${NBSP}mg · 26 Dec 2026, 17:00</a></p>`));
    await h.press('[data-due-action="skip"]');assert.ok(app().includes(`<div class="due-confirmation"><p role="status">Daily tablet · Not taken · 17:00</p><button type="button" data-due-undo="${h.made.tabletPlan}:2026-12-25">Undo</button></div>`));
  }
});
test('where they differ only the names are added: the same buttons, questions and requests',async t=>{
  const seen=[];
  for(const zone of [NY,HOME]){
    // Two accounts whose plans are at the same moment on the same clock; only the account's own clock differs.
    const h=await boot(t,{settings:{timezone:zone}}),same=value=>JSON.parse(JSON.stringify(value).replaceAll(h.made.tabletPlan,'PLAN')),card=()=>same(h.$('#due-card-slot').innerHTML);
    const opened=h.requests.map(r=>[r.method,r.path,r.status]),before=card(),skip=await h.press('[data-due-action="skip"]'),line=card(),undo=await h.press('[data-due-undo]');assert.equal(card(),before);
    assert.deepEqual(same(skip).filter(r=>r[0]!=='GET'),[['PUT','occurrences/PLAN:2026-12-25',{action:'skip'},200]]);seen.push({before,line,requests:same([opened,skip,undo])});
  }
  const [plan,away]=seen;assert.equal(away.before,plan.before);assert.equal(away.line,plan.line.replace('Not taken · 17:00<','Not taken · 17:00 EST<'));assert.deepEqual(away.requests,plan.requests);
});
test('Taken by the rule of Not taken: the line names the plan’s zone at once, before the new dose is read, and follows a change of the dose',async t=>{
  const start=options=>boot(t,{medicine:'rybelsus',amount:4,tablet:false,linked:false,logged:-4*24*60,...options}),h=await start(),said=time=>`Rybelsus 1.5/4/9 mg · Logged · ${time}`;
  await h.press('[data-due-action="taken"]');assert.equal(h.line(),said('17:00 EST'));
  const data=await h.ok('bootstrap'),{id}=data.jabs.find(j=>j.occurred_at===iso(h.made.slot)),[row]=data.occurrence_overrides,o={id:`${row.plan_id}:${row.original_date}`,medication_id:'rybelsus',dose:4,at:h.made.slot,timezone:NY};
  assert.match(renderDueCard(data,{now:h.time.now,receipts:[{kind:'logged',o,jabId:'not-read-yet'}]}),/· Logged · 17:00 EST<\/p>/);
  h.made.dose=id;assert.deepEqual(await h.edit({time:'16:40'}),[['PUT','jabs/'+id,200]]);assert.equal(h.line(),said('16:40 EST'));
  const same=await start({zone:HOME});await same.press('[data-due-action="taken"]');assert.equal(same.line(),said('17:00'));
});

// The older bug. A dose logged in Copenhagen at 22:52 for a plan at 17:00 in New York, not marked as the planned one;
// after "Yes, that was it" the line says 16:52 EST. Before the planned time (Did you take it early?) and after it.
const AWAY={dose:HOME,linked:false,tablet:false,logged:-8},SAID=time=>`Tirzepatide · Logged · ${time}`,ASKED=time=>`You logged one Fri 25 Dec · ${time}. Was that it?`,LINK='[data-due-action="link"]';
const answered=async(t,options={})=>{const h=await boot(t,{...AWAY,...options});await h.press(LINK);return h;};
test('after Yes, that was it: another time in Edit dose shows in the line at once, and Undo asks again with the new time',async t=>{
  for(const after of [-5,5]){
    const h=await answered(t,{after});assert.equal(h.line(),SAID('16:52 EST'));assert.deepEqual(await h.edit({time:'22:40'}),[['PUT','jabs/'+h.made.dose,200]]);assert.equal(h.line(),SAID('16:40 EST'));assert.equal(h.asked(),null);
    const undo=await h.press('[data-due-undo]');assert.deepEqual(undo.filter(r=>r[0]!=='GET'),[['PUT',`occurrences/${h.made.plan}:2026-12-25`,{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(h.made.slot)},200]]);
    assert.equal(h.line(),null);assert.equal(h.asked(),ASKED('16:40 EST'));
  }
  const same=await answered(t,{zone:HOME});assert.equal(same.line(),SAID('16:52'));await same.edit({time:'16:40'});assert.equal(same.line(),SAID('16:40'));await same.press('[data-due-undo]');assert.equal(same.asked(),ASKED('16:40'));
});
test('after Yes, that was it: another time zone in Edit dose decides anew whether the line names the plan’s zone',async t=>{
  const h=await answered(t);assert.equal(h.line(),SAID('16:52 EST'));
  // plan-zone-1: on the plan's clock now, and still named: the account's clock in Copenhagen shows another time.
  await h.edit({timezone:NY,time:'16:52'});assert.equal(h.line(),SAID('16:52 EST'));await h.edit({timezone:'Europe/London',time:'21:45'});assert.equal(h.line(),SAID('16:45 EST'));
  await h.press('[data-due-undo]');assert.equal(h.asked(),ASKED('16:45 EST'));
  // Only the zone: the same digits on another clock are another moment.
  const only=await answered(t,{zone:'Europe/London',dose:'Europe/London',settings:{timezone:'Europe/London'}});assert.equal(only.line(),SAID('16:52'));await only.edit({timezone:HOME});assert.equal(only.line(),SAID('15:52 GMT'));await only.press('[data-due-undo]');assert.equal(only.asked(),ASKED('15:52 GMT'));
});
test('after Yes, that was it: the changed time in every other case of the rule, and Undo asks with the same words',async t=>{
  // The account is on the dose's clock too, so that the line and the question go by the same two clocks (plan-zone-1).
  const PHOENIX={zone:'America/Phoenix',dose:'America/Denver',settings:{timezone:'America/Denver'}};
  for(const [name,options,fields,before,changed,day='Fri 25 Dec'] of [
    ['a plan at home, dose and account in New York',{zone:HOME,dose:NY,settings:{timezone:NY}},{time:'10:40'},'16:52 CET','16:40 CET'],
    ['a zone written as an offset',{zone:TOKYO},{time:'08:40'},'16:52 GMT+9','16:40 GMT+9'],
    ['logged on another day on its own clock',{dose:TOKYO},{time:'06:40'},'16:52 EST','16:40 EST'],
    ['one clock under two names',{zone:'Europe/Oslo'},{time:'16:40'},'16:52','16:40'],
    ['clocks that differ in summer',{...PHOENIX,date:'2026-06-26'},{time:'17:40'},'16:52 MST','16:40 MST','Fri 26 Jun'],['and not in winter',PHOENIX,{time:'16:40'},'16:52','16:40'],
    ['moved to the day before the clocks change',{...PHOENIX,date:'2026-11-01'},{date:'2026-10-31',time:'17:40'},'16:52','16:40 MST','Sat 31 Oct'],
    ['the 12-hour clock',{settings:{time_format:'12'}},{time:'22:40'},'4:52 pm EST','4:40 pm EST'],
    ['an older dose without a saved zone',{dose:null},{time:'22:40'},'16:52 EST','16:40 EST'],
    ['a combination medicine',{medicine:'glemway',amount:1.7},{time:'22:40'},'16:52 EST','16:40 EST'],
  ]){
    const h=await answered(t,options),said=time=>`${options.medicine?'Glemway':'Tirzepatide'} · Logged · ${time}`;assert.equal(h.line(),said(before),name);await h.edit(fields,{entries:true});assert.equal(h.line(),said(changed),name);
    await h.press('[data-due-undo]');assert.equal(h.line(),null,name);assert.equal(h.asked(),`You logged one ${day} · ${changed}. Was that it?`,name);
  }
});
test('after Yes, that was it: when the change removes the link, the line and its Undo are gone, as before',async t=>{
  for(const after of [-5,5]){
    const h=await answered(t,{after});await h.edit({medication_id:'ozempic',time:'22:40'});assert.equal(h.line(),null);assert.equal(h.$('[data-due-undo]'),null);assert.equal(h.asked(),null,'another medicine is no answer to this dose');
    const link=await answered(t,{after});await link.edit({},{remove:true});assert.equal(link.line(),null);assert.equal(link.$('[data-due-undo]'),null);assert.equal(link.asked(),ASKED('16:52 EST'));
  }
  // Another name of the same medicine keeps the link and so the line, which names the planned medicine as before.
  const h=await answered(t);await h.edit({medication_id:'mounjaro',time:'22:40'});assert.equal(h.line(),SAID('16:40 EST'));await h.press('[data-due-undo]');assert.equal(h.line(),null);assert.equal(h.asked(),null,'due.js asks about a dose with the planned name only, as before');assert.ok(h.$('[data-due-action="taken"]'));
});
test('after Yes, that was it: a change made on another device shows when this one reads the data again; a deleted dose has no line',async t=>{
  const h=await answered(t),{jabs:[jab]}=await h.ok('bootstrap'),body={medication_id:'tirzepatide',occurred_at:iso(h.made.at-12*MIN),timezone:HOME,dose:2.5,site_id:null,notes:''};assert.equal(jab.id,h.made.dose);
  await h.ok('jabs/'+jab.id,'PUT',body);assert.equal(h.line(),SAID('16:52 EST'));await h.fire('focus');assert.equal(h.line(),SAID('16:40 EST'));
  await h.ok('jabs/'+jab.id,'DELETE');await h.fire('focus');assert.equal(h.line(),null);
});

test('the rule itself: clocks at the moment, not names; nothing is named when the other zone isn’t known',()=>{
  const {zoneName,doseTime}=plannerUI,winter=Date.parse('2026-12-25T22:00:00Z'),summer=Date.parse('2026-06-26T21:00:00Z');
  assert.equal(zoneName(winter,NY,HOME),' EST');assert.equal(zoneName(summer,NY,HOME),' EDT');assert.equal(zoneName(winter,TOKYO,HOME),' GMT+9');assert.equal(zoneName(winter,HOME,'Europe/Oslo'),'');assert.equal(zoneName(winter,NY,NY),'');
  for(const unknown of [undefined,null,''])assert.equal(zoneName(winter,NY,unknown),'');assert.equal(zoneName(winter,NY),'');assert.equal(zoneName(winter,NY,null,NY,HOME),' EST');
  const settings={timezone:HOME,time_format:'24'};assert.equal(doseTime(settings)({at:winter}),'25 Dec 2026, 23:00');assert.equal(doseTime(settings)({at:winter,timezone:NY}),'25 Dec 2026, 23:00 CET');assert.equal(doseTime(settings)({at:winter,entry_timezone:NY}),'25 Dec 2026, 23:00 CET');
});
test('the graph an AI app draws keeps its text: without doseTime a dot has its time alone, whatever zones its rows carry',()=>{
  const now=Date.parse('2026-12-25T22:05:00Z'),substances=[{id:'tirzepatide',name:'Tirzepatide',halfLife:120,tmax:24,F:.8}],row=at=>({at:Date.parse(at),substance:'tirzepatide',dose:2.5,timezone:NY});
  const svg=renderChart({jabs:[row('2026-12-25T22:02:00Z')],planned:[row('2027-01-01T22:00:00Z')],substances,now,start:now-7*DAY,end:now+9*DAY,settings:{timezone:HOME,time_format:'24'}});
  assert.deepEqual([...svg.matchAll(/<title>([^<]+)</g)].map(m=>m[1]),['Tirzepatide: 2.5 mg, 25 Dec 2026, 23:02','Planned: Tirzepatide, 2.5 mg, 1 Jan 2027, 23:00']);
  for(const file of ['../mcp-ui/charts.js','../server/mcp-chart.js'])assert.doesNotMatch(readFileSync(new URL(file,import.meta.url),'utf8'),/doseTime|zoneName/,file);
});
test('overview-zone-2 shell and wiring: the version, no new shell file, one rule for the zone',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);const source=file=>readFileSync(new URL('../public/'+file,import.meta.url),'utf8');
  for(const file of ['lib/due-ui.js','lib/jab-controller.js','lib/render.js','lib/chart.js','app.js'])assert.doesNotMatch(source(file),/offsetMinutes/,file+': the comparison is in planner-ui.js zoneName');
  assert.match(source('app.js'),/renderChart\([^\n]*doseTime: plannerUI\.doseTime\(data\.settings\)/);assert.match(source('lib/render.js'),/renderChart\([^\n]*doseTime: doseTime\(data\.settings\)/);
});
test('overview-zone-2 review pages: one h1, no script, form or vh units, the texts, in both themes',async()=>{
  const {OVERVIEW_ZONE_2_PAGES}=await import('../scripts/overview-zone-2-previews.mjs');assert.deepEqual(OVERVIEW_ZONE_2_PAGES,['01-overview-phases-zone','02-overview-phases-zone-dark','03-overview-usage-not-taken-zone']);
  const next=text=>`<li><span class="phase-name">Next planned dose</span><time datetime="2027-01-01T${text[0]}:00:00.000Z">${text[1]}</time></li>`;
  const texts=[[next(['22','Fri 1 Jan 2027, 23:00 CET']),'<title>Planned: Tirzepatide, 2.5 mg, 1 Jan 2027, 23:00 CET</title>','data-phases="tirzepatide" open>'],[next(['16','Fri 1 Jan 2027, 11:00 EST']),'<title>Planned: Tirzepatide, 2.5 mg, 1 Jan 2027, 11:00 EST</title>','data-phases="tirzepatide" open>'],
    ['<p role="status">My daily medicine · Not taken · 17:00 EST</p>',`Next dose: 9${NBSP}mg · 26 Dec 2026, 17:00 EST</span>`]];
  OVERVIEW_ZONE_2_PAGES.forEach((name,i)=>{
    const file=new URL(`../../previews/${name}.html`,import.meta.url);assert.ok(existsSync(file),name+': run scripts/preview.mjs first');
    const html=readFileSync(file,'utf8');assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.ok(html.includes(`<html lang="en" data-theme="${i===1?'dark':'light'}">`),name);assert.ok(html.includes('--preview-width:1440px'),'fills the window it is looked at in');
    assert.doesNotMatch(html,/<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    const body=html.split('<body>')[1],ids=[...body.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name+' duplicate id');
    assert.match(body,/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · (?:Fri 25|Sat 26) Dec 2026, \d\d:\d\d in (?:Copenhagen|New York) · /);for(const text of texts[i])assert.ok(body.includes(text),`${name}: ${text}`);
  });
});
