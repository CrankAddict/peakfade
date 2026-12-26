import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { MiniEvent, choose, paste } from './mini-dom.mjs';
import { bootApp, settle, sleep } from './amount-app.mjs';
import * as plannerUI from '../public/lib/planner-ui.js';
import { renderChart } from '../public/lib/chart.js';
import { localDate, occurrences, wallInstant } from '../public/lib/planner.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';

// plan-zone-1: the last planned dose times name their time zone where another clock shows another time. 1: the line after
// "Yes, that was it", also when only the account's clock differs. 2: planned doses in the day view and under Upcoming. 3: the
// titles of the dose dots in the plan editor's graph. The real app.js, its modules, the server and a database.
const HOME='Europe/Copenhagen',NY='America/New_York',TOKYO='Asia/Tokyo',PHOENIX='America/Phoenix',DENVER='America/Denver',MIN=60000,DAY=86400000,NBSP='\u00a0';
const iso=value=>new Date(value).toISOString(),plain=text=>(text??'').replace(/\s+/g,' ').trim(),ROLES=[['Read only',0],['Planning coach',1]];

// The person's account with a weekly dose at `clock` on the clock of `zone`, first on `date`, seen `after` minutes later.
// logged: minutes from that time to the logged dose, null for none; linked: it counts as the planned dose; dose: the zone it
// is logged with, null for an older dose without a saved one. tablet: also a daily tablet without a level, not answered.
// coach: a coach's role; the coach's own app is set to Tokyo and the 12-hour clock.
async function boot(t,{zone=NY,dose=zone,date='2026-12-25',clock='17:00',plan={},settings={},coach=null,medicine='tirzepatide',amount=2.5,logged=2,linked=true,tablet=false,after=5,seed=async()=>{}}={}) {
  const slot=wallInstant(date,clock,zone),now=slot+after*MIN,account=settings.timezone??HOME,made={slot,at:slot+(logged??0)*MIN};let time=now,link;
  const fields={rule:'interval',interval_days:7,local_time:clock,timezone:zone,start_date:date,medication_id:medicine,dose:amount,...plan};
  const h=await bootApp(t,{now,coach:coach!==null,hash:'#home',app:{now:()=>time},seed:async s=>{
    const ok=async(...args)=>{const r=await s.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;};
    if(coach!==null)await ok('setup','POST',{timezone:TOKYO,time_format:'12',weight_unit:'kg',skip:true},{user:'coach'});
    if(Object.keys(settings).length)await ok('settings','PUT',{timezone:HOME,time_format:'24',weight_unit:'kg',...settings});
    time=wallInstant(fields.start_date,clock,zone)-5*DAY;made.plan=(await ok('plans','POST',fields)).id;
    if(tablet){
      await ok('medications','POST',{name:'Daily tablet',route:'By mouth',halfLife:null,tmax:null,F:null});made.tablet=(await ok('bootstrap')).choices.find(m=>m.name==='Daily tablet').id;
      made.tabletPlan=(await ok('plans','POST',{...fields,interval_days:1,medication_id:made.tablet,dose:9})).id;
    }
    if(logged!==null){
      time=made.at;const jab={medication_id:medicine,occurred_at:iso(time),timezone:dose??HOME,dose:amount,site_id:null,notes:''};
      made.dose=linked?(await ok(`occurrences/${made.plan}:${date}`,'POST',{jab,scheduled_at:iso(slot)})).logged_jab_id:(await ok('jabs','POST',jab)).id;
      if(dose===null)s.DB.sqlite.prepare('UPDATE jabs SET timezone=NULL WHERE id=?').run(made.dose);
    }
    time=now;await seed({ok,made,fields});if(coach===null)return;
    const uid=email=>s.DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(email).user_id;link=crypto.randomUUID();
    s.DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(link,uid('owner@example.test'),uid('coach@example.test'),'Sample person','',coach,'K4P8','WXYZ',now);
  }});
  const all=(selector,host=h.document)=>host.querySelectorAll(selector),card=()=>h.$('#due-card-slot'),text=selector=>plain(h.$(selector,card())?.textContent)||null;
  // A planned dose's row: [its medicine and dose, its time, what it says about it].
  const rows=host=>all('.occurrence-row',host).filter(row=>h.$('.entry-date',row)).map(row=>[plain(h.$('.entry-subject',row).textContent),plain(h.$('.entry-date',row).textContent),all('.entry-status',row).map(n=>plain(n.textContent)).join(', ')]);
  Object.assign(h,{made,now,account,all,
    ok:async(...args)=>{const r=await h.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},
    line:()=>text('.due-confirmation p'),asked:()=>text('.due-match'),
    async press(selector,host=card()){const from=h.requests.length;h.$(selector,host).click();await settle();return h.requests.slice(from).map(r=>[r.method,r.path,r.body,r.status]);},
    async upcoming(){await h.go('#plan');return rows(h.$('.plan-upcoming'));},
    // The day view, opened from a day of Plan's calendar or of Overview's Last 7 days.
    async day(day,from='plan'){
      await h.go(from==='plan'?'#plan':'#home');
      const button=from==='plan'?all('[data-calendar-day]').find(b=>b.dataset.calendarDay===day):all('[data-day-view]').find(b=>b.dataset.dayView===day);assert.ok(button,`${from} ${day}`);
      button.click();await settle();const found=rows(h.$('#day-view'));h.$('#day-view').close();return found;
    },
    // The titles of the dots in the plan editor's graph.
    dots:()=>all('#plan-preview title').map(n=>plain(n.textContent)),
    async edit(id=made.plan){await h.go('#plan');all('[data-plan-edit]').find(b=>b.dataset.planEdit===id).click();await settle();return h.$('#plan-form');},
    async create(values={}){await h.go('#plan');h.$('[data-action="plan-new"]').click();await settle();await h.fill({medication_id:'ozempic',interval_days:'7',start_date:'2026-12-28',local_time:'17:00',dose:'0.5',...values});},
    // The graph is drawn again after a short pause in typing, or at once by a choice in the form.
    async fill(values){
      const form=h.$('#plan-form');for(const [name,value] of Object.entries(values)){const field=h.$(`[name="${name}"]`,form);if(name==='medication_id')choose(field,value);else{paste(field,value);field.dispatchEvent(new MiniEvent('change',{bubbles:true}));}}
      // Past the pause: the timer of this app must not draw in the page of the next one.
      h.$('[name="rule"]',form).dispatchEvent(new MiniEvent('change',{bubbles:true}));await sleep(200);await settle();
    },
    // Change the logged dose in Edit dose, opened from its day in Last 7 days, and save.
    async change(fields){
      all('[data-day-view]').find(b=>b.dataset.dayView===localDate(made.at,account)).click();await settle();all('#day-view [data-edit]').find(b=>b.dataset.edit===made.dose).click();await settle();
      const form=h.$('#jab-form');for(const [name,value] of Object.entries(fields)){const field=h.$(`[name="${name}"]`,form);if(name==='time'){paste(field,value);field.dispatchEvent(new MiniEvent('change',{bubbles:true}));}else choose(field,value);await settle();}
      h.$('button.primary',form).click();await settle();
    }});
  if(coach!==null){h.$('#app').insertAdjacentHTML('beforeend',`<button type="button" data-view-select="coach:${link}">Open</button>`);h.$('[data-view-select]').click();await settle(120);}
  return h;
}

