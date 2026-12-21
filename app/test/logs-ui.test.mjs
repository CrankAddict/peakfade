import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { logsFixture, plannerFixture, withLogs, weightPreviewFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { shell, renderJabForm, renderSettings, renderHome } from '../public/lib/render.js';
import { renderWeight,renderWeightChart,renderEffects,renderVials,renderLogForm,fromOptions } from '../public/lib/logs-ui.js';
import { openLog,logClick,logPayload } from '../public/lib/logs-controller.js';
import { kgToUnit } from '../public/lib/logs.js';
test('log navigation stays at four main links with explicit secondary destinations',()=>{
  const pages = {'all-entries':'all-entries',jabs:'doses',wellness:'wellness',recap:'recap',vials:'supplies'};
  for(const [tab,address] of Object.entries(pages)){
    const html=shell('content',tab),main=html.match(/<nav aria-label="Main navigation">([\s\S]*?)<\/nav>/)[1];
    assert.equal([...main.matchAll(/<a /g)].length,4);assert.match(main,/href="#doses" aria-current="page">Logbook/);
    assert.ok(html.includes(`href="#${address}" aria-current="page"`));
    assert.doesNotMatch(html, /href="#(?:jabs|vials)(?:["/?])/);
  }
});
test('the Logbook link across the rest of the shell and both supply links use canonical addresses',()=>{
  const data=withLogs(plannerFixture());
  for(const tab of ['home','plan','settings','support','sources','setup','invitations']){
    const html=shell('',tab);
    assert.match(html, /href="#doses"[^>]*>Logbook</);
    assert.doesNotMatch(html, /href="#(?:jabs|vials)(?:["/?])/);
  }
  for(const vials of [data.vials,[]]){
    const html=renderJabForm({...data,vials},{now:FIXTURE_NOW});
    assert.match(html,/href="#supplies" data-(?:manage-supplies|add-pen)/);
    assert.doesNotMatch(html,/href="#(?:jabs|vials)(?:["/?])/);
  }
});
test('weight chart has jab markers, labelled units and facts without judgement or goals',()=>{
  const data=logsFixture(),html=renderWeight(data,{now:FIXTURE_NOW});
  assert.match(html,/data-weight-jab=/);assert.match(html,/Since start/);assert.match(html,/Over the last 4 weeks/);assert.doesNotMatch(html,/\b(?:overweight|obesity|ideal|good|bad|success|failure)\b/i);
  const lb=renderWeight({...data,settings:{...data.settings,weight_unit:'lb'}},{now:FIXTURE_NOW});assert.match(lb,/>lb<\/text>/);assert.doesNotMatch(lb,/NaN|Infinity/);
  const single=renderWeightChart({...data,weights:[data.weights[0]]});assert.doesNotMatch(single,/NaN|Infinity/);
});
test('vial forms contain no numeric presets and From does not fill a dose',()=>{
  const data=withLogs(plannerFixture());
  const form=renderLogForm('vial',data,{now:FIXTURE_NOW});for(const name of ['total_mg','total_ml'])assert.match(form,new RegExp('name="'+name+'"[^>]*value=""'));
  assert.doesNotMatch(form,/syringe|units|priming field|preset/i);
  // dose-prefill-1 (456b): the amount is the person's last Ozempic dose, never anything from the supply.
  const jab=renderJabForm(data,{now:FIXTURE_NOW}),own=String(data.jabs.filter(j=>j.brand_id==='ozempic'&&Date.parse(j.occurred_at)<=FIXTURE_NOW).sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)).at(-1).dose);
  assert.match(jab,/<option value="synthetic-pen" selected>/);assert.deepEqual([...jab.matchAll(/<input[^>]*name="dose"[^>]*value="([^"]*)"/g)].map(m=>m[1]),[own]);
  assert.match(fromOptions(data,'mounjaro'),/value="synthetic-vial" selected>Second medication · Vial/);assert.doesNotMatch(fromOptions(data,'wegovy'),/synthetic-pen/);
  data.vials[0].active=0;assert.doesNotMatch(fromOptions(data,'ozempic'),/synthetic-pen/);assert.match(fromOptions(data,'ozempic',data.jabs[0]),/selected>Current pen · Pen · Empty/);
  const html=renderVials(data,{now:FIXTURE_NOW});assert.match(html,/left \(estimate\)/);assert.match(html,/Pens hold a little extra for priming/);assert.match(html,/<details class="empty-vials"><summary class="disclosure-toggle">Empty/);assert.match(html,/>Reopen<\/button>/);
});
test('new views escape user text and respect CSP, themes and the saved time format',()=>{
  const data=logsFixture();data.effect_types[0].name='<script>effect</script>';data.weights[0].notes='<img onerror=bad>';data.vials[0].name='<svg onload=bad>';
  for(const html of [renderWeight(data,{now:FIXTURE_NOW}),renderEffects(data,{now:FIXTURE_NOW}),renderVials(data,{now:FIXTURE_NOW}),renderLogForm('effect',data)]){
    assert.doesNotMatch(html,/<script|<img|<svg onload|<[^>]*\son\w+=|<[^>]*\sstyle=/);assert.doesNotMatch(html,/[—!]/);
  }
  data.settings.time_format='12';assert.match(renderLogForm('effect',data,{now:FIXTURE_NOW}),/name="time" type="time" required value=""/);
  assert.match(renderLogForm('weight',data,{now:FIXTURE_NOW}),/Time \(optional\)/);
  const s=renderSettings(data);assert.match(s,/Weight unit/);for(const file of ['data.json','jabs.csv','weights.csv','side-effects.csv'])assert.ok(s.includes(`/api/export/${file}`));
});
test('payload conversion preserves unchanged kg and seconds on edits, including DST folds',()=>{
  const data=logsFixture();data.settings.weight_unit='lb';
  const item={id:'w',kg:20,occurred_at:'2026-10-25T01:30:42.123Z',date_only:0};
  const f={date:'2026-10-25',time:'02:30',fold:'reject',weight:String(kgToUnit(item.kg,'lb')),notes:'Edited'};
  const p=logPayload('weight',f,data,item);assert.equal(p.kg,20);assert.equal(p.occurred_at,item.occurred_at);
  assert.equal(logPayload('weight',{...f,time:''},data,item).occurred_at,null);
  assert.throws(()=>logPayload('effect',{...f,date:'2026-03-29',time:'02:30',effect_id:'effect-1',severity:'2'},data,null),/did not exist/);
});
test('real logging handlers save, edit, delete, mark empty and reopen, and retain failed inputs',async t=>{
  const old={document:globalThis.document,FormData:globalThis.FormData,confirm:globalThis.confirm};t.after(()=>Object.assign(globalThis,old));
  const data=withLogs(plannerFixture()),calls=[],button={disabled:false},error={textContent:''},readout={textContent:''},form={listeners:{},values:{},addEventListener(name,fn){this.listeners[name]=fn;},querySelector:s=>s.startsWith('[name=')?null:(s==='[role="alert"]'||s===':scope > [role="alert"]')?error:s==='#strength-readout'?readout:button};
  const closeButton={},dialog={listeners:{},showModal(){this.open=true;},close(){this.open=false;this.listeners.close?.();},addEventListener(n,fn){this.listeners[n]=fn;},querySelector:s=>s==='form'?form:closeButton};
  globalThis.document={querySelector:()=>dialog};globalThis.FormData=class{constructor(form){this.entries=Object.entries(form.values);}[Symbol.iterator](){return this.entries[Symbol.iterator]();}};globalThis.confirm=()=>true;
  let loaded=0,fail=false;const context={data,dialogRoot:{innerHTML:'',contains(){return true;}},api:async(...args)=>{calls.push(args);if(fail)throw new Error('Synthetic save failure');},load:async()=>{loaded++;},message:()=>{}};
  await logClick({dataset:{logNew:'weight'}},context);assert.equal(dialog.open,true);
  form.values={date:'2030-03-14',time:'',fold:'reject',weight:'82',notes:'Saved'};await form.listeners.submit({preventDefault(){}});assert.equal(calls.at(-1)[0],'weights');assert.equal(calls.at(-1)[2].kg,82);assert.equal(loaded,1);assert.equal(dialog.open,false);
  openLog('effect',null,context);form.values={date:'2030-03-14',time:'10:00',fold:'reject',effect_id:'effect-1',severity:'3',notes:'Saved'};
  fail=true;await form.listeners.submit({preventDefault(){}});assert.equal(button.disabled,false);assert.equal(dialog.open,true);assert.equal(error.textContent,'Synthetic save failure');
  fail=false;await form.listeners.submit({preventDefault(){}});assert.equal(calls.at(-1)[0],'side-effects');assert.equal(calls.at(-1)[2].severity,3);
  openLog('vial',data.vials[0].id,context);form.values={type:'Pen',name:'Edited pen',medication_id:'ozempic',total_mg:'6.4',total_ml:'1.2',first_used_override:''};form.listeners.input();assert.match(readout.textContent,/5.33\u00a0mg\/mL/);
  await form.listeners.submit({preventDefault(){}});assert.equal(calls.at(-1)[1],'PUT');assert.equal(calls.at(-1)[2].total_mg,6.4);
  await logClick({dataset:{vialStatus:data.vials[0].id}},context);assert.equal(calls.at(-1)[2].active,0);data.vials[0].active=0;await logClick({dataset:{vialStatus:data.vials[0].id}},context);assert.equal(calls.at(-1)[2].active,1);
  await logClick({dataset:{logDelete:'weight',id:'w'}},context);assert.deepEqual(calls.at(-1),['weights/w','DELETE']);
});
test('all eleven previews are self-contained and the added fixtures use shared renderers',()=>{
  const read=name=>readFileSync(new URL(previewName(`../../preview/${name}.html`),import.meta.url),'utf8');
  const names=['home-phone','plan-phone','plan-editor-phone','graph-desktop','log-jab','switch-drugs','weight-phone','side-effects-phone','side-effects-desktop','vials-phone','settings-phone'];
  for(const name of names){const html=read(name);assert.doesNotMatch(html,/<script|<form\b|<link|\ssrc=|href="[#/]|\son\w+=|@import|url\(|\bNaN\b|\bInfinity\b/i);assert.match(html,/<style>/);assert.match(html,/<svg/);}
  for(const name of ['side-effects-phone','settings-phone'])assert.match(read(name),/data-theme="dark"/);
  assert.match(read('weight-phone'),/--preview-width:390px/);assert.match(read('side-effects-desktop'),/--preview-width:1280px/);
  assert.match(read('home-phone'),/After your recent doses you logged nausea on day 3, 3 of 3 times\./);
  assert.match(read('log-jab'),/<select name="vial_id">/);assert.match(read('side-effects-phone'),/<h1>Doses<\/h1>/);
  assert.match(read('vials-phone'),/Enough for planned doses until about/);assert.match(read('vials-phone'),/About \d+ doses left/);
  assert.match(read('settings-phone'),/Download your data/);
  assert.ok(read('weight-phone').includes(renderWeight(weightPreviewFixture(),{now:FIXTURE_NOW}).replace('<details class="panel weight-entries">','<details class="panel weight-entries" open>').replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>')));
  assert.ok(read('side-effects-desktop').includes(renderEffects(logsFixture(true),{now:FIXTURE_NOW}).replace(/<(\/?)form\b/g,'<$1div').replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>')));
  assert.ok(renderHome(withLogs(plannerFixture()),{now:FIXTURE_NOW}).includes('After your recent doses you logged'));
});
import { previewName } from '../scripts/recap-fixtures.mjs';

// dose-text-1 (Glemway/CagriSema step 4, PLAN CP5), with the switch on as in CP3 and CP4 (test/combination-fixture.mjs).
// One injection is one entry; its dose reads as on the pen, "1.7 mg/1.7 mg", never a sum.
import { combinationAccount, COMBO_NOW, NBSP } from './combination-fixture.mjs';
import { renderAllLogs, logRowText, searchRows } from '../public/lib/logs-ui.js';
import { allLogEntries } from '../public/lib/logs.js';
import { renderDayView } from '../public/lib/day-view.js';
const pair=amount=>`${amount}${NBSP}mg/${amount}${NBSP}mg`;
const logRows=html=>[...html.matchAll(/<button type="button" class="log-entry"[\s\S]*?<\/button>/g)].map(m=>m[0]).filter(row=>row.includes('data-log-kind="jab"'));
test('dose-text-1: Logbook rows show a combination dose as on the pen, one entry per injection, and a search for "1.7" finds it',async t=>{
  const a=await combinationAccount(t),{data}=a,now=COMBO_NOW,html=renderAllLogs(data,{now}),rows=logRows(html),row=id=>rows.find(r=>r.includes(`data-edit="${a.ids[id]}"`));
  assert.equal(rows.length,3,'one entry per injection');
  assert.ok(row('glemway').includes(`<strong>Glemway</strong> · <span class="entry-unit">${pair('1.7')}</span>`));
  assert.ok(row('cagrisema').includes(`<strong>CagriSema</strong> · <span class="entry-unit">${pair('1')}</span>`));
  assert.ok(row('wegovy').includes(`<strong>Wegovy</strong> · <span class="entry-unit">2.4${NBSP}mg</span>`),'another medicine is unchanged');
  // A compact row stays one line: no substances under it, and never a summed amount.
  assert.doesNotMatch(html,/dose-parts|Cagrilintide|(?<![\d.])3[.,]4(?!\d)|(?<![\d.])2(?: | )mg/);
  // The search text is what the row shows; "1.7" finds the Glemway entry and nothing else.
  const entries=allLogEntries(data,{now}),jab=id=>entries.find(r=>r.item.id===a.ids[id]);
  assert.equal(logRowText(data,jab('glemway')),`Glemway · ${pair('1.7')} · ${pair('1.7')} · Abdomen Upper Left`);
  assert.equal(logRowText(data,jab('wegovy')),`Wegovy · 2.4${NBSP}mg · 2.4${NBSP}mg · Abdomen Upper Left`);
  for(const search of ['1.7','1.7 mg/1.7 mg','glemway 1.7'])assert.deepEqual(entries.filter(searchRows(data,search)).map(r=>r.item.id),[a.ids.glemway],search);
  assert.deepEqual(entries.filter(searchRows(data,'2.4')).map(r=>r.item.id),[a.ids.wegovy]);
  const found=renderAllLogs(data,{now,search:'1.7'});assert.deepEqual(logRows(found).map(r=>/data-edit="([^"]+)"/.exec(r)[1]),[a.ids.glemway]);
  assert.match(found,/1 matching entry/);
});
test('dose-text-1: the day view (Plan calendar, Recap, Wellness, All entries and Last 7 days) lists a combination dose\'s substances under it',async t=>{
  const a=await combinationAccount(t),{data}=a,now=COMBO_NOW;
  // A logged dose: its pair on the line and each substance on its own line under it, inside the row.
  const logged=renderDayView(data,'2026-11-30',{now});
  assert.ok(logged.includes(`<strong>Glemway</strong> · <span class="entry-unit">${pair('1.7')}</span>`));
  assert.ok(logged.includes(`<span class="entry-details muted dose-parts">Semaglutide 1.7${NBSP}mg<br>Cagrilintide 1.7${NBSP}mg</span></button>`));
  // A planned dose: the same, as a list; the Wegovy dose planned the same day has none.
  const planned=renderDayView(data,'2026-12-01',{now});
  assert.ok(planned.includes(`Glemway · <span class="entry-unit">${pair('1.7')}</span></strong>`));
  assert.ok(planned.includes(`<ul class="entry-details muted dose-parts"><li>Semaglutide 1.7${NBSP}mg</li><li>Cagrilintide 1.7${NBSP}mg</li></ul>`));
  assert.equal((planned.match(/dose-parts/g)??[]).length,1);assert.ok(planned.includes(`Wegovy · <span class="entry-unit">2.4${NBSP}mg</span></strong>`));
  assert.doesNotMatch(renderDayView(data,'2026-11-16',{now}),/dose-parts|\/2\.4/,'a Wegovy day is unchanged');
});
test('dose-text-1: with the switch off nothing new shows, and every other medicine\'s text is unchanged',async t=>{
  const off=await combinationAccount(t,{enabled:false,doses:[['wegovy','2026-11-16T08:00:00.000Z',2.4]],plans:[]}),now=COMBO_NOW;
  assert.ok(!off.data.choices.some(m=>m.components));
  const html=renderAllLogs(off.data,{now})+renderDayView(off.data,'2026-11-16',{now});
  assert.doesNotMatch(html,/dose-parts|\/2\.4|Glemway|CagriSema/);assert.ok(html.includes(`<strong>Wegovy</strong> · <span class="entry-unit">2.4${NBSP}mg</span>`));
});
