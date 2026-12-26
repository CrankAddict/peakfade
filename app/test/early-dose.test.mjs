import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import * as due from '../public/lib/due.js';
import * as dueUI from '../public/lib/due-ui.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as sessionUI from '../public/lib/session.js';
import { i18nOf } from '../public/lib/i18n/labels.js';
import { renderHome, renderJabForm, renderJabSite, renderJabPain, engineJabs } from '../public/lib/render.js';
import { renderNext, renderPlan, graphData } from '../public/lib/planner-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { historyPanel } from '../public/lib/coach-history.js';
import { occurrence, projectedJabs, wallInstant } from '../public/lib/planner.js';
import { medicationUnit, customDoseUnit } from '../public/lib/catalog.js';
import { updateDoseLabels } from '../public/lib/medication-ui.js';
import { parseDecimal } from '../public/lib/decimal.js';
import { DAY } from '../public/lib/engine.js';
import { recap } from '../public/lib/recap.js';
import { reportModel } from '../public/lib/report.js';
import { REMINDER_DEFAULTS } from '../public/lib/reminders.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { createApp } from '../server/worker.js';
import { runReminders } from '../server/reminders.js';
import { cleanupFeed } from '../server/api-feed.js';
import { AUDIT_PURGE_ROWS } from '../server/audit-retention.js';
import { ACCOUNT_DELETE_TABLES, ENTRY_DELETE_TABLES } from '../server/delete-data.js';
import { RETENTION_CRON } from '../server/inactive-accounts.js';
import { resetReviewer } from '../server/reviewer-reset.js';
import { database } from './d1.mjs';
import { writeFixture } from './api-write-fixtures.mjs';
import { mcpFixture, intent } from './mcp-fixtures.mjs';
import { EARLY_DOSE_PAGES, EARLY_EDIT, EARLY_JAB, EARLY_LOG_NOW, EARLY_NOW, EARLY_SLOT, earlyDoseFields, earlyDoseFixture, earlyWithDueFixture, noAnswerHistory } from '../scripts/early-dose-previews.mjs';

// early-dose-1. scripts/early-dose-previews.mjs holds the real case with made-up ids: weekly tirzepatide on Fridays at
// 17:00 Copenhagen time, a dose on Fri 25 Dec 2026 at 14:34 for the 17:00 slot, and a plan edit at 14:36.
const {renderDueCard,createDueController,watchDue}=dueUI,ZONE='Europe/Copenhagen';
const at=(date,time,zone=ZONE)=>wallInstant(date,time,zone),iso=value=>new Date(value).toISOString();
// What Overview asks, as [slot, dose]: the questions before a planned time, and the due rows that offer a dose.
const section=(html,id)=>html.match(new RegExp(`<section class="panel due-card" aria-labelledby="${id}">[\\s\\S]*?</section>`))?.[0]??'';
const offers=html=>[...html.matchAll(/data-due-id="([^"]+)" data-due-action="link" data-due-jab="([^"]+)"/g)].map(m=>[m[1],m[2]]);
const asked=(data,now,state={})=>offers(section(renderDueCard(data,{now,...state}),'early-title'));
const offered=(data,now,state={})=>offers(section(renderDueCard(data,{now,...state}),'due-title'));
// Log dose: [slot, ticked] for the checkbox, or the slots of the choice while an earlier dose is unanswered.
const ticked=(data,fields,now)=>{const dose=jabController.plannedDose(data,fields,now);return dose&&(dose.choices?.map(o=>o.id)??[dose.o.id,dose.checked]);};
const logged=(id,when,medicine='tirzepatide')=>({...earlyDoseFixture().jabs[0],id,occurred_at:typeof when==='number'?iso(when):when,brand_id:medicine});
function planned(list,{jabs=[],overrides=[]}={}) {
  const data=earlyDoseFixture(),base=data.plans[0];
  data.plans=list.map((p,i)=>({...base,id:'plan-'+i,valid_until_at:null,...p}));data.jabs=jabs;data.occurrence_overrides=overrides;return data;
}
const daily=(time='08:00',extra={})=>({interval_days:1,start_date:'2026-12-01',local_time:time,...extra});
const done=(plan,date,jab)=>({plan_id:plan,original_date:date,scheduled_at:null,status:'done',logged_jab_id:jab});

test('the real case: a dose 2 h 26 min early is offered for today’s 17:00 dose, with the plan edited before or after it',()=>{
  for(const [name,data,slot] of [['plan not edited',earlyDoseFixture({edited:false}),'sample-early-plan:2026-12-25'],['edited after the dose',earlyDoseFixture(),EARLY_SLOT],
    ['edited before the dose',(()=>{const d=earlyDoseFixture();d.plans[0].valid_until_at=d.plans[1].valid_from_at='2026-12-25T13:30:00.000Z';return d;})(),EARLY_SLOT]]){
    assert.deepEqual(asked(data,EARLY_NOW),[[slot,EARLY_JAB]],name);
    const html=renderDueCard(data,{now:EARLY_NOW});
    assert.match(html,/<h2 id="early-title">Did you take it early\?<\/h2>/);
    assert.match(html,/<p class="entry-date">Fri 25 Dec · 17:00 · CET<\/p><p class="due-match">You logged one Fri 25 Dec · 14:34\. Was that it\?<\/p>/);
    assert.match(html,/class="primary"[^>]*data-due-action="link"[^>]*>Yes, that was it<\/button><button type="button"[^>]*data-due-action="keep"[^>]*>No, keep the planned dose<\/button>/);
    assert.doesNotMatch(html,/due-title|Taken|Not taken|Other time/,'nothing is due yet, so nothing else is asked');
    // Log dose at 14:34, before the dose exists: the same slot, ticked.
    data.jabs=data.jabs.filter(j=>j.id!==EARLY_JAB);assert.deepEqual(ticked(data,earlyDoseFields(),EARLY_LOG_NOW),[slot,true],name);
    assert.match(jabController.plannedDoseHTML(data,jabController.plannedDose(data,earlyDoseFields(),EARLY_LOG_NOW),EARLY_LOG_NOW),/checked><span>This is my planned dose for Fri 25 Dec · 17:00</);
  }
});
test('a day or two early, across midnight and up to the limit: the spacing decides, never "the same day" or "24 hours"',()=>{
  const slot=at('2026-12-25','17:00');
  for(const [offset,match] of [[-1,true],[-12*3600000,true],[-DAY,true],[-3*DAY,true],[-3.5*DAY+1,true],[-3.5*DAY,false],[-3.5*DAY-1,false]]){
    const now=slot+offset+Math.min(60000,-offset-1),data=earlyDoseFixture({logged:false,edited:false});
    data.jabs.unshift(logged('early',slot+offset));assert.deepEqual(asked(data,now),match?[['sample-early-plan:2026-12-25','early']]:[],String(offset));
  }
});
test('daily 08:00 with today’s dose taken: an extra dose at 09:00 asks nothing about tomorrow and gets no checkbox',()=>{
  const now=at('2026-12-25','09:05'),jabs=[logged('extra',at('2026-12-25','09:00')),logged('today',at('2026-12-25','08:01'))];
  const data=planned([daily()],{jabs,overrides:[done('plan-0','2026-12-25','today'),...[...Array(8)].map((_,i)=>done('plan-0',`2026-12-${17+i}`,'old-'+i))]});
  assert.equal(renderDueCard(data,{now}),'');
  assert.equal(ticked({...data,jabs:jabs.slice(1)},earlyDoseFields('2026-12-25','09:00'),now),null);
  // The rule, not the clock: exactly 12 hours before tomorrow's dose is neither day's, one minute later is tomorrow's.
  for(const [time,slot] of [['20:00',null],['20:01','plan-0:2026-12-26']]){
    data.jabs=[logged('evening',at('2026-12-25',time)),jabs[1]];
    assert.deepEqual(asked(data,at('2026-12-25','21:00')),slot?[[slot,'evening']]:[],time);
    assert.deepEqual(ticked({...data,jabs:[jabs[1]]},earlyDoseFields('2026-12-25',time),at('2026-12-25','21:00')),slot&&[slot,true],time);
  }
});
test('an earlier dose still unanswered: the logged dose is offered for the slot it matches, never for both',()=>{
  // Fri 18 Dec was never answered and is still due when the next dose is taken early.
  const base=()=>{const d=earlyDoseFixture({logged:false,edited:false});d.occurrence_overrides=d.occurrence_overrides.filter(o=>o.original_date!=='2026-12-18');d.jabs=d.jabs.filter(j=>j.id!=='sample-dec-18');return d;};
  const [last,next]=['sample-early-plan:2026-12-18','sample-early-plan:2026-12-25'],now=at('2026-12-25','14:37');
  assert.deepEqual(due.dueOccurrences(base(),now).map(o=>o.id),[last]);
  const midpoint=at('2026-12-22','05:00');
  for(const [when,early,late] of [[at('2026-12-25','14:34'),true,false],[midpoint+1,true,false],[midpoint,false,false],[midpoint-1,false,true],[at('2026-12-19','10:00'),false,true]]){
    const data=base();data.jabs.unshift(logged('one',when));const name=iso(when);
    assert.deepEqual(asked(data,now),early?[[next,'one']]:[],name);assert.deepEqual(offered(data,now),late?[[last,'one']]:[],name);
    assert.match(section(renderDueCard(data,{now}),'due-title'),late?/Yes, that was it/:/data-due-action="taken">Taken</,name);
  }
  // Log dose: a time that matches the next dose asks which of the two it was; every other time has the checkbox it had.
  assert.deepEqual(ticked(base(),earlyDoseFields(),now),[last,next]);
  assert.deepEqual(ticked(base(),earlyDoseFields('2026-12-19','10:00'),now),[last,true]);
  assert.deepEqual(ticked(base(),earlyDoseFields('2026-12-22','05:00'),now),[last,false],'the midpoint matches neither; the due slot stays offered, unticked, as before');
});
test('two plans for one medicine (08:00 and 20:00): one dose is never offered for two slots, whichever is due',()=>{
  const plans=[daily('08:00',{start_date:'2026-12-25'}),daily('20:00',{start_date:'2026-12-25'})];
  for(const [time,slot] of [['05:00','plan-0:2026-12-25'],['07:30','plan-0:2026-12-25'],['13:59','plan-0:2026-12-25'],['14:00',null],['14:01','plan-1:2026-12-25'],['19:00','plan-1:2026-12-25'],['21:00','plan-1:2026-12-25']])for(const later of [0,1,60,300]){
    const when=at('2026-12-25',time),now=when+later*60000,data=planned(plans,{jabs:[logged('one',when)]}),name=time+' +'+later;
    const all=[...asked(data,now),...offered(data,now)];assert.deepEqual(all,slot?[[slot,'one']]:[],name);
    // A dose entered in Log dose now is for the same slot; once 08:00 is due and unanswered, the person chooses.
    if(!later&&slot)assert.deepEqual(ticked({...data,jabs:[]},earlyDoseFields('2026-12-25',time),now),time==='21:00'?null:time>'14:00'?['plan-0:2026-12-25',slot]:[slot,true],name);
  }
  // Both plans at 08:00: the dose goes to one of them, and once that one is taken a second dose goes to the other.
  const both=planned([daily('08:00',{start_date:'2026-12-25'}),daily('08:00',{start_date:'2026-12-25'})],{jabs:[logged('one',at('2026-12-25','07:00'))]}),now=at('2026-12-25','07:05');
  assert.deepEqual(asked(both,now),[['plan-0:2026-12-25','one']]);assert.deepEqual(offered(both,at('2026-12-25','08:05')),[['plan-0:2026-12-25','one']]);
  both.occurrence_overrides=[done('plan-0','2026-12-25','one')];assert.deepEqual(asked(both,now),[]);
  both.jabs.push(logged('two',at('2026-12-25','07:02')));assert.deepEqual(asked(both,now),[['plan-1:2026-12-25','two']]);
  // Plans of different medicines do not share doses.
  const other=planned([daily('08:00',{start_date:'2026-12-25'}),daily('08:30',{start_date:'2026-12-25',medication_id:'ozempic',brand_id:'ozempic',substance_id:'semaglutide'})],{jabs:[logged('one',at('2026-12-25','07:59'))]});
  assert.deepEqual(asked(other,at('2026-12-25','07:59')),[['plan-0:2026-12-25','one']]);
});
test('skipped, taken, moved, linked and clock-gap doses, other medicines and later doses give no question',()=>{
  const slot={plan_id:'sample-early-plan-2',original_date:'2026-12-25',scheduled_at:null,logged_jab_id:null},question=[[EARLY_SLOT,EARLY_JAB]];
  const has=change=>{const data=earlyDoseFixture();change(data);return asked(data,EARLY_NOW);};
  assert.deepEqual(has(()=>{}),question);
  assert.deepEqual(has(d=>d.occurrence_overrides.push({...slot,status:'skipped'})),[],'skipped');
  assert.deepEqual(has(d=>d.occurrence_overrides.push({...slot,status:'done',logged_jab_id:'other'})),[],'taken');
  assert.deepEqual(has(d=>d.occurrence_overrides.push(done('elsewhere','2026-12-25',EARLY_JAB))),[],'the dose is linked elsewhere');
  assert.deepEqual(has(d=>{d.legacy_jab_links=[{logged_jab_id:EARLY_JAB}];}),[],'linked in the older way');
  assert.deepEqual(has(d=>{d.jabs[0].brand_id='zepbound';}),[],'another medicine');
  assert.deepEqual(has(d=>{d.jabs[0].occurred_at='2026-12-25T14:10:00.000Z';}),[],'a dose later than now');
  assert.deepEqual(has(d=>{d.plans[1].end_date='2026-12-24';}),[],'the plan ended');
  // Moved: its own time counts. 28 Dec 18:00 is 3 d 3 h 26 min away and Fri 18 Dec much further; 29 Dec 18:00 is out of reach.
  assert.deepEqual(has(d=>d.occurrence_overrides.push({...slot,status:'planned',scheduled_at:'2026-12-28T17:00:00.000Z'})),question,'moved within reach');
  assert.deepEqual(has(d=>d.occurrence_overrides.push({...slot,status:'planned',scheduled_at:'2026-12-29T17:00:00.000Z'})),[],'moved out of reach');
  // A dose of a replaced revision is a neighbour of the new revision's first dose (404a).
  const chain=earlyDoseFixture();Object.assign(chain.plans[0],{valid_until_at:'2026-12-25T17:00:00.000Z'});Object.assign(chain.plans[1],{valid_from_at:'2026-12-25T17:00:00.000Z',start_date:'2026-12-28'});
  chain.occurrence_overrides.push(done('sample-early-plan','2026-12-25','first'));
  for(const [when,match] of [['2026-12-26T16:00:00.000Z',false],['2026-12-27T08:00:00.000Z',true]]){chain.jabs[0].occurred_at=when;assert.deepEqual(asked(chain,Date.parse(when)+60000),match?[['sample-early-plan-2:2026-12-28',EARLY_JAB]]:[],when);}
  // A time the clocks skip has no planned moment, so nothing can be early for it.
  const gap=planned([{rule:'single',dates:['2027-03-28'],start_date:'2027-03-28',local_time:'02:30'}],{jabs:[logged('one',at('2027-03-28','01:00'))]});
  assert.equal(occurrence(gap.plans[0],'2027-03-28').clock_gap,true);assert.deepEqual(asked(gap,at('2027-03-28','01:10')),[]);assert.equal(ticked({...gap,jabs:[]},earlyDoseFields('2027-03-28','01:00'),at('2027-03-28','01:10')),null);
});
test('clock changes: the limit is elapsed time and an exact midpoint matches neither dose',()=>{
  for(const [name,first,second,exact] of [
    // Fri 23 Oct 17:00 summer time to Fri 30 Oct 17:00 winter time is 7 days and 1 hour: the limit, 3.5 days, is reached first.
    ['autumn','2026-10-23','2026-10-30',at('2026-10-30','17:00')-3.5*DAY],
    // Fri 26 Mar 17:00 winter time to Fri 2 Apr 17:00 summer time is 6 days and 23 hours: the midpoint is reached first.
    ['spring','2027-03-26','2027-04-02',(at('2027-03-26','17:00')+at('2027-04-02','17:00'))/2]]){
    const data=planned([{start_date:first}],{overrides:[done('plan-0',first,'before')]});
    for(const [offset,match] of [[-1,false],[0,false],[1,true]]){
      data.jabs=[logged('one',exact+offset)];assert.deepEqual(asked(data,exact+60000),match?[['plan-0:'+second,'one']]:[],name+' '+offset);
    }
  }
  // A planned time that comes twice: the later 02:30 is still upcoming after the earlier one.
  const fold=planned([{rule:'single',dates:['2026-10-25'],start_date:'2026-10-25',local_time:'02:30',fold:'later'}],{jabs:[logged('one',wallInstant('2026-10-25','02:30',ZONE,'earlier'))]});
  assert.deepEqual(asked(fold,wallInstant('2026-10-25','02:30',ZONE,'earlier')+60000),[['plan-0:2026-10-25','one']]);assert.deepEqual(asked(fold,wallInstant('2026-10-25','02:30',ZONE,'later')),[]);
});
test('single dates and weekday plans follow their own spacing',()=>{
  const single=planned([{rule:'single',dates:['2026-12-25','2026-12-27'],start_date:'2026-12-25'}]),now=at('2026-12-26','18:00');
  single.occurrence_overrides=[done('plan-0','2026-12-25','x')];
  for(const [date,time,match] of [['2026-12-26','17:00',false],['2026-12-26','17:01',true]]){single.jabs=[logged('one',at(date,time))];assert.deepEqual(asked(single,now),match?[['plan-0:2026-12-27','one']]:[],time);}
  const week=planned([{rule:'weekdays',weekdays:[1,5],start_date:'2026-12-01'}]);week.occurrence_overrides=[done('plan-0','2026-12-21','x')];
  for(const [date,time,match] of [['2026-12-23','17:00',false],['2026-12-24','05:00',false],['2026-12-24','05:01',true]]){week.jabs=[logged('one',at(date,time))];assert.deepEqual(asked(week,at('2026-12-24','06:00')),match?[['plan-0:2026-12-25','one']]:[],date+time);}
});
test('several doses: the nearest one is asked about, once',()=>{
  const data=earlyDoseFixture();data.jabs.push(logged('sooner','2026-12-25T11:00:00.000Z'));
  assert.deepEqual(asked(data,EARLY_NOW),[[EARLY_SLOT,EARLY_JAB]]);assert.equal((renderDueCard(data,{now:EARLY_NOW}).match(/class="due-row"/g)??[]).length,1);
});
test('with nothing early the card is the card it was, and an early question leaves the due section untouched',()=>{
  const data=earlyWithDueFixture(),both=renderDueCard(data,{now:EARLY_NOW}),without=renderDueCard({...data,jabs:data.jabs.filter(j=>j.id!==EARLY_JAB)},{now:EARLY_NOW});
  assert.equal(both.indexOf('early-title')<both.indexOf('due-title'),true,'the dose just logged is asked about first');
  assert.ok(without.startsWith('<section class="panel due-card" aria-labelledby="due-title"><h2 id="due-title">Did you take it?</h2>'));assert.doesNotMatch(without,/early-title|keep/);
  assert.equal(section(both,'due-title'),without);assert.equal(both,section(both,'early-title')+without);
  assert.equal(renderDueCard(earlyDoseFixture({logged:false}),{now:EARLY_NOW}),'','a planned dose alone asks nothing');
  // Coach views never show the card.
  assert.doesNotMatch(renderHome({...earlyDoseFixture(),view_context:{id:'coach:x',role:'watch'}},{now:EARLY_NOW}),/early-title/);
});
test('Log dose without a match keeps the checkbox rules it had, and a time refused by Log dose has none',()=>{
  const data=earlyDoseFixture({logged:false,edited:false}),now=EARLY_LOG_NOW;
  assert.equal(ticked(data,earlyDoseFields('2026-12-22','04:59'),now),null,'more than 3.5 days early');
  assert.equal(ticked(data,earlyDoseFields('2026-12-25',''),now),null,'no time entered: nothing to match');
  assert.equal(ticked(data,{...earlyDoseFields(),repeat_days:'7'},now),null,'Repeat makes its own plan');
  assert.equal(ticked(data,{...earlyDoseFields(),medication_id:'ozempic'},now),null);
  assert.deepEqual(ticked(data,earlyDoseFields('2026-12-25','15:30'),now),['sample-early-plan:2026-12-25',true],'up to an hour ahead is a logged dose (438a)');
  assert.equal(ticked(data,earlyDoseFields('2026-12-25','15:36'),now),null,'later than that is refused');
});

