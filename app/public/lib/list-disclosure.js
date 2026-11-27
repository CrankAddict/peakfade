// Render the remaining rows before the control, so it always ends the list.
// IDs and counts are supplied by the view, never by user input.
export function listRemainder(id,total,html,{expanded=false}={}) {
  return `<div class="list-remainder" id="${id}"${expanded?'':' hidden'}>${html}</div><button type="button" class="disclosure-toggle" data-list-toggle="${total}" aria-controls="${id}" aria-expanded="${expanded}">${expanded?'Show fewer':`Show all ${total}`}</button>`;
}
export function focusListToggle(button) {
  if(!button)return;
  button.focus({preventScroll:true});
  button.scrollIntoView({block:'nearest',inline:'nearest'});
}
export function toggleList(root,button) {
  const id=button.getAttribute('aria-controls'),rest=root.querySelector(`#${id}`);
  if(!rest)return;
  const expanded=button.getAttribute('aria-expanded')!=='true';
  rest.hidden=!expanded;
  button.setAttribute('aria-expanded',String(expanded));
  button.textContent=expanded?'Show fewer':`Show all ${button.dataset.listToggle}`;
  focusListToggle(button);
}
