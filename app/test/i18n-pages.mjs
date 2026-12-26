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
import { appetiteFixture, FIXTURE_NOW, logsFixture, oralFixture, otherSuppliesFixture, phaseDaysFixture, RELEASED_MEDICATIONS } from '../scripts/fixtures.mjs';
import { signalsFixture, SIGNALS_NOW } from '../scripts/signals-fixtures.mjs';
import { reminderFixture } from '../scripts/reminders-fixtures.mjs';
import { reportFixture, REPORT_NOW } from '../scripts/report-fixtures.mjs';
import { stressFixture } from '../scripts/report-stress-fixtures.mjs';
import { renderCyclePanel, renderGarminDeleteDialog, renderGarminSettings } from '../public/lib/garmin-ui.js';
import { renderIntervalsDeleteDialog, renderIntervalsSettings } from '../public/lib/intervals-ui.js';
import { intervalsStatus } from '../scripts/intervals-fixtures.mjs';
import { clockInstant, clockQuestion, clockState, readableZone, timeFields, typedTimeTexts } from '../public/lib/entry-time.js';

export const PAINS=['None','Mild','Moderate','Severe'],SUPPLIES=['Pen','Vial','Pack','Other'],PHASES=['Rising','Peak','Falling','Low'];
// dose-entry-1: the ingredients of a combination product's dose field, as its catalog choice lists them.
const COMBINATION=['semaglutide','cagrilintide'];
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
    // dose-entry-1: a combination product's label (CagriSema, Glemway) says the dose is each ingredient's.
    'Dose amount label':`${doseLabel('mg',i18n)}</label>${doseLabel('IU',i18n,'dose-amount')}</label>${doseLabel('mg',i18n,'',COMBINATION)}</label>`,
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
  const oral={...oralFixture(),i18n},ratings={...appetiteFixture(),i18n},phases=phaseDaysFixture();
  return {
    'Supplies':renderVials(supplies(i18n),{now:FIXTURE_NOW}),
    'Doses':renderJabs(oral,{now:FIXTURE_NOW}),
    'Injection sites':renderJabSite(oral,'ozempic','',FIXTURE_NOW),
    'All entries':renderAllLogs(ratings,{now:FIXTURE_NOW}),
    // i18n-3-7: the Plan tab page is converted whole (convertedPages7), so it is no longer a mixed page.
    'Last 7 days':renderLastDays(oral,FIXTURE_NOW),
    'Phases':renderPhases({...phases.data,i18n},phases.times[0]),
    // i18n-3-5: Recap is converted whole (convertedPages5), so it is no longer a mixed page.
    'Day':renderDayView(ratings,'2030-03-10',{now:FIXTURE_NOW})+renderDayView(partialSleep(i18n),'2026-11-17',{now:SIGNALS_NOW}),
    // i18n-3-6: the report is converted whole (convertedPages6), so it is no longer a mixed page.
    // i18n-3-8: Settings > Reminders is converted whole (convertedPages8), so it is no longer a mixed page.
    'Plan save notice':p([saveNoticeText(oral,[{plan_id:oral.plans[0].id,original_date:'2030-03-20',status:'skipped'}],FIXTURE_NOW)]),
    // i18n-3-4: the change history is converted whole (convertedPages4), so it is no longer a mixed page.
    'Vial units':p([formVialUnits(oral,'3','synthetic-vial',null)]),
    // 50a: Settings > Garmin and Intervals.icu, their delete dialogs and the Wellness cycle list count through the translator.
    // i18n-3-8: the Settings sections and dialogs are converted whole (convertedPages8); the cycle list waits.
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
  ...['jabs','weights','side_effects','check_ins'].flatMap(key=>(data[key]??[]).map(row=>row.notes)),...(data.effect_types??[]).filter(t=>!t.builtin).map(t=>t.name),
  // i18n-3-2: the names of measurement sources (a key or connection a person named), and the time zones'
  // place names of the tz database (readableZone), which the zone button names.
  ...['daily_metric_values','wellness_values','metric_sources'].flatMap(key=>(data[key]??[]).flatMap(row=>[row.source_label,row.label])),
  ...[data.settings?.timezone,...['jabs','weights','side_effects','check_ins'].flatMap(key=>(data[key]??[]).map(row=>row.timezone))].filter(Boolean).map(readableZone)].filter(Boolean).flatMap(text=>[text,keepMg(text)]);
// i18n-3-2: the date and time fields and zone button (entry-time.js, texts passed in), the Source line
// (intervals-ui.js detailSource) and the medicine select (medication-ui.js) are converted, so the
// round-3-1 cut-outs for them are gone and these pages are drawn whole.
// The partner attribution lines under a title ("Includes data from Garmin", Intervals.icu's note): their
// wording may be set by the partners (plan section 4), so they stay as they are until that is checked.
export const partnerLines=html=>html.replace(/<p class="source-attribution">[^<]*<\/p>/g,'');
const without=(html,parts)=>parts.filter(Boolean).reduce((rest,part)=>{if(!rest.includes(part))throw Error('Not on the page: '+part.slice(0,80));return rest.split(part).join('');},html);
// The Overview whole (i18n-3-2): the due card, Body status, Next, phases, Last 7 days and the level graph
// are converted, so nothing is cut out of it any more.
const overview=(data,options={})=>renderHome(data,options);
// The day view whole (i18n-3-2): planned-dose rows, body values and the cycle day are converted.
const day=(data,date,now)=>renderDayView(data,date,{now});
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
  // dose-pens-1 (Glemway/CagriSema step 10): a Glemway carton of 4 pens of 2.4 mg/2.4 mg after 3 doses, priced, with a weekly
  // plan at its strength; the carton with every pen used; one not used yet; and its link dialog with one pen left, two doses
  // selected and one of them another strength. The two entries carry made-up names, as typed data does on these pages.
  const penChoices=COMBINATION_CHOICES.map(m=>({...m,name:m.id==='glemway'?'Γκλέμγουεϊ':'Κάγκρι'}));
  const carton={id:'synthetic-carton',type:'Pen',name:'Κουτί',brand_id:'glemway',custom_id:null,total_mg:9.6,total_ml:3,pens:4,mg_per_pen:2.4,first_used_override:null,active:1,price:'200.00',currency:'Ευρώ'};
  const penJab=(days,i,dose=2.4,vial=carton.id)=>({id:'synthetic-glemway-'+i,occurred_at:new Date(now-days*86400000).toISOString(),timezone:'Europe/Copenhagen',substance_id:'semaglutide',brand_id:'glemway',custom_id:null,dose,site_id:null,pain:null,notes:'',vial_id:vial});
  // dose-enable-1: the fixture's catalog already lists the two entries with the switch on; these named ones replace them.
  const pens={...oral,choices:[...oral.choices.filter(m=>!penChoices.some(p=>p.id===m.id)),...penChoices],vials:[carton],jabs:[penJab(16,0),penJab(9,1),penJab(2,2)],plans:[{...oral.plans[0],id:'glemway-plan',medication_id:'glemway',substance_id:'semaglutide',start_date:'2030-03-19',dose:2.4}]};
  const pensUsed={...pens,jabs:[...pens.jabs,penJab(1,3)]},pensNew={...pens,jabs:[],vials:[{...carton,price:null,currency:null}]},pensLinking={...pens,jabs:[...pens.jabs,penJab(1,3,2.4,null),penJab(.5,4,1.7,null)]};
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
    'Supplies, pens':renderVials(pens,{now})+renderVials(pensUsed,{now})+renderVials(pensNew,{now})+renderLogForm('vial',pens,{now})+renderLogForm('vial',pens,{now,item:carton})
      +renderSupplyLinkDialog(pensLinking,carton,{now,selectedIds:['synthetic-glemway-3','synthetic-glemway-4']}),
    'Link earlier doses':renderSupplyLinkDialog(linkable,pen,{now,selectedIds:ozempic})+renderSupplyLinkDialog(linkable,{...pen,total_mg:1},{now,selectedIds:ozempic})+renderSupplyLinkDialog(oral,{...pen,active:0},{now})+renderSupplyLinkDialog({...oral,vials:oral.vials.map(v=>v.id===pen.id?{...v,type:'Pack'}:v)},{...pen,type:'Pack'},{now})+renderSupplyLinkDialog({...oral,jabs:[]},pen,{now}),
    'Log forms':['weight','effect','vial'].map(kind=>renderLogForm(kind,oral,{now})).join('')+renderLogForm('weight',oral,{now,quick:true})+renderLogForm('weight',oral,{now,item:oral.weights[0]})+renderLogForm('weight',corrected,{now,item:corrected.weights.at(-1)})+renderLogForm('effect',oral,{now,item:oral.side_effects[0],effectAddOpen:true})+renderLogForm('vial',oral,{now,item:oral.vials[0]})+renderLogForm('vial',supplies,{now,supplyType:'Other'})+renderLogForm('vial',oral,{now,item:pen})+renderEntryZoneForm('weight',oral,oral.weights[0],now),
    // i18n-4-1: the policy links of Your data are the catalog's (consent.js), so they are no longer cut out.
    'Your data':exportSettings(null,{garmin:true,i18n})+without(renderDeleteDialog('entries',{i18n})+renderDeleteDialog('account',{i18n}),[e(DELETED_DATA)]),
    'List control':listRemainder('x',5,'',{i18n})+listRemainder('x',5,'',{expanded:true,i18n}),
    'Logbook menu':shell('','vials',{i18n}).match(/<nav class="log-navigation"[\s\S]*?<\/nav>/)[0],
  };
  return pages;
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
    // i18n-3-2: the due card's two refusals, a plan changed while answering and an entry changed before undo.
    const due={...dueFixture('pill'),i18n},o=dueOccurrences(due,FIXTURE_NOW)[0];let answer={...o,dose:o.dose+1};
    const controller=createDueController({getData:()=>due,api:async()=>answer,refresh:async()=>{},openJab(){},changed(){},now:()=>FIXTURE_NOW});
    await controller.answer(o.id,'skip');said.push(controller.state.error);
    controller.state.receipts.push({kind:'skipped',o});answer={status:'planned'};await controller.undo(o.id);said.push(controller.state.error);
  } finally {Object.assign(globalThis,old);}
  return said.map(text=>`<p>${e(text)}</p>`).join('');
}

// i18n-3-2: the Overview pieces of shared modules. The medical texts of phases.js (the sourced tips and
// Watch lists) are data here, as the medicine facts are on the search pages.
import { DEFAULT_TIPS, PRODUCT_WATCH, WATCH, WATCH_SETTLING } from '../public/lib/phases.js';
import { renderCoachNote, renderDoseNotes } from '../public/lib/coach-notes.js';
import { createDueController } from '../public/lib/due-ui.js';
import { dueOccurrences } from '../public/lib/due.js';
import { dueFixture, dueMatchedFixture } from '../scripts/fixtures.mjs';
import { notePreviewData } from '../scripts/coach-notes-fixtures.mjs';
import { OVERVIEW_DAY_NOW, personalFixture, tipOnlyFixture, watchOnlyFixture } from '../scripts/overview-day-previews.mjs';
import { OVERVIEW_BODY_STATUS_STATES, overviewBodyStatusFixture } from '../scripts/signals-fixtures.mjs';
import { nowText, occurrenceRow, renderAllPhases, yourLogsLine } from '../public/lib/planner-ui.js';
import { metricSignalText, runText, sleepPatternText, unavailableText } from '../public/lib/metric-ui.js';
import { MIN_REASON, SDNN_RULE } from '../public/lib/wellness-signals.js';
import { occurrences } from '../public/lib/planner.js';
// Also data: the coach notes and their attributions (typed by people, named by the server).
const NOTE_KINDS=['owner-next','owner-due','coach-plan','coach-add','coach-edit','watch'];
export const dataTexts=()=>[...DEFAULT_TIPS.flatMap(tip=>[tip.text,tip.source]),...Object.values(WATCH),...Object.values(PRODUCT_WATCH),WATCH_SETTLING,
  ...NOTE_KINDS.flatMap(kind=>ownMedicines(()=>notePreviewData(kind)).data.coach_notes.flatMap(note=>[note.text,note.attribution]))];
// coachPlanningFixture (scripts/coach-fixtures.mjs) adds its medicine to the shared list of the fixtures' catalog
// (dose-catalog-1: fixtures.mjs RELEASED_MEDICATIONS, before that catalog.js MEDICATIONS). Each use here keeps its own
// copy of the list and puts the shared one back, so later drawings in the same run do not list that medicine again and again.
function ownMedicines(build) {
  const before=RELEASED_MEDICATIONS.length;
  try{const made=build();made.data.choices=[...made.data.choices];return made;}finally{RELEASED_MEDICATIONS.length=before;}
}
// The date and time fields in each state (entry-time.js, texts passed in): 12-hour and optional, a time
// the clocks skipped, a time they repeated, and the refusals of an empty or unanswered time.
function timeStates(i18n) {
  const say=i18n?.t,zone='Europe/Copenhagen',refusal=(...args)=>{try{clockInstant(...args,say);}catch(error){return error.message;}return '';};
  const typed=['12','24'].map(format=>typedTimeTexts(format,say)).flatMap(({message,placeholder})=>[message,placeholder]);
  return timeFields({zone,date:'2030-03-14',time:'',optional:true,editableZone:false,timeFormat:'12',now:FIXTURE_NOW,say})
    +clockQuestion(clockState('2030-03-31','02:30',zone,say),'02:30',zone,'reject',say)+clockQuestion(clockState('2030-10-27','02:30',zone,say),'02:30',zone,'later',say)
    +p([refusal('','',zone,'reject'),refusal('2030-10-27','02:30',zone,'reject'),...typed].map(e));
}
export function convertedPages2(i18n) {
  const language=data=>({...data,i18n,settings:{...data.settings,...(i18n?{locale:i18n.locale}:{})}});
  const now=FIXTURE_NOW,logs=language(logsFixture()),DAY=86400000;
  const dueGroup=language(dueFixture('group')),dueRows=dueOccurrences(dueGroup,now);
  const notes=NOTE_KINDS.map(kind=>{const {data,o,p}=ownMedicines(()=>notePreviewData(kind)),d=language(data);return renderDoseNotes(d,o)+renderCoachNote(d,'plan',p.id);}).join('');
  const later={...logs,plans:logs.plans.map(p=>({...p,start_date:'2040-01-01'}))},gap={...logs,plans:[{...logs.plans[0],start_date:'2030-03-31',local_time:'02:30'}]};
  const personal=d=>language(d),own={...personal(personalFixture()),phase_text_overrides:['Rising','Peak','Falling','Low'].map(phase=>({substance_key:'tirzepatide',phase,now_text:'Σ',watch_text:'Τ',tip_text:'Υ'}))};
  const rising={...logs,jabs:[{...logs.jabs[0],occurred_at:new Date(now-150*60000).toISOString()},...logs.jabs.slice(1)]};
  const state={phase:'Falling',phaseStarts:[{phase:'Rising',at:now-6*DAY},{phase:'Falling',at:now-2*DAY}],next:{planned:false,at:now+DAY}};
  const iu={...logs,substances:[...logs.substances,{id:'iu-medicine',name:'Ιυ',route:'Injection',custom:true,dose_unit:'IU',unit_locked:1,halfLife:30,tmax:12,F:.4}],
    choices:[...logs.choices,{id:'iu-medicine',name:'Ιυ',substance_id:'iu-medicine',route:'Injection',custom:true}],jabs:[...logs.jabs,{...logs.jabs[0],id:'iu-dose',brand_id:null,substance_id:null,custom_id:'iu-medicine',dose:5000}]};
  // early-dose-1: the matched fixture with its dose planned for later today.
  const early=dueMatchedFixture();early.plans[0].local_time='18:00';
  return withoutPartnerLines({
    'Due card':[dueFixture('pill'),dueFixture('jab'),dueMatchedFixture(),early].map(d=>renderDueCard(language(d),{now})).join('')+renderDueCard(dueGroup,{now})+renderDueCard(dueGroup,{now,expanded:true,busy:true,receipts:[{kind:'skipped',o:dueRows[0]},{kind:'logged',o:dueRows[1]}]}),
    'Coach notes':notes,
    'Next':renderNext(logs,now)+renderNext(later,now)+renderNext(gap,now),
    'Phase cards':[personalFixture(),watchOnlyFixture(),tipOnlyFixture()].map(d=>renderPhases(personal(d),OVERVIEW_DAY_NOW)).join('')+renderPhases(own,OVERVIEW_DAY_NOW)+renderPhases(rising,now)+renderAllPhases(state,logs.settings,now,{open:true,id:'x',i18n})
      // A curve without a peak yet, and the "Your logs" line for each and for some of the last doses.
      +p([nowText('Low',{peakAt:null},i18n),...[[3,3],[2,3]].map(([count,total])=>yourLogsLine({count,total,day:4,label:'ψ'},i18n))]),
    'Level graph':renderHome({...logs,settings:{...logs.settings,level_average:'on'}},{now,crosshair:now+5*DAY})+renderHome(iu,{now}),
    'Body status':Object.keys(OVERVIEW_BODY_STATUS_STATES).map(state=>{const {data,now}=overviewBodyStatusFixture(state);return overviewBodyStatusView(language(data),{now}).html;}).join(''),
    // The day view's body values: every Body status, signal and reason state of the signal fixtures.
    'Day, body values':SIGNAL_DAYS.map(([kind,date])=>day(language(signalsFixture(kind)),date,SIGNALS_NOW)).join(''),
    // dose-api-1 (P20): a change to a combination product, its own dose-context line.
    'Day, product change':day(language(productChangeFixture()),'2026-11-10',SIGNALS_NOW),
    'Day, planned rows':['2030-03-15','2030-03-20','2030-03-27','2030-03-28'].map(date=>day(language(overridesFixture()),date,now)).join('')+day(language({...logsFixture(),view_context:{id:'coach:x',role:'watch'},occurrence_overrides:[{plan_id:'synthetic-plan',original_date:'2030-03-08',status:'done',logged_jab_id:logsFixture().jabs[0].id}]}),'2030-03-08',now),
    'Day, cycle':['2030-03-03','2030-03-04','2030-03-05','2030-03-06','2030-03-07','2030-03-10'].map(date=>day(language(cycleFixture()),date,now)).join('')
      +['FIRST_TRIMESTER','SECOND_TRIMESTER','THIRD_TRIMESTER',null].map(phase_type=>day(language({...cycleFixture(),garmin_pregnancy:{phase_type,due_date:phase_type?'2030-08-01':null,updated_at:now}}),'2030-03-10',now)).join(''),
    // Every branch of a day's signal lines and sleep pattern, with signals made for each.
    'Day, signal lines':signalLines(language(logsFixture()),i18n),
    'Day, measurements':metricDayView(language({...logsFixture(),metric_summary:{has_manual_wellness:true},metric_period:{status:'loading'}}),'2030-03-10',{now}).html
      +metricDayView(language({...logsFixture(),metric_summary:{has_manual_wellness:true},metric_period:{status:'ready',from:'2030-03-01',to:'2030-03-31'}}),'2030-03-10',{now}).html
      // A day without any body value among days with values.
      +(()=>{const d=signalsFixture('recap-week');for(const key of ['daily_metric_values','wellness_values'])d[key]=(d[key]??[]).filter(row=>row.local_date!=='2026-11-18');return day(language(d),'2026-11-18',SIGNALS_NOW);})(),
    'Date and time fields':timeStates(i18n),
    'Planned rows':(()=>{const d=language(overridesFixture()),o=occurrences(d,now,now+20*86400000);const done={...o[0],status:'done',logged_jab_id:'x'};
      return [false,true].map(dayView=>o.map(row=>occurrenceRow(d,row,now,{dayView})).join('')+occurrenceRow(d,done,now)+occurrenceRow({...d,view_context:{id:'coach:x',role:'watch'}},done,now)).join('');})(),
  });
}
const withoutPartnerLines=pages=>Object.fromEntries(Object.entries(pages).map(([name,html])=>[name,partnerLines(html)]));
function signalLines(data,i18n) {
  const base={source_kind:'manual',source_id:'manual',baseline_7d:50,baseline_values:5,delta_pct:0,delta_bpm:0,persists_over_2_days:false,persistence_days:0};
  const lines=[
    ['hrv',{...base,status:'green',value:50,hrv_type:'RMSSD'}],['hrv',{...base,status:'amber',value:44,hrv_type:'SDNN',rule:SDNN_RULE,delta_pct:-12.5}],
    ['hrv',{...base,status:'red',value:30,hrv_type:'RMSSD',reason:'rmssd_used_over_sdnn',delta_pct:-40,persists_over_2_days:true,persistence_days:3}],
    ['resting_hr',{...base,status:'red',value:70,delta_bpm:6,persists_over_2_days:true,persistence_days:3}],['resting_hr',{...base,status:'green',value:60}],
    ...['green','amber','red'].map((status,i)=>['sleep_hours',{...base,status,value:[7.5,6.5,4.5][i]}]),
    ['hrv',{...base,status:'unavailable',reason:MIN_REASON,value:44,hrv_type:'SDNN',baseline_values:1}],['resting_hr',{...base,status:'unavailable',reason:MIN_REASON,value:60,baseline_values:2}],
    ...['outside_valid_range','hrv_type_unknown','not_recorded','needs_hrv_and_resting_hr','other'].flatMap(reason=>[['hrv',{...base,status:'unavailable',reason,value:5}],['resting_hr',{...base,status:'unavailable',reason,value:400}]]),
  ].map(([metric,signal])=>metricSignalText(metric,signal,data));
  const pattern=(status,extra={})=>sleepPatternText({status,reference:{median_seconds:26400,median_formatted:'x',observed_nights:20},recent:{observed_nights:5,latest_three_difference_sum_seconds:5400},...extra},i18n);
  return p([...lines,pattern('not_assessed',{reason:'incomplete_reference'}),pattern('not_assessed'),pattern('assessed',{repeat_context:true}),pattern('partial_recent'),
    unavailableText({reason:MIN_REASON,baseline_values:2},data,'ri',i18n),unavailableText({reason:MIN_REASON,baseline_values:2},data,'hrv',i18n),...['ri','hrv','resting_hr'].map(metric=>runText(metric,{persists_over_2_days:true,persistence_days:4},i18n))]);
}
// dose-api-1 (P20): the body fixture's weekly medicine on 2 Nov, then a combination product of the same substance on 9 Nov.
function productChangeFixture() {
  const data=signalsFixture('body'),weekly=data.choices[0],zone=data.settings.timezone;
  const combination={id:'synthetic-combination',name:'Δύο',substance_id:weekly.substance_id,route:'Injection',components:COMBINATION};
  data.choices=[...data.choices,combination];
  data.jabs=[...data.jabs.filter(j=>j.brand_id!==weekly.id),...[['2026-11-02',weekly],['2026-11-09',combination]].map(([day,choice])=>({id:'switch-'+day,occurred_at:day+'T07:30:00Z',substance_id:weekly.substance_id,brand_id:choice.id,dose:1,timezone:zone,notes:'',site_id:null}))];
  return data;
}
// Signal days of scripts/signals-fixtures.mjs: a run, Pending, building only, no values and each Body status.
const SIGNAL_DAYS=[['recap-week','2026-11-18'],['recap-week','2026-11-17'],['run','2026-11-18'],['pending','2026-11-17'],['pending-only','2026-11-16'],['body','2026-11-09'],['body','2026-11-11'],['body','2026-11-13'],['body','2026-11-14'],['body','2026-11-15'],['body','2026-11-16'],['recap-week','2026-11-01']];
// A plan with a skipped and a moved dose (as in i18n-codes), and Garmin cycle days with and without a cycle.
function overridesFixture() {
  const d=logsFixture();d.plans=[{...d.plans[0],start_date:'2030-03-13',interval_days:7}];
  d.occurrence_overrides=[{plan_id:d.plans[0].id,original_date:'2030-03-20',status:'skipped',scheduled_at:null},{plan_id:d.plans[0].id,original_date:'2030-03-27',status:'planned',scheduled_at:'2030-03-28T16:00:00.000Z',moved:1}];
  return d;
}
function cycleFixture() {
  return {...logsFixture(),garmin_enabled:true,garmin_cycles:[{id:'c1',period_start_date:'2030-02-01',cycle_length_days:30,period_length_days:5},{id:'c2',period_start_date:'2030-03-03',cycle_length_days:null,period_length_days:4}],
    garmin_cycle_days:[{cycle_id:'c2',local_date:'2030-03-03',day_in_cycle:1,phase_type:'MENSTRUAL',period:1},{cycle_id:'c2',local_date:'2030-03-04',day_in_cycle:2,phase_type:'ΑΛΛΗ_ΦΑΣΗ',period:0},
      ...['FOLLICULAR','OVULATION','LUTEAL'].map((phase_type,i)=>({cycle_id:'c2',local_date:`2030-03-0${5+i}`,day_in_cycle:3+i,phase_type,period:0})),{cycle_id:'missing',local_date:'2030-03-10',day_in_cycle:null,phase_type:null,period:0}]};
}

