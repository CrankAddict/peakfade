import { HttpError } from './auth.js';
import { normalizeEmail } from './email-identity.js';

// Normal signup always assigns a UUID. Only the scheduled seed creates this ID.
export const REVIEWER_ID = 'peakfade-directory-demo';
export const REVIEWER_CODE_FORMAT = /^[0-9a-f]{32}$/;
export function reviewerConfig(env) {
  if (env.AUTH_MODE !== 'own' || typeof env.REVIEWER_CODE !== 'string' ||
      env.REVIEWER_CODE.length !== 32 || !REVIEWER_CODE_FORMAT.test(env.REVIEWER_CODE) ||
      /^(.+?)\1+$/.test(env.REVIEWER_CODE)) return null;
  try { return {email:normalizeEmail(env.REVIEWER_EMAIL), code:env.REVIEWER_CODE}; }
  catch { return null; }
}
// Round 4 part 2b: demo_restricted has one sentence per screen, so each refusal also names its own (demo_code), which the
// Worker adds to the app's own JSON refusal and the app says from its catalog. The public API (api-writes.js) and MCP
// keep {code, message} as before.
export function refuseDemo(message, demoCode) {
  throw Object.assign(new HttpError(403, message), {code:'demo_restricted', ...(demoCode ? {demo_code:demoCode} : {})});
}
export const DEMO_CONNECTION_MESSAGE = 'Device connections are unavailable in the demo account.';
