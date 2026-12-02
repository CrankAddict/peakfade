import { medicationUnit } from './catalog.js';
import { amountWithUnit, mg, keepMg, escapeHTML as e } from './chart.js';
import { kgToUnit } from './logs.js';
import { dateFormat } from './time.js';
import { localDate,addDays } from './planner.js';
import { METRICS,METRIC_LABELS,metricIndex,selectMetric,hasImportedMeasurements,automaticSources,sourceOrder,providerShown } from './daily-metrics.js';
import { signalContext,hasSignalData,bodyStatusSources,SIGNAL_NAME,SDNN_RULE,MIN_REASON,MIN_BASELINE_VALUES,BODY_STATUS_NAME,formatSeconds } from './wellness-signals.js';
import { recapMedicine,recapDate,recapGridHeadings,recapGridOffset,recapDayNumber } from './recap.js';
import { garminOn,garminConnected } from './garmin-ui.js';
import { intervalsOn,intervalsValue,intervalsConnected,noteLine,INTERVALS_SOURCES,entrySource,valueSources,mergeSources } from './intervals-ui.js';
import { i18nOf,sourceLabel } from './i18n/labels.js';
// 127a: an automatic source is a connected Garmin or Intervals.icu, or a key or AI connection that has delivered values (shown only while the API switch is on).
export const hasAutomaticSource=data=>garminConnected(data)||intervalsConnected(data)||data.api_enabled!==false&&[...(data.daily_metric_values??[]),...(data.wellness_values??[]),...(data.metric_summary?.latest??[])].some(row=>row.source_kind==='api_key');
// The whole hint is one link; its decided words ("Set up automatic sync") live here only.
export const SOURCE_HINT_TEXT='Set up automatic sync';
export function automaticSourceHint(data){
  if(data.view_context||!garminOn(data)&&!intervalsOn(data)&&data.api_enabled!==true||hasAutomaticSource(data))return '';
  return `<p class="fine" data-source-hint><a href="#settings/connections">${e(SOURCE_HINT_TEXT)}</a></p>`;
}

