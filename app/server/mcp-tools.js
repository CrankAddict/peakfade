import { CHECK_IN_ROWS } from '../public/lib/check-ins.js';
import { PAINS,ROUTES } from '../public/lib/catalog.js';
import { PHASES } from '../public/lib/phases.js';
import { METRICS } from '../public/lib/daily-metrics.js';
import { MCP_SECTIONS } from './mcp-compact.js';
import { COMBINATION_PRODUCTS,MAX_PENS } from './combination.js';

// Shared reading note for the two insight reads (REST docs carry the same text).
export const SIGNAL_NOTE="Signals follow Section 11's wellness rules: amber is caution, not a reason to override a plan; the person's own feel counts; dose_context explains a likely cause and changes nothing; rule peakfade_sdnn_extension (SDNN) is not a Section 11 value and not comparable with rMSSD; unavailable is never normal; HRV and resting HR need at least 3 values in the 7-day window before a colour, a minimum that is Peakfade's, not Section 11's. Section 11 (https://github.com/CrankAddict/section-11) is the reference for training coaches.";
export const WEIGHT_START_NOTE='Weight change and weekly rate use start_date (start_rule). baseline_weigh_in_date identifies the starting weight. ';
// Body status 1: Section 11's combined result.
export const BODY_STATUS_NOTE="body_status (Body status) is Peakfade's name for Section 11's readiness_decision, with level good, watch or strain for go, modify or skip, and alerts; with no signal there is no result. modification is Section 11's training-layer data, relevant only when the person trains; never use it for doses, timing or treatment changes.";
const string=(maxLength=100)=>({type:'string',maxLength});
const number={type:'number'},bool={type:'boolean'},nil={type:'null'};
const nullable=schema=>({anyOf:[schema,nil]});
const choice=(...values)=>({enum:values});
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const array=(items,maxItems,minItems=0)=>({type:'array',items,maxItems,minItems});
const id={...string(200),minLength:1,pattern:'^[^/\\\\]+$'};
const date={...string(10),description:'Saved local date, YYYY-MM-DD, 1900 through 2199.'};
const zone={...string(100),description:'IANA time zone. Omit only where the REST operation uses the saved Settings zone.'};
const instant={...string(40),description:'UTC instant, including Z. No fabricated measurement time.'};
const context={...string(42),pattern:'^(self|coach:[0-9a-f-]{36})$',default:'self'};
const cursor={...string(40000),description:'Opaque cursor from the same operation and connection.'};
const include={...array(choice(...MCP_SECTIONS),MCP_SECTIONS.length,1),uniqueItems:true};
const version={...string(40000),description:'Current expected_version or waiting-dose answer_version; never an item ID alone.'};
const intent={...string(100),pattern:'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{3})?Z:[0-9a-fA-F-]{36}$',description:'UTC-issued-at:UUIDv4. Reuse exactly the same key and body to retry within 24 hours.'};
const positive={type:'number',exclusiveMinimum:0,maximum:1e6,description:'Amount in the medicine’s dose unit (mg or IU).'};
const notes=nullable(string(500));
const dose=object({occurred_at:instant,timezone:zone,medication_id:string(),dose_unit:choice('mg','IU'),dose:positive,
  site_id:{...nullable(string()),description:'Optional. Never guess one. By-mouth doses have no injection site.'},pain:nullable(choice(...PAINS)),notes,vial_id:nullable(string()),used_supply_ids:{...array({...string(),minLength:1}),uniqueItems:true}},['occurred_at','medication_id','dose']);
const weight=object({date,occurred_at:nullable(instant),timezone:zone,kg:{type:'number',minimum:20,maximum:400},notes},['date','kg']);
const checkIn=object({'mode':choice('manual','quick'),occurred_at:nullable(instant),timezone:zone,date,
  ...Object.fromEntries(CHECK_IN_ROWS.map(row=>[row.key,nullable(choice(...row.values))]))},['mode']);
const sideEffect=object({occurred_at:instant,timezone:zone,effect_id:string(),severity:{type:'integer',minimum:1,maximum:3},notes},['occurred_at','effect_id','severity']);
const plan=object({medication_id:string(),dose_unit:choice('mg','IU'),rule:choice('interval','weekdays','single'),interval_days:nullable({type:'integer',minimum:1,maximum:90}),
  local_time:string(5),timezone:zone,start_date:date,end_date:nullable(string(10)),max_count:nullable({type:'integer',minimum:1,maximum:10000}),dose:positive,
  weekdays:nullable({...array({type:'integer',minimum:0,maximum:6},7),uniqueItems:true}),dates:nullable({...array(date,366),uniqueItems:true}),
  steps:nullable(array(object({from_date:date,dose:positive},['from_date','dose']),100)),fold:nullable(choice('earlier','later'))},['medication_id','rule','local_time','timezone','start_date','dose']);