// i18n-3-3: the Log dose dialog, the Doses tab and the Wellness tab.
import { renderJabForm, renderJabPain } from '../public/lib/render.js';
import { addition, bindEffectManagement, bindSiteManagement, bindSupplyManagement, medicineLinkNote, medicineLinkText, savedDoseText, plannedDoseHTML, plannedLink, plannedLinkDone, plannedLinkError, plannedTimeLine, removedLinkText, removeLinkQuestion, siteGuideSources } from '../public/lib/jab-controller.js';
import { doseLinkFixture } from '../scripts/dose-link-previews.mjs';
import { EARLY_JAB, EARLY_NOW } from '../scripts/early-dose-previews.mjs';
import { loadWellness, openWellness, renderWellness, renderWellnessForm, wellnessPayload } from '../public/lib/wellness.js';
import { gridSignalText, metricPeriodView } from '../public/lib/metric-ui.js';
import { recap } from '../public/lib/recap.js';
import { localDate } from '../public/lib/planner.js';
// The part of the Wellness tab that waits, cut out by its markup: Garmin's cycle panel (garmin-ui.js
// renderCyclePanel, after the partner wording check). i18n-3-5: the Recap wrapper around the measurement
// grid (recap-ui.js signalGridView) is converted, so its cut-out is gone.
export const laterParts3=html=>html.replace(/<section class="panel garmin-cycle" id="wellness-cycle"[\s\S]*?<\/section>(?=<section class="panel wellness-summary")/g,'');
// A plan's measurement grid on its own: Recap's period model, drawn by metricPeriodView.
const grid=(data,{period='week',anchor='',now=SIGNALS_NOW}={})=>metricPeriodView(data,recap(withEffectiveWeights(data),{period,anchor,now}).period).html;
// dose-link-1: Edit dose's planned dose, the question of Remove link, its results and its refusals (bindPlannedLink).
function plannedLinkTexts(logs,o,linked,now,{t}=english) {
  const jab=linked.jabs.find(j=>j.id===EARLY_JAB),slot=plannedLink(linked,jab),kept={...linked,kept_doses:[{jab_id:jab.id,jab_at:jab.occurred_at,plan_id:slot.plan_id,original_date:slot.original_date}]};
  // link-details-1: and for a dose logged in another time zone, with another medicine than the planned one.
  const away={...logs.jabs[0],timezone:'UTC',brand_id:'mounjaro',substance_id:'tirzepatide'};
  return [logs.jabs[0],away].map(dose=>renderJabForm({...logs,jabs:[dose],occurrence_overrides:[{plan_id:o.plan_id,original_date:o.original_date,scheduled_at:null,status:'done',logged_jab_id:dose.id}]},{now,jab:dose})).join('')
    +p([linked,{...linked,legacy_jab_links:[{logged_jab_id:jab.id}]}].map(d=>e(removeLinkQuestion(d,slot,jab,EARLY_NOW))))
    +[[linked,EARLY_NOW],[kept,EARLY_NOW],[linked,EARLY_NOW+86400000],[linked,EARLY_NOW,true]].map(([d,at,edited])=>plannedLinkDone(removedLinkText(d,slot,jab,at,edited))).join('')
    +plannedLinkDone(t('logbook.plannedLink.removedBefore'))+[t('logbook.plannedLink.refused'),t('logbook.plannedLink.changed')].map(plannedLinkError).join('')
    +medicineLinkTexts(linked,slot);
}
// dose-medicine-1: what Edit dose says while another medicine is chosen for a linked dose, and the message after saving it.
function medicineLinkTexts(linked,slot) {
  const ended={...linked,plans:linked.plans.map(plan=>({...plan,active:0,valid_until_at:new Date(EARLY_NOW).toISOString()}))};
  return [[linked,EARLY_NOW],[linked,EARLY_NOW+86400000],[ended,EARLY_NOW]].map(([d,at])=>medicineLinkNote(medicineLinkText(d,slot,at))+p([e(savedDoseText(d,slot.id,at))])).join('')
    +p([e(savedDoseText(linked,'unknown-plan:'+slot.original_date,EARLY_NOW))]);
}
export function convertedPages3(i18n) {
  const language=data=>({...data,i18n,settings:{...data.settings,...(i18n?{locale:i18n.locale}:{})}});
  const now=FIXTURE_NOW,DAY=86400000,logs=language(logsFixture()),oral=language(oralFixture()),coach=data=>({...data,view_context:{id:'coach:x',role:'watch',shared_name:'Κάπα'}});
  const plan=logs.plans[0],two={...logs,plans:[plan,{...plan,id:'second-plan',local_time:'08:00'}]},away={...logs,plans:[{...plan,timezone:'UTC'}]};
  const ahead=occurrences(logs,now,now+30*DAY).find(o=>o.status==='planned'),earlier=occurrences(logs,now-30*DAY,now-DAY)[0];
  const byMouth=oral.choices.find(m=>m.route==='By mouth').id,injected=logs.choices.find(m=>(m.route??'Injection')==='Injection').id;
  const near=ahead.at-30*60000,sameDay={date:localDate(ahead.at,ahead.timezone),time:'00:01',timezone:ahead.timezone},otherDay={...sameDay,date:'2029-01-01'};
  const many={...logs,jabs:Array.from({length:7},(_,i)=>({...logs.jabs[i%logs.jabs.length],id:'dose-'+i}))},empty={...logs,jabs:[],plans:[]};
  const wellness=kind=>language({...signalsFixture(kind),settings:{...signalsFixture(kind).settings,...(i18n?{locale:i18n.locale}:{})}});
  const manualType={...wellness('body'),metric_sources:[{id:'manual',hrv_type:'SDNN'}]},noType={...wellness('body'),metric_sources:[],wellness_values:[],daily_metric_values:[]};
  const item=metric=>wellness('body').daily_metric_values?.find(row=>row.metric===metric&&row.source_kind==='manual')??{id:'m-'+metric,metric,value:metric==='sleep_hours'?7.5:50,local_date:'2026-11-10',source_kind:'manual',source_id:'manual',timezone:'Europe/Copenhagen'};
  const periodState=(status,reload)=>({...wellness('body'),metric_summary:{has_manual_wellness:true},metric_period:{status,reload,from:'2000-01-01',to:'2000-01-07'}});
  return withoutPartnerLines({
    'Log dose dialog':renderJabForm(logs,{now})+renderJabForm(logs,{now,jab:logs.jabs[0]})+renderJabForm(logs,{now,occurrence:ahead})+renderJabForm(logs,{now,occurrence:earlier})
      +[two,away,logs].map(d=>renderJabForm(d,{now,repeatDays:7})).join('')+renderJabForm(oral,{now})
      +renderJabSite(oral,byMouth)+renderJabPain(oral,byMouth)+renderJabSite({...logs,sites:[]},injected)+renderJabPain(logs,injected,null,true)
      +plannedDoseHTML(logs,{o:ahead,checked:true,key:'k'},now)+plannedDoseHTML(logs,{choices:[earlier,ahead],key:'k'},now)+plannedTimeLine(logs,ahead,sameDay,near)+plannedTimeLine(logs,ahead,otherDay,now)
      +plannedLinkTexts(logs,ahead,language(doseLinkFixture()),now,i18n),
    'Doses tab':[many,coach(logs),empty,{...logs,plans:[]},coach(empty),{...logs,plans:[{...plan,start_date:'2033-01-01'}]}].map(d=>renderJabs(d,{now})).join(''),
    'Wellness tab':laterParts3(['body','run','pending','recap-week'].map(kind=>renderWellness(wellness(kind),{now:SIGNALS_NOW,periodNow:SIGNALS_NOW})).join('')+renderWellness(coach(wellness('body')),{now:SIGNALS_NOW,periodNow:SIGNALS_NOW})
      // Nothing logged yet, and the automatic-sync hint while the API switch is on without a source.
      +renderWellness(logs,{now})+renderWellness({...logs,api_enabled:true},{now})),
    // Rolling and calendar periods (a calendar week in progress has future days), each state of the grid,
    // SDNN values (the rule line), and each spoken signal sentence, with and without the value it came from.
    'Measurement grids':['body','run','pending','pending-only','recap-week'].map(kind=>grid(wellness(kind))+grid(wellness(kind),{period:'month'})+grid(wellness(kind),{anchor:localDate(SIGNALS_NOW,'Europe/Copenhagen')})).join('')
      +['loading','error'].map(status=>grid(periodState(status,false))).join('')+grid(periodState('error',true))
      +grid({...wellness('body'),daily_metric_values:wellness('body').daily_metric_values.map(row=>row.metric==='hrv'?{...row,hrv_type:'SDNN'}:row),metric_sources:(wellness('body').metric_sources??[]).map(source=>({...source,hrv_type:'SDNN'}))})
      +p([MIN_REASON,null].flatMap(reason=>[false,true].flatMap(run=>['ΔΕΚΑ','',null].map(from=>gridSignalText('hrv',{status:'amber',reason,baseline_values:2,persists_over_2_days:run,persistence_days:4},from||null,i18n))))),
    'Wellness form':['sleep_hours','hrv','resting_hr'].map(metric=>renderWellnessForm(noType,{metric,now:SIGNALS_NOW})+renderWellnessForm(manualType,{metric,item:item(metric),now:SIGNALS_NOW})).join(''),
  });
}
// The run-time words of these areas: the leave questions, the dialogs' refusals and the saved message.
export async function runtimeTexts3(i18n) {
  const said=[],old={FormData:globalThis.FormData},refused=async run=>{try{await run();}catch(error){said.push(error.message);}};
  const data={...logsFixture(),i18n},body={...signalsFixture('body'),i18n};
  // A dialog whose form was touched, then a click on its manage link: the question asked.
  const ask=bind=>{const listeners={};const form={addEventListener:(type,run)=>{listeners[type]=run;}},dialog={querySelector:()=>form,addEventListener:(type,run)=>{listeners['dialog-'+type]=run;},close(){}};
    bind(dialog,{navigate(){},confirmLeave:text=>{said.push(text);return false;},i18n});listeners.input();listeners['dialog-click']({target:{closest:()=>true},preventDefault(){}});};
  try {
    for(const bind of [bindSiteManagement,bindSupplyManagement,bindEffectManagement])ask(bind);
    // site-guide-1: the site guide's Facts and sources link over a touched Log dose.
    {const listeners={},form={addEventListener:(type,run)=>{listeners[type]=run;}};const leave=siteGuideSources({querySelector:()=>form,close(){}},{navigate(){},confirmLeave:text=>{said.push(text);return false;},i18n});listeners.input();leave();}
    await refused(()=>addition({date:'',time:'',medication_id:data.choices[0].id,dose:'1'},data,FIXTURE_NOW));
    const pay=(metric,fields,item)=>refused(()=>wellnessPayload(body,metric,fields,item,SIGNALS_NOW));
    await pay('weight',{});await pay('sleep_hours',{date:'1999-02-30'});await pay('sleep_hours',{date:'2026-11-10',hours:'x',minutes:'0'});await pay('sleep_hours',{date:'2026-11-10',hours:'24',minutes:'30'});
    await pay('resting_hr',{date:'2026-11-10',value:''});await pay('resting_hr',{date:'2026-11-10',value:'60.5'});await pay('hrv',{date:'2026-11-10',value:'40',type:''},null);
    await refused(()=>renderWellnessForm(body,{metric:'weight'}));
    const pages=[{metric_version:body.metric_version,wellness_values:[],wellness_cursor:'a'},{metric_version:'other',wellness_values:[],wellness_cursor:null}];let call=0,live=true;
    await refused(()=>loadWellness({...body,wellness_cursor:'a'},async()=>pages[0],()=>true));
    await refused(()=>loadWellness({...body,wellness_cursor:'a'},async()=>pages[1],()=>true));
    await refused(()=>loadWellness({...body,wellness_cursor:'a'},async()=>{live=false;return pages[0];},()=>live||call++<0));
    // Saving a value: the message after the dialog closes.
    let submit;const form={addEventListener:(type,run)=>{if(type==='submit')submit=run;},querySelector:selector=>selector==='[role="alert"]'?{textContent:''}:{disabled:false}};
    const dialog={querySelector:selector=>selector==='form'?form:{onclick:null},addEventListener(){},showModal(){},close(){}};
    globalThis.FormData=class{constructor(){this.entries=Object.entries({date:'2026-11-10',value:'55'});}[Symbol.iterator](){return this.entries[Symbol.iterator]();}};
    openWellness('resting_hr',{data:body,dialogRoot:{innerHTML:'',contains:()=>true,querySelector:()=>dialog},api:async()=>({}),load:async()=>{},message:text=>said.push(text)});
    await submit({preventDefault(){}});
  } finally {Object.assign(globalThis,old);}
  return said.map(text=>`<p>${e(text)}</p>`).join('');
}

// i18n-3-4: the change-history panel (coach-history.js) and the change lines that rows show (attribution).
import { attribution, historyPanel, ownerAttribution, toggleHistory } from '../public/lib/coach-history.js';
import { renderOwnEffectRow } from '../public/lib/logs-ui.js';
const HISTORY_AT=Date.parse('2030-03-14T10:00:00.000Z'),json=JSON.stringify;
// Who made a change, as the server words it (server/change-history.js historyProjection), and a coach's
// label and email: data, like names. The owner sees a coach by the label they chose.
const BY={you:{actor_kind:'owner',actor_ref:'',attribution:'You',actor:{code:'you'}},coach:{actor_kind:'coach',actor_ref:'C7Q2',actor_label:'Άννα',actor_email:'anna@example.test',attribution:'Άννα',actor:{code:'name',name:'Άννα'}},
  unlabelled:{actor_kind:'coach',actor_ref:'C7Q2',actor_label:null,actor_email:null,attribution:'Coach C7Q2',actor:{code:'coach_ref',ref:'C7Q2'}},gone:{actor_kind:'deleted_coach',actor_ref:'D4L8',attribution:'Deleted coach D4L8',actor:{code:'deleted_coach',ref:'D4L8'}},
  account:{actor_kind:'deleted_actor',actor_ref:'',attribution:'Deleted account',actor:{code:'deleted_account'}},key:{actor_kind:'api_key',actor_ref:'',attribution:'via Κλειδί',actor:{code:'via',name:'Κλειδί'}},ai:{actor_kind:'oauth',actor_ref:'',attribution:'via Σύνδεση',actor:{code:'via',name:'Σύνδεση'}}};
// The same changes as a coach sees them.
const SEEN={you:{...BY.you,attribution:'Κάπα (owner)',actor:{code:'owner',name:'Κάπα'}},coach:{...BY.coach,actor_label:undefined,actor_email:undefined,attribution:'you (planning coach)',actor:{code:'planning_coach'}},unlabelled:{...BY.unlabelled,attribution:'coach C7Q2',actor:{code:'coach',ref:'C7Q2'}},
  gone:BY.gone,account:BY.account,key:{...BY.key,attribution:'via API key',actor:{code:'api_key'}},ai:{...BY.ai,attribution:'via AI connection',actor:{code:'ai_connection'}}};
