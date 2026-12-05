// A refusal the app shows keeps its English (the error field) and may carry a stable code (the code field), which
// the app reads to say it in the viewer's language. The code is a name; editing the English never changes it.
export class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; if (code) this.code = code; }
}
// The Worker's 401 when no signed-in account matches.
export const SIGNED_OUT_MESSAGE = 'Signed out. Sign in again.';
export const signedOut = () => new HttpError(401, SIGNED_OUT_MESSAGE, 'signed_out');
const KEY_TTL = 5 * 60 * 1000, KEY_STALE_TTL = 60 * 60 * 1000, REFRESH_COOLDOWN = 30 * 1000;
const invalid = () => new HttpError(401, 'A verified email identity is required.');
function accessEmail(value) {
  const email = verifiedEmail({ email: value, verified: true }), [local, domain] = email.split('@');
  if (local.length > 64 || !/^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+$/i.test(local) || local.startsWith('.') ||
      local.endsWith('.') || local.includes('..') || domain.split('.').some(label =>
        !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) throw invalid();
  return email;
}
function config(env) {
  const team = env?.ACCESS_TEAM_DOMAIN, aud = env?.ACCESS_AUD, raw = env?.ALLOWED_EMAILS;
  if (typeof team !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(team) ||
      /replace_/i.test(team) || typeof aud !== 'string' || !/^[a-f0-9]{64}$/i.test(aud)) {
    throw new HttpError(503, 'Email authentication is not configured.');
  }
  let allowed = null;
  if (raw !== undefined && raw !== '') {
    try {
      if (typeof raw !== 'string' || raw.length > 25400) throw invalid();
      const entries = raw.split(',');
      if (entries.length > 100) throw invalid();
      allowed = new Set(entries.map(email => {
        if (/replace_/i.test(email)) throw invalid();
        return accessEmail(email.trim());
      }));
    } catch { throw new HttpError(503, 'Email authentication is not configured.'); }
  }
  return { issuer: `https://${team}`, aud, allowed };
}
function decode(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) throw invalid();
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));
}
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
async function keyDocument(response) {
  if (Number(response.headers.get('Content-Length')) > 65536) throw invalid();
  const reader = response.body?.getReader();
  if (!reader) throw invalid();
  const chunks = []; let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      length += value.length;
      if (length > 65536) { await reader.cancel(); throw invalid(); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const part of chunks) { bytes.set(part, offset); offset += part.length; }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
// The factory is a code-only test seam. Nothing in a request selects a fetcher,
// key URL, clock, issuer or identity. Cache only public keys, never JWTs/emails.
export function createAccessIdentity({ fetchKeys = (...args) => fetch(...args), now = Date.now } = {}) {
  const teams = new Map();
  async function refresh(entry, issuer) {
    if (entry.pending) return entry.pending;
    entry.pending = (async () => {
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const url = `${issuer}/cdn-cgi/access/certs`;
        const response = await fetchKeys(url, { redirect: 'manual', cache: 'no-store', signal: controller.signal });
        if (response.status !== 200 || response.redirected || ['opaque', 'opaqueredirect'].includes(response.type) ||
            (response.url && response.url !== url)) throw invalid();
        const document = await keyDocument(response);
        if (!Array.isArray(document.keys) || !document.keys.length || document.keys.length > 8) throw invalid();
        const keys = new Map();
        for (const key of document.keys) {
          if (!object(key) || key.kty !== 'RSA' || key.alg !== 'RS256' || key.use !== 'sig' ||
              typeof key.kid !== 'string' || !key.kid || key.kid.length > 256 || keys.has(key.kid) ||
              typeof key.n !== 'string' || decode(key.n).length < 256 || decode(key.n).length > 1024 ||
              typeof key.e !== 'string' || decode(key.e).length > 8) throw invalid();
          keys.set(key.kid, await crypto.subtle.importKey('jwk', { kty: 'RSA', n: key.n, e: key.e, alg: 'RS256', ext: true },
            { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
        }
        entry.keys = keys; entry.expires = now() + KEY_TTL; entry.retryAfter = 0;
      } catch {
        // Preserve only the last successfully fetched public keys. A failed
        // read never extends their original expiry or the bounded stale window.
        entry.retryAfter = now() + REFRESH_COOLDOWN;
      } finally { clearTimeout(timeout); }
    })();
    try { await entry.pending; } finally { entry.pending = null; }
  }
  return async (request, env) => {
    const settings = config(env);
    try {
      const token = request.headers.get('Cf-Access-Jwt-Assertion');
      if (!token || token.length > 16384) throw invalid();
      const parts = token.split('.'); if (parts.length !== 3) throw invalid();
      const parse = part => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decode(part)));
      const header = parse(parts[0]), claims = parse(parts[1]);
      if (!object(header) || !object(claims) || header.alg !== 'RS256' || typeof header.kid !== 'string' ||
          !header.kid || header.kid.length > 256 || header.crit !== undefined || header.jku !== undefined || header.x5u !== undefined) throw invalid();
      // These checks are only a prefilter; no claim is trusted until verify().
      const seconds = now() / 1000;
      if (claims.iss !== settings.issuer || !Array.isArray(claims.aud) || !claims.aud.every(a => typeof a === 'string') ||
          !claims.aud.includes(settings.aud) || !Number.isFinite(claims.exp) || claims.exp <= seconds - 60 ||
          (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > seconds + 60 || claims.nbf >= claims.exp)) ||
          claims.type !== 'app' || typeof claims.sub !== 'string' || !claims.sub.trim() || claims.sub.length > 256 ||
          claims.common_name !== undefined || claims.service_token_id !== undefined) throw invalid();
      const email = accessEmail(claims.email);
      let entry = teams.get(settings.issuer);
      if (!entry) {
        if (teams.size >= 4) teams.delete(teams.keys().next().value);
        entry = { keys: new Map(), expires: 0, retryAfter: 0, unknownAfter: 0, pending: null };
        teams.set(settings.issuer, entry);
      }
      let fetched = false;
      if (entry.pending || (now() >= entry.retryAfter && now() >= entry.expires)) { await refresh(entry, settings.issuer); fetched = true; }
      if (!entry.keys.has(header.kid) && !fetched && now() >= entry.unknownAfter && now() >= entry.retryAfter) {
        entry.unknownAfter = now() + REFRESH_COOLDOWN;
        await refresh(entry, settings.issuer);
      }
      const key = entry.keys.get(header.kid);
      if (!key || now() >= entry.expires + KEY_STALE_TTL ||
          !await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`))) throw invalid();
      // Recheck times after a potentially slow key read.
      if (now() >= entry.expires + KEY_STALE_TTL || claims.exp <= now() / 1000 - 60 ||
          (claims.nbf !== undefined && claims.nbf > now() / 1000 + 60)) throw invalid();
      if (settings.allowed && !settings.allowed.has(email)) throw new HttpError(403, 'This account is not allowed.');
      return { email, verified: true };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw invalid();
    }
  };
}
export const productionIdentity = createAccessIdentity();
export function verifiedEmail(identity) {
  if (!identity || identity.verified !== true || typeof identity.email !== 'string' ||
      identity.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity.email)) {
    throw new HttpError(401, 'A verified email identity is required.');
  }
  return identity.email.trim().toLowerCase();
}
