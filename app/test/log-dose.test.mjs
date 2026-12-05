import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';
import { i18nOf } from '../public/lib/i18n/labels.js';
import { writeFixture, dose as apiDose, intent } from './api-write-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';
import { allRights, keyOK, keyError } from './mcp-key-fixtures.mjs';
import { LOG_AHEAD_MS, FUTURE_LOG_ERROR, tooFarAhead, logLimit, jabFlow } from '../public/lib/jab-flow.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as logsUI from '../public/lib/logs-ui.js';
import { renderJabForm, renderJabSite, renderJabPain, renderJabs, renderHome } from '../public/lib/render.js';
import { renderDayView } from '../public/lib/day-view.js';
import { oralLogPayload } from '../public/lib/due-ui.js';
import { dueOccurrences } from '../public/lib/due.js';
import { medicationUnit, customDoseUnit } from '../public/lib/catalog.js';
import { updateDoseLabels } from '../public/lib/medication-ui.js';
import { parseDecimal } from '../public/lib/decimal.js';
import { LOG_DOSE_NOW as NOW, LOG_DOSE_PAGES, saturdayFixture, fridayFixture, plannedOccurrence } from '../scripts/log-dose-previews.mjs';

// log-dose-1 (Daniel 438a, 439 keep, 440a). Made-up data from scripts/log-dose-previews.mjs:
// weekly Mounjaro on Saturdays at 09:00 and on Fridays at 17:00 (Europe/Copenhagen, CET),
// seen on Sat 28 Nov 2026 at 11:30.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const HOUR=LOG_AHEAD_MS,ZONE='Europe/Copenhagen';
const fieldValue=(html,name)=>html.match(new RegExp(`name="${name}" type="[a-z]+" required value="([^"]*)"`))[1];

test('438a one shared rule: up to one hour after now may be logged, later is refused; the server log paths use it',()=>{
  assert.equal(HOUR,3600000);assert.equal(logLimit(NOW),NOW+HOUR);
  assert.equal(tooFarAhead(NOW+HOUR,NOW),false,'exactly an hour ahead may be logged');assert.equal(tooFarAhead(NOW+HOUR+1,NOW),true);
  assert.equal(tooFarAhead(NOW-7*86400000,NOW),false);
  assert.equal(FUTURE_LOG_ERROR,"That's in the future. Log a dose once you've taken it. To plan one, use Plan.");
  // add-jab and the occurrence log take the rule from jab-flow.js; no second copy of the limit.
  const addJab=read('../server/add-jab.js'),planner=read('../server/planner-api.js'),writes=read('../server/api-writes.js');
  assert.match(addJab,/jabFlow\(body\.jab\?\?\{\},body\.repeat_days,settings,time,\{plan:intent==='plan'\}\)/);
  // i18n-4-2: the refusal gives its code (future_log) with the same sentence.
  assert.match(planner,/if \(tooFarAhead\(Date\.parse\(body\.jab\?\.occurred_at\), now\(\)\)\) fail\(400, FUTURE_LOG_ERROR, 'future_log'\);/);
  for(const source of [addJab,planner,writes,read('../public/lib/jab-controller.js'),read('../public/app.js')])assert.doesNotMatch(source,/3600000|60\*60\*1000/);
  // Repeat every N days (439): the first dose follows the same rule.
  const jab={occurred_at:new Date(NOW+HOUR+60000).toISOString(),medication_id:'mounjaro',dose:5};
  assert.throws(()=>jabFlow(jab,7,{timezone:ZONE},NOW),{message:FUTURE_LOG_ERROR});
  assert.equal(jabFlow({...jab,occurred_at:new Date(NOW+HOUR).toISOString()},7,{timezone:ZONE},NOW).plan.start_date,'2026-12-05');
});

