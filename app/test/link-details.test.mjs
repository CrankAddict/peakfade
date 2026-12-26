import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { choose, paste } from './mini-dom.mjs';
import { bootApp, settle } from './amount-app.mjs';
import * as jabController from '../public/lib/jab-controller.js';
import { renderJabForm } from '../public/lib/render.js';
import { occurrence, wallInstant } from '../public/lib/planner.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';

// link-details-1, what Edit dose and a coach's dose details say about the planned dose that a logged dose counts as: the
// plan's time zone, when the dose's own clock shows another time at that moment, and in Edit dose the planned medicine too,
// when the dose has another one. The real app.js, its modules, the server and a database. The main case: a weekly dose on
// Fridays at 17:00 in New York, and the one of Fri 25 Dec 2026 taken in Copenhagen at 22:52, eight minutes before it.
const HOME='Europe/Copenhagen',NY='America/New_York',MIN=60000,NBSP='\u00a0';
const iso=value=>new Date(value).toISOString(),plain=text=>(text??'').replace(/\s+/g,' ').trim();
const WEEKLY={medication_id:'tirzepatide',rule:'interval',interval_days:7,local_time:'17:00',timezone:NY,start_date:'2026-12-25',dose:2.5};
const COUNTS='Counts as your planned dose for ',PLANNED='Planned dose for ',WHEN='Fri 25 Dec · 17:00 New York time',ROLES=[['Read only',0],['Planning coach',1]];
const OTHER='This isn\'t the planned medicine. Saving removes the link to your planned dose',SAVED='Dose saved.';

// The person's account with one plan and one dose that counts as its first planned dose. coach: a coach's role, or null for
// the person's own app. zone, medication and amount: of the logged dose. after: minutes from the planned time to now.
async function boot(t,{coach=null,plan={},zone=HOME,medication='tirzepatide',amount=2.5,settings={},linked=true,after=-5,seed=async()=>{},before=async()=>{}}={}) {
  const PLAN={...WEEKLY,...plan},slot=wallInstant(PLAN.start_date,PLAN.local_time,PLAN.timezone),now=slot+after*MIN,made={slot};let clock=now,link;
  const h=await bootApp(t,{now,coach:coach!==null,hash:coach===null?'#all-entries':'#home',app:{now:()=>clock},seed:async s=>{
    const ok=async(...args)=>{const r=await s.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},set=value=>{clock=value;};
    if(coach!==null)await ok('setup','POST',{timezone:HOME,time_format:'24',weight_unit:'kg',skip:true},{user:'coach'});
    if(Object.keys(settings).length)await ok('settings','PUT',{timezone:HOME,time_format:'24',weight_unit:'kg',...settings});
    set(slot-5*86400000);const tools={ok,set,made,now,PLAN,DB:s.DB};await before(tools);
    made.plan=(await ok('plans','POST',{...PLAN,medication_id:made.planned??PLAN.medication_id})).id;made.at=`occurrences/${made.plan}:${PLAN.start_date}`;
    set(slot-8*MIN);const jab={medication_id:made.taken??medication,occurred_at:iso(clock),timezone:zone,dose:amount,site_id:null,notes:'left side'};
    made.dose=linked?(await ok(made.at,'POST',{jab,scheduled_at:iso(slot)})).logged_jab_id:(await ok('jabs','POST',jab)).id;
    await seed(tools);set(now);
    if(coach===null)return;
    const uid=email=>s.DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(email).user_id;link=crypto.randomUUID();
    s.DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(link,uid('owner@example.test'),uid('coach@example.test'),'Sample person','',coach,'K4P8','WXYZ',now);
  }});
  const asked=[];globalThis.confirm=text=>{asked.push(text);return true;};
  Object.assign(h,{made,asked,now,
    ok:async(...args)=>{const r=await h.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},
    link:()=>{const r=h.DB.sqlite.prepare('SELECT status,logged_jab_id FROM occurrence_overrides ORDER BY rowid DESC').get();return r?[r.status,r.logged_jab_id]:null;},
    // Edit dose in the person's own app.
    async edit(){
      if(h.location.hash!=='#all-entries')await h.go('#all-entries');
      h.$(`[data-edit="${made.dose}"]`).click();await settle();const form=h.$('#jab-form'),field=name=>h.$(`[name="${name}"]`,form),host=()=>h.$('#planned-link',form);
      return {form,field,host,button:()=>host()&&h.$('[data-remove-link]',host()),line:()=>plain(host()&&h.$('.planned-link p.fine',host())?.textContent),note:()=>plain(host()&&h.$('[data-medicine-link]',host())?.textContent),
        alert:()=>plain(host()&&h.$('[role="alert"]',host())?.textContent),said:()=>plain(host()?.textContent),
        async pick(name,value){choose(field(name),value);await settle();},
        async submit(){const from=h.writes().length;h.$('button.primary',form).click();await settle();return h.writes().slice(from).map(r=>[r.method,r.path,r.status]);}};
    },
    // The dose's details as a coach opens them.
    async details(){
      if(h.location.hash!=='#all-entries')await h.go('#all-entries');
      const from=h.requests.length;h.document.querySelectorAll('[data-view-entry="jab"]').find(b=>b.dataset.id===made.dose).click();await settle();
      const dialog=h.$('#view-detail-dialog'),names=dialog.querySelectorAll('dt').map(n=>plain(n.textContent)),values=dialog.querySelectorAll('dd').map(n=>plain(n.textContent));
      const result={names,list:dialog.querySelector('dl').innerHTML,rows:Object.fromEntries(names.map((name,i)=>[name,values[i]])),buttons:dialog.querySelectorAll('button').map(b=>b.getAttribute('aria-label')??plain(b.textContent)),controls:dialog.querySelector('form, a, input, select'),requests:h.requests.slice(from)};
      dialog.close();await settle();return result;
    }});
  if(coach!==null){h.$('#app').insertAdjacentHTML('beforeend',`<button type="button" data-view-select="coach:${link}">Open</button>`);h.$('[data-view-select]').click();await settle(120);}
  return h;
}
const put=h=>[['PUT','jabs/'+h.made.dose,200]];
// Both windows of the same case say the same day and time: first the person's, then the coach's.
async function both(t,when,options,label=when) {
  const h=await boot(t,options),w=await h.edit();assert.equal(w.line(),COUNTS+when,label);
  const c=await boot(t,{...options,coach:0});assert.equal((await c.details()).rows['Counts as'],PLANNED+when,label+': the coach');
}
const JUNE={start_date:'2026-06-26'};

