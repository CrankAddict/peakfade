import { API_REQUEST_CORE_ENABLED,admitKeyRequest } from './api-core.js';
import { usageBody,usageHeaders } from './api-usage.js';
import { stmt } from './api-access-db.js';
import { lookupKey,parseKey } from './api-keys.js';
import { oauthCredentialGuard } from './oauth-credential.js';
import { API_OPERATIONS,classifyOperation,resolveRights } from './api-policy.js';
import { subjectScope,revisionGuard,readBatch,publicContext } from './api-read-auth.js';
import { cursorCodec,cursorBase,PAGE_LIFETIME } from './api-cursors.js';
import { ApiError,apiFail,iso } from './api-errors.js';
import { HttpError } from './auth.js';
import { requestDigest } from './change-history.js';
import { feedStatements } from './api-feed.js';
import { prepareMutation } from './api-mutation-plan.js';
import { plannerState } from './planner-api.js';
import { occurrence,withLinkedHistory } from '../public/lib/planner.js';
import { dueOccurrences,linkableJab,earlyMatches } from '../public/lib/due.js';
import { CHECK_IN_WINDOW } from '../public/lib/check-ins.js';
import { prepareMetrics,MAIN_SOURCE_KEY,PREFERENCES_REPLACED_MESSAGE } from './daily-metrics.js';
import { API_CONSENT_MESSAGE } from './consent.js';
import { logUnexpected } from './error-log.js';
import { COMBINATION_ENABLED,released } from './combination.js';
import { doseBasisBody } from './api-doses.js';