// What these pages show of them: a coach's label and email. i18n-4-2: who made a change is said by the server's code
// (actor), so the server's words (attribution) are no longer allowed here.
export const historyTexts=()=>[...Object.entries(BY).filter(([name])=>name!=='unlabelled').map(([,by])=>by),...Object.values(SEEN)].flatMap(by=>[by.actor_label,by.actor_email]).filter(Boolean);
const ACTION_CODES=['note_added','note_changed','note_removed','created','edited','ended','deleted','moved','skipped','reset','added','archived','imported','renamed'];
// Every record kind, action and fact the panel can show, each change by one of BY (or SEEN).
function historyEvents(by=BY) {
  let n=0;
  const change=(entity_kind,entity_id,action,extra={})=>{n++;return {id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,request_id:`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`,occurred_at:HISTORY_AT-n*60000,
    entity_kind,entity_id,action,purged:0,before_json:'null',after_json:'null',identity_json:null,...by.you,...extra};};
  const facts=(before,after)=>({before_json:json(before),after_json:json(after)});
  const plan={medication_id:'ozempic',brand_id:'gone-brand',custom_id:'gone-medication',substance_id:'semaglutide',rule:'interval',interval_days:7,local_time:'17:00',timezone:'Europe/Copenhagen',start_date:'2030-03-08',end_date:null,
    dose:.8,dose_unit:'mg',max_count:4,fold:'earlier',active:1,valid_from_at:'2030-03-08T16:00:00.000Z',valid_until_at:'',weekdays:[1,4],dates:['2030-03-10','2030-03-15'],steps:[{from_date:'2030-04-01',dose:1}],jab_site_id:'site-1',jab_notes:'Ψι',coach_note:'Ωμέγα'};
  const sleep={metric:'sleep_hours',value:7.5,unit:'hours',original_value:7.25,original_unit:'hours',source_label:'Πηγή',source_id:'manual',observed_at:'2030-03-12T06:00:00.000Z',manual_override:1,local_date:'2030-03-12',timezone:'Europe/Copenhagen'};
  return [
    // Each action, by a person and by a key or AI connection; an action the app does not know says "Changed".
    ...ACTION_CODES.flatMap(action=>[change('doses','cycle-jab-0',action),change('doses','cycle-jab-0',action,by.key)]),
    change('settings','settings','edited',by.coach),change('settings','settings','edited',by.unlabelled),change('settings','settings','edited',by.gone),change('settings','settings','edited',by.account),change('settings','settings','edited',by.ai),
    // Each record kind's name and line, with a current record, a record whose name is gone, or none.
    change('plan','synthetic-plan','edited',by.coach),change('occurrence','synthetic-plan:2030-03-15','moved',{...by.coach,identity_json:json({original_date:'2030-03-15',scheduled_at:'2030-03-16T16:00:00.000Z',timezone:'Europe/Copenhagen'})}),
    change('custom_medication','gone-medication','deleted',by.coach),change('site','site-3','edited',{...by.coach,identity_json:json({name:'Σίγμα'})}),change('effect','gone-effect','archived',by.coach),
    change('doses','gone-dose','deleted'),change('weights','weight-0','edited'),change('weights','gone-weight','deleted'),change('side-effects','effect-extra','edited'),change('side-effects','gone-effect-entry','deleted'),
    change('check-ins','legacy:2030-03-14','edited'),change('check-ins','gone-check-in','deleted'),change('supplies','synthetic-pen','edited'),change('supplies','gone-supply','deleted'),
    change('sites','gone-site','archived'),change('sites','site-3','added'),change('effects','effect-10','edited',{identity_json:json({name:'Ταυ'})}),change('effects','effect-10','added'),change('medications','gone-medicine','deleted'),
    change('medication-model','semaglutide','reset'),change('medication-model','gone-model','reset'),change('plans','gone-plan','deleted'),change('plan-reminders','synthetic-plan','edited'),
    change('occurrences','synthetic-plan:2030-03-22','skipped'),change('phase-texts','semaglutide:Rising','edited',{identity_json:json({substance_key:'semaglutide',phase:'Rising'})}),change('reminders','reminders','edited'),
    change('imports','import-3','imported',{...by.key,after_json:json({metrics:['sleep_hours','hrv','weight'],days:3,counts:{sleep_hours:{created:2,updated:1,unchanged:0},hrv:{created:1}}})}),
    change('imports','import-1','imported',{...by.key,after_json:json({metrics:['hrv'],days:1,counts:{hrv:{unchanged:1}}})}),
    change('metrics','metric-1','edited',{identity_json:json({metric:'hrv',local_date:'2030-03-12',hrv_type:'RMSSD'})}),change('metrics','metric-2','deleted'),
    change('metric-preferences','main','edited'),change('metric-preferences','hrv','edited'),change('later-kind','x','edited'),
    // Deleted values: each kind's line, and the two notes.
    ...['plan','occurrence','custom_medication','site','effect','doses','weights','side-effects','check-ins','supplies','medications','medication-model','phase-texts','settings','reminders','plan-reminders','imports','metrics','metric-preferences','later-kind']
      .map((kind,i)=>change(kind,kind==='metric-preferences'?'main':'purged-'+i,'deleted',{purged:i?1:2})),
    // Every fact: its name, and each kind of value (codes, references, dates, weekdays, units, not set).
    change('plans','synthetic-plan','edited',{...by.coach,...facts(plan,{...plan,rule:'weekdays',fold:'later',active:0,steps:[],jab_site_id:'gone-site'})}),
    change('plans','synthetic-plan','edited',{...by.unlabelled,...facts({rule:'single',weekday:3,from_date:'2030-04-01'},null)}),
    change('occurrences','synthetic-plan:2030-03-15','moved',{...by.coach,...facts({original_date:'2030-03-15',scheduled_at:'2030-03-15T16:00:00.000Z',status:'planned',moved:0,logged_jab_id:null,dose:.8,timezone:'Europe/Copenhagen'},{scheduled_at:'2030-03-16T16:00:00.000Z',status:'skipped',moved:1,logged_jab_id:'gone-dose'})}),
    change('occurrences','synthetic-plan:2030-03-08','edited',{...by.coach,...facts({status:'done',logged_jab_id:'cycle-jab-0',jab_id:'cycle-jab-1'},{})}),
    change('custom_medication','custom-x','edited',{...by.coach,...facts({name:'Ψ',route:'Injection',dose_unit:'mg',half_life:30,tmax:3,bioavailability:.7},{route:'By mouth',half_life:null})}),
    change('doses','cycle-jab-0','edited',{...by.key,...facts({occurred_at:'2030-03-12T09:00:00.000Z',timezone:'Europe/Copenhagen',site_id:'site-2',pain:'Mild',notes:'Σημ',vial_id:'gone-vial',supply_id:'synthetic-pen',dose:5000,dose_unit:'IU'},{site_id:'gone-site',pain:'Severe'})}),
    change('weights','weight-0','edited',facts({kg:80.5,local_date:'2030-03-12',entry_timezone:'Europe/Copenhagen',manual_override:1,occurred_at:'2030-03-12T07:00:00.000Z'},{kg:80})),
    change('side-effects','effect-extra','edited',facts({effect_id:'gone-effect',type:'Ναυτία',severity:2,notes:'Χ'},{effect_id:'effect-1'})),
    change('check-ins','legacy:2030-03-14','edited',facts({feeling:'Good',hunger:'some',cravings:'none',readiness:'high',local_date:'2030-03-14',time_not_set:1},{feeling:'Poor'})),
    change('supplies','synthetic-pen','edited',facts({type:'Vial',name:'Φιαλίδιο',brand_id:'mounjaro',pieces:10,total_mg:18,total_iu:5000,total_ml:3,tablets_per_pack:30,mg_per_tablet:6,first_used_override:'2030-01-15',dose_unit:'IU',jab_id:'cycle-jab-1'},{total_mg:6.4,dose_unit:'mg'})),
    change('reminders','reminders','edited',facts({enabled:1,channel:'push',lead_minutes:15,again:0,text_index:1,full_details:1,coach_changes:0,supply_low:1},{channel:'email'})),
    // early-dose-1: a planned dose kept, with the logged dose it was about there or deleted since.
    ...[by.you,by.key,by.ai].flatMap(who=>['cycle-jab-1','gone-dose'].map(jab_id=>change('occurrences','synthetic-plan:2030-03-15','kept',{...who,after_json:json({scheduled_at:'2030-03-15T16:00:00.000Z',jab_id})}))),
    // A code the app has no label for is shown as it is stored.
    change('reminders','reminders','edited',facts({channel:'both'},{channel:'κανάλι'})),
    change('settings','settings','edited',facts({time_format:'24',theme:'system',weight_unit:'kg',height_cm:180,goal_weight_kg:80,weight_change_start:null},{theme:'dark',weight_change_start:'first_weigh_in'})),
    change('settings','settings','edited',facts({theme:'light',weight_change_start:'2030-01-01'},{})),
    change('phase-texts','semaglutide:Rising','edited',facts({phase:'Rising',now_text:'Α',watch_text:'Β',tip_text:'Γ'},{now_text:''})),
    change('metrics','metric-1','edited',{...by.key,...facts(sleep,{...sleep,value:8,source_id:'source-1'})}),
    change('metrics','metric-3','edited',{...by.key,...facts({metric:'hrv',value:50,unit:'ms',hrv_type:'RMSSD',original_value:50,original_unit:'ms',source_id:'gone-source'},{metric:'hrv',value:55})}),
    change('sites','site-3','edited',facts({name:'Σίγμα',position:2},{position:3})),
    // dose-enable-1 (P31 a): a combination supply's pens and strength per pen; its totals are not shown.
    change('supplies','synthetic-carton','created',facts(null,{type:'Pen',name:'Κουτί',brand_id:'glemway',pens:4,mg_per_pen:2.4,total_mg:9.6,total_ml:3})),
  ];
}
// A plan's schedule in each form: every rule, with and without its time and start date.
function planSchedules(data) {
  const rules=[{rule:'interval',interval_days:7},{rule:'interval',interval_days:1},{rule:'weekdays',weekdays:[1,4]},{rule:'weekdays',weekdays:[]},{rule:'single',dates:['2030-03-15']},
    {rule:'single',dates:['2030-03-15','2030-03-20']},{rule:'single',dates:['2030-03-15','2030-03-20','2030-03-25']},{rule:'single',dates:[]},{rule:'later-rule'}];
  const forms=[{},{local_time:'17:00'},{start_date:'2030-03-08'},{local_time:'17:00',start_date:'2030-03-08'}];
  return p(rules.flatMap(rule=>forms.map(form=>e(keepMg(historyIdentity({entity_kind:'plans',entity_id:'none',identity_json:json({medication_id:'ozempic',dose:.8,...rule,...form})},data))))));
}
// Rows with a change line: planned doses, own side effects, and (for the owner) Settings rows after their forms.
function attributionRows(data,now) {
  const planned=occurrences(data,now,now+40*86400000).filter(o=>o.status==='planned').slice(0,4),effect={id:'effect-own',name:'Ζήτα',active:1};
  const seen=data.view_context?SEEN:BY,line=(entity_kind,entity_id,by,action)=>({id:entity_kind+entity_id,occurred_at:HISTORY_AT,entity_kind,entity_id,action,...by});
  const shown={...data,change_attribution:[...planned.map((o,i)=>line('occurrence',o.id,[seen.coach,seen.unlabelled,seen.gone,seen.key][i],['moved','skipped','reset','note_added'][i])),
    line('effect','effect-own',seen.coach,'archived'),line('custom_medication','custom-x',seen.key,'edited'),line('site','site-1',data.view_context?seen.you:seen.coach,'added')]};
  return planned.map(o=>occurrenceRow(shown,o,now)).join('')+renderOwnEffectRow(effect,{data:shown})+renderOwnEffectRow({...effect,active:0},{data:shown,renaming:true})
    +(data.view_context?p([attribution(shown,'custom_medication','custom-x'),attribution(shown,'site','site-1')]):ownerAttribution('<form data-form="medication" data-id="custom-x"></form><form data-form="site" data-id="site-1"></form><form data-form="effect-type" data-id="effect-own"></form>',shown));
}
export function convertedPages4(i18n) {
  const language=data=>({...data,i18n,settings:{...data.settings,...(i18n?{locale:i18n.locale}:{})}});
  const now=FIXTURE_NOW,logs={...language(logsFixture()),metric_sources:[{id:'source-1',label:'Πηγή'}]},coach={id:'coach:x',role:'planning',shared_name:'Κάπα'};
  const history=(events,extra={})=>({...logs,change_history:{events,next_cursor:null,...extra}}),events=historyEvents(),seen=historyEvents(SEEN);
  return {
    'Change history':historyPanel(history(events)),
    'Change history, coach':historyPanel({...history(seen),view_context:coach}),
    // Loading, failed, nothing yet (a coach sees the panel), and the list control counted, open and not yet counted.
    'Change history, states':historyPanel({...logs,change_history:{loading:true}})+historyPanel(history([],{error:true}))+historyPanel({...history([]),view_context:coach})
      +historyPanel(history(events.slice(0,5),{first_page:2}))+historyPanel(history(events.slice(0,5),{first_page:2,expanded:true}))+historyPanel(history(events.slice(0,2),{next_cursor:'1:x',first_page:2})),
    'Change history, plan schedules':planSchedules(logs),
    'Rows with change lines':attributionRows(logs,now)+attributionRows({...logs,view_context:coach},now),
  };
}
// The panel's words at run time: Show fewer and Show all N as it folds in place, and the refusal of a page
// that is not older than the one before.
export async function runtimeTexts4(i18n) {
  const said=[],data={...logsFixture(),i18n,change_history:{events:historyEvents().slice(0,3),next_cursor:null,first_page:1}};
  let expanded='false';
  const button={getAttribute:name=>name==='aria-expanded'?expanded:'change-history',setAttribute(name,value){if(name==='aria-expanded')expanded=value;},dataset:{historyMore:'3'},textContent:'',disabled:false,focus(){},scrollIntoView(){}};
  const root={querySelector:()=>({querySelectorAll:()=>[]})},options={data,api:async()=>({events:[],next_cursor:'9:z'}),current:()=>true,accept:()=>true,draw(){}};
  await toggleHistory(root,button,options);said.push(button.textContent);
  await toggleHistory(root,button,options);said.push(button.textContent);
  data.change_history={events:[],next_cursor:'5:b',first_page:0};expanded='false';
  try{await toggleHistory(root,button,options);}catch(error){said.push(error.message);}
  return said.map(text=>`<p>${e(text)}</p>`).join('');
}

// i18n-3-5: Recap, the coach view and the planner dialogs.
import { renderRecapPicker, signalGridView } from '../public/lib/recap-ui.js';
import { banner, coverDialog, coverView, detail, medicationDialog, moveDialog, neutral, planDialog, planningDialog, readOnlyMarkup, switchConfirmation, taxonomyDialog, viewedRole } from '../public/lib/coach-view.js';
import { noteDialog } from '../public/lib/coach-notes.js';
import { dateRow, draftPlot, draftPlotMarkup, renderDraftCurve, renderMoveForm, renderNextDoses, renderPlanEditor, renderSaveNotice, stepRow, syncDoseRows, withSaveNotice } from '../public/lib/planner-ui.js';
// Recap and the coach's entry details show a zone by its tz database name (Europe/Copenhagen), as stored.
export const zoneNames=()=>[...new Set([logsFixture(),appetiteFixture(),signalsFixture('body')].map(data=>data.settings.timezone))];
const COACHED={id:'coach:x',role:'planning',shared_name:'Κάπα',coach_rename:'Λάμδα',picker_code:'K4P8',link_version:1,subject_revision:1};
// A plan with a skipped dose, a dose moved to the next day and one moved within its day.
function movesFixture() {
  const data=logsFixture(),plan=data.plans[0];
  data.occurrence_overrides=[{plan_id:plan.id,original_date:'2030-03-22',status:'skipped',scheduled_at:null},{plan_id:plan.id,original_date:'2030-03-29',status:'planned',scheduled_at:'2030-03-30T16:00:00.000Z',moved:1},{plan_id:plan.id,original_date:'2030-04-05',status:'planned',scheduled_at:'2030-04-05T08:00:00.000Z',moved:1}];
  return data;
}
// plan-edit-zone-1: the plan editor names the zone of a plan that isn't the account's: its place name and, by its time, its short name.
const EDITOR_ZONES=['America/New_York','Europe/Oslo'];
export const editorZoneNames=()=>[...EDITOR_ZONES.map(readableZone),'EST'];
export function convertedPages5(i18n) {
  const language=data=>({...data,i18n,settings:{...data.settings,...(i18n?{locale:i18n.locale}:{})}});
  const now=FIXTURE_NOW,DAY=86400000,rated=language(appetiteFixture()),empty={...rated,jabs:[],plans:[],weights:[],side_effects:[],check_ins:[],feelings:[],daily_appetite:[]};
  const effects={...rated,effect_types:[...rated.effect_types,{id:'effect-own',name:'Ζήτα',active:1,builtin:0}],
    side_effects:[...rated.side_effects,{id:'own-1',occurred_at:'2030-03-12T10:00:00.000Z',effect_id:'effect-own',type:'Ζήτα',severity:null},{id:'old-1',occurred_at:'2030-03-11T10:00:00.000Z',effect_id:null,type:'Ήτα',severity:2}]};
  const weight=rated.weights.at(-1),weights=[[weight],[{...weight,id:'a',occurred_at:'2030-03-14T07:00:00.000Z',date_only:0},{...weight,id:'b',occurred_at:'2030-03-14T10:50:00.000Z',date_only:0}],
    [{...weight,id:'c',date_only:1,entry_date:'2030-03-13',occurred_at:'2030-03-12T23:00:00.000Z'},{...weight,id:'d',date_only:1,entry_date:'2030-03-13',occurred_at:'2030-03-12T23:00:00.000Z'}]];
  const periods=[['week',''],['month',''],['week','2030-03-11'],['week','2030-03-04'],['week','2030-02-18'],['month','2030-03-01'],['month','2030-02-01'],['month','2029-12-01']];
  const coached=language({...appetiteFixture(),view_context:COACHED,coach_notes:[{plan_id:'synthetic-plan',original_date:null,text:'Σημείωση',attribution:'Κάπα',occurred_at:now}]});
  const custom={...coached,substances:[...coached.substances,{id:'custom-x',name:'Ξι',custom:true,route:'Injection',halfLife:30,tmax:3,F:.7,source:'Πηγή'}]};
  const moves=language(movesFixture()),plan=moves.plans[0],changed={...plan,interval_days:10},asCoach={...moves,view_context:COACHED};
  const gap={...moves,occurrence_overrides:[],plans:[{...plan,start_date:'2030-03-31',local_time:'02:30'}]},oral=language(oralFixture());
  const notice=removed=>renderSaveNotice(moves,removed,now),overrides=moves.occurrence_overrides,plot=draftPlot(moves,changed,{now,chartWidth:500,oldId:plan.id});
  return withoutPartnerLines({
    'Recap':periods.map(([period,anchor])=>renderRecap(rated,{period,anchor,now})).join('')+renderRecap({...rated,view_context:COACHED},{now})+renderRecap(empty,{now})
      +['week','month'].map(period=>renderRecap(effects,{period,now})).join('')+weights.map(rows=>renderRecap({...rated,weights:rows},{now})).join('')
      +['week','month'].map(period=>renderRecap(language(signalsFixture('recap-week')),{period,now:SIGNALS_NOW})).join(''),
    'Recap picker':[['week','calendar'],['week','months'],['week','years'],['month','months'],['month','years']].map(([period,view])=>renderRecapPicker(rated,{period,now,view})).join('')+renderRecapPicker(empty,{now}),
    'Recap grid on Wellness':['body','recap-week'].flatMap(kind=>['week','month'].map(period=>signalGridView(language(signalsFixture(kind)),{period,now:SIGNALS_NOW}).html)).join(''),
    'Coach view':[COACHED,{...COACHED,role:'watch',coach_rename:null}].map(context=>banner(context,i18n)+p([e(viewedRole(context,i18n))])).join('')
      +['loading','unavailable','unknown','connect'].map(state=>neutral(state,i18n)).join('')+coverView(true,i18n)+coverDialog(true,false,i18n)
      +switchConfirmation('Μ','Ν',i18n)+readOnlyMarkup('<button type="button" data-quick-weight="true">Μ</button>',false,i18n),
    'Coach dialogs':planningDialog(coached,noteDialog(coached,'plan','synthetic-plan'))+planningDialog(coached,noteDialog(coached,'occurrence','synthetic-plan:2030-03-15',{action:'skip'}))+noteDialog(coached,'occurrence','synthetic-plan:2030-03-15')
      +[{},{id:'synthetic-plan'},{id:'synthetic-plan',replace:true}].map(editor=>planDialog(coached,editor,{now})).join('')+moveDialog(coached,occurrences(coached,now,now+20*DAY)[0])
      +medicationDialog(coached,'')+medicationDialog(custom,'custom-x')+taxonomyDialog(coached,'sites')+taxonomyDialog(coached,'effects'),
    // A dose with other supplies used (otherSuppliesFixture), then each kind of entry.
    'Coach details':detail(language({...otherSuppliesFixture(),view_context:COACHED}),'jab',otherSuppliesFixture().jabs[0].id)+[['jab',coached.jabs[0].id],['weight',coached.weights[0].id],['weight','round4-date-only'],['effect',coached.side_effects[0].id],['vial','synthetic-pen'],['vial','synthetic-empty'],['checkin','current'],['checkin','legacy:2030-03-14'],['day','2030-03-14'],['other','x']].map(([kind,id])=>detail(coached,kind,id)).join('')
      // coach-link-1: a dose that counts as a planned dose, with the planned medicine and with another one.
      // link-details-1: and one logged in another time zone than the plan's.
      +[[plan.medication_id],['mounjaro'],['mounjaro','UTC']].map(([brand_id,timezone=coached.jabs[0].timezone])=>detail({...coached,jabs:[{...coached.jabs[0],brand_id,timezone}],occurrence_overrides:[{plan_id:plan.id,original_date:'2030-03-15',scheduled_at:null,status:'done',logged_jab_id:coached.jabs[0].id}]},'jab',coached.jabs[0].id,{now})).join(''),
    'Plan editor':[{},{rule:'weekdays'},{rule:'single',date:'2030-03-20'},{plan},{plan,replace:true},{plan:{...plan,rule:'weekdays',weekdays:[1,4],end_date:'2030-06-01',max_count:12,steps:[{from_date:'2030-04-01',dose:1}]},draft:true}].map(options=>renderPlanEditor(moves,{now,...options})).join('')
      +renderPlanEditor(asCoach,{plan,now})
      // plan-edit-zone-1: a plan in another zone than the account's, with and without a clock that ever differs.
      +EDITOR_ZONES.flatMap(timezone=>[moves,asCoach].map(viewed=>renderPlanEditor(viewed,{plan:{...plan,timezone},now}))).join('')+dateRow('',i18n)+stepRow('2030-04-01','1','IU',{settings:moves.settings,now,i18n})+stepRow('','','mg',{i18n})
      // dose-entry-1: a combination product's later doses, dated and new.
      +stepRow('2030-04-01','1,7','mg',{settings:moves.settings,now,i18n,components:COMBINATION})+stepRow('','','mg',{i18n,components:COMBINATION}),
    'Next doses':[[plan,{}],[changed,{}],[plan,{replace:true}],[plan,{replace:true,fromDate:'2030-03-25'}],[{...plan,end_date:'2030-03-10'},{}],[{...plan,medication_id:'gone'},{}]].map(([p,options])=>renderNextDoses(moves,p,{now,oldId:plan.id,...options})).join('')
      +renderNextDoses(gap,gap.plans[0],{now,oldId:plan.id})+renderNextDoses({...moves,occurrence_overrides:[]},{...plan,end_date:'2030-03-10'},{now,oldId:plan.id}),
    'Plan save notice':[[overrides[0]],[overrides[1]],overrides.slice(0,2),overrides.slice(1),overrides].map(notice).join('')+withSaveNotice(renderPlanEditor(moves,{plan,now}),notice(overrides.slice(0,1))),
    'Comparison chart':draftPlotMarkup(plot,now+3*DAY,i18n)+draftPlotMarkup(plot,now+20*DAY,i18n)+renderDraftCurve(moves,changed,{now,oldId:plan.id,chartWidth:500})
      +renderDraftCurve(moves,plan,{now,oldId:plan.id,replace:true})+renderDraftCurve(oral,oral.plans.find(p=>p.id==='usage-plan'),{now}),
    'Move dialog':occurrences(moves,now,now+30*DAY).slice(0,2).map(o=>renderMoveForm(moves,o)+renderMoveForm(asCoach,o)).join(''),
  });
}
// The plan form's words at run time: its refusals and the dose rows' names as the dates change.
export async function runtimeTexts5(i18n) {
  const said=[],data={...logsFixture(),i18n,settings:{...logsFixture().settings,timezone:'Europe/Copenhagen',...(i18n?{locale:i18n.locale}:{})}},refused=run=>{try{run();}catch(error){said.push(error.message);}};
  const PLAN={medication_id:'ozempic',rule:'interval',interval_days:'7',start_date:'2030-03-14',local_time:'17:00',dose:'1',fold:''};
  // An amount whose two readings were not answered yet (decimal.js openAmount), then a time the clocks skip and one they repeat.
  for(const fields of [{...PLAN,dose:'1,000 ?'},{...PLAN,start_date:'2030-03-31',local_time:'02:30'},{...PLAN,start_date:'2030-10-27',local_time:'02:30'}])refused(()=>readPlanFields(formData(fields),data.settings,data));
  // dose-entry-1: each also as a combination product's rows, whose labels say "each ingredient" (data-dose-each).
  const field=value=>({value}),row=(start,date,each)=>({dataset:{doseRow:start?'start':''},querySelector:selector=>selector==='[name="step_date"]'?field(date):selector==='[data-dose-start]'?{set textContent(text){said.push(text);}}:{setAttribute:(name,text)=>said.push(text),closest:()=>({dataset:each?{doseEach:COMBINATION.join(' ')}:{}})}});
  for(const each of [false,true])for(const start of ['2030-03-08',''])syncDoseRows({querySelectorAll:selector=>selector==='[data-dose-row]'?[row(true,'',each),row(false,'2030-04-01',each),row(false,'',each)]:[],querySelector:()=>field(start)},{settings:data.settings,now:FIXTURE_NOW,unit:'IU',i18n});
  return said.map(text=>`<p>${e(text)}</p>`).join('');
}

