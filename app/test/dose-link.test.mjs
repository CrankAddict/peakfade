import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MiniEvent, choose, paste, type } from './mini-dom.mjs';
import { bootApp, settle } from './amount-app.mjs';
import { writeFixture } from './api-write-fixtures.mjs';
import { mcpFixture, intent } from './mcp-fixtures.mjs';
import * as jabController from '../public/lib/jab-controller.js';
import * as coachView from '../public/lib/coach-view.js';
import { renderJabForm } from '../public/lib/render.js';
import { occurrences, nextPlannedOccurrence, projectedJabs, wallInstant } from '../public/lib/planner.js';
import { vialFacts } from '../public/lib/logs.js';
import { REMINDER_DEFAULTS } from '../public/lib/reminders.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { runReminders } from '../server/reminders.js';
import { DOSE_LINK_PAGES } from '../scripts/dose-link-previews.mjs';

// dose-link-1, Edit dose shows which planned dose a logged dose counts as, and removes that link: the real app.js, its
// modules, the server and a database. The case: weekly on Fridays at 17:00, last Friday's dose taken on time, and
// today's (Fri 25 Dec 2026) taken at 14:34.
const ZONE='Europe/Copenhagen',at=(date,time,fold)=>wallInstant(date,time,ZONE,fold),iso=value=>new Date(value).toISOString();
const WEEKLY={medication_id:'tirzepatide',rule:'interval',interval_days:7,local_time:'17:00',timezone:ZONE,start_date:'2026-12-18',dose:2.5};
const TAKEN=at('2026-12-25','14:34'),NOW=at('2026-12-25','14:40'),SLOT=at('2026-12-25','17:00');
const dose=(when,extra={})=>({medication_id:'tirzepatide',occurred_at:iso(when),timezone:ZONE,dose:2.5,site_id:null,notes:'',...extra});
const plain=text=>(text??'').replace(/\s+/g,' ').trim();
const LINE='Counts as your planned dose for Fri 25 Dec · 17:00',ASK='Remove the link to your planned dose for Fri 25 Dec · 17:00? The logged dose stays as it is.';
const AHEAD='Link removed. Your dose for Fri 25 Dec · 17:00 is planned again.',PAST='Link removed. Your planned dose for Fri 25 Dec · 17:00 now shows as Not logged.';
const ONCE='As it is logged now, this dose can\'t be linked to that planned dose again.';
const NOW_ASKED='If this was that dose after all, say so on Overview.',LATER='If this was that dose after all, Overview asks about it at its planned time.';
const UNSAVED='Your other changes aren\'t saved yet.',BEFORE='This link was already removed, for example on another device.';
const REFUSED='This link can\'t be removed, because your plan was changed or ended after this dose was linked. If this wasn\'t that planned dose, delete it in All entries and log it again without marking it as a planned dose.';
const CHANGED='Your plan or doses just changed, so nothing was removed. Check the link and try again.';

