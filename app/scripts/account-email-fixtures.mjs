import { settingsPage } from '../public/lib/render.js';
import { renderLogin,renderLoginRecovery } from '../public/lib/login-ui.js';
import { renderUndo } from '../public/lib/account-email-ui.js';
import { accountEmail } from '../server/email.js';
import { escapeHTML as e } from '../public/lib/chart.js';
import { withLogs, plannerFixture } from './fixtures.mjs';
export const ACCOUNT_NOW=Date.parse('2026-11-16T10:30:00Z');
const kinds=['settings-current','settings-change','settings-pending','settings-allowlist','settings-success','backup-none','backup-pending','backup-confirmed','backup-removed','backup-login','login','undo-valid','undo-expired','undo-taken','undo-restored','email-change-code','email-backup-code','email-changed','email-changed-backup','email-backup-added','email-backup-changed','email-backup-changed-old','email-backup-removed','email-backup-removed-old','email-backup-login','recovery-valid','recovery-restored','recovery-expired','recovery-taken','recovery-error','backup-allowlist'];
export const ACCOUNT_EMAIL_VARIANTS=kinds.flatMap(kind=>[360,390,1280,1440].flatMap(width=>['light','dark'].map(theme=>({name:`account-${kind}-${width}-${theme}`,kind,width,theme}))));
export function renderAccountPreview({kind}) {
  if(kind==='login')return renderLogin({preview:true});
  if(kind.startsWith('recovery-'))return renderLoginRecovery({state:kind.slice(9),changedAt:'16 Nov 2026, 11:30 am (Europe/Copenhagen)'});
  if(kind.startsWith('undo-'))return renderUndo(kind.slice(5));
  if(kind.startsWith('email-')){
    const target=kind.endsWith('-old')?'old.backup@example.test':kind==='email-changed-backup'?'backup@example.test':'alex@example.test';
    const mailKind=kind==='email-changed-backup'?'changed':kind.slice(6).replace(/-old$/,'').replaceAll('-','_');
    const mail=accountEmail(target,{kind:mailKind,code:'012345',address:'new.address@example.test',at:ACCOUNT_NOW,settings:{timezone:'Europe/Copenhagen',time_format:'12'},...(mailKind==='changed'?{undoURL:'https://peakfade.test/account-undo#'+'a'.repeat(64)}:{})});
    return `<main class="account-email-preview"><h1>${e(mail.subject)}</h1><p>From: ${e(mail.sender)}<br>To: ${e(target)}<br>Reply-To: support@peakfade.com</p><pre>${e(mail.text_body)}</pre></main>`;
  }
  const data=withLogs(plannerFixture());data.auth_mode='own';data.account_email='alex@example.test';data.settings.timezone='Europe/Copenhagen';
  data.account_email_state={email:data.account_email,backup_email:null,pending:[]};const state=data.account_email_state;
  if(['backup-confirmed','backup-login'].includes(kind))state.backup_email='backup@example.test';
  if(kind==='backup-login')state.backup_login=true;
  if(['settings-pending','backup-pending'].includes(kind))state.pending=[{purpose:kind==='backup-pending'?'backup':'change',email:'new.address@example.test',expires_at:ACCOUNT_NOW+600000}];
  if(kind==='settings-success'){state.email='new.address@example.test';state.feedback={change:{message:'Sign-in email changed.'}};}
  if(kind==='backup-confirmed')state.feedback={backup:{message:'Backup email confirmed.'}};
  if(kind==='backup-removed')state.feedback={remove:{message:'Backup email removed.'}};
  if(kind.endsWith('-allowlist'))state.feedback={[kind==='backup-allowlist'?'backup':'change']:{error:'During the private test, this email must be approved first. Write to support@peakfade.com.'}};
  let html=settingsPage(data,{now:ACCOUNT_NOW,tab:'account'});
  if(['settings-change','settings-allowlist'].includes(kind))html=html.replace('<details><summary>Change email','<details open><summary>Change email');
  if(kind==='backup-allowlist')html=html.replace('<details><summary>Add backup email','<details open><summary>Add backup email');
  return html;
}
