import test from 'node:test';
import assert from 'node:assert/strict';
import { MiniEvent, choose, paste, type } from './mini-dom.mjs';
import { bootApp, settle } from './amount-app.mjs';
import { wallInstant } from '../public/lib/planner.js';
import { REMINDER_DEFAULTS } from '../public/lib/reminders.js';
import { runReminders } from '../server/reminders.js';

// early-dose-1, Log dose while an earlier dose is unanswered: the real app.js, its modules, server and database.
// The daily case: 08:00 every day, today's dose forgotten and taken at 20:30. The weekly case: Fridays at 17:00,
// last Friday unanswered, a dose at 14:34 today. The person says which planned dose it was.
const ZONE='Europe/Copenhagen',at=(date,time)=>wallInstant(date,time,ZONE),iso=value=>new Date(value).toISOString();
const DAILY={medication_id:'rybelsus',rule:'interval',interval_days:1,local_time:'08:00',timezone:ZONE,start_date:'2026-12-24',dose:4};
const WEEKLY={medication_id:'tirzepatide',rule:'interval',interval_days:7,local_time:'17:00',timezone:ZONE,start_date:'2026-12-18',dose:2.5};
const LATE=at('2026-12-25','20:30'),EARLY=at('2026-12-25','14:34');
const plain=text=>(text??'').replace(/\s+/g,' ').trim();

async function boot(t,{now=LATE,plans=[DAILY],seed=async()=>{}}={}) {
  let clock=now,made;const sent=[];
  const fetcher=async(url,init)=>{sent.push(String(init?.body));return Response.json({data:{succeeded:1,failed:0,failures:[]}});};
  const h=await bootApp(t,{now,app:{now:()=>clock},seed:async s=>{
    const ok=async(...args)=>{const r=await s.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;};
    clock=at(plans[0].start_date,'06:00');made=[];for(const plan of plans)made.push(await ok('plans','POST',plan));
    await seed({ok,made,set:value=>{clock=value;}});clock=now;
  }});
  Object.assign(h,{made,sent,set:value=>{clock=value;Date.now=()=>value;},
    tick:()=>runReminders({DB:h.DB,SMTP2GO_API_KEY:'synthetic-test',COACH_APP_ROOT:'https://app.peakfade.com/'},{now:()=>clock,fetcher,log(){}}),
    rows:sql=>h.DB.sqlite.prepare(sql).all().map(r=>({...r})),
    // The answered planned doses: [date, the time of the dose that answered it].
    answers:()=>h.rows('SELECT o.original_date,o.status,j.occurred_at FROM occurrence_overrides o LEFT JOIN jabs j ON j.id=o.logged_jab_id ORDER BY o.original_date').map(r=>[r.original_date,r.status,r.occurred_at]),
    jabs:()=>h.rows('SELECT occurred_at FROM jabs ORDER BY occurred_at').map(r=>r.occurred_at),
    // What Overview asks now, by planned day and time: the questions before a planned time, then the due rows.
    overview:async()=>{
      await h.go('#jabs');await h.go('#home');const ask=id=>{const section=h.document.querySelector(`[aria-labelledby="${id}"]`);return section?section.querySelectorAll('.entry-date').map(p=>plain(p.textContent)):[];};
      return {early:ask('early-title'),due:ask('due-title')};
    },
    async log({time='20:30',date='2026-12-25',dose=4,medicine}={}){
      h.$('[data-action="log"]').click();await settle();const form=h.$('#jab-form'),field=name=>h.$(`[name="${name}"]`,form),radios=()=>form.querySelectorAll('input[type="radio"]').filter(i=>i.name==='planned_dose');
      const l={form,field,
        async set(name,value){(['date','time'].includes(name)?paste:type)(field(name),value);field(name).dispatchEvent(new MiniEvent('change',{bubbles:true}));await settle();},
        box:()=>form.querySelectorAll('input[type="checkbox"]').find(i=>i.name==='planned_dose')??null,
        // The question as the person reads it: its text and each choice with its state, or null.
        choices(){const set=h.$('#planned-dose-field',form);return radios().length?[plain(set.querySelector('legend').textContent),...radios().map(i=>[plain(i.closest('label').textContent),i.checked])]:null;},
        // A browser clears the other choices of a group by itself; this small DOM does not.
        async pick(i){for(const other of radios())other.checked=false;radios()[i].checked=true;for(const event of ['input','change'])radios()[i].dispatchEvent(new MiniEvent(event,{bubbles:true}));await settle();},
        async save(){const from=h.writes().length;h.$('[type="submit"],button.primary',form).click();await settle();return h.writes().slice(from).map(r=>[r.method,r.path,r.body,r.status]);},
        error:()=>plain(h.$('#jab-error',h.document)?.textContent)};
      if(medicine){choose(field('medication_id'),medicine);await settle();}
      await l.set('date',date);await l.set('time',time);await l.set('dose',String(dose));return l;
    }});
  return h;
}
// Yesterday's dose was taken on time and answered.
const YESTERDAY=iso(at('2026-12-24','08:05'));
const yesterday=async({ok,made,set})=>{set(Date.parse(YESTERDAY));await ok(`occurrences/${made[0].id}:2026-12-24`,'POST',{jab:{medication_id:'rybelsus',occurred_at:YESTERDAY,timezone:ZONE,dose:4,site_id:null,notes:''}});};
const daily=(t,options={})=>boot(t,{seed:yesterday,...options});
const QUESTION='Which planned dose is this?',TODAY='Fri 25 Dec · 08:00',TOMORROW='Sat 26 Dec · 08:00',NONE='None of these',FIRST=['2026-12-24','done',YESTERDAY];
const ASK=[QUESTION,[TODAY,false],[TOMORROW,false],[NONE,true]];

