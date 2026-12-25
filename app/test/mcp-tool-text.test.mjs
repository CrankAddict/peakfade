import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mcpFixture,mappedWrite,modernMeta,intent } from './mcp-fixtures.mjs';
import { WRITE_CASES,dose,weight,checkIn,planned } from './api-write-fixtures.mjs';
import { TOOLS_BEFORE_498A } from './mcp-chart-fixtures.mjs';
import { MCP_TOOLS,MCP_TOOLS_GARMIN,MCP_VALIDATION_TOOLS,schemaAccepts,MCP_TOOLS_COMBINATION,MCP_TOOLS_GARMIN_COMBINATION,MCP_COMBINATION_VALIDATION_TOOLS,COMBINATION_TOOL_NOTES,mcpTools,mcpValidationTools } from '../server/mcp-tools.js';
import { MCP_INSTRUCTIONS,MCP_READINESS_INSTRUCTIONS,MCP_DATA_INSTRUCTIONS,COMBINATION_INSTRUCTIONS } from '../server/mcp.js';

// 498a (tool-text-1): clearer tool descriptions in a smaller list. 511b: text on every argument.
const CEILING=24200;
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const tool=(name,tools=MCP_TOOLS)=>tools.find(t=>t.name===name);
const schemaOf=name=>tool(name).inputSchema,before=name=>tool(name,TOOLS_BEFORE_498A).inputSchema;
const withoutDescriptions=value=>Array.isArray(value)?value.map(withoutDescriptions):value&&typeof value==='object'?
  Object.fromEntries(Object.entries(value).filter(([key,item])=>!(key==='description'&&typeof item==='string')).map(([key,item])=>[key,withoutDescriptions(item)])):value;

test('every tools/list variant is at most 24,200 bytes, without $ref',async t=>{
  const sizes={},ui={extensions:{'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']}}};
  for(const garminEnabled of [false,true]){
    const f=await mcpFixture(t,{garminEnabled}),c=await f.connect(),k=await f.key(),g=garminEnabled?' Garmin':'';
    const list=async(label,credential,capabilities,modern)=>{
      const params=capabilities?{_meta:{...(modern?modernMeta:{}),'io.modelcontextprotocol/clientCapabilities':capabilities}}:{};
      const r=await f.mcp(credential,{body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params}),headers:modern?{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/list'}:{}});
      assert.equal(r.status,200,label+' '+r.text);assert.equal(r.body.result.tools.length,11,label);
      assert.equal(Object.hasOwn(r.body.result.tools.at(-1),'_meta'),!(modern&&!capabilities.extensions),label+' chart _meta');
      assert.ok(!r.text.includes('"$ref"'),label);sizes[label+g]=Buffer.byteLength(r.text);assert.ok(sizes[label+g]<=CEILING,label+g+' '+sizes[label+g]);
    };
    for(const [who,credential] of [['OAuth',c.access_token],['key',k.key]]){
      await list(who+' legacy',credential);await list(who+' legacy UI',credential,ui);
      await list(who+' modern text-only',credential,{},true);await list(who+' modern UI',credential,ui,true);
    }
    await list('anonymous legacy',null);await list('anonymous legacy UI',null,ui);
  }
  t.diagnostic('tools/list bytes '+JSON.stringify(sizes));
});

