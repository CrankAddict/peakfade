import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';
import { i18nOf } from '../public/lib/i18n/labels.js';
import * as sessionUI from '../public/lib/session.js';
import { writeFixture, dose as apiDose, intent } from './api-write-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';
import { allRights, keyOK, keyError } from './mcp-key-fixtures.mjs';
import { EDIT_TIME_ERROR, editLimit, tooLateForEdit, FUTURE_LOG_ERROR, LOG_AHEAD_MS } from '../public/lib/jab-flow.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as logsUI from '../public/lib/logs-ui.js';
import { renderJabForm, renderJabSite, renderJabPain } from '../public/lib/render.js';
import { medicationUnit, customDoseUnit } from '../public/lib/catalog.js';
import { updateDoseLabels } from '../public/lib/medication-ui.js';
import { parseDecimal } from '../public/lib/decimal.js';
import { saturdayFixture, fridayFixture, plannedOccurrence } from '../scripts/log-dose-previews.mjs';
import { EDIT_DOSE_NOW as NOW, EDIT_DOSE_PAGES, loggedAheadFixture, AHEAD_ID } from '../scripts/edit-dose-previews.mjs';

// edit-dose-1 (Daniel 451a). Made-up data from scripts/edit-dose-previews.mjs, seen on
// Sat 28 Nov 2026 at 10:40 (Europe/Copenhagen, CET): a dose logged for 11:00, 20 minutes
// ahead as Log dose allows, and the weekly Mounjaro plans on Saturdays 09:00 and Fridays 17:00.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const MINUTE=60000,DAY_MS=86400000,ZONE='Europe/Copenhagen',AHEAD=Date.parse('2026-11-28T11:00:00+01:00'),OLDER=Date.parse('2026-11-28T08:00:00+01:00');
const fieldValue=(html,name)=>html.match(new RegExp(`name="${name}" type="[a-z]+" required value="([^"]*)"`))[1];
const NOW_LINE='Mark as taken. Filled from your plan, with the current time; edit any field before saving.';
const PLAN_LINE='Mark as taken. Filled from your plan, with the planned time; edit any field before saving.';

test('451a one shared rule: Edit dose saves up to the later of now and the saved time, with no clock allowance',()=>{
  assert.equal(EDIT_TIME_ERROR,"Use a time no later than now.");assert.notEqual(EDIT_TIME_ERROR,FUTURE_LOG_ERROR);
  // A dose logged for 11:00 at 10:40: unchanged or earlier saves; any later time is refused.
  assert.equal(editLimit(AHEAD,NOW),AHEAD);
  for(const at of [AHEAD,AHEAD-5*MINUTE,NOW,OLDER])assert.equal(tooLateForEdit(at,AHEAD,NOW),false,new Date(at).toISOString());
  for(const at of [AHEAD+1,AHEAD+30*MINUTE])assert.equal(tooLateForEdit(at,AHEAD,NOW),true,new Date(at).toISOString());
  // An older dose stays limited to now, to the millisecond; Log dose's hour does not apply.
  assert.equal(editLimit(OLDER,NOW),NOW);assert.equal(tooLateForEdit(OLDER,OLDER,NOW),false);assert.equal(tooLateForEdit(NOW,OLDER,NOW),false);
  for(const at of [NOW+1,NOW+30*MINUTE,NOW+LOG_AHEAD_MS])assert.equal(tooLateForEdit(at,OLDER,NOW),true,new Date(at).toISOString());
  // Once the clock passes the saved time, now is the limit again; a missing saved time means now.
  assert.equal(editLimit(AHEAD,AHEAD+20*MINUTE),AHEAD+20*MINUTE);assert.equal(editLimit(NaN,NOW),NOW);
  // The app and PUT /api/jabs/:id take the rule from jab-flow.js; the shared field validation keeps its own message.
  const worker=read('../server/worker.js'),app=read('../public/app.js');
  // i18n-4-2: the refusal gives its code (edit_time) with the same sentence.
  assert.match(worker,/if \(tooLateForEdit\(Date\.parse\(body\?\.occurred_at\), savedAt, now\(\)\)\) fail\(400, EDIT_TIME_ERROR, 'edit_time'\);\n\s*const \{values,guards\} = await jabValues\(db, uid, body, \(\) => editLimit\(savedAt, now\(\)\), id\);/);
  assert.equal(worker.match(/jabValues\(db, uid, body, now\)/g).length,1,'POST /api/jabs keeps at or before now');
  // i18n-4-2 (3b): the app's own refusal carries its code (edit_time) with the same sentence.
  assert.match(app,/if\(original&&!occurrence&&jabController\.tooLateForEdit\(Date\.parse\(occurred_at\),Date\.parse\(original\.occurred_at\),Date\.now\(\)\)\)throw Object\.assign\(new RangeError\(jabController\.EDIT_TIME_ERROR\),\{code:'edit_time'\}\);/);
  for(const source of [worker,app,read('../public/lib/jab-controller.js')])assert.doesNotMatch(source,/Math\.max\([^)]*occurred_at/);
});