// The app's own routes for one person with a weekly Mounjaro plan on Saturdays at 09:00.
async function appCase(t) {
  const DB=database();t.after(()=>DB.close());let clock=NOW;
  const app=createApp({authenticate:async()=>({email:'log-dose@example.test',verified:true}),now:()=>clock});
  const call=async(path,method='GET',body)=>{
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{DB});
    return {status:response.status,data:await response.json()};
  };
  await call('settings','PUT',{timezone:ZONE,time_format:'24'});
  const plan=(await call('plans','POST',{medication_id:'mounjaro',rule:'interval',interval_days:7,local_time:'09:00',timezone:ZONE,start_date:'2026-11-21',dose:5})).data;
  const counts=()=>({jabs:DB.sqlite.prepare('SELECT count(*) n FROM jabs').get().n,plans:DB.sqlite.prepare('SELECT count(*) n FROM plans').get().n,overrides:DB.sqlite.prepare('SELECT count(*) n FROM occurrence_overrides').get().n});
  return {DB,call,plan,counts,setClock:value=>clock=value};
}
const jabAt=at=>({medication_id:'mounjaro',occurred_at:new Date(at).toISOString(),timezone:ZONE,dose:5,site_id:'site-1',notes:''});

test('438a server: plain Log dose and Repeat log up to an hour ahead; later is refused with the Log dose message and writes nothing',async t=>{
  const h=await appCase(t),before=h.counts();
  for(const body of [{jab:jabAt(NOW+HOUR+1)},{jab:jabAt(NOW+2*HOUR),repeat_days:7},{jab:jabAt(NOW+7*86400000)}]){
    const r=await h.call('add-jab','POST',body);assert.equal(r.status,400,JSON.stringify(body));assert.equal(r.data.error,FUTURE_LOG_ERROR);
  }
  assert.deepEqual(h.counts(),before,'nothing saved');
  const logged=await h.call('add-jab','POST',{jab:jabAt(NOW+HOUR)});assert.equal(logged.status,201);
  assert.deepEqual([logged.data.kind,typeof logged.data.logged_jab_id,logged.data.plan_id],['logged','string',null]);
  // 439: Repeat every N days logs the dose taken and starts a plan from it, replacing the current one.
  const repeat=await h.call('add-jab','POST',{jab:jabAt(NOW),repeat_days:7});assert.equal(repeat.status,201);assert.equal(repeat.data.kind,'logged');
  const plans=(await h.call('plans')).data,next=plans.find(p=>p.id===repeat.data.plan_id);
  assert.equal(next.start_date,'2026-12-05');assert.equal(next.local_time,'11:30');assert.equal(next.replaces_id,h.plan.id);
  assert.equal(h.counts().jabs,before.jabs+2);
});

test('438a server: logging a planned dose accepts up to an hour ahead, refuses later, and links an early or catch-up dose as done',async t=>{
  const h=await appCase(t),today=`${h.plan.id}:2026-11-28`,later=`${h.plan.id}:2026-12-05`,before=h.counts();
  const refused=await h.call(`occurrences/${later}`,'POST',{jab:jabAt(NOW+HOUR+1)});
  assert.equal(refused.status,400);assert.equal(refused.data.error,FUTURE_LOG_ERROR);assert.deepEqual(h.counts(),before);
  // With the planned time it showed ("This is my planned dose"), the same rule applies.
  const shown=await h.call(`occurrences/${today}`,'POST',{jab:jabAt(NOW+HOUR+1),scheduled_at:'2026-11-28T08:00:00.000Z'});
  assert.equal(shown.data.error,FUTURE_LOG_ERROR);assert.deepEqual(h.counts(),before);
  // An hour ahead is a logged dose; a dose for next Saturday logged now is linked, so it is never shown as missed.
  assert.equal((await h.call(`occurrences/${today}`,'POST',{jab:jabAt(NOW+HOUR)})).status,201);
  const early=await h.call(`occurrences/${later}`,'POST',{jab:jabAt(NOW)});assert.equal(early.status,201);
  const o=(await h.call(`occurrences/${later}`)).data;assert.equal(o.status,'done');assert.equal(o.logged_jab_id,early.data.logged_jab_id);
  const boot=(await h.call('bootstrap')).data;
  assert.deepEqual(dueOccurrences(boot,Date.parse('2026-12-05T12:00:00+01:00')),[],'not waiting on Sat 5 Dec');
  // Catching up yesterday's planned time is unchanged.
  h.setClock(NOW);const friday=(await h.call('plans','POST',{medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'17:00',timezone:ZONE,start_date:'2026-11-20',dose:1})).data;
  assert.equal((await h.call(`occurrences/${friday.id}:2026-11-27`,'POST',{jab:{...jabAt(Date.parse('2026-11-27T17:00:00+01:00')),medication_id:'ozempic',dose:1}})).status,201);
});

