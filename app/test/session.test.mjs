import test from 'node:test';
import { installCoachHarness } from './coach-client-harness.mjs';
import { parseDecimal } from '../public/lib/decimal.js';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import * as sessionUI from '../public/lib/session.js';
import { CONSENT_VERSIONS } from '../public/lib/consent.js';
import * as entryTime from '../public/lib/entry-time.js';
import * as setupUI from '../public/lib/setup.js';
import * as render from '../public/lib/render.js';
import * as chart from '../public/lib/chart.js';
import * as planner from '../public/lib/planner.js';
import * as plannerUI from '../public/lib/planner-ui.js';
import * as logsUI from '../public/lib/logs-ui.js';
import * as logsController from '../public/lib/logs-controller.js';
import * as jabController from '../public/lib/jab-controller.js';
import * as dueUI from '../public/lib/due-ui.js';
import { editedInstant } from '../public/lib/time.js';
import { DAY } from '../public/lib/engine.js';
import { withLogs, plannerFixture, FIXTURE_NOW } from '../scripts/fixtures.mjs';
import { i18nOf } from '../public/lib/i18n/labels.js';

for (const [name, response] of [
  ['opaque redirect', () => ({ type: 'opaqueredirect', status: 0 })],
  ['401', () => Response.json({ error: 'Expired' }, { status: 401 })],
  ['403', () => Response.json({ error: 'Forbidden' }, { status: 403 })],
  ['302', () => Response.redirect('https://synthetic-login.test/')],
  ['followed redirect', () => ({ redirected: true })],
  ['HTML login page', () => new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } })],
]) test('session detects ' + name + ' without reading login content or retrying', async () => {
  let calls = 0; const states = [];
  const client = sessionUI.createApiClient({ onState: value => states.push(value), fetch: async (url, options) => {
    calls++; assert.equal(url, '/api/weights'); assert.equal(options.redirect, 'manual');
    assert.equal(options.credentials, 'same-origin'); assert.equal(options.cache, 'no-store'); return response();
  } });
  await assert.rejects(client.api('weights', 'POST', { kg: 80 }), { message: sessionUI.SIGNED_OUT });
  await assert.rejects(client.api('weights', 'POST', { kg: 80 }), { message: sessionUI.SIGNED_OUT });
  assert.equal(client.status, 'signed-out'); assert.equal(calls, 1); assert.deepEqual(states, ['signed-out']);
  client.offline(); assert.equal(client.status, 'signed-out');
});
test('network failure locks saves without persisting, retrying or queueing', async () => {
  let calls = 0; const client = sessionUI.createApiClient({ fetch: async () => { calls++; throw new TypeError('Synthetic offline'); } });
  await assert.rejects(client.api('bootstrap'), /Offline/);
  await assert.rejects(client.api('jabs', 'POST', { notes: 'Synthetic private note' }), /Offline/);
  assert.equal(calls, 1); assert.equal(sessionUI.appState(client.status, true), 'Offline');
  assert.equal(sessionUI.appState(client.status, false), sessionUI.COLD_OFFLINE);
});
// 96 (i18n-4-2b): Settings > Account's 403 for an address the private test has not approved is the form's refusal, said from
// the catalog by its code; every real sign-out still signs out (401, Access or other redirects, non-JSON or uncoded 403s,
// and a 403 with any other code).
test('96: an address not approved for the private test is the form\'s refusal, and real sign-outs still sign out', async () => {
  const approve = 'During the private test, this email must be approved first. Write to support@peakfade.com.';
  const decide = async response => {
    const states = [], client = sessionUI.createApiClient({ onState: value => states.push(value), fetch: async () => response() });
    let caught = null; try { await client.api('account-email/change', 'POST', { action: 'request' }); } catch (error) { caught = error; }
    return { status: client.status, states, message: caught?.message ?? null, code: caught?.code ?? null, shown: caught ? sessionUI.errorText(caught) : null };
  };
  const refusal = await decide(() => Response.json({ error: approve, code: 'email_not_approved' }, { status: 403 }));
  assert.deepEqual(refusal, { status: 'ready', states: [], message: approve, code: 'email_not_approved', shown: approve });
  for (const [name, response] of [
    ['401', () => Response.json({ error: 'Signed out. Sign in again.', code: 'signed_out' }, { status: 401 })],
    ['Access redirect', () => ({ type: 'opaqueredirect', status: 0 })],
    ['302', () => Response.redirect('https://synthetic-login.test/')],
    ['followed redirect', () => ({ redirected: true })],
    ['403 without JSON', () => new Response('<html>Forbidden</html>', { status: 403, headers: { 'Content-Type': 'text/html' } })],
    ['403 JSON without a code', () => Response.json({ error: approve }, { status: 403 })],
    // i18n-4-3 (99): key_owner_session, the former example here, is now a refusal; any code not listed still signs out.
    ['403 JSON with another code', () => Response.json({ error: 'Something else.', code: 'another_code' }, { status: 403 })],
  ]) {
    const decision = await decide(response);
    assert.deepEqual([decision.status, decision.states, decision.message], ['signed-out', ['signed-out'], sessionUI.SIGNED_OUT], name);
  }
  // The other listed 403s are unchanged: the shared view's denial and the demo account's refusal (with its demo_code).
  const demo = await decide(() => Response.json({ error: 'The demo account cannot be deleted.', code: 'demo_restricted', demo_code: 'demo_delete' }, { status: 403 }));
  assert.deepEqual([demo.status, demo.code, demo.shown], ['ready', 'demo_restricted', 'The demo account cannot be deleted.']);
});
// i18n-4-3, decision 99: four more 403 JSON refusals are shown, not sign-outs, as 96 did for email_not_approved. The same
// sentences with other statuses, without JSON or without the code still sign out (the 401 and redirects are above).
// Decision 106 (wording round): the planning-coach note refusal (note_coach_only) is shown the same way.
test('99 and 106: Keys, Intervals.icu, cross-origin and coach note 403 refusals are shown with their words, and real sign-outs still sign out', async () => {
  const decide = async response => {
    const states = [], client = sessionUI.createApiClient({ onState: value => states.push(value), fetch: async () => response() });
    let caught = null; try { await client.api('access-grants', 'POST', {}); } catch (error) { caught = error; }
    return { status: client.status, states, code: caught?.code ?? null, shown: caught ? sessionUI.errorText(caught) : null };
  };
  const refusals = { key_owner_session: 'Switch back to your own data to manage keys.', reconnect_ai: 'Reconnect in the AI service to allow this permission.',
    intervals_soon: 'Intervals.icu is coming soon.', cross_origin: 'Cross-origin writes are not allowed.',
    note_coach_only: 'Only a planning coach can write a coach note. You can remove it.' };
  assert.deepEqual([...sessionUI.REFUSALS_403].sort(), ['COACH_ACTION_DENIED', 'cross_origin', 'demo_restricted', 'email_not_approved', 'intervals_soon', 'key_owner_session', 'note_coach_only', 'reconnect_ai']);
  for (const [code, sentence] of Object.entries(refusals)) {
    assert.deepEqual(await decide(() => Response.json({ error: sentence, code }, { status: 403 })), { status: 'ready', states: [], code, shown: sentence }, code);
    for (const [name, response] of [
      ['403 without the code', () => Response.json({ error: sentence }, { status: 403 })],
      ['403 without JSON', () => new Response(sentence, { status: 403, headers: { 'Content-Type': 'text/plain' } })],
      ['401 with the code', () => Response.json({ error: sentence, code }, { status: 401 })],
      ['redirect', () => ({ type: 'opaqueredirect', status: 0 })],
    ]) assert.deepEqual((await decide(response)).states, ['signed-out'], `${code}: ${name}`);
  }
  // Every other coded 403 still signs out (106 moved the planning-coach note refusal, the former example, into the list).
  assert.deepEqual((await decide(() => Response.json({ error: 'Something else.', code: 'another_code' }, { status: 403 }))).states, ['signed-out']);
});
test('ordinary validation errors do not sign out and successful JSON remains usable', async () => {
  let response = Response.json({ error: 'Invalid date.' }, { status: 400 });
  const client = sessionUI.createApiClient({ fetch: async () => response });
  await assert.rejects(client.api('jabs', 'POST', {}), /Invalid date/); assert.equal(client.status, 'ready');
  response = Response.json({ saved: true }); assert.deepEqual(await client.api('bootstrap'), { saved: true });
});
test('offline event during a pending read cannot replace the retained view on late success', async () => {
  let resolve; const client = sessionUI.createApiClient({ fetch: () => new Promise(r => resolve = r) });
  const promise = client.api('bootstrap'); client.offline(); resolve(Response.json({ notes: 'late' }));
  await assert.rejects(promise, /Offline/); assert.equal(client.status, 'offline');
});
function controller({ online = true, bootstrap = true,consentRequired=false,existingConsent=false } = {}) {
  const data = withLogs(plannerFixture()), captures = {}, windows = {}, timers = [], calls = [];
  const el = () => ({ contains() { return true; }, innerHTML: '', textContent: '', hidden: false, disabled: false, dataset: {}, listeners: {},
    addEventListener(k,v) { this.listeners[k] = v; }, hasAttribute(name) { return name === 'data-session-reload' && !!this.reload; } });
  const nodes = { '#app': el(), '#dialog-root': el(), '#message': el(), '#connection-state': el() };
  const submit = el(), error = el(), input = { ...el(), value: '0.8' }, close = { ...el(), dataset: { action: 'close' } };
  const form = { ...el(), values: { date: '2030-03-14', time: '12:00', fold: 'reject', medication_id: 'ozempic', dose: '.8', site_id: 'site-1', pain: 'Mild', notes: 'Synthetic unsaved note', vial_id: '' },
    querySelector: selector => selector.startsWith('[name=') || selector==='#used-supplies' ? null : selector === '[type="submit"]' ? submit : error };
  const dialog = { ...el(), open: false, banners: [], showModal() { this.open = true; }, close() { this.open = false; this.listeners.close(); },
    querySelector: selector => selector === 'form' ? form : selector === '[data-session-state]' ? dialog.banners[0] : selector === '[data-action="close"]' ? close : el(),
    append(node) { this.banners.push(node); } };
  nodes['#jab-dialog'] = dialog;
  nodes['#dialog-root'].querySelector = () => dialog.open ? dialog : null;
  const listeners={}, observers=new Set();
  let wallTime=FIXTURE_NOW;
  const inlineForms=new Set();
  const initiallyDisabled={...el(),disabled:true};
  const controls=[submit,input,close,initiallyDisabled];
  const document = { body:{}, visibilityState:'visible',
    querySelector: s => s.startsWith('[data-session-edited]') ? [...inlineForms].find(form=>form.dataset.sessionEdited!==undefined) : nodes[s] ?? null,
    querySelectorAll: s => s==='[data-session-state]'?dialog.banners:s==='[data-session-locked]'?controls.filter(c=>c.dataset.sessionLocked===''):controls,
    createElement(){const node=el();node.remove=()=>{dialog.banners=dialog.banners.filter(b=>b!==node);};return node;},
    addEventListener(k,v,options) { captures[k] = v; (listeners[k]??=[]).push({fn:v,capture:options===true||options?.capture===true}); },removeEventListener(){} };
  function dispatch(type,target={closest:()=>null}){
    const event={type,target,preventDefault(){},stopImmediatePropagation(){this.stopped=true;}};
    for(const {fn} of [...listeners[type]??[]].sort((a,b)=>Number(b.capture)-Number(a.capture))){fn(event);if(event.stopped)break;}
  }
  const location = { hash: '#doses', assign(url) { this.assigned = url; },reload(){this.reloaded=true;} };
  const consentForm={...el(),elements:{terms:{checked:false},health:{checked:false}},querySelector:s=>s==='[type="submit"]'?submit:error};
  if(consentRequired){
    nodes['#app'].querySelector=s=>s==='#consent-form'?consentForm:el();
    nodes['#dialog-root'].querySelectorAll=()=>[];
  }
  let failure = null, registrations = 0;
  // i18n-4-1: app.js says its words and gives the modules it calls their translator through i18nOf (English here).
  const context = createContext({ parseDecimal, ...render, ...chart, ...dueUI, sessionUI,entryTime,setupUI, planner, plannerUI, logsUI, logsController, jabController,
    editedInstant, DAY, i18nOf, BRAND: { name: 'Peakfade' }, document, location,history:{replaceState(){}},
    Date: class extends Date { static now() { return wallTime; } },
    MutationObserver:class{constructor(fn){this.fn=fn;}observe(){observers.add(this.fn);}disconnect(){observers.delete(this.fn);}},
    navigator: { onLine: online, serviceWorker: { async register(url, options) {
      registrations++; assert.equal(url, '/sw.js'); assert.equal(options.updateViaCache, 'none');
    } } },
    window: { PeakfadeTheme: { apply() {} }, addEventListener(k,v) { windows[k] = v; },removeEventListener(){} },
    setInterval() {}, clearInterval() {}, setTimeout(fn) { timers.push(fn); }, clearTimeout() {},
    FormData: class { constructor(f) { this.entries = Object.entries(f.values); } [Symbol.iterator]() { return this.entries[Symbol.iterator](); } },
    fetch: async (url, options) => { calls.push({ url, options }); if (failure) return failure(url,options);
      if(consentRequired)return url==='/api/consent'?Response.json({consent_required:true,consent_versions:CONSENT_VERSIONS,auth_mode:'own',consent:existingConsent?{...CONSENT_VERSIONS,policy_version:'previous'}:null}):Response.json({error:'Please agree.',code:'CONSENT_REQUIRED'},{status:403});
      if (!bootstrap) return { type: 'opaqueredirect', status: 0 };
      return Response.json(url==='/api/coach-context'?{view_context:{id:'self'}}:data);
    },
  });
  installCoachHarness(context);
  runInContext(readFileSync(new URL(previewName('../public/app.js'),import.meta.url), 'utf8').replace(/^import .*;\n/gm, ''), context);
  return { context, data, nodes, captures, windows, timers, calls, submit, form, consentForm,input, dialog, location,initiallyDisabled,
    elapsed(ms){wallTime+=ms;},visible(show){document.visibilityState=show?'visible':'hidden';dispatch('visibilitychange');},
    editInline(){const form={dataset:{},value:'draft',closest:s=>s==='form'?form:null};inlineForms.add(form);dispatch('input',form);return form;},
    async saveInline(form){dispatch('submit',form);await runInContext("api('settings','PUT',{})",context);await runInContext('load()',context);},
    closeInline(form){inlineForms.delete(form);this.mutated();},mutated(){for(const fn of [...observers])fn();},
    failure(fn) { failure = fn; }, get registrations() { return registrations; } };
}
const settled = () => new Promise(resolve => setImmediate(resolve));
const reads=(h,path)=>h.calls.filter(call=>call.url==='/api/'+path).length;

