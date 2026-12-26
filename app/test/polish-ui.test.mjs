import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDecimal } from '../public/lib/decimal.js';
import { logPayload, profilePayload, bindSupplyLinkDialog } from '../public/lib/logs-controller.js';
import { addition } from '../public/lib/jab-controller.js';
import { medicationPayload, renderMedicationDialog } from '../public/lib/medication-ui.js';
import { setupPayload, renderSetup } from '../public/lib/setup.js';
import { renderJabForm, renderJabs, renderSettings } from '../public/lib/render.js';
import { readPlanFields, renderPlanEditor, stepRow, renderPhases, renderMonthEntries } from '../public/lib/planner-ui.js';
import { renderWeight, renderWeightEntries, renderWeightChart, renderAllLogs, renderLogForm, renderFeelings, renderVials, linkableJabs, renderSupplyLinkDialog, supplyLinkTotal } from '../public/lib/logs-ui.js';
import { weightFacts, compareWeights } from '../public/lib/logs.js';
import { SHELL_VERSION, SHELL_PATHS } from '../public/lib/shell-cache.js';
import { withLogs, plannerFixture, FIXTURE_NOW as now } from '../scripts/fixtures.mjs';
const read=p=>readFileSync(new URL(previewName(p),import.meta.url),'utf8'),css=read('../public/styles.css');
const data=()=>withLogs(plannerFixture());

