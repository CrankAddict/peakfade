// Garmin 1b previews: the 26 screens of the 1a3 mockups (Garmin's 30-day
// notice), rendered by the real app renderers with synthetic Garmin data.
import { writeFileSync } from 'node:fs';
import { addDays } from '../public/lib/planner.js';
import { shell, renderHome } from '../public/lib/render.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderWellness } from '../public/lib/wellness.js';
import { renderWeight, renderAllLogs, exportSettings } from '../public/lib/logs-ui.js';
import { renderMetricSettings } from '../public/lib/metric-ui.js';
import { renderKeySettings } from '../public/lib/api-keys-ui.js';
import { followedShell } from '../public/lib/coach-view.js';
import { renderConsent } from '../public/lib/oauth-consent.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { renderGarminSettings, renderGarminDeleteDialog, callbackMessage } from '../public/lib/garmin-ui.js';
import { signalsFixture, SIGNALS_NOW } from './signals-fixtures.mjs';
import { apiKeysFixture } from './api-keys-fixtures.mjs';
import { oauthPreviewData } from './oauth-fixtures.mjs';
import { formatReviewPreview } from './preview-format.mjs';

export const GARMIN_NOW=SIGNALS_NOW;
const NOW=SIGNALS_NOW,ZONE='Europe/Copenhagen',CONNECTED_AT=Date.parse('2026-10-27T09:12:00Z');
const SOURCE=Object.freeze({id:'garmin',kind:'provider',label:'Garmin',hrv_type:'RMSSD',created_at:CONNECTED_AT});
const WAVE={hrv:[0,2,-2,1,-1,3,-3],resting_hr:[0,1,-1,0,1,-1,0],sleep_hours:[0,0.2,-0.1,0.1,-0.2,0.15,-0.05]};
const WEEK={'2026-11-13':{sleep_hours:7.4,hrv:49,resting_hr:58},'2026-11-14':{sleep_hours:6.8,hrv:44,resting_hr:61},'2026-11-15':{sleep_hours:6.2,hrv:39,resting_hr:63},
  '2026-11-16':{sleep_hours:7.1,hrv:46,resting_hr:60},'2026-11-17':{sleep_hours:7.6,hrv:50,resting_hr:58},'2026-11-18':{sleep_hours:7.3,hrv:null,resting_hr:57},'2026-11-19':{sleep_hours:7.85,hrv:52,resting_hr:57}};
const WEIGHTS=[['2026-10-28',84.6,'06:51'],['2026-11-02',84.1,'07:05'],['2026-11-06',83.8,'06:44'],['2026-11-11',83.2,'06:58'],['2026-11-16',82.9,'07:02'],['2026-11-19',82.6,'06:42']];
const iso=(day,time)=>new Date(Date.parse(`${day}T${time}:00+01:00`)).toISOString();
export function garminValues({from='2026-10-28',to='2026-11-19'}={}){
  const rows=[];
  const row=(day,metric,value,unit,extra={})=>rows.push({id:`garmin-${day}-${metric}`,source_id:'garmin',source_kind:'provider',source_label:'Garmin',metric,local_date:day,timezone:ZONE,
    observed_at:null,value,unit,original_value:value,original_unit:unit,hrv_type:metric==='hrv'?'RMSSD':null,scale_max:null,manual_override:0,provider_revision:null,provider_event_id:`x${day.replaceAll('-','')}-${metric}`,created_at:NOW,updated_at:NOW,...extra});
  for(let i=0,day=from;day<=to;i++,day=addDays(day,1)){
    for(const [metric,base,unit] of [['sleep_hours',7.3,'h'],['hrv',50,'ms'],['resting_hr',58,'bpm']]){
      let value=Math.round((base+WAVE[metric][i%7])*100)/100;
      if(metric==='hrv'||metric==='resting_hr')value=Math.round(value);
      if(WEEK[day]&&Object.hasOwn(WEEK[day],metric))value=WEEK[day][metric];
      if(value===null)continue;
      row(day,metric,value,unit,metric==='sleep_hours'?{original_value:Math.round(value*3600),original_unit:'s'}:{});
    }
  }
  for(const [day,kg,time] of WEIGHTS)if(day>=from&&day<=to)row(day,'weight',kg,'kg',{observed_at:iso(day,time),original_value:Math.round(kg*1000),original_unit:'g'});
  return rows;
}
const MANUAL_WEIGHTS=[{id:'manual-w1',occurred_at:'2026-10-01T06:30:00Z',kg:85.9,timezone:ZONE,source:'manual',notes:'',date_only:0},{id:'manual-w2',occurred_at:'2026-10-15T06:40:00Z',kg:85.2,timezone:ZONE,source:'manual',notes:'',date_only:0}];
// Recorded starts (newest first), and Garmin's day and phase label per day.
const CYCLES=Object.freeze([{id:'garmin-cycle-2026-11-14',source_id:'garmin',period_start_date:'2026-11-14',period_length_days:5,cycle_length_days:null},
  {id:'garmin-cycle-2026-10-17',source_id:'garmin',period_start_date:'2026-10-17',period_length_days:5,cycle_length_days:28}]);
