import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { MiniEvent, choose, paste } from './mini-dom.mjs';
import { bootApp, settle, sleep } from './amount-app.mjs';
import * as plannerUI from '../public/lib/planner-ui.js';
import { bindTimeFields } from '../public/lib/entry-time.js';
import { occurrences, wallInstant } from '../public/lib/planner.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';

// plan-edit-zone-1: Edit plan and Replace from date work in the plan's own time zone and say which one it is; moving the plan to
// the account's zone is a choice of its own. The real app.js, its modules, the server and a database.
const HOME='Europe/Copenhagen',NY='America/New_York',TOKYO='Asia/Tokyo',OSLO='Europe/Oslo',PHOENIX='America/Phoenix',DENVER='America/Denver',DAY=86400000;
const iso=value=>new Date(value).toISOString(),plain=text=>(text??'').replace(/\s+/g,' ').trim(),MORNING='2026-12-26T09:00:00Z';
const FIELDS=['medication_id','rule','interval_days','local_time','timezone','start_date','end_date','max_count','dose','steps','weekdays','dates','fold'];
const fieldsOf=plan=>Object.fromEntries(FIELDS.map(key=>[key,plan[key]??(['steps','weekdays','dates'].includes(key)?[]:null)]));

// The person's account with one plan, weekly on Fridays at 17:00 on the clock of `zone` from 27 Nov 2026, seen at `now`.
// seed: what happened to it before. coach: a planning coach edits it; the coach's own app is on Tokyo's clock and the 12-hour one.
async function boot(t,{zone=NY,settings={},plan={},now=MORNING,seed=async()=>{},coach=false}={}) {
  const at=Date.parse(now),account={timezone:HOME,time_format:'24',weight_unit:'kg',...settings},made={};let time=at-400*DAY,link;
  const h=await bootApp(t,{now:at,coach,hash:'#home',app:{now:()=>time},seed:async s=>{
    const ok=async(...args)=>{const r=await s.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;};
    if(coach)await ok('setup','POST',{timezone:TOKYO,time_format:'12',weight_unit:'kg',skip:true},{user:'coach'});
    await ok('settings','PUT',account);
    made.plan=(await ok('plans','POST',{medication_id:'tirzepatide',rule:'interval',interval_days:7,local_time:'17:00',timezone:zone,start_date:'2026-11-27',dose:2.5,...plan})).id;
    time=at;await seed({ok,made,at});if(!coach)return;
    const uid=email=>s.DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(email).user_id;link=crypto.randomUUID();
    s.DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(link,uid('owner@example.test'),uid('coach@example.test'),'Sample person','',1,'K4P8','WXYZ',at);
  }});
  const all=(selector,host=h.document)=>host.querySelectorAll(selector),form=()=>h.$('#plan-form'),drawn=async()=>{await sleep(200);await settle();};
  Object.assign(h,{made,at,all,form,
    ok:async(...args)=>{const r=await h.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},
    async edit(id=made.plan){await h.go('#plan');all('[data-plan-edit]').find(b=>b.dataset.planEdit===id).click();await settle();return h;},
    async replace(id=made.plan){await h.go('#plan');all('[data-plan-replace]').find(b=>b.dataset.planReplace===id).click();await settle();return h;},
    async create(){await h.go('#plan');h.$('[data-action="plan-new"]').click();await settle();return h;},
    // The preview follows a short pause in typing; it must not draw in the page of the next test.
    async fill(values){for(const [name,value] of Object.entries(values)){const field=h.$(`[name="${name}"]`,form());if(name==='medication_id')choose(field,value);else{paste(field,value);field.dispatchEvent(new MiniEvent('change',{bubbles:true}));}}await drawn();return h;},
    choice:()=>h.$('[name="account_zone"]',form()),
    async move(on=true){const box=h.choice();assert.ok(box,'the choice to move the plan');box.checked=on;for(const type of ['input','change'])box.dispatchEvent(new MiniEvent(type,{bubbles:true}));await drawn();return h;},
    async press(selector){h.$(selector,form()).click();await drawn();return h;},
    async submit(){const from=h.writes().length;h.$('[type="submit"]',form()).click();await settle();return h.writes().slice(from);},
    label:()=>plain(h.$('[data-zone-label]',form()).textContent),question:()=>plain(h.$('[data-clock-question]',form()).textContent),
    says:()=>all('#plan-form > p.fine').map(n=>plain(n.textContent)).filter(text=>/time zone|clock/.test(text)),
    next:()=>all('#plan-next-doses li').map(li=>[li.dataset.nextDose,plain(h.$('.next-dose-text',li).textContent)]),
    dots:()=>all('#plan-preview title').map(n=>plain(n.textContent)),
    readout:()=>plain(h.$('[data-draft-readout] > span')?.textContent)});
  if(coach){h.$('#app').insertAdjacentHTML('beforeend',`<button type="button" data-view-select="coach:${link}">Open</button>`);h.$('[data-view-select]').click();await settle(120);}
  return h;
}
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
// The moment a text such as "Fri 1 Jan 2027, 17:00 EST, 5 mg" gives on the clock of `zone`; a day without a year is in 2026.
const moment=(text,zone)=>{const [,day,month,year='2026',time]=/(\d{1,2}) ([A-Z][a-z]{2})(?: (\d{4}))?,(?: moved to)? (\d\d:\d\d)/.exec(text);return iso(wallInstant(`${year}-${String(MONTHS.indexOf(month)+1).padStart(2,'0')}-${day.padStart(2,'0')}`,time,zone));};
// Save the open form. One request goes out: the plan as it was with only `change`. Then the server's own doses are the ones Next
// doses and the graph showed before it, at the same moments.
async function saves(h,change,extra={}) {
  const old=(await h.ok('bootstrap')).plans.find(p=>p.id===h.made.plan),zone=change.timezone??old.timezone;
  const rows=h.next().filter(([kind])=>kind==='planned').map(([,text])=>moment(text,zone)),dots=h.dots().filter(text=>text.startsWith('Planned: ')).map(text=>moment(text.split(', ').slice(2).join(', '),zone));
  const written=await h.submit();assert.deepEqual(written.map(r=>[r.method,r.path,r.status]),[['PUT','plans/'+old.id,200]]);
  const {plan,...rest}=written[0].body;assert.deepEqual(rest,extra);assert.deepEqual(fieldsOf(plan),{...fieldsOf(old),...change});
  const data=await h.ok('bootstrap'),planned=occurrences(data,h.at,h.at+400*DAY).filter(o=>o.status==='planned').map(o=>iso(o.at));
  assert.ok(rows.length>=4&&dots.length>=3);assert.deepEqual(rows,planned.slice(0,rows.length),'Next doses is what the server has');assert.deepEqual(dots,planned.filter(at=>Date.parse(at)<=h.at+30*DAY),'the graph is what the server has');
  const saved=data.plans.find(p=>p.replaces_id===old.id);assert.equal(saved.timezone,zone);return {old,saved,data};
}
const APART=(plan,account)=>`This plan is saved in the time zone ${plan}. Your account is set to ${account}.`,GAPS='Recurring clock-change gaps stay visible for you to move.',HINT='The clock time above stays the same, so doses can fall earlier or later. Next doses shows when.';
const TODAY='New plans use the time zone in Settings. '+GAPS,CITY={[NY]:'New York (America)',[HOME]:'Copenhagen (Europe)',[TOKYO]:'Tokyo (Asia)',[OSLO]:'Oslo (Europe)',[PHOENIX]:'Phoenix (America)',[DENVER]:'Denver (America)'};
// [what it is, options, the time field's zone, what a time names]. The first dose of all is at 17:00 on the plan's own clock.
const CASES=[
  ['a plan in New York, an account in Copenhagen',{},'EST (UTC-5)',' EST'],
  ['the other way round',{zone:HOME,settings:{timezone:NY}},'CET (UTC+1)',' CET'],
  ['a plan in a zone that stays an offset',{zone:TOKYO},'UTC+9',' GMT+9'],
  ['an account where it is another day',{settings:{timezone:TOKYO}},'EST (UTC-5)',' EST'],
  ['clocks that differ part of the year, now',{zone:PHOENIX,settings:{timezone:DENVER},plan:{start_date:'2026-05-29'},now:'2026-06-27T15:00:00Z'},'MST (UTC-7)',' MST'],
  ['clocks that differ part of the year, not now',{zone:PHOENIX,settings:{timezone:DENVER}},'MST (UTC-7)',''],
];
const first=options=>options.now?'Fri 3 Jul':'Fri 1 Jan 2027';