const supply=object({type:choice('Vial','Pen','Pack','Other'),name:nullable(string(80)),medication_id:nullable(string()),total_mg:nullable(number),total_iu:nullable(number),total_ml:nullable(number),
  price:{anyOf:[{type:'string'},number,{type:'null'}],description:'Optional positive price per pen, vial or pack, with up to two decimals (dot or comma).'},
  currency:{...nullable(string(8)),description:'Currency text for a priced supply, 1 to 8 characters.'},
  tablets_per_pack:nullable(number),mg_per_tablet:nullable(number),pieces:nullable(number),first_used_override:nullable(date),active:choice(0,1),how_many:{type:'integer',minimum:1,maximum:50}},['type']);
const medicine=object({name:string(80),dose_unit:choice('mg','IU'),route:choice(...ROUTES),halfLife:nullable(number),tmax:nullable(number),F:nullable(number)});
const phase=object({phase:choice(...PHASES),now_text:string(120),watch_text:string(241),tip_text:string(604)},['phase','now_text','watch_text','tip_text']);
const metricProperties=Object.fromEntries(METRICS.map(metric=>[metric,object({value:number,unit:choice(...({weight:['kg','lb'],sleep_hours:['h'],hrv:['ms'],resting_hr:['bpm']}[metric])),
  ...(metric==='hrv'?{type:choice('SDNN','RMSSD')}:{ })},['value','unit',...(metric==='hrv'?['type']:[])])]));
const daily=object({date,timezone:zone,observed_at:instant,metrics:{...object(metricProperties),minProperties:1}},['date','timezone','metrics']);
const manualMetric=object({date,timezone:zone,observed_at:instant,metric:choice(...METRICS),value:number,unit:choice('kg','lb','h','ms','bpm'),type:choice('SDNN','RMSSD'),manual_override:bool},['date','timezone','metric','value','unit']);
const settings=object({timezone:zone,time_format:choice('12','24'),theme:choice('system','light','dark'),weight_unit:choice('kg','lb'),height_cm:nullable(number),goal_weight_kg:nullable(number),weight_change_start:{anyOf:[choice('first_weigh_in'),date,nil]}},['timezone','time_format']);
const reminders=object({enabled:nullable(choice(0,1)),channel:nullable(choice('push','email','both')),lead_minutes:nullable(choice(0,15,60)),again:nullable(choice(0,1)),text_index:nullable(choice(0,1,2)),full_details:nullable(choice(0,1)),coach_changes:nullable(choice(0,1)),supply_low:nullable(choice(0,1))});
const recordSchemas={doses:dose,weights:weight,'side-effects':sideEffect,'check-ins':checkIn,supplies:supply,
  sites:object({name:string(80),position:nullable({type:'integer',minimum:0,maximum:10000}),active:choice(0,1)},['name']),
  effects:object({name:string(80),active:choice(0,1)},['name']),medications:medicine,plans:plan,'phase-texts':phase,metrics:manualMetric};
