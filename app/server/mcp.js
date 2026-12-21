import { createApiReader } from './api-reads.js';
import { apiFail } from './api-errors.js';
import { lookupMcpCredential } from './mcp-credential.js';
import { boundedText,contentType,OAuthError,oauthJSON,RESOURCE } from './oauth-common.js';
import { usageBody,usageHeaders } from './api-usage.js';
import { CHART_URI,mcpTools,mcpValidationTools,schemaAccepts,toolRequest } from './mcp-tools.js';
import { chartReader } from './mcp-chart.js';
import chartHtml from '../mcp-ui/resource.json' with {type:'json'};
import { MCP_SECTIONS } from './mcp-compact.js';
import { API_CONSENT_MESSAGE } from './consent.js';
import { logUnexpected } from './error-log.js';
import { PREFERENCES_REPLACED_MESSAGE } from './daily-metrics.js';
import { COMBINATION_ENABLED } from './combination.js';

export const MCP_VERSIONS=Object.freeze(['2026-07-28','2025-11-25','2025-06-18','2025-03-26']);
export const MCP_BODY_BYTES=160*1024;
// Budget one serialized data copy. TextContent still contains identical JSON.
export const MCP_PAGE_BYTES=40000,MCP_RESULT_BYTES=100000;
const modernVersion=MCP_VERSIONS[0],prefix='io.modelcontextprotocol/';
const uiExtension='io.modelcontextprotocol/ui',mimeType='text/html;profile=mcp-app';
const capabilities={tools:{},resources:{},extensions:{[uiExtension]:{mimeTypes:[mimeType]}}};
const resource={name:'Peakfade level and weight charts',uri:CHART_URI,mimeType,
  _meta:{ui:{prefersBorder:true,csp:{connectDomains:[],resourceDomains:[]}}}};