// The app's own routes for one person in Europe/Copenhagen, with the clock at 10:40.
async function appCase(t) {
  const DB=database();t.after(()=>DB.close());let clock=NOW;
  const app=createApp({authenticate:async()=>({email:'edit-dose@example.test',verified:true}),now:()=>clock});
  const call=async(path,method='GET',body)=>{
    const response=await app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined}),{DB});
    return {status:response.status,data:await response.json()};
  };
  await call('settings','PUT',{timezone:ZONE,time_format:'24'});
  const stored=id=>({...DB.sqlite.prepare('SELECT occurred_at,dose,notes FROM jabs WHERE id=?').get(id)});
  return {DB,call,stored,setClock:value=>clock=value};
}
const jabAt=(at,extra={})=>({medication_id:'mounjaro',occurred_at:new Date(at).toISOString(),timezone:ZONE,dose:5,site_id:'site-1',notes:'',...extra});

test('451a server: PUT /api/jabs/:id saves a dose logged ahead unchanged or moved within its time, and refuses a later time with Edit dose\'s message',async t=>{
  const h=await appCase(t),logged=await h.call('add-jab','POST',{jab:jabAt(AHEAD)});
  assert.equal(logged.status,201);const id=logged.data.logged_jab_id;
  // Before 451a this was 400 "Use a valid UTC instant at or before now." until 11:00.
  const same=await h.call(`jabs/${id}`,'PUT',jabAt(AHEAD,{dose:7.5,notes:'Only the amount and note changed'}));
  assert.equal(same.status,200,JSON.stringify(same.data));assert.deepEqual(h.stored(id),{occurred_at:'2026-11-28T10:00:00.000Z',dose:7.5,notes:'Only the amount and note changed'});
  for(const at of [AHEAD+1,AHEAD+30*MINUTE]){
    const r=await h.call(`jabs/${id}`,'PUT',jabAt(at,{notes:'Too late'}));
    assert.equal(r.status,400,new Date(at).toISOString());assert.equal(r.data.error,EDIT_TIME_ERROR);
  }
  assert.equal(h.stored(id).notes,'Only the amount and note changed','a refused edit writes nothing');
  // Moved to 10:55, still after now; the limit then follows the stored 10:55.
  assert.equal((await h.call(`jabs/${id}`,'PUT',jabAt(AHEAD-5*MINUTE))).status,200);assert.equal(h.stored(id).occurred_at,'2026-11-28T09:55:00.000Z');
  assert.equal((await h.call(`jabs/${id}`,'PUT',jabAt(AHEAD))).data.error,EDIT_TIME_ERROR);
  // At 11:20 the limit is now.
  h.setClock(AHEAD+20*MINUTE);
  assert.equal((await h.call(`jabs/${id}`,'PUT',jabAt(AHEAD+20*MINUTE))).status,200);
  assert.equal((await h.call(`jabs/${id}`,'PUT',jabAt(AHEAD+20*MINUTE+1))).data.error,EDIT_TIME_ERROR);
  assert.equal(h.stored(id).occurred_at,'2026-11-28T10:20:00.000Z');
});