// 1. A dose logged eight minutes early on the plan's own clock, not marked as the planned one. "Yes, that was it" is answered
// before the planned time (Did you take it early?) and after it.
const SAID=(time,name='Tirzepatide')=>`${name} · Logged · ${time}`,ASKED=(time,day='Fri 25 Dec')=>`You logged one ${day} · ${time}. Was that it?`,LINK='[data-due-action="link"]',UNDO='[data-due-undo]';
const ask=(t,options={})=>boot(t,{linked:false,logged:-8,...options});
test('1: the line after Yes, that was it names the plan’s zone when only the account’s clock shows another time; the question does not change',async t=>{
  for(const [name,options,line,asked=line.replace(/ (?:[A-Z]{3}|GMT\+9)$/,''),day] of [
    ['a plan and dose in New York, an account in Copenhagen',{},'16:52 EST'],
    ['the other way round',{zone:HOME,settings:{timezone:NY}},'16:52 CET'],
    ['a zone that stays an offset',{zone:TOKYO},'16:52 GMT+9'],
    ['an account where it is another day',{settings:{timezone:TOKYO}},'16:52 EST'],
    ['the account’s own clock',{zone:HOME},'16:52'],
    ['one clock under two names',{zone:'Europe/Oslo'},'16:52'],
    ['one clock under three names',{zone:NY,dose:'America/Detroit',settings:{timezone:'America/Toronto'}},'16:52'],
    ['clocks that differ in summer',{zone:PHOENIX,settings:{timezone:DENVER},date:'2026-06-26'},'16:52 MST','16:52','Fri 26 Jun'],
    ['and not in winter',{zone:PHOENIX,settings:{timezone:DENVER}},'16:52'],
    ['the 12-hour clock',{settings:{time_format:'12'}},'4:52 pm EST'],
    ['an older dose without a saved zone has the account’s',{dose:null},'16:52 EST','16:52 EST'],
    ['and names nothing in an account on the plan’s clock',{dose:null,zone:HOME},'16:52'],
    ['the dose’s own zone still counts in an account on the plan’s clock',{dose:TOKYO,settings:{timezone:NY}},'16:52 EST','16:52 EST'],
    ['a combination medicine',{medicine:'glemway',amount:1.7},'16:52 EST'],
  ])for(const after of [-5,5]){
    const h=await ask(t,{...options,after});assert.equal(h.asked(),ASKED(asked,day),name);const written=await h.press(LINK);assert.equal(h.line(),SAID(line,options.medicine?'Glemway':'Tirzepatide'),name);
    assert.deepEqual(written.filter(r=>r[0]!=='GET'),[['PUT',`occurrences/${h.made.plan}:${options.date??'2026-12-25'}`,{action:'link',jab_id:h.made.dose,scheduled_at:iso(h.made.slot)},200]],name);
  }
});
test('1: the time or the zone changed in Edit dose while the line shows, and Undo afterwards',async t=>{
  for(const after of [-5,5]){
    const h=await ask(t,{after});await h.press(LINK);assert.equal(h.line(),SAID('16:52 EST'));
    await h.change({time:'16:40'});assert.equal(h.line(),SAID('16:40 EST'));
    // The same digits in Copenhagen are six hours earlier; the line stays on the plan's clock and the question then names it too.
    await h.change({timezone:HOME});assert.equal(h.line(),SAID('10:40 EST'));const undo=await h.press(UNDO);assert.equal(h.line(),null);assert.equal(h.asked(),ASKED('10:40 EST'));
    assert.deepEqual(undo.filter(r=>r[0]!=='GET'),[['PUT',`occurrences/${h.made.plan}:2026-12-25`,{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(h.made.slot)},200]]);
  }
  const back=await ask(t);await back.press(LINK);await back.change({time:'16:40'});await back.press(UNDO);assert.equal(back.asked(),ASKED('16:40'));await back.press(LINK);assert.equal(back.line(),SAID('16:40 EST'));
  // An account on the plan's clock: the name comes and goes with the dose's own zone.
  const same=await ask(t,{settings:{timezone:NY}});await same.press(LINK);assert.equal(same.line(),SAID('16:52'));await same.change({timezone:HOME});assert.equal(same.line(),SAID('10:52 EST'));await same.change({timezone:NY});assert.equal(same.line(),SAID('16:52'));
});
test('1: only the name is added to the card; where the clocks agree it is as it was, and a coach has no such card',async t=>{
  const seen=[];
  for(const timezone of [NY,HOME]){
    const h=await ask(t,{settings:{timezone}}),same=value=>JSON.parse(JSON.stringify(value).replaceAll(h.made.plan,'PLAN').replaceAll(h.made.dose,'DOSE')),card=()=>same(h.$('#due-card-slot').innerHTML),opened=h.requests.map(r=>[r.method,r.path,r.status]);
    const before=card(),yes=await h.press(LINK),line=card(),undo=await h.press(UNDO);assert.equal(card(),before);seen.push({before,line,requests:same([opened,yes,undo])});
  }
  const [plan,away]=seen;assert.ok(plan.line.includes('<div class="due-confirmation"><p role="status">Tirzepatide · Logged · 16:52</p><button type="button" data-due-undo="PLAN:2026-12-25">Undo</button></div>'));
  assert.equal(away.before,plan.before);assert.equal(away.line,plan.line.replace('Logged · 16:52<','Logged · 16:52 EST<'));assert.deepEqual(away.requests,plan.requests);
  for(const [name,coach] of ROLES)assert.equal((await ask(t,{coach})).$('.due-card'),null,name);
});