test('only the dose changed: the plan keeps its zone and the time it is taken; the editor says which zone that is',async t=>{
  for(const [name,options,label,said] of CASES){
    const h=await (await boot(t,options)).edit(),zone=options.zone??NY,account=options.settings?.timezone??HOME;
    assert.equal(h.label(),label,name);assert.deepEqual(h.says(),[APART(CITY[zone],CITY[account]),HINT,GAPS],name);assert.equal(h.choice().checked,false,name+': off when the editor opens');assert.equal(plain(h.choice().parentElement?.textContent??h.choice().closest('label').textContent),'Move this plan to '+CITY[account]);
    assert.equal(h.next()[0][1],`${first(options)}, 17:00${said}, 2.5 mg`,name);await h.fill({dose:'5'});assert.equal(h.next()[0][1],`${first(options)}, 17:00${said}, 5 mg`,name);
    assert.ok(h.dots().some(text=>text===`Planned: Tirzepatide, 5 mg, ${first(options).slice(4)}${options.now?' 2026':''}, 17:00${said}`),name+': '+h.dots());await saves(h,{dose:5});
  }
});
test('only the time changed: it is a time on the plan’s own clock',async t=>{
  for(const [name,options,,said] of CASES.slice(0,4)){const h=await (await boot(t,options)).edit();await h.fill({local_time:'19:30'});assert.equal(h.next()[0][1],`Fri 1 Jan 2027, 19:30${said}, 2.5 mg`,name);await saves(h,{local_time:'19:30'});}
});
test('only the choice: the clock time stays, the zone becomes the account’s, and Next doses, the graph and the time field show it before saving',async t=>{
  for(const [name,options,label,said] of [CASES[0],CASES[1],CASES[2],['clocks that differ part of the year',CASES[4][1]]].map(([name,options],i)=>[name,options,['CET (UTC+1)','EST (UTC-5)','CET (UTC+1)','MDT (UTC-6)'][i],[' CET',' EST',' CET',' MDT'][i]])){
    const h=await (await boot(t,options)).edit(),account=options.settings?.timezone??HOME;await h.move();
    assert.equal(h.label(),label,name);assert.equal(h.$('[name="local_time"]').value,'17:00');assert.deepEqual(h.says(),[APART(CITY[options.zone??NY],CITY[account]),HINT,GAPS],'what is saved does not change before saving');
    assert.equal(h.next()[0][1],`${first(options)}, 17:00${said}, 2.5 mg`,name);assert.ok(h.dots().filter(text=>text.startsWith('Planned: ')).every(text=>text.endsWith(', 17:00'+said)),name);assert.ok(h.readout().endsWith(said),name+': '+h.readout());
    const {saved}=await saves(h,{timezone:account});
    // The plan is on the account's clock from now on: the editor is as for any other plan.
    await h.edit(saved.id);assert.equal(h.choice(),null);assert.deepEqual(h.says(),[TODAY]);assert.equal(h.label(),label);assert.equal((await h.submit()).length,0);
  }
});
test('the choice and another change together',async t=>{
  const h=await (await boot(t)).edit();await h.fill({dose:'5'});await h.move();await h.fill({local_time:'08:00'});assert.equal(h.next()[0][1],'Fri 1 Jan 2027, 08:00 CET, 5 mg');await saves(h,{dose:5,local_time:'08:00',timezone:HOME});
});
test('the choice taken back, and a form left as it was, send nothing',async t=>{
  for(const [name,options] of [...CASES,['one clock under two names',{zone:OSLO}],['the account’s own zone',{zone:HOME}]]){
    const h=await (await boot(t,options)).edit();assert.deepEqual(await h.submit(),[],name);assert.equal(h.message(),'No changes to save.');assert.equal(h.form(),null);
  }
  const h=await (await boot(t)).edit(),before=[h.label(),h.next(),h.dots(),h.readout(),h.says()];await h.move();assert.notDeepEqual([h.label(),h.next(),h.dots(),h.readout(),h.says()],before);
  await h.move(false);assert.deepEqual([h.label(),h.next(),h.dots(),h.readout(),h.says()],before);assert.deepEqual(await h.submit(),[]);assert.equal(h.message(),'No changes to save.');
  // Taken back after another change, only that change is saved.
  const other=await (await boot(t)).edit();await other.move();await other.fill({dose:'5'});await other.move(false);await saves(other,{dose:5});
});
test('Replace from date: the date, the time and the later doses are on the plan’s own clock; the choice works there too',async t=>{
  const h=await (await boot(t)).replace();assert.equal(h.label(),'EST (UTC-5)');assert.equal(h.choice().checked,false);await h.fill({from_date:'2027-01-10',dose:'5'});
  assert.deepEqual(h.next().slice(0,2).map(([,text])=>text),['Fri 15 Jan 2027, 17:00 EST, 5 mg','Fri 22 Jan 2027, 17:00 EST, 5 mg']);
  const [put]=await h.submit();assert.deepEqual([put.path,put.body.from_date,put.body.plan.timezone,put.body.plan.dose,put.status],['plans/'+h.made.plan,'2027-01-10',NY,5,200]);
  assert.deepEqual(occurrences(await h.ok('bootstrap'),h.at,h.at+28*DAY).map(o=>[iso(o.at),o.dose]),[['2027-01-01T22:00:00.000Z',2.5],['2027-01-08T22:00:00.000Z',2.5],['2027-01-15T22:00:00.000Z',5],['2027-01-22T22:00:00.000Z',5]]);
  // Moved from 10 Jan on: the doses before it stay on New York's clock.
  const moved=await (await boot(t)).replace();await moved.fill({from_date:'2027-01-10'});await moved.move();assert.equal(moved.next()[0][1],'Fri 15 Jan 2027, 17:00 CET, 2.5 mg');
  assert.deepEqual(moved.dots().filter(text=>text.startsWith('Planned: ')).map(text=>text.split(', ').slice(2).join(', ')),['1 Jan 2027, 23:00 CET','8 Jan 2027, 23:00 CET','15 Jan 2027, 17:00 CET','22 Jan 2027, 17:00 CET']);
  const [sent]=await moved.submit();assert.deepEqual([sent.body.from_date,sent.body.plan.timezone,sent.status],['2027-01-10',HOME,200]);
  assert.deepEqual(occurrences(await moved.ok('bootstrap'),moved.at,moved.at+28*DAY).map(o=>iso(o.at)),['2027-01-01T22:00:00.000Z','2027-01-08T22:00:00.000Z','2027-01-15T16:00:00.000Z','2027-01-22T16:00:00.000Z']);
  // Only the date, nothing else changed: nothing to save, as before.
  const same=await (await boot(t)).replace();await same.fill({from_date:'2027-01-10'});assert.deepEqual(await same.submit(),[]);
});
test('a new plan follows Settings, beside a plan in another zone',async t=>{
  const h=await (await boot(t)).create();assert.equal(h.choice(),null);assert.deepEqual(h.says(),[TODAY]);assert.match(h.label(),/^CET/);
  await h.fill({medication_id:'ozempic',interval_days:'7',start_date:'2026-12-28',local_time:'17:00',dose:'0.5'});assert.equal(h.next()[0][1],'Mon 28 Dec, 17:00, 0.5 mg');
  const [post]=await h.submit();assert.deepEqual([post.method,post.path,post.body.timezone,post.status],['POST','plans',HOME,201]);
});
test('one clock under two zone names: the editor says so and offers no choice, and the plan keeps its zone',async t=>{
  for(const [zone,account] of [[OSLO,HOME],['America/Toronto',NY]]){
    const h=await (await boot(t,{zone,settings:{timezone:account}})).edit(),city=zone===OSLO?CITY[OSLO]:'Toronto (America)';assert.equal(h.choice(),null);
    assert.deepEqual(h.says(),[`This plan is saved in the time zone ${city}. Your account is set to ${CITY[account]}, which has the same clock.`,GAPS]);
    await h.fill({dose:'5'});assert.equal(h.next()[0][1],'Fri 1 Jan 2027, 17:00, 5 mg');assert.doesNotMatch(h.dots().join(),/ [A-Z]{3}/);await saves(h,{dose:5});
  }
});
test('Now, and a time on another day on the other clock',async t=>{
  // Sat 26 Dec at 03:30 in Copenhagen is still Fri 25 Dec, 21:30, in New York.
  const h=await (await boot(t,{now:'2026-12-26T02:30:00Z',plan:{local_time:'20:00'}})).edit();await h.press('[data-time-now]');
  assert.deepEqual([h.$('[name="start_date"]').value,h.$('[name="local_time"]').value,h.label()],['2026-12-25','21:30','EST (UTC-5)']);assert.equal(plain(h.$('[data-dose-start]').textContent),'25 Dec');
  await h.move();await h.press('[data-time-now]');assert.deepEqual([h.$('[name="start_date"]').value,h.$('[name="local_time"]').value,h.label()],['2026-12-26','03:30','CET (UTC+1)']);
  // Fridays at 20:00 in New York are Saturdays at 02:00 in Copenhagen: the weekday is the plan's own, also after moving it.
  const weekly=await (await boot(t,{plan:{rule:'weekdays',interval_days:null,weekdays:[5],local_time:'20:00'}})).edit();assert.equal(weekly.next()[0][1],'Fri 1 Jan 2027, 20:00 EST, 2.5 mg');await weekly.fill({dose:'5'});await saves(weekly,{dose:5});
  const moved=await (await boot(t,{plan:{rule:'weekdays',interval_days:null,weekdays:[5],local_time:'20:00'}})).edit();await moved.move();assert.equal(moved.next()[0][1],'Fri 1 Jan 2027, 20:00 CET, 2.5 mg');await saves(moved,{timezone:HOME});
});
test('a clock time that happens twice, or not at all, is asked about in the plan’s own zone',async t=>{
  // New York's clocks go back on Sun 1 Nov 2026 and forward on Sun 14 Mar 2027; Copenhagen's on 25 Oct 2026 and 28 Mar 2027.
  const TWICE=city=>`01:30 happened twice that night. Before or after the clocks went back? ${city}.BeforeAfter`;
  const h=await (await boot(t)).edit();await h.fill({start_date:'2026-11-01',local_time:'01:30'});assert.equal(h.question(),TWICE(CITY[NY]));
  const refused=await h.submit();assert.deepEqual(refused,[]);assert.match(plain(h.$('#plan-error').textContent),/^01:30 happened twice that night\./);
  await h.press('[data-clock-answer="later"]');await saves(h,{start_date:'2026-11-01',local_time:'01:30',fold:'later'});
  // Moved, the question goes; taken back, it is there again with its answer.
  const back=await (await boot(t)).edit();await back.fill({start_date:'2026-11-01',local_time:'01:30'});await back.press('[data-clock-answer="later"]');await back.move();assert.equal(back.question(),'');await back.move(false);
  assert.equal(back.question(),TWICE(CITY[NY]));assert.equal(back.$('[data-clock-answer="later"]').getAttribute('aria-pressed'),'true');await saves(back,{start_date:'2026-11-01',local_time:'01:30',fold:'later'});
  // A plan saved with "After" and moved and moved back is as it was; so is one whose time only happens twice on the other clock.
  for(const start_date of ['2026-11-01','2026-10-25']){
    const same=await (await boot(t,{plan:{start_date,local_time:start_date==='2026-11-01'?'01:30':'02:30',fold:'later'}})).edit();await same.move();if(start_date==='2026-10-25')assert.match(same.question(),/^02:30 happened twice that night\..* Copenhagen \(Europe\)\./);await same.move(false);assert.deepEqual(await same.submit(),[],start_date);
  }
  const gap=await (await boot(t)).edit();await gap.fill({start_date:'2027-03-14',local_time:'02:30'});assert.equal(gap.question(),`02:30 did not exist that night because the clocks went forward. Pick another time. ${CITY[NY]}.`);assert.deepEqual(await gap.submit(),[]);
  await gap.move();assert.equal(gap.question(),'');assert.equal(gap.next()[0][1],'Sun 14 Mar 2027, 02:30 CET, 2.5 mg');
  await gap.fill({start_date:'2027-03-28'});assert.ok(gap.question().endsWith(CITY[HOME]+'.'));
});
test('the 12-hour clock',async t=>{
  const h=await (await boot(t,{settings:{time_format:'12'}})).edit();await h.fill({dose:'5'});assert.equal(h.next()[0][1],'Fri 1 Jan 2027, 5:00 pm EST, 5 mg');assert.ok(h.dots().includes('Planned: Tirzepatide, 5 mg, 1 Jan 2027, 5:00 pm EST'));
  await h.move();assert.equal(h.next()[0][1],'Fri 1 Jan 2027, 5:00 pm CET, 5 mg');const [put]=await h.submit();assert.deepEqual([put.body.plan.timezone,put.body.plan.local_time,put.body.plan.dose],[HOME,'17:00',5]);
});
test('a combination medicine, and a medicine in IU',async t=>{
  const pair=await (await boot(t,{plan:{medication_id:'glemway',dose:1.7}})).edit();await pair.fill({dose:'2.4'});assert.match(pair.next()[0][1],/^Fri 1 Jan 2027, 17:00 EST, 2\.4 mg\/2\.4 mg/);assert.ok(pair.dots().includes('Planned: Glemway, 2.4 mg/2.4 mg, 1 Jan 2027, 17:00 EST'));
  const [put]=await pair.submit();assert.deepEqual([put.body.plan.timezone,put.body.plan.dose,put.status],[NY,2.4,200]);
  const seed=async({ok,made})=>{await ok('medications','POST',{name:'Sample units',route:'Injection',halfLife:30,tmax:10,F:1,dose_unit:'IU'});const {id}=(await ok('bootstrap')).choices.find(m=>m.name==='Sample units');made.units=(await ok('plans','POST',{medication_id:id,rule:'interval',interval_days:7,local_time:'17:00',timezone:NY,start_date:'2026-11-27',dose:500,dose_unit:'IU'})).id;};
  for(const [on,zone,said] of [[false,NY,'EST'],[true,HOME,'CET']]){const h=await boot(t,{seed});await h.edit(h.made.units);await h.fill({dose:'600'});if(on)await h.move();assert.equal(h.next()[0][1],`Fri 1 Jan 2027, 17:00 ${said}, 600 IU`);const [sent]=await h.submit();assert.deepEqual([sent.body.plan.timezone,sent.body.plan.dose_unit,sent.status],[zone,'IU',200]);}
});
test('a planning coach edits in the plan’s own zone and reads whose account it is; the coach’s own clock plays no part',async t=>{
  const COACH=`This plan is saved in the time zone ${CITY[NY]}. This person's account is set to ${CITY[HOME]}.`;
  const h=await (await boot(t,{coach:true})).edit();assert.ok(h.$('#coach-plan-dialog #plan-form'));assert.equal(h.label(),'EST (UTC-5)');assert.deepEqual(h.says(),[COACH,HINT,GAPS]);assert.equal(h.choice().checked,false);
  await h.fill({dose:'5'});assert.equal(h.next()[0][1],'Fri 1 Jan 2027, 17:00 EST, 5 mg');await saves(h,{dose:5},{coach_note:''});
  const moved=await (await boot(t,{coach:true})).edit();await moved.move();assert.equal(moved.next()[0][1],'Fri 1 Jan 2027, 17:00 CET, 2.5 mg');await saves(moved,{timezone:HOME},{coach_note:''});
  const back=await (await boot(t,{coach:true})).edit();await back.move();await back.move(false);assert.deepEqual(await back.submit(),[]);
  const oslo=await (await boot(t,{coach:true,zone:OSLO})).edit();assert.equal(oslo.says()[0],`This plan is saved in the time zone ${CITY[OSLO]}. This person's account is set to ${CITY[HOME]}, which has the same clock.`);
  const home=await (await boot(t,{coach:true,zone:HOME})).edit();assert.deepEqual(home.says(),["New plans use this person's time zone. "+GAPS]);assert.equal(home.choice(),null);
});

