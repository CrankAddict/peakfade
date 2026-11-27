import assert from 'node:assert/strict';
// Independent comparison normalizer. No production projection is imported.
const metricUnits={weight:['weight_kg','kg'],sleep_hours:['sleep_h','h'],hrv:['hrv_ms','ms'],resting_hr:['resting_hr_bpm','bpm']};
export const tableRows=table=>Array.isArray(table)?table.flatMap(value=>value.columns?tableRows(value):[value]):table?table.rows.map(row=>{
  const out={};for(const [column,value] of Object.entries({...table.common,...Object.fromEntries(table.columns.map((key,i)=>[key,row[i]]))})){
    if(value===null||value===undefined)continue;const parts=column.split('.');let target=out;
    parts.forEach((key,i)=>{if(i===parts.length-1)target[key]=value;else target=target[key]??=(/^\d+$/.test(parts[i+1])?[]:{});});
  }return out;
}):[];
const normalizedEstimates=values=>Object.entries(values??{}).map(([medication_id,e])=>({...e,medication_id,last_actual_at:e.dose_at,
  calendar_days_since_last_dose:e.day_since_dose,percent_of_app_peak:e.percent_of_both_peaks??e.percent_of_app_peak,latest_dose_percent:e.percent_of_both_peaks??e.latest_dose_percent}));
