// i18n-2: the drawings test/i18n.test.mjs and test/i18n-codes.test.mjs share. Every function takes
// a translator, or none for English.
import { DEFAULT_SITES } from '../public/lib/catalog.js';
import { defaultEffects } from '../public/lib/logs.js';
import { areaLabel, effectName, occurrenceLabel, painLabel, phaseLabel, ratingText, routeLabel, severityInText, severityLabel, siteName, sourceLabel, statusLabel, supplyLabel, unitLabel } from '../public/lib/i18n/labels.js';
import { doseLabel } from '../public/lib/medication-ui.js';
import { calendarLogLabel, formVialUnits, logSearchCount, renderAllLogs, renderVials } from '../public/lib/logs-ui.js';
import { planLegend, readPlanFields, renderLastDays, renderPhases, renderPlan, saveNoticeText, STATUS_MARKERS } from '../public/lib/planner-ui.js';
import { editTimeErrorHTML, futureErrorHTML } from '../public/lib/jab-controller.js';
import { metricError } from '../public/lib/wellness.js';
import { keyController, keyUIState } from '../public/lib/api-keys-ui.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderJabs, renderJabSite } from '../public/lib/render.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderReminders } from '../public/lib/reminders-ui.js';
import { newReportState, reportModel } from '../public/lib/report.js';
import { renderReport, scheduleText } from '../public/lib/report-ui.js';
import { historyIdentity } from '../public/lib/coach-history.js';
import { appetiteFixture, FIXTURE_NOW, logsFixture, oralFixture, otherSuppliesFixture, phaseDaysFixture } from '../scripts/fixtures.mjs';
import { signalsFixture, SIGNALS_NOW } from '../scripts/signals-fixtures.mjs';
import { reminderFixture } from '../scripts/reminders-fixtures.mjs';
import { reportFixture, REPORT_NOW } from '../scripts/report-fixtures.mjs';
import { stressFixture } from '../scripts/report-stress-fixtures.mjs';
import { renderCyclePanel, renderGarminDeleteDialog, renderGarminSettings } from '../public/lib/garmin-ui.js';
import { renderIntervalsDeleteDialog, renderIntervalsSettings } from '../public/lib/intervals-ui.js';
import { intervalsStatus } from '../scripts/intervals-fixtures.mjs';