const mutationFields={context,idempotency_key:intent,expected_version:version};
const saveBranches=[];
for(const [type,schema] of Object.entries(recordSchemas))for(const action of ['create','update']){
  if(type==='phase-texts'&&action==='create')continue;
  let record=schema;
  if(action==='create'&&['doses','weights','side-effects','check-ins'].includes(type))record={oneOf:[schema,object({records:array(type==='check-ins'?{...schema,properties:{...schema.properties,'mode':{const:'manual'}}}:schema,100,1)},['records'])]};
  if(type==='plans'&&action==='update')record={oneOf:[object({action:{const:'end'}},['action']),object({plan,from_date:nullable(date)},['plan'])]};
  if(type==='supplies'&&action==='update'){const {how_many,...properties}=supply.properties;record={...supply,properties};}
  saveBranches.push(object({...mutationFields,type:{const:type},action:{const:action},...(action==='update'?{id}:{}),record},['type','action','record','idempotency_key',...(action==='update'?['id','expected_version']:[])]));
}
// 140a: main_source is one source for all measurements (null clears it).
for(const [type,record,needsId] of [['settings',settings,false],['reminders',reminders,false],['plan_reminder',object({enabled:choice(0,1)},['enabled']),true],['main_source',object({source_id:nullable(string(100))},['source_id']),false]]){
  saveBranches.push(object({...mutationFields,type:{const:type},record,...(needsId?{id}:{})},['type','record','idempotency_key','expected_version',...(needsId?['id']:[])]));
}
const doseActions={oneOf:[object({action:choice('log','plan','log_and_plan'),jab:dose,repeat_days:nullable(number),replace_plan_id:nullable(string())},['action','jab']),object({action:{const:'link_supplies'},vial_id:string(),jab_ids:{...array({...string(),minLength:1},50,1),uniqueItems:true}},['action','vial_id','jab_ids'])]};
const occurrenceActions={oneOf:[object({action:choice('move','skip','reset'),date,time:string(5),fold:nullable(choice('earlier','later'))},['action']),object({action:choice('link','unlink'),jab_id:string(),scheduled_at:instant},['action','jab_id','scheduled_at']),object({action:{const:'log'},jab:dose},['action','jab'])]};
for(const record of doseActions.oneOf)saveBranches.push(object({...mutationFields,type:{const:'dose_action'},record},['type','record','idempotency_key',...(record.properties.action.const==='link_supplies'?['expected_version']:[])]));
saveBranches.push(object({...mutationFields,type:{const:'occurrence'},id,record:occurrenceActions},['type','id','record','idempotency_key','expected_version']));
// early-dose-1: not_this_one is the app's "No, keep the planned dose" for an early match; it names the dose as taken does.
const answer={oneOf:[object({answer:{const:'not_taken'}},['answer']),object({answer:choice('taken','not_this_one'),existing_dose_id:{...string(),minLength:1}},['answer','existing_dose_id']),
  object({answer:{const:'taken'},existing_dose_id:choice(null,''),site_id:nullable(string()),pain:nullable(choice(...PAINS)),used_supply_ids:{...array({...string(),minLength:1}),uniqueItems:true},confirm_new:bool},['answer'])]};
const deleteSchema={type:'object',oneOf:[
  object({...mutationFields,type:{const:'record'},kind:choice(...Object.keys(recordSchemas).filter(k=>k!=='metrics')),id,phase:choice(...PHASES)},['type','kind','id','idempotency_key','expected_version']),
  object({...mutationFields,type:{const:'metric'},source_id:id,metric:choice(...METRICS),date},['type','source_id','metric','date','idempotency_key','expected_version']),
  object({...mutationFields,type:{const:'archive'},kind:choice('sites','effects','medication-model','phase-text'),id,phase:choice(...PHASES)},['type','kind','id','idempotency_key','expected_version'])]};
const titles={
  list_people:'List people',get_daily_insight:'Read daily records',get_period_insight:'Read period records',
  get_changes:'Check for changes',get_waiting_doses:'Read waiting doses',answer_waiting_dose:'Answer a waiting dose',
  save_record:'Save a record',import_daily_metrics:'Import measurements',delete_item:'Delete an item',
  export_records:'Export records',show_level_chart:'Show level and weight charts',
};
export const CHART_URI='ui://peakfade/level-chart';
const tool=(name,description,inputSchema,readOnlyHint,destructiveHint=false)=>({name,title:titles[name],description,inputSchema,
  annotations:{title:titles[name],readOnlyHint,destructiveHint,idempotentHint:true,openWorldHint:false}});
