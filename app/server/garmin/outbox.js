// Deregistration outbox: the encrypted refresh token is copied (never
// decrypted here) with the Garmin user ID and no Peakfade user ID.
import { GARMIN_LIMITS } from './core.js';
export const outboxStatement=(db,uid,reason,at)=>db.prepare(`INSERT INTO garmin_deregistrations(id,garmin_user_id,key_id,refresh_ct,refresh_iv,reason,next_attempt_at,expires_at)
  SELECT lower(hex(randomblob(16))),c.garmin_user_id,t.key_id,t.refresh_ct,t.refresh_iv,?,?,? FROM garmin_connections c JOIN garmin_tokens t ON t.user_id=c.user_id
  WHERE c.user_id=? AND c.garmin_user_id IS NOT NULL`).bind(reason,at,at+GARMIN_LIMITS.outboxMs,uid);
