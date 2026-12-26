import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';
import { i18nOf } from '../public/lib/i18n/labels.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as logsUI from '../public/lib/logs-ui.js';
import { renderJabForm, renderJabSite, renderJabPain } from '../public/lib/render.js';
import { renderPlanEditor, decimalMark, decimalText } from '../public/lib/planner-ui.js';
import { medicationUnit, customDoseUnit } from '../public/lib/catalog.js';
import { updateDoseLabels } from '../public/lib/medication-ui.js';
import { parseDecimal } from '../public/lib/decimal.js';
import { occurrence as planOccurrence } from '../public/lib/planner.js';
import { dueOccurrences } from '../public/lib/due.js';
import { createDueController, renderDueCard, oralLogPayload } from '../public/lib/due-ui.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { english } from '../public/lib/i18n/translator.js';
import { dueFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { iuFixture } from '../scripts/iu-previews.mjs';
import { plannedOccurrence } from '../scripts/log-dose-previews.mjs';
import { semaglutideFixture, VIAL_ID, SEMA_EDIT_ID } from '../scripts/dose-prefill-previews.mjs';
import { PLANNED_DECIMAL_NOW as NOW, PLANNED_DECIMAL_PAGES, mounjaroFixture, fridaySemaglutideFixture } from '../scripts/planned-decimal-previews.mjs';

// planned-decimal-1 (Daniel 462a). Made-up data from scripts/planned-decimal-previews.mjs,
// seen on Sat 28 Nov 2026 at 14:00 (Europe/Copenhagen, CET). A dose dialog filled from a
// planned dose (Mark as taken, Log as done, Taken and Other time on the card) shows the
// plan's amount with the device's decimal mark, as Edit dose does since dose-prefill-1.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const ZONE='Europe/Copenhagen';
const doseInput=html=>{const all=html.match(/<input[^>]*name="dose"[^>]*>/g);assert.equal(all.length,1);return all[0];};
const doseValue=html=>doseInput(html).match(/\svalue="([^"]*)"/)?.[1]??null;
const label=html=>html.match(/<label>Dose \(([^)]*)\)<input/)[1];
const vialLine=html=>html.match(/<p class="fine" data-vial-units[^>]*>[^<]*<\/p>/)?.[0]??null;
const fieldValue=(html,name)=>html.match(new RegExp(`name="${name}" type="[a-z]+" required value="([^"]*)"`))[1];
const planned=(data,o,locale,now=NOW)=>renderJabForm(data,{occurrence:o,now,locale});

test('462a a planned dose fills the plan\'s amount with the device decimal mark, every digit kept',()=>{
  const data=mounjaroFixture(),o=plannedOccurrence(data,'2026-11-28');assert.equal(o.dose,2.5);
  assert.equal(doseValue(planned(data,o,'da-DK')),'2,5');assert.equal(doseValue(planned(data,o,'en-GB')),'2.5');
  // In the app the locale is the device's: Edit dose's helpers, decimalText with decimalMark().
  assert.equal(doseValue(planned(data,o)),decimalText(2.5,decimalMark()));
  for(const [dose,dot,comma] of [[0.125,'0.125','0,125'],[0.25,'0.25','0,25'],[2.3456789,'2.3456789','2,3456789'],[0.000001,'0.000001','0,000001'],[5,'5','5'],[12,'12','12']]){
    const occurrence={...o,dose};
    assert.equal(doseValue(planned(data,occurrence,'en-GB')),dot,String(dose));assert.equal(doseValue(planned(data,occurrence,'da-DK')),comma,String(dose));
    // The shown text reads back to the same number on save, in either mark.
    for(const text of [dot,comma])assert.equal(parseDecimal(text,{min:.000001}),dose,text);
  }
  // Only the amount follows the mark: the rest of the dialog is the same markup.
  const dot=planned(data,o,'en-GB'),comma=planned(data,o,'da-DK');
  assert.notEqual(comma,dot);assert.equal(comma.replace(doseInput(comma),()=>doseInput(dot)),dot);
  assert.match(doseInput(comma),/^<input type="text" inputmode="decimal" name="dose" required autocomplete="off" value="2,5">$/);
  assert.match(comma,/<h2 id="dialog-title">Log dose<\/h2>[\s\S]*Mark as taken\. Filled from your plan, with the current time/);
});

