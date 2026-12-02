import { renderLogin, renderLoginRecovery } from './lib/login-ui.js';
import { pageTitle } from './lib/brand.js';
import { loginReturn } from './lib/login-return.js';

const root = document.querySelector('#login-root');
const siteKey = root.querySelector('#login-check').dataset.sitekey;
let email = '', widget = null, token = '', busy = false;
let recoveryToken='',recoveryDate='';
const error = message => { root.querySelector('#login-error').textContent = message; };
function mountCheck() {
  if (!root.querySelector('#login-check') || !window.turnstile) return;
  const theme = document.documentElement.dataset.theme;
  widget = window.turnstile.render('#login-check', {
    sitekey: siteKey, action: 'login', theme: ['light', 'dark'].includes(theme) ? theme : 'auto', size: 'compact',
    callback: value => { token = value; error(''); },
    'expired-callback': () => { token = ''; },
    'error-callback': () => { token = ''; error('Security check unavailable. Reload to try again.'); },
  });
}
function show(step) {
  if (widget !== null) window.turnstile?.remove(widget);
  widget = null; token = '';
  root.innerHTML = renderLogin({ step, email, siteKey });
  document.title = pageTitle(root.querySelector('h1')?.textContent, step === 'email' ? 'login' : '');
  if (step === 'email') mountCheck();
  root.querySelector('input').focus();
}
function showRecovery(state,recovery) {
  if(widget!==null)window.turnstile?.remove(widget);
  widget=null;token='';
  if(recovery){recoveryToken=recovery.token;recoveryDate=recovery.changed_at;}
  root.innerHTML=renderLoginRecovery({state,changedAt:recoveryDate});
  document.title=pageTitle(root.querySelector('h1')?.textContent);
  root.querySelector('[data-login-recovery-status]')?.focus();
}
async function restoreFromCode() {
  if(busy||!recoveryToken)return;
  busy=true;const proof=recoveryToken;recoveryToken='';
  root.querySelector('[data-login-restore]').disabled=true;
  try {
    const response=await fetch('/api/account-undo',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'manual',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'restore',token:proof})});
    if(!response.ok||response.redirected||response.type==='opaqueredirect'||!response.headers.get('Content-Type')?.startsWith('application/json'))throw new Error();
    const result=await response.json();if(!['restored','expired','taken'].includes(result.state))throw new Error();
    showRecovery(result.state);
  } catch { showRecovery('error'); }
  finally {busy=false;}
}
root.addEventListener('click', event => {
  if(busy)return;
  if(event.target.closest('[data-login-restore]'))void restoreFromCode();
  else if(event.target.closest('[data-login-back]'))show('email');
});
root.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const form = event.target, step = form.dataset.step;
  if (!form.reportValidity()) return;
  const values = new FormData(form);
  if (step === 'email' && !token) { error('Complete the security check and try again.'); return; }
  if (step === 'email') email = String(values.get('email')).trim();
  const payload = step === 'email' ? { email, turnstile: token } : { email, code: String(values.get('code')).trim() };
  busy = true; error('');
  for (const control of root.querySelectorAll('input,button')) control.disabled = true;
  try {
    const response = await fetch(`/api/auth/${step === 'email' ? 'request-code' : 'verify-code'}`, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'manual',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    if (response.redirected || response.type === 'opaqueredirect' || !response.headers.get('Content-Type')?.startsWith('application/json'))
      throw new Error('Sign-in could not be completed. Reload to try again.');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Sign-in could not be completed. Please try again.');
    if (step === 'email') show(result.reviewer === true ? 'reviewer' : 'code');
    else if(result.recovery){
      if(!/^[a-f0-9]{64}$/.test(result.recovery.token)||typeof result.recovery.changed_at!=='string')throw new Error('Sign-in could not be completed. Reload to try again.');
      showRecovery('valid',result.recovery);
    }
    else { try{sessionStorage.removeItem('peakfade.mode-seen');}catch{/* Storage can be unavailable. */} location.replace(loginReturn(location.href)??(result.backup_login?'/#settings/account':'/')); return; }
  } catch (failure) {
    error(failure instanceof TypeError ? 'You are offline or sign-in is unavailable. Reconnect and try again.' : failure.message);
    if (step === 'email' && widget !== null) { token = ''; window.turnstile?.reset(widget); }
  } finally {
    busy = false;
    for (const control of root.querySelectorAll('input,button')) control.disabled = false;
  }
});
const script = document.createElement('script');
script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
script.onload = mountCheck;
script.onerror = () => error('Security check unavailable. Reload to try again.');
document.head.append(script);
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