// 2. Today's tablet in the day view from Last 7 days, tomorrow's in the day view from Plan's calendar and under Upcoming, and
// next week's dose under Upcoming.
async function planned(t,options,[today,tomorrow,week],label) {
  const h=await boot(t,{tablet:true,...options}),tablet=(time,status)=>['Daily tablet · 9 mg',time,status],on=at=>localDate(at,h.account);
  const upcoming=await h.upcoming(),combined=options.medicine==='glemway';assert.deepEqual(upcoming[0],tablet(tomorrow,'Planned'),label);
  assert.deepEqual(upcoming.find(([name])=>!name.startsWith('Daily')),[combined?'Glemway · 1.7 mg/1.7 mg':'Tirzepatide · 2.5 mg',week,'Planned'],label);
  assert.deepEqual(await h.day(on(h.made.slot+DAY)),[tablet(tomorrow,'Planned')],label);assert.deepEqual(await h.day(on(h.made.slot),'home'),[tablet(today,'Not logged')],label);return h;
}
const WINTER=['25 Dec 2026, 17:00','26 Dec 2026, 17:00','1 Jan 2027, 17:00'],in_=(times,name)=>times.map(time=>`${time} ${name}`);
test('2: planned doses in the day view and Upcoming name the plan’s zone, both ways round',async t=>{
  await planned(t,{},in_(WINTER,'EST'),'a plan in New York, an account in Copenhagen');await planned(t,{zone:HOME,settings:{timezone:NY}},in_(WINTER,'CET'),'the other way round');
});
test('2: an offset, another day on the other clock, the 12-hour clock and a combination medicine',async t=>{
  await planned(t,{zone:TOKYO},in_(WINTER,'GMT+9'),'a plan in Tokyo');
  // 17:00 in Copenhagen is 01:00 the next day in Tokyo: the day view of that next day has the time and day of the plan's clock.
  await planned(t,{zone:HOME,settings:{timezone:TOKYO}},in_(WINTER,'CET'),'an account in Tokyo');
  await planned(t,{settings:{time_format:'12'}},['25 Dec 2026, 5:00 pm EST','26 Dec 2026, 5:00 pm EST','1 Jan 2027, 5:00 pm EST'],'12-hour clock');
  await planned(t,{medicine:'glemway',amount:1.7},in_(WINTER,'EST'),'a combination medicine');
});
test('2: the same clock, also under another zone name: no name; zones that differ part of the year: each by its own moment',async t=>{
  for(const [zone,timezone] of [[HOME,HOME],['Europe/Oslo',HOME],[NY,'America/Toronto'],['UTC','Europe/London'],[PHOENIX,DENVER]])await planned(t,{zone,settings:{timezone}},WINTER,`${zone} beside ${timezone}`);
  const zone=PHOENIX,settings={timezone:DENVER};await planned(t,{zone,settings,date:'2026-06-26'},in_(['26 Jun 2026, 17:00','27 Jun 2026, 17:00','3 Jul 2026, 17:00'],'MST'),'summer');
  // Denver's clocks go back on Sun 1 Nov 2026 and are Phoenix's from then on.
  await planned(t,{zone,settings,date:'2026-10-30'},['30 Oct 2026, 17:00 MST','31 Oct 2026, 17:00 MST','6 Nov 2026, 17:00'],'across the change');
});
test('2: a planned dose goes by its plan alone: the zone of a logged dose, or none saved, changes nothing',async t=>{
  for(const dose of [HOME,TOKYO,null]){await planned(t,{dose},in_(WINTER,'EST'),String(dose));await planned(t,{dose,zone:HOME},WINTER,String(dose));}
});
const moves=async({ok,made})=>{
  const at=date=>`occurrences/${made.plan}:${date}`;
  await ok(at('2027-01-01'),'PUT',{action:'move',date:'2027-01-02',time:'20:30'});await ok(at('2027-01-08'),'PUT',{action:'skip'});
  await ok(at('2027-01-15'),'PUT',{action:'move',date:'2027-01-16',time:'09:15'});await ok(at('2027-01-15'),'PUT',{action:'skip'});
};
test('2: a moved and a skipped dose: their time names the zone, the day a dose was moved from has no time',async t=>{
  const rows=name=>[['2 Jan 2027, 20:30'+name,'Moved from Fri 1 Jan 2027'],['8 Jan 2027, 17:00'+name,'Skipped'],['16 Jan 2027, 09:15'+name,'Skipped, Moved from Fri 15 Jan 2027'],['22 Jan 2027, 17:00'+name,'Planned']].map(row=>['Tirzepatide · 2.5 mg',...row]);
  const away=await boot(t,{seed:moves});assert.deepEqual((await away.upcoming()).slice(0,4),rows(' EST'));
  // Sat 2 Jan at 20:30 in New York is Sun 3 Jan at 02:30 in Copenhagen: that day's view has it, as before.
  await away.go('#plan/2027-01-03');assert.equal(plain(away.$('#day-view .occurrence-row .entry-date').textContent),'2 Jan 2027, 20:30 EST');
  const home=await boot(t,{zone:HOME,seed:moves});assert.deepEqual((await home.upcoming()).slice(0,4),rows(''));
});
test('2: a dose without a moment keeps its date and time without a name; once moved it has one',async t=>{
  // New York's clocks skip 02:30 on Sun 14 Mar 2027.
  const options={date:'2027-03-13',clock:'02:30',plan:{interval_days:1},logged:null,after:-60},subject='Tirzepatide · 2.5 mg',gap=[subject,'2027-03-14 02:30','Clock-change time unavailable'];
  const h=await boot(t,options);assert.deepEqual((await h.upcoming()).slice(0,3),[[subject,'13 Mar 2027, 02:30 EST','Planned'],gap,[subject,'15 Mar 2027, 02:30 EDT','Planned']]);assert.deepEqual((await h.day('2027-03-14')).find(([,,status])=>status!=='Planned'),gap);
  const moved=await boot(t,{...options,seed:({ok,made})=>ok(`occurrences/${made.plan}:2027-03-14`,'PUT',{action:'move',date:'2027-03-14',time:'03:30'})});assert.deepEqual((await moved.upcoming())[1],[subject,'14 Mar 2027, 03:30 EDT','Moved from Sun 14 Mar']);
});
test('2: both coach roles see the names by the person’s settings, not the coach’s own',async t=>{
  for(const [name,coach] of ROLES){
    await planned(t,{coach},in_(WINTER,'EST'),name);await planned(t,{coach,zone:HOME},WINTER,name);await planned(t,{coach,zone:HOME,settings:{timezone:NY}},in_(WINTER,'CET'),name);
    // The coach's own clock is Tokyo's: a plan there is still named for a person in Copenhagen.
    await planned(t,{coach,zone:TOKYO},in_(WINTER,'GMT+9'),name);
  }
});
test('2: only the names are added: the same markup, buttons and requests; to the letter as it was where the clocks agree',async t=>{
  const seen=[];
  for(const timezone of [NY,HOME]){
    // Two accounts with plans at the same moment on the same clock; only the account's own clock differs.
    const h=await boot(t,{settings:{timezone},seed:moves}),same=value=>JSON.parse(JSON.stringify(value).replaceAll(h.made.plan,'PLAN'));await h.go('#plan');
    const list=()=>same(h.$('.plan-upcoming').innerHTML),before=list();await h.go('#plan/2027-01-08');const day=same(h.$('#day-view').innerHTML);h.$('#day-view').close();
    const restored=await h.press('[data-occurrence="'+h.made.plan+':2027-01-08"][data-occ-action="reset"]',h.$('.plan-upcoming'));seen.push({before,day,after:list(),restored:same(restored)});
  }
  const [plan,away]=seen,undo=html=>html.replace(/(<span class="entry-date">[^<]*\d\d:\d\d) E[SD]T(<\/span>)/g,'$1$2');
  for(const key of ['before','day','after']){assert.doesNotMatch(plan[key],/E[SD]T/);assert.notEqual(away[key],plan[key]);assert.equal(undo(away[key]),plan[key],key);}
  assert.deepEqual(away.restored,plan.restored);assert.deepEqual(plan.restored.find(r=>r[0]==='PUT'),['PUT','occurrences/PLAN:2027-01-08',{action:'reset'},200]);
  for(const [html,row] of [[plan.before,'8 Jan 2027, 17:00</span><span class="entry-status muted">Skipped</span></div></div>'],[plan.after,'8 Jan 2027, 17:00</span><span class="entry-status muted">Planned</span></div></div>'],[plan.before,'2 Jan 2027, 20:30</span><span class="entry-status muted">Moved from Fri 1 Jan 2027</span></div></div>']])assert.ok(html.includes('<span class="entry-date">'+row),row);
});

