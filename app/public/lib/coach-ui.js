import { escapeHTML as e } from './chart.js';
import { formatTime,formatDay,formatClock } from './time.js';
import { shortZone } from './entry-time.js';
import { english } from './i18n/translator.js';
import { errorText } from './session.js';

// i18n-3-8: Settings > Coaching, Following and incoming invitations say their words through the catalog
// (settings.coaching.*, coach.invitations.*, and the coach view's role names), in the translator passed as
// option i18n; without one they are English. Names, emails, codes and the server's messages are data.
// i18n-4-2b: the server's refusals and its delivery notice are said by their codes (session.js errorText).
export const PLANNING_HELP = english.t('settings.coaching.planningHelp');
export const role = (row,{t}=english) => t(row.can_plan ? 'coach.role.planning' : 'coach.role.watch');
export const emailState = (row,{t}=english) => t(row.email_state==='sent'?'settings.coaching.email.sent':row.email_state==='failed'||row.email_state==='pending'?'settings.coaching.email.failed':'settings.coaching.email.unconfirmed');
const date = (at,settings) => `${formatTime(at,settings)} ${shortZone(at,settings.timezone)}`;
const action = (name,id,text,primary=false) => `<button type="button"${primary?' class="primary"':''} data-coach-action="${name}" data-coach-id="${e(id)}">${text}</button>`;
function planning(value, immediate=false,id='',{t,th}=english) {
  return `<div class="weekday-choices"><label><input type="checkbox" name="can_plan"${value?' checked':''}${immediate?` data-coach-toggle="${e(id)}"`:''}> ${th('settings.coaching.allowPlanning')}</label></div>${immediate?'':`<p class="fine">${e(t('settings.coaching.planningHelp'))}</p>`}`;
}
function nameFields(row={},{th}=english) {
  return `<label>${th('settings.coaching.yourName')}<input name="shared_name" required value="${e(row.shared_name??'')}" autocomplete="off"></label><label>${th('settings.coaching.nickname')}<input name="private_label" value="${e(row.private_label??'')}" autocomplete="off"></label>`;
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
// The row's state as the server stores it, and its words.
const ROW_STATES={pending:'settings.coaching.state.pending',accepted:'settings.coaching.state.accepted',cancelled:'settings.coaching.state.cancelled'};
export function renderCoachSettings(state=newCoachState(),settings={timezone:'UTC',time_format:'24'},{now=Date.now(),apiEnabled=false,i18n=english}={}) {
  const {t,th}=i18n,title=`<h2 id="coaching-title" tabindex="-1">${th('settings.coaching.title')}</h2>`;
  if(state.loading&&!state.loaded)return `<section class="panel coaching-group" id="coaching" aria-busy="true">${title}<p class="muted" role="status">${th('common.loading')}</p></section>`;
  const draft=state.draft??{email:'',shared_name:state.last_shared_name,private_label:'',can_plan:false};
  const row=(item,kind)=>{
    const pending=kind==='invite'&&item.state==='pending',active=kind==='link',expired=item.state==='expired';
    const editing=state.edit===item.id;
    return `<article class="coach-row"><h4>${e(item.email)}</h4><p>${e(active?role(item,i18n):expired?t('settings.coaching.state.expired'):t(Object.hasOwn(ROW_STATES,item.state)?ROW_STATES[item.state]:'settings.coaching.state.declined'))}</p>
      <p>${th('settings.coaching.nicknameIs',{},{name:item.private_label||t('settings.coaching.none')})}<br>${th('settings.coaching.yourNameIs',{},{name:item.shared_name})}${active?'':`<br>${e(role(item,i18n))}`}</p>
      ${kind==='invite'?`<p class="fine">${th(expired?'settings.coaching.expired':'settings.coaching.expires',{},{date:date(item.expires_at,settings)})}${expired?'':`<br>${emailState(item,i18n)}`}</p>`:''}
      ${pending||active?planning(item.can_plan,true,item.id,i18n):''}
      ${active&&apiEnabled?`<div class="weekday-choices"><label><input type="checkbox" data-coach-api-toggle="${e(item.id)}"${item.allow_api?' checked':''}> ${th('settings.coaching.allowApi')}</label></div><p class="fine">${th(item.allow_api?'settings.coaching.apiOn':'settings.coaching.apiOff')}</p>`:''}
      ${editing?`<form data-coach-form="edit" data-coach-id="${e(item.id)}">${nameFields(item,i18n)}<div class="button-row"><button type="submit">${th('settings.coaching.saveNames')}</button>${action('close-edit',item.id,th('common.cancel'))}</div></form>`:''}
      <div class="button-row">${pending||active?action('edit',item.id,th('common.edit'))+action('remove',item.id,th(active?'common.remove':'common.cancel')):''}${pending?action('resend',item.id,th('settings.coaching.resend')):''}${expired?action('again',item.id,th('settings.coaching.inviteAgain')):''}</div></article>`;
  };
  // The access history: an event's code says what happened, and the label who it was.
  const event=v=>v.action==='coach_removed'?`${e(v.label)} · ${th('settings.coaching.event.removed')}`:v.after_json===null?`${e(v.label)} · ${th('settings.coaching.event.detailsRemoved')}`:th(JSON.parse(v.after_json).allow_api?'settings.coaching.event.allowed':'settings.coaching.event.withdrew',{},{label:v.label});
  // i18n-4-2: the confirmation is found by its Confirm button's action code (bindCoaches), so its label is the catalog's.
  return `<section class="panel coaching-group" id="coaching">${title}${renderInvitations(state,settings,{feedback:state.incomingFeedback||state.loadFailed,i18n})}<section class="panel coach-section" id="coach-settings"><h3>${th('settings.coaching.coach')}</h3><p>${th('settings.coaching.intro')}</p>
    ${state.loaded&&!state.invites.length&&!state.links.length?`<p class="muted">${th('settings.coaching.noCoaches')}</p>`:''}
    ${state.notice&&!state.incomingFeedback?`<p role="status">${e(state.notice)}</p>`:''}${state.busy&&!state.incomingFeedback?`<p role="status">${th('common.saving')}</p>`:''}
    ${state.uncertain&&!state.incomingFeedback?`<p class="notice">${th('settings.coaching.unconfirmed')}</p>`:''}
    ${(state.conflict||state.uncertain)&&!state.incomingFeedback?action('refresh','',th('settings.coaching.reload')):''}
    <form data-coach-form="invite"><label>${th('settings.coaching.coachEmail')}<input type="email" name="email" required autocomplete="off" value="${e(draft.email)}"></label>${nameFields(draft,i18n)}${planning(draft.can_plan,false,'',i18n)}${state.error&&!state.incomingFeedback&&!state.loadFailed?`<p class="form-error" role="alert">${e(state.error)}</p>`:''}<button type="submit" class="primary"${!state.loaded||state.busy||state.uncertain?' disabled':''}>${th('settings.coaching.invite')}</button></form>
    ${state.confirm?`<section class="notice" role="region" aria-label="${th('settings.coaching.confirmLabel')}"><p>${e(state.confirm.text)}</p><div class="button-row">${action('confirm','',th('settings.coaching.confirm'))}${action('cancel-confirm','',th('common.goBack'))}</div></section>`:''}
    ${state.links.map(r=>row(r,'link')).join('')}${state.invites.map(r=>row(r,'invite')).join('')}
    ${apiEnabled&&state.links.length?`<p class="fine">${th('settings.coaching.apiNote')}</p>`:''}
    ${apiEnabled&&state.access_events?.length?`<details${state.accessHistoryOpen?' open':''}><summary>${th('settings.keys.accessChanges')}</summary>${state.access_events.map(v=>`<p class="fine">${e(formatDay(v.occurred_at,settings,now))}, ${e(formatClock(v.occurred_at,settings))} · ${event(v)}</p>`).join('')}</details>`:''}</section>${renderFollowing(state,i18n)}</section>`;
}
export function renderFollowing(state,i18n=english) {
  if(!state.following.length)return '';
  const {th}=i18n;
  return `<section class="panel"><h3>${th('settings.coaching.following')}</h3>${state.following.map(row=>`<article class="coach-row"><h4>${e(row.coach_rename||row.shared_name)} · ${e(row.picker_code)}</h4>${row.coach_rename?`<p>${th('settings.coaching.sharedAs',{},{name:row.shared_name})}</p>`:''}<p>${role(row,i18n)}</p><p class="fine">${th('settings.coaching.renameOwn')}</p>
    ${state.edit===row.id?`<form data-coach-form="rename" data-coach-id="${e(row.id)}"><label>${th('settings.coaching.rename')}<input name="rename" value="${e(row.coach_rename??'')}" autocomplete="off"></label><p class="fine">${th('settings.coaching.renameEmpty')}</p><button type="submit">${th('settings.coaching.saveRename')}</button></form>`:''}
    <div class="button-row">${action('edit',row.id,th('settings.coaching.rename'))}${action('leave',row.id,th('settings.coaching.leave'))}</div></article>`).join('')}</section>`;
}
export function clearInvitationNotice(state) {
  if(!state)return;
  state.invitationNoticeVersion=(state.invitationNoticeVersion??0)+1;
  state.accepted=null;
  if(state.incomingFeedback)state.notice='';
}
export function renderInvitations(state=newCoachState(),settings={timezone:'UTC',time_format:'24'},{feedback=true,empty=false,i18n=english}={}) {
  const {t,th,tn}=i18n,disabled=state.busy||state.uncertain,pending=state.invitations.length;
  const buttons=row=>action('accept',row.id,th('coach.invitations.accept'),true)+action('decline',row.id,th('coach.invitations.decline'));
  const accepted=state.accepted&&state.following.find(row=>row.id===state.accepted.id);
  const notice=feedback&&state.incomingFeedback?state.notice:'',error=feedback&&(state.incomingFeedback||state.loadFailed)?state.error:'';
  const busy=state.busy&&(state.incomingFeedback||pending||accepted),recovery=state.loadFailed||state.uncertain&&(state.incomingFeedback||pending);
  const confirmation=accepted?`<div class="invitation-accepted"><p role="status">${th('coach.invitations.accepted',{},{name:accepted.coach_rename||accepted.shared_name,code:accepted.picker_code,role:role(accepted,i18n)})}</p><button type="button" class="primary" data-view-select="coach:${e(accepted.id)}"${state.busy?' disabled':''}>${th('coach.invitations.open')}</button></div>`:notice?`<p role="status">${e(notice)}</p>`:'';
  const showEmpty=empty&&state.loaded&&!pending&&!confirmation&&!recovery&&!error&&!busy;
  if(!pending&&!confirmation&&!error&&!recovery&&!busy&&!showEmpty)return '';
  return `<section class="incoming-invitations" aria-label="${th('coach.invitations.title')}">${confirmation}
    ${pending?`<h3>${e(tn('coach.invitations.pending',pending))}</h3><p class="fine">${th('coach.invitations.check')}</p>`:''}
    ${error?`<p class="form-error" role="alert">${e(error)}</p>`:''}${busy?`<p role="status">${th('common.saving')}</p>`:''}
    ${recovery&&state.uncertain?`<p class="notice">${th('coach.invitations.unconfirmed')}</p>`:''}
    ${state.invitations.map(row=>`<article class="coach-row"><h4>${th('coach.invitations.invited',{},{name:row.shared_name})}</h4><p>${th('coach.invitations.shared',{},{role:role(row,i18n)})}</p>${row.can_plan?`<p class="fine">${e(t('settings.coaching.planningHelp'))}</p>`:''}<p class="fine">${th('settings.coaching.expires',{},{date:date(row.expires_at,settings)})}</p><div class="button-row">${buttons(row).replaceAll('data-coach-action=',(disabled?'disabled ':'')+'data-coach-action=')}</div></article>`).join('')}
    ${showEmpty?`<p>${th('coach.invitations.none')}</p>`:''}
    ${recovery?action('refresh','invitations',th('coach.invitations.reload')).replace('data-coach-action=',(state.busy?'disabled ':'')+'data-coach-action='):''}</section>`;
}
export function renderIncoming(state=newCoachState(),settings={timezone:'UTC',time_format:'24'},i18n=english) {
  const {th}=i18n;
  return `<header class="page-heading"><h1>${th('coach.invitations.title')}</h1></header>${renderInvitations(state,settings,{empty:true,i18n})}<p><a href="#settings">${th('settings.title')}</a></p>`;
}
export function coachController({state,api,redraw,canSubmit=()=>true,i18n=english}) {
  const {t}=i18n;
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
          state.notice=t(path.startsWith('coach-accept/')?'coach.invitations.acceptedNotice':'coach.invitations.declinedNotice');
        }
      }else state.notice=result.email_state?emailState(result,i18n)+(result.delivery_notice?'. '+errorText({code:result.delivery_notice_code,message:result.delivery_notice},i18n):''):t('settings.coaching.saved');
    } catch(error) {
      if(!canSubmit())return;
      state.error=errorText(error,i18n);
      if(!error.status)state.uncertain=true;
      if(error.status===409){state.conflict=true;state.edit=null;state.error=t('settings.coaching.changed');try{await refreshCoaches(state,api);}catch{state.uncertain=true;}}
    } finally {state.busy=false;if(canSubmit())redraw();}
    return result;
  }
  return {
    async action(name,id) {
      if(state.busy||!canSubmit())return;
      const row=find(id);
      if(name==='refresh'){
        state.incomingFeedback=id==='invitations';state.busy=true;redraw();try{await refreshCoaches(state,api);state.uncertain=false;state.conflict=false;state.error='';state.confirm=null;state.request=null;}catch(error){state.error=errorText(error,i18n);}finally{state.busy=false;if(canSubmit())redraw();}return;
      }
      if(state.uncertain)return;
      if(name==='cancel-confirm'){state.confirm=null;redraw();return;}
      if(name==='confirm'){const c=state.confirm;if(c)return perform(c.path,c.method,c.body);return;}
      if(!row)return;
      if(name==='edit'||name==='close-edit'){state.edit=name==='edit'?id:null;redraw();return;}
      if(name==='again'){state.draft={email:row.email,shared_name:row.shared_name,private_label:row.private_label,can_plan:row.can_plan};state.request=null;state.confirm=null;redraw();return;}
      if(name==='accept'||name==='decline')return perform(`coach-${name}/${id}`,'POST',{version:row.version});
      if(name==='resend')state.confirm={text:t('settings.coaching.confirmResend',{email:row.email}),path:`coach-invite-send/${id}`,method:'POST',body:{}};
      if(name==='leave')state.confirm={text:t('settings.coaching.confirmLeave',{name:row.coach_rename||row.shared_name,code:row.picker_code}),path:`following/${id}`,method:'DELETE',body:{version:row.version}};
      if(name==='remove')state.confirm={text:state.links.includes(row)?t('settings.coaching.confirmRemove',{email:row.email}):t('settings.coaching.confirmCancel',{email:row.email}),path:`${state.links.includes(row)?'coach-links':'coach-invites'}/${id}`,method:'DELETE',body:{version:row.version}};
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
        state.confirm={text:t('settings.coaching.confirmInvite',{email:values.email,role:role(values,i18n)}),path:'coach-invites',method:'POST',body:state.request};redraw();return;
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
    if(form.dataset.coachForm==='invite')form.oninput=()=>{state.draft=values();state.confirm=null;root.querySelector('[data-coach-action="confirm"]')?.closest('[role="region"]')?.remove();};
    form.onsubmit=event=>{event.preventDefault();event.stopPropagation();controller.submit(form.dataset.coachForm,form.dataset.coachId,values());};
  }
}
