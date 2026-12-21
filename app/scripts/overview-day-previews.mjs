import { DEFAULT_SITES } from '../public/lib/catalog.js';
import { defaultEffects } from '../public/lib/logs.js';
// dose-catalog-1: the catalog as the Worker sends it with the combination switch off (fixtures.mjs).
import { RELEASED_SUBSTANCES as SUBSTANCES, RELEASED_MEDICATIONS as MEDICATIONS } from './fixtures.mjs';
import { addDays } from '../public/lib/planner.js';
import { shell, renderHome, renderJabs } from '../public/lib/render.js';
import { renderDayView } from '../public/lib/day-view.js';
import * as coachView from '../public/lib/coach-view.js';
import { coachFixture } from './coach-fixtures.mjs';
import { garminValues } from './garmin-fixtures.mjs';
import { writeReviewPages } from './weight-source-previews.mjs';

// overview-day-1 (405c, 407a, 410a, 411a), step 1 review pages. Made-up data in
// Europe/Copenhagen (CEST until Sun 25 Oct 2026, then CET). 2026 is used so every date
// falls on the weekday named: Sat 21 Nov, Thu 26 Nov, Fri 27 Nov, Tue 1 Dec, Sat 5 Dec.
// A weekly Mounjaro (tirzepatide) plan on Saturdays at 09:00 from Sat 3 Oct 2026,
// 2.5 mg, then 5 mg from Sat 31 Oct; every dose up to Sat 21 Nov is logged at 09:10
// and linked to its slot. Seen on Fri 27 Nov 2026 at 18:30: day 6 since the dose, Low.
const ZONE='Europe/Copenhagen';
const at=(day,time)=>new Date(Date.parse(`${day}T${time}:00${day<'2026-10-25'?'+02:00':'+01:00'}`)).toISOString();
export const OVERVIEW_DAY_NOW=Date.parse('2026-11-27T18:30:00+01:00');
// overview-day-2 (430a, 431a, 432a) adds 10 and 11 and regenerates 01 to 04.
// overview-day-3 (434a, phone order) adds 12 and regenerates 01 and 02.
export const OVERVIEW_DAY_PAGES=['01-overview-weekly-phone','02-overview-personal-narrow-dark','03-overview-desktop','04-overview-usage-only-desktop-dark','05-day-view-today-phone','06-day-view-past-desktop-dark','07-day-view-future-phone-dark','08-day-view-coach-watch-phone','09-doses-side-effects-link-phone','10-overview-desktop-watch-tip','11-overview-desktop-tip-only-dark','12-overview-no-phase-card-phone'];
const SATURDAYS=['2026-10-03','2026-10-10','2026-10-17','2026-10-24','2026-10-31','2026-11-07','2026-11-14','2026-11-21'];
const FRIDAYS=SATURDAYS.map(day=>addDays(day,-1)).concat('2026-11-27');
const checkIn=(id,day,time,values)=>({id,occurred_at:at(day,time),local_date:day,timezone:ZONE,feeling:null,hunger:null,cravings:null,readiness:null,quick:0,time_not_set:0,first_saved_at:at(day,time),created_at:at(day,time),updated_at:at(day,time),...values});
const effect=(id,day,time,effectId,type,severity,notes='')=>({id,occurred_at:at(day,time),timezone:ZONE,effect_id:effectId,type,severity,notes});
const weight=(id,day,time,kg,notes='')=>({id,occurred_at:at(day,time),timezone:ZONE,kg,date_only:0,source:'manual',notes});
export function overviewDayFixture({weekday='saturday'}={}) {
  const friday=weekday==='friday',days=friday?FRIDAYS.slice(0,-1):SATURDAYS,time=friday?'17:00':'09:00',logged=friday?'17:10':'09:10';
  const sites=DEFAULT_SITES.map((name,i)=>({id:`site-${i+1}`,name,position:i,active:1}));
  const plan={id:'sample-weekly',active:1,medication_id:'mounjaro',substance_id:'tirzepatide',custom_id:null,rule:'interval',interval_days:7,local_time:time,timezone:ZONE,start_date:days[0],end_date:null,max_count:null,
    dose:2.5,weekdays:[],dates:[],steps:[{from_date:friday?'2026-10-30':'2026-10-31',dose:5}],fold:'earlier',valid_from_at:null,valid_until_at:null,replaces_id:null};
  const jabs=days.map((day,i)=>({id:`sample-dose-${day}`,user_id:'synthetic-review',occurred_at:at(day,logged),timezone:ZONE,substance_id:'tirzepatide',brand_id:'mounjaro',custom_id:null,dose:day>=plan.steps[0].from_date?5:2.5,site_id:sites[i%6].id,pain:i%3?'None':'Mild',notes:'',vial_id:null})).reverse();
  return {settings:{timezone:ZONE,time_format:'24',weight_unit:'kg',height_cm:172,goal_weight_kg:75},sites,jabs,
    substances:SUBSTANCES.map(s=>({...s,defaults:{halfLife:s.halfLife,tmax:s.tmax,F:s.F}})),choices:MEDICATIONS,
    plans:[plan],occurrence_overrides:days.map(day=>({plan_id:plan.id,original_date:day,scheduled_at:null,status:'done',logged_jab_id:`sample-dose-${day}`})),phase_text_overrides:[],
    effect_types:defaultEffects(),feelings:[],daily_appetite:[],vials:[],coach_notes:[],
    weights:[weight('sample-weight-1031','2026-10-31','07:30',84.0),weight('sample-weight-1114','2026-11-14','07:25',83.1),weight('sample-weight-1121','2026-11-21','07:30',82.6),weight('sample-weight-1125','2026-11-25','07:20',82.3),weight('sample-weight-1127','2026-11-27','07:15',82.1,'Before breakfast')].reverse(),
    side_effects:[effect('sample-effect-1122','2026-11-22','14:00','effect-1','Nausea',1)],
    check_ins:[checkIn('sample-checkin-1122','2026-11-22','20:10',{feeling:'OK',hunger:'some'}),checkIn('sample-checkin-1126','2026-11-26','19:00',{feeling:'Good'}),checkIn('sample-checkin-1127','2026-11-27','08:05',{feeling:'Good',hunger:'none',cravings:'some',readiness:'high'})]};
}
// 02: nausea on day 6 after 3 of the 7 completed doses (the own pattern line) and
// constipation yesterday, Thu 26 Nov (the Tip that reacts to it).
export function personalFixture() {
  const data=overviewDayFixture();
  data.side_effects.push(...['2026-10-30','2026-11-13','2026-11-20'].map(day=>effect(`sample-nausea-${day}`,day,'19:30','effect-1','Nausea',1)),effect('sample-effect-1126','2026-11-26','21:00','effect-4','Constipation',1));
  data.side_effects.sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at));
  return data;
}
// 432a and the measurements: the own pattern only (Watch), or yesterday's constipation only (Tip).
export function watchOnlyFixture() {
  const data=personalFixture();data.side_effects=data.side_effects.filter(e=>e.id!=='sample-effect-1126');
  return data;
}
export function tipOnlyFixture() {
  const data=personalFixture();data.side_effects=data.side_effects.filter(e=>!e.id.startsWith('sample-nausea-'));
  return data;
}
// 04: a daily Metformin tablet (custom, by mouth, no level estimate) at 20:00 from
// Sun 1 Nov, logged at 20:05, beside the weekly Mounjaro. Tue 24 Nov was skipped,
// Thu 26 Nov is not logged (so the 404a due card asks about it, as the app does)
// and tonight's 20:00 tablet is still planned: every Plan calendar mark is in the row.
export function usageFixture() {
  const data=overviewDayFixture(),pill={id:'custom-metformin',name:'Metformin',route:'By mouth',custom:true,halfLife:null,tmax:null,F:null,source:'Usage only, no level estimate',warning:''};
  data.substances.push(pill);data.choices=[...data.choices,{id:pill.id,name:pill.name,substance_id:pill.id,route:pill.route,custom:true}];
  data.plans.push({...data.plans[0],id:'sample-daily-pill',medication_id:pill.id,substance_id:null,custom_id:pill.id,interval_days:1,local_time:'20:00',start_date:'2026-11-01',dose:500,steps:[]});
  const taken=[];for(let day='2026-11-01';day<'2026-11-27';day=addDays(day,1))if(!['2026-11-24','2026-11-26'].includes(day))taken.push(day);
  data.jabs.push(...taken.map(day=>({id:`sample-pill-${day}`,user_id:'synthetic-review',occurred_at:at(day,'20:05'),timezone:ZONE,substance_id:null,brand_id:null,custom_id:pill.id,dose:500,site_id:null,pain:null,notes:'',vial_id:null})));
  data.jabs.sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at));
  data.occurrence_overrides.push(...taken.map(day=>({plan_id:'sample-daily-pill',original_date:day,scheduled_at:null,status:'done',logged_jab_id:`sample-pill-${day}`})),
    {plan_id:'sample-daily-pill',original_date:'2026-11-24',scheduled_at:null,status:'skipped',logged_jab_id:null});
  return data;
}
// 12 (434a): only the daily Metformin of 04, no level medicine, so no phase card.
export function noPhaseCardFixture() {
  const data=usageFixture();
  data.jabs=data.jabs.filter(j=>j.custom_id);data.plans=data.plans.filter(p=>p.custom_id);
  data.occurrence_overrides=data.occurrence_overrides.filter(o=>o.plan_id==='sample-daily-pill');
  return data;
}
// Garmin connected: sleep, HRV and resting heart rate every day up to today (the
// same synthetic shapes as the Garmin review pages), with the Garmin attribution.
function withGarmin(data) {
  const values=garminValues({from:'2026-10-28',to:'2026-11-27'}).filter(row=>row.metric!=='weight');
  return {...data,garmin_enabled:true,metric_sources:[{id:'garmin',kind:'provider',label:'Garmin',hrv_type:'RMSSD',created_at:Date.parse('2026-10-27T09:12:00Z')}],metric_preferences:[],daily_metric_values:values,garmin_cycles:[],garmin_cycle_days:[],garmin_pregnancy:null};
}
// 05: the Friday plan seen at 17:05, five minutes after today's 17:00 dose was due.
export const TODAY_NOW=Date.parse('2026-11-27T17:05:00+01:00');
// 06 and 08: Sat 21 Nov, a dose day, with the dose, a side effect, a check-in and a weight.
const PAST_DAY='2026-11-21';
function pastDayFixture() {
  const data=withGarmin(overviewDayFixture());
  data.side_effects.push(effect('sample-effect-1121','2026-11-21','20:15','effect-12','Injection site reaction',1,'Small red patch, gone by bedtime.'));
  data.check_ins.push(checkIn('sample-checkin-1121','2026-11-21','21:00',{feeling:'OK',hunger:'none',cravings:'none',readiness:'ok'}));
  return data;
}
const caption=(theme,width,text)=>`<div class="preview-caption">Synthetic preview · ${theme==='dark'?'Dark':'Light'} theme · ${width} px · ${text}</div>`;
const scene=(page,dialog)=>`<div class="preview-scene">${page}<div class="static-overlay">${dialog}</div></div>`;
const heading=title=>`<header class="page-heading"><h1>${title}</h1></header>`;
const chart=width=>width<=760?width-40:1136;
// The second dialog on one page gets its own ids; the shared look follows the class.
const secondDialog=html=>html.replace('id="day-view"','id="day-view-second"').replaceAll('day-view-title','day-view-second-title');
export function overviewDayPages() {
  const now=OVERVIEW_DAY_NOW,leanPhone=overviewDayFixture(),personal=personalFixture(),usage=usageFixture();
  const today=withGarmin(overviewDayFixture({weekday:'friday'})),past=pastDayFixture();
  const links=coachFixture().following,row=links.find(r=>r.picker_code==='K4P8');
  const coach={...past,view_context:{id:'coach:'+row.id,shared_name:row.shared_name,coach_rename:row.coach_rename,picker_code:row.picker_code,role:'watch',link_version:1,subject_revision:0,checked_at:now}};
  const watch=coachView.readOnlyMarkup(renderDayView(coach,PAST_DAY,{now,staticOpen:true}),false).replace('<div class="dialog-heading">',coachView.banner(coach.view_context)+'<div class="dialog-heading">');
  const future=renderDayView(leanPhone,'2026-12-05',{now,staticOpen:true}),empty=secondDialog(renderDayView(leanPhone,'2026-12-01',{now,staticOpen:true}));
  return [
    [OVERVIEW_DAY_PAGES[0],390,'light',caption('light',390,'Fri 27 Nov 2026, 18:30 · Weekly Mounjaro, day 6, Low · No own pattern and no side effect in the last 2 days: no Watch or Tip · Phone order: Now, phase card, check-in, Last 7 days')+shell(renderHome(leanPhone,{now,chartWidth:chart(390)}),'home')],
    [OVERVIEW_DAY_PAGES[1],360,'dark',caption('dark',360,'Fri 27 Nov 2026, 18:30 · Nausea on day 6 after 3 of 7 doses; constipation logged Thu 26 Nov at 21:00 · Phone order: Now, phase card, check-in, Last 7 days')+shell(renderHome(personal,{now,chartWidth:chart(360)}),'home')],
    [OVERVIEW_DAY_PAGES[2],1440,'light',caption('light',1440,'Fri 27 Nov 2026, 18:30 · Laptop columns: Now and check-in left; phase card and Last 7 days right · No Watch or Tip: All phases open')+shell(renderHome(leanPhone,{now,chartWidth:chart(1440)}),'home')],
    [OVERVIEW_DAY_PAGES[3],1440,'dark',caption('dark',1440,'Fri 27 Nov 2026, 18:30 · Daily Metformin at 20:00 (usage only) beside weekly Mounjaro; Tue 24 Nov skipped, Thu 26 Nov not logged')+shell(renderHome(usage,{now,chartWidth:chart(1440)}),'home')],
    [OVERVIEW_DAY_PAGES[4],390,'light',caption('light',390,'Fri 27 Nov 2026, 17:05 · Today, opened from Last 7 days; the 17:00 dose is not logged yet')+scene(shell(heading('Overview'),'home'),renderDayView(today,'2026-11-27',{now:TODAY_NOW,staticOpen:true}))],
    [OVERVIEW_DAY_PAGES[5],1440,'dark',caption('dark',1440,'Fri 27 Nov 2026, 18:30 · Sat 21 Nov, opened from Recap')+scene(shell(heading('Recap'),'recap'),renderDayView(past,PAST_DAY,{now,staticOpen:true}))],
    [OVERVIEW_DAY_PAGES[6],390,'dark',caption('dark',390,'Fri 27 Nov 2026, 18:30 · Sat 5 Dec with one planned dose, then Tue 1 Dec with nothing planned')+scene(shell(heading('Plan'),'plan'),`<div class="preview-jab-states">${future}${empty}</div>`)],
    [OVERVIEW_DAY_PAGES[7],390,'light',caption('light',390,'Fri 27 Nov 2026, 18:30 · Sat 21 Nov as a Read only coach sees it')+scene(coachView.followedShell(shell(heading('Recap'),'recap'),coach.view_context,links),watch)],
    [OVERVIEW_DAY_PAGES[8],390,'light',caption('light',390,'Fri 27 Nov 2026, 18:30 · Doses page, Side effects panel')+shell(renderJabs(personal,{now}),'jabs')],
    [OVERVIEW_DAY_PAGES[9],1440,'light',caption('light',1440,'Fri 27 Nov 2026, 18:30 · Watch (nausea on day 6 after 3 of 7 doses) and Tip (constipation yesterday): All phases folded')+shell(renderHome(personal,{now,chartWidth:chart(1440)}),'home')],
    [OVERVIEW_DAY_PAGES[10],1440,'dark',caption('dark',1440,'Fri 27 Nov 2026, 18:30 · Tip only, with its reason (constipation logged Thu 26 Nov at 21:00): All phases folded')+shell(renderHome(tipOnlyFixture(),{now,chartWidth:chart(1440)}),'home')],
    [OVERVIEW_DAY_PAGES[11],390,'light',caption('light',390,'Fri 27 Nov 2026, 18:30 · Only a daily Metformin at 20:00 (usage only, no level estimate), so no phase card · Phone order: Now, check-in, Last 7 days')+shell(renderHome(noPhaseCardFixture(),{now,chartWidth:chart(390)}),'home')],
  ];
}
export function buildOverviewDayPreviews(css,captureCss) {
  writeReviewPages(new URL('../../previews/',import.meta.url),overviewDayPages(),css,captureCss);
  for(const name of OVERVIEW_DAY_PAGES)console.log(`Generated previews/${name}.html`);
}
