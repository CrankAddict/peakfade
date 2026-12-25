// The dispatcher's single classification source. Stored facts, never supplied
// role/owner/custom flags, distinguish mixed operations, including planning.
export const OPERATION_CLASSES=Object.freeze({
  subject_read: {owner:true,watch:true,planning:true,key:['read']},
  self_read: {owner:true,watch:false,planning:false,key:['read']},
  owner_write: {owner:true,watch:false,planning:false,key:['write']},
  plan_write: {owner:true,watch:false,planning:true,key:['write']},
  custom_medication_write: {owner:true,watch:false,planning:true,key:['write']},
  taxonomy_add: {owner:true,watch:false,planning:true,key:['write']},
  single_delete: {owner:true,watch:false,planning:false,key:['delete']},
  bulk_delete: {owner:true,watch:false,planning:false,key:[]},
  account: {owner:true,watch:false,planning:false,key:[]},
  coach_management: {owner:true,watch:false,planning:false,key:[]},
  session: {owner:true,watch:false,planning:false,key:[]},
  static: {owner:true,watch:false,planning:false,key:[]},
});
const rows=[];
const dueSource=c=>c.source==='due-card';
function route(id,method,path,operationClass,variant='default',when=()=>true,implemented=true) {
  // Preserve each existing handler's rejected-method status without dispatching
  // an unclassified operation or provisioning an account just to reject it.
  const methodError=['bootstrap','setup','settings','jabs','sites','medications'].includes(path.split('/')[2])?404:405;
  rows.push(Object.freeze({id,method,path,operationClass,variant,when,implemented,methodError}));
}
const basic=(id,method,path,cls)=>route(id,method,path,cls);
const item=(id,resource,read=true,write=true,remove=true)=>{
  if(read){basic(id+'.list','GET',`/api/${resource}`,'subject_read');basic(id+'.get','GET',`/api/${resource}/:id`,'subject_read');}
  if(write){basic(id+'.create','POST',`/api/${resource}`,'owner_write');basic(id+'.edit','PUT',`/api/${resource}/:id`,'owner_write');}
  if(remove)basic(id+'.delete','DELETE',`/api/${resource}/:id`,'single_delete');
};
for(const action of ['request-code','verify-code','sign-out'])basic('auth.'+action,'POST','/api/auth/'+action,'session');
basic('bootstrap','GET','/api/bootstrap','subject_read');
basic('consent.read','GET','/api/consent','account');
basic('consent.accept','POST','/api/consent','account');
basic('setup','POST','/api/setup','account');
basic('settings.read','GET','/api/settings','subject_read');
basic('settings.write','PUT','/api/settings','account');
// Round 4 part 3: the saved language, read and written by the account owner only (Settings > General, round 5).
basic('language.read','GET','/api/language','self_read');
basic('language.write','PUT','/api/language','account');
basic('account-email.read','GET','/api/account-email','self_read');
basic('access-grants.read','GET','/api/access-grants','account');
basic('access-grants.create','POST','/api/access-grants','account');
basic('access-grants.update','PUT','/api/access-grants/:id','account');
basic('access-grants.remove','DELETE','/api/access-grants/:id','account');
basic('access-grants.replace','POST','/api/access-grants/:id','account');
basic('metric-preferences.write','PUT','/api/metric-preferences/:id','owner_write');
// Garmin (owner only; 404 while GARMIN_ENABLED is false).
basic('garmin.read','GET','/api/garmin','account');
for(const action of ['connect','disconnect','delete-data'])basic('garmin.'+action,'POST','/api/garmin/'+action,'account');
basic('garmin-cycles.delete','DELETE','/api/garmin-cycles/:id','account');
// Intervals.icu (owner only; 404 while INTERVALS_ENABLED is false).
basic('intervals.read','GET','/api/intervals','account');
for(const action of ['connect','disconnect','delete-data'])basic('intervals.'+action,'POST','/api/intervals/'+action,'account');
basic('daily-metrics.create','POST','/api/daily-metrics','owner_write');
basic('daily-metrics.edit','PUT','/api/daily-metrics/:id','owner_write');
basic('daily-metrics.delete','DELETE','/api/daily-metrics/:id','single_delete');
basic('measurements.read','GET','/api/measurements','subject_read');
basic('account-email.change','POST','/api/account-email/change','account');
basic('account-email.backup','POST','/api/account-email/backup','account');
basic('account-email.undo','POST','/api/account-undo','session');
basic('reminders.read','GET','/api/reminders','self_read');
basic('reminders.write','PUT','/api/reminders','owner_write');
basic('plan-reminders.write','PUT','/api/plan-reminders/:id','owner_write');
basic('push-subscriptions.create','POST','/api/push-subscriptions','owner_write');
basic('push-subscriptions.delete','DELETE','/api/push-subscriptions/:id','owner_write');
item('jabs','jabs');item('weights','weights');item('side-effects','side-effects');item('vials','vials');
basic('check-ins.list','GET','/api/check-ins','subject_read');
basic('check-ins.get','GET','/api/check-ins/:id','subject_read');
route('check-ins.quick','POST','/api/check-ins','owner_write','quick',c=>c.body?.mode==='quick');
route('check-ins.manual','POST','/api/check-ins','owner_write','manual',c=>c.body?.mode!=='quick');
basic('check-ins.edit','PUT','/api/check-ins/:id','owner_write');
basic('check-ins.delete','DELETE','/api/check-ins/:id','owner_write');
for(const resource of ['feelings','appetite']){
  basic(resource+'.list','GET',`/api/${resource}`,'subject_read');
  basic(resource+'.get','GET',`/api/${resource}/:id`,'subject_read');
  for(const method of ['POST','PUT','DELETE'])for(const suffix of ['', '/:id']){
    if(method==='PUT'&&suffix)continue;
    basic(resource+'.retired-'+method+suffix,method,`/api/${resource}${suffix}`,'owner_write');
  }
}
basic('feelings.save','PUT','/api/feelings/:id','owner_write');
// Null can clear one field without deleting the row. Resolve the resulting
// pair using stored values for omitted fields; missing facts must fail closed.
function appetiteOutcome({body={},facts={}}) {
  const keys=['hunger','cravings'];
  if(!keys.some(k=>Object.hasOwn(body??{},k)))return 'save';
  if(keys.some(k=>body[k]!=null))return 'save';
  if(keys.some(k=>!Object.hasOwn(body,k))&&!Object.hasOwn(facts,'appetite'))return null;
  return keys.every(k=>(Object.hasOwn(body,k)?body[k]:facts.appetite?.[k])==null)?'delete':'save';
}
for(const action of ['save','delete'])route('appetite.'+action,'PUT','/api/appetite/:id',action==='delete'?'single_delete':'owner_write',action,c=>appetiteOutcome(c)===action);
for(const resource of ['sites','effects']){
  basic(resource+'.list','GET',`/api/${resource}`,'subject_read');
  if(resource==='effects')basic(resource+'.get','GET','/api/effects/:id','subject_read');
  const namesOnly=({body={}})=>Object.keys(body).length===1&&Object.hasOwn(body,'name');
  route(resource+'.add-name','POST',`/api/${resource}`,'taxonomy_add','name_only',namesOnly);
  route(resource+'.create-settings','POST',`/api/${resource}`,'owner_write','with_settings',c=>!namesOnly(c));
  route(resource+'.archive','PUT',`/api/${resource}/:id`,'single_delete','archive',c=>c.body?.active===0);
  route(resource+'.edit','PUT',`/api/${resource}/:id`,'owner_write','edit_or_unarchive',c=>c.body?.active!==0);
  basic(resource+'.delete','DELETE',`/api/${resource}/:id`,'single_delete');
}
basic('medications.list','GET','/api/medications','subject_read');
basic('medications.create','POST','/api/medications','custom_medication_write');
for(const [kind,cls] of [['built_in','owner_write'],['custom','custom_medication_write']]){
  route('medications.edit-'+kind,'PUT','/api/medications/:id',cls,kind,c=>c.facts?.medicationKind===kind);
  route('medications.delete-'+kind,'DELETE','/api/medications/:id','single_delete',kind,c=>c.facts?.medicationKind===kind);
}
for(const [method,suffix,cls] of [['GET','','subject_read'],['GET','/:id','subject_read'],['POST','','plan_write'],['DELETE','/:id','single_delete']])basic(`plans.${method}${suffix}`,method,'/api/plans'+suffix,cls);
route('plans.PUT/:id','PUT','/api/plans/:id','plan_write','revision',c=>c.body?.action===undefined);
route('plans.end','PUT','/api/plans/:id','plan_write','end',c=>c.body?.action==='end');
route('plans.note','PUT','/api/plans/:id','plan_write','note',c=>c.body?.action==='note');
basic('occurrences.list','GET','/api/occurrences','subject_read');
basic('occurrences.get','GET','/api/occurrences/:id','subject_read');
basic('occurrences.log','POST','/api/occurrences/:id','owner_write');
route('occurrences.note','PUT','/api/occurrences/:id','plan_write','note',c=>!dueSource(c)&&c.body?.action==='note');
for(const action of ['move','skip'])route('occurrences.'+action,'PUT','/api/occurrences/:id','plan_write',action,c=>!dueSource(c)&&c.body?.action===action);
route('occurrences.reset','PUT','/api/occurrences/:id','plan_write','reset_moved_or_skipped',c=>!dueSource(c)&&c.body?.action==='reset'&&['moved','skipped'].includes(c.facts?.occurrenceState));
route('occurrences.reset-other','PUT','/api/occurrences/:id','owner_write','reset_other',c=>!dueSource(c)&&c.body?.action==='reset'&&['planned','done'].includes(c.facts?.occurrenceState));
for(const action of ['link','unlink','keep'])route('occurrences.'+action,'PUT','/api/occurrences/:id','owner_write',action,c=>c.body?.action===action);
route('occurrences.due-answer','PUT','/api/occurrences/:id','owner_write','due_card',c=>dueSource(c)&&!['link','unlink','keep'].includes(c.body?.action));
basic('phase-texts.list','GET','/api/phase-texts','subject_read');
basic('phase-texts.get','GET','/api/phase-texts/:id','subject_read');
basic('phase-texts.edit','PUT','/api/phase-texts/:id','owner_write');
basic('phase-texts.reset','DELETE','/api/phase-texts/:id','single_delete');
// Even the future-only and combined branches stay unavailable to coaches.
for(const flow of ['log','log_and_plan','plan'])route('add-jab.'+flow,'POST','/api/add-jab','owner_write',flow,c=>c.facts?.jabFlow===flow);
basic('link-jabs','POST','/api/link-jabs','owner_write');
for(const name of ['data.json','jabs.csv','weights.csv','side-effects.csv','feelings.csv','supplies.csv','appetite.csv','check-ins.csv','daily-metrics.csv'])basic('export.'+name,'GET','/api/export/'+name,'self_read');
basic('export.coach-notes.csv','GET','/api/export/coach-notes.csv','self_read');
basic('delete-entries','POST','/api/delete-entries','bulk_delete');
basic('delete-account','POST','/api/delete-account','account');
basic('support.create','POST','/api/support','account');
basic('support.retry','POST','/api/support/:id','account');
for(const [method,path] of [
  ['GET','coaches'],['POST','coach-invites'],['PUT','coach-invites/:id'],['DELETE','coach-invites/:id'],
  ['POST','coach-invite-send/:id'],['GET','coach-inbox'],['POST','coach-accept/:id'],['POST','coach-decline/:id'],
  ['PUT','coach-links/:id'],['DELETE','coach-links/:id'],['GET','following'],['PUT','following/:id'],['DELETE','following/:id'],
  ['GET','coach-context'],['GET','coach-changes'],
])route(`declared.${method}.${path}`,method,'/api/'+path,['coach-context','coach-changes'].includes(path)?'subject_read':'coach_management');
basic('login.document','GET','/login','session');
route('static.assets','*','/*','static');
export const OPERATION_INVENTORY=Object.freeze(rows);

