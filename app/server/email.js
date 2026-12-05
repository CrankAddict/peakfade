import { HttpError } from './auth.js';
import { SUPPORT_TOPICS, appDetailsText } from '../public/lib/support.js';
import { neutralReminder } from '../public/lib/reminders.js';
import { formatTime } from '../public/lib/time.js';

export const EMAIL_ENDPOINT = 'https://eu-api.smtp2go.com/v3/email/send';
// One automatic sender per purpose, so each can be tracked in SMTP2GO. None of them receives mail;
// every person-facing email sets Reply-To support@, which is the only address people write to.
export const SENDERS = Object.freeze({
  login: 'Peakfade <login@peakfade.com>',
  account: 'Peakfade <account@peakfade.com>',
  reminders: 'Peakfade <reminder@peakfade.com>',
  invites: 'Peakfade <invite@peakfade.com>',
  supportForm: 'Peakfade support form <form@peakfade.com>',
  supportCopy: 'Peakfade <form@peakfade.com>',
});
export const HELP_LINE = 'Need help? Reply to this email or write to support@peakfade.com.';
export function inactiveEmail(email,{days,deletionAt,settings},appRoot) {
  if(![30,7].includes(days))throw new Error('Invalid inactivity warning.');
  const root=new URL(appRoot);
  if(root.protocol!=='https:'||root.username||root.password||root.pathname!=='/'||root.search||root.hash||/REPLACE_/i.test(root.href))throw new Error('Invalid app root');
  return {sender:SENDERS.account,to:[email],subject:days===30?'Your Peakfade account is scheduled for deletion':'Reminder: your Peakfade account is scheduled for deletion',
    text_body:`Your Peakfade account has not been used recently. Accounts are deleted after 2 years without use.\n\nYour account and its data are scheduled for deletion on ${formatTime(deletionAt,settings)} (${settings.timezone}).\n\nTo keep your account, sign in or open Peakfade before that date: ${root.href}\nAny use starts a new 2-year period.\n\nTo download your data first, open Settings > Your data.\n\n${HELP_LINE}\n`,
    custom_headers:[{header:'Reply-To',value:'support@peakfade.com'}],fastaccept:false};
}
export async function sendInactiveEmail(env,email,details,fetcher=fetch) {
  try {
    const response=await fetcher(EMAIL_ENDPOINT,{method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000),
      headers:{'Content-Type':'application/json','X-Smtp2go-Api-Key':env.SMTP2GO_API_KEY},body:JSON.stringify(inactiveEmail(email,details,env.COACH_APP_ROOT))});
    const data=(await response.json())?.data;
    if(response.status===200&&!response.redirected&&data?.succeeded===1&&data?.failed===0&&Array.isArray(data.failures)&&!data.failures.length&&!data.error&&!data.error_code)return 'sent';
    // Retry only an explicit zero-acceptance rejection, never a timeout, an
    // unreadable response, redirect or contradictory provider response.
    if(!response.redirected&&!(response.status>=300&&response.status<400)&&data?.succeeded===0&&(data?.failed===1||data?.error||data?.error_code))return 'failed';
    return 'unknown';
  } catch { return 'unknown'; }
}
export const REMINDER_SETTINGS_LINE = 'Change or turn off these emails in Settings › Reminders and notifications.';
export function maskEmail(email) {
  const [local,domain]=email.split('@'),parts=domain.split('.');
  return `${local[0]}***@${parts[0][0]}***.${parts.at(-1)}`;
}
export function accountEmail(email,{kind,code,address,at,settings,undoURL}={}) {
  const messages={
    change_code:`Your Peakfade change-email code is ${code}.`,
    backup_code:`Your Peakfade backup-email code is ${code}.`,
    changed:`Your Peakfade sign-in email was changed to ${address?maskEmail(address):''}.`,
    backup_added:`A backup email, ${address?maskEmail(address):''}, was added to your Peakfade account.`,
    backup_changed:`Your Peakfade backup email was changed to ${address?maskEmail(address):''}.`,
    backup_removed:`The backup email ${address?maskEmail(address):''} was removed from your Peakfade account.`,
    backup_login:`Someone signed in to your Peakfade account using your backup email ${address?maskEmail(address):''}.`,
  };
  if(!Object.hasOwn(messages,kind))throw new Error('Unknown account email.');
  const isCode=kind.endsWith('_code');
  const text=[messages[kind],isCode?'Enter this code in Settings within 10 minutes. It cannot sign you in. Use the newest code. Do not share it.':`When: ${formatTime(at,settings)} (${settings.timezone}).`,
    undoURL?`If this was not you, open this link within 7 days and choose Undo email change:\n${undoURL}\n\nOpening the link does not change anything. Undo restores the previous sign-in email, removes the backup email and signs out every device.`:
      isCode?'If you did not request this, ignore this email.':'If this was not you, review your account in Peakfade. Support cannot restore accounts.',HELP_LINE].join('\n\n')+'\n';
  return {sender:SENDERS.account,to:[email],subject:isCode?'Your Peakfade account confirmation code':'Peakfade account notice',text_body:text,
    custom_headers:[{header:'Reply-To',value:'support@peakfade.com'}],fastaccept:false};
}
// A failed or ambiguous attempt is never silently resent or allowed to roll back
// an already committed account change. No recipient/delivery detail is returned.
export async function sendAccountEmail(env,email,details,fetcher=fetch) {
  try {
    const response=await fetcher(EMAIL_ENDPOINT,{method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000),
      headers:{'Content-Type':'application/json','X-Smtp2go-Api-Key':env.SMTP2GO_API_KEY},body:JSON.stringify(accountEmail(email,details))});
    const data=(await response.json())?.data;
    return response.status===200&&!response.redirected&&data?.succeeded===1&&data?.failed===0&&Array.isArray(data.failures)&&!data.failures.length&&!data.error&&!data.error_code?'sent':'unknown';
  } catch { return 'unknown'; }
}
export function loginEmail(email, code) {
  const text = `Your Peakfade sign-in code is ${code}\n\nEnter it in Peakfade within 10 minutes. This code can be used once.\n\nIf you did not request this code, you can ignore this email. Do not share the code with anyone.\n\n${HELP_LINE}\n`;
  return {
    sender: SENDERS.login, to: [email], subject: 'Your Peakfade sign-in code',
    text_body: text,
    html_body: `<p>Your Peakfade sign-in code is <strong>${code}</strong></p><p>Enter it in Peakfade within 10 minutes. This code can be used once.</p><p>If you did not request this code, you can ignore this email. Do not share the code with anyone.</p><p>${HELP_LINE}</p>`,
    custom_headers: [{ header: 'Reply-To', value: 'support@peakfade.com' }], fastaccept: false,
  };
}
export async function sendLoginEmail(env, email, code, fetcher = fetch) {
  try {
    const response = await fetcher(EMAIL_ENDPOINT, {
      method: 'POST', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', 'X-Smtp2go-Api-Key': env.SMTP2GO_API_KEY },
      body: JSON.stringify(loginEmail(email, code)),
    });
    const result = await response.json(), data = result?.data;
    if (response.status !== 200 || response.redirected || data?.error || data?.error_code ||
        data?.succeeded !== 1 || data?.failed !== 0 || !Array.isArray(data?.failures) || data.failures.length) throw new Error('Email failed');
  } catch { throw new HttpError(503, 'Could not send a code. Please try again later.', 'code_send_failed'); }
}