test('438a API and MCP keep their explicit actions: plan still plans a time after now, log still refuses any future time; only the occurrence log gains the hour',async t=>{
  const f=writeFixture(t),k=(await f.key('owner',{can_write:true})).key,now=f.now(),save=async(path,body)=>f.save(k,path,body,{token:await f.version(k)});
  const soon=new Date(now+30*60000).toISOString(),hourAhead=new Date(now+HOUR).toISOString(),beyond=new Date(now+HOUR+1).toISOString();
  for(const [body,code] of [[{action:'log',jab:{...apiDose,occurred_at:soon}},'dose_action_mismatch'],[{action:'log_and_plan',jab:{...apiDose,occurred_at:soon},repeat_days:7},'dose_action_mismatch'],[{action:'plan',jab:apiDose},'dose_action_mismatch']]){
    const r=await save('dose-actions',body);assert.equal(r.status,422,JSON.stringify(body));assert.equal(r.body.error.code,code);
  }
  const jabs=()=>f.db.sqlite.prepare('SELECT count(*) n FROM jabs').get().n,plans=()=>f.db.sqlite.prepare('SELECT count(*) n FROM plans').get().n,start=[jabs(),plans()];
  const planned=await save('dose-actions',{action:'plan',jab:{...apiDose,occurred_at:soon}});assert.equal(planned.status,200,JSON.stringify(planned.body));
  assert.deepEqual([jabs(),plans()],[start[0],start[1]+1],'30 minutes ahead is still planned by the plan action');
  assert.ok(planned.body.entities.some(e=>e.kind==='plans'));assert.ok(!planned.body.entities.some(e=>e.kind==='doses'));
  const logged=await save('dose-actions',{action:'log',jab:apiDose});assert.equal(logged.status,200);assert.equal(jabs(),start[0]+1);
  // The occurrence log action shares the app's log path: up to an hour ahead, then 422 invalid_value as before.
  const later=await save('occurrences/plan:2026-11-30/actions',{action:'log',jab:{...apiDose,occurred_at:beyond}});
  assert.equal(later.status,422);assert.equal(later.body.error.code,'invalid_value');assert.equal(jabs(),start[0]+1);
  const hour=await save('occurrences/plan:2026-11-30/actions',{action:'log',jab:{...apiDose,occurred_at:hourAhead}});assert.equal(hour.status,200,JSON.stringify(hour.body));
  assert.equal(f.db.sqlite.prepare("SELECT status FROM occurrence_overrides WHERE plan_id='plan' AND original_date='2026-11-30'").get().status,'done');
});
test('438a MCP save_record dose_action plan still plans within the hour; log still refuses it',async t=>{
  const f=await mcpFixture(t),k=await f.key('owner',{...allRights,name:'Agent'}),soon=new Date(f.now()+30*60000).toISOString();
  const before=f.db.sqlite.prepare('SELECT count(*) n FROM plans').get().n;
  keyOK(await f.tool(k.key,'save_record',{type:'dose_action',record:{action:'plan',jab:{...apiDose,occurred_at:soon}},idempotency_key:intent(f.now()),expected_version:await f.version(k.key)}));
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM plans').get().n,before+1);
  keyError(await f.tool(k.key,'save_record',{type:'dose_action',record:{action:'log',jab:{...apiDose,occurred_at:soon}},idempotency_key:intent(f.now()),expected_version:await f.version(k.key)}),'dose_action_mismatch');
  assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM plans').get().n,before+1);
});