export const PAINS=['None','Mild','Moderate','Severe'],SUPPLIES=['Pen','Vial','Pack','Other'],PHASES=['Rising','Peak','Falling','Low'];
export const REFERENCE_STATUSES=['approved','not approved','research only','supplement'];
export const formData=values=>({get:name=>[values[name]??null].flat()[0],getAll:name=>[values[name]??[]].flat()});
const PLAN={medication_id:'ozempic',rule:'interval',interval_days:'7',start_date:'2030-03-14',local_time:'17:00',dose:'1',fold:'earlier'};
// The later-dose errors of the plan form, one per rule.
export function laterDoseErrors(i18n) {
  const data={...logsFixture(),i18n},late=steps=>{try{readPlanFields(formData({...PLAN,step_date:steps.map(s=>s[0]),step_dose:steps.map(s=>s[1])}),data.settings,data);}catch(error){return error.message;}return '';};
  return [late(Array.from({length:101},()=>['2030-04-14','1'])),late([['','1']]),late([['2030-03-01','1']]),late([['2030-04-14','0']]),late([['2030-04-14','1'],['2030-04-14','2']])];
}
export function keyError(i18n) {
  const state=keyUIState({available_people:[]});
  keyController({state,redraw(){},api(){throw new Error('no request');},i18n}).create({name:'x',people:['self']});
  return state.createError;
}
const p=texts=>texts.map(text=>`<p>${text}</p>`).join('');
// Every stored word's label, error text and count that a whole, converted part draws: no English is left on these.
export function codePages(i18n) {
  return {
    'Stored words':p([...['Injection','By mouth'].map(code=>routeLabel(code,i18n)),...PAINS.map(code=>painLabel(code,i18n)),...['Good','OK','Poor','none','some','strong','low','ok','high'].map(code=>ratingText(code,i18n)),
      ...SUPPLIES.map(code=>supplyLabel(code,i18n)),...PHASES.map(code=>phaseLabel(code,i18n)),...Object.keys(STATUS_MARKERS).map(code=>occurrenceLabel(code,i18n)),...REFERENCE_STATUSES.map(code=>statusLabel(code,i18n)),
      ...['Abdomen','Arm','Thigh','Flank','Other'].map(code=>areaLabel(code,i18n)),unitLabel('hours',i18n),...[1,2,3,null].flatMap(n=>[severityLabel(n,i18n),severityInText(n,i18n),severityLabel(n,i18n,'values.severity.recorded')]),
      sourceLabel('Manual',{source:'manual'},i18n)]),
    'Built-in side effects and default sites':p([...defaultEffects().map(type=>effectName(type,i18n)),...DEFAULT_SITES.map((name,i)=>siteName({id:`site-${i+1}`,name},i18n))]),
    'Dose amount label':`${doseLabel('mg',i18n)}</label>${doseLabel('IU',i18n,'dose-amount')}</label>`,
    'Plan status key':planLegend([{clock_gap:true}],i18n),
    'Calendar marks':p([calendarLogLabel({jab:1,weight:1,effect:1,checkin:1},i18n),calendarLogLabel({jab:2,weight:3,effect:4,checkin:5},i18n)]),
    'Search count':p([logSearchCount('x',1,i18n),logSearchCount('x',2,i18n)]),
    'Error texts by code':futureErrorHTML(i18n)+editTimeErrorHTML(i18n)+p([...['manual_metric_exists','hrv_type_conflict','measurement_identity_changed','state_changed'].map(code=>metricError({code,message:'x'},i18n)),...laterDoseErrors(i18n),keyError(i18n)]),
  };
}
// Pages whose other text is for a later round. Their stored words, counts and labels come from the catalog.
export const supplies=i18n=>{const data={...oralFixture(),i18n};data.vials=[...data.vials,...otherSuppliesFixture().vials.filter(v=>v.type==='Other')];data.jab_supply_uses=otherSuppliesFixture().jab_supply_uses;return data;};
export const partialSleep=i18n=>{const data={...signalsFixture(),i18n};data.daily_metric_values=data.daily_metric_values.filter(row=>row.id!=='2026-11-12-sleep_hours');return data;};
export const report=(data,i18n,now=REPORT_NOW)=>{const state={...newReportState(),period:'12w',notes:true},shown={...data,i18n};return renderReport(shown,state,{now,model:reportModel(shown,state,now)});};
export function mixedPages(i18n) {
  const oral={...oralFixture(),i18n},ratings={...appetiteFixture(),i18n},phases=phaseDaysFixture(),plan={...oral.plans[0],rule:'single',dates:['2030-03-15']};
  return {
    'Supplies':renderVials(supplies(i18n),{now:FIXTURE_NOW}),
    'Doses':renderJabs(oral,{now:FIXTURE_NOW}),
    'Injection sites':renderJabSite(oral,'ozempic','',FIXTURE_NOW),
    'All entries':renderAllLogs(ratings,{now:FIXTURE_NOW}),
    'Plan':renderPlan(oral,{now:FIXTURE_NOW}),
    'Last 7 days':renderLastDays(oral,FIXTURE_NOW),
    'Phases':renderPhases({...phases.data,i18n},phases.times[0]),
    'Recap':renderRecap(ratings,{period:'week',anchor:'2030-03-11',now:FIXTURE_NOW}),
    'Day':renderDayView(ratings,'2030-03-10',{now:FIXTURE_NOW})+renderDayView(partialSleep(i18n),'2026-11-17',{now:SIGNALS_NOW}),
    'Report':report(reportFixture('two'),i18n)+report(stressFixture(),i18n)+p([1,10].map(days=>scheduleText({...oral.plans[0],interval_days:days},oral.settings,i18n)))+p([scheduleText(plan,oral.settings,i18n)]),
    'Reminders':renderReminders({...reminderFixture('devices-off-several'),i18n},{now:FIXTURE_NOW}),
    'Plan save notice':p([saveNoticeText(oral,[{plan_id:oral.plans[0].id,original_date:'2030-03-20',status:'skipped'}],FIXTURE_NOW)]),
    'Change history':p([historyIdentity({entity_kind:'plans',identity_json:JSON.stringify({medication_id:'ozempic',rule:'single',dates:['2030-03-15','2030-03-16'],local_time:'17:00'})},oral)]),
    'Vial units':p([formVialUnits(oral,'3','synthetic-vial',null)]),
    // 50a: Settings > Garmin and Intervals.icu, their delete dialogs and the Wellness cycle list count through the translator.
    'Garmin and Intervals.icu counts':connectionCounts(i18n,1)+connectionCounts(i18n,2),
  };
}
// Settings > Garmin and Intervals.icu (connected, cycle data received), both delete dialogs and the
// Wellness cycle list, with every count at n.
export function connectionCounts(i18n,n) {
  const g={state:'active',connected_at:FIXTURE_NOW-10*86400000,last_received_at:FIXTURE_NOW-3600000,last_received:['weight'],days:n,weights:n,cycles:n,cycle_days:n,shared_with:0,grants:1,cycle:'on',cycle_received_at:FIXTURE_NOW-3600000};
  const intervals={...intervalsStatus('active'),days:n,weights:n},settings={timezone:'UTC',time_format:'24'};
  const cycles={garmin_enabled:true,settings,i18n,garmin_cycles:[{id:'c1',period_start_date:'2030-02-01',cycle_length_days:n,period_length_days:n},{id:'c2',period_start_date:'2030-03-03',cycle_length_days:null,period_length_days:n}],garmin_cycle_days:[{cycle_id:'c2',local_date:'2030-03-03',day_in_cycle:1,phase_type:'MENSTRUAL',period:1}]};
  return renderGarminSettings({garmin_enabled:true,settings,garmin:g,i18n},{now:FIXTURE_NOW})+renderGarminSettings({garmin_enabled:true,settings,garmin:{...g,state:'disconnected',disconnected_at:FIXTURE_NOW}},{now:FIXTURE_NOW,i18n})
    +renderGarminDeleteDialog(g,{i18n})+renderIntervalsSettings({intervals_enabled:true,settings,intervals,i18n},{now:FIXTURE_NOW})+renderIntervalsDeleteDialog(intervals,{i18n})+renderCyclePanel(cycles,{now:FIXTURE_NOW});
}

