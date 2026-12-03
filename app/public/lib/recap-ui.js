import { amountWithUnit, escapeHTML as e } from './chart.js';
import { LOCALE, dateFormat, formatClock } from './time.js';
import { kgToUnit, weightDate } from './logs.js';
import { i18nOf, checkInRowLabel, effectNames, severityInText, severityLabel } from './i18n/labels.js';
import { withEffectiveWeights } from './daily-metrics.js';
import { metricPeriodView,hasAppMeasurements,gridHeadings,gridDayNumber } from './metric-ui.js';
import { garminOn,renderCycleRow } from './garmin-ui.js';
import { valueSources,titleLines } from './intervals-ui.js';
import { recap, recapDate, recapRange, recapNavigation, shiftRecap, weekStart, recapWeekday, recapGridOffset, RECAP_PERIODS } from './recap.js';

import { addDays, validDate } from './planner.js';
import { renderMonthPicker, renderYearPicker, renderMonthCalendar } from './logs-ui.js';
export { changeRecap } from './recap.js';
export { recapNavigation } from './recap.js';

// The model's rows with the names a person reads. recap.js is part of the Worker, which has no
// catalog, so its rows hold codes and stored names and are labelled here.
const ROUTE_ROWS={'Injection':'values.route.injections','By mouth':'values.route.byMouth'};
const labelled=(model,data,i18n)=>({...model,medicines:model.medicines.map(row=>({...row,label:i18n.t(ROUTE_ROWS[row.route])})),
  effects:model.effects.map(row=>({...row,label:effectNames(data,i18n)({id:row.id,name:row.label})})).sort((a,b)=>a.label.localeCompare(b.label)||a.key.localeCompare(b.key))});
// i18n-3-5: Recap's words are the catalog's (logbook.recap.*). recap.js keeps its English for the Worker
// (RECAP_ROWS phrases, period names, dates); this screen says them by the row's key and answer, and its
// dates and weekdays follow the locale, with recap.js's fixed English parts when there is none.
// Each check-in answer: its words, and its whole sentence with the number of days.
const ANSWERS={
  feeling:[['logbook.recap.feeling.good','logbook.recap.feeling.goodDays'],['logbook.recap.feeling.ok','logbook.recap.feeling.okDays'],['logbook.recap.feeling.poor','logbook.recap.feeling.poorDays']],
  hunger:[['logbook.recap.hunger.none','logbook.recap.hunger.noneDays'],['logbook.recap.hunger.some','logbook.recap.hunger.someDays'],['logbook.recap.hunger.strong','logbook.recap.hunger.strongDays']],
  cravings:[['logbook.recap.cravings.none','logbook.recap.cravings.noneDays'],['logbook.recap.cravings.some','logbook.recap.cravings.someDays'],['logbook.recap.cravings.strong','logbook.recap.cravings.strongDays']],
  readiness:[['logbook.recap.readiness.high','logbook.recap.readiness.highDays'],['logbook.recap.readiness.ok','logbook.recap.readiness.okDays'],['logbook.recap.readiness.low','logbook.recap.readiness.lowDays']],
};
const EMPTY={feeling:'logbook.recap.feeling.empty',hunger:'logbook.recap.hunger.empty',cravings:'logbook.recap.cravings.empty',readiness:'logbook.recap.readiness.empty'};
// A side effect's days by severity (mild, moderate, severe, not recorded), each with its number of days.
const SEVERITY_DAYS=['logbook.recap.effect.mild','logbook.recap.effect.moderate','logbook.recap.effect.severe','logbook.recap.effect.unknown'];
// The words of the week and month periods.
const PERIOD={week:{name:'logbook.recap.period.week',last:'logbook.recap.last.week',this:'logbook.recap.this.week',previous:'logbook.recap.previous.week',earlier:'logbook.recap.earlier.week',later:'logbook.recap.later.week',choose:'logbook.recap.choose.week',back:'logbook.recap.back.week',picker:'logbook.recap.picker.week'},
  month:{name:'logbook.recap.period.month',last:'logbook.recap.last.month',this:'logbook.recap.this.month',previous:'logbook.recap.previous.month',earlier:'logbook.recap.earlier.month',later:'logbook.recap.later.month',choose:'logbook.recap.choose.month',back:'logbook.recap.back.month',picker:'logbook.recap.picker.month'}};
