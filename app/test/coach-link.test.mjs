import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootApp, settle } from './amount-app.mjs';
import * as jabController from '../public/lib/jab-controller.js';
import * as coachView from '../public/lib/coach-view.js';
import { renderJabForm } from '../public/lib/render.js';
import { occurrences, wallInstant } from '../public/lib/planner.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';

// coach-link-1, a coach's details of a logged dose say which planned dose it counts as: the real app.js in coach mode, its
// modules, the server and a database. The case of test/dose-link.test.mjs: weekly tirzepatide on Fridays at 17:00, last
// Friday's dose taken on time, and today's (Fri 25 Dec 2026) taken at 14:34.
const ZONE='Europe/Copenhagen',at=(date,time,zone=ZONE)=>wallInstant(date,time,zone),iso=value=>new Date(value).toISOString();
const WEEKLY={medication_id:'tirzepatide',rule:'interval',interval_days:7,local_time:'17:00',timezone:ZONE,start_date:'2026-12-18',dose:2.5};
const TAKEN=at('2026-12-25','14:34'),NOW=at('2026-12-25','14:40'),SLOT=at('2026-12-25','17:00'),TODAY='2026-12-25';
const dose=(when,extra={})=>({medication_id:'tirzepatide',occurred_at:iso(when),timezone:ZONE,dose:2.5,site_id:null,notes:'',...extra});
const plain=text=>(text??'').replace(/\s+/g,' ').trim(),NBSP='\u00a0';
const LABEL='Counts as',PLANNED='Planned dose for Fri 25 Dec · 17:00',ROLES=[['Read only',0],['Planning coach',1]];

// The person's account and one coach. today: how today's dose is logged, instead of linked to today's planned dose.
async function boot(t,{role=0,now=NOW,plan=WEEKLY,settings={},today,seed=async()=>{}}={}) {
  let clock=now,link;const made={};
  const h=await bootApp(t,{now,coach:true,hash:'#home',app:{now:()=>clock},seed:async s=>{
    const ok=async(...args)=>{const r=await s.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},set=value=>{clock=value;};
    await ok('setup','POST',{timezone:ZONE,time_format:'24',weight_unit:'kg',skip:true},{user:'coach'});
    if(Object.keys(settings).length)await ok('settings','PUT',{timezone:ZONE,time_format:'24',weight_unit:'kg',...settings});
    const tools={ok,set,made,DB:s.DB,slot:(date=TODAY)=>`occurrences/${made.plan}:${date}`};
    set(at('2026-12-18','06:00'));made.plan=(await ok('plans','POST',plan)).id;
    if(plan===WEEKLY){set(at('2026-12-18','17:05'));made.last=(await ok(tools.slot('2026-12-18'),'POST',{jab:dose(clock)})).logged_jab_id;}
    set(TAKEN);made.dose=today?await today(tools):(await ok(tools.slot(),'POST',{jab:dose(TAKEN,{notes:'left side'}),scheduled_at:iso(SLOT)})).logged_jab_id;
    await seed(tools);set(now);
    const uid=email=>s.DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(email).user_id;link=crypto.randomUUID();
    s.DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(link,uid('owner@example.test'),uid('coach@example.test'),'Sample person','',role,'K4P8','WXYZ',now);
  }});
  const revision=()=>String(h.DB.sqlite.prepare('SELECT revision FROM coach_subject_versions WHERE user_id=(SELECT owner_id FROM coach_links)').get()?.revision??0);
  Object.assign(h,{made,
    ok:async(...args)=>{const r=await h.call(...args);assert.ok(r.status<300,JSON.stringify([args,r]));return r.data;},
    coach:(method,path,json)=>h.call(path,method,json,{user:'coach',headers:{'X-Peakfade-Context':'coach:'+link,'X-Peakfade-Request':crypto.randomUUID(),'X-Peakfade-Link-Version':'1','X-Peakfade-Revision':revision()}}),
    row:(date=TODAY)=>({...h.DB.sqlite.prepare('SELECT status,logged_jab_id FROM occurrence_overrides WHERE original_date=?').get(date)}),
    // The dose's details, opened from All entries as a coach opens them: its rows, its buttons and what was requested.
    async open(id=made.dose){
      if(h.location.hash!=='#all-entries')await h.go('#all-entries');
      const from=h.requests.length;h.document.querySelectorAll('[data-view-entry="jab"]').find(b=>b.dataset.id===id).click();await settle();
      const dialog=h.$('#view-detail-dialog'),names=dialog.querySelectorAll('dt').map(n=>plain(n.textContent)),values=dialog.querySelectorAll('dd').map(n=>plain(n.textContent));assert.ok(dialog.open);assert.equal(names.length,values.length);
      const result={dialog,names,rows:Object.fromEntries(names.map((name,i)=>[name,values[i]])),text:plain(dialog.textContent),buttons:dialog.querySelectorAll('button').map(b=>b.getAttribute('aria-label')??plain(b.textContent)),requests:h.requests.slice(from)};
      dialog.close();await settle();return result;
    },
    // The day and time in the person's own Edit dose, from the person's own data.
    async own(id=made.dose,when=now){const {data}=await h.call('bootstrap'),jab=data.jabs.find(j=>j.id===id),html=jabController.plannedLinkHTML(data,jab,when);return /Counts as your planned dose for ([^<]+)</.exec(html)?.[1]??null;}});
  h.$('#app').insertAdjacentHTML('beforeend',`<button type="button" data-view-select="coach:${link}">Open</button>`);h.$('[data-view-select]').click();await settle(120);
  return h;
}
const detail=(data,id,now=NOW)=>coachView.detail(data,'jab',id,{staticOpen:true,now});
const linkRow=html=>/<dt>Counts as<\/dt><dd class="notes">([^<]*)<\/dd>/.exec(html);