// The same case through the app's own routes, with a clock the test moves.
const PLAN={medication_id:'tirzepatide',rule:'interval',interval_days:7,local_time:'17:00',timezone:ZONE,start_date:'2026-12-18',dose:2.5};
const jab=(when,dose=5,extra={})=>({medication_id:'tirzepatide',occurred_at:iso(when),timezone:ZONE,dose,site_id:'site-1',notes:'',...extra});
const LOGGED=at('2026-12-25','14:34'),PLANNED=iso(at('2026-12-25','17:00'));
async function account(t,{plan=PLAN,first=true}={}) {
  const DB=database();t.after(()=>DB.close());let clock=at('2026-12-18','12:00'),sent=0;
  const fetcher=async()=>{sent++;return Response.json({data:{succeeded:1,failed:0,failures:[]}});},env={DB,SMTP2GO_API_KEY:'synthetic-test',COACH_APP_ROOT:'https://app.peakfade.com/'};
  const app=createApp({authenticate:async()=>({email:'early-dose@example.test',verified:true}),now:()=>clock,reminderFetch:fetcher}),requests=[];
  const call=async(path,method='GET',body)=>{
    requests.push([path,method,body]);
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),env);
    return {status:response.status,data:await response.json()};
  };
  const ok=async(...args)=>{const r=await call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;};
  await ok('bootstrap');const made=await ok('plans','POST',plan);
  // The dose a week earlier, taken on time and linked.
  if(first){clock=at('2026-12-18','17:05');await ok(`occurrences/${made.id}:2026-12-18`,'POST',{jab:jab(clock,2.5)});}
  clock=LOGGED+20000;
  const h={DB,call,ok,requests,made,plan,slot:made.id+':2026-12-25',set:v=>{clock=v;},now:()=>clock,sent:()=>sent,tick:()=>runReminders(env,{now:()=>clock,fetcher,log(){}}),boot:()=>ok('bootstrap'),
    async edit(dose=5){clock=Date.parse(EARLY_EDIT);const next=await ok('plans/'+made.id,'PUT',{plan:{...plan,dose}});h.slot=next.id+':2026-12-25';h.next=next;return next;}};
  h.link=(slot,id,scheduled=PLANNED,action='link')=>call('occurrences/'+slot,'PUT',{action,jab_id:id,scheduled_at:scheduled});h.keep=(slot,id,scheduled=PLANNED)=>h.link(slot,id,scheduled,'keep');
  return h;
}
// The stored answers "No, keep the planned dose" (0042), and every other table except the change feed and its counter.
const kept=h=>h.DB.sqlite.prepare('SELECT * FROM kept_doses ORDER BY jab_id,plan_id,original_date').all().map(r=>({...r}));
const others=h=>Object.fromEntries(h.DB.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name).filter(name=>!['kept_doses','api_changes','api_subject_state','sqlite_sequence'].includes(name))
  .map(name=>[name,h.DB.sqlite.prepare(`SELECT * FROM ${name}`).all().map(r=>JSON.stringify(r)).sort()]));
// Undo of a link leaves a row without a move, skip or link, as it does for a due dose (occurrence-link.js); such a row
// means nothing anywhere (planner.js carryOverrides), so it is left out here.
const rows=h=>Object.fromEntries(['jabs','occurrence_overrides','plans','vials','jab_supply_uses'].map(name=>[name,h.DB.sqlite.prepare(`SELECT * FROM ${name}`).all()
  .filter(r=>name!=='occurrence_overrides'||r.status!=='planned'||r.scheduled_at||r.logged_jab_id).map(r=>JSON.stringify(r)).sort()]));
// Overview on one device, as app.js drives it: its own data and controller against the routes. offline: writes that fail.
async function overview(h) {
  const v={data:await h.boot(),sent:[],offline:false};
  const api=async(path,method='GET',body)=>{v.sent.push([path,method,body]);if(v.offline&&method!=='GET')throw new Error('Could not reach the server.');const r=await h.call(path,method,body);if(r.status>=400)throw Object.assign(new Error(r.data.error),{status:r.status});return r.data;};
  v.reload=async()=>{v.data=await h.boot();v.controller.reconcile();};
  v.controller=createDueController({getData:()=>v.data,api,refresh:v.reload,openJab(){assert.fail('no dialog');},changed(){},now:h.now});
  v.html=()=>renderDueCard(v.data,{now:h.now(),...v.controller.state});v.asked=()=>offers(section(v.html(),'early-title'));v.writes=()=>v.sent.filter(r=>r[1]!=='GET');
  return v;
}

