import { renderUndo } from './lib/account-email-ui.js';
const root=document.querySelector('#undo-root'),token=location.hash.slice(1);
// Keep the bearer out of subsequent history entries, referrers and asset URLs.
history.replaceState(null,'',location.pathname);
let busy=false;
async function act(action) {
  if(busy)return;busy=true;const button=root.querySelector('[data-undo-confirm]');if(button)button.disabled=true;
  try {
    const response=await fetch('/api/account-undo',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,action})});
    if(!response.ok||response.redirected||!response.headers.get('Content-Type')?.startsWith('application/json'))throw new Error('The request could not be confirmed. Reopen the link to check before trying again.');
    const result=await response.json();root.innerHTML=renderUndo(result.state);root.querySelector('[data-undo-status]').focus();
  } catch {root.querySelector('[data-undo-error]').textContent='The result could not be confirmed. Reopen the link to check before trying again.';}
  finally {busy=false;}
}
root.addEventListener('click',event=>{if(event.target.closest('[data-undo-confirm]'))void act('restore');});
void act('inspect');
