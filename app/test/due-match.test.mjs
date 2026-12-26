import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { matchingJab, matchLimit, dueOccurrences } from '../public/lib/due.js';
import { i18nOf } from '../public/lib/i18n/labels.js';
import * as sessionUI from '../public/lib/session.js';
import { renderDueCard } from '../public/lib/due-ui.js';
import { renderJabForm, renderJabSite, renderJabPain } from '../public/lib/render.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as logsUI from '../public/lib/logs-ui.js';
import { medicationUnit, customDoseUnit } from '../public/lib/catalog.js';
import { updateDoseLabels } from '../public/lib/medication-ui.js';
import { parseDecimal } from '../public/lib/decimal.js';
import { DAY } from '../public/lib/engine.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { waitingModel } from '../server/api-read-data.js';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';
import { writeFixture } from './api-write-fixtures.mjs';
import { plannerFixture, withLogs, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { undoRound5Part2a } from './round5-2a-words.mjs';
import { undoZoneNames } from './zone-short-words.mjs';
import { DUE_MATCH_NOW, DUE_MATCH_CUTOFF, DUE_MATCH_PAGES, dueMatchFixture, addDoseFields } from '../scripts/due-match-previews.mjs';

// 404a (due-match-1). scripts/due-match-previews.mjs holds the real case with made-up ids:
// a weekly Mounjaro plan on Fridays at 17:00 Copenhagen time from Fri 20 Nov 2026 (taken
// and linked), edited on Thu 26 Nov at 20:15 into a new revision whose first dose is
// Fri 27 Nov, with unlinked doses on 1, 7 and 13 Nov; seen on Fri 27 Nov at 17:02.
const NEW='sample-weekly-plan-2:2026-11-27',PLANNED='2026-11-27T16:00:00.000Z';
const probe=(data,at,id='probe')=>({...data.jabs[0],id,occurred_at:new Date(at).toISOString(),dose:5});

test('404a real case: the new revision’s first dose offers no dose from two weeks back; one 2 minutes after it matches',()=>{
  const data=dueMatchFixture(),due=dueOccurrences(data,DUE_MATCH_NOW);
  assert.deepEqual(due.map(o=>o.id),[NEW]);assert.equal(due[0].scheduled_at,PLANNED);
  assert.equal(matchingJab(data,due[0],DUE_MATCH_NOW),null,'Fri 13 Nov 14:50 is two weeks back');
  const card=renderDueCard(data,{now:DUE_MATCH_NOW});
  assert.doesNotMatch(card,/You logged one|Yes, that was it|data-due-jab/);assert.match(card,/data-due-action="taken">Taken</);
  assert.equal(waitingModel(data,DUE_MATCH_NOW)[0].matching_dose,null,'API and MCP waiting doses');
  data.jabs.unshift(probe(data,Date.parse('2026-11-27T16:02:00Z'),'sample-nov-27'));
  assert.equal(matchingJab(data,due[0],DUE_MATCH_NOW)?.id,'sample-nov-27');
  assert.match(renderDueCard(data,{now:DUE_MATCH_NOW}),/You logged one Fri 27 Nov · 17:02\. Was that it\?[\s\S]*>Yes, that was it</);
  assert.equal(waitingModel(data,DUE_MATCH_NOW)[0].matching_dose.id,'sample-nov-27');
});
test('404a: the plan chain’s first dose (Fri 20 Nov) is not offered the doses logged before the plan',()=>{
  const data=dueMatchFixture(),at=Date.parse('2026-11-20T16:10:00Z');
  data.occurrence_overrides=[];data.jabs=data.jabs.filter(j=>j.id!=='sample-nov-20');
  const [o]=dueOccurrences(data,at);assert.equal(o.id,'sample-weekly-plan:2026-11-20');
  assert.equal(matchingJab(data,o,at),null,'1, 7 and 13 Nov');
  data.jabs.unshift(probe(data,Date.parse('2026-11-20T16:05:00Z')));assert.equal(matchingJab(data,o,at)?.id,'probe');
});
test('404a: neighbours include a dose the replaced revision keeps past its end (391a)',()=>{
  // The 20 Nov dose was missed and moved to Sat 28 Nov 10:00 before the edit; the replaced revision keeps it.
  const data=dueMatchFixture(),at=Date.parse('2026-11-28T07:30:00Z');
  data.jabs=data.jabs.filter(j=>j.id!=='sample-nov-20');
  data.occurrence_overrides=[{plan_id:'sample-weekly-plan',original_date:'2026-11-20',scheduled_at:'2026-11-28T09:00:00.000Z',status:'planned',logged_jab_id:null}];
  const o=dueOccurrences(data,at).find(o=>o.id===NEW);assert.ok(o);
  data.jabs=[probe(data,Date.parse('2026-11-28T07:00:00Z'))];assert.equal(matchingJab(data,o,at),null,'Sat 08:00 is nearer the kept 10:00 dose');
  data.jabs=[probe(data,Date.parse('2026-11-27T18:00:00Z'))];assert.equal(matchingJab(data,o,at)?.id,'probe');
});
test('404a: a slot still due on the replaced revision has the new revision’s first dose as its neighbour',()=>{
  const data=dueMatchFixture(),cutoff='2026-11-22T11:00:00.000Z',at=Date.parse('2026-11-23T17:00:00Z');
  data.plans[0].valid_until_at=cutoff;Object.assign(data.plans[1],{valid_from_at:cutoff,start_date:'2026-11-23'});
  data.occurrence_overrides=[];data.jabs=[probe(data,Date.parse('2026-11-22T18:00:00Z'))];
  const due=dueOccurrences(data,at);assert.deepEqual(due.map(o=>o.id),['sample-weekly-plan:2026-11-20','sample-weekly-plan-2:2026-11-23']);
  assert.equal(matchingJab(data,due[0],at),null,'Sun 22 Nov 19:00 is nearer Mon 23 Nov 17:00');
  assert.equal(matchingJab(data,due[1],at)?.id,'probe');
});
test('404a: a slot the new revision owns is not counted again from the revision it replaced',()=>{
  // A 27 Nov move is held by both revisions: 390a copies it, the replaced revision keeps its own row.
  const data=dueMatchFixture(),move={original_date:'2026-11-27',scheduled_at:'2026-11-27T16:10:00.000Z',status:'planned',logged_jab_id:null},at=Date.parse('2026-11-27T16:20:00Z');
  data.occurrence_overrides.push({plan_id:'sample-weekly-plan',...move},{plan_id:'sample-weekly-plan-2',...move});
  const [o]=dueOccurrences(data,at);assert.equal(o.id,NEW);assert.equal(o.scheduled_at,move.scheduled_at);
  data.jabs=[probe(data,Date.parse('2026-11-27T16:12:00Z'))];assert.equal(matchingJab(data,o,at)?.id,'probe');
  // Unmoved, the replaced revision's own 17:00 slot on 27 Nov (after its cutoff) is no neighbour either.
  data.occurrence_overrides=data.occurrence_overrides.filter(v=>v.original_date!=='2026-11-27');
  const [plain]=dueOccurrences(data,at);data.jabs=[probe(data,Date.parse('2026-11-27T16:01:00Z'))];assert.equal(matchingJab(data,plain,at)?.id,'probe');
});

const NEW_PLAN_NOW=Date.parse('2026-11-27T16:30:00Z');
function brandNew(rule,extra={}) {
  const data=dueMatchFixture();
  data.plans=[{...data.plans[1],id:'sample-new-plan',replaces_id:null,valid_from_at:null,valid_until_at:null,start_date:'2026-11-27',rule,...extra}];
  data.occurrence_overrides=[];return data;
}
test('404a: a brand-new plan’s first dose offers older doses only within half its spacing, the limit itself excluded',()=>{
  for(const [rule,extra,days] of [['interval',{interval_days:7},3.5],['interval',{interval_days:1},.5],['weekdays',{weekdays:[5]},3.5],['weekdays',{weekdays:[1,5]},1.5],['weekdays',{weekdays:[0,2,5]},1],
    ['single',{dates:['2026-11-27']},3],['single',{dates:['2026-11-27','2026-11-29']},1],['single',{dates:['2026-11-27','2026-12-11']},3]]){
    const data=brandNew(rule,extra),[o]=dueOccurrences(data,NEW_PLAN_NOW),name=rule+' '+JSON.stringify(extra),older=data.jabs;
    assert.equal(o.id,'sample-new-plan:2026-11-27',name);assert.equal(matchLimit(data,o),days*DAY,name);
    assert.equal(matchingJab(data,o,NEW_PLAN_NOW),null,name+': 1, 7, 13 and 20 Nov');
    // Both sides of the slot; the clock is at least at the dose, and the slot is still due.
    for(const [offset,expected] of [[-days*DAY,null],[-days*DAY+1,'probe'],[2*60000,'probe'],[days*DAY-1,'probe'],[days*DAY,null]]){
      data.jabs=[...older,probe({jabs:older},o.at+offset)];
      assert.equal(matchingJab(data,o,Math.max(NEW_PLAN_NOW,o.at+offset))?.id??null,expected,name+' '+offset);
    }
  }
  // Weekday spacing is the nearer gap either way: Mon in a Mon/Fri plan is 3 days after Fri.
  assert.equal(matchLimit(brandNew('weekdays',{weekdays:[1,5]}),{plan_id:'sample-new-plan',original_date:'2026-11-30'}),1.5*DAY);
  assert.equal(matchLimit(brandNew('interval',{interval_days:7}),{plan_id:'unknown',original_date:'2026-11-27'}),0);
});
test('404a: the limit is elapsed time in 24-hour days, also across a clock change',()=>{
  const data=brandNew('interval',{interval_days:7,start_date:'2026-10-26'}),now=Date.parse('2026-10-26T16:30:00Z'),[o]=dueOccurrences(data,now);
  assert.equal(o.scheduled_at,'2026-10-26T16:00:00.000Z');
  data.jabs=[probe(data,o.at-3.5*DAY)];assert.equal(matchingJab(data,o,now),null,'Fri 23 Oct 06:00 summer time');
  data.jabs=[probe(data,o.at-3.5*DAY+1)];assert.equal(matchingJab(data,o,now)?.id,'probe');
});

// The real case through the app's own routes, with the clock moved on.
const PLAN={medication_id:'mounjaro',rule:'interval',interval_days:7,local_time:'17:00',timezone:'Europe/Copenhagen',start_date:'2026-11-20',dose:2.5};
const dose=(at,amount=2.5)=>({medication_id:'mounjaro',occurred_at:at,timezone:'Europe/Copenhagen',dose:amount,site_id:'site-1',notes:''});
async function realCase(t,{keep=false}={}) {
  const DB=database();t.after(()=>DB.close());let clock=Date.parse('2026-11-19T10:00:00Z');
  const app=createApp({authenticate:async()=>({email:'due-match@example.test',verified:true}),now:()=>clock});
  const call=async(path,method='GET',body)=>{
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{DB});
    return {status:response.status,data:await response.json()};
  };
  const link=(slot,jab,scheduled)=>call(`occurrences/${slot}`,'PUT',{action:'link',jab_id:jab,scheduled_at:scheduled});
  const first=(await call('plans','POST',PLAN)).data,ids={},firstSlot=first.id+':2026-11-20';
  clock=Date.parse('2026-11-20T16:10:00Z');
  for(const [day,time] of [['01','09:30'],['07','10:15'],['13','13:50'],['20','16:05']])ids[day]=(await call('jabs','POST',dose(`2026-11-${day}T${time}:00.000Z`))).data.id;
  if(keep)assert.equal((await call(`occurrences/${firstSlot}`,'PUT',{action:'move',date:'2026-11-28',time:'10:00'})).status,200);
  else{
    const early=await link(firstSlot,ids['13'],'2026-11-20T16:00:00.000Z');
    assert.equal(early.status,409,'13 Nov is a week before the plan chain’s first dose');assert.equal(early.data.error,'Plan changed. Reload before saving.');
    assert.equal((await link(firstSlot,ids['20'],'2026-11-20T16:00:00.000Z')).status,200);
  }
  clock=Date.parse(DUE_MATCH_CUTOFF);
  const second=(await call('plans/'+first.id,'PUT',{plan:{...PLAN,dose:5}})).data;
  assert.equal(second.replaces_id,first.id);assert.equal(second.valid_from_at,DUE_MATCH_CUTOFF);
  clock=DUE_MATCH_NOW;
  return {DB,call,link,ids,first,second,slot:second.id+':2026-11-27',set clock(value){clock=value;}};
}
const tables=h=>({jabs:h.DB.sqlite.prepare('SELECT * FROM jabs ORDER BY id').all(),overrides:h.DB.sqlite.prepare('SELECT * FROM occurrence_overrides ORDER BY plan_id,original_date').all()});
test('404a server link: the real case refuses the 13 Nov dose for 27 Nov and links one logged at 17:02',async t=>{
  const h=await realCase(t),boot=(await h.call('bootstrap')).data,[o]=dueOccurrences(boot,DUE_MATCH_NOW);
  assert.equal(o.id,h.slot);assert.equal(matchingJab(boot,o,DUE_MATCH_NOW),null);
  const refused=await h.link(h.slot,h.ids['13'],PLANNED);assert.equal(refused.status,409);assert.equal(refused.data.error,'Plan changed. Reload before saving.');
  const id=(await h.call('jabs','POST',dose('2026-11-27T16:02:00.000Z',5))).data.id;
  assert.equal((await h.link(h.slot,id,PLANNED)).status,200);
  const after=(await h.call('occurrences/'+h.slot)).data;assert.equal(after.status,'done');assert.equal(after.logged_jab_id,id);
});
test('404a server link sees the dose the replaced revision keeps past its end (391a), as the app does',async t=>{
  const h=await realCase(t,{keep:true}),kept=h.first.id+':2026-11-20';h.clock=Date.parse('2026-11-28T09:30:00Z');
  const early=(await h.call('jabs','POST',dose('2026-11-28T07:00:00.000Z',5))).data.id;
  assert.equal((await h.link(h.slot,early,PLANNED)).status,409,'Sat 08:00 is nearer the kept 10:00 dose than Fri 17:00');
  assert.equal((await h.link(kept,early,'2026-11-28T09:00:00.000Z')).status,200,'the kept dose itself is a slot the server sees');
  assert.equal((await h.call('occurrences/'+kept)).data.logged_jab_id,early);
});
test('404a API and MCP: a dose 5 days before a plan’s first dose is no longer its matching dose',async t=>{
  const f=writeFixture(t);f.db.sqlite.prepare("UPDATE jabs SET occurred_at='2026-11-11T08:00:00.000Z' WHERE id='dose'").run();
  const k=await f.key('owner',{can_write:true}),path='waiting-doses/plan:2026-11-16/answer';
  const read=await f.call('/v1/subjects/self/waiting-doses',k.key);assert.equal(read.status,200);
  assert.deepEqual(read.body.data.map(row=>[row.id,row.matching_dose]),[['plan:2026-11-16',null]]);
  const linked=await f.save(k.key,path,{answer:'taken',existing_dose_id:'dose'},{token:await f.version(k.key)});
  assert.equal(linked.status,409);assert.match(JSON.stringify(linked.body),/dose_match_changed/);
  const logged=await f.save(k.key,path,{answer:'taken',site_id:'site'},{token:await f.version(k.key)});assert.equal(logged.status,200,JSON.stringify(logged.body));
});