test('451a server: an older dose is still limited to now; other dose writes and the field validation keep their rules',async t=>{
  const h=await appCase(t),id=(await h.call('add-jab','POST',{jab:jabAt(OLDER)})).data.logged_jab_id;
  assert.equal((await h.call(`jabs/${id}`,'PUT',jabAt(OLDER,{notes:'Same time'}))).status,200);
  for(const at of [NOW+1,NOW+30*MINUTE,NOW+LOG_AHEAD_MS]){
    const r=await h.call(`jabs/${id}`,'PUT',jabAt(at));assert.equal(r.status,400,new Date(at).toISOString());assert.equal(r.data.error,EDIT_TIME_ERROR);
  }
  assert.deepEqual(h.stored(id),{occurred_at:'2026-11-28T07:00:00.000Z',dose:5,notes:'Same time'});
  assert.equal((await h.call(`jabs/${id}`,'PUT',jabAt(NOW))).status,200,'now itself is allowed');
  const bad=await h.call(`jabs/${id}`,'PUT',{...jabAt(NOW),occurred_at:'not a time'});assert.equal(bad.status,400);assert.equal(bad.data.error,'Use a valid UTC instant at or before now.');
  assert.equal((await h.call('jabs/missing','PUT',jabAt(NOW))).status,404);
  // Unchanged: Log dose's hour on add-jab, and POST /api/jabs at or before now.
  assert.equal((await h.call('add-jab','POST',{jab:jabAt(NOW+LOG_AHEAD_MS+1)})).data.error,FUTURE_LOG_ERROR);
  assert.equal((await h.call('add-jab','POST',{jab:jabAt(NOW+LOG_AHEAD_MS)})).status,201);
  const direct=await h.call('jabs','POST',jabAt(NOW+1));assert.equal(direct.status,400);assert.equal(direct.data.error,'Use a valid UTC instant at or before now.');
  assert.equal((await h.call('jabs','POST',jabAt(NOW))).status,201);
});

test('451a API dose update shares PUT /api/jabs/:id: same rule, same 422 invalid_value past it, same shapes',async t=>{
  const f=writeFixture(t),k=(await f.key('owner',{can_write:true})).key,now=f.now(),iso=v=>new Date(v).toISOString();
  const put=async body=>f.save(k,'records/doses/dose',body,{method:'PUT',token:await f.version(k)});
  const row=()=>({...f.db.sqlite.prepare("SELECT occurred_at,notes FROM jabs WHERE id='dose'").get()});
  // The fixture dose is older (08:00 UTC, now 12:00 UTC): limited to now, as before.
  for(const at of [now+1,now+30*MINUTE]){const r=await put({...apiDose,occurred_at:iso(at)});assert.equal(r.status,422);assert.equal(r.body.error.code,'invalid_value');}
  assert.equal(row().occurred_at,apiDose.occurred_at);
  // A dose logged 20 minutes ahead: saved unchanged and moved within its time; 1 ms past it is refused.
  f.db.sqlite.prepare("UPDATE jabs SET occurred_at=? WHERE id='dose'").run(iso(now+20*MINUTE));
  const same=await put({...apiDose,occurred_at:iso(now+20*MINUTE),notes:'Ahead, unchanged'});assert.equal(same.status,200,JSON.stringify(same.body));
  assert.ok(same.body.entities.some(e=>e.kind==='doses'),JSON.stringify(same.body));
  const late=await put({...apiDose,occurred_at:iso(now+20*MINUTE+1)});assert.equal(late.status,422);assert.equal(late.body.error.code,'invalid_value');
  assert.deepEqual(row(),{occurred_at:iso(now+20*MINUTE),notes:'Ahead, unchanged'});
  assert.equal((await put({...apiDose,occurred_at:iso(now+10*MINUTE)})).status,200);assert.equal(row().occurred_at,iso(now+10*MINUTE));
});
test('451a MCP save_record dose update follows the same rule',async t=>{
  const f=await mcpFixture(t),k=await f.key('owner',{...allRights,name:'Agent'}),now=f.now(),iso=v=>new Date(v).toISOString();
  f.db.sqlite.prepare("UPDATE jabs SET occurred_at=? WHERE id='dose'").run(iso(now+20*MINUTE));
  const update=async occurred_at=>f.tool(k.key,'save_record',{type:'doses',action:'update',id:'dose',record:{...apiDose,occurred_at},idempotency_key:intent(f.now()),expected_version:await f.version(k.key)});
  keyError(await update(iso(now+20*MINUTE+1)),'invalid_value');
  keyOK(await update(iso(now+20*MINUTE)));
  keyError(await update(iso(now+30*MINUTE)),'invalid_value');
  assert.equal(f.db.sqlite.prepare("SELECT occurred_at FROM jabs WHERE id='dose'").get().occurred_at,iso(now+20*MINUTE));
});