// `linked` false: today's dose is logged alone. seed gets the server as this person's other device.
async function boot(t,{now=NOW,plan=WEEKLY,start='2026-12-18',linked=true,seed=async()=>{}}={}) {
  let clock=now;const sent=[],observers=new Set(),made={};
  const fetcher=async(url,init)=>{sent.push(String(init?.body));return Response.json({data:{succeeded:1,failed:0,failures:[]}});};
  globalThis.MutationObserver=class{constructor(fn){this.fn=fn;}observe(){observers.add(this.fn);}disconnect(){observers.delete(this.fn);}};t.after(()=>{delete globalThis.MutationObserver;});
  const h=await bootApp(t,{now,hash:'#all-entries',app:{now:()=>clock},seed:async s=>{
    const ok=async(...args)=>{const r=await s.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},set=value=>{clock=value;};
    set(at(start,'06:00'));made.plan=(await ok('plans','POST',plan)).id;
    if(plan===WEEKLY){set(at('2026-12-18','17:05'));made.last=(await ok(`occurrences/${made.plan}:2026-12-18`,'POST',{jab:dose(clock)})).logged_jab_id;
      set(TAKEN);made.dose=(await (linked?ok(`occurrences/${made.plan}:2026-12-25`,'POST',{jab:dose(TAKEN,{notes:'left side'}),scheduled_at:iso(SLOT)}):ok('jabs','POST',dose(TAKEN,{notes:'left side'}))));made.dose=made.dose.logged_jab_id??made.dose.id;}
    await seed({ok,made,set});set(now);
  }});
  const asked=[];let answer=true;globalThis.confirm=text=>{asked.push(text);return answer;};
  const slot=(date='2026-12-25')=>`occurrences/${made.plan}:${date}`;
  Object.assign(h,{made,sent,asked,slot,answer:value=>{answer=value;},set:value=>{clock=value;Date.now=()=>value;},
    ok:async(...args)=>{const r=await h.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},
    tick:()=>runReminders({DB:h.DB,SMTP2GO_API_KEY:'synthetic-test',COACH_APP_ROOT:'https://app.peakfade.com/'},{now:()=>clock,fetcher,log(){}}),
    rows:sql=>h.DB.sqlite.prepare(sql).all().map(r=>({...r})),
    row:(date='2026-12-25')=>{const [r]=h.rows(`SELECT status,logged_jab_id,scheduled_at FROM occurrence_overrides WHERE original_date='${date}' ORDER BY rowid DESC`);return r?[r.status,r.logged_jab_id,r.scheduled_at]:null;},
    reads:()=>h.requests.filter(r=>r.path==='bootstrap').length,
    // The browser reports a closed window as a change of the page; this small DOM does not.
    async close(){h.$('#jab-dialog')?.close();for(const fn of [...observers])fn();await settle();},
    overview:async()=>{
      await h.go('#home');const ask=id=>{const section=h.document.querySelector(`[aria-labelledby="${id}"]`);return section?section.querySelectorAll('.entry-date').map(p=>plain(p.textContent)):[];};
      return {early:ask('early-title'),due:ask('due-title')};
    },
    async open(id=made.dose){
      if(h.location.hash!=='#all-entries')await h.go('#all-entries');
      h.$(`[data-edit="${id}"]`).click();await settle();const dialog=h.$('#jab-dialog'),form=h.$('#jab-form'),field=name=>h.$(`[name="${name}"]`,form),host=()=>h.$('#planned-link',form);
      return {dialog,form,field,host,button:()=>host()&&h.$('[data-remove-link]',host()),save:h.$('button.primary',form),
        line:()=>plain(host()&&h.$('p.fine',host())?.textContent),status:()=>plain(host()&&h.$('[role="status"]',host())?.textContent),alert:()=>plain(host()&&h.$('[role="alert"]',host())?.textContent),
        async set(name,value){(['date','time'].includes(name)?paste:type)(field(name),value);field(name).dispatchEvent(new MiniEvent('change',{bubbles:true}));await settle();},
        // The requests one press sends: [method, path, body, status], with the page's reads as 'bootstrap'.
        async remove(){const from=h.requests.length;h.$('[data-remove-link]',host()).click();await settle();return h.requests.slice(from).map(r=>[r.method,r.path,r.body,r.status]);},
        async submit(){const from=h.writes().length;h.$('button.primary',form).click();await settle();return h.writes().slice(from).map(r=>[r.method,r.path,r.body,r.status]);}};
    }});
  return h;
}
const unlink=(h,when=SLOT,date='2026-12-25',jab=h.made.dose)=>['PUT',h.slot(date),{action:'unlink',jab_id:jab,scheduled_at:iso(when)},200];
const jabRows=h=>h.rows('SELECT * FROM jabs ORDER BY id');

