import { rangeFor } from '../public/lib/chart.js';
import { levelAt,peakAfterLast } from '../public/lib/engine.js';
import { hasLevel, doseUnit, levelText } from '../public/lib/catalog.js';
import { projectedJabs,localDate,validDate,addDays,PROJECTION_DAYS } from '../public/lib/planner.js';
import { formatDay } from '../public/lib/time.js';
import { recapDate } from '../public/lib/recap.js';
import { kgToUnit,compareWeights,medicationOf,weightDate } from '../public/lib/logs.js';
import { effectiveWeights } from '../public/lib/daily-metrics.js';
import { dayBoundary,nextDate } from './api-days.js';
import { dependencies,dependencyModel } from './api-read-data.js';
import { readBatch,publicContext } from './api-read-auth.js';
import { classifyOperation } from './api-policy.js';
import { apiFail,iso } from './api-errors.js';
import { DERIVED_TEXT } from './garmin/core.js';

export const ESTIMATE_NOTE='Estimate, not a measured blood level, not medical advice.';
const round=(n,places)=>Number(n.toFixed(places));

function chartWindow(params,zone,now){
  const defaults=rangeFor('1m',now,[]),from=params.get('from'),to=params.get('to');
  if(from!==null&&!validDate(from)||to!==null&&!validDate(to))apiFail(400,'invalid_range');
  const start=from!==null?dayBoundary(from,zone):to===null?defaults.start:dayBoundary(addDays(to,-30),zone);
  const end=to!==null?dayBoundary(nextDate(to),zone)-1:from===null?defaults.end:Math.max(defaults.end,dayBoundary(nextDate(from),zone)-1);
  if(end<=start)apiFail(400,'invalid_range');
  return {start,end,from:localDate(start,zone),to:localDate(end,zone)};
}

// Each interval between doses has at most one peak with the person's current
// model. Include both window edges and clamp each peak to its own interval.
function highestPoint(rows,substance,start,end){
  const edges=[start,...new Set(rows.map(j=>j.at).filter(at=>at>start&&at<end).sort((a,b)=>a-b)),end];
  let best={at:start,level:levelAt(rows,substance.id,start,substance)};
  for(let i=0;i<edges.length-1;i++){
    const peak=peakAfterLast(rows,substance.id,edges[i],substance);
    if(!peak)continue;
    const at=Math.min(edges[i+1],Math.max(edges[i],peak.at)),level=levelAt(rows,substance.id,at,substance);
    if(level>best.level)best={at,level};
  }
  return {at:iso(best.at),[doseUnit(substance)==='IU'?'amount_iu':'amount_mg']:Number(levelText(best.level,substance))};
}