test('462a an IU medicine\'s planned amount uses the device mark under its own IU label',()=>{
  const {data,plan}=iuFixture(),o={...planOccurrence({...plan,dose:12.5},'2030-03-14',data.occurrence_overrides),site_id:'',notes:''};
  assert.equal(o.dose,12.5);assert.equal(o.dose_unit,'IU');
  for(const [locale,value] of [['en-GB','12.5'],['da-DK','12,5']]){
    const html=planned(data,o,locale,FIXTURE_NOW);assert.equal(label(html),'IU',locale);assert.equal(doseValue(html),value,locale);
  }
  assert.equal(doseValue(planned(data,{...o,dose:250},'da-DK',FIXTURE_NOW)),'250');
});

test('462a catching up an earlier day: the planned time and the plan\'s amount, comma or point, with the vial line unchanged',()=>{
  const data=fridaySemaglutideFixture(),o=plannedOccurrence(data,'2026-11-27');
  assert.deepEqual([o.dose,o.status,new Date(o.at).toISOString()],[0.25,'planned','2026-11-27T17:00:00.000Z']);
  const line='<p class="fine" data-vial-units title="U-100 syringe scale" aria-live="polite">= 10 units (0.1 mL)</p>';
  for(const [locale,value] of [['en-GB','0.25'],['da-DK','0,25']]){
    const html=planned(data,o,locale);
    assert.deepEqual([fieldValue(html,'date'),fieldValue(html,'time'),doseValue(html)],['2026-11-27','18:00',value],locale);
    assert.match(html,/Mark as taken\. Filled from your plan, with the planned time/);
    // 0.25 mg from a 5 mg / 2 mL vial is 0.1 mL, 10 units on a U-100 syringe, whatever the mark.
    assert.equal(vialLine(html),line,locale);assert.match(html,new RegExp(`<option value="${VIAL_ID}" selected>`),locale);
  }
  // The app's refresh reads the comma amount and keeps the same line.
  const output={},dose={value:'0,25'},select={value:VIAL_ID},form={querySelector:key=>({'[data-vial-units]':output,'[name="vial_id"]':select,'[name="dose"]':dose}[key])};
  jabController.refreshVialUnits(form,data);assert.deepEqual([output.textContent,output.hidden],['= 10 units (0.1 mL)',false]);
  // Today's dose of the same plan fills now, with the same amount.
  const today={...o,id:'sample-friday-semaglutide:2026-11-28',at:Date.parse('2026-11-28T18:00:00+01:00')},html=planned(data,today,'da-DK');
  assert.deepEqual([fieldValue(html,'date'),fieldValue(html,'time'),doseValue(html)],['2026-11-28','14:00','0,25']);
});