const answerOf=(row,i)=>row.phrases&&Object.hasOwn(ANSWERS,row.key)?ANSWERS[row.key][i]:null;
const rowName=(row,i18n)=>Object.hasOwn(ANSWERS,row.key)&&row.phrases?checkInRowLabel(row.key,i18n):row.label;
// A period's dates follow the viewer's locale (settings.locale). Without one, and in British English,
// they are recap.js's fixed parts: the same text in every browser.
const fixedParts=locale=>!locale||locale===LOCALE;
const dayText=(day,locale)=>recapDate(day,locale);
const rangeText=(start,end,locale)=>fixedParts(locale)?recapRange(start,end):dateFormat({timeZone:'UTC',day:'numeric',month:'short',year:'numeric'},locale).formatRange(new Date(start+'T12:00:00Z'),new Date(end+'T12:00:00Z'));
// The period's name, as recap.js recapPeriod names it, in the viewer's words.
export function periodLabel(p,{t}=i18nOf(),locale) {
  const words=PERIOD[p.key];
  if(p.rolling)return t(words.last);
  if(p.start===p.current)return t(words.this);
  if(p.start===shiftRecap(p.current,p.key,-1))return t(words.previous);
  if(p.key==='month')return dateFormat({timeZone:'UTC',month:'long',year:'numeric'},locale).format(new Date(p.start+'T12:00:00Z'));
  return rangeText(p.start,p.end,locale);
}
// "Felt good on 3 days": one whole sentence per answer.
const answerClause=(row,i,count,i18n)=>answerOf(row,i)?i18n.tn(answerOf(row,i)[1],count):`${row.phrases[i]} on ${i18n.tn('counts.day',count)}`;
export const answerClauses=(row,i18n=i18nOf())=>row.counts.flatMap((count,i)=>count?[answerClause(row,i,count,i18n)]:[]);
export function effectSentence(row,i18n=i18nOf()) {
  const severities=row.counts.flatMap((count,i)=>count?[i18n.tn(SEVERITY_DAYS[i],count)]:[]);
  return i18n.tn('logbook.recap.effect.sentence',row.recorded,{name:row.label,severities:severities.join(', ')});
}
export function recapWeight(model,settings,{t,tn}=i18nOf()) {
  const rows=model.weights;if(!rows.length)return '';
  const first=rows[0],last=rows.at(-1),zone=settings.timezone,unit=settings.weight_unit??'kg';
  const value=row=>amountWithUnit(kgToUnit(row.kg,unit).toFixed(1),unit);
  const date=row=>recapDate(weightDate(row,zone),settings.locale);
  const weighIns=tn('counts.weighIn',rows.length);
  if(rows.length===1)return t('logbook.recap.weight.one',{weight:value(last),date:date(last),weighIns});
  if(weightDate(first,zone)===weightDate(last,zone))return last.date_only?t('logbook.recap.weight.dayNoTime',{weight:value(last),date:date(last),weighIns}):t('logbook.recap.weight.dayAt',{weight:value(last),date:date(last),time:formatClock(Date.parse(last.occurred_at),settings),weighIns});
  return t('logbook.recap.weight.range',{first:value(first),firstDate:date(first),last:value(last),lastDate:date(last),weighIns});
}
const pickerDate=p=>p.rolling?p.today:p.start;
export const recapDayLabel=(day,period,locale)=>period.key==='month'?gridDayNumber(day,period,locale):!fixedParts(locale)?dateFormat({timeZone:'UTC',weekday:'short'},locale).format(new Date(day+'T12:00:00Z')):recapWeekday(day);
export function renderRecapDates(period,label,renderDay,locale) {
  const month=period.key==='month',offset=recapGridOffset(period);
  return `<div class="recap-date-grid${month?' recap-month':''}${month&&period.rolling?' recap-rolling':''}">${month?`<div class="recap-weekdays" aria-hidden="true">${gridHeadings(period,locale).map(day=>`<span>${day}</span>`).join('')}</div>`:''}<div class="recap-strip" role="group" aria-label="${e(label)}">${'<span class="recap-pad" aria-hidden="true"></span>'.repeat(offset)}${period.days.map(renderDay).join('')}</div></div>`;
}
const swatch=state=>`<span class="recap-swatch ${state}" aria-hidden="true"></span>`;
// A day square's spoken label: one whole sentence for each state.
const cellLabel=({t},day,name,state,values,mixed)=>state==='future'?t('logbook.recap.cell.future',{day,name}):state==='missing'?t('logbook.recap.cell.missing',{day,name}):t(mixed?'logbook.recap.cell.mixed':'logbook.recap.cell.values',{day,name,values});
export function renderRecapStrip(row,model,index,i18n=i18nOf(),locale) {
  const name=rowName(row,i18n);
  return renderRecapDates(model.period,i18n.t('logbook.recap.byDay',{name}),(day,indexInPeriod)=>{
    const cell=row.cells[indexInPeriod];
    const values=cell.values.map(i=>answerOf(row,i)?i18n.t(answerOf(row,i)[0]):row.phrases?.[i]??severityInText(i+1,i18n));
    const label=cellLabel(i18n,dayText(cell.day,locale),name,cell.state,values.join('; '),cell.mixed);
    return `<button type="button" class="recap-day" data-recap-day="${cell.day}" data-recap-cell="${index}-${cell.day}" aria-label="${e(label)}" aria-haspopup="dialog"${cell.day===model.period.today?' aria-current="date"':''}><span class="recap-swatch ${cell.state}${cell.mixed?' mixed':''}" aria-hidden="true"></span><span aria-hidden="true">${recapDayLabel(cell.day,model.period,locale)}</span></button>`;
  },locale);
}
export function renderRecapNavigation(p,i18n=i18nOf(),locale) {
  const {th}=i18n,words=PERIOD[p.key],label=periodLabel(p,i18n,locale);
  return `<div class="recap-periods" role="group" aria-label="${th('logbook.recap.period.label')}">${RECAP_PERIODS.map(([key])=>`<button type="button" data-recap-period="${key}" aria-pressed="${p.key===key}">${th(PERIOD[key].name)}</button>`).join('')}</div><div class="recap-navigation"><button type="button" data-recap-step="-1" aria-label="${th(words.earlier)}"${p.canPrevious?'':' disabled'}>←</button><h2 id="recap-period-title"><button type="button" class="month-title" data-recap-picker aria-haspopup="dialog" aria-label="${th(words.choose,{},{label})}"${p.hasHistory?'':' disabled'}>${e(label)}<span class="month-title-caret" aria-hidden="true">▾</span></button></h2><button type="button" data-recap-step="1" aria-label="${th(words.later)}"${p.canNext?'':' disabled'}>→</button></div>${p.rolling?`<p>${e(rangeText(p.start,p.end,locale))}</p>`:''}${p.hasHistory?(p.rolling||p.canPrevious?'':`<p class="fine">${th('logbook.recap.firstPeriod')}</p>`):`<p class="fine">${th('logbook.recap.noHistory')}</p>`}${!p.rolling?`<button type="button" class="text-action" data-recap-current>${th(words.back)}</button>`:''}`;
}
export function renderRecapMedicines(model,i18n=i18nOf(),locale) {
  if(!model.medicines.length)return '';
  const {th,t,tn}=i18n;
  return `<section class="recap-medicines"><h2>${th('logbook.recap.medicines.title')}</h2><p class="fine">${th('logbook.recap.medicines.note')}</p>${model.medicines.map((row,index)=>`<section class="recap-metric"><h3>${e(row.label)}</h3>${renderRecapDates(model.period,t('logbook.recap.byDay',{name:row.label}),(day,i)=>{
    const count=row.cells[i].count,future=day>model.period.today,name=row.label,shown=dayText(day,locale);
    const label=future?t('logbook.recap.cell.future',{day:shown,name}):count?tn('logbook.recap.cell.doses',count,{day:shown,name}):t('logbook.recap.cell.missing',{day:shown,name});
    return `<button type="button" class="recap-day" data-recap-day="${day}" data-recap-cell="medicine-${index}-${day}" aria-label="${e(label)}" aria-haspopup="dialog"${day===model.period.today?' aria-current="date"':''}><span class="recap-swatch recap-medicine-mark ${future?'future':count?'logged':'missing'}" aria-hidden="true">${!future&&count?(count===1?'◆':count):''}</span><span aria-hidden="true">${recapDayLabel(day,model.period,locale)}</span></button>`;
  },locale)}</section>`).join('')}</section>`;
}
// 19a: the printable report for the dates shown here, for the owner only (report-ui.js reads this address).
const reportLink=(data,p)=>data.view_context||!p.hasHistory?'':`<p class="fine"><a href="#report/recap/${p.start}/${p.end<p.today?p.end:p.today}">${i18nOf(data).th('logbook.recap.report')}</a></p>`;
// {html, garmin, intervals}: garmin (intervals) when the weight line shows a Garmin (Intervals.icu) weight.
function renderRecapBase(data,model) {
  const i18n=i18nOf(data),{t,th,tn}=i18n,p=model.period,weight=recapWeight(model,data.settings,i18n),locale=data.settings.locale;
  const severity=n=>e(severityLabel(n,i18n)),days=tn('counts.day',p.reached),unknown=model.effects.some(row=>row.counts[3]);
  const coverage=row=>row.recorded?th(p.partial?'logbook.recap.recordedSoFar':'logbook.recap.recorded',{},{recorded:row.recorded,days}):'';
  const sentences=row=>row.counts.flatMap((count,i)=>count?[`<li>${swatch(['low','mid','high'][i])}<span>${e(answerClause(row,i,count,i18n))}</span></li>`]:[]).join('');
  return {...valueSources(data,model.weights),html:`<header class="page-heading"><h1>${th('logbook.recap.title')}</h1></header><section class="panel recap-panel" aria-labelledby="recap-period-title">${renderRecapNavigation(p,i18n,locale)}${p.rolling||p.ranged?'':`<p>${th('logbook.recap.dates',{},{start:dayText(p.start,locale),end:dayText(p.end,locale)})}</p>`}<p class="fine">${p.rolling||p.partial?th('logbook.recap.zoneThrough',{},{zone:p.zone,date:dayText(p.today,locale)}):e(p.zone)}</p>${reportLink(data,p)}${model.checkinDays||model.effects.length?`<p>${th(p.partial?'logbook.recap.checkInsSoFar':'logbook.recap.checkIns',{},{count:model.checkinDays,days})}</p>`:''}${!model.checkinDays&&!model.effects.length?`<p>${th('logbook.recap.none')}</p>`:''}${p.days.length>p.reached?`<p class="fine">${e(tn('logbook.recap.notReached',p.days.length-p.reached))}</p>`:''}<p class="fine">${th('logbook.recap.tapDay')}</p>${renderRecapMedicines(model,i18n,locale)}${model.rows.map((row,index)=>`<section class="recap-metric"><div class="section-heading"><h3>${e(rowName(row,i18n))}</h3>${row.recorded?`<p class="fine">${coverage(row)}</p>`:''}</div>${row.recorded?`<ul class="recap-sentences">${sentences(row)}</ul>`:`<p>${e(Object.hasOwn(EMPTY,row.key)?t(EMPTY[row.key]):row.empty)}</p>`}${renderRecapStrip(row,model,index,i18n,locale)}</section>`).join('')}<h2 class="recap-effects-title">${th('logbook.recap.effects.title')}</h2>${model.effects.map((row,index)=>`<section class="recap-metric"><h3>${e(row.label)}${row.own?` <span class="pill">${th('logbook.recap.effects.own')}</span>`:''}</h3><p>${e(effectSentence(row,i18n))}</p>${renderRecapStrip(row,model,index+4,i18n,locale)}</section>`).join('')||`<p>${th('logbook.recap.effects.none')}</p><p class="fine">${th('logbook.recap.effects.noneNote')}</p>`}<div class="recap-key" aria-label="${th('logbook.recap.key.label')}"><span>${swatch('low')}${severity(1)}</span><span>${swatch('mid')}${severity(2)}</span><span>${swatch('high')}${severity(3)}</span><span>${swatch('missing')}${th('logbook.recap.key.missing')}</span>${p.partial?`<span>${swatch('future')}${th('logbook.recap.key.future')}</span>`:''}<span>${swatch('mid mixed')}${th('logbook.recap.key.mixed')}</span>${unknown?`<span>${swatch('unknown')}${severity(null)}</span>`:''}</div><p class="fine">${th('logbook.recap.key.note')}${unknown?' '+th('logbook.recap.key.noteUnknown'):''}</p>${weight?`<p class="recap-weight">${th('logbook.recap.weight.line',{},{weight})}</p>`:''}</section>`};
}
// Wellness shows Recap's own day grid: the same navigation, Medicines rows and
// Measurements cells (with Wellness signals), rendered by the same functions,
// so both pages always match. Nothing is drawn without measurements.
// {html, garmin, intervals}: garmin (intervals) when the grid shows a Garmin (Intervals.icu)
// value or a signal from one; the Wellness page then carries the line under its title.
export function signalGridView(data,{period='week',anchor='',now=Date.now()}={}){
  data=withEffectiveWeights(data);
  if(!hasAppMeasurements(data))return {html:'',garmin:false,intervals:false};
  const i18n=i18nOf(data),locale=data.settings.locale,model=labelled(recap(data,{period,anchor,now}),data,i18n),p=model.period,grid=metricPeriodView(data,p);
  // Its title is the catalog's name of the signals (wellness.signals, the same words as SIGNAL_NAME).
  return {...grid,html:`<section class="panel recap-panel wellness-signals" id="wellness-signals" aria-labelledby="wellness-signals-title"><h2 id="wellness-signals-title">${i18n.th('wellness.signals')}</h2><p class="fine">${i18n.th('logbook.recap.grid.note')}</p>${renderRecapNavigation(p,i18n,locale)}${renderRecapMedicines(model,i18n,locale)}${grid.html}</section>`};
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
  const mode=view??(period==='week'?'calendar':'months'),i18n=i18nOf(data),locale=data.settings.locale;
  if(!p.hasHistory)return `<p>${i18n.th('logbook.recap.picker.none')}</p>`;
  if(mode==='years')return renderYearPicker(y,y,max,'recap',{min,max,i18n});
  if(mode==='months')return renderMonthPicker(shown,y,max,'recap',{min,max,i18n});
  // A day's name in the calendar gets its week after "; ".
  return `<p>${i18n.th('logbook.recap.picker.chooseDay')}</p>${renderMonthCalendar(shown,day=>({label:'; '+i18n.t('logbook.recap.picker.dayWeek',{start:dayText(weekStart(day),locale),end:dayText(addDays(weekStart(day),6),locale)}),attributes:day<p.minStart||day>p.today?' disabled':''}),{monthAttribute:'recap-picker-month',dayAttribute:'recap-pick-day',today:p.today,selected:day=>weekStart(day)===(p.rolling?p.current:p.start),i18n})
    .replace('data-recap-picker-month="-1"','data-recap-picker-month="-1"'+(shown<=min?' disabled':''))
    .replace('data-recap-picker-month="1"','data-recap-picker-month="1"'+(shown>=max?' disabled':''))}`;
}
export function renderRecapPicker(data,options={}) {
  const {th}=i18nOf(data);
  return `<dialog id="recap-picker-dialog"${options.staticOpen?' open class="static-dialog"':''} aria-labelledby="recap-picker-title">${options.identity??''}<div class="dialog-heading"><h2 id="recap-picker-title">${th(options.period==='month'?PERIOD.month.picker:PERIOD.week.picker)}</h2><button type="button" data-action="close" aria-label="${th('logbook.recap.picker.closeLabel')}">×</button></div><div data-recap-picker-body>${renderRecapPickerBody(data,options)}</div><button type="button" data-action="close">${th('logbook.recap.picker.close')}</button></dialog>`;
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