test('a dose logged in another time zone: Edit dose and both coach roles name the plan’s zone, as text alone',async t=>{
  const h=await boot(t),w=await h.edit();assert.equal(w.line(),COUNTS+WHEN);assert.equal(w.field('time').value,'22:52','the dose’s own time beside it');assert.equal(w.field('timezone').value,HOME);
  // The line, its button and the empty place for the medicine's note are what they were.
  assert.equal(w.host().innerHTML,`<div class="planned-link"><p class="fine">${COUNTS}${WHEN}</p><button type="button" class="text-action" data-remove-link>Remove link</button></div><div role="status" data-medicine-link></div>`);
  assert.deepEqual(h.writes(),[]);
  for(const [name,coach] of ROLES){
    const d=await (await boot(t,{coach})).details();assert.equal(d.rows['Counts as'],PLANNED+WHEN,name);assert.equal(d.rows.Date,'25 Dec 2026, 22:52 CET',name);assert.deepEqual(d.names,['Date','Counts as','Medicine','Dose','Notes','Source'],name);
    assert.deepEqual(d.buttons,['Back to my data','Close dialog'],name);assert.equal(d.controls,null,name);assert.deepEqual(d.requests,[],name);
  }
});
test('the other way round: a plan at home, and a dose logged while away',async t=>{
  await both(t,'Fri 25 Dec · 17:00 Copenhagen time',{plan:{timezone:HOME},zone:NY});
});
test('the same time zone, or another zone with the same clock at that moment: the words of before',async t=>{
  for(const [plan,zone] of [[HOME,HOME],[NY,NY],['Europe/Oslo',HOME],[HOME,'Europe/Oslo'],['UTC','Europe/London'],['America/Denver','America/Phoenix'],['America/Phoenix','America/Denver']])
    await both(t,'Fri 25 Dec · 17:00',{plan:{timezone:plan},zone},`${plan} beside ${zone}`);
});
test('zones that differ only in summer time: named in June, not in December, by the planned dose’s own moment',async t=>{
  for(const [plan,zone,place] of [['America/Denver','America/Phoenix','Denver time'],['America/Phoenix','America/Denver','Phoenix time'],['UTC','Europe/London','UTC'],['Europe/London','UTC','London time']])
    await both(t,'Fri 26 Jun · 17:00 '+place,{plan:{timezone:plan,...JUNE},zone},`${plan} beside ${zone}`);
  // Looked at in December, the dose of June keeps its zone and gets its year only in another year.
  const h=await boot(t,{plan:{timezone:'America/Denver',...JUNE},zone:'America/Phoenix'}),{data}=await h.call('bootstrap'),jab=data.jabs.find(j=>j.id===h.made.dose);
  assert.match(jabController.plannedLinkHTML(data,jab,Date.parse('2026-12-26T12:00:00Z')),/Fri 26 Jun · 17:00 Denver time</);assert.match(jabController.plannedLinkHTML(data,jab,Date.parse('2027-01-04T12:00:00Z')),/Fri 26 Jun 2026 · 17:00 Denver time</);
});
test('how a zone is written: its place as in the app’s own list, or its offset when it has none',async t=>{
  for(const [zone,when] of [['America/Argentina/Buenos_Aires','17:00 Argentina / Buenos Aires time'],['UTC','17:00 UTC'],['Asia/Kolkata','17:00 Kolkata time']])await both(t,'Fri 25 Dec · '+when,{plan:{timezone:zone}},zone);
  const h=await boot(t),{data}=await h.call('bootstrap'),o={at:h.made.slot,timezone:'Etc/GMT+5'};
  assert.deepEqual(jabController.plannedWhen(data,o,h.now,HOME),{day:'Fri 25 Dec',time:'17:00 UTC-5'},'a zone name without a place, whose sign is the other way round');
});
test('the 12-hour clock',async t=>{
  await both(t,'Fri 25 Dec · 5:00 pm New York time',{settings:{time_format:'12'}});await both(t,'Fri 25 Dec · 5:00 pm',{settings:{time_format:'12'},plan:{timezone:HOME}});
});
test('a moved planned dose has its current day and time, and its plan’s zone',async t=>{
  const seed=async({ok,made})=>{await ok(made.at,'PUT',{action:'move',date:'2026-12-26',time:'09:30'});await ok(made.at,'PUT',{action:'link',jab_id:made.dose,scheduled_at:iso(wallInstant('2026-12-26','09:30',NY))});};
  await both(t,'Sat 26 Dec · 09:30 New York time',{linked:false,seed});await both(t,'Sat 26 Dec · 09:30',{linked:false,plan:{timezone:HOME},seed:async({ok,made})=>{await ok(made.at,'PUT',{action:'move',date:'2026-12-26',time:'09:30'});await ok(made.at,'PUT',{action:'link',jab_id:made.dose,scheduled_at:iso(wallInstant('2026-12-26','09:30',HOME))});}});
});
test('a plan changed or ended after the dose was linked: the line keeps the zone of the plan it was linked to',async t=>{
  const changes={'another time':{plan:{...WEEKLY,local_time:'18:00'}},'another zone':{plan:{...WEEKLY,timezone:HOME,local_time:'23:30'}},ended:{action:'end'}};
  for(const [name,body] of Object.entries(changes))await both(t,WHEN,{seed:async({ok,set,made,now})=>{set(now-MIN);await ok('plans/'+made.plan,'PUT',body);}},name);
});