// openJab as app.js runs it for a planned dose (openJab(null,o)), submitting the fields exactly
// as the form shows them: the amount untouched; only a site is chosen (the plan has none).
// locale stands for the device's.
function openPlanned(t,data,o,{locale,due=false,reply=async()=>({logged_jab_id:'new'})}={}) {
  const requests=[],render=(d,options)=>renderJabForm(d,{...options,locale}),html=render(data,{occurrence:o,now:NOW});
  const values={date:fieldValue(html,'date'),time:fieldValue(html,'time'),timezone:o.timezone??ZONE,fold:'reject',medication_id:o.medication_id,dose:doseValue(html),site_id:'site-1',notes:o.notes??'',vial_id:''};
  const node=(extra={})=>({hidden:false,disabled:false,textContent:'',innerHTML:'',dataset:{},attributes:{},listeners:{},
    setAttribute(k,v){this.attributes[k]=String(v);},getAttribute(k){return this.attributes[k]??null;},removeAttribute(k){delete this.attributes[k];},
    insertAdjacentHTML(){},addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);},focus(){},...extra});
  const button=node(),error=node(),handlers={},form={values,dataset:{},addEventListener(type,fn){(handlers[type]??=[]).push(fn);},
    fire(type,event={}){let result;for(const fn of handlers[type]??[])result=fn({target:form,...event});return result;},
    querySelector:s=>({'[type="submit"]':button,'#jab-error':error,'.time-input input':node(),'[data-clock-question]':node()}[s]??null),querySelectorAll:()=>[]};
  const dialog=node({open:false,showModal(){this.open=true;},close(){this.open=false;for(const fn of this.listeners.close??[])fn();},querySelector:s=>s==='form'?form:node()});
  class FormDataDouble{constructor(f){this.values=Object.entries(f.values);}getAll(){return [];}[Symbol.iterator](){return this.values[Symbol.iterator]();}}
  const old=globalThis.FormData;globalThis.FormData=FormDataDouble;t.after(()=>{globalThis.FormData=old;});
  const api=async(path,method='GET',body)=>{requests.push([path,method,body]);return reply(path,method,body);};
  const context=createContext({viewer:{followed:false,interactive:true},dataGeneration:0,deletionComplete:false,data,dialogRoot:{innerHTML:'',contains:()=>true},document:{querySelector:()=>dialog},
    Date:class extends Date{static now(){return NOW;}},renderJabForm:render,renderJabSite,renderJabPain,updateDoseLabels,medicationUnit,customDoseUnit,logsUI,parseDecimal,FormData:FormDataDouble,
    jabController:{...jabController,bindSiteManagement(){},bindSupplyManagement(){}},entryTime:{...entryTime,bindTimeFields(){}},api,dueApi:api,load:async()=>{},message(){},draw(){},session:{status:'ready'},
    setInterval(){return 1;},clearInterval(){},location:{hash:'#plan'},confirm:()=>true,o,i18nOf});
  const source=read('../public/app.js'),start=source.indexOf('function openJab('),end=source.indexOf('\nfunction ',start+1);
  runInContext(source.slice(start,end),context);runInContext(`openJab(null,o,null,false,${due})`,context);
  return {values,error,dialog,requests,submit:()=>form.fire('submit',{preventDefault(){},currentTarget:form})};
}
// The app's own routes for one person in Europe/Copenhagen; the plans are made on Fri 20 Nov,
// then the clock is Sat 28 Nov 14:00.
async function serverCase(t) {
  const DB=database();t.after(()=>DB.close());let clock=Date.parse('2026-11-20T10:00:00Z');
  const app=createApp({authenticate:async()=>({email:'planned-decimal@example.test',verified:true}),now:()=>clock});
  const call=async(path,method='GET',body)=>{
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{DB});
    return {status:response.status,data:await response.json()};
  };
  await call('settings','PUT',{timezone:ZONE,time_format:'24'});
  return {DB,call,set clock(value){clock=value;},
    logged:(plan,date)=>DB.sqlite.prepare('SELECT j.dose,typeof(j.dose) AS kind,j.occurred_at,o.status FROM occurrence_overrides o JOIN jabs j ON j.id=o.logged_jab_id WHERE o.plan_id=? AND o.original_date=?').get(plan,date)};
}
test('462a an untouched planned dose saves exactly the planned amount, in either decimal mark, today and catching up, through the server',async t=>{
  for(const dose of [2.5,0.125,0.25,2.3456789,0.000001,7]){
    const h=await serverCase(t),plans={};
    for(const medication of ['mounjaro','ozempic']){
      const created=await h.call('plans','POST',{medication_id:medication,rule:'interval',interval_days:7,local_time:'09:00',timezone:ZONE,start_date:'2026-11-21',dose});
      assert.equal(created.status,201,JSON.stringify(created.data));plans[medication]=created.data.id;
    }
    h.clock=NOW;
    // Sat 28 Nov is today (the form fills now); Sat 21 Nov is caught up (the planned time).
    for(const [medication,date,locale,at] of [['mounjaro','2026-11-28','da-DK','2026-11-28T13:00:00.000Z'],['ozempic','2026-11-28','en-GB','2026-11-28T13:00:00.000Z'],
      ['mounjaro','2026-11-21','en-GB','2026-11-21T08:00:00.000Z'],['ozempic','2026-11-21','da-DK','2026-11-21T08:00:00.000Z']]){
      const name=`${dose} ${medication} ${date} ${locale}`,data=(await h.call('bootstrap')).data,o=(await h.call(`occurrences/${plans[medication]}:${date}`)).data;
      assert.equal(o.dose,dose,name);
      const e=openPlanned(t,data,o,{locale,reply:async(path,method,body)=>{const r=await h.call(path,method,body);if(r.status>=400)throw new Error(r.data.error);return r.data;}});
      assert.equal(e.values.dose,decimalText(dose,decimalMark(locale)),name);
      await e.submit();assert.equal(e.error.textContent,'',name);assert.equal(e.dialog.open,false,name);
      assert.equal(e.requests.length,1,name);assert.deepEqual([e.requests[0][0],e.requests[0][1]],[`occurrences/${o.id}`,'POST'],name);
      assert.equal(e.requests[0][2].jab.dose,dose,`${name}: the payload is the planned number`);
      assert.deepEqual({...h.logged(plans[medication],date)},{dose,kind:'real',occurred_at:at,status:'done'},name);
    }
  }
});
test('462a an untouched planned IU dose sends its own IU amount',async t=>{
  const {data,plan}=iuFixture(),o={...planOccurrence({...plan,dose:12.5},'2030-03-14',data.occurrence_overrides),site_id:'',notes:''};
  for(const locale of ['en-GB','da-DK']){
    const e=openPlanned(t,data,o,{locale});assert.equal(e.values.dose,locale==='da-DK'?'12,5':'12.5');await e.submit();
    assert.equal(e.error.textContent,'',locale);assert.equal(e.requests.length,1);
    assert.deepEqual([e.requests[0][0],e.requests[0][2].jab.dose,e.requests[0][2].jab.dose_unit,e.requests[0][2].jab.medication_id],[`occurrences/${o.id}`,12.5,'IU',plan.custom_id],locale);
  }
});