// i18n-3-6: the report (report-ui.js, and the words report.js produces). Its page is one markup that CSS shows in
// part: the options, and the sheet with its timeline drawn for a wide screen, for print (A4 and US Letter, or one
// graph per row group) and for a phone. Each state below is made-up data for some branch of its words.
import { bindReport, renderReportSheet, reportSettings, reportTitle } from '../public/lib/report-ui.js';
import { at as reportAt, reportDose, REPORT_ZONE } from '../scripts/report-fixtures.mjs';
const REPORT_AWAY='America/New_York';
function reportStates() {
  const full=()=>reportFixture('full'),extra=(day,time,values)=>reportDose(day,time,1,null,{id:`extra-${day}-${time}`,...values});
  // Entries without their names: a dose of a brand no longer listed (with a note), a dose of an own medicine that
  // is gone, and a side effect saved without a name (with a note). Also weigh-ins only from 20 Sep (the first
  // amount has none), a chosen start, a dose without a site, and plans with their own zone, weekdays, an end, a
  // number of doses and a later revision.
  const odd=full();
  odd.jabs=[...odd.jabs.map(j=>j.id==='dose-2026-11-28'?{...j,site_id:null}:j),extra('2026-11-25','09:00',{brand_id:'gone-brand',notes:'Σημείωση'}),extra('2026-11-26','09:00',{substance_id:null,brand_id:null,custom_id:'gone-medicine'})];
  // Vomiting on 13 days in a row after the dose of 7 Nov (the next one was skipped): more than 8 days after a dose.
  const vomiting=Array.from({length:13},(_,i)=>({id:`vomiting-${i}`,occurred_at:reportAt(`2026-11-${String(8+i).padStart(2,'0')}`,'15:00'),timezone:REPORT_ZONE,effect_id:'effect-2',type:'Vomiting',severity:2,notes:''}));
  odd.side_effects=[...odd.side_effects,...vomiting,{id:'unnamed',occurred_at:reportAt('2026-11-26','12:00'),timezone:REPORT_ZONE,effect_id:null,type:null,severity:1,notes:'Χωρίς όνομα'}];
  // The report reads weights again from raw_weights, so a changed list drops them.
  odd.weights=odd.weights.filter(w=>w.occurred_at>='2026-09-20');odd.raw_weights=undefined;odd.settings={...odd.settings,weight_change_start:'2026-09-01'};
  const plan={...odd.plans[0],id:'plan-away',medication_id:'mounjaro',substance_id:'tirzepatide',rule:'weekdays',interval_days:null,weekdays:[1,4],local_time:'08:00',timezone:REPORT_AWAY,start_date:'2026-11-02',end_date:'2027-03-01',max_count:30,dose:2.5,steps:[],valid_until_at:'2027-06-01T12:00:00.000Z'};
  odd.plans=[...odd.plans,plan,{...plan,id:'plan-later',rule:'interval',interval_days:14,weekdays:[],timezone:REPORT_ZONE,start_date:'2026-12-14',end_date:null,max_count:null,valid_from_at:'2026-12-14T07:00:00.000Z',valid_until_at:null}];
  // A dose moved ahead (planned for 28 Nov, now on 1 Dec), as report.test.mjs draws it.
  const ahead=full();ahead.jabs=ahead.jabs.filter(j=>j.id!=='dose-2026-11-28');ahead.occurrence_overrides=[...ahead.occurrence_overrides.filter(o=>o.original_date!=='2026-11-28'),{plan_id:'plan-ozempic',original_date:'2026-11-28',scheduled_at:reportAt('2026-12-01','09:10'),status:'planned',logged_jab_id:null}];
  // Two tablets a day, every day or every other day.
  const twice=every=>{const d=reportFixture('two');d.jabs=[...d.jabs,...d.jabs.filter(j=>j.id.startsWith('tablet-')&&Number(j.id.slice(-2))%every===0).map(j=>({...j,id:j.id+'-pm',occurred_at:reportAt(j.id.slice(7),'19:30')}))];return d;};
  // Body values on two days only (no 7-day normal), HRV as SDNN on even days (two HRV lanes), and one weigh-in.
  const short={...full(),wellness_values:full().wellness_values.filter(row=>row.local_date>='2026-11-29')};
  const sdnn={...full(),wellness_values:full().wellness_values.map(row=>row.metric==='hrv'&&Number(row.local_date.slice(-2))%2===0?{...row,hrv_type:'SDNN'}:row)};
  const single={...full(),weights:full().weights.slice(0,1),raw_weights:undefined},fromWeighIn=full();fromWeighIn.settings={...fromWeighIn.settings,weight_change_start:'first_weigh_in'};
  return {odd,ahead,daily:twice(1),alternate:twice(2),short,sdnn,single,fromWeighIn};
}
// The report's refusals: a period it does not know, custom dates missing, reversed, in the future or too far apart.
const REFUSALS=[{period:'year'},{period:'custom',from:'',to:''},{period:'custom',from:'2026-11-30',to:'2026-11-29'},{period:'custom',from:'2026-12-01',to:'2026-12-02'},{period:'custom',from:'2010-01-01',to:'2026-11-30'}];
// What the report pages show as typed or stored: the fixtures' names, notes, sources and zones (typedTexts), and the
// place name of a plan's own zone. Data, as on the other converted pages. The timeline wraps a long medicine or side
// effect name over two lines at a space and cuts a line to fit ("Testosterone ena…"), so those lines are data too.
const cutForms=text=>[...text].slice(1,-1).map((_,i)=>[...text].slice(0,i+2).join('').trimEnd()+'…');
const lineForms=name=>{const words=name.split(' ');return [name,...words.slice(1).flatMap((_,i)=>[words.slice(0,i+1).join(' '),words.slice(i+1).join(' ')])].flatMap(line=>[line,...cutForms(line)]);};
export const reportTexts=()=>{
  const states=[...['full','two','sparse','year','empty'].map(kind=>reportFixture(kind)),stressFixture(),...Object.values(reportStates())];
  const names=states.flatMap(data=>[...(data.choices??[]).map(m=>m.name),...(data.substances??[]).map(s=>s.name),...(data.effect_types??[]).filter(type=>!type.builtin).map(type=>type.name)]);
  return [...new Set([...states.flatMap(typedTexts),...names.flatMap(name=>[name,keepMg(name)]).flatMap(lineForms),readableZone(REPORT_AWAY)])];
};
export function convertedPages6(i18n) {
  const language=data=>({...data,i18n,settings:{...data.settings,...(i18n?{locale:i18n.locale}:{})}});
  // The page, and its title as the app sets it.
  const shown=(data,values={},now=REPORT_NOW)=>{const state={...newReportState(),...values},d=language(data),model=reportModel(d,state,now);return renderReport(d,state,{now,model})+p([e(reportTitle(model,d.settings.locale))]);};
  const s=reportStates(),full=reportFixture('full'),settings=language(full).settings,plan=full.plans[0];
  // A level without its share of the latest peak: the sheet's own branch for it, which no logged dose reaches
  // (a peak of 0 needs doses of 0, which the level engine refuses).
  const noPeak=(()=>{const state=newReportState(),d=language(full),model=reportModel(d,state,REPORT_NOW);return renderReportSheet(d,{...model,levels:model.levels.map(level=>({...level,percent:null}))},state,{now:REPORT_NOW});})();
  const schedules=[{interval_days:1},{interval_days:10},{rule:'single',dates:['2026-12-01']},{rule:'single',dates:['2026-12-01','2026-12-02']},{rule:'weekdays',weekdays:[0,4,1]},{timezone:REPORT_AWAY}].map(values=>e(scheduleText({...plan,...values},settings,i18n)));
  return withoutPartnerLines({
    'Report':shown(full)+shown(full,{period:'12w',notes:true,name:'Άννα',note:'Πρώτη γραμμή\nΔεύτερη γραμμή',origin:'recap'})+shown(full,{period:'first',origin:'plan'})+shown(reportFixture('two')),
    'Report, heavy data':shown(stressFixture(),{period:'first',notes:true})+shown(reportFixture('year'),{period:'first',notes:true}),
    'Report, little data and refusals':shown(reportFixture('sparse'))+shown(reportFixture('empty'))+shown(reportFixture('empty'),{period:'first'})+REFUSALS.map(values=>shown(full,values)).join(''),
    'Report, states':shown(s.odd,{period:'first',notes:true})+shown(s.ahead)+shown(s.daily)+shown(s.alternate)+shown(s.short)+shown(s.sdnn,{period:'12w'})+shown(s.single)
      +shown(full,{period:'custom',from:'2026-10-26',to:'2026-11-10'})+shown(s.fromWeighIn,{period:'custom',from:'2026-09-01',to:'2026-10-30'})+shown(full,{period:'custom',from:'2026-11-15',to:'2026-11-22'})+noPeak+p(schedules),
    'Report settings':reportSettings(i18n),
  });
}
// The report's words at run time: the page title and the refusal as the options change (bindReport).
export async function runtimeTexts6(i18n) {
  const said=[],full=reportFixture('full'),data={...full,i18n,settings:{...full.settings,...(i18n?{locale:i18n.locale}:{})}},listeners={},nodes=new Map();
  const node=selector=>{if(!nodes.has(selector))nodes.set(selector,{outerHTML:'',innerHTML:'',textContent:'',value:'',hidden:false,disabled:false,querySelector:()=>({textContent:''})});return nodes.get(selector);};
  const page={querySelector:node,addEventListener:(type,run)=>{listeners[type]=run;}};
  bindReport({querySelector:selector=>selector==='.report-page'?page:null},{data,state:newReportState(),now:()=>REPORT_NOW,print(){},retitle:text=>said.push(e(text))});
  const change=(field,value)=>{listeners.change({target:{dataset:{reportField:field},value,checked:true}});said.push(e(node('[data-report-error]').textContent),node('[data-report-medicines]').innerHTML);};
  for(const [field,value] of [['period','12w'],['period','custom'],['from',''],['from','2026-12-01'],['period','year']])change(field,value);
  return said.map(text=>`<p>${text}</p>`).join('');
}

// i18n-3-7: the Plan tab page (its plan rows, the calendar's note, the month's entries, Upcoming and the plan
// details with the saved notes of planned doses), the phase texts on Settings > Medicines, the "Add your own
// medication" dialog of the medicine select, and the amount question with the amount fields' messages. Plan
// notes, saved texts and the picked reference are Greek, so they are data; the default Watch and Tip texts are
// phases.js's medical texts (dataTexts).
import { renderTextSettings } from '../public/lib/planner-ui.js';
import { openMedicationDialog, renderMedicationDialog } from '../public/lib/medication-ui.js';
import { amountMessage, bindAmounts, renderAmountQuestion } from '../public/lib/amount-field.js';
import { renderSiteGuideDialog } from '../public/lib/site-guide.js';
import { MiniDocument, MiniEvent, MiniFormData, paste } from './mini-dom.mjs';
const PICKED={id:'x',builtIn:false,name:'Ψι',route:'Injection',halfLife:5,tmax:1,F:.5,status:'Ωμ',checked:'2026-11-25',sourceText:'Πηγή.',warning:'Προσοχή.',sources:[{name:'Φι',url:'https://example.test/'}]};
// The plan forms the page names: fixed weekdays with an end date, a number of doses, a later dose, a site, a note
// and the later clock hour; chosen dates; an ended daily plan of one dose with a fold the app has no word for; an
// earlier revision; and a daily plan, whose doses fill Upcoming past its first five.
function planStates(data) {
  const base=data.plans[0];
  return [...data.plans,
    {...base,id:'plan-weekdays',rule:'weekdays',interval_days:null,weekdays:[1,4],end_date:'2030-06-01',max_count:12,steps:[{from_date:'2030-04-01',dose:1}],jab_site_id:'site-1',jab_notes:'Σημείωση',fold:'later'},
    {...base,id:'plan-dates',rule:'single',interval_days:null,dates:['2030-03-20','2030-03-25']},
    {...base,id:'plan-ended',active:0,interval_days:1,max_count:1,fold:'κάτι'},
    {...base,id:'plan-earlier',valid_from_at:'2030-03-01T08:00:00.000Z',valid_until_at:'2030-03-20T08:00:00.000Z'},
    {...base,id:'plan-daily',interval_days:1,start_date:'2030-03-14',local_time:'08:00'}];
}
// An amount field as amountMessage reads it: its name, and the unit its label shows.
const amountInput=(name,unit='')=>({name,getAttribute:()=>'decimal',closest:selector=>selector==='label'?{textContent:unit?`Χ (${unit})`:'Χ',dataset:{}}:null});
export function convertedPages7(i18n) {
  const language=data=>({...data,i18n,settings:{...data.settings,...(i18n?{locale:i18n.locale}:{})}});
  const now=FIXTURE_NOW,logs=language(logsFixture()),oral=language(oralFixture()),watch={id:'coach:x',role:'watch',shared_name:'Κάπα'};
  const many={...logs,plans:planStates(logs)},empty={...logs,jabs:[],plans:[],weights:[],side_effects:[],check_ins:[],vials:[]};
  const noted={...logs,view_context:COACHED,coach_notes:[{plan_id:'synthetic-plan',original_date:null,text:'Σημείωση',attribution:'Κάπα',occurred_at:now},{plan_id:'synthetic-plan',original_date:'2030-03-15',text:'Άλλη σημείωση',attribution:'Κάπα',occurred_at:now}]};
  const page=(data,options={})=>renderPlan(data,{now,...options});
  const own=[{substance_key:'semaglutide',phase:'Rising',now_text:'Σ',watch_text:'Τ',tip_text:'Υ'},{substance_key:'tirzepatide',phase:'Peak',now_text:'',watch_text:'Φ',tip_text:''}];
  const question=(id,unit,options,mark)=>renderAmountQuestion(id,{unit,options},mark,i18n),message=(name,reading,unit)=>e(amountMessage(amountInput(name,unit),reading,'.',i18n));
  return withoutPartnerLines({
    'Plan page':page(logs,{month:'2030-03',selectedDay:'2030-03-14'})+page(oral)+page(many)+page({...many,plans:planStates(logs).slice(0,3)},{month:'2030-04'}),
    'Plan page, coach and empty':page({...logs,view_context:watch})+page(noted)+page(empty)+page(empty,{month:'2030-05'}),
    'Phase texts':renderTextSettings(logs)+renderTextSettings({...logs,phase_text_overrides:own})+renderTextSettings({...logs,view_context:watch})+renderTextSettings({...logs,view_context:watch,phase_text_overrides:own}),
    'Add your own medication':[{staticOpen:true},{query:'zzzz'},{picked:PICKED},{picked:{...PICKED,builtIn:true}}].map(options=>renderMedicationDialog({...options,i18n})).join(''),
    // site-guide-1: the site guide with nothing chosen, a chosen default site, an arm site and a site the person added.
    'Site guide':[null,{id:'site-8',name:'Abdomen Mid Left'},{id:'site-9',name:'Arm Left'},{id:'own-1',name:'Ψ'}].map((site,i)=>renderSiteGuideDialog({site,staticOpen:true,i18n,id:'guide-'+i})).join(''),
    // Two readings, one of them marked "(decimal)", in both decimal marks; one reading; a field without a unit.
    'Amount question':question('a1','mg',[{value:5000,decimal:false},{value:5,decimal:true}],'.')+question('a2','IU',[{value:1234,decimal:false},{value:1.234,decimal:true}],',')
      +question('a3','hours',[{value:1.5,decimal:true}],'.')+question('a4','',[{value:1000,decimal:false}],'.'),
    // Each field's range message, a unit the field does not take, and a text that is no number, with and without an example.
    'Amount messages':p([...['weight','current_weight','goal_weight','tablets_per_pack','pieces','how_many','F','height_cm','height_inches'].map(name=>message(name,{kind:'range'})),
      message('value',{kind:'range'},'bpm'),message('value',{kind:'range'},'ms'),message('dose',{kind:'unit',unit:'mg'}),message('halfLife',{kind:'unit',unit:'hours'}),message('dose',{kind:'malformed'}),message('how_many',{kind:'malformed'})]),
  });
}
// The words of these areas at run time: the amount question as a person pastes, answers and leaves fields
// (bindAmounts, on the small DOM), and the medication dialog's button after a failed save and a saved one
// whose list could not be loaded (openMedicationDialog).
export async function runtimeTexts7(i18n) {
  const said=[],old={FormData:globalThis.FormData},settle=()=>new Promise(resolve=>setTimeout(resolve,0));
  const document=new MiniDocument(`<form>${doseLabel('mg',i18n)}<input name="dose" type="text" inputmode="decimal"></label><label>Χ (kg)<input name="weight" type="text" inputmode="decimal"></label><button type="submit">Χ</button></form>`);
  bindAmounts(document,{i18n:()=>i18n,setTimer:run=>{run();return 0;},clearTimer(){}});
  const dose=document.querySelector('[name="dose"]'),weight=document.querySelector('[name="weight"]'),record=()=>said.push(document.body.innerHTML);
  paste(dose,'5,000');record();
  document.querySelector('[data-amount-choice="1"]').dispatchEvent(new MiniEvent('click',{bubbles:true}));record();
  paste(weight,'1.000');record();
  paste(dose,'5 kg');record();
  paste(dose,'1.2.3');dose.dispatchEvent(new MiniEvent('focusout',{bubbles:true}));record();
  try {
    globalThis.FormData=MiniFormData;
    const page=new MiniDocument('<select name="medication_id"></select><div id="dialogs"></div>');
    let calls=0;
    const api=async(path,method)=>{calls++;if(calls===1)throw new Error('Ψ');if(method==='POST')return {id:'new-medicine'};throw new Error('Ω');};
    openMedicationDialog({data:{...logsFixture(),i18n},select:page.querySelector('select'),dialogRoot:page.querySelector('#dialogs'),api});
    const form=page.querySelector('#medication-dialog form');
    for(let attempt=0;attempt<2;attempt++){form.dispatchEvent(new MiniEvent('submit',{bubbles:true,cancelable:true}));await settle();said.push(e(form.querySelector('[role="alert"]').textContent),e(form.querySelector('[type="submit"]').textContent));}
  } finally {Object.assign(globalThis,old);}
  return said.map(text=>`<p>${text}</p>`).join('');
}