test('an early link: Edit dose names the planned dose; Remove link removes it at once, and only the link',async t=>{
  const h=await boot(t),before=jabRows(h),w=await h.open(),reads=h.reads();
  assert.equal(w.line(),LINE);assert.equal(plain(w.button().textContent),'Remove link');assert.equal(w.button().getAttribute('type'),'button');
  assert.deepEqual(await w.remove(),[unlink(h)],'one request, and the page is not read under the open window');
  assert.deepEqual(h.asked,[ASK]);assert.deepEqual(h.row(),['planned',null,null]);assert.deepEqual(jabRows(h),before,'the logged dose is unchanged');
  assert.equal(w.status(),`${AHEAD} ${NOW_ASKED}`);assert.equal(w.button(),null);assert.equal(h.document.activeElement,h.$('[role="status"]',w.host()),'read out, and the keyboard stays there');
  assert.ok(w.dialog.open);assert.equal(w.save.disabled,false);assert.equal(h.reads(),reads);
  await h.close();assert.equal(h.reads(),reads+1,'the page behind is read again once the window is closed');
  assert.deepEqual(await h.overview(),{early:['Fri 25 Dec · 17:00 · CET'],due:[]},'Overview asks by its normal rules');
  assert.equal((await h.open()).host(),null,'no line for a dose without a link');
});
test('an ordinary link, looked at after the planned time: the planned dose shows as Not logged, and Overview asks',async t=>{
  const h=await boot(t,{now:at('2026-12-26','09:00')}),w=await h.open();assert.equal(w.line(),LINE);
  assert.deepEqual(await w.remove(),[unlink(h)]);assert.equal(w.status(),`${PAST} ${NOW_ASKED}`);await h.close();
  const {data}=await h.call('bootstrap');assert.equal(occurrences(data,SLOT-1,SLOT+1)[0].status,'planned');
  assert.deepEqual(await h.overview(),{early:[],due:['Fri 25 Dec · 17:00 · CET']});
});
test('however the link was made in the app: Log dose’s checkbox, its choice of two doses, Yes on Overview, Taken',async t=>{
  const ways={
    async checkbox(h){const f=await log(h);assert.equal(f.box().checked,true);await f.save();},
    async choice(h){const f=await log(h),radios=f.form.querySelectorAll('input[type="radio"]').filter(i=>i.name==='planned_dose');assert.equal(radios.length,3);for(const r of radios)r.checked=false;radios[1].checked=true;await f.save();},
    async overview(h){await h.ok('jabs','POST',dose(TAKEN));await h.go('#home');await h.fire('focus');await h.go('#all-entries');await h.go('#home');const yes=h.document.querySelectorAll('[data-due-action="link"]')[0];yes.click();await settle();},
    async taken(h){await h.go('#home');h.document.querySelectorAll('[data-due-action="taken"]')[0].click();await settle();const form=h.$('#jab-form');h.$('button.primary',form).click();await settle();},
  };
  async function log(h){
    await h.go('#home');h.$('[data-action="log"]').click();await settle();const form=h.$('#jab-form'),set=async(name,value)=>{const field=h.$(`[name="${name}"]`,form);(name==='dose'?type:paste)(field,value);field.dispatchEvent(new MiniEvent('change',{bubbles:true}));await settle();};
    choose(h.$('[name="medication_id"]',form),'tirzepatide');await set('date','2026-12-25');await set('time','14:34');await set('dose','2.5');
    return {form,box:()=>form.querySelectorAll('input[type="checkbox"]').find(i=>i.name==='planned_dose'),async save(){h.$('button.primary',form).click();await settle();}};
  }
  for(const [name,make] of Object.entries(ways)){
    const h=await boot(t,{linked:false,now:name==='taken'?SLOT+60000:NOW,seed:async({ok,made})=>{
      await ok('jabs/'+made.dose,'DELETE');if(name==='choice')await ok('jabs/'+made.last,'DELETE');}});
    await make(h);const [status,id]=h.row();assert.equal(status,'done',name);assert.ok(id,name);
    const w=await h.open(id);assert.equal(w.line(),LINE,name);assert.deepEqual(await w.remove(),[unlink(h,SLOT,'2026-12-25',id)],name);
    assert.deepEqual(h.row(),['planned',null,null],name);assert.equal(h.rows(`SELECT id FROM jabs WHERE id='${id}'`).length,1,name);
  }
});
test('a link made through the API or by an AI app shows the same line, and the app’s own request removes it',async t=>{
  const NEXT='plan:2026-11-23',SLOT_AT='2026-11-23T08:00:00.000Z',now=Date.parse('2026-11-23T06:00:00Z');
  for(const name of ['API','AI app']){
    const f=name==='API'?writeFixture(t):await mcpFixture(t);
    f.db.sqlite.exec("INSERT INTO occurrence_overrides(user_id,plan_id,original_date,status,logged_jab_id) VALUES('owner','plan','2026-11-16','done','dose')");
    f.db.sqlite.exec("INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,notes) VALUES('owner','early','2026-11-23T05:30:00.000Z','semaglutide','ozempic',1,'site','')");f.set(now);
    const {key}=await f.key('owner',{can_write:true}),answer={answer:'taken',existing_dose_id:'early'};
    if(name==='API'){const {early_matches:[item]}=(await f.call('/v1/subjects/self/waiting-doses',key)).body;assert.equal((await f.save(key,`waiting-doses/${NEXT}/answer`,answer,{token:item.answer_version})).status,200);}
    else{const waiting=(await f.tool(key,'get_waiting_doses')).body.result.structuredContent;assert.equal((await f.tool(key,'answer_waiting_dose',{id:NEXT,answer,expected_version:waiting.expected_version,idempotency_key:intent(f.now())})).body.result.isError,false);}
    const data=(await f.mutate('bootstrap','GET')).body,jab=data.jabs.find(j=>j.id==='early'),o=jabController.plannedLink(data,jab);
    assert.equal(o.id,NEXT,name);assert.equal(o.scheduled_at,SLOT_AT);assert.match(renderJabForm(data,{jab,now}),/Counts as your planned dose for Mon 23 Nov · 09:00/,name);assert.equal(jabController.canRemoveLink(data,o),true);
    assert.equal((await f.mutate('occurrences/'+NEXT,'PUT',{action:'unlink',jab_id:'early',scheduled_at:o.scheduled_at})).status,200,name);
    assert.deepEqual({...f.db.sqlite.prepare("SELECT status,logged_jab_id FROM occurrence_overrides WHERE original_date='2026-11-23'").get()},{status:'planned',logged_jab_id:null});
  }
});
test('a moved planned dose is named by its moved time, and keeps that time after the removal',async t=>{
  const moved=at('2026-12-26','09:30'),h=await boot(t,{linked:false,seed:async({ok,made})=>{
    await ok(`occurrences/${made.plan}:2026-12-25`,'PUT',{action:'move',date:'2026-12-26',time:'09:30'});await ok(`occurrences/${made.plan}:2026-12-25`,'PUT',{action:'link',jab_id:made.dose,scheduled_at:iso(moved)});}});
  const w=await h.open();assert.equal(w.line(),'Counts as your planned dose for Sat 26 Dec · 09:30');
  assert.deepEqual(await w.remove(),[unlink(h,moved)]);assert.deepEqual(h.row(),['planned',null,iso(moved)]);
  assert.equal(w.status(),`Link removed. Your dose for Sat 26 Dec · 09:30 is planned again. ${NOW_ASKED}`);await h.close();
  const {data}=await h.call('bootstrap');assert.deepEqual(occurrences(data,moved-1,moved+1).map(o=>[o.status,o.moved,o.at]),[['planned',true,moved]]);
});
test('the hour that comes twice in October: the link of either 02:30 is removed for that very time',async t=>{
  for(const fold of ['earlier','later']){
    const when=at('2026-10-25','02:30',fold),plan={...WEEKLY,start_date:'2026-10-25',local_time:'02:30',fold};
    const h=await boot(t,{now:when-600000,plan,start:'2026-10-24',seed:async({ok,made,set})=>{set(when-1800000);made.dose=(await ok(`occurrences/${made.plan}:2026-10-25`,'POST',{jab:dose(when-1800000),scheduled_at:iso(when)})).logged_jab_id;}});
    const w=await h.open();assert.equal(w.line(),'Counts as your planned dose for Sun 25 Oct · 02:30',fold);
    assert.deepEqual(await w.remove(),[unlink(h,when,'2026-10-25')],fold);assert.deepEqual(h.row('2026-10-25'),['planned',null,null]);
    await h.close();assert.equal((await h.overview()).early.length,1,fold);
  }
  assert.equal(at('2026-10-25','02:30','later')-at('2026-10-25','02:30','earlier'),3600000);
});
test('a plan edited after an early link: the refusal is said without a question or a request, with the way out, which works',async t=>{
  for(const change of ['edited','ended']){
    const h=await boot(t,{seed:async({ok,made,set})=>{set(NOW-60000);made.next=(await ok('plans/'+made.plan,'PUT',change==='edited'?{plan:{...WEEKLY,dose:5}}:{action:'end'})).id;}});
    const w=await h.open(),before=[h.row(),jabRows(h)];assert.equal(w.line(),LINE,change);
    assert.deepEqual(await w.remove(),[],change);assert.deepEqual(h.asked,[],change);assert.equal(w.alert(),REFUSED,change);assert.equal(w.line(),LINE);
    await w.remove();assert.equal(w.host().querySelectorAll('[role="alert"]').length,1,'said once');assert.equal(h.document.activeElement,w.button());assert.equal(w.save.disabled,false);
    // The server refuses it too, whoever asks.
    const refused=await h.call(h.slot(),'PUT',{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(SLOT)});assert.deepEqual([refused.status,refused.data.code],[409,'plan_changed_saving'],change);assert.deepEqual([h.row(),jabRows(h)],before);
    // The way out: delete the dose, log it again and leave the planned dose alone.
    await h.close();await h.ok('jabs/'+h.made.dose,'DELETE');await h.ok('add-jab','POST',{jab:dose(TAKEN),repeat_days:null});
    const {data}=await h.call('bootstrap'),slots=occurrences(data,SLOT-1,SLOT+1).map(o=>[o.plan_id,o.status,o.dose]);assert.deepEqual(slots,change==='edited'?[[h.made.next,'planned',5]]:[],change);
    assert.equal(data.jabs.length,2);assert.equal(jabController.plannedLink(data,data.jabs.find(j=>Date.parse(j.occurred_at)===TAKEN)),null);
  }
});
test('a plan edited after the planned time: the link is removed, and the dose is still that plan’s',async t=>{
  const h=await boot(t,{now:at('2026-12-26','09:00'),seed:async({ok,made,set})=>{set(at('2026-12-26','08:00'));await ok('plans/'+made.plan,'PUT',{plan:{...WEEKLY,dose:5}});}});
  const w=await h.open();assert.deepEqual(await w.remove(),[unlink(h)]);assert.equal(w.status(),`${PAST} ${NOW_ASKED}`);await h.close();
  const {data}=await h.call('bootstrap');assert.deepEqual(occurrences(data,SLOT-1,SLOT+1).map(o=>[o.plan_id,o.status,o.dose]),[[h.made.plan,'planned',2.5]]);
});
test('another device meanwhile: a changed plan, a removed link, another link and a deleted dose are each said as they are',async t=>{
  const read=['GET','bootstrap',undefined,200],refused=(h,status=409)=>[...unlink(h).slice(0,3),status];
  const cases={
    'plan changed':{change:h=>h.ok('plans/'+h.made.plan,'PUT',{plan:{...WEEKLY,dose:5}}),status:409,alert:REFUSED,line:LINE},
    'link removed':{change:h=>h.ok(h.slot(),'PUT',{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(SLOT)}),status:409,said:BEFORE},
    'planned dose moved after that':{async change(h){await this.unlink(h);await h.ok(h.slot(),'PUT',{action:'move',date:'2026-12-25',time:'18:00'});await h.ok(h.slot(),'PUT',{action:'link',jab_id:h.made.dose,scheduled_at:iso(at('2026-12-25','18:00'))});},status:409,alert:CHANGED,line:'Counts as your planned dose for Fri 25 Dec · 18:00',again:at('2026-12-25','18:00')},
    'dose deleted':{change:h=>h.ok('jabs/'+h.made.dose,'DELETE'),status:404,alert:'Dose not found.',line:LINE},
  };
  for(const c of Object.values(cases))c.unlink=h=>h.ok(h.slot(),'PUT',{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(SLOT)});
  for(const [name,c] of Object.entries(cases)){
    const h=await boot(t),w=await h.open();await w.set('notes','typed before');await c.change(h);const before=[h.row(),jabRows(h)];
    assert.deepEqual(await w.remove(),[refused(h,c.status),read],name);assert.deepEqual([h.row(),jabRows(h)],before,name+': nothing is written');
    if(c.said)assert.equal(w.status(),`${c.said} ${UNSAVED}`,name);else{assert.equal(w.alert(),c.alert,name);assert.equal(w.line(),c.line,name);assert.equal(w.button().disabled,false);assert.equal(h.document.activeElement,w.button());}
    assert.equal(w.field('notes').value,'typed before',name);assert.equal(w.save.disabled,false,name);
    if(c.again){assert.deepEqual(await w.remove(),[unlink(h,c.again)],name+': the second press is for the planned dose now shown');assert.equal(w.alert(),'');}
    const reads=h.reads();await h.close();assert.equal(h.reads(),reads+1,name+': the page follows');
  }
});
test('a link the app already knows is gone is not asked about: Overview read the change when the app came back into view',async t=>{
  const h=await boot(t);await h.go('#home');h.$('#app').insertAdjacentHTML('beforeend',`<button type="button" data-edit="${h.made.dose}">Edit</button>`);h.$('[data-edit]').click();await settle();
  const host=h.$('#planned-link'),reads=h.reads();assert.equal(plain(h.$('p.fine',host).textContent),LINE);
  await h.ok(h.slot(),'PUT',{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(SLOT)});h.set(NOW+10000);await h.fire('focus');assert.equal(h.reads(),reads+1);
  const from=h.requests.length;h.$('[data-remove-link]',host).click();await settle();
  assert.equal(h.requests.length,from);assert.deepEqual(h.asked,[]);assert.equal(plain(host.textContent),BEFORE);
});
test('unsaved changes stay in the window and are said to be unsaved; Save saves them, and the link stays removed',async t=>{
  const h=await boot(t),w=await h.open();await w.set('time','13:10');await w.set('notes','typed here');await w.set('dose','3');
  assert.deepEqual(await w.remove(),[unlink(h)]);assert.equal(w.status(),`${AHEAD} ${UNSAVED}`,'the time was changed, so nothing is said about what Overview will ask');
  assert.ok(w.dialog.open);assert.deepEqual(['time','notes','dose'].map(name=>w.field(name).value),['13:10','typed here','3']);assert.equal(h.$('#jab-form'),w.form,'the same form');
  assert.deepEqual(h.rows(`SELECT occurred_at,notes,dose FROM jabs WHERE id='${h.made.dose}'`),[{occurred_at:iso(TAKEN),notes:'left side',dose:2.5}]);
  const reads=h.reads(),saved=await w.submit();assert.deepEqual(saved.map(([method,path,,status])=>[method,path,status]),[['PUT','jabs/'+h.made.dose,200]]);
  assert.deepEqual(h.rows(`SELECT occurred_at,notes,dose FROM jabs WHERE id='${h.made.dose}'`),[{occurred_at:iso(at('2026-12-25','13:10')),notes:'typed here',dose:3}]);
  assert.deepEqual(h.row(),['planned',null,null]);assert.equal(h.message(),'Dose saved.');await h.close();assert.equal(h.reads(),reads+1,'one read for both changes');
});
test('No to the question, and closing without saving: nothing is sent, or only the link is removed',async t=>{
  const h=await boot(t),w=await h.open(),before=[h.row(),jabRows(h)];await w.set('notes','typed here');h.answer(false);
  assert.deepEqual(await w.remove(),[]);assert.deepEqual([h.row(),jabRows(h)],before);assert.equal(w.line(),LINE);assert.equal(w.button().disabled,false);assert.equal(w.save.disabled,false);assert.equal(w.field('notes').value,'typed here');
  h.answer(true);await w.remove();await h.close();assert.deepEqual(h.row(),['planned',null,null]);assert.deepEqual(jabRows(h),before[1],'the typed note was not saved');
});
test('while the request runs Save waits and a second press does nothing; a closed window gets the result on the page',async t=>{
  const h=await boot(t),w=await h.open(),real=globalThis.fetch;let release;const gate=new Promise(resolve=>{release=resolve;});
  globalThis.fetch=async(...args)=>{if(args[1]?.method==='PUT')await gate;return real(...args);};
  const from=h.requests.length;w.button().click();await settle();w.button().click();w.save.click();w.form.dispatchEvent(new MiniEvent('submit',{bubbles:true}));await settle();
  assert.equal(w.button().disabled,true);assert.equal(w.save.disabled,true);assert.deepEqual(h.asked,[ASK]);await h.close();release();await settle();
  assert.deepEqual(h.requests.slice(from).filter(r=>r.method!=='GET').map(r=>[r.method,r.path]),[['PUT',h.slot()]]);assert.equal(h.message(),`${AHEAD} ${NOW_ASKED}`);
  assert.equal(h.$('#jab-dialog'),null);assert.equal((await h.open()).host(),null,'the page has the new state');
});
test('a request that fails is said in the window, and the same press works afterwards',async t=>{
  const h=await boot(t),w=await h.open(),real=globalThis.fetch;await w.set('notes','typed here');
  globalThis.fetch=async(path,init)=>init?.method==='PUT'?Response.json({error:'Try again.'},{status:500}):real(path,init);
  await w.remove();assert.equal(w.alert(),'Try again.');assert.equal(w.line(),LINE);assert.equal(h.document.activeElement,w.button());assert.deepEqual(h.row(),['done',h.made.dose,null]);
  globalThis.fetch=real;assert.deepEqual(await w.remove(),[unlink(h)]);assert.equal(w.alert(),'');assert.equal(w.field('notes').value,'typed here');
});
test('an earlier “No, keep the planned dose” still counts after the removal: Overview asks at the planned time, as the window says',async t=>{
  const h=await boot(t,{linked:false,seed:async({ok,made})=>{for(const action of ['keep','link'])await ok(`occurrences/${made.plan}:2026-12-25`,'PUT',{action,jab_id:made.dose,scheduled_at:iso(SLOT)});}});
  assert.equal(h.rows('SELECT * FROM kept_doses').length,1);const w=await h.open();await w.remove();
  assert.deepEqual(h.asked,[ASK]);assert.equal(w.status(),`${AHEAD} ${LATER}`);assert.equal(h.rows('SELECT * FROM kept_doses').length,1);await h.close();
  assert.deepEqual(await h.overview(),{early:[],due:[]},'nothing before the planned time');
  h.set(SLOT+1000);await h.go('#all-entries');assert.deepEqual(await h.overview(),{early:[],due:['Fri 25 Dec · 17:00 · CET']});
  assert.match(plain(h.$('.due-match').textContent),/You logged one Fri 25 Dec · 14:34\. Was that it\?/);
});
test('a dose Overview would not offer for that planned dose: the question says it can’t be linked again, and that is so',async t=>{
  // Logged from the plan (Log as done) four days early, or removed more than a week after the planned time.
  const far=at('2026-12-21','12:00'),cases=[['four days early',{now:far+60000,linked:false,seed:async({ok,made,set})=>{await ok('jabs/'+made.dose,'DELETE');set(far);made.dose=(await ok(`occurrences/${made.plan}:2026-12-25`,'POST',{jab:dose(far)})).logged_jab_id;}},AHEAD],
    ['nine days later',{now:at('2027-01-03','12:00')},PAST]];
  for(const [name,options,text] of cases){
    const h=await boot(t,options),w=await h.open(),day=name==='nine days later'?/ 2026 · 17:00| Dec · 17:00/:/ Dec · 17:00/;await w.remove();
    assert.equal(h.asked.length,1);assert.ok(h.asked[0].endsWith(' '+ONCE),name+': '+h.asked[0]);assert.match(h.asked[0],day);
    assert.match(w.status(),/^Link removed\. /);assert.doesNotMatch(w.status(),/Overview/,name);if(name==='four days early')assert.equal(w.status(),text);
    assert.equal((await h.call(h.slot(),'PUT',{action:'link',jab_id:h.made.dose,scheduled_at:iso(SLOT)})).status,409,name);
    await h.close();const {early}=await h.overview();assert.deepEqual(early,[],name);
  }
});
test('supplies, levels and the next dose: the supply keeps the dose, and the plan counts the planned dose again',async t=>{
  const h=await boot(t,{linked:false,seed:async({ok,made})=>{
    await ok('jabs/'+made.dose,'DELETE');made.pen=(await ok('vials','POST',{type:'Pen',name:'Sample pen',medication_id:'tirzepatide',total_mg:10,total_ml:2,active:1,first_used_override:null})).id;
    made.dose=(await ok(`occurrences/${made.plan}:2026-12-25`,'POST',{jab:dose(TAKEN,{vial_id:made.pen}),scheduled_at:iso(SLOT)})).logged_jab_id;}});
  const state=async()=>{const {data}=await h.call('bootstrap');return {data,left:vialFacts(data.vials.find(v=>v.id===h.made.pen),data,NOW),next:nextPlannedOccurrence(data,'tirzepatide',NOW),planned:projectedJabs(data,NOW,NOW+14*86400000).map(j=>[j.at,j.dose])};};
  const linked=await state(),vials=h.rows('SELECT * FROM vials');assert.equal(iso(linked.next.at),iso(at('2027-01-01','17:00')));
  const w=await h.open();await w.remove();await h.close();const after=await state();
  // The dose has still used its 2.5 mg. The pen is counted to last one planned dose shorter, as before that dose was linked.
  for(const key of ['used','mg','ml','dosesLeft','firstUsed'])assert.equal(after.left[key],linked.left[key],key);assert.equal(after.left.mg,7.5);assert.deepEqual([linked,after].map(s=>iso(s.left.until)),['2027-01-15T16:00:00.000Z','2027-01-08T16:00:00.000Z']);
  assert.deepEqual(h.rows('SELECT * FROM vials'),vials);assert.equal(after.data.jabs.find(j=>j.id===h.made.dose).vial_id,h.made.pen);
  assert.equal(after.next.at,SLOT,'the next dose is today’s again');assert.deepEqual(after.data.jabs,linked.data.jabs,'the graph’s logged doses are the same');
  assert.deepEqual(linked.planned,[[at('2027-01-01','17:00'),2.5]]);assert.deepEqual(after.planned,[[SLOT,2.5],...linked.planned],'and the planned dose is in the graph again');
});
test('reminders: removed before the planned time the reminder comes at its time; one that was sent does not come twice',async t=>{
  const on=async({ok})=>ok('reminders','PUT',{...REMINDER_DEFAULTS,enabled:1,channel:'email'});
  const h=await boot(t,{seed:on});await h.tick();let w=await h.open();await w.remove();await h.close();await h.tick();assert.equal(h.sent.length,0,'not before its time');
  h.set(SLOT+1000);await h.tick();assert.equal(h.sent.length,1);await h.tick();assert.equal(h.sent.length,1);
  // Still linked at the planned time: no reminder.
  const linked=await boot(t,{seed:on});linked.set(SLOT+1000);await linked.tick();assert.equal(linked.sent.length,0);
  // Reminded at 17:00, then marked with Yes, then the link removed at 17:10: not reminded a second time for 17:00.
  const late=await boot(t,{linked:false,seed:on});late.set(SLOT+1000);await late.tick();assert.equal(late.sent.length,1);
  await late.ok(late.slot(),'PUT',{action:'link',jab_id:late.made.dose,scheduled_at:iso(SLOT)});late.set(SLOT+600000);await late.go('#home');await late.go('#all-entries');await late.fire('focus');
  await late.ok(late.slot(),'PUT',{action:'unlink',jab_id:late.made.dose,scheduled_at:iso(SLOT)});await late.tick();assert.equal(late.sent.length,1);
});
test('reminders after the planned time: a link removed within 15 minutes brings the reminder late, after that only the second one if it is on',async t=>{
  const on=again=>async({ok})=>ok('reminders','PUT',{...REMINDER_DEFAULTS,enabled:1,channel:'email',again});
  for(const [name,again,minutes,sent] of [['within the 15 minutes',0,10,[1,1]],['after them',0,20,[0,0]],['after them, with the second reminder on',1,20,[0,1]]]){
    const h=await boot(t,{seed:on(again)});h.set(SLOT+1000);await h.tick();assert.equal(h.sent.length,0,name+': linked at its time');
    h.set(SLOT+minutes*60000);const w=await h.open();assert.deepEqual(await w.remove(),[unlink(h)],name);assert.equal(w.status(),`${PAST} ${NOW_ASKED}`,name);await h.close();
    await h.tick();const counts=[h.sent.length];h.set(SLOT+7200000+1000);await h.tick();counts.push(h.sent.length);assert.deepEqual(counts,sent,name);
  }
});
test('coaches: neither role gets the line or the button, or may remove a link; they see the plan as it is after the removal',async t=>{
  for(const role of [0,1]){
    let link;const h=await bootApp(t,{now:NOW,coach:true,hash:'#home',seed:async s=>{
      await s.call('setup','POST',{timezone:ZONE,time_format:'24',weight_unit:'kg',skip:true},{user:'coach'});
      const plan=(await s.call('plans','POST',{...WEEKLY,start_date:'2026-12-25'})).data.id,r=await s.call(`occurrences/${plan}:2026-12-25`,'POST',{jab:dose(TAKEN),scheduled_at:iso(SLOT)});assert.equal(r.status,201);s.made={plan,dose:r.data.logged_jab_id};
      const uid=email=>s.DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(email).user_id;link=crypto.randomUUID();
      s.DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(link,uid('owner@example.test'),uid('coach@example.test'),'Sample person','',role,'K4P8','WXYZ',NOW);
    }});
    const row=()=>h.DB.sqlite.prepare('SELECT plan_id,status,logged_jab_id FROM occurrence_overrides').get(),{plan_id,logged_jab_id}=row(),path=`occurrences/${plan_id}:2026-12-25`,body={action:'unlink',jab_id:logged_jab_id,scheduled_at:iso(SLOT)};
    const revision=()=>String(h.DB.sqlite.prepare("SELECT revision FROM coach_subject_versions WHERE user_id=(SELECT owner_id FROM coach_links)").get()?.revision??0);
    const coach=(method,to,json)=>h.call(to,method,json,{user:'coach',headers:{'X-Peakfade-Context':'coach:'+link,'X-Peakfade-Request':crypto.randomUUID(),'X-Peakfade-Link-Version':'1','X-Peakfade-Revision':revision()}});
    h.$('#app').insertAdjacentHTML('beforeend',`<button type="button" data-view-select="coach:${link}">Open</button>`);h.$('[data-view-select]').click();await settle(120);
    await h.go('#all-entries');assert.equal(h.$('[data-edit]'),null);assert.equal(h.$('[data-remove-link]'),null);assert.doesNotMatch(h.$('#app').textContent,/Counts as your planned dose|Remove link/,'role '+role);
    const {data}=await coach('GET','bootstrap');assert.equal(data.occurrence_overrides[0].status,'done');assert.doesNotMatch(coachView.detail(data,'jab',logged_jab_id,{staticOpen:true}),/planned-link|data-remove-link/,'role '+role);
    const refused=await coach('PUT',path,body);assert.deepEqual([refused.status,refused.data.code],[403,'COACH_ACTION_DENIED'],'role '+role);assert.equal(row().status,'done');
    assert.equal((await h.call(path,'PUT',body)).status,200,'the person removes it');
    const after=(await coach('GET','bootstrap')).data;assert.deepEqual(occurrences(after,SLOT-1,SLOT+1).map(o=>o.status),['planned']);assert.equal(after.jabs.length,1);
  }
});
test('a dose without a link: the window’s markup is the linked window’s without the line, and it sends what it sent',async t=>{
  const h=await boot(t,{linked:false}),{data}=await h.call('bootstrap'),jab=data.jabs.find(j=>j.id===h.made.dose),html=renderJabForm(data,{jab,now:NOW});
  assert.doesNotMatch(html,/planned-link|data-remove-link|Counts as/);
  const linked={...data,occurrence_overrides:[...data.occurrence_overrides,{plan_id:h.made.plan,original_date:'2026-12-25',scheduled_at:null,status:'done',logged_jab_id:jab.id}]},line=jabController.plannedLinkHTML(linked,jab,NOW);
  assert.match(line,/^<div id="planned-link">/);assert.equal(renderJabForm(linked,{jab,now:NOW}).replace(line,''),html);assert.equal(renderJabForm(linked,{jab,now:NOW}).split(line).length,2);
  // A new Log dose and a planned dose logged from the plan have no line either.
  assert.doesNotMatch(renderJabForm(linked,{now:NOW})+renderJabForm(linked,{occurrence:nextPlannedOccurrence(linked,'tirzepatide',NOW),now:NOW}),/planned-link/);
  const reads=h.reads(),from=h.requests.length,w=await h.open();assert.equal(w.host(),null);await h.close();assert.equal(h.requests.length,from,'opening and closing sends nothing');
  const again=await h.open();await again.set('notes','typed here');const saved=await again.submit();assert.deepEqual(saved.map(([method,path,,status])=>[method,path,status]),[['PUT','jabs/'+h.made.dose,200]]);assert.equal(h.reads(),reads+1);
});
test('a link of the old planned list has no planned dose in the app: Edit dose shows nothing for it',async t=>{
  const h=await boot(t,{linked:false}),{data}=await h.call('bootstrap'),jab=data.jabs.find(j=>j.id===h.made.dose),legacy={...data,legacy_jab_links:[{logged_jab_id:jab.id}]};
  assert.equal(renderJabForm(legacy,{jab,now:NOW}),renderJabForm(data,{jab,now:NOW}));
  // Such a dose that is linked in today's plans as well: shown and removable, and said to be never offered again.
  const both={...legacy,occurrence_overrides:[...data.occurrence_overrides,{plan_id:h.made.plan,original_date:'2026-12-25',scheduled_at:null,status:'done',logged_jab_id:jab.id}]},o=jabController.plannedLink(both,jab);
  assert.equal(jabController.canRemoveLink(both,o),true);assert.equal(jabController.linkAgain(both,o,jab,NOW),'never');assert.equal(jabController.linkAgain({...both,legacy_jab_links:[]},o,jab,NOW),'now');
});
test('a dose logged up to an hour ahead: nothing is said about Overview until that time has come',async t=>{
  const h=await boot(t),{data}=await h.call('bootstrap'),jab=data.jabs.find(j=>j.id===h.made.dose),o=jabController.plannedLink(data,jab);
  assert.equal(jabController.linkAgain(data,o,jab,TAKEN-1800000),null);assert.equal(jabController.removedLinkText(data,o,jab,TAKEN-1800000),AHEAD);assert.equal(jabController.removeLinkQuestion(data,o,jab,TAKEN-1800000),ASK);
});

