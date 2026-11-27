import { apiKeysFixture } from './api-keys-fixtures.mjs';
import { shell,renderHome,settingsView,settingsNavigation } from '../public/lib/render.js';
import { renderRecap } from '../public/lib/recap-ui.js';
import { renderDayView } from '../public/lib/day-view.js';
import { renderWeight,renderAllLogs,renderLogForm } from '../public/lib/logs-ui.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { readOnlyMarkup,banner } from '../public/lib/coach-view.js';
export const IMPORT_NOW=Date.parse('2026-11-16T11:42:00Z');
const kinds=['recap-week','recap-month','coach-week','coach-month','day','choose','choose-month','coach-choose-week','coach-choose-month','settings-one','settings-two','settings-missing','weight','coach-weight','overview','history','correction','settings-main-source'];
export const IMPORT_VARIANTS=kinds.flatMap(kind=>[390,1440].flatMap(width=>['light','dark'].map(theme=>({name:`imports-${kind}-${width}-${theme}`,kind,width,theme}))));
export function importsFixture(kind='recap-week'){
  const data=apiKeysFixture('with-keys');data.api_enabled=true;data.settings.height_cm=178;
  data.jabs=[];data.plans=[];data.check_ins=[];data.side_effects=[];data.weights=[{id:'manual-1',kg:84.3,occurred_at:'2026-11-09T07:00:00Z',timezone:'Europe/Copenhagen',source:'manual',notes:'',date_only:0},{id:'manual-2',kg:84.1,occurred_at:'2026-11-09T19:00:00Z',timezone:'Europe/Copenhagen',source:'manual',notes:'',date_only:0}];
  data.metric_sources=[{id:'key:morning',kind:'api_key',label:'Morning Shortcut',hrv_type:'SDNN',created_at:IMPORT_NOW-7*86400000}];data.metric_preferences=[];data.daily_metric_values=[];
  for(const day of ['2026-11-09','2026-11-10','2026-11-12','2026-11-14','2026-11-15'])for(const [metric,value,unit,extra] of [['weight',83.7,'kg',{}],['sleep_hours',7.25,'h',{}],['hrv',42,'ms',{hrv_type:'SDNN'}],['resting_hr',58,'bpm',{}]]){
    data.daily_metric_values.push({id:day+'-'+metric,source_id:'key:morning',source_kind:'api_key',source_label:'Morning Shortcut',metric,local_date:day,timezone:'Europe/Copenhagen',observed_at:null,value,unit,original_value:value,original_unit:unit,hrv_type:null,scale_max:null,created_at:IMPORT_NOW-86400000,updated_at:IMPORT_NOW-86400000,...extra});
  }
  if(kind.includes('choose')||kind==='settings-two'){
    data.metric_sources.push({id:'key:second',kind:'api_key',label:'Second device',hrv_type:'RMSSD',created_at:IMPORT_NOW});
    data.daily_metric_values.push({...data.daily_metric_values.find(r=>r.metric==='hrv'&&r.local_date==='2026-11-15'),id:'second-hrv',source_id:'key:second',source_label:'Second device',value:51,hrv_type:'RMSSD'});
  }
  if(kind==='settings-missing')data.metric_preferences=[{metric:'weight',source_id:'key:morning'},{metric:'hrv',source_id:'key:morning'}];
  // 140a: two automatic sources (Morning Shortcut connected first, then Garmin)
  // with Garmin saved as the main source; no Garmin weight yet, a Manual weigh-in today.
  if(kind==='settings-main-source'){
    Object.assign(data,{garmin_enabled:true,garmin_ui:{},garmin:{enabled:true,state:'active',version:2,connected_at:IMPORT_NOW-4*86400000,disconnected_at:null,disconnected_by:null,
      last_received_at:IMPORT_NOW-5*3600000,last_received:['sleep_hours','hrv'],cycle:'not-shared',cycle_received_at:null,days:4,weights:0,cycles:0,cycle_days:0,pregnancy:false,grants:1,shared_with:0,at:IMPORT_NOW}});
    data.metric_sources.push({id:'garmin',kind:'provider',label:'Garmin',hrv_type:'RMSSD',created_at:IMPORT_NOW-4*86400000});
    for(const day of ['2026-11-13','2026-11-14','2026-11-15','2026-11-16'])for(const [metric,value,unit] of [['sleep_hours',7.5,'h'],['hrv',48,'ms'],['resting_hr',56,'bpm']]){
      if(metric==='resting_hr'&&day==='2026-11-16')continue;
      data.daily_metric_values.push({id:'garmin-'+day+'-'+metric,source_id:'garmin',source_kind:'provider',source_label:'Garmin',metric,local_date:day,timezone:'Europe/Copenhagen',observed_at:null,value,unit,original_value:value,original_unit:unit,hrv_type:metric==='hrv'?'RMSSD':null,scale_max:null,created_at:IMPORT_NOW-3600000,updated_at:IMPORT_NOW-3600000});
    }
    data.weights.push({id:'manual-3',kg:83.4,occurred_at:'2026-11-16T06:50:00Z',timezone:'Europe/Copenhagen',source:'manual',notes:'',date_only:0});
    data.metric_preferences=['weight','sleep_hours','hrv','resting_hr'].map(metric=>({metric,source_id:'garmin',updated_at:IMPORT_NOW-3600000}));
  }
  if(kind.startsWith('coach')){
    const link={id:'00000000-0000-4000-8000-000000000009',shared_name:'Morgan',coach_rename:null,picker_code:'R9M3',can_plan:false,version:1};
    data.view_context={id:'coach:'+link.id,shared_name:link.shared_name,coach_rename:link.coach_rename,picker_code:link.picker_code,role:link.can_plan?'planning':'watch',link_version:link.version,subject_revision:1,checked_at:IMPORT_NOW};
  }
  if(kind==='history')data.change_history={events:[
    {id:'import-summary',entity_kind:'imports',entity_id:'request',action:'imported',actor_kind:'api_key',attribution:'via Morning Shortcut',occurred_at:IMPORT_NOW,purged:0,before_json:null,after_json:JSON.stringify({days:3,metrics:['weight','sleep_hours','hrv'],counts:{weight:{created:2,updated:1,unchanged:0},sleep_hours:{created:1,updated:1,unchanged:1},hrv:{created:3,updated:0,unchanged:0}}})},
    {id:'metric-delete',entity_kind:'metrics',entity_id:'removed-weight',action:'deleted',actor_kind:'api_key',attribution:'via Morning Shortcut',occurred_at:IMPORT_NOW-1000,purged:0,before_json:JSON.stringify({metric:'weight',local_date:'2026-11-08',value:84.5,unit:'kg',source_label:'Morning Shortcut',timezone:'Europe/Copenhagen'}),after_json:null},
  ]};
  return data;
}
// A closed native picker shows only its choice; this static panel lists the
// Main source picker's options in order, read from the rendered Settings markup.
export function sourceOptions(html){
  const options=html.match(/<form data-form="main-source"><label>Main source<select name="source_id">([\s\S]*?)<\/select>/)?.[1]??'';
  return `<section class="panel preview-site-options"><h2>Main source options (static preview)</h2><p class="fine">The picker lists these options in this order.</p><ul>${[...options.matchAll(/<option value="[^"]*"( selected)?>([^<]*)<\/option>/g)].map(([,selected,text])=>`<li>${text}${selected?' (selected)':''}</li>`).join('')}</ul></section>`;
}
export function renderImportPreview({kind,width}){
  const data=withEffectiveWeights(importsFixture(kind)),options={now:IMPORT_NOW,period:kind.endsWith('month')?'month':'week',anchor:'2026-11-15',chartWidth:width===1440?600:350};
  let tab='recap',body,subnav='';
  // Measurements and sources lives on the Connections tab.
  if(kind.startsWith('settings')){tab='settings';const view=settingsView(data,{...options,tab:'connections'});body=view.html+(kind==='settings-main-source'?sourceOptions(view.html):'');subnav=settingsNavigation(view.tab,view.tabs);}
  else if(kind==='weight'||kind==='coach-weight'||kind==='correction'){tab='weight';body=renderWeight(data,options);}
  else if(kind==='overview'){tab='home';body=renderHome(data,options);}
  else if(kind==='history'){tab='all-entries';body=renderAllLogs(data,options).replaceAll('<details>','<details open>');}
  else body=renderRecap(data,options);
  if(data.view_context)body=banner(data.view_context)+readOnlyMarkup(body);
  const page=shell(body,tab,{subnav});
  if(kind==='day')return `<div class="preview-scene">${page}<div class="static-overlay">${renderDayView(data,'2026-11-15',{...options,staticOpen:true})}</div></div>`;
  if(kind==='correction')return `<div class="preview-scene">${page}<div class="static-overlay">${renderLogForm('weight',data,{item:data.weights.find(w=>w.imported),staticOpen:true,now:IMPORT_NOW})}</div></div>`;
  return page;
}
