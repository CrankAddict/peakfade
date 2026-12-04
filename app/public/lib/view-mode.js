import { escapeHTML as e } from './chart.js';
import { newCoachState, renderInvitations, clearInvitationNotice } from './coach-ui.js';
import { english } from './i18n/translator.js';
// i18n-3-8: the coach mode bar, its role line and the data selector say their words through the catalog
// (coach.mode.*, and the coach view's role names and words), in the translator passed in; without one they
// are English. A person's name, rename and code are data.
export const SEARCH_THRESHOLD=8;
export const LANDING_KEY='peakfade.mode-seen';
export const displayName=c=>c.coach_rename||c.shared_name;
export const roleName=(c,{t}=english)=>t(c.role==='planning'||c.can_plan?'coach.role.planning':'coach.role.watch');
export const roleLine=(c,{t}=english)=>t(c.role==='planning'?'coach.mode.rolePlanning':'coach.mode.roleWatch');
export function hasOwnData(data) {
  return ['jabs','weights','check_ins','side_effects','vials','plans','custom_medications'].some(key=>data[key]?.length)||(data.substances??[]).some(s=>s.custom);
}
export function coachLanding(data,links){return !!links.length&&!hasOwnData(data);}
export function createLanding(storage) {
  let checked=false;
  return {take(data,links,hash=''){
    if(checked||!storage||!data.coaching?.loaded)return false;
    checked=true;
    try{if(storage?.getItem(LANDING_KEY))return false;storage?.setItem(LANDING_KEY,'1');}catch{return false;}
    return !hash.startsWith('#invitations')&&coachLanding(data,links);
  }};
}
export function modeBar({links=[],invitations=[],context=null,busy=false,i18n=english}={}) {
  if(!context&&!links.length&&!invitations.length)return '';
  const {t,th,tn}=i18n,invitation=tn('coach.mode.invitation',invitations.length);
  const text=context?`<span class="mode-label">${th('coach.mode.label')} ·</span><span class="mode-name">${e(displayName(context))}</span><span class="mode-code">· ${e(context.picker_code)}</span>`:`<span>${th('coach.state.myData')}</span>`;
  return `<section class="mode-bar${context?' mode-coach':''}" aria-label="${th('coach.mode.dataMode')}"><div class="mode-bar-inner"><button type="button" class="mode-select" data-mode-open aria-haspopup="dialog" aria-expanded="false" aria-controls="mode-selector"${context?` aria-label="${e(t('coach.mode.button',{name:displayName(context),code:context.picker_code})+(invitations.length?' · '+invitation:''))}"`:''}${busy?' disabled':''}>${text}${invitations.length?`<span class="mode-invitation">${e(invitation)}</span>`:''}<span class="mode-arrow" aria-hidden="true">⌄</span></button>${context?`<span class="mode-role">${roleName(context,i18n)}</span><button type="button" class="mode-back" aria-label="${th('coach.banner.back')}" data-view-self${busy?' disabled':''}><span class="mode-back-full">${th('coach.banner.back')}</span><span class="mode-back-short" aria-hidden="true">${th('coach.mode.back')}</span></button>`:''}${busy?`<span class="mode-saving" role="status">${th('common.saving')}</span>`:''}</div></section>`;
}
export function sortedPeople(links){return [...links].sort((a,b)=>displayName(a).localeCompare(displayName(b))||a.picker_code.localeCompare(b.picker_code));}
export function matchesPerson(person,query){const q=query.trim().toLocaleLowerCase();return !q||[person.coach_rename,person.shared_name,person.picker_code].some(s=>s?.toLocaleLowerCase().includes(q));}
function selectorContent({links=[],invitations=[],coaching=null,settings,selected='self',busy=false,i18n=english}={}) {
  const {t,th}=i18n,inbox=coaching??{...newCoachState(),loaded:true,invitations,busy};
  const choice=(id,title,sub='',search='')=>`<button type="button" class="person-choice" data-view-select="${e(id)}"${search?` data-person-search="${e(search.toLocaleLowerCase())}"`:''} aria-pressed="${id===selected}"${busy?' disabled':''}><strong>${e(title)}</strong>${sub?`<span class="fine">${e(sub)}</span>`:''}</button>`;
  const sub=c=>c.coach_rename?t('coach.banner.shared',{name:c.shared_name,role:roleName(c,i18n)}):roleName(c,i18n);
  return `<div class="dialog-heading"><h2 id="mode-selector-title">${th('coach.mode.choose')}</h2><button type="button" data-mode-close aria-label="${th('coach.mode.close')}">×</button></div>${renderInvitations(inbox,settings,{i18n})}${choice('self',t('coach.state.myData'))}${links.length>=SEARCH_THRESHOLD?`<label class="mode-search">${th('coach.mode.search')}<input type="search" data-mode-search autocomplete="off" aria-controls="mode-people"></label>`:''}<div id="mode-people">${sortedPeople(links).map(c=>choice('coach:'+c.id,displayName(c)+' · '+c.picker_code,sub(c),[c.coach_rename,c.shared_name,c.picker_code].filter(Boolean).join(' '))).join('')}</div><p data-mode-no-results hidden>${th('coach.mode.noMatch')}</p><p><a href="#settings/coaching" data-mode-destination="settings/coaching">${th('coach.mode.manage')}</a></p>${busy?`<p role="status">${th('coach.mode.wait')}</p>`:''}`;
}
export function selector(options={}) {
  return `<dialog id="mode-selector" class="mode-selector${options.staticOpen?' static-dialog':''}"${options.staticOpen?' open':''} aria-labelledby="mode-selector-title">${selectorContent(options)}</dialog>`;
}
// Native dialog supplies Escape and focus containment on phone and laptop.
export function openSelector({root,host,links,invitations,coaching,settings,selected,busy,choose,invitationAction,getState,onClose,current=()=>true,i18n}) {
  const trigger=root.querySelector('[data-mode-open]');
  if(!trigger||busy||getState?.().busy)return null;
  // The viewer's translator, unless the state brings its own; English without either.
  const options=()=>({i18n,...(getState?.()??{links,invitations,coaching,settings,selected,busy})});
  host.innerHTML=selector(options());
  const dialog=host.querySelector('#mode-selector'),inbox=options().coaching;
  trigger.setAttribute('aria-expanded','true');
  const close=()=>dialog.close();
  dialog.addEventListener('close',()=>{clearInvitationNotice(inbox);if(current()){onClose?.();root.querySelector('[data-mode-open]')?.setAttribute('aria-expanded','false');root.querySelector('[data-mode-open]')?.focus({preventScroll:true});}if(host.contains(dialog))host.innerHTML='';});
  dialog.querySelector('[data-mode-close]').onclick=close;
  dialog.addEventListener('click',async event=>{
    const action=event.target.closest('[data-coach-action]');
    if(action?.dataset.coachAction){event.preventDefault();event.stopPropagation();if(current()&&!options().busy&&!action.disabled)await invitationAction?.(action.dataset.coachAction,action.dataset.coachId);return;}
    const choice=event.target.closest('[data-view-select], [data-mode-destination]');if(!choice||options().busy||choice.disabled)return;
    event.preventDefault();event.stopPropagation();close();
    if(current())await choose(choice.dataset.viewSelect??'self',choice.dataset.modeDestination??'');
  });
  const bind=()=>{
    dialog.querySelector('[data-mode-close]').onclick=close;
    const search=dialog.querySelector('[data-mode-search]');
    search?.addEventListener('input',()=>{
      let count=0;const q=search.value.trim().toLocaleLowerCase();
      for(const button of dialog.querySelectorAll('[data-person-search]')){button.hidden=!button.dataset.personSearch.includes(q);if(!button.hidden)count++;}
      dialog.querySelector('[data-mode-no-results]').hidden=!!count;
    });
  };
  const focus=()=> (dialog.querySelector('.invitation-accepted button')??dialog.querySelector('[data-coach-action="accept"]:not([disabled])')??dialog.querySelector('[data-mode-search]')??dialog.querySelector('[aria-pressed="true"]')??dialog.querySelector('[data-view-select]'))?.focus();
  dialog.refreshMode=()=>{
    if(!current())return;
    dialog.innerHTML=selectorContent(options());bind();
    root.querySelector('[data-mode-open]')?.setAttribute('aria-expanded','true');
    if(!options().busy)focus();
  };
  const rect=trigger.getBoundingClientRect?.(),bar=trigger.closest?.('.mode-bar')?.getBoundingClientRect?.();
  dialog.style?.setProperty('--mode-top',Math.max(0,bar?.bottom??rect?.bottom??52)+'px');
  dialog.style?.setProperty('--mode-left',Math.max(0,rect?.left??24)+'px');
  bind();dialog.showModal();focus();
  return dialog;
}