// Moves and skips saved before the edit: 8 Jan moved to 20:30 that day, 15 Jan skipped, both on the plan's clock.
const changed=async({ok,made})=>{await ok(`occurrences/${made.plan}:2027-01-08`,'PUT',{action:'move',date:'2027-01-08',time:'20:30'});await ok(`occurrences/${made.plan}:2027-01-15`,'PUT',{action:'skip'});};
test('moves and skips: moving the plan keeps them, a moved dose at its own moment, and there is no notice',async t=>{
  const h=await (await boot(t,{seed:changed})).edit();await h.move();
  assert.deepEqual(h.next().slice(0,4),[['planned','Fri 1 Jan 2027, 17:00 CET, 2.5 mg'],['moved','Fri 8 Jan 2027, moved to Sat 9 Jan 2027 02:30 CET, 2.5 mg'],['skipped','Fri 15 Jan 2027 Skipped'],['planned','Fri 22 Jan 2027, 17:00 CET, 2.5 mg']]);
  const written=await h.submit();assert.deepEqual(written.map(r=>[r.method,r.body.plan.timezone,r.status]),[['PUT',HOME,200]]);assert.equal(h.$('[data-plan-save-notice]'),null);
  assert.deepEqual(occurrences(await h.ok('bootstrap'),h.at,h.at+30*DAY).map(o=>[iso(o.at),o.status]),[['2027-01-01T16:00:00.000Z','planned'],['2027-01-09T01:30:00.000Z','planned'],['2027-01-15T16:00:00.000Z','skipped'],['2027-01-22T16:00:00.000Z','planned']]);
});
test('moves and skips: the notice names the ones another schedule removes, on the clock they were saved on, whether or not the plan is moved',async t=>{
  for(const on of [false,true]){
    const h=await (await boot(t,{seed:changed})).edit();await h.fill({interval_days:'10'});if(on)await h.move();
    assert.deepEqual(h.next().filter(([kind])=>kind==='removed').map(([,text])=>text),['8 Jan 2027 (moved to 20:30 EST) Will be removed','15 Jan 2027 (skipped) Will be removed']);
    assert.deepEqual(await h.submit(),[]);assert.equal(plain(h.$('#plan-save-notice-text').textContent).includes('8 Jan 2027 (moved to 20:30 EST), 15 Jan 2027 (skipped)'),true);
    // Another choice closes the notice: what it names may have changed.
    if(on){await h.move(false);assert.equal(h.$('[data-plan-save-notice]'),null);await h.move();await h.submit();}
    const from=h.writes().length;h.$('[data-plan-save="anyway"]').click();await settle();const [put]=h.writes().slice(from);assert.deepEqual([put.body.plan.timezone,put.body.plan.interval_days,put.status],[on?HOME:NY,10,200]);
    const data=await h.ok('bootstrap'),saved=data.plans.find(p=>p.replaces_id===h.made.plan);assert.deepEqual(data.occurrence_overrides.filter(o=>o.plan_id===saved.id),[]);
  }
});