test('404a Add dose: one checkbox only for exactly one due slot of the chosen medicine, ticked within the limit',()=>{
  const data=dueMatchFixture(),now=DUE_MATCH_NOW,state=fields=>{const dose=jabController.plannedDose(data,fields,now);return dose&&[dose.o.id,dose.checked];};
  assert.deepEqual(state(addDoseFields('2026-11-27','17:02')),[NEW,true]);
  assert.deepEqual(state(addDoseFields('2026-11-23','09:00')),[NEW,false],'4 days 8 hours before');
  assert.deepEqual(state(addDoseFields('2026-11-24','05:00')),[NEW,false],'exactly 3.5 days before');
  assert.deepEqual(state(addDoseFields('2026-11-24','05:01')),[NEW,true]);
  assert.deepEqual(state(addDoseFields('2026-11-27','')),[NEW,false],'no time entered yet');
  // 438a: up to an hour ahead is a logged dose, so the checkbox keeps its rules; later Log dose refuses the time.
  assert.deepEqual(state(addDoseFields('2026-11-27','17:30')),[NEW,true],'27.5 minutes ahead');
  assert.deepEqual(state(addDoseFields('2026-11-27','18:02')),[NEW,true],'59.5 minutes ahead');
  assert.equal(state(addDoseFields('2026-11-27','18:03')),null,'60.5 minutes ahead: a time Log dose refuses');
  assert.equal(state({...addDoseFields('2026-11-27','17:02'),repeat_days:'7'}),null,'Repeat filled');
  assert.equal(state({...addDoseFields('2026-11-27','17:02'),medication_id:'ozempic'}),null,'no due slot for that medicine');
  const dose=jabController.plannedDose(data,addDoseFields('2026-11-27','17:02'),now),html=jabController.plannedDoseHTML(data,dose,now);
  assert.match(html,/^<label class="supply-jab-choice" id="planned-dose-field" data-planned-key="[^"]+"><input type="checkbox" name="planned_dose" value="sample-weekly-plan-2:2026-11-27" data-scheduled-at="2026-11-27T16:00:00\.000Z" checked><span>This is my planned dose for Fri 27 Nov · 17:00<\/span><\/label>$/);
  assert.match(jabController.plannedDoseHTML({...data,settings:{...data.settings,time_format:'12'}},dose,now),/for Fri 27 Nov · 5:00 pm</);
  // Two due slots of the medicine: the card handles them, so there is no checkbox.
  data.plans.push({...data.plans[1],id:'sample-extra-plan',replaces_id:null,valid_from_at:null,rule:'single',dates:['2026-11-26'],start_date:'2026-11-26',local_time:'09:00'});
  assert.equal(dueOccurrences(data,now).filter(o=>o.medication_id==='mounjaro').length,2);
  assert.equal(state(addDoseFields('2026-11-27','17:02')),null);
});