test('online and visible share one authenticated check; a failed check waits for a later event',async()=>{
  const h=controller();await settled();h.windows.offline();
  assert.equal(h.input.disabled,true);h.visible(false);assert.equal(reads(h,'coach-context'),0);
  let reply;h.failure(()=>new Promise(resolve=>reply=resolve));
  h.windows.online();h.visible(true);h.windows.online();assert.equal(reads(h,'coach-context'),1);
  const {options}=h.calls.at(-1);
  assert.deepEqual([options.method,options.credentials,options.redirect,options.cache,options.body],['GET','same-origin','manual','no-store',undefined]);
  reply(Response.json({error:'Unavailable'},{status:503}));await settled();
  h.timers.splice(0).forEach(fn=>fn());h.elapsed(4999);h.visible(true);
  assert.equal(reads(h,'coach-context'),1);assert.equal(h.nodes['#connection-state'].hidden,false);
  h.elapsed(1);h.failure(null);h.visible(true);await settled();await settled();
  assert.equal(reads(h,'coach-context'),2);assert.equal(reads(h,'bootstrap'),2);
  assert.equal(h.nodes['#connection-state'].hidden,true);assert.equal(h.input.disabled,false);
  assert.equal(h.initiallyDisabled.disabled,true);assert.equal(h.location.hash,'#doses');assert.equal(h.location.assigned,undefined);
  h.windows.online();h.visible(true);await settled();assert.equal(reads(h,'bootstrap'),2);
});