export const MCP_VALIDATION_TOOLS=Object.freeze([
  tool('list_people','List selected people and current rights. Follow next_cursor for more.',object({cursor}),true),
  tool('get_daily_insight',WEIGHT_START_NOTE+'Read daily Peakfade records and the same labelled estimates and wellness signals shown in the app. '+SIGNAL_NOTE+' '+BODY_STATUS_NOTE,object({context,date,context_days:{type:'integer',minimum:1,maximum:31},include,cursor}),true),
  tool('get_period_insight',WEIGHT_START_NOTE+'Read recorded values, app estimates and wellness signals for a calendar period. Follow continuation cursors for incomplete pages. '+SIGNAL_NOTE+' '+BODY_STATUS_NOTE,object({context,from:date,to:date,timezone:zone,view:choice('full','medication-context'),include,cursor}),true),
  tool('get_changes','Check changes across selected people, or one context. Use the matching cursor and check again in five minutes.',{type:'object',oneOf:[object({scope:{const:'all_selected'},include,cursor}),object({scope:{const:'context'},context,include,cursor},['scope','context','cursor'])]},true),
  tool('get_waiting_doses','Read saved planned doses waiting for the person to answer Taken or Not taken.',object({context,include,cursor}),true),
  tool('answer_waiting_dose','Record the answer supplied by the person. Taken uses the saved planned dose and time; an injection site is optional.',object({...mutationFields,id,answer},['id','answer','idempotency_key','expected_version']),false,true),
  tool('save_record','Save user-supplied Peakfade records. Use the typed action, a retry key and a current version for changes. Clearing the last check-in value or archiving requires Delete.',{type:'object',oneOf:saveBranches},false,true),
  tool('import_daily_metrics','Import recorded daily values from this connection, up to 90 days atomically. No interpretation or estimates.',object({context,idempotency_key:intent,expected_version:version,record:{oneOf:[daily,object({days:array(daily,90,1)},['days'])]}},['record']),false,true),
  tool('delete_item','Delete or archive one authorized item using its current version and a retry key. No bulk or account deletion.',deleteSchema,false,true),
  tool('export_records','Compact health records (default all history, optional from/to), or existing CSV. JSON backup is REST/app only.',object({context,format:choice('compact','json','jabs.csv','weights.csv','side-effects.csv','feelings.csv','supplies.csv','appetite.csv','check-ins.csv','daily-metrics.csv'),from:date,to:date,include,cursor}),true),
  {...tool('show_level_chart','Show levels and plans in each medicine’s unit (mg or IU) and recorded weight.',object({context,from:date,to:date}),true),
    _meta:{ui:{resourceUri:CHART_URI,visibility:['model']}}},
]);

