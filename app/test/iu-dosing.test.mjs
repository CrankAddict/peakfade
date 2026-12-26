import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { customDoseUnit, levelText } from '../public/lib/catalog.js';
import { updateDoseLabels } from '../public/lib/medication-ui.js';
import { validatePhaseText } from '../public/lib/phases.js';
import { MCP_TOOLS } from '../server/mcp-tools.js';
import { database } from './d1.mjs';
import { writeFixture, dose, planned } from './api-write-fixtures.mjs';
import { mcpFixture } from './mcp-fixtures.mjs';
import { chartMarkup } from '../mcp-ui/charts.js';
import { undoRound5Part2a } from './round5-2a-words.mjs';
import { chartData } from '../server/mcp-chart.js';
import { FIXTURE_NOW as now } from '../scripts/fixtures.mjs';
import { iuFixture } from '../scripts/iu-previews.mjs';
import { renderHome, renderJabs, renderJabForm } from '../public/lib/render.js';
import { renderPlan, renderPlanEditor, renderMoveForm } from '../public/lib/planner-ui.js';
import { renderAllLogs,renderVials,renderLogForm,renderSupplyLinkDialog } from '../public/lib/logs-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
// 410a: the Plan calendar and Recap cells open the same shared day view.
const recapDay=(data,day,options={})=>renderDayView(data,day,{now:options.now});
const planDay=(data,day,options={})=>renderDayView(data,day,{now:options.now});
import { renderDueCard } from '../public/lib/due-ui.js';
import { historyPanel } from '../public/lib/coach-history.js';
import { detail } from '../public/lib/coach-view.js';
import { reminderPreview } from '../public/lib/reminders-ui.js';
import { pushBody } from '../public/lib/reminders.js';
import { occurrence } from '../public/lib/planner.js';
import { searchReference } from '../public/lib/reference.js';
import { renderChart } from '../public/lib/chart.js';
import { levelAt } from '../public/lib/engine.js';
import { compatibleSupplies, vialUnits } from '../public/lib/logs.js';

