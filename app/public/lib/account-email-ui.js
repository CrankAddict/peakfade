import { escapeHTML as e } from './chart.js';
import { BRAND, pageTitle } from './brand.js';
// i18n-4-1: Settings > Account sign-in and backup email, and the undo page with account-undo.js's message, say their
// words through the catalog (settings.account.*, with the Loading… and sign-in link they share), in the translator
// passed as i18n. The Worker draws the undo page and reaches no catalog, so without one they are this English copy,
// which test/i18n.test.mjs holds equal to the catalog.
// i18n-4-2: the server's message for a requested code and its refusals are said by their codes in the translator passed
// as i18n (the server's English is the same text); without one they are the server's English, as it sends them.
const ACCOUNT_SERVER=Object.freeze({code_requested:'settings.account.message.requested',demo_restricted:'errors.server.demoAccountEmail',
  account_email_unconfigured:'errors.server.accountEmailUnconfigured',account_own_sign_in:'errors.server.accountOwnSignIn',account_paused:'errors.server.accountPaused',
  account_too_many:'errors.server.accountTooMany',code_invalid:'errors.server.codeInvalid',email_auth_unconfigured:'errors.server.emailAuthUnconfigured',
  email_invalid:'errors.server.emailInvalid',email_not_approved:'errors.server.emailNotApproved',invalid_account_action:'errors.server.invalidAccountAction',
  invalid_fields:'errors.server.invalidFields',not_found:'errors.server.notFound',method_not_allowed:'errors.server.methodNotAllowed',
  cross_origin:'errors.server.crossOrigin',json_required:'errors.server.jsonRequired',too_large:'errors.server.tooLarge',invalid_json:'errors.server.invalidJson',
  no_database:'errors.server.noDatabase',signed_out:'shell.session.signedOut'});