// Inline schemas retain every structural choice. Scalar bounds remain in the
// authoritative schemas above and the shared REST validators. The steps below
// only move what choices share to where it is written once (498a).
function compactSchema(schema){
  const out={};
  for(const [key,value] of Object.entries(schema)){
    if(['description','default','maxLength','minLength','pattern','minimum','maximum','exclusiveMinimum','uniqueItems'].includes(key))continue;
    if(key==='required'&&!value.length||key==='minItems'&&value===0)continue;
    out[key]=key==='properties'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,compactSchema(v)])):
      ['oneOf','anyOf','allOf'].includes(key)?value.map(compactSchema):key==='items'?compactSchema(value):value;
  }
  if(out.anyOf?.every(s=>typeof s.type==='string'&&Object.keys(s).length===1)){const {anyOf,...rest}=out;return {...rest,type:anyOf.map(s=>s.type)};}
  if(out.anyOf?.length===2&&out.anyOf[1].type==='null'){
    const first=out.anyOf[0];
    if(first.type||first.enum){delete out.anyOf;return {...out,...first,...(first.type?{type:[first.type,'null']}:{enum:[...first.enum,null]})};}
  }
  return out;
}
function sharedTypes(schema){
  const out={...schema};
  if(out.properties)out.properties=Object.fromEntries(Object.entries(out.properties).map(([k,v])=>[k,sharedTypes(v)]));
  if(out.items)out.items=sharedTypes(out.items);
  for(const key of ['oneOf','anyOf'])if(out[key]){
    out[key]=out[key].map(sharedTypes);
    const type=out[key][0].type;
    if(typeof type==='string'&&out[key].every(s=>s.type===type)&&(!out.type||out.type===type)){
      out.type=type;out[key]=out[key].map(({type,...branch})=>branch);
    }
    const common=(out[key][0].required??[]).filter(name=>out[key].every(s=>s.required?.includes(name)));
    if(common.length&&!out.required){
      out.required=common;
      out[key]=out[key].map(({required,...branch})=>{const rest=required.filter(name=>!common.includes(name));return {...branch,...(rest.length?{required:rest}:{})};});
    }
  }
  return out;
}
const advertised=schema=>sharedTypes(compactSchema(schema)),never={not:{}};
// A tool whose arguments depend on a choice publishes each argument once, at
// the closed top level. A choice only narrows or refuses (never) arguments.
function topLevel(schema){
  const {oneOf,required}=advertised(schema),names=[...new Set(oneOf.flatMap(s=>Object.keys(s.properties)))];
  const properties={},narrowed=names.filter(name=>{
    const forms=oneOf.map(s=>s.properties[name]),first=forms.find(Boolean),same=forms.every(s=>!s||JSON.stringify(s)===JSON.stringify(first));
    properties[name]=same?first:{type:'string'};return !same;
  });
  // Choices that refuse and require the same arguments say so once.
  const groups=new Map();
  for(const {properties:own,required} of oneOf){
    const rule={refused:names.filter(name=>!own[name]),required},key=JSON.stringify(rule),group=groups.get(key)??{...rule,choices:[]};
    groups.set(key,group);group.choices.push(Object.fromEntries(narrowed.map(name=>[name,own[name]]).filter(([,form])=>form)));
  }
  return {type:'object',properties,...(required?{required}:{}),additionalProperties:false,oneOf:[...groups.values()].map(({refused,required,choices})=>({
    properties:{...Object.fromEntries(refused.map(name=>[name,never])),...(choices.length===1?choices[0]:{})},...(required?{required}:{}),
    ...(choices.length===1?{}:{oneOf:choices.map(properties=>({properties}))})}))};
}
// Type a field once when every shape that has it agrees and the list gets shorter.
function typeOnce(shapes){
  const once={};
  for(const name of new Set(shapes.flatMap(s=>Object.keys(s.properties)))){
    const having=shapes.filter(s=>s.properties[name]),text=JSON.stringify(having[0].properties[name]);
    if(having.some(s=>JSON.stringify(s.properties[name])!==text)||having.length*(text.length-2)<=name.length+4+text.length)continue;
    once[name]=having[0].properties[name];for(const s of having)s.properties[name]={};
  }
  return once;
}
// save_record: one create/update rule for every record type, then the types
// without an action, grouped by whether they need an id and a version.
function saveSchema(branches=saveBranches){
  const row=({type,record},action)=>{const {type:same,...shape}=advertised(record);return {properties:{type,...(action?{action}:{}),record:shape}};};
  const records=[],others=new Map();
  for(const {properties,required} of branches){
    const {type,action}=properties,needs=['id','expected_version'].filter(name=>required.includes(name)).join();
    if(!action)others.set(needs,[...others.get(needs)??[],row(properties)]);
    // Plans and phase texts differ between create and update; the rest share the create shape.
    else if(['plans','phase-texts'].includes(type.const))records.push(row(properties,action));
    else if(action.const==='create')records.push(row(properties));
  }
  const shapes=[...records,...[...others.values()].flat()].flatMap(({properties:{record}})=>record.oneOf??[record]);
  // Batches: the array itself and the fields its record types share are typed once too.
  const batches=shapes.filter(s=>s.properties.records),lists=batches.map(s=>s.properties.records),{items,...list}=lists[0];
  list.items={type:items.type,properties:typeOnce(lists.map(l=>l.items))};
  for(const s of batches){const {type,...fields}=s.properties.records.items;s.properties.records={items:fields};}
  const once=typeOnce(shapes);
  // early-dose-1: a single record and its batch share one closed list of fields, and that a batch stands alone is said once, on record.
  for(const {properties} of records){
    const [single,batch]=properties.record.oneOf??[];
    if(batch?.properties.records)properties.record={properties:{...single.properties,...batch.properties},additionalProperties:false,anyOf:[{required:single.required},{required:batch.required}]};
  }
  return {type:'object',properties:{type:{type:'string'},action:{enum:['create','update']},id:advertised(id),
    record:{type:'object',properties:{...once,records:list},not:{required:['records'],minProperties:2}},...advertised(object(mutationFields)).properties},
  required:['type','record','idempotency_key'],additionalProperties:false,oneOf:[
    {required:['action'],anyOf:[{properties:{action:{const:'create'},id:never}},
      {properties:{action:{const:'update'},record:{properties:{records:never,how_many:never}}},required:['id','expected_version']}],oneOf:records},
    {properties:{action:never},oneOf:[...others].map(([needs,rows])=>{
      const required=needs.split(',').filter(Boolean),refused=required.includes('id')?{}:{properties:{id:never}},rule=required.length?{required}:{};
      return rows.length===1?{properties:{...refused.properties,...rows[0].properties},...rule}:{...refused,...rule,oneOf:rows};
    })}]};
}
// 498a: plain English for people (mcptry lists these) and for models. Safety notes stay here,
// because not every client passes the initialize instructions on.
const descriptions={
  list_people:'List people whose records this connection can use, and its rights for each.',
  get_daily_insight:"Read daily records, signals and Peakfade's estimated medicine level (estimates, level_now), not a measurement. Signals follow Section 11 wellness rules: amber is caution, not a plan override; own feel counts; dose_context changes nothing; SDNN rule is a Peakfade extension, not comparable with rMSSD; unavailable is not normal. body_status is Section 11's readiness_decision; modification is training-only, never doses, timing or treatment. Weight change and rate use start_date (start_rule) and baseline_weigh_in_date.",
  get_period_insight:"Read a period's daily records, signals and estimated medicine level per day (estimates). Section 11 wellness rules and get_daily_insight's notes apply, also to body_status. Weight change and weekly rate use start_date (start_rule); baseline_weigh_in_date is the starting weigh-in.",
  get_changes:"Check for changes to the selected people's records. If a page is partial, read the next one now; otherwise wait five minutes.",
  get_waiting_doses:'List due planned doses that still need the answer Taken or Not taken.',
  answer_waiting_dose:'Answer a waiting dose as the person said. Taken logs it at its planned amount and time and uses up recorded supplies if named, or links a dose already logged. Not taken skips it. Early match: ask the person first, never guess; not_this_one keeps it planned.',
  save_record:"Create or update records, plans and settings with the person's own values. Updates replace saved values and need the current version. Doses use the medicine's mg or IU. Clearing or archiving needs Delete permission. main_source is one source for all measurements, counted after Manual values.",
  import_daily_metrics:"Save up to 90 days of recorded measurements, all or none. A new value replaces this connection's earlier one for that day.",
  delete_item:'Delete or archive one item. Needs the current version and a retry key.',
  export_records:'Export records in compact form (all history, or from and to dates) or as CSV. JSON backup is only in REST and the app.',
  show_level_chart:"Show a chart of estimated medicine levels and plans in each medicine's unit (mg or IU), and recorded weight.",
};
// Every top-level argument has a description: mcptry counts a tool when all of
// its arguments have one. Shared arguments share their text.
const person={context:'Person; default self'},next={cursor:'next_cursor of the last page'},sections={include:'Sections; default all'};
const days={from:'First day, YYYY-MM-DD',to:'Last day, YYYY-MM-DD'};
const change={...person,idempotency_key:'ISO UTC time:UUIDv4; same key to retry',expected_version:'From the latest read or save'};
const argumentTexts={
  list_people:next,
  get_daily_insight:{...person,date:'Last day, YYYY-MM-DD; default today',context_days:'1 to 31 days; default 14',...sections,...next},
  get_period_insight:{...person,...days,timezone:'IANA time zone; default saved',view:'No effect; default full',...sections,...next},
  get_changes:{scope:'all_selected (default) or context',context:'Person, for scope context',...sections,cursor:"next_cursor, or a read's changes_cursor"},
  get_waiting_doses:{...person,...sections,...next},
  answer_waiting_dose:{...change,id:'Waiting dose id',answer:'taken, not_taken, or not_this_one only if the person says no'},
  save_record:{type:'What to save',action:'Records only: create or update',id:'Id of the item to change',record:'Fields for that type',...change},
  import_daily_metrics:{...change,record:'One day, or up to 90 days'},
  delete_item:{...change,type:'record, metric or archive',kind:'Kind of item',id:'Id of the item',phase:'Phase, for phase texts',source_id:'Metric source',metric:'Metric name',date:'Metric day, YYYY-MM-DD'},
  export_records:{...person,format:'compact (default), or CSV without include',...days,...sections,...next},
  show_level_chart:{...person,...days},
};
function advertisedSchema({name,inputSchema}){
  const schema=name==='save_record'?saveSchema(inputSchema.oneOf):inputSchema.oneOf?topLevel(inputSchema):advertised(inputSchema);
  return {...schema,properties:Object.fromEntries(Object.entries(schema.properties).map(([key,value])=>[key,{...value,description:argumentTexts[name][key]}]))};
}
export const MCP_TOOLS=Object.freeze(MCP_VALIDATION_TOOLS.map(tool=>({...tool,description:descriptions[tool.name],inputSchema:advertisedSchema(tool)})));
// Garmin 1b (only while GARMIN_ENABLED): receiving systems keep the attribution.
const GARMIN_TOOL_NOTE=' Garmin: keep source_label.';
export const MCP_TOOLS_GARMIN=Object.freeze(MCP_TOOLS.map(tool=>['get_daily_insight','get_period_insight','export_records'].includes(tool.name)?{...tool,description:tool.description+GARMIN_TOOL_NOTE}:tool));
// dose-api-1 (Glemway/CagriSema step 8, only while COMBINATION_ENABLED): every dose and plan schema also takes
// dose_basis, which a CagriSema or Glemway dose must send (the REST write refuses it without, dose_basis_required),
// and save_record and show_level_chart say what the one amount and the lines mean. The lists above stay as they are when off.
const DOSE_BASIS={...choice('per_component'),description:'per_component: dose is the amount of each ingredient. Required for CagriSema and Glemway.'};
function withDoseBasis(schema){
  if(Array.isArray(schema))return schema.map(withDoseBasis);
  if(!schema||typeof schema!=='object')return schema;
  const out=Object.fromEntries(Object.entries(schema).map(([key,value])=>[key,withDoseBasis(value)]));
  if(out.type==='object'&&out.properties?.medication_id&&out.properties.dose)out.properties={...out.properties,dose_basis:DOSE_BASIS};
  return out;
}
// dose-enable-1 (Daniel P29 a, P30 a): a supply record also takes pens and mg_per_pen, which a CagriSema or Glemway Pen sends
// instead of its totals (the REST write works the totals out and refuses any other mix, logs-api.js). Both the validation
// and the listed schema take the two fields only with one of those two products. A supply has one price for the whole
// record, so a carton of pens holds the carton price. Every other supply is accepted as before.
const RECORD_PRICE='Optional positive price for the whole record (all its pens for CagriSema and Glemway), with up to two decimals (dot or comma).';
function withPens(schema){
  if(Array.isArray(schema))return schema.map(withPens);
  if(!schema||typeof schema!=='object')return schema;
  const out=Object.fromEntries(Object.entries(schema).map(([key,value])=>[key,withPens(value)]));
  if(out.type!=='object'||!out.properties?.medication_id||!out.properties.total_mg)return out;
  const pens={pens:{type:'integer',minimum:1,maximum:MAX_PENS,description:'Number of pens.'},mg_per_pen:{type:'number',exclusiveMinimum:0,maximum:1000,description:'Strength per pen, mg of each ingredient.'}};
  return {...out,properties:{...out.properties,price:{...out.properties.price,description:RECORD_PRICE},...pens},
    anyOf:[{properties:{pens:{not:{}},mg_per_pen:{not:{}}}},{properties:{medication_id:choice(...Object.keys(COMBINATION_PRODUCTS))},required:['medication_id']}]};
}
// Two short notes only: the served lists are already near their 24,200-byte ceiling (test/mcp-tool-text.test.mjs). The
// reads' wording (an estimate per ingredient, product_change) is in COMBINATION_INSTRUCTIONS and the data's own metadata.
// dose-enable-1 (P29 a): save_record's note also names the pen fields and the whole-record price.
export const COMBINATION_TOOL_NOTES=Object.freeze({
  save_record:' CagriSema and Glemway: dose is the amount of each ingredient, sent with dose_basis per_component; a supply is pens and mg_per_pen, priced for all its pens.',
  show_level_chart:' CagriSema and Glemway: a line for each ingredient.',
});
export const MCP_COMBINATION_VALIDATION_TOOLS=Object.freeze(MCP_VALIDATION_TOOLS.map(tool=>({...tool,inputSchema:withPens(withDoseBasis(tool.inputSchema))})));
const combinationTools=tools=>Object.freeze(tools.map(tool=>{
  const full=MCP_COMBINATION_VALIDATION_TOOLS.find(value=>value.name===tool.name);
  return {...tool,description:tool.description+(COMBINATION_TOOL_NOTES[tool.name]??''),inputSchema:advertisedSchema(full)};
}));
export const MCP_TOOLS_COMBINATION=combinationTools(MCP_TOOLS),MCP_TOOLS_GARMIN_COMBINATION=combinationTools(MCP_TOOLS_GARMIN);
// The advertised list and the server's own validation list for a deployment's switches.
export const mcpTools=({garminEnabled=false,combinationEnabled=false}={})=>combinationEnabled?(garminEnabled?MCP_TOOLS_GARMIN_COMBINATION:MCP_TOOLS_COMBINATION):garminEnabled?MCP_TOOLS_GARMIN:MCP_TOOLS;
export const mcpValidationTools=combinationEnabled=>combinationEnabled?MCP_COMBINATION_VALIDATION_TOOLS:MCP_VALIDATION_TOOLS;