// A dose close to now when the plan is moved, beside the same moment reached by changing only the time, which today's app allows.
const DAILY={interval_days:1,start_date:'2026-12-20'},times=h=>h.next().filter(([kind])=>kind==='planned').map(([,text])=>text.replace(/, 2\.5 mg$/,''));
// One app at a time: the one with only the time changed is read first, the moved one stays open.
const both=async(t,options,clock,zone)=>{const time=await (await boot(t,options)).edit(),opened=times(time);await time.fill({local_time:clock});const earlier=times(time).map(text=>moment(text,options.zone??NY)),moved=await (await boot(t,options)).edit();await moved.move();assert.deepEqual(times(moved).map(text=>moment(text,zone)),earlier);return {moved,opened};};
test('a dose close to now: moved to an earlier clock, today’s dose drops out of Next doses before saving, as when only the time is made earlier',async t=>{
  // Fri 25 Dec, 14:00 in New York and 20:00 in Copenhagen. 17:00 is three hours ahead there and three hours ago here.
  const now='2026-12-25T19:00:00Z',daily=await both(t,{now,plan:DAILY},'11:00',HOME);
  assert.equal(daily.opened[0],'Fri 25 Dec, 17:00 EST');assert.equal(times(daily.moved)[0],'Sat 26 Dec, 17:00 CET');await saves(daily.moved,{timezone:HOME});
  const weekly=await both(t,{now},'11:00',HOME);assert.equal(weekly.opened[0],'Fri 25 Dec, 17:00 EST');assert.equal(times(weekly.moved)[0],'Fri 1 Jan 2027, 17:00 CET');await saves(weekly.moved,{timezone:HOME});
});
test('a dose close to now: moved to a later clock, a dose logged as today’s is not planned again; one that wasn’t is, as with a later time',async t=>{
  // Fri 25 Dec, 18:00 in Copenhagen and 12:00 in New York. Today's 17:00 is an hour ago here and five hours ahead there.
  const now='2026-12-25T17:00:00Z',options={zone:HOME,settings:{timezone:NY},now},jab={medication_id:'tirzepatide',occurred_at:'2026-12-25T16:02:00.000Z',timezone:HOME,dose:2.5,site_id:null,notes:''};
  const linked=({ok,made})=>ok(`occurrences/${made.plan}:2026-12-25`,'POST',{jab,scheduled_at:'2026-12-25T16:00:00.000Z'}),loose=({ok})=>ok('jabs','POST',jab);
  for(const [plan,next] of [[{},'Fri 1 Jan 2027, 17:00 EST'],[DAILY,'Sat 26 Dec, 17:00 EST']])for(const [name,seed,head] of [['logged as the planned dose',linked,next],['logged without a link',loose,'Fri 25 Dec, 17:00 EST'],['not logged',undefined,'Fri 25 Dec, 17:00 EST']]){
    const {moved,opened}=await both(t,{...options,plan,...(seed?{seed}:{})},'23:00',NY);assert.equal(opened[0],next.replace('EST','CET'),name);assert.equal(times(moved)[0],head,name);
    const {data}=await saves(moved,{timezone:NY});assert.equal(occurrences(data,moved.at,moved.at+DAY/2).length,head===next?0:1,name);
  }
});

