import { medicationUnit } from './catalog.js';
import { amountWithUnit, mg, keepMg, escapeHTML as e } from './chart.js';
import { kgToUnit } from './logs.js';
import { dateFormat, listFormat } from './time.js';
import { localDate,addDays } from './planner.js';
import { METRICS,METRIC_LABELS,metricIndex,selectMetric,hasImportedMeasurements,automaticSources,sourceOrder,providerShown } from './daily-metrics.js';
import { signalContext,hasSignalData,bodyStatusSources,SIGNAL_NAME,SDNN_RULE,MIN_REASON,MIN_BASELINE_VALUES,BODY_STATUS_NAME,formatSeconds } from './wellness-signals.js';
import { recapMedicine,recapDate,recapGridHeadings,recapGridOffset,recapDayNumber } from './recap.js';import { pairedDose } from './composition.js';
import { garminOn,garminConnected } from './garmin-ui.js';
import { intervalsOn,intervalsValue,intervalsConnected,noteLine,INTERVALS_SOURCES,entrySource,valueSources,mergeSources } from './intervals-ui.js';
import { i18nOf,sourceLabel } from './i18n/labels.js';
// 127a: an automatic source is a connected Garmin or Intervals.icu, or a key or AI connection that has delivered values (shown only while the API switch is on).
export const hasAutomaticSource=data=>garminConnected(data)||intervalsConnected(data)||data.api_enabled!==false&&[...(data.daily_metric_values??[]),...(data.wellness_values??[]),...(data.metric_summary?.latest??[])].some(row=>row.source_kind==='api_key');
// The whole hint is one link; its decided words ("Set up automatic sync") live here only.
export const SOURCE_HINT_TEXT='Set up automatic sync';
export function automaticSourceHint(data){
  if(data.view_context||!garminOn(data)&&!intervalsOn(data)&&data.api_enabled!==true||hasAutomaticSource(data))return '';
  // i18n-3-3: the catalog says it (wellness.tab.sourceHint, the same words as SOURCE_HINT_TEXT).
  return `<p class="fine" data-source-hint><a href="#settings/connections">${e(i18nOf(data).t('wellness.tab.sourceHint'))}</a></p>`;
}

