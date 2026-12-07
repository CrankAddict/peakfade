import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { loginError, loginRefusal, renderLogin } from '../public/lib/login-ui.js';
import { pageTitle } from '../public/lib/brand.js';
import { loginReturn } from '../public/lib/login-return.js';
import { deviceLanguage } from '../public/lib/language.js';

function harness({ theme = 'dark' } = {}) {
  const events = {}, calls = [], navigations = [], resets = [], widgets = [], controls = [{ disabled: false }], error = { textContent: '' };
  let step = 'email', value = '', script, reply = async () => Response.json({ sent: true });
  const input = { focus() {} }, root = {
    set innerHTML(html) { step = html.includes('data-step="code"') ? 'code' : 'email'; },
    querySelector(selector) { return selector === 'h1' ? {textContent:step==='code'?'Check your email':'Welcome to Peakfade'} : selector === '#login-error' ? error : selector === '#login-check' ? step === 'email' ? { dataset: { sitekey: 'synthetic' } } : null : input; },
    querySelectorAll: () => controls, addEventListener(name, fn) { events[name] = fn; },
  };
  // i18n-4-1: login.js says its own refusals through login-ui.js (loginError), which the page imports as well.
  // i18n-4-2: and the server's refusals by their codes (loginRefusal).
  // i18n-4-3: and the page's language (this device's, then the browser's, then English: none here, so English).
  const context = createContext({ pageTitle, renderLogin, loginError, loginRefusal, loginReturn, deviceLanguage, Response, TypeError, Error, location: { href:'https://app.peakfade.com/login',replace: path => navigations.push(path), reload() {} },
    window: { addEventListener() {}, turnstile: { render(selector, options) { widgets.push(options); return 'widget'; }, remove() {}, reset: id => resets.push(id) } },
    document: { querySelector: () => root, documentElement: { dataset: theme === null ? {} : { theme } }, createElement: () => ({}), head: { append(element) { script = element; } } },
    FormData: class { get() { return value; } }, fetch: async (...args) => { calls.push(args); return reply(...args); },
  });
  runInContext(readFileSync(new URL('../public/login.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, ''), context);
  script.onload();
  return { context, widgets, calls, navigations, resets, error, controls, script, get step() { return step; },
    answer: fn => { reply = fn; }, value: next => { value = next; }, token: () => widgets.at(-1).callback('synthetic-token'),
    submit: () => events.submit({ preventDefault() {}, target: { dataset: { step }, reportValidity: () => true } }),
    back: () => events.click({ target: { closest: selector => selector === '[data-login-back]' } }) };
}
for(const [theme,expected] of [['system','auto'],[null,'auto'],['light','light'],['dark','dark'],['unexpected','auto']])
  test(`Turnstile theme maps ${theme??'missing'} to ${expected} on initial render and resend`,()=>{
    const h=harness({theme});assert.equal(h.widgets[0].theme,expected);
    h.back();assert.equal(h.widgets[1].theme,expected);
  });
test('real login controller requests code then submits the whole pasted six-digit value and returns within the app', async () => {
  const h = harness(); assert.equal(h.script.src, 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
  assert.equal(h.widgets[0].action, 'login'); assert.equal(h.widgets[0].size, 'compact');
  h.value(' Alex@example.test '); await h.submit(); assert.equal(h.calls.length, 0); assert.match(h.error.textContent, /security check/);
  h.token(); await h.submit(); assert.equal(h.step, 'code'); assert.equal(h.context.document.title,'Check your email · Peakfade');
  assert.equal(h.calls[0][0], '/api/auth/request-code'); assert.deepEqual(JSON.parse(h.calls[0][1].body), { email: 'Alex@example.test', turnstile: 'synthetic-token' });
  h.value('012345'); h.answer(async () => Response.json({ signed_in: true })); await h.submit();
  assert.deepEqual(JSON.parse(h.calls[1][1].body), { email: 'Alex@example.test', code: '012345' }); assert.deepEqual(h.navigations, ['/']);
  for (const [, init] of h.calls) { assert.equal(init.credentials, 'same-origin'); assert.equal(init.cache, 'no-store'); assert.equal(init.redirect, 'manual'); }
});
test('login blocks duplicate pending submits, resets failed email challenges and never retries automatically', async () => {
  const h = harness(); h.value('alex@example.test'); h.token(); let resolve;
  h.answer(() => new Promise(r => { resolve = r; })); const pending = h.submit(); await h.submit();
  assert.equal(h.calls.length, 1); assert.equal(h.controls[0].disabled, true); h.back(); assert.equal(h.step, 'email');
  resolve(Response.json({ error: 'Could not send a code.' }, { status: 503 })); await pending;
  assert.equal(h.calls.length, 1); assert.equal(h.controls[0].disabled, false); assert.equal(h.resets.length, 1); assert.match(h.error.textContent, /Could not send/);
  await h.submit(); assert.equal(h.calls.length, 1, 'A new challenge is required after failure');
});
test('invalid code, offline and Access redirects retain the login state without retry or navigation', async () => {
  const h = harness(); h.value('alex@example.test'); h.token(); await h.submit(); h.value('123456');
  h.answer(async () => Response.json({ error: 'Invalid or expired.' }, { status: 400 })); await h.submit(); assert.equal(h.step, 'code'); assert.equal(h.error.textContent, 'Invalid or expired.');
  h.answer(async () => { throw new TypeError('Synthetic offline'); }); await h.submit(); assert.match(h.error.textContent, /offline/);
  h.answer(async () => new Response(null, { status: 303, headers: { Location: 'https://access.example' } })); await h.submit(); assert.match(h.error.textContent, /Reload/);
  assert.deepEqual(h.navigations, []); assert.equal(h.calls.length, 4);
  h.back(); assert.equal(h.step, 'email'); assert.equal(h.context.document.title,'Sign in · Peakfade'); assert.equal(h.widgets.length, 2);
});
test('expired/error widgets remove the usable token; script failure reports a recoverable error', async () => {
  const h = harness(); h.value('alex@example.test'); h.token(); h.widgets[0]['expired-callback'](); await h.submit(); assert.equal(h.calls.length, 0);
  h.token(); h.widgets[0]['error-callback'](); await h.submit(); assert.equal(h.calls.length, 0);
  h.script.onerror(); assert.match(h.error.textContent, /Reload/);
});
