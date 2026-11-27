import { importsFixture } from './api-imports-fixtures.mjs';
import { renderWellness,renderWellnessForm } from '../public/lib/wellness.js';
import { shell,renderJabs,renderHome } from '../public/lib/render.js';
import { withEffectiveWeights } from '../public/lib/daily-metrics.js';
import { followedShell } from '../public/lib/coach-view.js';
export const WELLNESS_NOW=Date.parse('2026-11-18T11:42:00Z');
// 127a: the automatic-source hint.
const kinds=['owner','empty','watch','planning','resting-hr-dialog','hrv-first-dialog','hrv-dialog','sleep-dialog','edit-dialog','doses','overview','source-hint'];
// The four page states also get a 768 px tablet capture for the layout round.
export const WELLNESS_PAGE_KINDS=Object.freeze(['owner','empty','watch','planning']);
export const WELLNESS_VARIANTS=kinds.flatMap(kind=>(WELLNESS_PAGE_KINDS.includes(kind)?[390,768,1440]:[390,1440]).flatMap(width=>['light','dark'].map(theme=>({name:`wellness-${kind}-${width}-${theme}`,kind,width,theme}))));
// Manual values only, the API switch on and Garmin available but not connected.
function sourceFixture(){
  const data=wellnessFixture('owner');
  Object.assign(data,{api_enabled:true,garmin_enabled:true,garmin_ui:{},garmin:{enabled:true,state:'none',version:1,connected_at:null,disconnected_at:null,disconnected_by:null,
    last_received_at:null,last_received:[],cycle:'none',cycle_received_at:null,days:0,weights:0,cycles:0,cycle_days:0,pregnancy:false,grants:0,shared_with:0,at:WELLNESS_NOW},garmin_cycles:[],garmin_cycle_days:[],garmin_pregnancy:null});
  return withEffectiveWeights(data);
}
export function wellnessFixture(kind='owner'){
  const data=importsFixture(['watch','planning'].includes(kind)?'coach-week':'recap-week');
  data.api_enabled=false;data.daily_metric_values=[];data.metric_preferences=[];
  data.metric_sources=kind==='empty'||kind==='hrv-first-dialog'?[]:[{id:'manual',kind:'manual',label:'Manual',hrv_type:'SDNN'}];
  data.wellness_values=[];
  if(kind==='planning')data.view_context.role='planning';
  if(kind==='empty'){data.weights=[];data.check_ins=[];return data;}
  for(let i=0;i<5;i++)for(const [metric,value,unit] of [['resting_hr',58+i,'bpm'],['hrv',42+i,'ms'],['sleep_hours',7.25+i/10,'h']]){
    if(kind==='hrv-first-dialog'&&metric==='hrv')continue;
    const day=`2026-11-${18-i}`;
    data.wellness_values.push({id:day+'-'+metric,source_id:'manual',source_kind:'manual',source_label:'Manual',metric,local_date:day,timezone:'Europe/Copenhagen',observed_at:null,value,unit,hrv_type:metric==='hrv'?'SDNN':null,scale_max:null,created_at:WELLNESS_NOW,updated_at:WELLNESS_NOW});
  }
  data.check_ins=Array.from({length:4},(_,i)=>({id:'wellness-checkin-'+i,occurred_at:`2026-11-${18-i}T10:00:00Z`,local_date:`2026-11-${18-i}`,timezone:'Europe/Copenhagen',feeling:'OK',hunger:'some',cravings:'none',readiness:'high',time_not_set:0,quick:0}));
  return data;
}
export function renderWellnessPreview({kind,width}){
  const options={now:WELLNESS_NOW,chartWidth:width>=768?600:350,chartHeight:width===1440?430:202};
  if(kind==='source-hint')return shell(renderWellness(sourceFixture(),options),'wellness');
  const data=wellnessFixture(kind);
  const tab=kind==='doses'?'jabs':kind==='overview'?'home':'wellness';
  let page=shell(kind==='doses'?renderJabs(data,options):kind==='overview'?renderHome(data,options):renderWellness(data,options),tab);
  if(data.view_context)page=followedShell(page,data.view_context,[]);
  if(kind.endsWith('dialog')){
    const metric=kind.startsWith('hrv')?'hrv':['sleep-dialog','edit-dialog'].includes(kind)?'sleep_hours':'resting_hr';
    const item=kind==='edit-dialog'?data.wellness_values.find(row=>row.metric===metric):null;
    return `<div class="preview-scene">${page}<div class="static-overlay">${renderWellnessForm(data,{...options,metric,item,staticOpen:true})}</div></div>`;
  }
  return page;
}
