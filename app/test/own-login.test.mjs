import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
import { hash, codeHash, randomCode, SESSION_MS, CODE_MS, SESSION_COOKIE, sessionCookie, LOGIN_USER_TABLES, LOGIN_EMAIL_TABLES } from '../server/own-login.js';
import { EMAIL_ENDPOINT, loginEmail } from '../server/email.js';
import { OWNED_TABLES,EXPORTED_TABLES } from '../server/export.js';
import { ACCOUNT_DELETE_TABLES, ENTRY_KEEP_TABLES } from '../server/delete-data.js';
import { renderLogin, loginDocument } from '../public/lib/login-ui.js';
import { renderSettings } from '../public/lib/render.js';
import { oralFixture } from '../scripts/fixtures.mjs';
import { SHELL_PATHS, shellPath } from '../public/lib/shell-cache.js';

const START = Date.parse('2030-03-14T12:00:00Z'), EMAIL = 'alex@example.test', IP = '192.0.2.1';
function harness(t) {
  const DB = database(); t.after(() => DB.close());
  let clock = START, tokenId = 0, accessCalls = 0;
  const sent = [], calls = [];
  const env = { DB, AUTH_MODE: 'own', TURNSTILE_SECRET: 'synthetic-turnstile-secret', TURNSTILE_SITE_KEY: 'synthetic-site-key', SMTP2GO_API_KEY: 'synthetic-mail-key',
    ASSETS: { fetch: async request => new Response(new URL(request.url).pathname === '/' ? '<html>Static shell</html>' : '/* static */', { headers: { 'Content-Type': new URL(request.url).pathname === '/' ? 'text/html' : 'text/javascript' } }) } };
  const net = { turnstile: null, mail: null };
  const app = createApp({ now: () => clock, authenticate: async () => { accessCalls++; return { email: 'access@example.test', verified: true }; },
    loginFetch: async (url, init) => {
      calls.push({ url, init });
      assert.equal(init.redirect, 'manual'); assert.equal(init.cache, 'no-store'); assert.ok(init.signal);
      if (url.includes('/siteverify')) return net.turnstile ? net.turnstile(url, init) : Response.json({ success: true, hostname: 'peakfade.test', action: 'login' });
      assert.equal(EMAIL_ENDPOINT, 'https://eu-api.smtp2go.com/v3/email/send'); assert.equal(url, EMAIL_ENDPOINT); sent.push(JSON.parse(init.body));
      return net.mail ? net.mail(url, init) : Response.json({ data: { succeeded: 1, failed: 0, failures: [] } });
    } });
  async function call(path, { method = 'POST', body = {}, email = EMAIL, ip = IP, cookie, headers = {} } = {}) {
    const response = await app.fetch(new Request('https://peakfade.test' + path, { method,
      headers: { 'Content-Type': 'application/json', ...(ip === null ? {} : { 'CF-Connecting-IP': ip }), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      ...(['GET', 'HEAD'].includes(method) ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) }), env);
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: response.status, headers: response.headers, data };
  }
  const request = (email = EMAIL, options = {}) => call('/api/auth/request-code', { ...options, body: { email, turnstile: 'synthetic-token-' + ++tokenId, ...options.body } });
  const code = () => sent.at(-1).text_body.match(/\b\d{6}\b/)[0];
  const verify = (value = code(), email = EMAIL, options = {}) => call('/api/auth/verify-code', { ...options, body: { email, code: value } });
  const rows = table => DB.sqlite.prepare(`SELECT * FROM ${table}`).all().map(row => ({ ...row }));
  return { DB, env, net, app, calls, sent, call, request, code, verify, rows, accessCalls: () => accessCalls, now: () => clock, advance: ms => { clock += ms; } };
}
const cookieOf = result => result.headers.get('Set-Cookie').split(';')[0];
// i18n-4-2: each limit's sentence comes with its code, which the sign-in page reads.
const LIMIT_CODES = { 'Too many attempts. Please try again later.': 'login_too_many', 'Wait a minute before requesting another code.': 'login_wait_minute' };
const assertLimited = (result, message = 'Too many attempts. Please try again later.') => {
  assert.equal(result.status, 429); assert.deepEqual(result.data, { error: message, code: LIMIT_CODES[message] });
};
async function signedIn(h, email = EMAIL) { assert.equal((await h.request(email)).status, 200); const result = await h.verify(h.code(), email); assert.equal(result.status, 200); return cookieOf(result); }

