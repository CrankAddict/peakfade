import { escapeHTML as e } from './chart.js';
import { BRAND } from './brand.js';
export function renderAccountEmail(data,{now=Date.now()}={}) {
  if(data.view_context||data.auth_mode!=='own')return '';
  const state=data.account_email_state??{},blocked=state.cooldown_until>now;
  const feedback=group=>`<p class="fine" data-account-status="${group}" role="status" tabindex="-1">${e(state.feedback?.[group]?.message??'')}</p><p class="form-error" data-account-error="${group}" role="alert" tabindex="-1">${e(state.feedback?.[group]?.error??'')}</p>`;
  const form=purpose=>{
    const pending=state.pending?.find(p=>p.purpose===purpose),title=purpose==='change'?'Change email':state.backup_email?'Change backup email':'Add backup email';
    return `<div data-account-group="${purpose}"><details${pending?' open':''}><summary>${title}</summary>${pending?`<p class="account-email">Code sent to ${e(pending.email)} if this address can be used.</p><form data-account-form="${purpose}" data-account-action="confirm"><label>Confirmation code<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required aria-describedby="${purpose}-code-help"></label><p class="fine" id="${purpose}-code-help">Use the newest code within 10 minutes. Nothing changes until you confirm.</p><div class="button-row"><button class="primary"${blocked?' disabled':''}>Confirm ${purpose==='change'?'email change':'backup email'}</button><button type="button" data-account-purpose="${purpose}" data-account-action="cancel">Cancel pending ${purpose==='change'?'change':'backup'}</button></div></form>`:`<form data-account-form="${purpose}" data-account-action="request"><label>${purpose==='change'?'New sign-in email':'Backup email address'}<input name="email" type="email" autocomplete="email" maxlength="254" required aria-describedby="account-confirm-help"></label><button class="primary"${blocked?' disabled':''}>Send confirmation code</button></form>`}</details>${feedback(purpose)}</div>`;
  };
  return `<section class="panel sign-out-panel" id="account"${state.loading?' aria-busy="true"':''}><h2>Account</h2><p class="fine account-email">Signed in as ${e(state.email??data.account_email??'')} on this device.</p><button type="button" data-sign-out>Sign out</button>
    <p class="fine" id="account-confirm-help">Your sign-in email is how you access Peakfade. Confirm a new address before it changes.</p>
    ${state.backup_login?'<p class="notice" role="status">You signed in with your backup email. Update your sign-in email so you can keep accessing your account.</p>':''}
    ${blocked?'<p class="notice">Email changes are paused for 24 hours after an undo.</p>':''}
    ${state.loading?'<p class="muted" role="status">Loading…</p>':state.error?`<p role="alert">${e(state.error)}</p><button type="button" data-account-reload>Reload account settings</button>`:`${form('change')}<h3>Backup email</h3><p class="fine">Your only way back in if you lose access to your sign-in email and are signed out. Support cannot restore accounts.</p><p class="account-email">${state.backup_email?e(state.backup_email)+' · Confirmed':'No backup email.'}</p>${form('backup')}<div data-account-group="remove">${state.backup_email?`<details><summary>Remove backup email</summary><p>You will lose this way back in. Remove it?</p><button type="button" data-account-purpose="backup" data-account-action="remove"${blocked?' disabled':''}>Remove backup email</button></details>`:''}${feedback('remove')}</div>`}
  </section>`;
}
export function bindAccountEmail(host,{api,reload,current=()=>true}) {
  const panel=host.querySelector('#account');if(!panel)return;
  let busy=false,readbackRequired=false;
  const act=async(purpose,action,values={})=>{
    if(busy||readbackRequired||!current())return;busy=true;
    const group=action==='remove'?'remove':purpose,errorRegion=panel.querySelector(`[data-account-error="${group}"]`),statusSelector=`[data-account-status="${group}"]`;
    errorRegion.textContent='';
    const controls=[...panel.querySelectorAll('input,button')],disabled=controls.map(c=>c.disabled);controls.forEach(c=>{c.disabled=true;});
    try {
      const result=await api('account-email/'+purpose,'POST',{action,...values});
      if(!current())return;
      await reload(result.message??(action==='confirm'?(purpose==='change'?'Sign-in email changed.':'Backup email confirmed.'):action==='remove'?'Backup email removed.':'Pending request cancelled.'),action==='request'?`[data-account-form="${purpose}"] input`:statusSelector,group);
    } catch(error) {
      if(current()){
        readbackRequired=true;
        errorRegion.textContent=error.message+' Reload account settings before trying again.';
        // An unknown write result must be read back before a manual retry.
        const button=panel.ownerDocument.createElement('button');button.type='button';button.textContent='Reload account settings';button.addEventListener('click',()=>{if(current())void reload('',statusSelector,group);});errorRegion.append(button);errorRegion.focus();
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
export function renderUndo(state='loading') {
  const copy={loading:'Checking the link…',valid:'Undo restores your previous sign-in email, removes the backup email and signs out every device. Email changes will be paused for 24 hours.',expired:'This link has expired or has already been used. No change was made.',taken:'The previous address is no longer available. It cannot be restored. No change was made. If you are still signed in, use Settings to choose another address. Support cannot restore accounts.',restored:'Your previous sign-in email is restored. Every device is signed out and the backup email is removed. Sign in with the restored address.'};
  return `<main class="login-page"><div class="brand">${BRAND.logo}<span>${BRAND.name}</span></div><section class="login-card"><h1>Undo email change</h1><p role="status" tabindex="-1" data-undo-status>${e(copy[state]??copy.expired)}</p>${state==='valid'?'<button type="button" class="primary" data-undo-confirm>Undo email change</button>':''}<p class="form-error" role="alert" data-undo-error></p><p><a href="/login">Sign in to Peakfade</a></p></section></main>`;
}
export function undoDocument() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Undo email change · Peakfade</title><script src="/theme.js"></script><link rel="stylesheet" href="/styles.css"><script type="module" src="/account-undo.js"></script></head><body><div id="undo-root">${renderUndo()}</div><noscript>Turn on JavaScript to inspect this link. Opening it does not change your account.</noscript></body></html>`;
}