test('both coach roles: an early link is named in the dose details, as text; no button removes it, and the server refuses to',async t=>{
  for(const [name,role] of ROLES){
    const h=await boot(t,{role}),d=await h.open();
    assert.equal(d.rows[LABEL],PLANNED,name);assert.equal(d.names.filter(n=>n===LABEL).length,1);assert.deepEqual(d.names,['Date',LABEL,'Medicine','Dose','Notes','Source'],name+': under the date, as in Edit dose');
    assert.equal(await h.own(),'Fri 25 Dec · 17:00',name+': the day and time the person sees');assert.doesNotMatch(d.text,/\byour planned\b/i,name);
    // The dialog has the buttons it had: back to the coach's own data, and close.
    assert.deepEqual(d.buttons,['Back to my data','Close dialog'],name);assert.equal(d.dialog.querySelector('[data-remove-link]'),null);assert.equal(d.dialog.querySelector('form, a, input, select'),null);assert.doesNotMatch(d.text,/Remove link|\?/,name);
    assert.deepEqual(d.requests,[],name+': opening the details asks the server nothing');
    const refused=await h.coach('PUT',`occurrences/${h.made.plan}:${TODAY}`,{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(SLOT)});
    assert.deepEqual([refused.status,refused.data.code],[403,'COACH_ACTION_DENIED'],name);assert.deepEqual(h.row(),{status:'done',logged_jab_id:h.made.dose},name);
  }
});
test('an ordinary link: a dose taken around its planned time, and today’s dose looked at a day later',async t=>{
  const h=await boot(t,{now:at('2026-12-26','09:00')});
  assert.equal((await h.open(h.made.last)).rows[LABEL],'Planned dose for Fri 18 Dec · 17:00');assert.equal(await h.own(h.made.last),'Fri 18 Dec · 17:00');
  assert.equal((await h.open()).rows[LABEL],PLANNED);assert.equal(await h.own(),'Fri 25 Dec · 17:00');
  // In another year the day has its year, as in Edit dose.
  const {data}=await h.coach('GET','bootstrap'),later=at('2027-01-04','12:00');assert.equal(linkRow(detail(data,h.made.dose,later))[1],'Planned dose for Fri 25 Dec 2026 · 17:00');assert.equal(await h.own(h.made.dose,later),'Fri 25 Dec 2026 · 17:00');
});
test('what each role receives: the link and the plan it points to, also once that plan was changed; no old planned list',async t=>{
  for(const [name,role] of ROLES){
    const h=await boot(t,{role,seed:async({ok,made})=>{made.next=(await ok('plans/'+made.plan,'PUT',{plan:{...WEEKLY,dose:5}})).id;}}),{data}=await h.coach('GET','bootstrap');
    assert.equal(data.view_context.role,role?'planning':'watch');assert.deepEqual(data.occurrence_overrides.find(o=>o.logged_jab_id===h.made.dose),{plan_id:h.made.plan,original_date:TODAY,scheduled_at:null,status:'done',logged_jab_id:h.made.dose},name);
    assert.deepEqual(data.plans.map(p=>p.id).sort(),[h.made.plan,h.made.next].sort(),name);assert.ok(!('legacy_jab_links' in data)&&!('kept_doses' in data),name);
  }
});
test('a moved planned dose has its current time, in both roles',async t=>{
  for(const [name,role] of ROLES){
    const moved=at('2026-12-26','09:30'),h=await boot(t,{role,today:async({ok,slot})=>{
      const {id}=await ok('jabs','POST',dose(TAKEN));await ok(slot(),'PUT',{action:'move',date:'2026-12-26',time:'09:30'});await ok(slot(),'PUT',{action:'link',jab_id:id,scheduled_at:iso(moved)});return id;}});
    assert.equal((await h.open()).rows[LABEL],'Planned dose for Sat 26 Dec · 09:30',name);assert.equal(await h.own(),'Sat 26 Dec · 09:30',name);
  }
});
test('a plan in another time zone: its own day and time, and the person’s clock format',async t=>{
  // 08:00 on Sat 26 Dec in Auckland is 20:00 on Fri 25 Dec in Copenhagen, where the person is.
  const zone='Pacific/Auckland',plan={...WEEKLY,timezone:zone,local_time:'08:00',start_date:'2026-12-26'},when=at('2026-12-26','08:00',zone);assert.equal(when,at('2026-12-25','20:00'));
  // link-details-1: the time names the plan's zone, as the dose's own time is shown in the person's. zone-short-1: Auckland
  // has no name in letters, so it is an offset.
  for(const [settings,clock] of [[{},'08:00 GMT+13'],[{time_format:'12'},'8:00 am GMT+13']]){
    const h=await boot(t,{plan,settings,today:async({ok,made})=>(await ok(`occurrences/${made.plan}:2026-12-26`,'POST',{jab:dose(TAKEN),scheduled_at:iso(when)})).logged_jab_id});
    assert.equal((await h.open()).rows[LABEL],'Planned dose for Sat 26 Dec · '+clock);assert.equal(await h.own(),'Sat 26 Dec · '+clock);
  }
});
test('a plan changed or ended after the dose was linked: the dose still says which planned dose it was',async t=>{
  const changes={'another time and amount':{plan:{...WEEKLY,local_time:'08:00',dose:5}},'another day':{plan:{...WEEKLY,start_date:'2026-12-26'}},ended:{action:'end'}};
  for(const [name,body] of Object.entries(changes))for(const [,role] of ROLES){
    const h=await boot(t,{role,seed:async({ok,made})=>{await ok('plans/'+made.plan,'PUT',body);}});
    assert.equal((await h.open()).rows[LABEL],PLANNED,name);assert.equal(await h.own(),'Fri 25 Dec · 17:00',name);
  }
  const h=await boot(t,{seed:async({ok,made})=>{await ok('plans/'+made.plan,'DELETE');}});assert.equal((await h.open()).rows[LABEL],PLANNED,'a deleted plan keeps its row and its links');
});
test('a dose without a link: the details are as before, to the letter, and so are they after the person removes the link',async t=>{
  for(const [name,role] of ROLES){
    const h=await boot(t,{role,today:async({ok})=>(await ok('jabs','POST',dose(TAKEN,{notes:'left side'}))).id}),d=await h.open();assert.deepEqual(d.names,['Date','Medicine','Dose','Notes','Source'],name);
    const {data}=await h.coach('GET','bootstrap'),html=detail(data,h.made.dose);
    assert.equal(/<dl class="view-details">[\s\S]*<\/dl>/.exec(html)[0],`<dl class="view-details"><dt>Date</dt><dd>25 Dec 2026, 14:34 <span>CET</span></dd><dt>Medicine</dt><dd class="notes">Tirzepatide</dd><dt>Dose</dt><dd class="notes">2.5${NBSP}mg</dd><dt>Notes</dt><dd class="notes">left side</dd><dt>Source</dt><dd class="notes">Manual</dd></dl>`,name);
    // The same dose with a link has one row more, and nothing else.
    const linked={...data,occurrence_overrides:[...data.occurrence_overrides,{plan_id:h.made.plan,original_date:TODAY,scheduled_at:null,status:'done',logged_jab_id:h.made.dose}]};
    assert.equal(detail(linked,h.made.dose),html.replace('<dt>Medicine</dt>',`<dt>${LABEL}</dt><dd class="notes">${PLANNED}</dd><dt>Medicine</dt>`),name);
  }
  const h=await boot(t);await h.ok(`occurrences/${h.made.plan}:${TODAY}`,'PUT',{action:'unlink',jab_id:h.made.dose,scheduled_at:iso(SLOT)});
  const {data}=await h.coach('GET','bootstrap');assert.equal(linkRow(detail(data,h.made.dose)),null);assert.equal(linkRow(detail(data,h.made.last))[1],'Planned dose for Fri 18 Dec · 17:00','the other dose keeps its own');
});
test('a link of the old planned list: nothing is shown, in both roles',async t=>{
  for(const [name,role] of ROLES){
    const h=await boot(t,{role,today:async({ok,made,DB})=>{
      const {id}=await ok('jabs','POST',dose(TAKEN));DB.sqlite.prepare("INSERT INTO planned_jabs(user_id,id,plan_id,original_at,scheduled_at,substance_id,dose,status,logged_jab_id) SELECT user_id,'legacy',id,?,?,'tirzepatide',2.5,'done',? FROM plans WHERE id=?").run(iso(SLOT),iso(SLOT),id,made.plan);return id;}});
    assert.deepEqual((await h.call('bootstrap')).data.legacy_jab_links,[{logged_jab_id:h.made.dose}],'the person’s own app is told of the link');
    const d=await h.open();assert.deepEqual(d.names,['Date','Medicine','Dose','Source'],name);assert.equal(await h.own(),null,name+': as in Edit dose');
    // Also if the coach's data ever has that list.
    const {data}=await h.coach('GET','bootstrap');assert.equal(detail({...data,legacy_jab_links:[{logged_jab_id:h.made.dose}]},h.made.dose),detail(data,h.made.dose),name);
  }
});
test('a dose with another medicine than the planned one names the planned medicine; another name of the same medicine does not',async t=>{
  const other='Planned dose for Fri 25 Dec · 17:00 (planned medicine: Tirzepatide)';
  for(const [medication,amount,name,expected] of [['ozempic',1,'Ozempic',other],['mounjaro',2.5,'Mounjaro',PLANNED],['tirzepatide',2.5,'Tirzepatide',PLANNED]]){
    const h=await boot(t,{today:async({ok,slot})=>(await ok(slot(),'POST',{jab:dose(TAKEN,{medication_id:medication,dose:amount}),scheduled_at:iso(SLOT)})).logged_jab_id}),d=await h.open();
    assert.equal(d.rows.Medicine,name);assert.equal(d.rows[LABEL],expected,name);
  }
  // A custom medicine as the planned one: its name is typed text, so it is escaped. A planned medicine without a name is left out.
  const h=await boot(t,{role:1}),{data}=await h.coach('GET','bootstrap'),custom={...data,choices:[...data.choices,{id:'own',name:'<b>Sample</b> 5 mg',route:'Injection',custom:true}],plans:data.plans.map(p=>({...p,medication_id:'own'}))};
  assert.equal(linkRow(detail(custom,h.made.dose))[1],`Planned dose for Fri 25 Dec · 17:00 (planned medicine: &lt;b&gt;Sample&lt;/b&gt; 5${NBSP}mg)`);
  assert.equal(linkRow(detail({...custom,choices:data.choices},h.made.dose))[1],PLANNED);
});
test('no other details have the row: a weight, a supply, a side effect and a check-in with the id of a linked dose',async t=>{
  const h=await boot(t),{data}=await h.coach('GET','bootstrap'),id=h.made.dose,when=iso(TAKEN);
  const same={...data,weights:[{id,occurred_at:when,kg:80,source:'manual',date_only:0,notes:''}],raw_weights:undefined,vials:[{id,type:'Pen',name:'Sample pen'}],side_effects:[{id,occurred_at:when,effect_id:'effect-1',type:'Nausea',severity:1,notes:''}],check_ins:[{id,occurred_at:when,local_date:TODAY,timezone:ZONE,feeling:'Good'}]};
  for(const kind of ['weight','vial','effect','checkin']){const html=coachView.detail(same,kind,id,{now:NOW});assert.match(html,/<dt>/,kind);assert.doesNotMatch(html,/Counts as|lanned dose/,kind);}
});
test('the person’s own Edit dose is unchanged: the same line with its button, whatever a coach sees',async t=>{
  const h=await boot(t),{data}=await h.call('bootstrap'),jab=data.jabs.find(j=>j.id===h.made.dose),line='<div id="planned-link"><div class="planned-link"><p class="fine">Counts as your planned dose for Fri 25 Dec · 17:00</p><button type="button" class="text-action" data-remove-link>Remove link</button></div><div role="status" data-medicine-link></div></div>';
  assert.equal(jabController.plannedLinkHTML(data,jab,NOW),line);const html=renderJabForm(data,{jab,now:NOW});assert.equal(html.split(line).length,2);assert.doesNotMatch(html,/planned medicine:|Planned dose for/);
  // The person removes the link as before, and the coach's details follow.
  await h.ok(`occurrences/${h.made.plan}:${TODAY}`,'PUT',{action:'unlink',jab_id:jab.id,scheduled_at:iso(SLOT)});const after=(await h.coach('GET','bootstrap')).data;
  assert.deepEqual(occurrences(after,SLOT-1,SLOT+1).map(o=>o.status),['planned']);assert.equal(linkRow(detail(after,jab.id)),null);
});

