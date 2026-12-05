import { BRAND, pageTitle } from './brand.js';
import { externalLink, mailLink, TIP_URL } from './support.js';
import { policyLinks } from './consent.js';
import { escapeHTML as e } from './chart.js';

// i18n-4-1: the sign-in page, its recovery state and login.js's own messages say their words through the catalog
// (shell.login.*, with the undo words of settings.account.* and the footer's tip link), in the translator passed as
// i18n. The Worker draws the sign-in page and reaches no catalog, so without one they are this English copy, which
// test/i18n.test.mjs holds equal to the catalog.
// i18n-4-2: the server's own refusals are said by their codes (loginRefusal) in the translator passed as i18n; without
// one, as login.js has before a language is known (part 3), they are the server's English as it sends them.
export const LOGIN_TEXT=Object.freeze({
  'settings.account.undo.button':'Undo email change',
  'settings.account.undo.restored':'Your previous sign-in email is restored. Every device is signed out and the backup email is removed. Sign in with the restored address.',
  'settings.account.undo.title':'Undo email change',
  'shell.footer.tip':'Tip on Ko-fi',
  'shell.login.checkEmail':'Check your email',
  'shell.login.checkPreview':'Security check (preview)',
  'shell.login.code':'Sign-in code',
  'shell.login.codeHelp':'The code expires after 10 minutes. Use the newest code.',
  'shell.login.codeSent':'Enter the 6-digit code sent to <email>{email}</email>.',
  'shell.login.email':'Email address',
  'shell.login.emails':'Emails also carry account notices, support replies and reminders you choose.',
  'shell.login.error.check':'Security check unavailable. Reload to try again.',
  'shell.login.error.checkFirst':'Complete the security check and try again.',
  'shell.login.error.offline':'You are offline or sign-in is unavailable. Reconnect and try again.',
  'shell.login.error.reload':'Sign-in could not be completed. Reload to try again.',
  'shell.login.error.retry':'Sign-in could not be completed. Please try again.',
  'shell.login.intro':'Sign in or create an account with your email.',
  'shell.login.lostAccess':'Lost access to your sign-in email? Enter your confirmed backup email here. Support cannot restore accounts.',
  'shell.login.newCode':'Send a new code or change email',
  'shell.login.noscript':'Turn on JavaScript to sign in.',
  'shell.login.recovery.changed':'Your email was changed',
  'shell.login.recovery.error':'The restore result could not be confirmed. Open the emailed undo link to check it, or request a new sign-in code before trying again.',
  'shell.login.recovery.expired':'This restore has expired or has already been used. No change was made.',
  'shell.login.recovery.taken':'The previous address is no longer available. It cannot be restored. No change was made. Support cannot restore accounts.',
  'shell.login.recovery.text':'You can use the undo link we emailed, or undo the change here. This restores your previous sign-in email, removes the backup email and signs out every device. Email changes will be paused for 24 hours.',
  'shell.login.recovery.valid':'This address was moved from a Peakfade account on {date}. You are not signed in.',
  'shell.login.reviewerCode':'Reviewer code',
  'shell.login.reviewerExpiry':'Complete this sign-in within 10 minutes.',
  'shell.login.reviewerText':'Use the code in your review instructions for <email>{email}</email>.',
  'shell.login.reviewerTitle':'Enter your reviewer code',
  'shell.login.sendCode':'Send code',
  'shell.login.signIn':'Sign in',
  'shell.login.signInLink':'Sign in to Peakfade',
  'shell.login.startAgain':'Start again or change email',
  'shell.login.welcome':'Welcome to Peakfade',
});
// t and th as the translator writes them (translate.js, which the Worker does not reach): th keeps the text's
// apostrophes, takes each <tag> from the code with its escaped text inside, and escapes the values.
const fill=(text,values,value)=>text.replace(/\{([a-z][A-Za-z]*)\}/g,(all,name)=>Object.hasOwn(values,name)?value(values[name]):all);
const textHTML=text=>text.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const tagged=(html,tags)=>html.replace(/&lt;([a-z][A-Za-z]*)&gt;([\s\S]*?)&lt;\/\1&gt;/g,(all,tag,inner)=>Object.hasOwn(tags,tag)?tags[tag](inner):inner);
const ENGLISH=Object.freeze({locale:'en-GB',t:(key,values={})=>fill(LOGIN_TEXT[key],values,value=>String(value??'')),th:(key,tags={},values={})=>fill(tagged(textHTML(LOGIN_TEXT[key]),tags),values,e)});
const words=i18n=>i18n??ENGLISH;
const strongEmail={email:html=>`<strong class="login-email">${html}</strong>`};
// login.js's own refusals, by code: check (the security check failed to load), checkFirst, reload, retry, offline.
const LOGIN_ERRORS=Object.freeze({check:'shell.login.error.check',checkFirst:'shell.login.error.checkFirst',reload:'shell.login.error.reload',retry:'shell.login.error.retry',offline:'shell.login.error.offline'});
export const loginError=(code,i18n)=>words(i18n).t(LOGIN_ERRORS[code]);
// The sign-in API's refusals by their code (server/own-login.js and the checks it shares).
const LOGIN_REFUSALS=Object.freeze({code_invalid:'errors.server.codeInvalid',code_send_failed:'errors.server.codeSendFailed',cross_origin:'errors.server.crossOrigin',
  demo_not_ready:'errors.server.demoNotReady',demo_sign_in:'errors.server.demoSignIn',email_invalid:'errors.server.emailInvalid',invalid_fields:'errors.server.invalidFields',
  invalid_json:'errors.server.invalidJson',json_required:'errors.server.jsonRequired',login_changed:'errors.server.loginChanged',login_check:'shell.login.error.checkFirst',
  login_check_unavailable:'errors.server.loginCheckUnavailable',login_too_many:'errors.server.loginTooMany',login_wait_minute:'errors.server.loginWaitMinute',
  method_not_allowed:'errors.server.methodNotAllowed',no_database:'errors.server.noDatabase',not_found:'errors.server.notFound',sign_in_unconfigured:'errors.server.signInUnconfigured',
  too_large:'errors.server.tooLarge'});