export function decodeCompact(page){
  const result=structuredClone(page),data=result.data;
  if(data?.days){
    for(const day of data.days){
      if(Array.isArray(day.metrics)){
        const values={};for(const row of day.metrics){
          if(row.metric)values[row.metric]={...row};
          const metadata=Object.fromEntries(Object.entries(row).filter(([key])=>!Object.values(metricUnits).some(([name])=>['','alternative_','equal_source_'].some(prefix=>key===prefix+name))&&!/^(alternative_|equal_source_)?hrv_type$/.test(key)));
          for(const [metric,[key,unit]] of Object.entries(metricUnits))for(const prefix of ['','alternative_','equal_source_'])if(Object.hasOwn(row,prefix+key)){
            const value={...metadata,value:row[prefix+key],unit,...(metric==='hrv'&&row[prefix+'hrv_type']?{hrv_type:row[prefix+'hrv_type']}:{})};
            const selection=values[metric]??={};if(!prefix)Object.assign(selection,value);else (selection[prefix==='alternative_'?'alternatives':'equal_sources']??=[]).push(value);
          }
        }day.metrics=values;
      }
      if(day.estimates)day.estimates=normalizedEstimates(day.estimates);
    }
    if(data.level_now)data.level_now=normalizedEstimates(data.level_now);
  }
  if(data?.records)for(const [key,table] of Object.entries(data.records))data.records[key]=tableRows(table);
  if(data?.changes)data.changes=tableRows(data.changes);
  if(result.events)result.events=tableRows(result.events).map(e=>({...e,entity:{...e.entity,id:e.entity?.id??null},data:e.data??null}));
  return result;
}
const ignored=new Set(['api_sort_time','user_id','created_at','updated_at','first_saved_at','provider_event_id','provider_revision','answer_version']);
const defaults=new Set(['quick','manual_override','date_only','time_not_set','moved','clock_gap','overridden','custom']);
export function assertRecord(rest,compact,{zone,day,write=true}={}){
  for(const [key,value] of Object.entries(rest)){
    if(ignored.has(key)||value===null||value===undefined||value===''||Array.isArray(value)&&!value.length||key==='id'&&!write)continue;
    if(key==='text_index'){assert.equal(compact.reminder_text,['Something you planned is due','Reminder from Peakfade','Time to check Peakfade'][value]);continue;}
    if(defaults.has(key)&&!value||key==='source'&&value==='manual')continue;
    if(['timezone','entry_timezone'].includes(key)&&value===zone||['local_date','entry_date'].includes(key)&&value===day)continue;
    if(key==='planned_dose'&&value===rest.dose||key==='at'&&value===Date.parse(rest.scheduled_at)||key==='original_at'&&!rest.moved&&value===rest.at)continue;
    if(key==='original_value'&&value===rest.value&&rest.original_unit===rest.unit||key==='original_unit'&&value===rest.unit&&rest.original_value===rest.value)continue;
    if(key==='occurred_at'&&rest.date_only||key==='occurred_at'&&rest.time_not_set)continue;
    if(['occurred_at','observed_at','scheduled_at'].includes(key)){
      const actual=compact[key==='occurred_at'?'time':key],full=actual?.includes('T')?actual:day+'T'+actual;
      assert.equal(Date.parse(full),typeof value==='number'?value:Date.parse(value),'health instant '+key);continue;
    }
    if(['before_json','after_json'].includes(key)&&typeof value==='string'){assertRecord(JSON.parse(value),compact[key],{zone,write});continue;}
    if(value&&typeof value==='object'){
      if(Array.isArray(value)){assert.equal(compact[key]?.length,value.length,key);value.forEach((row,i)=>typeof row==='object'?assertRecord(row,compact[key][i],{zone,write}):assert.deepEqual(compact[key][i],row,key));}
      else assertRecord(value,compact[key],{zone,write});
    }else assert.deepEqual(compact[key],value,key);
  }
}
export function assertInsightMapping(restPages,compactPages,{write=true}={}){
  const pages=compactPages.map(decodeCompact),allDays=pages.flatMap(p=>p.data.days),rest=restPages.flatMap(p=>p.data.days??[]);
  for(const source of rest){
    const matches=allDays.filter(d=>d.day===source.day);assert.ok(matches.length,source.day);
    const day=matches[0],page=pages.find(p=>p.data.days.includes(day)),zone=page.timezone;
    for(const [metric,selection] of Object.entries(source.measurements??{})){
      const v=day.metrics?.[metric];
      if(!selection.alternatives.length&&!selection.effective){assert.equal(v,undefined);continue;}
      if(selection.effective){assert.equal(v.value,selection.effective.value,source.day+' '+metric);assert.equal(v.unit,selection.effective.unit);assert.equal(v.hrv_type,selection.effective.hrv_type??undefined);assert.equal(v.scale_max,selection.effective.scale_max??undefined);}
      else assert.equal(v.status,selection.status);
      for(const row of selection.alternatives){
        const same=selection.effective&&row.value===selection.effective.value&&row.unit===selection.effective.unit&&(row.hrv_type??null)===(selection.effective.hrv_type??null)&&(row.scale_max??null)===(selection.effective.scale_max??null);
        const actual=same?v:v.alternatives?.find(a=>a.value===row.value&&a.unit===row.unit&&a.hrv_type===(row.hrv_type??undefined)&&a.scale_max===(row.scale_max??undefined));assert.ok(actual,source.day+' alternative '+metric);
        if(row.original_value!==row.value||row.original_unit!==row.unit){assert.equal(actual.original_value,row.original_value);assert.equal(actual.original_unit,row.original_unit);}
        if(selection.alternatives.length>1)assert.ok([actual.source_label,...(actual.equal_sources??[]).map(s=>s.source_label)].includes(row.source_label));
        if(row.manual_weight){const w={...row.manual_weight};delete w.kg;if(w.date_only)delete w.occurred_at;delete w.date_only;assertRecord(w,actual,{zone,day:source.day,write});}
      }
    }
    for(const context of source.medication_context.filter(c=>c.last_actual_dose_id||c.estimate)){
      const actual=day.estimates?.find(e=>e.medication_id===context.medication_id);assert.ok(actual);
      for(const key of ['medication_id','calendar_days_since_last_dose','reason'])if(context[key]!==undefined&&context[key]!==null)assert.equal(actual[key],context[key]);
      if(context.last_actual_at)assert.equal(Date.parse(actual.last_actual_at),Date.parse(context.last_actual_at));
      if(context.time_since_last_dose_hours!=null)assert.equal(actual.elapsed_minutes,Math.floor(context.time_since_last_dose_hours*60));
      if(context.estimate){for(const key of ['amount_mg','percent_of_app_peak','latest_dose_percent','phase'])if(context.estimate[key]!==null)assert.equal(actual[key],typeof context.estimate[key]==='number'?Number(context.estimate[key].toFixed(key==='amount_mg'?2:0)):context.estimate[key]);assert.equal(day.estimate_at,context.estimate.as_of);assert.equal(page.data.estimate_metadata.kind,context.estimate.kind);assert.equal(page.data.estimate_metadata.model_revision,context.estimate.model_revision);assert.equal(page.data.estimate_metadata.current_model,context.estimate.current_model);if(context.estimate.source_warning)assert.ok(page.data.references.medications.some(m=>m.warning===context.estimate.source_warning));}
    }
    assert.equal(day.weight_facts,undefined,'weight facts belong once at response level');
  }
  for(const page of pages){
    const last=page.data.days.at(-1),source=rest.find(d=>d.day===last?.day);if(!source?.weight)continue;
    const facts=page.data.weight_facts,unit=page.data.settings?.weight_unit??'kg';assert.equal(facts.as_of,last.day);
    for(const key of ['first','last','anchor'])if(source.weight[key])assertRecord(source.weight[key],facts[key],{zone:page.timezone,write});
    for(const key of ['cutoff','days','goal'])if(source.weight[key]!=null)assert.equal(facts[key==='goal'?'goal_kg':key],source.weight[key]);
    for(const [key,name] of Object.entries({sinceFirst:'since_first',fourWeeks:'four_weeks',perWeek:'per_week',toGoal:'to_goal'}))if(source.weight[key]!=null)assert.equal(facts[name+'_'+unit],Number((unit==='lb'?source.weight[key]/0.45359237:source.weight[key]).toFixed(1)));
    for(const [key,name] of Object.entries({percent:'percent_change',startBMI:'start_bmi',currentBMI:'current_bmi',bmiChange:'bmi_change'}))if(source.weight[key]!=null)assert.equal(facts[name],Number(source.weight[key].toFixed(1)));
    // 155a: the 7-day average and 28-day trend with their weigh-in days, or neither.
    for(const [key,name] of [['average7d','average_7d'],['trend28dPerWeek','trend_28d_per_week']]){
      const days=key==='average7d'?['average7dDays','average_7d_days']:['trend28dDays','trend_28d_days'];
      if(source.weight[key]==null){assert.equal(facts[name+'_'+unit],undefined,name);assert.equal(facts[days[1]],undefined,days[1]);continue;}
      assert.equal(facts[name+'_'+unit],Number((unit==='lb'?source.weight[key]/0.45359237:source.weight[key]).toFixed(1)),name);assert.equal(facts[days[1]],source.weight[days[0]],days[1]);
    }
  }
  for(const section of ['doses','weights','check_ins','side_effects','occurrences'])for(const row of restPages.flatMap(p=>p.data[section]??[])){
    const matches=allDays.flatMap(d=>(d[section]??[]).map(r=>({r,d})));if(section==='weights')for(const d of allDays)if(d.metrics?.weight)matches.push({r:d.metrics.weight,d});
    const candidate=write?matches.find(({r})=>r.id===row.id):matches.find(({r})=>section==='weights'?r.value===row.kg||r.kg===row.kg:section==='check_ins'?r.feeling===row.feeling:r.dose===row.dose);
    assert.ok(candidate,section+' '+row.id);const expected={...row};if(section==='weights'&&candidate.r.value!==undefined){assert.equal(candidate.r.value,row.kg);delete expected.kg;if(expected.date_only)delete expected.occurred_at;delete expected.date_only;}
    assertRecord(expected,candidate.r,{zone:pages[0].timezone,day:candidate.d.day,write});
  }
  for(const source of restPages.map(p=>p.data)){
    for(const section of ['waiting_doses','last_actual_doses','next_planned_occurrences','supply_uses','legacy_jab_links','reminder_plan_settings'])for(const row of source[section]??[]){
      assert.ok(pages.some(p=>(p.data[section]??[]).some(value=>{try{assertRecord(row,value,{zone:p.timezone,write});return true;}catch{return false;}})),section+' health record');
    }
    for(const section of ['settings','reminders','next_planned_range','main_source'])if(source[section])assert.ok(pages.some(p=>{try{assertRecord(source[section],p.data[section],{zone:p.timezone,write});return true;}catch{return false;}}),section);
    for(const row of (source.level_now??[]).filter(r=>r.estimate||r.last_actual_dose_id)){
      const page=pages.find(p=>p.data.level_now?.some(r=>r.medication_id===row.medication_id)),actual=page?.data.level_now.find(r=>r.medication_id===row.medication_id);assert.ok(actual,'level now');
      if(row.last_actual_at)assert.equal(Date.parse(actual.last_actual_at),Date.parse(row.last_actual_at));
      if(row.time_since_last_dose_hours!=null)assert.equal(actual.elapsed_minutes,Math.floor(row.time_since_last_dose_hours*60));
      for(const key of ['calendar_days_since_last_dose','reason'])if(row[key]!==null&&row[key]!==undefined)assert.equal(actual[key],row[key]);
      if(row.estimate){assert.equal(page.data.level_now_at,row.estimate.as_of);for(const key of ['amount_mg','percent_of_app_peak','latest_dose_percent','phase'])if(row.estimate[key]!==null)assert.equal(actual[key],typeof row.estimate[key]==='number'?Number(row.estimate[key].toFixed(key==='amount_mg'?2:0)):row.estimate[key]);}
    }
  }
}
export function assertExportMapping(restPages,compactPages,{write=true}={}){
  const pages=compactPages.map(decodeCompact),zone=pages[0].timezone;
  const domain={jabs:'doses',weights:'weights',check_ins:'check_ins',side_effects:'side_effects',daily_metric_values:'metrics',feelings:'feelings',daily_appetite:'appetite'};
  const seen=new Set();
  for(const page of restPages){const content=page.data.content;
    for(const [table,rows] of Object.entries(content.tables)){
      if(['users','account_backup_emails','support_messages','check_in_saves','metric_sources'].includes(table))continue;
      for(const row of rows){const identity=table+JSON.stringify(row);if(seen.has(identity))continue;seen.add(identity);
        const expected={...row};if(table==='daily_metric_values'&&row.source_kind!=='manual')delete expected.id;
        const actual=pages.flatMap(p=>p.data.records?.[table]??[]).find(r=>{try{assertRecord(expected,r,{zone,write});return true;}catch{return false;}});
        assert.ok(actual,table+' record');assertRecord(expected,actual,{zone,write});
      }
    }
    for(const row of content.coaching?.changes??[]){const actual=pages.flatMap(p=>p.data.changes??[]).find(r=>r.id===row.id);assert.ok(actual,'retained history '+row.id);assertRecord(row,actual,{zone,write});}
  }
}