test('polish 1/8: latest three weights stay before the hidden remainder, stable ties and empty/small lists',()=>{
  const d=data();d.weights[0]={...d.weights[0],id:'new-today',date_only:1,entry_date:'2030-03-14',occurred_at:new Date(now).toISOString()};
  const html=renderWeightEntries(d,{now}),visible=html.split('<div class="list-remainder"')[0],rest=html.slice(html.indexOf('<div class="list-remainder"'));
  assert.equal((visible.match(/<article/g)||[]).length,3);assert.equal((rest.match(/<article/g)||[]).length,d.weights.length-3);
  assert.match(visible,/data-id="new-today"/);assert.match(rest,/<div class="list-remainder" id="weight-entries-more" hidden>/);
  assert.match(rest,/aria-expanded="false">Show all 6<\/button>/);assert.equal(weightFacts(d.weights,now,d.settings.timezone).last.id,'new-today');
  const same={...d.weights[1],id:'z'};assert.ok(compareWeights({...same,id:'a'},same,d.settings.timezone)<0);
  assert.doesNotMatch(renderWeightEntries({...d,weights:d.weights.slice(0,3)},{now}),/<details/);
  assert.match(renderWeightEntries({...d,weights:[]},{now}),/No weights logged/);
});
test('polish 2: every native summary shares a full-width turning chevron and keeps native keyboard semantics',()=>{
  assert.match(css,/summary\{[^}]*min-height:44px;[^}]*display:flex;[^}]*list-style:none/);
  assert.match(css,/summary::after\{[^}]*margin:0 6px 0 0;flex:none/);
  assert.match(css,/details\[open\]>summary::after\{transform:rotate\(45deg\)/);
  assert.match(css,/summary::-webkit-details-marker\{display:none/);
  const d=data(),html=renderWeight(d,{now})+renderFeelings(d,{now,history:true})+renderPhases(d,now)+renderSettings(d,{now});
  assert.ok((html.match(/<summary\b/g)||[]).length>8);assert.doesNotMatch(html,/<summary[^>]*(?:role=|tabindex=|onclick=)/);
  assert.match(css,/details\[open\]>summary \.disclosure-show\{display:none/);
  assert.match(renderMonthEntries(d,'2030-03',{now}),/class="disclosure-link" href="#all-entries\/2030-03-31"/);
  assert.match(renderMonthEntries(d,'2030-03',{now,showAll:true}),/data-see-logs="2030-03-31">All March entries/);
});
test('polish 3/4: BMI is separated, bold Doses sits beside dots and SVG coordinates track display width',()=>{
  const d=data(),html=renderWeight(d,{now});assert.match(html,/<dl class="weight-facts weight-bmi">/);
  assert.match(css,/\.weight-bmi\{border-top:1px solid var\(--border\);padding-top:16px/);
  for(const width of [280,320,350,600]){
    const chart=renderWeightChart(d,{now,width});assert.ok(chart.includes(`viewBox="0 0 ${width} 202"`));
    assert.match(chart,/<text class="axis weight-jab-label" x="4" y="168">Doses<\/text>/);
    const points=[...chart.matchAll(/data-weight-jab="[^"]+" cx="([^"]+)"/g)].map(m=>Number(m[1]));
    assert.ok(points.length);assert.ok(points.every(x=>x>=58&&x<=width-16));
  }
  assert.match(css,/\.weight-jab-label\{font-weight:600;fill:var\(--text\)/);
  assert.match(read('../public/app.js'),/renderWeightChart\(data,\{now,width:Math.min\(600,host.clientWidth\),height,crosshair:weightCrosshair\}\)/);
  assert.match(read('../public/app.js'),/lastWidth=host.clientWidth;lastHeight=host.clientHeight;paintWeightChart\(\)/);
});
test('polish 5/6: log kind/name alone is semibold; laptop dates follow with a small wrapping gap',()=>{
  const d=data(),html=renderAllLogs(d,{now});
  assert.match(html,/<span class="log-entry-title"><strong>Ozempic<\/strong> · <span class="entry-unit">0.8\u00a0mg<\/span><\/span><span class="entry-date fine">/);
  assert.match(html,/<strong>Weight<\/strong> · <span class="entry-unit">[\d.]+\u00a0kg/);
  assert.match(html,/<strong>Check-in<\/strong> · <span class="entry-unit">Mood: (Good|OK|Poor)/);
  assert.doesNotMatch(html,/<strong>[^<]*(?:\smg|\skg| · Poor)<\/strong>/);
  assert.match(css,/\.log-entry\{font-weight:400\}/);assert.match(css,/\.log-entry strong\{display:inline;font-weight:600\}/);
  const laptop=css.slice(css.indexOf('/* All entries on laptops:'));
  assert.match(laptop,/@media\(min-width:761px\)\{\s*\.logs-list \.log-entry\{display:flex;flex-wrap:wrap;column-gap:8px/);
  assert.match(laptop,/\.log-entry-title\+\.fine\{flex:0 1 auto;margin-top:0;text-align:left;white-space:normal/);
  assert.match(css,/\.log-entry>\.log-entry-title,\.log-entry>span\{display:block/);
  assert.match(renderJabs(d,{now}),/<p class="entry-date">/);assert.match(renderWeightEntries(d,{now}),/<h3 class="log-value">/);
  assert.match(renderFeelings(d,{now,history:true}),/<p class="entry-subject"><span class="entry-unit">Mood: (Good|OK|Poor)<\/span><\/p><p class="entry-date">[^<]+Time not set<\/p>/);
  assert.match(css,/\.feeling-history strong\{font-weight:600\}/);assert.match(css,/\.feeling-history \.entry-date\{color:var\(--muted\);font-weight:400/);
  d.choices=d.choices.map(m=>({...m,name:'<img src=x>'}));assert.doesNotMatch(renderAllLogs(d,{now}),/<img/);
});
test('polish 7: shared decimal grammar accepts both marks, preserves exponent input and rejects malformed input (60579: clear grouping is read)',()=>{
  for(const [raw,expected] of [['1,5',1.5],['1.5',1.5],[' ,5 ',.5],['1,',1],['1.5e2',150],['1,5e2',150],['0',0],['-1,5',-1.5],['1.234,5',1234.5],['1,234.5',1234.5]])assert.equal(parseDecimal(raw),expected,raw);
  for(const raw of ['',null,'1,2,3','0x10','Infinity','NaN','1 500','1e999','bad'])assert.ok(Number.isNaN(parseDecimal(raw)),String(raw));
  assert.ok(Number.isNaN(parseDecimal('0,0000009',{min:.000001})));assert.equal(parseDecimal('0,000001',{min:.000001}),.000001);
});
test('polish 7: every decimal field uses text and decimal inputmode, required fields remain and a new plan\'s dose stays empty',()=>{
  const d=data(),html=[renderJabForm(d,{now}),renderPlanEditor(d,{now}),stepRow(),renderLogForm('weight',d,{now}),renderLogForm('vial',d,{now,item:{type:'Pack'}}),renderLogForm('vial',d,{now}),renderSettings(d,{now}),renderSetup({timezone:'UTC',time_format:'24',weight_unit:'lb'},{now}),renderMedicationDialog()].join('');
  const names=new Set();
  for(const m of html.matchAll(/<input\b[^>]+>/g)){
    const name=m[0].match(/name="([^"]+)"/)?.[1];
    if(['dose','step_dose','weight','height_cm','height_inches','goal_weight','current_weight','total_mg','total_ml','tablets_per_pack','mg_per_tablet','halfLife','tmax','F'].includes(name)){
      names.add(name);assert.match(m[0],/type="text" inputmode="decimal"/);assert.doesNotMatch(m[0],/type="number"/);
    }
  }
  // dose-prefill-1 (456b): a new Log dose starts from the person's last Ozempic amount; a new plan is a dose decision and stays empty.
  assert.equal(names.size,14);assert.match(renderJabForm(d,{now}),/name="dose" required autocomplete="off" value="0.8">/);
  assert.match(renderPlanEditor(d,{now}),/name="dose" type="text" inputmode="decimal" required autocomplete="off" aria-label="[^"]*">/);
  assert.match(renderLogForm('weight',d,{now}),/name="weight" type="text" inputmode="decimal" required value=""/);
});
test('polish 7: add/edit/plan/setup/profile/supply/level payloads convert to numbers with existing domain checks',()=>{
  const d=data(),f={date:'2030-03-14',time:'10:00',timezone:'Europe/Copenhagen',medication_id:'ozempic',dose:'1,5',site_id:'site-1',notes:''};
  assert.equal(addition(f,d,now).body.jab.dose,1.5);
  assert.equal(logPayload('weight',{...f,time:'',weight:'84,9'},d,null).kg,84.9);
  const fluid=logPayload('vial',{type:'Pen',medication_id:'ozempic',total_mg:'6,4',total_ml:'1,2'},d,null);assert.equal(fluid.total_mg,6.4);assert.equal(fluid.total_ml,1.2);
  const pack=logPayload('vial',{type:'Pack',tablets_per_pack:'30,0',mg_per_tablet:'1,5'},d,null);assert.equal(pack.tablets_per_pack,30);assert.equal(pack.mg_per_tablet,1.5);
  assert.deepEqual(profilePayload({height_cm:'175,5',goal_weight:'75,5'},{weight_unit:'kg'}),{height_cm:175.5,goal_weight_kg:75.5});
  assert.throws(()=>profilePayload({height_cm:'99,9',goal_weight:''},{weight_unit:'kg'}),/Enter a height from 100 to 250 cm\./);
  // 87b: whole feet with inches of 12 say the inches field's sentence.
  assert.throws(()=>profilePayload({height_feet:'5',height_inches:'12,0',goal_weight:''},{weight_unit:'lb'}),/Enter inches from 0 to less than 12\./);
  const pk=medicationPayload({name:'Own',halfLife:'30,5',tmax:'3,5',F:'0,8'});assert.equal(pk.halfLife,30.5);assert.equal(pk.tmax,3.5);assert.equal(pk.F,.8);
  assert.throws(()=>medicationPayload({name:'Own',halfLife:'30',tmax:'',F:'0,8'}),/all three/);
  assert.throws(()=>medicationPayload({halfLife:'30',tmax:'3',F:'1,1'}));
  const setup=setupPayload({timezone:'UTC',time_format:'24',weight_unit:'kg',height_cm:'175,5',current_weight:'84,9',goal_weight:'75,5'});assert.equal(setup.current_weight_kg,84.9);
  const fields=new FormData();for(const [k,v] of Object.entries({medication_id:'ozempic',rule:'interval',interval_days:'7',start_date:'2030-03-15',local_time:'10:00',dose:'1,5',step_date:'2030-03-22',step_dose:'2,5'}))fields.append(k,v);
  const plan=readPlanFields(fields,d.settings);assert.equal(plan.dose,1.5);assert.equal(plan.steps[0].dose,2.5);
  fields.set('dose','-1,5');assert.throws(()=>readPlanFields(fields,d.settings),/dose/i);
  assert.match(read('../public/app.js'),/dose:parseDecimal\(f.dose,\{min:.000001\}\)/);
});
test('polish 9: dialog offers only compatible unlinked doses newest first, with escaped site/time and selected totals',()=>{
  const d=data(),s=d.vials[0];d.jabs.slice(0,3).forEach(j=>{j.vial_id=null;});
  d.jabs.push({...d.jabs[0],id:'other',brand_id:'wegovy'});
  const options=linkableJabs(d,s,{now});assert.equal(options.length,3);assert.equal(options[0].id,d.jabs[0].id);
  const html=renderSupplyLinkDialog(d,s,{now,selectedIds:[options[0].id]});assert.equal((html.match(/type="checkbox"/g)||[]).length,3);assert.equal((html.match(/ checked/g)||[]).length,1);
  assert.match(html,/Abdomen/);assert.match(html,/Selected: 0.8\u00a0mg · supply holds 6.4\u00a0mg/);assert.doesNotMatch(html,/value="other"/);
  assert.match(renderVials(d,{now}),/data-link-jabs=/);
  assert.deepEqual(linkableJabs(d,{...s,active:0},{now}),[]);
  // The data contains the same supply, so substitute the inactive snapshot too.
  const inactive={...d,vials:d.vials.map(v=>v.id===s.id?{...v,active:0}:v)};
  assert.match(renderSupplyLinkDialog(inactive,inactive.vials[0],{now}),/Reopen this supply/);
  const over={...s,total_mg:.1};assert.match(supplyLinkTotal(over,{...d,vials:[over]},[options[0].id],{now}),/You can still save/);
});
function dialogDouble(d,s){
  const node=()=>({listeners:{},disabled:false,textContent:'',innerHTML:'',addEventListener(k,fn){this.listeners[k]=fn;}});
  const button=node(),error=node(),total=node(),choices=linkableJabs(d,s,{now}).map(j=>({...node(),value:j.id,checked:false})),close=[node(),node()];
  const form={...node(),querySelector:s=>s==='[type="submit"]'?button:s==='[role="alert"]'?error:total,querySelectorAll:()=>choices};
  const dialog={...node(),closed:0,close(){this.closed++;},querySelector:()=>form,querySelectorAll:()=>close};
  return {dialog,form,button,error,total,choices,close,submit:()=>form.listeners.submit({preventDefault(){}})};
}
test('polish 9: real dialog controller handles selection, exact request, Cancel, duplicate submit, error and offline',async()=>{
  const d=data(),s=d.vials[0];d.jabs.slice(0,3).forEach(j=>{j.vial_id=null;});
  const h=dialogDouble(d,s),calls=[];let release,ready=true,linked=0;
  bindSupplyLinkDialog(h.dialog,{data:d,supply:s,now,canSubmit:()=>ready,api:(...args)=>{calls.push(args);return new Promise(resolve=>{release=resolve;});},onLinked:()=>{linked++;h.dialog.close();}});
  assert.equal(h.button.disabled,true);await h.submit();assert.equal(calls.length,0);
  h.close[0].onclick();assert.equal(h.dialog.closed,1);assert.equal(calls.length,0);
  h.choices[0].checked=true;h.form.listeners.change();assert.equal(h.button.disabled,false);assert.match(h.total.innerHTML,/Selected: 0.8\u00a0mg/);
  const pending=h.submit();assert.equal(h.button.disabled,true);assert.ok(h.choices.every(c=>c.disabled));await h.submit();assert.equal(calls.length,1);
  let prevented=false;h.dialog.listeners.cancel({preventDefault(){prevented=true;}});assert.equal(prevented,true);h.close[1].onclick();assert.equal(h.dialog.closed,1);
  assert.deepEqual(calls[0],['link-jabs','POST',{vial_id:s.id,jab_ids:[d.jabs[0].id]}]);release({linked:1});await pending;assert.equal(linked,1);
  const error=dialogDouble(d,s);error.choices[0].checked=true;
  bindSupplyLinkDialog(error.dialog,{data:d,supply:s,now,canSubmit:()=>ready,api:async()=>{throw new Error('Changed. Reload.');},onLinked:()=>assert.fail()});
  await error.submit();assert.equal(error.dialog.closed,0);assert.equal(error.choices[0].checked,true);assert.equal(error.button.disabled,false);assert.equal(error.error.textContent,'Changed. Reload.');
  ready=false;await error.submit();assert.equal(error.button.disabled,true);assert.ok(error.choices.every(c=>c.disabled));
});
test('polish 10: stylesheet has no text size below 14 px, including relative sizes, labels and small elements',()=>{
  const audit=source=>{
    for(const m of source.matchAll(/font-size\s*:\s*([\d.]+)(px|em|rem|%)/g)){
      const size=Number(m[1])*(m[2]==='px'?1:m[2]==='%'?.14:14);assert.ok(size>=14,m[0]);
    }
    assert.match(source,/small\{font-size:14px\}/);assert.match(source,/\.weight-facts dt\{font-size:14px;color:var\(--text\)/);
    assert.match(source,/label\{display:block;font-size:14px/);
  };
  audit(css);assert.throws(()=>audit(css+'.axis{font-size:12px}'));audit(css+'.axis{font-size:14px}');
  assert.throws(()=>audit(css+'.caption{font-size:.8em}'));
  for(const width of [320,360,390]){
    // Bounded box arithmetic, not a browser font/overflow measurement.
    const content=width-40,cell=(content-1)/7-9;assert.ok(cell>=28,'Two 14 px digits fit the calendar content box');
    const overview=125+8+(52+18)+6+(29+18);assert.ok(overview<=content,'Heading/actions use the unchanged phone budget');
  }
  assert.doesNotMatch(css,/\.calendar-(?:entry|dose)\{[^}]*text-overflow:ellipsis/);
  assert.match(css,/\.overview-actions button\{font-size:14px;padding:10px 8px/);
});
test('timed check-ins keep compact choice order and move earlier date editing into the shared Logs form',()=>{
  const html=renderFeelings(data(),{now,history:true});assert.doesNotMatch(html,/name="feeling_date"|type="time"/);
  assert.ok(html.indexOf('data-rating="Good"')<html.indexOf('data-rating="OK"'));
  assert.ok(html.indexOf('data-rating-kind="cravings"')<html.indexOf('data-rating-kind="readiness"'));
  assert.match(html,/data-log-new="checkin"/);assert.match(html,/data-log-edit="checkin"/);
  assert.match(css,/\.checkin-panel \.daily-rating\{grid-template-columns:74px minmax\(0,1fr\)\}/);
});
test('polish previews and shell include the new dialog, comma input and dependency',()=>{
  assert.equal(SHELL_VERSION,'plan-edit-zone-1');assert.ok(SHELL_PATHS.includes('/lib/decimal.js'));
  const link=read('../../preview/supplies-link-jabs-phone.html'),comma=read('../../preview/decimal-comma-phone.html');
  assert.match(link,/Link earlier doses/);assert.equal((link.match(/ checked/g)||[]).length,1);assert.match(link,/supply holds 6.4\u00a0mg/);
  assert.match(comma,/name="weight" type="text" inputmode="decimal" required value="84,9"/);
  assert.doesNotMatch(link+comma,/<script|<form\b/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