// i18n-3-1: the Overview and the Logbook are converted whole. A part of their screens that a later part
// converts is cut out by its exact markup, drawn with the same translator; what remains holds no English
// but the typed data of the fixture (named by typedTexts) and the symbols in test/i18n.test.mjs.
import { hasLevel } from '../public/lib/catalog.js';
import { keepMg, rangeFor, renderChart, renderKey, renderReadout } from '../public/lib/chart.js';
import { summary } from '../public/lib/engine.js';
import { consentLine } from '../public/lib/consent.js';
import { DELETED_DATA } from '../public/lib/sources.js';
import { renderDueCard } from '../public/lib/due-ui.js';
import { metricDayView, overviewBodyStatusView } from '../public/lib/metric-ui.js';
import { graphData, renderNext } from '../public/lib/planner-ui.js';
import { engineJabs, renderHome, shell } from '../public/lib/render.js';
import { dayViewModel } from '../public/lib/day-view.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { renderCheckIns, renderCheckInForm, renderCheckInHistory } from '../public/lib/check-ins-ui.js';
import { exportSettings, fromOptions, logSearchField, penField, renderDeleteDialog, renderEffects, renderEntryZoneForm, renderLogForm, renderLogRow, renderMonthPicker, renderOverviewLogMenu, renderSupplyLinkDialog, renderWeight, renderYearPicker, supplyFields, usedSupplyField, weightEntryList } from '../public/lib/logs-ui.js';
import { renderWeightChart, renderWeightKey, renderWeightReadout } from '../public/lib/weight-chart.js';
import { logClick, openEntryZone, openLog, openSupplyLink, profilePayload, saveEffectType } from '../public/lib/logs-controller.js';
import { listRemainder, toggleList } from '../public/lib/list-disclosure.js';
import { plannerFixture } from '../scripts/fixtures.mjs';
import { weightTrendFixture } from '../scripts/weight-trend-fixtures.mjs';