test('462a every way into a planned dose\'s form gets the mark; the one-tap Taken for tablets and the card\'s text are unchanged',async()=>{
  // Taken and Other time on the card open the form with the occurrence the server returns.
  for(const action of ['taken','other']){
    const data=dueFixture('jab'),[o]=dueOccurrences(data,FIXTURE_NOW);data.jabs=[];assert.equal(o.dose,2.5);
    const dialogs=[],calls=[],controller=createDueController({getData:()=>data,now:()=>FIXTURE_NOW,changed(){},refresh:async()=>{},openJab:(...args)=>dialogs.push(args),api:async(path,method,body)=>{calls.push([path,method,body]);return o;}});
    await controller.answer(o.id,action);assert.equal(dialogs.length,1,action);assert.deepEqual(calls.map(c=>c[1]),[undefined],action);
    const [id,shown]=dialogs[0];assert.equal(id,null);assert.equal(doseValue(planned(data,shown,'da-DK',FIXTURE_NOW)),'2,5',action);
    // The card itself is text outside an input: unchanged, in the app's own format.
    assert.match(renderDueCard(data,{now:FIXTURE_NOW}),/<span class="muted">· 2\.5\s*mg<\/span>/);
  }
  // Mark as taken (Plan list) and Log as done (day view) are the same button, and the card's
  // controller is wired to the same openJab; all render the form without a locale (the device's).
  const app=read('../public/app.js');
  assert.ok(app.includes("if(action==='taken')openJab(null,o);"));
  assert.ok(app.includes('openJab:(id,o)=>openJab(id,o,null,false,true)'));
  assert.ok(app.includes('dialogRoot.innerHTML=renderJabForm(data,{jab:original,occurrence,date,now:Date.now()});'));
  assert.match(read('../public/lib/day-view.js'),/occurrenceRow\(data,o,now,\{dayView:true\}\)/);
  // i18n-3-2: the two words are catalog texts, chosen the same way.
  assert.match(read('../public/lib/planner-ui.js'),/data-occ-action="taken">\$\{th\(dayView\?'overview\.occurrence\.logDone':'overview\.occurrence\.markTaken'\)\}<\/button>/);
  assert.deepEqual([english.t('overview.occurrence.logDone'),english.t('overview.occurrence.markTaken')],['Log as done','Mark as taken']);
  // A tablet's one-tap Taken writes the plan's number itself, without a form.
  const pill=dueFixture();pill.plans[0]={...pill.plans[0],dose:1.5};pill.jabs=[];
  const [tablet]=dueOccurrences(pill,FIXTURE_NOW),posts=[],opened=[];
  const controller=createDueController({getData:()=>pill,now:()=>FIXTURE_NOW,changed(){},refresh:async()=>{},openJab:(...args)=>opened.push(args),api:async(path,method,body)=>{if(method)posts.push(body);return method?{logged_jab_id:'new'}:tablet;}});
  await controller.answer(tablet.id,'taken');
  assert.deepEqual(opened,[]);assert.equal(posts.length,1);assert.equal(posts[0].jab.dose,1.5);assert.deepEqual(posts[0],oralLogPayload(pill,tablet,FIXTURE_NOW));
  assert.match(read('../public/lib/due-ui.js'),/dose:o\.dose,/);
});

