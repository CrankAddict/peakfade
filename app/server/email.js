import { HttpError } from './auth.js';
import { SUPPORT_TOPICS, appDetailsText } from '../public/lib/support.js';
import { neutralReminder, reminderWords } from '../public/lib/reminders.js';
import { formatTime, formatClock, dateFormat } from '../public/lib/time.js';
import { fillText, textsFor } from '../public/lib/language.js';

// Round 4 part 3: every person-facing email is worded by a language: the account's saved language (English for none), and
// the sign-in code email by the sign-in page's. These are the Worker's own texts, kept by language; the Worker reaches no
// app catalog. Spanish joins here (rounds 5 and 6). The support team's notification stays English (support@peakfade.com).
// texts (the last parameter of each email) lets a test supply another language through the same choice.
export const EMAIL_TEXT = Object.freeze({en:Object.freeze({locale:'en-GB',
  help:'Need help? Reply to this email or write to support@peakfade.com.',
  inactiveSubject30:'Your Peakfade account is scheduled for deletion',inactiveSubject7:'Reminder: your Peakfade account is scheduled for deletion',
  inactiveUnused:'Your Peakfade account has not been used recently. Accounts are deleted after 2 years without use.',
  inactiveScheduled:'Your account and its data are scheduled for deletion on {date} ({zone}).',
  inactiveKeep:'To keep your account, sign in or open Peakfade before that date: {url}\nAny use starts a new 2-year period.',
  inactiveDownload:'To download your data first, open Settings > Your data.',
  accountChangeCode:'Your Peakfade change-email code is {code}.',accountBackupCode:'Your Peakfade backup-email code is {code}.',
  accountChanged:'Your Peakfade sign-in email was changed to {address}.',accountBackupAdded:'A backup email, {address}, was added to your Peakfade account.',
  accountBackupChanged:'Your Peakfade backup email was changed to {address}.',accountBackupRemoved:'The backup email {address} was removed from your Peakfade account.',
  accountBackupLogin:'Someone signed in to your Peakfade account using your backup email {address}.',
  accountCodeUse:'Enter this code in Settings within 10 minutes. It cannot sign you in. Use the newest code. Do not share it.',
  accountWhen:'When: {time} ({zone}).',
  accountUndo:'If this was not you, open this link within 7 days and choose Undo email change:\n{url}\n\nOpening the link does not change anything. Undo restores the previous sign-in email, removes the backup email and signs out every device.',
  accountCodeIgnore:'If you did not request this, ignore this email.',accountNotYou:'If this was not you, review your account in Peakfade. Support cannot restore accounts.',
  accountCodeSubject:'Your Peakfade account confirmation code',
  // Wording round (104r): one subject per account notice.
  accountChangedSubject:'Peakfade: sign-in email changed',accountBackupAddedSubject:'Peakfade: backup email added',
  accountBackupChangedSubject:'Peakfade: backup email changed',accountBackupRemovedSubject:'Peakfade: backup email removed',
  accountBackupLoginSubject:'Peakfade: signed in with your backup email',
  loginSubject:'Your Peakfade sign-in code',loginCode:'Your Peakfade sign-in code is {code}',
  loginEnter:'Enter it in Peakfade within 10 minutes. This code can be used once.',
  loginIgnore:'If you did not request this code, you can ignore this email. Do not share the code with anyone.',
  reminderSettings:'Change or turn off these emails in Settings > Reminders and notifications.',openLine:'{open}: {url}',
  inviteSubject:"You've been invited to Peakfade",inviteFrom:'{name} has invited you to view their Peakfade data, including their logs and notes.',
  inviteSignIn:'Sign in to Peakfade with {email}, the email this invitation was sent to. Then review the invitation and choose whether to accept. The permission offered is shown before you accept.',
  invitePrivate:'Peakfade is currently private. Your email may need to be approved for app access first. This invitation does not give immediate access. If you cannot reach Peakfade, contact the person who invited you.',
  inviteExpires:'This invitation expires on {expires}. If it expires, ask for another invitation.',
  // 104q: {expires} is the date (day month year) and 24-hour time in UTC, in this language's locale.
  inviteExpiresAt:'{date} at {time} (UTC)',
  inviteAlready:'Already use Peakfade? Keep using the same account for your own data. If you were not expecting this invitation, you can ignore it. No data is shared with you unless you accept.',
  supportCopy:'This is a copy of the message you sent to Peakfade support.',supportSubject:'Peakfade support · {topic} · {words}',
  supportTopic:'Topic: {topic}',supportAccount:'Account email: {email}',supportReference:'Reference: {reference}',supportMessage:'Message:',supportDetails:'App details:',
  supportDetailsLine:'Peakfade {version}, {browser} on {os}, {width} × {height}, {display}, {theme} theme, time zone {zone}',
  topics:Object.freeze({...SUPPORT_TOPICS}),
  detailWords:Object.freeze({'Unknown browser':'Unknown browser','Unknown OS':'Unknown OS','installed app':'installed app','browser tab':'browser tab',light:'light',dark:'dark'}),
})});
export const emailWords = (language, texts = EMAIL_TEXT) => textsFor(texts, language);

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
export const HELP_LINE = EMAIL_TEXT.en.help;
// settings.language: the account's saved language (inactive-accounts.js reads it with the time zone).
export function inactiveEmail(email,{days,deletionAt,settings},appRoot,texts=EMAIL_TEXT) {
  if(![30,7].includes(days))throw new Error('Invalid inactivity warning.');
  const root=new URL(appRoot);
  if(root.protocol!=='https:'||root.username||root.password||root.pathname!=='/'||root.search||root.hash||/REPLACE_/i.test(root.href))throw new Error('Invalid app root');
  const w=emailWords(settings.language,texts);
  return {sender:SENDERS.account,to:[email],subject:days===30?w.inactiveSubject30:w.inactiveSubject7,
    text_body:[w.inactiveUnused,fillText(w.inactiveScheduled,{date:formatTime(deletionAt,{...settings,locale:w.locale}),zone:settings.timezone}),
      fillText(w.inactiveKeep,{url:root.href}),w.inactiveDownload,w.help].join('\n\n')+'\n',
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
export const REMINDER_SETTINGS_LINE = EMAIL_TEXT.en.reminderSettings;
export function maskEmail(email) {
  const [local,domain]=email.split('@'),parts=domain.split('.');
  return `${local[0]}***@${parts[0][0]}***.${parts.at(-1)}`;
}
// language: the account's saved language (account-email.js and own-login.js read it with the time zone).
export function accountEmail(email,{kind,code,address,at,settings,undoURL,language}={},texts=EMAIL_TEXT) {
  const w=emailWords(language,texts),masked=address?maskEmail(address):'';
  const messages={
    change_code:fillText(w.accountChangeCode,{code}),
    backup_code:fillText(w.accountBackupCode,{code}),
    changed:fillText(w.accountChanged,{address:masked}),
    backup_added:fillText(w.accountBackupAdded,{address:masked}),
    backup_changed:fillText(w.accountBackupChanged,{address:masked}),
    backup_removed:fillText(w.accountBackupRemoved,{address:masked}),
    backup_login:fillText(w.accountBackupLogin,{address:masked}),
  };
  if(!Object.hasOwn(messages,kind))throw new Error('Unknown account email.');
  const isCode=kind.endsWith('_code');
  const subjects={changed:w.accountChangedSubject,backup_added:w.accountBackupAddedSubject,backup_changed:w.accountBackupChangedSubject,
    backup_removed:w.accountBackupRemovedSubject,backup_login:w.accountBackupLoginSubject};
  const text=[messages[kind],isCode?w.accountCodeUse:fillText(w.accountWhen,{time:formatTime(at,{...settings,locale:w.locale}),zone:settings.timezone}),
    undoURL?fillText(w.accountUndo,{url:undoURL}):
      isCode?w.accountCodeIgnore:w.accountNotYou,w.help].join('\n\n')+'\n';
  return {sender:SENDERS.account,to:[email],subject:isCode?w.accountCodeSubject:subjects[kind],text_body:text,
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
// language: the sign-in page's (login.js sends it with the request); none is English. The HTML body escapes its words.
export function loginEmail(email, code, language, texts = EMAIL_TEXT) {
  const w = emailWords(language, texts);
  const text = [fillText(w.loginCode, { code }), w.loginEnter, w.loginIgnore, w.help].join('\n\n') + '\n';
  return {
    sender: SENDERS.login, to: [email], subject: w.loginSubject,
    text_body: text,
    html_body: `<p>${escapeMail(w.loginCode).replace('{code}', `<strong>${escapeMail(code)}</strong>`)}</p><p>${escapeMail(w.loginEnter)}</p><p>${escapeMail(w.loginIgnore)}</p><p>${escapeMail(w.help)}</p>`,
    custom_headers: [{ header: 'Reply-To', value: 'support@peakfade.com' }], fastaccept: false,
  };
}
export async function sendLoginEmail(env, email, code, fetcher = fetch, language) {
  try {
    const response = await fetcher(EMAIL_ENDPOINT, {
      method: 'POST', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', 'X-Smtp2go-Api-Key': env.SMTP2GO_API_KEY },
      body: JSON.stringify(loginEmail(email, code, language)),
    });
    const result = await response.json(), data = result?.data;
    if (response.status !== 200 || response.redirected || data?.error || data?.error_code ||
        data?.succeeded !== 1 || data?.failed !== 0 || !Array.isArray(data?.failures) || data.failures.length) throw new Error('Email failed');
  } catch { throw new HttpError(503, 'Could not send a code. Please try again later.', 'code_send_failed'); }
}

const escapeMail = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
// prefs.language: the account's saved language (reminders.js reads it with the preferences). The subject, message and
// link words are reminders.js REMINDER_WORDS, which Settings' preview shows.
export function reminderEmail(email,kind,prefs,appRoot,texts=EMAIL_TEXT,reminderTexts) {
  if(!['reminder','again','coach','supply'].includes(kind))throw new Error('Unknown notification kind.');
  const root=new URL(appRoot);
  if(root.protocol!=='https:'||root.username||root.password||root.pathname!=='/'||root.search||root.hash||/REPLACE_/i.test(appRoot))throw new Error('Invalid app root');
  root.hash='overview';
  // Only a closed set of neutral strings reaches either mail body or subject.
  // No plan, supply, dose, free text or full-details value is interpolated.
  const language=prefs.language,w=emailWords(language,texts),r=reminderTexts?textsFor(reminderTexts,language):reminderWords(language);
  const message=neutralReminder(kind,prefs,language,reminderTexts),{custom_headers,fastaccept}=loginEmail(email,'');
  return {sender:SENDERS.reminders,custom_headers,fastaccept,to:[email],subject:r.subject,
    text_body:`${message}\n\n${fillText(w.openLine,{open:r.open,url:root.href})}\n\n${w.reminderSettings}\n${w.help}\n`,
    html_body:`<p>${escapeMail(message)}</p><p><a href="${escapeMail(root.href)}">${escapeMail(r.open)}</a></p><p>${escapeMail(w.reminderSettings)}</p><p>${escapeMail(w.help)}</p>`};
}
export async function sendReminderEmail(env,email,kind,prefs,fetcher=fetch) {
  const response=await fetcher(EMAIL_ENDPOINT,{method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json','X-Smtp2go-Api-Key':env.SMTP2GO_API_KEY},body:JSON.stringify(reminderEmail(email,kind,prefs,env.COACH_APP_ROOT))});
  const data=(await response.json())?.data;
  return response.status===200&&!response.redirected&&data?.succeeded===1&&data?.failed===0&&Array.isArray(data.failures)&&!data.failures.length&&!data.error&&!data.error_code?'sent':'unknown';
}
// language: the inviting account's saved language (coaches.js), as the invited person may have no account yet.
export function coachInviteEmail(email, row, appRoot, language, texts = EMAIL_TEXT, reminderTexts) {
  const root = new URL(appRoot);
  if (root.protocol !== 'https:' || root.username || root.password || root.pathname !== '/' || root.search || root.hash || /REPLACE_/i.test(appRoot)) throw new Error('Invalid app root');
  const w = emailWords(language, texts), open = reminderWords(language, reminderTexts).open;
  const at = new Date(row.expires_at), expires = fillText(w.inviteExpiresAt, {
    date: dateFormat({ timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }, w.locale).format(at),
    time: formatClock(at, { timezone: 'UTC', time_format: '24', locale: w.locale }) });
  const paragraphs = [
    fillText(w.inviteFrom, { name: row.shared_name }),
    fillText(w.inviteSignIn, { email }),
    w.invitePrivate,
    fillText(w.inviteExpires, { expires }),
    w.inviteAlready,
  ];
  const {custom_headers, fastaccept} = loginEmail(email, '');
  return {sender: SENDERS.invites, custom_headers, fastaccept, to:[email], subject: w.inviteSubject,
    text_body: paragraphs.join('\n\n') + `\n\n${fillText(w.openLine, { open, url: root.href })}\n\n${w.help}\n`,
    html_body: paragraphs.map(p => `<p>${escapeMail(p)}</p>`).join('') + `<p><a href="${escapeMail(root.href)}">${escapeMail(open)}</a></p><p>${escapeMail(w.help)}</p>`};
}
export async function sendCoachInviteEmail(env, email, row, fetcher = fetch, language) {
  let mail;
  try {
    if (!env.SMTP2GO_API_KEY) throw new Error();
    mail = coachInviteEmail(email, row, env.COACH_APP_ROOT, language);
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
// The person's copy, in their saved language (support.js reads it): the same message, its own words around it.
export function supportCopyEmail(email,row,language,texts=EMAIL_TEXT) {
  // Reuse the same address and subject guards as the support notification.
  const mail=supportEmail(email,row),w=emailWords(language,texts),topic=w.topics[row.topic];
  const clean=value=>value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').replace(/\s+/g,' ').trim();
  const word=value=>Object.hasOwn(w.detailWords,value)?w.detailWords[value]:value;
  const details=d=>fillText(w.supportDetailsLine,{version:d.app_version,browser:`${word(d.browser)}${d.browser_version?' '+d.browser_version:''}`,os:word(d.os),
    width:d.screen_width,height:d.screen_height,display:word(d.display_mode),theme:word(d.theme),zone:d.timezone});
  const body=`${fillText(w.supportTopic,{topic})}\n${fillText(w.supportAccount,{email})}\n${fillText(w.supportReference,{reference:row.id})}\n\n${w.supportMessage}\n${row.message}\n${row.app_details?`\n${w.supportDetails}\n${details(JSON.parse(row.app_details))}\n`:''}`;
  return {...mail,sender:SENDERS.supportCopy,to:[email],
    subject:Array.from(fillText(w.supportSubject,{topic,words:clean(row.message).split(' ').slice(0,12).join(' ')})).slice(0,160).join(''),
    text_body:`${w.supportCopy}\n\n${body.replace(/\s+$/,'')}\n\n${w.help}\n`,
    custom_headers:[{header:'Reply-To',value:'support@peakfade.com'}]};
}
export async function sendSupportEmail(env,email,row,fetcher=fetch,{copy=false,language=null}={}) {
  if (!env.SMTP2GO_API_KEY) throw new Error('Email is not configured');
  const response=await fetcher(EMAIL_ENDPOINT,{
    method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json','X-Smtp2go-Api-Key':env.SMTP2GO_API_KEY},body:JSON.stringify(copy?supportCopyEmail(email,row,language):supportEmail(email,row)),
  });
  const data=(await response.json())?.data;
  if(response.status!==200||response.redirected||data?.error||data?.error_code||data?.succeeded!==1||data?.failed!==0||!Array.isArray(data?.failures)||data.failures.length)throw new Error('Email failed');
}