// openJab as app.js runs it for Edit dose, with a bounded form double that runs every listener as the DOM does.
function openEdit(t,data,id,{reply=async()=>({})}={}) {
  const requests=[],jab=data.jabs.find(j=>j.id===id),html=renderJabForm(data,{jab,now:NOW});
  const values={date:fieldValue(html,'date'),time:fieldValue(html,'time'),timezone:ZONE,fold:'reject',medication_id:jab.brand_id,dose:String(jab.dose),site_id:jab.site_id,notes:'Typed again'};
  const node=(extra={})=>({hidden:false,disabled:false,textContent:'',innerHTML:'',dataset:{},attributes:{},added:[],listeners:{},
    setAttribute(k,v){this.attributes[k]=String(v);},getAttribute(k){return this.attributes[k]??null;},removeAttribute(k){delete this.attributes[k];},
    insertAdjacentHTML(position,markup){this.added.push([position,markup]);},addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);},focus(){},...extra});
  let timeError=null;
  const clock=node({insertAdjacentHTML(position,markup){this.added.push([position,markup]);timeError={markup,remove(){timeError=null;}};}});
  const time=node({attributes:{'aria-describedby':'jab-time-example'}}),button=node(),error=node();
  const handlers={},form={values,dataset:{},addEventListener(type,fn){(handlers[type]??=[]).push(fn);},
    fire(type,event={}){let result;for(const fn of handlers[type]??[])result=fn({target:form,...event});return result;},dispatchEvent(event){this.fire(event.type);return true;},
    querySelector:s=>({'[data-clock-question]':clock,'#jab-time-error':timeError,'.time-input input':time,'[type="submit"]':button,'#jab-error':error}[s]??null),querySelectorAll:()=>[]};
  const dialog=node({open:false,showModal(){this.open=true;},close(){this.open=false;for(const fn of this.listeners.close??[])fn();},querySelector:s=>s==='form'?form:node()});
  class FormDataDouble{constructor(f){this.values=Object.entries(f.values);}getAll(){return [];}[Symbol.iterator](){return this.values[Symbol.iterator]();}}
  const old=globalThis.FormData;globalThis.FormData=FormDataDouble;t.after(()=>{globalThis.FormData=old;});
  const api=async(path,method='GET',body)=>{requests.push([path,method,body]);return reply(path,method,body);};
  const context=createContext({viewer:{followed:false,interactive:true},dataGeneration:0,deletionComplete:false,data,dialogRoot:{innerHTML:'',contains:()=>true},document:{querySelector:()=>dialog},
    Date:class extends Date{static now(){return NOW;}},renderJabForm,renderJabSite,renderJabPain,updateDoseLabels,medicationUnit,customDoseUnit,logsUI,parseDecimal,FormData:FormDataDouble,
    jabController:{...jabController,bindSiteManagement(){},bindSupplyManagement(){}},entryTime:{...entryTime,bindTimeFields(){}},api,dueApi:api,load:async()=>{},message(){},draw(){},session:{status:'ready'},
    setInterval(){return 1;},clearInterval(){},location:{hash:'#jabs'},confirm:()=>true,id,i18nOf,sessionUI});
  const source=read('../public/app.js'),start=source.indexOf('function openJab('),end=source.indexOf('\nfunction ',start+1);
  runInContext(source.slice(start,end),context);runInContext('openJab(id)',context);
  return {values,clock,time,button,error,dialog,requests,get timeError(){return timeError;},
    input(fields={}){Object.assign(values,fields);form.fire('input');},submit:()=>form.fire('submit',{preventDefault(){},currentTarget:form})};
}
const saved=h=>h.requests.map(([path,method,body])=>[path,method,body.occurred_at]);
test('451a app: Edit dose saves a dose logged ahead unchanged, or moved within its time, without Log dose\'s message',async t=>{
  const data=loggedAheadFixture();
  const same=openEdit(t,data,AHEAD_ID);assert.deepEqual([same.values.date,same.values.time],['2026-11-28','11:00']);
  await same.submit();assert.deepEqual(saved(same),[[`jabs/${AHEAD_ID}`,'PUT','2026-11-28T10:00:00.000Z']]);
  assert.equal(same.dialog.open,false);assert.equal(same.timeError,null);assert.equal(same.requests[0][2].notes,'Typed again');
  const moved=openEdit(t,data,AHEAD_ID);moved.input({time:'10:50'});await moved.submit();
  assert.deepEqual(saved(moved),[[`jabs/${AHEAD_ID}`,'PUT','2026-11-28T09:50:00.000Z']]);assert.equal(moved.dialog.open,false);
});
test('451a app: a time past the limit is refused on the time field in Edit dose\'s words; changing the time clears it',async t=>{
  const h=openEdit(t,loggedAheadFixture(),AHEAD_ID);h.input({time:'11:30'});await h.submit();
  assert.deepEqual(h.requests,[]);assert.equal(h.dialog.open,true);assert.equal(h.button.disabled,false);assert.equal(h.error.textContent,'');
  assert.deepEqual(h.clock.added,[['afterend',jabController.editTimeErrorHTML()]]);
  assert.equal(jabController.editTimeErrorHTML(),'<p class="form-error" id="jab-time-error" role="alert">Use a time no later than now.</p>');
  assert.doesNotMatch(h.timeError.markup,/data-plan-link|in the future|Plan/);
  assert.deepEqual([h.time.attributes['aria-invalid'],h.time.attributes['aria-describedby']],['true','jab-time-example jab-time-error']);
  h.input({time:'11:00'});assert.equal(h.timeError,null);assert.equal(h.time.attributes['aria-invalid'],undefined);assert.equal(h.time.attributes['aria-describedby'],'jab-time-example');
  await h.submit();assert.deepEqual(saved(h),[[`jabs/${AHEAD_ID}`,'PUT','2026-11-28T10:00:00.000Z']]);
  // The server's refusal (for example a device clock ahead of the server) shows the same way; other errors stay at the foot.
  // i18n-4-2 (3b): the server's refusal comes with its code, as the session client gives it; the code places it.
  const server=openEdit(t,loggedAheadFixture(),AHEAD_ID,{reply:async()=>{throw Object.assign(new Error(EDIT_TIME_ERROR),{status:400,code:'edit_time'});}});await server.submit();
  assert.equal(server.dialog.open,true);assert.equal(server.error.textContent,'');assert.deepEqual(server.clock.added,[['afterend',jabController.editTimeErrorHTML()]]);
  const other=openEdit(t,loggedAheadFixture(),AHEAD_ID,{reply:async()=>{throw new Error('Site not found.');}});await other.submit();
  assert.equal(other.error.textContent,'Site not found.');assert.deepEqual(other.clock.added,[]);
});
test('451a app: an older dose is still limited to now, also within Log dose\'s hour',async t=>{
  const data=saturdayFixture(),id='sample-dose-2026-11-21';
  const same=openEdit(t,data,id);assert.deepEqual([same.values.date,same.values.time],['2026-11-21','09:10']);
  await same.submit();assert.deepEqual(saved(same),[[`jabs/${id}`,'PUT',data.jabs.find(j=>j.id===id).occurred_at]]);
  const now=openEdit(t,data,id);now.input({date:'2026-11-28',time:'10:40'});await now.submit();assert.deepEqual(saved(now),[[`jabs/${id}`,'PUT','2026-11-28T09:40:00.000Z']]);
  for(const time of ['10:41','11:10']){
    const late=openEdit(t,data,id);late.input({date:'2026-11-28',time});await late.submit();
    assert.deepEqual(late.requests,[],time);assert.deepEqual(late.clock.added,[['afterend',jabController.editTimeErrorHTML()]],time);
  }
});

