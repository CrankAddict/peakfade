import { amountWithUnit, escapeHTML as e } from './chart.js';
import { formatClock } from './time.js';
import { kgToUnit, weightDate } from './logs.js';
import { i18nOf, effectNames, severityInText, severityLabel } from './i18n/labels.js';
import { withEffectiveWeights } from './daily-metrics.js';
import { metricPeriodView,hasAppMeasurements } from './metric-ui.js';
import { SIGNAL_NAME } from './wellness-signals.js';
import { garminOn,renderCycleRow } from './garmin-ui.js';
import { valueSources,titleLines } from './intervals-ui.js';
import { recap, recapDate, recapRange, recapNavigation, shiftRecap, weekStart, recapWeekday, recapDayNumber, recapGridOffset, recapGridHeadings, rollingLabel, RECAP_PERIODS } from './recap.js';

import { addDays, validDate } from './planner.js';
import { renderMonthPicker, renderYearPicker, renderMonthCalendar } from './logs-ui.js';
export { changeRecap } from './recap.js';
export { recapNavigation } from './recap.js';

// The model's rows with the names a person reads. recap.js is part of the Worker, which has no
// catalog, so its rows hold codes and stored names and are labelled here.
const ROUTE_ROWS={'Injection':'values.route.injections','By mouth':'values.route.byMouth'};
const labelled=(model,data,i18n)=>({...model,medicines:model.medicines.map(row=>({...row,label:i18n.t(ROUTE_ROWS[row.route])})),
  effects:model.effects.map(row=>({...row,label:effectNames(data,i18n)({id:row.id,name:row.label})})).sort((a,b)=>a.label.localeCompare(b.label)||a.key.localeCompare(b.key))});