test('438a item 2: the form from a planned dose fills now for today and later days, the planned time when catching up',()=>{
  const saturday=saturdayFixture(),friday=fridayFixture();
  const cases=[[saturday,'2026-11-28','2026-11-28','11:30','Planned for 09:00 · Use planned time'],
    [friday,'2026-11-27','2026-11-27','17:00',''],[friday,'2026-12-04','2026-11-28','11:30','Planned for Fri 4 Dec at 17:00']];
  for(const [data,day,date,time,line] of cases){
    const o=plannedOccurrence(data,day),html=renderJabForm(data,{occurrence:o,now:NOW});
    assert.equal(fieldValue(html,'date'),date,day);assert.equal(fieldValue(html,'time'),time,day);
    const shown=html.match(/<p class="fine" id="planned-time"( hidden)?>([\s\S]*?)<\/p>/);assert.equal(shown[2].replace(/<[^>]+>/g,''),line,day);assert.equal(!!shown[1],!line,day);
    assert.match(html,/<h2 id="dialog-title">Log dose<\/h2>/);assert.match(html,/type="submit">Log dose<\/button>/);
  }
  // Today, also after the planned time has not yet come: 11:30 for a dose planned at 14:00, with no button (2.5 hours ahead).
  const afternoon={...plannedOccurrence(saturday,'2026-11-28'),at:Date.parse('2026-11-28T14:00:00+01:00'),scheduled_at:'2026-11-28T13:00:00.000Z',moved:true};
  assert.equal(jabController.plannedFill(afternoon,ZONE,NOW),NOW);
  assert.equal(jabController.plannedTimeLine(saturday,afternoon,{date:'2026-11-28',time:'11:30',timezone:ZONE},NOW),'Planned for 14:00');
  assert.equal(jabController.plannedTimeLine(saturday,afternoon,{date:'2026-11-28',time:'11:30',timezone:ZONE},afternoon.at-HOUR),'Planned for 14:00 · <button type="button" class="text-action" data-use-planned>Use planned time</button>','an hour before');
  // Edited fields: the line follows them, uses the app's 12-hour setting and goes once the planned time is entered.
  const o=plannedOccurrence(saturday,'2026-11-28'),line=(fields,data=saturday)=>jabController.plannedTimeLine(data,o,{timezone:ZONE,...fields},NOW);
  assert.equal(line({date:'2026-11-27',time:'20:00'}),'Planned for Sat 28 Nov at 09:00 · <button type="button" class="text-action" data-use-planned>Use planned time</button>');
  assert.equal(line({date:'2026-11-28',time:'09:00'}),'');assert.equal(line({date:'2026-11-28',time:''}),'Planned for 09:00 · <button type="button" class="text-action" data-use-planned>Use planned time</button>','incomplete differs');
  assert.match(line({date:'2026-11-28',time:'11:30'},{...saturday,settings:{...saturday.settings,time_format:'12'}}),/^Planned for 9:00 am · /);
  // A new dose has no line; editing a logged dose keeps Edit dose and Save changes.
  assert.doesNotMatch(renderJabForm(saturday,{now:NOW}),/id="planned-time"/);
  const edit=renderJabForm(saturday,{jab:saturday.jabs[0],now:NOW});assert.match(edit,/<h2 id="dialog-title">Edit dose<\/h2>/);assert.match(edit,/type="submit">Save changes<\/button>/);assert.doesNotMatch(edit,/id="planned-time"/);
});