test('after Yes the graph, next dose, Plan, supplies, Recap and report count one dose; Undo restores every row',async t=>{
  const h=await account(t),vial=await h.ok('vials','POST',{type:'Vial',name:'Sample vial',medication_id:'tirzepatide',total_mg:20,total_ml:2});
  const early=await h.ok('jabs','POST',jab(LOGGED,5,{vial_id:vial.id}));await h.edit();h.set(EARLY_NOW);
  const v=await overview(h),before=v.data,stored=rows(h),end=at('2027-01-10','00:00'),slots=data=>projectedJabs(data,h.now(),end).filter(o=>o.at===Date.parse(PLANNED)).length;
  const text=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
  assert.deepEqual(v.asked(),[[h.slot,early.id]]);assert.equal(slots(before),1,'the graph counts the planned dose as well');assert.match(text(renderNext(before,h.now())),/Fri 25 Dec 17:00/);
  await v.controller.answer(h.slot,'link',early.id);
  assert.equal(v.controller.state.error,'');assert.deepEqual(v.writes(),[['occurrences/'+h.slot,'PUT',{action:'link',jab_id:early.id,scheduled_at:PLANNED}]],'one write');
  const o=await h.ok('occurrences/'+h.slot);assert.equal(o.status,'done');assert.equal(o.logged_jab_id,early.id);
  // plan-zone-1: this account is still on UTC, where 14:34 in Copenhagen is another time, so the line names the plan's zone.
  assert.match(section(v.html(),'early-title'),/<p role="status">Tirzepatide · Logged · 14:34 CET<\/p><button type="button" data-due-undo="[^"]+">Undo<\/button>/);assert.deepEqual(v.asked(),[]);
  assert.equal(slots(v.data),0);assert.equal(graphData(v.data,h.now(),end).planned.filter(p=>p.at===Date.parse(PLANNED)).length,0);
  assert.match(text(renderNext(v.data,h.now())),/Fri 1 Jan(?: 2027)? 17:00/);assert.doesNotMatch(text(renderNext(v.data,h.now())),/25 Dec/);
  // Same doses, amounts and supply use: only the plan row changed.
  assert.deepEqual(v.data.jabs,before.jabs);assert.deepEqual(v.data.jab_supply_uses,before.jab_supply_uses);assert.deepEqual(v.data.vials,before.vials);
  // Plan: the dose leaves Upcoming, and its day holds the logged dose alone.
  const upcoming=data=>text(renderPlan(data,{now:h.now(),month:'2026-12'}).split('plan-upcoming')[1].split('</section>')[0]),day=data=>text(renderDayView(data,'2026-12-25',{now:h.now(),staticOpen:true}));
  assert.match(upcoming(before),/25 Dec/);assert.doesNotMatch(upcoming(v.data),/25 Dec/);assert.match(upcoming(v.data),/1 Jan/);
  assert.match(day(before),/Planned Tirzepatide · 5.mg 25 Dec 2026, 17:00 [\s\S]*Doses taken Tirzepatide/);assert.match(day(v.data),/Doses taken Tirzepatide · 5.mg/);assert.doesNotMatch(day(v.data),/Planned|17:00/);
  // At and after the planned time nothing asks again, Recap has one dose that day and the report misses none.
  for(const now of [Date.parse(PLANNED),at('2026-12-25','22:00'),at('2026-12-28','12:00')]){
    assert.equal(renderDueCard(v.data,{now}),'');
    assert.equal(recap(v.data,{period:'week',now}).medicines[0].cells.find(c=>c.day==='2026-12-25').count,1);
    const report=reportModel(v.data,{period:'4w'},now);assert.equal(report.counts.missed,0);assert.deepEqual(report.rows.filter(row=>row.day==='2026-12-25').map(row=>row.kind),['taken']);
  }
  await v.controller.undo(h.slot);assert.equal(v.controller.state.error,'');assert.deepEqual(rows(h),stored,'every row as before the answer');
  assert.deepEqual(v.asked(),[[h.slot,early.id]],'and the question is back');assert.equal(slots(v.data),1);
});
test('the plan edited before the dose, and a moved dose: Yes links, Undo gives the moved time back',async t=>{
  const h=await account(t);await h.edit();h.set(EARLY_NOW);
  await h.ok('occurrences/'+h.slot,'PUT',{action:'move',date:'2026-12-25',time:'18:30'});const early=await h.ok('jabs','POST',jab(LOGGED)),moved=iso(at('2026-12-25','18:30')),before=rows(h);
  const v=await overview(h);assert.deepEqual(v.asked(),[[h.slot,early.id]]);assert.match(v.html(),/Fri 25 Dec · 18:30/);
  await v.controller.answer(h.slot,'link',early.id);assert.equal(v.controller.state.error,'');assert.equal((await h.ok('occurrences/'+h.slot)).scheduled_at,moved);
  await v.controller.undo(h.slot);assert.deepEqual(rows(h),before);assert.equal((await h.ok('occurrences/'+h.slot)).scheduled_at,moved);
});
test('the server links only what the rule matches: a nearer dose, another slot, an answered slot and a changed time are refused',async t=>{
  const h=await account(t),early=await h.ok('jabs','POST',jab(LOGGED));
  const refused=async(slot,id,when)=>{const before=rows(h),r=await h.link(slot,id,when);assert.equal(r.status,409,JSON.stringify(r));assert.equal(r.data.error,'Plan changed. Reload before saving.');assert.deepEqual(rows(h),before);};
  await refused(h.made.id+':2027-01-01',early.id,iso(at('2027-01-01','17:00')));await refused(h.slot,early.id,iso(at('2026-12-25','16:00')));
  const nearer=await h.ok('jabs','POST',jab(at('2026-12-25','14:34')+10000));await refused(h.slot,early.id);
  assert.equal((await h.link(h.slot,nearer.id)).status,200);await refused(h.slot,early.id);
  assert.deepEqual((await overview(h)).asked(),[],'the other dose is nobody’s: the slot is taken and 1 Jan is a week away');
});

test('No on one device is one stored answer, seen on another device, and is not asked again before the planned time, also after a plan edit',async t=>{
  const h=await account(t),early=await h.ok('jabs','POST',jab(LOGGED));await h.ok('reminders','PUT',{...REMINDER_DEFAULTS,enabled:1,channel:'email'});h.set(LOGGED+60000);
  const phone=await overview(h),laptop=await overview(h),before=others(h);assert.deepEqual([phone.asked(),laptop.asked()],[[[h.slot,early.id]],[[h.slot,early.id]]]);
  await phone.controller.answer(h.slot,'keep',early.id);
  assert.equal(phone.controller.state.error,'');assert.deepEqual(phone.writes(),[['occurrences/'+h.slot,'PUT',{action:'keep',jab_id:early.id,scheduled_at:PLANNED}]],'one write');
  assert.deepEqual(others(h),before,'plan, dose, supplies, reminders and every other table stay as they were');assert.equal(phone.html(),'');
  assert.deepEqual(kept(h),[{user_id:h.DB.sqlite.prepare('SELECT user_id FROM users').get().user_id,jab_id:early.id,jab_at:iso(LOGGED),plan_id:h.made.id,original_date:'2026-12-25',expires_at:Date.parse(PLANNED)+7*DAY}]);
  assert.equal((await h.ok('occurrences/'+h.slot)).status,'planned');assert.match(renderNext(phone.data,h.now()),/25 Dec/);
  // The other device refreshes when it is used again (watchDue), as for every other answer.
  assert.deepEqual(laptop.asked(),[[h.slot,early.id]]);await laptop.reload();assert.equal(laptop.html(),'');assert.deepEqual((await overview(h)).asked(),[],'and a new device');
  // The edit of the real case: a new revision owns the slot, and it is the same planned dose. So is a moved one.
  await h.edit();h.set(EARLY_NOW);assert.deepEqual((await overview(h)).asked(),[]);
  await h.ok('occurrences/'+h.slot,'PUT',{action:'move',date:'2026-12-25',time:'18:00'});assert.deepEqual((await overview(h)).asked(),[],'moved');await h.ok('occurrences/'+h.slot,'PUT',{action:'reset'});
  h.set(Date.parse(PLANNED)-1);assert.deepEqual((await overview(h)).asked(),[],'until the last moment');
  // At the planned time the ordinary question comes, with the logged dose as an answer, and works as before.
  h.set(Date.parse(PLANNED));const later=await overview(h);assert.deepEqual(later.asked(),[]);
  assert.match(later.html(),/<h2 id="due-title">Did you take it\?<\/h2>/);assert.deepEqual(offers(later.html()),[[h.slot,early.id]]);assert.match(later.html(),/>Not taken<[\s\S]*>Other time</);
  await later.controller.answer(h.slot,'skip');assert.equal((await h.ok('occurrences/'+h.slot)).status,'skipped');
  await later.controller.undo(h.slot);await later.controller.answer(h.slot,'link',early.id);assert.equal((await h.ok('occurrences/'+h.slot)).logged_jab_id,early.id);
});
test('a dose changed after the question or the answer: a new time asks again, a new amount does not, a deleted dose asks nothing',async t=>{
  const h=await account(t),early=await h.ok('jabs','POST',jab(LOGGED));h.set(EARLY_NOW);
  await (await overview(h)).controller.answer(h.slot,'keep',early.id);
  await h.ok('jabs/'+early.id,'PUT',jab(LOGGED,2.5,{notes:'Corrected amount'}));assert.deepEqual((await overview(h)).asked(),[]);
  await h.ok('jabs/'+early.id,'PUT',jab(LOGGED+60000));const again=await overview(h);assert.deepEqual(again.asked(),[[h.slot,early.id]],'another time is another question');
  await again.controller.answer(h.slot,'keep',early.id);assert.deepEqual(again.asked(),[]);assert.deepEqual(kept(h).map(r=>r.jab_at),[iso(LOGGED+60000)],'one answer for a dose and a planned dose: the last one');
  await h.ok('jabs/'+early.id,'PUT',jab(at('2026-12-20','12:00')));assert.deepEqual((await overview(h)).asked(),[],'no longer near it');
  await h.ok('jabs/'+early.id,'PUT',jab(LOGGED));
  // The question is on the screen while the dose changes elsewhere: Yes is refused, saves nothing and says so there.
  for(const [name,change,message] of [['moved away',()=>h.ok('jabs/'+early.id,'PUT',jab(at('2026-12-20','12:00'))),/Plan changed/],['deleted',()=>h.ok('jabs/'+early.id,'DELETE'),/\S/]]){
    await h.ok('jabs/'+early.id,'PUT',jab(LOGGED));const open=await overview(h);assert.deepEqual(open.asked(),[[h.slot,early.id]],name);
    await change();const before=rows(h);await open.controller.answer(h.slot,'link',early.id);
    assert.match(section(open.html(),'early-title'),/<p class="form-error" role="alert">[^<]+<\/p>/,name);assert.match(open.controller.state.error,message);assert.deepEqual(rows(h),before,name);assert.deepEqual(open.controller.state.receipts,[]);
  }
  assert.deepEqual((await overview(h)).asked(),[]);
});
test('a linked early dose that is deleted gives the planned dose back; edited, it stays linked; both as for a dose on time',async t=>{
  const h=await account(t),early=await h.ok('jabs','POST',jab(LOGGED));h.set(EARLY_NOW);assert.equal((await h.link(h.slot,early.id)).status,200);
  await h.ok('jabs/'+early.id,'PUT',jab(LOGGED-3600000,4));assert.equal((await h.ok('occurrences/'+h.slot)).logged_jab_id,early.id);
  await h.ok('jabs/'+early.id,'DELETE');const o=await h.ok('occurrences/'+h.slot);assert.equal(o.status,'planned');assert.equal(o.logged_jab_id,null);
  const v=await overview(h);assert.equal(v.html(),'');assert.match(renderNext(v.data,h.now()),/25 Dec/);
});
test('Yes after the planned dose changed elsewhere saves nothing; a question that became due is linked as the due card links it',async t=>{
  const h=await account(t),early=await h.ok('jabs','POST',jab(LOGGED));h.set(EARLY_NOW);
  const v=await overview(h);await h.ok('occurrences/'+h.slot,'PUT',{action:'move',date:'2026-12-25',time:'18:00'});
  await v.controller.answer(h.slot,'link',early.id);assert.match(v.controller.state.error,/Plan changed/);assert.deepEqual(v.writes(),[]);assert.deepEqual(v.asked(),[[h.slot,early.id]],'asked again with the new time');
  // Rendered before 18:00, tapped after it.
  h.set(at('2026-12-25','18:00')+1000);await v.controller.answer(h.slot,'link',early.id);assert.equal(v.controller.state.error,'');assert.equal((await h.ok('occurrences/'+h.slot)).logged_jab_id,early.id);
  assert.match(section(v.html(),'due-title'),/Logged · 14:34[\s\S]*Undo/);
});