export function operationCandidates({method,path},inventory=OPERATION_INVENTORY) {
  // Match today's dispatcher's segment normalization, including trailing '/'.
  const pathname=path.split('?')[0],parts=pathname.split('/').filter(Boolean);
  return inventory.filter(row=>row.path==='/*'?!pathname.startsWith('/api/')&&!(pathname==='/login'&&method==='GET'):
    (row.path.startsWith('/api/auth/')||row.path==='/login')?(!method||row.method===method)&&row.path===pathname:
    (!method||row.method===method)&&row.path.split('/').filter(Boolean).length===parts.length&&
    row.path.split('/').filter(Boolean).every((part,i)=>part===':id'||part===parts[i]));
}
export function matchingOperations(request,inventory=OPERATION_INVENTORY) {
  return operationCandidates(request,inventory).filter(row=>row.when(request));
}
export function classifyOperation(request,inventory=OPERATION_INVENTORY) {
  const matches=matchingOperations(request,inventory);
  if(matches.length!==1)throw new Error(matches.length?'Ambiguous operation.':'Unclassified operation or missing authoritative facts.');
  return matches[0];
}
export function inventorySummary() {
  return Object.fromEntries(Object.keys(OPERATION_CLASSES).map(cls=>[cls,{
    implemented:rows.filter(r=>r.operationClass===cls&&r.implemented).length,
    declared:rows.filter(r=>r.operationClass===cls&&!r.implemented).length,
  }]));
}
