import { escapeHTML as e } from './chart.js';
import { localDate, validDate } from './planner.js';
import { dateFormat } from './time.js';
import { parseDecimal, decimalMark, decimalText } from './decimal.js';
import { renderCheckIns,renderCheckInHistory } from './check-ins-ui.js';
import { renderWeight,weightEntryList } from './logs-ui.js';
import { weightDate,weightFacts } from './logs.js';
import { listRemainder } from './list-disclosure.js';
import { metricIndex, selectMetric, withEffectiveWeights, METRIC_LABELS } from './daily-metrics.js';
import { metricText,sleepParts,automaticSourceHint } from './metric-ui.js';
import { signalGridView } from './recap-ui.js';
import { garminOn,isGarmin,hasCycle,renderCyclePanel } from './garmin-ui.js';
import { detailSource,intervalsValue,valueSources,titleLines } from './intervals-ui.js';
import { english } from './i18n/translator.js';
import { i18nOf } from './i18n/labels.js';

export const WELLNESS_METRICS=Object.freeze(['resting_hr','hrv','sleep_hours']);
export const WELLNESS_BOUNDS=Object.freeze({resting_hr:{min:1,max:300,unit:'bpm'},hrv:{min:0,max:1000,unit:'ms'},sleep_hours:{min:0,max:24,unit:'h'}});
export const HRV_HELP='Apple Health shows SDNN. Garmin, Oura, Whoop and Polar show RMSSD.';
const metricName=metric=>metric==='hrv'?'HRV':METRIC_LABELS[metric].toLowerCase();
const dateText=day=>dateFormat({day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'));
export function wellnessValues(data){
  return [...new Map([...(data.wellness_values??[]),...(data.daily_metric_values??[])].filter(row=>WELLNESS_METRICS.includes(row.metric)&&(data.api_enabled!==false||row.source_kind==='manual'||garminOn(data)&&isGarmin(row)||intervalsValue(data,row))).map(row=>[row.id,row])).values()]
    .sort((a,b)=>b.local_date.localeCompare(a.local_date)||b.id.localeCompare(a.id));
}
// Page order: the quick check-in and one Measurements block (latest values and
// every Log action) first, then Weight, the Recap day grid with Wellness signals
// beside the doses, and all history lists.
export const WELLNESS_TILES=Object.freeze(['weight',...WELLNESS_METRICS]);
export function renderWellness(data,options={}){
  const owner=!data.view_context,values=wellnessValues(data),index=metricIndex({...data,daily_metric_values:values}),now=options.now??Date.now();
  const weights=withEffectiveWeights(data).weights??[];
  const latestOf=metric=>{
    if(metric==='weight'){
      const zone=data.settings.timezone,last=weightFacts(weights,now,zone).last;
      return last&&{metric,value:last.kg,unit:'kg',local_date:weightDate(last,zone)};
    }
    const rows=values.filter(row=>row.metric===metric),days=[...new Set(rows.map(row=>row.local_date))];
    return days.map(day=>selectMetric(index,day,metric).effective).find(Boolean);
  };
  // Garmin: one line under the page title covers every Garmin value on the page,
  // raw or derived (brand rule); sections, cards and rows carry no Garmin label.
  const grid=signalGridView(data,{period:options.period,anchor:options.anchor,now:options.periodNow??now});
  const tiles=WELLNESS_TILES.map(metric=>({metric,latest:latestOf(metric)}));
  const tile=({metric,latest})=>{
    const value=latest?`<p class="wellness-tile-value">${e(metricText(latest,data.settings))}</p><p class="fine">${e(dateText(latest.local_date))}</p>`:'<p>Nothing logged yet.</p>';
    const log=owner?`<button type="button" ${metric==='weight'?'data-log-new':'data-wellness-new'}="${metric}">Log<span class="visually-hidden"> ${e(metricName(metric))}</span></button>`:'';
    return `<li class="wellness-tile" data-wellness-tile="${metric}"><h3>${e(METRIC_LABELS[metric])}</h3>${value}${log}</li>`;
  };
  const history=WELLNESS_METRICS.map(metric=>{
    const rows=values.filter(row=>row.metric===metric);
    const row=item=>`<article class="jab-row" data-compact-entry><div class="entry-content"><div class="entry-heading"><p class="entry-subject">${e(metricText(item,data.settings))}</p><p class="entry-date">${e(dateText(item.local_date))}</p></div></div>${owner?`<div class="row-actions">${item.source_kind==='manual'?`<button type="button" data-wellness-edit="${e(item.id)}">Edit</button>`:''}<button type="button" data-metric-delete="${e(item.id)}">Delete</button></div>`:''}</article>`;
    return `<section class="wellness-measurement" id="wellness-${metric}" aria-labelledby="wellness-${metric}-title"><h3 id="wellness-${metric}-title">${e(METRIC_LABELS[metric])}${metric==='sleep_hours'?'':` <span class="measurement-unit">${WELLNESS_BOUNDS[metric].unit}</span>`}</h3>${rows.length?`<div class="entry-list-container"><div class="entry-list">${rows.slice(0,3).map(row).join('')}${rows.length>3?listRemainder('wellness-'+metric+'-more',rows.length,rows.slice(3).map(row).join('')):''}</div></div>`:'<p>Nothing logged yet.</p>'}</section>`;
  }).join('');
  // History follows the tile order after Check-ins: the weight entries leave the Weight block for a Weight list here.
  const weight=`<section class="wellness-measurement" id="wellness-weight-entries" aria-labelledby="wellness-weight-entries-title"><h3 id="wellness-weight-entries-title">${e(METRIC_LABELS.weight)} <span class="measurement-unit">${e(data.settings.weight_unit??'kg')}</span></h3>${weightEntryList(withEffectiveWeights(data),{now,id:'wellness-weight-more',subject:true})}</section>`;
  const lines=titleLines(data,valueSources(data,[...values,...weights]),grid,{garmin:hasCycle(data)});
  const heading=lines?`<header class="page-heading"><div class="heading-title"><h1>Wellness</h1>${lines}</div></header>`:'<header class="page-heading"><h1>Wellness</h1></header>';
  return `${heading}${renderCheckIns(data,options)}${garminOn(data)?renderCyclePanel(data,{now}):''}<section class="panel wellness-summary" id="wellness-summary" aria-labelledby="wellness-summary-title"><h2 id="wellness-summary-title">Measurements</h2><ul class="wellness-tiles">${tiles.map(tile).join('')}</ul>${automaticSourceHint(data)}</section><section class="page-weight wellness-weight" id="wellness-weight" aria-label="Weight">${renderWeight(data,{...options,section:true})}</section>${grid.html}<section class="wellness-history" id="wellness-history" aria-labelledby="wellness-history-title"><header class="page-heading"><h2 id="wellness-history-title">History</h2></header><section class="wellness-checkins">${renderCheckInHistory(data,options)}</section>${weight}${history}</section>`;
}
export function manualHrvType(data){return data.metric_sources?.find(source=>source.id==='manual')?.hrv_type??wellnessValues(data).find(row=>row.source_id==='manual'&&row.metric==='hrv')?.hrv_type??null;}
export function renderWellnessForm(data,{metric,item=null,now=Date.now(),staticOpen=false,locale}={}){
  const bounds=WELLNESS_BOUNDS[metric];if(!bounds)throw new Error('Choose a Wellness measurement.');
  const zone=item?.timezone??data.settings.timezone,today=localDate(now,zone),type=manualHrvType(data),title=(item?'Edit ':'Log ')+metricName(metric);
  const sleep=item?sleepParts(item.value):{hours:'',minutes:0};
  return `<dialog id="wellness-dialog"${staticOpen?' open class="static-dialog"':''} aria-labelledby="wellness-dialog-title"><form><div class="dialog-heading"><h2 id="wellness-dialog-title">${e(title)}</h2><button type="button" data-action="close" aria-label="Close dialog">×</button></div>${detailSource(data,item)}<label>Date<input type="date" name="date" value="${e(item?.local_date??today)}" max="${today}" required${item?' readonly':''}></label>${item?'<p class="fine">To change the date, delete this value and add it again.</p>':''}${metric==='sleep_hours'?`<div class="form-grid"><label>Hours<input name="hours" type="number" inputmode="numeric" min="0" max="24" step="1" value="${e(sleep.hours)}" required aria-describedby="wellness-value-hint"></label><label>Minutes<input name="minutes" type="number" inputmode="numeric" min="0" max="59" step="1" value="${e(sleep.minutes)}" required aria-describedby="wellness-value-hint"></label></div>`:`<label>${e(METRIC_LABELS[metric])} (${bounds.unit})<input name="value" type="text" inputmode="${metric==='resting_hr'?'numeric':'decimal'}" value="${metric==='resting_hr'?e(item?.value??''):decimalText(item?.value,decimalMark(locale))}" required aria-describedby="wellness-value-hint"></label>`}<p class="fine" id="wellness-value-hint">${metric==='resting_hr'?'1 to 300 whole beats per minute.':metric==='hrv'?'0 to 1,000 milliseconds.':'Use the date you woke up. Whole hours 0-24 and minutes 0-59, up to 24 hours in total.'}</p>${metric==='hrv'?type?`<p>HRV type: <strong>${e(type)}</strong></p><p class="fine">The Manual source keeps this type for future entries.</p>`:'<label>HRV type<select name="type" required><option value="">Choose type</option><option value="SDNN">SDNN</option><option value="RMSSD">RMSSD</option></select></label>':''}${metric==='hrv'?`<p class="fine">${HRV_HELP}</p>`:''}<p role="alert" class="form-error"></p><div class="button-row"><button class="primary" type="submit">Save</button></div></form></dialog>`;
}
export function wellnessPayload(data,metric,fields,item=null,now=Date.now()){
  const bounds=WELLNESS_BOUNDS[metric];if(!bounds)throw new Error('Choose a Wellness measurement.');
  const timezone=item?.timezone??data.settings.timezone,date=item?.local_date??fields.date;
  if(!validDate(date)||date>localDate(now,timezone))throw new Error('Choose a valid date up to today.');
  let value;
  if(metric==='sleep_hours'){
    const whole=(field,max)=>/^\d+$/.test(String(field??'').trim())&&Number(field)<=max;
    if(!whole(fields.hours,24)||!whole(fields.minutes,59))throw new Error('Enter whole hours from 0 to 24 and minutes from 0 to 59.');
    const total=Number(fields.hours)*60+Number(fields.minutes);
    if(total>1440)throw new Error('Sleep cannot be more than 24 hours.');
    value=total/60;
  }else value=parseDecimal(fields.value,{min:bounds.min,max:bounds.max});
  if(!Number.isFinite(value))throw new Error(`Enter a value from ${bounds.min} to ${bounds.max} ${bounds.unit}.`);
  if(metric==='resting_hr'&&!Number.isInteger(value))throw new Error('Enter whole beats per minute.');
  const type=manualHrvType(data)??fields.type;
  if(metric==='hrv'&&!['SDNN','RMSSD'].includes(type))throw new Error('Choose SDNN or RMSSD.');
  return {metric,date,timezone,value,unit:bounds.unit,...(metric==='hrv'?{type}:{})};
}
// The server names these refusals by their code, written with spaces (worker.js, daily-metrics).
const METRIC_ERRORS={manual_metric_exists:'errors.metric.manualExists',hrv_type_conflict:'errors.metric.hrvType',measurement_identity_changed:'errors.metric.identity',state_changed:'errors.metric.changed'};
export function metricError(error,{t}=english) {
  const code=[error.code,String(error.message).replaceAll(' ','_')].find(name=>Object.hasOwn(METRIC_ERRORS,name??''));
  return code?t(METRIC_ERRORS[code]):error.message;
}
export function openWellness(metric,{data,dialogRoot,api,load,message,canSubmit=()=>true},item=null){
  if(data.view_context||!canSubmit())return;
  dialogRoot.innerHTML=renderWellnessForm(data,{metric,item});
  const dialog=dialogRoot.querySelector('#wellness-dialog'),form=dialog.querySelector('form'),button=form.querySelector('[type="submit"]');let busy=false;
  dialog.addEventListener('close',()=>{if(dialogRoot.contains(dialog))dialogRoot.innerHTML='';});
  dialog.querySelector('[data-action="close"]').onclick=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy||!canSubmit())return;busy=true;button.disabled=true;
    try{
      const payload=wellnessPayload(data,metric,Object.fromEntries(new FormData(form)),item);
      await api('daily-metrics'+(item?'/'+encodeURIComponent(item.id):''),item?'PUT':'POST',payload);
      dialog.close();await load();message('Measurement saved.');
    }catch(error){form.querySelector('[role="alert"]').textContent=metricError(error,i18nOf(data));busy=false;button.disabled=false;}
  });
  dialog.showModal();
}
export function wellnessClick(button,context){
  const d=button.dataset;if(!d.wellnessNew&&!d.wellnessEdit)return false;
  if(context.data.view_context||context.canSubmit?.()===false)return true;
  const row=wellnessValues(context.data).find(row=>row.id===d.wellnessEdit);
  if(d.wellnessNew)openWellness(d.wellnessNew,context);
  else if(row?.source_kind==='manual')openWellness(row.metric,context,row);
  return true;
}
export async function loadWellness(data,api,current=()=>true){
  const values=[...(data.wellness_values??[])],seen=new Set();let cursor=data.wellness_cursor;
  while(cursor){
    if(!current())throw Object.assign(new Error('The selected view changed.'),{stale:true});
    if(seen.has(cursor))throw new Error('Wellness history could not be loaded.');seen.add(cursor);
    const page=await api('measurements?wellness_cursor='+encodeURIComponent(cursor),'GET',undefined,{valid:current});
    if(!current())throw Object.assign(new Error('The selected view changed.'),{stale:true});
    if(page.metric_version!==data.metric_version||data.view_context&&['id','link_version','subject_revision','role','shared_name','coach_rename','picker_code'].some(k=>page.view_context?.[k]!==data.view_context[k]))throw new Error('Measurements changed. Reload the view.');
    values.push(...page.wellness_values);cursor=page.wellness_cursor;
  }
  return {...data,wellness_values:values,wellness_cursor:null};
}