test('where the zones are the same the editor has none of it: the markup, the texts and the request',async t=>{
  const h=await (await boot(t,{zone:HOME})).edit(),html=h.form().innerHTML;assert.doesNotMatch(html,/account_zone|plan-zone-hint|supply-jab-choice|This plan is saved/);assert.deepEqual(h.says(),[TODAY]);
  const data=await h.ok('bootstrap'),[plan]=data.plans,editor=plannerUI.renderPlanEditor(data,{plan,now:h.at});
  assert.match(editor,/<div data-clock-question aria-live="polite"><\/div>\n    <h2 id="plan-doses-title">Doses<\/h2>/);assert.equal(plannerUI.renderPlanEditor(data,{plan,now:h.at,moved:true}),editor);
  await h.fill({dose:'5'});assert.equal(h.next()[0][1],'Fri 1 Jan 2027, 17:00, 5 mg');assert.doesNotMatch(h.dots().join()+h.readout(),/ [A-Z]{3}/);await saves(h,{dose:5});
});
test('the rule itself: the plan’s own zone until it is moved; the choice where the clocks ever differ in the next year',()=>{
  const settings={timezone:HOME,time_format:'24'},plan=timezone=>({id:'p',medication_id:'tirzepatide',rule:'interval',interval_days:7,local_time:'17:00',timezone,start_date:'2026-11-27',dose:2.5,steps:[]});
  assert.deepEqual([[null],[null,true],[plan(NY)],[plan(NY),true],[{}],[undefined]].map(args=>plannerUI.editorZone({settings},...args)),[HOME,HOME,NY,HOME,HOME,HOME]);
  const offered=(own,account,now='2026-12-26T09:00:00Z')=>/name="account_zone"/.test(plannerUI.renderPlanEditor({settings:{...settings,timezone:account},choices:[],substances:[]},{plan:plan(own),now:Date.parse(now)}));
  for(const now of ['2026-12-26T09:00:00Z','2026-07-01T09:00:00Z']){
    for(const [own,account] of [[NY,HOME],[TOKYO,HOME],[PHOENIX,DENVER],[DENVER,PHOENIX],['UTC','Europe/London'],['Asia/Jerusalem','Europe/Athens'],['America/New_York','America/Chicago']])assert.equal(offered(own,account,now),true,own+' '+account);
    for(const [own,account] of [[OSLO,HOME],[NY,'America/Toronto'],[TOKYO,'Asia/Seoul'],['UTC','Atlantic/Reykjavik'],[HOME,HOME]])assert.equal(offered(own,account,now),false,own+' '+account);
  }
});
test('the time fields of every other form: the answer about a repeated time is asked again when the time changes, as before',()=>{
  // Only the plan editor's form keeps the answers (zoneOf); a form that doesn't pass it forgets them.
  const seen=[];
  for(const zoneOf of [null,()=>NY]){
    const fields=Object.fromEntries([['date','2026-11-01'],['time','01:30'],['fold','reject']].map(([name,value])=>[name,{name,value,dataset:{},ownerDocument:null,type:name}])),listeners={},host={innerHTML:''};
    const form={querySelector:selector=>fields[/\[name="([^"]+)"\]/.exec(selector)?.[1]]??(selector==='[data-clock-question]'?host:null),querySelectorAll:()=>[],addEventListener:(type,run)=>{listeners[type]=run;}};
    bindTimeFields(form,{settings:{timezone:NY,time_format:'24'},zoneOf});fields.fold.value='later';fields.time.value='12:00';listeners.input();fields.time.value='01:30';listeners.input();seen.push(fields.fold.value);
  }
  assert.deepEqual(seen,['reject','later']);
});
test('plan-edit-zone-1 shell and wiring: the version, no new shell file, no free zone field, the graph module as it was',()=>{
  assert.equal(SHELL_VERSION,'repeat-zone-1');assert.equal(SHELL_PATHS.length,92);const source=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8'),app=source('public/app.js');
  assert.doesNotMatch(app,/readPlanFields\(f,data\.settings/);assert.equal(app.match(/planSettings\(/g).length,7,'one function gives the zone to the form, the preview, the rows and the save');
  for(const file of ['mcp-ui/charts.js','server/mcp-chart.js','public/lib/chart.js'])assert.doesNotMatch(source(file),/editorZone|account_zone|zoneOf/,file);
});
test('plan-edit-zone-1 review pages: one h1, no script, form or vh units, the texts, in both themes',async()=>{
  const {PLAN_EDIT_ZONE_PAGES}=await import('../scripts/plan-edit-zone-previews.mjs');assert.deepEqual(PLAN_EDIT_ZONE_PAGES,['01-edit-plan-own-zone','02-edit-plan-moved-zone-dark','03-coach-edit-plan-zone']);
  const list=name=>`<strong>Fri 1 Jan 2027</strong>, 17:00 ${name}, 2.5`,texts=[['<h1>Edit plan</h1>','data-zone-label>EST (UTC-5)</span>',APART(CITY[NY],CITY[HOME]),'aria-describedby="plan-zone-hint"><span>Move this plan to Copenhagen (Europe)',HINT,list('EST'),'1 Jan 2027, 17:00 EST</title>'],
    ['<h1>Edit plan</h1>','data-zone-label>CET (UTC+1)</span>',APART(CITY[NY],CITY[HOME]),'aria-describedby="plan-zone-hint" checked><span>Move this plan to Copenhagen (Europe)',list('CET'),'1 Jan 2027, 17:00 CET</title>'],
    ['<h2>Edit plan</h2>','data-zone-label>EST (UTC-5)</span>',"This person's account is set to Copenhagen (Europe).",'aria-describedby="plan-zone-hint"><span>Move this plan to Copenhagen (Europe)',list('EST')]];
  PLAN_EDIT_ZONE_PAGES.forEach((name,i)=>{
    const file=new URL(`../../previews/${name}.html`,import.meta.url);assert.ok(existsSync(file),name+': run scripts/preview.mjs first');
    const html=readFileSync(file,'utf8');assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.ok(html.includes(`<html lang="en" data-theme="${i===1?'dark':'light'}">`),name);assert.ok(html.includes('--preview-width:1440px'),'fills the window it is looked at in');
    assert.doesNotMatch(html,/<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    const body=html.split('<body>')[1],ids=[...body.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name+' duplicate id');
    assert.match(body,/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · Sat 26 Dec 2026, 10:00 in Copenhagen · /);for(const text of texts[i])assert.ok(body.replaceAll('\u00a0',' ').includes(text),`${name}: ${text}`);
  });
});
