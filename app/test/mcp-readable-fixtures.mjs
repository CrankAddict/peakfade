import assert from 'node:assert/strict';
const forbidden=new Set(['metric_values','record_fields','estimate_fields','estimate_context_fields','estimate_contexts','change_values','event_fields','event_types']);
// Wellness signals 1 adds one named day block and one response-level label.
const dayFields=new Set(['day','metrics','weights','doses','check_ins','side_effects','occurrences','estimate_at','estimates','continued','day_complete','signals']);
// AI output 1 adds response-level counts and chart_guide.
const dataFields=new Set(['counts','chart_guide','days','weight_facts','waiting_doses','last_actual_doses','next_planned_occurrences','next_planned_range','supply_uses','legacy_jab_links','settings','reminders','reminder_plan_settings','main_source','references','estimate_metadata','display_precision','level_now','level_now_at','format','records','changes','contexts','content','page_records','metadata_as_of','signal_metadata']);
const literal=value=>value===null||['string','number','boolean'].includes(typeof value);
export function assertReadable(page){
  const records=(value,label)=>{assert.ok(Array.isArray(value),label+' is not records');assert.ok(value.every(row=>row&&typeof row==='object'&&!Array.isArray(row)),label+' contains a value index/positional row');};
  const estimates=value=>{assert.ok(value&&typeof value==='object'&&!Array.isArray(value),'estimates are not named');for(const row of Object.values(value))assert.ok(row&&typeof row==='object'&&!Array.isArray(row),'estimate is an index or positional row');};
  const tables=(value,label)=>{for(const table of Array.isArray(value)?value:[value])assert.ok(table&&Array.isArray(table.columns)&&Array.isArray(table.rows),label+' is not a literal table');};
  const walk=(value,path='response')=>{
    if(!value||typeof value!=='object')return;
    if(Object.hasOwn(value,'columns')){
      assert.ok(/\.data\.(records|changes)(\.|\[|$)|\.events(\[|$)/.test(path),'table outside export/history: '+path);
      assert.deepEqual(Object.keys(value).filter(k=>!['columns','common','rows'].includes(k)),[],'table has external dictionary');
      assert.ok(Array.isArray(value.columns)&&value.columns.every(k=>typeof k==='string'));assert.equal(new Set(value.columns).size,value.columns.length);
      for(const [key,cell] of Object.entries(value.common??{})){assert.ok(literal(cell),'nonliteral common cell '+key);assert.ok(!value.columns.includes(key),'common column is also varying');}
      for(const row of value.rows){assert.ok(Array.isArray(row));assert.equal(row.length,value.columns.length);assert.ok(row.every(literal),'nonliteral table cell');}
      return;
    }
    if(Array.isArray(value)){for(const [i,item] of value.entries()){assert.ok(!Array.isArray(item),'positional row outside table: '+path);walk(item,path+'['+i+']');}return;}
    for(const [key,item] of Object.entries(value)){
      assert.ok(!forbidden.has(key)&&!/(^|_)(index|indices|dictionary|value_pool|type_pool)$/.test(key),'value indirection: '+path+'.'+key);
      if(key==='id'||key.endsWith('_id'))assert.ok(item===null||typeof item==='string','numeric catalog/record reference: '+path+'.'+key);
      walk(item,path+'.'+key);
    }
  };
  if(page.data&&!Array.isArray(page.data))for(const key of Object.keys(page.data))assert.ok(dataFields.has(key),'unknown response collection: '+key);
  if(Array.isArray(page.data))records(page.data,'data');
  if(page.data?.level_now)estimates(page.data.level_now);
  for(const [key,value] of Object.entries(page.data?.records??{}))tables(value,key);
  if(page.data?.changes)tables(page.data.changes,'changes');
  if(page.events)tables(page.events,'events');
  for(const key of ['waiting_doses','last_actual_doses','next_planned_occurrences','supply_uses','legacy_jab_links','reminder_plan_settings'])if(page.data?.[key])records(page.data[key],key);
  for(const day of page.data?.days??[]){
    for(const key of Object.keys(day))assert.ok(dayFields.has(key),'unknown day field '+key);
    for(const section of ['metrics','weights','doses','check_ins','side_effects','occurrences'])if(day[section])records(day[section],section);
    if(day.estimates)estimates(day.estimates);
    if(day.signals){
      for(const key of ['sleep_hours','hrv','resting_hr','ri','sleep_pattern'])assert.ok(day.signals[key]&&typeof day.signals[key]==='object'&&!Array.isArray(day.signals[key]),'signal '+key+' is not named');
      if(day.signals.dose_context)records(day.signals.dose_context,'dose_context');
    }
    assert.equal(day.weight_facts,undefined);
  }
  walk(page);
}
