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

// 410a: one day view for the Plan calendar, Recap and Wellness day cells, All
// entries and Overview's Last 7 days. It replaces the Plan day pop-up
// (planner-ui renderDayMenu) and the Recap day pop-up (recap-ui renderRecapDay).
// Order: date heading with the source lines; planned doses not yet taken with
// their buttons; doses taken; check-ins; side effects; weight; supplies started;
// body values and cycle context; then the day's actions and See in All entries.
export const DAY_VIEW_ID='day-view';
const SECTIONS=[['jab','Doses taken'],['checkin','Check-ins'],['effect','Side effects'],['weight','Weight'],['vial','Supplies']];
export const dayHeading=(date,locale)=>dateFormat({weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'},locale).format(new Date(date+'T12:00:00Z')).replace(',','');
export function dayViewModel(data,date,{now=Date.now()}={}) {
  const zone=data.settings.timezone,today=localDate(now,zone);
  const start=wallInstant(date,'00:00',zone)??wallInstant(date,'12:00',zone),end=wallInstant(addDays(date,1),'00:00',zone)??(start+86400000);
  const planned=start==null?[]:occurrences(data,start,end-1).filter(o=>o.status!=='done');
  // A date-only medicine value (never written by the app) keeps its date and gets no invented time, as on Recap.
  const rows=allLogEntries({...data,weights:weightEntries(data)},{now}).map(row=>row.kind==='jab'&&validDate(row.item.occurred_at)?{...row,day:row.item.occurred_at,at:null}:row).filter(row=>row.day===date).reverse();
  return {date,today,planned,rows,jabs:rows.filter(row=>row.kind==='jab').length,past:date<=today,future:date>today};
}
const section=(title,body)=>`<section class="day-view-section"><h3>${e(title)}</h3>${body}</section>`;
export function dayViewBody(data,date,{now=Date.now()}={}) {
  data=withEffectiveWeights(data);
  const m=dayViewModel(data,date,{now}),logs=valueSources(data,m.rows.map(row=>row.item));
  const parts=[];
  if(m.planned.length)parts.push(section('Planned',m.planned.map(o=>occurrenceRow(data,o,now,{dayView:true}).replace(/(<div class="button-row">[\s\S]*?)<\/div><\/article>$/,(all,row)=>`${row}<button data-plan-edit="${e(o.plan_id)}">Edit plan</button></div></article>`)).join('')));
  for(const [kind,title] of SECTIONS){
    const rows=m.rows.filter(row=>row.kind===kind);
    if(rows.length)parts.push(section(title,rows.map(row=>renderLogRow(data,row,{now,showSource:true})).join('')));
  }
  const metrics=m.past?metricDayView(data,date,{now}):{html:'',garmin:false,intervals:false};
  const cycle=m.past&&garminOn(data)?renderCycleDay(data,date):'';
  if(!parts.length)parts.push(`<p class="day-view-empty">${m.future?'Nothing planned on this day.':'Nothing logged on this day.'}</p>`);
  const startPlan=`<button data-day-plan="${date}" data-day-rule="interval">Start a plan from ${date===m.today?'today':'this day'}</button>`;
  const actions=m.past?`<button data-day-log="${date}">${m.jabs?'Log another dose':'Log dose'}</button>${date===m.today?startPlan:''}`:!m.planned.length&&!m.jabs?`<button data-day-plan="${date}" data-day-rule="single">Plan a dose on this day</button>${startPlan}`:'';
  return {...logs,lines:titleLines(data,{garmin:!!cycle},logs,metrics),html:`${parts.join('')}${metrics.html}${cycle}<div class="button-row day-view-actions">${actions}</div><p class="day-view-all"><a href="#all-entries/${date}" data-see-logs="${date}">See in All entries</a></p>`};
}
export function renderDayView(data,date,{now=Date.now(),staticOpen=false,identity=''}={}) {
  const body=dayViewBody(data,date,{now});
  return `<dialog id="${DAY_VIEW_ID}" class="day-view${staticOpen?' static-dialog':''}"${staticOpen?' open':''} aria-labelledby="day-view-title">${identity}<div class="dialog-heading"><h2 id="day-view-title">${e(dayHeading(date,data.settings.locale))}</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>${body.lines}${body.html}</dialog>`;
}