test('daily 08:00, today forgotten and taken at 20:30: Log dose asks which dose it is, and chooses none in advance',async t=>{
  const h=await daily(t);assert.deepEqual(await h.overview(),{early:[],due:['Fri 25 Dec · 08:00 · CET']});
  const l=await h.log();assert.deepEqual(l.choices(),ASK);assert.equal(l.box(),null,'the question replaces the checkbox');
  // Nearer to today's dose than to tomorrow's: the checkbox of a dose that is waiting, as before.
  await l.set('time','19:00');assert.equal(l.choices(),null);assert.equal(l.box().checked,true);assert.match(plain(l.box().closest('label').textContent),/^This is my planned dose for Fri 25 Dec · 08:00$/);
  await l.set('time','20:15');assert.deepEqual(l.choices(),ASK,'and back');assert.equal(l.box(),null);
});
test('daily: today’s dose chosen marks today taken in one write; tomorrow’s dose and its reminder stay',async t=>{
  const h=await daily(t);assert.equal((await h.call('reminders','PUT',{...REMINDER_DEFAULTS,enabled:1,channel:'email'})).status,200);
  const l=await h.log();await l.pick(0);assert.deepEqual(l.choices(),[QUESTION,[TODAY,true],[TOMORROW,false],[NONE,false]]);
  const batches=[],batch=h.DB.batch.bind(h.DB);h.DB.batch=async statements=>{batches.push(statements.map(s=>s.sql));return batch(statements);};const [[method,path,body,status],...more]=await l.save();h.DB.batch=batch;
  assert.deepEqual([method,path,body.scheduled_at,status,more],['POST',`occurrences/${h.made[0].id}:2026-12-25`,iso(at('2026-12-25','08:00')),201,[]],'the checkbox’s write, for that dose only');
  const writes=batches.filter(sqls=>sqls.some(sql=>sql.startsWith('INSERT INTO jabs')));assert.equal(writes.length,1);assert.ok(writes[0].some(sql=>sql.startsWith('INSERT INTO occurrence_overrides')),'dose and answer in the same batch');
  assert.deepEqual(h.answers(),[FIRST,['2026-12-25','done',iso(LATE)]]);assert.deepEqual(h.jabs(),[YESTERDAY,iso(LATE)]);assert.deepEqual(h.rows('SELECT * FROM kept_doses'),[]);
  // The dose just logged is nearer to tomorrow's, but it has answered today's: it is not offered twice.
  assert.deepEqual(await h.overview(),{early:[],due:[]});
  await h.tick();h.set(at('2026-12-26','08:00')+1000);await h.tick();assert.equal(h.sent.length,1,'tomorrow’s reminder comes');assert.deepEqual((await h.call('bootstrap')).data.occurrence_overrides.map(o=>o.original_date).sort(),['2026-12-24','2026-12-25']);
});
test('daily: tomorrow’s dose chosen marks only tomorrow taken; today’s is still asked about on Overview',async t=>{
  const h=await daily(t),l=await h.log();await l.pick(1);const writes=await l.save();
  assert.deepEqual(writes.map(([method,path,body,status])=>[method,path,body.scheduled_at,status]),[['POST',`occurrences/${h.made[0].id}:2026-12-26`,iso(at('2026-12-26','08:00')),201]]);
  assert.deepEqual(h.answers(),[FIRST,['2026-12-26','done',iso(LATE)]]);assert.deepEqual(await h.overview(),{early:[],due:['Fri 25 Dec · 08:00 · CET']});
});
test('daily: None of these, chosen or left as it was, saves a dose alone as before; Overview then asks as it does now',async t=>{
  for(const touched of [false,true]){
    const h=await daily(t),l=await h.log();if(touched){await l.pick(1);await l.pick(2);assert.deepEqual(l.choices(),ASK);}
    const writes=await l.save();assert.deepEqual(writes.map(([method,path,body,status])=>[method,path,Object.keys(body),body.jab.occurred_at,body.repeat_days,status]),[['POST','add-jab',['jab','repeat_days'],iso(LATE),null,201]]);
    assert.deepEqual(h.answers(),[FIRST]);assert.deepEqual(await h.overview(),{early:['Sat 26 Dec · 08:00 · CET'],due:['Fri 25 Dec · 08:00 · CET']});
  }
});
test('weekly, last Friday unanswered: both Fridays with their day and time, and each choice marks only its own',async t=>{
  const LAST='Fri 18 Dec · 17:00',NEXT='Fri 25 Dec · 17:00',choices=[['2026-12-18',{early:[],due:[]}],['2026-12-25',{early:[],due:[LAST+' · CET']}],[null,{early:[NEXT+' · CET'],due:[LAST+' · CET']}]];
  for(const [i,[date,overview]] of choices.entries()){
    const h=await boot(t,{now:EARLY,plans:[WEEKLY]}),l=await h.log({time:'14:34',dose:5,medicine:'tirzepatide'});assert.deepEqual(l.choices(),[QUESTION,[LAST,false],[NEXT,false],[NONE,true]]);
    await l.pick(i);const writes=await l.save();assert.equal(writes.length,1);assert.deepEqual(writes[0].slice(0,2),['POST',date?`occurrences/${h.made[0].id}:${date}`:'add-jab']);assert.equal(writes[0][3],201);
    assert.deepEqual(h.answers(),date?[[date,'done',iso(EARLY)]]:[]);assert.deepEqual(await h.overview(),overview,NONE);
  }
});
test('several unanswered doses: the most recent one is offered with the matching one; the others wait on Overview',async t=>{
  const h=await boot(t,{plans:[{...DAILY,start_date:'2026-12-23'}]});assert.equal((await h.overview()).due.length,3);
  const l=await h.log({medicine:'rybelsus'});assert.deepEqual(l.choices(),ASK);await l.pick(0);await l.save();
  assert.deepEqual(h.answers(),[['2026-12-25','done',iso(LATE)]]);assert.deepEqual((await h.overview()).due.map(text=>text.slice(0,10)).sort(),['Thu 24 Dec','Wed 23 Dec']);
});
test('nothing earlier unanswered, or only of another medicine: the ticked checkbox stays, for the matching dose',async t=>{
  const h=await boot(t,{now:EARLY,plans:[{...WEEKLY,start_date:'2026-12-25'},{...DAILY,start_date:'2026-12-25'}]});assert.deepEqual((await h.overview()).due,['Fri 25 Dec · 08:00 · CET'],'the tablet is waiting');
  const l=await h.log({time:'14:34',dose:5,medicine:'tirzepatide'});assert.equal(l.choices(),null);assert.equal(l.box().checked,true);assert.match(plain(l.box().closest('label').textContent),/^This is my planned dose for Fri 25 Dec · 17:00$/);
  const writes=await l.save();assert.deepEqual(writes.map(w=>w.slice(0,2)),[['POST',`occurrences/${h.made[0].id}:2026-12-25`]]);assert.deepEqual(await h.overview(),{early:[],due:['Fri 25 Dec · 08:00 · CET']});
});
test('the choice stays while the same two doses are offered, and is asked anew for another medicine or other doses',async t=>{
  const h=await boot(t,{plans:[DAILY,{...WEEKLY,start_date:'2026-12-25',local_time:'21:00'}],seed:yesterday}),l=await h.log({medicine:'rybelsus'}),chosen=[QUESTION,[TODAY,true],[TOMORROW,false],[NONE,false]];
  await l.pick(0);await l.set('dose','9');await l.set('notes','with water');await l.set('time','20:20');assert.deepEqual(l.choices(),chosen,'another time that matches the same doses');
  choose(l.field('medication_id'),'tirzepatide');await settle();assert.equal(l.choices(),null);assert.equal(l.box().checked,true,'the injection planned at 21:00');
  choose(l.field('medication_id'),'rybelsus');await settle();assert.deepEqual(l.choices(),ASK);
  await l.pick(0);await l.set('time','07:55');assert.equal(l.choices(),null);await l.set('time','20:30');assert.deepEqual(l.choices(),ASK,'nothing is chosen in advance after it was gone');
  // Repeat plans doses of its own: no question and no link, as for the checkbox.
  await l.pick(0);choose(l.field('repeat_days'),'7');await settle();assert.equal(l.choices(),null);assert.equal(l.box(),null);
});
test('a chosen dose that changed elsewhere before saving: nothing is saved, the form says so and keeps what was typed',async t=>{
  const moves=[['moved',(h,slot)=>h.call(slot,'PUT',{action:'move',date:'2026-12-26',time:'09:00'}),1],['skipped',(h,slot)=>h.call(slot,'PUT',{action:'skip'}),1],
    ['taken',h=>h.call(`occurrences/${h.made[0].id}:2026-12-25`,'POST',{jab:{medication_id:'rybelsus',occurred_at:iso(at('2026-12-25','08:10')),timezone:ZONE,dose:4,site_id:null,notes:''}}),0],
    ['plan edited',h=>h.call('plans/'+h.made[0].id,'PUT',{plan:{...DAILY,local_time:'10:00'}}),1]];
  for(const [name,change,choice] of moves){
    const h=await daily(t),l=await h.log();await l.pick(choice);assert.ok((await change(h,`occurrences/${h.made[0].id}:2026-12-26`)).status<300,name);
    const before=[h.answers(),h.jabs()],writes=await l.save();assert.equal(writes.length,1,name);assert.equal(writes[0][3],409,name);
    assert.equal(l.error(),'Plan changed. Reload before saving.',name);assert.ok(l.form.isConnected);assert.equal(l.field('dose').value,'4');assert.deepEqual([h.answers(),h.jabs()],before,name);
  }
});