export function chartData(model,params,now,mayReadWeights){
  const {timezone,time_format,weight_unit}=model.settings,window=chartWindow(params,timezone,now);
  const {start,end,from,to}=window;
  const logged=model.jabs.filter(j=>Date.parse(j.occurred_at)<=now);
  const history=logged.map(j=>({at:Date.parse(j.occurred_at),substance:j.substance_id??j.custom_id,dose:j.dose}));
  const daysAhead=Math.max(0,Math.min(Math.ceil((end-now)/86400000),PROJECTION_DAYS));
  if(daysAhead&&model.plans.length*(daysAhead+2)>50000)apiFail(503,'computation_limit',{section:'occurrences'});
  const future=projectedJabs(model,now,end).map(({at,substance,dose})=>({at,substance,dose,planned:true}));
  const used=new Set([...history.filter(j=>j.at<=end),...future].map(j=>j.substance));
  const substances=model.substances.filter(s=>hasLevel(s)&&used.has(s.id)).map(({id,name,halfLife,tmax,F,dose_unit})=>({id,name,halfLife,tmax,F,...(dose_unit==='IU'?{dose_unit}:{})}));
  const ids=new Set(substances.map(s=>s.id)),jabs=history.filter(j=>j.at<=end&&ids.has(j.substance)),planned=future.filter(j=>ids.has(j.substance));
  // The renderer adds two samples per in-window dose, for every visible medicine.
  const draws=(242+2*[...jabs,...planned].filter(j=>j.at>=start||j.at+substances.find(s=>s.id===j.substance).tmax*3600000>=start).length)*substances.length;
  if(draws>60000||draws*(jabs.length+planned.length)>16000000)apiFail(503,'computation_limit',{section:'chart'});
  const plot={start,end,now,settings:{timezone,time_format,level_average:model.settings.level_average??'off'},substances,jabs,planned};
  const medicines=substances.map(s=>{
    const highest=highestPoint([...jabs,...planned].filter(j=>j.substance===s.id),s,start,end);
    return {id:s.id,name:s.name,...(s.dose_unit==='IU'?{dose_unit:'IU'}:{}),[s.dose_unit==='IU'?'level_now_iu':'level_now_mg']:history.some(j=>j.substance===s.id)?Number(levelText(levelAt(history,s.id,now,s),s)):null,
      highest:{...highest,projected:Date.parse(highest.at)>now}};
  });
  const summary={period:{from,to,timezone},as_of:iso(now),medicines};
  const periodText=from===to?recapDate(to):formatDay(start,model.settings,end)+' to '+recapDate(to);
  let text=periodText+'. '+(medicines.length?'Estimated level now: '+medicines.map(m=>m.name+' '+((m.level_now_iu??m.level_now_mg)==null?'(no logged dose)':levelText(m.level_now_iu??m.level_now_mg,m)+' '+doseUnit(m))).join(', ')+'.':'No medication level data for this period.');
  if(mayReadWeights){
    const weights=effectiveWeights({settings:model.settings,...model.raw,weights:model.raw.weight_history})
      .filter(w=>{const day=weightDate(w,timezone);return w.date_only?day>=from&&day<=to:Date.parse(w.occurred_at)>=start&&Date.parse(w.occurred_at)<=end;})
      .sort((a,b)=>compareWeights(a,b,timezone));
    if(weights.length){
      const first=weights[0],last=weights.at(-1),unit=weight_unit??'kg';
      const doses=logged.filter(j=>Date.parse(j.occurred_at)>=start&&Date.parse(j.occurred_at)<=end)
        .map(j=>({id:j.id,occurred_at:j.occurred_at,medication_id:medicationOf(j)}));
      const usedChoices=new Set(doses.map(j=>j.medication_id));
      plot.weight={settings:{timezone,time_format,weight_unit:unit},weights:weights.map(({id,kg,occurred_at,date_only,entry_date,timezone,entry_timezone,source_label})=>
        ({id,kg,occurred_at,date_only,entry_date,timezone,entry_timezone,source_label})),jabs:doses,choices:model.choices.filter(c=>usedChoices.has(c.id)).map(({id,name})=>({id,name}))};
      const change=weights.length>1?round(kgToUnit(last.kg-first.kg,unit),1):null;
      summary.weight={latest:round(kgToUnit(last.kg,unit),1),date:weightDate(last,timezone),unit,change,...(last.source_label?{source_label:last.source_label}:{})};
      text+=' Latest weight: '+summary.weight.latest.toFixed(1)+' '+unit+(last.source_label?' ('+last.source_label+')':'')+'.';
      if(change!==null)text+=' Change: '+(change>0?'+':'')+change.toFixed(1)+' '+unit+'.';
      if(weights.some(w=>w.source_id==='garmin')){summary.weight.attribution=DERIVED_TEXT;text+=' '+DERIVED_TEXT+'.';}
    }
  }
  return {summary,plot,text:text+' '+ESTIMATE_NOTE};
}

// Re-enter the same operation policy for each data family under the selected
// credential. Only a weight-specific 403 is optional. Revocation fails closed.
export function chartReader(resolveAuthority){
  return async ({db,scope,guards,metadata,at,params,credential,operation})=>{
    const rights=kind=>resolveAuthority(db,credential,classifyOperation({method:'GET',path:'/v1/subjects/'+operation.context+'/records/'+kind}),operation.context,at);
    const doses=await rights('doses');
    const refuse=status=>apiFail(status,status===403?'insufficient_permission':status===401?'invalid_credential':'context_unavailable');
    if(!doses.allowed)refuse(doses.status);
    const weight=await rights('weights');
    if(!weight.allowed&&weight.status!==403)refuse(weight.status);
    const needed=new Set(['settings','defaults','brands','pk_overrides','custom_medications','plans','plan_dates','plan_weekdays','plan_steps','occurrence_overrides','plan_jab_details','phase_text_overrides','jabs',
      ...(weight.allowed?['weight_history','daily_metric_values','metric_preferences','metric_sources']:[])]);
    const deps=dependencies(db,scope,{insights:weight.allowed}).filter(q=>needed.has(q.key));
    const viewerSetting=db.prepare('SELECT level_average FROM settings WHERE user_id=?').bind(credential.grant.actor_id);
    const batch=await readBatch(db,[...guards,...deps.map(q=>q.statement),viewerSetting]);
    const model=dependencyModel(deps,batch.slice(guards.length,-1));
    model.settings.level_average=batch.at(-1).results[0]?.level_average??'off';
    return {context:publicContext(metadata,credential.grant).id,...chartData(model,params,at,weight.allowed)};
  };
}