// What people typed (names, notes) and the medicine facts of a fixture: data, never catalog text. Names
// are shown with the app's amount spacing (keepMg) too.
export const typedTexts=data=>[...(data.choices??[]).map(m=>m.name),...(data.substances??[]).flatMap(s=>[s.name,s.warning,s.source]),...(data.vials??[]).flatMap(v=>[v.name,v.currency]),
  ...['jabs','weights','side_effects','check_ins'].flatMap(key=>(data[key]??[]).map(row=>row.notes)),...(data.effect_types??[]).filter(t=>!t.builtin).map(t=>t.name)].filter(Boolean).flatMap(text=>[text,keepMg(text)]);
// Parts of these screens that stay English for now, cut out by their markup: the date and time fields
// and the zone button of entry-time.js, which the website copies (its texts are passed in at round 7),
// the Source line of intervals-ui.js detailSource and the medicine select of medication-ui.js (both with
// Settings > Connections and the dose form, later parts).
export const laterParts=html=>html.replace(/<div class="form-grid date-time-grid">[\s\S]*?<div data-clock-question aria-live="polite"><\/div>/g,'').replace(/ aria-label="Change entry time zone: [^"]*"/g,'')
  .replace(/<p class="fine">Source: [^<]*<\/p>/g,'').replace(/<label>[^<]*<select (?:disabled )?name="medication_id"[\s\S]*?<\/select><\/label><p class="fine"><a href="#add-medication" data-add-medication>[^<]*<\/a><\/p>/g,'');