test('451a item 2: the line from a planned dose says whether the time is now or the planned time',()=>{
  const saturday=saturdayFixture(),friday=fridayFixture(),line=html=>{const all=[...html.matchAll(/<p class="fine">(Mark as taken\.[^<]*)<\/p>/g)];assert.equal(all.length,1);return all[0][1];};
  // Today at 09:00 and a later day fill now; catching up Fri 27 Nov fills its planned time.
  for(const [data,day,time,text] of [[saturday,'2026-11-28','10:40',NOW_LINE],[friday,'2026-12-04','10:40',NOW_LINE],[friday,'2026-11-27','17:00',PLAN_LINE]]){
    const html=renderJabForm(data,{occurrence:plannedOccurrence(data,day),now:NOW});
    assert.equal(fieldValue(html,'time'),time,day);assert.equal(line(html),text,day);
  }
  assert.equal(jabController.plannedFillLine(NOW,NOW),NOW_LINE);assert.equal(jabController.plannedFillLine(NOW-DAY_MS,NOW),PLAN_LINE);
  for(const html of [renderJabForm(saturday,{now:NOW}),renderJabForm(loggedAheadFixture(),{jab:loggedAheadFixture().jabs.find(j=>j.id===AHEAD_ID),now:NOW})])assert.doesNotMatch(html,/Filled from your plan|Mark as taken/);
  assert.doesNotMatch(read('../public/lib/render.js'),/Filled from your plan; edit any field/);
});

