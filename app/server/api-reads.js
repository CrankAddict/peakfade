import { API_REQUEST_CORE_ENABLED,admitKeyRequest } from './api-core.js';
import { usageBody,usageHeaders } from './api-usage.js';
import { classifyOperation } from './api-policy.js';
import { lookupKey,parseKey } from './api-keys.js';
import { stmt } from './api-access-db.js';
import { cursorCodec,cursorBase,bindCursor,PAGE_LIFETIME } from './api-cursors.js';
import { ApiError,apiFail,iso } from './api-errors.js';
import { readBatch,readCredentialGuard,manifestStatement,subjectScope,revisionGuard,publicContext,sameAuthority } from './api-read-auth.js';
import { readChanges,changesCursor } from './api-feed.js';
import { dependencies,dependencyModel,recordQuery,cleanRecord,recordPosition,keyOrder,readRange,pageData,waitingModel,earlyModel,earlyFields,plannedModel,READ_LIMITS,RECORDS,SECTION_ORDER } from './api-read-data.js';
import { addDays,localDate,validDate,occurrence,withLinkedHistory } from '../public/lib/planner.js';
import { dayBoundary,nextDate } from './api-days.js';
import { readApiExport } from './api-read-export.js';
import { createApiWriter,writeVersion } from './api-writes.js';
import { METRICS } from '../public/lib/daily-metrics.js';
import { componentsOf } from '../public/lib/composition.js';
import { insightPage,compactWaiting,compactBytes } from './mcp-compact.js';
import { garminAccess } from './garmin/core.js';
import { API_CONSENT_MESSAGE } from './consent.js';
import { logUnexpected } from './error-log.js';
import { COMBINATION_ENABLED, penTotal } from './combination.js';
import { apiDoses,apiSupplies,apiCatalog,isCombination } from './api-doses.js';
import { presentAmount } from './dose-units.js';

