import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MiniEvent, choose, paste, type } from './mini-dom.mjs';
import { bootApp, settle } from './amount-app.mjs';
import { writeFixture, dose as apiDose } from './api-write-fixtures.mjs';
import { mcpFixture, intent } from './mcp-fixtures.mjs';
import * as jabController from '../public/lib/jab-controller.js';
import * as jabFlow from '../public/lib/jab-flow.js';
import * as coachView from '../public/lib/coach-view.js';
import { renderJabForm } from '../public/lib/render.js';
import { graphData } from '../public/lib/planner-ui.js';
import { occurrences, nextPlannedOccurrence, projectedJabs, wallInstant } from '../public/lib/planner.js';
import { vialFacts } from '../public/lib/logs.js';
import { REMINDER_DEFAULTS } from '../public/lib/reminders.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { sameProduct as serverSame } from '../server/combination.js';
import { runReminders } from '../server/reminders.js';

// dose-medicine-1, another medicine for a linked dose in Edit dose removes its planned-dose link in the same save, and
// another name of the same medicine keeps it: the real app.js, its modules, the server and a database. The case of test/dose-link.test.mjs: weekly tirzepatide on Fridays
// at 17:00, last Friday's dose taken on time, and today's (Fri 25 Dec 2026) taken at 14:34.
const ZONE='Europe/Copenhagen',at=(date,time)=>wallInstant(date,time,ZONE),iso=value=>new Date(value).toISOString();
const WEEKLY={medication_id:'tirzepatide',rule:'interval',interval_days:7,local_time:'17:00',timezone:ZONE,start_date:'2026-12-18',dose:2.5};
const TAKEN=at('2026-12-25','14:34'),NOW=at('2026-12-25','14:40'),SLOT=at('2026-12-25','17:00'),LATER=at('2026-12-26','09:00');
const dose=(when,extra={})=>({medication_id:'tirzepatide',occurred_at:iso(when),timezone:ZONE,dose:2.5,site_id:null,notes:'',...extra});
const plain=text=>(text??'').replace(/\s+/g,' ').trim();
const LINE='Counts as your planned dose for Fri 25 Dec · 17:00',SAVED='Dose saved.',OTHER='This isn\'t the planned medicine. Saving removes the link to your planned dose';
const NOTE_AHEAD=(when='Fri 25 Dec · 17:00')=>`${OTHER}, and your dose for ${when} is planned again.`;
const NOTE_PAST=(when='Fri 25 Dec · 17:00')=>`${OTHER}, and your dose for ${when} then shows as Not logged.`;
const NOTE_GONE=(when='Fri 25 Dec · 17:00')=>`${OTHER}. The plan no longer has a dose for ${when}.`;
const AHEAD=(when='Fri 25 Dec · 17:00')=>`${SAVED} Link removed. Your dose for ${when} is planned again.`;
const PAST=(when='Fri 25 Dec · 17:00')=>`${SAVED} Link removed. Your planned dose for ${when} now shows as Not logged.`;
const GONE=(when='Fri 25 Dec · 17:00')=>`${SAVED} Link removed. The plan no longer has a dose for ${when}.`;

// `linked` false: today's dose is logged alone. seed gets the server as this person's other device.
async function boot(t,{now=NOW,plan=WEEKLY,linked=true,taken=TAKEN,seed=async()=>{}}={}) {
  let clock=now;const sent=[],observers=new Set(),made={};
  const fetcher=async(url,init)=>{sent.push(String(init?.body));return Response.json({data:{succeeded:1,failed:0,failures:[]}});};
  globalThis.MutationObserver=class{constructor(fn){this.fn=fn;}observe(){observers.add(this.fn);}disconnect(){observers.delete(this.fn);}};t.after(()=>{delete globalThis.MutationObserver;});
  const h=await bootApp(t,{now,hash:'#all-entries',app:{now:()=>clock},seed:async s=>{
    const ok=async(...args)=>{const r=await s.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},set=value=>{clock=value;};
    set(at('2026-12-18','06:00'));made.plan=(await ok('plans','POST',plan)).id;
    set(at('2026-12-18','17:05'));made.last=(await ok(`occurrences/${made.plan}:2026-12-18`,'POST',{jab:dose(clock,{medication_id:plan.medication_id})})).logged_jab_id;
    set(taken);const body=dose(taken,{medication_id:plan.medication_id,notes:'left side'});
    made.dose=linked?(await ok(`occurrences/${made.plan}:2026-12-25`,'POST',{jab:body,scheduled_at:iso(SLOT)})).logged_jab_id:(await ok('jabs','POST',body)).id;
    await seed({ok,made,set,DB:s.DB});set(now);
  }});
  const asked=[];globalThis.confirm=text=>{asked.push(text);return true;};
  const slot=(date='2026-12-25')=>`occurrences/${made.plan}:${date}`;
  Object.assign(h,{made,sent,asked,slot,set:value=>{clock=value;Date.now=()=>value;},
    ok:async(...args)=>{const r=await h.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},
    tick:()=>runReminders({DB:h.DB,SMTP2GO_API_KEY:'synthetic-test',COACH_APP_ROOT:'https://app.peakfade.com/'},{now:()=>clock,fetcher,log(){}}),
    rows:sql=>h.DB.sqlite.prepare(sql).all().map(r=>({...r})),
    link:(date='2026-12-25')=>{const [r]=h.rows(`SELECT status,logged_jab_id,scheduled_at FROM occurrence_overrides WHERE original_date='${date}' ORDER BY rowid DESC`);return r?[r.status,r.logged_jab_id,r.scheduled_at]:null;},
    jab:(id=made.dose)=>h.rows(`SELECT * FROM jabs WHERE id='${id}'`)[0],
    slots:async(from=SLOT-86400000,to=SLOT+86400000)=>occurrences((await h.call('bootstrap')).data,from,to).map(o=>[o.plan_id===made.plan?'plan':'new plan',o.at,o.status]),
    async close(){h.$('#jab-dialog')?.close();for(const fn of [...observers])fn();await settle();},
    overview:async()=>{
      await h.go('#home');const ask=id=>{const section=h.document.querySelector(`[aria-labelledby="${id}"]`);return section?section.querySelectorAll('.entry-date').map(p=>plain(p.textContent)):[];};
      return {early:ask('early-title'),due:ask('due-title')};
    },
    async open(id=made.dose){
      if(h.location.hash!=='#all-entries')await h.go('#all-entries');
      h.$(`[data-edit="${id}"]`).click();await settle();const dialog=h.$('#jab-dialog'),form=h.$('#jab-form'),field=name=>h.$(`[name="${name}"]`,form),host=()=>h.$('#planned-link',form),note=()=>host()&&h.$('[data-medicine-link]',host());
      return {dialog,form,field,host,save:h.$('button.primary',form),button:()=>host()&&h.$('[data-remove-link]',host()),error:()=>plain(h.$('#jab-error',form).textContent),
        line:()=>plain(host()&&h.$('.planned-link p.fine',host())?.textContent),note:()=>plain(note()?.textContent),alert:()=>plain(host()&&h.$('[role="alert"]',host())?.textContent),
        async medicine(id){choose(field('medication_id'),id);await settle();},
        async set(name,value){(['date','time'].includes(name)?paste:type)(field(name),value);field(name).dispatchEvent(new MiniEvent('change',{bubbles:true}));await settle();},
        async submit(){const from=h.writes().length;h.$('button.primary',form).click();await settle();return h.writes().slice(from).map(r=>[r.method,r.path,r.status]);}};
    }});
  return h;
}
const put=(h,status=200)=>[['PUT','jabs/'+h.made.dose,status]];
const editPlan=change=>async({ok,made,set})=>{set(NOW-60000);made.next=(await ok('plans/'+made.plan,'PUT',change)).id;};