test('dose-link-1 shell and wiring: the version, no new shell file, no server change and nothing kept on the device',()=>{
  assert.equal(SHELL_VERSION,'dose-link-1');assert.equal(SHELL_PATHS.length,92);
  const read=file=>readFileSync(new URL(file,import.meta.url),'utf8'),app=read('../public/app.js');
  assert.equal(app.split('bindPlannedLink(').length,2);assert.doesNotMatch(read('../public/lib/jab-controller.js'),/fetch\(|[lL]ocalStorage|sessionStorage|document\.cookie/);
});
test('dose-link-1 review pages: one h1, no script, form or vh units, and the states asked for',()=>{
  assert.deepEqual(DOSE_LINK_PAGES,['01-edit-dose-linked','02-edit-dose-linked-dark','03-link-removed','04-link-cannot-be-removed']);
  const pages=DOSE_LINK_PAGES.map((name,i)=>{
    const html=readFileSync(new URL(`../../previews/${name}.html`,import.meta.url),'utf8');assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.ok(html.includes(`<html lang="en" data-theme="${i===1?'dark':'light'}">`),name);assert.ok(html.includes('--preview-width:1440px'),'fills the window it is looked at in');
    assert.doesNotMatch(html,/<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    const body=html.split('<body>')[1],ids=[...body.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name+' duplicate id');
    assert.match(body,/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · Fri 25 Dec 2026, 14:37 · /);assert.match(body,/<h2 id="dialog-title">Edit dose<\/h2>/);return body;
  }),line=/<p class="fine">Counts as your planned dose for Fri 25 Dec · 17:00<\/p><button type="button" class="text-action" data-remove-link>Remove link<\/button>/;
  for(const i of [0,1,3])assert.match(pages[i],line,DOSE_LINK_PAGES[i]);
  assert.doesNotMatch(pages[2],/data-remove-link|Counts as/);assert.ok(plain(pages[2]).includes(`<p class="fine" role="status" tabindex="-1">${AHEAD} ${NOW_ASKED}</p>`));
  assert.ok(pages[3].replaceAll('&#39;',"'").includes(`<p class="form-error" role="alert">${REFUSED}</p>`));for(const i of [0,1,2])assert.doesNotMatch(pages[i],/be removed, because/);
});