test('edit-dose-1 review pages: names, widths, themes, one h1, no form or vh units, 10:40 captions and the states asked for',()=>{
  const frames={'01-edit-dose-logged-ahead-phone':[390,'light'],'02-edit-dose-too-late-phone':[390,'dark'],'03-log-planned-now-phone':[390,'light'],'04-log-planned-earlier-phone':[360,'light']};
  assert.deepEqual(EDIT_DOSE_PAGES,Object.keys(frames));
  const pages={};
  for(const [name,[width,theme]] of Object.entries(frames)){
    const html=read(`../../previews/${name}.html`);pages[name]=html.split('<body>')[1];
    assert.ok(html.includes(`--preview-width:${width}px`),name);assert.ok(html.includes(`<html lang="en" data-theme="${theme}">`),name);
    assert.equal((html.match(/<h1\b/g)??[]).length,1,name);assert.doesNotMatch(html,/<form\b|<script\b|\d(?:[dsl]?vh|vmin|vmax)\b/,name);
    assert.match(pages[name],/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · \d+ px · Sat 28 Nov 2026, 10:40 · /,name);
    for(const [,weekday,day,month] of html.matchAll(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d{1,2}) (Nov|Dec)\b/g)){
      const date=new Date(`${month==='Nov'?'2026-11':'2026-12'}-${day.padStart(2,'0')}T12:00:00Z`);
      assert.equal(new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'}).format(date),weekday,`${name}: ${weekday} ${day} ${month}`);
    }
  }
  const [ahead,late,today,earlier]=Object.values(pages);
  for(const page of [ahead,late]){
    assert.match(page,/<h2 id="dialog-title">Edit dose<\/h2>[\s\S]*type="submit">Save changes<\/button>/);
    assert.ok(page.includes('name="date" type="date" required value="2026-11-28"'));assert.ok(page.includes('name="dose" required autocomplete="off" value="5"'),'the saved amount (dose-prefill-1, 454a)');
    assert.doesNotMatch(page,/in the future|data-plan-link|Mark as taken|id="planned-time"/);
  }
  assert.ok(ahead.includes('name="time" type="time" required value="11:00" aria-describedby="jab-time-example">'));assert.doesNotMatch(ahead,/jab-time-error|aria-invalid/);
  assert.ok(late.includes('name="time" type="time" required value="11:30" aria-describedby="jab-time-example jab-time-error" aria-invalid="true"'));
  assert.ok(late.includes('<div data-clock-question aria-live="polite"></div><p class="form-error" id="jab-time-error" role="alert">Use a time no later than now.</p>'));
  for(const page of [today,earlier])assert.match(page,/<h2 id="dialog-title">Log dose<\/h2>[\s\S]*type="submit">Log dose<\/button>/);
  assert.ok(today.includes(`<p class="fine">${NOW_LINE}</p>`));assert.ok(today.includes('name="date" type="date" required value="2026-11-28"')&&today.includes('name="time" type="time" required value="10:40"'));
  assert.ok(today.includes('<p class="fine" id="planned-time">Planned for 09:00 · <button type="button" class="text-action" data-use-planned>Use planned time</button></p>'));
  assert.ok(earlier.includes(`<p class="fine">${PLAN_LINE}</p>`));assert.ok(earlier.includes('name="date" type="date" required value="2026-11-27"')&&earlier.includes('name="time" type="time" required value="17:00"'));
  assert.ok(earlier.includes('<p class="fine" id="planned-time" hidden></p>'));
});