// i18n-3-8: Settings > Reminders, Connections (Garmin and Intervals.icu with their dialogs, Measurements and
// sources, Keys and AI connections, Coaching and incoming invitations), the demo account's Connections note, the
// Account tab's Support panel, and the coach mode bar with its role line and data selector. People's names,
// emails, labels and the server's messages are Greek, so they are data. What stays English is cut out by its exact
// markup (settingsLater): the push and email texts of the reminder preview (round 4 part 3, push and email) and the
// label the Coaching code finds its confirmation by (round 4 part 2). i18n-3-9: What leaves Peakfade's texts are the
// catalog's now (shared with the AI connection approval page), so they are no longer cut out. i18n-4-1: nor are the
// connect consents and the Garmin sharing consent in Keys and AI connections (79a), which are the catalog's now.
import { bindReminders, enableDevicePush, pushAvailability, readPushDevice } from '../public/lib/reminders-ui.js';
import { REMINDER_DEFAULTS } from '../public/lib/reminders.js';
import { bindGarmin, callbackMessage as garminCallback, garminKeyControl } from '../public/lib/garmin-ui.js';
import { bindIntervals, callbackMessage as intervalsCallback } from '../public/lib/intervals-ui.js';
import { renderMetricSettings } from '../public/lib/metric-ui.js';
import { renderKeySettings } from '../public/lib/api-keys-ui.js';
import { coachController, newCoachState, renderCoachSettings, renderIncoming, renderInvitations } from '../public/lib/coach-ui.js';
import { modeBar, roleLine, selector } from '../public/lib/view-mode.js';
import { followedShell } from '../public/lib/coach-view.js';
import { settingsView } from '../public/lib/render.js';
import { zoneOptionLabel } from '../public/lib/entry-time.js';
const DAY8=86400000,AWAY='America/New_York',HOME='Europe/Copenhagen',MCP='https://api.peakfade.com/mcp';
// Data on these pages: the partner's name, the MCP address, the tz database's place names of a zone and a zone
// choice, the server's action codes of key events (round 4) and DELETE, the word a person types to confirm. The
// quotation marks around Intervals.icu's note are written as entities, which are markup, not words.
// i18n-4-2: a key event's action is the catalog's (settings.keys.event.*); one the app has no word for stays as stored.
export const settingsTexts=()=>['Intervals.icu',MCP,readableZone(AWAY),zoneOptionLabel(HOME,FIXTURE_NOW),'permissions changed','DELETE','&ldquo;','&rdquo;'];
// The parts that stay English, by their exact markup. i18n-4-2: the Coaching confirmation's label is the catalog's now.
export const settingsLater=html=>html.replace(/<div class="lock-note">[\s\S]*?<\/div><\/div>/g,'').replace(/<div class="mail-note">[\s\S]*?<\/div>/g,'');
const settings8=i18n=>({timezone:HOME,time_format:'24',weight_unit:'kg',...(i18n?{locale:i18n.locale}:{})});
// Push devices as the server lists them: one without a date, and a family the app has no word for.
const PUSH_DEVICES=[{id:'d1',kind:'apple',created_at:Date.parse('2029-11-03T09:00:00Z')},{id:'d2',kind:'microsoft',created_at:'2030-02-20T08:15:00.000Z'},{id:'d3',kind:'mozilla'},{id:'d4',kind:'κάτι',created_at:Date.parse('2030-03-10T12:00:00Z')},{id:'d5',kind:'google',created_at:Date.parse('2030-01-12T18:30:00Z')}];
export function reminderData(i18n,{prefs={},device={state:'off'},vapid=true,devices=[],capped=false,plans,reminders={}}={}) {
  const data=oralFixture(),shown=plans??data.plans;
  return {...data,i18n,settings:{...data.settings,...(i18n?{locale:i18n.locale}:{})},plans:shown,reminder_device:device,
    reminders:{preferences:{...REMINDER_DEFAULTS,...prefs},plans:shown.map(plan=>({plan_id:plan.id,enabled:1})),devices:devices.map(d=>d.id),device_list:devices,email_capped:capped,...(vapid?{vapid_public_key:'κλειδί'}:{}),...reminders}};
}
function reminderPages(i18n) {
  const page=options=>renderReminders(reminderData(i18n,options),{now:FIXTURE_NOW}),on={enabled:1,channel:'push'},both={enabled:1,channel:'both'};
  const plan=oralFixture().plans[0];
  return [
    page(),page({prefs:{...on,lead_minutes:15,again:1,coach_changes:1,supply_low:1,full_details:1},device:{state:'on',id:'d5'},devices:[PUSH_DEVICES[4],...PUSH_DEVICES.slice(0,4)]}),
    page({prefs:{...both,lead_minutes:60},device:{state:'on',id:'d5'},devices:[PUSH_DEVICES[4]]}),page({prefs:{enabled:1,channel:'email',lead_minutes:60},capped:true}),page({prefs:both,capped:true}),
    page({prefs:both,vapid:false}),page({prefs:on,vapid:false}),
    ...[{devices:[PUSH_DEVICES[0],PUSH_DEVICES[4]]},{prefs:both},{prefs:on}].map(options=>page({prefs:on,...options,device:{state:'denied'}})),
    page({prefs:on,device:{state:'unavailable',reason:'home-screen'}}),
    ...[{devices:[PUSH_DEVICES[0]]},{prefs:both},{prefs:on}].map(options=>page({prefs:on,...options,device:{state:'unavailable',reason:'browser'}})),
    ...[{devices:PUSH_DEVICES.slice(0,2)},{prefs:both},{prefs:on}].map(options=>page({prefs:on,...options})),
    page({prefs:both,plans:[]}),page({prefs:on,plans:[{...plan,timezone:AWAY}]}),
    page({reminders:{loading:true}}),page({reminders:{error:'Σφάλμα'}}),
  ].join('');
}
const garminData=(i18n,garmin,extra={})=>({garmin_enabled:true,settings:settings8(i18n),garmin,i18n,...extra});
const GARMIN_ACTIVE={state:'active',connected_at:FIXTURE_NOW-10*DAY8,last_received_at:FIXTURE_NOW-2*DAY8,last_received:['weight','hrv','sleep_hours','resting_hr'],days:5,weights:1,cycles:2,cycle_days:9,shared_with:1,grants:2,cycle:'on',cycle_received_at:FIXTURE_NOW-3600000,version:1};
function garminPages(i18n) {
  const page=(garmin,ui={})=>renderGarminSettings(garminData(i18n,garmin),{now:FIXTURE_NOW,ui}),counts={days:3,weights:2,cycles:1,cycle_days:4};
  return [
    page({state:'none'}),page({state:'none'},{connectError:'Σφάλμα',consent:true,error:'Σφάλμα'}),page({state:'none'},{mode:'connecting'}),page({state:'disconnected',...counts},{mode:'connecting'}),
    page({state:'disconnected',disconnected_at:FIXTURE_NOW-DAY8,...counts},{notice:'Ειδοποίηση'}),page({state:'disconnected',disconnected_at:null,...counts}),
    page({state:'needs_reconnect',connected_at:FIXTURE_NOW-9*DAY8,last_received_at:FIXTURE_NOW-3600000,last_received:['hrv'],...counts}),page({state:'needs_reconnect',connected_at:FIXTURE_NOW-9*DAY8,last_received_at:null,...counts}),
    page({state:'checking',connected_at:FIXTURE_NOW-3600000,last_received_at:null,shared_with:0,grants:2,...counts}),page({state:'checking',connected_at:FIXTURE_NOW-3600000,last_received_at:null,shared_with:1,grants:2,...counts},{mode:'disconnect'}),
    page({state:'active',connected_at:FIXTURE_NOW-3600000,last_received_at:null,shared_with:0,grants:1,cycle:'off',...counts}),
    page(GARMIN_ACTIVE),page({...GARMIN_ACTIVE,cycle_received_at:FIXTURE_NOW-4*DAY8}),page({...GARMIN_ACTIVE,cycle_received_at:null}),page({...GARMIN_ACTIVE,state:'paused',cycle:'paused'}),page(GARMIN_ACTIVE,{mode:'disconnect',error:'Σφάλμα'}),
    renderGarminDeleteDialog(GARMIN_ACTIVE,{i18n}),renderGarminDeleteDialog(GARMIN_ACTIVE,{staticOpen:true,connected:false,i18n}),
    ...[{can_read:0},{can_read:1,share_garmin:1,share_garmin_at:FIXTURE_NOW-DAY8},{can_read:1,share_garmin:0}].map(row=>garminKeyControl({id:'k',name:'Κλειδί',...row},settings8(i18n),{i18n})),
  ].join('');
}
const intervalsData=(i18n,intervals,extra={})=>({intervals_enabled:true,settings:settings8(i18n),intervals,i18n,intervals_note:'Σημείωση',...extra});
const INTERVALS_ACTIVE={state:'active',connected_at:FIXTURE_NOW-20*DAY8,last_sync_at:FIXTURE_NOW-3600000,last_day:'2030-03-13',last_received:['weight','hrv'],days:90,weights:12,version:1};
function intervalsPages(i18n) {
  const page=(intervals,ui={},extra)=>renderIntervalsSettings(intervalsData(i18n,intervals,extra),{now:FIXTURE_NOW,ui}),counts={days:2,weights:1};
  const gone={state:'disconnected',disconnected_at:FIXTURE_NOW-DAY8,disconnected_by:'delete_entries',...counts},again={state:'needs_reconnect',connected_at:FIXTURE_NOW-30*DAY8,last_sync_at:FIXTURE_NOW-2*DAY8,...counts};
  return [
    page({state:'none',coming_soon:true}),page({...gone,coming_soon:true},{notice:'Ειδοποίηση'}),page({state:'none',configured:false}),page({...gone,configured:false,disconnected_at:null,disconnected_by:null}),
    page({state:'none',...counts},{mode:'connecting'}),page({state:'none',...counts},{connectError:'Σφάλμα',error:'Σφάλμα'}),page({state:'none',...counts},{consent:true},{intervals_note:''}),
    page(gone,{notice:'Ειδοποίηση',connectError:'Σφάλμα'}),
    page(again),page({...again,reconnect_reason:'scope',last_sync_at:null}),page({...again,coming_soon:true}),page({...again,configured:false},{mode:'disconnect'}),
    page({state:'importing',connected_at:FIXTURE_NOW-3600000,import_from:'2029-12-15',...counts}),page({state:'importing',connected_at:FIXTURE_NOW-3*DAY8,...counts}),
    page({...INTERVALS_ACTIVE,import_floor:'2030-01-01'},{notice:'Ειδοποίηση'}),page({...INTERVALS_ACTIVE,last_day:null,last_sync_at:null},{mode:'disconnect',error:'Σφάλμα'}),
    renderIntervalsDeleteDialog(INTERVALS_ACTIVE,{i18n}),renderIntervalsDeleteDialog(INTERVALS_ACTIVE,{staticOpen:true,connected:false,i18n}),
  ].join('');
}
function measurementPages(i18n) {
  const rows=[{id:'m1',metric:'sleep_hours',value:7.5,unit:'hours',local_date:'2030-03-13',source_id:'garmin',source_label:'Garmin'},{id:'m2',metric:'hrv',value:48,unit:'ms',hrv_type:'RMSSD',local_date:'2030-03-12',source_id:'intervals',source_label:'Intervals.icu'},
    {id:'m3',metric:'resting_hr',value:58,unit:'bpm',local_date:'2030-03-11',source_id:'key:k1',source_label:'Κλειδί',source_kind:'api_key'}];
  const sources=[{id:'garmin',label:'Garmin',created_at:1},{id:'intervals',label:'Intervals.icu',created_at:2},{id:'key:k1',label:'Κλειδί',created_at:3}];
  const data={settings:settings8(i18n),i18n,api_enabled:true,garmin_enabled:true,intervals_enabled:true,intervals_note:'Σημείωση',metric_sources:sources,daily_metric_values:rows,weights:[]};
  return renderMetricSettings(data)+renderMetricSettings({...data,intervals_enabled:false,metric_sources:sources.slice(0,1),daily_metric_values:rows.slice(0,1)});
}
const KEY_PEOPLE=[{context:'self',label:'Δικά μου'}];
const GRANTS=[
  {id:'k1',kind:'api_key',name:'Κλειδί',display_suffix:'4k7q',can_read:1,can_write:1,can_delete:0,people:KEY_PEOPLE,used:1234,limited:1,last_used_at:FIXTURE_NOW-3600000,expiry_date:'2030-06-01',version:1,share_garmin:1,share_garmin_at:FIXTURE_NOW-DAY8},
  {id:'k2',kind:'api_key',name:'Δεύτερο',can_read:0,can_write:0,can_delete:0,people:[],used:0,limited:0,last_used_at:null,version:1},
  {id:'k3',kind:'oauth',name:'Σύνδεση',client_host:'σύνδεση.δοκιμή',can_read:1,can_write:0,can_delete:0,ceiling_read:1,ceiling_write:0,ceiling_delete:0,people:KEY_PEOPLE,used:2,limited:0,last_used_at:FIXTURE_NOW-5*DAY8,created_at:FIXTURE_NOW-9*DAY8,expires_at:'2030-03-20T00:00:00.000Z',version:1},
  {id:'k4',kind:'api_key',name:'Παλιό',expired:true,expires_at:'2030-03-01T00:00:00.000Z',can_read:1,can_write:0,can_delete:0,people:KEY_PEOPLE,used:5,limited:0,last_used_at:FIXTURE_NOW-20*DAY8,version:1},
  {id:'k5',kind:'api_key',name:'Πέμπτο',can_read:1,can_write:0,can_delete:1,people:KEY_PEOPLE,used:7,limited:2,last_used_at:FIXTURE_NOW-2*DAY8,version:1},
];
const KEY_MODEL={grants:GRANTS,usage:{reset_at:FIXTURE_NOW+3600000,used:2000,remaining:0},counters:{minute:3,hour:40},zone_transition:true,last_limit:{windows:7,at:FIXTURE_NOW-600000,name:'Κλειδί'},removed_usage:{used:4,limited:1},
  events:[{occurred_at:FIXTURE_NOW-DAY8,label:'Κλειδί',action:'created',after_json:'{"replaced":true}'},{occurred_at:FIXTURE_NOW-2*DAY8,label:'Σύνδεση',action:'permissions_changed'}],available_people:[...KEY_PEOPLE,{context:'coach:1',label:'Πελάτης'}]};
function keyPages(i18n) {
  const settings=settings8(i18n),page=(state,garmin=true)=>renderKeySettings({...keyUIState(KEY_MODEL),...state},settings,{now:FIXTURE_NOW,garmin,i18n});
  const once={mode:'once',once:'κλειδί-7q4',onceDetails:{name:'Κλειδί',can_read:true,can_write:true,can_delete:false,people:KEY_PEOPLE,expiry_date:'2030-06-01',expires_at:'2030-06-02T00:00:00.000Z'},onceReplaced:{ending:'4k7q',dropped:['Άλφα']}};
  return [
    page({}),page({remove:GRANTS[0]}),page({remove:GRANTS[2]}),page({replace:{id:'k1'}}),page({replace:{id:'k5'}}),page({garminConfirm:{id:'k1'}}),
    page({busy:true,notice:'Ειδοποίηση',error:'Σφάλμα',rowErrors:{k1:'Σφάλμα'}},false),page({uncertain:true}),
    page({model:{...KEY_MODEL,error:'Σφάλμα',grants:[],usage:null}}),page({model:{...KEY_MODEL,grants:[],last_limit:{windows:1,at:FIXTURE_NOW-3*DAY8,name:'Κλειδί'},zone_transition:false,usage:{...KEY_MODEL.usage,remaining:5}}}),
    page({model:{...KEY_MODEL,last_limit:{windows:6,at:FIXTURE_NOW-600000,name:'Σύνδεση'}}}),page({model:{loading:true}}),
    page({mode:'create',createError:'Σφάλμα'}),page(once),page({...once,onceReplaced:{ending:'',dropped:['Άλφα','Βήτα','Γάμμα']},onceDetails:{...once.onceDetails,can_read:false,can_write:false,expiry_date:null,expires_at:null}},false),
  ].join('');
}
const COACH_LINKS=[{id:'l1',email:'άλφα@δοκιμή',shared_name:'Άλφα',private_label:'Προπονητής',can_plan:1,allow_api:1,version:1},{id:'l2',email:'βήτα@δοκιμή',shared_name:'Βήτα',private_label:'',can_plan:0,allow_api:0,version:1}];
const COACH_INVITES=['pending','expired','accepted','cancelled','declined'].map((state,i)=>({id:'i'+i,email:`γάμμα${i}@δοκιμή`,shared_name:'Γάμμα',private_label:'',state,can_plan:i%2,expires_at:FIXTURE_NOW+(state==='expired'?-DAY8:5*DAY8),email_state:['sent','failed','pending','άγνωστο','sent'][i],version:1}));
const FOLLOWING=[{id:'f1',shared_name:'Δέλτα',coach_rename:'Έψιλον',picker_code:'K4P8',can_plan:1,role:'planning',version:1},{id:'f2',shared_name:'Ζήτα',coach_rename:null,picker_code:'Q7R2',can_plan:0,role:'watch',version:1}];
const INCOMING=[{id:'n1',shared_name:'Ήτα',can_plan:1,expires_at:FIXTURE_NOW+3*DAY8,version:1},{id:'n2',shared_name:'Θήτα',can_plan:0,expires_at:FIXTURE_NOW+DAY8,version:1}];
const ACCESS_EVENTS=[{occurred_at:FIXTURE_NOW-DAY8,label:'Άλφα',action:'coach_removed',after_json:null},{occurred_at:FIXTURE_NOW-2*DAY8,label:'Βήτα',action:'changed',after_json:null},
  {occurred_at:FIXTURE_NOW-3*DAY8,label:'Άλφα',action:'changed',after_json:'{"allow_api":true}'},{occurred_at:FIXTURE_NOW-4*DAY8,label:'Βήτα',action:'changed',after_json:'{"allow_api":false}'}];