test('a draft survives recovery in its original dialog; closing or saving releases exactly one refresh',async()=>{
  for(const save of [false,true]){
    const h=controller();await settled();
    await h.nodes['#app'].listeners.click({target:{closest:()=>({dataset:{edit:h.data.jabs[0].id},hasAttribute:()=>false})}});
    h.form.values.notes='typed after opening';const page=h.nodes['#app'].innerHTML;
    h.windows.offline();h.windows.online();await settled();
    assert.equal(h.nodes['#app'].innerHTML,page);assert.equal(h.dialog.open,true);assert.equal(h.dialog.banners.length,0);
    assert.equal(h.form.values.notes,'typed after opening');assert.equal(h.submit.disabled,false);
    assert.equal(reads(h,'coach-context'),1);assert.equal(reads(h,'bootstrap'),1);
    if(save)await h.form.listeners.submit({preventDefault(){},currentTarget:h.form});
    else h.dialog.close();
    h.mutated();await settled();assert.equal(reads(h,'bootstrap'),2);
    assert.equal(h.calls.filter(c=>c.options.method==='PUT').length,save?1:0);
    assert.equal(h.location.assigned,undefined);
  }
});

test('a visible return at 30 minutes refreshes quietly; an edit starting during the read survives until close',async()=>{
  const h=controller();await settled();
  h.visible(false);h.elapsed(30*60000-1);h.visible(true);assert.equal(reads(h,'bootstrap'),1);
  h.visible(false);h.elapsed(1);assert.equal(reads(h,'bootstrap'),1);
  const page=h.nodes['#app'].innerHTML;let finish;
  h.failure(()=>new Promise(resolve=>finish=resolve));h.visible(true);h.visible(true);
  assert.equal(reads(h,'bootstrap'),2);assert.equal(reads(h,'coach-context'),0);
  const draft=h.editInline();assert.ok(draft.dataset.sessionEdited);
  finish(Response.json(h.data));await settled();
  assert.equal(h.nodes['#app'].innerHTML,page);assert.equal(draft.value,'draft');
  h.failure(null);h.mutated();await settled();assert.equal(reads(h,'bootstrap'),2);
  h.closeInline(draft);await settled();h.visible(true);await settled();
  assert.equal(reads(h,'bootstrap'),3);assert.equal(h.location.reloaded,undefined);assert.equal(h.location.assigned,undefined);
});

