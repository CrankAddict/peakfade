import { english } from './i18n/translator.js';
export const LEASE_MS=30000, CHECK_MS=15000, HIDDEN_MAX_MS=15*60*1000;
// i18n-3-9: the two refusals a person can meet are the catalog's (coach.context.*), in the translator passed as
// i18n; without one they are English. "The selected view changed." is never shown: every caller drops an error
// marked stale.
export const staleError=()=>Object.assign(new Error('The selected view changed.'),{stale:true});
export function validContext(value,id) {
  return value?.id===id&&typeof value.shared_name==='string'&&typeof value.picker_code==='string'&&
    ['watch','planning'].includes(value.role)&&Number.isSafeInteger(value.link_version)&&value.link_version>0&&
    Number.isSafeInteger(value.subject_revision)&&value.subject_revision>=0&&Number.isFinite(value.checked_at);
}
// No DOM, storage or URLs. A tab owns its context and monotonic display lease.
export function createViewContext({api,clear,cover,uncover,changed=()=>{},load,confirmDiscard=()=>true,hasDraft=()=>false,
  clock=()=>performance.now(),timer=setTimeout,cancel=clearTimeout,Abort=globalThis.AbortController,i18n:{t}=english}) {
  let selected='self',generation=0,state='self',metadata=null,deadline=0,writes=0,hidden=false,leaseSuspended=false;
  let hiddenDeadline=0,hiddenTimer,leaseTimer,checkTimer,check=null,checkSequence=0;const reads=new Set();
  const current=g=>g===generation;
  const stopTimers=()=>{cancel(leaseTimer);cancel(checkTimer);};
  function abortReads(){for(const controller of reads)controller.abort();reads.clear();check=null;checkSequence++;}
  function reset(nextState){generation++;stopTimers();cancel(hiddenTimer);hiddenDeadline=0;abortReads();metadata=null;deadline=0;leaseSuspended=false;state=nextState;clear();changed();}
  function unavailable(error){if(selected==='self'&&state!=='loading')return;reset(error?.code==='COACH_CONTEXT_UNAVAILABLE'?'unavailable':writes&&!error?.code&&error?.status!==401?'unknown':'connect');}
  function schedule(){
    stopTimers();if(hidden||leaseSuspended)return;const g=generation,expires=deadline;
    leaseTimer=timer(()=>{if(current(g)&&selected!=='self'&&!hidden&&!leaseSuspended&&deadline===expires)unavailable();},Math.max(0,deadline-clock()));
    if(state==='ready')checkTimer=timer(()=>{if(current(g))recheck(false);},CHECK_MS);
  }
  async function request(path,method='GET',body,{valid=()=>true,source}={}){
    const g=generation,context=selected,write=method!=='GET';
    if(write&&context!=='self'&&(metadata?.role!=='planning'||state!=='ready'||hidden||clock()>=deadline||writes))throw Object.assign(new Error(t('coach.context.notAvailable')),{status:403,code:'COACH_ACTION_DENIED'});
    const expected=metadata,requestId=write&&context!=='self'?globalThis.crypto.randomUUID():null;
    const writeHeaders={...(source?{'X-Peakfade-Source':source}:{}),...(requestId?{'X-Peakfade-Request':requestId,'X-Peakfade-Link-Version':String(expected.link_version),'X-Peakfade-Revision':String(expected.subject_revision)}:{})};
    if(write){writes++;if(requestId){checkSequence++;check=null;}changed();}
    const controller=Abort?new Abort():null;if(controller&&!write)reads.add(controller);
    const timeout=context!=='self'?timer(()=>{controller?.abort();if(current(g)&&valid())unavailable();},LEASE_MS):null;
    try{
      let result;
      try{result=await api(path,method,body,{context,signal:controller?.signal,isCurrent:()=>current(g)&&valid(),writeHeaders});}
      catch(error){
        // A lost response never causes a write retry. Resolve only by reading
        // this request's receipt in the same still-authorized context.
        if(requestId&&!error.status&&!error.stale&&current(g)){
          const receipt=await api('coach-changes?request_id='+requestId,'GET',undefined,{context,isCurrent:()=>current(g)&&valid()}).catch(()=>null);
          if(!current(g))throw staleError();
          const event=receipt?.events?.find(e=>e.request_id===requestId);
          if(event)result={saved:true,id:event.entity_id,request_id:requestId,view_context:receipt.view_context};
          else{unavailable();throw staleError();}
        }else throw error;
      }
      if(!current(g)||!valid())throw staleError();
      if(context!=='self'&&!validContext(result?.view_context,context))throw Object.assign(new Error(t('coach.context.noAccess')),{code:'COACH_CONTEXT_UNAVAILABLE'});
      if(requestId){
        const next=result.view_context;
        if(['id','link_version','role','shared_name','coach_rename','picker_code'].some(k=>next[k]!==expected[k])){unavailable();throw staleError();}
        metadata=next;
      }
      return result;
    }catch(error){
      if(!current(g)||!valid())throw staleError();
      if(context!=='self'&&(error.code==='COACH_CONTEXT_UNAVAILABLE'||error.code==='COACH_STATE_CHANGED'||error.status===401))unavailable(error);
      throw error;
    }finally{if(timeout!==null)cancel(timeout);if(controller)reads.delete(controller);if(write){writes--;if(context!=='self'&&current(g)&&state==='ready')schedule();changed();}}
  }
  async function select(next,{confirmed=false}={}){
    if(writes||next===selected&&state==='ready')return false;
    if(next!=='self'&&!/^coach:[0-9a-f-]{36}$/.test(next))return false;
    const g=generation;
    if(!confirmed&&hasDraft()&&!await confirmDiscard(next))return false;
    if(!current(g)||writes)return false;
    selected=next;reset('loading');
    await load();return true;
  }
  function accept(next,started){
    if(selected==='self'){state='self';changed();return true;}
    if(hidden||!Number.isFinite(started)||!Number.isFinite(clock())||!validContext(next.view_context,selected)||clock()-started>=LEASE_MS){unavailable();return false;}
    metadata=next.view_context;deadline=started+LEASE_MS;state='ready';schedule();changed();return true;
  }
  async function recheck(resume=true){
    if(selected==='self'||!metadata||hidden||writes)return;
    if(!Number.isFinite(clock())||leaseSuspended&&clock()>=hiddenDeadline||!leaseSuspended&&clock()>=deadline){unavailable();return;}
    if(resume){state='covered';checkSequence++;check=null;cover(true);changed();}
    if(check)return check;
    const g=generation,sequence=++checkSequence,expected=metadata,started=clock();
    const pending=(async()=>{
      try{
        const response=await request('coach-context','GET',undefined,{valid:()=>sequence===checkSequence});if(!current(g)||sequence!==checkSequence)return;
        const next=response.view_context;
        if(!Number.isFinite(clock())||leaseSuspended&&clock()>=hiddenDeadline||clock()-started>=LEASE_MS||next.link_version!==expected.link_version||next.subject_revision!==expected.subject_revision||next.shared_name!==expected.shared_name||next.coach_rename!==expected.coach_rename||next.picker_code!==expected.picker_code||next.role!==expected.role){unavailable();return;}
        metadata=next;deadline=started+LEASE_MS;leaseSuspended=false;cancel(hiddenTimer);hiddenDeadline=0;
        if(!hidden){state='ready';uncover();}
        schedule();changed();
      }catch(error){if(current(g)&&sequence===checkSequence)unavailable(error);}
      finally{if(current(g)&&sequence===checkSequence)check=null;}
    })();check=pending;return pending;
  }
  return {
    get selected(){return selected;},get generation(){return generation;},get state(){return state;},get metadata(){return metadata;},
    get busy(){return writes>0;},get followed(){return selected!=='self';},get interactive(){return !hidden&&(selected==='self'?state==='self':state==='ready'&&clock()<deadline);},
    current,request,select,accept,recheck,unavailable,
    hidden(value){hidden=value;if(selected==='self')return;if(value&&metadata){
      if(!Number.isFinite(clock())){unavailable();return;}
      if(!leaseSuspended){hiddenDeadline=clock()+HIDDEN_MAX_MS;const g=generation;hiddenTimer=timer(()=>{if(current(g)&&leaseSuspended)unavailable();},HIDDEN_MAX_MS);}
      state='covered';leaseSuspended=true;checkSequence++;check=null;stopTimers();cover(false);changed();
    }else if(!value)recheck(true);},
    suspend(){if(selected!=='self')unavailable();},
    invalidate(){if(selected!=='self')unavailable();},
    dispose(){generation++;stopTimers();cancel(hiddenTimer);hiddenDeadline=0;abortReads();metadata=null;},
  };
}