export const WRITE_LIMITS=Object.freeze({records:100,bytes:128*1024,receipt_ms:86400000});
// Said in the response, as early_matches_note is (api-read-data.js): the MCP tool list has no room left for it.
export const UNLINKED_NOTE='The dose is saved. It counted as the planned dose in unlinked_occurrence_id, which is for another medicine, so its link to that planned dose was removed. That planned dose is no longer marked as taken: it can be listed as waiting and the person can be reminded of it, unless their plan was changed or ended since. Tell the person this. Do not answer it, or log a dose for it, unless they say so. Changing the medicine back does not restore the link.';
const entryKinds=['doses','weights','side-effects','check-ins'];
const recordKinds=[...entryKinds,'supplies','sites','effects','medications','plans','phase-texts','metrics'];
const controls=new Set(['user_id','owner_id','actor_id','coach_id','subject','subject_id','context','email','source','source_id']);
const fields=(body,allowed)=>{if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!allowed.includes(k)))apiFail(400,'invalid_fields');};
function shape(value,depth=0,preference=false){
  if(depth>8)apiFail(400,'invalid_body');
  if(value&&typeof value==='object'){
    if(Array.isArray(value)&&value.length>366)apiFail(413,'request_too_large');
    for(const [key,item] of Object.entries(value)){if(controls.has(key.toLowerCase())&&!(preference&&depth===0&&key==='source_id'))apiFail(400,'invalid_fields');shape(item,depth+1,preference);}
  }
}
async function requestBody(request,preference=false,maxBytes=WRITE_LIMITS.bytes){
  if(request.method==='DELETE'&&!request.body)return {};
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type')??''))apiFail(415,'content_type');
  const reader=request.body?.getReader();let size=0,text='';const decoder=new TextDecoder('utf-8',{fatal:true});
  try{if(reader)for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes){await reader.cancel();apiFail(413,'request_too_large');}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
  catch(error){if(error instanceof ApiError)throw error;apiFail(400,'invalid_json');}
  let body;try{body=JSON.parse(text);}catch{apiFail(400,'invalid_json');}
  if(!body||typeof body!=='object'||Array.isArray(body))apiFail(400,'invalid_body');shape(body,0,preference);return body;
}
export function idempotencyTime(key,at){
  const match=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z):([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(key??'');
  if(!match||key.length>100)apiFail(400,'invalid_idempotency_key');
  const issued=Date.parse(match[1]);if(!Number.isFinite(issued)||new Date(issued).toISOString().slice(0,19)!==match[1].slice(0,19))apiFail(400,'invalid_idempotency_key');
  if(issued>at+300000||at-issued>=WRITE_LIMITS.receipt_ms)apiFail(409,'idempotency_window');return issued;
}
export function writeGuard(db,credential,at,bit){
  if(credential.type==='oauth')return oauthCredentialGuard(db,credential,at,bit);
  return stmt(db,`SELECT CASE WHEN EXISTS(SELECT 1 FROM api_key_secrets k JOIN api_grants g ON g.id=k.grant_id JOIN users u ON u.user_id=g.actor_id
    WHERE g.id=? AND g.actor_id=? AND k.key_hash=? AND g.version=? AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?) AND g.${bit==='delete'?'can_delete':'can_write'}=1)
    THEN 1 ELSE json('API_WRITE_AUTHORITY') END`,credential.grant.id,credential.grant.actor_id,credential.digest,credential.grant.version,at);
}
export async function writeVersion(codec,credential,metadata,at,extra={}){
  return codec.seal({...cursorBase(credential,'write',at,PAGE_LIFETIME),context:metadata.context,epoch:metadata.epoch,revision:metadata.revision,
    link_version:metadata.link_version,permission_version:metadata.permission_version,...extra});
}
function authorityKey(credential,metadata){return JSON.stringify([credential.grant.version,metadata.context,metadata.epoch,metadata.link_version,metadata.permission_version]);}
function allowed(credential,operation,metadata){return resolveRights(credential.grant,operation,{selected:true,link:metadata.context==='self'?null:{...metadata,coach_id:credential.grant.actor_id,allow_api:1}});}
function route(path,method){
  const match=/^\/v1\/subjects\/(self|coach:[0-9a-f-]{36})\/(.+)$/.exec(path);if(!match)apiFail(404,'not_found');
  const parts=match[2].split('/');
  if(method==='PUT'&&match[2]==='imports/daily')return {context:match[1],resource:'imports'};
  if(method==='PUT'&&parts[0]==='metric-preferences'&&parts.length===2){
    // 140a: one main source; the old per-measurement routes answer with a clear error.
    if(parts[1]!==MAIN_SOURCE_KEY)apiFail(410,'metric_preferences_replaced',{message:PREFERENCES_REPLACED_MESSAGE});
    return {context:match[1],resource:parts[0],metric:parts[1]};
  }
  if(method==='DELETE'&&parts[0]==='metrics'&&parts.length===4)return {context:match[1],resource:parts[0],source_id:parts[1],metric:parts[2],date:parts[3]};
  const [resource,kind,id,extra]=match[2].split('/');if(extra)apiFail(404,'not_found');
  if(resource==='records'&&recordKinds.includes(kind)&&((method==='POST'&&!id)||(id&&['PUT','DELETE'].includes(method))))return {context:match[1],resource,kind,id};
  if(method==='PUT'&&((['settings','reminders'].includes(resource)&&!kind)||(resource==='plan-reminders'&&kind&&!id)))return {context:match[1],resource,id:kind};
  if(method==='POST'&&((resource==='dose-actions'&&!kind)||(['occurrences','waiting-doses'].includes(resource)&&kind&&id===(resource==='occurrences'?'actions':'answer'))))return {context:match[1],resource,id:kind};
  if(method==='POST'&&resource==='archives'&&['sites','effects','medication-model','phase-text'].includes(kind)&&id)return {context:match[1],resource,kind,id};
  apiFail(405,'method_not_allowed');
}
async function factsFor(db,uid,r,body,at,combinationEnabled=COMBINATION_ENABLED){
  const facts={};
  // An unreleased substance is not a built-in model while the switch is off (combination.js).
  if(r.kind==='medications')facts.medicationKind=released(r.id??'',combinationEnabled)&&await stmt(db,'SELECT id FROM substances WHERE id=?',r.id??'').first()?'built_in':'custom';
  if(r.kind==='check-ins'){
    const old=r.id?await stmt(db,'SELECT * FROM check_ins WHERE user_id=? AND id=?',uid,r.id).first():body.mode==='quick'?await stmt(db,'SELECT * FROM check_ins WHERE user_id=? AND quick=1 AND time_not_set=0 AND first_saved_at>=? AND first_saved_at<=? ORDER BY first_saved_at DESC,id DESC LIMIT 1',uid,iso(at-CHECK_IN_WINDOW),iso(at)).first():null;
    facts.resultEmpty=['feeling','hunger','cravings','readiness'].every(k=>(Object.hasOwn(body,k)?body[k]:old?.[k])==null);
    facts.checkInId=old?.id??null;
  }
  if(['occurrences','waiting-doses'].includes(r.resource)){
    const state=await plannerState(db,uid),match=/^([^:]{1,100}):(\d{4}-\d{2}-\d{2})$/.exec(r.id??''),plan=match&&withLinkedHistory(state.plans,state.occurrence_overrides).find(p=>p.id===match[1]);
    const item=plan&&occurrence(plan,match[2],state.occurrence_overrides);
    if(!item)apiFail(404,'record_unavailable');facts.item=item;facts.state=item.moved?'moved':item.status;facts.logged=item.status==='done'||!!item.logged_jab_id;facts.planner=state;
  }
  return facts;
}
function operationFor(request,path,r,body,facts){
  const classified=classifyOperation({method:request.method,path,body:r.resource==='waiting-doses'?{action:body.answer}:body,facts});
  if(r.kind==='supplies'&&['POST','PUT'].includes(request.method))return {...API_OPERATIONS.W1,context:r.context,kind:r.kind,coach:'none'};
  if(r.kind==='plans'&&request.method==='PUT'&&body.action==='end')return {...API_OPERATIONS.W1,context:r.context,kind:r.kind,coach:'planning'};
  if(classified.id==='Z')apiFail(403,'operation_not_allowed');return classified;
}
// 390a: a plan update's removed moves and skips travel to the receipt (report.removed_overrides);
// 391a: so do those of a log_and_plan or plan dose action that replaces a plan.
// dose-medicine-1: so does the planned dose whose link a dose update removed, because its medicine changed (dose-medicine.js).
function apiChanges(db,uid,at,coach,report={}){return {coach,unlinked:id=>{report.unlinked_occurrence_id=id;},save:(statements,event,guards=[])=>(event.removed_overrides&&(report.removed_overrides=event.removed_overrides),db.batch([...guards,...statements,stmt(db,'INSERT INTO coach_subject_versions(user_id,revision) VALUES(?,1) ON CONFLICT(user_id) DO UPDATE SET revision=revision+1',uid),...feedStatements(db,uid,{kind:{plan:'plans',occurrence:'occurrences',custom_medication:'medications',site:'sites',effect:'effects'}[event.kind],id:event.id,at,
  action:event.kind==='custom_medication'&&event.action==='deleted'?'deleted':'invalidate'})]))};}
async function prepareOne({db,mutate,uid,r,method,body,facts,at,requestId,report,combinationEnabled=COMBINATION_ENABLED}){
  // dose-api-1 (step 8): with the switch on, a combination dose states dose_basis per_component (api-doses.js); the
  // app handler then stores the one amount as sent. Off, the body is unchanged.
  if(method!=='DELETE')body=doseBasisBody(r.resource==='records'?{doses:'jabs',plans:'plans'}[r.kind]:r.resource,body,combinationEnabled);
  let resource=r.resource,id=r.id,payload=body,verb=method,phase=null,intent=null,history=[];
  if(method==='DELETE'&&r.kind!=='phase-texts')fields(body,[]);
  if(id&&r.resource==='records'){
    const table={doses:'jabs',weights:'weights','side-effects':'side_effects','check-ins':'check_ins',supplies:'vials',sites:'sites',effects:'effect_types',plans:'plans',medications:'custom_medications'}[r.kind];
    if(table&&!(r.kind==='medications'&&facts.medicationKind==='built_in')&&!await stmt(db,`SELECT id FROM ${table} WHERE user_id=? AND id=?`,uid,id).first())apiFail(404,'record_unavailable');
  }
  if(r.resource==='plan-reminders'&&!await stmt(db,'SELECT plan_id FROM reminder_plan_settings WHERE user_id=? AND plan_id=?',uid,id).first())apiFail(404,'record_unavailable');
  if(resource==='records')resource={doses:'jabs',supplies:'vials'}[r.kind]??r.kind;
  if(resource==='check-ins'&&method!=='DELETE'){
    fields(body,['mode','occurred_at','timezone','date','feeling','hunger','cravings','readiness']);
    if(!['manual','quick'].includes(body.mode))apiFail(400,'invalid_fields');
    if(facts.resultEmpty){if(!facts.checkInId)apiFail(422,'empty_check_in');resource='check-ins';id=facts.checkInId;verb='DELETE';payload=undefined;}
    else payload={...body,request_id:crypto.randomUUID()};
  }
  if(resource==='vials'&&method==='DELETE'){
    const row=await stmt(db,'SELECT id,first_used_override FROM vials WHERE user_id=? AND id=?',uid,id).first();if(!row)apiFail(404,'record_unavailable');
    if(row.first_used_override||await stmt(db,'SELECT id FROM jabs WHERE user_id=? AND vial_id=? UNION ALL SELECT jab_id FROM jab_supply_uses WHERE user_id=? AND supply_id=? UNION ALL SELECT supply_id FROM reminder_supply_starts WHERE user_id=? AND supply_id=? LIMIT 1',uid,id,uid,id,uid,id).first())apiFail(409,'supply_in_use');
    return [stmt(db,`SELECT CASE WHEN EXISTS(SELECT 1 FROM vials WHERE user_id=? AND id=? AND first_used_override IS NULL)
      AND NOT EXISTS(SELECT 1 FROM jabs WHERE user_id=? AND vial_id=?) AND NOT EXISTS(SELECT 1 FROM jab_supply_uses WHERE user_id=? AND supply_id=?)
      AND NOT EXISTS(SELECT 1 FROM reminder_supply_starts WHERE user_id=? AND supply_id=?) THEN 1 ELSE json('API_WRITE_STATE') END`,uid,id,uid,id,uid,id,uid,id),
      stmt(db,'DELETE FROM vials WHERE user_id=? AND id=?',uid,id),...feedStatements(db,uid,{kind:'supplies',id,action:'deleted',at})];
  }
  if(resource==='dose-actions'){
    if(body.action==='link_supplies'){fields(body,['action','vial_id','jab_ids']);resource='link-jabs';payload={vial_id:body.vial_id,jab_ids:body.jab_ids};}
    else{
      fields(body,['action','jab','repeat_days','replace_plan_id']);resource='add-jab';const {action,...values}=body;payload=values;intent=action;
      // 438a: the explicit action decides; only plan reaches add-jab's planned branch.
      const future=Date.parse(body.jab?.occurred_at)>at;
      if(action==='plan'&&!future||action!=='plan'&&future||action==='log_and_plan'&&!body.repeat_days||action==='log'&&body.repeat_days)apiFail(422,'dose_action_mismatch');
    }
  }
  if(resource==='waiting-doses'){
    fields(body,['answer','site_id','pain','used_supply_ids','existing_dose_id','confirm_new']);
    const state={...facts.planner,jabs:(await stmt(db,'SELECT * FROM jabs WHERE user_id=?',uid).all()).results};
    // early-dose-1: before its planned time a dose can only be answered with the logged dose that matches it (early_matches):
    // taken, also after an earlier No, or not_this_one, the app's "No, keep the planned dose", while the match is listed.
    const due=dueOccurrences(state,at).find(o=>o.id===id),no=body.answer==='not_this_one';
    if(no&&(Object.keys(body).some(k=>!['answer','existing_dose_id'].includes(k))||typeof body.existing_dose_id!=='string'||!body.existing_dose_id))apiFail(400,'invalid_fields');
    if(no&&due)apiFail(409,'dose_already_due');
    const item=due??(no||body.answer==='taken'&&body.existing_dose_id?earlyMatches(no?state:{...state,kept_doses:[]},at).find(m=>m.o.id===id)?.o:undefined);if(!item)apiFail(409,'dose_not_waiting');
    resource='occurrences';
    if(body.answer==='not_taken'){
      if(Object.keys(body).some(k=>k!=='answer'))apiFail(400,'invalid_fields');verb='PUT';payload={action:'skip'};
    }else if(no){
      if(linkableJab(state,item,at)?.id!==body.existing_dose_id)apiFail(409,'dose_match_changed');
      verb='PUT';payload={action:'keep',jab_id:body.existing_dose_id,scheduled_at:item.scheduled_at};
      // 274a: kept_doses has no history trigger (the app's own No has no line), so a client's No writes its line here, in
      // the same transaction. Only the owner sees it; it names the dose by its id, as a linked dose's line does.
      history=[stmt(db,`INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
        SELECT c.user_id,?,c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,'kept','occurrences',?,NULL,?,'owner'
        FROM api_write_context c WHERE c.user_id=? AND c.request_id=?`,crypto.randomUUID(),id,JSON.stringify({scheduled_at:item.scheduled_at,jab_id:body.existing_dose_id}),uid,requestId)];
    }else if(body.answer==='taken'){
      const match=linkableJab(state,item,at);
      if(body.existing_dose_id){
        if(Object.keys(body).some(k=>!['answer','existing_dose_id'].includes(k))||match?.id!==body.existing_dose_id)apiFail(409,'dose_match_changed');
        verb='PUT';payload={action:'link',jab_id:match.id,scheduled_at:item.scheduled_at};
      }else{
        if(match&&body.confirm_new!==true)apiFail(409,'existing_dose_choice_required');
        if(body.confirm_new!==undefined&&typeof body.confirm_new!=='boolean')apiFail(400,'invalid_fields');
        verb='POST';payload={jab:{occurred_at:item.scheduled_at,timezone:item.timezone,medication_id:item.medication_id,...(item.dose_unit==='IU'?{dose_unit:'IU'}:{}),dose:item.dose,
          ...(body.site_id===undefined?{}:{site_id:body.site_id}),...(body.pain===undefined?{}:{pain:body.pain}),...(body.used_supply_ids===undefined?{}:{used_supply_ids:body.used_supply_ids})}};
      }
    }else apiFail(400,'invalid_answer');
  }else if(resource==='occurrences'){
    if(body.action==='log'){fields(body,['action','jab']);verb='POST';payload={jab:body.jab};}else verb='PUT';
  }
  if(resource==='archives'){
    verb='DELETE';resource={sites:'sites',effects:'effects','medication-model':'medications','phase-text':'phase-texts'}[r.kind];
    fields(body,r.kind==='phase-text'?['phase']:[]);phase=body.phase;payload=undefined;
    if(r.kind==='medication-model'&&!(released(id,combinationEnabled)&&await stmt(db,'SELECT id FROM substances WHERE id=?',id).first()))apiFail(404,'record_unavailable');
    if(['sites','effects'].includes(r.kind)&&!await stmt(db,`SELECT id FROM ${r.kind==='sites'?'sites':'effect_types'} WHERE user_id=? AND id=?`,uid,id).first())apiFail(404,'record_unavailable');
  }
  if(resource==='phase-texts'){
    if(verb==='POST')apiFail(405,'method_not_allowed');
    if(verb==='DELETE'&&r.resource!=='archives'){fields(body,['phase']);phase=body.phase;payload=undefined;}
  }
  const url='https://app.peakfade.com/api/'+resource+(id?'/'+encodeURIComponent(id):'')+(phase?'?phase='+encodeURIComponent(phase):'');
  return [...await prepareMutation(db,args=>mutate({...args,changes:apiChanges(args.db,uid,at,r.context!=='self',report),combinationEnabled}),{request:new Request(url,{method:verb}),uid,resource,id,body:payload,now:()=>at,requestId,intent}),...history];
}
async function receipt(db,credential,scope,key,digest,authority,at,bit){
  const result=await readBatch(db,[writeGuard(db,credential,at,bit),scope.guard,stmt(db,'SELECT digest,authority,outcome_json FROM api_write_receipts WHERE grant_id=? AND user_id='+scope.subject+' AND request_key=? AND expires_at>?',credential.grant.id,...scope.args,key,at)]);
  const row=result[2].results[0];if(!row)return null;if(row.outcome_json&&JSON.parse(row.outcome_json).erased)apiFail(409,'intent_erased');if(row.digest!==digest||row.authority!==authority)apiFail(409,'idempotency_conflict');
  if(!row.outcome_json)apiFail(503,'receipt_unavailable');return JSON.parse(row.outcome_json);
}
export function createApiWriter({enabled=API_REQUEST_CORE_ENABLED,now=Date.now,mutate,admit=admitKeyRequest,authorizeOperation,lookupCurrent,combinationEnabled=COMBINATION_ENABLED}={}){
  return async(request,env)=>{
    const at=now(),requestId=crypto.randomUUID();let admission=null,db=null,operation=null,r=null;
    const reply=(value,status=200)=>new Response(JSON.stringify({api_version:'1',generated_at:iso(at),request_id:requestId,...value,usage:admission?.body.usage??usageBody(null)}),{status,headers:{...(admission?.headers??usageHeaders(null,at)),'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
    try{
      const url=new URL(request.url),host=request.headers.get('Host');
      if(!enabled||url.hostname!=='api.peakfade.com'||url.protocol!=='https:'||url.port||host!==null&&host!=='api.peakfade.com')apiFail(404,'not_found');
      if(!url.pathname.startsWith('/v1/'))apiFail(404,'not_found');
      if(!['POST','PUT','DELETE'].includes(request.method))apiFail(405,'method_not_allowed');
      if(['Cookie','X-API-Key','Proxy-Authorization','X-Peakfade-Context','Cf-Access-Jwt-Assertion','Cf-Access-Client-Id','Cf-Access-Client-Secret'].some(k=>request.headers.has(k)))apiFail(401,'conflicting_credentials');
      if(request.headers.has('Origin')&&request.headers.get('Origin')!==url.origin)apiFail(403,'cross_origin_denied');
      db=env.DB?.withSession?env.DB.withSession('first-primary'):env.DB;if(!db)apiFail(503,'storage_unavailable');
      admission=await admit({db,request,now:()=>at});
      if(admission.status!==200)return reply({...admission.body,error:typeof admission.body.error==='string'?{code:admission.body.error}:admission.body.error},admission.status);
      // App parity: refuse before reading the body or any record.
      if(admission.consent_current!==true)apiFail(403,'consent_required',{message:API_CONSENT_MESSAGE});
      if(url.href.length>2048||Number(request.headers.get('Content-Length')??0)>WRITE_LIMITS.bytes)apiFail(413,'request_too_large');
      let path;try{path=decodeURIComponent(url.pathname);}catch{apiFail(400,'invalid_path');}
      if(url.search||path.includes('//')||path.includes('\\')||/%2f|%5c/i.test(url.pathname))apiFail(400,'invalid_path');
      r=route(path,request.method);const raw=await requestBody(request,r.resource==='metric-preferences',r.resource==='imports'?64*1024:WRITE_LIMITS.bytes),{expected_version,...body}=raw;
      const key=request.headers.get('Idempotency-Key')??(r.resource==='imports'?iso(at)+':'+crypto.randomUUID():null),issued=idempotencyTime(key,at),digest=await requestDigest(request,{body:raw,if_match:request.headers.get('If-Match')});
      const {credential}=admission,scope=subjectScope(db,credential,r.context);
      const metaResult=await readBatch(db,[scope.guard,scope.metadata]),metadata=metaResult[1].results[0];if(!metadata)apiFail(404,'context_unavailable');
      let batch=null;
      if(Object.hasOwn(body,'records')){
        fields(body,['records']);if(r.resource!=='records'||request.method!=='POST'||!entryKinds.includes(r.kind)||!Array.isArray(body.records)||!body.records.length||body.records.length>WRITE_LIMITS.records)apiFail(400,'invalid_batch');
        batch=body.records;if(batch.some(v=>!v||typeof v!=='object'||Array.isArray(v)||r.kind==='check-ins'&&v.mode!=='manual'))apiFail(400,'invalid_batch');
      }
      const input=batch?.[0]??body,facts=await factsFor(db,metadata.user_id,r,input,at,combinationEnabled);operation=operationFor(request,path,r,input,facts);
      if(authorizeOperation)await authorizeOperation({db,credential,operation,at});
      if(!allowed(credential,operation,metadata))apiFail(403,'insufficient_permission');
      const authority=authorityKey(credential,metadata),codec=await cursorCodec(env.API_CURSOR_SECRET);
      const finish=async(outcome,replayed)=>reply({...outcome,replayed,expected_version:await writeVersion(codec,credential,{...metadata,revision:outcome.revision},outcome.at),context:publicContext(metadata,credential.grant)});
      const previous=await receipt(db,credential,scope,key,digest,authority,at,operation.bit);if(previous)return finish(previous,true);
      const header=request.headers.get('If-Match'),token=header?.replace(/^"|"$/g,'')??expected_version;
      if(header&&expected_version&&token!==expected_version)apiFail(400,'conflicting_versions');
      const conditional=r.resource!=='imports'&&(request.method!=='POST'||['occurrences','waiting-doses','archives'].includes(r.resource)||r.resource==='dose-actions'&&body.action==='link_supplies'||facts.resultEmpty);
      if(conditional&&!token)apiFail(428,'version_required');
      if(token){
        const value=await codec.open(token);
        if(!['write','answer'].includes(value.type)||value.grant!==credential.grant.id||value.version!==credential.grant.version||value.context!==r.context||value.epoch!==metadata.epoch||value.revision!==metadata.revision||value.link_version!==metadata.link_version||value.permission_version!==metadata.permission_version||!Number.isFinite(value.expires)||value.expires<=at||value.type==='answer'&&value.id!==r.id)apiFail(409,'state_changed');
      }
      if(!mutate)apiFail(503,'mutation_unavailable');
      const statements=[],report={};let metricResult=null;
      const daily=['imports','metrics','metric-preferences'].includes(r.resource)||r.kind==='metrics';
      if(daily){metricResult=await prepareMetrics({db,uid:metadata.user_id,r,method:request.method,body,at,requestId,credential});statements.push(...metricResult.statements);}
      for(const value of daily?[]:batch??[body]){
        const itemFacts=batch?await factsFor(db,metadata.user_id,r,value,at,combinationEnabled):facts;
        const itemOp=operationFor(request,path,r,value,itemFacts);if(itemOp.bit!==operation.bit||!allowed(credential,itemOp,metadata))apiFail(403,'insufficient_permission');
        statements.push(...await prepareOne({db,mutate,uid:metadata.user_id,r,method:request.method,body:value,facts:itemFacts,at,requestId,report,combinationEnabled}));
      }
      const uid=metadata.user_id,claim=stmt(db,'INSERT INTO api_write_receipts(grant_id,user_id,request_key,digest,context,authority,expires_at) VALUES(?,?,?,?,?,?,?)',credential.grant.id,uid,key,digest,r.context,authority,issued+WRITE_LIMITS.receipt_ms);
      const auditContext=stmt(db,'INSERT INTO api_write_context(user_id,request_id,actor_id,grant_id,label,link_ref,occurred_at,action) VALUES(?,?,?,?,?,?,?,?)',uid,requestId,credential.grant.actor_id,credential.grant.id,credential.grant.name.slice(0,60),r.context==='self'?null:r.context.slice(6),at,r.resource==='archives'?'archived':null);
      const outcome=stmt(db,`UPDATE api_write_receipts SET outcome_json=json_object('saved',json('true'),'deleted',json(?),'at',?,'revision',(SELECT revision FROM api_subject_state WHERE user_id=?),
        'entities',json((SELECT json_group_array(json_object('kind',CASE WHEN entity_kind='metric-values' THEN 'metrics' ELSE entity_kind END,'id',entity_id)) FROM (SELECT DISTINCT entity_kind,entity_id FROM api_health_audit WHERE user_id=? AND request_id=?))),
        'change_ids',json((SELECT json_group_array(id) FROM api_health_audit WHERE user_id=? AND request_id=?))) WHERE grant_id=? AND user_id=? AND request_key=?`,JSON.stringify(operation.bit==='delete'),at,uid,uid,requestId,uid,requestId,credential.grant.id,uid,key);
      try{
        const committed=await db.batch([writeGuard(db,credential,at,operation.bit),scope.guard,revisionGuard(db,scope,metadata),claim,auditContext,...statements,outcome,
          ...(metricResult?[stmt(db,"UPDATE api_write_receipts SET outcome_json=json_set(outcome_json,'$.metrics',json(?),'$.source_id',?) WHERE grant_id=? AND user_id=? AND request_key=?",JSON.stringify(metricResult.counts),metricResult.source_id,credential.grant.id,uid,key)]:[]),
          // 390a: additive; every plan update names the moves and skips it could not carry (often none).
          ...(report.removed_overrides?[stmt(db,"UPDATE api_write_receipts SET outcome_json=json_set(outcome_json,'$.removed_overrides',json(?)) WHERE grant_id=? AND user_id=? AND request_key=?",JSON.stringify(report.removed_overrides),credential.grant.id,uid,key)]:[]),
          // dose-medicine-1: additive; only a dose update that removed a link has these two fields.
          ...(report.unlinked_occurrence_id?[stmt(db,"UPDATE api_write_receipts SET outcome_json=json_set(outcome_json,'$.unlinked_occurrence_id',?,'$.unlinked_note',?) WHERE grant_id=? AND user_id=? AND request_key=?",report.unlinked_occurrence_id,UNLINKED_NOTE,credential.grant.id,uid,key)]:[]),
          stmt(db,'DELETE FROM api_write_context WHERE user_id=? AND request_id=?',uid,requestId),
          ...(r.resource==='settings'?[stmt(db,'SELECT r.*,s.time_format FROM api_rate_accounts r JOIN settings s ON s.user_id=r.actor_id WHERE r.actor_id=?',credential.grant.actor_id)]:[])]);
        if(r.resource==='settings'){const rate=committed.at(-1).results[0];
          // The same transaction has committed this account's new zone. OAuth's
          // receipt guard must use it, while retaining the token/version checks.
          if(credential.type==='oauth')credential.grant.timezone=rate.day_timezone;
          admission={...admission,body:{...admission.body,usage:usageBody(rate)},headers:usageHeaders(rate,at)};}
      }catch(error){
        // Read back only: a concurrent identical transaction may have won.
        const replay=await receipt(db,credential,scope,key,digest,authority,at,operation.bit);if(replay)return finish(replay,true);
        if(/malformed JSON|UNIQUE|FOREIGN KEY|already linked|integer overflow/.test(String(error)))apiFail(409,'state_changed');throw error;
      }
      const saved=await receipt(db,credential,scope,key,digest,authority,at,operation.bit);if(!saved)apiFail(503,'receipt_unavailable');return finish(saved,false);
    }catch(error){
      if(error instanceof ApiError){
        if(error.status===409&&admission?.credential&&db){
          try{const live=lookupCurrent?await lookupCurrent(db,admission.credential,at):await lookupKey(db,parseKey(request),at);if(!live)error=new ApiError(401,'invalid_credential');
            else if(operation&&!(operation.bit==='delete'?live.grant.can_delete:live.grant.can_write))error=new ApiError(403,'insufficient_permission');
            else if(r){const current=await subjectScope(db,live,r.context).metadata.first();if(!current)error=new ApiError(404,'context_unavailable');else if(operation&&!allowed(live,operation,current))error=new ApiError(403,'insufficient_permission');}}
          catch(recheck){logUnexpected(recheck,{request,where:'api_write_recheck',requestId});/* Keep the value-free conflict; do not retry a mutation. */}
        }
        return reply({error:{code:error.code,...(typeof error.extra?.message==='string'?{message:error.extra.message}:{}),request_id:requestId}},error.status);
      }
      if(error instanceof HttpError && error.code==='demo_restricted')
        return reply({error:{code:error.code,message:error.message,request_id:requestId}},error.status);
      if(error instanceof HttpError)return reply({error:{code:error.status===404?'record_unavailable':error.status===409?'state_changed':'invalid_value',request_id:requestId}},error.status===400?422:error.status);
      logUnexpected(error,{request,where:'api_write',requestId});
      return reply({error:{code:'write_unavailable',request_id:requestId}},503);
    }
  };
}