test('a return with an already edited inline form defers the read, and a normal save load satisfies it',async()=>{
  const h=controller();await settled();const draft=h.editInline();h.visible(false);h.elapsed(30*60000);h.visible(true);
  assert.equal(reads(h,'bootstrap'),1);assert.equal(draft.value,'draft');
  await h.saveInline(draft);h.mutated();await settled();
  assert.equal(reads(h,'bootstrap'),2);
});

test('saving one of two edited forms holds the refresh until the other edit closes',async()=>{
  const h=controller();await settled();const first=h.editInline(),second=h.editInline();
  h.windows.offline();h.windows.online();await settled();await h.saveInline(first);
  assert.equal(reads(h,'bootstrap'),1);assert.equal(first.dataset.sessionEdited,undefined);assert.ok(second.dataset.sessionEdited);
  assert.equal(second.value,'draft');h.closeInline(second);await settled();assert.equal(reads(h,'bootstrap'),2);
});

test('cold offline recovery bootstraps once and registers the shell after a successful read',async()=>{
  const h=controller({online:false});await settled();
  h.windows.online();await settled();await settled();assert.equal(h.registrations,1);
  assert.equal(reads(h,'coach-context'),1);assert.equal(reads(h,'bootstrap'),1);
  assert.doesNotMatch(h.nodes['#app'].innerHTML,/Connect to load your data/);
});

