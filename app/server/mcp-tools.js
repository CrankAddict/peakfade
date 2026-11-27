import { CHECK_IN_ROWS } from '../public/lib/check-ins.js';
import { PAINS,ROUTES } from '../public/lib/catalog.js';
import { PHASES } from '../public/lib/phases.js';
import { METRICS } from '../public/lib/daily-metrics.js';
import { MCP_SECTIONS } from './mcp-compact.js';

// Shared reading note for the two insight reads (REST docs carry the same text).
export const SIGNAL_NOTE="Signals follow Section 11's wellness rules: amber is caution, not a reason to override a plan; the person's own feel counts; dose_context explains a likely cause and changes nothing; rule peakfade_sdnn_extension (SDNN) is not a Section 11 value and not comparable with rMSSD; unavailable is never normal; HRV and resting HR need at least 3 values in the 7-day window before a colour, a minimum that is Peakfade's, not Section 11's. Section 11 (https://github.com/CrankAddict/section-11) is the reference for training coaches.";
export const WEIGHT_START_NOTE='Weight change and weekly rate use start_date (start_rule). baseline_weigh_in_date identifies the starting weight. ';
// The advertised list stays within its size budget with the short form.
const SIGNAL_NOTE_SHORT="Signals: Section 11 wellness rules; amber is caution, not a plan override; own feel counts; dose_context changes nothing; SDNN rule is a Peakfade extension, not comparable with rMSSD; unavailable is not normal.";
// Body status 1: Section 11's combined result, in the full and the advertised form.
export const BODY_STATUS_NOTE="body_status (Body status) is Peakfade's name for Section 11's readiness_decision, with level good, watch or strain for go, modify or skip, and alerts; with no signal there is no result. modification is Section 11's training-layer data, relevant only when the person trains; never use it for doses, timing or treatment changes.";
export const BODY_STATUS_NOTE_SHORT=" body_status = Section 11 readiness_decision (good/watch/strain); modification is training-only, never doses/timing/treatment.";
// get_period_insight points to get_daily_insight for the shared notes (25,000-byte list).
export const PERIOD_SIGNAL_NOTE_SHORT="Signals: Section 11 wellness rules; notes and body_status as get_daily_insight.";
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
  site_id:{...nullable(string()),description:'Required for injections. By-mouth doses have no injection site.'},pain:nullable(choice(...PAINS)),notes,vial_id:nullable(string()),used_supply_ids:{...array({...string(),minLength:1}),uniqueItems:true}},['occurred_at','medication_id','dose']);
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
const answer={oneOf:[object({answer:{const:'not_taken'}},['answer']),object({answer:{const:'taken'},existing_dose_id:{...string(),minLength:1}},['answer','existing_dose_id']),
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
  tool('answer_waiting_dose','Record the answer supplied by the person. Taken uses the saved planned dose and time; injections require a site unless linking an existing dose.',object({...mutationFields,id,answer},['id','answer','idempotency_key','expected_version']),false,true),
  tool('save_record','Save user-supplied Peakfade records. Use the typed action, a retry key and a current version for changes. Clearing the last check-in value or archiving requires Delete.',{type:'object',oneOf:saveBranches},false,true),
  tool('import_daily_metrics','Import recorded daily values from this connection, up to 90 days atomically. No interpretation or estimates.',object({context,idempotency_key:intent,expected_version:version,record:{oneOf:[daily,object({days:array(daily,90,1)},['days'])]}},['record']),false,true),
  tool('delete_item','Delete or archive one authorized item using its current version and a retry key. No bulk or account deletion.',deleteSchema,false,true),
  tool('export_records','Compact health records (default all history, optional from/to), or existing CSV. JSON backup is REST/app only.',object({context,format:choice('compact','json','jabs.csv','weights.csv','side-effects.csv','feelings.csv','supplies.csv','appetite.csv','check-ins.csv','daily-metrics.csv'),from:date,to:date,include,cursor}),true),
  {...tool('show_level_chart','Show levels and plans in each medicine’s unit (mg or IU) and recorded weight.',object({context,from:date,to:date}),true),
    _meta:{ui:{resourceUri:CHART_URI,visibility:['model']}}},
]);