// openJab as app.js runs it, with a bounded form double that runs every listener as the DOM does.
function openForm(t,data,o,{due=false}={}) {
  const requests=[],timers=[],html=renderJabForm(data,{occurrence:o,now:NOW});
  const values={date:fieldValue(html,'date'),time:fieldValue(html,'time'),timezone:ZONE,fold:'reject',medication_id:o.medication_id,dose:String(o.dose),site_id:'site-1',notes:''};
  const node=(extra={})=>({hidden:false,disabled:false,textContent:'',innerHTML:'',dataset:{},attributes:{},added:[],listeners:{},
    setAttribute(k,v){this.attributes[k]=String(v);},getAttribute(k){return this.attributes[k]??null;},removeAttribute(k){delete this.attributes[k];},
    insertAdjacentHTML(position,markup){this.added.push([position,markup]);},addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);},focus(){this.focused=(this.focused??0)+1;},...extra});
  let timeError=null;
  const planned=node(),clock=node({insertAdjacentHTML(position,markup){this.added.push([position,markup]);timeError={markup,remove(){timeError=null;}};}});
  const time=node({attributes:{'aria-describedby':'jab-time-example'}}),button=node(),error=node(),now=node();
  const field=name=>({get value(){return values[name];},set value(v){values[name]=v;}});
  const handlers={},form={values,dataset:{},addEventListener(type,fn){(handlers[type]??=[]).push(fn);},
    fire(type,event={}){let result;for(const fn of handlers[type]??[])result=fn({target:form,...event});return result;},dispatchEvent(event){this.fire(event.type);return true;},
    querySelector:s=>({'#planned-time':planned,'[data-clock-question]':clock,'#jab-time-error':timeError,'.time-input input':time,'[type="submit"]':button,'#jab-error':error,'[data-time-now]':now,'[name="date"]':field('date'),'[name="time"]':field('time'),'[name="timezone"]':field('timezone')}[s]??null),querySelectorAll:()=>[]};
  const dialog=node({open:false,showModal(){this.open=true;},close(){this.open=false;for(const fn of this.listeners.close??[])fn();},querySelector:s=>s==='form'?form:node()});
  class FormDataDouble{constructor(f){this.values=Object.entries(f.values);}getAll(){return [];}[Symbol.iterator](){return this.values[Symbol.iterator]();}}
  const old=globalThis.FormData;globalThis.FormData=FormDataDouble;t.after(()=>{globalThis.FormData=old;});
  const api=async(path,method='GET',body)=>{requests.push([path,method,body]);return {logged_jab_id:'new'};};
  const location={hash:'#plan'},context=createContext({viewer:{followed:false,interactive:true},dataGeneration:0,deletionComplete:false,data,dialogRoot:{innerHTML:'',contains:()=>true},document:{querySelector:()=>dialog},
    Date:class extends Date{static now(){return NOW;}},renderJabForm,renderJabSite,renderJabPain,updateDoseLabels,medicationUnit,customDoseUnit,logsUI,parseDecimal,FormData:FormDataDouble,
    jabController:{...jabController,bindSiteManagement(){},bindSupplyManagement(){}},entryTime:{...entryTime,bindTimeFields(){}},api,dueApi:api,load:async()=>{},message(){},draw(){location.drawn=true;},session:{status:'ready'},
    setInterval(fn){timers.push(fn);return timers.length;},clearInterval(){},location,confirm:()=>true,o,i18nOf});
  const source=read('../public/app.js'),start=source.indexOf('function openJab('),end=source.indexOf('\nfunction ',start+1);
  runInContext(source.slice(start,end),context);runInContext(`openJab(null,o,null,false,${due})`,context);
  return {values,planned,clock,time,button,error,now,dialog,form,requests,timers,location,get timeError(){return timeError;},
    input(fields={}){Object.assign(values,fields);form.fire('input');},submit:()=>form.fire('submit',{preventDefault(){},currentTarget:form}),
    click:selector=>form.fire('click',{target:{closest:s=>s===selector?{}:null},preventDefault(){}})};
}
test('438a item 2 controller: Log as done follows the entered time, Use planned time fills it, and saving logs now and links the slot',async t=>{
  const data=saturdayFixture(),o=plannedOccurrence(data,'2026-11-28'),h=openForm(t,data,o);
  assert.deepEqual([h.values.date,h.values.time],['2026-11-28','11:30']);assert.equal(h.planned.hidden,false);
  assert.equal(h.planned.innerHTML,'Planned for 09:00 · <button type="button" class="text-action" data-use-planned>Use planned time</button>');
  h.input({time:'09:00'});assert.equal(h.planned.hidden,true);assert.equal(h.planned.innerHTML,'');
  h.input({time:'10:15'});assert.equal(h.planned.hidden,false);
  // The timed refresh leaves an unchanged line alone, so a pressed button is never replaced.
  const kept=h.planned.innerHTML;h.planned.innerHTML='kept';for(const fn of h.timers)fn();assert.equal(h.planned.innerHTML,'kept');h.planned.innerHTML=kept;
  h.click('[data-use-planned]');assert.deepEqual([h.values.date,h.values.time],['2026-11-28','09:00']);assert.equal(h.planned.hidden,true);assert.equal(h.now.focused,1);
  h.input({time:'11:30'});await h.submit();
  assert.deepEqual(h.requests.map(([path,method,body])=>[path,method,body.jab.occurred_at]),[[`occurrences/${o.id}`,'POST','2026-11-28T10:30:00.000Z']]);assert.equal(h.dialog.open,false);
});
test('438a item 2 controller: catching up saves the planned time; a later day refuses a time over an hour ahead on the time field',async t=>{
  const friday=fridayFixture(),earlier=openForm(t,friday,plannedOccurrence(friday,'2026-11-27'),{due:true});
  assert.equal(earlier.planned.hidden,true);await earlier.submit();
  assert.deepEqual(earlier.requests.map(([path,method,body])=>[path,method,body.jab.occurred_at]),[['occurrences/sample-weekly:2026-11-27','POST','2026-11-27T16:00:00.000Z']]);
  const o=plannedOccurrence(friday,'2026-12-04'),h=openForm(t,friday,o);
  assert.equal(h.planned.innerHTML,'Planned for Fri 4 Dec at 17:00');
  h.input({date:'2026-12-04',time:'17:00'});assert.equal(h.planned.hidden,true);await h.submit();
  assert.deepEqual(h.requests,[]);assert.equal(h.dialog.open,true);assert.equal(h.button.disabled,false);assert.equal(h.error.textContent,'');
  assert.deepEqual(h.clock.added,[['afterend',jabController.futureErrorHTML()]]);
  assert.deepEqual([h.time.attributes['aria-invalid'],h.time.attributes['aria-describedby']],['true','jab-time-example jab-time-error']);
  // "Plan" opens the Plan page and closes the dialog.
  for(const fn of h.dialog.listeners.click)fn({target:{closest:s=>s==='[data-plan-link]'?{}:null},preventDefault(){}});
  assert.equal(h.dialog.open,false);assert.equal(h.location.drawn,true);
  // A changed time clears the error; now (within the hour) saves and links Fri 4 Dec.
  const next=openForm(t,friday,o);next.input({date:'2026-12-04',time:'17:00'});await next.submit();assert.ok(next.timeError);
  next.input({date:'2026-11-28',time:'12:25'});assert.equal(next.timeError,null);assert.equal(next.time.attributes['aria-invalid'],undefined);assert.equal(next.time.attributes['aria-describedby'],'jab-time-example');
  await next.submit();assert.deepEqual(next.requests.map(([path,,body])=>[path,body.jab.occurred_at]),[['occurrences/sample-weekly:2026-12-04','2026-11-28T11:25:00.000Z']]);
});