const day='2030-03-14', opts={now,month:'2030-03'};
const visible=html=>html.replaceAll('\u00a0',' ');
test('representative mg screens match the predecessor except for mL spelling and the shared wrapping rule',()=>{
  const golden={
    // overview-day-1 changes Overview itself (405c phase card, 411a Last 7 days, 420a Last dose in its card): new snapshot.
    // overview-day-2 changes it again (430a column containers, 432a card order and fold, 431a Tip reason): new snapshot.
    "home-phone.html": "901b9085647a2c81cbb821b3e333d8c30f54230bf92bcb5fb705cab088a4cf96",
    "plan-phone.html": "4e7d457982505a0cc892b1c13a8187a303a1dc5bc3cad16317bd5054ed1341dd",
    "jabs-desktop.html": "79c25dcc6c40d62b6534a167fb927a5a55d9d4d679f5cf46ca5ec8ca6838b221",
    "vials-desktop.html": "f36c6cca6f1f2615d9d980e95ce29409d1873aa7091497f886aa0b0222be678c"
};
  for(const [file,hash] of Object.entries(golden)){
    // Round 5 part 2a: first undo exactly this round's English and the removed hint (round5-2a-words.mjs).
    const built=undoRound5Part2a(readFileSync(new URL('../../preview/'+file,import.meta.url),'utf8'));
    // dose-readout-1 (Daniel D1, D3): undo only the readout's dose line under each level, which only Overview has.
    const doseLine=/<small class="readout-note readout-dose(?: readout-spacer" aria-hidden="true">|">)[^<]*<\/small>/g;
    assert.equal((built.match(doseLine)??[]).length,file==='home-phone.html'?1:0,file);
    const page=built.replace(doseLine,'');
    // overview-day-2 (430a): first undo only the two-column Lines selector and the dropped usage-only
    // display:contents rule; this round's other rules sit inside the Overview day block undone below.
    const lines2='.home-levels>:is(.levels,.feeling-panel),.home-side>:is(.feeling-panel,.last-days)',usageOnly='@container preview (min-width:1000px){.home-summary.usage-only .levels';
    for(const part of [lines2,usageOnly])assert.equal(page.split(part).length,2,file+': '+part);
    const html=page.replace(lines2,'.home-levels>:is(.levels,.feeling-panel,.last-days)').replace(usageOnly,'@container preview (min-width:1000px){.home-summary.usage-only .home-levels{display:contents}.home-summary.usage-only .levels');
    assert.doesNotMatch(html.slice(html.indexOf('<body')),/\bml\b/);
    // The preview embeds the shared stylesheet. Compare every other byte to the original snapshot.
    const wrap='.last-jab-line>.jab-summary-unit,.next-plans p>.jab-summary-unit,.plan-line{overflow-wrap:anywhere}\n.jab-summary-details>.jab-summary-unit{display:inline-block;white-space:nowrap;overflow-wrap:normal}';
    assert.ok(html.includes(wrap),file);
    // 386a and the 374a tidy-up (plan-prefill-2): undo only the added Doses list line and the dialog heading gap.
    const doses=html.match(/\n\.dose-list\{[^\n]*\n/g)??[],heading='.dialog-heading{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.dialog-heading h2{font-size:24px;flex:1 1 auto;min-width:0;overflow-wrap:break-word}.dialog-heading button{font-size:22px;width:44px;padding:0;flex:none}';
    assert.equal(doses.length,1,file);assert.equal(html.split(heading).length,2,file);
    // 390a (plan-moves-1): undo only the save notice spacing rule.
    const notice='#plan-form .plan-save-notice{margin:16px 0}';assert.equal(html.split(notice).length,2,file);
    // 391a (plan-next-doses-1): undo only the added Next doses line.
    const next=html.match(/\n\.next-doses\{[^\n]*\n/g)??[];assert.equal(next.length,1,file);
    // 398a (plan-tidy-1): undo only the added phone row-action size for the Next doses button.
    const compact='  /* plan-tidy-1 (398a item 3): Next doses uses the Upcoming row-action size (10px - 4px). */\n  .next-dose-row>button{padding-inline:6px}\n';assert.equal(html.split(compact).length,2,file);
    // 459a (plan-compare-1): undo only the plan editor's current-plan line and key row styles.
    const compare="/* 459a: in the plan editor's preview the saved plan is a fainter dashed line under the draft, named in its own key row. */\n.chart .projection.plan-current,.legend .plan-current{opacity:.5}\n.legend.plan-compare{margin-top:0}\n";assert.equal(html.split(compare).length,2,file);
    // overview-day-1 (405c, 410a, 411a): undo only this round's stylesheet block, its Lines selector, the
    // removed week-strip and Recap day pop-up rules, and on Doses the added Facts and sources link.
    const day1=html.slice(html.indexOf('/* Overview day 1'),html.indexOf('/* Wellness: the quick check-in'));assert.ok(day1.length>500,file);
    const usageWeek='.usage-week{margin-top:12px}.usage-week>p{margin:0 0 4px}.usage-week-days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:0}.usage-week-day{display:flex;flex-direction:column;align-items:center;justify-content:center;min-width:44px;min-height:44px;font-size:14px;text-decoration:none;color:var(--text)}.usage-week-day[aria-current="date"]{font-weight:700;text-decoration:underline;text-underline-offset:3px}.usage-week-day .calendar-status{font-size:18px;line-height:20px}.usage-week-key{display:flex;flex-wrap:wrap;gap:4px 12px}.usage-week-key>span{white-space:nowrap}\n';
    const recapDay='#recap-day-dialog{max-width:560px}\n#recap-day-dialog section{border-top:1px solid var(--border);padding:16px 0}\n#recap-day-dialog p{margin:8px 0;overflow-wrap:anywhere}\n.recap-record{padding:12px 0;border-top:1px solid var(--border)}\n.recap-record h4{font-size:14px;color:var(--muted)}\n.recap-record ul{padding-left:20px}\n';
    const usageComment='/* Usage-only Overview has no phase column or level graph. */\n',recapWeight='.recap-weight{border-top:1px solid var(--border);padding-top:16px}\n';
    for(const part of [usageComment,recapWeight,'.home-levels>:is(.levels,.feeling-panel,.last-days)'])assert.equal(html.split(part).length,2,file+': '+part);
    // report-5-1 (19a): undo only the link to the report on Plan.
    const report='<p class="fine"><span data-preview-link>Print a report for your doctor or coach</span></p>';assert.equal(html.split(report).length,file==='plan-phone.html'?2:1,file);
    // settings-fixes-1 (29a, 31a): undo only the phone rule of the Settings menu (grid and 34 px rows, one line).
    const menu=html.match(/@container preview \(max-width:500px\)\{\n  \.settings-navigation\.log-navigation\{[^\n]*\n\}\n/g)??[];assert.equal(menu.length,1,file);
    const undone=html.replace(day1,'').replace(report,'').replace(menu[0],'').replace('.home-levels>:is(.levels,.feeling-panel,.last-days)','.home-levels>:is(.levels,.feeling-panel)')
      .replace(usageComment,usageComment+usageWeek).replace(recapWeight,recapWeight+recapDay).replace('<p class="fine"><span data-preview-link>Common side effects and tips</span></p>','');
    // log-dose-1 (440a): undo only the Overview button name (Add dose until then).
    const logDose='<div class="overview-actions"><button class="primary" data-action="log">Log dose</button>';assert.equal(html.split(logDose).length,file==='home-phone.html'?2:1,file);
    // entries-toolbar-1 (Daniel 59830): undo only this round's stylesheet block (501a adds the phone grid inside it).
    const toolbar=html.slice(html.indexOf('/* Entries toolbar 1'),html.indexOf('/* End entries toolbar 1 */\n')+'/* End entries toolbar 1 */\n'.length);assert.ok(toolbar.length>300&&toolbar.length<1400,file);
    // dose-options-1 (488): undo only this round's stylesheet block and the search row of the All entries grid.
    const doseOptions=html.slice(html.indexOf('/* Dose options'),html.indexOf('/* End dose options */\n')+'/* End dose options */\n'.length);assert.ok(doseOptions.length>500&&doseOptions.length<1400,file);
    const searchRow=html.replace(toolbar,'').match(/\n *\.all-logs-layout>\.log-search\{grid-area:search\}/g)??[],searchGrid='grid-template-rows:auto auto 1fr;grid-template-areas:"search calendar" "filter calendar" "list calendar"';
    assert.equal(searchRow.length,1,file);assert.equal(html.split(searchGrid).length,2,file);
    // site-guide-1: undo only this round's stylesheet block (these pages show no site guide link or section).
    const siteGuide=html.slice(html.indexOf('/* Site guide (site-guide-1)'),html.indexOf('/* End site guide */\n')+'/* End site guide */\n'.length);assert.ok(siteGuide.length>2000&&siteGuide.length<3500,file);
    assert.doesNotMatch(html.slice(html.indexOf('<body')),/data-site-guide|source-injection-sites/,file);
    // dose-link-1: undo only the two rules of Edit dose's planned dose line, which these pages do not show.
    const plannedLink="/* dose-link-1: Edit dose's planned dose with Remove link beside it, or under it where the width is short. */\n.planned-link{display:flex;align-items:baseline;flex-wrap:wrap;gap:0 14px}\n.planned-link p{margin:8px 0 0;min-width:0;overflow-wrap:anywhere}\n";
    assert.equal(html.split(plannedLink).length,2,file);assert.doesNotMatch(html.slice(html.indexOf('<body')),/planned-link/,file);
    // dose-medicine-1: undo only the one rule that gives the page's message its width before it wraps.
    const messageWidth="/* dose-medicine-1: the message after saving can be three short sentences; it takes the width it may have before it wraps. */\n.message{width:max-content}\n";
    assert.equal(html.split(messageWidth).length,2,file);
    const original=undone.replace(plannedLink,'').replace(messageWidth,'').replace(siteGuide,'').replace(toolbar,'').replace(doseOptions,'').replace(searchRow[0],'').replace(searchGrid,'grid-template-rows:auto 1fr;grid-template-areas:"filter calendar" "list calendar"').replace(logDose,'<div class="overview-actions"><button class="primary" data-action="log">Add dose</button>').replace(compact,'').replace(compare,'').replace(next[0],'\n').replace(wrap,'.last-jab-line .jab-summary-unit,.next-plans .jab-summary-unit{display:inline-block;white-space:nowrap;overflow-wrap:normal}')
      .replace(notice,'').replace(doses[0],'\n').replace(heading,'.dialog-heading{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}.dialog-heading h2{font-size:24px}.dialog-heading button{font-size:22px;width:44px;padding:0}')
      .replaceAll('mg/mL','mg/ml').replaceAll(' mL total',' ml total').replaceAll(' mL left',' ml left');
    assert.equal(createHash('sha256').update(original).digest('hex'),hash,file);
  }
});
test('changing units clears entered amounts, including plan steps, and keeps same-unit drafts',()=>{
  const values=['1.25','2'].map(value=>{
    const firstChild={nodeValue:'Dose (mg)'};return {value,firstChild,closest:()=>({firstChild})};
  });
  const choices=[{id:'custom-mg',custom:true},{id:'custom-iu',custom:true,dose_unit:'IU'},{id:'built-in'}];
  assert.deepEqual(customDoseUnit({choices},'custom-mg'),{dose_unit:'mg'});
  assert.deepEqual(customDoseUnit({choices},'custom-iu'),{dose_unit:'IU'});
  assert.deepEqual(customDoseUnit({choices},'built-in'),{});
  const form={querySelectorAll:()=>values};
  updateDoseLabels(form,'mg');assert.deepEqual(values.map(i=>i.value),['1.25','2']);
  updateDoseLabels(form,'IU');assert.ok(values.every(i=>i.firstChild.nodeValue==='Dose (IU)'&&i.value===''));
  const text={phase:'Peak',now_text:'Near the peak',watch_text:'',tip_text:''};
  assert.doesNotThrow(()=>validatePhaseText(text));
  assert.doesNotThrow(()=>validatePhaseText({...text,now_text:'250 IU'}));
  for(const name of ['show_level_chart','save_record'])assert.match(MCP_TOOLS.find(t=>t.name===name).description,/mg or IU/);
});
test('four review pages show the specified live states and capture dimensions',()=>{
  const cases=[
    ['01-add-medicine-unit-phone',390,'light',/Reference for hCG/],
    ['02-log-dose-iu-vial-phone',390,'light',/= 5 units \(0\.05 mL\)/],
    ['03-overview-iu-desktop-dark',1440,'dark',/class="axis">IU</],
    ['04-unit-locked-phone',390,'light',/<details open><summary>hCG/],
  ];
  for(const [name,width,theme,content] of cases){
    const html=readFileSync(new URL('../../previews/iu-dosing/'+name+'.html',import.meta.url),'utf8');
    assert.equal([...html.matchAll(/<h1\b/g)].length,1);
    assert.doesNotMatch(html,/<(?:script|form)\b|\d(?:dvh|svh|lvh|vh|vmin|vmax)\b/i);
    assert.ok(html.includes('--preview-width:'+width+'px')&&html.includes('data-theme="'+theme+'"'));
    assert.match(html,content);
    if(name.startsWith('01'))assert.match(html,/<option selected>IU<\/option>/);
    if(name.startsWith('03'))assert.match(html,/class="axis">mg</);
    if(name.startsWith('04')){
      assert.match(html,/<p>Dose unit: <strong>IU<\/strong><\/p><p class="fine">The dose unit is locked because this medicine has doses, plans or supplies\./);
      const section=html.slice(html.indexOf('<details open><summary>hCG')).split('</details>')[0];
      assert.doesNotMatch(section,/name="dose_unit"|<input[^>]*value="IU"/);
    }
  }
});
test('hCG matches all requested names with the reviewed values and links',()=>{
  const [s]=searchReference('hCG');
  for(const q of ['Pregnyl','Ovitrelle','Novarel','choriogonadotropin','human chorionic gonadotropin'])
    assert.equal(searchReference(q)[0],s,q);
  assert.deepEqual([s.dose_unit,s.route,s.halfLife,s.tmax,s.F,s.status],['IU','Injection',36,24,0.4,'approved']);
  assert.match(s.sourceText,/37 to 39 hours and a median peak at 16 to 24 hours/);
  assert.deepEqual(s.sources.map(r=>r.url),['https://www.medicines.org.uk/emc/product/5527/smpc','https://pubmed.ncbi.nlm.nih.gov/35137345/']);
});
test('IU forms, plans, days, Recap, Overview, coach, supplies and reminders',()=>{
  const {data,medicine,vial,plan,jab}=iuFixture(),o=occurrence(plan,day);
  for(const form of [renderJabForm(data,{now,jab}),renderJabForm(data,{now,occurrence:o}),renderPlanEditor(data,{now,plan})])
    assert.match(form,/Dose \(IU\)<input/);
  for(const [name,html] of Object.entries({
    list:renderJabs(data,opts),log:renderAllLogs(data,opts),recap:recapDay(data,day,opts),
    plan:renderPlan(data,opts),move:renderMoveForm(data,o),day:planDay(data,day,opts),
    due:renderDueCard(data,opts),coach:detail({...data,view_context:{role:'watch',shared_name:'Demo'}},'jab',jab.id),
    home:renderHome(data,opts),
  })){assert.match(visible(html),/250 IU/,name);assert.doesNotMatch(visible(html),/250 mg/,name);}
  const calendar=visible(renderPlan(data,opts)).split('class="panel plan-calendar"')[1].split('class="panel plan-logged"')[0];
  assert.match(calendar,/class="calendar-dose">250 IU</);assert.match(calendar,/class="calendar-dose">0\.8 mg</);
  assert.doesNotMatch(calendar,/Doses in mg\./);
  const history=historyPanel({...data,change_history:{events:[{entity_kind:'medications',entity_id:medicine.id,
    occurred_at:now,actor_kind:'api_key',action:'edited',before_json:'{"dose_unit":null}',after_json:'{"dose_unit":"IU"}'},{entity_kind:'supplies',entity_id:vial.id,occurred_at:now,
    actor_kind:'api_key',action:'edited',before_json:'{"total_ml":1}',after_json:'{"total_ml":2}'}]}});
  assert.match(history,/<dt>Total fluid \(mL\)<\/dt><dd class="notes">2<\/dd>/);
  for(const unit of ['mg','IU'])assert.ok(history.includes('<dt>Dose unit</dt><dd class="notes">'+unit+'</dd>'));
  const stock=visible(renderVials(data,opts)),form=visible(renderLogForm('vial',data,{now,item:vial}));
  assert.match(stock,/per 250 IU dose/);assert.match(form,/Total medicine \(IU\)/);assert.match(form,/Strength: 5000 IU\/mL/);
  assert.match(form,/Total fluid \(mL\)<input name="total_ml"/);
  assert.match(stock,/5000 IU\/mL/);assert.match(stock,/\d+\.\d{2} mL left/);
  assert.doesNotMatch(form,/<option[^>]*>Pack</);
  assert.equal(vialUnits(data,250,[vial.id]),'= 5 units (0.05 mL)');
  assert.equal(vialUnits(data,250,[vial.id,vial.id]),'');
  const link=visible(renderSupplyLinkDialog(data,vial,opts));assert.match(link,/5,000 IU/);
  const oral={...data,choices:data.choices.map(m=>m.id===medicine.id?{...m,route:'By mouth'}:m)};
  assert.ok(compatibleSupplies(oral,medicine.id).includes(vial));
  const prefs={full_details:1,enabled:1};assert.match(pushBody({kind:'reminder',dose:250,scheduled_at:now},prefs,{medicine:'Example',dose_unit:'IU'}),/250 IU/);
  data.plans=[plan];data.reminders={plans:[{plan_id:plan.id,enabled:1}]};
  assert.match(reminderPreview(data,prefs,now-7200000).push,/250 IU/);
});
test('mixed charts retain per-unit scales, readouts, tooltips and independent summaries',()=>{
  const {data,medicine}=iuFixture();
  const {plot,text,summary}=chartData(data,new URLSearchParams(),now,false);
  const h=summary.medicines.find(m=>m.id===medicine.id),mg=summary.medicines.find(m=>m.id!==medicine.id);
  const raw=levelAt(plot.jabs,medicine.id,now,medicine);
  assert.equal(h.level_now_iu,Math.round(raw));assert.ok(Number.isInteger(h.highest.amount_iu));
  assert.ok(text.includes(medicine.name+' '+h.level_now_iu+' IU'));
  assert.deepEqual([0,.09,.5,14,14.8].map(v=>levelText(v,medicine)),['0','0','1','14','15']);
  assert.ok(h.highest.amount_iu>0);assert.ok(!('level_now_mg' in h));assert.ok(mg.level_now_mg>0);
  const html=visible(chartMarkup(plot,text,750));
  for(const unit of ['IU','mg'])assert.match(html,new RegExp('class="axis">'+unit+'</text>'));
  assert.match(html,/250 IU,/);assert.match(html,/international units over time/);
  const only=data.substances.filter(s=>s.id===medicine.id);
  const same=chartData({...data,substances:only.map(s=>({...s,dose_unit:'mg'}))},new URLSearchParams(),now,false);
  assert.equal(levelAt(same.plot.jabs,medicine.id,now,same.plot.substances[0]),raw);
  assert.equal(same.summary.medicines[0].level_now_mg,Number(raw.toFixed(2)));
  for(const screen of [html,visible(renderHome(data,opts))]){
    const iuPlot=screen.match(/<svg[^>]*aria-label="Estimated drug amount in international units[\s\S]*?<\/svg>/)[0];
    const ticks=[...iuPlot.matchAll(/text-anchor="end" class="axis">(\d+)<\/text>/g)].map(m=>Number(m[1]));
    assert.deepEqual(ticks,[0,20,40,60,80]);
    assert.doesNotMatch(screen,/\d+\.\d+\s*(?:<span>)?IU\b/);
    assert.match(screen,/<b>14 IU<\/b>/);assert.match(screen,/7-day average<\/span> 0 IU/);
  }
});
test('IU ticks scale from a fractional recorded dose to a large curve',()=>{
  const {data,medicine}=iuFixture();
  const {plot}=chartData(data,new URLSearchParams(),now,false);
  for(const [dose,step] of [[0.25,1],[250,20],[25000,2000]]){
    const jabs=[{at:now-3600000,substance:medicine.id,dose}];
    const svg=renderChart({...plot,jabs,planned:[],substances:[medicine]});
    const labels=[...svg.matchAll(/text-anchor="end" class="axis">([^<]+)<\/text>/g)].map(m=>m[1]);
    // Left-axis tick strings have no decimal suffix and scale with the actual data.
    assert.deepEqual(labels.slice(0,5),[0,1,2,3,4].map(i=>String(i*step)));
    assert.ok(svg.includes(medicine.name+': '+dose+' IU,'),'marker keeps the recorded dose');
  }
});
test('0036 upgrades a populated 0035 schema and locks all four use tables independently',t=>{
  const db=database({doseUnits:false}),sql=db.sqlite;t.after(()=>db.close());
  sql.exec("INSERT INTO users(user_id,email) VALUES('u','u@example.test'); INSERT INTO custom_medications(user_id,id,name,route) VALUES('u','med','Example','By mouth')");
  sql.exec(readFileSync(new URL('../migrations/0036_dose_units.sql',import.meta.url),'utf8'));
  assert.equal(sql.prepare("SELECT dose_unit FROM custom_medications").get().dose_unit,null);
  const change=()=>sql.exec("UPDATE custom_medications SET dose_unit='IU' WHERE id='med'");
  for(const insert of [
    "INSERT INTO jabs(user_id,id,occurred_at,custom_id,dose) VALUES('u','j','2030-01-01','med',1)",
    "INSERT INTO plans(user_id,id,custom_id,rule,local_time,timezone,start_date,dose) VALUES('u','p','med','single','09:00','UTC','2030-01-01',1)",
    "INSERT INTO vials(user_id,id,type,custom_id,total_mg,total_ml) VALUES('u','v','Pen','med',1,1)",
    "INSERT INTO plans(user_id,id,substance_id,rule,local_time,timezone,start_date,dose) VALUES('u','legacy-plan','semaglutide','single','09:00','UTC','2030-01-01',1); INSERT INTO planned_jabs(user_id,id,plan_id,original_at,scheduled_at,custom_id,dose) VALUES('u','legacy','legacy-plan','2030-01-01','2030-01-01','med',1)",
  ]){
    sql.exec('SAVEPOINT use_case');sql.exec(insert);assert.throws(change,/Dose unit is locked/);
    sql.exec("UPDATE custom_medications SET name='Edited' WHERE id='med'");sql.exec('ROLLBACK TO use_case; RELEASE use_case');
  }
  change();assert.throws(()=>sql.exec("UPDATE custom_medications SET dose_unit='ml'"),/CHECK/);
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('API saves and returns units, refuses wrong units and packs, and preserves units in exports and audit',async t=>{
  const f=writeFixture(t),key=(await f.key('owner',{can_write:true,can_delete:true})).key;
  const sql=f.db.sqlite,body={name:'Unit example',route:'Injection',halfLife:36,tmax:24,F:.4};
  const created=await f.save(key,'records/medications',{...body,dose_unit:'IU'});assert.equal(created.status,200,JSON.stringify(created.body));
  const id=sql.prepare('SELECT id FROM custom_medications WHERE name=?').get(body.name).id;
  const audit=()=>sql.prepare('SELECT * FROM api_health_audit WHERE entity_id=? ORDER BY audit_order DESC').get(id);
  assert.equal(JSON.parse(audit().after_json).dose_unit,'IU');
  const update=async unit=>f.save(key,'records/medications/'+id,{...body,dose_unit:unit},{method:'PUT',token:await f.version(key)});
  assert.equal((await update('mg')).status,200);assert.equal(JSON.parse(audit().before_json).dose_unit,'IU');
  assert.equal((await update('IU')).status,200);assert.equal(JSON.parse(audit().after_json).dose_unit,'IU');
  const amount={...dose,medication_id:id,dose:250,dose_unit:'IU'};
  assert.equal((await f.mutate('jabs','POST',{...amount,dose_unit:'mg'})).status,400);
  const saved=await f.save(key,'records/doses',amount);assert.equal(saved.status,200,JSON.stringify(saved.body));
  assert.equal((await f.mutate('medications/'+id,'PUT',{...body,dose_unit:'mg'})).status,409);
  const catalog=(await f.mutate('medications','GET')).body;
  assert.equal(catalog.substances.find(s=>s.id===id).unit_locked,true);
  assert.equal(catalog.choices.find(m=>m.id==='ozempic').dose_unit,'mg');
  const liquid={type:'Vial',medication_id:id,name:'Test vial',total_iu:5000,total_ml:1};
  for(const bad of [{...liquid,total_mg:5000},{...liquid,type:'Pack'},{...liquid,medication_id:'ozempic'}])assert.equal((await f.mutate('vials','POST',bad)).status,400);
  assert.equal((await f.save(key,'records/supplies',liquid)).status,200);
  const supplyAudit=sql.prepare("SELECT after_json FROM api_health_audit WHERE entity_kind='supplies' ORDER BY audit_order DESC").get();
  assert.equal(JSON.parse(supplyAudit.after_json).total_iu,5000);
  assert.ok(!('total_mg' in JSON.parse(supplyAudit.after_json)));
  const ctx='coach:'+f.link(),coach=(await f.key('coach',{people:[ctx]})).key;
  const shared=await f.call('/v1/subjects/'+ctx+'/records/medications/'+id,coach);
  assert.equal(shared.status,200);assert.equal(shared.body.data.dose_unit,'IU');assert.equal(shared.body.data.unit_locked,true);
  assert.equal((await f.save(key,'records/plans',{...planned,medication_id:id,dose_unit:'IU',dose:250})).status,200);
  for(const [section,check] of [
    ['records/doses',r=>r.some(v=>v.custom_id===id&&v.dose_unit==='IU'&&v.dose===250)],
    ['records/supplies',r=>r.some(v=>v.custom_id===id&&v.total_iu===5000&&!('total_mg' in v))],
    ['records/plans',r=>r.some(v=>v.custom_id===id&&v.dose_unit==='IU')],
  ]){
    const read=await f.call('/v1/subjects/self/'+section,key);assert.equal(read.status,200);assert.ok(check(read.body.data),section);
  }
  const all=(await f.mutate('export/data.json','GET')).body.tables;
  assert.ok(all.vials.some(v=>v.total_iu===5000));assert.ok(all.jabs.some(j=>j.custom_id===id&&j.dose_unit==='IU'));
  for(const [file,pattern] of [['jabs.csv',/250,IU/],['supplies.csv',/5000,IU/]]){
    const result=await f.call('/v1/subjects/self/exports/'+file,key);assert.equal(result.status,200);
    assert.match(result.body.data.content.replaceAll('"',''),pattern);
  }
});
test('authenticated MCP insight and chart expose IU estimates without mg aliases',async t=>{
  const f=await mcpFixture(t),c=await f.connect();
  f.db.sqlite.exec("INSERT INTO custom_medications(user_id,id,name,half_life,tmax,bioavailability,route,dose_unit) VALUES('owner','demo-iu','IU demo',36,24,.4,'Injection','IU'); INSERT INTO jabs(user_id,id,occurred_at,custom_id,dose,site_id) VALUES('owner','demo-j','2026-11-16T08:00:00.000Z','demo-iu',250,'site')");
  const tool=async(name,args)=>{const response=(await f.tool(c.access_token,name,args)).body.result;assert.equal(response.isError,false,JSON.stringify(response.structuredContent));return response.structuredContent;};
  const chart=await tool('show_level_chart',{}),row=chart.medicines.find(s=>s.id==='demo-iu');
  assert.ok(row.level_now_iu>0);assert.ok(!('level_now_mg' in row));assert.equal(row.dose_unit,'IU');
  const insight=await tool('get_daily_insight',{include:['estimates']});
  assert.match(JSON.stringify(insight),/"amount_iu":\d+[,}]/);assert.ok(Number.isInteger(row.level_now_iu));
});