test('another medicine: Edit dose names the planned one, in the coach’s words, and the coach’s row has both',async t=>{
  const plan={timezone:HOME},ozempic={plan,medication:'ozempic',amount:1};await both(t,'Fri 25 Dec · 17:00 (planned medicine: Tirzepatide)',ozempic);
  // Both at once: the zone belongs to the time, and the medicine follows it.
  await both(t,WHEN+' (planned medicine: Tirzepatide)',{medication:'ozempic',amount:1});
  // Another name of the planned medicine is the planned medicine.
  for(const medication of ['mounjaro','zepbound'])await both(t,'Fri 25 Dec · 17:00',{plan,medication},medication);
  const h=await boot(t,ozempic),w=await h.edit();assert.equal(w.note(),'');assert.equal(w.button().hidden,false);assert.deepEqual(h.writes(),[]);
});
test('a custom medicine: as the planned one it is named by its typed name, escaped and at any length; as the dose’s own one it is another medicine',async t=>{
  const custom=(key,name)=>async({ok,made})=>{await ok('medications','POST',{name,route:'Injection',halfLife:null,tmax:null,F:null});made[key]=(await ok('bootstrap')).choices.find(m=>m.name===name).id;},plan={timezone:HOME};
  const h=await boot(t,{plan,before:custom('planned','<b>Sample</b> 5 mg'),medication:'ozempic',amount:1}),w=await h.edit();assert.equal(w.line(),COUNTS+'Fri 25 Dec · 17:00 (planned medicine: <b>Sample</b> 5 mg)');assert.equal(h.$('b',w.host()),null);
  assert.ok(w.host().innerHTML.includes(`(planned medicine: &lt;b&gt;Sample&lt;/b&gt; 5${NBSP}mg)`),'escaped, and an amount in it is not broken over two lines');
  const long='Sample medicine with a very long name of its own, written in full by the person',l=await boot(t,{plan,before:custom('planned',long),medication:'ozempic',amount:1});assert.equal((await l.edit()).line(),`${COUNTS}Fri 25 Dec · 17:00 (planned medicine: ${long})`);
  await both(t,'Fri 25 Dec · 17:00 (planned medicine: Tirzepatide)',{plan,before:custom('taken','Sample one')});
  // Without a name for the planned medicine there is nothing to say.
  const {data}=await h.call('bootstrap'),jab=data.jabs.find(j=>j.id===h.made.dose);assert.match(jabController.plannedLinkHTML({...data,choices:data.choices.filter(m=>m.id!==h.made.planned)},jab,h.now),/>Counts as your planned dose for Fri 25 Dec · 17:00</);
});
test('the line follows the medicine that is chosen, and never says what the note already says',async t=>{
  // The dose has the planned medicine: another choice brings the note of before, and the line stays.
  const same=await boot(t),w=await same.edit(),ahead=`${OTHER}, and your dose for ${WHEN} is planned again.`;
  await w.pick('medication_id','ozempic');assert.equal(w.line(),COUNTS+WHEN);assert.equal(w.note(),ahead);assert.equal(w.button().hidden,true);
  await w.pick('medication_id','mounjaro');assert.equal(w.line(),COUNTS+WHEN);assert.equal(w.note(),'');assert.equal(w.button().hidden,false);
  // The dose has another medicine: named until the planned one is chosen, once, also beside the note for a third one.
  const h=await boot(t,{medication:'ozempic',amount:1}),e=await h.edit(),named=COUNTS+WHEN+' (planned medicine: Tirzepatide)';assert.equal(e.line(),named);
  await e.pick('medication_id','retatrutide');assert.equal(e.line(),named);assert.equal(e.note(),ahead);assert.equal(e.said().split('Tirzepatide').length,2,'named once');
  await e.pick('medication_id','mounjaro');assert.equal(e.line(),COUNTS+WHEN);assert.equal(e.note(),'');await e.pick('medication_id','wegovy');assert.equal(e.line(),named);assert.equal(e.note(),'','another name of the medicine it has keeps the link');
  await e.pick('medication_id','');assert.equal(e.line(),named,'with nothing chosen the dose still has its medicine');assert.deepEqual(h.writes(),[]);
});
test('the line and the note follow the time zone chosen for the dose',async t=>{
  const h=await boot(t),w=await h.edit();await w.pick('timezone',NY);assert.equal(w.line(),COUNTS+'Fri 25 Dec · 17:00','the dose’s time is now in the plan’s zone too');
  await w.pick('medication_id','ozempic');assert.equal(w.note(),`${OTHER}, and your dose for Fri 25 Dec · 17:00 is planned again.`);
  await w.pick('timezone','Europe/Oslo');assert.equal(w.line(),COUNTS+WHEN);assert.equal(w.note(),`${OTHER}, and your dose for ${WHEN} is planned again.`);
  await w.pick('timezone','America/Toronto');assert.equal(w.line(),COUNTS+'Fri 25 Dec · 17:00','another zone with the plan’s clock');assert.deepEqual(h.writes(),[],'choosing asks the server nothing');
});
test('a changed plan in another zone: the note and the message name the zone of the dose that is planned again',async t=>{
  const change=plan=>async({ok,set,made,now})=>{set(now-MIN);await ok('plans/'+made.plan,'PUT',{plan:{...WEEKLY,...plan}});};
  // The dose's own zone, too: beside the line's 17:00 in New York a bare 23:30 could be read as New York's.
  for(const [plan,when] of [[{timezone:HOME,local_time:'23:30'},'Fri 25 Dec · 23:30 Copenhagen time'],[{local_time:'18:00'},'Fri 25 Dec · 18:00 New York time']]){
    const h=await boot(t,{seed:change(plan)}),w=await h.edit();assert.equal(w.line(),COUNTS+WHEN);await w.pick('medication_id','ozempic');assert.equal(w.note(),`${OTHER}, and your dose for ${when} is planned again.`);
    assert.deepEqual(await w.submit(),put(h));assert.match(h.message(),new RegExp(`^Dose saved\\. Link removed\\. Your dose for ${when} is planned again\\.$`));
  }
  const ended=await boot(t,{seed:async({ok,set,made,now})=>{set(now-MIN);await ok('plans/'+made.plan,'PUT',{action:'end'});}}),w=await ended.edit();await w.pick('medication_id','ozempic');assert.equal(w.note(),`${OTHER}. The plan no longer has a dose for ${WHEN}.`);
  await w.submit();assert.equal(ended.message(),`${SAVED} Link removed. The plan no longer has a dose for ${WHEN}.`);
});
test('a medicine change is saved in one request as before, and its message names the zone; past the time it says Not logged',async t=>{
  for(const [after,expected] of [[-5,`Your dose for ${WHEN} is planned again.`],[60,`Your planned dose for ${WHEN} now shows as Not logged.`]]){
    const h=await boot(t,{after}),w=await h.edit();await w.pick('medication_id','ozempic');assert.deepEqual(await w.submit(),put(h));assert.deepEqual(h.asked,[],'no question');
    assert.equal(h.message(),`${SAVED} Link removed. ${expected}`);assert.deepEqual(h.link(),['planned',null]);
  }
  // Saved with the plan's own zone chosen, and the time as it is there: the message is the one of before.
  const h=await boot(t),w=await h.edit();await w.pick('timezone',NY);paste(w.field('time'),'16:52');await settle();await w.pick('medication_id','ozempic');assert.deepEqual(await w.submit(),put(h));assert.equal(h.message(),`${SAVED} Link removed. Your dose for Fri 25 Dec · 17:00 is planned again.`);
  // Another edit of a dose with another medicine keeps the link and says only that it is saved.
  const other=await boot(t,{medication:'ozempic',amount:1}),e=await other.edit();assert.deepEqual(await e.submit(),put(other));assert.equal(other.message(),SAVED);assert.deepEqual(other.link(),['done',other.made.dose]);
});
test('Remove link: the question and the result name the zone, with the same request and nothing more to answer',async t=>{
  for(const [options,when] of [[{},WHEN],[{medication:'ozempic',amount:1},WHEN],[{plan:{timezone:HOME}},'Fri 25 Dec · 17:00']]){
    const h=await boot(t,options),w=await h.edit(),from=h.requests.length;w.button().click();await settle();
    assert.equal(h.asked.length,1);assert.ok(h.asked[0].includes(when),h.asked[0]);assert.equal(h.asked[0].includes('New York time'),when===WHEN);assert.doesNotMatch(h.asked[0],/planned medicine/);
    assert.deepEqual(h.requests.slice(from).map(r=>[r.method,r.path,r.body,r.status]),[['PUT',h.made.at,{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(h.made.slot)},200]]);
    assert.ok(w.said().startsWith(`Link removed. Your dose for ${when} is planned again.`),w.said());assert.deepEqual(h.link(),['planned',null]);
    // The link is gone: neither choice brings a line back.
    const said=w.said();await w.pick('timezone','Asia/Tokyo');await w.pick('medication_id','retatrutide');assert.equal(w.said(),said);
  }
  // With the zone changed in the window, the question goes by the zone that the window shows.
  const h=await boot(t),w=await h.edit();await w.pick('timezone',NY);w.button().click();await settle();assert.ok(h.asked[0].includes('Fri 25 Dec · 17:00'));assert.doesNotMatch(h.asked[0]+w.said(),/New York time/);
});
test('a refusal draws the line again as the window has it: the planned dose was moved on another device',async t=>{
  const h=await boot(t),w=await h.edit(),moved=wallInstant('2026-12-26','09:30',NY);
  await h.ok(h.made.at,'PUT',{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(h.made.slot)});await h.ok(h.made.at,'PUT',{action:'move',date:'2026-12-26',time:'09:30'});await h.ok(h.made.at,'PUT',{action:'link',jab_id:h.made.dose,scheduled_at:iso(moved)});
  w.button().click();await settle();assert.equal(w.line(),COUNTS+'Sat 26 Dec · 09:30 New York time');assert.notEqual(w.alert(),'');assert.equal(h.asked.length,1);assert.ok(h.asked[0].includes(WHEN),'the question was about the dose as it was shown');
  await w.pick('timezone',NY);assert.equal(w.line(),COUNTS+'Sat 26 Dec · 09:30');assert.deepEqual(h.link(),['done',h.made.dose]);
});