const serverText=(value,text,i18n)=>i18n&&Object.hasOwn(ACCOUNT_SERVER,value?.code??'')?i18n.t(ACCOUNT_SERVER[value.code]):text;
export const ACCOUNT_TEXT=Object.freeze({
  'common.loading':'Loading…',
  'settings.account.addBackup':'Add backup email',
  'settings.account.backupAddress':'Backup email address',
  'settings.account.backupConfirmed':'{email} · Confirmed',
  'settings.account.backupHelp':'Your only way back in if you lose access to your sign-in email and are signed out. Support cannot restore accounts.',
  'settings.account.backupLogin':'You signed in with your backup email. Update your sign-in email so you can keep accessing your account.',
  'settings.account.backupTitle':'Backup email',
  'settings.account.cancelBackup':'Cancel pending backup',
  'settings.account.cancelChange':'Cancel pending change',
  'settings.account.change':'Change email',
  'settings.account.changeBackup':'Change backup email',
  'settings.account.code':'Confirmation code',
  'settings.account.codeHelp':'Use the newest code within 10 minutes. Nothing changes until you confirm.',
  'settings.account.codeSent':'Code sent to {email} if this address can be used.',
  'settings.account.confirmBackup':'Confirm backup email',
  'settings.account.confirmChange':'Confirm email change',
  'settings.account.emailHelp':'Your sign-in email is how you access Peakfade. Confirm a new address before it changes.',
  'settings.account.message.cancelled':'Pending request cancelled.',
  'settings.account.message.changed':'Sign-in email changed.',
  'settings.account.message.confirmed':'Backup email confirmed.',
  'settings.account.message.removed':'Backup email removed.',
  'settings.account.newEmail':'New sign-in email',
  'settings.account.noBackup':'No backup email.',
  'settings.account.paused':'Email changes are paused for 24 hours after an undo.',
  'settings.account.readBack':'{error} Reload account settings before trying again.',
  'settings.account.reload':'Reload account settings',
  'settings.account.removeBackup':'Remove backup email',
  'settings.account.removeQuestion':'You will lose this way back in. Remove it?',
  'settings.account.sendCode':'Send confirmation code',
  'settings.account.signOut':'Sign out',
  'settings.account.signedIn':'Signed in as {email} on this device.',
  'settings.account.title':'Account',
  'settings.account.undo.button':'Undo email change',
  'settings.account.undo.checking':'Checking the link…',
  'settings.account.undo.expired':'This link has expired or has already been used. No change was made.',
  'settings.account.undo.noscript':'Turn on JavaScript to inspect this link. Opening it does not change your account.',
  'settings.account.undo.restored':'Your previous sign-in email is restored. Every device is signed out and the backup email is removed. Sign in with the restored address.',
  'settings.account.undo.taken':'The previous address is no longer available. It cannot be restored. No change was made. If you are still signed in, use Settings to choose another address. Support cannot restore accounts.',
  'settings.account.undo.title':'Undo email change',
  'settings.account.undo.unconfirmed':'The result could not be confirmed. Reopen the link to check before trying again.',
  'settings.account.undo.valid':'Undo restores your previous sign-in email, removes the backup email and signs out every device. Email changes will be paused for 24 hours.',
  'shell.login.signInLink':'Sign in to Peakfade',
});
// t and th as the translator writes them (translate.js, which the Worker does not reach): th keeps the text's
// apostrophes and escapes the values. These texts hold no tags.
const fill=(text,values,value)=>text.replace(/\{([a-z][A-Za-z]*)\}/g,(all,name)=>Object.hasOwn(values,name)?value(values[name]):all);
const textHTML=text=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ENGLISH=Object.freeze({locale:'en-GB',t:(key,values={})=>fill(ACCOUNT_TEXT[key],values,value=>String(value??'')),th:(key,tags={},values={})=>fill(textHTML(ACCOUNT_TEXT[key]),values,e)});
const words=i18n=>i18n??ENGLISH;
// account-undo.js's message when the result of the undo link cannot be confirmed.
export const undoUnconfirmed=i18n=>words(i18n).t('settings.account.undo.unconfirmed');
export function renderAccountEmail(data,{now=Date.now(),i18n}={}) {
  if(data.view_context||data.auth_mode!=='own')return '';
  const state=data.account_email_state??{},blocked=state.cooldown_until>now,{t,th}=words(i18n);
  const feedback=group=>`<p class="fine" data-account-status="${group}" role="status" tabindex="-1">${e(state.feedback?.[group]?.message??'')}</p><p class="form-error" data-account-error="${group}" role="alert" tabindex="-1">${e(state.feedback?.[group]?.error??'')}</p>`;
  const form=purpose=>{
    const pending=state.pending?.find(p=>p.purpose===purpose),title=th(purpose==='change'?'settings.account.change':state.backup_email?'settings.account.changeBackup':'settings.account.addBackup');
    return `<div data-account-group="${purpose}"><details${pending?' open':''}><summary>${title}</summary>${pending?`<p class="account-email">${e(t('settings.account.codeSent',{email:pending.email}))}</p><form data-account-form="${purpose}" data-account-action="confirm"><label>${th('settings.account.code')}<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required aria-describedby="${purpose}-code-help"></label><p class="fine" id="${purpose}-code-help">${th('settings.account.codeHelp')}</p><div class="button-row"><button class="primary"${blocked?' disabled':''}>${th(purpose==='change'?'settings.account.confirmChange':'settings.account.confirmBackup')}</button><button type="button" data-account-purpose="${purpose}" data-account-action="cancel">${th(purpose==='change'?'settings.account.cancelChange':'settings.account.cancelBackup')}</button></div></form>`:`<form data-account-form="${purpose}" data-account-action="request"><label>${th(purpose==='change'?'settings.account.newEmail':'settings.account.backupAddress')}<input name="email" type="email" autocomplete="email" maxlength="254" required aria-describedby="account-confirm-help"></label><button class="primary"${blocked?' disabled':''}>${th('settings.account.sendCode')}</button></form>`}</details>${feedback(purpose)}</div>`;
  };
  return `<section class="panel sign-out-panel" id="account"${state.loading?' aria-busy="true"':''}><h2>${th('settings.account.title')}</h2><p class="fine account-email">${e(t('settings.account.signedIn',{email:state.email??data.account_email??''}))}</p><button type="button" data-sign-out>${th('settings.account.signOut')}</button>
    <p class="fine" id="account-confirm-help">${th('settings.account.emailHelp')}</p>
    ${state.backup_login?`<p class="notice" role="status">${th('settings.account.backupLogin')}</p>`:''}
    ${blocked?`<p class="notice">${th('settings.account.paused')}</p>`:''}
    ${state.loading?`<p class="muted" role="status">${th('common.loading')}</p>`:state.error?`<p role="alert">${e(state.error)}</p><button type="button" data-account-reload>${th('settings.account.reload')}</button>`:`${form('change')}<h3>${th('settings.account.backupTitle')}</h3><p class="fine">${th('settings.account.backupHelp')}</p><p class="account-email">${state.backup_email?e(t('settings.account.backupConfirmed',{email:state.backup_email})):th('settings.account.noBackup')}</p>${form('backup')}<div data-account-group="remove">${state.backup_email?`<details><summary>${th('settings.account.removeBackup')}</summary><p>${th('settings.account.removeQuestion')}</p><button type="button" data-account-purpose="backup" data-account-action="remove"${blocked?' disabled':''}>${th('settings.account.removeBackup')}</button></details>`:''}${feedback('remove')}</div>`}
  </section>`;
}
export function bindAccountEmail(host,{api,reload,current=()=>true,i18n}) {
  const panel=host.querySelector('#account');if(!panel)return;
  const {t}=words(i18n);
  let busy=false,readbackRequired=false;
  const act=async(purpose,action,values={})=>{
    if(busy||readbackRequired||!current())return;busy=true;
    const group=action==='remove'?'remove':purpose,errorRegion=panel.querySelector(`[data-account-error="${group}"]`),statusSelector=`[data-account-status="${group}"]`;
    errorRegion.textContent='';
    const controls=[...panel.querySelectorAll('input,button')],disabled=controls.map(c=>c.disabled);controls.forEach(c=>{c.disabled=true;});
    try {
      const result=await api('account-email/'+purpose,'POST',{action,...values});
      if(!current())return;
      await reload(result.message!=null?serverText(result,result.message,i18n):t(action==='confirm'?(purpose==='change'?'settings.account.message.changed':'settings.account.message.confirmed'):action==='remove'?'settings.account.message.removed':'settings.account.message.cancelled'),action==='request'?`[data-account-form="${purpose}"] input`:statusSelector,group);
    } catch(error) {
      if(current()){
        readbackRequired=true;
        errorRegion.textContent=t('settings.account.readBack',{error:serverText(error,error.message,i18n)});
        // An unknown write result must be read back before a manual retry.
        const button=panel.ownerDocument.createElement('button');button.type='button';button.textContent=t('settings.account.reload');button.addEventListener('click',()=>{if(current())void reload('',statusSelector,group);});errorRegion.append(button);errorRegion.focus();
      }
    } finally {busy=false;if(current()&&!readbackRequired)controls.forEach((c,i)=>{c.disabled=disabled[i];});}
  };
  panel.addEventListener('submit',event=>{
    const form=event.target.closest('[data-account-form]');if(!form)return;event.preventDefault();event.stopPropagation();
    if(form.reportValidity())void act(form.dataset.accountForm,form.dataset.accountAction,Object.fromEntries(new FormData(form)));
  });
  panel.addEventListener('click',event=>{
    const button=event.target.closest('[data-account-purpose]');if(button)void act(button.dataset.accountPurpose,button.dataset.accountAction);
    if(event.target.closest('[data-account-reload]')&&current())void reload();
  });
}
const UNDO_STATES=Object.freeze({loading:'settings.account.undo.checking',valid:'settings.account.undo.valid',expired:'settings.account.undo.expired',taken:'settings.account.undo.taken',restored:'settings.account.undo.restored'});
export function renderUndo(state='loading',i18n) {
  const {t,th}=words(i18n);
  return `<main class="login-page"><div class="brand">${BRAND.logo}<span>${BRAND.name}</span></div><section class="login-card"><h1>${th('settings.account.undo.title')}</h1><p role="status" tabindex="-1" data-undo-status>${e(t(Object.hasOwn(UNDO_STATES,state)?UNDO_STATES[state]:UNDO_STATES.expired))}</p>${state==='valid'?`<button type="button" class="primary" data-undo-confirm>${th('settings.account.undo.button')}</button>`:''}<p class="form-error" role="alert" data-undo-error></p><p><a href="/login">${th('shell.login.signInLink')}</a></p></section></main>`;
}
export function undoDocument(i18n) {
  const {t,th}=words(i18n);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(pageTitle(t('settings.account.undo.title'),'',i18n))}</title><script src="/theme.js"></script><link rel="stylesheet" href="/styles.css"><script type="module" src="/account-undo.js"></script></head><body><div id="undo-root">${renderUndo('loading',i18n)}</div><noscript>${th('settings.account.undo.noscript')}</noscript></body></html>`;
}
