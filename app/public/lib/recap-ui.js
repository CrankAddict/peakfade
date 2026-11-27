import { amountWithUnit, keepMg, escapeHTML as e } from './chart.js';
import { formatClock, countText } from './time.js';
import { kgToUnit } from './logs.js';
import { withEffectiveWeights } from './daily-metrics.js';
import { metricPeriodView,metricDayView,hasAppMeasurements } from './metric-ui.js';
import { SIGNAL_NAME } from './wellness-signals.js';
import { garminOn,renderCycleRow,renderCycleDay } from './garmin-ui.js';
import { entrySource,valueSources,titleLines } from './intervals-ui.js';
import { recap, recapDate, recapRange, recapWeight, recapNavigation, shiftRecap, weekStart, recapWeekday, recapDayNumber, recapGridOffset, recapGridHeadings, rollingLabel, recapMedicine, RECAP_PERIODS, RECAP_ROWS, effectSentence, effectKey, severityIndex, SEVERITY_WORDS } from './recap.js';

import { addDays, validDate } from './planner.js';
import { loggedDoseAmount, renderMonthPicker, renderYearPicker, renderMonthCalendar } from './logs-ui.js';
export { changeRecap } from './recap.js';
export { recapNavigation } from './recap.js';

const pickerDate=p=>p.rolling?p.today:p.start;
export const recapDayLabel=(day,period)=>period.key==='month'?recapDayNumber(day,period):recapWeekday(day);
export function renderRecapDates(period,label,renderDay) {
  const month=period.key==='month',offset=recapGridOffset(period);
  return `<div class="recap-date-grid${month?' recap-month':''}${month&&period.rolling?' recap-rolling':''}">${month?`<div class="recap-weekdays" aria-hidden="true">${recapGridHeadings(period).map(day=>`<span>${day}</span>`).join('')}</div>`:''}<div class="recap-strip" role="group" aria-label="${e(label)}">${'<span class="recap-pad" aria-hidden="true"></span>'.repeat(offset)}${period.days.map(renderDay).join('')}</div></div>`;
}
const swatch=state=>`<span class="recap-swatch ${state}" aria-hidden="true"></span>`;
export function renderRecapStrip(row,model,index) {
  return renderRecapDates(model.period,`${row.label} by day`,(day,indexInPeriod)=>{
    const cell=row.cells[indexInPeriod];
    const values=cell.values.map(i=>row.phrases?.[i]??SEVERITY_WORDS[i]);
    const state=cell.state==='future'?'Not reached yet':cell.state==='missing'?'Not recorded':values.join('; ');
    const label=`${recapDate(cell.day)} · ${row.label}: ${state}${cell.mixed?' · Several answers recorded':''}. View day details.`;
    return `<button type="button" class="recap-day" data-recap-day="${cell.day}" data-recap-cell="${index}-${cell.day}" aria-label="${e(label)}" aria-haspopup="dialog"${cell.day===model.period.today?' aria-current="date"':''}><span class="recap-swatch ${cell.state}${cell.mixed?' mixed':''}" aria-hidden="true"></span><span aria-hidden="true">${recapDayLabel(cell.day,model.period)}</span></button>`;
  });
}
export function renderRecapNavigation(p) {
  return `<div class="recap-periods" role="group" aria-label="Recap period">${RECAP_PERIODS.map(([key,label])=>`<button type="button" data-recap-period="${key}" aria-pressed="${p.key===key}">${label}</button>`).join('')}</div><div class="recap-navigation"><button type="button" data-recap-step="-1" aria-label="Earlier ${p.key}"${p.canPrevious?'':' disabled'}>←</button><h2 id="recap-period-title"><button type="button" class="month-title" data-recap-picker aria-haspopup="dialog" aria-label="${e(p.label)}, choose ${p.key}"${p.hasHistory?'':' disabled'}>${e(p.label)}<span class="month-title-caret" aria-hidden="true">▾</span></button></h2><button type="button" data-recap-step="1" aria-label="Later ${p.key}"${p.canNext?'':' disabled'}>→</button></div>${p.rolling?`<p>${e(recapRange(p.start,p.end))}</p>`:''}${p.hasHistory?(p.rolling||p.canPrevious?'':'<p class="fine">First period with entries.</p>'):'<p class="fine">No entries yet. Earlier periods and the picker are unavailable.</p>'}${!p.rolling?`<button type="button" class="text-action" data-recap-current>Back to ${rollingLabel(p.key).toLowerCase()}</button>`:''}`;
}
export function renderRecapMedicines(model) {
  if(!model.medicines.length)return '';
  return `<section class="recap-medicines"><h2>Medicines</h2><p class="fine">◆ One logged dose; a number shows several doses. Dates only; these rows do not explain symptoms.</p>${model.medicines.map((row,index)=>`<section class="recap-metric"><h3>${row.label}</h3>${renderRecapDates(model.period,`${row.label} by day`,(day,i)=>{
    const count=row.cells[i].count,future=day>model.period.today,state=future?'Not reached yet':count?countText(count,'logged dose'):'Not recorded';
    return `<button type="button" class="recap-day" data-recap-day="${day}" data-recap-cell="medicine-${index}-${day}" aria-label="${e(`${recapDate(day)} · ${row.label}: ${state}. View day details.`)}" aria-haspopup="dialog"${day===model.period.today?' aria-current="date"':''}><span class="recap-swatch recap-medicine-mark ${future?'future':count?'logged':'missing'}" aria-hidden="true">${!future&&count?(count===1?'◆':count):''}</span><span aria-hidden="true">${recapDayLabel(day,model.period)}</span></button>`;
  })}</section>`).join('')}</section>`;
}
// {html, garmin, intervals}: garmin (intervals) when the weight line shows a Garmin (Intervals.icu) weight.
function renderRecapBase(data,model) {
  const p=model.period,weight=recapWeight(model,data.settings);
  const coverage=row=>row.recorded?`Recorded on ${row.recorded} of ${countText(p.reached,'day')}${p.partial?' so far':''}`:'';
  return {...valueSources(data,model.weights),html:`<header class="page-heading"><h1>Recap</h1></header><section class="panel recap-panel" aria-labelledby="recap-period-title">${renderRecapNavigation(p)}${p.rolling||p.label===recapRange(p.start,p.end)?'':`<p>${e(recapDate(p.start))} to ${e(recapDate(p.end))}</p>`}<p class="fine">${e(p.zone)}${p.rolling||p.partial?` · Through ${e(recapDate(p.today))}; today is still in progress.`:''}</p>${model.checkinDays||model.effects.length?`<p>Check-ins on ${model.checkinDays} of ${countText(p.reached,'day')}${p.partial?' so far':''}.</p>`:''}${!model.checkinDays&&!model.effects.length?'<p>No check-ins or side effects logged in this period.</p>':''}${p.days.length>p.reached?`<p class="fine">${countText(p.days.length-p.reached,'date')} not reached yet.</p>`:''}<p class="fine">Tap a day square to view that day's entries.</p>${renderRecapMedicines(model)}${model.rows.map((row,index)=>`<section class="recap-metric"><div class="section-heading"><h3>${row.label}</h3>${row.recorded?`<p class="fine">${coverage(row)}</p>`:''}</div>${row.recorded?`<ul class="recap-sentences">${row.counts.flatMap((count,i)=>count?[`<li>${swatch(['low','mid','high'][i])}<span>${e(`${row.phrases[i]} on ${countText(count,'day')}`)}</span></li>`]:[]).join('')}</ul>`:`<p>${e(row.empty)}</p>`}${renderRecapStrip(row,model,index)}</section>`).join('')}<h2 class="recap-effects-title">Side effects</h2>${model.effects.map((row,index)=>`<section class="recap-metric"><h3>${e(row.label)}${row.own?' <span class="pill">Your effect</span>':''}</h3><p>${e(effectSentence(row))}</p>${renderRecapStrip(row,model,index+4)}</section>`).join('')||'<p>No side effects logged in this period.</p><p class="fine">This does not tell us whether you had any.</p>'}<div class="recap-key" aria-label="Day square key; Mild, Moderate and Severe describe side effects"><span>${swatch('low')}Mild</span><span>${swatch('mid')}Moderate</span><span>${swatch('high')}Severe</span><span>${swatch('missing')}Not recorded</span>${p.partial?`<span>${swatch('future')}Not reached yet</span>`:''}<span>${swatch('mid mixed')}Several answers</span>${model.effects.some(row=>row.counts[3])?`<span>${swatch('unknown')}Severity not recorded</span>`:''}</div><p class="fine">If several answers were recorded on one day, each is counted. Counts can overlap. The square shows the strongest symptom or lowest Feel or Readiness, with a double line for different answers.${model.effects.some(row=>row.counts[3])?' A question mark includes an entry whose severity was not recorded.':''}</p>${weight?`<p class="recap-weight">Weight: ${e(weight)}</p>`:''}</section>`};
}
// Wellness shows Recap's own day grid: the same navigation, Medicines rows and
// Measurements cells (with Wellness signals), rendered by the same functions,
// so both pages always match. Nothing is drawn without measurements.
// {html, garmin, intervals}: garmin (intervals) when the grid shows a Garmin (Intervals.icu)
// value or a signal from one; the Wellness page then carries the line under its title.
export function signalGridView(data,{period='week',anchor='',now=Date.now()}={}){
  data=withEffectiveWeights(data);
  if(!hasAppMeasurements(data))return {html:'',garmin:false,intervals:false};
  const model=recap(data,{period,anchor,now}),p=model.period,grid=metricPeriodView(data,p);
  return {...grid,html:`<section class="panel recap-panel wellness-signals" id="wellness-signals" aria-labelledby="wellness-signals-title"><h2 id="wellness-signals-title">${e(SIGNAL_NAME)}</h2><p class="fine">The Recap day grid: doses next to Body status, sleep, HRV and resting heart rate. Tap a day square to view that day.</p>${renderRecapNavigation(p)}${renderRecapMedicines(model)}${grid.html}</section>`};
}
export const renderSignalGrid=(data,options)=>signalGridView(data,options).html;
// Garmin: the cycle row beside the check-in rows (before Side effects) and the
// line under the page title. Without Garmin data the Recap markup is unchanged.
// 179: the Intervals.icu line follows under it, for the same kinds of values.
function garminRecap(html,data,p,...sources){
  const row=garminOn(data)?renderCycleRow(data,p):'';
  if(row)html=html.replace('<h2 class="recap-effects-title">',row+'<h2 class="recap-effects-title">');
  const lines=titleLines(data,{garmin:!!row},...sources);
  if(lines)html=html.replace('<header class="page-heading"><h1>Recap</h1></header>',()=>`<header class="page-heading"><div class="heading-title"><h1>Recap</h1>${lines}</div></header>`);
  return html;
}
export function renderRecap(data,options={}){
  data=withEffectiveWeights(data);
  const model=recap(data,options),p=model.period,base=renderRecapBase(data,model),measurements=metricPeriodView(data,p);
  return garminRecap(measurements.html?base.html.slice(0,-10)+measurements.html+'</section>':base.html,data,p,base,measurements);
}
const recordedTime=(entry,settings,unknown)=>unknown?'Time not set':formatClock(Date.parse(entry.occurred_at),settings);
const chronological=(a,b)=>(a.occurred_at??'').localeCompare(b.occurred_at??'')||String(a.id).localeCompare(String(b.id));
function renderRecapDayBase(data,day,model,{staticOpen=false,identity=''}={}) {
  const entries=model.days.find(row=>row.day===day);
  if(!entries)throw new RangeError('Choose a day in this recap period.');
  const future=day>model.period.today,settings=data.settings;
  const checkins=[...entries.checkins].sort(chronological),effects=[...entries.effects].sort(chronological),weights=[...entries.weights].sort(chronological);
  const note=entry=>entry.notes?`<p class="notes">${e(keepMg(entry.notes))}</p>`:'';
  const body=future?'<p>Not reached yet.</p>':`<section><h3>Medicines</h3>${[...entries.medicines].sort(chronological).map(entry=>`<article class="recap-record"><h4>${e(recordedTime(entry,settings,validDate(entry.occurred_at)))}</h4><p>${e(keepMg(recapMedicine(data,entry).name))} · ${loggedDoseAmount(data,entry,entry.dose,e)} · ${e(entrySource(entry))}</p></article>`).join('')||'<p>No medicines logged on this day.</p>'}</section><section><h3>Check-ins</h3>${RECAP_ROWS.filter(row=>!checkins.some(entry=>row.values.includes(entry[row.key]))).map(row=>`<p class="fine">${e(row.empty.replace('in this period','on this day'))}</p>`).join('')}${checkins.map(entry=>`<article class="recap-record"><h4>${e(recordedTime(entry,settings,entry.time_not_set))}</h4><p class="fine">${e(entrySource(entry))}</p><ul>${RECAP_ROWS.flatMap(row=>{const index=row.values.indexOf(entry[row.key]);return index<0?[]:[`<li>${e(row.phrases[index])}</li>`];}).join('')}</ul></article>`).join('')}</section><section><h3>Side effects</h3>${effects.map(entry=>{const effect=model.effects.find(row=>row.key===effectKey(entry));return `<article class="recap-record"><h4>${e(recordedTime(entry,settings,false))}</h4><p>${e(effect.label)}: ${e(SEVERITY_WORDS[severityIndex(entry.severity)])}${effect.own?' <span class="pill">Your effect</span>':''} · ${e(entrySource(entry))}</p>${note(entry)}</article>`;}).join('')||'<p>No side effects logged on this day.</p><p class="fine">This does not tell us whether you had any.</p>'}</section><section><h3>Weight</h3>${weights.map(entry=>`<article class="recap-record"><h4>${e(recordedTime(entry,settings,entry.date_only))}</h4><p>${e(amountWithUnit(kgToUnit(entry.kg,settings.weight_unit??'kg').toFixed(1),settings.weight_unit??'kg'))} · ${e(entrySource(entry))}</p>${note(entry)}</article>`).join('')||'<p>No weight recorded on this day.</p>'}</section>`;
  // {html, garmin, intervals}: garmin (intervals) when the day's Weight section shows a Garmin (Intervals.icu) weight.
  return {...valueSources(data,future?[]:[...weights,...entries.medicines,...checkins,...effects]),html:`<dialog id="recap-day-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="recap-day-title">${identity}<div class="dialog-heading"><h2 id="recap-day-title">${e(recapDate(day))}</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div><p class="fine">${e(settings.timezone)}${day===model.period.today?' · Today is still in progress.':''}</p>${body}<button type="button" data-action="close">Close</button></dialog>`};
}
export function renderRecapDay(data,day,options={}){
  data=withEffectiveWeights(data);
  const model=recap(data,options),p=model.period,base=renderRecapDayBase(data,day,model,options);
  if(day>p.today)return base.html;
  const metrics=metricDayView(data,day,{now:p.now});
  let out=base.html.replace('<button type="button" data-action="close">Close</button></dialog>',()=>metrics.html+'<button type="button" data-action="close">Close</button></dialog>');
  // Garmin: cycle context after check-ins and side effects; one line under the
  // dialog title covers the day's Garmin values, raw or derived. The Intervals.icu
  // line (179) follows under it for the day's Intervals.icu values.
  const cycle=garminOn(data)?renderCycleDay(data,day):'';
  if(cycle)out=out.replace('<section><h3>Weight</h3>',cycle+'<section><h3>Weight</h3>');
  const lines=titleLines(data,{garmin:!!cycle},base,metrics);
  if(lines)out=out.replace('aria-label="Close dialog">×</button></div>',()=>'aria-label="Close dialog">×</button></div>'+lines);
  return out;
}
export function openRecapDay({data,day,period,anchor,now,dialogRoot,trigger,current=()=>true,identity=''}) {
  dialogRoot.innerHTML=renderRecapDay(data,day,{period,anchor,now,identity});
  const dialog=dialogRoot.querySelector('#recap-day-dialog');
  for(const button of dialog.querySelectorAll('[data-action="close"]'))button.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{dialog.remove();if(current()&&trigger?.isConnected)trigger.focus({preventScroll:true});},{once:true});
  dialog.showModal();dialog.querySelector('[data-action="close"]').focus();
  return dialog;
}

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