test('a dose without a link: no line, and choosing a zone or a medicine adds none; the coach’s details are as before',async t=>{
  const h=await boot(t,{linked:false}),w=await h.edit();assert.equal(w.host(),null);await w.pick('timezone','Asia/Tokyo');await w.pick('timezone',HOME);await w.pick('medication_id','ozempic');assert.equal(w.host(),null);assert.doesNotMatch(plain(w.form.textContent),/Counts as|New York time|planned medicine/);
  assert.deepEqual(await w.submit(),put(h));assert.equal(h.message(),SAVED);
  for(const [name,coach] of ROLES)assert.deepEqual((await (await boot(t,{linked:false,coach})).details()).names,['Date','Medicine','Dose','Notes','Source'],name);
});
test('a link of the old planned list says nothing about a planned dose, in the person’s window or a coach’s',async t=>{
  const legacy={linked:false,medication:'ozempic',amount:1,seed:async({made,DB})=>{DB.sqlite.prepare("INSERT INTO planned_jabs(user_id,id,plan_id,original_at,scheduled_at,substance_id,dose,status,logged_jab_id) SELECT user_id,'legacy',id,?,?,'tirzepatide',2.5,'done',? FROM plans WHERE id=?").run(iso(made.slot),iso(made.slot),made.dose,made.plan);}};
  const h=await boot(t,legacy),{data}=await h.call('bootstrap');assert.deepEqual(data.legacy_jab_links,[{logged_jab_id:h.made.dose}]);const w=await h.edit();assert.equal(w.host(),null);await w.pick('timezone',NY);assert.equal(w.host(),null);
  for(const [name,coach] of ROLES)assert.deepEqual((await (await boot(t,{...legacy,coach})).details()).names,['Date','Medicine','Dose','Notes','Source'],name);
});
test('the planned medicine in the plan’s own zone: Edit dose and the coach’s details keep their markup to the letter',async t=>{
  const h=await boot(t,{plan:{timezone:HOME}}),{data}=await h.call('bootstrap'),jab=data.jabs.find(j=>j.id===h.made.dose),html=renderJabForm(data,{jab,now:h.now}),line='<div id="planned-link"><div class="planned-link"><p class="fine">Counts as your planned dose for Fri 25 Dec · 17:00</p><button type="button" class="text-action" data-remove-link>Remove link</button></div><div role="status" data-medicine-link></div></div>';
  assert.equal(html.split(line).length,2);
  // Without its link the same window is the same to the letter, but for that line.
  const alone={...data,occurrence_overrides:[]};assert.equal(renderJabForm(alone,{jab,now:h.now}),html.replace(line,''));
  const rows=`<dt>Medicine</dt><dd class="notes">Tirzepatide</dd><dt>Dose</dt><dd class="notes">2.5${NBSP}mg</dd><dt>Notes</dt><dd class="notes">left side</dd><dt>Source</dt><dd class="notes">Manual</dd>`,date='<dt>Date</dt><dd>25 Dec 2026, 16:52 <span>CET</span></dd>';
  for(const [name,coach] of ROLES)for(const linked of [true,false])
    assert.equal((await (await boot(t,{plan:{timezone:HOME},coach,linked})).details()).list,`${date}${linked?'<dt>Counts as</dt><dd class="notes">Planned dose for Fri 25 Dec · 17:00</dd>':''}${rows}`,name);
});
test('Log dose is not part of this: its choice of a planned dose reads as before beside another zone',async t=>{
  const h=await boot(t,{linked:false}),{data}=await h.call('bootstrap'),o=occurrence(data.plans[0],'2026-12-25',data.occurrence_overrides),one=jabController.plannedDoseHTML(data,{o,checked:true,key:'k'},h.now);
  assert.match(one,/Fri 25 Dec/);assert.match(one,/17:00/);assert.doesNotMatch(one,/New York|planned medicine/);assert.match(jabController.plannedDoseHTML(data,{choices:[o],key:'k'},h.now),/<span>Fri 25 Dec · 17:00<\/span>/);
});