// 3. The plan editor's graph. For a new plan it is on the account's clock: the dots of the form's own doses name nothing; logged
// doses and the doses of plans on another clock do. Since plan-edit-zone-1 an edited plan's graph is on that plan's own clock and
// every dot names it where the account's clock shows another time (test/plan-edit-zone.test.mjs).
const LOGGED='Tirzepatide: 2.5 mg, ',PLANNED='Planned: Tirzepatide, 2.5 mg, ',NEW='Planned: Semaglutide, 0.5 mg, ',pick=(dots,start)=>dots.filter(text=>text.startsWith(start)).map(text=>text.slice(start.length));
test('3: a new plan beside a plan on another clock: each dot by the rule of Overview’s dots',async t=>{
  for(const [name,options,logged,saved,own='28 Dec 2026, 17:00',date='2026-12-28'] of [
    ['a plan in New York, an account in Copenhagen',{},'25 Dec 2026, 23:02 CET','1 Jan 2027, 23:00 CET'],
    ['the other way round',{zone:HOME,settings:{timezone:NY}},'25 Dec 2026, 11:02 EST','1 Jan 2027, 11:00 EST'],
    ['an account that stays an offset, on another day',{zone:HOME,settings:{timezone:TOKYO}},'26 Dec 2026, 01:02 GMT+9','2 Jan 2027, 01:00 GMT+9'],
    ['a plan in Tokyo',{zone:TOKYO},'25 Dec 2026, 09:02 CET','1 Jan 2027, 09:00 CET'],
    ['one clock under two names',{zone:'Europe/Oslo'},'25 Dec 2026, 17:02','1 Jan 2027, 17:00'],
    ['clocks that differ in summer',{zone:PHOENIX,settings:{timezone:DENVER},date:'2026-06-26'},'26 Jun 2026, 18:02 MDT','3 Jul 2026, 18:00 MDT','28 Jun 2026, 17:00','2026-06-28'],
    ['and not in winter',{zone:PHOENIX,settings:{timezone:DENVER}},'25 Dec 2026, 17:02','1 Jan 2027, 17:00'],
    ['the 12-hour clock',{settings:{time_format:'12'}},'25 Dec 2026, 11:02 pm CET','1 Jan 2027, 11:00 pm CET','28 Dec 2026, 5:00 pm'],
    ['an older dose without a saved zone names nothing',{dose:null},'25 Dec 2026, 23:02','1 Jan 2027, 23:00 CET'],
    ['a dose logged on the account’s clock names nothing',{dose:HOME},'25 Dec 2026, 23:02','1 Jan 2027, 23:00 CET'],
  ]){
    const h=await boot(t,options),overview=h.all('#chart title').map(n=>plain(n.textContent));await h.create({start_date:date});const dots=h.dots();
    assert.deepEqual(pick(dots,LOGGED),[logged],name);assert.equal(pick(dots,PLANNED)[0],saved,name);assert.equal(pick(dots,NEW)[0],own,name);assert.equal(pick(dots,NEW).some(text=>/[A-Z]{3}/.test(text)),false,name);
    assert.ok(overview.length>1);for(const title of overview)assert.ok(dots.includes(title),`${name}: Overview's "${title}"`);
  }
});
test('3: clocks that change between two doses: each dot by its own moment',async t=>{
  const h=await boot(t,{zone:PHOENIX,settings:{timezone:DENVER},date:'2026-10-30'});await h.create({start_date:'2026-11-02'});assert.deepEqual([pick(h.dots(),LOGGED),pick(h.dots(),PLANNED).slice(0,2)],[['30 Oct 2026, 18:02 MDT'],['6 Nov 2026, 17:00','13 Nov 2026, 17:00']]);
  const back=await boot(t,{zone:PHOENIX,settings:{timezone:DENVER},date:'2026-10-23'});await back.create({start_date:'2026-11-02'});assert.deepEqual(pick(back.dots(),PLANNED).slice(0,2),['30 Oct 2026, 18:00 MDT','6 Nov 2026, 17:00']);
});
test('3: an edited plan compared with the saved one, and Replace from date, whose earlier doses are still the saved plan’s',async t=>{
  const h=await boot(t);await h.edit();await h.fill({dose:'5'});assert.ok(h.$('[data-plan-current]'),'both lines are drawn');
  assert.deepEqual(pick(h.dots(),LOGGED),['25 Dec 2026, 17:02 EST']);assert.deepEqual(pick(h.dots(),PLANNED),[],'the saved plan has a line and no dots, as before');assert.equal(pick(h.dots(),'Planned: Tirzepatide, 5 mg, ')[0],'1 Jan 2027, 17:00 EST');
  // Looking along the graph draws it again.
  const before=h.dots();h.$('[data-draft-graph]').onkeydown({key:'ArrowRight',preventDefault(){}});assert.ok(h.$('[data-draft-graph]').dataset.time);assert.deepEqual(h.dots(),before);
  await h.go('#plan');h.all('[data-plan-replace]').find(b=>b.dataset.planReplace===h.made.plan).click();await settle();await h.fill({from_date:'2027-01-10',dose:'5'});
  assert.deepEqual([pick(h.dots(),PLANNED),pick(h.dots(),'Planned: Tirzepatide, 5 mg, ')],[['1 Jan 2027, 17:00 EST','8 Jan 2027, 17:00 EST'],['15 Jan 2027, 17:00 EST','22 Jan 2027, 17:00 EST']]);
  const home=await boot(t,{zone:HOME});await home.edit();await home.fill({dose:'5'});assert.ok(home.$('[data-plan-current]'));assert.ok(home.dots().length>2);assert.doesNotMatch(home.dots().join(),/CET/);
});
const units=async({ok,made,fields})=>{await ok('medications','POST',{name:'Sample units',route:'Injection',halfLife:30,tmax:10,F:1,dose_unit:'IU'});const {id}=(await ok('bootstrap')).choices.find(m=>m.name==='Sample units');made.units=(await ok('plans','POST',{...fields,medication_id:id,dose:500,dose_unit:'IU'})).id;};
test('3: medicines in mg and in IU, a combination medicine, and both together',async t=>{
  const h=await boot(t,{seed:units});await h.create();assert.equal(h.all('#plan-preview svg[role="img"]').length,2);assert.equal(pick(h.dots(),'Planned: Sample units, 500 IU, ')[0],'1 Jan 2027, 23:00 CET');assert.equal(pick(h.dots(),PLANNED)[0],'1 Jan 2027, 23:00 CET');
  await h.edit(h.made.units);await h.fill({dose:'600'});assert.ok(h.$('[data-plan-current]'));assert.equal(pick(h.dots(),'Planned: Sample units, 600 IU, ')[0],'1 Jan 2027, 17:00 EST');assert.equal(pick(h.dots(),PLANNED)[0],'1 Jan 2027, 17:00 EST');
  const pair=await boot(t,{medicine:'glemway',amount:1.7});await pair.create({medication_id:'tirzepatide',dose:'2.5'});assert.deepEqual(pick(pair.dots(),'Glemway: 1.7 mg/1.7 mg, '),['25 Dec 2026, 23:02 CET']);assert.equal(pick(pair.dots(),'Planned: Glemway, 1.7 mg/1.7 mg, ')[0],'1 Jan 2027, 23:00 CET');assert.equal(pick(pair.dots(),PLANNED)[0],'28 Dec 2026, 17:00');
  await pair.edit();await pair.fill({dose:'2.4'});assert.equal(pick(pair.dots(),'Planned: Glemway, 2.4 mg/2.4 mg, ')[0],'1 Jan 2027, 17:00 EST');assert.deepEqual(pick(pair.dots(),'Glemway: 1.7 mg/1.7 mg, '),['25 Dec 2026, 17:02 EST']);
});
test('3: a coach who can change the plan sees the names by the person’s settings; one who can only read has no editor',async t=>{
  const h=await boot(t,{coach:1});await h.edit();assert.ok(h.$('#coach-plan-dialog #plan-form'));await h.fill({dose:'5'});assert.deepEqual(pick(h.dots(),LOGGED),['25 Dec 2026, 17:02 EST']);assert.equal(pick(h.dots(),'Planned: Tirzepatide, 5 mg, ')[0],'1 Jan 2027, 17:00 EST');
  const home=await boot(t,{coach:1,zone:HOME});await home.edit();await home.fill({dose:'5'});assert.deepEqual(pick(home.dots(),LOGGED),['25 Dec 2026, 17:02']);
  const watch=await boot(t,{coach:0});await watch.go('#plan');assert.equal(watch.$('[data-plan-edit]'),null);assert.equal(watch.$('[data-action="plan-new"]'),null);
});
test('3: the graph itself: it is on the clock of the zone the form has, a dose has its plan’s zone, and where the clocks agree it is to the letter what it was',async t=>{
  for(const [zone,named] of [[NY,true],[HOME,false],['Europe/Oslo',false]]){
    const h=await boot(t,{zone}),data=await h.ok('bootstrap'),[saved]=data.plans,options={now:h.now,oldId:saved.id};
    for(const p of [{...saved,dose:5,timezone:HOME},{...saved,dose:5}]){
      const plot=plannerUI.draftPlot(data,p,options),svg=plannerUI.draftChart(plot),undo=text=>text.replace(/ (?:CET|EST)(?=<\/title>)/g,'');assert.equal(plot.settings.timezone,p.timezone);assert.ok(plot.planned.length&&plot.planned.every(o=>o.timezone===p.timezone));
      assert.ok(plot.compare);assert.deepEqual([...new Set(svg.match(/[A-Z]{3}(?=<\/title>)/g))],named?[p.timezone===NY?'EST':'CET']:[],zone);assert.doesNotMatch(undo(svg),/CET|EST/,'only the titles name it');
      const {compare,...alone}=plot,single=plannerUI.draftChart(alone);assert.equal(undo(single),renderChart(alone));assert.equal(single===renderChart(alone),!named);
    }
  }
});

