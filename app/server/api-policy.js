import { stmt, accessBatch } from './api-access-db.js';
import { credentialGuard } from './api-keys.js';
// Future external operations only. This inventory does not register routes.
const routeFamilies={
  R0:['GET /v1/contexts'],R1:['GET snapshot'],R2:['GET period'],R3:['GET changes'],R3a:['GET /v1/changes'],R4:['GET waiting-doses'],
  R5:['GET records/{kind}','GET records/{kind}/{id}'],R6:['GET exports/{format}'],
  W1:['POST records/{kind}','PUT records/{kind}/{id}'],W2:['PUT settings'],W3:['PUT reminders','PUT plan-reminders/{id}'],
  W4:['POST dose-actions'],W5:['POST occurrences/{id}/actions'],W6:['POST waiting-doses/{id}/answer'],W7:['PUT imports/daily'],W8:['PUT metric-preferences/main'],
  D1:['DELETE records/{kind}/{id}'],D2:['DELETE metrics/{source_id}/{metric}/{date}'],D3:['POST archives/{kind}/{id}'],Z:['DENY all other operations'],
};
export const API_OPERATIONS=Object.freeze(Object.fromEntries([
  ['R0','any','metadata'],['R1','read','shared'],['R2','read','shared'],['R3','read','shared'],['R3a','read','shared'],
  ['R4','read','shared'],['R5','read','shared'],['R6','read','shared'],
  ['W1','write','records'],['W2','write','none'],['W3','write','none'],['W4','write','none'],
  ['W5','write','occurrence'],['W6','write','none'],['W7','write','none'],['W8','write','none'],
  ['D1','delete','none'],['D2','delete','none'],['D3','delete','none'],['Z',null,'none'],
].map(([id,bit,coach])=>[id,Object.freeze({id,bit,coach,routes:Object.freeze(routeFamilies[id])})])));
const READ_KINDS=['doses','weights','side-effects','check-ins','supplies','sites','effects','medications','plans','occurrences','phase-texts','settings','reminders','metrics'];
const WRITE_KINDS=['doses','weights','side-effects','check-ins','supplies','sites','effects','medications','plans','phase-texts','metrics'];
const DELETE_KINDS=WRITE_KINDS.filter(k=>k!=='metrics');
export function classifyApiOperation({method,path,body={},facts={}}) {
  const deny={...API_OPERATIONS.Z};
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>['user_id','owner_id','actor_id','email','context','subject','source'].includes(k)))return deny;
  if(method==='GET'&&path==='/v1/contexts')return {...API_OPERATIONS.R0};
  if(method==='GET'&&path==='/v1/changes')return {...API_OPERATIONS.R3a};
  const match=/^\/v1\/subjects\/(self|coach:[0-9a-f-]{36})\/(.+)$/.exec(path??'');if(!match)return deny;
  const [resource,kind,id,extra]=match[2].split('/');if(extra)return deny;
  const op=(key,more={})=>({...API_OPERATIONS[key],context:match[1],...more});
  if(method==='GET') {
    if(!kind&&['snapshot','period','changes','waiting-doses'].includes(resource))return op({snapshot:'R1',period:'R2',changes:'R3','waiting-doses':'R4'}[resource]);
    if(resource==='records'&&READ_KINDS.includes(kind))return op('R5',{kind,coach:kind==='reminders'?'none':'shared'});
    if(resource==='exports'&&!id&&['json','jabs.csv','weights.csv','side-effects.csv','feelings.csv','supplies.csv','appetite.csv','check-ins.csv','daily-metrics.csv'].includes(kind))return op('R6');
    return deny;
  }
  if(resource==='records'&&kind) {
    if(method==='DELETE'&&id&&DELETE_KINDS.includes(kind))return kind==='medications'&&facts.medicationKind!=='custom'?deny:op('D1',{kind});
    if((method==='POST'&&!id||method==='PUT'&&id)&&WRITE_KINDS.includes(kind)) {
      // Deletion aliases cannot inherit Write from an HTTP verb.
      if(body.active===0||body.active===false||Object.hasOwn(body,'delete')||Object.hasOwn(body,'action'))return deny;
      if(kind==='check-ins'&&facts.resultEmpty===undefined)return deny;
      if(kind==='check-ins'&&facts.resultEmpty)return op('D1',{kind});
      if(kind==='medications'&&method==='PUT'&&!['custom','built_in'].includes(facts.medicationKind))return deny;
      let coach='none';
      if(kind==='plans')coach='planning';
      if(kind==='medications'&&(method==='POST'||facts.medicationKind==='custom'))coach='planning';
      if(['sites','effects'].includes(kind)&&method==='POST'&&Object.keys(body).length===1&&typeof body.name==='string')coach='planning';
      return op('W1',{kind,coach});
    }
  }
  if(method==='PUT'&&resource==='settings'&&!kind&&Object.keys(body).every(k=>['timezone','time_format','theme','weight_unit','height_cm','goal_weight_kg','weight_change_start'].includes(k)))return op('W2');
  if(method==='PUT'&&(resource==='reminders'&&!kind||resource==='plan-reminders'&&kind&&!id))return op('W3');
  if(method==='POST'&&resource==='dose-actions'&&!kind&&['log','plan','log_and_plan','link_supplies'].includes(body.action))return op('W4');
  if(method==='POST'&&resource==='occurrences'&&kind&&id==='actions'&&['move','skip','reset','link','unlink','log'].includes(body.action)) {
    if(facts.logged===undefined||facts.state===undefined)return deny;
    const planning=!facts.logged&&(['move','skip'].includes(body.action)||body.action==='reset'&&['moved','skipped'].includes(facts.state));
    return op('W5',{coach:planning?'planning':'none'});
  }
  if(method==='POST'&&resource==='waiting-doses'&&kind&&id==='answer'&&['taken','not_taken','not_this_one'].includes(body.action))return op('W6');
  if(method==='PUT'&&resource==='imports'&&kind==='daily'&&!id)return op('W7');
  // 140a: one main source for all measurements.
  if(method==='PUT'&&resource==='metric-preferences'&&kind==='main'&&!id)return op('W8');
  // A metric delete has four suffix segments, handled separately below.
  if(method==='POST'&&resource==='archives'&&['sites','effects','medication-model','phase-text'].includes(kind)&&id)return op('D3');
  return deny;
}
export function classifyOperation(request) {
  if(request.method==='DELETE'&&/^\/v1\/subjects\/(self|coach:[0-9a-f-]{36})\/metrics\/[^/]+\/(weight|sleep_hours|hrv|resting_hr)\/\d{4}-\d{2}-\d{2}$/.test(request.path??'')&&Object.keys(request.body??{}).length===0)
    return {...API_OPERATIONS.D2,context:request.path.split('/')[3]};
  return classifyApiOperation(request);
}
export function resolveRights(grant,operation,{selected=false,link=null}={}) {
  if(!operation?.bit||!Object.hasOwn(API_OPERATIONS,operation.id)||operation.bit!==API_OPERATIONS[operation.id].bit||!selected)return false;
  const bits={read:!!grant.can_read,write:!!grant.can_write,delete:!!grant.can_delete};
  if(!(operation.bit==='any'?Object.values(bits).some(Boolean):bits[operation.bit]))return false;
  if(!link)return true;
  if(!link.allow_api||link.coach_id!==grant.actor_id)return false;
  return ['shared','metadata'].includes(operation.coach)||operation.coach==='planning'&&!!link.can_plan;
}
export async function authorizeApiOperation(db,credential,operation,context,at) {
  if(!operation?.bit)return {allowed:false,status:403};
  const results=await accessBatch(db,[credentialGuard(db,credential,at),stmt(db,`SELECT a.context,l.id,l.owner_id,l.coach_id,l.can_plan,COALESCE(p.allow_api,0) AS allow_api
    FROM api_grant_subjects a JOIN api_grants g ON g.id=a.grant_id
    LEFT JOIN coach_links l ON l.id=a.coach_link_id LEFT JOIN users u ON u.user_id=l.owner_id
    LEFT JOIN coach_api_permissions p ON p.link_id=l.id WHERE a.grant_id=? AND a.context=?
    AND (a.context='self' OR (l.coach_id=g.actor_id AND u.user_id IS NOT NULL AND p.allow_api=1))
    ${credential.type==='oauth'?'AND EXISTS(SELECT 1 FROM api_oauth_people ceiling WHERE ceiling.grant_id=a.grant_id AND ceiling.context=a.context)':''}`,credential.grant.id,context)]);
  const row=results[1].results[0];if(!row)return {allowed:false,status:404};
  const allowed=resolveRights(credential.grant,operation,{selected:true,link:context==='self'?null:row});
  return {allowed,status:allowed?200:403,...(allowed?{subject_id:context==='self'?credential.grant.actor_id:row.owner_id}: {})};
}