test('link-details-1 shell and wiring: the version, no new shell file, nothing asked for or kept',()=>{
  assert.equal(SHELL_VERSION,'link-details-1');assert.equal(SHELL_PATHS.length,92);
  for(const file of ['coach-view.js','jab-flow.js'])assert.doesNotMatch(readFileSync(new URL('../public/lib/'+file,import.meta.url),'utf8'),/fetch\(|[lL]ocalStorage|sessionStorage|document\.cookie/,file);
});
test('link-details-1 review pages: one h1, no script, form or vh units, the texts in both themes, and the dialog above the coach bar',async()=>{
  const {LINK_DETAILS_PAGES}=await import('../scripts/link-details-previews.mjs');assert.deepEqual(LINK_DETAILS_PAGES,['01-edit-dose-zone-medicine','02-edit-dose-zone-medicine-dark','03-coach-dose-zone']);
  LINK_DETAILS_PAGES.forEach((name,i)=>{
    const file=new URL(`../../previews/${name}.html`,import.meta.url);assert.ok(existsSync(file),name+': run scripts/preview.mjs first');
    const html=readFileSync(file,'utf8');assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.ok(html.includes(`<html lang="en" data-theme="${i===1?'dark':'light'}">`),name);assert.ok(html.includes('--preview-width:1440px'),'fills the window it is looked at in');
    assert.doesNotMatch(html,/<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    assert.ok(html.includes('.preview-scene>.app-shell{isolation:isolate}'),name+': the sticky coach bar stays under the dialog');
    const body=html.split('<body>')[1],ids=[...body.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name+' duplicate id');
    assert.match(body,/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · Fri 25 Dec 2026, 22:55 in Copenhagen · /);
    if(i<2)assert.ok(body.includes(`<p class="fine">${COUNTS}${WHEN} (planned medicine: Tirzepatide)</p>`),name);
    else{assert.ok(body.includes(`<dt>Counts as</dt><dd class="notes">${PLANNED}${WHEN}</dd>`),name);assert.match(body,/Viewing Alex, running group · K4P8/);assert.doesNotMatch(body,/data-remove-link|data-edit=/);}
  });
});
