import { HttpError, signedOut } from './auth.js';
import { normalizeEmail } from './email-identity.js';
import { sendLoginEmail, sendAccountEmail } from './email.js';
import { formatTime } from '../public/lib/time.js';
import { ACTIVE_EMAIL_RESERVATION } from './account-email-data.js';
import { activityStatement } from './activity.js';
import { REVIEWER_ID, REVIEWER_CODE_FORMAT, reviewerConfig } from './reviewer.js';
import { languageCode } from '../public/lib/language.js';

export const SESSION_COOKIE = '__Host-peakfade';
export const CODE_MS = 10 * 60 * 1000;
export const SESSION_MS = 90 * 24 * 60 * 60 * 1000;
export const LOGIN_USER_TABLES = Object.freeze(['login_sessions']);
export const LOGIN_EMAIL_TABLES = Object.freeze(['login_codes', 'login_limits', 'login_turnstile']);
export const LOGIN_LIMITS = Object.freeze({
  request: [['email-minute', 1, 60000], ['email-hour', 5, 3600000], ['email-day', 10, 86400000],
    ['network-request', 20, 900000], ['network-day', 100, 86400000]],
  verify: [['email-try', 20, 900000], ['network-try', 100, 900000]],
});
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
});
export function authMode(env) {
  const mode = env.AUTH_MODE ?? 'access';
  if (!['access', 'own'].includes(mode)) throw new HttpError(503, 'Sign-in is not configured.', 'sign_in_unconfigured');
  return mode;
}
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export async function hash(value) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))); }
export function randomCode() {
  // Rejection sampling avoids modulo bias and includes leading zeroes.
  const value = new Uint32Array(1);
  do { crypto.getRandomValues(value); } while (value[0] >= 4294000000);
  return String(value[0] % 1000000).padStart(6, '0');
}
const codePayload = (email,id,code,purpose) => new TextEncoder().encode(JSON.stringify([
  purpose==='login'?'peakfade-code-v1':`peakfade-account-${purpose}-v1`,email,id,code,
]));
const codeKey = env => crypto.subtle.importKey('raw',new TextEncoder().encode(env.TURNSTILE_SECRET),
  {name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
export async function codeHash(env, email, id, code, purpose = 'login') {
  // The existing Turnstile secret also peppers the small code space. A D1-only
  // disclosure cannot enumerate the million possible codes without this key.
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC',await codeKey(env),codePayload(email,id,code,purpose))));
}
function cookieToken(request) {
  const values = (request.headers.get('Cookie') ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(SESSION_COOKIE + '='));
  if (values.length !== 1) return null;
  const token = values[0].slice(SESSION_COOKIE.length + 1);
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}
export function sessionCookie(token = '') {
  return `${SESSION_COOKIE}=${token}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${token ? SESSION_MS / 1000 : 0}`;
}
export async function sessionDigest(request) {
  const token=cookieToken(request);return token?hash(token):null;
}
export async function ownIdentity(request, env, now, renew = true) {
  if (!env.DB) throw new HttpError(503, 'Database is not configured.', 'no_database');
  const token = cookieToken(request);
  if (!token) throw signedOut();
  const digest = await hash(token), db = env.DB;
  const result=await db.batch([
    renew?stmt(db,'UPDATE login_sessions SET expires_at=? WHERE token_hash=? AND expires_at>? RETURNING user_id',now+SESSION_MS,digest,now)
      :stmt(db,'SELECT user_id FROM login_sessions WHERE token_hash=? AND expires_at>?',digest,now),
    activityStatement(db,now,'user_id IN (SELECT user_id FROM login_sessions WHERE token_hash=? AND expires_at>?)',digest,now),
  ]);
  const row=result[0].results?.[0];
  const user = row && await stmt(db, 'SELECT user_id,email FROM users WHERE user_id=?', row.user_id).first();
  if (!user) throw signedOut();
  return { ...user, cookie: renew ? sessionCookie(token) : null };
}
async function readBody(request) {
  const { origin } = new URL(request.url);
  if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
  if ((request.headers.has('Origin') && request.headers.get('Origin') !== origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site')
    throw new HttpError(403, 'Cross-origin writes are not allowed.', 'cross_origin');
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) throw new HttpError(415, 'Use application/json.', 'json_required');
  const raw = await request.text();
  if (raw.length > 16384) throw new HttpError(413, 'Request too large.', 'too_large');
  let body;
  try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid JSON.', 'invalid_json'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Invalid fields.', 'invalid_fields');
  return body;
}
function fields(body, allowed) {
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new HttpError(400, 'Invalid fields.', 'invalid_fields');
}
function configured(env) {
  if (![env.TURNSTILE_SECRET, env.SMTP2GO_API_KEY, env.TURNSTILE_SITE_KEY].every(value => typeof value === 'string' && value && !/REPLACE_/i.test(value)))
    throw new HttpError(503, 'Sign-in is not configured.', 'sign_in_unconfigured');
}
async function cleanup(db, now) {
  await db.batch(['login_codes', 'login_sessions', 'login_limits', 'login_turnstile'].map(table => stmt(db, `DELETE FROM ${table} WHERE expires_at<=?`, now)));
}
async function limit(db, kind, email, ip, now, scope = null) {
  const network = await hash('peakfade-network-v1:' + ip);
  const limits = LOGIN_LIMITS[kind].filter(([bucket]) => !scope || bucket.startsWith(scope + '-'));
  const results = await db.batch(limits.map(([bucket, max, window]) => {
    const byEmail = bucket.startsWith('email-');
    return stmt(db, `INSERT INTO login_limits(bucket,subject,email,count,expires_at) VALUES(?,?,?,1,?)
      ON CONFLICT(bucket,subject) DO UPDATE SET
      count=CASE WHEN login_limits.expires_at<=? THEN 1 ELSE MIN(login_limits.count+1,?) END,
      expires_at=CASE WHEN login_limits.expires_at<=? THEN excluded.expires_at ELSE login_limits.expires_at END RETURNING count`,
    bucket, byEmail ? email : network, byEmail ? email : null, now + window, now, max + 1, now);
  }));
  const exceeded = limits.filter(([, max], i) => results[i].results[0].count > max);
  if (exceeded.length) throw new HttpError(429, exceeded.length === 1 && exceeded[0][0] === 'email-minute'
    ? 'Wait a minute before requesting another code.' : 'Too many attempts. Please try again later.',
    exceeded.length === 1 && exceeded[0][0] === 'email-minute' ? 'login_wait_minute' : 'login_too_many');
}
async function turnstile(request, env, token, ip, email, now, fetcher) {
  if (typeof token !== 'string' || !token || token.length > 2048) throw new HttpError(400, 'Complete the security check and try again.', 'login_check');
  let response, result;
  try {
    response = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
    });
    result = await response.json();
  } catch { throw new HttpError(503, 'Security check unavailable. Please try again later.', 'login_check_unavailable'); }
  if (response.status !== 200 || response.redirected || result?.success !== true ||
      result.hostname !== new URL(request.url).hostname || result.action !== 'login')
    throw new HttpError(400, 'Complete the security check and try again.', 'login_check');
  const used = await stmt(env.DB, 'INSERT INTO login_turnstile(token_hash,email,expires_at) VALUES(?,?,?) ON CONFLICT(token_hash) DO NOTHING RETURNING token_hash', await hash(token), email, now + CODE_MS).first();
  if (!used) throw new HttpError(400, 'Complete the security check and try again.', 'login_check');
}
function claimCode(db,email,id,digest,claim,now) {
  return stmt(db,`UPDATE login_codes SET attempts=attempts+1,claim=CASE WHEN code_hash=? THEN ? ELSE NULL END
    WHERE email=? AND code_id=? AND expires_at>? AND attempts<5 AND claim IS NULL`,digest,claim,email,id,now);
}
export async function loginApi(request, env, now, fetcher = fetch, defer = work => work) {
  const path = new URL(request.url).pathname;
  if (!['/api/auth/request-code', '/api/auth/verify-code', '/api/auth/sign-out'].includes(path)) throw new HttpError(404, 'Not found.', 'not_found');
  const body = await readBody(request), db = env.DB;
  if (!db) throw new HttpError(503, 'Database is not configured.', 'no_database');
  if (path.endsWith('/sign-out')) {
    fields(body, []);
    const token = cookieToken(request);
    if (token) {
      const digest=await hash(token);
      await db.batch([activityStatement(db,now,'user_id IN (SELECT user_id FROM login_sessions WHERE token_hash=? AND expires_at>?)',digest,now),stmt(db,'DELETE FROM push_subscriptions WHERE session_hash=?',digest),stmt(db,'DELETE FROM login_sessions WHERE token_hash=?',digest)]);
    }
    return json({ signed_out: true }, 200, { 'Set-Cookie': sessionCookie() });
  }
  configured(env);
  // Round 4 part 3: the sign-in page may name its language for the code email (login.js; English sends none).
  fields(body, path.endsWith('/request-code') ? ['email', 'turnstile', 'language'] : ['email', 'code']);
  const email = normalizeEmail(body.email), ip = request.headers.get('CF-Connecting-IP');
  // Cloudflare supplies this header. Do not trust X-Forwarded-For or silently
  // skip a network limit on an unconfigured alternate ingress.
  if (!ip || ip.length > 64 || !/^[a-f0-9:.]+$/i.test(ip)) throw new HttpError(503, 'Sign-in is not configured.', 'sign_in_unconfigured');
  await cleanup(db, now);
  if (path.endsWith('/request-code')) {
    await limit(db, 'request', email, ip, now, 'network');
    await turnstile(request, env, body.turnstile, ip, email, now, fetcher);
    // An unverified challenge cannot spend another person's email quota.
    await limit(db, 'request', email, ip, now, 'email');
    const config = reviewerConfig(env);
    const owner = await stmt(db, 'SELECT user_id FROM users WHERE email=?', email).first();
    const demo = owner?.user_id === REVIEWER_ID;
    if (demo && config?.email !== email) throw new HttpError(403, 'Demo sign-in is unavailable.', 'demo_sign_in');
    if (!owner && config?.email === email) {
      const reserved = await stmt(db, `SELECT user_id FROM account_backup_emails WHERE email=?
        UNION ALL SELECT r.user_id FROM account_email_undo r WHERE r.old_email=? AND ${ACTIVE_EMAIL_RESERVATION} LIMIT 1`, email,email,now).first();
      if (!reserved) throw new HttpError(503, 'The demo account is not ready yet.', 'demo_not_ready');
    }
    const code = demo ? config.code : randomCode(), id = (demo ? 'review:' : '') + randomToken();
    const digest = await codeHash(env, email, id, code);
    const issued = await stmt(db, `INSERT INTO login_codes(email,code_id,code_hash,expires_at)
      SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM users WHERE user_id=? AND email=?)=?
      ON CONFLICT(email) DO UPDATE SET code_id=excluded.code_id,code_hash=excluded.code_hash,
        expires_at=excluded.expires_at,attempts=0,claim=NULL RETURNING code_id`,
      email,id,digest,now+CODE_MS,REVIEWER_ID,email,Number(demo)).first();
    if (!issued) throw new HttpError(409,'Sign-in changed. Start again.','login_changed');
    if (demo) return json({reviewer:true});
    // A language the app does not ship, or none, is English; it never refuses a sign-in.
    try { await sendLoginEmail(env, email, code, fetcher, languageCode(body.language)); }
    catch (error) { await stmt(db, 'DELETE FROM login_codes WHERE email=? AND code_id=?', email, id).run(); throw error; }
    return json({ sent: true, message: 'Check your email for a 6-digit code.' });
  }
  await limit(db, 'verify', email, ip, now);
  // Invalid code shapes also count against the per-code five-try allowance.
  const code = typeof body.code === 'string' && /^\d{6}$/.test(body.code) ? body.code : '';
  const row = await stmt(db, 'SELECT code_id FROM login_codes WHERE email=?', email).first();
  if (row?.code_id.startsWith('review:')) {
    const config = reviewerConfig(env), id = row.code_id;
    let digest = '';
    if (config?.email === email && typeof body.code === 'string' && REVIEWER_CODE_FORMAT.test(body.code)) {
      // Web Crypto authenticates a fixed-size MAC in constant time. Bind the
      // comparison to this challenge and the currently configured secret.
      const key = await codeKey(env);
      const payload = value => codePayload(email,id,value,'login');
      const expected = await crypto.subtle.sign('HMAC',key,payload(config.code));
      if (await crypto.subtle.verify('HMAC',key,expected,payload(body.code))) digest = hex(new Uint8Array(expected));
    }
    const claim = randomToken(), token = randomToken();
    const tokenDigest = await hash(token);
    const result = await db.batch([
      claimCode(db,email,id,digest,claim,now),
      stmt(db,`INSERT INTO login_sessions(token_hash,user_id,expires_at)
        SELECT ?,u.user_id,? FROM users u JOIN login_codes c ON c.email=u.email
        WHERE u.user_id=? AND u.email=? AND c.claim=? RETURNING user_id`,tokenDigest,now+SESSION_MS,REVIEWER_ID,email,claim),
      stmt(db,'DELETE FROM login_codes WHERE email=? AND claim=?',email,claim),
      activityStatement(db,now,'user_id=? AND EXISTS(SELECT 1 FROM login_sessions WHERE token_hash=?)',REVIEWER_ID,tokenDigest),
    ]);
    if (!result[1].results.length) throw new HttpError(400,'That code is invalid or expired. Try again or request a new code.','code_invalid');
    return json({signed_in:true},200,{'Set-Cookie':sessionCookie(token)});
  }
  const id = row?.code_id ?? '', digest = await codeHash(env, email, id, code), claim = randomToken(), token = randomToken();
  const tokenDigest=await hash(token);
  // Claim, recovery proof or provisioning/session, and code consumption share
  // one transaction. A reserved address can only receive an undo capability.
  // Its alias keeps the original change time and expiry, never extending undo.
  // A unique claim binds all later statements to this successful comparison;
  // concurrent verification/replacement cannot spend the same code twice.
  const results = await db.batch([
    claimCode(db,email,id,digest,claim,now),
    stmt(db, `INSERT INTO account_email_undo(token_hash,user_id,old_email,new_email,created_at,expires_at)
      SELECT ?,r.user_id,r.old_email,r.new_email,r.created_at,r.expires_at FROM account_email_undo r
      JOIN login_codes c ON c.email=r.old_email WHERE c.email=? AND c.claim=? AND ${ACTIVE_EMAIL_RESERVATION}
      ORDER BY r.created_at DESC,r.token_hash LIMIT 1 RETURNING user_id,created_at`, tokenDigest,email,claim,now),
    stmt(db, `INSERT INTO users(user_id,email) SELECT ?,email FROM login_codes WHERE email=? AND claim=?
      AND NOT EXISTS(SELECT 1 FROM account_backup_emails b WHERE b.email=login_codes.email)
      AND NOT EXISTS(SELECT 1 FROM account_email_undo r WHERE r.old_email=login_codes.email AND ${ACTIVE_EMAIL_RESERVATION})
      ON CONFLICT(email) DO NOTHING`, crypto.randomUUID(), email, claim, now),
    stmt(db, `INSERT INTO login_sessions(token_hash,user_id,expires_at,backup_login)
      SELECT ?,u.user_id,?,CASE WHEN b.email=c.email THEN 1 ELSE 0 END FROM login_codes c
      JOIN users u ON u.email=c.email OR u.user_id=(SELECT user_id FROM account_backup_emails WHERE email=c.email)
      LEFT JOIN account_backup_emails b ON b.user_id=u.user_id
      WHERE c.email=? AND c.claim=? AND u.user_id<>? AND NOT EXISTS(SELECT 1 FROM account_email_undo r WHERE r.old_email=c.email AND ${ACTIVE_EMAIL_RESERVATION})
      RETURNING user_id,backup_login`, tokenDigest, now + SESSION_MS, email, claim, REVIEWER_ID, now),
    stmt(db, 'DELETE FROM login_codes WHERE email=? AND claim=?', email, claim),
    activityStatement(db,now,`user_id IN (SELECT user_id FROM login_sessions WHERE token_hash=?
      UNION SELECT user_id FROM account_email_undo WHERE token_hash=?)`,tokenDigest,tokenDigest),
  ]);
  const recovery=results[1].results[0];
  if(recovery){
    const settings=await stmt(db,'SELECT timezone,time_format FROM settings WHERE user_id=?',recovery.user_id).first()??{timezone:'UTC',time_format:'24'};
    return json({signed_in:false,recovery:{token,changed_at:`${formatTime(recovery.created_at,settings)} (${settings.timezone})`}},200,{'Set-Cookie':sessionCookie()});
  }
  if (!results[3].results.length) throw new HttpError(400, 'That code is invalid or expired. Try again or request a new code.', 'code_invalid');
  const session=results[3].results[0];
  if(session.backup_login){
    const user=await stmt(db,'SELECT u.email,s.timezone,s.time_format,s.language FROM users u LEFT JOIN settings s ON s.user_id=u.user_id WHERE u.user_id=?',session.user_id).first();
    await defer(sendAccountEmail(env,user.email,{kind:'backup_login',address:email,at:now,settings:{timezone:user.timezone??'UTC',time_format:user.time_format??'24'},language:user.language??null},fetcher));
  }
  return json({ signed_in: true,...(session.backup_login?{backup_login:true}:{}) }, 200, { 'Set-Cookie': sessionCookie(token) });
}
