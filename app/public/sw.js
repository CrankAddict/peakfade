importScripts('/lib/shell-cache-classic.js');
const { CACHE_NAME, CACHE_PREFIX, SHELL_PATHS, shellPath, cacheable } = globalThis.PeakfadeShellCache;
// i18n-4-3: a push without a usable body says this fallback in the account's saved language, which the app keeps in one
// cache entry (app.js shareLanguage); English without one. reminders.js REMINDER_WORDS holds the same texts (a test keeps
// them equal); Spanish joins both (rounds 5 and 6).
const PUSH_FALLBACK = Object.freeze({ en: 'Reminder from Peakfade' });
async function pushFallback(caches) {
  try {
    const language = await (await (await caches.open('peakfade-language')).match('/language'))?.text();
    if (Object.hasOwn(PUSH_FALLBACK, language ?? '')) return PUSH_FALLBACK[language];
  } catch { /* English. */ }
  return PUSH_FALLBACK.en;
}

function shellWorker({ origin, caches, fetch }) {
  const requestFor = path => new Request(new URL(path, origin), { credentials: 'same-origin', redirect: 'manual', cache: 'no-store' });
  return {
    async install() {
      // Validate the whole shell before writing any entry. Never cache an
      // Access redirect or a partially downloaded release as an installed shell.
      const entries = [];
      for (const path of SHELL_PATHS) {
        const request = requestFor(path), response = await fetch(request);
        if (!cacheable(request, response, origin)) throw new Error('Shell is not available.');
        // Read the whole body now, into the copy the response keeps for the cache.
        // Chrome does not start the next fetch while earlier bodies are still
        // unread, so the install would stall and time out.
        await response.clone().arrayBuffer();
        entries.push([request, response]);
      }
      const cache = await caches.open(CACHE_NAME);
      try { for (const [request, response] of entries) await cache.put(request, response); }
      catch (error) { await caches.delete(CACHE_NAME); throw error; }
    },
    async activate() {
      for (const name of await caches.keys()) if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME) await caches.delete(name);
    },
    handles(request) { return request.method === 'GET' && !!shellPath(request.url, origin); },
    async respond(request) {
      if (!this.handles(request)) return fetch(request);
      const path = shellPath(request.url, origin);
      try {
        // Network first. HTTP/auth failures are returned, never hidden behind
        // an offline fallback, and are never written to Cache Storage.
        return await fetch(requestFor(path));
      } catch (error) {
        const cached = await (await caches.open(CACHE_NAME)).match(new URL(path, origin).href);
        if (cached && cacheable(requestFor(path), cached, origin)) return cached;
        throw error;
      }
    },
  };
}
if (typeof self !== 'undefined' && self.addEventListener) {
  const worker = shellWorker({ origin: self.location.origin, caches: self.caches, fetch: request => self.fetch(request) });
  self.addEventListener('install', event => event.waitUntil(worker.install()));
  self.addEventListener('activate', event => event.waitUntil(worker.activate()));
  self.addEventListener('fetch', event => { if (worker.handles(event.request)) event.respondWith(worker.respond(event.request)); });
  self.addEventListener('push',event=>event.waitUntil((async()=>{
    let payload={};try{payload=event.data?.json()??{};}catch{/* Use neutral fallback. */}
    const body=typeof payload.body==='string'&&payload.body.length<=500?payload.body:await pushFallback(self.caches);
    await self.registration.showNotification('Peakfade',{body,tag:typeof payload.tag==='string'?payload.tag.slice(0,250):undefined,
      icon:'/icons/icon-192.png',badge:'/icons/icon-192.png',data:{url:'/#overview'}});
  })()));
  self.addEventListener('notificationclick',event=>{
    event.notification.close();event.waitUntil((async()=>{
      // A fresh document returns to the owner even if this window was viewing
      // someone else. A hash-only navigation could retain its coach context.
      const target=new URL('/?notification='+Date.now()+'#overview',self.location.origin).href;
      const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
      const existing=windows.find(client=>new URL(client.url).origin===self.location.origin);
      if(existing){await existing.navigate(target);await existing.focus();}else await self.clients.openWindow(target);
    })());
  });
  // No skipWaiting, clients.claim or forced reload: an update waits until the
  // old controlled windows are closed, then takes over on a subsequent launch.
}