test('438a: no Plan dose state remains in the app; Plan, Start a plan and the day view keep planning; the one-tap Taken is unchanged',()=>{
  for(const path of ['../public/app.js','../public/lib/render.js','../public/lib/jab-controller.js','../public/lib/jab-flow.js'])assert.doesNotMatch(read(path),/Plan dose|saved as a planned dose|planned-jab-note|Planned dose saved/,path);
  const data=saturdayFixture(),future=renderDayView(data,'2026-12-02',{now:NOW,staticOpen:true}),today=renderDayView(data,'2026-11-28',{now:NOW,staticOpen:true});
  assert.match(future,/data-day-plan="2026-12-02" data-day-rule="single">Plan a dose on this day</);assert.doesNotMatch(future,/data-day-log=/);
  assert.match(today,/data-day-log="2026-11-28">Log another dose<|data-day-log="2026-11-28">Log dose</);assert.match(today,/>Log as done</);
  // Out of scope (438a): Taken for a tablet logs the planned time without a form.
  const o=plannedOccurrence(data,'2026-11-28');assert.equal(oralLogPayload(data,o,NOW).jab.occurred_at,o.scheduled_at);
});

test('440a one name: Log dose on Overview, on Doses and for a new dose; Edit dose and Save changes for editing',()=>{
  const data=saturdayFixture(),header=renderHome(data,{now:NOW}).split('</header>')[0],doses=renderJabs(data,{now:NOW});
  assert.match(header,/<button class="primary" data-action="log">Log dose<\/button>/);assert.match(doses,/<button class="primary" data-action="log">Log dose<\/button>/);
  for(const html of [header,doses,renderJabForm(data,{now:NOW})])assert.doesNotMatch(html,/Add dose|Add a dose/);
  assert.match(renderJabForm(data,{now:NOW}),/<h2 id="dialog-title">Log dose<\/h2>[\s\S]*type="submit">Log dose<\/button>/);
  for(const path of ['../README.md','../DEPLOY.md'])assert.match(read(path),/## Log dose only logs (?:candidate )?\(438a, 439, 440a\)/,path);
});

test('log-dose-1 review pages: names, widths, themes, one h1, no form or vh units, and 2026 dates on the weekdays named',()=>{
  const frames={'01-log-dose-future-error-phone':[390,'light'],'02-log-planned-today-phone':[390,'dark'],'03-log-planned-earlier-phone':[360,'light'],'04-log-planned-later-phone':[390,'light'],'05-overview-log-dose-laptop':[1440,'light']};
  assert.deepEqual(LOG_DOSE_PAGES,Object.keys(frames));
  const pages={};
  for(const [name,[width,theme]] of Object.entries(frames)){
    const html=read(`../../previews/${name}.html`);pages[name]=html.split('<body>')[1];
    assert.ok(html.includes(`--preview-width:${width}px`),name);assert.ok(html.includes(`<html lang="en" data-theme="${theme}">`),name);
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.doesNotMatch(html,/<form\b|<script\b|\d(?:[dsl]?vh|vmin|vmax)\b/,name);
    assert.match(pages[name],/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · \d+ px · Sat 28 Nov 2026, 11:30 · /,name);
    for(const [,weekday,day,month] of html.matchAll(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d{1,2}) (Nov|Dec)\b/g)){
      const date=new Date(`${month==='Nov'?'2026-11':'2026-12'}-${day.padStart(2,'0')}T12:00:00Z`);
      assert.equal(new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'}).format(date),weekday,`${name}: ${weekday} ${day} ${month}`);
    }
  }
  const [error,today,earlier,later,overview]=Object.values(pages);
  assert.ok(error.includes('name="time" type="time" required value="13:30" aria-describedby="jab-time-example jab-time-error" aria-invalid="true"'));
  assert.ok(error.includes('<div data-clock-question aria-live="polite"></div><p class="form-error" id="jab-time-error" role="alert">That&#39;s in the future. Log a dose once you&#39;ve taken it. To plan one, use <span data-plan-link data-preview-link>Plan</span>.</p>'));
  assert.doesNotMatch(error,/planned_dose|id="planned-time"|saved as a planned dose|Plan dose/);
  for(const page of [error,today,earlier,later])assert.match(page,/<h2 id="dialog-title">Log dose<\/h2>[\s\S]*type="submit">Log dose<\/button>/);
  assert.ok(today.includes('name="date" type="date" required value="2026-11-28"')&&today.includes('name="time" type="time" required value="11:30"'));
  assert.ok(today.includes('<p class="fine" id="planned-time">Planned for 09:00 · <button type="button" class="text-action" data-use-planned>Use planned time</button></p>'));
  assert.ok(earlier.includes('name="date" type="date" required value="2026-11-27"')&&earlier.includes('name="time" type="time" required value="17:00"'));
  assert.ok(earlier.includes('<p class="fine" id="planned-time" hidden></p>'));
  assert.ok(later.includes('name="date" type="date" required value="2026-11-28"')&&later.includes('name="time" type="time" required value="11:30"'));
  assert.ok(later.includes('<p class="fine" id="planned-time">Planned for Fri 4 Dec at 17:00</p>'));
  assert.match(overview,/<header class="page-heading overview-heading"><h1>Overview<\/h1><div class="overview-actions"><button class="primary" data-action="log">Log dose<\/button><div class="overview-log"><button type="button" id="overview-log-toggle" aria-haspopup="menu" aria-expanded="true"[^>]*>Log ▾<\/button><div id="overview-log-menu" role="menu" aria-labelledby="overview-log-toggle">/);
  assert.ok(readdirSync(new URL('../../previews/',import.meta.url)).includes('05-overview-log-dose-laptop.html'));
});