// Log dose (Add dose until 440a) as app.js opens and saves it (openJab), against the real routes above.
const element=()=>({handlers:{},dataset:{},hidden:false,disabled:false,innerHTML:'',textContent:'',addEventListener(type,fn){(this.handlers[type]??=[]).push(fn);},async fire(type,event={}){for(const fn of this.handlers[type]??[])await fn(event);}});
class FormDataDouble {
  constructor(form){this.values=[...Object.entries(form.values),...form.planned()];}
  getAll(key){return this.values.filter(([k])=>k===key).map(([,v])=>v);}
  [Symbol.iterator](){return this.values[Symbol.iterator]();}
}
const FILLED={date:'2026-11-27',time:'17:02',timezone:'Europe/Copenhagen',medication_id:'mounjaro',dose:'5',site_id:'site-1',notes:'',repeat_days:''};
const ADD_JAB_BODY='{"jab":{"occurred_at":"2026-11-27T16:02:00.000Z","timezone":"Europe/Copenhagen","medication_id":"mounjaro","dose":5,"site_id":"site-1","notes":"","pain":null,"vial_id":null},"repeat_days":null}';
async function addDose(h,values,t) {
  const data=(await h.call('bootstrap')).data,state={field:null,added:0},requests=[];
  const decode=text=>text.replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');
  // The planned-dose label as the browser builds it from plannedDoseHTML.
  const build=html=>{
    const attr=name=>decode(html.match(new RegExp(` ${name}="([^"]*)"`))[1]);
    // zone-short-1: the words beside the checkbox can be written again on their own.
    const span={textContent:decode(html.match(/<span>([^<]*)<\/span>/)[1])};
    return {html,span,dataset:{plannedKey:attr('data-planned-key')},box:{value:attr('value'),checked:/ checked>/.test(html),dataset:{scheduledAt:attr('data-scheduled-at')}},
      querySelectorAll:s=>{assert.equal(s,'span');return [span];},remove(){state.field=null;},set outerHTML(next){state.field=build(next);}};
  };
  // 438a: the checkbox goes before Repeat, where the removed planned-dose note was.
  const controls=Object.fromEntries(['[type="submit"]','#jab-error','.repeat-jab','#repeat-plan','[name="medication_id"]','#med-warning','#jab-site-field','#jab-pain-field','#pen-field'].map(k=>[k,element()]));
  controls['.repeat-jab'].insertAdjacentHTML=(position,html)=>{assert.equal(position,'beforebegin');state.added++;state.field=build(html);};
  const form={...element(),values:{...values},planned:()=>state.field?.box.checked?[['planned_dose',state.field.box.value]]:[],querySelectorAll:()=>[],
    querySelector:s=>s==='#planned-dose-field'?state.field:s==='[name="planned_dose"]:checked'?(state.field?.box.checked?state.field.box:null):controls[s]??null};
  const dialog={...element(),showModal(){},close(){this.closed=true;},querySelector:s=>s==='form'?form:controls[s]??element()};
  const old=globalThis.FormData;globalThis.FormData=FormDataDouble;t.after(()=>{globalThis.FormData=old;});
  const context=createContext({viewer:{followed:false,interactive:true},dataGeneration:0,deletionComplete:false,data,dialogRoot:{innerHTML:'',contains:()=>true},document:{querySelector:()=>dialog},
    Date:class extends Date{static now(){return DUE_MATCH_NOW;}},renderJabForm,renderJabSite,renderJabPain,updateDoseLabels,medicationUnit,customDoseUnit,logsUI,parseDecimal,FormData:FormDataDouble,
    jabController:{...jabController,bindSiteManagement(){},bindSupplyManagement(){}},entryTime:{...entryTime,bindTimeFields(){}},
    api:async(path,method='GET',body)=>{
      requests.push([path,method,body===undefined?undefined:JSON.stringify(body)]);
      const result=await h.call(path,method,body);if(result.status>=400)throw Object.assign(new Error(result.data.error),{status:result.status});return result.data;
    },
    load:async()=>{context.data=(await h.call('bootstrap')).data;},message(){},session:{status:'ready'},setInterval(){},clearInterval(){},location:{hash:'#overview'},confirm:()=>true,i18nOf,sessionUI});
  const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8'),start=source.indexOf('function openJab('),end=source.indexOf('\nfunction ',start+1);
  runInContext(source.slice(start,end),context);runInContext('openJab()',context);
  return {state,form,dialog,controls,med:controls['[name="medication_id"]'],writes:()=>requests.filter(r=>r[1]!=='GET'),
    async change(fields,type='input'){Object.assign(form.values,fields);if(fields.medication_id)await controls['[name="medication_id"]'].fire('change',{target:{value:fields.medication_id}});await form.fire(type);},
    submit:()=>form.fire('submit',{preventDefault(){},currentTarget:form})};
}
test('404a Add dose: the checkbox follows the medicine, time and Repeat, and keeps the person’s choice otherwise',async t=>{
  const h=await realCase(t),d=await addDose(h,{...FILLED,time:''},t);
  assert.equal(d.state.added,1);assert.equal(d.state.field.box.checked,false,'no time entered yet');
  assert.match(d.state.field.html,/<span>This is my planned dose for Fri 27 Nov · 17:00<\/span>/);
  await d.change({time:'17:02'});assert.equal(d.state.field.box.checked,true);
  d.state.field.box.checked=false;await d.change({notes:'After lunch'});assert.equal(d.state.field.box.checked,false,'an unrelated change keeps the choice');
  await d.change({time:'17:01'});assert.equal(d.state.field.box.checked,true,'a new time sets the default again');
  await d.change({repeat_days:'7'});assert.equal(d.state.field,null,'hidden with Repeat');
  await d.change({repeat_days:''});assert.equal(d.state.field.box.checked,true);
  await d.change({time:'17:30'});assert.equal(d.state.field.box.checked,true,'27.5 minutes ahead is a logged dose (438a)');
  await d.change({time:'18:03'});assert.equal(d.state.field,null,'hidden for a time Log dose refuses (438a)');
  await d.change({time:'17:02',medication_id:'ozempic'},'change');assert.equal(d.state.field,null,'no due slot for Ozempic');
  await d.change({medication_id:'mounjaro'},'change');assert.equal(d.state.field.box.checked,true);
  await d.change({date:'2026-11-23',time:'09:00'});assert.equal(d.state.field.box.checked,false,'outside the limit');
  assert.equal(d.state.added,3,'added at open, after Repeat and after Ozempic; other changes replace it');assert.deepEqual(d.writes(),[]);
});
test('404a Add dose ticked: one write logs the dose and links it to the slot; the card no longer lists it',async t=>{
  const h=await realCase(t),d=await addDose(h,FILLED,t),batches=[],batch=h.DB.batch.bind(h.DB);
  assert.equal(d.state.field.box.checked,true);
  h.DB.batch=async statements=>{batches.push(statements.map(s=>s.sql));return batch(statements);};
  await d.submit();
  assert.equal(d.controls['#jab-error'].textContent,'');assert.equal(d.dialog.closed,true);
  assert.deepEqual(d.writes(),[[`occurrences/${h.slot}`,'POST',JSON.stringify({jab:JSON.parse(ADD_JAB_BODY).jab,scheduled_at:PLANNED})]]);
  const writes=batches.filter(sqls=>sqls.some(sql=>sql.startsWith('INSERT INTO jabs')));
  assert.equal(writes.length,1);assert.ok(writes[0].some(sql=>sql.startsWith('INSERT INTO occurrence_overrides')),'the link is in the same batch');
  const boot=(await h.call('bootstrap')).data,o=(await h.call('occurrences/'+h.slot)).data,jab=boot.jabs.find(j=>j.occurred_at==='2026-11-27T16:02:00.000Z');
  assert.equal(o.status,'done');assert.equal(o.logged_jab_id,jab.id);assert.equal(jab.dose,5);
  assert.deepEqual(dueOccurrences(boot,DUE_MATCH_NOW),[]);assert.equal(renderDueCard(boot,{now:DUE_MATCH_NOW}),'');
});
test('404a Add dose ticked writes the rows Taken writes, keeping a moved time',async t=>{
  for(const moved of [false,true]){
    const rows=[];
    for(const kind of ['taken','add dose']){
      const h=await realCase(t);
      if(moved)assert.equal((await h.call(`occurrences/${h.slot}`,'PUT',{action:'move',date:'2026-11-27',time:'16:45'})).status,200);
      const shown=(await h.call('occurrences/'+h.slot)).data.scheduled_at,jab=dose('2026-11-27T16:02:00.000Z',5);
      const saved=await h.call('occurrences/'+h.slot,'POST',kind==='taken'?{jab}:{jab,scheduled_at:shown});assert.equal(saved.status,201,kind);
      // Ids are random per database: name each dose by its time, the new one "new", each revision by its role.
      const {jabs,overrides}=tables(h),id=saved.data.logged_jab_id,label=new Map(jabs.map(j=>[j.id,j.id===id?'new':j.occurred_at]));
      rows.push({jabs:jabs.map(({id:own,user_id,...row})=>({...row,id:label.get(own)})).sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)),
        overrides:overrides.map(({plan_id,user_id,...row})=>({...row,plan:plan_id===h.second.id?'new revision':'replaced',logged_jab_id:label.get(row.logged_jab_id)??null}))
          .sort((a,b)=>(a.plan+a.original_date).localeCompare(b.plan+b.original_date))});
    }
    assert.deepEqual(rows[1],rows[0],moved?'moved':'plain');
    assert.deepEqual(rows[0].overrides.find(o=>o.plan==='new revision'),{original_date:'2026-11-27',scheduled_at:moved?'2026-11-27T15:45:00.000Z':null,status:'done',plan:'new revision',logged_jab_id:'new'});
  }
});
test('404a Add dose unticked saves an unlinked dose with the plan-tidy-1 request',async t=>{
  const h=await realCase(t),d=await addDose(h,FILLED,t);d.state.field.box.checked=false;await d.submit();
  assert.deepEqual(d.writes(),[['add-jab','POST',ADD_JAB_BODY]]);assert.equal(d.dialog.closed,true);
  const o=(await h.call('occurrences/'+h.slot)).data;assert.equal(o.status,'planned');assert.equal(o.logged_jab_id,null);
  const boot=(await h.call('bootstrap')).data,[due]=dueOccurrences(boot,DUE_MATCH_NOW);
  assert.equal(due.id,h.slot);assert.equal(matchingJab(boot,due,DUE_MATCH_NOW)?.occurred_at,'2026-11-27T16:02:00.000Z','the card then offers it');
});
for(const [name,change] of [
  ['moved',h=>h.call(`occurrences/${h.slot}`,'PUT',{action:'move',date:'2026-11-27',time:'16:45'})],
  ['skipped',h=>h.call(`occurrences/${h.slot}`,'PUT',{action:'skip'})],
  ['linked to another dose',h=>h.call(`occurrences/${h.slot}`,'POST',{jab:dose('2026-11-27T16:01:00.000Z',5)})],
])test('404a Add dose ticked fails with the reload message and saves nothing when the slot was '+name,async t=>{
  const h=await realCase(t),d=await addDose(h,FILLED,t);assert.equal(d.state.field.box.checked,true);
  await change(h);const before=tables(h);await d.submit();
  assert.equal(d.controls['#jab-error'].textContent,'Plan changed. Reload before saving.');assert.notEqual(d.dialog.closed,true);
  assert.equal(d.writes().length,1);assert.deepEqual(tables(h),before);
});
for(const [name,sql,args] of [
  ['a skip',"INSERT INTO occurrence_overrides SELECT user_id,id,'2026-11-27',NULL,'skipped',NULL FROM plans WHERE id=?",h=>[h.second.id]],
  ['a link',"INSERT INTO occurrence_overrides SELECT user_id,id,'2026-11-27',NULL,'done',? FROM plans WHERE id=?",h=>[h.ids['13'],h.second.id]],
  ['the revision ending','UPDATE plans SET valid_until_at=? WHERE id=?',h=>['2026-11-27T16:01:00.000Z',h.second.id]],
])test('404a Add dose ticked: '+name+' between the read and the write aborts the whole batch',async t=>{
  const h=await realCase(t),batch=h.DB.batch.bind(h.DB);let injected=false,before;
  h.DB.batch=async statements=>{
    if(!injected&&statements.some(s=>s.sql.startsWith('INSERT INTO jabs'))){injected=true;h.DB.sqlite.prepare(sql).run(...args(h));before=tables(h);}
    return batch(statements);
  };
  const result=await h.call(`occurrences/${h.slot}`,'POST',{jab:dose('2026-11-27T16:02:00.000Z',5),scheduled_at:PLANNED});
  assert.equal(injected,true);assert.equal(result.status,409);assert.equal(result.data.error,'Plan changed. Reload before saving.');
  assert.deepEqual(tables(h),before);
});
test('404a the occurrence POST checks the planned time it is given; without one it is unchanged',async t=>{
  const h=await realCase(t),path='occurrences/'+h.slot,jab=dose('2026-11-27T16:02:00.000Z',5);
  assert.equal((await h.call(path,'POST',{jab,scheduled_at:16})).status,400);
  assert.equal((await h.call(path,'POST',{jab,scheduled_at:PLANNED,extra:true})).status,400);
  assert.equal((await h.call(path,'POST',{jab,scheduled_at:'2026-11-27T16:30:00.000Z'})).data.error,'Plan changed. Reload before saving.');
  assert.equal((await h.call('occurrences/'+h.second.id+':2026-12-04','POST',{jab,scheduled_at:'2026-12-04T16:00:00.000Z'})).status,201,'any planned slot, as Taken');
  assert.equal((await h.call('occurrences/'+h.second.id+':2026-12-04','POST',{jab})).data.error,'This occurrence is already linked. Edit its logged dose.');
});
test('404a an ordinary Log dose with no due slot keeps the plan-tidy-1 markup, apart from 438a and 440a, and the request byte for byte',async t=>{
  const hash=text=>createHash('sha256').update(text).digest('hex');
  // sha256 of renderJabForm from the plan-tidy-1 baseline for the same two fixtures. 440a renames the
  // dialog and 438a removes the hidden planned-dose note; undoing exactly those two gives the baseline bytes.
  // dose-prefill-1 (456b) also fills the person's last amount for the medicine, with that amount's vial line;
  // undoing that as well still gives the plan-tidy-1 bytes.
  // dose-options-1 (484) makes the site optional; undoing exactly that as well still gives them.
  const OPTIONAL_SITE='<label>Injection site <span class="muted">optional</span><select name="site_id"><option value="" selected>No site</option>';
  // site-guide-1 adds "Where is this?" before Manage sites; undoing exactly that as well still gives them.
  const SITE_GUIDE='<a href="#sources/injection-sites" data-site-guide>Where is this?</a><span aria-hidden="true"> · </span>';
  // dose-enable-1: with the switch on the medicine select also lists CagriSema and Glemway; undoing exactly those two
  // options as well still gives them.
  const PRODUCTS=['<option value="cagrisema">CagriSema</option>','<option value="glemway">Glemway</option>'];
  const baseline=(html,amount,vialLine=null)=>{
    for(const option of PRODUCTS){assert.equal(html.split(option).length,2,option);html=html.replace(option,'');}
    assert.equal(html.split(SITE_GUIDE).length,2);html=html.replace(SITE_GUIDE,'');
    assert.equal(html.split(OPTIONAL_SITE).length,2);html=html.replace(OPTIONAL_SITE,'<label>Injection site<select name="site_id" required><option value="" selected>Choose site</option>');
    for(const part of ['<h2 id="dialog-title">Log dose</h2>','<div class="repeat-jab">',`name="dose" required autocomplete="off" value="${amount}">`,...(vialLine?[`aria-live="polite">${vialLine}</p>`]:[])])assert.equal(html.split(part).length,2,part);
    if(!vialLine)assert.doesNotMatch(html,/data-vial-units[^>]*>[^<]/);
    const before=html.replace('<h2 id="dialog-title">Log dose</h2>','<h2 id="dialog-title">Add dose</h2>').replace('<div class="repeat-jab">','<p id="planned-jab-note" class="fine" hidden>This will be saved as a planned dose.</p><div class="repeat-jab">')
      .replace(`name="dose" required autocomplete="off" value="${amount}">`,'name="dose" required autocomplete="off">');
    return vialLine?before.replace(`aria-live="polite">${vialLine}</p>`,'aria-live="polite" hidden></p>'):before;
  };
  const none=withLogs(plannerFixture());none.plans=[];
  // zone-short-1: undoing exactly the American names in the zone list, whose order is the same, still gives them.
  // Round 5 part 2a: undoing exactly this round's English (medicine, the navel site names) as well still gives them.
  assert.equal(hash(baseline(undoRound5Part2a(undoZoneNames(renderJabForm(none,{now:FIXTURE_NOW}))),'0.8')),'96da11f67ecf1f7c127ae6b74e0fef750280f53a66968fb8207942994ef9d09b');
  const linked=dueMatchFixture();linked.jabs.unshift(probe(linked,Date.parse('2026-11-27T16:02:00Z'),'sample-nov-27'));
  linked.occurrence_overrides.push({plan_id:'sample-weekly-plan-2',original_date:'2026-11-27',scheduled_at:null,status:'done',logged_jab_id:'sample-nov-27'});
  assert.equal(hash(baseline(undoRound5Part2a(undoZoneNames(renderJabForm(linked,{now:DUE_MATCH_NOW}))),'5','≈ 83.3333333333 units (0.83 mL)')),'e4d9e76f172ad6a500d5f78c5c76164bcc41b57ed748098defa53f153c1cadc4');
  assert.equal(jabController.plannedDose(linked,addDoseFields('2026-11-27','17:02'),DUE_MATCH_NOW),null);
  // Live: the slot was already answered, so nothing is added and the request is today's.
  const h=await realCase(t);assert.equal((await h.call('occurrences/'+h.slot,'POST',{jab:dose('2026-11-27T15:58:00.000Z',5)})).status,201);
  const d=await addDose(h,FILLED,t);assert.equal(d.state.added,0);assert.equal(d.state.field,null);
  await d.submit();assert.deepEqual(d.writes(),[['add-jab','POST',ADD_JAB_BODY]]);
});