// Validate only the finite server-owned schemas above. No client schema, remote
// reference, schema evaluation or new domain validator is accepted here.
export function schemaAccepts(schema,value,depth=0){
  if(depth>16)return false;
  if(schema.allOf&&!schema.allOf.every(s=>schemaAccepts(s,value,depth+1)))return false;
  if(schema.not&&schemaAccepts(schema.not,value,depth+1))return false;
  if(schema.oneOf&&schema.oneOf.filter(s=>schemaAccepts(s,value,depth+1)).length!==1)return false;
  if(schema.anyOf&&!schema.anyOf.some(s=>schemaAccepts(s,value,depth+1)))return false;
  if(Object.hasOwn(schema,'const')&&value!==schema.const)return false;
  if(schema.enum&&!schema.enum.includes(value))return false;
  const type=value===null?'null':Array.isArray(value)?'array':typeof value;
  if(schema.type&&!(Array.isArray(schema.type)?schema.type:[schema.type]).some(t=>t==='integer'?Number.isSafeInteger(value):t===type))return false;
  if(type==='string'&&(schema.maxLength!==undefined&&value.length>schema.maxLength||schema.minLength!==undefined&&value.length<schema.minLength||schema.pattern&&!new RegExp(schema.pattern).test(value)))return false;
  if(type==='number'&&(!Number.isFinite(value)||schema.minimum!==undefined&&value<schema.minimum||schema.maximum!==undefined&&value>schema.maximum||schema.exclusiveMinimum!==undefined&&value<=schema.exclusiveMinimum))return false;
  if(type==='array'){
    if(schema.maxItems!==undefined&&value.length>schema.maxItems||schema.minItems!==undefined&&value.length<schema.minItems||schema.uniqueItems&&new Set(value.map(v=>JSON.stringify(v))).size!==value.length)return false;
    if(schema.items&&!value.every(v=>schemaAccepts(schema.items,v,depth+1)))return false;
  }
  if(type==='object'){
    if(schema.required?.some(key=>!Object.hasOwn(value,key))||schema.minProperties!==undefined&&Object.keys(value).length<schema.minProperties)return false;
    for(const [key,item] of Object.entries(value)){
      if(Object.hasOwn(schema.properties??{},key)){if(!schemaAccepts(schema.properties[key],item,depth+1))return false;}
      else if(schema.additionalProperties===false)return false;
    }
  }
  return true;
}

