import { english } from './i18n/translator.js';

// Render the remaining rows before the control, so it always ends the list.
// IDs and counts are supplied by the view, never by user input.
export function listRemainder(id,total,html,{expanded=false,i18n=english}={}) {
  return `<div class="list-remainder" id="${id}"${expanded?'':' hidden'}>${html}</div><button type="button" class="disclosure-toggle" data-list-toggle="${total}" aria-controls="${id}" aria-expanded="${expanded}">${toggleText(expanded,total,i18n)}</button>`;
}
// The control's words, drawn and redrawn by the same translator.
export const toggleText=(expanded,total,{th}=english)=>expanded?th('common.list.showFewer'):th('common.list.showAll',{},{count:total});
export function focusListToggle(button) {
  if(!button)return;
  button.focus({preventScroll:true});
  button.scrollIntoView({block:'nearest',inline:'nearest'});
}
export function toggleList(root,button,i18n=english) {
  const id=button.getAttribute('aria-controls'),rest=root.querySelector(`#${id}`);
  if(!rest)return;
  const expanded=button.getAttribute('aria-expanded')!=='true';
  rest.hidden=!expanded;
  button.setAttribute('aria-expanded',String(expanded));
  button.textContent=expanded?i18n.t('common.list.showFewer'):i18n.t('common.list.showAll',{count:button.dataset.listToggle});
  focusListToggle(button);
}