// What each description must keep (goal 1) and say plainly (goal 2).
const MEANINGS={
  list_people:[/people whose records this connection can use/,/rights for each/],
  get_daily_insight:[/^Read daily records/,/Peakfade's estimated medicine level \(estimates, level_now\), not a measurement\./,/Section 11 wellness rules/,/amber is caution, not a plan override/,/own feel counts/,/dose_context changes nothing/,
    /SDNN rule is a Peakfade extension, not comparable with rMSSD/,/unavailable is not normal/,/body_status is Section 11's readiness_decision/,/modification is training-only, never doses, timing or treatment/,/start_date \(start_rule\)/,/baseline_weigh_in_date/],
  get_period_insight:[/^Read a period's daily records/,/estimated medicine level per day \(estimates\)/,/Section 11 wellness rules and get_daily_insight's notes apply, also to body_status/,/Weight change and weekly rate use start_date \(start_rule\); baseline_weigh_in_date is the starting weigh-in\./],
  get_changes:[/^Check for changes/,/selected people's records/,/If a page is partial, read the next one now; otherwise wait five minutes\./],
  get_waiting_doses:[/due planned doses/,/still need the answer Taken or Not taken/],
  answer_waiting_dose:[/as the person said/,/Taken logs it at its planned amount and time and uses up recorded supplies if named, or links a dose already logged\./,/Not taken skips it\./,
    // early-dose-1: the No to an early match.
    /Early match: ask the person first, never guess; not_this_one keeps it planned\.$/],
  save_record:[/^Create or update/,/the person's own values/,/Updates replace saved values and need the current version\./,/the medicine's mg or IU/,/Clearing or archiving needs Delete permission\./,/main_source is one source for all measurements, counted after Manual values\./],
  import_daily_metrics:[/up to 90 days of recorded measurements, all or none/,/replaces this connection's earlier one for that day/],
  delete_item:[/^Delete or archive one item\./,/current version and a retry key/],
  export_records:[/compact form \(all history, or from and to dates\) or as CSV/,/JSON backup is only in REST and the app/],
  show_level_chart:[/estimated medicine levels and plans/,/each medicine's unit \(mg or IU\)/,/recorded weight/],
};
test('the advertised text keeps each meaning and says what the write tools change',()=>{
  assert.deepEqual(Object.keys(MEANINGS),MCP_TOOLS.map(t=>t.name));
  for(const tools of [MCP_TOOLS,MCP_TOOLS_GARMIN])for(const {name,description} of tools)for(const meaning of MEANINGS[name])assert.match(description,meaning,name);
  // Cursor, retry-key and version rules on the arguments that carry them.
  const text=(name,key)=>schemaOf(name).properties[key].description;
  assert.match(text('get_changes','cursor'),/next_cursor.*changes_cursor/);
  // Shared arguments have one text everywhere; get_changes takes a person and a cursor on its own terms.
  const shared={context:'Person; default self',cursor:'next_cursor of the last page',include:'Sections; default all',idempotency_key:'ISO UTC time:UUIDv4; same key to retry',expected_version:'From the latest read or save'};
  for(const [key,expected] of Object.entries(shared)){
    const having=MCP_TOOLS.filter(t=>t.inputSchema.properties[key]&&!(t.name==='get_changes'&&['context','cursor'].includes(key)));
    assert.ok(having.length>=4,key);for(const t of having)assert.equal(text(t.name,key),expected,t.name+' '+key);
  }
  for(const t of MCP_TOOLS.filter(t=>!t.annotations.readOnlyHint))assert.ok(text(t.name,'idempotency_key')&&text(t.name,'expected_version'),t.name);
  // What an argument refuses or leaves alone: settings take no action, CSV takes no include, view changes nothing.
  assert.equal(text('save_record','action'),'Records only: create or update');assert.match(text('export_records','format'),/CSV without include/);assert.match(text('get_period_insight','view'),/^No effect/);
  assert.equal(text('answer_waiting_dose','answer'),'taken, not_taken, or not_this_one only if the person says no');
  for(const key of ['source_id','metric','date'])assert.match(text('delete_item',key),/^Metric /);
  // The write tools stay marked destructive (23 Nov chart round) and their text agrees.
  assert.deepEqual(MCP_TOOLS.filter(t=>t.annotations.destructiveHint).map(t=>t.name),['answer_waiting_dose','save_record','import_daily_metrics','delete_item']);
  for(const {name,description,annotations} of MCP_TOOLS){
    if(annotations.readOnlyHint)assert.doesNotMatch(description,/\b(?:create|update|save|delete|archive|replace|log|skip)s?\b/i,name);
    else assert.match(description,/\b(?:replaces?|uses up|delete)\b/i,name);
  }
});

// mcptry: a described tool has text on every top-level argument, also one that
// appears only inside a top-level oneOf branch.
const argumentNames=schema=>new Set([schema,...schema.oneOf??[]].flatMap(s=>Object.keys(s.properties??{})));
const described=({inputSchema:schema})=>[...argumentNames(schema)].every(name=>[schema,...schema.oneOf??[]].some(s=>s.properties?.[name]?.description?.trim()));
test('mcptry-style check: clear descriptions of bounded length; 11 of 11 tools have all arguments described',()=>{
  const longest=tools=>Math.max(...tools.map(t=>t.description.length)),garmin=' Garmin: keep source_label.'.length;
  assert.ok(longest(MCP_TOOLS)<=longest(TOOLS_BEFORE_498A),String(longest(MCP_TOOLS)));
  assert.ok(longest(MCP_TOOLS_GARMIN)<=longest(TOOLS_BEFORE_498A)+garmin);
  for(const tools of [MCP_TOOLS,MCP_TOOLS_GARMIN])for(const t of tools){
    assert.ok(t.description.length>=40,t.name+' has a real description');
    const texts=[t.description,...Object.values(t.inputSchema.properties).map(p=>p.description).filter(text=>text!==undefined)];
    for(const text of texts){
      assert.doesNotMatch(text,/\/|[^\x20-\x7e]/,t.name+': plain text without shorthand');
      assert.doesNotMatch(text,/\b(?:ignore|disregard|must always|always use|instead of|system prompt|web search|password|secret|api key|access token|credential)/i,t.name);
    }
  }
  assert.equal(MCP_TOOLS.filter(described).length,11);assert.equal(TOOLS_BEFORE_498A.filter(described).length,0);
  // Every argument is listed, with its text, at the top level.
  for(const {name,inputSchema} of MCP_TOOLS){
    assert.deepEqual([...argumentNames(inputSchema)].sort(),Object.keys(inputSchema.properties).sort());
    for(const [key,{description}] of Object.entries(inputSchema.properties))assert.ok(typeof description==='string'&&description.length>=10,name+' '+key);
  }
  // The check itself: an argument that only a branch has counts, with and without text.
  const branch=description=>described({inputSchema:{properties:{a:{description:'A'}},oneOf:[{properties:{b:{type:'string',description}}}]}});
  assert.equal(branch(undefined),false);assert.equal(branch('B'),true);
});

test('names, titles, annotations, chart metadata and the validation schemas are unchanged',()=>{
  const outer=({description,inputSchema,...rest})=>rest;
  assert.deepEqual(MCP_TOOLS.map(outer),TOOLS_BEFORE_498A.map(outer));
  assert.deepEqual(MCP_TOOLS.map(t=>Object.keys(t)),TOOLS_BEFORE_498A.map(t=>Object.keys(t)));
  // SHA-256 of the list as served by mcp-public-tools-1, and of its MCP_VALIDATION_TOOLS.
  assert.equal(sha(TOOLS_BEFORE_498A),'31b7b25500be00000dc9abf1a8a172def043e1b9a7ec4766cb971858bd65644c');
  // early-dose-1 adds one answer beside taken with existing_dose_id; without it the validation schemas are the ones of then.
  const added='{"enum":["taken","not_this_one"]}',parts=JSON.stringify(MCP_VALIDATION_TOOLS).split(added);assert.equal(parts.length,2);
  assert.equal(sha(JSON.parse(parts.join('{"const":"taken"}'))),'566c14692869f9539cf926f961040335edc0736b89f3d2f13c248e61dfee0246');
  assert.deepEqual(MCP_TOOLS_GARMIN.map(t=>t.inputSchema),MCP_TOOLS.map(t=>t.inputSchema));
  assert.deepEqual(MCP_TOOLS_GARMIN.filter((t,i)=>t.description!==MCP_TOOLS[i].description).map(t=>t.name),['get_daily_insight','get_period_insight','export_records']);
});

// ---- The advertised schemas accept and reject the same inputs as before ----
const RESTRUCTURED=['get_changes','answer_waiting_dose','save_record','delete_item'];
test('unrestructured schemas equal the earlier ones once descriptions are ignored',()=>{
  for(const {name,inputSchema} of MCP_TOOLS)if(!RESTRUCTURED.includes(name))assert.deepEqual(withoutDescriptions(inputSchema),before(name),name);
});
const key=intent(),write={idempotency_key:key,expected_version:'version'};
const metric={date:'2026-11-16',timezone:'UTC',metric:'hrv',value:42,unit:'ms',type:'RMSSD'};
const SEEDS=[
  ...WRITE_CASES.map(row=>mappedWrite(row,'version',key)).filter(([name])=>RESTRUCTURED.includes(name)),
  ...[['doses',dose],['weights',weight],['side-effects',{occurred_at:dose.occurred_at,effect_id:'effect',severity:2}],['check-ins',checkIn]].map(([type,record])=>['save_record',{type,action:'create',record:{records:[record,record]},idempotency_key:key}]),
  ['save_record',{type:'doses',action:'create',record:{...dose,dose_unit:'IU',pain:'Mild',vial_id:'vial',used_supply_ids:['supply']},idempotency_key:key,context:'self'}],
  ['save_record',{type:'supplies',action:'create',record:{type:'Pen',name:null,price:'12,50',currency:'EUR',total_mg:4,active:1,how_many:2},idempotency_key:key}],
  ['save_record',{type:'plans',action:'create',record:{...planned,weekdays:[1],dates:['2026-11-17'],steps:[{from_date:'2026-12-01',dose:2}],fold:'later',end_date:null,max_count:3},idempotency_key:key}],
  ['save_record',{type:'plans',action:'update',id:'plan',record:{plan:planned,from_date:'2026-11-20'},...write}],
  ['save_record',{type:'metrics',action:'create',record:metric,idempotency_key:key}],
  ['save_record',{type:'metrics',action:'update',id:'metric',record:{...metric,manual_override:true},...write}],
  ['save_record',{type:'main_source',record:{source_id:null},...write}],
  ['save_record',{type:'settings',record:{timezone:'UTC',time_format:'24',theme:'dark',weight_change_start:'first_weigh_in'},...write}],
  ['save_record',{type:'reminders',record:{enabled:1,channel:'both',lead_minutes:15},...write}],
  ['save_record',{type:'occurrence',id:'plan:2026-11-16',record:{action:'move',date:'2026-11-17',time:'10:00',fold:'earlier'},...write}],
  ['answer_waiting_dose',{id:'plan:2026-11-16',answer:{answer:'taken',existing_dose_id:null,site_id:'site',pain:null,used_supply_ids:['supply'],confirm_new:false},...write}],
  ['answer_waiting_dose',{id:'plan:2026-11-16',answer:{answer:'taken',existing_dose_id:''},...write}],
  ['delete_item',{type:'metric',source_id:'manual',metric:'weight',date:'2026-11-16',...write}],
  ['get_changes',{}],['get_changes',{scope:'all_selected',include:['doses'],cursor:'next'}],['get_changes',{scope:'context',context:'self',cursor:'next'}],['get_changes',{scope:'context',context:'self'}],['get_changes',{context:'self'}],
];
const VALUES=[null,'','x',0,1,1.5,true,[],{},['x'],[{}],{x:1}];
// All one-step changes of a value: each member removed, retyped, added or duplicated past a limit.
function* changes(value,names,rebuild=v=>v){
  for(const item of VALUES)yield rebuild(item);
  if(Array.isArray(value)){
    for(const n of [0,7,51,101])yield rebuild(Array.from({length:n},()=>value[0]));
    if(value.length)yield* changes(value[0],names,item=>rebuild([item,...value.slice(1)]));
  }else if(value&&typeof value==='object'){
    for(const name of Object.keys(value)){
      const {[name]:item,...rest}=value;yield rebuild(rest);yield* changes(item,names,next=>rebuild({...value,[name]:next}));
    }
    for(const name of names)if(!Object.hasOwn(value,name))for(const item of ['x',1,null,{}])yield rebuild({...value,[name]:item});
  }
}
function constants(schema,out=new Set()){
  if(schema&&typeof schema==='object'){if(Object.hasOwn(schema,'const'))out.add(schema.const);for(const item of schema.enum??[])out.add(item);for(const item of Object.values(schema))constants(item,out);}
  return out;
}
function samples(name){
  const seeds=SEEDS.filter(([n])=>n===name).map(([,args])=>args),full=tool(name,MCP_VALIDATION_TOOLS).inputSchema,out=[...seeds];
  const branches=full.oneOf??[full],args=new Set(branches.flatMap(s=>Object.keys(s.properties))),fixed=[...constants(full)];
  const records=new Set(seeds.flatMap(s=>Object.keys(s.record??s.answer??{})));
  for(const seed of seeds){
    out.push(...changes(seed,[...args,...records,'foreign']));
    // Every choice in every place that takes one, and every argument swapped for another seed's.
    for(const arg of ['type','action','kind','scope'])for(const item of fixed)out.push({...seed,[arg]:item});
    for(const other of seeds)for(const arg of Object.keys(other))out.push({...seed,[arg]:other[arg]});
  }
  return out;
}
const differences=(list,a,b)=>list.filter(value=>schemaAccepts(a,value)!==schemaAccepts(b,value));
for(const name of RESTRUCTURED)test(name+' accepts and rejects the same inputs as before',t=>{
  const list=samples(name),accepted=list.filter(value=>schemaAccepts(before(name),value)).length;
  assert.deepEqual(differences(list,before(name),schemaOf(name)).slice(0,3),[]);
  assert.ok(accepted>SEEDS.filter(([n])=>n===name).length/2&&list.length-accepted>100);
  t.diagnostic(name+': '+list.length+' inputs, '+accepted+' accepted');
  // The server's own validation rejects everything the advertised schema rejects,
  // except the empty existing_dose_id the earlier list already rejected.
  for(const value of list)if(schemaAccepts(tool(name,MCP_VALIDATION_TOOLS).inputSchema,value))assert.ok(schemaAccepts(schemaOf(name),value)||value.answer?.existing_dose_id==='',JSON.stringify(value));
});
test('early-dose-1: not_this_one takes the dose it is about and nothing else, listed and validated alike; no other tool takes it',()=>{
  const id='plan:2026-11-23',accepted=(answer,name='answer_waiting_dose')=>[schemaOf(name),combined(name).inputSchema,tool(name,MCP_VALIDATION_TOOLS).inputSchema,tool(name,MCP_COMBINATION_VALIDATION_TOOLS).inputSchema,before(name)].map(schema=>schemaAccepts(schema,{id,answer,...write}));
  assert.deepEqual(accepted({answer:'not_this_one',existing_dose_id:'early'}),[true,true,true,true,false],'only the earlier list refuses it');
  for(const answer of [{answer:'not_this_one'},{answer:'not_this_one',existing_dose_id:null},{answer:'not_this_one',existing_dose_id:1},{answer:'not_this_one',existing_dose_id:'early',site_id:'site'},{answer:'not_this_one',existing_dose_id:'early',confirm_new:true},{answer:'not_taken',existing_dose_id:'early'},{answer:'keep',existing_dose_id:'early'}])
    assert.deepEqual(accepted(answer),[false,false,false,false,false],JSON.stringify(answer));
  assert.equal(schemaAccepts(tool('answer_waiting_dose',MCP_VALIDATION_TOOLS).inputSchema,{id,answer:{answer:'not_this_one',existing_dose_id:''},...write}),false);
  assert.deepEqual(MCP_TOOLS.filter(t=>JSON.stringify(t).includes('not_this_one')).map(t=>t.name),['answer_waiting_dose']);
});
test('the comparison notices a schema that is a little too wide or too narrow',()=>{
  const change=(name,from,to)=>{const text=JSON.stringify(schemaOf(name));assert.ok(text.includes(from),name+' '+from);return differences(samples(name),before(name),JSON.parse(text.replace(from,to))).length;};
  assert.ok(change('save_record','"id":{"not":{}}','"id":{}')>0,'create with an id');
  assert.ok(change('save_record','"records":{"not":{}},','')>0,'update with a batch');
  assert.ok(change('save_record','"how_many":{"not":{}}','"how_many":{}')>0,'supply update with how_many');
  assert.ok(change('save_record','"additionalProperties":false,"oneOf"','"oneOf"')>0,'foreign argument');
  assert.ok(change('save_record','"timezone":{"type":"string"}','"timezone":{}')>0,'a field typed once');
  assert.ok(change('save_record','"maxItems":100','"maxItems":101')>0,'batch size');
  assert.ok(change('save_record','"not":{"required":["records"],"minProperties":2},','')>0,'a batch next to a field of one record');
  assert.ok(change('save_record',',{"required":["records"]}','')>0,'no batch at all');
  assert.ok(change('delete_item','"phase":{"not":{}}','"phase":{}')>0,'metric with a phase');
  assert.ok(change('get_changes','"context":{"not":{}}','"context":{}')>0,'all_selected with a context');
  assert.ok(change('answer_waiting_dose','"required":["answer"]','"required":[]')>0,'no answer');
});

// dose-api-1 (Glemway/CagriSema step 8): while COMBINATION_ENABLED is on, the listed tools add dose_basis to every dose and
// plan, and four descriptions add one short note on the paired dose and the per-ingredient lines. Off, every list,
// schema and text above is the one served today (the pinned hashes still hold).
const combined=name=>tool(name,MCP_TOOLS_COMBINATION);
test('dose-api-1: switch-on tool lists add dose_basis and the paired-dose notes; off lists stay the pinned ones',async t=>{
  assert.equal(mcpTools(),MCP_TOOLS);assert.equal(mcpTools({garminEnabled:true}),MCP_TOOLS_GARMIN);assert.equal(mcpValidationTools(false),MCP_VALIDATION_TOOLS);
  assert.equal(mcpTools({combinationEnabled:true}),MCP_TOOLS_COMBINATION);assert.equal(mcpTools({garminEnabled:true,combinationEnabled:true}),MCP_TOOLS_GARMIN_COMBINATION);assert.equal(mcpValidationTools(true),MCP_COMBINATION_VALIDATION_TOOLS);
  assert.doesNotMatch(JSON.stringify([MCP_TOOLS,MCP_TOOLS_GARMIN,MCP_VALIDATION_TOOLS]),/dose_basis|CagriSema|Glemway/);
  const outer=({description,inputSchema,...rest})=>rest;
  for(const [on,off] of [[MCP_TOOLS_COMBINATION,MCP_TOOLS],[MCP_TOOLS_GARMIN_COMBINATION,MCP_TOOLS_GARMIN]]){
    assert.deepEqual(on.map(outer),off.map(outer));
    assert.deepEqual(on.map(t=>t.description),off.map(t=>t.description+(COMBINATION_TOOL_NOTES[t.name]??'')));
    for(const {name,description,annotations,inputSchema} of on){
      for(const meaning of MEANINGS[name])assert.match(description,meaning,name);
      assert.doesNotMatch(description,/\/|[^\x20-\x7e]/,name);
      if(annotations.readOnlyHint)assert.doesNotMatch(description,/\b(?:create|update|save|delete|archive|replace|log|skip)s?\b/i,name);
      assert.deepEqual(Object.keys(inputSchema.properties),Object.keys(tool(name,off).inputSchema.properties),name);
    }
  }
  assert.deepEqual(Object.keys(COMBINATION_TOOL_NOTES),['save_record','show_level_chart']);
  assert.match(COMBINATION_TOOL_NOTES.save_record,/dose is the amount of each ingredient, sent with dose_basis per_component/);
  assert.match(COMBINATION_TOOL_NOTES.show_level_chart,/a line for each ingredient/);
  const longest=tools=>Math.max(...tools.map(t=>t.description.length));
  t.diagnostic('longest descriptions '+JSON.stringify([longest(TOOLS_BEFORE_498A),longest(MCP_TOOLS),longest(MCP_TOOLS_COMBINATION),longest(MCP_TOOLS_GARMIN_COMBINATION)]));
  assert.ok(longest(MCP_TOOLS_COMBINATION)<=longest(TOOLS_BEFORE_498A),String(longest(MCP_TOOLS_COMBINATION)));
  // The instructions add one paragraph after the data text, only while on.
  assert.match(COMBINATION_INSTRUCTIONS,/dose 2\.4 is 2\.4 mg of semaglutide and 2\.4 mg of cagrilintide \(dose_basis per_component, components\)/);
  assert.match(COMBINATION_INSTRUCTIONS,/never a total to divide/);assert.doesNotMatch(MCP_INSTRUCTIONS+MCP_READINESS_INSTRUCTIONS+MCP_DATA_INSTRUCTIONS,/CagriSema|Glemway|dose_basis/);
});
test('dose-api-1: the switch-on schemas take dose_basis per_component on every dose and plan, and nothing else changes',()=>{
  const record={occurred_at:'2026-11-16T08:00:00.000Z',medication_id:'glemway',dose:2.4},plan={...planned,medication_id:'glemway',dose:2.4},key=intent();
  const cases=[{type:'doses',action:'create',record},{type:'doses',action:'create',record:{records:[record,record]}},{type:'doses',action:'update',id:'dose',record,expected_version:'v'},
    {type:'plans',action:'create',record:plan},{type:'plans',action:'update',id:'plan',record:{plan},expected_version:'v'},
    {type:'dose_action',record:{action:'log',jab:record}},{type:'occurrence',id:'plan:2026-11-16',record:{action:'log',jab:record},expected_version:'v'}];
  const withBasis=value=>JSON.parse(JSON.stringify(value,(k,v)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.hasOwn(v,'medication_id')?{...v,dose_basis:'per_component'}:v));
  const wrong=value=>JSON.parse(JSON.stringify(withBasis(value)).replaceAll('"per_component"','"total"'));
  const schemas={offValidation:tool('save_record',MCP_VALIDATION_TOOLS).inputSchema,offListed:schemaOf('save_record'),onValidation:tool('save_record',MCP_COMBINATION_VALIDATION_TOOLS).inputSchema,onListed:combined('save_record').inputSchema};
  for(const c of cases){
    const args={...c,idempotency_key:key},accepted=value=>Object.fromEntries(Object.entries(schemas).map(([name,schema])=>[name,schemaAccepts(schema,value)]));
    assert.deepEqual(accepted(args),{offValidation:true,offListed:true,onValidation:true,onListed:true},'without: '+c.type);
    assert.deepEqual(accepted(withBasis(args)),{offValidation:false,offListed:false,onValidation:true,onListed:true},'with: '+c.type);
    assert.deepEqual(accepted(wrong(args)),{offValidation:false,offListed:false,onValidation:false,onListed:false},'other value: '+c.type);
  }
  // Supplies, weights and the other tools are untouched; the dose_basis field is written once in the listed schema.
  for(const name of MCP_TOOLS.map(t=>t.name).filter(n=>n!=='save_record'))assert.deepEqual(combined(name).inputSchema,schemaOf(name),name);
  assert.deepEqual(MCP_COMBINATION_VALIDATION_TOOLS.filter((t,i)=>JSON.stringify(t)!==JSON.stringify(MCP_VALIDATION_TOOLS[i])).map(t=>t.name),['save_record']);
  assert.ok(!schemaAccepts(combined('save_record').inputSchema,{type:'supplies',action:'create',record:{type:'Pen',dose_basis:'per_component'},idempotency_key:key}));
  // The switch-on listed schema accepts everything its validation schema accepts, on the same one-step changes as above.
  for(const value of [...samples('save_record'),...cases.map(c=>withBasis({...c,idempotency_key:key}))])
    if(schemaAccepts(schemas.onValidation,value))assert.ok(schemaAccepts(schemas.onListed,value),JSON.stringify(value));
});
// The approved switch-on limit (Daniel 63929, P22 a): the switch-on lists, served from the enable step (PLAN CP13), may
// be at most 24,550 bytes. The 24,200-byte budget above stays for the switch-off lists, and no approved tool text is trimmed.
// dose-enable-1 (Daniel 34c, Telegram 64235): with P29 a's pen fields the limit is the measured size, 24,795 bytes (OAuth
// modern UI with Garmin; Daniel's ceiling is 24,800, below the 25,000-byte hard limit).
const SWITCH_ON_LIMIT=24795;
test('dose-api-1: the switch-on tools/list is served whole to every caller, within its pinned size',async t=>{
  const sizes={},ui={extensions:{'io.modelcontextprotocol/ui':{mimeTypes:['text/html;profile=mcp-app']}}};
  for(const garminEnabled of [false,true]){
    const f=await mcpFixture(t,{garminEnabled,combinationEnabled:true}),c=await f.connect(),g=garminEnabled?' Garmin':'',expected=garminEnabled?MCP_TOOLS_GARMIN_COMBINATION:MCP_TOOLS_COMBINATION;
    for(const [label,credential,capabilities,modern] of [['OAuth legacy',c.access_token],['OAuth legacy UI',c.access_token,ui],['OAuth modern UI',c.access_token,ui,true],['anonymous legacy',null]]){
      const params=capabilities?{_meta:{...(modern?modernMeta:{}),'io.modelcontextprotocol/clientCapabilities':capabilities}}:{};
      const r=await f.mcp(credential,{body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params}),headers:modern?{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/list'}:{}});
      assert.equal(r.status,200,label+' '+r.text);sizes[label+g]=Buffer.byteLength(r.text);assert.ok(sizes[label+g]<=SWITCH_ON_LIMIT,label+g+' '+sizes[label+g]);
      assert.deepEqual(JSON.parse(r.text).result.tools.map(x=>[x.description,x.inputSchema]),JSON.parse(JSON.stringify(expected.map(x=>[x.description,x.inputSchema]))),label);
    }
  }
  t.diagnostic('switch-on tools/list bytes '+JSON.stringify(sizes));
});