test('462a no dose field is filled from the person\'s own amount with "." on a comma device',()=>{
  // Every place that fills a dose field from a saved amount: Edit dose, a new Log dose (last
  // amount), a planned dose, Edit plan and Replace from date (start dose and steps).
  const sema=semaglutideFixture(),mounjaro=mounjaroFixture();
  const plan={id:'sample-plan',active:1,medication_id:'semaglutide',substance_id:'semaglutide',custom_id:null,rule:'interval',interval_days:7,local_time:'09:00',timezone:ZONE,start_date:'2026-11-28',end_date:null,max_count:null,
    dose:0.25,weekdays:[],dates:[],steps:[{from_date:'2026-12-26',dose:0.5}],fold:'earlier',valid_from_at:null,valid_until_at:null,replaces_id:null};
  const withPlan={...sema,plans:[plan]};
  const forms=[renderJabForm(sema,{jab:sema.jabs.find(j=>j.id===SEMA_EDIT_ID),now:NOW,locale:'da-DK'}),renderJabForm(sema,{now:NOW,locale:'da-DK'}),
    renderJabForm(mounjaro,{occurrence:plannedOccurrence(mounjaro,'2026-11-28'),now:NOW,locale:'da-DK'}),
    renderPlanEditor(withPlan,{plan,now:NOW,locale:'da-DK'}),renderPlanEditor(withPlan,{plan,replace:true,now:NOW,locale:'da-DK'})];
  const values=forms.flatMap(html=>[...html.matchAll(/<input[^>]*name="(?:dose|step_dose)"[^>]*\svalue="([^"]*)"/g)].map(m=>m[1]));
  assert.deepEqual(values,['0,25','0,5','2,5','0,25','0,5','0,25','0,5']);
  // The fill reuses Edit dose's helpers; no other number formatting was added to the dialog.
  const render=read('../public/lib/render.js');
  assert.ok(render.includes('const amount = occurrence ? decimalText(occurrence.dose,decimalMark(locale)) : jab ? decimalText(jab.dose,decimalMark(locale)) : lastAmount(data,medId,now,locale);'));
  assert.doesNotMatch(render,/occurrence\.dose(?!,decimalMark)|toLocaleString|toFixed\([^)]*\)\.replace|NumberFormat\([^)]*locale/);
});