export const API_HOST='api.peakfade.com';
const enc=new TextEncoder();
const byteSize=value=>enc.encode(JSON.stringify(value)).length;
const allowedQuery={R0:[],R1:['date','context_days','cursor'],R2:['from','to','timezone','view','cursor'],R3:['cursor'],R3a:['cursor'],R4:['cursor'],R5:['from','to','timezone','cursor'],R6:['cursor']};
function response(body,status,headers,at){return new Response(JSON.stringify({api_version:'1',generated_at:iso(at),...body}),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});}
function errorBody(error,requestId){return {error:{code:error.code,message:error.code.replaceAll('_',' '),request_id:requestId,...error.extra}};}
export function createApiReader({enabled=API_REQUEST_CORE_ENABLED,now=Date.now,mutate,admit=admitKeyRequest,authorizeOperation,lookupCurrent,pageBytes=null,compact=null,garminEnabled=false,chartRead=null,combinationEnabled=COMBINATION_ENABLED}={}){
  const writer=createApiWriter({enabled,now,mutate,admit,authorizeOperation,lookupCurrent,combinationEnabled});
  return async function apiReader(request,env){
    if(request.method!=='GET')return writer(request,env);
    const at=now(),requestId=crypto.randomUUID();let admission=null,authority=null;
    const reply=(body,status=200)=>response({request_id:requestId,...body,usage:admission?.body.usage??usageBody(null)},status,admission?.headers??usageHeaders(null,at),at);
    try{
      const url=new URL(request.url),host=request.headers.get('Host');
      if(!enabled||url.hostname!==API_HOST||url.protocol!=='https:'||url.port||host!==null&&host!==API_HOST)apiFail(404,'not_found');
      if(url.href.length>40000||request.headers.get('Content-Length')&&request.headers.get('Content-Length')!=='0')apiFail(413,'request_too_large');
      if(!url.pathname.startsWith('/v1/'))apiFail(404,'not_found');
      if(request.method!=='GET')apiFail(405,'method_not_allowed');
      if(['Cookie','X-API-Key','Proxy-Authorization','X-Peakfade-Context','Cf-Access-Jwt-Assertion','Cf-Access-Client-Id','Cf-Access-Client-Secret'].some(name=>request.headers.has(name)))apiFail(401,'conflicting_credentials');
      if(request.headers.has('Origin')&&request.headers.get('Origin')!==url.origin)apiFail(403,'cross_origin_denied');
      // Select the primary before admission; every later read uses this session.
      const db=env.DB?.withSession?env.DB.withSession('first-primary'):env.DB;
      if(!db)apiFail(503,'storage_unavailable');
      admission=await admit({db,request,now:()=>at});
      if(admission.status!==200){
        const error=typeof admission.body.error==='string'?{code:admission.body.error,message:admission.body.error.replaceAll('_',' ')}:admission.body.error;
        return reply({...admission.body,error:{...error,request_id:requestId}},admission.status);
      }
      // App parity: the acting account (key or connection owner) needs current consent.
      if(admission.consent_current!==true)apiFail(403,'consent_required',{message:API_CONSENT_MESSAGE});
      let path;try{path=decodeURIComponent(url.pathname);}catch{apiFail(400,'invalid_path');}
      if(path.includes('//')||path.includes('\\')||url.pathname.match(/%2f|%5c/i))apiFail(404,'not_found');
      const operation=classifyOperation({method:'GET',path});
      if(!operation.id.startsWith('R'))apiFail(404,'not_found');
      const queryKeys=operation.id==='R0'&&pageBytes?['cursor']:operation.id==='R5'&&operation.kind==='metrics'?[...allowedQuery.R5,'source_id','metric']:allowedQuery[operation.id];
      if([...url.searchParams.keys()].some(k=>!queryKeys.includes(k)||url.searchParams.getAll(k).length!==1))apiFail(400,'invalid_query');
      const credential=admission.credential;
      authority={db,credential,operation};
      if(authorizeOperation)await authorizeOperation({db,credential,operation,at});
      if(operation.id==='R0'){
        const result=await readBatch(db,[readCredentialGuard(db,credential,at,'any'),manifestStatement(db,credential)]);
        if(result[1].results.length>100)apiFail(503,'context_limit');
        const versions=credential.grant.can_write||credential.grant.can_delete;
        const codec=versions||pageBytes?await cursorCodec(env.API_CURSOR_SECRET):null;
        const contexts=await Promise.all(result[1].results.map(async r=>({...publicContext(r,credential.grant),...(versions?{expected_version:await writeVersion(codec,credential,r,at)}:{})})));
        if(!pageBytes)return reply({data:{contexts},complete:true,next_cursor:null});
        const signature=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(result[1].results))))).map(n=>n.toString(16).padStart(2,'0')).join('');
        const token=url.searchParams.get('cursor'),cursor=token?bindCursor(await codec.open(token),{credential,type:'contexts-page',at,combinationEnabled}):null;
        if(cursor&&cursor.signature!==signature)apiFail(409,'context_set_changed');
        const start=cursor?.offset??0,page=[];let size=0;
        for(const row of contexts.slice(start)){const n=byteSize(row);if(page.length&&size+n>pageBytes)break;page.push(row);size+=n;}
        const more=start+page.length<contexts.length,next_cursor=more?await codec.seal({...cursorBase(credential,'contexts-page',at,PAGE_LIFETIME,combinationEnabled),signature,offset:start+page.length}):null;
        return reply({data:{contexts:page},complete:!more,next_cursor,partial_page:more,...(size>pageBytes?{oversized_items:[{section:'contexts',id:page[0].context,bytes:size}]}:{})});
      }
      if(!credential.grant.can_read)apiFail(403,'insufficient_permission');
      const codec=await cursorCodec(env.API_CURSOR_SECRET),token=url.searchParams.get('cursor');
      if(['R3','R3a'].includes(operation.id))return reply(await readChanges({db,credential,codec,at,context:operation.id==='R3'?operation.context:null,token,pageBytes,compact,combinationEnabled}));
      const scope=subjectScope(db,credential,operation.context),pre=await readBatch(db,[readCredentialGuard(db,credential,at),scope.guard,scope.metadata]);
      // Garmin data only for the person's own key or connection with its "Share
      // Garmin data" switch on; never for coach contexts, and hidden while off.
      // The grant version in the credential guard makes a switch change atomic.
      Object.assign(scope,garminAccess({enabled:garminEnabled,context:operation.context,grant:credential.grant}));
      const metadata=pre[2].results[0];if(!metadata)apiFail(404,'context_unavailable');
      if(operation.context!=='self'&&operation.coach==='none')apiFail(403,'insufficient_permission');
      const suffix=path.split('/').slice(4),route=suffix.join('/'),query=[...url.searchParams].filter(([key])=>key!=='cursor').sort().map(pair=>pair.join('=')).join('&')+(compact?'|compact-v1:'+JSON.stringify(compact):'');
      const cursor=token?bindCursor(await codec.open(token),{credential,type:'page',at,combinationEnabled}):null;
      if(cursor&&(cursor.context!==operation.context||cursor.route!==route||cursor.query!==query))apiFail(400,'cursor_scope');
      if(cursor&&(cursor.epoch!==metadata.epoch||cursor.revision!==metadata.revision))apiFail(409,'dataset_changed');
      if(cursor&&!sameAuthority(cursor,metadata))apiFail(409,'context_set_changed');
      const base=cursor??{...cursorBase(credential,'page',at,PAGE_LIFETIME,combinationEnabled),context:operation.context,route,query,epoch:metadata.epoch,revision:metadata.revision,
        link_version:metadata.link_version,permission_version:metadata.permission_version,sample_at:at};
      const guards=[readCredentialGuard(db,credential,at),scope.guard,revisionGuard(db,scope,base),scope.metadata];
      if(chartRead&&operation.id==='R2')return reply(await chartRead({db,scope,guards,metadata,at,params:url.searchParams,credential,operation}));
      let refreshAt=at;
      const finish=async(payload,next=null)=>{
        if(!compact&&payload.data?.waiting_doses)for(const row of [...payload.data.waiting_doses,...(payload.data.early_matches??[])])row.answer_version=await codec.seal({...base,type:'answer',id:row.id});
        if(!pageBytes&&byteSize(payload)>READ_LIMITS.bytes-32768)apiFail(503,'computation_limit',{section:'response_bytes'});
        const next_cursor=next?await codec.seal({...base,...next}):null;
        return reply({context:publicContext(metadata,credential.grant),subject_revision:metadata.revision,...(!compact||credential.grant.can_write||credential.grant.can_delete?{expected_version:await writeVersion(codec,credential,metadata,at)}:{}),timezone:metadata.timezone,...payload,next_cursor,complete:next===null,...(pageBytes?{partial_page:next!==null}:{}),
          changes_cursor:await changesCursor(codec,credential,metadata,at,refreshAt,combinationEnabled),derived_refresh_at:iso(refreshAt)});
      };
      const compactOptions=compact?{...compact,zone:metadata.timezone,write:!!(credential.grant.can_write||credential.grant.can_delete),revision:metadata.revision,...(combinationEnabled?{combination:true}:{})}:null;
      if(operation.id==='R6')return finish(...await readApiExport({db,scope,guards,metadata,credential,format:suffix[1],cursor:base,continuation:cursor,at,pageBytes,compact:compactOptions,combinationEnabled}));
      if(operation.id==='R5'&&RECORDS[suffix[1]]){
        const kind=suffix[1],id=suffix[2]??null;
        const ranged=url.searchParams.has('from')||url.searchParams.has('to'),range=ranged?readRange(url.searchParams,metadata,base.sample_at,'R2'):{};
        if(id&&token)apiFail(400,'invalid_query');
        const source=url.searchParams.get('source_id'),metric=url.searchParams.get('metric');
        if(metric!==null&&!METRICS.includes(metric)||source!==null&&(!source||source.length>100))apiFail(400,'invalid_query');
        const q=recordQuery(db,scope,kind,{...range,zone:range.timezone,id,after:cursor?.after,source,metric,combinationEnabled});
        // dose-api-1: a dose states its basis and components while the switch is on, sized as returned; so does a supply that
        // names a medicine (dose-pens-1, step 10). dose-enable-1b: a pen supply's total is rounded before its components take
        // it (combination.js penTotal); cleanRecord below rounds it with the switch off too.
        const result=await readBatch(db,[...guards,q.statement]),rows=kind==='doses'?apiDoses(result[4].results,combinationEnabled):kind==='supplies'&&combinationEnabled?apiSupplies(result[4].results.map(row=>presentAmount(penTotal(row))),true):result[4].results;
        if(id&&!rows.length)apiFail(404,'record_unavailable');
        const kept=[];let size=0;
        for(const row of rows){const n=byteSize(row);if(kept.length===READ_LIMITS.records||size+n>READ_LIMITS.bytes-65536)break;kept.push(row);size+=n;}
        const more=rows.length>kept.length;if(more&&!kept.length)apiFail(503,'computation_limit');
        return finish({data:id?cleanRecord(kept[0]):kept.map(cleanRecord)},more?{after:recordPosition(kept.at(-1))}:null);
      }
      const deps=dependencies(db,scope,{owner:operation.context==='self',insights:['R1','R2'].includes(operation.id),history:operation.id!=='R5',
        displaySettings:operation.id==='R5'&&suffix[1]==='settings',combinationEnabled});
      let range=readRange(url.searchParams,metadata,base.sample_at,operation.id==='R1'?'R1':'R2');
      const fullRange={...range};range={...range,from:cursor?.chunk_from??range.from};
      range.to=[fullRange.to,addDays(range.from,READ_LIMITS.days-1)].sort()[0];
      if(compact&&cursor?.compact_after)range.to=range.from;
      const queries=[];
      if(['R1','R2'].includes(operation.id))for(const kind of ['supplies','doses','weights','side-effects','check-ins']){
        const section=kind.replaceAll('-','_'),after=compact?cursor?.compact_after?.[section]??null:cursor?.section===section?cursor.after:null;
        // Keep the same source records available for derived day references
        // on MCP section pages. The cursor filters returned rows below.
        if(!pageBytes&&cursor?.section&&SECTION_ORDER.indexOf(section)<SECTION_ORDER.indexOf(cursor.section))continue;
        queries.push({...recordQuery(db,scope,kind,{from:range.from,to:range.to,zone:range.timezone,after,combinationEnabled}),section});
        if(pageBytes&&!compact&&after)queries.push({...recordQuery(db,scope,kind,{from:range.from,to:range.to,zone:range.timezone,combinationEnabled}),section,reference:true});
      }
      const result=await readBatch(db,[...guards,...deps.map(q=>q.statement),...queries.map(q=>q.statement)]);
      const model=apiCatalog(dependencyModel(deps,result.slice(4,4+deps.length)),combinationEnabled);model.revision=metadata.revision;
      refreshAt=Math.min(base.sample_at+3600000,dayBoundary(nextDate(localDate(base.sample_at,metadata.timezone)),metadata.timezone),
        ...plannedModel(model,base.sample_at+1,base.sample_at+3600000).filter(o=>o.status==='planned'&&!o.clock_gap).map(o=>o.at));
      if(operation.id==='R4'){
        const data=apiDoses(waitingModel(model,base.sample_at),combinationEnabled),early=apiDoses(earlyModel(model,base.sample_at),combinationEnabled);
        if(!compact)for(const row of [...data,...early])row.answer_version=await codec.seal({...base,type:'answer',id:row.id});
        if(data.length+early.length+model.sites.length>READ_LIMITS.records)apiFail(503,'computation_limit',{section:'waiting_doses'});
        // early-dose-1: next to the waiting doses, and only when a logged dose matches a planned dose before its time.
        const emptyPage=rows=>({data:[],...earlyFields(rows),...(rows?.length?{early_matches:[]}:{}),sites:[]});
        if(compact){
          const values=compactWaiting(data,model.sites,compactOptions,early),all=[...values.data.map(row=>({section:'data',row})),...(values.early_matches??[]).map(row=>({section:'early_matches',row})),...(values.sites??[]).map(row=>({section:'sites',row}))];
          const start=cursor?.waiting_offset??0,page=emptyPage(values.early_matches);let count=0;
          for(const {section,row} of all.slice(start)){page[section].push(row);if(count&&compactBytes(page)>pageBytes){page[section].pop();break;}count++;}
          const bytes=compactBytes(page);return finish({...page,...(bytes>pageBytes?{oversized_items:[{section:'waiting_doses',bytes}]}:{})},start+count<all.length?{waiting_offset:start+count}:null);
        }
        if(pageBytes){
          const values=[...data.map(row=>({section:'data',row})),...early.map(row=>({section:'early_matches',row})),...model.sites.map(row=>({section:'sites',row}))];
          const start=cursor?.waiting_offset??0,page=emptyPage(early),oversized_items=[];let size=0,count=0;
          for(const {section,row} of values.slice(start)){
            const n=byteSize(row);if(count&&size+n>pageBytes)break;
            page[section].push(row);size+=n;count++;
            if(n>pageBytes)oversized_items.push({section,id:row.id,bytes:n});
          }
          return finish({...page,...(oversized_items.length?{oversized_items}:{})},start+count<values.length?{waiting_offset:start+count}:null);
        }
        return finish({data,...earlyFields(early),sites:model.sites});
      }
      if(operation.id==='R5'){
        const kind=suffix[1],id=suffix[2];let data;
        if(kind==='medications')data={substances:model.substances,choices:model.choices};
        if(kind==='plans')data=apiDoses(model.plans,combinationEnabled);
        if(kind==='occurrences'){
          if(id){
            const match=/^([^:]{1,100}):(\d{4}-\d{2}-\d{2})$/.exec(id),plan=match&&validDate(match[2])&&withLinkedHistory(model.plans,model.occurrence_overrides).find(p=>p.id===match[1]);
            const item=plan&&occurrence(plan,match[2],model.occurrence_overrides);
            data=item?[{...item,site_id:plan.jab_site_id,notes:plan.jab_notes}]:[];
          }else data=plannedModel(model,dayBoundary(range.from,range.timezone),dayBoundary(nextDate(range.to),range.timezone)-1);
          data=apiDoses(data,combinationEnabled);
        }
        if(kind==='phase-texts')data=model.phase_text_overrides;
        if(kind==='settings')data=model.settings;
        if(kind==='reminders')data={preferences:model.raw.reminder_preferences,plans:model.raw.reminder_plan_settings};
        if(data===undefined)apiFail(404,'not_found');
        if(id){
          if(kind==='phase-texts')data=model.substances.some(r=>r.id===id)?data.filter(r=>r.substance_key===id):undefined;
          // dose-api-1: with the switch on, a combination product's id (glemway, cagrisema) reads its choice.
          else data=Array.isArray(data)?data.find(r=>r.id===id):kind==='medications'?model.substances.find(r=>r.id===id)??(combinationEnabled&&isCombination(id)?model.choices.find(r=>r.id===id):undefined):undefined;
          if(data===undefined)apiFail(404,'record_unavailable');
        }
        let next=null;
        if(!Array.isArray(data)&&Object.values(data).reduce((n,v)=>n+(Array.isArray(v)?v.length:0),0)>READ_LIMITS.records)apiFail(503,'computation_limit');
        if(!id&&Array.isArray(data)){
          data.sort(keyOrder);if(cursor?.after)data=data.filter(row=>keyOrder(row,{api_sort_time:cursor.after.time,id:cursor.after.id})>0);
          const page=[];let size=0;for(const row of data){const n=byteSize(row);if(page.length===READ_LIMITS.records||size+n>READ_LIMITS.bytes-65536)break;page.push(row);size+=n;}
          if(page.length<data.length){if(!page.length)apiFail(503,'computation_limit');next={chunk_from:range.from,after:recordPosition(page.at(-1))};}data=page;
        }
        if(!next&&!id&&kind==='occurrences'&&range.to<fullRange.to)next={chunk_from:addDays(range.to,1),after:null};
        return finish({data},next);
      }
      const rows=Object.fromEntries(queries.flatMap((q,i)=>q.reference?[]:[[q.section,result[4+deps.length+i].results]]));
      const referenceRows=Object.fromEntries(queries.flatMap((q,i)=>q.reference?[[q.section,result[4+deps.length+i].results]]:[]));
      if(compact){
        // A SQL window may end inside a dense day. Preserve that day's source
        // keysets and explicitly continue it, never skip the remaining rows.
        const dayOf=row=>row.local_date??(row.date_only?row.entry_date:null)??(row.occurred_at?localDate(Date.parse(row.occurred_at),range.timezone):range.from);
        const limited=Object.entries(rows).filter(([,values])=>values.length>READ_LIMITS.records);
        const split=limited.length?limited.map(([,values])=>dayOf(values[READ_LIMITS.records])).sort()[0]:null;
        if(split&&split<range.to)range.to=split;
        const visible=Object.fromEntries(Object.entries(rows).map(([section,values])=>[section,values.slice(0,READ_LIMITS.records).filter(row=>dayOf(row)<=range.to)]));
        // AI output 1: estimate explanations go on the first page of the read
        // that carries estimates: the first page, or a later period page when no
        // logged dose precedes it (so no earlier day had an estimate).
        const continued=!!cursor?.compact_after,known=new Set(model.substances.map(m=>m.id)),start=dayBoundary(range.from,range.timezone);
        const explained=!!cursor&&(operation.id==='R1'||continued||model.jabs.some(j=>{const t=Date.parse(j.occurred_at);return componentsOf(model,j).some(id=>known.has(id))&&t<start&&t<=base.sample_at;}));
        const source=pageData(model,range,base.sample_at,visible,{snapshot:operation.id==='R1',deferDays:true,combinationEnabled}),page=insightPage(source,{...compactOptions,continued,first_page:!cursor,explain_estimates:!explained},pageBytes);
        const last=page.data.days.at(-1)?.day;let next=null;
        if(last===split){
          const compact_after=Object.fromEntries(Object.entries(visible).map(([section,values])=>[section,values.length?recordPosition(values.at(-1)):cursor?.compact_after?.[section]??null]));
          next={chunk_from:last,compact_after};page.data.days.at(-1).day_complete=false;
        }else if(page.kept<source.dayCount||range.to<fullRange.to)next={chunk_from:addDays(last,1),compact_after:null};
        if(cursor?.compact_after&&page.data.days.length)page.data.days[0].continued=true;
        // Sized as this_page_only; the shorter whole_period never exceeds the page.
        if(!cursor&&!next)page.data.counts.scope='whole_period';
        const {kept,...payload}=page;return finish({...payload,timezone:range.timezone,range:{from:fullRange.from,to:fullRange.to}},next);
      }
      const data=pageData(model,range,base.sample_at,{...rows,...referenceRows},{snapshot:operation.id==='R1',combinationEnabled});
      for(const section of Object.keys(referenceRows))data[section]=rows[section];
      let count=0,size=byteSize({...data,...Object.fromEntries(SECTION_ORDER.map(s=>[s,[]]))}),next=null;
      const completeness={},oversized_items=[];
      if(pageBytes)for(const [section,value] of Object.entries(data)){
        if(!SECTION_ORDER.includes(section)&&byteSize(value)>pageBytes)oversized_items.push({section,bytes:byteSize(value)});
      }
      for(const section of SECTION_ORDER){
        const values=(data[section]??[]).sort(keyOrder);data[section]=[];
        let lastPosition=cursor?.section===section?cursor.after:null;
        if(cursor?.section&&SECTION_ORDER.indexOf(section)<SECTION_ORDER.indexOf(cursor.section)){completeness[section]={complete:true,in_previous_page:true};continue;}
        for(const row of values){
          const pos=recordPosition(row);
          if(cursor?.section===section&&cursor.after&&(pageBytes||!queries.some(q=>q.section===section))&&
            (pos.time<cursor.after.time||pos.time===cursor.after.time&&pos.id<=cursor.after.id))continue;
          // Answer tokens are part of the actual item, not free page overhead.
          if(pageBytes&&section==='waiting_doses')row.answer_version=await codec.seal({...base,type:'answer',id:row.id});
          const n=byteSize(row),limit=pageBytes??READ_LIMITS.bytes-65536;
          if(next||count>=READ_LIMITS.records||size+n>limit&&(!pageBytes||count>0)){
            if(!next)next={chunk_from:range.from,section,after:lastPosition};
            break;
          }
          data[section].push(cleanRecord(row));lastPosition=pos;count++;size+=n;
          if(pageBytes&&n>pageBytes)oversized_items.push({section,id:row.id??row.day,bytes:n});
        }
        completeness[section]={from:range.from,to:range.to,complete:next===null};
      }
      if(next&&!count)apiFail(503,'computation_limit');
      if(next||cursor?.section)for(const day of data.days){day.day_complete=false;day.references_scope='this_page';}
      if(!next&&range.to<fullRange.to)next={chunk_from:addDays(range.to,1),section:null,after:null};
      data.completeness=completeness;data.requested_range=fullRange;
      return finish({data,...(oversized_items.length?{oversized_items}:{})},next);
    }catch(error){
      if(!(error instanceof ApiError))logUnexpected(error,{request,where:'api_read',requestId});
      let known=error instanceof ApiError?error:new ApiError(503,'storage_unavailable');
      if(known.code==='dataset_changed'&&authority){
        // Failed transactional assertions are deliberately value-free. Resolve
        // the public error from fresh authority only, never replay data reads.
        try{
          const current=lookupCurrent?await lookupCurrent(authority.db,authority.credential,at):await lookupKey(authority.db,parseKey(request),at);
          if(!current)known=new ApiError(401,'invalid_credential');
          else if(authority.operation.id==='R0'?![current.grant.can_read,current.grant.can_write,current.grant.can_delete].some(Boolean):!current.grant.can_read)known=new ApiError(403,'insufficient_permission');
          else if(current.grant.version!==authority.credential.grant.version)known=new ApiError(409,'context_set_changed');
          else if(authority.operation.context){
            const rows=(await manifestStatement(authority.db,current).all()).results;
            if(!rows.some(r=>r.context===authority.operation.context))known=new ApiError(404,'context_unavailable');
          }
        }catch(recheck){logUnexpected(recheck,{request,where:'api_read_recheck',requestId});known=new ApiError(503,'storage_unavailable');}
      }
      return reply(errorBody(known,requestId),known.status);
    }
  };
}
