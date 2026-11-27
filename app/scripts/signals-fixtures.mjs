import { writeFileSync } from 'node:fs';
import { shell,renderHome } from '../public/lib/render.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderWellness } from '../public/lib/wellness.js';
import { followedShell } from '../public/lib/coach-view.js';
import { addDays } from '../public/lib/planner.js';
import { recapFixture } from './recap-fixtures.mjs';
import { formatReviewPreview,signalCss } from './preview-format.mjs';

// Wellness signals 1: synthetic person in Copenhagen, Thursday 19 Nov 2026.
// Weekly injection on Fridays (0.5 mg, then 1 mg from 13 Nov) and a daily tablet.
export const SIGNALS_NOW=Date.parse('2026-11-19T20:00:00Z');
// Wellness signals 1c adds a new source without a 7-day normal yet (start) and a
// run of more than 2 days (run); each opens the day dialog over its week.
const kinds=['recap-week','recap-month','day','wellness','sdnn','coach','start','run'];
export const SIGNAL_DIALOG_DAYS=Object.freeze({day:'2026-11-18',start:'2026-11-17',run:'2026-11-18'});
export const SIGNAL_VARIANTS=Object.freeze(kinds.flatMap(kind=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({name:`signals-${kind}-${width}-${theme}`,kind,width,theme})))));
const WAVE={hrv:[0,2,-2,1,-1,3,-3],resting_hr:[0,1,-1,0,1,-1,0],sleep_hours:[0,0.2,-0.1,0.1,-0.2,0.15,-0.05]};
// The reviewed week: green, amber, red and unavailable cells, and repeated short sleep 16-18 Nov.
const WEEK={'2026-11-14':{hrv:47,resting_hr:60},'2026-11-15':{hrv:44,resting_hr:61},'2026-11-16':{sleep_hours:6.6,hrv:50,resting_hr:58},
  '2026-11-17':{sleep_hours:6.5,hrv:40,resting_hr:63},'2026-11-18':{sleep_hours:6.3,hrv:32,resting_hr:66},'2026-11-19':{sleep_hours:4.6,hrv:270,resting_hr:null}};
// HRV and resting HR well off their 7-day normal on 16, 17 and 18 Nov; RI below 0.7 on those three days.
const RUN={'2026-11-16':{hrv:31,resting_hr:68},'2026-11-17':{hrv:30,resting_hr:69},'2026-11-18':{hrv:30,resting_hr:69,sleep_hours:6.4}};
// A new Garmin source from Monday 16 Nov: one, two, then three and four values in the window.
const START={'2026-11-16':{sleep_hours:7.4,hrv:52,resting_hr:57},'2026-11-17':{sleep_hours:6.8,hrv:50,resting_hr:58},'2026-11-18':{sleep_hours:7.2,hrv:47,resting_hr:60},'2026-11-19':{sleep_hours:7.5,hrv:49,resting_hr:58}};
// Body status 1: the full week of Monday 9 Nov with every level. 9 Nov Good; 10 Nov
// Good with one amber; 11 Nov Watch (two amber); 12 Nov Watch (one red); 13 Nov Strain
// decided by the Recovery Index below 0.6; 14 Nov limited data (sleep only); 15 Nov no
// status (only an HRV value outside 10 to 250 ms).
const BODY={'2026-11-09':{sleep_hours:7.5},'2026-11-10':{sleep_hours:6.5},'2026-11-11':{sleep_hours:6.4,resting_hr:62},'2026-11-12':{hrv:38},'2026-11-13':{hrv:26,resting_hr:70},
  '2026-11-14':{sleep_hours:7.5,hrv:null,resting_hr:null},'2026-11-15':{sleep_hours:null,hrv:270,resting_hr:null}};
