import { rangeFor } from '../public/lib/chart.js';
import { levelAt,peakAfterLast } from '../public/lib/engine.js';
import { hasLevel, doseUnit, levelText } from '../public/lib/catalog.js';
import { expandDoses, lineName, lineOrder } from '../public/lib/composition.js';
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
import { COMBINATION_ENABLED } from './combination.js';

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

export function chartData(model,params,now,mayReadWeights,{combinationEnabled=false}={}){
  const {timezone,time_format,weight_unit}=model.settings,window=chartWindow(params,timezone,now);
  const {start,end,from,to}=window;
  const logged=model.jabs.filter(j=>Date.parse(j.occurred_at)<=now);
  // dose-graph-1 (Glemway/CagriSema step 5): a combination dose's contributions also carry its injection, product and
  // number of substances, so the AI chart marks it once and states its pair, as the app's graph does. Others are unchanged.
  const pair=j=>j.parts>1?{event_id:j.event_id,parts:j.parts,product:j.product}:{};
  const loggedDoses=expandDoses(model,logged),history=loggedDoses.map(j=>({at:j.at,substance:j.substance,dose:j.dose,...pair(j)}));
  const daysAhead=Math.max(0,Math.min(Math.ceil((end-now)/86400000),PROJECTION_DAYS));
  if(daysAhead&&model.plans.length*(daysAhead+2)>50000)apiFail(503,'computation_limit',{section:'occurrences'});
  const plannedDoses=expandDoses(model,projectedJabs(model,now,end)),future=plannedDoses.map(j=>({at:j.at,substance:j.substance,dose:j.dose,planned:true,...pair(j)}));
  const used=new Set([...history.filter(j=>j.at<=end),...future].map(j=>j.substance));
  // Each line is named as the app names it (composition.js lineName): "Semaglutide (CagriSema)" while a CagriSema or
  // Glemway dose feeds it; a renamed line keeps its substance's own name for single products' markers.
  const feeding=id=>[...new Set([...loggedDoses.filter(j=>j.at<=end),...plannedDoses].filter(j=>j.substance===id).map(j=>j.medication_id??j.brand_id??j.custom_id))];
  const medications=[...new Set([...loggedDoses.filter(j=>j.at<=end),...plannedDoses].map(j=>j.medication_id??j.brand_id??j.custom_id))];
  const substances=lineOrder(model,model.substances.filter(s=>hasLevel(s)&&used.has(s.id)),medications).map(({id,name,halfLife,tmax,F,dose_unit})=>{
    const line=lineName(model,{id,name},feeding(id));
    return {id,name:line,...(line===name?{}:{substance_name:name}),halfLife,tmax,F,...(dose_unit==='IU'?{dose_unit}:{})};
  });
  const ids=new Set(substances.map(s=>s.id)),jabs=history.filter(j=>j.at<=end&&ids.has(j.substance)),planned=future.filter(j=>ids.has(j.substance));
  // The renderer adds two samples per in-window dose, for every visible medicine.
  const draws=(242+2*[...jabs,...planned].filter(j=>j.at>=start||j.at+substances.find(s=>s.id===j.substance).tmax*3600000>=start).length)*substances.length;
  if(draws>60000||draws*(jabs.length+planned.length)>16000000)apiFail(503,'computation_limit',{section:'chart'});
  const plot={start,end,now,settings:{timezone,time_format,level_average:model.settings.level_average??'off'},substances,jabs,planned};
  // dose-api-1 (Glemway/CagriSema step 8): with the switch on, each line also names the medicines whose doses feed it
  // (products, in the order of their first dose), so a CagriSema or Glemway line keeps its product, with its own high and
  // current value.
  const products=id=>{
    const first=new Map();
    for(const j of [...loggedDoses.filter(j=>j.at<=end),...plannedDoses])if(j.substance===id){const medication=j.medication_id??j.brand_id??j.custom_id;if(!(first.get(medication)<=j.at))first.set(medication,j.at);}
    return [...first].sort((a,b)=>a[1]-b[1]).map(([medication])=>({id:medication,name:model.choices.find(c=>c.id===medication)?.name??medication}));
  };
  const medicines=substances.map(s=>{
    const highest=highestPoint([...jabs,...planned].filter(j=>j.substance===s.id),s,start,end);
    return {id:s.id,name:s.name,...(s.dose_unit==='IU'?{dose_unit:'IU'}:{}),[s.dose_unit==='IU'?'level_now_iu':'level_now_mg']:history.some(j=>j.substance===s.id)?Number(levelText(levelAt(history,s.id,now,s),s)):null,
      highest:{...highest,projected:Date.parse(highest.at)>now},...(combinationEnabled?{products:products(s.id)}:{})};
  });
  const summary={period:{from,to,timezone},as_of:iso(now),medicines};
  const periodText=from===to?recapDate(to):formatDay(start,model.settings,end)+' to '+recapDate(to);
  let text=periodText+'. '+(medicines.length?'Estimated level now: '+medicines.map(m=>m.name+' '+((m.level_now_iu??m.level_now_mg)==null?'(no logged dose)':levelText(m.level_now_iu??m.level_now_mg,m)+' '+doseUnit(m))).join(', ')+'.':'No medicine level data for this period.');
  const combined=combinationEnabled?[...new Set(medications.filter(id=>model.choices.find(c=>c.id===id)?.components?.length>1).map(id=>model.choices.find(c=>c.id===id).name))]:[];
  if(combined.length)text+=' '+combined.join(' and ')+': one injection; its dose is the amount of each ingredient, with a line for each ingredient.';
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
export function chartReader(resolveAuthority,combinationEnabled=COMBINATION_ENABLED){
  return async ({db,scope,guards,metadata,at,params,credential,operation})=>{
    const rights=kind=>resolveAuthority(db,credential,classifyOperation({method:'GET',path:'/v1/subjects/'+operation.context+'/records/'+kind}),operation.context,at);
    const doses=await rights('doses');
    const refuse=status=>apiFail(status,status===403?'insufficient_permission':status===401?'invalid_credential':'context_unavailable');
    if(!doses.allowed)refuse(doses.status);
    const weight=await rights('weights');
    if(!weight.allowed&&weight.status!==403)refuse(weight.status);
    const needed=new Set(['settings','defaults','brands','pk_overrides','custom_medications','plans','plan_dates','plan_weekdays','plan_steps','occurrence_overrides','plan_jab_details','phase_text_overrides','jabs',
      ...(weight.allowed?['weight_history','daily_metric_values','metric_preferences','metric_sources']:[])]);
    const deps=dependencies(db,scope,{insights:weight.allowed,combinationEnabled}).filter(q=>needed.has(q.key));
    const viewerSetting=db.prepare('SELECT level_average FROM settings WHERE user_id=?').bind(credential.grant.actor_id);
    const batch=await readBatch(db,[...guards,...deps.map(q=>q.statement),viewerSetting]);
    const model=dependencyModel(deps,batch.slice(guards.length,-1));
    model.settings.level_average=batch.at(-1).results[0]?.level_average??'off';
    return {context:publicContext(metadata,credential.grant).id,...chartData(model,params,at,weight.allowed,{combinationEnabled})};
  };
}