// A finite mapping only. All parsing, operation classification, subject guards,
// mutation planning, receipts, data SQL and exports remain in the REST code.
export function toolRequest(name,args){
  const subject='/v1/subjects/'+encodeURIComponent(args.context??'self')+'/';
  let path,method='GET',body;const query=new URLSearchParams();
  if(name==='list_people')path='/v1/contexts';
  if(name==='show_level_chart')path=subject+'period';
  if(name==='get_changes')path=args.scope==='context'?subject+'changes':'/v1/changes';
  if(['get_daily_insight','get_period_insight','get_waiting_doses'].includes(name))path=subject+{get_daily_insight:'snapshot',get_period_insight:'period',get_waiting_doses:'waiting-doses'}[name];
  if(name==='export_records')path=subject+'exports/'+(!args.format||args.format==='compact'?'json':args.format);
  if(name==='answer_waiting_dose'){path=subject+'waiting-doses/'+encodeURIComponent(args.id)+'/answer';method='POST';body=args.answer;}
  if(name==='import_daily_metrics'){path=subject+'imports/daily';method='PUT';body=args.record;}
  if(name==='save_record'){
    body=args.record;
    if(Object.hasOwn(recordSchemas,args.type)){path=subject+'records/'+args.type+(args.action==='update'?'/'+encodeURIComponent(args.id):'');method=args.action==='update'?'PUT':'POST';}
    else if(args.type==='dose_action'){path=subject+'dose-actions';method='POST';}
    else if(args.type==='occurrence'){path=subject+'occurrences/'+encodeURIComponent(args.id)+'/actions';method='POST';}
    else{path=subject+({plan_reminder:'plan-reminders/'+encodeURIComponent(args.id),main_source:'metric-preferences/main'}[args.type]??args.type);method='PUT';}
  }
  if(name==='delete_item'){
    method=args.type==='archive'?'POST':'DELETE';body=args.phase===undefined?{}:{phase:args.phase};
    path=subject+(args.type==='metric'?'metrics/'+encodeURIComponent(args.source_id)+'/'+args.metric+'/'+args.date:(args.type==='archive'?'archives/':'records/')+args.kind+'/'+encodeURIComponent(args.id));
  }
  if(!path)throw new Error('Unknown tool mapping');
  if(method==='GET')for(const key of ['date','context_days','from','to','timezone','view','cursor'])if(Object.hasOwn(args,key)&&!(name==='export_records'&&['from','to'].includes(key)))query.set(key,String(args[key]));
  const headers={...(body===undefined?{}:{'Content-Type':'application/json'}),...(args.idempotency_key?{'Idempotency-Key':args.idempotency_key}:{}),...(args.expected_version?{'If-Match':args.expected_version}:{})};
  return new Request('https://api.peakfade.com'+path+(query.size?'?'+query:''),{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
}