// Body status 5 (149a): a new source from Monday 16 Nov whose first HRV arrives on 17 Nov,
// as on Daniel's live account: 16 Nov resting HR 1 (Pending), 17 Nov HRV 1 and resting HR 2
// with sleep under 7 h (Pending, Section 11 go), 18 Nov HRV 2 (Pending), 19 Nov Good.
const PENDING={'2026-11-16':{sleep_hours:7.4,hrv:null,resting_hr:57},'2026-11-17':{sleep_hours:6.8,hrv:50,resting_hr:58},'2026-11-18':{sleep_hours:7.2,hrv:47,resting_hr:60},'2026-11-19':{sleep_hours:7.5,hrv:49,resting_hr:58}};
export const PENDING_DAY='2026-11-17';
// Body status 6 (153b): the same new source without any sleep value. 16 Nov HRV 1 and resting HR 1,
// 17 Nov 2 and 2: every readiness signal is unavailable, so Pending replaces no result; from
// 18 Nov both normals exist and the day has a result.
const PENDING_ONLY={'2026-11-16':{sleep_hours:null,hrv:52,resting_hr:57},'2026-11-17':{sleep_hours:null,hrv:50,resting_hr:58},'2026-11-18':{sleep_hours:null,hrv:47,resting_hr:60},'2026-11-19':{sleep_hours:null,hrv:49,resting_hr:58}};
export const PENDING_ONLY_DAY='2026-11-16';
export const BODY_STATUS_WEEK='2026-11-09';
export const BODY_STATUS_DIALOG_DAYS=Object.freeze({good:'2026-11-09',watch:'2026-11-11','strain-ri':'2026-11-13',limited:'2026-11-14',none:'2026-11-15'});
export const BODY_STATUS_VARIANTS=Object.freeze(['good','watch','strain-ri','limited','none','grid'].flatMap(kind=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({name:`body-status-${kind}-${width}-${theme}`,kind,width,theme})))));
// Body status 3 (142a): today's Body status line on Overview. Good (run, 19 Nov), Watch (one red,
// 19 Nov), Strain (two red and an amber, 18 Nov, the longest reason line), no result (15 Nov:
// only an HRV value outside 10 to 250 ms) and Garmin-derived (19 Nov, Garmin values, manual weights).
export const OVERVIEW_BODY_STATUS_STATES=Object.freeze({good:{fixture:'run',now:SIGNALS_NOW},watch:{fixture:'recap-week',now:SIGNALS_NOW},strain:{fixture:'recap-week',now:SIGNALS_NOW-86400000},
  none:{fixture:'body',now:Date.parse('2026-11-15T20:00:00Z')},garmin:{fixture:'body',now:SIGNALS_NOW,garmin:true},
  // Body status 5: Pending on 17 Nov (HRV 1, resting HR 2), also at 360 and 364 px.
  pending:{fixture:'pending',now:Date.parse('2026-11-17T20:00:00Z')},
  // Body status 6 (153b): a building-only day, 16 Nov (HRV 1, resting HR 1, no sleep), at 390 px.
  'pending-only':{fixture:'pending-only',now:Date.parse('2026-11-16T20:00:00Z')},
  // Body status 7 (160a): P1 with three items on 17 Nov; Overview shows only the first, the
  // longest Overview reason ("HRV and resting HR together off normal, 2 days in a row.").
  'first-item':{fixture:'run',now:Date.parse('2026-11-17T20:00:00Z')}});