const coaching=(change={})=>({...newCoachState(),loaded:true,last_shared_name:'Άλφα',...change});
function coachingPages(i18n) {
  const settings=settings8(i18n),page=(state,apiEnabled=true)=>renderCoachSettings(coaching(state),settings,{now:FIXTURE_NOW,apiEnabled,i18n});
  const inbox=state=>renderInvitations(coaching(state),settings,{i18n});
  return {
    'Coaching':[page({links:COACH_LINKS,invites:COACH_INVITES,following:FOLLOWING,edit:'l1',confirm:{text:'Κείμενο'},notice:'Ειδοποίηση',access_events:ACCESS_EVENTS,accessHistoryOpen:true}),
      page({links:COACH_LINKS,busy:true,uncertain:true,conflict:true,error:'Σφάλμα',following:FOLLOWING,edit:'f1'},false),page({}),page({loading:true,loaded:false})].join(''),
    'Invitations':[inbox({invitations:INCOMING}),inbox({accepted:{id:'f1'},following:FOLLOWING}),inbox({incomingFeedback:true,notice:'Ειδοποίηση'}),inbox({loadFailed:true,error:'Σφάλμα'}),
      inbox({busy:true,incomingFeedback:true}),inbox({uncertain:true,incomingFeedback:true,invitations:INCOMING}),renderIncoming(coaching(),settings,i18n),
      renderCoachSettings(coaching({invitations:INCOMING,incomingFeedback:true}),settings,{now:FIXTURE_NOW,i18n})].join(''),
  };
}
function modePages(i18n) {
  const people=['Άλφα','Βήτα','Γάμμα','Δέλτα','Έψιλον','Ζήτα','Ήτα','Θήτα'].map((shared_name,i)=>({id:'p'+i,shared_name,coach_rename:i%3?null:'Ιώτα'+i,picker_code:`A${i}B${i}`,role:i%2?'watch':'planning',can_plan:i%2?0:1}));
  const [planning,watch]=FOLLOWING;
  return [
    modeBar({links:FOLLOWING,invitations:INCOMING,i18n}),modeBar({links:FOLLOWING,invitations:INCOMING,context:planning,busy:true,i18n}),modeBar({links:FOLLOWING,context:watch,i18n}),
    `<p>${e(roleLine(planning,i18n))}</p><p>${e(roleLine(watch,i18n))}</p>`,
    selector({staticOpen:true,links:people,invitations:INCOMING,settings:settings8(i18n),busy:true,i18n}),selector({staticOpen:true,links:FOLLOWING,settings:settings8(i18n),selected:'coach:f1',i18n}),
    followedShell('<div class="app-shell"><main><header class="page-heading"><h1>Ψ</h1></header></main></div>',planning,FOLLOWING,false,null,[],i18n),
  ].join('');
}
const tabPanel=(html,tab)=>{const part=html.split(`id="settings-tab-${tab}"`)[1].split('<div class="settings-tab"')[0];return part.slice(part.indexOf('>')+1);};
export function convertedPages8(i18n) {
  const language=data=>({...data,i18n,settings:{...data.settings,...(i18n?{locale:i18n.locale}:{})}});
  const demo=settingsView({...language(oralFixture()),reviewer_demo:true},{now:FIXTURE_NOW,i18n}).html;
  const owner={...language(oralFixture()),settings:settings8(i18n),garmin_enabled:true,garmin:GARMIN_ACTIVE,intervals_enabled:true,intervals:INTERVALS_ACTIVE,intervals_note:'Σημείωση',api_enabled:true,api_keys:keyUIState(KEY_MODEL),coaching:coaching({links:COACH_LINKS,following:FOLLOWING}),
    reminders:reminderData(i18n).reminders,reminder_device:{state:'off'}};
  const tabs=settingsView(owner,{now:FIXTURE_NOW,i18n}).html;
  return Object.fromEntries(Object.entries({
    'Reminders':reminderPages(i18n),
    'Garmin':garminPages(i18n),
    'Intervals.icu':intervalsPages(i18n),
    'Measurements and sources':measurementPages(i18n),
    'Keys and AI connections':keyPages(i18n),
    ...coachingPages(i18n),
    'Coach mode bar':modePages(i18n),
    'Demo account and Support':tabPanel(demo,'connections')+demo.match(/<section class="panel settings-support">[\s\S]*?<\/section>/)[0],
    'Settings tabs':tabPanel(tabs,'reminders')+tabPanel(tabs,'connections'),
  }).map(([name,html])=>[name,settingsLater(partnerLines(html))]));
}
// The words of these areas at run time: the reminder controls' saved and unconfirmed states, a plan switch, Remove
// on another device, this device's push refusals and push states; Garmin's and Intervals.icu's refusal and notice
// after Disconnect, and their redirect results; the key and coaching controllers' messages and questions.
export async function runtimeTexts8(i18n) {
  const said=[],record=text=>said.push(e(text)),settle=async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setTimeout(resolve,0));};
  // Settings > Reminders on the small DOM.
  let fail=null;
  const data=reminderData(i18n,{prefs:{enabled:1,channel:'push'},devices:PUSH_DEVICES.slice(0,2)});
  const page=new MiniDocument(renderReminders(data,{now:FIXTURE_NOW}));
  bindReminders(page,{data,api:async(path,method,body)=>{if(fail)throw fail;return path==='reminders'?{preferences:body}:{};},reload:async()=>{},scope:{document:page},now:()=>FIXTURE_NOW});
  const line=key=>page.querySelector(`[data-reminder-saved="${key}"]`).textContent,alert=key=>page.querySelector(`[data-reminder-error="${key}"]`).textContent;
  const again=page.querySelector('[name="again"]');again.checked=true;again.dispatchEvent(new MiniEvent('change'));record(line('again'));await settle();record(line('again'));
  const row=page.querySelector('[data-plan-id]'),toggle=row.querySelector('input');toggle.checked=false;toggle.dispatchEvent(new MiniEvent('change'));record(row.querySelector('[role="status"]').textContent);await settle();record(row.querySelector('[role="status"]').textContent);
  page.querySelector('[data-reminder-remove]').onclick();await settle();record(line('devices'));
  fail=new Error('Ψ');page.querySelector('[data-reminder-remove]').onclick();await settle();record(page.querySelector('[data-push-device]').querySelector('[role="alert"]').textContent);
  toggle.checked=true;toggle.dispatchEvent(new MiniEvent('change'));await settle();record(row.querySelector('[role="alert"]').textContent);
  again.checked=false;again.dispatchEvent(new MiniEvent('change'));await settle();record(alert('again'));fail=null;
  await page.querySelector('[data-reminder-device]').onclick();await settle();record(alert('device'));
  // Push in the browser: each state, and the refusals of turning it on.
  const ready=(permission,active=null)=>({isSecureContext:true,PushManager:function(){},matchMedia:()=>({matches:false}),localStorage:{getItem:()=>'d1',setItem(){},removeItem(){}},
    Notification:{permission:permission==='denied'?'denied':'default',requestPermission:async()=>permission},navigator:{userAgent:'',serviceWorker:{getRegistration:async()=>({active,pushManager:{getSubscription:async()=>({unsubscribe:async()=>{}})}})}}});
  for(const scope of [{navigator:{userAgent:'iPhone'},matchMedia:()=>({matches:false})},{},ready('denied'),ready('default')])record(pushAvailability(scope,i18n).message);
  record((await readPushDevice({devices:['d1']},ready('default'),i18n)).message);
  for(const scope of [ready('default'),ready('granted')])try{await enableDevicePush({},async()=>({}),scope,()=>true,i18n);}catch(error){record(error.message);}
  // Garmin and Intervals.icu: Disconnect refused without a reason, then saved; and the results of the redirect back.
  for(const [name,bind,draw,state] of [['garmin',bindGarmin,renderGarminSettings,garminData(i18n,GARMIN_ACTIVE)],['intervals',bindIntervals,renderIntervalsSettings,intervalsData(i18n,INTERVALS_ACTIVE)]]) {
    const host=new MiniDocument(draw(state,{now:FIXTURE_NOW})),ui={};let refuse=true;
    bind(host,{data:state,api:async()=>{if(refuse)throw new Error('');return {...state[name]};},reload:async()=>{},state:ui});
    const disconnect=async()=>{host.querySelector(`[data-${name}-disconnect]`).dispatchEvent(new MiniEvent('click'));host.querySelector(`[data-${name}-confirm-disconnect]`).dispatchEvent(new MiniEvent('click'));await settle();};
    await disconnect();record(ui.error);refuse=false;await disconnect();record(ui.notice);
  }
  for(const hash of ['#settings/garmin-error','#settings/garmin-linked'])record(garminCallback(hash,i18n));
  for(const hash of ['#settings/intervals-error','#settings/intervals-scope','#settings/intervals-linked'])record(intervalsCallback(hash,i18n));
  // Keys and AI connections: a changed key, an unconfirmed change, replacement and creation, a new key for one's own data, and copying.
  const keys=keyUIState({grants:[GRANTS[0]],available_people:[{context:'coach:1',label:'Πελάτης'}]});let keyFail=null,copyFail=false;
  const controller=keyController({state:keys,redraw(){},i18n,api:async(path,method)=>{if(keyFail&&method)throw keyFail;return method?{key:'κλειδί-7q4',id:'new'}:keys.model;},copy:async()=>{if(copyFail)throw new Error('Ψ');}});
  keyFail=Object.assign(new Error('Ψ'),{status:409});await controller.rights('k1','can_write',false);record(keys.rowErrors.k1);
  keyFail=Object.assign(new Error(''),{status:500});await controller.rights('k1','can_write',false);record(keys.rowErrors.k1);
  keyFail=new Error('Ψ');controller.replace('k1');await controller.action('confirm-replace');record(keys.rowErrors.k1);
  keyFail=Object.assign(new Error('Ψ'),{status:500});await controller.create({name:'Ν',can_read:true,can_write:false,can_delete:false,people:['self']});record(keys.error);
  keyFail=null;await controller.create({name:'Ν',can_read:true,can_write:false,can_delete:false,people:['self']});record(keys.onceDetails.people[0].label);
  await controller.action('copy');record(keys.notice);copyFail=true;await controller.action('copy');record(keys.error);
  // Coaching: an invitation accepted and declined, saved changes with each email state, a changed relationship, and every question.
  const coach=coaching({links:[COACH_LINKS[0]],invites:[COACH_INVITES[0]],following:[...FOLLOWING],invitations:[...INCOMING]});let reply={},coachFail=null;
  const coachApi=async(path,method)=>{if(!method)return path==='coaches'?{invites:coach.invites,links:coach.links}:path==='coach-inbox'?{invitations:coach.invitations}:{following:coach.following};if(coachFail)throw coachFail;return reply;};
  const coachControl=coachController({state:coach,api:coachApi,redraw(){},i18n});
  reply={id:'f1'};await coachControl.action('accept','n1');record(coach.notice);await coachControl.action('decline','n2');record(coach.notice);
  for(const result of [{email_state:'sent'},{email_state:'failed',delivery_notice:'Ειδοποίηση'},{email_state:'άγνωστο'},{}]){reply=result;await coachControl.toggle('l1',true);record(coach.notice);}
  coachFail=Object.assign(new Error('Ψ'),{status:409});await coachControl.toggle('l1',false);record(coach.error);coachFail=null;
  for(const [name,id] of [['resend','i0'],['leave','f1'],['remove','l1'],['remove','i0']]){await coachControl.action(name,id);record(coach.confirm.text);await coachControl.action('cancel-confirm');}
  await coachControl.submit('invite','',{email:'ω@δοκιμή',shared_name:'Ω',private_label:'',can_plan:true});record(coach.confirm.text);
  return said.map(text=>`<p>${text}</p>`).join('');
}

// i18n-3-9: the Support page, Facts and sources, first-run setup, the page titles, the AI connection approval page
// (drawn by the server) with the texts it shares with Keys and AI connections, and the load, offline and signed-out
// states with the shared view's and weight history's refusals. People's emails, names, labels and messages are
// Greek, so they are data. Also data (part9Texts): the browser and system names of the app details, the citations'
// names and the MCP address. What stays English is cut out by its exact markup (part9Later): DELETED_DATA on Facts
// and sources (as decided). i18n-4-1: the Garmin data-sharing consent of the approval page (79a) is the catalog's now,
// so it is no longer cut out.
import { bindSupport, detailsText, newSupportDraft, renderSupport } from '../public/lib/support-ui.js';
import { BROWSERS, SYSTEMS } from '../public/lib/support.js';
import { PRODUCT_REFERENCES, REFERENCES, SITE_FACTS, renderSources } from '../public/lib/sources.js';
import { renderSetup } from '../public/lib/setup.js';
import { pageTitle } from '../public/lib/brand.js';
import { consentDocument, DEVICE_APP, renderConsent } from '../public/lib/oauth-consent.js';
import { createApiClient, lockSessionView, renderAppState, renderLoadError } from '../public/lib/session.js';
import { createViewContext } from '../public/lib/coach-context.js';
import { loadMetricWeights } from '../public/lib/daily-metrics.js';
export const DETAILS9=Object.freeze([
  {app_version:'v9',browser:'Firefox',browser_version:'135.0',os:'Android',screen_width:390,screen_height:844,display_mode:'installed app',theme:'dark',timezone:'UTC'},
  {app_version:'v9',browser:'Unknown browser',browser_version:'',os:'Unknown OS',screen_width:0,screen_height:0,display_mode:'browser tab',theme:'light',timezone:'UTC'},
]);
// The browser and system names, without the two "Unknown" values, which are labels. site-guide-1: also the sections the
// Injection sites facts cite in words ("step 1"), data as the citations' names are.
// dose-plans-1: the two catalog entries of one combination product, as the Worker sends them with the switch on.
const COMBINATION_CHOICES=Object.freeze([{id:'cagrisema',name:'CagriSema',substance_id:'semaglutide',route:'Injection',components:COMBINATION},
  {id:'glemway',name:'Glemway',substance_id:'semaglutide',route:'Injection',components:COMBINATION}]);
// dose-plans-1: also a combination product's label citation and its catalog entries' names (COMBINATION_CHOICES).
export const part9Texts=()=>[...[...BROWSERS,...SYSTEMS].filter(name=>!name.startsWith('Unknown ')),...Object.values(REFERENCES).map(ref=>ref.name),...SITE_FACTS.flatMap(([,,refs])=>refs.map(([,section])=>section)).filter(Boolean),MCP,
  ...Object.values(PRODUCT_REFERENCES).map(ref=>ref.name),...COMBINATION_CHOICES.map(m=>m.name)];
const CLIENT9='Κλωντ';
export const part9Later=html=>html.split(`<p>${e(DELETED_DATA)}</p>`).join('');
function supportPages(i18n) {
  const page=change=>renderSupport('άλφα@δοκιμή',{...newSupportDraft(),details:DETAILS9[0],...change},{i18n});
  return [page({}),page({topic:'bug',message:'Μήνυμα '.repeat(600),includeDetails:true}),page({details:DETAILS9[1],includeDetails:true}),page({topic:'general',error:'Σφάλμα',busy:true}),page({uncertain:true,topic:'privacy',message:'Μήνυμα'}),
    ...[{email_state:'sent',copy_sent:true},{email_state:'sent',copy_sent:false},{email_state:'failed'},{email_state:'sending'}].map(saved=>page({saved:{id:'r',...saved}})),page({saved:{id:'r',email_state:'failed'},busy:true,error:'Σφάλμα'})].join('');
}
function sourcesPages(i18n) {
  const language=data=>({...data,i18n,settings:{...data.settings,...(i18n?{locale:i18n.locale}:{})}});
  const own=[{substance_key:'semaglutide',phase:'Rising',now_text:'Σ',watch_text:'Τ\nΥ',tip_text:'Φ'}],coach={id:'coach:x',role:'watch',shared_name:'Κάπα'};
  return renderSources(language(oralFixture()))+renderSources({...language(logsFixture()),phase_text_overrides:own})+renderSources({...language(logsFixture()),view_context:coach,phase_text_overrides:own})
    +renderSources({...language(logsFixture()),choices:[...logsFixture().choices.filter(m=>!COMBINATION_CHOICES.some(c=>c.id===m.id)),...COMBINATION_CHOICES]})
    // dose-enable-1: the fixtures' catalog follows the switch (on); the catalog without the product (switch off, a rollback).
    +renderSources({...language(logsFixture()),choices:logsFixture().choices.filter(m=>!COMBINATION_CHOICES.some(c=>c.id===m.id))});
}
const APPROVAL_NOW=Date.parse('2030-03-14T12:00:00Z');
function approvalPages(i18n) {
  const base={request_id:'ι',csrf:'κ',timezone:'UTC',email:'άλφα@δοκιμή',now:APPROVAL_NOW,people:[{context:'self',label:'Δικά μου'},{context:'coach:1',label:'Πελάτης'}],selected:['self'],i18n};
  const verified={...base,client_label:CLIENT9,client_host:'κλωντ.δοκιμή',redirect_host:'κλωντ.δοκιμή'};
  return [renderConsent({...verified,scopes:['peakfade:read','peakfade:write','peakfade:delete']}),renderConsent({...verified,scopes:['peakfade:read'],people:[base.people[0]]}),
    renderConsent({...base,unverified:true,redirect_host:'εφαρμογή.δοκιμή',client_label:'εφαρμογή.δοκιμή',scopes:['peakfade:read']}),renderConsent({...base,unverified:true,device:true,redirect_host:'δοκιμή:/',client_label:DEVICE_APP,scopes:['peakfade:write']}),
    renderConsent({...verified,scopes:['peakfade:read'],garmin:true}),renderConsent({error:'Σφάλμα',i18n}),consentDocument({...verified,scopes:['peakfade:read']})].join('');
}
// Settings > Keys and AI connections with two unverified connections: one that returns to this device, one to a web address.
const UNVERIFIED9=[{id:'u1',kind:'oauth',unverified:1,name:DEVICE_APP,client_host:'δοκιμή:',can_read:1,can_write:0,can_delete:0,ceiling_read:1,ceiling_write:0,ceiling_delete:0,people:KEY_PEOPLE,used:3,limited:0,last_used_at:FIXTURE_NOW-3600000,created_at:FIXTURE_NOW-DAY8,version:1},
  {id:'u2',kind:'oauth',unverified:1,name:'εφαρμογή.δοκιμή',client_host:'εφαρμογή.δοκιμή',can_read:1,can_write:1,can_delete:1,ceiling_read:1,ceiling_write:1,ceiling_delete:1,people:KEY_PEOPLE,used:0,limited:0,last_used_at:null,created_at:FIXTURE_NOW-DAY8,version:1}];
