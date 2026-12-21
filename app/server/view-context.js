import { HttpError } from './auth.js';
import { operationCandidates, classifyOperation, OPERATION_CLASSES } from './operation-inventory.js';
import { plannerState } from './planner-api.js';
import { occurrence } from '../public/lib/planner.js';
import { COMBINATION_ENABLED, released } from './combination.js';

// 95c: with its final period, the app's coach.context.noAccess, which the app now says by this code.
export const unavailable = () => { throw Object.assign(new HttpError(404,'Access is no longer available.'),{code:'COACH_CONTEXT_UNAVAILABLE'}); };
export const denied = () => { throw Object.assign(new HttpError(403,'This action is not available while viewing shared data.'),{code:'COACH_ACTION_DENIED'}); };
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const selectors=new Set(['context','view_context','subject','subject_id','owner','owner_id','user_id','actor_id','coach_id','link_id']);
function hasSelector(value) {
  if(!value||typeof value!=='object')return false;
  return Object.entries(value).some(([key,v])=>selectors.has(key.toLowerCase())||hasSelector(v));
}
export function selectedContext(request,body) {
  // Fetch Headers combines duplicate values with commas, including two selfs.
  const header=request.headers.get('X-Peakfade-Context');
  const source=request.headers.get('X-Peakfade-Source');
  if(source!==null&&source!=='due-card')fail(400,'Unknown action source.','unknown_source');
  if([...new URL(request.url).searchParams.keys()].some(key=>selectors.has(key.toLowerCase()))||hasSelector(body)){
    if(header===null||header==='self')fail(400,'Context selectors belong only in X-Peakfade-Context.','context_selectors');
    unavailable();
  }
  if(header===null||header==='self')return {id:'self',link:null};
  const match=/^coach:([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/.exec(header);
  if(!match)unavailable();
  return {id:header,link:match[1]};
}
export function routeCandidates(request) {
  const path=new URL(request.url).pathname,rows=operationCandidates({method:request.method,path}).filter(r=>r.implemented);
  if(!rows.length){const status=operationCandidates({path}).find(r=>r.implemented)?.methodError??404;fail(status,status===405?'Method not allowed.':'Not found.',status===405?'method_not_allowed':'not_found');}
  return rows;
}
export function authContext(request,body) {
  const context=selectedContext(request,body);
  // Session endpoints never look up a link or a subject, even for a valid UUID.
  if(context.link)denied();
  routeCandidates(request);
  return classifyOperation({method:request.method,path:new URL(request.url).pathname,body});
}
export async function classifySelf({request,db,uid,body,now,combinationEnabled=COMBINATION_ENABLED}) {
  const path=new URL(request.url).pathname,parts=path.split('/').filter(Boolean),resource=parts[1],id=parts[2],facts={};
  const candidates=routeCandidates(request);
  if(request.headers.get('X-Peakfade-Source')==='due-card'&&resource==='occurrences'&&request.method==='PUT')return classifyOperation({method:request.method,path,body,source:'due-card'});
  if(candidates.length>1){
    // An unreleased substance is not a built-in model while the switch is off (combination.js).
    if(resource==='medications')facts.medicationKind=released(id,combinationEnabled)&&await stmt(db,'SELECT id FROM substances WHERE id=?',id).first()?'built_in':'custom';
    if(resource==='appetite')facts.appetite=uid?await stmt(db,'SELECT hunger,cravings FROM daily_appetite WHERE user_id=? AND local_date=?',uid,id).first():null;
    if(resource==='add-jab')facts.jabFlow=Date.parse(body?.jab?.occurred_at)>now()?'plan':body?.repeat_days?'log_and_plan':'log';
    if(resource==='occurrences'&&body?.action==='reset'){
      const state=await plannerState(db,uid),match=/^([^:]+):(\d{4}-\d{2}-\d{2})$/.exec(id??'');
      const plan=match&&state.plans.find(p=>p.id===match[1]),item=plan&&occurrence(plan,match[2],state.occurrence_overrides);
      if(!item)fail(404,'Occurrence not found.','occurrence_not_found');
      facts.occurrenceState=item.status==='planned'&&item.moved?'moved':item.status;
    }
  }
  try{return classifyOperation({method:request.method,path,body,facts,source:request.headers.get('X-Peakfade-Source')});}
  catch{fail(400,'Unknown or invalid operation.','unknown_operation');}
}

// Every coach batch uses this same actor/link/owner join. The owner is derived
// in SQL, not accepted from a request or a cached/preflight relationship row.
export function coachScope(db,{link},email,authenticatedUid) {
  const sql='FROM coach_links l JOIN users a ON a.user_id=l.coach_id JOIN users o ON o.user_id=l.owner_id WHERE l.id=? AND a.email=?'+(authenticatedUid?' AND a.user_id=?':'');
  const args=[link,email,...(authenticatedUid?[authenticatedUid]:[])];
  return {
    subject:`(SELECT l.owner_id ${sql})`,args,
    guard:stmt(db,`SELECT CASE WHEN EXISTS(SELECT 1 ${sql}) THEN 1 ELSE json('COACH_CONTEXT_UNAVAILABLE') END`,...args),
    metadata:stmt(db,`SELECT l.id,l.shared_name,l.picker_code,l.can_plan,l.version,
      (SELECT coach_rename FROM coach_link_preferences WHERE link_id=l.id) AS coach_rename,
      COALESCE((SELECT revision FROM coach_subject_versions WHERE user_id=l.owner_id),0) AS subject_revision ${sql}`,...args),
  };
}
export async function contextBatch(db,scope,queries=[]) {
  try{return await db.batch([scope.guard,scope.metadata,...queries]);}
  catch(error){if(/malformed JSON|COACH_CONTEXT_UNAVAILABLE/.test(error.message))unavailable();throw error;}
}
export function viewContext(row,checkedAt) {
  if(!row)unavailable();
  return {id:'coach:'+row.id,shared_name:row.shared_name,coach_rename:row.coach_rename,picker_code:row.picker_code,
    role:row.can_plan?'planning':'watch',link_version:row.version,subject_revision:row.subject_revision,checked_at:checkedAt};
}
export async function authorizeCoach({request,db,context,email,authenticatedUid,now,body,combinationEnabled=COMBINATION_ENABLED}) {
  const candidates=routeCandidates(request),scope=coachScope(db,context,email,authenticatedUid);
  // Role permissions come only from the operation inventory. Resolve mixed
  // variants from subject-scoped authoritative facts before dispatch.
  if(candidates.some(row=>row.operationClass!=='subject_read')){
    const result=await contextBatch(db,scope,[stmt(db,`SELECT user_id FROM users WHERE user_id=${scope.subject}`,...scope.args),stmt(db,'SELECT user_id FROM users WHERE email=?'+(authenticatedUid?' AND user_id=?':''),email,...(authenticatedUid?[authenticatedUid]:[]))]);
    const metadata=result[1].results[0],uid=result[2].results[0].user_id,actorId=result[3].results[0].user_id;
    if(!metadata.can_plan||!candidates.some(row=>OPERATION_CLASSES[row.operationClass].planning))denied();
    const operation=await classifySelf({request,db,uid,body,now,combinationEnabled});
    if(!OPERATION_CLASSES[operation.operationClass].planning)denied();
    return {scope,operation,uid,actorId,metadata,checkedAt:now()};
  }
  const operation=classifyOperation({method:request.method,path:new URL(request.url).pathname});
  return {scope,operation,checkedAt:now()};
}
