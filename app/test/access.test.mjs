import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccessIdentity } from '../server/auth.js';
import { createApp } from '../server/worker.js';
import { database } from './d1.mjs';
import { workerRequest } from './worker-init.mjs';

const NOW = Date.parse('2030-03-14T12:00:00Z');
const env = { ACCESS_TEAM_DOMAIN: 'synthetic-test.cloudflareaccess.com', ACCESS_AUD: 'a'.repeat(64) };
const algorithm = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]), hash: 'SHA-256' };
const pair = await crypto.subtle.generateKey(algorithm, true, ['sign','verify']);
const other = await crypto.subtle.generateKey(algorithm, true, ['sign','verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'first', use: 'sig', alg: 'RS256' };
const rotated = { ...await crypto.subtle.exportKey('jwk', other.publicKey), kid: 'second', use: 'sig', alg: 'RS256' };
const claims = { iss: 'https://' + env.ACCESS_TEAM_DOMAIN, aud: [env.ACCESS_AUD], exp: NOW/1000+600, nbf: NOW/1000-1,
  email: 'alice@example.test', sub: 'synthetic-user', type: 'app' };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function token(changes = {}, header = {}, key = pair.privateKey) {
  const message = encode({ alg: 'RS256', kid: 'first', ...header }) + '.' + encode({ ...claims, ...changes });
  return message + '.' + Buffer.from(await crypto.subtle.sign(algorithm, key, new TextEncoder().encode(message))).toString('base64url');
}
const request = (jwt, path = '/api/bootstrap', options = {}) => new Request('https://peakfade.test' + path, {
  ...options, headers: { 'Cf-Access-Jwt-Assertion': jwt, ...options.headers },
});
function harness() {
  let keys = [jwk], time = NOW, calls = 0, fail = false;
  const authenticate = createAccessIdentity({ now: () => time, fetchKeys: async (url, options) => {
    calls++; assert.equal(url, claims.iss + '/cdn-cgi/access/certs');
    workerRequest(url,options);
    assert.equal(options.redirect, 'manual'); assert.equal(options.credentials, undefined); assert.equal(options.cache, 'no-store');
    if (fail) throw new Error('Synthetic key outage');
    return Response.json({ keys });
  } });
  return { authenticate, get calls() { return calls; }, keys(value) { keys = value; }, time(value) { time = value; }, fail() { fail = true; }, recover() { fail = false; } };
}
test('Access verifies a local RS256 user token; caches only public signing keys', async () => {
  const h = harness(), jwt = await token({ email: 'Alice@EXAMPLE.test' });
  assert.deepEqual(await h.authenticate(request(jwt), env), { email: 'alice@example.test', verified: true });
  await h.authenticate(request(jwt), env); assert.equal(h.calls, 1);
});
test('Access rejects wrong signature and algorithm, malformed JWT and untrusted key URLs', async () => {
  const h = harness();
  for (const jwt of [await token({}, {}, other.privateKey), await token({}, { alg: 'HS256' }),
    await token({}, { alg: 'none' }), await token({}, { jku: 'https://elsewhere.test/keys' }),
    await token({}, { crit: ['synthetic'] }), 'invalid', 'a.b.c', 'x'.repeat(16385)]) {
    await assert.rejects(h.authenticate(request(jwt), env), { status: 401 });
  }
});
for (const [name, changes] of [
  ['wrong issuer', { iss: claims.iss + '/' }], ['wrong audience', { aud: ['b'.repeat(64)] }],
  ['string audience', { aud: env.ACCESS_AUD }], ['expired', { exp: NOW/1000-60 }],
  ['future nbf', { nbf: NOW/1000+61 }], ['missing expiry', { exp: undefined }],
  ['string expiry', { exp: String(NOW/1000+600) }], ['invalid nbf', { nbf: 'later' }],
  ['inverted interval', { nbf: NOW/1000+30, exp: NOW/1000+20 }],
  ['missing email', { email: undefined }], ['invalid email', { email: 'invalid' }],
  ['malformed email domain', { email: 'alice@example..test' }], ['malformed email local part', { email: '.alice@example.test' }],
  ['service token', { email: undefined, sub: '', common_name: 'synthetic-service' }],
  ['service token carrying email', { common_name: 'synthetic-service' }],
  ['service token id', { service_token_id: 'synthetic-service' }],
  ['empty user subject', { sub: '' }], ['non-application token', { type: 'org' }],
]) test('Access fails closed: ' + name, async () => {
  const h = harness(); await assert.rejects(h.authenticate(request(await token(changes)), env), { status: 401 });
});
test('Access bounds skew to 60 seconds and accepts an audience within a list', async () => {
  const h = harness();
  assert.equal((await h.authenticate(request(await token({ exp: NOW/1000-59, nbf: undefined })), env)).verified, true);
  assert.equal((await h.authenticate(request(await token({ nbf: NOW/1000+60, aud: ['other', env.ACCESS_AUD] })), env)).verified, true);
});
test('unknown kid refreshes once, rotates keys, limits misses, and expires after five minutes', async () => {
  const h = harness(); await h.authenticate(request(await token()), env);
  h.keys([jwk, rotated]);
  const jwt = await token({}, { kid: 'second' }, other.privateKey);
  await h.authenticate(request(jwt), env); assert.equal(h.calls, 2);
  for (let i = 0; i < 5; i++) await assert.rejects(h.authenticate(request(await token({}, { kid: 'unknown-' + i })), env), { status: 401 });
  assert.equal(h.calls, 2);
  h.time(NOW + 5*60*1000); await h.authenticate(request(jwt), env); assert.equal(h.calls, 3);
});
test('concurrent key loads coalesce and known keys survive an outage during the bounded stale window', async () => {
  const h = harness(), req = request(await token());
  await Promise.all(Array.from({ length: 6 }, () => h.authenticate(req, env))); assert.equal(h.calls, 1);
  h.time(NOW+5*60*1000); h.fail();
  assert.equal((await h.authenticate(req, env)).verified, true);
  assert.equal((await h.authenticate(req, env)).verified, true); assert.equal(h.calls, 2);
});
test('failed refresh never extends the one-hour stale bound and valid tokens fail at that bound', async () => {
  const h = harness(), req = request(await token({ exp: NOW/1000+3*60*60 }));
  await h.authenticate(req, env);
  h.fail(); h.time(NOW+5*60*1000);
  assert.equal((await h.authenticate(req, env)).verified, true);
  h.time(NOW+65*60*1000-1);
  assert.equal((await h.authenticate(req, env)).verified, true); assert.equal(h.calls, 3);
  h.time(NOW+65*60*1000);
  await assert.rejects(h.authenticate(req, env), { status: 401 }); assert.equal(h.calls, 3);
  h.time(NOW+66*60*1000);
  await assert.rejects(h.authenticate(req, env), { status: 401 }); assert.equal(h.calls, 4);
});
test('unknown kid fails during an outage; recovery after cooldown refreshes keys and drops removed keys', async () => {
  const h = harness(), known = request(await token()), unknown = request(await token({}, { kid: 'second' }, other.privateKey));
  await h.authenticate(known, env); h.fail();
  // Even an early unknown-key refresh must not destroy still-fresh known keys.
  await assert.rejects(h.authenticate(unknown, env), { status: 401 }); assert.equal(h.calls, 2);
  assert.equal((await h.authenticate(known, env)).verified, true); assert.equal(h.calls, 2);
  h.time(NOW+5*60*1000);
  await assert.rejects(h.authenticate(unknown, env), { status: 401 }); assert.equal(h.calls, 3);
  assert.equal((await h.authenticate(known, env)).verified, true);
  h.keys([rotated]); h.recover();
  await assert.rejects(h.authenticate(unknown, env), { status: 401 }); assert.equal(h.calls, 3);
  h.time(NOW+5*60*1000+30000);
  assert.equal((await h.authenticate(unknown, env)).verified, true); assert.equal(h.calls, 4);
  await assert.rejects(h.authenticate(known, env), { status: 401 });
});
test('no successful key fetch means outage remains closed, and stale keys never bypass token validation', async () => {
  const empty = harness(), req = request(await token()); empty.fail();
  await assert.rejects(empty.authenticate(req, env), { status: 401 });
  await assert.rejects(empty.authenticate(req, env), { status: 401 }); assert.equal(empty.calls, 1);
  const h = harness(); await h.authenticate(req, env); h.fail(); h.time(NOW+5*60*1000);
  for (const jwt of [await token({}, {}, other.privateKey), await token({ exp: NOW/1000 }),
    await token({ aud: ['wrong'] }), await token({ common_name: 'synthetic-service' })]) {
    await assert.rejects(h.authenticate(request(jwt), env), { status: 401 });
  }
  await assert.rejects(h.authenticate(req, { ...env, ALLOWED_EMAILS: 'bob@example.test' }), { status: 403 });
  assert.equal((await h.authenticate(req, env)).verified, true);
});
test('untrusted, oversized, ambiguous and invalid key sets are rejected', async () => {
  for (const response of [
    () => Response.redirect('https://elsewhere.test/keys'),
    () => new Response('x'.repeat(65537)),
    () => Response.json({ keys: [jwk, jwk] }),
    () => Response.json({ keys: [{ ...jwk, use: 'enc' }] }),
    () => Response.json({ keys: Array.from({ length: 9 }, (_, i) => ({ ...jwk, kid: String(i) })) }),
    () => Response.json({ keys: [{ ...jwk, n: 'short' }] }),
  ]) {
    const auth = createAccessIdentity({ now: () => NOW, fetchKeys: async () => response() });
    await assert.rejects(auth(request(await token()), env), { status: 401 });
  }
});
test('allowlist supports optional off and normalized verified emails, rejects others', async () => {
  const h = harness(), req = request(await token());
  for (const ALLOWED_EMAILS of [undefined, '', ' ALICE@EXAMPLE.TEST , bob@example.test ']) {
    assert.equal((await h.authenticate(req, { ...env, ALLOWED_EMAILS })).verified, true);
  }
  await assert.rejects(h.authenticate(req, { ...env, ALLOWED_EMAILS: 'bob@example.test' }), { status: 403 });
});
test('missing/malformed configuration and placeholders are closed before any key fetch', async () => {
  const h = harness(), req = request(await token());
  for (const settings of [{}, { ...env, ACCESS_TEAM_DOMAIN: undefined }, { ...env, ACCESS_TEAM_DOMAIN: 'https://' + env.ACCESS_TEAM_DOMAIN },
    { ...env, ACCESS_TEAM_DOMAIN: 'elsewhere.test' }, { ...env, ACCESS_TEAM_DOMAIN: 'REPLACE_TEAM_DOMAIN' },
    { ...env, ACCESS_AUD: 'REPLACE_APPLICATION_AUD' }, { ...env, ACCESS_AUD: '' },
    ...[' ', ',', 'alice@example.test,', 'invalid', 'alice@example..test', 'alice<@example.test', 'REPLACE_ALLOWED_EMAILS', 1].map(ALLOWED_EMAILS => ({ ...env, ALLOWED_EMAILS }))]) {
    await assert.rejects(h.authenticate(req, settings), { status: 503 });
  }
  assert.equal(h.calls, 0);
});
test('no email header, cookie, context or bearer token substitutes for the signed assertion', async () => {
  const h = harness(), jwt = await token();
  await assert.rejects(h.authenticate(new Request('https://peakfade.test/', { headers: {
    'Cf-Access-Authenticated-User-Email': claims.email, Cookie: 'CF_Authorization=' + jwt, Authorization: 'Bearer ' + jwt,
  } }), { ...env, access: { email: claims.email }, DEV_EMAIL: claims.email }), { status: 401 });
  assert.equal(h.calls, 0);
});
test('verified Access gates every static file and API without provisioning rejected users', async t => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const h = harness(), app = createApp({ authenticate: h.authenticate, now: () => NOW }); let assets = 0;
  const runtime = { ...env, DB, ASSETS: { fetch: async () => { assets++; return new Response('synthetic asset'); } } };
  for (const path of ['/', '/app.js', '/sw.js', '/manifest.webmanifest', '/icons/icon-192.png', '/unknown', '/api/bootstrap']) {
    assert.equal((await app.fetch(new Request('https://peakfade.test' + path), runtime)).status, 401);
  }
  const jwt = await token();
  assert.equal((await app.fetch(request(jwt), { ...runtime, ALLOWED_EMAILS: 'bob@example.test' })).status, 403);
  assert.equal(DB.sqlite.prepare('SELECT count(*) n FROM users').get().n, 0); assert.equal(assets, 0);
  assert.equal((await app.fetch(request(jwt, '/'), runtime)).status, 200); assert.equal(assets, 1);
  assert.equal(DB.sqlite.prepare('SELECT count(*) n FROM users').get().n, 0, 'Static loading does not provision an account');
});
test('two locally signed users retain API read/write/export isolation', async t => {
  const DB = database(); t.after(() => DB.sqlite.close());
  const h = harness(), app = createApp({ authenticate: h.authenticate, now: () => NOW });
  const a = await token(), b = await token({ email: 'bob@example.test', sub: 'synthetic-other' });
  const call = (jwt, path, method = 'GET', body) => app.fetch(request(jwt, '/api/' + path, { method,
    headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }), { ...env, DB });
  assert.equal((await call(a, 'bootstrap')).status, 200); assert.equal((await call(b, 'bootstrap')).status, 200);
  const created = await call(a, 'weights', 'POST', { date: '2030-03-14', kg: 80, source: 'manual', notes: 'Synthetic isolation value' });
  assert.equal(created.status, 201); const row = await created.json();
  assert.equal((await call(b, 'weights/' + row.id)).status, 404);
  assert.equal((await call(b, 'weights/' + row.id, 'DELETE')).status, 404);
  assert.doesNotMatch(await (await call(b, 'export/data.json')).text(), /Synthetic isolation value/);
  assert.match(await (await call(a, 'export/data.json')).text(), /Synthetic isolation value/);
});
