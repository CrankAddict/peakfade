import { escapeHTML as e } from './chart.js';
import { localDate, addDays, wallInstant, occurrences, validDate } from './planner.js';
import { dateFormat } from './time.js';
import { occurrenceRow } from './planner-ui.js';
import { renderLogRow } from './logs-ui.js';
import { allLogEntries } from './logs.js';
import { weightEntries, withEffectiveWeights } from './daily-metrics.js';
import { metricDayView } from './metric-ui.js';
import { garminOn, renderCycleDay } from './garmin-ui.js';
import { valueSources, titleLines } from './intervals-ui.js';
import { english } from './i18n/translator.js';
import { i18nOf } from './i18n/labels.js';

// 410a: one day view for the Plan calendar, Recap and Wellness day cells, All
// entries and Overview's Last 7 days. It replaces the Plan day pop-up
// (planner-ui renderDayMenu) and the Recap day pop-up (recap-ui renderRecapDay).
// Order: date heading with the source lines; planned doses not yet taken with
// their buttons; doses taken; check-ins; side effects; weight; supplies started;
// body values and cycle context; then the day's actions and See in All entries.
export const DAY_VIEW_ID='day-view';
const SECTIONS=[['jab','overview.day.doses'],['checkin','overview.day.checkIns'],['effect','overview.day.effects'],['weight','overview.day.weight'],['vial','overview.day.supplies']];
export const dayHeading=(date,locale)=>dateFormat({weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'},locale).format(new Date(date+'T12:00:00Z')).replace(',','');
export function dayViewModel(data,date,{now=Date.now()}={}) {
  const zone=data.settings.timezone,today=localDate(now,zone);
  const start=wallInstant(date,'00:00',zone)??wallInstant(date,'12:00',zone),end=wallInstant(addDays(date,1),'00:00',zone)??(start+86400000);
  const planned=start==null?[]:occurrences(data,start,end-1).filter(o=>o.status!=='done');
  // A date-only medicine value (never written by the app) keeps its date and gets no invented time, as on Recap.
  const rows=allLogEntries({...data,weights:weightEntries(data)},{now}).map(row=>row.kind==='jab'&&validDate(row.item.occurred_at)?{...row,day:row.item.occurred_at,at:null}:row).filter(row=>row.day===date).reverse();
  return {date,today,planned,rows,jabs:rows.filter(row=>row.kind==='jab').length,past:date<=today,future:date>today};
}
const section=(title,body,{th}=english)=>`<section class="day-view-section"><h3>${th(title)}</h3>${body}</section>`;
export function dayViewBody(data,date,{now=Date.now()}={}) {
  data=withEffectiveWeights(data);
  const i18n=i18nOf(data),{th}=i18n,m=dayViewModel(data,date,{now}),logs=valueSources(data,m.rows.map(row=>row.item));
  const parts=[];
  if(m.planned.length)parts.push(section('overview.day.planned',m.planned.map(o=>occurrenceRow(data,o,now,{dayView:true}).replace(/(<div class="button-row">[\s\S]*?)<\/div><\/article>$/,(all,row)=>`${row}<button data-plan-edit="${e(o.plan_id)}">${th('overview.day.editPlan')}</button></div></article>`)).join(''),i18n));
  for(const [kind,title] of SECTIONS){
    const rows=m.rows.filter(row=>row.kind===kind);
    // dose-text-1 (P7): the day view has room for a combination dose's substances.
    if(rows.length)parts.push(section(title,rows.map(row=>renderLogRow(data,row,{now,showSource:true,showParts:true})).join(''),i18n));
  }
  const metrics=m.past?metricDayView(data,date,{now}):{html:'',garmin:false,intervals:false};
  const cycle=m.past&&garminOn(data)?renderCycleDay(data,date):'';
  if(!parts.length)parts.push(`<p class="day-view-empty">${th(m.future?'overview.day.nothingPlanned':'overview.day.nothingLogged')}</p>`);
  const startPlan=`<button data-day-plan="${date}" data-day-rule="interval">${th(date===m.today?'overview.day.startToday':'overview.day.startThisDay')}</button>`;
  const actions=m.past?`<button data-day-log="${date}">${th(m.jabs?'overview.day.logAnother':'overview.day.logDose')}</button>${date===m.today?startPlan:''}`:!m.planned.length&&!m.jabs?`<button data-day-plan="${date}" data-day-rule="single">${th('overview.day.planDose')}</button>${startPlan}`:'';
  return {...logs,lines:titleLines(data,{garmin:!!cycle},logs,metrics),html:`${parts.join('')}${metrics.html}${cycle}<div class="button-row day-view-actions">${actions}</div><p class="day-view-all"><a href="#all-entries/${date}" data-see-logs="${date}">${th('overview.day.seeAll')}</a></p>`};
}
export function renderDayView(data,date,{now=Date.now(),staticOpen=false,identity=''}={}) {
  const body=dayViewBody(data,date,{now});
  return `<dialog id="${DAY_VIEW_ID}" class="day-view${staticOpen?' static-dialog':''}"${staticOpen?' open':''} aria-labelledby="day-view-title">${identity}<div class="dialog-heading"><h2 id="day-view-title">${e(dayHeading(date,data.settings.locale))}</h2><button type="button" data-action="close" aria-label="${i18nOf(data).th('common.closeDialog')}">×</button></div>${body.lines}${body.html}</dialog>`;
}