async function chartResource(credential){
  if(credential?.grant?.client_host!=='claude.ai'||credential.grant.unverified)return resource;
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(RESOURCE)));
  const domain=Array.from(digest.slice(0,16),b=>b.toString(16).padStart(2,'0')).join('')+'.claudemcpcontent.com';
  return {...resource,_meta:{ui:{...resource._meta.ui,domain}}};
}
const serverInfo=Object.freeze({name:'Peakfade',version:'api-mcp-e-2'});
// Sent inside result for every supported version (initialize, server/discover).
export const MCP_INSTRUCTIONS="Peakfade records a treatment and how the body responds. Daily and period reads include per-day signals that follow Section 11's wellness rules (protocol 11.113): HRV and resting HR against the person's own 7-day baseline, sleep hours, Recovery Index and a low-confidence sleep pattern. Amber means a bit off the person's own normal: caution, not a reason to override a plan. The person's own feel counts. dose_context explains a likely cause and changes nothing. Results with rule peakfade_sdnn_extension use the same rule on SDNN against an SDNN-only baseline; they are not Section 11 values and are not comparable with rMSSD. Missing or unavailable is never normal. HRV and resting HR need at least 3 values in the 7-day window before a colour; this minimum is Peakfade's, not Section 11's. persistence_days counts consecutive days as Section 11 does and is context only. Signals are not medical advice: never use them to suggest doses, timing or treatment changes. For training coaches, Section 11 (https://github.com/CrankAddict/section-11) is the reference.";
// Body status 1: Section 11's combined result per day. Appended after the Section 11
// wellness text and before the data text.
export const MCP_READINESS_INSTRUCTIONS=" Each day's signals also carry Section 11's combined result as its sync.py computes it: readiness_decision (recommendation go, modify or skip, priority, signals, signal_summary, reason, alarm_refs, phase_context, race_week_defers, modification) and alerts. Body status is Peakfade's name for it: body_status.level good, watch or strain. With every signal unavailable there is no result: level null, reason no_signals, never good or go. While an HRV or resting HR 7-day normal is still building, a result that would be good, or no result, is level null, status pending. Peakfade records no training load, so tsb and acwr are always unavailable. peakfade_minimum_baseline, peakfade_sdnn_extension, peakfade_pending_baseline and peakfade_no_signals are Peakfade rules, not Section 11. modification is Section 11's training-layer data, relevant only when the person trains; never use it or any readiness result for doses, timing or treatment changes.";
// AI output 1: what each include section holds, counts and honest charts. Appended
// after the unchanged Section 11 text and before any Garmin text.
export const MCP_DATA_INSTRUCTIONS=" Sections: metrics are recorded measurements (weight_kg, sleep_h, hrv_ms, resting_hr_bpm; more weigh-ins in weights) with signals; doses are logged doses and planned ones (occurrences); check_ins are the person's own ratings; side_effects are logged effects; records are settings and reminders. estimates is Peakfade's estimated medicine level per medicine and day, a model estimate from the logged doses, not a measurement; level_now is the estimate for now. Include estimates for medicine level or how much is in the body. percent_of_both_peaks: the estimated level as a percentage of the highest level the model calculates after the latest dose. counts gives each section's total; scope this_page_only means add up all pages. Charts: recorded values and estimates as separate, labelled series, one clear colour each; recorded values as a line through recorded days, broken where a day has no record; doses as markers or bars at dose times, not a line; the daily estimate is one end-of-day value that does not show the rise in the hours after each dose, so plot labelled daily points, not a precise curve. Estimates are not medical advice: describe and label, never suggest doses or timing.";
// dose-api-1 (Glemway/CagriSema step 8): added only while COMBINATION_ENABLED, after the data text, so the
// instructions are unchanged when off.
export const COMBINATION_INSTRUCTIONS=" CagriSema and Glemway are one injection of two ingredients, semaglutide and cagrilintide. Its dose is the amount of each ingredient, never a total to divide: dose 2.4 is 2.4 mg of semaglutide and 2.4 mg of cagrilintide (dose_basis per_component, components); such a record's substance_id is null. Each ingredient has its own estimate and level line, both from the same logged dose (last_actual_dose_id). Saving such a dose or plan needs dose_basis per_component with the person's own amount. In dose_context, medication_id is the product of the latest dose and product_change is a change of product, for example Wegovy to Glemway.";
// Garmin 1b: added only while GARMIN_ENABLED, so the instructions are unchanged when off.
export const GARMIN_INSTRUCTIONS=" Values with source_label Garmin come from the person's Garmin account. Keep 'Garmin' with each such value you show, and say 'Insights derived in part from Garmin device-sourced data' with any signal or summary based on them (derived_from_garmin). Never use Garmin data, or this chat, for AI training, evaluation or knowledge bases. Garmin's cycle phase is Garmin's estimate: report it as Garmin's label; never infer fertile or safe days, predict a period, or advise on contraception, pregnancy, cycle or the medicine. If garmin.shared is false, the person has not allowed this connection to receive Garmin data; they can turn it on in Peakfade Settings.";
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const validId=value=>typeof value==='string'&&value.length<=128||Number.isSafeInteger(value);
const allowed=(value,keys)=>Object.keys(value).every(key=>keys.includes(key));
class ProtocolError extends Error{constructor(code,message,status=400,data){super(message);Object.assign(this,{code,status,data});}}
const protocol=(code,message,status=400,data)=>{throw new ProtocolError(code,message,status,data);};
function resetText(at,usage,timeFormat='24'){
  const date=new Intl.DateTimeFormat('en-GB',{timeZone:usage.timezone,day:'numeric',month:'short'}).format(new Date(at));
  const time=new Intl.DateTimeFormat('en-GB',{timeZone:usage.timezone,hour:timeFormat==='12'?'numeric':'2-digit',minute:'2-digit',hourCycle:timeFormat==='12'?'h12':'h23'}).format(new Date(at));
  return `${time} ${usage.timezone} (${date})`;
}
export function mcpUsageLine(usage,timeFormat='24'){
  if(!usage||usage.status==='unavailable'||!Number.isFinite(usage.used)||!Number.isFinite(usage.remaining)||!usage.reset_at||!usage.timezone)return 'API and AI usage today: unavailable; remaining allowance and reset time are unavailable.';
  return `API and AI usage today: ${usage.used.toLocaleString('en-GB')} of 2,000; ${usage.remaining.toLocaleString('en-GB')} remaining; resets ${resetText(usage.reset_at,usage,timeFormat)}.`;
}
function pauseText(admission){
  const names=(admission.body.limits_hit??[]).map(hit=>({day:'Daily',hour:'Hourly',minute:'Minute'}[hit.name]??'Request'));
  const when=admission.body.resume_at&&admission.body.usage?.timezone?resetText(admission.body.resume_at,admission.body.usage,admission.rate?.time_format):'the reported reset time';
  return `${names.join(' and ')||'Request'} limit${names.length>1?'s':''} reached. Keys and AI connections are paused until ${when}. The Peakfade app works normally.`;
}
function decodedName(value){
  if(value?.startsWith('=?base64?')&&value.endsWith('?=')){
    try{return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(value.slice(9,-2)),c=>c.charCodeAt(0)));}catch{return null;}
  }
  return value;
}
function envelope(body,request){
  if(!object(body)||body.jsonrpc!=='2.0'||typeof body.method!=='string'||!body.method||!allowed(body,['jsonrpc','id','method','params'])||Object.hasOwn(body,'id')&&!validId(body.id))protocol(-32600,'Invalid JSON-RPC request');
  if(body.params!==undefined&&!object(body.params))protocol(-32602,'Invalid params');
  const params=body.params??{},meta=params._meta;
  if(meta!==undefined&&!object(meta))protocol(-32602,'Invalid metadata');
  const header=request.headers.get('MCP-Protocol-Version'),version=meta?.[prefix+'protocolVersion'];
  const modern=version!==undefined||header===modernVersion;
  if(modern){
    if(typeof version!=='string'||!object(meta[prefix+'clientCapabilities']))protocol(-32602,'Protocol version and client capabilities are required');
    if(header!==version||request.headers.get('Mcp-Method')!==body.method||body.method==='tools/call'&&decodedName(request.headers.get('Mcp-Name'))!==params.name||body.method!=='tools/call'&&request.headers.has('Mcp-Name'))protocol(-32020,'MCP headers do not match the request');
    if(version!==modernVersion)protocol(-32022,'Unsupported protocol version',400,{supported:MCP_VERSIONS,requested:version});
    if(meta[prefix+'clientInfo']!==undefined&&(!object(meta[prefix+'clientInfo'])||typeof meta[prefix+'clientInfo'].name!=='string'||typeof meta[prefix+'clientInfo'].version!=='string'))protocol(-32602,'Invalid client information');
  }else if(header!==null&&!MCP_VERSIONS.slice(1).includes(header))protocol(-32022,'Unsupported protocol version',400,{supported:MCP_VERSIONS,requested:header});
  return {params,modern,notification:!Object.hasOwn(body,'id')};
}
function rightText(operation,credential){
  const bit=operation?.bit;
  const fix=credential.type==='oauth'?'Turn it on in Peakfade Settings or reconnect':"Turn it on in this key's permissions in Peakfade Settings";
  return ['read','write','delete'].includes(bit)?`${bit[0].toUpperCase()+bit.slice(1)} permission is required (peakfade:${bit}). ${fix}`:'This operation is not permitted for this context.';
}
function toolResult(data,{modern,summary,isError=false,at,timeFormat,name}){
  const usage=data.usage??usageBody(null),delay=data.error?.code==='rate_limited'?Math.max(300,Math.ceil((Date.parse(data.resume_at)-at)/1000)||300):300;
  const extra=name==='get_changes'?{suggested_check_after_seconds:delay,suggested_next_check_at:new Date(at+delay*1000).toISOString()}:{};
  const structuredContent={...extra,...data,usage};
  return {...(modern?{resultType:'complete',_meta:{[prefix+'serverInfo']:serverInfo}}:{}),isError,
    structuredContent,content:[{type:'text',text:[JSON.stringify(structuredContent),summary,
      data.partial_page?'Partial page. Call this tool again with the same arguments and cursor set to next_cursor in the JSON above. Combine all pages before treating this as the whole result.':null,
      data.data?.counts?.scope==='this_page_only'?'counts cover this page only: add the counts of every page for the whole period.':null,
      data.oversized_items?.length?'An indivisible item exceeds the page budget; it is returned intact and identified in oversized_items.':null,
      name==='get_changes'?(data.error?.code==='rate_limited'?'Check again after the limit pause; the usual check interval is five minutes.':'Check again in five minutes.'):null,mcpUsageLine(usage,timeFormat)].filter(Boolean).join('\n')}]};
}
async function readMessage(request){
  contentType(request,'application/json');
  const text=await boundedText(request,MCP_BODY_BYTES);
  try{return JSON.parse(text);}catch{protocol(-32700,'Invalid JSON');}
}
const rpcResult=(id,modern,value)=>({jsonrpc:'2.0',id,result:{...(modern?{resultType:'complete',_meta:{[prefix+'serverInfo']:serverInfo}}:{}),...value}});
const toolsFor=(garminEnabled,combinationEnabled=false)=>mcpTools({garminEnabled,combinationEnabled});
function isTextOnly(params,modern){
  const hostUi=params._meta?.[prefix+'clientCapabilities']?.extensions?.[uiExtension];
  return modern&&!(Array.isArray(hostUi?.mimeTypes)&&hostUi.mimeTypes.includes(mimeType));
}
// The whole tools/list result, for signed-in and anonymous callers alike.
function toolList(params,{modern,garminEnabled,combinationEnabled=false,usage}){
  if(!allowed(params,['_meta','cursor'])||params.cursor!==undefined)protocol(-32602,'The complete tool list has no continuation cursor');
  const tools=toolsFor(garminEnabled,combinationEnabled);
  const listed=isTextOnly(params,modern)?tools.map(tool=>{if(tool.name!=='show_level_chart')return tool;const {_meta,...plain}=tool;return plain;}):tools;
  return {tools:listed,...(modern?{ttlMs:0,cacheScope:'private'}:{}),usage};
}
// 502a: one valid legacy tools/list request is the only MCP message answered
// without sign-in. Anything else gives null and the caller sends its 401: a
// modern client may start with tools/list, so that 401 must start its sign-in.
// No database, credential, context or usage account is available here.
export async function anonymousToolList({request,at,garminEnabled=false,combinationEnabled=COMBINATION_ENABLED}){
  try{
    const body=await readMessage(request),{params,modern,notification}=envelope(body,request);
    if(modern||notification||body.method!=='tools/list')return null;
    return oauthJSON(rpcResult(body.id,modern,toolList(params,{modern,garminEnabled,combinationEnabled,usage:usageBody(null)})),200,usageHeaders(null,at));
  }catch{return null;}
}
export async function handleMcp({request,env,db,admission,at,mutate,resolveAuthority,garminEnabled=false,combinationEnabled=COMBINATION_ENABLED}){
  const instructions=MCP_INSTRUCTIONS+MCP_READINESS_INSTRUCTIONS+MCP_DATA_INSTRUCTIONS+(combinationEnabled?COMBINATION_INSTRUCTIONS:'')+(garminEnabled?GARMIN_INSTRUCTIONS:''),tools=toolsFor(garminEnabled,combinationEnabled);
  let body=null,modern=false;
  const usage=admission.body.usage??usageBody(null),timeFormat=admission.rate?.time_format??'24';
  // A JSON-RPC reply has only jsonrpc, id and result or error: official MCP clients reject any other top-level member.
  // Usage therefore travels inside the result (initialize, tools/list, discovery, structuredContent) or in error.data.
  const send=(payload,status=200,headers={})=>oauthJSON(payload,status,{...admission.headers,...headers});
  const error=(code,message,status=400,data)=>send({jsonrpc:'2.0',id:validId(body?.id)?body.id:null,error:{code,message,data:{...(object(data)?data:data===undefined?{}:{value:data}),usage}}},status);
  const result=(value,status=200)=>send(rpcResult(body.id,modern,value),status);
  try{
    if(admission.status===429||admission.status===503){
      // The admission has already refused work. Parse only bounded protocol
      // metadata to preserve correlation; never execute or resolve data here.
      try{contentType(request,'application/json');body=JSON.parse(await boundedText(request,MCP_BODY_BYTES));}catch{/* Keep the quota error and unavailable request ID. */}
      modern=object(body?.params?._meta)&&body.params._meta[prefix+'protocolVersion']===modernVersion;
      const limited=admission.status===429,message=limited?pauseText(admission):'Peakfade could not verify this request. Try again later.';
      const data={...admission.body,error:{code:limited?'rate_limited':'service_unavailable',message},usage};
      if(object(body)&&body.jsonrpc==='2.0'&&body.method==='tools/call'&&validId(body.id))return result(toolResult(data,{modern,summary:message,isError:true,at,timeFormat,name:body.params?.name}),admission.status);
      return error(limited?-31001:-32603,message+'\n'+mcpUsageLine(usage,timeFormat),admission.status,data);
    }
    body=await readMessage(request);
    const parsed=envelope(body,request);modern=parsed.modern;const {params,notification}=parsed;
    if(notification)return new Response(null,{status:202,headers:{...admission.headers,'Cache-Control':'no-store'}});
    if(body.method==='initialize'&&!modern){
      if(typeof params.protocolVersion!=='string'||!object(params.capabilities)||!object(params.clientInfo)||typeof params.clientInfo.name!=='string'||typeof params.clientInfo.version!=='string')protocol(-32602,'Initialization requires protocolVersion, capabilities and clientInfo');
      return result({protocolVersion:MCP_VERSIONS.slice(1).includes(params.protocolVersion)?params.protocolVersion:'2025-11-25',capabilities,serverInfo,usage,instructions});
    }
    if(body.method==='ping'&&!modern){if(!allowed(params,['_meta']))protocol(-32602,'Invalid ping params');return result({});}
    if(body.method==='server/discover'&&modern){if(!allowed(params,['_meta']))protocol(-32602,'Invalid discovery params');return result({supportedVersions:MCP_VERSIONS,capabilities,ttlMs:0,cacheScope:'private',usage,instructions});}
    if(body.method==='resources/list'||body.method==='resources/templates/list'){
      if(!allowed(params,['_meta']))protocol(-32602,'The complete resource list has no continuation cursor');
      return result(body.method==='resources/list'?{resources:[await chartResource(admission.credential)],usage}:{resourceTemplates:[],usage});
    }
    if(body.method==='resources/read'){
      if(!allowed(params,['_meta','uri'])||typeof params.uri!=='string')protocol(-32602,'Invalid resource URI');
      if(params.uri!==CHART_URI)protocol(-32002,'Resource not found',404);
      const {_meta}=await chartResource(admission.credential);
      return result({contents:[{uri:CHART_URI,mimeType,_meta,text:chartHtml}],usage});
    }
    const textOnly=isTextOnly(params,modern);
    if(body.method==='tools/list')return result(toolList(params,{modern,garminEnabled,combinationEnabled,usage}));
    if(body.method!=='tools/call')protocol(-32601,'Method not found',modern?404:400);
    if(!allowed(params,['_meta','name','arguments'])||typeof params.name!=='string')protocol(-32602,'Invalid tool call');
    const tool=tools.find(value=>value.name===params.name),args=params.arguments??{};
    if(!tool)protocol(-32602,'Unknown tool');
    // 140a: per-measurement preferences are gone; old callers get a clear tool error, not a schema error.
    if(tool.name==='save_record'&&args?.type==='metric_preference')return result(toolResult({...admission.body,error:{code:'metric_preferences_replaced',message:PREFERENCES_REPLACED_MESSAGE},usage},{modern,summary:PREFERENCES_REPLACED_MESSAGE,isError:true,at,timeFormat,name:tool.name}));
    if(!schemaAccepts(mcpValidationTools(combinationEnabled).find(value=>value.name===tool.name).inputSchema,args))protocol(-32602,'Arguments do not match the tool schema');
    if(tool.name==='export_records'&&args.format?.endsWith('.csv')&&args.include!==undefined)protocol(-32602,'include applies to compact exports; CSV keeps its existing columns');
    let operation=null;
    const compact=tool.annotations.readOnlyHint&&tool.name!=='list_people'?{include:[...(args.include??MCP_SECTIONS)].sort(),from:args.from,to:args.to}:null;
    const chart=tool.name==='show_level_chart';
    const execute=createApiReader({enabled:true,garminEnabled,combinationEnabled,now:()=>at,mutate,admit:async()=>admission,lookupCurrent:lookupMcpCredential,pageBytes:tool.name==='list_people'?16000:MCP_PAGE_BYTES,compact,chartRead:chart?chartReader(resolveAuthority,combinationEnabled):null,
      authorizeOperation:async({credential,operation:classified})=>{
        operation=classified;
        const context=classified.context??admission.authority.contexts[0]?.context;
        const rights=await resolveAuthority(db,credential,classified,context,at);
        if(!rights.allowed)apiFail(rights.status,rights.status===403?'insufficient_permission':rights.status===401?'invalid_credential':'context_unavailable');
      }});
    const response=await execute(toolRequest(tool.name,args),{...env,DB:db});
    const data=await response.json(),failed=response.status>=400;
    // A consent refusal stays a tool error inside the result; the envelope is unchanged.
    let summary=failed?(data.error?.code==='insufficient_permission'?rightText(operation,admission.credential):data.error?.code==='consent_required'?API_CONSENT_MESSAGE:'Peakfade could not complete this operation: '+(data.error?.code??'unavailable').replaceAll('_',' ')+'.'):
      tool.annotations.readOnlyHint?'Peakfade records returned.':'Peakfade save receipt returned.';
    if(data.error?.code==='insufficient_permission')data.error={...data.error,message:summary,required_scope:operation?.bit?'peakfade:'+operation.bit:null};
    if(data.error?.code==='demo_restricted')summary=data.error.message;
    // Preserve a settings-zone mutation's committed reset and HTTP metadata.
    const displayFormat=!failed&&tool.name==='save_record'&&args.type==='settings'?args.record.time_format:timeFormat;
    const payload=chart&&!failed?{...(modern?{resultType:'complete'}:{}),isError:false,
      structuredContent:{context:data.context,...data.summary,usage},content:[{type:'text',text:data.text}],
      _meta:{...(modern?{[prefix+'serverInfo']:serverInfo}:{}),...(!textOnly?{'peakfade/plot':data.plot}:{})}}:
      toolResult(data,{modern,summary,isError:failed,at,timeFormat:displayFormat,name:tool.name});
    const headers=Object.fromEntries([...response.headers].filter(([name])=>!['content-type','cache-control','pragma','x-content-type-options','referrer-policy'].includes(name)));
    return oauthJSON({jsonrpc:'2.0',id:body.id,result:payload},200,headers);
  }catch(cause){
    if(cause instanceof ProtocolError)return error(cause.code,cause.message,cause.status,cause.data);
    if(cause instanceof OAuthError)return error(-32600,cause.code,cause.status);
    logUnexpected(cause,{request,where:'mcp'});
    return error(-32603,'MCP operation unavailable',503);
  }
}