test('a failed No says so and leaves the question open; the next tap saves it',async t=>{
  const h=await account(t),early=await h.ok('jabs','POST',jab(LOGGED));h.set(EARLY_NOW);
  const v=await overview(h),before=others(h);v.offline=true;await v.controller.answer(h.slot,'keep',early.id);
  assert.match(section(v.html(),'early-title'),/Was that it\?[\s\S]*No, keep the planned dose[\s\S]*<p class="form-error" role="alert">Could not reach the server\.<\/p>/);assert.deepEqual(v.asked(),[[h.slot,early.id]]);assert.deepEqual(kept(h),[]);assert.deepEqual(others(h),before);
  v.offline=false;await v.controller.answer(h.slot,'keep',early.id);assert.equal(v.html(),'');assert.equal(kept(h).length,1);
  // The planned dose or the logged dose changed elsewhere since the question was drawn: nothing is saved, and the question is asked again with what is true now.
  const w=await account(t),dose=await w.ok('jabs','POST',jab(LOGGED));w.set(EARLY_NOW);const open=await overview(w);await w.ok('occurrences/'+w.slot,'PUT',{action:'move',date:'2026-12-25',time:'18:00'});
  await open.controller.answer(w.slot,'keep',dose.id);assert.match(open.controller.state.error,/Plan changed/);assert.deepEqual(kept(w),[]);assert.deepEqual(open.asked(),[[w.slot,dose.id]]);assert.match(open.html(),/Fri 25 Dec · 18:00/);
  await w.ok('jabs/'+dose.id,'PUT',jab(at('2026-12-20','12:00')));await open.controller.answer(w.slot,'keep',dose.id);assert.match(section(open.html(),'early-title'),/role="alert">Plan changed/);assert.deepEqual(kept(w),[]);
});
test('two devices answering at once: Yes wins over No in either order, two times No is one answer, and Undo of Yes gives the No back',async t=>{
  const start=async()=>{const h=await account(t),early=await h.ok('jabs','POST',jab(LOGGED));h.set(EARLY_NOW);return {h,early,a:await overview(h),b:await overview(h)};};
  const linked=async(h,early)=>assert.equal((await h.ok('occurrences/'+h.slot)).logged_jab_id,early.id);
  {
    const {h,early,a,b}=await start();await Promise.all([a.controller.answer(h.slot,'keep',early.id),b.controller.answer(h.slot,'keep',early.id)]);
    assert.deepEqual([a.controller.state.error,b.controller.state.error,kept(h).length],['','',1]);
  }
  for(const [first,second] of [['link','keep'],['keep','link']]){
    const {h,early,a,b}=await start();await Promise.all([a.controller.answer(h.slot,first,early.id),b.controller.answer(h.slot,second,early.id)]);
    await linked(h,early);await a.reload();await b.reload();assert.deepEqual([a.asked(),b.asked()],[[],[]],first+' and '+second);assert.equal((first==='link'?a:b).controller.state.error,'');
  }
  {
    // No is saved, then Yes from the question that is still open elsewhere; Undo restores what was there: the plan and the No.
    const {h,early,a,b}=await start();await a.controller.answer(h.slot,'keep',early.id);const stored=[rows(h),kept(h)];
    await b.controller.answer(h.slot,'link',early.id);assert.equal(b.controller.state.error,'');await linked(h,early);await b.controller.undo(h.slot);assert.deepEqual([rows(h),kept(h)],stored);assert.deepEqual(b.asked(),[]);
  }
  {
    // Yes is saved, then No from the open question: refused, and the taken dose stays taken.
    const {h,early,a,b}=await start();await a.controller.answer(h.slot,'link',early.id);await b.controller.answer(h.slot,'keep',early.id);
    assert.match(b.controller.state.error,/Plan changed/);assert.deepEqual(kept(h),[]);await linked(h,early);
  }
  // Yes is committed between the read and the write of No: the write sees it and saves nothing.
  const {h,early}=await start(),batch=h.DB.batch.bind(h.DB);let between=false;
  h.DB.batch=async statements=>{if(!between&&statements.some(s=>s.sql.startsWith('INSERT INTO kept_doses'))){between=true;assert.equal((await h.link(h.slot,early.id)).status,200);}return batch(statements);};
  const late=await h.keep(h.slot,early.id);h.DB.batch=batch;assert.ok(between);assert.deepEqual([late.status,late.data.code],[409,'plan_changed_saving']);assert.deepEqual(kept(h),[]);await linked(h,early);
});
test('the server saves No only for the match Overview asks about, before the planned time, and never touches another table',async t=>{
  const h=await account(t),early=await h.ok('jabs','POST',jab(LOGGED)),before=others(h);
  const refused=async(status,...args)=>{const r=await h.keep(...args);assert.equal(r.status,status,JSON.stringify([args,r]));assert.deepEqual(kept(h),[]);assert.deepEqual(others(h),before);};
  await refused(409,h.made.id+':2027-01-01',early.id,iso(at('2027-01-01','17:00')));await refused(409,h.slot,early.id,iso(at('2026-12-25','16:00')));await refused(404,h.slot,'no-such-dose');await refused(404,'no-plan:2026-12-25',early.id);
  for(const body of [{action:'keep'},{action:'keep',jab_id:early.id},{action:'keep',jab_id:early.id,scheduled_at:PLANNED,note:'x'}]){const r=await h.call('occurrences/'+h.slot,'PUT',body);assert.equal(r.status,400,JSON.stringify(body));}
  // From the planned time on, the ordinary question decides.
  h.set(Date.parse(PLANNED));await refused(409,h.slot,early.id);h.set(LOGGED+60000);
  const nearer=await h.ok('jabs','POST',jab(LOGGED+30000));assert.equal((await h.keep(h.slot,early.id)).status,409,'a nearer dose is the match');assert.equal((await h.keep(h.slot,nearer.id)).status,200);
  assert.deepEqual((await h.keep(h.slot,nearer.id)).data,{occurrence_id:h.slot,logged_jab_id:null,occurred_at:iso(LOGGED+30000)});assert.equal(kept(h).length,1,'the same answer again');
  assert.equal((await h.link(h.slot,nearer.id)).status,200,'a planned dose answered No can still be marked taken');assert.equal((await h.keep(h.slot,nearer.id)).status,409);
});
test('watching and planning coaches cannot give a No, and their view and their export say nothing of the answers',async t=>{
  for(const can_plan of [0,1]){
    const f=writeFixture(t),id=f.link(),context='coach:'+id;link(f);insertEarly(f);f.set(Date.parse('2026-11-23T06:00:00Z'));f.db.sqlite.prepare('UPDATE coach_links SET can_plan=? WHERE id=?').run(can_plan,id);
    const app=createApp({authenticate:async()=>({email:'coach@example.test',verified:true}),now:f.now}),revision=()=>f.db.sqlite.prepare("SELECT revision FROM coach_subject_versions WHERE user_id='owner'").get()?.revision??0;
    const coach=(path,method='GET',body)=>app.fetch(new Request('https://app.peakfade.com/api/'+path,{method,headers:{'Content-Type':'application/json','X-Peakfade-Context':context,'X-Peakfade-Request':crypto.randomUUID(),'X-Peakfade-Link-Version':'1','X-Peakfade-Revision':String(revision())},body:body?JSON.stringify(body):undefined}),{DB:f.db});
    const body={action:'keep',jab_id:'early',scheduled_at:'2026-11-23T08:00:00.000Z'},answers=()=>f.db.sqlite.prepare('SELECT * FROM kept_doses').all().length,refusals=[];
    for(const action of ['link','keep']){const r=await coach('occurrences/'+NEXT,'PUT',{...body,action});refusals.push([r.status,(await r.json()).code]);}
    assert.deepEqual(refusals[1],refusals[0],'refused as Yes is');assert.equal(refusals[1][0],403);assert.equal(answers(),0);
    assert.equal((await f.mutate('occurrences/'+NEXT,'PUT',body)).status,200);assert.equal(answers(),1);
    const boot=await coach('bootstrap'),text=await boot.text();assert.equal(boot.status,200);assert.doesNotMatch(text,/kept_doses|jab_at/);
    const k=await f.key('coach',{people:[context]}),shared=await f.call(`/v1/subjects/${context}/exports/json`,k.key);assert.equal(shared.status,200);assert.doesNotMatch(JSON.stringify(shared.body),/kept_doses|jab_at/);
    assert.ok(!Object.hasOwn((await f.call(`/v1/subjects/${context}/waiting-doses`,k.key)).body,'early_matches'),'the coach’s own client is not told to ask either');
  }
});
test('No is in the person’s downloads and leaves with the dose, the plan, Delete entries, Delete account and the reviewer reset',async t=>{
  const start=async()=>{const h=await account(t),early=await h.ok('jabs','POST',jab(LOGGED));h.set(EARLY_NOW);await h.edit();assert.equal((await h.keep(h.slot,early.id)).status,200);assert.equal(kept(h).length,1);return {h,early};};
  const sound=h=>assert.deepEqual(h.DB.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);
  {
    const {h,early}=await start(),file=await h.ok('export/data.json');assert.deepEqual(file.tables.kept_doses,kept(h));assert.equal(file.tables.kept_doses[0].jab_id,early.id);
    await h.ok('jabs/'+early.id,'DELETE');assert.deepEqual(kept(h),[]);sound(h);assert.deepEqual((await h.ok('export/data.json')).tables.kept_doses,[]);
  }
  {
    // Delete plan in the app ends the plan and keeps its rows (so the answer waits for its week); a removed plan row takes it along.
    const {h}=await start();await h.ok('plans/'+h.next.id,'DELETE');assert.deepEqual((await overview(h)).asked(),[]);assert.equal(kept(h).length,1);
    h.DB.sqlite.prepare('DELETE FROM plans WHERE id=?').run(h.next.id);assert.deepEqual(kept(h),[]);sound(h);
  }
  for(const path of ['entries','account']){
    const {h}=await start(),other=h.DB.sqlite;other.exec("INSERT INTO users(user_id,email) VALUES('someone','someone@example.test')");
    const base=other.prepare('SELECT * FROM jabs LIMIT 1').get(),plan=other.prepare('SELECT * FROM plans LIMIT 1').get();
    for(const [table,row] of [['sites',other.prepare('SELECT * FROM sites WHERE id=?').get(base.site_id)],['jabs',{...base,vial_id:null}],['plans',{...plan,replaces_id:null}]])other.prepare(`INSERT INTO ${table}(${Object.keys(row)}) VALUES(${Object.keys(row).map(()=>'?')})`).run(...Object.values({...row,user_id:'someone'}));
    other.prepare('INSERT INTO kept_doses VALUES(?,?,?,?,?,?)').run('someone',base.id,base.occurred_at,plan.id,'2026-12-25',1);
    const result=await h.ok('delete-'+path,'POST',{confirmation:'DELETE'});assert.equal(result.counts.kept_doses,1,path);assert.deepEqual(kept(h).map(r=>r.user_id),['someone'],path);sound(h);
  }
  const env={DB:database(),AUTH_MODE:'own',REVIEWER_EMAIL:'reviewer@example.test',REVIEWER_CODE:'0123456789abcdef0123456789abcde1'},reset=Date.parse('2026-11-16T03:00:00Z');t.after(()=>env.DB.close());
  assert.equal(await resetReviewer(env,reset),'reset');env.DB.sqlite.prepare("INSERT INTO kept_doses SELECT user_id,id,occurred_at,'sample-weekly','2026-11-20',1 FROM jabs LIMIT 1").run();
  const lines=()=>env.DB.sqlite.prepare("SELECT count(*) n FROM api_health_audit WHERE action='kept'").get().n;env.DB.sqlite.prepare("INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,occurred_at,action,entity_kind,entity_id,visibility) SELECT user_id,'line','request',user_id,'api_key','Test',1,'kept','occurrences','sample-weekly:2026-11-20','owner' FROM jabs LIMIT 1").run();assert.equal(lines(),1);
  assert.equal(await resetReviewer(env,reset+DAY),'reset');assert.deepEqual(kept({DB:env.DB}),[]);assert.equal(lines(),0,'and the line of a No in the history');assert.ok(env.DB.sqlite.prepare('SELECT count(*) n FROM jabs').get().n>0);
});
test('an answer is removed a week after the planned time by the every-minute cleanup, in bounded steps',async t=>{
  const h=await account(t),early=await h.ok('jabs','POST',jab(LOGGED));h.set(EARLY_NOW);assert.equal((await h.keep(h.slot,early.id)).status,200);
  const end=Date.parse(PLANNED)+7*DAY,before=others(h);await cleanupFeed(h.DB,end-1);assert.equal(kept(h).length,1);await cleanupFeed(h.DB,end);assert.deepEqual(kept(h),[]);assert.deepEqual(others(h),before,'only the answer');
  const add=h.DB.sqlite.prepare('INSERT INTO kept_doses SELECT user_id,?,?,?,?,? FROM users');for(let i=0;i<AUDIT_PURGE_ROWS+5;i++)add.run(early.id,iso(LOGGED),h.made.id,'x-'+i,end);
  await cleanupFeed(h.DB,end);assert.equal(kept(h).length,5);await cleanupFeed(h.DB,end);assert.equal(kept(h).length,0);
  // As the deployed Worker runs it.
  assert.equal((await h.keep(h.slot,early.id)).status,200);h.set(end);await createApp({now:h.now}).scheduled({cron:RETENTION_CRON,scheduledTime:end},{DB:h.DB});assert.deepEqual(kept(h),[]);
});
test('migration 0042 adds one table and one index and changes nothing else; the Worker before it deletes doses, plans, entries and accounts with answers in place',async t=>{
  const DB=database({keptDoses:false}),sql=DB.sqlite;t.after(()=>DB.close());
  sql.exec(`INSERT INTO users(user_id,email) VALUES('u','u@example.test'),('w','w@example.test');INSERT INTO sites(user_id,id,name,position) VALUES('u','site','S',0),('w','site','S',0);
    INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,notes) SELECT user_id,j.id,'2026-12-25T13:34:00.000Z','tirzepatide','tirzepatide',5,'site','' FROM users,(SELECT 'a' AS id UNION SELECT 'b') j;
    INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose) SELECT user_id,'plan','tirzepatide','tirzepatide','interval',7,'17:00','Europe/Copenhagen','2026-12-18',5 FROM users;`);
  const master=()=>sql.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE tbl_name<>'kept_doses' ORDER BY type,name").all().map(r=>({...r})),dump=()=>others({DB}),before=[master(),dump()];
  sql.exec(readFileSync(new URL('../migrations/0042_kept_doses.sql',import.meta.url),'utf8'));
  assert.deepEqual([master(),dump()],before);assert.deepEqual(sql.prepare("SELECT type,name FROM sqlite_master WHERE tbl_name='kept_doses' AND name NOT LIKE 'sqlite_%' ORDER BY type").all().map(r=>r.type+' '+r.name),['index kept_doses_expiry','table kept_doses']);
  assert.deepEqual(sql.prepare('SELECT * FROM kept_doses').all(),[]);
  // DEPLOY.md's read-back, as written there.
  const readback=readFileSync(new URL('../DEPLOY.md',import.meta.url),'utf8').split('<!-- 0042-readback-sql -->')[1].match(/```sql\n([\s\S]*?)```/)[1];
  assert.deepEqual({...sql.prepare(readback).get()},{kept_doses:0,columns:6,expiry_index:1});
  // The deletion statements of the Worker before 0042 name every table but this one.
  const fill=()=>sql.exec("INSERT INTO kept_doses SELECT user_id,id,occurred_at,'plan','2026-12-25',1 FROM jabs"),left=()=>sql.prepare('SELECT user_id,jab_id FROM kept_doses ORDER BY user_id,jab_id').all().map(r=>r.user_id+r.jab_id);
  fill();sql.exec("DELETE FROM jabs WHERE user_id='u' AND id='a'");assert.deepEqual(left(),['ub','wa','wb']);
  const old=tables=>tables.filter(table=>table!=='kept_doses').map(table=>DB.prepare(`DELETE FROM ${table} WHERE user_id=?`).bind('u'));
  await DB.batch(old(ENTRY_DELETE_TABLES));assert.deepEqual(left(),['wa','wb']);
  sql.exec("INSERT INTO jabs SELECT 'u',id,occurred_at,substance_id,brand_id,custom_id,dose,site_id,notes,source,vial_id,pain,timezone FROM jabs WHERE user_id='w'".replace(/SELECT[\s\S]*?FROM/,()=>`SELECT ${sql.prepare('PRAGMA table_info(jabs)').all().map(c=>c.name==='user_id'?"'u'":c.name)} FROM`));
  sql.exec(`INSERT INTO plans SELECT ${sql.prepare('PRAGMA table_info(plans)').all().map(c=>c.name==='user_id'?"'u'":c.name)} FROM plans WHERE user_id='w'`);
  sql.exec("DELETE FROM kept_doses");fill();await DB.batch(old(ACCOUNT_DELETE_TABLES));assert.deepEqual(left(),['wa','wb']);assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('No answers one question only, and a tap on another row does nothing',async()=>{
  const data=earlyWithDueFixture();data.jabs.unshift(logged('pill',at('2026-12-25','06:00'),'rybelsus'));
  const sent=[],controller=createDueController({getData:()=>data,now:()=>EARLY_NOW,changed(){},refresh:async()=>{},openJab(){},api:async(...args)=>{sent.push(args);return {};}});
  for(const action of [['sample-early-plan-2:2027-01-01','keep',EARLY_JAB],['sample-pill-plan:2026-12-25','keep','pill']])await controller.answer(...action);
  // A dose that is not due yet cannot be taken, skipped or timed from here.
  for(const action of ['taken','skip','other'])await controller.answer(EARLY_SLOT,action);assert.deepEqual(sent,[]);
  data.kept_doses=[{jab_id:EARLY_JAB,jab_at:data.jabs.find(j=>j.id===EARLY_JAB).occurred_at,plan_id:'sample-early-plan',original_date:'2026-12-25'}];
  assert.deepEqual(asked(data,EARLY_NOW),[]);assert.deepEqual(offered(data,EARLY_NOW),[['sample-pill-plan:2026-12-25','pill']],'the due dose is still asked');
  // Only this dose, at this time, for this planned dose of this plan.
  for(const other of [{jab_id:'sample-dec-18'},{jab_at:'2026-12-25T13:33:00.000Z'},{plan_id:'sample-pill-plan'},{original_date:'2027-01-01'}])assert.deepEqual(asked({...data,kept_doses:[{...data.kept_doses[0],...other}]},EARLY_NOW),[[EARLY_SLOT,EARLY_JAB]],JSON.stringify(other));
});
test('the card asks as soon as a dose is there, and changes to the ordinary question at the planned time by the clock',()=>{
  const data=earlyDoseFixture(),timers=[];let now=Date.parse(PLANNED)-30000;const seen=[];
  const watch=watchDue({window:{addEventListener(){},removeEventListener(){}},document:{visibilityState:'visible',addEventListener(){},removeEventListener(){}},getData:()=>data,active:()=>true,now:()=>now,refresh:async()=>{},
    paint:()=>seen.push([asked(data,now).length,offered(data,now).length]),setTimer:(fn,delay)=>timers.push({fn,delay}),clearTimer(){}});
  assert.deepEqual([asked(data,now).length,offered(data,now).length],[1,0]);watch.schedule();assert.equal(timers[0].delay,30000);now+=30000;timers[0].fn();assert.deepEqual(seen,[[0,1]]);watch.stop();
});

// Log dose as app.js opens and saves it, against the routes above (the harness of test/due-match.test.mjs).
const element=()=>({handlers:{},dataset:{},hidden:false,disabled:false,innerHTML:'',textContent:'',addEventListener(type,fn){(this.handlers[type]??=[]).push(fn);},async fire(type,event={}){for(const fn of this.handlers[type]??[])await fn(event);}});
class FormDataDouble {
  constructor(form){this.values=[...Object.entries(form.values),...form.planned()];}
  getAll(key){return this.values.filter(([k])=>k===key).map(([,v])=>v);}
  [Symbol.iterator](){return this.values[Symbol.iterator]();}
}
async function logDose(h,values,t) {
  const data=await h.boot(),state={field:null,added:0},requests=[],decode=text=>text.replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');
  const build=html=>{const attr=name=>decode(html.match(new RegExp(` ${name}="([^"]*)"`))[1]);
    const span={textContent:decode(html.match(/<span>([^<]*)<\/span>/)[1])};
    return {html,span,dataset:{plannedKey:attr('data-planned-key')},box:{value:attr('value'),checked:/ checked>/.test(html),dataset:{scheduledAt:attr('data-scheduled-at')}},querySelectorAll:s=>{assert.equal(s,'span');return [span];},remove(){state.field=null;},set outerHTML(next){state.field=build(next);}};};
  const controls=Object.fromEntries(['[type="submit"]','#jab-error','.repeat-jab','#repeat-plan','[name="medication_id"]','#med-warning','#jab-site-field','#jab-pain-field','#pen-field'].map(k=>[k,element()]));
  controls['.repeat-jab'].insertAdjacentHTML=(_position,html)=>{state.added++;state.field=build(html);};
  const form={...element(),values:{...values},planned:()=>state.field?.box.checked?[['planned_dose',state.field.box.value]]:[],querySelectorAll:()=>[],
    querySelector:s=>s==='#planned-dose-field'?state.field:s==='[name="planned_dose"]:checked'?(state.field?.box.checked?state.field.box:null):controls[s]??null};
  const dialog={...element(),showModal(){},close(){this.closed=true;},querySelector:s=>s==='form'?form:controls[s]??element()},old=globalThis.FormData;globalThis.FormData=FormDataDouble;t.after(()=>{globalThis.FormData=old;});
  const context=createContext({viewer:{followed:false,interactive:true},dataGeneration:0,deletionComplete:false,data,dialogRoot:{innerHTML:'',contains:()=>true},document:{querySelector:()=>dialog},
    Date:class extends Date{static now(){return h.now();}},renderJabForm,renderJabSite,renderJabPain,updateDoseLabels,medicationUnit,customDoseUnit,logsUI,parseDecimal,FormData:FormDataDouble,
    jabController:{...jabController,bindSiteManagement(){},bindSupplyManagement(){}},entryTime:{...entryTime,bindTimeFields(){}},
    api:async(path,method='GET',body)=>{requests.push([path,method,body===undefined?undefined:JSON.parse(JSON.stringify(body))]);const r=await h.call(path,method,body);if(r.status>=400)throw Object.assign(new Error(r.data.error),{status:r.status});return r.data;},
    load:async()=>{context.data=await h.boot();},message(){},session:{status:'ready'},setInterval(){},clearInterval(){},location:{hash:'#overview'},confirm:()=>true,i18nOf,sessionUI});
  const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8'),start=source.indexOf('function openJab('),end=source.indexOf('\nfunction ',start+1);
  runInContext(source.slice(start,end),context);runInContext('openJab()',context);
  return {state,form,dialog,controls,writes:()=>requests.filter(r=>r[1]!=='GET'),async change(fields){Object.assign(form.values,fields);await form.fire('input');},submit:()=>form.fire('submit',{preventDefault(){},currentTarget:form})};
}
const FILLED={date:'2026-12-25',time:'14:34',timezone:ZONE,medication_id:'tirzepatide',dose:'5',site_id:'site-1',notes:'',repeat_days:''};
const BODY={occurred_at:iso(LOGGED),timezone:ZONE,medication_id:'tirzepatide',dose:5,site_id:'site-1',notes:'',pain:null,vial_id:null};
test('Log dose at 14:34, ticked: one atomic write logs the dose and marks the 17:00 dose taken; no question and no reminder follow',async t=>{
  const h=await account(t);await h.ok('reminders','PUT',{...REMINDER_DEFAULTS,enabled:1,channel:'email'});await h.tick();
  const d=await logDose(h,FILLED,t),batches=[],batch=h.DB.batch.bind(h.DB);
  assert.equal(d.state.field?.box.checked,true);assert.match(d.state.field.html,/This is my planned dose for Fri 25 Dec · 17:00/);
  h.DB.batch=async statements=>{batches.push(statements.map(s=>s.sql));return batch(statements);};await d.submit();h.DB.batch=batch;
  assert.equal(d.controls['#jab-error'].textContent,'');assert.equal(d.dialog.closed,true);
  assert.deepEqual(d.writes(),[['occurrences/'+h.slot,'POST',{jab:BODY,scheduled_at:PLANNED}]]);
  const writes=batches.filter(sqls=>sqls.some(sql=>sql.startsWith('INSERT INTO jabs')));assert.equal(writes.length,1);assert.ok(writes[0].some(sql=>sql.startsWith('INSERT INTO occurrence_overrides')),'in the same batch');
  const o=await h.ok('occurrences/'+h.slot),v=await overview(h);assert.equal(o.status,'done');assert.equal(v.data.jabs.find(j=>j.id===o.logged_jab_id).occurred_at,iso(LOGGED));assert.equal(v.html(),'');
  h.set(Date.parse(PLANNED)+1000);await h.tick();assert.equal(h.sent(),0,'no reminder at 17:00');assert.equal((await overview(h)).html(),'');
});
test('ticked at 14:34 and the plan edited at 14:36: the new revision does not plan the 17:00 dose again',async t=>{
  const h=await account(t);await h.ok('reminders','PUT',{...REMINDER_DEFAULTS,enabled:1,channel:'email'});await h.tick();
  const d=await logDose(h,FILLED,t);await d.submit();assert.equal(d.dialog.closed,true);await h.edit();await h.tick();h.set(EARLY_NOW);
  const v=await overview(h);assert.equal(v.html(),'');assert.deepEqual(projectedJabs(v.data,h.now(),at('2027-01-10','00:00')).map(o=>iso(o.at)),[iso(at('2027-01-01','17:00')),iso(at('2027-01-08','17:00'))]);
  h.set(Date.parse(PLANNED)+1000);await h.tick();assert.equal(h.sent(),0);assert.equal((await overview(h)).html(),'');
});
test('Log dose follows the entered time and medicine; unticked it saves as before and Overview asks at once',async t=>{
  const h=await account(t),d=await logDose(h,FILLED,t),box=()=>d.state.field?.box.checked??null;
  await d.change({date:'2026-12-22',time:'04:00'});assert.equal(box(),null,'not near it');await d.change({date:'2026-12-24',time:'09:00'});assert.equal(box(),true,'the day before');
  await d.change({time:''});assert.equal(box(),null);await d.change({repeat_days:'7',time:'14:34'});assert.equal(box(),null);await d.change({repeat_days:'',date:'2026-12-25'});assert.equal(box(),true);
  d.state.field.box.checked=false;await d.change({notes:''});assert.equal(box(),false,'the person’s choice stays');
  await d.submit();assert.deepEqual(d.writes(),[['add-jab','POST',{jab:BODY,repeat_days:null}]]);
  const v=await overview(h);assert.deepEqual(v.asked(),[[h.slot,v.data.jabs.find(j=>j.occurred_at===iso(LOGGED)).id]]);
});
test('Log dose with no matching planned dose is opened and saved exactly as before',async t=>{
  const h=await account(t),d=await logDose(h,{...FILLED,date:'2026-12-21'},t);assert.equal(d.state.added,0);assert.equal(d.state.field,null);
  await d.submit();assert.deepEqual(d.writes(),[['add-jab','POST',{jab:{...BODY,occurred_at:iso(at('2026-12-21','14:34'))},repeat_days:null}]]);assert.equal((await overview(h)).html(),'');
});
test('Log dose ticked for a planned dose that changed meanwhile saves nothing and says so',async t=>{
  const h=await account(t),d=await logDose(h,FILLED,t);await h.edit();const before=rows(h);await d.submit();
  assert.equal(d.controls['#jab-error'].textContent,'Plan changed. Reload before saving.');assert.deepEqual(rows(h),before);
});

test('reminders: none after Yes, also when it was already prepared; as planned after No, and again after Undo',async t=>{
  for(const [name,steps,sent] of [['Yes',['link'],0],['No',['keep'],1],['Yes and Undo',['link','undo'],1],['Yes, Undo and Yes',['link','undo','link'],0]])for(const edited of [false,true]){
    const h=await account(t);await h.ok('reminders','PUT',{...REMINDER_DEFAULTS,enabled:1,channel:'email'});await h.tick();
    const early=await h.ok('jabs','POST',jab(LOGGED));if(edited)await h.edit();h.set(EARLY_NOW);await h.tick();
    const v=await overview(h);
    for(const step of steps){if(step==='undo')await v.controller.undo(h.slot);else await v.controller.answer(h.slot,step,early.id);assert.equal(v.controller.state.error,'',name);await h.tick();}
    assert.equal(h.sent(),0,name+' before the planned time');h.set(Date.parse(PLANNED)+1000);await h.tick();await h.tick();assert.equal(h.sent(),sent,name+(edited?', plan edited':''));
  }
});

// API and MCP: api-read-fixtures.mjs has a weekly Ozempic plan on Mondays at 09:00 with a dose logged on Mon 16 Nov 2026.
const EARLY='2026-11-23T05:00:00.000Z',NEXT='plan:2026-11-23';
const insertEarly=(f,when=EARLY,id='early')=>f.db.sqlite.prepare("INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,notes) VALUES('owner',?,?,'semaglutide','ozempic',1,'site','')").run(id,when);
const link=(f,plan='plan',date='2026-11-16',id='dose')=>f.db.sqlite.prepare("INSERT INTO occurrence_overrides(user_id,plan_id,original_date,status,logged_jab_id) VALUES('owner',?,?,'done',?)").run(plan,date,id);
const code=r=>[r.status,r.body.error?.code??null];
test('API: early_matches is added next to the waiting doses only when there is one; the waiting doses keep their meaning',async t=>{
  const f=writeFixture(t);link(f);f.set(Date.parse('2026-11-23T06:00:00Z'));const k=(await f.key('owner',{can_write:true})).key,base='/v1/subjects/self/';
  const none=await f.call(base+'waiting-doses',k),keys=Object.keys(none.body);assert.deepEqual(none.body.data,[]);assert.ok(!keys.includes('early_matches')&&!keys.includes('early_matches_note'));
  for(const path of ['snapshot','period'])assert.doesNotMatch(JSON.stringify((await f.call(base+path,k)).body),/early_matches/,path);
  insertEarly(f);const read=await f.call(base+'waiting-doses',k);assert.deepEqual(read.body.data,[],'not due, so not waiting');
  assert.deepEqual(Object.keys(read.body).filter(key=>!keys.includes(key)).sort(),['early_matches','early_matches_note']);
  const [row]=read.body.early_matches;assert.equal(read.body.early_matches.length,1);assert.equal(row.id,NEXT);assert.equal(row.status,'planned');assert.equal(row.scheduled_at,'2026-11-23T08:00:00.000Z');assert.equal(row.planned_dose,1);assert.equal(row.route,'Injection');assert.equal(row.matching_dose.id,'early');assert.ok(row.answer_version);
  assert.match(read.body.early_matches_note,/Ask the person/);assert.doesNotMatch(read.body.early_matches_note,/—|should take/);
  for(const path of ['snapshot','period']){const {data}=(await f.call(base+path,k)).body;assert.deepEqual(data.early_matches.map(r=>[r.id,r.matching_dose.id]),[[NEXT,'early']],path);assert.ok(data.early_matches[0].answer_version);assert.deepEqual(data.waiting_doses,[]);assert.ok(data.occurrences.every(o=>o.id!==NEXT||o.status==='planned'));}
  // The app says the same from the same rows.
  const boot=(await f.mutate('bootstrap','GET')).body;assert.deepEqual(asked(boot,f.now()),[[NEXT,'early']]);
  f.set(Date.parse('2026-11-23T08:00:00Z'));const due=await f.call(base+'waiting-doses',k);assert.deepEqual(due.body.data.map(r=>[r.id,r.matching_dose.id]),[[NEXT,'early']],'at the planned time it is a waiting dose');assert.ok(!Object.hasOwn(due.body,'early_matches'));
});
test('API: taken with existing_dose_id answers an early match; every other answer to a dose that is not due is refused as before',async t=>{
  const f=writeFixture(t);link(f);insertEarly(f);f.set(Date.parse('2026-11-23T06:00:00Z'));const k=(await f.key('owner',{can_write:true})).key,path=`waiting-doses/${NEXT}/answer`,row=()=>f.db.sqlite.prepare("SELECT * FROM occurrence_overrides WHERE original_date='2026-11-23'").get();
  const answer=async(body,to=path)=>f.save(k,to,body,{token:await f.version(k)});
  assert.deepEqual(code(await answer({answer:'not_taken'})),[409,'dose_not_waiting']);assert.deepEqual(code(await answer({answer:'taken',site_id:'site'})),[409,'dose_not_waiting']);assert.deepEqual(code(await answer({answer:'taken',confirm_new:true})),[409,'dose_not_waiting']);
  assert.deepEqual(code(await answer({answer:'taken',existing_dose_id:'dose'})),[409,'dose_match_changed']);assert.deepEqual(code(await answer({answer:'taken',existing_dose_id:'early'},'waiting-doses/plan:2026-11-30/answer')),[409,'dose_not_waiting']);assert.equal(row(),undefined);
  // The version of the row itself works too, and only for that row.
  const {early_matches:[item]}=(await f.call('/v1/subjects/self/waiting-doses',k)).body;
  const saved=await f.save(k,path,{answer:'taken',existing_dose_id:'early'},{token:item.answer_version});assert.equal(saved.status,200,JSON.stringify(saved.body));
  assert.equal(row().status,'done');assert.equal(row().logged_jab_id,'early');assert.equal(f.db.sqlite.prepare('SELECT count(*) n FROM jabs').get().n,2,'no second dose');
  assert.ok(!Object.hasOwn((await f.call('/v1/subjects/self/waiting-doses',k)).body,'early_matches'));
  // The general occurrence action follows the same rule.
  const action=(name,id='early')=>answer({action:name,jab_id:id,scheduled_at:'2026-11-23T08:00:00.000Z'},`occurrences/${NEXT}/actions`);
  assert.equal((await action('unlink')).status,200);assert.equal((await action('link')).status,200);assert.equal(row().logged_jab_id,'early');
});
test('MCP: the same matches and answers, without storage fields, in the sections that hold doses',async t=>{
  const f=await mcpFixture(t);link(f);insertEarly(f);f.set(Date.parse('2026-11-23T06:00:00Z'));
  const key=(await f.key('owner',{can_write:true,can_delete:true})).key,tool=async(name,args={})=>(await f.tool(key,name,args)).body.result;
  const waiting=(await tool('get_waiting_doses')).structuredContent;assert.deepEqual(waiting.data,[]);assert.deepEqual(waiting.early_matches.map(r=>[r.id,r.matching_dose.id]),[[NEXT,'early']]);assert.equal(waiting.early_matches[0].answer_version,undefined);assert.match(waiting.early_matches_note,/existing_dose_id/);
  for(const [name,args] of [['get_daily_insight',{}],['get_period_insight',{from:'2026-11-20',to:'2026-11-23'}]]){
    const {data}=(await tool(name,args)).structuredContent;assert.deepEqual(data.early_matches?.map(r=>[r.id,r.matching_dose.id]),[[NEXT,'early']],name);assert.ok(data.early_matches_note);
    assert.doesNotMatch(JSON.stringify((await tool(name,{...args,include:['metrics']})).structuredContent),/early_matches/,name);
  }
  assert.doesNotMatch(JSON.stringify((await tool('get_waiting_doses',{include:['metrics']})).structuredContent),/early_matches/);
  const refused=await tool('answer_waiting_dose',{id:NEXT,answer:{answer:'not_taken'},expected_version:await f.version(key),idempotency_key:intent(f.now())});assert.equal(refused.isError,true);assert.match(JSON.stringify(refused),/dose_not_waiting/);
  const saved=await tool('answer_waiting_dose',{id:NEXT,answer:{answer:'taken',existing_dose_id:'early'},expected_version:waiting.expected_version,idempotency_key:intent(f.now())});assert.equal(saved.isError,false,JSON.stringify(saved));
  assert.equal(f.db.sqlite.prepare("SELECT logged_jab_id FROM occurrence_overrides WHERE original_date='2026-11-23'").get().logged_jab_id,'early');
  assert.doesNotMatch(JSON.stringify((await tool('get_waiting_doses')).structuredContent),/early_matches/);
});
test('API and MCP leave out a match answered No in the app; the app’s own word for it is no answer or action there, and Yes still works after it',async t=>{
  const f=await mcpFixture(t);link(f);insertEarly(f);f.set(Date.parse('2026-11-23T06:00:00Z'));const base='/v1/subjects/self/',body={action:'keep',jab_id:'early',scheduled_at:'2026-11-23T08:00:00.000Z'};
  const key=(await f.key('owner',{can_write:true,can_delete:true})).key,answers=()=>f.db.sqlite.prepare('SELECT jab_id,jab_at,plan_id,original_date FROM kept_doses').all().map(r=>({...r})),text=async()=>JSON.stringify([
    ...await Promise.all(['waiting-doses','snapshot','period'].map(async path=>(await f.call(base+path,key)).body)),...await Promise.all(['get_waiting_doses','get_daily_insight'].map(async name=>(await f.tool(key,name)).body.result.structuredContent))]);
  assert.equal((await text()).match(/"early_matches"/g).length,5);
  const rest=await f.save(key,`occurrences/${NEXT}/actions`,body,{token:await f.version(key)});assert.ok([400,403,404].includes(rest.status),JSON.stringify(rest.body));
  assert.deepEqual(code(await f.save(key,`waiting-doses/${NEXT}/answer`,{answer:'keep',existing_dose_id:'early'},{token:await f.version(key)})),[403,'operation_not_allowed']);
  const tool=(await f.tool(key,'save_record',{type:'occurrence',id:NEXT,record:body,expected_version:await f.version(key),idempotency_key:intent(f.now())})).body;assert.ok(tool.error||tool.result?.isError,JSON.stringify(tool));assert.deepEqual(answers(),[]);
  // The person answers in the app.
  assert.equal((await f.mutate('occurrences/'+NEXT,'PUT',body)).status,200);assert.deepEqual(answers(),[{jab_id:'early',jab_at:EARLY,plan_id:'plan',original_date:'2026-11-23'}]);
  assert.doesNotMatch(await text(),/early_match/);assert.deepEqual(asked((await f.mutate('bootstrap','GET')).body,f.now()),[]);
  const event=f.db.sqlite.prepare('SELECT entity_kind,entity_id,invalidate_json,data_json FROM api_changes ORDER BY seq DESC LIMIT 1').get();assert.deepEqual({...event},{entity_kind:'occurrences',entity_id:NEXT,invalidate_json:'["waiting_doses"]',data_json:null},'clients that follow the change feed read the waiting doses again');
  // The person can still have it marked taken: by the answer, and by the occurrence action below.
  assert.equal((await f.save(key,`waiting-doses/${NEXT}/answer`,{answer:'taken',existing_dose_id:'early'},{token:await f.version(key)})).status,200);
  assert.equal((await f.save(key,`occurrences/${NEXT}/actions`,{...body,action:'unlink'},{token:await f.version(key)})).status,200);assert.equal(answers().length,1);
  const stored=await f.call(base+'exports/json',key);assert.deepEqual(stored.body.data.content.tables.kept_doses,f.db.sqlite.prepare('SELECT * FROM kept_doses').all().map(r=>({...r})));
  assert.equal((await f.tool(key,'export_records')).body.result.isError,false);
  assert.equal((await f.save(key,`occurrences/${NEXT}/actions`,{...body,action:'link'},{token:await f.version(key)})).status,200);
  // From the planned time it is an ordinary waiting dose with its match, whatever was answered before.
  assert.equal((await f.save(key,`occurrences/${NEXT}/actions`,{...body,action:'unlink'},{token:await f.version(key)})).status,200);f.set(Date.parse('2026-11-23T08:00:00Z'));assert.equal(answers().length,1);
  assert.deepEqual((await f.call(base+'waiting-doses',key)).body.data.map(r=>[r.id,r.matching_dose.id]),[[NEXT,'early']]);
});
// not_this_one, the app's "No, keep the planned dose", through each door a client has. Every door has its own account with
// one early match, or the shared person of a coach (coach: 0 watching, 1 planning).
const NO={answer:'not_this_one',existing_dose_id:'early'},YES={answer:'taken',existing_dose_id:'early'},SLOT='2026-11-23T08:00:00.000Z',BEFORE=Date.parse('2026-11-23T06:00:00Z');
async function client(t,name,{write=true,remove=false,coach=null}={}) {
  const f=await mcpFixture(t),rest=name.startsWith('REST'),connection=name.endsWith('connection'),uid=coach===null?'owner':'coach';link(f);insertEarly(f);f.set(BEFORE);
  const id=coach===null?null:f.link(),context=id?'coach:'+id:'self',people=[context];if(id)f.db.sqlite.prepare('UPDATE coach_links SET can_plan=? WHERE id=?').run(coach,id);
  const connected=connection&&await f.connect({uid,people,bits:['can_read',...(write?['can_write']:[]),...(remove?['can_delete']:[])]});
  let credential=connection?connected.access_token:(await f.key(uid,{can_write:write,can_delete:remove,people})).key;
  // An access token lasts an hour, so a connection renews it when the test moves the clock.
  const clock=async at=>{f.set(at);if(connection)credential=(await f.refresh(connected.refresh_token)).body.access_token;};
  const version=()=>(connection?f.mcpVersion:f.version)(credential,context),scope=context==='self'?{}:{context};
  const answer=async(body,{slot=NEXT,token,id=intent(f.now())}={})=>{
    token??=await version();
    if(rest){const r=await f.save(credential,`waiting-doses/${slot}/answer`,body,{token,id,context});return {ok:r.status===200,status:r.status,code:r.body.error?.code??null,data:r.body};}
    const r=await f.tool(credential,'answer_waiting_dose',{id:slot,answer:body,expected_version:token,idempotency_key:id,...scope}),data=r.body.result?.structuredContent;
    return {ok:r.body.result?.isError===false,status:r.status,code:r.body.error?.code??data?.error?.code??null,data};
  };
  const waiting=async()=>rest?(await f.call(`/v1/subjects/${context}/waiting-doses`,credential)).body:(await f.tool(credential,'get_waiting_doses',scope)).body.result.structuredContent;
  const state=()=>({answers:kept({DB:f.db}),slot:{...f.db.sqlite.prepare("SELECT status,logged_jab_id FROM occurrence_overrides WHERE original_date='2026-11-23'").get()},
    // Everything a person has: every table but the API's own bookkeeping.
    records:Object.fromEntries(Object.entries(others({DB:f.db})).filter(([table])=>!table.startsWith('api_'))),history:f.rows('api_health_audit').length});
  const boot=async()=>(await f.mutate('bootstrap','GET')).body;await boot();await waiting();// The first use of an account adds its default lists and its last-active day.
  // The same client deletes the logged dose, and reads the Change history in its export.
  const erase=async()=>rest?(await f.save(credential,'records/doses/early',{},{method:'DELETE',token:await version()})).status===200
    :(await f.tool(credential,'delete_item',{type:'record',kind:'doses',id:'early',expected_version:await version(),idempotency_key:intent(f.now())})).body.result?.isError===false;
  const exported=async()=>rest?(await f.call('/v1/subjects/self/exports/json',credential)).body.data.content.coaching.changes:(await f.tool(credential,'export_records')).body.result.structuredContent;
  return {rest,f,clock,answer,version,waiting,state,boot,erase,exported,app:(body,path='occurrences/'+NEXT)=>f.mutate(path,'PUT',body),save:(body,token)=>f.save(credential,`waiting-doses/${NEXT}/answer`,body,{token})};
}
const CLIENTS=['REST with a key','MCP with a key','MCP with an AI connection'],inApp=action=>({action,jab_id:'early',scheduled_at:SLOT});
const yes={status:'done',logged_jab_id:'early'};
for(const name of CLIENTS)test(name+': not_this_one saves the row the app’s No saves and a history line, nothing else changes, and the match is gone everywhere',async t=>{
  const c=await client(t,name),app=await client(t,CLIENTS[0]),before=c.state();
  assert.deepEqual((await c.waiting()).early_matches.map(r=>[r.id,r.matching_dose.id]),[[NEXT,'early']]);assert.deepEqual(asked(await c.boot(),c.f.now()),[[NEXT,'early']]);
  const saved=await c.answer(NO);assert.ok(saved.ok,JSON.stringify(saved));assert.equal(saved.data.replayed,false);
  assert.equal((await app.app(inApp('keep'))).status,200);const after=c.state();
  assert.equal(after.answers.length,1);assert.deepEqual(after.answers,app.state().answers,'the same row as the app’s button');assert.deepEqual({...after,answers:[]},{...before,history:before.history+1},'plan, dose, supplies and reminders stay as they were');
  const event=f=>({...f.db.sqlite.prepare('SELECT entity_kind,entity_id,invalidate_json,data_json FROM api_changes ORDER BY seq DESC LIMIT 1').get()});assert.deepEqual(event(c.f),event(app.f),'other clients are told as after the app’s button');
  // Overview on any device, and every read of a client.
  const boot=await c.boot();assert.equal(renderDueCard(boot,{now:c.f.now()}),'');assert.match(renderNext(boot,c.f.now()),/23 Nov/);assert.doesNotMatch(JSON.stringify(await c.waiting()),/early_match/);
  c.f.set(Date.parse(SLOT)-1);assert.deepEqual(asked(await c.boot(),c.f.now()),[],'until the planned time');
  // Then the ordinary question asks, in the app and for the client, and not_taken skips as before.
  await c.clock(Date.parse(SLOT));assert.deepEqual(offered(await c.boot(),c.f.now()),[[NEXT,'early']]);assert.deepEqual((await c.waiting()).data.map(r=>[r.id,r.matching_dose.id]),[[NEXT,'early']]);
  assert.ok((await c.answer({answer:'not_taken'})).ok);assert.equal(c.state().slot.status,'skipped');
});
for(const name of CLIENTS)test(name+': a repeated not_this_one is one answer; the same request key with another answer is refused',async t=>{
  const c=await client(t,name),request={token:await c.version(),id:intent(c.f.now())};
  const first=(await c.answer(NO,request)).data,stored=c.state(),again=await c.answer(NO,request);assert.ok(again.ok,JSON.stringify(again));assert.deepEqual([first.replayed,again.data.replayed],[false,true]);
  assert.deepEqual([first.saved,first.entities,first.change_ids],[true,[{kind:'occurrences',id:NEXT}],c.f.rows('api_health_audit').map(r=>r.id)]);assert.deepEqual([again.data.saved,again.data.entities,again.data.change_ids],[first.saved,first.entities,first.change_ids]);assert.equal(stored.history,1);assert.equal((await c.answer(YES,request)).code,'idempotency_conflict');
  const next=await c.answer(NO);assert.deepEqual([next.ok,next.code],[false,'dose_not_waiting'],'a new request finds no open match');assert.deepEqual(c.state(),stored);
});
for(const name of CLIENTS)test(name+': Yes wins over not_this_one in either order, also when the other answer was given in the app',async t=>{
  for(const [first,second] of [['client','client'],['client','app'],['app','client']]){
    const give=(c,who,body)=>who==='app'?c.app(inApp(body===YES?'link':'keep')).then(r=>({ok:r.status===200,code:r.status===200?null:'refused'})):c.answer(body),label=first+' then '+second;
    const no=await client(t,name);assert.ok((await give(no,first,NO)).ok,label);assert.ok((await give(no,second,YES)).ok,label);assert.deepEqual(no.state().slot,yes,label);assert.equal(renderDueCard(await no.boot(),{now:no.f.now()}),'');
    // Undo of that Yes gives back what was there: the planned dose and the No.
    assert.equal((await no.app(inApp('unlink'))).status,200);assert.equal(no.state().slot.status,'planned');assert.deepEqual(asked(await no.boot(),no.f.now()),[]);assert.equal(no.state().answers.length,1);
    const taken=await client(t,name);assert.ok((await give(taken,first,YES)).ok,label);const stored=taken.state(),late=await give(taken,second,NO);
    assert.equal(late.ok,false,label);if(second==='client')assert.equal(late.code,'dose_not_waiting');assert.deepEqual(taken.state(),stored,label);assert.deepEqual(stored.slot,yes);assert.deepEqual(stored.answers,[]);
  }
});
for(const name of CLIENTS)test(name+': not_this_one is refused for anything but the listed match, and then saves nothing',async t=>{
  const c=await client(t,name),before=c.state(),refused=async(code,body,options)=>{const r=await c.answer(body,options);assert.deepEqual([r.ok,r.code],[false,code],JSON.stringify([body,options,r.data?.error]));assert.deepEqual(c.state(),before);};
  // Another dose, a planned dose without a match, no planned dose at all.
  await refused('dose_match_changed',{...NO,existing_dose_id:'dose'});await refused('dose_match_changed',{...NO,existing_dose_id:'no-such-dose'});
  await refused('dose_not_waiting',NO,{slot:'plan:2026-11-30'});await refused('dose_not_waiting',NO,{slot:'plan:2026-11-16'});await refused('record_unavailable',NO,{slot:'plan:2026-11-24'});
  // It names the dose and nothing else. MCP refuses the arguments, REST the body.
  for(const body of [{answer:'not_this_one'},{...NO,existing_dose_id:''},{...NO,existing_dose_id:null},{...NO,site_id:'site'},{...NO,confirm_new:true},{...NO,note:'x'}])await refused(c.rest?'invalid_fields':-32602,body);
  // It is not not_taken, which stays refused for a dose that is not due, as taken without the dose does.
  await refused('dose_not_waiting',{answer:'not_taken'});await refused('dose_not_waiting',{answer:'taken'});
  // Something changed since the client read: the version is old.
  const token=await c.version();assert.equal((await c.app({action:'move',date:'2026-11-23',time:'10:00'})).status,200);const moved=c.state();
  assert.equal((await c.answer(NO,{token})).code,'state_changed');assert.deepEqual(c.state(),moved);assert.equal((await c.app({action:'reset'})).status,200);
  // A nearer dose is the match now.
  insertEarly(c.f,'2026-11-23T05:30:00.000Z','nearer');const nearer=c.state();assert.equal((await c.answer(NO)).code,'dose_match_changed');assert.deepEqual(c.state(),nearer);c.f.db.sqlite.exec("DELETE FROM jabs WHERE id='nearer'");
  // From the planned time on, the ordinary question decides; its answers work as before.
  await c.clock(Date.parse(SLOT));const due=c.state();assert.equal((await c.answer(NO)).code,'dose_already_due');assert.equal((await c.answer({...NO,existing_dose_id:'dose'})).code,'dose_already_due');assert.deepEqual(c.state(),due);
  assert.ok((await c.answer(YES)).ok);assert.deepEqual(c.state().slot,yes);assert.equal((await c.answer(NO)).code,'dose_not_waiting');assert.deepEqual(c.state().answers,[]);
});
for(const name of CLIENTS)test(name+': not_this_one needs Write, and both coach roles are refused, exactly as for taken',async t=>{
  for(const [label,options] of [['Read only',{write:false}],['Read and Delete',{write:false,remove:true}],['watching coach',{coach:0}],['planning coach',{coach:1}],['planning coach with Delete',{coach:1,remove:true}]]){
    const c=await client(t,name,options),before=c.state();
    for(const body of [YES,NO]){const r=await c.answer(body);assert.deepEqual([r.ok,r.code],[false,'insufficient_permission'],label+' '+body.answer);if(c.rest)assert.equal(r.status,403);assert.deepEqual(c.state(),before,label);}
    // The person still finds the question on Overview, and the client can still read the match.
    assert.deepEqual(asked(await c.boot(),c.f.now()),[[NEXT,'early']]);assert.equal((await c.waiting()).early_matches.length,1,label);
  }
});
test('REST: not_this_one needs a version; the match’s own answer_version works, for that planned dose only',async t=>{
  const c=await client(t,CLIENTS[0]),{early_matches:[item]}=await c.waiting();assert.deepEqual(code(await c.save(NO)),[428,'version_required']);
  assert.equal((await c.answer(NO,{slot:'plan:2026-11-30',token:item.answer_version})).code,'state_changed');assert.deepEqual(c.state().answers,[]);assert.ok((await c.answer(NO,{token:item.answer_version})).ok);
});
// 274a: everything a key or connection saves has a line in the person's Change history with its name, a No too. Drawn as the
// app draws the panel, one text per line.
const page=async(c,query='')=>{const r=await c.f.mutate('coach-changes'+query,'GET');assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
const articles=html=>html.split('<article').slice(1).map(text=>text.replace(/^[^>]*>/,'').split('</article>')[0].replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim());
const drawn=async c=>articles(historyPanel({...await c.boot(),change_history:await page(c)}));
const audit=c=>c.f.rows('api_health_audit'),nameOf=c=>c.f.rows('api_grants')[0].name;
const keptLine=(c,removed=false)=>`Planned dose · Kept Ozempic, 23 Nov 2026, 09:00 was kept. ${removed?'A logged dose, deleted since, was not this one.':'The logged dose of 23 Nov 2026, 06:00 was not this one.'} 23 Nov 2026, 07:00 Change details Kept via ${nameOf(c)} · 23 Nov 2026, 07:00 Planned time 23 Nov 2026, 09:00 Logged dose that was not this one ${removed?'Removed dose':'Ozempic 1 mg, 23 Nov 2026, 06:00'}`;
for(const name of CLIENTS)test(name+': not_this_one has a line in the person’s Change history with the client’s name, the planned dose and the logged dose',async t=>{
  const c=await client(t,name),saved=await c.answer(NO);assert.ok(saved.ok);const [row,...more]=audit(c);assert.deepEqual(more,[]);assert.ok(nameOf(c));
  assert.deepEqual([saved.data.entities,saved.data.change_ids],[[{kind:'occurrences',id:NEXT}],[row.id]]);
  assert.deepEqual([row.user_id,row.actor_id,row.actor_kind,row.actor_label,row.link_ref,row.occurred_at,row.action,row.entity_kind,row.entity_id,row.before_json,row.visibility,row.deleted_values_expire_at],
    ['owner','owner','api_key',nameOf(c),null,BEFORE,'kept','occurrences',NEXT,null,'owner',null]);
  assert.deepEqual(JSON.parse(row.after_json),{scheduled_at:SLOT,jab_id:'early'},'the planned time and the dose’s id, no amount, medicine, time or note of the dose');
  const lines=await drawn(c);assert.deepEqual(lines,[keptLine(c)]);assert.doesNotMatch(lines[0],/taken|skipped|done|linked|before|after/i);
  // A refused No adds nothing. A later Yes adds its own line, and the No stays readable below it.
  assert.equal((await c.answer(NO)).ok,false);assert.deepEqual(audit(c),[row]);
  await c.clock(BEFORE+60000);const taken=await c.answer(YES);assert.ok(taken.ok);assert.deepEqual(taken.data.entities,[{kind:'occurrences',id:NEXT}]);assert.equal(taken.data.change_ids.length,1);
  const both=await drawn(c);assert.equal(both.length,2);assert.match(both[0],/^Planned dose · Created .* Status done Linked dose Ozempic 1 mg, 23 Nov 2026, 06:00$/);assert.equal(both[1],keptLine(c));
  assert.equal((await c.answer(NO)).ok,false);assert.equal(audit(c).length,2);
  // The review page shows lines of the shape the server sends.
  const shape=({before_json,after_json,identity_json,...e})=>[Object.keys(e).sort(),before_json,Object.keys(JSON.parse(after_json)).sort(),Object.keys(JSON.parse(identity_json)).sort(),e.action,e.entity_kind,e.purged];
  const sample=noAnswerHistory(),real=await page(c);assert.deepEqual(sample.events.map(shape).sort(),real.events.map(shape).sort());assert.deepEqual([Object.keys(sample),sample.total],[Object.keys(real),real.total]);
  // The person's own answers in the app have no line, as before.
  const app=await client(t,name);for(const action of ['keep','link'])assert.equal((await app.app(inApp(action))).status,200);assert.deepEqual([audit(app),app.f.rows('coach_change_events'),await drawn(app)],[[],[],[]]);
});
for(const name of CLIENTS)test(name+': the line of a No is the person’s alone; neither coach role sees it in the history, its total, change lines, exports, the API or MCP',async t=>{
  for(const role of [0,1]){
    const c=await client(t,name),{f}=c,id=f.link(),context='coach:'+id;f.db.sqlite.prepare('UPDATE coach_links SET can_plan=? WHERE id=?').run(role,id);
    const app=createApp({authenticate:async()=>({email:'coach@example.test',verified:true}),now:f.now}),coach=async path=>{const r=await app.fetch(new Request('https://app.peakfade.com/api/'+path,{headers:{'X-Peakfade-Context':context}}),{DB:f.db});return [r.status,await r.text()];};
    const key=(await f.key('coach',{people:[context]})).key,base=`/v1/subjects/${context}/`,cursor=encodeURIComponent((await f.call(base+'snapshot',key)).body.changes_cursor);
    const seen=async()=>{
      const [status,text]=await coach('coach-changes?limit=10'),[booted,boot]=await coach('bootstrap');assert.deepEqual([status,booted],[200,200]);const {events,total}=JSON.parse(text);
      const reads=[text,boot,(await coach('export/data.json'))[1]];
      for(const path of ['snapshot','period','waiting-doses','changes?cursor='+cursor,'exports/json']){const r=await f.call(base+path,key);assert.equal(r.status,200,path+JSON.stringify(r.body));reads.push(JSON.stringify(r.body));}
      for(const tool of ['get_waiting_doses','get_daily_insight','export_records']){const r=(await f.tool(key,tool,{context})).body.result;assert.equal(r.isError,false,tool);reads.push(JSON.stringify(r));}
      return {total,events:events.map(e=>[e.action,e.entity_kind]),lines:JSON.parse(boot).change_attribution.map(e=>[e.action,e.entity_kind]),reads};
    };
    const none=await seen();assert.ok((await c.answer(NO)).ok);const [line]=audit(c);assert.equal(line.action,'kept');
    const after=await seen();assert.deepEqual([none,after].map(v=>[v.total,v.events,v.lines]),[[0,[],[]],[0,[],[]]],'role '+role);
    // With a line they may see: theirs is that one alone, the person's history has both.
    await c.clock(BEFORE+60000);assert.ok((await c.answer(YES)).ok);const shared=await seen(),own=await page(c,'?limit=10');
    assert.deepEqual([shared.total,shared.events,shared.lines],[1,[['created','occurrences']],[['created','occurrences']]]);assert.deepEqual([own.total,own.events.map(e=>e.action)],[2,['created','kept']]);
    for(const text of [...after.reads,...shared.reads]){assert.ok(!text.includes(line.id));assert.doesNotMatch(text,/"kept"|kept_doses|jab_at/);}
  }
});
for(const name of CLIENTS)test(name+': removing the answer adds no line; its history line stays, by its rules, until Delete entries or Delete account',async t=>{
  const start=async()=>{const c=await client(t,name,{remove:true});assert.ok((await c.answer(NO)).ok);const [line]=audit(c);return {c,line,own:c.f.rows('coach_change_events').length};};
  const week=Date.parse(SLOT)+7*DAY,left=c=>c.state().answers.length;
  {
    const {c,line,own}=await start();await cleanupFeed(c.f.db,week);assert.equal(left(c),0,'the weekly cleanup');assert.deepEqual(audit(c),[line]);assert.equal(c.f.rows('coach_change_events').length,own);assert.deepEqual(await drawn(c),[keptLine(c)]);
  }
  {
    const {c,line}=await start();assert.equal((await c.f.mutate('jabs/early','DELETE')).status,200);assert.equal(left(c),0,'the dose, deleted in the app');assert.deepEqual(audit(c),[line]);assert.deepEqual(await drawn(c),[keptLine(c,true)]);
  }
  {
    // Deleted by the client: the deletion has its own line, whose values leave after 30 days. The No's line never held any.
    const {c,line}=await start();assert.ok(await c.erase());assert.equal(left(c),0);const [deleted,...rest]=audit(c).filter(r=>r.id!==line.id);assert.deepEqual([deleted.entity_kind,deleted.entity_id,deleted.action,rest],['doses','early','deleted',[]]);assert.ok(audit(c).some(r=>JSON.stringify(r)===JSON.stringify(line)),'unchanged');
    assert.match(JSON.stringify(await page(c)),new RegExp(EARLY));const month=BEFORE+31*DAY;await cleanupFeed(c.f.db,month);c.f.set(month);const later=await page(c);assert.doesNotMatch(JSON.stringify(later),new RegExp(EARLY));
    assert.deepEqual(later.events.map(e=>[e.action,e.purged,e.after_json]).sort(),[['deleted',1,null],['kept',0,line.after_json]]);assert.ok((await drawn(c)).includes(keptLine(c,true)));
  }
  {
    // Delete plan in the app ends the plan and keeps its row; then the row itself goes, as Delete entries does it.
    const {c,line}=await start();assert.equal((await c.f.mutate('plans/plan','DELETE')).status,200);assert.deepEqual(audit(c),[line]);assert.ok((await drawn(c)).includes(keptLine(c)));
    c.f.db.sqlite.exec("DELETE FROM occurrence_overrides WHERE user_id='owner';DELETE FROM plans WHERE user_id='owner'");assert.equal(left(c),0);assert.deepEqual(audit(c),[line]);
  }
  for(const path of ['entries','account']){
    const {c,line}=await start(),columns=Object.keys(line);c.f.db.sqlite.prepare(`INSERT INTO api_health_audit(${columns}) VALUES(${columns.map(()=>'?')})`).run(...Object.values({...line,user_id:'coach',actor_id:'coach',grant_id:null}));
    const r=await c.f.mutate('delete-'+path,'POST',{confirmation:'DELETE'});assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(left(c),0);assert.deepEqual(audit(c).map(e=>e.user_id),['coach'],path+' takes the line along and leaves another person’s');
    if(path==='entries')assert.deepEqual((await page(c)).events,[]);
  }
});
for(const name of CLIENTS)test(name+': the line is in the person’s downloads and the client’s export',async t=>{
  const c=await client(t,name);assert.ok((await c.answer(NO)).ok);const [line]=audit(c),file=(await c.f.mutate('export/data.json','GET')).body,[change,...more]=file.coaching.changes;
  assert.deepEqual(more,[]);assert.deepEqual([change.id,change.action,change.entity_kind,change.entity_id,change.actor_label],[line.id,'kept','occurrences',NEXT,nameOf(c)]);
  const text=JSON.stringify(await c.exported());for(const part of ['kept',NEXT,nameOf(c)])assert.ok(text.includes(part),part+' in '+text.slice(0,2000));
});
for(const name of CLIENTS)test(name+': the total, the first page and Show all of the Change history count the line once',async t=>{
  const c=await client(t,name);assert.ok((await c.answer(NO)).ok);assert.deepEqual((({total,next_cursor,events})=>[total,next_cursor,events.length])(await page(c,'?limit=10')),[1,null,1]);
  // Eleven newer changes by another key put the line on the second page.
  const key=(await c.f.key('owner',{can_write:true,name:'Other key'})).key;
  for(let i=1;i<=11;i++){c.f.set(BEFORE+i*1000);const r=await c.f.save(key,'records/weights/weight',{date:'2026-11-16',kg:80+i/10,notes:''},{method:'PUT',token:await c.f.version(key)});assert.equal(r.status,200,JSON.stringify(r.body));}
  const first=await page(c,'?limit=10'),older=await page(c,'?before='+encodeURIComponent(first.next_cursor)),data=await c.boot();
  assert.deepEqual([first.total,first.events.length,older.events.map(e=>[e.entity_kind,e.action]),older.next_cursor],[12,10,[['weights','edited'],['occurrences','kept']],null]);
  const folded=historyPanel({...data,change_history:first}),all=historyPanel({...data,change_history:{...first,events:[...first.events,...older.events],next_cursor:null,first_page:10,expanded:true}});
  assert.match(folded,/data-history-more="12"[^>]*>Show all 12</);assert.equal(articles(folded).length,10);assert.equal(articles(all).length,12);assert.match(all,/aria-expanded="true">Show fewer</);
  assert.deepEqual(articles(all).filter(text=>/Kept/.test(text)),[keptLine(c)]);assert.ok(all.lastIndexOf('data-history-rest')<all.indexOf('Kept'),'among the older changes');
});
test('early_matches_note tells a client to ask first, to save a No only when the person says so, and what to do without Write',async t=>{
  const {early_matches_note:note}=await (await client(t,CLIENTS[0])).waiting();assert.equal((await (await client(t,CLIENTS[2])).waiting()).early_matches_note,note);
  for(const meaning of [/Ask the person if that was this planned dose, and never guess the answer\./,/If they say yes, [^.]*taken, with existing_dose_id set to the id of matching_dose\./,/Only if they say no, answer not_this_one with the same existing_dose_id: the planned dose and its reminders stay/,/Do not use not_taken for that: it skips a planned dose\./,/Without write permission change nothing; the person can answer on Overview\.$/])assert.match(note,meaning);
});
test('API and MCP offer one dose for one slot when two plans have the same medicine',async t=>{
  const f=writeFixture(t);link(f);f.db.sqlite.exec("INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES('owner','second','semaglutide','ozempic','interval',7,'21:00','Europe/Copenhagen','2026-11-23',1)");
  const k=(await f.key('owner')).key;
  for(const [when,slot,now] of [[EARLY,NEXT,'2026-11-23T06:00:00Z'],['2026-11-23T14:30:00.000Z','second:2026-11-23','2026-11-23T14:31:00Z']]){
    f.db.sqlite.exec("DELETE FROM jabs WHERE id='early'");insertEarly(f,when);f.set(Date.parse(now));const {body}=await f.call('/v1/subjects/self/waiting-doses',k);
    assert.deepEqual([...body.data,...(body.early_matches??[])].filter(r=>r.matching_dose).map(r=>[r.id,r.matching_dose.id]),[[slot,'early']],when);
  }
});
test('coaches: watching and planning coaches are refused an early link in the app and the API, as for a due dose',async t=>{
  for(const can_plan of [0,1]){
    const f=writeFixture(t),id=f.link(),context='coach:'+id;link(f);insertEarly(f);f.set(Date.parse('2026-11-23T06:00:00Z'));f.db.sqlite.prepare('UPDATE coach_links SET can_plan=? WHERE id=?').run(can_plan,id);
    const k=await f.key('coach',{can_write:true,people:[context]}),before=f.db.sqlite.prepare('SELECT * FROM occurrence_overrides').all(),version=await f.version(k.key,context),body={action:'link',jab_id:'early',scheduled_at:'2026-11-23T08:00:00.000Z'};
    assert.equal((await f.save(k.key,`occurrences/${NEXT}/actions`,body,{context,token:version})).status,403);assert.equal((await f.save(k.key,`waiting-doses/${NEXT}/answer`,{answer:'taken',existing_dose_id:'early'},{context,token:version})).status,403);
    const app=createApp({authenticate:async()=>({email:'coach@example.test',verified:true}),now:f.now}),revision=f.db.sqlite.prepare("SELECT revision FROM coach_subject_versions WHERE user_id='owner'").get()?.revision??0;
    const response=await app.fetch(new Request('https://app.peakfade.com/api/occurrences/'+NEXT,{method:'PUT',headers:{'Content-Type':'application/json','X-Peakfade-Context':context,'X-Peakfade-Request':crypto.randomUUID(),'X-Peakfade-Link-Version':'1','X-Peakfade-Revision':String(revision)},body:JSON.stringify(body)}),{DB:f.db});
    assert.ok([403,404].includes(response.status),String(response.status));assert.deepEqual(f.db.sqlite.prepare('SELECT * FROM occurrence_overrides').all(),before);
  }
});

test('early-dose-1 shell and wiring: the version, no new shell file and nothing kept on the device',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);
  for(const file of ['../public/app.js','../public/lib/due.js','../public/lib/due-ui.js','../public/lib/jab-controller.js'])assert.doesNotMatch(readFileSync(new URL(file,import.meta.url),'utf8'),/kept-doses|KEPT_DOSES/,file);
  assert.doesNotMatch(readFileSync(new URL('../public/lib/due-ui.js',import.meta.url),'utf8'),/fetch\(|[lL]ocalStorage|deviceStorage|sessionStorage|document\.cookie/);
});
test('early-dose-1 review pages: one h1, no script, form or vh units, the states asked for and the graph before and after',()=>{
  const read=name=>readFileSync(new URL(`../../previews/${name}.html`,import.meta.url),'utf8');
  assert.deepEqual(EARLY_DOSE_PAGES,['01-log-dose-early','02-overview-question','03-overview-linked','04-overview-question-dark','05-log-dose-choice','06-log-dose-choice-dark','07-history-no-answer']);
  assert.deepEqual(['2026-11-27','2026-12-04','2026-12-11','2026-12-18','2026-12-25'].map(d=>new Date(d).getUTCDay()),[5,5,5,5,5]);
  const pages=EARLY_DOSE_PAGES.map((name,i)=>{
    const html=read(name);assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.ok(html.includes(`<html lang="en" data-theme="${[3,5].includes(i)?'dark':'light'}">`),name);assert.ok(html.includes('--preview-width:1440px'),'fills the window it is looked at in');
    assert.doesNotMatch(html,/<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    const body=html.split('<body>')[1],ids=[...body.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name+' duplicate id');
    assert.match(body,/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · Fri 25 Dec 2026, (?:14:3[47]|20:30) · /);return body;
  });
  const early=page=>section(page,'early-title'),plannedAt17=page=>(page.match(/<title>Planned: Tirzepatide, 5.mg, 25 Dec 2026, 17:00/g)??[]).length;
  assert.match(pages[0],/<h2 id="dialog-title">Log dose<\/h2>[\s\S]*name="time" type="time" required value="14:34"[\s\S]*name="planned_dose"[^>]* checked><span>This is my planned dose for Fri 25 Dec · 17:00</);
  for(const page of [pages[1],pages[3]]){assert.match(early(page),/14:34\. Was that it\?[\s\S]*Yes, that was it[\s\S]*No, keep the planned dose/);assert.equal(plannedAt17(page),3,'before answering, each width’s graph still has the 17:00 dose');}
  assert.match(early(pages[2]),/Tirzepatide · Logged · 14:34[\s\S]*Undo/);assert.doesNotMatch(early(pages[2]),/Was that it/);assert.equal(plannedAt17(pages[2]),0,'after Yes it is gone from the graph');
  assert.match(section(pages[3],'due-title'),/Did you take it\?[\s\S]*Rybelsus[\s\S]*Taken[\s\S]*Not taken/);for(const page of pages.slice(0,3))assert.equal(section(page,'due-title'),'');
  for(const [page,time,first,second] of [[pages[4],'20:30','Fri 25 Dec · 08:00','Sat 26 Dec · 08:00'],[pages[5],'14:34','Fri 18 Dec · 17:00','Fri 25 Dec · 17:00']]){
    const field=page.match(/<fieldset id="planned-dose-field"[\s\S]*?<\/fieldset>/)[0];assert.ok(page.includes(`name="time" type="time" required value="${time}"`));assert.match(field,/<legend>Which planned dose is this\?<\/legend>/);
    assert.deepEqual([...field.matchAll(/<input type="radio" name="planned_dose" value="([^"]*)"[^>]*?( checked)?><span>([^<]+)<\/span>/g)].map(m=>[m[3],!!m[2],m[1]!=='']),[[first,false,true],[second,false,true],['None of these',true,false]]);
    assert.equal((page.match(/name="planned_dose"/g)??[]).length,3);assert.doesNotMatch(page,/This is my planned dose/);
  }
  const [no,linked,...more]=articles(pages[6]);assert.deepEqual(more,[]);assert.match(pages[6],/<h2>Change history<\/h2>/);assert.equal((pages[6].match(/<details open>/g)??[]).length,2);
  assert.equal(no,'Planned dose · Kept Tirzepatide, 25 Dec 2026, 17:00 was kept. The logged dose of 25 Dec 2026, 14:34 was not this one. 25 Dec 2026, 14:37 Change details Kept via Claude · 25 Dec 2026, 14:37 Planned time 25 Dec 2026, 17:00 Logged dose that was not this one Tirzepatide 5 mg, 25 Dec 2026, 14:34');
  assert.match(linked,/^Planned dose · Created Tirzepatide, 18 Dec 2026 .*Created via Claude · .* Linked dose Tirzepatide 2\.5 mg, 18 Dec 2026, 17:02$/);
});