const escapeMail = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export function reminderEmail(email,kind,prefs,appRoot) {
  if(!['reminder','again','coach','supply'].includes(kind))throw new Error('Unknown notification kind.');
  const root=new URL(appRoot);
  if(root.protocol!=='https:'||root.username||root.password||root.pathname!=='/'||root.search||root.hash||/REPLACE_/i.test(appRoot))throw new Error('Invalid app root');
  root.hash='overview';
  // Only a closed set of neutral strings reaches either mail body or subject.
  // No plan, supply, dose, free text or full-details value is interpolated.
  const message=neutralReminder(kind,prefs),{custom_headers,fastaccept}=loginEmail(email,'');
  return {sender:SENDERS.reminders,custom_headers,fastaccept,to:[email],subject:'Peakfade reminder',
    text_body:`${message}\n\nOpen Peakfade: ${root.href}\n\n${REMINDER_SETTINGS_LINE}\n${HELP_LINE}\n`,
    html_body:`<p>${escapeMail(message)}</p><p><a href="${escapeMail(root.href)}">Open Peakfade</a></p><p>${escapeMail(REMINDER_SETTINGS_LINE)}</p><p>${escapeMail(HELP_LINE)}</p>`};
}
export async function sendReminderEmail(env,email,kind,prefs,fetcher=fetch) {
  const response=await fetcher(EMAIL_ENDPOINT,{method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json','X-Smtp2go-Api-Key':env.SMTP2GO_API_KEY},body:JSON.stringify(reminderEmail(email,kind,prefs,env.COACH_APP_ROOT))});
  const data=(await response.json())?.data;
  return response.status===200&&!response.redirected&&data?.succeeded===1&&data?.failed===0&&Array.isArray(data.failures)&&!data.failures.length&&!data.error&&!data.error_code?'sent':'unknown';
}
export function coachInviteEmail(email, row, appRoot) {
  const root = new URL(appRoot);
  if (root.protocol !== 'https:' || root.username || root.password || root.pathname !== '/' || root.search || root.hash || /REPLACE_/i.test(appRoot)) throw new Error('Invalid app root');
  const expires = new Date(row.expires_at).toISOString().replace('T', ' ').replace(':00.000Z', ' UTC');
  const paragraphs = [
    `${row.shared_name} has invited you to view their Peakfade data, including their logs and notes.`,
    `Sign in to Peakfade with ${email}, the email this invitation was sent to. Then review the invitation and choose whether to accept. The permission offered is shown before you accept.`,
    'Peakfade is currently private. Your email may need to be approved for app access first. This invitation does not give immediate access. If you cannot reach Peakfade, contact the person who invited you.',
    `This invitation expires on ${expires}. If it expires, ask for another invitation.`,
    'Already use Peakfade? Keep using the same account for your own data. If you were not expecting this invitation, you can ignore it. No data is shared with you unless you accept.',
  ];
  const {custom_headers, fastaccept} = loginEmail(email, '');
  return {sender: SENDERS.invites, custom_headers, fastaccept, to:[email], subject:"You've been invited to Peakfade",
    text_body: paragraphs.join('\n\n') + `\n\nOpen Peakfade: ${root.href}\n\n${HELP_LINE}\n`,
    html_body: paragraphs.map(p => `<p>${escapeMail(p)}</p>`).join('') + `<p><a href="${escapeMail(root.href)}">Open Peakfade</a></p><p>${escapeMail(HELP_LINE)}</p>`};
}
export async function sendCoachInviteEmail(env, email, row, fetcher = fetch) {
  let mail;
  try {
    if (!env.SMTP2GO_API_KEY) throw new Error();
    mail = coachInviteEmail(email, row, env.COACH_APP_ROOT);
  } catch { return 'failed'; }
  // A network error/timeout is ambiguous: the provider may have accepted mail.
  try {
    const response = await fetcher(EMAIL_ENDPOINT, {method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000),
      headers:{'Content-Type':'application/json','X-Smtp2go-Api-Key':env.SMTP2GO_API_KEY},body:JSON.stringify(mail)});
    const data = (await response.json())?.data;
    if (response.status === 200 && !response.redirected && data?.succeeded === 1 && data?.failed === 0 && Array.isArray(data.failures) && !data.failures.length && !data.error && !data.error_code) return 'sent';
    if (!response.redirected && data?.succeeded === 0 && (data?.failed === 1 || data?.error || data?.error_code)) return 'failed';
    return 'unknown';
  } catch { return 'unknown'; }
}

export function supportEmail(email, row) {
  // Refuse unsafe addresses, even if a future identity adapter is less strict.
  if (typeof email!=='string' || email.length>254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z0-9-]+$/i.test(email)) throw new Error('Invalid reply address');
  const [local,domain]=email.split('@');
  if(local.length>64||local.startsWith('.')||local.endsWith('.')||local.includes('..')||domain.split('.').some(label=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))throw new Error('Invalid reply address');
  const label=SUPPORT_TOPICS[row.topic];if(!label)throw new Error('Invalid topic');
  const clean=value=>value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').replace(/\s+/g,' ').trim();
  const firstWords=clean(row.message).split(' ').slice(0,12).join(' ');
  const subject=Array.from(`Peakfade support · ${label} · ${firstWords}`).slice(0,160).join('');
  return {sender:SENDERS.supportForm,to:['support@peakfade.com'],subject,
    text_body:`Topic: ${label}\nAccount email: ${email}\nReference: ${row.id}\n\nMessage:\n${row.message}\n${row.app_details?`\nApp details:\n${appDetailsText(JSON.parse(row.app_details))}\n`:''}`,
    custom_headers:[{header:'Reply-To',value:email}],fastaccept:false};
}
export function supportCopyEmail(email,row) {
  // Reuse the same address and subject guards as the support notification.
  const mail=supportEmail(email,row);
  return {...mail,sender:SENDERS.supportCopy,to:[email],
    text_body:`This is a copy of the message you sent to Peakfade support.\n\n${mail.text_body.replace(/\s+$/,'')}\n\n${HELP_LINE}\n`,
    custom_headers:[{header:'Reply-To',value:'support@peakfade.com'}]};
}
export async function sendSupportEmail(env,email,row,fetcher=fetch,{copy=false}={}) {
  if (!env.SMTP2GO_API_KEY) throw new Error('Email is not configured');
  const response=await fetcher(EMAIL_ENDPOINT,{
    method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json','X-Smtp2go-Api-Key':env.SMTP2GO_API_KEY},body:JSON.stringify(copy?supportCopyEmail(email,row):supportEmail(email,row)),
  });
  const data=(await response.json())?.data;
  if(response.status!==200||response.redirected||data?.error||data?.error_code||data?.succeeded!==1||data?.failed!==0||!Array.isArray(data?.failures)||data.failures.length)throw new Error('Email failed');
}
