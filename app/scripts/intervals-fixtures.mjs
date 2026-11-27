// Intervals.icu 1 (177b) previews and test fixtures: the Settings > Connections
// states, the source lists and Wellness with mixed sources, each with the 179
// line on and off, rendered by the real app renderers with synthetic data.
import { writeFileSync } from 'node:fs';
import { shell, renderHome, settingsPage as settingsTabPage } from '../public/lib/render.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderWellness } from '../public/lib/wellness.js';
import { renderWeight } from '../public/lib/logs-ui.js';
import { renderMetricSettings } from '../public/lib/metric-ui.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { renderIntervalsSettings, renderIntervalsDeleteDialog, callbackMessage } from '../public/lib/intervals-ui.js';
import { INTERVALS_GARMIN_NOTE } from '../server/intervals/core.js';
import { signalsFixture, SIGNALS_NOW } from './signals-fixtures.mjs';
import { garminValues } from './garmin-fixtures.mjs';
import { apiKeysFixture } from './api-keys-fixtures.mjs';
import { formatReviewPreview, reminderCss } from './preview-format.mjs';

export const INTERVALS_NOW=SIGNALS_NOW;
const NOW=SIGNALS_NOW,ZONE='Europe/Copenhagen';
const GARMIN_AT=Date.parse('2026-10-27T09:12:00Z'),CONNECTED_AT=Date.parse('2026-11-01T08:30:00Z');
export const GARMIN_SOURCE=Object.freeze({id:'garmin',kind:'provider',label:'Garmin',hrv_type:'RMSSD',created_at:GARMIN_AT});
export const INTERVALS_SOURCE=Object.freeze({id:'intervals',kind:'provider',label:'Intervals.icu',hrv_type:'RMSSD',created_at:CONNECTED_AT});
export const INTERVALS_SDNN_SOURCE=Object.freeze({id:'intervals-sdnn',kind:'provider',label:'Intervals.icu',hrv_type:'SDNN',created_at:CONNECTED_AT});
// The day the main source (Intervals.icu) has no sleep value; Garmin's counts then (140a).
export const GAP_DAY='2026-11-17';
const asIntervals=row=>({...row,id:row.id.replace(/^garmin-/,'intervals-'),source_id:'intervals',source_label:'Intervals.icu',provider_revision:'2026-11-19T06:20:00.000Z',provider_event_id:'wellness:'+row.local_date});
// HRV and sleep only from Intervals.icu, weight and resting heart rate from Garmin,
// and one day where the main source (Intervals.icu) has no sleep: Garmin's sleep counts.
export function mixedValues(){
  const all=garminValues();
  const garmin=all.filter(r=>['weight','resting_hr'].includes(r.metric)||r.metric==='sleep_hours'&&r.local_date===GAP_DAY);
  const intervals=all.filter(r=>r.metric==='hrv'||r.metric==='sleep_hours'&&r.local_date!==GAP_DAY).map(asIntervals);
  return [...garmin,...intervals];
}
export function intervalsStatus(state,extra={}){
  const values=mixedValues().filter(r=>r.source_id==='intervals');
  return {enabled:true,state,version:4,configured:true,reconnect_reason:null,connected_at:CONNECTED_AT,disconnected_at:null,disconnected_by:null,import_from:'2026-08-04',import_floor:null,
    imported_at:CONNECTED_AT+40000,last_sync_at:NOW-25*60000,last_received_at:Date.parse('2026-11-19T06:20:00Z'),last_day:'2026-11-19',last_received:['sleep_hours','hrv'],
    days:new Set(values.map(r=>r.local_date)).size,weights:values.filter(r=>r.metric==='weight').length,at:NOW,...extra};
}
const garminStatus={enabled:true,state:'active',version:3,connected_at:GARMIN_AT,last_received_at:Date.parse('2026-11-19T06:12:00Z'),last_received:['resting_hr'],cycle:'not-shared',days:23,weights:6,cycles:0,cycle_days:0,pregnancy:false,grants:2,shared_with:0,at:NOW};
// Wellness, Recap and the day dialog with both connections. note=false is the 179 line switched off.
export function mixedData({note=true,coach=false,main='intervals'}={}){
  const data=signalsFixture(coach?'coach':'recap-week');
  Object.assign(data,{garmin_enabled:true,garmin:garminStatus,garmin_cycles:[],garmin_cycle_days:[],garmin_pregnancy:null,
    intervals_enabled:true,intervals:intervalsStatus('active'),intervals_note:note?INTERVALS_GARMIN_NOTE:null,
    metric_sources:[GARMIN_SOURCE,INTERVALS_SOURCE],metric_preferences:main?['weight','sleep_hours','hrv','resting_hr'].map(metric=>({metric,source_id:main,updated_at:NOW-86400000})):[],
    daily_metric_values:mixedValues(),weights:[]});
  data.settings={...data.settings,timezone:ZONE,weight_unit:'kg',height_cm:178};
  return withEffectiveWeights(data);
}
// Intervals.icu only (no Garmin connection): every value carries the 179 line alone.
export function intervalsOnlyData({note=true}={}){
  const data=mixedData({note,main:null});
  Object.assign(data,{garmin_enabled:false,garmin:undefined,metric_sources:[INTERVALS_SOURCE],daily_metric_values:garminValues().map(asIntervals)});
  delete data.raw_weights;
  return withEffectiveWeights({...data,weights:[]});
}
// Intervals.icu 2: one 7-day normal from Garmin, Intervals.icu and Manual values. Garmin alone on 13 to
// 16 Nov, a Manual entry on 17 Nov, and Intervals.icu (made the main source) on 18 and 19 Nov, where
// Garmin also has values. Each day counts the value the source rule picks; Body status shows on 19 Nov.
export const NORMAL_DAY='2026-11-19';
export const NORMAL_WINDOW=Object.freeze({
  hrv:{'2026-11-13':['garmin',49],'2026-11-14':['garmin',47],'2026-11-15':['garmin',50],'2026-11-16':['garmin',48],'2026-11-17':['manual',46],'2026-11-18':['intervals',50],'2026-11-19':['intervals',52]},
  resting_hr:{'2026-11-13':['garmin',58],'2026-11-14':['garmin',59],'2026-11-15':['garmin',57],'2026-11-16':['garmin',58],'2026-11-17':['manual',57],'2026-11-18':['intervals',59],'2026-11-19':['intervals',56]},
});
const LABELS={garmin:'Garmin',intervals:'Intervals.icu',manual:'Manual'};
export const SLEEP_MANUAL_NIGHTS=Object.freeze(Array.from({length:13},(_,i)=>new Date(Date.UTC(2026,9,15+i)).toISOString().slice(0,10)));
export function mixedNormalData({main='intervals'}={}){
  const data=mixedData({main});
  const inWindow=r=>['hrv','resting_hr'].includes(r.metric)&&r.local_date>='2026-11-13'&&r.local_date<=NORMAL_DAY;
  const rows=data.daily_metric_values.filter(r=>!inWindow(r));
  for(const [metric,days] of Object.entries(NORMAL_WINDOW))for(const [day,[source,value]] of Object.entries(days)){
    const unit=metric==='hrv'?'ms':'bpm',row=(source_id,v)=>({id:`${source_id}-${day}-${metric}`,source_id,source_kind:source_id==='manual'?'manual':'provider',source_label:LABELS[source_id],metric,local_date:day,timezone:ZONE,
      observed_at:null,value:v,unit,original_value:v,original_unit:unit,hrv_type:metric==='hrv'?'RMSSD':null,scale_max:null,manual_override:0,provider_revision:null,provider_event_id:null,created_at:NOW,updated_at:NOW});
    rows.push(row(source,value));
    // Garmin keeps sending while Intervals.icu is the main source: those days count Intervals.icu's value.
    if(source==='intervals')rows.push(row('garmin',value+(metric==='hrv'?-6:3)));
  }
  // 191a: Manual sleep entries on the 13 nights before Intervals.icu's history (15 to 27 Oct), so the 35
  // nights behind the sleep pattern mix Manual, Intervals.icu and Garmin (17 Nov) sleep values.
  for(const [i,day] of SLEEP_MANUAL_NIGHTS.entries()){const hours=[7.2,7.4,7.1,7.5,7.3,7.0,7.6][i%7];
    rows.push({id:`manual-${day}-sleep_hours`,source_id:'manual',source_kind:'manual',source_label:'Manual',metric:'sleep_hours',local_date:day,timezone:ZONE,observed_at:null,value:hours,unit:'h',original_value:hours,original_unit:'h',
      hrv_type:null,scale_max:null,manual_override:0,provider_revision:null,provider_event_id:null,created_at:NOW,updated_at:NOW});}
  return withEffectiveWeights({...data,daily_metric_values:rows});
}
export function settingsData(intervals,{values=true,note=true}={}){
  const data=apiKeysFixture('with-keys');
  Object.assign(data,{intervals_enabled:true,intervals,intervals_note:note?INTERVALS_GARMIN_NOTE:null,garmin_enabled:true,garmin:garminStatus,
    metric_sources:values?[GARMIN_SOURCE,INTERVALS_SOURCE]:[],metric_preferences:[],daily_metric_values:values?mixedValues():[],weights:[]});
  data.settings={...data.settings,weight_unit:'kg',timezone:ZONE};
  return data;
}
// The current week (16 to 22 Nov), which holds the gap day.
const opts={now:NOW,period:'week',anchor:'',periodNow:NOW};
const settingsPage=parts=>shell(`<header class="page-heading"><h1>Settings</h1></header>${parts}`,'settings');
const section=(data,ui={})=>renderIntervalsSettings({...data,intervals_ui:ui},{now:NOW,ui});
const scene=(page,dialog)=>`<div class="preview-scene">${page}<div class="static-overlay">${dialog}</div></div>`;
const none=(extra={})=>settingsData(intervalsStatus('none',{connected_at:null,imported_at:null,last_sync_at:null,last_received_at:null,last_day:null,last_received:[],days:0,weights:0,version:0,...extra}),{values:false});
// The whole Settings > Connections tab, as the app draws it (Garmin, Intervals.icu, sources, keys, coaching).
const connectionsTab=data=>settingsTabPage({...data,garmin_ui:{},intervals_ui:{}},{tab:'connections',now:NOW});
export const INTERVALS_SCREENS=Object.freeze([
  ['connect',()=>settingsPage(section(none()))],
  ['connecting',()=>settingsPage(section(none(),{mode:'connecting',consent:true}))],
  ['connect-scope',()=>settingsPage(section(none(),{connectError:callbackMessage('#settings/intervals-scope')}))],
  ['importing',()=>settingsPage(section(settingsData(intervalsStatus('importing',{connected_at:NOW-60000,imported_at:null,last_sync_at:null,last_received_at:null,last_day:null,last_received:[],days:0}),{values:false})))],
  ['connected',()=>{const d=settingsData(intervalsStatus('active'));return settingsPage(section(d)+renderMetricSettings(d,{now:NOW}));}],
  ['reconnect',()=>settingsPage(section(settingsData(intervalsStatus('needs_reconnect',{reconnect_reason:'token',last_sync_at:Date.parse('2026-11-18T14:05:00Z')}))))],
  ['disconnect',()=>settingsPage(section(settingsData(intervalsStatus('active')),{mode:'disconnect'}))],
  ['disconnected',()=>settingsPage(section(settingsData(intervalsStatus('disconnected',{disconnected_at:Date.parse('2026-11-19T19:40:00Z'),disconnected_by:'user'})),{notice:'Intervals.icu disconnected. Peakfade no longer imports values or has access at Intervals.icu.'}))],
  ['delete',()=>{const d=settingsData(intervalsStatus('active'));return scene(settingsPage(section(d)),renderIntervalsDeleteDialog(d.intervals,{staticOpen:true}));}],
  ['sources',()=>settingsPage(renderMetricSettings(settingsData(intervalsStatus('active')),{now:NOW}))],
  ['sources-note-off',()=>settingsPage(renderMetricSettings(settingsData(intervalsStatus('active'),{note:false}),{now:NOW}))],
  // 179a: with Garmin and Intervals.icu values, Garmin's line alone; with Intervals.icu values alone, the
  // short line; switched off, no line.
  ['wellness',()=>shell(renderWellness(mixedData(),opts),'wellness')],
  ['wellness-intervals',()=>shell(renderWellness(intervalsOnlyData(),opts),'wellness')],
  ['wellness-intervals-note-off',()=>shell(renderWellness(intervalsOnlyData({note:false}),opts),'wellness')],
  ['recap',()=>shell(renderRecap(mixedData(),opts),'recap')],
  ['day',()=>{const d=mixedData();return scene(shell(renderRecap(d,opts),'recap'),renderDayView(d,GAP_DAY,{...opts,staticOpen:true}));}],
  ['day-intervals',()=>{const d=intervalsOnlyData();return scene(shell(renderRecap(d,opts),'recap'),renderDayView(d,GAP_DAY,{...opts,staticOpen:true}));}],
  ['weight',()=>shell(renderWeight(intervalsOnlyData(),{now:NOW}),'weight')],
  ['overview',()=>shell(renderHome(intervalsOnlyData(),{now:NOW}),'home')],
  // Intervals.icu 2, source rule for Body status: one normal from Garmin, Intervals.icu and Manual values.
  ['wellness-normal',()=>shell(renderWellness(mixedNormalData(),opts),'wellness')],
  ['day-normal',()=>{const d=mixedNormalData();return scene(shell(renderRecap(d,opts),'recap'),renderDayView(d,NORMAL_DAY,{...opts,staticOpen:true}));}],
  // Intervals.icu 3 (190a), switched on: without the four secrets (configured false) and with them.
  ['connections-not-configured',()=>connectionsTab(none({configured:false}))],
  ['connections-configured',()=>connectionsTab(none())],
]);
// Requested at 390 px, light only (Intervals.icu 2); the Connections tab at 390 px light and 1440 px dark
// (Intervals.icu 3); every other screen at 390 and 1440 px, light and dark.
const SINGLE=new Set(['wellness-normal','day-normal']),PAIR=new Set(['connections-not-configured','connections-configured']);
const sizes=kind=>SINGLE.has(kind)?[[390,'light']]:PAIR.has(kind)?[[390,'light'],[1440,'dark']]:[390,1440].flatMap(width=>['light','dark'].map(theme=>[width,theme]));
export const INTERVALS_VARIANTS=Object.freeze(INTERVALS_SCREENS.flatMap(([kind])=>sizes(kind).map(([width,theme])=>({name:`intervals-${kind}-${width}-${theme}`,kind,width,theme,note:!kind.endsWith('-note-off')}))));
export function renderIntervalsPreview(kind){
  const body=INTERVALS_SCREENS.find(([name])=>name===kind)[1]();
  return body.replace(/<(\/?)form\b/g,'<$1div').replace(/<a\b([^>]*?)\s+href="[^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
}
export function buildIntervalsPreviews(directory,css,captureCss){
  for(const variant of INTERVALS_VARIANTS){
    const body=renderIntervalsPreview(variant.kind),{name,width,theme}=variant;
    const html=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${variant.kind} · Peakfade</title><style>${reminderCss(css,body)}${captureCss}</style></head><body><div class="preview-frame" style="--preview-width:${width}px"><div class="preview-caption">Synthetic preview · ${theme} · ${width} px · 19 Nov 2026 · Garmin note ${variant.note?'on':'off'}</div>${body}</div></body></html>`;
    writeFileSync(new URL(`${name}.html`,directory),formatReviewPreview(html,{requiredTokens:true}));
    console.log(`Generated preview/${name}.html (${width}px, inline CSS/SVG, no JavaScript)`);
  }
}