test('an early link: the window says it before saving, one save changes the dose and removes the link, and the message says it',async t=>{
  const h=await boot(t),w=await h.open();assert.equal(w.line(),LINE);assert.equal(w.note(),'');assert.equal(w.button().hidden,false);
  await w.medicine('ozempic');assert.equal(w.note(),NOTE_AHEAD());assert.equal(w.line(),LINE,'it still counts until it is saved');
  assert.equal(h.$('[data-medicine-link]',w.host()).getAttribute('role'),'status','read out when it appears');assert.equal(w.button().hidden,true,'Save removes the link then');assert.equal(h.document.activeElement,w.field('medication_id'));
  assert.deepEqual(h.link(),['done',h.made.dose,null],'nothing is written before Save');
  await w.set('dose','1');assert.deepEqual(await w.submit(),put(h));assert.deepEqual(h.asked,[],'no question');
  assert.deepEqual(h.link(),['planned',null,null]);const {brand_id,dose:amount,notes,occurred_at}=h.jab();assert.deepEqual([brand_id,amount,notes,occurred_at],['ozempic',1,'left side',iso(TAKEN)]);
  assert.equal(h.message(),AHEAD());assert.equal(h.$('#jab-dialog'),null);assert.deepEqual(h.link('2026-12-18'),['done',h.made.last,null],'last week is as it was');
  assert.equal((await h.open()).host(),null,'no line any more');await h.close();
  assert.deepEqual(await h.overview(),{early:[],due:[]},'a dose of another medicine is not offered for it');
  h.set(SLOT+1000);await h.go('#all-entries');assert.deepEqual(await h.overview(),{early:[],due:['Fri 25 Dec · 17:00 · CET']});assert.doesNotMatch(h.$('#app').textContent,/Was that it/);
});
test('an ordinary link, changed after the planned time: Not logged, and Overview asks',async t=>{
  const h=await boot(t,{now:LATER,taken:SLOT}),w=await h.open();await w.medicine('ozempic');assert.equal(w.note(),NOTE_PAST());
  assert.deepEqual(await w.submit(),put(h));assert.equal(h.message(),PAST());assert.deepEqual(h.link(),['planned',null,null]);
  assert.deepEqual(await h.overview(),{early:[],due:['Fri 25 Dec · 17:00 · CET']});
});
test('a moved planned dose keeps its moved time and is named by it',async t=>{
  const moved=at('2026-12-26','09:30'),h=await boot(t,{linked:false,seed:async({ok,made})=>{
    await ok(`occurrences/${made.plan}:2026-12-25`,'PUT',{action:'move',date:'2026-12-26',time:'09:30'});await ok(`occurrences/${made.plan}:2026-12-25`,'PUT',{action:'link',jab_id:made.dose,scheduled_at:iso(moved)});}});
  const w=await h.open();await w.medicine('ozempic');assert.equal(w.note(),NOTE_AHEAD('Sat 26 Dec · 09:30'));
  await w.submit();assert.equal(h.message(),AHEAD('Sat 26 Dec · 09:30'));assert.deepEqual(h.link(),['planned',null,iso(moved)]);assert.deepEqual(await h.slots(),[['plan',moved,'planned']]);
});
test('a plan changed or ended after the link: Remove link still refuses, the medicine change does not, and the window says what the plan has',async t=>{
  const cases={
    'another amount':[{plan:{...WEEKLY,dose:5}},NOTE_AHEAD(),AHEAD(),[['new plan',SLOT,'planned']]],
    'another time':[{plan:{...WEEKLY,local_time:'18:00'}},NOTE_AHEAD('Fri 25 Dec · 18:00'),AHEAD('Fri 25 Dec · 18:00'),[['new plan',SLOT+3600000,'planned']]],
    'other days':[{plan:{...WEEKLY,start_date:'2026-12-20'}},NOTE_GONE(),GONE(),[]],
    'ended':[{action:'end'},NOTE_GONE(),GONE(),[]],
  };
  for(const [name,[change,note,message,slots]] of Object.entries(cases)){
    const h=await boot(t,{seed:editPlan(change)}),w=await h.open();assert.equal(w.line(),LINE,name);
    w.button().click();await settle();assert.match(w.alert(),/^This link can't be removed, because your plan was changed or ended/,name);
    const unlink=await h.call(h.slot(),'PUT',{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(SLOT)});assert.deepEqual([unlink.status,unlink.data.code],[409,'plan_changed_saving'],name+': the rule of Remove link stays');
    await w.medicine('ozempic');assert.equal(w.note(),note,name);assert.equal(w.alert(),'',name+': the refusal is not left beside it');
    assert.deepEqual(await w.submit(),put(h),name);assert.equal(h.message(),message,name);assert.equal(h.jab().brand_id,'ozempic',name);assert.deepEqual(h.link(),['planned',null,null],name);assert.deepEqual(await h.slots(),slots,name);
  }
  // The same open doses as after deleting the logged dose, the way out Remove link's refusal gives.
  const h=await boot(t,{seed:editPlan({plan:{...WEEKLY,dose:5}})});await h.ok('jabs/'+h.made.dose,'DELETE');assert.deepEqual(await h.slots(),[['new plan',SLOT,'planned']]);
});
test('a plan changed after the planned time: the dose is still the old plan’s, and shows there as Not logged',async t=>{
  const h=await boot(t,{now:LATER,seed:async({ok,made,set})=>{set(at('2026-12-26','08:00'));await ok('plans/'+made.plan,'PUT',{plan:{...WEEKLY,dose:5}});}});
  const w=await h.open();await w.medicine('ozempic');assert.equal(w.note(),NOTE_PAST());await w.submit();assert.equal(h.message(),PAST());assert.deepEqual(await h.slots(),[['plan',SLOT,'planned']]);
});
test('changed and changed back before saving: the window is as it was, and the link stays',async t=>{
  const h=await boot(t),w=await h.open(),markup=w.host().innerHTML,rows=h.rows('SELECT rowid,* FROM occurrence_overrides');
  await w.medicine('ozempic');assert.notEqual(w.note(),'');await w.medicine('wegovy');assert.equal(w.note(),NOTE_AHEAD());await w.medicine('tirzepatide');
  assert.equal(w.host().innerHTML,markup);assert.deepEqual(await w.submit(),put(h));assert.equal(h.message(),SAVED);assert.deepEqual(h.rows('SELECT rowid,* FROM occurrence_overrides'),rows);
  // Remove link works after changing back too.
  const again=await h.open();await again.medicine('ozempic');await again.medicine('tirzepatide');again.button().click();await settle();assert.equal(h.asked.length,1);assert.deepEqual(h.link(),['planned',null,null]);
  // Closing without saving writes nothing.
  const other=await boot(t),window=await other.open();await window.medicine('ozempic');await other.close();assert.deepEqual(other.link(),['done',other.made.dose,null]);assert.equal(other.jab().brand_id,'tirzepatide');
});
test('any other edit keeps the link: time, amount, site, notes and supplies',async t=>{
  const h=await boot(t,{seed:async({ok,made})=>{made.pen=(await ok('vials','POST',{type:'Pen',name:'Sample pen',medication_id:'tirzepatide',total_mg:10,total_ml:2,active:1,first_used_override:null})).id;made.pads=(await ok('vials','POST',{type:'Other',name:'Sample pads',pieces:10})).id;}});
  const rows=h.rows('SELECT rowid,* FROM occurrence_overrides'),site=h.rows('SELECT id FROM sites ORDER BY position')[1].id;
  for(const [name,edit,column,value] of [['time',w=>w.set('time','13:10'),'occurred_at',iso(at('2026-12-25','13:10'))],['amount',w=>w.set('dose','3'),'dose',3],['site',async w=>{choose(w.field('site_id'),site);await settle();},'site_id',site],['notes',w=>w.set('notes','typed here'),'notes','typed here'],['pen',async w=>{choose(w.field('vial_id'),h.made.pen);await settle();},'vial_id',h.made.pen]]){
    const w=await h.open();await edit(w);assert.equal(w.note(),'',name);assert.deepEqual(await w.submit(),put(h),name);assert.equal(h.jab()[column],value,name);assert.equal(h.message(),SAVED,name);assert.deepEqual(h.rows('SELECT rowid,* FROM occurrence_overrides'),rows,name);
  }
  const {brand_id,occurred_at,...row}=h.jab(),saved=await h.ok('jabs/'+h.made.dose,'PUT',dose(Date.parse(occurred_at),{dose:row.dose,notes:row.notes,vial_id:row.vial_id,used_supply_ids:[h.made.pads]}));
  assert.equal(Object.hasOwn(saved,'unlinked_occurrence_id'),false);assert.equal(h.rows('SELECT * FROM jab_supply_uses').length,1);assert.deepEqual(h.rows('SELECT rowid,* FROM occurrence_overrides'),rows);
});
// The medicine list by active ingredient and form: within a line the link stays, between two lines it goes.
const MEDICINES=[['semaglutide','ozempic','wegovy'],['tirzepatide','mounjaro','zepbound'],['retatrutide'],['cagrisema','glemway'],['semaglutide-oral','wegovy-tablet','rybelsus','rybelsus-3-7-14'],['orforglipron','foundayo']];
test('another name of the same medicine keeps the link, another form or composition removes it: the window, the save and the message',async t=>{
  const cases=[
    ['tirzepatide','mounjaro'],['mounjaro','zepbound'],['zepbound','tirzepatide'],['ozempic','wegovy'],['wegovy','semaglutide'],['semaglutide-oral','wegovy-tablet'],['wegovy-tablet','rybelsus'],['rybelsus','rybelsus-3-7-14'],['rybelsus-3-7-14','semaglutide-oral'],['orforglipron','foundayo'],['cagrisema','glemway'],['glemway','cagrisema'],
    ['wegovy','wegovy-tablet',true],['rybelsus-3-7-14','semaglutide',true],['rybelsus','foundayo',true],['cagrisema','wegovy',true],['semaglutide','glemway',true],
  ];
  for(const [planned,chosen,removes=false] of cases){
    const name=planned+' to '+chosen,h=await boot(t,{plan:{...WEEKLY,medication_id:planned}}),rows=h.rows('SELECT rowid,* FROM occurrence_overrides'),w=await h.open(),markup=w.host().innerHTML;
    await w.medicine(chosen);assert.equal(w.note(),removes?NOTE_AHEAD():'',name);assert.equal(w.button().hidden,removes,name);if(!removes)assert.equal(w.host().innerHTML,markup,name+': the line is as it was');
    // Between a combination and one substance the amount means something else, so the field is empty, as before.
    if(w.field('dose').value==='')await w.set('dose','1');assert.equal(w.note(),removes?NOTE_AHEAD():'',name);
    const sent=await w.submit();assert.deepEqual(sent,put(h),name+' '+w.error());assert.equal(h.jab().brand_id,chosen,name);assert.equal(h.message(),removes?AHEAD():SAVED,name);
    if(removes)assert.deepEqual(h.link(),['planned',null,null],name);else assert.deepEqual(h.rows('SELECT rowid,* FROM occurrence_overrides'),rows,name+': the link is not written again');
  }
});
test('the same medicine: every pair of the medicine list, by active ingredient and form, and a custom medicine only itself',async t=>{
  const h=await boot(t),{data}=await h.call('bootstrap'),ids=data.choices.map(m=>m.id),{sameMedicine}=jabFlow;assert.deepEqual([...ids].sort(),MEDICINES.flat().sort(),'a new entry needs a line here');
  for(const a of ids)for(const b of ids){assert.equal(sameMedicine(a,b),MEDICINES.some(line=>line.includes(a)&&line.includes(b)),a+' '+b);if(serverSame(a,b))assert.ok(sameMedicine(a,b),'one product is one medicine');}
  assert.deepEqual([['own','own'],['own','other'],['own','ozempic'],['ozempic','own'],['toString','constructor']].map(([a,b])=>sameMedicine(a,b)),[true,false,false,false,false]);
});
test('after another name of the same medicine: the dose still counts, and Remove link says that Overview will not offer it again',async t=>{
  const AGAIN="As it is logged now, this dose can't be linked to that planned dose again.",QUESTION='Remove the link to your planned dose for Fri 25 Dec · 17:00? The logged dose stays as it is.';
  const renamed=async options=>{const h=await boot(t,options),w=await h.open();await w.medicine('mounjaro');await w.submit();assert.equal(h.message(),SAVED);assert.deepEqual(h.link(),['done',h.made.dose,null]);assert.equal(h.jab().brand_id,'mounjaro');return h;};
  // It counts as taken: nothing is asked and nobody is reminded, also once the planned time has come.
  const counted=await renamed({seed:async({ok})=>ok('reminders','PUT',{...REMINDER_DEFAULTS,enabled:1,channel:'email'})});
  assert.deepEqual(await counted.slots(),[['plan',SLOT,'done']]);counted.set(SLOT+1000);await counted.tick();assert.equal(counted.sent.length,0);assert.deepEqual(await counted.overview(),{early:[],due:[]});
  // Removed: the matching rule compares the entries of the list, so Overview asks about the planned dose, never about this dose.
  const h=await renamed(),w=await h.open();assert.equal(w.line(),LINE);assert.equal(w.button().hidden,false);w.button().click();await settle();
  assert.deepEqual(h.asked,[`${QUESTION} ${AGAIN}`]);assert.equal(plain(w.host().textContent),'Link removed. Your dose for Fri 25 Dec · 17:00 is planned again.','and it does not say that Overview will ask about it');assert.deepEqual(h.link(),['planned',null,null]);await h.close();
  assert.deepEqual(await h.overview(),{early:[],due:[]});h.set(SLOT+1000);await h.go('#all-entries');assert.deepEqual((await h.overview()).due,['Fri 25 Dec · 17:00 · CET']);assert.doesNotMatch(h.$('#app').textContent,/Was that it/);
  // With the planned entry again it can be offered, and the question no longer says otherwise.
  const back=await renamed(),window=await back.open();await window.medicine('tirzepatide');await window.submit();assert.deepEqual(back.link(),['done',back.made.dose,null]);
  const last=await back.open();last.button().click();await settle();assert.deepEqual(back.asked,[QUESTION]);await back.close();assert.deepEqual((await back.overview()).early,['Fri 25 Dec · 17:00 · CET']);
});
test('no medicine chosen: nothing can be saved, so the window does not say that the link goes',async t=>{
  const h=await boot(t),w=await h.open();await w.medicine('ozempic');assert.equal(w.note(),NOTE_AHEAD());await w.medicine('');assert.equal(w.note(),'');assert.equal(w.button().hidden,false);await w.medicine('ozempic');assert.equal(w.note(),NOTE_AHEAD());
});
test('a custom medicine: to one, from one, and between two',async t=>{
  const made={},custom=name=>({name,route:'Injection',halfLife:null,tmax:null,F:null});
  const h=await boot(t,{seed:async({ok})=>{for(const name of ['Sample one','Sample two'])await ok('medications','POST',custom(name));const {choices}=await ok('bootstrap');for(const [key,name] of [['one','Sample one'],['two','Sample two']])made[key]=choices.find(m=>m.name===name).id;}});
  const w=await h.open();await w.medicine(made.one);assert.equal(w.note(),NOTE_AHEAD());assert.deepEqual(await w.submit(),put(h));assert.equal(h.message(),AHEAD());assert.deepEqual([h.jab().brand_id,h.jab().custom_id],[null,made.one]);assert.deepEqual(h.link(),['planned',null,null]);
  // A plan of a custom medicine: another edit keeps the link, the other custom medicine removes it.
  const plan=(await h.ok('plans','POST',{...WEEKLY,medication_id:made.one,start_date:'2026-12-24',local_time:'08:00'})).id,when=at('2026-12-24','08:00'),slot=`occurrences/${plan}:2026-12-24`;
  const id=(await h.ok(slot,'POST',{jab:dose(when,{medication_id:made.one}),scheduled_at:iso(when)})).logged_jab_id;
  assert.equal((await h.ok('jabs/'+id,'PUT',dose(when,{medication_id:made.one,notes:'typed'}))).unlinked_occurrence_id,undefined);assert.equal(h.link('2026-12-24')[0],'done');
  assert.equal((await h.ok('jabs/'+id,'PUT',dose(when,{medication_id:made.two}))).unlinked_occurrence_id,plan+':2026-12-24');assert.deepEqual(h.link('2026-12-24'),['planned',null,null]);
});
test('a dose already linked with another medicine: it stays linked until its medicine changes, and the planned medicine keeps it',async t=>{
  // Log as done, with Ozempic chosen in the window: the app links that dose to the planned tirzepatide dose, as before.
  const seed=async({ok,made})=>{await ok('jabs/'+made.dose,'DELETE');made.dose=(await ok(`occurrences/${made.plan}:2026-12-25`,'POST',{jab:dose(TAKEN,{medication_id:'ozempic',dose:1}),scheduled_at:iso(SLOT)})).logged_jab_id;};
  // link-details-1: the line names the planned medicine, until that one is chosen for the dose.
  const named=LINE+' (planned medicine: Tirzepatide)';
  const h=await boot(t,{seed}),w=await h.open();assert.equal(w.line(),named);assert.equal(w.note(),'','nothing is said while its medicine is not changed');assert.equal(w.button().hidden,false);
  await w.set('notes','typed here');await w.submit();assert.equal(h.message(),SAVED);assert.deepEqual(h.link(),['done',h.made.dose,null]);
  const right=await h.open();assert.equal(right.line(),named);await right.medicine('tirzepatide');assert.equal(right.note(),'');assert.equal(right.line(),LINE);await right.submit();assert.equal(h.message(),SAVED);assert.deepEqual(h.link(),['done',h.made.dose,null],'now it is the planned medicine');
  // Another name of the medicine it had, or of the planned one, keeps it too; a third medicine does not.
  for(const [chosen,removes] of [['wegovy',false],['zepbound',false],['retatrutide',true],['wegovy-tablet',true]]){
    const other=await boot(t,{seed}),window=await other.open();await window.medicine(chosen);assert.equal(window.note(),removes?NOTE_AHEAD():'',chosen);await window.submit();
    assert.equal(other.jab().brand_id,chosen);assert.equal(other.message(),removes?AHEAD():SAVED,chosen);assert.deepEqual(other.link(),removes?['planned',null,null]:['done',other.made.dose,null],chosen);
  }
});
test('an earlier “No, keep the planned dose” stays saved, and counts again if the medicine is changed back later',async t=>{
  const h=await boot(t,{linked:false,seed:async({ok,made})=>{for(const action of ['keep','link'])await ok(`occurrences/${made.plan}:2026-12-25`,'PUT',{action,jab_id:made.dose,scheduled_at:iso(SLOT)});}});
  const kept=h.rows('SELECT * FROM kept_doses');assert.equal(kept.length,1);
  let w=await h.open();await w.medicine('ozempic');await w.submit();assert.equal(h.message(),AHEAD());assert.deepEqual(h.rows('SELECT * FROM kept_doses'),kept);
  w=await h.open();await w.medicine('tirzepatide');await w.submit();assert.equal(h.message(),SAVED,'changing back later makes no link');assert.deepEqual(h.link(),['planned',null,null]);
  assert.deepEqual(await h.overview(),{early:[],due:[]},'the No still counts');h.set(SLOT+1000);await h.go('#all-entries');assert.deepEqual((await h.overview()).due,['Fri 25 Dec · 17:00 · CET']);assert.match(plain(h.$('.due-match').textContent),/Was that it\?/);
  // Without that No, Overview asks about the dose again as soon as it is the planned medicine.
  const plainly=await boot(t);for(const id of ['ozempic','tirzepatide']){const window=await plainly.open();await window.medicine(id);await window.submit();}
  assert.deepEqual(await plainly.overview(),{early:['Fri 25 Dec · 17:00 · CET'],due:[]});
});
test('Remove link and the medicine in the same window, in both orders',async t=>{
  const h=await boot(t),w=await h.open();w.button().click();await settle();assert.deepEqual(h.link(),['planned',null,null]);const said=plain(w.host().textContent);assert.match(said,/^Link removed\./);
  await w.medicine('ozempic');assert.equal(plain(w.host().textContent),said,'the link is gone already, so nothing more is said about it');
  assert.deepEqual(await w.submit(),put(h));assert.equal(h.message(),SAVED);assert.equal(h.jab().brand_id,'ozempic');assert.deepEqual(h.link(),['planned',null,null]);
  // The medicine first: Remove link is not offered, and Save does both.
  const o=await boot(t),first=await o.open();await first.medicine('ozempic');assert.equal(first.button().hidden,true);await first.submit();assert.equal(o.message(),AHEAD());assert.deepEqual(o.asked,[]);
  // Changed while Remove link's request runs: its result comes first, or, after a refusal, the note for the medicine.
  for(const refused of [false,true]){
    const g=await boot(t),window=await g.open(),real=globalThis.fetch;let release;const gate=new Promise(resolve=>{release=resolve;});
    globalThis.fetch=async(path,init)=>{if(init?.method!=='PUT')return real(path,init);await gate;return refused?Response.json({error:'Try again.'},{status:500}):real(path,init);};
    window.button().click();await settle();await window.medicine('ozempic');assert.equal(window.note(),'');release();await settle();globalThis.fetch=real;
    if(refused){assert.equal(window.note(),NOTE_AHEAD());assert.equal(window.alert(),'');}else assert.match(plain(window.host().textContent),/^Link removed\./);
    assert.equal(window.save.disabled,false);await window.submit();assert.deepEqual(g.link(),['planned',null,null]);assert.equal(g.jab().brand_id,'ozempic');assert.equal(g.message(),refused?AHEAD():SAVED);
  }
});
test('another device meanwhile: the save follows the state it finds, and the message says what happened',async t=>{
  const slotMoved=at('2026-12-25','18:00');
  const cases={
    'link removed':{change:h=>h.ok(h.slot(),'PUT',{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(SLOT)}),message:SAVED},
    'linked at another time':{async change(h){await cases['link removed'].change(h);await h.ok(h.slot(),'PUT',{action:'move',date:'2026-12-25',time:'18:00'});await h.ok(h.slot(),'PUT',{action:'link',jab_id:h.made.dose,scheduled_at:iso(slotMoved)});},message:AHEAD('Fri 25 Dec · 18:00'),link:['planned',null,iso(slotMoved)]},
    'plan changed':{change:h=>h.ok('plans/'+h.made.plan,'PUT',{plan:{...WEEKLY,local_time:'19:00'}}),message:AHEAD('Fri 25 Dec · 19:00')},
    'medicine changed already':{change:h=>h.ok('jabs/'+h.made.dose,'PUT',dose(TAKEN,{medication_id:'wegovy'})),message:SAVED},
  };
  for(const [name,c] of Object.entries(cases)){
    const h=await boot(t),w=await h.open();await w.medicine('ozempic');await c.change(h);assert.deepEqual(await w.submit(),put(h),name);
    assert.equal(h.message(),c.message,name);assert.equal(h.jab().brand_id,'ozempic',name);assert.deepEqual(h.link(),c.link??['planned',null,null],name);
  }
  // Linked on the other device after this window was opened: the window has no line, and the message still says it.
  const late=await boot(t,{linked:false}),w=await late.open();assert.equal(w.host(),null);await late.ok(late.slot(),'PUT',{action:'link',jab_id:late.made.dose,scheduled_at:iso(SLOT)});
  await w.medicine('ozempic');await w.submit();assert.equal(late.message(),AHEAD());assert.deepEqual(late.link(),['planned',null,null]);
  // The dose deleted there: refused, and what was typed stays.
  const gone=await boot(t),window=await gone.open();await window.medicine('ozempic');await window.set('notes','typed here');await gone.ok('jabs/'+gone.made.dose,'DELETE');
  assert.deepEqual(await window.submit(),put(gone,404));assert.equal(window.error(),'Dose not found.');assert.ok(window.dialog.open);assert.deepEqual([window.field('notes').value,window.field('medication_id').value],['typed here','ozempic']);
});
// Another device's write between the server's read and its transaction, run `times` times.
function between(h,sql,times=1){const prepare=h.DB.prepare;h.DB.prepare=function(text){if(text.includes('DOSE_LINK_CHANGED')&&times-->0)h.DB.sqlite.exec(sql(times));return prepare.call(this,text);};}
test('a write of another device in the very moment of the save: it is read again, and never missed or written over',async t=>{
  const moved=iso(at('2026-12-26','08:30')),relink=when=>`DELETE FROM occurrence_overrides WHERE original_date='2026-12-25';INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) SELECT j.user_id,p.id,'2026-12-25','${when}','done',j.id FROM jabs j JOIN plans p ON p.user_id=j.user_id WHERE j.occurred_at='${iso(TAKEN)}'`;
  let h=await boot(t),w=await h.open();await w.medicine('ozempic');between(h,()=>relink(moved));assert.deepEqual(await w.submit(),put(h));assert.deepEqual(h.link(),['planned',null,moved]);assert.equal(h.message(),AHEAD('Sat 26 Dec · 08:30'));
  // Not linked when read, linked a moment later.
  h=await boot(t,{linked:false});w=await h.open();await w.medicine('ozempic');between(h,()=>relink(iso(SLOT)));await w.submit();assert.equal(h.link()[0],'planned');assert.equal(h.jab().brand_id,'ozempic');assert.equal(h.message(),AHEAD());
  // Changed again at each of the three tries: refused, both as they were, and the window keeps what was typed.
  h=await boot(t);w=await h.open();await w.medicine('ozempic');await w.set('notes','typed here');between(h,n=>relink(iso(SLOT+n*60000)),3);const before=h.jab();
  assert.deepEqual(await w.submit(),put(h,409));assert.equal(w.error(),'Plan changed. Reload before saving.');assert.deepEqual(h.jab(),before);assert.equal(h.link()[0],'done');assert.equal(w.field('notes').value,'typed here');assert.equal(w.save.disabled,false);
  assert.deepEqual(await w.submit(),put(h));assert.equal(h.link()[0],'planned');
});
test('a save that fails leaves both the dose and the link as they were, and what was typed',async t=>{
  for(const [name,trigger] of [['the link','BEFORE INSERT ON occurrence_overrides'],['the dose','BEFORE UPDATE ON jabs'],['the last statement',"BEFORE INSERT ON api_changes WHEN NEW.entity_kind='occurrences'"]]){
    const h=await boot(t),w=await h.open(),before=[h.jab(),h.rows('SELECT rowid,* FROM occurrence_overrides'),h.rows('SELECT count(*) n FROM api_changes')];await w.medicine('ozempic');await w.set('notes','typed here');
    h.DB.sqlite.exec(`CREATE TRIGGER fail_save ${trigger} BEGIN SELECT RAISE(ABORT,'unavailable'); END`);
    const [[method,path,status]]=await w.submit();assert.deepEqual([method,path],['PUT','jabs/'+h.made.dose],name);assert.ok(status>=500,name);
    assert.deepEqual([h.jab(),h.rows('SELECT rowid,* FROM occurrence_overrides'),h.rows('SELECT count(*) n FROM api_changes')],before,name);
    assert.notEqual(w.error(),'',name);assert.ok(w.dialog.open);assert.equal(w.note(),NOTE_AHEAD(),name);assert.deepEqual([w.field('notes').value,w.field('medication_id').value],['typed here','ozempic'],name);
    h.DB.sqlite.exec('DROP TRIGGER fail_save');assert.deepEqual(await w.submit(),put(h),name);assert.equal(h.message(),AHEAD(),name);assert.deepEqual(h.link(),['planned',null,null],name);
  }
  // Other refusals keep their own words: a pen of the old medicine, sent by an older client.
  const h=await boot(t,{seed:async({ok,made})=>{made.pen=(await ok('vials','POST',{type:'Pen',name:'Sample pen',medication_id:'tirzepatide',total_mg:10,total_ml:2,active:1,first_used_override:null})).id;}});
  assert.equal((await h.call('jabs/'+h.made.dose,'PUT',dose(TAKEN,{medication_id:'ozempic',vial_id:h.made.pen}))).status,400);assert.deepEqual(h.link(),['done',h.made.dose,null]);
});
test('supplies, graph and next dose afterwards',async t=>{
  const h=await boot(t,{linked:false,seed:async({ok,made})=>{
    await ok('jabs/'+made.dose,'DELETE');made.pen=(await ok('vials','POST',{type:'Pen',name:'Sample pen',medication_id:'tirzepatide',total_mg:10,total_ml:2,active:1,first_used_override:null})).id;made.pads=(await ok('vials','POST',{type:'Other',name:'Sample pads',pieces:10})).id;
    made.dose=(await ok(`occurrences/${made.plan}:2026-12-25`,'POST',{jab:dose(TAKEN,{vial_id:made.pen,used_supply_ids:[made.pads]}),scheduled_at:iso(SLOT)})).logged_jab_id;}});
  const state=async()=>{const {data}=await h.call('bootstrap'),graph=graphData(data,NOW,NOW+14*86400000);return {left:vialFacts(data.vials.find(v=>v.id===h.made.pen),data,NOW),next:nextPlannedOccurrence(data,'tirzepatide',NOW),planned:projectedJabs(data,NOW,NOW+14*86400000).map(j=>[j.at,j.dose]),logged:graph.jabs.map(j=>[j.substance,j.dose]).sort()};};
  const linked=await state(),next=at('2027-01-01','17:00');assert.deepEqual([linked.left.mg,linked.next.at,linked.planned],[7.5,next,[[next,2.5]]]);assert.deepEqual(linked.logged,[['tirzepatide',2.5],['tirzepatide',2.5]]);
  const w=await h.open();await w.medicine('ozempic');await w.set('dose','1');await w.submit();const after=await state();
  assert.equal(h.jab().vial_id,null,'the pen of the other medicine is not used by it, as before');assert.equal(after.left.mg,10);assert.deepEqual(h.rows('SELECT supply_id FROM jab_supply_uses'),[{supply_id:h.made.pads}],'other supplies stay');
  assert.equal(after.next.at,SLOT,'the next tirzepatide dose is today’s again');assert.deepEqual(after.planned,[[SLOT,2.5],[next,2.5]],'and it is in the graph again');assert.deepEqual(after.logged,[['semaglutide',1],['tirzepatide',2.5]]);
});
test('reminders: the planned dose is reminded of at its time again, and not a second time for the same time',async t=>{
  const on=async({ok})=>ok('reminders','PUT',{...REMINDER_DEFAULTS,enabled:1,channel:'email'}),change=async h=>{const w=await h.open();await w.medicine('ozempic');await w.submit();assert.deepEqual(h.link(),['planned',null,null]);};
  const h=await boot(t,{seed:on});await h.tick();await change(h);await h.tick();assert.equal(h.sent.length,0,'not before its time');h.set(SLOT+1000);await h.tick();assert.equal(h.sent.length,1);await h.tick();assert.equal(h.sent.length,1);
  const kept=await boot(t,{seed:on}),w=await kept.open();await w.set('notes','typed');await w.submit();kept.set(SLOT+1000);await kept.tick();assert.equal(kept.sent.length,0,'still linked: no reminder');
  // Reminded at 17:00, then linked, then changed at 17:10: not reminded again for 17:00.
  const late=await boot(t,{linked:false,seed:on});late.set(SLOT+1000);await late.tick();assert.equal(late.sent.length,1);await late.ok(late.slot(),'PUT',{action:'link',jab_id:late.made.dose,scheduled_at:iso(SLOT)});late.set(SLOT+600000);
  await late.ok('jabs/'+late.made.dose,'PUT',dose(TAKEN,{medication_id:'ozempic'}));await late.tick();assert.equal(late.sent.length,1);
});
test('the app’s request is the one it always was; the answer names the planned dose only when a link was removed',async t=>{
  const h=await boot(t),lines=()=>h.rows('SELECT id FROM coach_change_events').length+h.rows('SELECT id FROM api_health_audit').length,before=lines(),w=await h.open();await w.medicine('ozempic');await w.submit();const {body}=h.writes().at(-1);
  assert.equal(lines(),before,'the app’s own edits have no Change history line, as before');
  assert.deepEqual(Object.keys(body).sort(),['dose','medication_id','notes','occurred_at','pain','site_id','timezone','used_supply_ids','vial_id'].filter(key=>key in body));assert.equal(JSON.stringify(body).includes('link'),false);
  const again=await boot(t),row=again.jab(),{unlinked_occurrence_id,...saved}=await again.ok('jabs/'+again.made.dose,'PUT',body);assert.equal(unlinked_occurrence_id,again.made.plan+':2026-12-25');assert.equal(saved.brand_id,'ozempic');assert.deepEqual(Object.keys(saved).sort(),[...Object.keys(row),'dose_unit'].sort());
  assert.deepEqual(Object.keys(await again.ok('jabs/'+again.made.dose,'PUT',body)).sort(),Object.keys(saved).sort(),'a second save has nothing to remove');
  // Feed: the dose as always, and the planned dose as Remove link reports it.
  const feed=again.rows('SELECT action,entity_kind,entity_id,invalidate_json FROM api_changes ORDER BY seq').slice(-3);
  assert.deepEqual(feed.map(e=>[e.action,e.entity_kind,e.entity_id]),[['upsert','doses',again.made.dose],['invalidate','occurrences',again.made.plan+':2026-12-25'],['upsert','doses',again.made.dose]]);assert.deepEqual(JSON.parse(feed[1].invalidate_json),['occurrences','waiting_doses','plans']);
});
test('API and MCP: a dose update with another medicine removes the link and says so; every other update answers as before',async t=>{
  const SLOT_ID='plan:2026-11-16',UPDATE='records/doses/dose';
  for(const name of ['API','AI app']){
    const f=name==='API'?writeFixture(t):await mcpFixture(t),sql=f.db.sqlite,link=()=>({...sql.prepare("SELECT status,logged_jab_id,scheduled_at FROM occurrence_overrides WHERE original_date='2026-11-16'").get()});
    sql.exec("INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) VALUES('owner','plan','2026-11-16','2026-11-16T09:15:00.000Z','done','dose')");
    const {key}=await f.key('owner',{can_write:true}),write=async(record,id=intent(f.now()),token)=>{
      if(name==='API'){const r=await f.save(key,UPDATE,record,{method:'PUT',id,token:token??await f.version(key)});return {status:r.status,body:r.body};}
      const r=(await f.tool(key,'save_record',{type:'doses',action:'update',id:'dose',record,expected_version:token??await f.version(key),idempotency_key:id})).body.result;return {status:r.isError?r.structuredContent?.error?.code??'error':200,body:r.structuredContent};
    };
    // Ozempic to Wegovy is another name of the same medicine: answered as an edit of the amount, and the link stays.
    for(const record of [{...apiDose,dose:2,notes:'edited'},{...apiDose,medication_id:'wegovy'}]){
      const same=await write(record),told=name+' '+record.medication_id;assert.equal(same.status,200,told+JSON.stringify(same));assert.ok(!('unlinked_occurrence_id' in same.body)&&!('unlinked_note' in same.body),told);assert.deepEqual(same.body.entities.map(e=>e.kind+' '+e.id),['doses dose'],told);
      assert.equal(sql.prepare("SELECT brand_id FROM jabs WHERE id='dose'").get().brand_id,record.medication_id);assert.deepEqual(link(),{status:'done',logged_jab_id:'dose',scheduled_at:'2026-11-16T09:15:00.000Z'},told);
    }
    const id=intent(f.now()),token=await f.version(key),changed=await write({...apiDose,medication_id:'mounjaro'},id,token);assert.equal(changed.status,200,name+JSON.stringify(changed));
    assert.equal(changed.body.unlinked_occurrence_id,SLOT_ID,name);assert.match(changed.body.unlinked_note,/link to that planned dose was removed/,name);assert.match(changed.body.unlinked_note,/Tell the person/);assert.doesNotMatch(changed.body.unlinked_note,/—|should take|on (?:this|the) device/);
    assert.deepEqual(changed.body.entities.map(e=>e.kind+' '+e.id).sort(),['doses dose','occurrences '+SLOT_ID],name);assert.deepEqual(link(),{status:'planned',logged_jab_id:null,scheduled_at:'2026-11-16T09:15:00.000Z'},name);
    assert.equal(sql.prepare("SELECT brand_id FROM jabs WHERE id='dose'").get().brand_id,'mounjaro');
    const audit=sql.prepare("SELECT entity_kind,action FROM api_health_audit WHERE entity_kind='occurrences' ORDER BY rowid").all().map(r=>r.action);assert.equal(audit.length,2,name+': as Remove link through the API writes them');
    const replay=await write({...apiDose,medication_id:'mounjaro'},id,token);assert.equal(replay.body.replayed,true,name);assert.deepEqual([replay.body.unlinked_occurrence_id,replay.body.unlinked_note],[SLOT_ID,changed.body.unlinked_note],name);
    const next=await write({...apiDose,medication_id:'ozempic'});assert.equal(next.status,200);assert.ok(!('unlinked_occurrence_id' in next.body),name+': changing back restores nothing');assert.equal(link().status,'planned');
    if(name==='API'){const waiting=(await f.call('/v1/subjects/self/waiting-doses',key)).body;assert.ok(waiting.data.some(d=>d.id===SLOT_ID),'and the planned dose waits again');}
  }
});
test('API: a change in the moment of the write is refused with nothing written, and a new dose is not affected',async t=>{
  const f=writeFixture(t),sql=f.db.sqlite;sql.exec("INSERT INTO occurrence_overrides(user_id,plan_id,original_date,status,logged_jab_id) VALUES('owner','plan','2026-11-16','done','dose')");const {key}=await f.key('owner',{can_write:true}),token=await f.version(key);
  let once=true;const prepare=f.db.prepare;f.db.prepare=function(text){if(once&&text.includes('DOSE_LINK_CHANGED')){once=false;sql.exec("DELETE FROM occurrence_overrides WHERE original_date='2026-11-16'");}return prepare.call(this,text);};
  const r=await f.save(key,'records/doses/dose',{...apiDose,medication_id:'mounjaro'},{method:'PUT',token});assert.equal(once,false);assert.deepEqual([r.status,r.body.error.code],[409,'state_changed']);assert.equal(sql.prepare("SELECT brand_id FROM jabs WHERE id='dose'").get().brand_id,'ozempic');
  const made=await f.save(key,'records/doses',{...apiDose,medication_id:'wegovy'});assert.equal(made.status,200);assert.ok(!('unlinked_occurrence_id' in made.body));
});
test('coaches: neither role changes a dose, and both see the planned dose open after the person did',async t=>{
  for(const role of [0,1]){
    let link;const h=await bootApp(t,{now:NOW,coach:true,hash:'#home',seed:async s=>{
      await s.call('setup','POST',{timezone:ZONE,time_format:'24',weight_unit:'kg',skip:true},{user:'coach'});
      const plan=(await s.call('plans','POST',{...WEEKLY,start_date:'2026-12-25'})).data.id,r=await s.call(`occurrences/${plan}:2026-12-25`,'POST',{jab:dose(TAKEN),scheduled_at:iso(SLOT)});assert.equal(r.status,201);
      const uid=email=>s.DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(email).user_id;link=crypto.randomUUID();
      s.DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(link,uid('owner@example.test'),uid('coach@example.test'),'Sample person','',role,'K4P8','WXYZ',NOW);
    }});
    const row=()=>({...h.DB.sqlite.prepare('SELECT status,logged_jab_id FROM occurrence_overrides').get()}),{logged_jab_id}=row(),path='jabs/'+logged_jab_id,body=dose(TAKEN,{medication_id:'ozempic'});
    const revision=()=>String(h.DB.sqlite.prepare('SELECT revision FROM coach_subject_versions WHERE user_id=(SELECT owner_id FROM coach_links)').get()?.revision??0);
    const coach=(method,to,json)=>h.call(to,method,json,{user:'coach',headers:{'X-Peakfade-Context':'coach:'+link,'X-Peakfade-Request':crypto.randomUUID(),'X-Peakfade-Link-Version':'1','X-Peakfade-Revision':revision()}});
    const refused=await coach('PUT',path,body);assert.deepEqual([refused.status,refused.data.code],[403,'COACH_ACTION_DENIED'],'role '+role);assert.deepEqual(row(),{status:'done',logged_jab_id});
    assert.equal((await h.call(path,'PUT',body)).status,200,'the person changes it');assert.deepEqual(row(),{status:'planned',logged_jab_id:null},'role '+role);
    const {data}=await coach('GET','bootstrap');assert.deepEqual(occurrences(data,SLOT-1,SLOT+1).map(o=>o.status),['planned']);assert.equal(data.jabs[0].brand_id,'ozempic');
    assert.doesNotMatch(coachView.detail(data,'jab',logged_jab_id,{staticOpen:true}),/planned-link|data-medicine-link/,'role '+role);
  }
});
test('a dose without a link: the window, its requests and the message are as they were, whatever its medicine becomes',async t=>{
  const h=await boot(t,{linked:false}),{data}=await h.call('bootstrap'),jab=data.jabs.find(j=>j.id===h.made.dose),html=renderJabForm(data,{jab,now:NOW});
  assert.doesNotMatch(html,/planned-link|data-medicine-link|data-remove-link|planned medicine/);assert.doesNotMatch(renderJabForm(data,{now:NOW})+renderJabForm(data,{occurrence:nextPlannedOccurrence(data,'tirzepatide',NOW),now:NOW}),/planned-link|data-medicine-link/);
  const rows=h.rows('SELECT rowid,* FROM occurrence_overrides'),w=await h.open(),from=h.requests.length;await w.medicine('ozempic');assert.equal(w.host(),null);assert.doesNotMatch(w.form.textContent,/planned medicine|removes the link/);
  assert.deepEqual(await w.submit(),put(h));assert.equal(h.message(),SAVED);assert.deepEqual(h.requests.slice(from,from+2).map(r=>r.method+' '+r.path),['PUT jabs/'+h.made.dose,'GET bootstrap']);assert.equal(h.requests.slice(from).filter(r=>r.path==='bootstrap').length,1,'one read of the page, as before');assert.deepEqual(h.rows('SELECT rowid,* FROM occurrence_overrides'),rows);
  // A link of the old planned list has no planned dose in the app: nothing is said, and it is left alone.
  const legacy={...data,legacy_jab_links:[{logged_jab_id:jab.id}]};assert.equal(renderJabForm(legacy,{jab,now:NOW}),html);
});
test('the texts by themselves: a planned dose the app cannot name, a time that does not exist, and no link at all',async t=>{
  const h=await boot(t),{data}=await h.call('bootstrap'),{savedDoseText}=jabController,other=SAVED+' The link to its planned dose was removed.';
  assert.equal(savedDoseText(data,undefined,NOW),SAVED);assert.equal(savedDoseText(data,'unknown:2026-12-25',NOW),other);
  // 02:30 on Sun 28 Mar 2027 does not exist in Copenhagen; a link made for that day through the API has no time to name.
  const gap={...data,plans:data.plans.map(p=>({...p,start_date:'2027-03-28',local_time:'02:30'})),occurrence_overrides:[]};assert.equal(savedDoseText(gap,h.made.plan+':2027-03-28',NOW),other);
  // Read before or after the link was removed, the text is the same.
  assert.equal(savedDoseText(data,h.made.plan+':2026-12-25',NOW),AHEAD());assert.equal(savedDoseText(jabController.withoutLink(data,{plan_id:h.made.plan,original_date:'2026-12-25'}),h.made.plan+':2026-12-25',NOW),AHEAD());
});

test('dose-medicine-1 shell and wiring: the version, no new shell file, one rule for app and server, nothing kept on the device',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);
  const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
  for(const file of ['../server/dose-medicine.js','../public/lib/jab-controller.js'])assert.match(read(file),/unlinksPlanned\(\{from/,file);assert.doesNotMatch(read('../public/lib/jab-controller.js'),/fetch\(|[lL]ocalStorage|sessionStorage|document\.cookie/);
  const rule=(from,to,planned)=>jabFlow.unlinksPlanned({from,to,planned});
  assert.deepEqual([rule('a','a','a'),rule('a','b','a'),rule('b','b','a'),rule('b','a','a'),rule('b','c','a')],[false,true,false,false,true]);
  // One rule, read from the app's own catalog on both sides; the matching rule does not use it.
  for(const file of ['../server/dose-medicine.js','../public/lib/jab-controller.js'])assert.doesNotMatch(read(file),/sameMedicine/,file);assert.doesNotMatch(read('../public/lib/due.js'),/sameMedicine|unlinksPlanned/);
});
test('dose-medicine-1 review pages: one h1, no script, form or vh units, and the states asked for',async()=>{
  const {DOSE_MEDICINE_PAGES}=await import('../scripts/dose-medicine-previews.mjs');assert.deepEqual(DOSE_MEDICINE_PAGES,['01-medicine-changed','02-medicine-changed-dark','03-after-saving']);
  const pages=DOSE_MEDICINE_PAGES.map((name,i)=>{
    const html=readFileSync(new URL(`../../previews/${name}.html`,import.meta.url),'utf8');assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.ok(html.includes(`<html lang="en" data-theme="${i===1?'dark':'light'}">`),name);assert.ok(html.includes('--preview-width:1440px'),'fills the window it is looked at in');
    assert.doesNotMatch(html,/<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    const body=html.split('<body>')[1].replaceAll('&#39;',"'"),ids=[...body.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name+' duplicate id');
    assert.match(body,/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · Fri 25 Dec 2026, 14:37 · /);return body;
  });
  for(const i of [0,1]){
    assert.match(pages[i],/<p class="fine">Counts as your planned dose for Fri 25 Dec · 17:00<\/p><button type="button" class="text-action" data-remove-link hidden>/);assert.ok(pages[i].includes(`<div role="status" data-medicine-link><p class="fine">${NOTE_AHEAD()}</p></div>`));
    assert.match(pages[i],/<option value="ozempic" selected/);assert.doesNotMatch(pages[i],/class="message"/);
  }
  assert.ok(pages[2].includes(`<div class="message" role="status">${AHEAD()}</div>`));assert.match(pages[2],/<strong>Ozempic<\/strong>/);assert.doesNotMatch(pages[2],/id="jab-form"/);
});