const without=(html,parts)=>parts.filter(Boolean).reduce((rest,part)=>{if(!rest.includes(part))throw Error('Not on the page: '+part.slice(0,80));return rest.split(part).join('');},html);
const levelPlans=data=>({...data,plans:(data.plans??[]).filter(p=>hasLevel(data.substances.find(s=>s.id===(p.substance_id??p.custom_id))))});
// The Overview without the due card, Body status, Next, phases, Last 7 days and the level graph's
// readout, key and curve (planner-ui, due-ui, metric-ui, chart.js: later parts).
function overview(data,options={}) {
  const now=options.now,html=renderHome(data,options),jabs=engineJabs(data).filter(j=>j.at<=now),range=rangeFor('1m',now,jabs),{substances,planned}=graphData(data,now,range.end);
  return without(html,[data.view_context?'':renderDueCard(data,{now}),overviewBodyStatusView(data,{now}).html,renderNext(levelPlans(data),now),substances.length?renderPhases(data,now,{}):'',renderLastDays(data,now),
    ...(substances.length?[renderReadout(now,jabs,substances,data.settings,planned),renderKey(substances,data.settings),renderChart({jabs,planned,substances,now,...range,width:700,settings:data.settings,crosshair:null})]:[])]);
}
// The day view without the rows of planned doses and the body values (planner-ui, metric-ui).
function day(data,date,now) {
  const html=renderDayView(data,date,{now}),m=dayViewModel(data,date,{now});
  const metrics=m.past?metricDayView(withEffectiveWeights(data),date,{now}).html:'';
  return without(m.planned.length?html.replace(/<section class="day-view-section"><h3>[^<]*<\/h3><article[\s\S]*?<\/article><\/section>/,''):html,[metrics]);
}
// The state a single dose has reached at FIXTURE_NOW: daysBelow10 0 (below the line), or under half a day.
const doseAgo=(data,days)=>({...data,plans:[],jabs:[{...data.jabs[0],occurred_at:new Date(FIXTURE_NOW-days*86400000).toISOString()}]});
function levelState(data,test) {
  for(let days=1;days<120;days+=.25){const d=doseAgo(data,days),stat=summary(engineJabs(d).filter(j=>j.at<=FIXTURE_NOW),'semaglutide',FIXTURE_NOW,d.substances.find(s=>s.id==='semaglutide'));if(stat.peak&&test(stat.daysBelow10))return d;}
  throw Error('No such level state');
}
// Every state of the converted areas, drawn with the given translator. With a translator the app also
// sets settings.locale (round 2), so dates and numbers follow it as well.
export function convertedPages(i18n) {
  const language=data=>({...data,i18n,settings:{...data.settings,...(i18n?{locale:i18n.locale}:{})}});
  const now=FIXTURE_NOW,oral=language(oralFixture()),rated=language(appetiteFixture()),logs=language(logsFixture()),plain=language(plannerFixture());
  const empty={...plain,jabs:[],plans:[],weights:[],side_effects:[],check_ins:[],vials:[]},coach=data=>({...data,view_context:{id:'coach:x',role:'watch',shared_name:'Κάπα'}});
  const usageOnly={...oral,substances:oral.substances.filter(s=>!hasLevel(s)),jabs:oral.jabs.filter(j=>j.custom_id),plans:oral.plans.filter(p=>p.custom_id)};
  const priced={...oral,vials:oral.vials.map(v=>v.type==='Pen'?{...v,price:'120.00',currency:'Ευρώ'}:v)},supplies=language(otherSuppliesFixture());
  const lone={...logs,jabs:logs.jabs.slice(0,1)},plannedOnly={...logs,jabs:[],plans:[{...logs.plans[0],medication_id:'mounjaro',substance_id:'tirzepatide'}]};
  const newest=[...logs.weights].sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at))[0],reached={...logs,settings:{...logs.settings,goal_weight_kg:newest.kg}},recent={...logs,weights:logs.weights.filter(w=>Date.parse(w.occurred_at)>now-10*86400000)};
  const noHeight={...logs,settings:{...logs.settings,height_cm:null,weight_change_start:'first_weigh_in'}},trend=language(weightTrendFixture('shown')),corrected={...logs,weights:[...logs.weights,{id:'metric-1',daily_metric:1,kg:80,date_only:1,entry_date:'2030-03-13',occurred_at:'2030-03-12T23:00:00.000Z',timezone:'Europe/Copenhagen'}]};
  const pen=oral.vials.find(v=>v.id==='synthetic-pen'),linkable={...oral,jabs:oral.jabs.map(j=>({...j,vial_id:null}))},ozempic=linkable.jabs.filter(j=>j.brand_id==='ozempic').map(j=>j.id);
  const moved={id:'o1',plan_id:'synthetic-plan',medication_id:'ozempic',dose:.8,original_date:'2030-03-20',moved:1,status:'planned',at:Date.parse('2030-03-21T16:00:00Z'),scheduled_at:'2030-03-21T16:00:00.000Z',timezone:'Europe/Copenhagen'};
  const fromVial={...logs.jabs[0],brand_id:'mounjaro',substance_id:'tirzepatide',vial_id:'synthetic-vial',dose:2.5};
  const pages={
    'Overview':overview(oral,{now}),
    'Overview, the 10% line':[lone,levelState(logs,days=>days===0),levelState(logs,days=>days>0&&days<.5),levelState(logs,days=>Math.round(days)===1),plannedOnly].map(d=>overview(d,{now})).join(''),
    'Overview, usage only, demo':overview({...usageOnly,reviewer_demo:true},{now})+overview({...usageOnly,jabs:[]},{now})+overview({...usageOnly,plans:[]},{now}),
    'Overview, first use and choose a person':overview(empty,{now})+overview(empty,{now,choosePerson:true}),
    'Overview, coach':overview(coach({...empty,jabs:logs.jabs}),{now}),
    'Overview log menu':renderOverviewLogMenu(true,i18n),
    'Day, past':day(rated,'2030-03-10',now)+day(rated,'2029-12-01',now),
    'Day, today':day(rated,'2030-03-14',now),
    'Day, empty and future':day(rated,'2030-03-12',now)+day(oral,'2030-03-25',now)+day({...oral,plans:[]},'2030-03-25',now),
    'Day, planned':day(logs,'2030-03-15',now),
    'Check-ins':renderCheckIns(rated,{now,history:true,overview:true})+renderCheckInHistory(empty,{now}),
    'Check-ins, coach':renderCheckIns(coach(rated),{now,history:true})+renderCheckIns(coach(empty),{now}),
    'Check-in form':renderCheckInForm(rated,{now})+renderCheckInForm(rated,{now,item:rated.check_ins.find(row=>row.time_not_set)}),
    'All entries':renderAllLogs(rated,{now})+renderLogRow(logs,{kind:'occurrence',id:'o1',day:'2030-03-21',at:moved.at,item:moved},{now}),
    'All entries, a day and a search':[{date:'2030-03-12'},{date:'2030-06-01'},{date:'1950-01-01'},{search:'zzzz'},{search:'Ozempic',date:'2030-06-01'},{search:'zzzz',date:'1950-01-01'},{limit:2}].map(options=>renderAllLogs(rated,{now,...options})).join('')+renderAllLogs(empty,{now})+logSearchField('x',0,i18n),
    'Month and year pickers':renderMonthPicker('2030-09',2030,'2030-03','logs-month',{i18n})+renderYearPicker(2030,2030,'2030-03','logs-month',{i18n}),
    'Weight':renderWeight(logs,{now})+renderWeight(reached,{now})+renderWeight(recent,{now}),
    'Weight, coach, no height':renderWeight(coach(noHeight),{now})+renderWeight(noHeight,{now})+renderWeight(empty,{now,section:true}),
    'Weight, trend and goal':renderWeight(trend,{now:Date.parse('2026-11-21T12:00:00Z')}),
    'Weight entries':weightEntryList(corrected,{now})+weightEntryList(coach(logs),{now})+weightEntryList(empty,{now}),
    'Weight chart':renderWeightChart(trend,{now})+renderWeightKey(trend)+renderWeightReadout(trend)+renderWeightChart({...trend,weights:trend.weights.slice(-2)},{now})+renderWeightChart(empty,{now})+renderWeightReadout(empty),
    'Side effects':renderEffects(logs,{now})+renderEffects(coach(empty),{now}),
    'Supplies':renderVials(priced,{now})+renderVials(supplies,{now})+renderVials(coach(oral),{now})+renderVials({...oral,vials:[{...pen,total_mg:.5}]},{now})+renderVials(empty,{now}),
    'Supply choices':`<select>${fromOptions(oral,'ozempic',{vial_id:'synthetic-empty'},now)}</select>`+penField(oral,'mounjaro',null,false,now)+penField(logs,'mounjaro',fromVial,false,now,'')+penField(empty,'ozempic',null,false,now)+usedSupplyField(supplies,'ozempic',null,false,now)+supplyFields('Vial',null,'IU','.',i18n),
    'Link earlier doses':renderSupplyLinkDialog(linkable,pen,{now,selectedIds:ozempic})+renderSupplyLinkDialog(linkable,{...pen,total_mg:1},{now,selectedIds:ozempic})+renderSupplyLinkDialog(oral,{...pen,active:0},{now})+renderSupplyLinkDialog({...oral,vials:oral.vials.map(v=>v.id===pen.id?{...v,type:'Pack'}:v)},{...pen,type:'Pack'},{now})+renderSupplyLinkDialog({...oral,jabs:[]},pen,{now}),
    'Log forms':['weight','effect','vial'].map(kind=>renderLogForm(kind,oral,{now})).join('')+renderLogForm('weight',oral,{now,quick:true})+renderLogForm('weight',oral,{now,item:oral.weights[0]})+renderLogForm('weight',corrected,{now,item:corrected.weights.at(-1)})+renderLogForm('effect',oral,{now,item:oral.side_effects[0],effectAddOpen:true})+renderLogForm('vial',oral,{now,item:oral.vials[0]})+renderLogForm('vial',supplies,{now,supplyType:'Other'})+renderLogForm('vial',oral,{now,item:pen})+renderEntryZoneForm('weight',oral,oral.weights[0],now),
    'Your data':without(exportSettings(null,{garmin:true,i18n}),[consentLine(null)])+without(renderDeleteDialog('entries',{i18n})+renderDeleteDialog('account',{i18n}),[e(DELETED_DATA)]),
    'List control':listRemainder('x',5,'',{i18n})+listRemainder('x',5,'',{expanded:true,i18n}),
    'Logbook menu':shell('','vials',{i18n}).match(/<nav class="log-navigation"[\s\S]*?<\/nav>/)[0],
  };
  return Object.fromEntries(Object.entries(pages).map(([name,html])=>[name,laterParts(html)]));
}
const e=text=>String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// The Logbook's own words at run time: messages, questions and refusals of logs-controller.js, and the
// list control's live text, drawn by driving them with stand-ins for the page.
export async function runtimeTexts(i18n) {
  const said=[],old={document:globalThis.document,FormData:globalThis.FormData,confirm:globalThis.confirm};
  const data={...logsFixture(),i18n},error={textContent:''},button={disabled:false,textContent:'',setAttribute(){},getAttribute:()=>'false',dataset:{listToggle:'5'},focus(){},scrollIntoView(){}};
  let values={},fail=false;
  const form={listeners:{},addEventListener(name,run){this.listeners[name]=run;},querySelectorAll:()=>[],querySelector:s=>s==='[name="timezone"]'?{focus(){}}:s.startsWith('[name=')?null:(s==='[role="alert"]'||s===':scope > [role="alert"]')?error:s==='[data-link-total]'?{innerHTML:''}:button};
  const dialog={showModal(){},close(){},addEventListener(){},querySelector:s=>s==='form'?form:button,querySelectorAll:()=>[]};
  Object.assign(globalThis,{document:{querySelector:()=>dialog},FormData:class{constructor(f){this.entries=Object.entries(values);}[Symbol.iterator](){return this.entries[Symbol.iterator]();}},confirm:text=>{said.push(text);return true;}});
  const context={data,dialogRoot:{innerHTML:'',contains:()=>true,querySelector:()=>dialog},api:async()=>{if(fail)throw Object.assign(new Error('Ψ'),{status:500});return {};},load:async()=>{},message:text=>said.push(text),quickCheckInDraft:{}};
  const refused=async run=>{try{await run();}catch(error){said.push(error.message);}};
  try {
    await logClick({dataset:{logDelete:'weight',id:'w'}},context);
    await logClick({dataset:{metricDelete:'m'}},context);
    await logClick({dataset:{checkin:'feeling',rating:'Good'}},context);
    fail=true;await refused(()=>logClick({dataset:{checkin:'feeling',rating:'Poor'}},context));
    await refused(()=>logClick({dataset:{checkin:'hunger',rating:'some'}},context));fail=false;
    openLog('weight',null,context,true);values={date:'2030-03-14',time:'',fold:'reject',weight:'80'};await form.listeners.submit({preventDefault(){}});said.push(error.textContent);
    openLog('weight',null,context);values={date:'2030-03-14',time:'10:00',fold:'reject',weight:'80',notes:''};await form.listeners.submit({preventDefault(){}});
    const checkIn=data.check_ins[0];openLog('checkin',checkIn.id,context);await button.onclick();
    openLog('checkin',null,context);fail=true;values={date:'2030-03-14',time:'10:00',fold:'reject',timezone:'Europe/Copenhagen',feeling:'Good'};await form.listeners.submit({preventDefault(){}});said.push(error.textContent,button.textContent);fail=false;
    openEntryZone('weight',data.weights[0].id,context);values={date:'2030-03-14',time:'10:00',fold:'reject',timezone:'Europe/Copenhagen'};await form.listeners.submit({preventDefault(){}});
    // Linking takes doses up to the real now, so one dose moves into the past.
    const past={...data.jabs[0],id:'past-dose',vial_id:null,occurred_at:'2020-01-01T10:00:00.000Z'};
    form.querySelectorAll=selector=>selector==='[name="jab_ids"]'?[{checked:true,value:past.id,disabled:false}]:[];
    openSupplyLink('synthetic-pen',{...context,data:{...data,jabs:[past]},canSubmit:()=>true});await form.listeners.submit({preventDefault(){}});form.querySelectorAll=()=>[];
    await refused(()=>saveEffectType(async()=>{},{name:' '},i18n));
    await refused(()=>profilePayload({height_feet:'5',height_inches:'',goal_weight:''},{weight_unit:'lb'},i18n));
    const root={querySelector:()=>({hidden:true})};toggleList(root,button,i18n);said.push(button.textContent);button.getAttribute=()=>'true';toggleList(root,button,i18n);said.push(button.textContent);
  } finally {Object.assign(globalThis,old);}
  return said.map(text=>`<p>${e(text)}</p>`).join('');
}