const unverifiedKeys=i18n=>renderKeySettings(keyUIState({grants:UNVERIFIED9,usage:{reset_at:FIXTURE_NOW+3600000,used:2,remaining:1998},counters:{minute:1,hour:2},available_people:KEY_PEOPLE}),{timezone:'UTC',time_format:'24',...(i18n?{locale:i18n.locale}:{})},{now:FIXTURE_NOW,i18n});
export function convertedPages9(i18n) {
  return Object.fromEntries(Object.entries({
    'Support page':supportPages(i18n),
    'Facts and sources':sourcesPages(i18n),
    'First-run setup':renderSetup({timezone:'UTC',time_format:'24',weight_unit:'kg'},{now:FIXTURE_NOW,i18n})+renderSetup({timezone:'UTC',time_format:'12',weight_unit:'lb'},{now:FIXTURE_NOW,i18n}),
    'Page titles':p([pageTitle('Ψ','',i18n),pageTitle('Ψ','setup',i18n),pageTitle('Ψ','login',i18n),pageTitle('Peakfade','',i18n)].map(e)),
    'AI connection approval page':approvalPages(i18n),
    'Keys, unverified connections':unverifiedKeys(i18n),
    'Load and offline states':['offline','signed-out'].flatMap(status=>[false,true].map(loaded=>renderAppState(status,loaded,i18n))).join('')+renderLoadError('Σφάλμα',i18n),
  }).map(([name,html])=>[name,part9Later(html)]));
}
// The words of these areas at run time: the Support page's refusals, saved states and live count (bindSupport); the
// session's banner, dialog notice and refusals (lockSessionView, createApiClient); the shared view's refusals
// (createViewContext); and weight history's refusals (loadMetricWeights).
export async function runtimeTexts9(i18n) {
  const said=[];
  const element=values=>({handlers:{},focus(){},addEventListener(type,run){this.handlers[type]=run;},async fire(type){return this.handlers[type]?.({preventDefault(){}});},...values});
  const send=async(values,api)=>{
    const draft={...newSupportDraft(),details:DETAILS9[0]},form=element({elements:{topic:{value:values.topic??''},message:{value:values.message??''},include_app_details:{checked:false}}});
    const controls={'#support-form':form,'#support-count':element(),'#support-error':element(),'[data-support-retry]':element(),'[data-support-new]':element(),'[data-support-result]':element(),'[name="topic"]':element()};
    bindSupport({querySelector:selector=>controls[selector]??null},{state:draft,api,redraw(){},uuid:()=>'00000000-0000-4000-8000-000000000001',i18n});
    await form.fire(values.input?'input':'submit');
    return [draft.error,controls['#support-count'].textContent??''];
  };
  const wait=async()=>({id:'r',email_state:'failed',retry_after:30}),lost=async()=>{throw new Error('Ψ');};
  for(const [values,api] of [[{message:'Μήνυμα μήνυμα'}],[{topic:'bug',message:'Μ'}],[{topic:'bug',message:'Μ'.repeat(4001)}],[{topic:'bug',message:'Μήνυμα μήνυμα\u0000'}],[{topic:'bug',message:'Μήνυμα μήνυμα'},wait],[{topic:'bug',message:'Μήνυμα μήνυμα'},lost],[{topic:'bug',message:'Μ'.repeat(3600),input:true}]])
    said.push(...(await send(values,api??wait)).filter(Boolean).map(e));
  said.push(e(detailsText(DETAILS9[1],i18n)));
  // The session: the banner and an open dialog's notice while offline, and each refusal it words.
  const banner={hidden:true,innerHTML:''},notices=[];
  lockSessionView({document:{querySelector:selector=>selector==='#connection-state'?banner:null,querySelectorAll:()=>[],createElement:()=>({dataset:{},innerHTML:''}),body:{querySelectorAll:()=>[]}},root:{},dialogRoot:{querySelectorAll:()=>[{querySelector:()=>null,append:el=>notices.push(el)}]},status:'offline',loaded:true,i18n});
  said.push(banner.innerHTML,...notices.map(el=>el.innerHTML));
  const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
  for(const [responses,options] of [[[()=>{throw new TypeError('x');}]],[[()=>{throw new TypeError('x');}],{context:'coach:1'}],[[()=>new Response('x',{headers:{'Content-Type':'application/json'}})]],[[()=>json({},500)]],[[()=>json({},401)]]]){
    let call=0;const client=createApiClient({fetch:async()=>responses[Math.min(call++,responses.length-1)](),i18n});
    try{await client.api('bootstrap','GET',undefined,options);}catch(error){said.push(e(error.message));}
  }
  // The shared view: an action a coach without planning cannot take, and a view that no longer answers as itself.
  const viewer=createViewContext({api:async()=>({view_context:null}),clear(){},cover(){},uncover(){},changed(){},load:async()=>{},clock:()=>1,timer:()=>0,cancel(){},Abort:null,i18n});
  await viewer.select('coach:00000000-0000-4000-8000-000000000001');
  for(const [path,method] of [['plans','POST'],['coach-context','GET']])try{await viewer.request(path,method,{});}catch(error){said.push(e(error.message));}
  // Weight history: a cursor seen before, and measurements that changed meanwhile.
  for(const page of [{metric_version:1,daily_metric_values:[],metric_weights_cursor:'c1'},{metric_version:2,daily_metric_values:[]}])
    try{await loadMetricWeights({metric_weights_cursor:'c1',api_enabled:true,metric_version:1,daily_metric_values:[],...(i18n?{i18n}:{})},async()=>page);}catch(error){said.push(e(error.message));}
  return said.map(text=>`<p>${text}</p>`).join('');
}

// i18n-4-1: app.js's own words; the sign-in page (drawn by the server) with its recovery state and login.js's messages;
// Settings > Account sign-in and backup email with the undo page (drawn by the server) and account-undo.js's message;
// and the consent screen with the policy links, the agreed line and the session's consent refusal. The connect
// consents and the Garmin data-sharing consent (79a) are drawn on the part 8 and part 9 pages, now whole. People's
// emails, names, dates and the server's messages are Greek, so they are data. app.js is the page's own script and
// cannot be drawn here: its words are drawn by their keys, in the markup and with the values app.js gives them, and
// test/i18n.test.mjs checks app.js's source.
import { english } from '../public/lib/i18n/translator.js';
import { loginDocument, loginError, renderLogin, renderLoginRecovery } from '../public/lib/login-ui.js';
import { bindAccountEmail, renderAccountEmail, renderUndo, undoDocument, undoUnconfirmed } from '../public/lib/account-email-ui.js';
import { renderConsent as renderTermsConsent } from '../public/lib/consent.js';
import { viewedName } from '../public/lib/coach-view.js';
const ACCOUNT41={auth_mode:'own',account_email:'άλφα@δοκιμή'};
const ACCOUNT_STATES41=[{email:'άλφα@δοκιμή'},{email:'άλφα@δοκιμή',backup_email:'βήτα@δοκιμή'},{loading:true},{error:'Σφάλμα'},
  {email:'άλφα@δοκιμή',backup_email:'βήτα@δοκιμή',backup_login:true,cooldown_until:FIXTURE_NOW+DAY8,pending:[{purpose:'change',email:'γάμμα@δοκιμή'},{purpose:'backup',email:'δέλτα@δοκιμή'}],feedback:{change:{message:'Μήνυμα'},backup:{error:'Σφάλμα'}}}];
export const CONSENT_RECORD41=Object.freeze({policy_version:'2026-11-18',terms_version:'2026-11-18',accepted_at:'2026-11-18T10:00:00.000Z'});
const COACHED41={id:'coach:41',role:'planning',shared_name:'Κάπα',coach_rename:null,picker_code:'K4P8'};
// app.js's notices, questions and page titles, its switch question's two views, the consent screen's loading and error
// states and the slow start, as app.js draws them.
function appWords41(i18n) {
  const {t,th}=i18n,name=viewedName(COACHED41),person=(who,role)=>t('coach.switch.person',{name:who,role});
  const texts=[t('coach.mode.switched',{name,role:viewedRole(COACHED41,i18n)}),t('coach.state.myData'),t('settings.coaching.changed'),t('report.options.cannotPrint'),
    t('logbook.message.entriesDeleted'),t('logbook.leave.addSupply'),t('logbook.message.doseSaved'),t('overview.graph.on'),t('overview.graph.off'),t('overview.note.confirmRemove'),
    t('coach.dialog.endPlan',{name}),t('logbook.recap.period.changed'),t('common.list.showFewer'),t('common.list.showAll',{count:4}),t('plan.confirm.delete'),
    t('logbook.confirm.dose'),t('logbook.message.doseDeleted'),t('medicines.confirm.reset'),t('medicines.message.updated'),t('common.saving'),t('plan.message.noChanges'),
    t('plan.message.saved'),t('medicines.message.effectSaved'),t('settings.message.saved'),t('shell.setup.changeUnits'),t('logbook.message.pastDay'),
    pageTitle(t('coach.invitations.title'),'',i18n),pageTitle(t('settings.support.title'),'',i18n),pageTitle(t('coach.view.title',{page:'Ψ',name}),'',i18n),
    pageTitle(t('coach.view.title',{page:t('shell.menu.overview'),name}),'',i18n)];
  return p(texts.map(e))+switchConfirmation(person(name,viewedRole(COACHED41,i18n)),person('Ωμέγα · Q7R2',t('coach.role.watch')),i18n)+switchConfirmation(t('coach.switch.covered'),t('coach.state.myData'),i18n)
    +`<main class="login-page" data-consent-screen><p role="status">${th('shell.consent.loading')}</p></main>`
    +`<main class="login-page" data-consent-screen><p role="alert">${e('Σφάλμα')}</p><a href="/">${th('shell.session.reload')}</a> · <a href="mailto:support@peakfade.com">${th('shell.footer.support')}</a></main>`
    +renderLoadError(t('shell.session.slowStart'),i18n);
}
export function convertedPages41(i18n) {
  const account=state=>renderAccountEmail({...ACCOUNT41,account_email_state:state},{now:FIXTURE_NOW,i18n}),email='άλφα@δοκιμή';
  return {
    'Consent screen':[renderTermsConsent({i18n}),renderTermsConsent({consent:{...CONSENT_RECORD41,policy_version:'Ε'},error:'Σφάλμα',i18n}),consentLine(null,i18n),consentLine(CONSENT_RECORD41,i18n)].join(''),
    'Sign-in page':[renderLogin({i18n}),renderLogin({email,preview:true,i18n}),renderLogin({step:'code',email,i18n}),renderLogin({step:'reviewer',email,i18n}),loginDocument('κλειδί',i18n)].join(''),
    'Sign-in recovery':['valid','restored','expired','taken','error','άγνωστο'].map(state=>renderLoginRecovery({state,changedAt:'Ημερομηνία',i18n})).join(''),
    'Account sign-in and backup email':ACCOUNT_STATES41.map(account).join(''),
    'Undo page':['loading','valid','expired','taken','restored','άγνωστο'].map(state=>renderUndo(state,i18n)).join('')+undoDocument(i18n),
    'app.js words':appWords41(i18n??english),
  };
}
// The words of these areas at run time: login.js's refusals (loginError) and account-undo.js's message; Settings >
// Account's saved notices without a server message and its unknown result (bindAccountEmail); and the session's
// consent refusal after the server asked for consent (createApiClient).
export async function runtimeTexts41(i18n) {
  const said=[];
  for(const code of ['check','checkFirst','reload','retry','offline'])said.push(e(loginError(code,i18n)));
  said.push(e(undoUnconfirmed(i18n)));
  const node=(values={})=>({handlers:{},textContent:'',dataset:{},addEventListener(type,run){this.handlers[type]=run;},append(){},focus(){},...values});
  const OldFormData=globalThis.FormData;
  globalThis.FormData=class{[Symbol.iterator](){return [][Symbol.iterator]();}};
  try {
    for(const [purpose,action,via,fail] of [['change','confirm','submit'],['backup','confirm','submit'],['backup','remove','click'],['change','cancel','click'],['backup','request','submit',true]]) {
      const errorRegion=node(),created=[],notes=[];
      const panel=node({querySelector:selector=>selector.startsWith('[data-account-error')?errorRegion:null,querySelectorAll:()=>[],ownerDocument:{createElement:()=>{const button=node();created.push(button);return button;}}});
      bindAccountEmail({querySelector:()=>panel},{api:async()=>{if(fail)throw new Error('Σφάλμα');return {};},reload:async note=>{notes.push(note);},current:()=>true,i18n});
      const found=via==='submit'?{dataset:{accountForm:purpose,accountAction:action},reportValidity:()=>true}:{dataset:{accountPurpose:purpose,accountAction:action}};
      panel.handlers[via]({target:{closest:selector=>selector===(via==='submit'?'[data-account-form]':'[data-account-purpose]')?found:null},preventDefault(){},stopPropagation(){}});
      for(let i=0;i<4;i++)await new Promise(resolve=>setTimeout(resolve,0));
      said.push(...notes.map(e),e(errorRegion.textContent),...created.map(button=>e(button.textContent)));
    }
  } finally {globalThis.FormData=OldFormData;}
  const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
  const client=createApiClient({fetch:async()=>json({code:'CONSENT_REQUIRED',error:'Σφάλμα'},403),i18n});
  for(const path of ['bootstrap','bootstrap'])try{await client.api(path);}catch(error){said.push(e(error.message));}
  return said.map(text=>`<p>${text}</p>`).join('');
}

// i18n-4-2: the server's words the app shows, by their codes, and the shared checks' refusals. Every refusal app.js, the
// Support page, Settings > Account, the sign-in page and the consent screen show as given (session.js errorText; login-ui.js
// loginRefusal; account-email-ui.js and consent.js with the app's errorText), the approval page's error page and Your data,
// Keys' access history (its actions, an app on this device) and limit line (a removed key), and who made a change or wrote
// a coach note (labels.js actorName). The refusals carry the server's English as it sends it (the catalog's English), so
// without a translator a page that only shows a translated text with one is the same English. A message with a code the
// app does not know, or none, is Greek here: data. The shared checks (time.js, planner.js, jab-flow.js, decimal.js,
// logs.js, planner-ui.js) are drawn at run time with the translator passed.
import { ERROR_KEYS, errorText } from '../public/lib/session.js';
import { loginRefusal } from '../public/lib/login-ui.js';
import { bindConsent } from '../public/lib/consent.js';
import { parseLocal } from '../public/lib/time.js';
import { expandPlan, validatePlan } from '../public/lib/planner.js';
import { jabTiming } from '../public/lib/jab-flow.js';
import { supplyPrice } from '../public/lib/decimal.js';
import { cycleGrid, feetInchesToCm, logPage, monthLogEntries, validateProfile, validateWeightStart } from '../public/lib/logs.js';
import { canonicalTime } from '../public/lib/planner-ui.js';
import { actorName } from '../public/lib/i18n/labels.js';
// The server's English for a code, as the server sends it (the catalog's English; test/i18n-codes.test.mjs holds them equal).
const sent=code=>{const entry=ERROR_KEYS[code];const [key,values={}]=Array.isArray(entry)?entry:[entry];return english.t(key,values);};
const refusal=(code,status=400)=>Object.assign(new Error(sent(code)),{status,code});
// The sign-in API's codes (server/own-login.js and the checks it shares).
export const LOGIN_CODES42=['code_invalid','code_send_failed','cross_origin','demo_not_ready','demo_sign_in','email_invalid','invalid_fields','invalid_json','json_required','login_changed',
  'login_check','login_check_unavailable','login_too_many','login_wait_minute','method_not_allowed','no_database','not_found','sign_in_unconfigured','too_large'];
// Settings > Account's codes (server/account-email.js and the Worker's checks before it).
export const ACCOUNT_CODES42=['account_email_unconfigured','account_own_sign_in','account_paused','account_too_many','code_invalid','email_auth_unconfigured','email_invalid','email_not_approved',
  'invalid_account_action','invalid_fields','not_found','method_not_allowed','cross_origin','json_required','too_large','invalid_json','no_database','signed_out'];
// Who made a change, as server/change-history.js codes it.
export const ACTORS42=[{code:'ai_connection'},{code:'via',name:'Σύνδεση'},{code:'api_key'},{code:'deleted_account'},{code:'deleted_coach',ref:'D4L8'},{code:'owner',name:'Κάπα'},{code:'you'},
  {code:'planning_coach'},{code:'coach',ref:'C7Q2'},{code:'coach_ref',ref:'C7Q2'},{code:'name',name:'Άννα'}];
const ATTRIBUTION42={ai_connection:'via AI connection',via:'via Σύνδεση',api_key:'via API key',deleted_account:'Deleted account',deleted_coach:'Deleted coach D4L8',owner:'Κάπα (owner)',you:'You',
  planning_coach:'you (planning coach)',coach:'coach C7Q2',coach_ref:'Coach C7Q2',name:'Άννα'};
// Keys: every action of the access event table, a replaced key, an action the app has no word for, and an app on this device.
const EVENTS42=[...['created','rights_changed','removed','recovery_revoked','coach_permission','coach_removed','ανέκδοτο'].map((action,i)=>({id:'e'+i,occurred_at:FIXTURE_NOW-(i+1)*DAY8,label:'Κλειδί',action,after_json:null})),
  {id:'e7',occurred_at:FIXTURE_NOW-8*DAY8,label:'Κλειδί',action:'created',after_json:'{"replaced":true}'},{id:'e8',occurred_at:FIXTURE_NOW-9*DAY8,label:DEVICE_APP,action:'removed',after_json:null,label_code:'device_app'}];