test('401 and redirects during the probe keep Sign in again terminal across later online and visible events',async()=>{
  for(const response of [()=>Response.json({},{status:401}),()=>({type:'opaqueredirect',status:0})]){
    const h=controller();await settled();h.windows.offline();h.failure(response);h.windows.online();await settled();
    assert.match(h.nodes['#connection-state'].innerHTML,/Signed out\. Sign in again/);
    h.elapsed(31*60000);h.visible(true);h.windows.online();await settled();
    assert.equal(reads(h,'coach-context'),1);assert.equal(reads(h,'bootstrap'),1);assert.equal(h.input.disabled,true);
  }
});

test('another offline event invalidates a pending success; only a current self response can unlock',async()=>{
  let reply,at=0;const client=sessionUI.createApiClient({now:()=>at,fetch:()=>new Promise(r=>reply=r)});
  client.offline();const old=client.recover();client.offline();reply(Response.json({view_context:{id:'self'}}));
  assert.equal(await old,false);assert.equal(client.status,'offline');
  at+=5000;const wrong=client.recover();reply(Response.json({view_context:{id:'other'}}));
  assert.equal(await wrong,false);assert.equal(client.status,'offline');
  at+=5000;const consent=client.recover();reply(Response.json({code:'CONSENT_REQUIRED',error:'Consent required'},{status:403}));
  assert.equal(await consent,false);assert.equal(client.status,'consent-required');
  at+=5000;assert.equal(await client.recover(),false);
});
for(const existingConsent of [false,true])test(`real app opens consent before any data screen (${existingConsent?'old version':'no record'}) and Continue reloads only after both boxes`,async()=>{
  const h=controller({consentRequired:true,existingConsent});await settled();await settled();
  assert.match(h.nodes['#app'].innerHTML,existingConsent?/Please review and agree/:/Before you start/);
  assert.doesNotMatch(h.nodes['#app'].innerHTML,/<nav|Synthetic unsaved note|Signed out/);
  assert.deepEqual(h.calls.map(c=>c.url),['/api/bootstrap','/api/consent']);
  h.consentForm.elements.terms.checked=true;h.consentForm.listeners.change();assert.equal(h.submit.disabled,true);
  await h.consentForm.listeners.submit({preventDefault(){}});assert.equal(h.calls.length,2);
  h.consentForm.elements.health.checked=true;h.consentForm.listeners.change();assert.equal(h.submit.disabled,false);
  await h.consentForm.listeners.submit({preventDefault(){}});assert.equal(h.location.reloaded,true);
  // i18n-4-3: with the language the screen was shown in.
  assert.deepEqual(JSON.parse(h.calls.at(-1).options.body),{...CONSENT_VERSIONS,terms_accepted:true,health_consent:true,language:'en'});
});
test('real app keeps an expired edit dialog and values, disables saving, and reloads only on sign-in click', async () => {
  const h = controller(); await settled(); assert.equal(h.registrations, 1);
  await h.nodes['#app'].listeners.click({ target: { closest: () => ({ dataset: { edit: h.data.jabs[0].id }, hasAttribute: () => false }) } });
  assert.equal(h.dialog.open, true);
  const view = h.nodes['#app'].innerHTML, values = { ...h.form.values };
  h.failure(() => ({ type: 'opaqueredirect', status: 0 }));
  await h.form.listeners.submit({ preventDefault() {}, currentTarget: h.form });
  h.timers.splice(0).forEach(fn => fn());
  assert.equal(h.dialog.open, true); assert.deepEqual(h.form.values, values); assert.equal(h.input.value, '0.8');
  assert.equal(h.nodes['#app'].innerHTML, view); assert.equal(h.submit.disabled, true);
  assert.equal(h.form.querySelector('#jab-error').textContent, sessionUI.SIGNED_OUT);
  assert.match(h.dialog.banners[0].innerHTML, /Signed out\. Sign in again/);
  assert.match(h.nodes['#connection-state'].innerHTML, /Sign in again/); assert.equal(h.location.assigned, undefined);
  const before = h.calls.length; let stopped = false;
  h.captures.submit({ type: 'submit', target: { closest: () => null }, preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
  assert.equal(stopped, true); assert.equal(h.calls.length, before);
  h.captures.click({ type: 'click', target: { closest: s => s === '[data-session-reload]' ? {} : null }, preventDefault() {}, stopImmediatePropagation() {} });
  assert.equal(h.location.assigned, '/');
});
test('real app distinguishes open offline from cold offline and never auto-reloads drafts', async () => {
  const open = controller(); await settled(); const view = open.nodes['#app'].innerHTML;
  open.windows.offline(); open.timers.splice(0).forEach(fn => fn());
  assert.equal(open.nodes['#app'].innerHTML, view); assert.equal(open.submit.disabled, true);
  assert.match(open.nodes['#connection-state'].innerHTML, />Offline</); assert.equal(open.location.assigned, undefined);
  const cold = controller({ online: false }); await settled();
  assert.match(cold.nodes['#app'].innerHTML, /You're offline\. Connect to load your data\./);
  assert.equal(cold.calls.length, 0); assert.equal(cold.registrations, 0);
  assert.equal((cold.nodes['#app'].innerHTML.match(/<h1\b/g) ?? []).length, 1);
  const signedOut = controller({ bootstrap: false }); await settled();
  assert.match(signedOut.nodes['#app'].innerHTML, /Signed out\. Sign in again/);
  assert.equal(signedOut.registrations, 0);
});
test('storage audit permits theme, a device ID and a data-free login flag; health writes have no browser storage path', () => {
  const publicRoot = new URL(previewName('../public/'),import.meta.url);
  const files = [...readdirSync(publicRoot).filter(f => f.endsWith('.js')),
    ...readdirSync(new URL('lib/', publicRoot)).filter(f => f.endsWith('.js')).map(f => 'lib/' + f)];
  for (const file of files) {
    const source = readFileSync(new URL(file, publicRoot), 'utf8');
    const audited=file==='app.js'?source.replace('globalThis.sessionStorage',''):file==='login.js'?source.replace("sessionStorage.removeItem('peakfade.mode-seen')",''):source;
    assert.doesNotMatch(audited, /indexedDB|sessionStorage|document\.cookie\s*=/, file);
    if (file !== 'theme.js') {
      // i18n-4-3: this device's remembered language, like the theme: app.js, login.js and account-undo.js pass localStorage
      // to language.js (one key, peakfade.language), which reads and writes nothing else.
      const language=text=>text.replace('Storage=globalThis.localStorage','').replace('storage=globalThis.localStorage','');
      const storageSource=file==='app.js'?language(source.replace("localStorage.removeItem('peakfade.theme')",'')):['login.js','account-undo.js'].includes(file)?language(source):file==='lib/reminders-ui.js'?source.replaceAll('scope.localStorage?.getItem(DEVICE_KEY)','').replaceAll('scope.localStorage?.setItem(DEVICE_KEY,id)','').replaceAll('scope.localStorage?.removeItem(DEVICE_KEY)',''):source;
      assert.doesNotMatch(storageSource,/localStorage/,file);
      if(file==='lib/reminders-ui.js')assert.match(source,/const DEVICE_KEY='peakfade.push-device'/);
      if(file==='lib/language.js')assert.match(source,/export const LANGUAGE_KEY='peakfade.language';/);
    }
    // i18n-4-3: app.js keeps the saved language (a code, no health data) in one cache entry, which sw.js reads.
    const cacheSource=file==='app.js'?source.replace("cache.put('/language',new Response(lang))",''):source;
    if (file !== 'sw.js') assert.doesNotMatch(cacheSource, /caches\.|cache\.put|cache\.add/, file);
  }
  const theme = readFileSync(new URL('theme.js', publicRoot), 'utf8');
  assert.match(theme, /peakfade\.theme/);
  const verify = source => assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB/);
  assert.throws(() => verify("localStorage.setItem('health', payload)")); verify('const health = response;');
  const cleanup=source=>verify(source.replace("localStorage.removeItem('peakfade.theme')",''));
  cleanup("localStorage.removeItem('peakfade.theme')");
  assert.throws(()=>cleanup("localStorage.setItem('health', payload)"));
  assert.throws(()=>cleanup("localStorage.removeItem('unrelated')"));
});
test('app states preview is static, has one h1 and the same state renderer and synthetic view', () => {
  const html = readFileSync(new URL(previewName('../../preview/app-states-phone.html'),import.meta.url), 'utf8');
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
  for (const text of [sessionUI.SIGNED_OUT, sessionUI.COLD_OFFLINE, '>Offline<', 'Now', '14 Mar 2030']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /<script|<form\b|href="[#/]|<link|<img[^>]+src="https?:/);
  assert.match(html, /<button disabled[^>]*>Log dose/);
});
import { previewName } from '../scripts/recap-fixtures.mjs';