// result: the API's answer ({error, code}). Without its words, login.js's own retry message.
export const loginRefusal=(result,i18n)=>i18n&&Object.hasOwn(LOGIN_REFUSALS,result?.code??'')?i18n.t(LOGIN_REFUSALS[result.code]):result?.error||loginError('retry',i18n);
export function renderLogin({ step = 'email', email = '', siteKey = '', preview = false, i18n } = {}) {
  const { th } = words(i18n);
  if (step === 'reviewer') return `<main class="login-page"><div class="brand">${BRAND.logo}<span>${BRAND.name}</span></div><section class="login-card"><h1>${th('shell.login.reviewerTitle')}</h1><p>${th('shell.login.reviewerText', strongEmail, { email })}</p><form id="login-form" data-step="code"><label>${th('shell.login.reviewerCode')}<input name="code" type="password" pattern="[0-9a-f]{32}" maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false" required></label><p class="fine">${th('shell.login.reviewerExpiry')}</p><p class="form-error" id="login-error" role="alert"></p><button class="primary full">${th('shell.login.signIn')}</button></form><button class="login-back" type="button" data-login-back>${th('shell.login.startAgain')}</button><p class="fine">${policyLinks(i18n)}</p></section></main>`;
  return `<main class="login-page"><div class="brand">${BRAND.logo}<span>${BRAND.name}</span></div><section class="login-card"><h1>${th(step === 'code' ? 'shell.login.checkEmail' : 'shell.login.welcome')}</h1>
    ${step === 'code' ? `<p>${th('shell.login.codeSent', strongEmail, { email })}</p><form id="login-form" data-step="code"><label>${th('shell.login.code')}<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required aria-describedby="code-help"></label><p id="code-help" class="fine">${th('shell.login.codeHelp')}</p><p class="form-error" id="login-error" role="alert"></p><button class="primary full">${th('shell.login.signIn')}</button></form><button class="login-back" type="button" data-login-back>${th('shell.login.newCode')}</button>`
      : `<p>${th('shell.login.intro')}</p><form id="login-form" data-step="email"><label>${th('shell.login.email')}<input name="email" type="email" autocomplete="email" maxlength="254" required value="${e(email)}"></label><div id="login-check" class="login-check" data-sitekey="${e(siteKey)}">${preview ? `<span class="fine">${th('shell.login.checkPreview')}</span>` : ''}</div><p class="form-error" id="login-error" role="alert"></p><button class="primary full">${th('shell.login.sendCode')}</button></form>`}
    <p class="fine login-privacy">${th('shell.login.lostAccess')}</p><p class="fine">${th('shell.login.emails')}</p><p class="fine">${policyLinks(i18n)}</p></section></main>`;
}
export function loginDocument(siteKey, i18n) {
  const { th } = words(i18n);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#faf9f6"><title>${e(pageTitle('', 'login', i18n))}</title><script src="/theme.js"></script><link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png"><link rel="stylesheet" href="/styles.css"><script type="module" src="/login.js"></script></head><body><div id="login-root">${renderLogin({ siteKey, i18n })}</div><footer class="login-footer"><p class="footer-links">${mailLink}${externalLink(TIP_URL, th('shell.footer.tip'))}</p></footer><noscript>${th('shell.login.noscript')}</noscript></body></html>`;
}
export function renderLoginRecovery({state='valid',changedAt='',i18n}={}) {
  const {t,th}=words(i18n),copy={valid:'shell.login.recovery.valid',restored:'settings.account.undo.restored',expired:'shell.login.recovery.expired',taken:'shell.login.recovery.taken',error:'shell.login.recovery.error'};
  return `<main class="login-page"><div class="brand">${BRAND.logo}<span>${BRAND.name}</span></div><section class="login-card"><h1>${th(state==='valid'?'shell.login.recovery.changed':'settings.account.undo.title')}</h1><p role="status" tabindex="-1" data-login-recovery-status>${e(t(Object.hasOwn(copy,state)?copy[state]:copy.expired,{date:changedAt}))}</p>${state==='valid'?`<p>${th('shell.login.recovery.text')}</p><button type="button" class="primary full" data-login-restore>${th('settings.account.undo.button')}</button>`:''}<p><a href="/login">${th('shell.login.signInLink')}</a></p></section></main>`;
}