// Inline schemas retain every structural choice. Scalar bounds remain in the
// authoritative schemas above and the shared REST validators. Factor common
// properties out of unions without opening their closed property sets.
function compactSchema(schema){
  const out={};
  for(const [key,value] of Object.entries(schema)){
    if(['description','default','maxLength','minLength','pattern','minimum','maximum','exclusiveMinimum','uniqueItems'].includes(key))continue;
    if(key==='required'&&!value.length||key==='minItems'&&value===0)continue;
    out[key]=key==='properties'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,compactSchema(v)])):
      ['oneOf','anyOf','allOf'].includes(key)?value.map(compactSchema):key==='items'?compactSchema(value):value;
  }
  if(out.anyOf?.length===2&&out.anyOf[1].type==='null'){
    const first=out.anyOf[0];
    if(first.type||first.enum){delete out.anyOf;return {...out,...first,...(first.type?{type:[first.type,'null']}:{enum:[...first.enum,null]})};}
  }
  if(out.oneOf?.every(s=>s.type==='object'&&s.properties)){
    // First group branches with the same discriminator (create/update pairs).
    const groups=new Map();
    for(const branch of out.oneOf){const key=branch.properties.type?.const??Symbol();if(!groups.has(key))groups.set(key,[]);groups.get(key).push(branch);}
    if(groups.size>1&&groups.size<out.oneOf.length)out.oneOf=[...groups.values()].map(branches=>branches.length===1?branches[0]:factor(branches));
    return {...out,...factor(out.oneOf)};
  }
  return out;
}
function factor(branches){
  const properties={};
  for(const [key,value] of Object.entries(branches[0].properties??{})){
    if(branches.every(s=>JSON.stringify(s.properties?.[key])===JSON.stringify(value)))properties[key]=value;
  }
  if(!Object.keys(properties).length)return {oneOf:branches};
  const required=(branches[0].required??[]).filter(k=>branches.every(s=>s.required?.includes(k)));
  return {type:'object',properties,...(required.length?{required}:{}),oneOf:branches.map(s=>{
    const branch={...s,properties:{...s.properties,...Object.fromEntries(Object.keys(properties).map(k=>[k,{}]))}};
    if(s.required){branch.required=s.required.filter(k=>!required.includes(k));if(!branch.required.length)delete branch.required;}
    return branch;
  })};
}
function advertisedSave(){
  const branches=[];
  for(const type of Object.keys(recordSchemas)){
    const source=saveBranches.filter(s=>s.properties.type.const===type);
    if(source.length===1||type==='plans'){branches.push(...source);continue;}
    const create=source.find(s=>s.properties.action.const==='create');
    // Share the record shape across create/update. Only their structural
    // differences remain in the action union; scalar validation stays above.
    branches.push({...object({...create.properties,action:choice('create','update'),id},create.required),oneOf:[
      {properties:{action:{const:'create'}},not:{required:['id']}},
      {properties:{action:{const:'update'},...(create.properties.record.oneOf?{record:{not:{required:['records']}}}:type==='supplies'?{record:{not:{required:['how_many']}}}:{})},required:['id','expected_version']},
    ]});
  }
  branches.push(...saveBranches.filter(s=>!Object.hasOwn(recordSchemas,s.properties.type.const)));
  return compactSchema({type:'object',oneOf:branches});
}
const descriptions={
  show_level_chart:'Show levels and plans in each medicine’s unit (mg or IU) and recorded weight.',
  // AI output 1: name what estimates holds; tools/list stays within 25,000 bytes.
  list_people:'People/rights.',get_daily_insight:WEIGHT_START_NOTE+'Daily records/estimates (medication level; level_now)/wellness signals. '+SIGNAL_NOTE_SHORT+BODY_STATUS_NOTE_SHORT,
  get_period_insight:WEIGHT_START_NOTE+'Period records/estimates (medication level per day)/wellness signals. '+PERIOD_SIGNAL_NOTE_SHORT,
  get_changes:'Changes. Poll in five minutes; drain partial pages now.',
  get_waiting_doses:'Doses awaiting Taken or Not taken.',
  answer_waiting_dose:'Save supplied answer at saved dose/time; injections need site unless linking.',
  save_record:'Use the medicine\'s mg or IU. Updates need a version. Clearing or archiving needs Delete. main_source: one source for all measurements, counted after Manual values.',
  import_daily_metrics:'Import up to 90 recorded days atomically.',
  delete_item:'Delete/archive with version and retry key.',
  export_records:'Compact records (all history or from/to) or CSV. Backup JSON: REST/app only.',
};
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
  }
  return out;
}
// Consecutive record types often have exactly the same create/update envelope.
// Publish it once, with a separate choice of discriminator and record schema.
function saveSchema(){
  const schema=sharedTypes(advertisedSave()),groups=[];
  for(const branch of schema.oneOf){
    const {type,record}=branch.properties;
    const common={...branch,properties:{...branch.properties,type:{},record:{}}};
    const key=branch.additionalProperties===false?JSON.stringify(common):null;
    let group=groups.at(-1);
    if(!key||group?.key!==key){group={key,common,branch,variants:[]};groups.push(group);}
    group.variants.push({properties:{type,record}});
  }
  return {...schema,oneOf:groups.map(g=>g.variants.length===1?g.branch:{...g.common,allOf:[{oneOf:g.variants}]})};
}
export const MCP_TOOLS=Object.freeze(MCP_VALIDATION_TOOLS.map(tool=>({...tool,description:descriptions[tool.name],inputSchema:tool.name==='save_record'?saveSchema():sharedTypes(compactSchema(tool.inputSchema))})));
// Garmin 1b (only while GARMIN_ENABLED): receiving systems keep the attribution.
const GARMIN_TOOL_NOTE=' Garmin: keep source_label.';
export const MCP_TOOLS_GARMIN=Object.freeze(MCP_TOOLS.map(tool=>['get_daily_insight','get_period_insight','export_records'].includes(tool.name)?{...tool,description:tool.description+GARMIN_TOOL_NOTE}:tool));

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