test('planned-decimal-1: the shell version',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);
  assert.ok(SHELL_PATHS.includes('/lib/render.js')&&SHELL_PATHS.includes('/lib/planner-ui.js'));
});

test('planned-decimal-1 review pages: names, widths, themes, one h1, no form, script or vh units, 14:00 captions and the states asked for',()=>{
  const frames={'01-log-planned-comma-dark':[390,'dark'],'02-log-planned-dot-phone':[390,'light']};
  assert.deepEqual(PLANNED_DECIMAL_PAGES,Object.keys(frames));
  const pages={};
  for(const [name,[width,theme]] of Object.entries(frames)){
    const html=read(`../../previews/${name}.html`);pages[name]=html.split('<body>')[1];
    assert.ok(html.includes(`--preview-width:${width}px`),name);assert.ok(html.includes(`<html lang="en" data-theme="${theme}">`),name);
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.doesNotMatch(html,/<form\b|<script\b|\d(?:[dsl]?vh|vmin|vmax)\b/,name);
    assert.match(pages[name],/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · 390 px · Sat 28 Nov 2026, 14:00 · /,name);
    for(const [,weekday,day,month] of html.matchAll(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d{1,2}) (Oct|Nov|Dec)\b/g)){
      const date=new Date(`2026-${{Oct:'10',Nov:'11',Dec:'12'}[month]}-${day.padStart(2,'0')}T12:00:00Z`);
      assert.equal(new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'}).format(date),weekday,`${name}: ${weekday} ${day} ${month}`);
    }
    assert.match(pages[name],/<h1>Plan<\/h1>[\s\S]*<h2 id="dialog-title">Log dose<\/h2>[\s\S]*type="submit">Log dose<\/button>/,name);
    assert.equal((pages[name].match(/name="dose"/g)??[]).length,1,name);
  }
  const [comma,dot]=Object.values(pages);
  assert.match(comma,/decimal comma \(da-DK\): Log as done in the day view for today’s 2\.5 mg Mounjaro/);
  assert.ok(comma.includes('<option value="mounjaro" selected>Mounjaro</option>'));
  assert.ok(comma.includes('<label>Dose (mg)<input type="text" inputmode="decimal" name="dose" required autocomplete="off" value="2,5"></label>'));
  assert.ok(comma.includes('name="date" type="date" required value="2026-11-28"')&&comma.includes('name="time" type="time" required value="14:00"'));
  assert.ok(comma.includes('Mark as taken. Filled from your plan, with the current time; edit any field before saving.'));
  assert.ok(comma.includes('<p class="fine" id="planned-time">Planned for 09:00 · <button type="button" class="text-action" data-use-planned>Use planned time</button></p>'));
  assert.match(dot,/decimal point \(en-GB\): Mark as taken in the Plan list for the 0\.25 mg semaglutide dose from the vial planned Fri 27 Nov at 18:00/);
  assert.ok(dot.includes('<option value="semaglutide" selected>Semaglutide</option>'));
  assert.ok(dot.includes('<label>Dose (mg)<input type="text" inputmode="decimal" name="dose" required autocomplete="off" value="0.25"></label>'));
  assert.ok(dot.includes('<p class="fine" data-vial-units title="U-100 syringe scale" aria-live="polite">= 10 units (0.1 mL)</p>'));
  assert.ok(dot.includes('name="date" type="date" required value="2026-11-27"')&&dot.includes('name="time" type="time" required value="18:00"'));
  assert.ok(dot.includes('Mark as taken. Filled from your plan, with the planned time; edit any field before saving.'));
});