test('due-match-1 previews: three standalone pages show the card with Taken and Add dose ticked and unticked',()=>{
  const root=new URL('../../previews/',import.meta.url),themes=['light','light','dark'],widths=[390,390,360];
  // 2026 puts the example dates on the weekdays named.
  assert.deepEqual(['2026-11-13','2026-11-20','2026-11-23','2026-11-26','2026-11-27'].map(d=>new Date(d).getUTCDay()),[5,5,1,4,5]);
  const pages=DUE_MATCH_PAGES.map((name,i)=>{
    const html=readFileSync(new URL(name+'.html',root),'utf8');
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.ok(html.includes(`<html lang="en" data-theme="${themes[i]}">`),name);assert.ok(html.includes(`--preview-width:${widths[i]}px`),name);
    assert.doesNotMatch(html,/<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    assert.match(html,/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · \d+ px · Fri 27 Nov 2026, 17:02 · /,name);
    return html.split('<body>')[1];
  });
  // 01: the card for the new revision's first dose offers no earlier dose and keeps Taken.
  const card=pages[0].match(/<section class="panel due-card"[\s\S]*?<\/section>/)[0];
  assert.match(card,/<h3>Mounjaro <span class="muted">· 5.mg<\/span><\/h3><p class="entry-date">Fri 27 Nov · 17:00 · CET<\/p>/);
  assert.doesNotMatch(card,/You logged one|Yes, that was it/);assert.match(card,/class="primary" data-due-id="sample-weekly-plan-2:2026-11-27" data-due-action="taken">Taken</);
  // 02 and 03: Log dose (440a) with the checkbox before Repeat (438a removed the planned-dose note), ticked at 17:02 and unticked on Mon 23 Nov 09:00.
  for(const [i,date,time,checked] of [[1,'2026-11-27','17:02',true],[2,'2026-11-23','09:00',false]]){
    assert.match(pages[i],/<h2 id="dialog-title">Log dose<\/h2>/);assert.doesNotMatch(pages[i],/planned-jab-note|saved as a planned dose/);
    assert.ok(pages[i].includes(`name="date" type="date" required value="${date}"`)&&pages[i].includes(`name="time" type="time" required value="${time}"`),date);
    assert.match(pages[i],new RegExp(`<input type="checkbox" name="planned_dose" value="sample-weekly-plan-2:2026-11-27" data-scheduled-at="2026-11-27T16:00:00\\.000Z"${checked?' checked':''}><span>This is my planned dose for Fri 27 Nov · 17:00</span></label><div class="repeat-jab">`));
    assert.match(pages[i],/<button class="primary full" type="submit">Log dose<\/button>/);
    assert.equal((pages[i].match(/name="planned_dose"/g)??[]).length,1);
  }
});
test('due-match-1 shell: the version is bumped and the changed modules stay in the shell',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');for(const path of ['/lib/due.js','/lib/due-ui.js','/lib/jab-controller.js','/app.js'])assert.ok(SHELL_PATHS.includes(path),path);
});