export const answerClauses=(row,{tn}=i18nOf())=>row.counts.flatMap((count,i)=>count?[`${row.phrases[i]} on ${tn('counts.day',count)}`]:[]);
export function effectSentence(row,i18n=i18nOf()) {
  const days=count=>i18n.tn('counts.day',count);
  const severities=row.counts.flatMap((count,i)=>count?[`${severityInText(i+1,i18n)} on ${days(count)}`]:[]);
  return `${row.label} on ${days(row.recorded)} (${severities.join(', ')}).`;
}
export function recapWeight(model,settings,{tn}=i18nOf()) {
  const rows=model.weights;if(!rows.length)return '';
  const first=rows[0],last=rows.at(-1),zone=settings.timezone,unit=settings.weight_unit??'kg';
  const value=row=>amountWithUnit(kgToUnit(row.kg,unit).toFixed(1),unit);
  const date=row=>recapDate(weightDate(row,zone));
  const count=tn('counts.weighIn',rows.length);
  if(rows.length===1)return `${value(last)} on ${date(last)} · ${count}`;
  if(weightDate(first,zone)===weightDate(last,zone))return `${value(last)} on ${date(last)}${last.date_only?' · Time not set':` at ${formatClock(Date.parse(last.occurred_at),settings)}`} · ${count}`;
  return `${value(first)} (${date(first)}) to ${value(last)} (${date(last)}) · ${count}`;
}
const pickerDate=p=>p.rolling?p.today:p.start;
export const recapDayLabel=(day,period)=>period.key==='month'?recapDayNumber(day,period):recapWeekday(day);
export function renderRecapDates(period,label,renderDay) {
  const month=period.key==='month',offset=recapGridOffset(period);
  return `<div class="recap-date-grid${month?' recap-month':''}${month&&period.rolling?' recap-rolling':''}">${month?`<div class="recap-weekdays" aria-hidden="true">${recapGridHeadings(period).map(day=>`<span>${day}</span>`).join('')}</div>`:''}<div class="recap-strip" role="group" aria-label="${e(label)}">${'<span class="recap-pad" aria-hidden="true"></span>'.repeat(offset)}${period.days.map(renderDay).join('')}</div></div>`;
}
const swatch=state=>`<span class="recap-swatch ${state}" aria-hidden="true"></span>`;
export function renderRecapStrip(row,model,index,i18n) {
  return renderRecapDates(model.period,`${row.label} by day`,(day,indexInPeriod)=>{
    const cell=row.cells[indexInPeriod];
    const values=cell.values.map(i=>row.phrases?.[i]??severityInText(i+1,i18n));
    const state=cell.state==='future'?'Not reached yet':cell.state==='missing'?'Not recorded':values.join('; ');
    const label=`${recapDate(cell.day)} · ${row.label}: ${state}${cell.mixed?' · Several answers recorded':''}. View day details.`;
    return `<button type="button" class="recap-day" data-recap-day="${cell.day}" data-recap-cell="${index}-${cell.day}" aria-label="${e(label)}" aria-haspopup="dialog"${cell.day===model.period.today?' aria-current="date"':''}><span class="recap-swatch ${cell.state}${cell.mixed?' mixed':''}" aria-hidden="true"></span><span aria-hidden="true">${recapDayLabel(cell.day,model.period)}</span></button>`;
  });
}
export function renderRecapNavigation(p) {
  return `<div class="recap-periods" role="group" aria-label="Recap period">${RECAP_PERIODS.map(([key,label])=>`<button type="button" data-recap-period="${key}" aria-pressed="${p.key===key}">${label}</button>`).join('')}</div><div class="recap-navigation"><button type="button" data-recap-step="-1" aria-label="Earlier ${p.key}"${p.canPrevious?'':' disabled'}>←</button><h2 id="recap-period-title"><button type="button" class="month-title" data-recap-picker aria-haspopup="dialog" aria-label="${e(p.label)}, choose ${p.key}"${p.hasHistory?'':' disabled'}>${e(p.label)}<span class="month-title-caret" aria-hidden="true">▾</span></button></h2><button type="button" data-recap-step="1" aria-label="Later ${p.key}"${p.canNext?'':' disabled'}>→</button></div>${p.rolling?`<p>${e(recapRange(p.start,p.end))}</p>`:''}${p.hasHistory?(p.rolling||p.canPrevious?'':'<p class="fine">First period with entries.</p>'):'<p class="fine">No entries yet. Earlier periods and the picker are unavailable.</p>'}${!p.rolling?`<button type="button" class="text-action" data-recap-current>Back to ${rollingLabel(p.key).toLowerCase()}</button>`:''}`;
}
export function renderRecapMedicines(model,{tn}=i18nOf()) {
  if(!model.medicines.length)return '';
  return `<section class="recap-medicines"><h2>Medicines</h2><p class="fine">◆ One logged dose; a number shows several doses. Dates only; these rows do not explain symptoms.</p>${model.medicines.map((row,index)=>`<section class="recap-metric"><h3>${e(row.label)}</h3>${renderRecapDates(model.period,`${row.label} by day`,(day,i)=>{
    const count=row.cells[i].count,future=day>model.period.today,state=future?'Not reached yet':count?tn('counts.loggedDose',count):'Not recorded';
    return `<button type="button" class="recap-day" data-recap-day="${day}" data-recap-cell="medicine-${index}-${day}" aria-label="${e(`${recapDate(day)} · ${row.label}: ${state}. View day details.`)}" aria-haspopup="dialog"${day===model.period.today?' aria-current="date"':''}><span class="recap-swatch recap-medicine-mark ${future?'future':count?'logged':'missing'}" aria-hidden="true">${!future&&count?(count===1?'◆':count):''}</span><span aria-hidden="true">${recapDayLabel(day,model.period)}</span></button>`;
  })}</section>`).join('')}</section>`;
}
// 19a: the printable report for the dates shown here, for the owner only (report-ui.js reads this address).
const reportLink=(data,p)=>data.view_context||!p.hasHistory?'':`<p class="fine"><a href="#report/recap/${p.start}/${p.end<p.today?p.end:p.today}">Print a report for this period</a></p>`;
// {html, garmin, intervals}: garmin (intervals) when the weight line shows a Garmin (Intervals.icu) weight.
function renderRecapBase(data,model) {
  const i18n=i18nOf(data),{tn}=i18n,p=model.period,weight=recapWeight(model,data.settings,i18n);
  const severity=n=>e(severityLabel(n,i18n));
  const coverage=row=>row.recorded?`Recorded on ${row.recorded} of ${tn('counts.day',p.reached)}${p.partial?' so far':''}`:'';
  return {...valueSources(data,model.weights),html:`<header class="page-heading"><h1>Recap</h1></header><section class="panel recap-panel" aria-labelledby="recap-period-title">${renderRecapNavigation(p)}${p.rolling||p.ranged?'':`<p>${e(recapDate(p.start))} to ${e(recapDate(p.end))}</p>`}<p class="fine">${e(p.zone)}${p.rolling||p.partial?` · Through ${e(recapDate(p.today))}; today is still in progress.`:''}</p>${reportLink(data,p)}${model.checkinDays||model.effects.length?`<p>Check-ins on ${model.checkinDays} of ${tn('counts.day',p.reached)}${p.partial?' so far':''}.</p>`:''}${!model.checkinDays&&!model.effects.length?'<p>No check-ins or side effects logged in this period.</p>':''}${p.days.length>p.reached?`<p class="fine">${tn('counts.date',p.days.length-p.reached)} not reached yet.</p>`:''}<p class="fine">Tap a day square to view that day's entries.</p>${renderRecapMedicines(model,i18n)}${model.rows.map((row,index)=>`<section class="recap-metric"><div class="section-heading"><h3>${row.label}</h3>${row.recorded?`<p class="fine">${coverage(row)}</p>`:''}</div>${row.recorded?`<ul class="recap-sentences">${row.counts.flatMap((count,i)=>count?[`<li>${swatch(['low','mid','high'][i])}<span>${e(`${row.phrases[i]} on ${tn('counts.day',count)}`)}</span></li>`]:[]).join('')}</ul>`:`<p>${e(row.empty)}</p>`}${renderRecapStrip(row,model,index,i18n)}</section>`).join('')}<h2 class="recap-effects-title">Side effects</h2>${model.effects.map((row,index)=>`<section class="recap-metric"><h3>${e(row.label)}${row.own?' <span class="pill">Your effect</span>':''}</h3><p>${e(effectSentence(row,i18n))}</p>${renderRecapStrip(row,model,index+4,i18n)}</section>`).join('')||'<p>No side effects logged in this period.</p><p class="fine">This does not tell us whether you had any.</p>'}<div class="recap-key" aria-label="Day square key; Mild, Moderate and Severe describe side effects"><span>${swatch('low')}${severity(1)}</span><span>${swatch('mid')}${severity(2)}</span><span>${swatch('high')}${severity(3)}</span><span>${swatch('missing')}Not recorded</span>${p.partial?`<span>${swatch('future')}Not reached yet</span>`:''}<span>${swatch('mid mixed')}Several answers</span>${model.effects.some(row=>row.counts[3])?`<span>${swatch('unknown')}${severity(null)}</span>`:''}</div><p class="fine">If several answers were recorded on one day, each is counted. Counts can overlap. The square shows the strongest symptom or lowest Feel or Readiness, with a double line for different answers.${model.effects.some(row=>row.counts[3])?' A question mark includes an entry whose severity was not recorded.':''}</p>${weight?`<p class="recap-weight">Weight: ${e(weight)}</p>`:''}</section>`};
}
// Wellness shows Recap's own day grid: the same navigation, Medicines rows and
// Measurements cells (with Wellness signals), rendered by the same functions,
// so both pages always match. Nothing is drawn without measurements.
// {html, garmin, intervals}: garmin (intervals) when the grid shows a Garmin (Intervals.icu)
// value or a signal from one; the Wellness page then carries the line under its title.
export function signalGridView(data,{period='week',anchor='',now=Date.now()}={}){
  data=withEffectiveWeights(data);
  if(!hasAppMeasurements(data))return {html:'',garmin:false,intervals:false};
  const model=labelled(recap(data,{period,anchor,now}),data,i18nOf(data)),p=model.period,grid=metricPeriodView(data,p);
  return {...grid,html:`<section class="panel recap-panel wellness-signals" id="wellness-signals" aria-labelledby="wellness-signals-title"><h2 id="wellness-signals-title">${e(SIGNAL_NAME)}</h2><p class="fine">The Recap day grid: doses next to Body status, sleep, HRV and resting heart rate. Tap a day square to view that day.</p>${renderRecapNavigation(p)}${renderRecapMedicines(model,i18nOf(data))}${grid.html}</section>`};
}
export const renderSignalGrid=(data,options)=>signalGridView(data,options).html;
// Garmin: the cycle row beside the check-in rows (before Side effects) and the
// line under the page title. Without Garmin data the Recap markup is unchanged.
// 179: the Intervals.icu line follows under it, for the same kinds of values.
function garminRecap(html,data,p,...sources){
  const row=garminOn(data)?renderCycleRow(data,p):'';
  if(row)html=html.replace('<h2 class="recap-effects-title">',row+'<h2 class="recap-effects-title">');
  const lines=titleLines(data,{garmin:!!row},...sources);
  if(lines)html=html.replace(/<header class="page-heading">(<h1>[^<]*<\/h1>)<\/header>/,(_,title)=>`<header class="page-heading"><div class="heading-title">${title}${lines}</div></header>`);
  return html;
}
export function renderRecap(data,options={}){
  data=withEffectiveWeights(data);
  const model=labelled(recap(data,options),data,i18nOf(data)),p=model.period,base=renderRecapBase(data,model),measurements=metricPeriodView(data,p);
  return garminRecap(measurements.html?base.html.slice(0,-10)+measurements.html+'</section>':base.html,data,p,base,measurements);
}
// 410a: the Recap day pop-up (renderRecapDay, openRecapDay) is replaced by the shared
// day view (day-view.js); Recap and Wellness day cells open it through app.js.
export function renderRecapPickerBody(data,{period='week',anchor='',now=Date.now(),pickerMonth='',year,view}={}) {
  const p=recapNavigation(data,{period,anchor,now}),min=p.minStart.slice(0,7),max=p.today.slice(0,7);
  const chosen=pickerMonth||pickerDate(p).slice(0,7),shown=chosen<min?min:chosen>max?max:chosen;
  const y=Math.max(Number(min.slice(0,4)),Math.min(Number(max.slice(0,4)),Number(year??shown.slice(0,4))));
  const mode=view??(period==='week'?'calendar':'months');
  if(!p.hasHistory)return '<p>No entries yet. The picker is unavailable.</p>';
  if(mode==='years')return renderYearPicker(y,y,max,'recap',{min,max});
  if(mode==='months')return renderMonthPicker(shown,y,max,'recap',{min,max});
  return `<p>Choose a day to show its Monday to Sunday week.</p>${renderMonthCalendar(shown,day=>({label:`; week ${recapDate(weekStart(day))} to ${recapDate(addDays(weekStart(day),6))}`,attributes:day<p.minStart||day>p.today?' disabled':''}),{monthAttribute:'recap-picker-month',dayAttribute:'recap-pick-day',today:p.today,selected:day=>weekStart(day)===(p.rolling?p.current:p.start)})
    .replace('data-recap-picker-month="-1"','data-recap-picker-month="-1"'+(shown<=min?' disabled':''))
    .replace('data-recap-picker-month="1"','data-recap-picker-month="1"'+(shown>=max?' disabled':''))}`;
}
export function renderRecapPicker(data,options={}) {
  return `<dialog id="recap-picker-dialog"${options.staticOpen?' open class="static-dialog"':''} aria-labelledby="recap-picker-title">${options.identity??''}<div class="dialog-heading"><h2 id="recap-picker-title">Choose ${options.period==='month'?'month':'week'}</h2><button type="button" data-action="close" aria-label="Close picker">×</button></div><div data-recap-picker-body>${renderRecapPickerBody(data,options)}</div><button type="button" data-action="close">Close</button></dialog>`;
}
export function openRecapPicker({data,period='week',anchor='',now=Date.now(),dialogRoot,trigger,current=()=>true,identity='',onSelect}) {
  const p=recapNavigation(data,{period,anchor,now});if(!p.hasHistory)return null;
  let state={period,anchor,now,pickerMonth:pickerDate(p).slice(0,7),year:Number(pickerDate(p).slice(0,4)),view:period==='week'?'calendar':'months'};
  dialogRoot.innerHTML=renderRecapPicker(data,{...state,identity});
  const dialog=dialogRoot.querySelector('#recap-picker-dialog');
  const focus=selector=>(dialog.querySelector(selector)??dialog.querySelector('[data-action="close"]')).focus({preventScroll:true});
  const redraw=selector=>{dialog.querySelector('[data-recap-picker-body]').innerHTML=renderRecapPickerBody(data,state);focus(selector);};
  const select=day=>{dialog.close();if(current())onSelect(day);};
  dialog.onclick=event=>{
    const button=event.target.closest('button');if(!button||button.dataset.viewSelf!==undefined)return;
    // These picker attributes are shared with Plan/Logbook; consume them here.
    event.stopPropagation();if(button.disabled||!current())return;
    const d=button.dataset;
    if(d.action==='close'){dialog.close();return;}
    if(d.recapPickDay){if(validDate(d.recapPickDay)&&d.recapPickDay>=p.minStart&&d.recapPickDay<=p.today)select(d.recapPickDay);return;}
    if(d.recapPickerMonth){
      const next=shiftRecap(state.pickerMonth+'-01','month',Number(d.recapPickerMonth)).slice(0,7);
      if(next<p.minStart.slice(0,7)||next>p.today.slice(0,7))return;
      state={...state,pickerMonth:next,year:Number(next.slice(0,4))};redraw(`[data-recap-picker-month="${d.recapPickerMonth}"]:not(:disabled)`);return;
    }
    if(d.monthPicker){state.view='months';redraw(`[data-picker-month="${state.pickerMonth}"]`);return;}
    if(d.pickerYears){state={...state,view:'years',year:Number(d.pickerYears)};redraw('[data-picker-year]:not(:disabled)');return;}
    if(d.pickerYear){state={...state,view:'months',year:Number(d.pickerYear)};redraw('[data-picker-month]:not(:disabled)');return;}
    if(d.pickerMonth){
      const month=d.pickerMonth;if(!/^\d{4}-\d{2}$/.test(month)||month<p.minStart.slice(0,7)||month>p.today.slice(0,7))return;
      if(period==='month')select(month+'-01');
      else{state={...state,pickerMonth:month,year:Number(month.slice(0,4)),view:'calendar'};redraw('[data-recap-pick-day]:not(:disabled)');}
    }
  };
  dialog.addEventListener('close',()=>{dialog.remove();if(current()&&trigger?.isConnected)trigger.focus({preventScroll:true});},{once:true});
  dialog.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dialog.close();}};
  dialog.showModal();focus(period==='month'?'[data-picker-month][aria-current]:not(:disabled)':'[data-recap-pick-day][aria-pressed="true"]:not(:disabled)');
  return dialog;
}