export function sleepParts(value){
  const total=Math.round(value*60);
  return {hours:Math.floor(total/60),minutes:total%60};
}
// "7 h 20 min": the units are the catalog's (i18n-3-2).
const hoursMinutes=(hours,minutes,{tn})=>`${tn('wellness.unit.hours',hours)}${minutes?' '+tn('wellness.unit.minutes',minutes):''}`;
export function sleepText(value,i18n=i18nOf()){
  const {hours,minutes}=sleepParts(value);
  return hoursMinutes(hours,minutes,i18n);
}
// wellness-signals.js formatSeconds, as the app says it.
const secondsText=(seconds,i18n)=>{const minutes=Math.floor(Math.trunc(seconds)/60);return hoursMinutes(Math.floor(minutes/60),minutes%60,i18n);};
export function metricText(row,settings,i18n=i18nOf()){
  if(row.metric==='weight'){
    const unit=settings.weight_unit??'kg';
    return amountWithUnit(kgToUnit(row.value,unit).toFixed(1),unit);
  }
  if(row.metric==='sleep_hours')return sleepText(row.value,i18n);
  return `${row.value} ${row.unit}${row.hrv_type?' · '+row.hrv_type:''}`;
}
// The measurements by name (daily-metrics.js METRIC_LABELS, which the Worker uses, stays English).
// The day view names sleep, HRV and resting heart rate; weight keeps its English name until Wellness (part 3).
const METRIC_KEYS=Object.freeze({weight:'wellness.metric.weight',sleep_hours:'wellness.metric.sleep',hrv:'wellness.metric.hrv',resting_hr:'wellness.metric.restingHr'});
export const metricLabel=(metric,{t}=i18nOf())=>Object.hasOwn(METRIC_KEYS,metric)?t(METRIC_KEYS[metric]):METRIC_LABELS[metric];
const dayText=(day,locale)=>dateFormat({day:'numeric',month:'short',timeZone:'UTC'},locale).format(new Date(day+'T12:00:00Z'));
export const APP_METRICS=METRICS;
export const RECAP_METRICS=APP_METRICS.filter(metric=>metric!=='weight');
export const hasAppMeasurements=data=>hasImportedMeasurements(data)||!!data.metric_summary?.has_manual_wellness||[...(data.wellness_values??[]),...(data.daily_metric_values??[])].some(row=>row.source_kind==='manual'&&RECAP_METRICS.includes(row.metric));
const periodData=data=>({...data,daily_metric_values:[...(data.daily_metric_values??[]),...(data.recap_metric_values??[])].filter(row=>data.api_enabled!==false||row.source_kind==='manual'||data.garmin_enabled===true&&row.source_id==='garmin'||intervalsValue(data,row))});
const shownSource=(row,data)=>sourceLabel(entrySource(row),row,i18nOf(data));
function selectionText(selection,data){
  const i18n=i18nOf(data);
  if(selection.effective)return `<span>${e(metricText(selection.effective,data.settings,i18n))}</span><span class="measurement-source">${e(shownSource(selection.effective,data))}</span>`;
  return `<span class="muted">${i18n.th('wellness.notRecorded')}</span>`;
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
const PENDING_NAMES=Object.freeze({hrv:'wellness.name.hrv',resting_hr:'wellness.name.restingHr'});
export const pendingText=(building,{t,tn}=i18nOf())=>tn('wellness.pending',MIN_BASELINE_VALUES,{items:building.map(b=>`${t(PENDING_NAMES[b.metric])} ${b.baseline_values}`).join(', ')});
const LEVEL_STATUS=Object.freeze({good:'green',watch:'amber',strain:'red'});
// i18n-3-2: Body status words by status, as the catalog says them; BODY_STATUS_WORDS stays for code that names them.
const STATUS_KEYS=Object.freeze({green:'wellness.status.good',amber:'wellness.status.watch',red:'wellness.status.strain',pending:'wellness.status.pending',unavailable:'wellness.status.none'});
export const bodyStatusWord=(status,{t}=i18nOf())=>t(STATUS_KEYS[status]);
const READINESS_ROWS=['sleep','hrv','rhr'],ROW_NAMES={sleep:'wellness.name.sleep',hrv:'wellness.name.hrv',rhr:'wellness.name.restingHr'};
// Body status 7 (158a, 159a): the badge carries the strength, so a reason names only the signal
// and its direction; amber and red share one phrase. Names: sleep, HRV, resting HR.
const READINESS_PHRASES=Object.freeze({sleep:{amber:'wellness.reason.sleepUnder7',red:'wellness.reason.sleepUnder5'},hrv:{amber:'wellness.reason.hrvLow',red:'wellness.reason.hrvLow'},
  rhr:{amber:'wellness.reason.rhrHigh',red:'wellness.reason.rhrHigh'},ri:{amber:'wellness.reason.together',red:'wellness.reason.together'}});
const capital=text=>text.charAt(0).toUpperCase()+text.slice(1);
// "a", "a and b", "a, b and c": the locale's list (British English writes no comma before "and").
const names=(labels,locale)=>listFormat({style:'long',type:'conjunction'},locale).format(labels);
// {status, word, line, overview, limited}: one plain reason for the level that Section 11's
// ladder chose, naming the Recovery Index in plain words when it decides the level. The ladder
// logic is unchanged; only words and joining changed in round 7. overview is the Overview text:
// with several P0 or P1 items only the first (deciding) one (160a); line is the pop-up's full text.
export function bodyStatusText(signals,i18n=i18nOf()){
  const {t,tn}=i18n,body=signals.body_status,d=signals.readiness_decision,s=d.signals;
  const phrase=(key,state)=>t(READINESS_PHRASES[key][state]),inRow=days=>`, ${tn('wellness.inRow',days)}`;
  // Pending carries only its line: the limited-data note would repeat what it says.
  if(body.status==='pending'){const line=pendingText(body.building,i18n);return {status:'pending',word:bodyStatusWord('pending',i18n),line,overview:line,limited:''};}
  if(!body.level){const line=t('wellness.noSignal');return {status:'unavailable',word:bodyStatusWord('unavailable',i18n),line,overview:line,limited:''};}
  const status=LEVEL_STATUS[body.level],off=state=>READINESS_ROWS.filter(key=>s[key]?.status===state).map(key=>phrase(key,state));
  const alert=metric=>signals.alerts.find(a=>a.metric===metric),runs=severities=>['hrv','rhr'].flatMap(metric=>{
    const a=alert(metric);return a&&severities.includes(a.severity)&&a.persistence_days>=2?[phrase(metric,'red')+inRow(a.persistence_days)]:[];});
  // P0 and P1: one sentence per item, in the existing order.
  let items=null,line;
  if(d.priority===0)items=[...(s.ri.status==='red'?[phrase('ri','red')]:[]),...runs(['alarm'])];
  else if(d.priority===1){
    const ri=alert('recovery_index');
    items=[phrase('ri','amber')+(ri?.persistence_days>=2?inRow(ri.persistence_days):''),...runs(['warning','alarm'])];
  }
  if(items)line=items.map(item=>capital(item)+'.').join(' ');
  else if(d.priority===2)line=capital([...off('red'),...off('amber')].join(', '))+'.';
  else{
    const green=READINESS_ROWS.filter(key=>s[key].status==='green').map(key=>t(ROW_NAMES[key])),amber=off('amber'),inRange=t('wellness.inRange',{names:capital(names(green,i18n.locale))});
    line=amber.length?capital(amber[0])+'.'+(green.length?' '+inRange:''):inRange;
  }
  // Section 11's limited-data note: P3 with more than 3 of its 6 signals unavailable.
  const available=READINESS_ROWS.filter(key=>s[key].status!=='unavailable').map(key=>t(ROW_NAMES[key]));
  const limited=d.priority===3&&d.signal_summary.unavailable>3?t('wellness.limited',{names:names(available,i18n.locale)}):'';
  return {status,word:bodyStatusWord(status,i18n),line,overview:items?.length>1?capital(items[0])+'.':line,limited};
}
const bodyBadge=(status,i18n=i18nOf())=>`<span class="signal-badge signal-${status}"><span aria-hidden="true">${BODY_STATUS_MARKS[status]} </span>${e(bodyStatusWord(status,i18n))}</span>`;
// Body status 4 (143a): Peakfade's SDNN rule is said once per screen. The day pop-up says it
// here, in the HRV row of an SDNN day; the grids say it in the caption under the HRV heading.
// 146a: no device name, since SDNN values can come from any source (for example a Shortcut).
export const SDNN_SIGNAL_NOTE="SDNN HRV is compared only with SDNN values: Peakfade's rule, not Section 11's.";
// Peakfade minimum (67b) and Section 11 persistence: plain facts, never advice.
export const minimumText=(signal,{t}=i18nOf())=>t('wellness.minimum',{count:signal.baseline_values});
export const runText=(metric,signal,{tn}=i18nOf())=>!signal.persists_over_2_days?'':tn(metric==='ri'?'wellness.run.ri':metric==='hrv'?'wellness.run.veryLow':'wellness.run.veryHigh',signal.persistence_days);
// The words of each colour by measurement, as the *_SIGNAL_WORDS above say them in English. The grids'
// shared key (SIGNAL_WORDS, "Low / high") is drawn with the Wellness page (part 3).
const SIGNAL_KEYS=Object.freeze({
  sleep_hours:{green:'wellness.signal.sleepEnough',amber:'wellness.signal.sleepUnder7',red:'wellness.signal.sleepUnder5',unavailable:'wellness.signal.none'},
  hrv:{green:'wellness.signal.normal',amber:'wellness.signal.low',red:'wellness.signal.veryLow',unavailable:'wellness.signal.none'},
  resting_hr:{green:'wellness.signal.normal',amber:'wellness.signal.high',red:'wellness.signal.veryHigh',unavailable:'wellness.signal.none'}});
const signalWords=(metric,status,i18n=i18nOf())=>Object.hasOwn(SIGNAL_KEYS,metric)?i18n.t(SIGNAL_KEYS[metric][status]):SIGNAL_WORDS[status];
const signalMark=(metric,signal)=>signal.status==='unavailable'?'–':SIGNAL_MARKS[metric][signal.status];
const shown=signal=>!!signal&&!(signal.status==='unavailable'&&['not_recorded'].includes(signal.reason));
// i18n-3-3: the grids' key, names and spoken cell labels come from the catalog (wellness.grid.*).
function signalKey(i18n){
  const {t}=i18n,chip=(status,mark,words)=>`<span><span class="signal-chip signal-${status}" aria-hidden="true">${mark}</span>${e(words)}</span>`;
  const body=['green','amber','red','pending','unavailable'].map(status=>chip(status,BODY_STATUS_MARKS[status],bodyStatusWord(status,i18n))).join('');
  return `<h3 class="signal-key-title">${e(t('wellness.signals'))}</h3><div class="signal-key" aria-label="${e(t('wellness.grid.key',{name:t('wellness.bodyStatus')}))}">${body}</div><div class="signal-key" aria-label="${e(t('wellness.grid.key',{name:t('wellness.signals')}))}">${chip('green','✓',t('wellness.signal.normal'))}${chip('amber','↓ ↑',t('wellness.signal.lowHigh'))}${chip('red','↓↓ ↑↑',t('wellness.signal.veryLowHigh'))}${chip('unavailable','–',t('wellness.signal.none'))}</div><p class="fine signal-help">${e(t('wellness.signalHelp'))}</p>`;
}
// The weekday headings and a rolling month's day labels follow the viewer's locale. English keeps
// recap.js's fixed parts, the same text in every browser.
const WEEK_OF_DAYS=['2024-01-01','2024-01-02','2024-01-03','2024-01-04','2024-01-05','2024-01-06','2024-01-07'];
const localPart=(day,options,locale)=>dateFormat({timeZone:'UTC',...options},locale).format(new Date(day+'T12:00:00Z'));
// i18n-3-5: Recap's own strips (recap-ui.js) use the same two.
export const gridHeadings=(p,locale)=>!locale?recapGridHeadings(p):(p.key==='week'?p.days:WEEK_OF_DAYS).map(day=>localPart(day,{weekday:'short'},locale));
export const gridDayNumber=(day,p,locale)=>locale&&p.key==='month'&&p.rolling&&(day===p.start||day.endsWith('-01'))?localPart(day,{day:'numeric',month:'short'},locale):recapDayNumber(day,p);
// A grid cell's spoken signal: one whole sentence, with or without the value it came from (from).
export function gridSignalText(metric,signal,from,i18n=i18nOf()){
  const {t,tn}=i18n,words=signalWords(metric,signal.status,i18n).toLowerCase();
  if(signal.reason===MIN_REASON)return t(from?'wellness.grid.minimumFrom':'wellness.grid.minimum',{value:from,count:signal.baseline_values});
  if(signal.persists_over_2_days)return tn(from?'wellness.grid.runFrom':'wellness.grid.run',signal.persistence_days,{value:from,words});
  return t(from?'wellness.grid.signalFrom':'wellness.grid.signal',{value:from,words});
}
// Attribute the displayed values and signal colours at the page title.
export function metricPeriodView(data,p){
  if(!hasAppMeasurements(data))return {html:'',garmin:false,intervals:false};
  const i18n=i18nOf(data),{t,th,tn}=i18n,locale=data.settings.locale;
  const heading=`<h2 id="measurements-title">${th('wellness.measurements')}</h2>`,state=data.metric_period;
  if(data.metric_summary&&(!state||state.from!==p.start||state.to!==p.end||state.status!=='ready'))return {garmin:false,intervals:false,html:`<section class="recap-measurements" aria-labelledby="measurements-title">${heading}<p role="status">${th(state?.status==='error'?state.reload?'wellness.grid.changed':'wellness.grid.failed':'wellness.grid.loading')}</p>${state?.status==='error'?`<button type="button" data-measurements-retry>${th(state.reload?'wellness.grid.reload':'wellness.grid.retry')}</button>`:''}</section>`};
  const index=metricIndex(periodData(data)),weekdays=gridHeadings(p,locale);
  const signals=signalContext(data,{now:p.now}),signalOf=(day,metric)=>day>p.today?null:signals.day(day)[metric];
  const anySignal=p.days.some(day=>RECAP_METRICS.some(metric=>shown(signalOf(day,metric))));
  const displayed=[];
  // Body status first: one cell per day in the same cell style, symbol and key.
  // Body status 2: the cell word (.body-status-word) shows only where every cell is about
  // 60 px or wider (styles.css: recap container 480-719 px, or 900 px and wider with two grids
  // side by side). Narrower cells keep the symbol alone; the word stays in the name and the key.
  const offset=recapGridOffset(p);
  const bodyName=t('wellness.bodyStatus');
  const bodyRow=!anySignal?'':`<section class="recap-metric measurement-metric body-status-metric"><h3>${e(bodyName)}</h3><p class="fine">${th('wellness.grid.bodyNote')}</p><div class="measurement-weekdays" aria-hidden="true">${weekdays.map(day=>'<span>'+day+'</span>').join('')}</div><div class="measurement-grid" role="group" aria-label="${e(t('wellness.grid.byDay',{name:bodyName}))}">${'<span aria-hidden="true"></span>'.repeat(offset)}${p.days.map(day=>{
    const future=day>p.today,recorded=!future&&RECAP_METRICS.some(metric=>shown(signalOf(day,metric))),daySignals=recorded?signals.day(day):null,body=daySignals&&bodyStatusText(daySignals,i18n);
    if(daySignals)displayed.push(...bodyStatusSources(daySignals));
    // Body status 5: a Pending cell's name also carries its one reason line.
    const state=future?t('wellness.grid.future'):body?(body.limited?t('wellness.grid.limited',{word:body.word}):body.word):t('wellness.grid.noValues');
    const label=body?.status==='pending'?t('wellness.grid.bodyCellReason',{day:dayText(day,locale),state,reason:body.line}):t('wellness.grid.bodyCell',{day:dayText(day,locale),state});
    return `<button type="button" class="measurement-day${future?' future':!body?' missing':' signal-'+body.status}" data-recap-day="${day}" data-recap-cell="measurement-body_status-${day}" aria-haspopup="dialog" aria-label="${e(label)}"${day===p.today?' aria-current="date"':''}><span class="measurement-date" aria-hidden="true">${gridDayNumber(day,p,locale)}${body?`<span class="signal-mark"> ${BODY_STATUS_MARKS[body.status]}</span>`:''}</span>${body?`<span class="body-status-word" aria-hidden="true">${e(body.word)}</span>`:'<span aria-hidden="true"></span>'}</button>`;
  }).join('')}</div></section>`;
  const html=`<section class="recap-measurements" aria-labelledby="measurements-title">${heading}<div class="measurement-metrics">${bodyRow}${RECAP_METRICS.map(metric=>{
    const selections=p.days.map(day=>selectMetric(index,day,metric)),values=selections.filter(s=>s.day<=p.today&&s.effective).map(s=>s.effective),recorded=values.length;
    const types=[...new Set(values.map(row=>row.hrv_type).filter(Boolean))];
    const unit=metric==='sleep_hours'?'':metric==='hrv'?'ms'+(types.length?' · '+types.join(' / '):''):'bpm';
    // 143a: the grid's one statement of Peakfade's SDNN rule (the key help has none). selections
    // follow p.days one to one, so this holds whenever the period has a coloured SDNN HRV signal.
    const sdnnRow=metric==='hrv'&&selections.some(s=>signalOf(s.day,'hrv')?.rule===SDNN_RULE&&signalOf(s.day,'hrv').status!=='unavailable');
    const name=metricLabel(metric,i18n);
    return `<section class="recap-metric measurement-metric"><h3>${e(name)}${unit?` <span class="measurement-unit">${e(unit)}</span>`:''}</h3><p class="fine">${th(p.partial?'wellness.grid.recordedSoFar':'wellness.grid.recorded',{},{recorded,days:tn('counts.day',p.reached)})}</p>${sdnnRow?`<p class="fine signal-rule">${e(t('wellness.grid.sdnnRule'))}</p>`:''}<div class="measurement-weekdays" aria-hidden="true">${weekdays.map(day=>'<span>'+day+'</span>').join('')}</div><div class="measurement-grid" role="group" aria-label="${e(t('wellness.grid.byDay',{name}))}">${'<span aria-hidden="true"></span>'.repeat(offset)}${selections.map(s=>{
      const future=s.day>p.today,row=future?null:s.effective;
      const status=future?t('wellness.grid.future'):row?metricText(row,data.settings,i18n):t('wellness.notRecorded');
      const value=row?(metric==='sleep_hours'?sleepText(row.value,i18n):String(row.value)):'';
      const signal=signalOf(s.day,metric),visible=shown(signal);
      if(row)displayed.push(row);
      if(visible)displayed.push(signal);
      const from=visible&&signal.source_id&&(signal.source_id!==row?.source_id||metric==='hrv'&&signal.hrv_type!==row?.hrv_type)?metricText({metric,value:signal.value,unit:metric==='hrv'?'ms':'bpm',hrv_type:signal.hrv_type},data.settings,i18n):null;
      // 147a: the cell's name says no rule; the line under the HRV heading states Peakfade's SDNN rule once (143a).
      const spoken=visible?gridSignalText(metric,signal,from,i18n):'';
      const label=t(spoken?'wellness.grid.cellSignal':'wellness.grid.cell',{day:dayText(s.day,locale),name,status,signal:spoken});
      return `<button type="button" class="measurement-day${future?' future':!row?' missing':''}${visible?' signal-'+signal.status:''}" data-recap-day="${s.day}" data-recap-cell="measurement-${metric}-${s.day}" aria-haspopup="dialog" aria-label="${e(label)}"${s.day===p.today?' aria-current="date"':''}><span class="measurement-date" aria-hidden="true">${gridDayNumber(s.day,p,locale)}${visible?`<span class="signal-mark"> ${signalMark(metric,signal)}</span>`:''}</span><span aria-hidden="true">${e(value)}</span></button>`;
    }).join('')}</div></section>`;
  }).join('')}</div>${anySignal?signalKey(i18n):''}</section>`;
  return {html,...valueSources(data,displayed)};
}
// The day dialog's Wellness signals: Body status, then value, 7-day normal,
// change and colour per measurement, sleep pattern and dose context, as plain facts.
const one=value=>Number(value).toFixed(1);
function badge(metric,signal,i18n=i18nOf()){
  return `<span class="signal-badge signal-${signal.status}"><span aria-hidden="true">${signalMark(metric,signal)} </span>${e(signalWords(metric,signal.status,i18n))}</span>`;
}
const UNAVAILABLE_KEYS=Object.freeze({hrv_type_unknown:'wellness.unavailable.hrvType',not_recorded:'wellness.unavailable.notRecorded',needs_hrv_and_resting_hr:'wellness.unavailable.needsBoth'});
export function unavailableText(signal,data,metric,i18n=i18nOf(data)){
  const {t}=i18n;
  if(signal.reason==='outside_valid_range')return t(metric==='hrv'?'wellness.unavailable.hrvRange':'wellness.unavailable.range');
  if(signal.reason===MIN_REASON)return metric==='ri'?t('wellness.unavailable.riMinimum'):minimumText(signal,i18n);
  return t(Object.hasOwn(UNAVAILABLE_KEYS,signal.reason??'')?UNAVAILABLE_KEYS[signal.reason]:'wellness.unavailable.other');
}
// Peakfade minimum (132) in the day dialog. Intervals.icu 2: earlier values from every
// source count, so no source is named; an SDNN normal counts only SDNN values.
export const minimumSourceText=(metric,signal,i18n=i18nOf())=>i18n.t(metric==='hrv'&&signal.hrv_type==='SDNN'?'wellness.notEnoughSdnn':'wellness.notEnough',{name:metricLabel(metric,i18n),count:signal.baseline_values,needed:MIN_BASELINE_VALUES});
// Exported for test/i18n-pages.mjs, which draws every branch of a day's signal lines.
export function metricSignalText(metric,signal,data){
  const i18n=i18nOf(data),{t,th}=i18n,unit=metric==='hrv'?'ms':'bpm',value=metric==='sleep_hours'?sleepText(signal.value,i18n):metricText({metric,value:signal.value,unit,hrv_type:signal.hrv_type},data.settings,i18n);
  const none=`<span class="signal-badge signal-unavailable"><span aria-hidden="true">– </span>${th('wellness.signal.none')}</span>`;
  if(signal.status==='unavailable'&&signal.reason===MIN_REASON)return `${none} ${e(`${value} · ${shownSource(signal,data)}. ${minimumSourceText(metric,signal,i18n)}`)}`;
  if(signal.status==='unavailable')return `${none} ${e(unavailableText(signal,data,metric,i18n))}`;
  let detail=`${value} · ${shownSource(signal,data)}.`;
  const values=i18n.tn('counts.value',signal.baseline_values),change=(delta,amount)=>delta===0?t('wellness.same'):t(delta<0?'wellness.below':'wellness.above',{amount});
  if(metric==='hrv'){
    detail+=' '+t('wellness.normalHrv',{normal:one(signal.baseline_7d),values,change:change(signal.delta_pct,`${one(Math.abs(signal.delta_pct))}%`)});
    if(signal.rule===SDNN_RULE)detail+=' '+t('wellness.sdnnNote');
    if(signal.reason==='rmssd_used_over_sdnn')detail+=' '+t('wellness.rmssdUsed');
  }
  if(metric==='resting_hr')detail+=' '+t('wellness.normalRhr',{normal:one(signal.baseline_7d),values,change:change(signal.delta_bpm,`${one(Math.abs(signal.delta_bpm))} bpm`)});
  if(signal.persists_over_2_days)detail+=' '+runText(metric,signal,i18n);
  return `${badge(metric,signal,i18n)} ${e(detail)}`;
}
export function sleepPatternText(pattern,i18n=i18nOf()){
  const {t,tn}=i18n,usual=pattern.reference.median_seconds==null?pattern.reference.median_formatted:secondsText(pattern.reference.median_seconds,i18n);
  if(pattern.status==='not_assessed')return pattern.reason==='incomplete_reference'?t('wellness.pattern.incomplete',{count:pattern.reference.observed_nights}):t('wellness.pattern.recent');
  const partial=pattern.status==='partial_recent'?` ${tn('counts.nightWithoutValue',7-pattern.recent.observed_nights)}`:'';
  if(pattern.repeat_context)return t('wellness.pattern.short',{usual,short:secondsText(pattern.recent.latest_three_difference_sum_seconds,i18n)})+partial;
  return t('wellness.pattern.notSeen',{usual})+partial;
}
// The lines of one dose-context row. dose-api-1 (Glemway/CagriSema step 8, Daniel's P20): a change of product
// (wellness-signals.js product_change, only ever with CagriSema or Glemway) is a line of its own, "Changed from Wegovy
// 2.4 mg to Glemway 2.4 mg/2.4 mg on 10 Nov."; an amount change logged with that same dose is said there, not twice.
// A combination's amounts are paired as on its pen (composition.js pairedDose); every other row reads as before.
function doseLines(data,row,day){
  const i18n=i18nOf(data),{t}=i18n,locale=data.settings.locale,name=recapMedicine(data,row.last_dose,t('wellness.dose.medicine')).name,when=row.days_since_last_dose===0?t('wellness.dose.day'):t('wellness.dose.after',{count:row.days_since_last_dose});
  const unit=medicationUnit(data,row),product=row.product_change,amount=row.dose_change;
  const same=product&&amount&&amount.date===product.date&&amount.dose===product.dose&&amount.previous_dose===product.previous_dose,dose=row.change_dose??row.last_dose;
  const change=amount&&!same?' '+t('wellness.dose.changed',{from:pairedDose(data,dose,mg(amount.previous_dose,unit)),to:pairedDose(data,dose,mg(amount.dose,unit)),date:recapDate(amount.date,locale)}):'';
  const lines=[(row.days_since_last_dose?t('wellness.dose.lineLogged',{name,when,date:recapDate(row.last_dose_date,locale)}):t('wellness.dose.line',{name,when}))+change];
  if(product){
    const named=(id,value)=>`${recapMedicine(data,{medication_id:id},t('wellness.dose.medicine')).name} ${pairedDose(data,{medication_id:id},mg(value,unit))}`;
    lines.push(t('wellness.dose.productChanged',{from:named(product.previous_medication_id,product.previous_dose),to:named(product.medication_id,product.dose),date:recapDate(product.date,locale)}));
  }
  return lines;
}
// {html, garmin, intervals}: garmin (intervals) when a signal is derived from a Garmin (Intervals.icu) value.
function signalDetailsView(data,day,{now=Date.now()}={}){
  if(!hasSignalData(data))return {html:'',garmin:false,intervals:false};
  const i18n=i18nOf(data),{th}=i18n,title=th('wellness.signals');
  const signals=signalContext(data,{now}).day(day),recorded=RECAP_METRICS.filter(metric=>shown(signals[metric]));
  const doses=signals.dose_context.length?`<dt>${th('wellness.doseContext')}</dt><dd><ul>${signals.dose_context.flatMap(row=>doseLines(data,row,day)).map(line=>`<li>${e(keepMg(line))}</li>`).join('')}</ul><p class="fine">${th('wellness.contextOnly')}</p></dd>`:'';
  if(!recorded.length)return {garmin:false,intervals:false,html:`<section class="signal-details"><h3>${title}</h3><p>${th('wellness.noValues')}</p>${doses?`<dl>${doses}</dl>`:''}</section>`};
  // Body status first with one plain reason line, then Sleep, HRV and Resting heart rate.
  // The Recovery Index has no row; the reason line names it in plain words when it decides.
  const body=bodyStatusText(signals,i18n),status=`<dt>${th('wellness.bodyStatus')}</dt><dd>${bodyBadge(body.status,i18n)} ${e(body.line)}${body.limited?`<p class="fine">${e(body.limited)}</p>`:''}</dd>`;
  const sources=valueSources(data,[...recorded.map(metric=>signals[metric]),...bodyStatusSources(signals)]);
  // 418a: the day view links to Facts and sources instead of repeating the help text.
  // The lines that show a value with its source are returned, so Measurements can leave that value out.
  const carries=Object.fromEntries(RECAP_METRICS.filter(metric=>signals[metric]&&(signals[metric].status!=='unavailable'||signals[metric].reason===MIN_REASON)).map(metric=>[metric,signals[metric]]));
  return {...sources,carries,html:`<section class="signal-details"><h3>${title}</h3><dl>${status}${RECAP_METRICS.map(metric=>`<dt>${e(metricLabel(metric,i18n))}</dt><dd>${metricSignalText(metric,signals[metric],data)}</dd>`).join('')}<dt>${th('wellness.sleepPattern')} <span class="fine">${th('wellness.lowConfidence')}</span></dt><dd>${e(sleepPatternText(signals.sleep_pattern,i18n))}</dd>${doses}</dl><p class="fine"><a href="#sources/${BODY_STATUS_SOURCE}">${th('wellness.howItWorks')}</a></p></section>`};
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
  const i18n=i18nOf(data),{th}=i18n;
  if(data.metric_summary&&(data.metric_period?.status!=='ready'||day<data.metric_period.from||day>data.metric_period.to))return {garmin:false,intervals:false,html:`<section class="measurement-details"><h3>${th('wellness.measurements')}</h3><p>${th('wellness.notLoaded')}</p></section>`};
  const index=metricIndex(periodData(data)),selections=RECAP_METRICS.map(metric=>selectMetric(index,day,metric)),signals=signalDetailsView(data,day,options);
  // A value stays when its signal line shows another value or source (a signal read from a different source).
  const shownThere=(metric,row)=>{const s=signals.carries?.[metric];return !!s&&s.value===row.value&&entrySource(s)===entrySource(row)&&(metric!=='hrv'||(s.hrv_type??null)===(row.hrv_type??null));};
  const rows=RECAP_METRICS.map((metric,i)=>({metric,selection:selections[i]})).filter(({metric,selection})=>selection.effective?!shownThere(metric,selection.effective):!signals.html);
  const measurements=rows.length?`<section class="measurement-details"><h3>${th('wellness.measurements')}</h3><dl>${rows.map(({metric,selection})=>`<dt>${e(metricLabel(metric,i18n))}</dt><dd>${selectionText(selection,data)}</dd>`).join('')}</dl></section>`:'';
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
  const i18n=i18nOf(data),body=bodyStatusText(signals,i18n),name=i18n.t('wellness.bodyStatus');
  return {...valueSources(data,bodyStatusSources(signals)),
    html:`<button type="button" class="body-status-line" data-recap-day="${today}" data-recap-cell="overview-body-status" data-overview-body-status aria-haspopup="dialog" aria-label="${e(i18n.t('wellness.today',{name,word:body.word,reason:body.overview}))}"><span class="body-status-line-label">${e(name)}</span> ${bodyBadge(body.status,i18n)} <span class="body-status-line-reason">${e(body.overview)}</span></button>`};
}
// 140a texts for Settings > Connections > Measurements and sources. i18n-3-8: the section says them through
// the catalog (settings.measurements.*); these exports keep the catalog's English for code that names them.
export const SOURCE_RULE_TEXT=i18nOf().t('settings.measurements.rule');
export const MAIN_SOURCE_TEXT=i18nOf().t('settings.measurements.mainRule');
// The automatic sources whose values the app shows: other imports only while the API switch is on.
export const shownSources=data=>automaticSources(data).filter(s=>data.api_enabled!==false||garminOn(data)&&s.id==='garmin'||intervalsOn(data)&&INTERVALS_SOURCES.includes(s.id));
// The values its list shows while the API is off are the ones that count then (29a), as the shown data has it: Garmin's
// and Intervals.icu's (providerShown), Manual HRV, resting heart rate and sleep, and the person's own weigh-ins.
const listedValue=(data,row)=>data.api_enabled!==false||providerShown(data,row)||row.source_kind==='manual'&&row.metric!=='weight';
export function renderMetricSettings(data,{i18n=i18nOf(data)}={}){
  // Shown with the API switch, or with Garmin or Intervals.icu enabled.
  if(data.view_context||data.api_enabled!==true&&data.garmin_enabled!==true&&!intervalsOn(data))return '';
  const {th}=i18n,locale=data.settings?.locale;
  const summary=data.metric_summary,rows=[...(data.daily_metric_values??[]),...(summary?.latest??[]).filter(r=>r.metric!=='weight')];
  const index=metricIndex({...data,daily_metric_values:rows.filter(row=>listedValue(data,row))});
  const garmin=data.garmin_enabled===true&&(data.metric_sources??[]).some(s=>s.id==='garmin');
  const intervals=intervalsOn(data)&&(data.metric_sources??[]).some(s=>INTERVALS_SOURCES.includes(s.id));
  // One Main source choice, only with two or more automatic sources. Until one is
  // saved, the first connected source counts first and shows as selected.
  // Intervals.icu's SDNN source holds only SDNN HRV next to the Intervals.icu source,
  // so it is listed with its values but is not offered as a main source.
  const sources=shownSources(data).filter(s=>s.id!=='intervals-sdnn'),main=sourceOrder(data).find(id=>sources.some(s=>s.id===id));
  const choice=sources.length>1?`<form data-form="main-source"><label>${th('settings.measurements.main')}<select name="source_id">${sources.map(s=>`<option value="${e(s.id)}"${s.id===main?' selected':''}>${e(s.label)}</option>`).join('')}</select></label><button>${th('settings.measurements.save')}</button></form>`:'';
  let shownIntervals=false;
  const groups=APP_METRICS.map(metric=>{
    const latest=new Map();for(const rows of index.days.values())for(const row of rows){if(row.metric!==metric)continue;const old=latest.get(row.source_id);if(!old||row.local_date>old.local_date)latest.set(row.source_id,row);}
    if([...latest.values()].some(row=>intervalsValue(data,row)))shownIntervals=true;
    return `<section class="metric-source-group"><h3>${e(metricLabel(metric,i18n))}</h3>${latest.size?`<ul class="metric-source-list">${[...latest.values()].map(row=>`<li><strong>${e(sourceLabel(row.source_label,row,i18n))}</strong><span>${e(metricText(row,data.settings,i18n))} · ${e(dayText(row.local_date,locale))} ${e(row.local_date.slice(0,4))}</span></li>`).join('')}</ul>`:`<p class="fine">${th('settings.measurements.none')}</p>`}</section>`;
  }).join('');
  // 179: Settings has several tabs under one title, so the line sits under this section's title while it lists an Intervals.icu value.
  return `<section class="panel measurement-settings" id="measurements"><h2>${th('settings.measurements.title')}</h2>${shownIntervals?noteLine(data):''}<p>${th(sources.length>1?'settings.measurements.mainRule':'settings.measurements.rule')}</p>${choice}${groups}${garmin?`<p class="fine">${th('settings.measurements.garmin')}</p>`:''}${intervals?`<p class="fine">${th('settings.measurements.intervals')}</p>`:''}<a href="/api/export/daily-metrics.csv" download>${th('settings.measurements.csv')}</a></section>`;
}