test('0013 adds only four login tables and indexes, preserving existing schema and all rows', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const root = new URL(previewName('../migrations/'),import.meta.url);
    for (const file of readdirSync(root).filter(name => name.endsWith('.sql') && name<'0013').sort()) db.exec(readFileSync(new URL(file, root), 'utf8'));
    db.exec("INSERT INTO users(user_id,email) VALUES('existing','Alex@Example.test'); INSERT INTO settings(user_id,timezone) VALUES('existing','Europe/Copenhagen')");
    const schema = db.prepare('SELECT * FROM sqlite_master ORDER BY name').all();
    const tables = schema.filter(row => row.type === 'table').map(row => row.name);
    const before = tables.map(name => db.prepare(`SELECT * FROM ${name}`).all());
    db.exec(readFileSync(new URL('0013_own_login.sql', root), 'utf8'));
    assert.deepEqual(db.prepare("SELECT * FROM sqlite_master WHERE name NOT LIKE 'login_%' AND name NOT LIKE 'sqlite_autoindex_login_%' ORDER BY name").all(), schema);
    assert.deepEqual(tables.map(name => db.prepare(`SELECT * FROM ${name}`).all()), before);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});
test('code generation covers six digits with leading zeroes, hashes are keyed and session tokens are hashed only', async t => {
  const samples = Array.from({ length: 2000 }, randomCode);
  assert.ok(samples.every(code => /^\d{6}$/.test(code))); assert.ok(samples.some(code => code.startsWith('0')));
  const h = harness(t); assert.equal((await h.request()).status, 200);
  const row = h.rows('login_codes')[0]; assert.match(row.code_hash, /^[a-f0-9]{64}$/); assert.equal(row.expires_at, START + CODE_MS);
  assert.equal(row.code_hash, await codeHash(h.env, EMAIL, row.code_id, h.code()));
  assert.notEqual(row.code_hash, await hash(h.code()));
  assert.notEqual(row.code_hash, await codeHash({ ...h.env, TURNSTILE_SECRET: 'different' }, EMAIL, row.code_id, h.code()));
  assert.equal(h.rows('users').length, 0, 'Requesting a code does not provision an account');
  const result = await h.verify(), token = cookieOf(result).split('=')[1];
  assert.match(token, /^[a-f0-9]{64}$/); assert.equal(h.rows('login_sessions')[0].token_hash, await hash(token));
  assert.ok(!JSON.stringify(h.rows('login_sessions')).includes(token)); assert.deepEqual(h.rows('login_codes'), []);
});
test('new and existing emails get identical responses; normalized existing email retains its user and data', async t => {
  const h = harness(t); h.DB.sqlite.exec("INSERT INTO users(user_id,email) VALUES('existing','Alex@Example.test'); INSERT INTO settings(user_id,height_cm) VALUES('existing',175)");
  const a = await h.request(' ALEX@EXAMPLE.TEST '), b = await h.request('new@example.test');
  assert.equal(a.status, b.status); assert.deepEqual(a.data, b.data);
  const code = h.sent[0].text_body.match(/\b\d{6}\b/)[0], login = await h.verify(code, 'ALEX@example.test');
  assert.equal(login.status, 200); assert.equal(h.rows('login_sessions')[0].user_id, 'existing');
  assert.equal(h.rows('users').length, 1); assert.equal(h.rows('settings')[0].height_cm, 175);
  assert.equal(h.accessCalls(), 0, 'Own mode never consults Access identity');
});
test('codes expire at ten minutes, can be used only once, and replacement invalidates the old code', async t => {
  const h = harness(t); await h.request(); const first = h.code(); h.advance(60000);
  await h.request(); const second = h.code();
  // Random collisions are possible; the nonce still changes and only the newest row exists.
  if (first !== second) assert.equal((await h.verify(first)).status, 400);
  const success = await h.verify(second); assert.equal(success.status, 200); assert.equal((await h.verify(second)).status, 400);
  h.advance(60000); await h.request(); const expired = h.code(); h.advance(CODE_MS);
  assert.equal((await h.verify(expired)).status, 400); assert.equal(h.rows('login_sessions').length, 1);
});
test('five wrong attempts lock the code, four wrong attempts still permit the correct fifth attempt', async t => {
  for (const wrongCount of [4, 5]) {
    const h = harness(t); await h.request(); const right = h.code(), wrong = right === '000000' ? '999999' : '000000';
    for (let i = 0; i < wrongCount; i++) assert.equal((await h.verify(wrong)).status, 400);
    assert.equal(h.rows('login_codes')[0].attempts, wrongCount);
    assert.equal((await h.verify(right)).status, wrongCount === 4 ? 200 : 400);
  }
});
test('malformed code attempts spend the same five-try allowance and disclose no account existence', async t => {
  const h = harness(t); await h.request();
  for (const code of ['', 123456, '12 3456', '1234567', '<x>']) assert.equal((await h.verify(code)).status, 400);
  assert.equal(h.rows('login_codes')[0].attempts, 5); assert.equal((await h.verify()).status, 400);
  assert.deepEqual((await h.verify('111111', 'absent@example.test')).data, (await h.verify('111111')).data);
});
test('request cooldown, hourly and daily email limits persist across network addresses and code replacement', async t => {
  const h = harness(t); assert.equal((await h.request()).status, 200);
  assertLimited(await h.request(EMAIL, { ip: '192.0.2.2' }), 'Wait a minute before requesting another code.'); assert.equal(h.sent.length, 1);
  for (let i = 1; i < 4; i++) { h.advance(60000); assert.equal((await h.request()).status, 200); }
  h.advance(60000); assertLimited(await h.request());
  h.advance(3600000);
  // The rejected requests above also consumed the daily request budget.
  for (let i = 0; i < 4; i++) { h.advance(60000); assert.equal((await h.request()).status, 200); }
  h.advance(60000); assertLimited(await h.request());
  h.advance(86400000); assert.equal((await h.request()).status, 200);
});
test('network request and daily limits span different emails; other networks and expired windows work', async t => {
  const h = harness(t);
  for (let i = 0; i < 20; i++) assert.equal((await h.request(`person${i}@example.test`)).status, 200);
  assertLimited(await h.request('over@example.test'));
  assert.equal((await h.request('other@example.test', { ip: '192.0.2.2' })).status, 200);
  h.advance(900000);
  for (let i = 21; i < 100; i++) {
    if (i > 21 && (i - 21) % 20 === 0) h.advance(900000);
    assert.equal((await h.request(`person${i}@example.test`)).status, 200);
  }
  assertLimited(await h.request('daily-over@example.test'));
  h.advance(86400000); assert.equal((await h.request('after@example.test')).status, 200);
  assert.ok(h.rows('login_limits').filter(r => r.bucket.startsWith('network')).every(r => r.email === null && /^[a-f0-9]{64}$/.test(r.subject)));
});
test('resend cooldown has its own message until 60 seconds; simultaneous longer limits remain generic', async t => {
  const h=harness(t);assert.equal((await h.request()).status,200);const before=h.rows('login_codes');
  h.advance(59999);assertLimited(await h.request(),'Wait a minute before requesting another code.');
  assert.deepEqual(h.rows('login_codes'),before);assert.equal(h.sent.length,1);
  h.advance(1);assert.equal((await h.request()).status,200);
  assertLimited(await h.request(),'Wait a minute before requesting another code.');
  assertLimited(await h.request(),'Wait a minute before requesting another code.');
  assertLimited(await h.request()); // Both the minute and hourly budgets are now exceeded.
});
test('try limits apply per email across networks and survive new code requests', async t => {
  const h = harness(t);
  for (let i = 0; i < 20; i++) assert.equal((await h.verify('111111', EMAIL, { ip: `192.0.2.${i + 1}` })).status, 400);
  await h.request(); const correct = h.code(); assertLimited(await h.verify(correct));
  h.advance(900000); assert.equal((await h.request()).status, 200); assert.equal((await h.verify()).status, 200);
});
test('network try limit spans emails and expires after fifteen minutes', async t => {
  const h = harness(t);
  for (let i = 0; i < 100; i++) assert.equal((await h.verify('111111', `person${i}@example.test`)).status, 400);
  assertLimited(await h.verify('111111', 'extra@example.test'));
  assert.equal((await h.verify('111111', 'another@example.test', { ip: '192.0.2.2' })).status, 400);
  h.advance(900000); assert.equal((await h.verify('111111', 'extra@example.test')).status, 400);
});
for (const [name, reply] of [
  ['failed', () => Response.json({ success: false })],
  ['wrong hostname', () => Response.json({ success: true, hostname: 'evil.test', action: 'login' })],
  ['wrong action', () => Response.json({ success: true, hostname: 'peakfade.test', action: 'other' })],
  ['HTTP failure', () => Response.json({ success: true, hostname: 'peakfade.test', action: 'login' }, { status: 503 })],
  ['network error', () => { throw new TypeError('Synthetic network failure'); }],
  ['invalid JSON', () => new Response('not json')],
]) test(`Turnstile ${name} sends no email and stores no usable code`, async t => {
  const h = harness(t); h.net.turnstile = reply; const result = await h.request();
  assert.ok([400, 503].includes(result.status)); assert.equal(h.sent.length, 0); assert.deepEqual(h.rows('login_codes'), []); assert.deepEqual(h.rows('users'), []);
});
test('Turnstile missing/oversized tokens fail, and local replay suppression covers a successful repeated Siteverify response', async t => {
  const h = harness(t);
  for (const token of ['', 'x'.repeat(2049)]) { assert.equal((await h.request('invalid@example.test', { body: { turnstile: token } })).status, 400); h.advance(60000); }
  assert.equal(h.calls.length, 0);
  assert.equal((await h.request(EMAIL, { body: { turnstile: 'replayed' } })).status, 200);
  assert.equal((await h.request('different@example.test', { body: { turnstile: 'replayed' } })).status, 400);
  assert.equal(h.sent.length, 1); assert.equal(h.rows('login_turnstile').length, 1);
  const payload = JSON.parse(h.calls.find(c => c.url.includes('siteverify')).init.body);
  assert.deepEqual(payload, { secret: h.env.TURNSTILE_SECRET, response: 'replayed', remoteip: IP });
});
test('invalid Turnstile cannot consume the email request quota; atomic limits prevent a burst from exceeding its budget', async t => {
  const h = harness(t); h.net.turnstile = () => Response.json({ success: false });
  for (let i = 0; i < 6; i++) assert.equal((await h.request(EMAIL, { ip: `192.0.2.${i + 1}` })).status, 400);
  assert.ok(h.rows('login_limits').every(row => row.email === null));
  h.net.turnstile = null; assert.equal((await h.request()).status, 200);
  assert.equal((await h.request()).status, 429); assert.equal(h.sent.length, 1);
  assert.equal(h.rows('login_limits').find(row => row.bucket === 'email-minute').count, 2);
});
for (const [name, reply] of [
  ['200 with failures', () => Response.json({ data: { succeeded: 0, failed: 1, failures: ['Synthetic'] } })],
  ['partial failure', () => Response.json({ data: { succeeded: 1, failed: 0, failures: ['Synthetic'] } })],
  ['API error', () => Response.json({ data: { error_code: 'Synthetic' } })],
  ['missing acknowledgement', () => Response.json({ data: { email_id: 'synthetic' } })],
  ['HTTP failure', () => Response.json({ data: { succeeded: 1, failed: 0, failures: [] } }, { status: 403 })],
  ['network error', () => { throw new TypeError('Synthetic'); }],
]) test(`mail ${name} is a generic failure and removes the undelivered code`, async t => {
  const h = harness(t); h.net.mail = reply; const result = await h.request();
  assert.equal(result.status, 503); assert.deepEqual(result.data, { error: 'Could not send a code. Please try again later.', code: 'code_send_failed' });
  assert.equal(h.rows('login_codes').length, 0); assert.equal((await h.verify(h.code())).status, 400);
});
test('email has the approved sender, reply-to, plain text and simple HTML without links, images or tracking', async t => {
  const h = harness(t); await h.request(); const message = h.sent[0];
  assert.deepEqual(message, loginEmail(EMAIL, h.code())); assert.equal(message.sender, 'Peakfade <login@peakfade.com>');
  assert.deepEqual(message.custom_headers, [{ header: 'Reply-To', value: 'support@peakfade.com' }]); assert.equal(message.fastaccept, false);
  assert.match(message.text_body, /10 minutes/); assert.match(message.text_body, /used once/); assert.doesNotMatch(message.html_body, /<img|<a\b|http|tracking/i);
  assert.equal(h.calls.at(-1).init.headers['X-Smtp2go-Api-Key'], h.env.SMTP2GO_API_KEY);
});
test('session creation and renewal use host-only secure HttpOnly Lax 90-day cookies; expired or unknown sessions fail', async t => {
  const h = harness(t), cookie = await signedIn(h), row = h.rows('login_sessions')[0];
  assert.equal(row.expires_at, START + SESSION_MS);
  assert.equal(sessionCookie(cookie.split('=')[1]), `${cookie}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=7776000`);
  h.advance(86400000); const boot = await h.call('/api/bootstrap', { method: 'GET', cookie });
  assert.equal(boot.status, 200); assert.equal(boot.data.auth_mode, 'own'); assert.equal(h.rows('login_sessions')[0].expires_at, h.now() + SESSION_MS);
  assert.equal(cookieOf(boot), cookie); assert.doesNotMatch(boot.headers.get('Set-Cookie'), /Domain=/i);
  h.advance(SESSION_MS); assert.equal((await h.call('/api/bootstrap', { method: 'GET', cookie })).status, 401);
  assert.equal((await h.call('/api/bootstrap', { method: 'GET', cookie: `${SESSION_COOKIE}=${'0'.repeat(64)}` })).status, 401);
  assert.equal((await h.call('/api/bootstrap', { method: 'GET', cookie: cookie + '; ' + cookie })).status, 401);
  assert.equal(h.rows('users').length, 1);
});
test('sign out revokes this device only, clears its cookie and permits signed-out repeat; GET and cross-origin POST cannot sign out', async t => {
  const h = harness(t), a = await signedIn(h); h.advance(60000); const b = await signedIn(h);
  assert.equal((await h.call('/api/auth/sign-out', { method: 'GET', cookie: a })).status, 405);
  assert.equal((await h.call('/api/auth/sign-out', { cookie: a, headers: { Origin: 'https://evil.test' } })).status, 403);
  const result = await h.call('/api/auth/sign-out', { cookie: a }); assert.equal(result.status, 200);
  assert.equal(result.headers.get('Set-Cookie'), sessionCookie()); assert.equal(h.rows('login_sessions').length, 1);
  assert.equal((await h.call('/api/bootstrap', { method: 'GET', cookie: a })).status, 401);
  assert.equal((await h.call('/api/bootstrap', { method: 'GET', cookie: b })).status, 200);
  assert.equal((await h.call('/api/auth/sign-out', { cookie: a })).status, 200);
});
test('own mode ignores Access headers, rejects unknown mode, and retains explicit/default access authentication', async t => {
  const h = harness(t);
  assert.equal((await h.call('/api/bootstrap', { method: 'GET', headers: { 'Cf-Access-Jwt-Assertion': 'pretend-valid', 'Cf-Access-Authenticated-User-Email': EMAIL } })).status, 401);
  assert.equal(h.accessCalls(), 0); assert.equal(h.rows('users').length, 0);
  h.env.AUTH_MODE = 'typo'; assert.equal((await h.call('/api/bootstrap', { method: 'GET' })).status, 503); assert.equal(h.accessCalls(), 0);
  for (const mode of ['access', undefined]) { h.env.AUTH_MODE = mode; assert.equal((await h.call('/api/bootstrap', { method: 'GET' })).status, 200); }
  assert.equal(h.accessCalls(), 2); assert.equal(h.rows('users')[0].email, 'access@example.test');
});
test('bootstrap exposes the authenticated account email in both modes without changing mode selection',async t=>{
  const h=harness(t),a=await signedIn(h),b=await signedIn(h,'other@example.test');
  for(const [cookie,email] of [[a,EMAIL],[b,'other@example.test']]){
    const result=await h.call('/api/bootstrap?email=spoof@example.test',{method:'GET',cookie,headers:{'Cf-Access-Authenticated-User-Email':'spoof@example.test'}});
    assert.equal(result.status,200);assert.equal(result.data.account_email,email);assert.equal(result.data.auth_mode,'own');
  }
  for(const mode of ['access',undefined]){
    h.env.AUTH_MODE=mode;const result=await h.call('/api/bootstrap',{method:'GET',cookie:a});
    assert.equal(result.status,200);assert.equal(result.data.account_email,'access@example.test');assert.equal(Object.hasOwn(result.data,'auth_mode'),false);
  }
});
test('HTTP guards, invalid fields and missing configuration fail without email or provisioning', async t => {
  const h = harness(t);
  for (const path of ['/api/auth/request-code', '/api/auth/verify-code', '/api/auth/sign-out']) {
    assert.equal((await h.call(path, { method: 'GET' })).status, 405);
    assert.equal((await h.call(path, { headers: { Origin: 'https://evil.test' } })).status, 403);
    assert.equal((await h.call(path, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await h.call(path, { headers: { 'Content-Type': 'text/plain' } })).status, 415);
    assert.equal((await h.call(path, { body: '{' })).status, 400);
    assert.equal((await h.call(path, { body: ' '.repeat(16385) })).status, 413);
    assert.equal((await h.call(path, { body: { user_id: 'someone' } })).status, 400);
  }
  for (const email of ['a@x', 'Name <a@example.test>', 'a\n@example.test', '.a@example.test', 'a..b@example.test', 'a@-example.test']) assert.equal((await h.request(email)).status, 400);
  assert.equal((await h.request(EMAIL, { ip: null })).status, 503);
  for (const key of ['SMTP2GO_API_KEY', 'TURNSTILE_SECRET', 'TURNSTILE_SITE_KEY']) { const saved = h.env[key]; h.env[key] = ''; assert.equal((await h.request()).status, 503); h.env[key] = saved; }
  assert.equal(h.calls.length, 0); assert.equal(h.rows('users').length, 0);
});
test('entry deletion keeps login records; account deletion removes all sessions and email-keyed login rows atomically', async t => {
  const h = harness(t), cookie = await signedIn(h), other = await signedIn(h, 'other@example.test');
  await h.call('/api/bootstrap', { method: 'GET', cookie }); h.advance(60000); await h.request();
  const before = Object.fromEntries([...LOGIN_USER_TABLES, ...LOGIN_EMAIL_TABLES].map(table => [table, h.rows(table)]));
  const result = await h.call('/api/delete-entries', { cookie, body: { confirmation: 'DELETE' } }); assert.equal(result.status, 200);
  for (const table of LOGIN_EMAIL_TABLES) assert.deepEqual(h.rows(table), before[table]);
  assert.equal(h.rows('login_sessions').length, 2);
  const uid = h.rows('users').find(row => row.email === EMAIL).user_id;
  h.DB.sqlite.exec("CREATE TRIGGER synthetic_login_failure BEFORE DELETE ON login_codes BEGIN SELECT RAISE(ABORT,'Synthetic late failure'); END");
  assert.equal((await h.call('/api/delete-account', { cookie, body: { confirmation: 'DELETE' } })).status, 500);
  assert.ok(h.rows('users').some(row => row.user_id === uid)); assert.equal(h.rows('login_sessions').length, 2);
  h.DB.sqlite.exec('DROP TRIGGER synthetic_login_failure');
  const deleted = await h.call('/api/delete-account', { cookie, body: { confirmation: 'DELETE' } });
  assert.equal(deleted.status, 200); assert.equal(deleted.headers.get('Set-Cookie'), sessionCookie());
  for (const table of LOGIN_EMAIL_TABLES) assert.ok(h.rows(table).every(row => row.email !== EMAIL));
  assert.ok(h.rows('login_sessions').every(row => row.user_id !== uid));
  assert.equal((await h.call('/api/bootstrap', { method: 'GET', cookie })).status, 401);
  assert.equal((await h.call('/api/bootstrap', { method: 'GET', cookie: other })).status, 200);
  const fresh = await signedIn(h); const boot = await h.call('/api/bootstrap', { method: 'GET', cookie: fresh });
  assert.equal(boot.status, 200); assert.equal(boot.data.settings.setup_completed_at, null); assert.notEqual(h.rows('users').find(row => row.email === EMAIL).user_id, uid);
});
test('export omits all login tables, hashes, cookies and secrets while retaining the account email', async t => {
  const h = harness(t), cookie = await signedIn(h);
  const result = await h.call('/api/export/data.json', { method: 'GET', cookie });
  assert.equal(result.status, 200); assert.deepEqual(Object.keys(result.data.tables).sort(), [...EXPORTED_TABLES,'coach_notes','account_consent'].sort());
  assert.equal(result.data.tables.users[0].email, EMAIL);
  assert.doesNotMatch(JSON.stringify(result.data), /login_sessions|login_codes|login_limits|login_turnstile|token_hash|code_hash|synthetic-mail-key|synthetic-turnstile-secret|__Host-/);
  assert.ok(ACCOUNT_DELETE_TABLES.includes('login_sessions')); assert.ok(ENTRY_KEEP_TABLES.includes('login_sessions')); assert.ok(!OWNED_TABLES.includes('login_sessions'));
});
test('stale verification loses to replacement or another verification without provisioning another session', async t => {
  for (const race of ['replace', 'verify']) {
    const h = harness(t); await h.request(); const code = h.code(); h.advance(60000);
    const original = h.DB.batch; let once = false;
    h.DB.batch = async items => {
      // Verification has four statements; cleanup also has four, so arm only
      // after the code lookup below has completed.
      if (once) { once = false; if (race === 'replace') await h.request(); else assert.equal((await h.verify(code)).status, 200); }
      return original(items);
    };
    const prepare = h.DB.prepare;
    h.DB.prepare = sql => {
      const statement = prepare(sql);
      if (sql === 'SELECT code_id FROM login_codes WHERE email=?') { const first = statement.first; statement.first = async () => { const row = await first(); if (!h.raced) { h.raced = true; once = true; } return row; }; }
      return statement;
    };
    assert.equal((await h.verify(code)).status, 400);
    assert.equal(h.rows('login_sessions').length, race === 'replace' ? 0 : 1);
  }
});
test('failed session insertion rolls back code consumption and user creation', async t => {
  const h = harness(t); await h.request();
  h.DB.sqlite.exec("CREATE TRIGGER synthetic_session_failure BEFORE INSERT ON login_sessions BEGIN SELECT RAISE(ABORT,'Synthetic'); END");
  assert.equal((await h.verify()).status, 500); assert.equal(h.rows('users').length, 0); assert.equal(h.rows('login_codes')[0].attempts, 0);
  h.DB.sqlite.exec('DROP TRIGGER synthetic_session_failure'); assert.equal((await h.verify()).status, 200);
});
test('a request authenticated before deletion cannot recreate the deleted account or act on its replacement', async t => {
  const h = harness(t), cookie = await signedIn(h), oldUid = h.rows('users')[0].user_id;
  const prepare = h.DB.prepare; let intercepted = false;
  h.DB.prepare = sql => {
    const statement = prepare(sql);
    if (sql === 'SELECT user_id,email FROM users WHERE user_id=?') {
      const first = statement.first;
      statement.first = async () => {
        const old = await first();
        if (!intercepted) {
          intercepted = true;
          h.DB.sqlite.prepare('DELETE FROM users WHERE user_id=?').run(oldUid);
          h.DB.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run('replacement', EMAIL);
        }
        return old;
      };
    }
    return statement;
  };
  assert.equal((await h.call('/api/bootstrap', { method: 'GET', cookie })).status, 401);
  assert.equal(h.rows('users')[0].user_id, 'replacement'); assert.equal(h.rows('settings').length, 0);
});
test('signed-out navigation reaches own login, login responses are uncacheable, and only login CSP permits Turnstile', async t => {
  const h = harness(t); const root = await h.call('/', { method: 'GET' });
  assert.equal(root.status, 303); assert.equal(root.headers.get('Location'), '/login'); assert.equal(root.headers.get('X-Peakfade-Shell'), null);
  const page = await h.call('/login', { method: 'GET' }); assert.equal(page.status, 200); assert.match(page.data, /Welcome to Peakfade/);
  assert.match(page.data, /<footer[^>]*>[\s\S]*?support@peakfade\.com<\/a><\/span><span><a href="https:\/\/ko-fi\.com\/peakfade" target="_blank" rel="noopener noreferrer">Tip on Ko-fi<\/a>/);
  assert.equal(page.headers.get('Cache-Control'), 'no-store'); assert.equal(page.headers.get('X-Peakfade-Shell'), null);
  const csp = page.headers.get('Content-Security-Policy'); assert.match(csp, /script-src 'self' https:\/\/challenges.cloudflare.com/); assert.match(csp, /frame-src https:\/\/challenges.cloudflare.com/);
  assert.match(csp, /connect-src 'self';/); assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|\*/);
  const asset = await h.call('/app.js', { method: 'GET' }); assert.equal(asset.status, 200); assert.doesNotMatch(asset.headers.get('Content-Security-Policy'), /challenges.cloudflare.com/);
  const cookie = await signedIn(h), shell = await h.call('/', { method: 'GET', cookie });
  assert.equal(shell.status, 200); assert.equal(shell.headers.get('X-Peakfade-Shell'), 'plan-edit-zone-1'); assert.equal(shell.headers.get('Set-Cookie'), null);
});
test('login form supports one-time-code paste, escaped addresses, privacy text and Settings sign-out only in own mode', () => {
  const email = renderLogin({ preview: true }), code = renderLogin({ step: 'code', email: '<script>@example.test' });
  assert.match(email, /type="email" autocomplete="email"/); assert.match(email, /confirmed backup email/);
  assert.match(code, /type="text" inputmode="numeric" autocomplete="one-time-code" pattern="\[0-9\]\{6\}" maxlength="6"/);
  assert.equal((code.match(/name="code"/g) || []).length, 1); assert.match(code, /&lt;script&gt;/); assert.doesNotMatch(code, /<script>/);
  assert.doesNotMatch(loginDocument('synthetic'), /Security check \(preview\)/);
  const data = oralFixture(); assert.doesNotMatch(renderSettings(data), /data-sign-out/); data.auth_mode = 'own'; assert.match(renderSettings(data), /data-sign-out>Sign out/);
});
test('service-worker allowlist excludes login, code, session and Turnstile resources with valid nearby shell controls', () => {
  for (const path of ['/login', '/login.js', '/lib/login-ui.js', '/api/auth/request-code', '/api/auth/verify-code', '/api/auth/sign-out', 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit']) {
    assert.equal(shellPath(path, 'https://peakfade.test'), null); assert.ok(!SHELL_PATHS.includes(path));
  }
  assert.equal(shellPath('/app.js', 'https://peakfade.test'), '/app.js'); assert.equal(shellPath('/styles.css', 'https://peakfade.test'), '/styles.css');
});
test('own Settings shows Account, escaped signed-in email and Sign out; long addresses wrap and access has no panel',()=>{
  const data=oralFixture();data.auth_mode='own';data.account_email=EMAIL;
  const panel=value=>renderSettings(value).match(/<section class="panel sign-out-panel" id="account">[\s\S]*?<\/section>/)?.[0];
  assert.match(panel(data),/Change email/);assert.match(panel(data),/Backup email/);assert.ok(panel(data).includes(`Signed in as ${EMAIL} on this device.`));
  data.account_email='<img src=x onerror=1>&"@example.test';
  assert.ok(panel(data).includes('Signed in as &lt;img src=x onerror=1&gt;&amp;&quot;@example.test on this device.'));
  assert.doesNotMatch(panel(data),/<img\b/);
  data.account_email='a'.repeat(64)+'@'+'b'.repeat(63)+'.'+'c'.repeat(63)+'.example.test';
  assert.ok(panel(data).includes(data.account_email));
  assert.match(readFileSync(new URL(previewName('../public/styles.css'),import.meta.url),'utf8'),/\.sign-out-panel \.account-email\{overflow-wrap:anywhere\}/);
  for(const mode of ['access',undefined]){data.auth_mode=mode;assert.equal(panel(data),undefined);assert.doesNotMatch(renderSettings(data),/Signed in as|data-sign-out|account-email/);}
});
test('all Settings previews show the updated own-account panel with synthetic email',()=>{
  const root=new URL(previewName('../../preview/'),import.meta.url),files=readdirSync(root).filter(name=>name.startsWith('settings-')&&name.endsWith('.html'));
  assert.ok(files.includes('settings-sign-out-phone.html'));
  for(const file of files){
    const html=readFileSync(new URL(file,root),'utf8'),email=file==='settings-sign-out-phone.html'?'alex.long.email.address.for.preview@example.test':EMAIL;
    assert.ok(html.includes(`<h2>Account</h2><p class="fine account-email">Signed in as ${email} on this device.</p><button type="button" data-sign-out>Sign out</button>`),file);
    assert.doesNotMatch(html,/<h2>Sign in<\/h2>|Sign out of Peakfade on this device/);
  }
});
import { previewName } from '../scripts/recap-fixtures.mjs';