export function sleepParts(value){
  const total=Math.round(value*60);
  return {hours:Math.floor(total/60),minutes:total%60};
}
export function sleepText(value){
  const {hours,minutes}=sleepParts(value);
  return `${hours} h${minutes?' '+minutes+' min':''}`;
}
export function metricText(row,settings){
  if(row.metric==='weight'){
    const unit=settings.weight_unit??'kg';
    return amountWithUnit(kgToUnit(row.value,unit).toFixed(1),unit);
  }
  if(row.metric==='sleep_hours')return sleepText(row.value);
  return `${row.value} ${row.unit}${row.hrv_type?' · '+row.hrv_type:''}`;
}
const dayText=day=>dateFormat({day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'));
export const APP_METRICS=METRICS;
export const RECAP_METRICS=APP_METRICS.filter(metric=>metric!=='weight');
export const hasAppMeasurements=data=>hasImportedMeasurements(data)||!!data.metric_summary?.has_manual_wellness||[...(data.wellness_values??[]),...(data.daily_metric_values??[])].some(row=>row.source_kind==='manual'&&RECAP_METRICS.includes(row.metric));
const periodData=data=>({...data,daily_metric_values:[...(data.daily_metric_values??[]),...(data.recap_metric_values??[])].filter(row=>data.api_enabled!==false||row.source_kind==='manual'||data.garmin_enabled===true&&row.source_id==='garmin'||intervalsValue(data,row))});
const shownSource=(row,data)=>sourceLabel(entrySource(row),row,i18nOf(data));
function selectionText(selection,data){
  if(selection.effective)return `<span>${e(metricText(selection.effective,data.settings))}</span><span class="measurement-source">${e(shownSource(selection.effective,data))}</span>`;
  return '<span class="muted">Not recorded</span>';
}
// Wellness signals (Section 11 wellness rules). Colour is never the only cue:
// every coloured cell also has a symbol and its state in the accessible name.
// Body status 7 (161a): each signal names its direction (HRV is only flagged when lower, resting
// HR only when higher); SIGNAL_WORDS are the key's paired words for both.
export const SIGNAL_WORDS=Object.freeze({green:'Within your normal',amber:'Low / high',red:'Very low / very high',unavailable:'No signal'});
export const HRV_SIGNAL_WORDS=Object.freeze({green:'Within your normal',amber:'Low',red:'Very low',unavailable:'No signal'});
export const RESTING_HR_SIGNAL_WORDS=Object.freeze({green:'Within your normal',amber:'High',red:'Very high',unavailable:'No signal'});
export const SLEEP_SIGNAL_WORDS=Object.freeze({green:'7 h or more',amber:'Under 7 h',red:'Under 5 h',unavailable:'No signal'});
export const SIGNAL_MARKS=Object.freeze({hrv:{green:'✓',amber:'↓',red:'↓↓'},resting_hr:{green:'✓',amber:'↑',red:'↑↑'},sleep_hours:{green:'✓',amber:'↓',red:'↓↓'},ri:{green:'✓',amber:'↓',red:'↓↓'}});
// Body status 2: one short help text under the grids and in the day pop-up.
export const SIGNAL_HELP="Body status combines sleep, HRV and resting heart rate as Section 11 does: Good, Watch or Strain. HRV and resting heart rate are compared with your own 7-day normal, sleep with 7 and 5 hours. Peakfade adds one rule: a normal needs at least 3 values. Dose days are context only. Not medical advice.";
// Body status (owner decisions 135, 136): Section 11's result in plain words.
// Good, Watch and Strain use the existing colours and symbols; no training words.
// Body status 5 (150a): Pending has its own neutral symbol, distinct from the no-status dash.
export const BODY_STATUS_WORDS=Object.freeze({green:'Good',amber:'Watch',red:'Strain',pending:'Pending',unavailable:'No status'});
export const BODY_STATUS_MARKS=Object.freeze({green:'✓',amber:'↓',red:'↓↓',pending:'…',unavailable:'–'});
// Body status 5 (150a): the Pending reason, as short as possible, e.g. "Needs 3 days: HRV 1, resting HR 2."
const PENDING_NAMES=Object.freeze({hrv:'HRV',resting_hr:'resting HR'});
export const pendingText=building=>`Needs ${MIN_BASELINE_VALUES} days: ${building.map(b=>`${PENDING_NAMES[b.metric]} ${b.baseline_values}`).join(', ')}.`;
const LEVEL_STATUS=Object.freeze({good:'green',watch:'amber',strain:'red'});
const READINESS_ROWS=['sleep','hrv','rhr'],ROW_NAMES={sleep:'sleep',hrv:'HRV',rhr:'resting HR'};
// Body status 7 (158a, 159a): the badge carries the strength, so a reason names only the signal
// and its direction; amber and red share one phrase. Names: sleep, HRV, resting HR.
const READINESS_PHRASES=Object.freeze({sleep:{amber:'sleep under 7 h',red:'sleep under 5 h'},hrv:{amber:'HRV low',red:'HRV low'},
  rhr:{amber:'resting HR high',red:'resting HR high'},ri:{amber:'HRV and resting HR together off normal',red:'HRV and resting HR together off normal'}});
const capital=text=>text.charAt(0).toUpperCase()+text.slice(1);
// "a", "a and b", "a, b and c" (round 3 removed the shared helper with the Manual entry line).
const names=labels=>labels.length<3?labels.join(' and '):labels.slice(0,-1).join(', ')+' and '+labels.at(-1);
const inRow=days=>`, ${days} days in a row`;
// {status, word, line, overview, limited}: one plain reason for the level that Section 11's
// ladder chose, naming the Recovery Index in plain words when it decides the level. The ladder
// logic is unchanged; only words and joining changed in round 7. overview is the Overview text:
// with several P0 or P1 items only the first (deciding) one (160a); line is the pop-up's full text.
export function bodyStatusText(signals){
  const body=signals.body_status,d=signals.readiness_decision,s=d.signals;
  // Pending carries only its line: the limited-data note would repeat what it says.
  if(body.status==='pending'){const line=pendingText(body.building);return {status:'pending',word:BODY_STATUS_WORDS.pending,line,overview:line,limited:''};}
  if(!body.level){const line='No signal for sleep, HRV or resting HR.';return {status:'unavailable',word:BODY_STATUS_WORDS.unavailable,line,overview:line,limited:''};}
  const status=LEVEL_STATUS[body.level],off=state=>READINESS_ROWS.filter(key=>s[key]?.status===state).map(key=>READINESS_PHRASES[key][state]);
  const alert=metric=>signals.alerts.find(a=>a.metric===metric),runs=severities=>['hrv','rhr'].flatMap(metric=>{
    const a=alert(metric);return a&&severities.includes(a.severity)&&a.persistence_days>=2?[READINESS_PHRASES[metric].red+inRow(a.persistence_days)]:[];});
  // P0 and P1: one sentence per item, in the existing order.
  let items=null,line;
  if(d.priority===0)items=[...(s.ri.status==='red'?[READINESS_PHRASES.ri.red]:[]),...runs(['alarm'])];
  else if(d.priority===1){
    const ri=alert('recovery_index');
    items=[READINESS_PHRASES.ri.amber+(ri?.persistence_days>=2?inRow(ri.persistence_days):''),...runs(['warning','alarm'])];
  }
  if(items)line=items.map(item=>capital(item)+'.').join(' ');
  else if(d.priority===2)line=capital([...off('red'),...off('amber')].join(', '))+'.';
  else{
    const green=READINESS_ROWS.filter(key=>s[key].status==='green').map(key=>ROW_NAMES[key]),amber=off('amber'),inRange=`${capital(names(green))} in range.`;
    line=amber.length?capital(amber[0])+'.'+(green.length?' '+inRange:''):inRange;
  }
  // Section 11's limited-data note: P3 with more than 3 of its 6 signals unavailable.
  const available=READINESS_ROWS.filter(key=>s[key].status!=='unavailable').map(key=>ROW_NAMES[key]);
  const limited=d.priority===3&&d.signal_summary.unavailable>3?`Limited data: ${names(available)} only.`:'';
  return {status,word:BODY_STATUS_WORDS[status],line,overview:items?.length>1?capital(items[0])+'.':line,limited};
}
const bodyBadge=status=>`<span class="signal-badge signal-${status}"><span aria-hidden="true">${BODY_STATUS_MARKS[status]} </span>${e(BODY_STATUS_WORDS[status])}</span>`;
// Body status 4 (143a): Peakfade's SDNN rule is said once per screen. The day pop-up says it
// here, in the HRV row of an SDNN day; the grids say it in the caption under the HRV heading.
// 146a: no device name, since SDNN values can come from any source (for example a Shortcut).
export const SDNN_SIGNAL_NOTE="SDNN HRV is compared only with SDNN values: Peakfade's rule, not Section 11's.";
// Peakfade minimum (67b) and Section 11 persistence: plain facts, never advice.
export const minimumText=signal=>`No 7-day normal yet: ${signal.baseline_values} of the 3 values needed (Peakfade's rule).`;
export const runText=(metric,signal)=>!signal.persists_over_2_days?'':metric==='ri'?`Below 0.70 for ${signal.persistence_days} days in a row.`:`${metric==='hrv'?'Very low':'Very high'}, ${signal.persistence_days} days in a row.`;
const signalWords=(metric,status)=>({sleep_hours:SLEEP_SIGNAL_WORDS,hrv:HRV_SIGNAL_WORDS,resting_hr:RESTING_HR_SIGNAL_WORDS}[metric]??SIGNAL_WORDS)[status];
const signalMark=(metric,signal)=>signal.status==='unavailable'?'–':SIGNAL_MARKS[metric][signal.status];
const shown=signal=>!!signal&&!(signal.status==='unavailable'&&['not_recorded'].includes(signal.reason));
function signalKey(){
  const chip=(status,mark,words)=>`<span><span class="signal-chip signal-${status}" aria-hidden="true">${mark}</span>${e(words)}</span>`;
  const body=['green','amber','red','pending','unavailable'].map(status=>chip(status,BODY_STATUS_MARKS[status],BODY_STATUS_WORDS[status])).join('');
  return `<h3 class="signal-key-title">${e(SIGNAL_NAME)}</h3><div class="signal-key" aria-label="${e(BODY_STATUS_NAME)} key">${body}</div><div class="signal-key" aria-label="${e(SIGNAL_NAME)} key">${chip('green','✓',SIGNAL_WORDS.green)}${chip('amber','↓ ↑',SIGNAL_WORDS.amber)}${chip('red','↓↓ ↑↑',SIGNAL_WORDS.red)}${chip('unavailable','–',SIGNAL_WORDS.unavailable)}</div><p class="fine signal-help">${e(SIGNAL_HELP)}</p>`;
}
// Attribute the displayed values and signal colours at the page title.
export function metricPeriodView(data,p){
  if(!hasAppMeasurements(data))return {html:'',garmin:false,intervals:false};
  const heading='<h2 id="measurements-title">Measurements</h2>',state=data.metric_period;
  if(data.metric_summary&&(!state||state.from!==p.start||state.to!==p.end||state.status!=='ready'))return {garmin:false,intervals:false,html:`<section class="recap-measurements" aria-labelledby="measurements-title">${heading}<p role="status">${state?.status==='error'?state.reload?'Measurements changed. Reload to see the latest values.':'Measurements could not be loaded.':'Loading measurements.'}</p>${state?.status==='error'?`<button type="button" data-measurements-retry>${state.reload?'Reload measurements':'Try again'}</button>`:''}</section>`};
  const index=metricIndex(periodData(data)),weekdays=recapGridHeadings(p);
  const signals=signalContext(data,{now:p.now}),signalOf=(day,metric)=>day>p.today?null:signals.day(day)[metric];
  const anySignal=p.days.some(day=>RECAP_METRICS.some(metric=>shown(signalOf(day,metric))));
  const displayed=[];
  // Body status first: one cell per day in the same cell style, symbol and key.
  // Body status 2: the cell word (.body-status-word) shows only where every cell is about
  // 60 px or wider (styles.css: recap container 480-719 px, or 900 px and wider with two grids
  // side by side). Narrower cells keep the symbol alone; the word stays in the name and the key.
  const offset=recapGridOffset(p);
  const bodyRow=!anySignal?'':`<section class="recap-metric measurement-metric body-status-metric"><h3>${e(BODY_STATUS_NAME)}</h3><p class="fine">Sleep, HRV and resting heart rate together.</p><div class="measurement-weekdays" aria-hidden="true">${weekdays.map(day=>'<span>'+day+'</span>').join('')}</div><div class="measurement-grid" role="group" aria-label="${e(BODY_STATUS_NAME+' by day')}">${'<span aria-hidden="true"></span>'.repeat(offset)}${p.days.map(day=>{
    const future=day>p.today,recorded=!future&&RECAP_METRICS.some(metric=>shown(signalOf(day,metric))),daySignals=recorded?signals.day(day):null,body=daySignals&&bodyStatusText(daySignals);
    if(daySignals)displayed.push(...bodyStatusSources(daySignals));
    // Body status 5: a Pending cell's name also carries its one reason line.
    const state=future?'Not reached yet':body?`${body.word}${body.limited?', limited data':''}`:'no values recorded',reason=body?.status==='pending'?' '+body.line:'';
    return `<button type="button" class="measurement-day${future?' future':!body?' missing':' signal-'+body.status}" data-recap-day="${day}" data-recap-cell="measurement-body_status-${day}" aria-haspopup="dialog" aria-label="${e(`${dayText(day)}: ${BODY_STATUS_NAME}, ${state}.${reason} View day details.`)}"${day===p.today?' aria-current="date"':''}><span class="measurement-date" aria-hidden="true">${recapDayNumber(day,p)}${body?`<span class="signal-mark"> ${BODY_STATUS_MARKS[body.status]}</span>`:''}</span>${body?`<span class="body-status-word" aria-hidden="true">${e(body.word)}</span>`:'<span aria-hidden="true"></span>'}</button>`;
  }).join('')}</div></section>`;
  const html=`<section class="recap-measurements" aria-labelledby="measurements-title">${heading}<div class="measurement-metrics">${bodyRow}${RECAP_METRICS.map(metric=>{
    const selections=p.days.map(day=>selectMetric(index,day,metric)),values=selections.filter(s=>s.day<=p.today&&s.effective).map(s=>s.effective),recorded=values.length;
    const types=[...new Set(values.map(row=>row.hrv_type).filter(Boolean))];
    const unit=metric==='sleep_hours'?'':metric==='hrv'?'ms'+(types.length?' · '+types.join(' / '):''):'bpm';
    // 143a: the grid's one statement of Peakfade's SDNN rule (the key help has none). selections
    // follow p.days one to one, so this holds whenever the period has a coloured SDNN HRV signal.
    const sdnnRow=metric==='hrv'&&selections.some(s=>signalOf(s.day,'hrv')?.rule===SDNN_RULE&&signalOf(s.day,'hrv').status!=='unavailable');
    return `<section class="recap-metric measurement-metric"><h3>${e(METRIC_LABELS[metric])}${unit?` <span class="measurement-unit">${e(unit)}</span>`:''}</h3><p class="fine">Recorded on ${recorded} of ${e(i18nOf(data).tn('counts.day',p.reached))}${p.partial?' so far':''}</p>${sdnnRow?`<p class="fine signal-rule">${e("Signals: Peakfade's SDNN rule, not Section 11's.")}</p>`:''}<div class="measurement-weekdays" aria-hidden="true">${weekdays.map(day=>'<span>'+day+'</span>').join('')}</div><div class="measurement-grid" role="group" aria-label="${e(METRIC_LABELS[metric]+' by day')}">${'<span aria-hidden="true"></span>'.repeat(offset)}${selections.map(s=>{
      const future=s.day>p.today,row=future?null:s.effective;
      const status=future?'Not reached yet':row?metricText(row,data.settings):'Not recorded';
      const value=row?(metric==='sleep_hours'?sleepText(row.value):String(row.value)):'';
      const signal=signalOf(s.day,metric),visible=shown(signal);
      if(row)displayed.push(row);
      if(visible)displayed.push(signal);
      const other=visible&&signal.source_id&&(signal.source_id!==row?.source_id||metric==='hrv'&&signal.hrv_type!==row?.hrv_type)?` from ${metricText({metric,value:signal.value,unit:metric==='hrv'?'ms':'bpm',hrv_type:signal.hrv_type},data.settings)}`:'';
      // 147a: the cell's name says no rule; the line under the HRV heading states Peakfade's SDNN rule once (143a).
      const spoken=!visible?'':signal.reason===MIN_REASON?` Wellness signal${other}: no 7-day normal yet, ${signal.baseline_values} of the 3 values needed.`:
        ` Wellness signal${other}: ${signalWords(metric,signal.status).toLowerCase()}${signal.persists_over_2_days?`, ${signal.persistence_days} days in a row`:''}.`;
      return `<button type="button" class="measurement-day${future?' future':!row?' missing':''}${visible?' signal-'+signal.status:''}" data-recap-day="${s.day}" data-recap-cell="measurement-${metric}-${s.day}" aria-haspopup="dialog" aria-label="${e(dayText(s.day)+': '+METRIC_LABELS[metric]+', '+status+'.'+spoken+' View day details.')}"${s.day===p.today?' aria-current="date"':''}><span class="measurement-date" aria-hidden="true">${recapDayNumber(s.day,p)}${visible?`<span class="signal-mark"> ${signalMark(metric,signal)}</span>`:''}</span><span aria-hidden="true">${e(value)}</span></button>`;
    }).join('')}</div></section>`;
  }).join('')}</div>${anySignal?signalKey():''}</section>`;
  return {html,...valueSources(data,displayed)};
}
// The day dialog's Wellness signals: Body status, then value, 7-day normal,
// change and colour per measurement, sleep pattern and dose context, as plain facts.
const one=value=>Number(value).toFixed(1);
function badge(metric,signal){
  return `<span class="signal-badge signal-${signal.status}"><span aria-hidden="true">${signalMark(metric,signal)} </span>${e(signalWords(metric,signal.status))}</span>`;
}
function unavailableText(signal,data,metric){
  return {outside_valid_range:metric==='hrv'?'HRV outside 10 to 250 ms.':'Value outside the range a signal uses.',
    hrv_type_unknown:'HRV type not recorded.',not_recorded:'Not recorded.',needs_hrv_and_resting_hr:'Needs HRV and resting heart rate on this day.',
    [MIN_REASON]:metric==='ri'?"Needs a 7-day normal for both HRV and resting heart rate: at least 3 values each (Peakfade's rule).":minimumText(signal)}[signal.reason]??'Not available.';
}
// Peakfade minimum (132) in the day dialog. Intervals.icu 2: earlier values from every
// source count, so no source is named; an SDNN normal counts only SDNN values.
export const minimumSourceText=(metric,signal)=>`${metric==='hrv'?'HRV':METRIC_LABELS[metric]}: not enough earlier ${metric==='hrv'&&signal.hrv_type==='SDNN'?'SDNN ':''}values to compare yet (${signal.baseline_values} of ${MIN_BASELINE_VALUES}, Peakfade's rule).`;
function metricSignalText(metric,signal,data){
  const unit=metric==='hrv'?'ms':'bpm',value=metric==='sleep_hours'?sleepText(signal.value):metricText({metric,value:signal.value,unit,hrv_type:signal.hrv_type},data.settings);
  if(signal.status==='unavailable'&&signal.reason===MIN_REASON)return `<span class="signal-badge signal-unavailable"><span aria-hidden="true">– </span>No signal</span> ${e(`${value} · ${shownSource(signal,data)}. ${minimumSourceText(metric,signal)}`)}`;
  if(signal.status==='unavailable')return `<span class="signal-badge signal-unavailable"><span aria-hidden="true">– </span>No signal</span> ${e(unavailableText(signal,data,metric))}`;
  let detail=`${value} · ${shownSource(signal,data)}.`;
  const from=()=>i18nOf(data).tn('counts.value',signal.baseline_values);
  if(metric==='hrv'){
    const change=signal.delta_pct===0?'the same as it':`${one(Math.abs(signal.delta_pct))}% ${signal.delta_pct<0?'below':'above'}`;
    detail+=` 7-day normal ${one(signal.baseline_7d)} ms from ${from()}; ${change}.`;
    if(signal.rule===SDNN_RULE)detail+=` ${SDNN_SIGNAL_NOTE}`;
    if(signal.reason==='rmssd_used_over_sdnn')detail+=' This day also has SDNN; Section 11 uses RMSSD.';
  }
  if(metric==='resting_hr'){
    const change=signal.delta_bpm===0?'the same as it':`${one(Math.abs(signal.delta_bpm))} bpm ${signal.delta_bpm<0?'below':'above'}`;
    detail+=` 7-day normal ${one(signal.baseline_7d)} bpm from ${from()}; ${change}.`;
  }
  if(signal.persists_over_2_days)detail+=' '+runText(metric,signal);
  return `${badge(metric,signal)} ${e(detail)}`;
}
function sleepPatternText(pattern,{tn}){
  const usual=pattern.reference.median_formatted;
  if(pattern.status==='not_assessed')return pattern.reason==='incomplete_reference'?`Not assessed: needs a sleep value on all 28 earlier nights (${pattern.reference.observed_nights} of 28 recorded).`:'Not assessed: needs a sleep value on each of the last three nights.';
  const partial=pattern.status==='partial_recent'?` ${tn('counts.nightWithoutValue',7-pattern.recent.observed_nights)}`:'';
  if(pattern.repeat_context)return `The last three nights were each shorter than your usual ${usual} (the middle of 28 earlier nights), ${formatSeconds(pattern.recent.latest_three_difference_sum_seconds)} short together.${partial}`;
  return `Repeated short sleep was not seen in the last three nights (your usual: ${usual}, the middle of 28 earlier nights).${partial}`;
}
function doseText(data,row,day){
  const name=recapMedicine(data,row.last_dose).name,when=row.days_since_last_dose===0?'Dose day':`Day ${row.days_since_last_dose} after dose`;
  const change=row.dose_change?` Dose amount changed from ${mg(row.dose_change.previous_dose,medicationUnit(data,row))} to ${mg(row.dose_change.dose,medicationUnit(data,row))} on ${recapDate(row.dose_change.date)}.`:'';
  return `${name}: ${when}${row.days_since_last_dose?` (logged ${recapDate(row.last_dose_date)})`:''}.${change}`;
}
// {html, garmin, intervals}: garmin (intervals) when a signal is derived from a Garmin (Intervals.icu) value.
function signalDetailsView(data,day,{now=Date.now()}={}){
  if(!hasSignalData(data))return {html:'',garmin:false,intervals:false};
  const signals=signalContext(data,{now}).day(day),recorded=RECAP_METRICS.filter(metric=>shown(signals[metric]));
  const doses=signals.dose_context.length?`<dt>Dose context</dt><dd><ul>${signals.dose_context.map(row=>`<li>${e(keepMg(doseText(data,row,day)))}</li>`).join('')}</ul><p class="fine">Context only; it never changes a colour or the Body status.</p></dd>`:'';
  if(!recorded.length)return {garmin:false,intervals:false,html:`<section class="signal-details"><h3>${e(SIGNAL_NAME)}</h3><p>No sleep, HRV or resting heart rate recorded on this day, so there are no signals and no Body status.</p>${doses?`<dl>${doses}</dl>`:''}</section>`};
  // Body status first with one plain reason line, then Sleep, HRV and Resting heart rate.
  // The Recovery Index has no row; the reason line names it in plain words when it decides.
  const body=bodyStatusText(signals),status=`<dt>${e(BODY_STATUS_NAME)}</dt><dd>${bodyBadge(body.status)} ${e(body.line)}${body.limited?`<p class="fine">${e(body.limited)}</p>`:''}</dd>`;
  const sources=valueSources(data,[...recorded.map(metric=>signals[metric]),...bodyStatusSources(signals)]);
  // 418a: the day view links to Facts and sources instead of repeating the help text.
  // The lines that show a value with its source are returned, so Measurements can leave that value out.
  const carries=Object.fromEntries(RECAP_METRICS.filter(metric=>signals[metric]&&(signals[metric].status!=='unavailable'||signals[metric].reason===MIN_REASON)).map(metric=>[metric,signals[metric]]));
  return {...sources,carries,html:`<section class="signal-details"><h3>${e(SIGNAL_NAME)}</h3><dl>${status}${RECAP_METRICS.map(metric=>`<dt>${e(METRIC_LABELS[metric])}</dt><dd>${metricSignalText(metric,signals[metric],data)}</dd>`).join('')}<dt>Sleep pattern <span class="fine">(context, low confidence)</span></dt><dd>${e(sleepPatternText(signals.sleep_pattern,i18nOf(data)))}</dd>${doses}</dl><p class="fine"><a href="#sources/${BODY_STATUS_SOURCE}">How Body status works</a></p></section>`};
}
// 418a: Facts and sources explains Body status in its Wellness section (sources.js).
export const BODY_STATUS_SOURCE='wellness';
// The day view's Measurements and Wellness signals (410a, 418a). Each body value is
// shown once: a value whose Wellness signals line has the number and the source
// appears only there; the others stay under Measurements, which is left out when
// nothing remains. Days without a value stay "Not recorded" only where no Wellness
// signals block covers them. {html, garmin}: garmin when either shows a Garmin value
// or a signal from one; the dialog then carries the line.
export function metricDayView(data,day,options={}){
  if(!hasAppMeasurements(data))return {html:'',garmin:false,intervals:false};
  if(data.metric_summary&&(data.metric_period?.status!=='ready'||day<data.metric_period.from||day>data.metric_period.to))return {garmin:false,intervals:false,html:'<section class="measurement-details"><h3>Measurements</h3><p>Measurements are not loaded for this day.</p></section>'};
  const index=metricIndex(periodData(data)),selections=RECAP_METRICS.map(metric=>selectMetric(index,day,metric)),signals=signalDetailsView(data,day,options);
  // A value stays when its signal line shows another value or source (a signal read from a different source).
  const shownThere=(metric,row)=>{const s=signals.carries?.[metric];return !!s&&s.value===row.value&&entrySource(s)===entrySource(row)&&(metric!=='hrv'||(s.hrv_type??null)===(row.hrv_type??null));};
  const rows=RECAP_METRICS.map((metric,i)=>({metric,selection:selections[i]})).filter(({metric,selection})=>selection.effective?!shownThere(metric,selection.effective):!signals.html);
  const measurements=rows.length?`<section class="measurement-details"><h3>Measurements</h3><dl>${rows.map(({metric,selection})=>`<dt>${e(METRIC_LABELS[metric])}</dt><dd>${selectionText(selection,data)}</dd>`).join('')}</dl></section>`:'';
  return {...mergeSources(valueSources(data,selections.map(s=>s.effective)),signals),html:`${measurements}${signals.html}`};
}
// Body status 3 (142a): today's Body status on Overview with the level and the same one
// reason line as the day pop-up (137b); the whole line opens today's day pop-up. No line
// without a result today, and no earlier day instead. {html, garmin}: garmin when the
// Body status uses a Garmin value, so Overview carries its one line under the title (116c).
export function overviewBodyStatusView(data,{now=Date.now()}={}){
  const none={html:'',garmin:false,intervals:false};
  if(!hasSignalData(data))return none;
  const today=localDate(now,data.settings.timezone);
  // Today's D-6..D window must be loaded; the app pages the whole wellness history at load.
  if(data.wellness_cursor&&!(data.wellness_values??[]).some(row=>row.local_date<addDays(today,-6)))return none;
  const signals=signalContext(data,{now}).day(today);
  // Body status 5: Pending shows its line; no result still shows none.
  if(!signals.body_status.level&&signals.body_status.status!=='pending')return none;
  // Body status 7: the Overview text (160a: only the first P0 or P1 item); the reason sits on its
  // own line under "Body status" and the badge (157a, styles.css .body-status-line-reason).
  const body=bodyStatusText(signals);
  return {...valueSources(data,bodyStatusSources(signals)),
    html:`<button type="button" class="body-status-line" data-recap-day="${today}" data-recap-cell="overview-body-status" data-overview-body-status aria-haspopup="dialog" aria-label="${e(`${BODY_STATUS_NAME} today: ${body.word}. ${body.overview} View day details.`)}"><span class="body-status-line-label">${e(BODY_STATUS_NAME)}</span> ${bodyBadge(body.status)} <span class="body-status-line-reason">${e(body.overview)}</span></button>`};
}
// 140a texts for Settings > Connections > Measurements and sources.
export const SOURCE_RULE_TEXT='Your own entries always count first.';
export const MAIN_SOURCE_TEXT='Your own entries count first, then your main source, then your other sources in the order you connected them.';
// The automatic sources whose values the app shows: other imports only while the API switch is on.
export const shownSources=data=>automaticSources(data).filter(s=>data.api_enabled!==false||garminOn(data)&&s.id==='garmin'||intervalsOn(data)&&INTERVALS_SOURCES.includes(s.id));
// The values its list shows while the API is off are the ones that count then (29a), as the shown data has it: Garmin's
// and Intervals.icu's (providerShown), Manual HRV, resting heart rate and sleep, and the person's own weigh-ins.
const listedValue=(data,row)=>data.api_enabled!==false||providerShown(data,row)||row.source_kind==='manual'&&row.metric!=='weight';
export function renderMetricSettings(data){
  // Shown with the API switch, or with Garmin or Intervals.icu enabled.
  if(data.view_context||data.api_enabled!==true&&data.garmin_enabled!==true&&!intervalsOn(data))return '';
  const summary=data.metric_summary,rows=[...(data.daily_metric_values??[]),...(summary?.latest??[]).filter(r=>r.metric!=='weight')];
  const index=metricIndex({...data,daily_metric_values:rows.filter(row=>listedValue(data,row))});
  const garmin=data.garmin_enabled===true&&(data.metric_sources??[]).some(s=>s.id==='garmin');
  const intervals=intervalsOn(data)&&(data.metric_sources??[]).some(s=>INTERVALS_SOURCES.includes(s.id));
  // One Main source choice, only with two or more automatic sources. Until one is
  // saved, the first connected source counts first and shows as selected.
  // Intervals.icu's SDNN source holds only SDNN HRV next to the Intervals.icu source,
  // so it is listed with its values but is not offered as a main source.
  const sources=shownSources(data).filter(s=>s.id!=='intervals-sdnn'),main=sourceOrder(data).find(id=>sources.some(s=>s.id===id));
  const choice=sources.length>1?`<form data-form="main-source"><label>Main source<select name="source_id">${sources.map(s=>`<option value="${e(s.id)}"${s.id===main?' selected':''}>${e(s.label)}</option>`).join('')}</select></label><button>Save main source</button></form>`:'';
  let shownIntervals=false;
  const groups=APP_METRICS.map(metric=>{
    const latest=new Map();for(const rows of index.days.values())for(const row of rows){if(row.metric!==metric)continue;const old=latest.get(row.source_id);if(!old||row.local_date>old.local_date)latest.set(row.source_id,row);}
    if([...latest.values()].some(row=>intervalsValue(data,row)))shownIntervals=true;
    return `<section class="metric-source-group"><h3>${e(METRIC_LABELS[metric])}</h3>${latest.size?`<ul class="metric-source-list">${[...latest.values()].map(row=>`<li><strong>${e(row.source_label)}</strong><span>${e(metricText(row,data.settings))} · ${e(dayText(row.local_date))} ${e(row.local_date.slice(0,4))}</span></li>`).join('')}</ul>`:'<p class="fine">No values received.</p>'}</section>`;
  }).join('');
  // 179: Settings has several tabs under one title, so the line sits under this section's title while it lists an Intervals.icu value.
  return `<section class="panel measurement-settings" id="measurements"><h2>Measurements and sources</h2>${shownIntervals?noteLine(data):''}<p>${e(sources.length>1?MAIN_SOURCE_TEXT:SOURCE_RULE_TEXT)}</p>${choice}${groups}${garmin?'<p class="fine">Values from Garmin cannot be edited in Peakfade. To correct one, add your own value for that day, or correct it in Garmin Connect.</p>':''}${intervals?'<p class="fine">Values from Intervals.icu cannot be edited in Peakfade. To correct one, add your own value for that day, or correct it in Intervals.icu.</p>':''}<a href="/api/export/daily-metrics.csv" download>Daily measurements · CSV</a></section>`;
}