export const OVERVIEW_BODY_STATUS_VARIANTS=Object.freeze(Object.keys(OVERVIEW_BODY_STATUS_STATES).flatMap(state=>(state==='pending-only'?[390]:state==='first-item'?[360,390,1440]:['strain','pending'].includes(state)?[360,364,390,1440]:[390,1440]).flatMap(width=>['light','dark'].map(theme=>({name:`overview-body-status-${state}-${width}-${theme}`,state,width,theme})))));
export function overviewBodyStatusFixture(state){
  const {fixture,now,garmin}=OVERVIEW_BODY_STATUS_STATES[state],data=signalsFixture(fixture);
  if(garmin){data.garmin_enabled=true;for(const row of data.daily_metric_values)Object.assign(row,{source_id:'garmin',source_kind:'provider',source_label:'Garmin'});data.metric_sources=[{id:'garmin',kind:'provider',label:'Garmin',hrv_type:'RMSSD',created_at:SIGNALS_NOW-60*86400000}];}
  return {data,now};
}
export function renderOverviewBodyStatusPreview({state,width}){
  const {data,now}=overviewBodyStatusFixture(state);
  return shell(renderHome(data,{now,chartWidth:width<=760?width-40:1136}),'home').replace(/<(\/?)form\b/g,'<$1div').replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
}
// Body status 2: the phone grids where a cell word broke mid-word, Recap and Wellness, week and month.
export const BODY_STATUS_NARROW_VARIANTS=Object.freeze(['recap','wellness'].flatMap(page=>['week','month'].flatMap(period=>[360,364,390].flatMap(width=>['light','dark'].map(theme=>({name:`body-status-narrow-${page}-${period}-${width}-${theme}`,kind:'narrow',page,period,width,theme}))))));
export function signalsFixture(kind='recap-week'){
  const data=recapFixture('empty'),sdnn=kind==='sdnn',zone='Europe/Copenhagen',week=kind==='run'?RUN:kind==='start'?START:kind==='pending'?PENDING:kind==='pending-only'?PENDING_ONLY:kind==='body'?BODY:WEEK;
  data.api_enabled=true;data.plans=[];data.occurrence_overrides=[];
  const source=sdnn?{id:'key:watch',kind:'api_key',label:'Apple Health',hrv_type:'SDNN'}:['start','pending','pending-only'].includes(kind)?{id:'key:garmin',kind:'api_key',label:'Garmin',hrv_type:'RMSSD'}:{id:'key:ring',kind:'api_key',label:'Ring',hrv_type:'RMSSD'};
  data.metric_sources=[{...source,created_at:SIGNALS_NOW-60*86400000}];data.metric_preferences=[];data.daily_metric_values=[];
  for(let i=0,day='2026-10-10';day<='2026-11-19';i++,day=addDays(day,1)){
    if(kind==='start'&&!START[day]||kind==='pending'&&!PENDING[day]||kind==='pending-only'&&!PENDING_ONLY[day])continue;
    for(const [metric,base,unit] of [['sleep_hours',7.3,'h'],['hrv',sdnn?56:50,'ms'],['resting_hr',58,'bpm']]){
      let value=Math.round((base+WAVE[metric][i%7])*100)/100;
      if(week[day]&&Object.hasOwn(week[day],metric))value=week[day][metric]===null?null:metric==='hrv'&&sdnn&&week[day].hrv<250?week[day].hrv+6:week[day][metric];
      if(value===null||metric==='sleep_hours'&&day==='2026-10-12'||metric==='hrv'&&day==='2026-11-12'&&kind!=='run'&&kind!=='body')continue;
      data.daily_metric_values.push({id:`${day}-${metric}`,source_id:source.id,source_kind:'api_key',source_label:source.label,metric,local_date:day,timezone:zone,observed_at:null,value,unit,original_value:value,original_unit:unit,
        hrv_type:metric==='hrv'?source.hrv_type:null,scale_max:null,created_at:SIGNALS_NOW,updated_at:SIGNALS_NOW});
    }
  }
  const weekly=data.choices[0],pill=data.choices[2];
  data.jabs=[];
  for(const [day,dose] of [['2026-10-16',0.5],['2026-10-23',0.5],['2026-10-30',0.5],['2026-11-06',0.5],['2026-11-13',1]])data.jabs.push({id:'weekly-'+day,occurred_at:day+'T07:30:00Z',substance_id:weekly.substance_id,brand_id:weekly.id,dose,timezone:zone,notes:'',site_id:data.sites[0]?.id});
  for(let day='2026-10-20';day<='2026-11-19';day=addDays(day,1))data.jabs.push({id:'pill-'+day,occurred_at:day+'T06:45:00Z',substance_id:pill.substance_id,brand_id:pill.id,dose:3,timezone:zone,notes:'',site_id:null});
  data.jabs.sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at));
  data.check_ins=['2026-11-16','2026-11-17','2026-11-18','2026-11-19'].map((day,i)=>({id:'signals-checkin-'+i,occurred_at:day+'T07:00:00Z',local_date:day,timezone:zone,time_not_set:0,feeling:['Good','OK','OK','Poor'][i],hunger:'some',cravings:'none',readiness:['high','ok','ok','low'][i],first_saved_at:day+'T07:00:00Z',quick:0}));
  data.weights=[{id:'signals-w1',occurred_at:'2026-11-09T07:00:00Z',kg:82.4,timezone:zone,source:'manual',notes:'',date_only:0},{id:'signals-w2',occurred_at:'2026-11-16T07:00:00Z',kg:81.9,timezone:zone,source:'manual',notes:'',date_only:0}];
  data.wellness_values=[];
  if(kind==='coach')data.view_context={id:'coach:00000000-0000-4000-8000-000000000019',shared_name:'Alex',coach_rename:null,picker_code:'S1G9',role:'watch',link_version:1,subject_revision:1,checked_at:SIGNALS_NOW};
  return data;
}
export function renderSignalPreview({kind}){
  const data=signalsFixture(kind),options={now:SIGNALS_NOW,period:kind==='recap-month'?'month':'week',anchor:''};
  const tab=kind==='wellness'?'wellness':'recap';
  let body=shell(kind==='wellness'?renderWellness(data,{...options,periodNow:SIGNALS_NOW}):renderRecap(data,options),tab);
  if(data.view_context)body=followedShell(body,data.view_context,[]);
  if(SIGNAL_DIALOG_DAYS[kind])body=`<div class="preview-scene">${body}<div class="static-overlay">${renderDayView(data,SIGNAL_DIALOG_DAYS[kind],{...options,staticOpen:true})}</div></div>`;
  return body.replace(/<(\/?)form\b/g,'<$1div').replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
}
// Body status 1: day dialogs over the Recap week, and the Wellness grid week.
export function renderBodyStatusPreview({kind,page,period='week'}){
  const data=signalsFixture('body'),options={now:SIGNALS_NOW,period,anchor:BODY_STATUS_WEEK},grid=kind==='grid'||kind==='narrow',wellness=kind==='grid'||page==='wellness';
  let body=shell(wellness?renderWellness(data,{...options,periodNow:SIGNALS_NOW}):renderRecap(data,options),wellness?'wellness':'recap');
  if(!grid)body=`<div class="preview-scene">${body}<div class="static-overlay">${renderDayView(data,BODY_STATUS_DIALOG_DAYS[kind],{...options,staticOpen:true})}</div></div>`;
  return body.replace(/<(\/?)form\b/g,'<$1div').replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
}
// Body status 5: Pending on the Recap week grid, Wellness and the day pop-up (17 Nov) over the Recap week.
export const BODY_STATUS_PENDING_VARIANTS=Object.freeze(['recap','wellness','day'].flatMap(page=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({name:`body-status-pending-${page}-${width}-${theme}`,page,width,theme})))));
// Body status 6 (153b): the building-only week, its 16 Nov pop-up at 390 light and the Recap week at 1440 light.
export const BODY_STATUS_PENDING_ONLY_VARIANTS=Object.freeze([{name:'body-status-pending-only-day-390-light',page:'day',width:390,theme:'light',kind:'pending-only'},{name:'body-status-pending-only-recap-1440-light',page:'recap',width:1440,theme:'light',kind:'pending-only'}]);
export function renderPendingPreview({page,kind='pending'}){
  const data=signalsFixture(kind),options={now:SIGNALS_NOW,period:'week',anchor:''},wellness=page==='wellness';
  let body=shell(wellness?renderWellness(data,{...options,periodNow:SIGNALS_NOW}):renderRecap(data,options),wellness?'wellness':'recap');
  if(page==='day')body=`<div class="preview-scene">${body}<div class="static-overlay">${renderDayView(data,kind==='pending-only'?PENDING_ONLY_DAY:PENDING_DAY,{...options,staticOpen:true})}</div></div>`;
  return body.replace(/<(\/?)form\b/g,'<$1div').replace(/<a\b([^>]*?)\s+href="[#/][^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
}
export function buildSignalPreviews(directory,css,captureCss,garminCss=css){
  for(const variant of [...BODY_STATUS_PENDING_VARIANTS,...BODY_STATUS_PENDING_ONLY_VARIANTS]){
    const body=renderPendingPreview(variant),{name,width,theme}=variant;
    const html=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${variant.page==='wellness'?'Wellness':'Recap'} · Peakfade</title><style>${signalCss(css,body)}${captureCss}</style></head><body><div class="preview-frame" style="--preview-width:${width}px"><div class="preview-caption">Synthetic preview · ${theme} · ${width} px · 19 Nov 2026</div>${body}</div></body></html>`;
    writeFileSync(new URL(`${name}.html`,directory),formatReviewPreview(html,{requiredTokens:true}));
    console.log(`Generated preview/${name}.html (${width}px, inline CSS/SVG, no JavaScript)`);
  }
  for(const variant of OVERVIEW_BODY_STATUS_VARIANTS){
    const body=renderOverviewBodyStatusPreview(variant),{name,width,theme}=variant,day=new Date(overviewBodyStatusFixture(variant.state).now).toISOString().slice(0,10);
    // The Garmin-derived state keeps the Garmin block for its "Includes data from Garmin" line.
    const html=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Overview · Peakfade</title><style>${signalCss(variant.state==='garmin'?garminCss:css,body)}${captureCss}</style></head><body><div class="preview-frame" style="--preview-width:${width}px"><div class="preview-caption">Synthetic preview · ${theme} · ${width} px · ${new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'))}</div>${body}</div></body></html>`;
    writeFileSync(new URL(`${name}.html`,directory),formatReviewPreview(html,{requiredTokens:true}));
    console.log(`Generated preview/${name}.html (${width}px, inline CSS/SVG, no JavaScript)`);
  }
  for(const variant of [...BODY_STATUS_VARIANTS,...BODY_STATUS_NARROW_VARIANTS]){
    const body=renderBodyStatusPreview(variant),{name,width,theme}=variant;
    const html=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${variant.kind==='grid'||variant.page==='wellness'?'Wellness':'Recap'} · Peakfade</title><style>${signalCss(css,body)}${captureCss}</style></head><body><div class="preview-frame" style="--preview-width:${width}px"><div class="preview-caption">Synthetic preview · ${theme} · ${width} px · 19 Nov 2026</div>${body}</div></body></html>`;
    writeFileSync(new URL(`${name}.html`,directory),formatReviewPreview(html,{requiredTokens:true}));
    console.log(`Generated preview/${name}.html (${width}px, inline CSS/SVG, no JavaScript)`);
  }
  for(const variant of SIGNAL_VARIANTS){
    const body=renderSignalPreview(variant),{name,width,theme}=variant;
    const html=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${variant.kind==='wellness'?'Wellness':'Recap'} · Peakfade</title><style>${signalCss(css,body)}${captureCss}</style></head><body><div class="preview-frame" style="--preview-width:${width}px"><div class="preview-caption">Synthetic preview · ${theme} · ${width} px · 19 Nov 2026</div>${body}</div></body></html>`;
    writeFileSync(new URL(`${name}.html`,directory),formatReviewPreview(html,{requiredTokens:true}));
    console.log(`Generated preview/${name}.html (${width}px, inline CSS/SVG, no JavaScript)`);
  }
}
