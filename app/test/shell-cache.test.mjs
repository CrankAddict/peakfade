import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createContext, runInContext, Script } from 'node:vm';
import { SHELL_PATHS, SHELL_VERSION, CACHE_PREFIX, CACHE_NAME, cacheable, shellPath } from '../public/lib/shell-cache.js';
import { createApp } from '../server/worker.js';
const origin = 'https://peakfade.test';
const type = path => path === '/' ? 'text/html' : path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : path.endsWith('.png') ? 'image/png' : 'application/manifest+json';
const request = (path, options = {}) => new Request(new URL(path, origin), options);
function loadClassic(additions = {}) {
  const loaded = [], context = createContext({ URL, Request, Response, ...additions,
    importScripts(path) {
      assert.equal(path, '/lib/shell-cache-classic.js'); loaded.push(path);
      runInContext(readFileSync(new URL('../public' + path, import.meta.url), 'utf8'), context, { filename: path });
    },
  });
  const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  new Script(source).runInContext(context);
  return { context, loaded, source, shellWorker: runInContext('shellWorker', context) };
}
const { shellWorker } = loadClassic();
function response(path, changes = {}) {
  const result = new Response('Static synthetic shell', { status: changes.status ?? 200, headers: {
    'Content-Type': type(path), 'X-Peakfade-Shell': SHELL_VERSION, ...changes.headers,
  } });
  for (const [key,value] of Object.entries({ type: 'basic', url: origin + path, redirected: false, ...changes })) {
    if (!['headers','status'].includes(key)) Object.defineProperty(result, key, { value });
  }
  return result;
}
function cacheHarness() {
  const stores = new Map(), puts = [], deleted = [];
  return { stores, puts, deleted, caches: {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return { async put(req, res) { puts.push(req.url); store.set(req.url, res); }, async match(url) { return store.get(url); } };
    },
    async keys() { return [...stores.keys()]; }, async delete(name) { deleted.push(name); return stores.delete(name); },
  } };
}
test('cache rules admit the entire shell and reject API, unknown, query, foreign and non-GET URLs', () => {
  for (const path of SHELL_PATHS) assert.equal(cacheable(request(path), response(path), origin), true, path);
  for (const path of ['/api/bootstrap', '/api/export/data.json', '/api/', '/unknown', '/?account=other', '/app.js?x=1', 'https://elsewhere.test/app.js']) {
    assert.equal(cacheable(request(path), response('/'), origin), false, path);
  }
  assert.equal(cacheable(request('/app.js', { method: 'POST' }), response('/app.js'), origin), false);
});
test('233a: every tested /cdn-cgi/ path bypasses shell lookup and the service-worker fetch handler',()=>{
  const listeners={},h=cacheHarness(),self={location:{origin},caches:h.caches,fetch:()=>assert.fail('Worker must not fetch Access paths'),addEventListener(name,fn){listeners[name]=fn;}};
  const {shellWorker}=loadClassic({self}),worker=shellWorker({origin,caches:h.caches,fetch:self.fetch});
  for(const path of ['/cdn-cgi/','/cdn-cgi/access/logout','/cdn-cgi/access/logout?returnTo=%2F','/cdn-cgi/access/login','/cdn-cgi/trace']){
    assert.equal(shellPath(origin+path,origin),null,path);assert.equal(worker.handles(request(path)),false,path);
    listeners.fetch({request:request(path),respondWith(){assert.fail('Access navigation must pass through: '+path);}});
  }
  for(const path of ['/','/app.js']){assert.equal(shellPath(origin+path,origin),path);assert.equal(worker.handles(request(path)),true);}
  assert.deepEqual(h.puts,[]);
});
test('cache rules reject every redirect, opaque, cross-origin, non-200, unmarked or wrong-type response', () => {
  for (const changes of [
    { redirected: true }, { type: 'opaque' }, { type: 'opaqueredirect' }, { type: 'error' },
    { url: 'https://synthetic-login.test/' }, { url: origin + '/other' }, { url: '' },
    ...[201, 204, 206, 301, 302, 304, 401, 403, 404, 500].map(status => ({ status })),
    { headers: { 'Content-Type': 'application/json' } }, { headers: { 'X-Peakfade-Shell': 'other' } },
    { headers: { 'Set-Cookie': 'synthetic=value' } },
  ]) {
    // Some HTTP status codes disallow bodies in the platform Response object.
    let res;
    if ([204,304].includes(changes.status)) res = { ...changes, type: 'basic', redirected: false, url: origin + '/', headers: new Headers() };
    else res = response('/', changes);
    assert.equal(cacheable(request('/'), res, origin), false, JSON.stringify(changes));
  }
});
test('install fetches only authenticated shell files and activation deletes only old Peakfade caches', async () => {
  const h = cacheHarness(), fetched = [];
  h.stores.set(CACHE_PREFIX + 'old', new Map()); h.stores.set('unrelated-app', new Map());
  const worker = shellWorker({ origin, caches: h.caches, fetch: async req => {
    fetched.push(req.url); assert.equal(req.credentials, 'same-origin'); assert.equal(req.redirect, 'manual');
    assert.equal(req.cache, 'no-store'); return response(new URL(req.url).pathname);
  } });
  await worker.install(); assert.deepEqual(fetched, SHELL_PATHS.map(path => origin + path)); assert.deepEqual(h.puts, fetched);
  await worker.activate(); assert.deepEqual(h.deleted, [CACHE_PREFIX + 'old']); assert.ok(h.stores.has('unrelated-app'));
  assert.ok(h.stores.has(CACHE_NAME));
});
test('install reads each shell body before the next fetch, as Chrome requires, and caches the untouched response', async () => {
  const h = cacheHarness(); let pending = null;
  const worker = shellWorker({ origin, caches: h.caches, fetch: async req => {
    // Chrome does not start the next fetch while an earlier body is unread.
    if (pending && !pending.drained) assert.fail('Body of ' + pending.path + ' was still unread when the next fetch started');
    const path = new URL(req.url).pathname, state = { path, drained: false };
    const body = new ReadableStream({ pull(controller) { controller.enqueue(new TextEncoder().encode('shell ' + path)); controller.close(); state.drained = true; } }, { highWaterMark: 0 });
    pending = state;
    const result = new Response(body, { headers: { 'Content-Type': type(path), 'X-Peakfade-Shell': SHELL_VERSION } });
    for (const [key, value] of Object.entries({ type: 'basic', url: origin + path, redirected: false })) Object.defineProperty(result, key, { value });
    return result;
  } });
  await worker.install();
  assert.equal(pending.drained, true);
  const stored = h.stores.get(CACHE_NAME);
  assert.equal(stored.size, SHELL_PATHS.length);
  const app = stored.get(origin + '/app.js');
  assert.equal(app.type, 'basic'); assert.equal(app.url, origin + '/app.js'); assert.equal(app.redirected, false);
  assert.equal(app.headers.get('X-Peakfade-Shell'), SHELL_VERSION); assert.equal(await app.text(), 'shell /app.js');
});
test('failed installation never caches a login response or a partial shell', async () => {
  const h = cacheHarness(); let count = 0;
  const worker = shellWorker({ origin, caches: h.caches, fetch: async req => ++count === 3 ? response('/', { redirected: true }) : response(new URL(req.url).pathname) });
  await assert.rejects(worker.install(), /Shell is not available/); assert.equal(h.puts.length, 0);
});
test('navigation uses network first, falls back only on network failure, and never caches API/health responses', async () => {
  const h = cacheHarness(); let offline = false, authFailure = false, calls = 0;
  const worker = shellWorker({ origin, caches: h.caches, fetch: async req => {
    calls++; if (offline) throw new TypeError('Synthetic offline');
    if (authFailure) return response('/', { status: 401 });
    return response(new URL(req.url).pathname);
  } });
  await worker.install(); const writes = h.puts.length;
  const live = await worker.respond(request('/')); assert.equal(live.status, 200); assert.equal(calls, writes+1);
  authFailure = true; assert.equal((await worker.respond(request('/'))).status, 401);
  offline = true; assert.equal(await worker.respond(request('/')), h.stores.get(CACHE_NAME).get(origin + '/'));
  assert.equal(await worker.respond(request('/app.js')), h.stores.get(CACHE_NAME).get(origin + '/app.js'));
  for (const path of ['/api/bootstrap', '/api/export/data.json', '/unknown', '/?sign-in=1', 'https://elsewhere.test/']) {
    assert.equal(worker.handles(request(path)), false);
    await assert.rejects(worker.respond(request(path)), /Synthetic offline/);
  }
  assert.equal(worker.handles(request('/', { method: 'POST' })), false); assert.equal(h.puts.length, writes);
});
test('unsafe cached responses and a missing shell cannot become an offline page', async () => {
  const h = cacheHarness(), worker = shellWorker({ origin, caches: h.caches, fetch: async () => { throw new TypeError('offline'); } });
  await assert.rejects(worker.respond(request('/')), /offline/);
  h.stores.get(CACHE_NAME).set(origin + '/', response('/', { redirected: true }));
  await assert.rejects(worker.respond(request('/')), /offline/);
});
test('classic worker and helper are authenticated JavaScript with no-cache; other shell and API retain no-store', async () => {
  const app = createApp({ authenticate: async () => ({ email: 'a@example.test', verified: true }) });
  const env = { ASSETS: { fetch: async req => new Response('Static shell', { headers: { 'Content-Type': type(new URL(req.url).pathname) } }) } };
  for (const path of ['/sw.js', '/lib/shell-cache-classic.js', '/', '/app.js', '/manifest.webmanifest']) {
    const res = await app.fetch(request(path), env);
    const classic = ['/sw.js', '/lib/shell-cache-classic.js'].includes(path);
    assert.equal(res.status, 200); assert.equal(res.headers.get('Cache-Control'), classic ? 'no-cache' : 'no-store');
    assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    assert.match(res.headers.get('Content-Security-Policy'), /worker-src 'self'/);
    if (classic) assert.equal(res.headers.get('Content-Type'), 'text/javascript; charset=utf-8');
    if (path !== '/sw.js') assert.equal(res.headers.get('X-Peakfade-Shell'), SHELL_VERSION);
    const denied = await createApp({ authenticate: async () => null }).fetch(request(path), env);
    assert.equal(denied.status, 401);
  }
  const api = await app.fetch(request('/api/bootstrap'), env);
  assert.equal(api.status, 503); assert.equal(api.headers.has('X-Peakfade-Shell'), false);
});
test('shell dependency inventory is complete, non-personalized and excludes worker update script/fixtures/API', () => {
  const root = new URL('../public/', import.meta.url);
  for (const path of SHELL_PATHS) {
    assert.doesNotMatch(path, /\/api(?:\/|$)|fixture|test|sw\.js/);
    const file = new URL('.' + (path === '/' ? '/index.html' : path), root);
    const bytes = readFileSync(file); assert.ok(bytes.length > 0);
    if (path.endsWith('.js')) {
      for (const match of bytes.toString().matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) {
        const dependency = new URL(match[1], origin + path).pathname;
        assert.ok(SHELL_PATHS.includes(dependency), path + ' needs ' + dependency);
      }
    }
  }
  const sw = readFileSync(new URL('sw.js', root), 'utf8').replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(sw, /skipWaiting\s*\(|clients\.claim\s*\(|postMessage\s*\(/);
  const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(config.name, 'peakfade'); assert.equal(config.workers_dev, false); assert.equal(config.preview_urls, false);
  assert.equal(config.observability.enabled, false); assert.equal(config.assets.run_worker_first, true);
  assert.equal(config.d1_databases[0].database_name, 'peakfade'); assert.match(config.d1_databases[0].database_id, /^REPLACE_/);
  assert.equal(config.routes[0].custom_domain, true); assert.match(config.routes[0].pattern, /^REPLACE_/);
  assert.equal(config.vars.AUTH_MODE,'access');
  for (const [key,value] of Object.entries(config.vars)) if(key!=='AUTH_MODE')assert.match(value, /^REPLACE_/);
  assert.equal(config.triggers, undefined); assert.equal(config.send_email, undefined);
});
test('classic worker loads one same-origin policy source and shares the ES-module adapter rules', () => {
  const { context, loaded, source } = loadClassic();
  assert.deepEqual(loaded, ['/lib/shell-cache-classic.js']);
  assert.doesNotMatch(source, /^\s*(?:import\s|export\s)/m);
  assert.throws(() => new Script(source + '\nexport {};'), SyntaxError, 'A module-only regression must fail classic parsing');
  const policy = context.PeakfadeShellCache;
  assert.equal(policy.SHELL_VERSION, 'intervals-brands-3'); assert.equal(policy.SHELL_VERSION, SHELL_VERSION);
  assert.deepEqual(Array.from(policy.SHELL_PATHS), SHELL_PATHS);
  assert.equal(policy.CACHE_NAME, CACHE_NAME); assert.equal(policy.CACHE_PREFIX, CACHE_PREFIX);
  assert.equal(policy.cacheable.toString(), cacheable.toString());
  assert.equal(Object.isFrozen(policy), true); assert.equal(Object.isFrozen(policy.SHELL_PATHS), true);
  const wrapper = readFileSync(new URL('../public/lib/shell-cache.js', import.meta.url), 'utf8');
  assert.match(wrapper, /import '\.\/shell-cache-classic\.js'/);
  assert.doesNotMatch(wrapper, /function |'4a-\d'|Object\.freeze\(\[/);
});
test('classic service-worker install, activation and fetch listeners retain shell-only lifecycle', async () => {
  const h = cacheHarness(), listeners = {}, self = {
    location: { origin }, caches: h.caches, fetch: async req => response(new URL(req.url).pathname),
    addEventListener(name, listener) { listeners[name] = listener; },
    skipWaiting() { assert.fail('No skipWaiting'); }, clients: { claim() { assert.fail('No clients.claim'); } },
  };
  loadClassic({ self });
  assert.deepEqual(Object.keys(listeners), ['install','activate','fetch','push','notificationclick']);
  let pending; listeners.install({ waitUntil(value) { pending = value; } }); await pending;
  assert.equal(h.puts.length, 64);
  h.stores.set(CACHE_PREFIX + '4a-1', new Map());
  listeners.activate({ waitUntil(value) { pending = value; } }); await pending;
  assert.deepEqual(h.deleted, [CACHE_PREFIX + '4a-1']);
  listeners.fetch({ request: request('/'), respondWith(value) { pending = value; } }); assert.equal((await pending).status, 200);
  listeners.fetch({ request: request('/api/bootstrap'), respondWith() { assert.fail('API must pass through'); } });
  for(const path of ['/login','/login.js','/lib/login-ui.js','/api/auth/request-code','/api/auth/verify-code','/api/auth/sign-out','https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'])
    listeners.fetch({request:request(path),respondWith(){assert.fail('Login and Turnstile must pass through');}});
});
