// The same AES-256-GCM sealing and PKCE helpers as Garmin (random 12-byte IV per
// value, key version in key_id, previous key during a rotation), with Intervals.icu's
// own key secrets and its own additional data.
export { seal, open, pkcePair, randomToken, sha256hex, sha256b64u } from '../garmin/tokens.js';
// Bound to the Intervals.icu athlete id, so the revocation outbox (which has
// no Peakfade user ID) can still open a copied access token.
export const accessAad=athleteId=>`intervals|${athleteId}|access`;
export const verifierAad=requestId=>`intervals-oauth|${requestId}|verifier`;