// Next doses and the notice before saving. A moved dose the saved plan keeps, or one the save would remove, is on the saved plan's
// clock. Since plan-edit-zone-1 the form's own times are too, as its time field says, and they name the zone in the same way.
const next=h=>h.all('#plan-next-doses li').map(li=>[li.dataset.nextDose,plain(h.$('.next-dose-text',li).textContent),!!h.$('button',li)]);
const kept=({ok,made})=>ok(`occurrences/${made.plan}:2026-12-25`,'PUT',{action:'move',date:'2026-12-25',time:'20:30'}),later=({ok,made})=>ok(`occurrences/${made.plan}:2027-01-08`,'PUT',{action:'move',date:'2027-01-08',time:'20:30'});
test('Next doses: a moved dose the saved plan keeps and the form’s own doses name that plan’s zone, the one its time field has',async t=>{
  for(const [options,name,label=/^CET/] of [[{},' EST',/^EST/],[{zone:HOME},''],[{zone:HOME,settings:{timezone:NY}},' CET'],[{zone:'Europe/Oslo'},'']]){
    const h=await boot(t,{logged:null,seed:kept,...options});await h.edit();await h.fill({dose:'5'});
    const [first,...own]=next(h);assert.deepEqual(first,['moved',`Fri 25 Dec, moved to 20:30${name}, 2.5 mg`,false],name);
    assert.ok(own.some(([kind,text,button])=>kind==='planned'&&text===`Fri 1 Jan 2027, 17:00${name}, 5 mg`&&button),name);for(const [,text] of own)assert.equal(text.match(/ [A-Z]{3}(?=,)/)?.[0]??'',name);
    assert.match(plain(h.$('[data-zone-label]').textContent),label);
  }
  const day=await boot(t,{logged:null,seed:({ok,made})=>ok(`occurrences/${made.plan}:2026-12-25`,'PUT',{action:'move',date:'2026-12-27',time:'20:30'})});await day.edit();await day.fill({dose:'5'});assert.equal(next(day)[0][1],'Fri 25 Dec, moved to Sun 27 Dec 20:30 EST, 2.5 mg');
});
test('a moved dose that will be removed: Next doses and the notice before saving name the saved plan’s zone; nothing is sent before Save anyway',async t=>{
  for(const [options,name] of [[{},' EST'],[{zone:HOME},''],[{settings:{time_format:'12'}},' EST']]){
    const h=await boot(t,{seed:later,...options}),time=options.settings?'8:30 pm':'20:30';await h.edit();await h.fill({interval_days:'10'});const item=`8 Jan 2027 (moved to ${time}${name})`;
    assert.deepEqual(next(h).find(([kind])=>kind==='removed'),['removed',`${item} Will be removed`,false],name);
    const from=h.writes().length;h.$('#plan-form').querySelector('[type="submit"]').click();await settle();assert.equal(plain(h.$('#plan-save-notice-text').textContent),`1 moved dose no longer fits the new schedule and will be removed: ${item}. Save anyway?`);assert.equal(h.writes().length,from);
  }
});
test('a removed dose whose plan isn’t known names nothing',async t=>{
  const h=await boot(t),data=await h.ok('bootstrap'),o={plan_id:h.made.plan,original_date:'2027-01-08',status:'planned',scheduled_at:'2027-01-09T01:30:00.000Z'};
  assert.equal(plannerUI.removedItemText(data,o,h.now),'8 Jan 2027 (moved to 20:30 EST)');assert.doesNotMatch(plannerUI.removedItemText({...data,plans:[]},o,h.now),/[A-Z]{3}/);
});

