import { HttpError, verifiedEmail } from './auth.js';

// Shared verbatim with own login: no plus-tag or dot folding.
export function normalizeEmail(value) {
  try {
    if (typeof value !== 'string') throw new Error();
    const email = verifiedEmail({ email: value.trim(), verified: true }), [local, domain] = email.split('@');
    if (local.length > 64 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local) ||
        local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
        domain.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) throw new Error();
    return email;
  } catch { throw new HttpError(400, 'Enter a valid email address.', 'email_invalid'); }
}