test('coach-link-1 shell and wiring: the version, no new shell file, one source for the day and time, nothing kept on the device',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.equal(SHELL_PATHS.length,92);
  const source=readFileSync(new URL('../public/lib/coach-view.js',import.meta.url),'utf8');
  assert.match(source,/import \{ plannedLink, plannedWhen \} from '\.\/jab-controller\.js';/);assert.doesNotMatch(source,/fetch\(|[lL]ocalStorage|sessionStorage|document\.cookie|data-remove-link|unlink/);
});
test('coach-link-1 review pages: one h1, no script, form or vh units, and the row in both themes',async()=>{
  const {COACH_LINK_PAGES}=await import('../scripts/coach-link-previews.mjs');assert.deepEqual(COACH_LINK_PAGES,['01-coach-dose-linked','02-coach-dose-linked-dark']);
  COACH_LINK_PAGES.forEach((name,i)=>{
    const html=readFileSync(new URL(`../../previews/${name}.html`,import.meta.url),'utf8');assert.equal((html.match(/<h1\b/g)??[]).length,1,name);
    assert.ok(html.includes(`<html lang="en" data-theme="${i===1?'dark':'light'}">`),name);assert.ok(html.includes('--preview-width:1440px'),'fills the window it is looked at in');
    assert.doesNotMatch(html,/<script\b|<form\b|\d(?:[dsl]?vh|vmin|vmax)\b|<(?:iframe|img|link)\b[^>]*(?:src|href)="(?:https?:|\/)|@(?:media|container)[^{]*(?:height|orientation|aspect-ratio)/i,name);
    const body=html.split('<body>')[1],ids=[...body.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length,name+' duplicate id');
    assert.match(body,/<div class="preview-caption">Synthetic preview · (?:Light|Dark) theme · Fri 25 Dec 2026, 14:37 · /);assert.match(body,/<h2 id="view-detail-title">Dose<\/h2>/);
    assert.equal(linkRow(body)[1],PLANNED,name);assert.match(body,/Viewing Alex, running group · K4P8/);assert.doesNotMatch(body,/data-remove-link|data-edit=/);
  });
});