const phaseOn=n=>n<=5?'MENSTRUAL':n<=12?'FOLLICULAR':n<=15?'OVULATION':'LUTEAL';
function cycleDays({from='2026-10-27',to='2026-11-19'}={}){
  const rows=[];
  for(let day=from;day<=to;day=addDays(day,1)){
    const c=CYCLES.find(c=>c.period_start_date<=day),n=Math.round((Date.parse(day+'T12:00:00Z')-Date.parse(c.period_start_date+'T12:00:00Z'))/86400000)+1;
    rows.push({local_date:day,source_id:'garmin',cycle_id:c.id,day_in_cycle:n,phase_type:phaseOn(n),predicted_cycle:0});
  }
  return rows;
}
const PREGNANCY=Object.freeze({source_id:'garmin',phase_type:'SECOND_TRIMESTER',due_date:'2027-06-03',updated_at:Date.parse('2026-11-18T07:00:00Z')});
function status(state,extra={}){
  const values=garminValues();
  return {enabled:true,state,version:3,connected_at:CONNECTED_AT,disconnected_at:null,disconnected_by:null,last_received_at:Date.parse('2026-11-19T06:12:00Z'),last_received:['sleep_hours','hrv','resting_hr'],
    cycle:'on',cycle_received_at:NOW-3600000,days:new Set(values.filter(r=>r.metric!=='weight').map(r=>r.local_date)).size,weights:values.filter(r=>r.metric==='weight').length,
    cycles:CYCLES.length,cycle_days:cycleDays().length,pregnancy:false,grants:3,shared_with:1,at:NOW,...extra};
}
export function logbookData({coach=false,pregnant=false}={}){
  const data=signalsFixture(coach?'coach':'recap-week');
  // A connected Garmin account (127a: no automatic-source hint on these screens).
  Object.assign(data,{garmin_enabled:true,garmin:status('active'),metric_sources:[SOURCE],metric_preferences:[],daily_metric_values:garminValues(),weights:MANUAL_WEIGHTS.map(w=>({...w})),
    garmin_cycles:pregnant?[]:CYCLES.map(c=>({...c})),garmin_cycle_days:pregnant?[]:cycleDays(),garmin_pregnancy:pregnant?{...PREGNANCY}:null});
  data.settings={...data.settings,timezone:ZONE,weight_unit:'kg',height_cm:178};
  if(pregnant){data.jabs=data.jabs.filter(j=>j.occurred_at<'2026-10-05');data.daily_metric_values=data.daily_metric_values.filter(r=>r.metric!=='weight');}
  return withEffectiveWeights(data);
}
function settingsData(garmin,{keys='with-keys',values=true,ui={}}={}){
  const data=keys==='oauth'?oauthPreviewData('settings-owner-read'):apiKeysFixture(keys);
  Object.assign(data,{garmin_enabled:true,garmin,garmin_ui:ui,metric_sources:values?[SOURCE]:[],metric_preferences:[],daily_metric_values:values?garminValues():[],weights:MANUAL_WEIGHTS.map(w=>({...w}))});
  data.settings={...data.settings,weight_unit:'kg',timezone:ZONE};
  return data;
}
function keysData(){
  const data=settingsData(status('active'),{keys:'oauth'});
  const chat=data.api_keys.model.grants.find(g=>g.id==='ai-example');
  Object.assign(chat,{share_garmin:1,share_garmin_at:Date.parse('2026-11-18T10:00:00Z')});
  data.api_keys.model.grants.push({...chat,id:'ai-claude',name:'Claude',client_host:'claude.ai',used:12,last_used_at:NOW-3*3600000,share_garmin:0,share_garmin_at:null});
  for(const g of data.api_keys.model.grants)if(g.share_garmin===undefined)Object.assign(g,{share_garmin:0,share_garmin_at:null});
  return data;
}
const opts={now:NOW,period:'week',anchor:'2026-11-15',periodNow:NOW};
const settingsPage=parts=>shell(`<header class="page-heading"><h1>Settings</h1></header>${parts}`,'settings');
const garminSection=(data,ui)=>renderGarminSettings({...data,garmin_ui:ui},{now:NOW,ui});
const sources=data=>renderMetricSettings(data,{now:NOW})+exportSettings(data.consent,{garmin:true});
const scene=(page,dialog)=>`<div class="preview-scene">${page}<div class="static-overlay">${dialog}</div></div>`;
const recapPage=(d,o)=>shell(renderRecap(d,o),'recap');
export const GARMIN_SCREENS=Object.freeze([
  ['garmin-connect',()=>settingsPage(garminSection(settingsData(status('none'),{values:false}),{}))],
  ['garmin-connecting',()=>settingsPage(garminSection(settingsData(status('none'),{values:false}),{mode:'connecting',consent:true}))],
  ['garmin-connect-error',()=>settingsPage(garminSection(settingsData(status('none'),{values:false}),{connectError:callbackMessage('#settings/garmin-error')}))],
  ['garmin-connected-new',()=>settingsPage(garminSection(settingsData(status('active',{connected_at:NOW-2*60000,last_received_at:null,last_received:[],cycle:'not-shared',cycle_received_at:null,shared_with:0}),{values:false}),{}))],
  ['garmin-connected',()=>{const d=settingsData(status('active'));return settingsPage(garminSection(d,{})+sources(d));}],
  ['garmin-paused',()=>settingsPage(garminSection(settingsData(status('paused',{last_received_at:Date.parse('2026-11-17T06:05:00Z'),days:21,weights:5,cycle:'paused',cycle_received_at:Date.parse('2026-11-16T07:00:00Z')})),{}))],
  ['garmin-cycle-paused',()=>settingsPage(garminSection(settingsData(status('active',{cycle:'paused',cycle_received_at:Date.parse('2026-11-16T07:00:00Z')})),{}))],
  ['garmin-reconnect',()=>settingsPage(garminSection(settingsData(status('needs_reconnect',{last_received_at:Date.parse('2026-11-17T06:05:00Z'),days:21,weights:5})),{}))],
  ['garmin-disconnect',()=>settingsPage(garminSection(settingsData(status('active')),{mode:'disconnect'}))],
  ['garmin-disconnected',()=>settingsPage(garminSection(settingsData(status('disconnected',{disconnected_at:Date.parse('2026-11-19T19:40:00Z'),disconnected_by:'user',cycle:'none'})),{notice:'Garmin disconnected. Peakfade no longer receives values or has access at Garmin.'}))],
  ['garmin-delete',()=>{const d=settingsData(status('active'));return scene(settingsPage(garminSection(d,{})),renderGarminDeleteDialog(d.garmin,{staticOpen:true}));}],
  ['overview',()=>shell(renderHome(logbookData(),{now:NOW}),'home')],
  ['wellness',()=>shell(renderWellness(logbookData(),opts),'wellness')],
  ['wellness-pregnancy',()=>shell(renderWellness(logbookData({pregnant:true}),opts),'wellness')],
  ['recap',()=>recapPage(logbookData(),opts)],
  ['day',()=>{const d=logbookData();return scene(recapPage(d,opts),renderDayView(d,'2026-11-15',{...opts,staticOpen:true}));}],
  ['day-ovulation',()=>{const d=logbookData(),o={...opts,anchor:'2026-10-30'};return scene(recapPage(d,o),renderDayView(d,'2026-10-30',{...o,staticOpen:true}));}],
  ['day-pregnancy',()=>{const d=logbookData({pregnant:true}),o={...opts,anchor:''};return scene(recapPage(d,o),renderDayView(d,'2026-11-19',{...o,staticOpen:true}));}],
  ['weight',()=>shell(renderWeight(logbookData(),{now:NOW}),'weight')],
  ['history',()=>{const d=logbookData();d.change_history={events:[
    {id:'garmin-import',entity_kind:'imports',entity_id:'delivery',action:'imported',actor_kind:'api_key',attribution:'via Garmin',occurred_at:Date.parse('2026-11-19T06:12:00Z'),purged:0,before_json:null,after_json:JSON.stringify({days:1,metrics:['weight','sleep_hours','hrv','resting_hr'],counts:{weight:{created:1,updated:0,unchanged:0},sleep_hours:{created:1,updated:0,unchanged:0},hrv:{created:1,updated:0,unchanged:0},resting_hr:{created:0,updated:1,unchanged:0}}})},
    {id:'garmin-delete',entity_kind:'metrics',entity_id:'garmin-2026-11-12-hrv',action:'deleted',actor_kind:'owner',attribution:'You',occurred_at:Date.parse('2026-11-18T19:02:00Z'),purged:0,before_json:JSON.stringify({metric:'hrv',local_date:'2026-11-12',value:48,unit:'ms',hrv_type:'RMSSD',source_label:'Garmin',timezone:ZONE}),after_json:null}]};
    return shell(renderAllLogs(d,{now:NOW,month:'2026-11'}),'all-entries').replaceAll('<details><summary>Change details</summary>','<details open><summary>Change details</summary>');}],
  ['coach-wellness',()=>{const d=logbookData({coach:true});return followedShell(shell(renderWellness(d,opts),'wellness'),d.view_context,[]);}],
  ['sources',()=>settingsPage(sources(settingsData(status('active'))))],
  ['keys',()=>{const d=keysData();return settingsPage(renderKeySettings(d.api_keys,d.settings,{now:NOW,garmin:true}));}],
  ['keys-create',()=>{const d=keysData();d.api_keys.mode='create';return settingsPage(renderKeySettings(d.api_keys,d.settings,{now:NOW,garmin:true}));}],
  ['keys-confirm',()=>{const d=keysData();d.api_keys.garminConfirm={id:'ai-claude'};return settingsPage(renderKeySettings(d.api_keys,d.settings,{now:NOW,garmin:true}));}],
  ['ai-consent',()=>renderConsent({client_label:'ChatGPT',client_host:'chatgpt.com',redirect_host:'chatgpt.com',scopes:['peakfade:read'],selected:['self'],timezone:ZONE,email:'alex@example.test',now:NOW,garmin:true})],
]);
export const GARMIN_VARIANTS=Object.freeze(GARMIN_SCREENS.flatMap(([kind])=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({name:`garmin-${kind.replace(/^garmin-/,'')}-${width}-${theme}`,kind,width,theme})))));
export function renderGarminPreview(kind){
  const body=GARMIN_SCREENS.find(([name])=>name===kind)[1]();
  return body.replace(/<(\/?)form\b/g,'<$1div').replace(/<a\b([^>]*?)\s+href="[^"]*"([^>]*)>([\s\S]*?)<\/a>/g,'<span$1$2 data-preview-link>$3</span>');
}
export function buildGarminPreviews(directory,css,captureCss){
  for(const variant of GARMIN_VARIANTS){
    const body=renderGarminPreview(variant.kind),{name,width,theme}=variant;
    const html=`<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${variant.kind} · Peakfade</title><style>${css}${captureCss}</style></head><body><div class="preview-frame" style="--preview-width:${width}px"><div class="preview-caption">Synthetic preview · ${theme} · ${width} px · 19 Nov 2026</div>${body}</div></body></html>`;
    writeFileSync(new URL(`${name}.html`,directory),formatReviewPreview(html,{requiredTokens:true}));
    console.log(`Generated preview/${name}.html (${width}px, inline CSS/SVG, no JavaScript)`);
  }
}