function keyHistory42(i18n) {
  const settings=settings8(i18n),page=model=>renderKeySettings(keyUIState({...KEY_MODEL,...model}),settings,{now:FIXTURE_NOW,i18n});
  return [page({events:EVENTS42,last_limit:{windows:1,at:FIXTURE_NOW-600000,name:'Removed key',name_code:'removed_key'}}),page({events:[],last_limit:{windows:3,at:FIXTURE_NOW-600000,name:DEVICE_APP,name_code:'device_app'}})].join('');
}
export function convertedPages42(i18n) {
  const words=i18n??english,base={request_id:'ι',csrf:'κ',timezone:'UTC',email:'άλφα@δοκιμή',now:APPROVAL_NOW,client_label:CLIENT9,client_host:'κλωντ.δοκιμή',redirect_host:'κλωντ.δοκιμή',scopes:['peakfade:read'],i18n};
  const notes={...logsFixture(),i18n,settings:{...logsFixture().settings,...(i18n?{locale:i18n.locale}:{})},coach_notes:ACTORS42.map((actor,i)=>({plan_id:'synthetic-plan',original_date:i?`2030-03-${String(i+10).padStart(2,'0')}`:null,text:'Σημείωση',attribution:ATTRIBUTION42[actor.code],actor,occurred_at:FIXTURE_NOW}))};
  return {
    // Every code app.js says (session.js), with the server's English; an unknown code and none show the message.
    'Server refusals':p([...Object.keys(ERROR_KEYS).map(code=>e(errorText(refusal(code),i18n))),e(errorText({code:'άγνωστο',message:'Σφάλμα'},i18n)),e(errorText({message:'Σφάλμα'},i18n))]),
    'Sign-in refusals':p([...LOGIN_CODES42.map(code=>e(loginRefusal({code,error:sent(code)},words))),e(loginRefusal({code:'άγνωστο',error:'Σφάλμα'},words)),e(loginRefusal({},words))]),
    'Approval page, errors and Your data':[renderConsent({error:OAUTH42,error_code:'oauth_consent_required',i18n}),renderConsent({error:UNAVAILABLE42,error_code:'oauth_request_unavailable',i18n}),
      renderConsent({error:'Σφάλμα',error_code:'άγνωστο',i18n}),renderConsent({...base,people:[{context:'self',label:'Your data'},{context:'coach:1',label:'Πελάτης'}],selected:['self','coach:1']}),
      consentDocument({error:OAUTH42,error_code:'oauth_consent_required',i18n})].join(''),
    'Keys, access history and limit line':keyHistory42(i18n),
    'Change history actors':p([...ACTORS42.map(actor=>e(actorName({actor,attribution:ATTRIBUTION42[actor.code]},words))),e(actorName({attribution:'Ψ'},words))])
      +notes.coach_notes.map(note=>renderCoachNote(notes,note.original_date?'occurrence':'plan',note.original_date?`synthetic-plan:${note.original_date}`:'synthetic-plan',{controls:false})).join(''),
  };
}
const OAUTH42='Open Peakfade and agree to the current terms and health data consent before connecting an AI service. No access was granted.';
const UNAVAILABLE42='The request is invalid, expired or unavailable. No access was granted.';
// The shared checks' refusals with the translator passed (each check once), and the refusals the Support page, Settings >
// Account and the consent screen show at run time.
export async function runtimeTexts42(i18n) {
  // A check that does not refuse leaves English on the page, so the pseudo-language check finds it.
  const said=[],refused=run=>{try{run();said.push('Not refused');}catch(error){said.push(error.message);}};
  const settings={timezone:'Europe/Copenhagen',time_format:'24'},twelve={...settings,time_format:'12'};
  // time.js parseLocal
  refused(()=>parseLocal('2026-02-31','02:30',settings,'reject',i18n));refused(()=>parseLocal('2026-03-10','25:00',settings,'reject',i18n));
  refused(()=>parseLocal('2026-03-10','14:30',twelve,'reject',i18n));refused(()=>parseLocal('2026-03-29','02:30',settings,'reject',i18n));refused(()=>parseLocal('2026-10-25','02:30',settings,'reject',i18n));
  // planner.js validatePlan, one refusal each, and expandPlan's window
  const plan={medication_id:'ozempic',rule:'interval',interval_days:7,start_date:'2030-03-14',local_time:'17:00',timezone:'UTC',end_date:null,max_count:null,dose:1,fold:'earlier',weekdays:[],dates:[],steps:[]};
  for(const change of [{extra:1},{medication_id:''},{rule:'x'},{start_date:'x'},{local_time:'x'},{timezone:'+01:00'},{timezone:'Mars/Base'},{dose:0},{max_count:0},{interval_days:91},{interval_days:null},{fold:'x'},
    {rule:'weekdays',interval_days:null,weekdays:[1,1]},{rule:'weekdays',interval_days:null,weekdays:[]},{rule:'single',interval_days:null,dates:['2030-03-01']},{rule:'single',interval_days:null,dates:[]},{steps:[{from_date:'2030-01-01',dose:1}]}])
    refused(()=>validatePlan({...plan,...change},i18n));
  refused(()=>expandPlan({...plan,id:'p'},0,Date.parse('2030-01-01'),[],i18n));
  // jab-flow.js jabTiming
  for(const [occurred_at,repeat,options,now] of [['x',null,{}],['2030-03-14T12:00:00.000Z',0,{}],['2030-03-14T12:00:00.000Z',null,{plan:true},Date.parse('2030-03-15')],['2199-12-30T12:00:00.000Z',5,{},Date.parse('2199-12-31')]])
    refused(()=>jabTiming({occurred_at},repeat,{timezone:'UTC',time_format:'24'},now??Date.parse('2030-03-15'),{...options,i18n}));
  // decimal.js supplyPrice
  refused(()=>supplyPrice('5',5,i18n));refused(()=>supplyPrice('x','EUR',i18n));refused(()=>supplyPrice('5','',i18n));
  // logs.js: the profile checks (87b) and the Logbook's own checks
  const logs={...logsFixture(),i18n};
  refused(()=>validateProfile({height_cm:99,goal_weight_kg:null},i18n));refused(()=>validateProfile({height_cm:null,goal_weight_kg:401},i18n));
  refused(()=>feetInchesToCm(5.5,0,i18n));refused(()=>feetInchesToCm(5,12,i18n));refused(()=>feetInchesToCm(3,3,i18n));refused(()=>feetInchesToCm(8,3,i18n));refused(()=>validateWeightStart('x',i18n));
  refused(()=>cycleGrid(logs,'semaglutide',{now:FIXTURE_NOW,count:0}));refused(()=>logPage(logs,{now:FIXTURE_NOW,filter:'x'}));refused(()=>logPage(logs,{now:FIXTURE_NOW,date:'x'}));
  refused(()=>logPage(logs,{now:FIXTURE_NOW,limit:0}));refused(()=>monthLogEntries(logs,'x',{now:FIXTURE_NOW}));
  // planner-ui.js canonicalTime. Round 5 part 2a (128f): planCarry no longer refuses a replace date whose midnight the
  // clocks skip (it starts at the first existing minute), so it has no refusal here.
  refused(()=>canonicalTime('14:30','12',i18n??english));
  // The Support page: the server's refusals by code, and the demo account's own one.
  const element=values=>({handlers:{},focus(){},addEventListener(type,run){this.handlers[type]=run;},async fire(type){return this.handlers[type]?.({preventDefault(){}});},...values});
  for(const error of [refusal('support_limited',429),refusal('support_reference_used',409),refusal('support_details_invalid'),Object.assign(new Error('The demo account cannot send support email.'),{status:403,code:'demo_restricted'})]){
    const draft={...newSupportDraft(),details:DETAILS9[0]},form=element({elements:{topic:{value:'bug'},message:{value:'Μήνυμα μήνυμα'},include_app_details:{checked:false}}});
    const controls={'#support-form':form,'#support-count':element(),'#support-error':element(),'[data-support-result]':element()};
    bindSupport({querySelector:selector=>controls[selector]??null},{state:draft,api:async()=>{throw error;},redraw(){},uuid:()=>'00000000-0000-4000-8000-000000000001',i18n});
    await form.fire('submit');said.push(draft.error);
  }
  // Settings > Account: the server's message for a requested code, and its refusals (each with the read-back sentence).
  const node=(values={})=>({handlers:{},textContent:'',dataset:{},addEventListener(type,run){this.handlers[type]=run;},append(){},focus(){},...values});
  const OldFormData=globalThis.FormData;
  globalThis.FormData=class{[Symbol.iterator](){return [][Symbol.iterator]();}};
  try {
    for(const answer of [{message:"If this address can be used, we've sent a code.",code:'code_requested'},...ACCOUNT_CODES42.map(code=>refusal(code)),Object.assign(new Error('The demo account email addresses cannot be changed.'),{status:403,code:'demo_restricted'})]){
      const errorRegion=node(),notes=[];
      const panel=node({querySelector:selector=>selector.startsWith('[data-account-error')?errorRegion:null,querySelectorAll:()=>[],ownerDocument:{createElement:()=>node()}});
      bindAccountEmail({querySelector:()=>panel},{api:async()=>{if(answer instanceof Error)throw answer;return answer;},reload:async note=>{notes.push(note);},current:()=>true,i18n});
      panel.handlers.submit({target:{closest:selector=>selector==='[data-account-form]'?{dataset:{accountForm:'change',accountAction:'request'},reportValidity:()=>true}:null},preventDefault(){},stopPropagation(){}});
      for(let i=0;i<4;i++)await new Promise(resolve=>setTimeout(resolve,0));
      said.push(...notes,errorRegion.textContent);
    }
  } finally {globalThis.FormData=OldFormData;}
  // The consent screen: its two refusals, through the app's errorText.
  for(const error of [refusal('consent_unticked'),refusal('consent_changed',409)]){
    const box={checked:true},button={disabled:false},message={textContent:''},form={elements:{terms:box,health:box},handlers:{},addEventListener(type,run){this.handlers[type]=run;},querySelector:selector=>selector==='[type="submit"]'?button:message};
    bindConsent({querySelector:selector=>selector==='#consent-form'?form:{addEventListener(){}}},{versions:{},api:async()=>{throw error;},accepted(){},signOut(){},deleteAccount(){},errorText:reason=>errorText(reason,i18n)});
    await form.handlers.submit({preventDefault(){}});said.push(message.textContent);
  }
  return said.map(text=>`<p>${e(text)}</p>`).join('');
}

// i18n-4-2b: the screens with their own error path, each driven at run time with the translator passed and a refusal the
// server sends with its code and English (as refusal() makes it): the Logbook forms and dialogs (logs-controller.js: a
// weight, an entry's time zone, a check-in's delete and quick save, an own effect's rename, link doses and delete data),
// Keys (a row's refusal, a reload, and a replaced key's client without a shared name), Coaching (a refusal, a reload and the
// delivery notice), Reminders (a refused change and a refused removal), Garmin and Intervals.icu (a refused disconnect), the
// medication form (its own PK check and the dialog's refusal), the due card, Wellness (the measurement API's words, the
// form's own four sentences and the form's refusal), the demo account's refusals by their demo_code, and the session
// client's refusals that are no sign-out (96: an address the private test has not approved; 95c: the shared view's).
import { bindDeleteDialog, saveOwnEffect } from '../public/lib/logs-controller.js';
import { medicationPayload } from '../public/lib/medication-ui.js';
import { DEMO_KEYS } from '../public/lib/session.js';
// The server's demo refusal, as the session client gives it (code demo_restricted and the screen's demo_code).
export const demoRefusal=demo=>Object.assign(new Error(english.t(DEMO_KEYS[demo])),{status:403,code:'demo_restricted',demo_code:demo});
export async function runtimeTexts42b(i18n) {
  const said=[],settle=async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setTimeout(resolve,0));};
  const shown=error=>errorText(error,i18n),old={document:globalThis.document,FormData:globalThis.FormData,confirm:globalThis.confirm};
  // The Logbook forms and dialogs, on stand-ins for the page (as runtimeTexts draws them).
  const data={...logsFixture(),i18n,effect_types:[...logsFixture().effect_types,{id:'own-1',name:'Ίδιο',active:1,builtin:0}]},error={textContent:''};
  const button={disabled:false,textContent:'',setAttribute(){},getAttribute:()=>'false',dataset:{},focus(){},scrollIntoView(){}};
  let values={},failure=null;
  const form={listeners:{},addEventListener(name,run){this.listeners[name]=run;},querySelectorAll:()=>[],querySelector:s=>s==='[name="timezone"]'?{focus(){}}:s.startsWith('[name=')?null:(s==='[role="alert"]'||s===':scope > [role="alert"]')?error:s==='[data-link-total]'?{innerHTML:''}:button};
  const dialog={showModal(){},close(){},addEventListener(){},querySelector:s=>s==='form'?form:button,querySelectorAll:()=>[]};
  const context={data,dialogRoot:{innerHTML:'',contains:()=>true,querySelector:()=>dialog},api:async()=>{if(failure)throw failure;return {};},load:async()=>{},message:text=>said.push(text),quickCheckInDraft:{}};
  try {
    Object.assign(globalThis,{document:{querySelector:()=>dialog},FormData:class{constructor(){this.entries=Object.entries(values);}[Symbol.iterator](){return this.entries[Symbol.iterator]();}},confirm:()=>true});
    failure=refusal('manual_weight_only');openLog('weight',null,context);values={date:'2030-03-14',time:'10:00',fold:'reject',weight:'80',notes:''};await form.listeners.submit({preventDefault(){}});said.push(error.textContent);
    failure=refusal('iana_time_zone');openEntryZone('weight',data.weights[0].id,context);values={date:'2030-03-14',time:'10:00',fold:'reject',timezone:'Europe/Copenhagen'};await form.listeners.submit({preventDefault(){}});said.push(error.textContent);
    failure=refusal('check_in_not_found',404);openLog('checkin',data.check_ins[0].id,context);await button.onclick();said.push(error.textContent);
    // A quick check-in refused: app.js shows the refusal (sessionUI.errorText).
    failure=refusal('check_in_changed',409);try{await logClick({dataset:{checkin:'feeling',rating:'Good'}},context);}catch(caught){said.push(shown(caught));}
    const ownError={textContent:''},own={dataset:{id:'own-1'},querySelectorAll:()=>[],querySelector:s=>s==='[role="alert"]'?ownError:{value:'Νέο'}};
    failure=refusal('builtin_effect');await saveOwnEffect(own,{data,api:context.api});said.push(ownError.textContent);
    // Link doses: one dose in the past, refused because it was linked meanwhile.
    const past={...data.jabs[0],id:'past-dose',vial_id:null,occurred_at:'2020-01-01T10:00:00.000Z'};
    form.querySelectorAll=selector=>selector==='[name="jab_ids"]'?[{checked:true,value:past.id,disabled:false}]:[];
    failure=refusal('dose_already_linked',409);openSupplyLink('synthetic-pen',{...context,data:{...data,jabs:[past]},canSubmit:()=>true});await form.listeners.submit({preventDefault(){}});said.push(error.textContent);form.querySelectorAll=()=>[];
    // Delete data: the demo account's refusal and the typed word's.
    const deleteError={textContent:''},input={value:'DELETE',addEventListener(){}},deleteForm={listeners:{},addEventListener(name,run){this.listeners[name]=run;},querySelector:s=>s==='[name="confirmation"]'?input:s==='[type="submit"]'?{disabled:false}:deleteError};
    for(const refused of [demoRefusal('demo_delete'),refusal('type_delete')]){
      bindDeleteDialog({querySelector:()=>deleteForm,querySelectorAll:()=>[],addEventListener(){}},{kind:'account',api:async()=>{throw refused;},onDeleted(){},i18n});
      await deleteForm.listeners.submit({preventDefault(){}});said.push(deleteError.textContent);
    }
    // Wellness: the form's refusal, its own four sentences, and the measurement API's words as the server sends them.
    let submit;const alert={textContent:''},wellnessForm={addEventListener:(type,run)=>{if(type==='submit')submit=run;},querySelector:selector=>selector==='[role="alert"]'?alert:{disabled:false}};
    const wellnessDialog={querySelector:selector=>selector==='form'?wellnessForm:{onclick:null},addEventListener(){},showModal(){},close(){}};
    values={date:'2026-11-10',value:'55'};
    openWellness('resting_hr',{data:{...signalsFixture(),i18n},dialogRoot:{innerHTML:'',contains:()=>true,querySelector:()=>wellnessDialog},api:async()=>{throw refusal('metric_invalid_metric_value',422);},load:async()=>{},message:text=>said.push(text)});
    await submit({preventDefault(){}});said.push(alert.textContent);
  } finally {Object.assign(globalThis,old);}
  for(const code of Object.keys(ERROR_KEYS).filter(code=>code.startsWith('metric_')))said.push(metricError(refusal(code,409),i18n));
  // Keys: a row's refusal, a reload, and a replaced key whose withdrawn client has no shared name.
  const keys=keyUIState({...KEY_MODEL,grants:[GRANTS[0]],available_people:[]});let keyFailure=null,reading=false,replaced=null;
  const keyControl=keyController({state:keys,redraw(){},i18n,api:async(path,method)=>{if(keyFailure&&(method||reading))throw keyFailure;return method==='POST'?replaced:keys.model;}});
  keyFailure=refusal('key_permissions');await keyControl.rights('k1','can_write',false);said.push(keys.rowErrors.k1);
  reading=true;keyFailure=refusal('key_owner_session',403);keys.uncertain=true;await keyControl.action('refresh');said.push(keys.error);reading=false;keyFailure=null;keys.uncertain=false;keys.error='';
  replaced={id:'k1',key:'κλειδί-9z2',dropped:[{context:'coach:2',label:'Coaching client',label_code:'coaching_client'},{context:'coach:3',label:'Πελάτης'}]};
  keyControl.replace('k1');await keyControl.action('confirm-replace');said.push(...keys.onceReplaced.dropped);
  // Coaching: a refusal, a reload, and the delivery notice of a saved invitation.
  const coach=coaching({links:[COACH_LINKS[0]],invites:[],following:[],invitations:[]});let coachReply={},coachFailure=null,coachReading=false;
  const coachApi=async(path,method)=>{if(coachFailure&&(method||coachReading))throw coachFailure;if(!method)return path==='coaches'?{invites:coach.invites,links:coach.links}:path==='coach-inbox'?{invitations:[]}:{following:[]};return coachReply;};
  const coachControl=coachController({state:coach,api:coachApi,redraw(){},i18n});
  coachFailure=refusal('coach_name_length');await coachControl.toggle('l1',true);said.push(coach.error);
  coachReading=true;coachFailure=refusal('relationship_self');await coachControl.action('refresh','');said.push(coach.error);coachReading=false;coachFailure=null;
  coachReply={email_state:'failed',delivery_notice:sent('email_delivery_unavailable'),delivery_notice_code:'email_delivery_unavailable'};await coachControl.toggle('l1',false);said.push(coach.notice);
  // Reminders: a refused change (the demo account's channel and the lead time) and a refused removal on another device.
  let reminderFailure=null;
  const reminders=reminderData(i18n,{prefs:{enabled:1,channel:'push'},devices:PUSH_DEVICES.slice(0,2)}),page=new MiniDocument(renderReminders(reminders,{now:FIXTURE_NOW}));
  bindReminders(page,{data:reminders,api:async(path,method,body)=>{if(reminderFailure)throw reminderFailure;return path==='reminders'?{preferences:body}:{};},reload:async()=>{},scope:{document:page},now:()=>FIXTURE_NOW});
  const again=page.querySelector('[name="again"]');
  for(const refused of [refusal('reminder_lead'),demoRefusal('demo_push_only')]){reminderFailure=refused;again.checked=!again.checked;again.dispatchEvent(new MiniEvent('change'));await settle();said.push(page.querySelector('[data-reminder-error="again"]').textContent);}
  reminderFailure=refusal('method_not_allowed',405);page.querySelector('[data-reminder-remove]').onclick();await settle();said.push(page.querySelector('[data-push-device]').querySelector('[role="alert"]').textContent);reminderFailure=null;
  // Garmin and Intervals.icu: a refused disconnect. Garmin is given the app's errorText, as app.js gives it.
  for(const [name,bind,draw,state,code] of [['garmin',bindGarmin,renderGarminSettings,garminData(i18n,GARMIN_ACTIVE),'garmin_changed'],['intervals',bindIntervals,renderIntervalsSettings,intervalsData(i18n,INTERVALS_ACTIVE),'intervals_changed']]){
    const host=new MiniDocument(draw(state,{now:FIXTURE_NOW})),ui={};
    bind(host,{data:state,api:async()=>{throw refusal(code,409);},reload:async()=>{},state:ui,errorText:shown});
    host.querySelector(`[data-${name}-disconnect]`).dispatchEvent(new MiniEvent('click'));host.querySelector(`[data-${name}-confirm-disconnect]`).dispatchEvent(new MiniEvent('click'));await settle();said.push(ui.error);
  }
  // The medication form: its own check of the level fields (engine.js), and the dialog's refusal from the server.
  try{medicationPayload({name:'Ψ',route:'Injection',halfLife:'1',tmax:'5',F:'1'},i18n??english);}catch(caught){said.push(caught.message);}
  try {
    globalThis.FormData=MiniFormData;
    const host=new MiniDocument('<select name="medication_id"></select><div id="dialogs"></div>');
    openMedicationDialog({data:{...logsFixture(),i18n},select:host.querySelector('select'),dialogRoot:host.querySelector('#dialogs'),api:async()=>{throw refusal('route_in_use',409);}});
    const medicine=host.querySelector('#medication-dialog form');medicine.dispatchEvent(new MiniEvent('submit',{bubbles:true,cancelable:true}));await settle();said.push(medicine.querySelector('[role="alert"]').textContent);
  } finally {Object.assign(globalThis,old);}
  // The due card: an answer refused by the server.
  const due={...dueFixture('pill'),i18n},o=dueOccurrences(due,FIXTURE_NOW)[0];
  const dueControl=createDueController({getData:()=>due,api:async()=>{throw refusal('occurrence_linked',409);},refresh:async()=>{},openJab(){},changed(){},now:()=>FIXTURE_NOW});
  await dueControl.answer(o.id,'skip');said.push(dueControl.state.error);
  // The demo account's refusals, each by its demo_code.
  for(const demo of Object.keys(DEMO_KEYS))said.push(shown(demoRefusal(demo)));
  // The session client: 96's refusal and the shared view's (95c) reach the screen as refusals, not as a sign-out.
  const json=(body,status)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
  for(const [body,status] of [[{error:sent('email_not_approved'),code:'email_not_approved'},403],[{error:sent('COACH_CONTEXT_UNAVAILABLE'),code:'COACH_CONTEXT_UNAVAILABLE'},404],[{error:sent('relationship_changed'),code:'relationship_changed'},409]]){
    const client=createApiClient({fetch:async()=>json(body,status),i18n});
    try{await client.api('account-email/change','POST',{action:'request'});}catch(caught){said.push(shown(caught));}
  }
  return said.map(text=>`<p>${e(text)}</p>`).join('');
}
