import { escapeHTML as e } from './chart.js';
import { formatTime,formatDay,formatClock } from './time.js';
import { shortZone } from './entry-time.js';

export const PLANNING_HELP = "Can plan doses, add or edit medications, add injection sites and side-effect types. Can't log entries or delete anything.";
export const role = row => row.can_plan ? 'Planning coach' : 'Watch only';
export const emailState = row => row.email_state==='sent'?'Email sent':row.email_state==='failed'||row.email_state==='pending'?'Email could not be sent':'Email delivery unconfirmed';
const date = (at,settings) => `${formatTime(at,settings)} ${shortZone(at,settings.timezone)}`;
const action = (name,id,text,primary=false) => `<button type="button"${primary?' class="primary"':''} data-coach-action="${name}" data-coach-id="${e(id)}">${text}</button>`;
function planning(value, immediate=false,id='') {
  return `<div class="weekday-choices"><label><input type="checkbox" name="can_plan"${value?' checked':''}${immediate?` data-coach-toggle="${e(id)}"`:''}> Allow the coach to create and edit</label></div>${immediate?'':`<p class="fine">${e(PLANNING_HELP)}</p>`}`;
}
function nameFields(row={}) {
  return `<label>Your name (The coach sees this)<input name="shared_name" required value="${e(row.shared_name??'')}" autocomplete="off"></label><label>Private coach nickname (Only you see this)<input name="private_label" value="${e(row.private_label??'')}" autocomplete="off"></label>`;
}
export function newCoachState() {
  return {loaded:false,invites:[],links:[],following:[],invitations:[],last_shared_name:'',error:'',notice:'',busy:false,draft:null,edit:null,confirm:null,request:null,uncertain:false,conflict:false,accepted:null,incomingFeedback:false,invitationNoticeVersion:0,loadFailed:false};
}
export async function refreshCoaches(state,api) {
  try{
    const [outgoing,inbox,following]=await Promise.all([api('coaches'),api('coach-inbox'),api('following')]);
    Object.assign(state,outgoing,inbox,following,{loaded:true,loadFailed:false});
  }catch(error){state.loadFailed=true;throw error;}
}
export function renderCoachSettings(state=newCoachState(),settings={timezone:'UTC',time_format:'24'},{now=Date.now(),apiEnabled=false}={}) {
  if(state.loading&&!state.loaded)return '<section class="panel coaching-group" id="coaching" aria-busy="true"><h2 id="coaching-title" tabindex="-1">Coaching</h2><p class="muted" role="status">Loading…</p></section>';
  const draft=state.draft??{email:'',shared_name:state.last_shared_name,private_label:'',can_plan:false};
  const row=(item,kind)=>{
    const pending=kind==='invite'&&item.state==='pending',active=kind==='link',expired=item.state==='expired';
    const editing=state.edit===item.id;
    return `<article class="coach-row"><h4>${e(item.email)}</h4><p>${e(active?role(item):expired?'Expired':item.state==='pending'?'Pending acceptance. App access may need approval.':item.state==='accepted'?'Accepted':item.state==='cancelled'?'Cancelled':'Declined')}</p>
      <p>Private coach nickname (Only you see this): ${e(item.private_label||'None')}<br>Your name (The coach sees this): ${e(item.shared_name)}${active?'':`<br>${e(role(item))}`}</p>
      ${kind==='invite'?`<p class="fine">${expired?'Expired':'Expires'}: ${e(date(item.expires_at,settings))}${expired?'':`<br>${emailState(item)}`}</p>`:''}
      ${pending||active?planning(item.can_plan,true,item.id):''}
      ${active&&apiEnabled?`<div class="weekday-choices"><label><input type="checkbox" data-coach-api-toggle="${e(item.id)}"${item.allow_api?' checked':''}> Allow API/AI access</label></div><p class="fine">${item.allow_api?'This coach can include your shared data in their own keys and AI connections, within their existing role.':'Peakfade app only. API/AI access is off.'}</p>`:''}
      ${editing?`<form data-coach-form="edit" data-coach-id="${e(item.id)}">${nameFields(item)}<div class="button-row"><button type="submit">Save names</button>${action('close-edit',item.id,'Cancel')}</div></form>`:''}
      <div class="button-row">${pending||active?action('edit',item.id,'Edit')+action('remove',item.id,active?'Remove':'Cancel'):''}${pending?action('resend',item.id,'Resend'):''}${expired?action('again',item.id,'Invite again'):''}</div></article>`;
  };
  return `<section class="panel coaching-group" id="coaching"><h2 id="coaching-title" tabindex="-1">Coaching</h2>${renderInvitations(state,settings,{feedback:state.incomingFeedback||state.loadFailed})}<section class="panel coach-section" id="coach-settings"><h3>Coach</h3><p>Coaches can see all your entries and notes. Peakfade never shows your email to coaches.</p>
    ${state.loaded&&!state.invites.length&&!state.links.length?'<p class="muted">You have no coaches yet.</p>':''}
    ${state.notice&&!state.incomingFeedback?`<p role="status">${e(state.notice)}</p>`:''}${state.busy&&!state.incomingFeedback?'<p role="status">Saving…</p>':''}
    ${state.uncertain&&!state.incomingFeedback?'<p class="notice">The result is unconfirmed. Reload relationships to check before making another change.</p>':''}
    ${(state.conflict||state.uncertain)&&!state.incomingFeedback?action('refresh','','Reload relationships'):''}
    <form data-coach-form="invite"><label>Coach email<input type="email" name="email" required autocomplete="off" value="${e(draft.email)}"></label>${nameFields(draft)}${planning(draft.can_plan)}${state.error&&!state.incomingFeedback&&!state.loadFailed?`<p class="form-error" role="alert">${e(state.error)}</p>`:''}<button type="submit" class="primary"${!state.loaded||state.busy||state.uncertain?' disabled':''}>Invite</button></form>
    ${state.confirm?`<section class="notice" role="region" aria-label="Confirm relationship action"><p>${e(state.confirm.text)}</p><div class="button-row">${action('confirm','','Confirm')}${action('cancel-confirm','','Go back')}</div></section>`:''}
    ${state.links.map(r=>row(r,'link')).join('')}${state.invites.map(r=>row(r,'invite')).join('')}
    ${apiEnabled&&state.links.length?'<p class="fine">API/AI access is off by default and does not add editing rights. Turning API/AI access off stops future requests after the change is saved. It does not remove copies already held by a coach or AI service. Peakfade stores your data in the EU; connected services may process or store copies elsewhere.</p>':''}
    ${apiEnabled&&state.access_events?.length?`<details${state.accessHistoryOpen?' open':''}><summary>Recent access changes</summary>${state.access_events.map(v=>`<p class="fine">${e(formatDay(v.occurred_at,settings,now))}, ${e(formatClock(v.occurred_at,settings))} · ${v.action==='coach_removed'?`${e(v.label)} · Coach removed`:v.after_json===null?`${e(v.label)} · Access details removed.`:`You ${JSON.parse(v.after_json).allow_api?'allowed':'withdrew'} API/AI access for ${e(v.label)}.`}</p>`).join('')}</details>`:''}</section>${renderFollowing(state)}</section>`;
}
export function renderFollowing(state) {
  if(!state.following.length)return '';
  return `<section class="panel"><h3>Following</h3>${state.following.map(row=>`<article class="coach-row"><h4>${e(row.coach_rename||row.shared_name)} · ${e(row.picker_code)}</h4>${row.coach_rename?`<p>Shared as ${e(row.shared_name)}</p>`:''}<p>${role(row)}</p><p class="fine">Only you see your rename.</p>
    ${state.edit===row.id?`<form data-coach-form="rename" data-coach-id="${e(row.id)}"><label>Rename (private)<input name="rename" value="${e(row.coach_rename??'')}" autocomplete="off"></label><p class="fine">Leave empty to use the shared name.</p><button type="submit">Save rename</button></form>`:''}
    <div class="button-row">${action('edit',row.id,'Rename (private)')}${action('leave',row.id,'Leave')}</div></article>`).join('')}</section>`;
}
export function clearInvitationNotice(state) {
  if(!state)return;
  state.invitationNoticeVersion=(state.invitationNoticeVersion??0)+1;
  state.accepted=null;
  if(state.incomingFeedback)state.notice='';
}
export function renderInvitations(state=newCoachState(),settings={timezone:'UTC',time_format:'24'},{feedback=true,empty=false}={}) {
  const disabled=state.busy||state.uncertain,pending=state.invitations.length;
  const buttons=row=>action('accept',row.id,'Accept',true)+action('decline',row.id,'Decline');
  const accepted=state.accepted&&state.following.find(row=>row.id===state.accepted.id);
  const notice=feedback&&state.incomingFeedback?state.notice:'',error=feedback&&(state.incomingFeedback||state.loadFailed)?state.error:'';
  const busy=state.busy&&(state.incomingFeedback||pending||accepted),recovery=state.loadFailed||state.uncertain&&(state.incomingFeedback||pending);
  const confirmation=accepted?`<div class="invitation-accepted"><p role="status">Invitation accepted: ${e(accepted.coach_rename||accepted.shared_name)} · ${e(accepted.picker_code)} · ${role(accepted)}</p><button type="button" class="primary" data-view-select="coach:${e(accepted.id)}"${state.busy?' disabled':''}>Open coach mode</button></div>`:notice?`<p role="status">${e(notice)}</p>`:'';
  const showEmpty=empty&&state.loaded&&!pending&&!confirmation&&!recovery&&!error&&!busy;
  if(!pending&&!confirmation&&!error&&!recovery&&!busy&&!showEmpty)return '';
  return `<section class="incoming-invitations" aria-label="Invitations">${confirmation}
    ${pending?`<h3>Pending invitations (${pending})</h3><p class="fine">These invitations are for your signed-in account. If you do not recognise a name, check with the sender before accepting.</p>`:''}
    ${error?`<p class="form-error" role="alert">${e(error)}</p>`:''}${busy?'<p role="status">Saving…</p>':''}
    ${recovery&&state.uncertain?'<p class="notice">The result is unconfirmed. Reload invitations to check before making another change.</p>':''}
    ${state.invitations.map(row=>`<article class="coach-row"><h4>${e(row.shared_name)} invited you to view their Peakfade data.</h4><p>${role(row)}. All their entries and notes are shared.</p>${row.can_plan?`<p class="fine">${e(PLANNING_HELP)}</p>`:''}<p class="fine">Expires: ${e(date(row.expires_at,settings))}</p><div class="button-row">${buttons(row).replaceAll('data-coach-action=',(disabled?'disabled ':'')+'data-coach-action=')}</div></article>`).join('')}
    ${showEmpty?'<p>No pending invitations.</p>':''}
    ${recovery?action('refresh','invitations','Reload invitations').replace('data-coach-action=',(state.busy?'disabled ':'')+'data-coach-action='):''}</section>`;
}
export function renderIncoming(state=newCoachState(),settings={timezone:'UTC',time_format:'24'}) {
  return `<header class="page-heading"><h1>Invitations</h1></header>${renderInvitations(state,settings,{empty:true})}<p><a href="#settings">Settings</a></p>`;
}
export function coachController({state,api,redraw,canSubmit=()=>true}) {
  const find=id=>state.links.find(r=>r.id===id)??state.invites.find(r=>r.id===id)??state.following.find(r=>r.id===id)??state.invitations.find(r=>r.id===id);
  async function perform(path,method,body) {
    if(state.busy||!canSubmit()||state.uncertain)return;
    state.incomingFeedback=/^coach-(accept|decline)\//.test(path);if(state.incomingFeedback)state.accepted=null;
    const incoming=state.incomingFeedback,noticeVersion=state.invitationNoticeVersion??0;
    state.busy=true;state.error='';state.conflict=false;state.notice='';state.confirm=null;redraw();
    let result;
    try {
      result=await api(path,method,body);
      if(!canSubmit())return;
      if(path==='coach-invites'){state.draft=null;state.request=null;}
      state.edit=null;await refreshCoaches(state,api);
      if(!canSubmit())return;
      if(incoming){
        if(noticeVersion===(state.invitationNoticeVersion??0)){
          if(path.startsWith('coach-accept/'))state.accepted=state.following.find(row=>row.id===result.id)??null;
          state.notice=path.startsWith('coach-accept/')?'Invitation accepted.':'Invitation declined.';
        }
      }else state.notice=result.email_state?emailState(result)+(result.delivery_notice?'. '+result.delivery_notice:''):'Saved.';
    } catch(error) {
      if(!canSubmit())return;
      state.error=error.message;
      if(!error.status)state.uncertain=true;
      if(error.status===409){state.conflict=true;state.edit=null;state.error='This relationship changed. Review the latest name and permission before trying again.';try{await refreshCoaches(state,api);}catch{state.uncertain=true;}}
    } finally {state.busy=false;if(canSubmit())redraw();}
    return result;
  }
  return {
    async action(name,id) {
      if(state.busy||!canSubmit())return;
      const row=find(id);
      if(name==='refresh'){
        state.incomingFeedback=id==='invitations';state.busy=true;redraw();try{await refreshCoaches(state,api);state.uncertain=false;state.conflict=false;state.error='';state.confirm=null;state.request=null;}catch(error){state.error=error.message;}finally{state.busy=false;if(canSubmit())redraw();}return;
      }
      if(state.uncertain)return;
      if(name==='cancel-confirm'){state.confirm=null;redraw();return;}
      if(name==='confirm'){const c=state.confirm;if(c)return perform(c.path,c.method,c.body);return;}
      if(!row)return;
      if(name==='edit'||name==='close-edit'){state.edit=name==='edit'?id:null;redraw();return;}
      if(name==='again'){state.draft={email:row.email,shared_name:row.shared_name,private_label:row.private_label,can_plan:row.can_plan};state.request=null;state.confirm=null;redraw();return;}
      if(name==='accept'||name==='decline')return perform(`coach-${name}/${id}`,'POST',{version:row.version});
      if(name==='resend')state.confirm={text:`Send another invitation email to ${row.email}? An earlier attempt may already have arrived. This can send a duplicate email.`,path:`coach-invite-send/${id}`,method:'POST',body:{}};
      if(name==='leave')state.confirm={text:`Leave ${row.coach_rename||row.shared_name} · ${row.picker_code}?`,path:`following/${id}`,method:'DELETE',body:{version:row.version}};
      if(name==='remove')state.confirm={text:`${state.links.includes(row)?'Remove':'Cancel the invitation to'} ${row.email}?`,path:`${state.links.includes(row)?'coach-links':'coach-invites'}/${id}`,method:'DELETE',body:{version:row.version}};
      redraw();
    },
    async toggle(id,checked) {
      const row=find(id);if(!row)return;
      return perform(`${state.links.includes(row)?'coach-links':'coach-invites'}/${id}`,'PUT',{version:row.version,shared_name:row.shared_name,private_label:row.private_label,can_plan:checked});
    },
    async toggleApi(id,checked) {
      const row=state.links.find(r=>r.id===id);if(!row)return;
      return perform(`coach-links/${id}`,'PUT',{version:row.version,shared_name:row.shared_name,private_label:row.private_label,can_plan:row.can_plan,allow_api:checked});
    },
    async submit(kind,id,values) {
      if(state.busy||!canSubmit()||state.uncertain)return;
      const row=find(id);
      if(kind==='invite'){
        state.draft={email:values.email,shared_name:values.shared_name,private_label:values.private_label,can_plan:values.can_plan};
        state.request={request_id:crypto.randomUUID(),...state.draft};
        state.confirm={text:`Invite ${values.email}? They will see all your entries and notes after accepting. ${role(values)}.`,path:'coach-invites',method:'POST',body:state.request};redraw();return;
      }
      if(!row)return;
      if(kind==='rename')return perform(`following/${id}`,'PUT',{version:row.version,rename:values.rename.trim()||null});
      return perform(`${state.links.includes(row)?'coach-links':'coach-invites'}/${id}`,'PUT',{version:row.version,shared_name:values.shared_name,private_label:values.private_label,can_plan:row.can_plan});
    },
  };
}
export function bindCoaches(root,options) {
  const controller=coachController(options),{state}=options;
  for(const button of root.querySelectorAll('[data-coach-action]')){
    button.disabled=state.busy||(state.uncertain&&button.dataset.coachAction!=='refresh');
    button.onclick=()=>controller.action(button.dataset.coachAction,button.dataset.coachId);
  }
  for(const input of root.querySelectorAll('[data-coach-toggle]')){
    input.disabled=state.busy||state.uncertain;input.onchange=()=>controller.toggle(input.dataset.coachToggle,input.checked);
  }
  for(const input of root.querySelectorAll('[data-coach-api-toggle]')){
    input.disabled=state.busy||state.uncertain;input.onchange=()=>controller.toggleApi(input.dataset.coachApiToggle,input.checked);
  }
  for(const form of root.querySelectorAll('[data-coach-form]')){
    for(const input of form.querySelectorAll('input,button'))input.disabled=state.busy||state.uncertain||!state.loaded;
    const values=()=>{const fields=new FormData(form);return {...Object.fromEntries(fields),can_plan:fields.has('can_plan')};};
    if(form.dataset.coachForm==='invite')form.oninput=()=>{state.draft=values();state.confirm=null;root.querySelector('[aria-label="Confirm relationship action"]')?.remove();};
    form.onsubmit=event=>{event.preventDefault();event.stopPropagation();controller.submit(form.dataset.coachForm,form.dataset.coachId,values());};
  }
}
