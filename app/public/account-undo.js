import { renderUndo, undoUnconfirmed } from './lib/account-email-ui.js';
import { deviceLanguage } from './lib/language.js';
const root=document.querySelector('#undo-root'),token=location.hash.slice(1);
// Keep the bearer out of subsequent history entries, referrers and asset URLs.
history.replaceState(null,'',location.pathname);
let busy=false;
// i18n-4-3: the page speaks this device's language (its remembered choice, then the browser's, then English); in another
// language it loads that catalog first. The server draws the page in English.
let storage;try{storage=globalThis.localStorage;}catch{/* The browser's languages and English still apply. */}
const language=deviceLanguage({storage,navigator:globalThis.navigator});
let i18n;
async function act(action) {
  if(busy)return;busy=true;const button=root.querySelector('[data-undo-confirm]');if(button)button.disabled=true;
  try {
    const response=await fetch('/api/account-undo',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,action})});
    if(!response.ok||response.redirected||!response.headers.get('Content-Type')?.startsWith('application/json'))throw new Error('The request could not be confirmed. Reopen the link to check before trying again.');
    const result=await response.json();root.innerHTML=renderUndo(result.state,i18n);root.querySelector('[data-undo-status]').focus();
  } catch {root.querySelector('[data-undo-error]').textContent=undoUnconfirmed(i18n);}
  finally {busy=false;}
}
root.addEventListener('click',event=>{if(event.target.closest('[data-undo-confirm]'))void act('restore');});
if(language==='en')void act('inspect');
else import('./lib/i18n/labels.js').then(({translatorFor})=>{i18n=translatorFor(language);},()=>{/* English stays. */}).then(()=>act('inspect'));
