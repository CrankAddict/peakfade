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
  };
}
