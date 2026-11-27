import { escapeHTML } from './chart.js';
export const SIGNED_OUT = 'Signed out. Sign in again';
export const COLD_OFFLINE = "You're offline. Connect to load your data.";
// Local reading/navigation can use an already loaded app without another API
// call. Report a visible human action once per UTC day through an existing
// own-account read route. Failed requests retry only on another action.
export function createActivityReporter({fetch,now=Date.now,ready=()=>true,visible=()=>true}) {
  let sentDay=null,pending=false,retryAt=0;
  return async()=>{
    const at=now(),day=Math.floor(at/86400000);
    if(!ready()||!visible()||pending||sentDay===day||at<retryAt)return;
    pending=true;retryAt=at+60000;
    try {
      const response=await fetch('/api/coach-context',{method:'GET',credentials:'same-origin',redirect:'manual',cache:'no-store'});
      if(response.ok&&!response.redirected&&response.headers.get('Content-Type')?.startsWith('application/json')&&
        (await response.json()).view_context?.id==='self')sentDay=day;
    } catch {/* A failed offline attempt never counts as durable use. */}
    finally{pending=false;}
  };
}
export function appState(status, loaded = false) {
  if (status === 'signed-out') return SIGNED_OUT;
  return loaded ? 'Offline' : COLD_OFFLINE;
}
export function renderAppState(status, loaded = false) {
  return `<p role="status">${appState(status, loaded)}</p><button type="button" data-session-reload>${status === 'signed-out' ? 'Sign in again' : 'Reload'}</button>`;
}
// The first screen could not load, or was not ready about 8 s after opening.
// Reload uses the same control as the session states above.
export function renderLoadError(message) {
  return `<section class="empty"><h1>Could not load data</h1><p>${escapeHTML(message)}</p><p>Reload when access is ready.</p><button type="button" data-session-reload>Reload</button></section>`;
}
export function createApiClient({ fetch, onState = () => {}, now = Date.now }) {
  let status = 'ready', generation = 0, checking = false, lastCheck = -Infinity;
  const recoveryRead = Symbol();
  const stop = next => {
    if (status === 'consent-required' && next === 'offline') return;
    if (status !== 'signed-out') { status = next; generation++; }
    onState(status);
  };
  const blocked = () => new Error(status === 'signed-out' ? SIGNED_OUT : status==='consent-required'?'Please review the terms and health data consent.':'Offline');
  return {
    get status() { return status; },
    offline() { stop('offline'); },
    async recover() {
      if (status !== 'offline' || checking || now() - lastCheck < 5000) return false;
      checking = true;
      lastCheck = now();
      const attempt = generation;
      try {
        const result = await this.api('coach-context', 'GET', undefined, {
          [recoveryRead]: true, isCurrent: () => status === 'offline' && generation === attempt,
        });
        if (generation !== attempt || result?.view_context?.id !== 'self') return false;
        status = 'ready';
        onState(status);
        return true;
      } catch { return false; }
      finally { checking = false; }
    },
    async api(path, method = 'GET', body, {context,signal,isCurrent=()=>true,writeHeaders={},download=false,[recoveryRead]:probe=false}={}) {
      const started = generation;
      const allowed=()=>{
        if(probe)return status==='offline'&&generation===started;
        if(status==='ready')return generation===started;
        return status==='consent-required'&&['consent','auth/sign-out','delete-account','support'].includes(path)&&!context?.startsWith('coach:');
      };
      if (!allowed()) throw blocked();
      let response;
      try {
        response = await fetch(`/api/${path}`, { method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store',
          ...(signal?{signal}:{}),headers: { ...(body?{'Content-Type':'application/json'}:{}),...(context?{'X-Peakfade-Context':context}:{}),...writeHeaders }, body: body ? JSON.stringify(body) : undefined });
      } catch(error) { if(!isCurrent()||started!==generation||error.name==='AbortError')throw Object.assign(new Error('The selected view changed.'),{stale:true});if(context?.startsWith('coach:'))throw new Error('Connect to check access');if(!probe)stop('offline'); throw blocked(); }
      if(!isCurrent())throw Object.assign(new Error('The selected view changed.'),{stale:true});
      if([403,404].includes(response.status)&&response.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')){
        const domain=await response.clone().json().catch(()=>null);
        if(!isCurrent())throw Object.assign(new Error('The selected view changed.'),{stale:true});
        if(response.status===403&&domain?.code==='CONSENT_REQUIRED'){
          stop('consent-required');throw Object.assign(new Error(domain.error),{status:403,code:domain.code});
        }
        if(response.status===403&&['COACH_ACTION_DENIED','demo_restricted'].includes(domain?.code)||response.status===404&&domain?.code==='COACH_CONTEXT_UNAVAILABLE')
          throw Object.assign(new Error(domain.error),{status:response.status,code:domain.code});
      }
      if (response.type === 'opaqueredirect' || response.type === 'opaque' || response.redirected ||
          [401, 403].includes(response.status) || (response.status >= 300 && response.status < 400) ||
          (response.ok && !(download?['application/json','text/csv']:['application/json']).some(type=>response.headers.get('Content-Type')?.toLowerCase().startsWith(type)))) {
        stop('signed-out'); throw blocked();
      }
      if (!allowed()) throw blocked();
      if(download&&response.ok){
        const blob=await response.blob();
        if(!isCurrent())throw Object.assign(new Error('The selected view changed.'),{stale:true});
        if(!allowed())throw blocked();
        return {blob,filename:response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]??'peakfade-data'};
      }
      let result;
      try { result = await response.json(); }
      catch (error) {
        if(!isCurrent())throw Object.assign(new Error('The selected view changed.'),{stale:true});
        if(context?.startsWith('coach:'))throw new Error('Connect to check access');
        if (error instanceof TypeError) { if(!probe&&generation===started)stop('offline'); throw blocked(); }
        throw new Error('Could not load data. Please reload.');
      }
      if(!isCurrent())throw Object.assign(new Error('The selected view changed.'),{stale:true});
      if (!allowed()) throw blocked();
      if (!response.ok) throw Object.assign(new Error(result.error ?? 'Could not save. Please try again.'),{status:response.status,code:result.code});
      return result;
    },
  };
}
// Keep DOM nodes and their field values in memory. No queue or persistence.
export function lockSessionView({ document, root, dialogRoot, status, loaded }) {
  const banner = document.querySelector('#connection-state');
  if (banner) { banner.hidden = !loaded; banner.innerHTML = loaded ? renderAppState(status, true) : ''; }
  for (const control of document.querySelectorAll(':is(#app, #dialog-root, body > dialog[open]) :is(input, select, textarea, button)')) {
    if (!control.disabled && !control.hasAttribute('data-session-reload') && control.dataset.action !== 'close') {
      control.dataset.sessionLocked = '';
      control.disabled = true;
    }
  }
  const dialogs = dialogRoot.querySelectorAll?.('dialog[open]') ?? [dialogRoot.querySelector('dialog[open]')].filter(Boolean);
  for (const dialog of new Set([...dialogs,...(document.body?.querySelectorAll?.(':scope > dialog[open]')??[])])) {
    let state = dialog.querySelector('[data-session-state]');
    if (!state) { state = document.createElement('div'); state.dataset.sessionState = ''; state.className = 'notice'; dialog.append(state); }
    state.innerHTML = renderAppState(status, loaded);
  }
  // root is never replaced here: the currently loaded view and editor survive.
}
export function unlockSessionView(document) {
  const banner = document.querySelector('#connection-state');
  if (banner) { banner.hidden = true; banner.innerHTML = ''; }
  for (const control of document.querySelectorAll('[data-session-locked]')) {
    delete control.dataset.sessionLocked;
    control.disabled = false;
  }
  for (const notice of document.querySelectorAll('[data-session-state]')) notice.remove();
}
export function guardSessionEvent(event, status, reload) {
  if(status==='consent-required'&&event.target.closest('[data-consent-screen], [data-consent-dialog]'))return;
  if (event.type === 'click' && event.target.closest('[data-session-reload]')) {
    event.preventDefault(); event.stopImmediatePropagation(); reload(); return;
  }
  if (status === 'ready' || event.target.closest('[data-action="close"]')) return;
  event.preventDefault(); event.stopImmediatePropagation();
}