test('Overview’s next dose and the Logbook’s plan line name the zone as before, once',async t=>{
  const h=await boot(t);assert.match(plain(h.$('.next-plans').textContent),/· Fri 1 Jan 2027 17:00 EST · in 7 days$/);await h.go('#jabs');assert.match(plain(h.$('.plan-line').textContent),/Fri 1 Jan 2027 17:00 EST/);assert.doesNotMatch(plain(h.$('.plan-line').textContent),/EST.*EST/);
});
test('2: the row itself: the name is the only new text, within the same element',async t=>{
  for(const [zone,name] of [[NY,' EST'],[HOME,'']]){
    const h=await boot(t,{zone}),data=await h.ok('bootstrap'),[o]=occurrences(data,h.now,h.now+8*DAY),button=(action,text)=>`<button data-occurrence="${h.made.plan}:2027-01-01" data-occ-action="${action}">${text}</button>`;
    assert.equal(plannerUI.occurrenceRow(data,o,h.now),`<article class="occurrence-row" data-compact-entry><div class="entry-content"><div class="entry-heading"><strong class="entry-subject">Tirzepatide · <span class="entry-unit">2.5${NBSP}mg</span></strong><span class="entry-date">1 Jan 2027, 17:00${name}</span><span class="entry-status muted">Planned</span></div></div><div class="button-row">${button('move','Move')}${button('skip','Skip')}${button('taken','Mark as taken')}</div></article>`);
  }
});
test('plan-zone-1 shell and wiring: the version, no new shell file, one rule for the zone, the graph module as it was',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);const source=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
  for(const file of ['public/lib/due-ui.js','public/lib/day-view.js','public/app.js'])assert.doesNotMatch(source(file),/offsetMinutes/,file+': the comparison is in planner-ui.js zoneName');
  assert.equal(source('public/lib/planner-ui.js').match(/offsetMinutes\(/g).length,2,'both in zoneName');for(const file of ['mcp-ui/charts.js','server/mcp-chart.js'])assert.doesNotMatch(source(file),/doseTime|zoneName/,file);
});
test('plan-zone-1 review pages: one h1, no script, form or vh units, the texts, in both themes',async()=>{
  const {PLAN_ZONE_PAGES}=await import('../scripts/plan-zone-previews.mjs');assert.deepEqual(PLAN_ZONE_PAGES,['01-plan-upcoming-zone','02-day-planned-zone-dark','03-overview-answered-plan-clock']);
  const date=text=>`<span class="entry-date">${text}</span>`,texts=[['<h2>Upcoming</h2>',date('1 Jan 2027, 17:00 EST'),date('9 Jan 2027, 18:00 EST')+'<span class="entry-status muted">Moved from Fri 8 Jan 2027</span>',date('15 Jan 2027, 17:00 EST')+'<span class="entry-status muted">Skipped</span>'],
    ['<h2 id="day-view-title">Fri 1 Jan 2027</h2>','<h3>Planned</h3>',date('1 Jan 2027, 17:00 CET')],['<h2 id="due-title">Did you take it?</h2>','<p role="status">Tirzepatide · Logged · 16:52 EST</p>','>Undo</button>']];
  PLAN_ZONE_PAGES.forEach((name,i)=>{
    const file=new URL(`../../previews/${name}.html`,import.meta.url);assert.ok(existsSync(file),name+': run scripts/preview.mjs first');
    const html=readFileSync(file,'utf8');assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.ok(html.includes(`<html lang="en" data-theme="${i===1?'dark':'light'}">`),name);assert.ok(html.includes('--preview-width:1440px'),'fills the window it is looked at in');
    assert.doesNotMatch(html,/<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    const body=html.split('<body>')[1],ids=[...body.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name+' duplicate id');
    assert.match(body,/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · (?:Fri 25|Sat 26) Dec 2026, \d\d:\d\d in (?:Copenhagen|New York) · /);for(const text of texts[i])assert.ok(body.includes(text),`${name}: ${text}`);
  });
});
