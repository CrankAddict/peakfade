// Intervals.icu connection, round 1 (177b): wellness values only, over OAuth.
// The single switch: false means no Intervals.icu routes (404), no Settings
// section, no maintenance work, and unchanged app, REST, MCP and preview output.
// On (190a, Daniel, 22 Nov 2026): rounds 1 to 3 go live together behind the Access
// gate. Until all four secrets below exist, Connect answers 503, Settings says
// "Intervals.icu is not available yet." and scheduled runs make no subrequest.
// Tests pass createApp({intervalsEnabled:false}) to cover the off path.
export const INTERVALS_ENABLED=true;

export const INTERVALS_SOURCE_ID='intervals';
// SDNN HRV (hrvSDNN) has its own source, so it is never mixed with rMSSD:
// a source holds one HRV type (README, daily imports) and normals compare one source.
export const INTERVALS_SDNN_SOURCE_ID='intervals-sdnn';
export const INTERVALS_SOURCE_IDS=Object.freeze([INTERVALS_SOURCE_ID,INTERVALS_SDNN_SOURCE_ID]);
export const INTERVALS_LABEL='Intervals.icu';
// Marks Intervals.icu rows in api_health_audit, as provider:garmin does for Garmin.
export const INTERVALS_AUDIT_REF='provider:intervals';
// 179a (Daniel, 22 Nov 2026: keep it, as short as possible): one line under the title of
// each screen or dialog that shows Intervals.icu values, unless Garmin's "Includes data
// from Garmin" line is already there (at most one attribution line). Intervals.icu's API
// terms (1.1) ask for Garmin attribution and its wellness records do not say which device
// a value came from; its own charts say "Charts may include data from Garmin devices".
// Set to null to switch the line off, or change the words here; nothing else changes.
// The app receives it in its bootstrap as intervals_note.
export const INTERVALS_GARMIN_NOTE='May include data from Garmin devices';

export const INTERVALS_LIMITS=Object.freeze({
  maxConnections:200,             // INTERVALS_MAX_CONNECTIONS can lower or raise it (ceiling 1000).
  requestMs:10*60000,             // OAuth request (state and verifier) lifetime.
  exchangeTimeoutMs:10000,        // The code is exchanged at once in the callback, well inside Intervals.icu's 2 minutes.
  fetchTimeoutMs:10000,
  initialDays:90,                 // 180a: the first import reads the last 90 days.
  incrementalDays:14,             // The daily check re-reads the last 14 days, so corrections arrive too.
  // 193a: webhooks bring new values within minutes, so the check is a once-a-day safety net.
  syncIntervalMs:24*3600000,
  retryMs:Object.freeze([5*60000,15*60000,60*60000]), // After a failed pull,
  failingRetryMs:2*3600000,       // then every 2 hours while pulls keep failing.
  leaseMs:2*60000,                // One sync per connection at a time.
  // Webhooks (193a): POST https://api.peakfade.com/intervals/webhook. A payload of at most
  // 256 KB and 500 events; a mark without dates re-reads the last 3 days. One invocation:
  // 1 D1 batch marks every named connection, then up to 2 pulls (4 each) right after answering.
  webhookMaxBytes:256*1024,
  webhookMaxEvents:500,
  recentDays:3,
  webhookSyncs:2,
  webhookBudget:9,
  outboxMs:7*86400000,            // Revocation retries after a failed DELETE or a deletion.
  outboxRetryMs:3600000,
  // Scheduled work inside the existing retention invocation, with its own budget:
  // 1 retention batch + 1 revocation (3) + 2 syncs (4 each: claim, read, Intervals.icu, write).
  maintenanceBudget:12,
  revokeCost:3,
  syncCost:4,
  syncsPerRun:2,
  batchRows:100,
});

const int=(value,fallback,min,max)=>{const n=Number(value);return Number.isSafeInteger(n)&&n>=min&&n<=max?n:fallback;};
const keyId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(value)?value:null;
const secret=value=>typeof value==='string'&&value?value:null;
// A token key is 32 bytes in base64 (or base64url); anything else counts as missing.
const key32=value=>{
  if(!secret(value)||!/^[A-Za-z0-9+/_-]+=*$/.test(value))return null;
  const plain=value.replaceAll('-','+').replaceAll('_','/').replace(/=+$/,'');
  try{return atob(plain+'='.repeat((4-plain.length%4)%4)).length===32?value:null;}catch{return null;}
};
// Secrets and private vars (names only in docs). Missing or malformed secrets fail closed.
export function intervalsConfig(env={}){
  return {
    clientId:secret(env.INTERVALS_CLIENT_ID),
    clientSecret:secret(env.INTERVALS_CLIENT_SECRET),
    tokenKey:key32(env.INTERVALS_TOKEN_KEY),
    tokenKeyId:keyId(env.INTERVALS_TOKEN_KEY_ID),
    previousKey:key32(env.INTERVALS_TOKEN_KEY_PREVIOUS),
    previousKeyId:keyId(env.INTERVALS_TOKEN_KEY_PREVIOUS_ID),
    maxConnections:int(env.INTERVALS_MAX_CONNECTIONS,INTERVALS_LIMITS.maxConnections,0,1000),
    // 193a: the payload's secret, and the optional Authorization header value. Without the
    // secret the webhook refuses every delivery; Connect and the daily check do not need it.
    webhookSecret:secret(env.INTERVALS_WEBHOOK_SECRET),
    webhookAuth:secret(env.INTERVALS_WEBHOOK_AUTH),
  };
}
export const intervalsConfigured=config=>!!(config.clientId&&config.clientSecret&&config.tokenKey&&config.tokenKeyId);
// Soft launch: until Daniel opens Intervals.icu, only the Peakfade user IDs in the
// plain_text binding INTERVALS_TESTERS may connect; everyone else sees "Coming soon".
// The value is comma separated user IDs (spaces around them are allowed), or "*" alone
// for everyone. Missing, empty or invalid (an empty item, a character outside
// A-Z a-z 0-9 - _, or "*" mixed with IDs) means nobody, so a deploy that drops the
// binding never opens it. An existing connection keeps working either way.
const TESTER_ID=/^[A-Za-z0-9_-]{1,64}$/;
export function intervalsTesters(value){
  const closed=Object.freeze({all:false,ids:Object.freeze([])});
  if(typeof value!=='string'||!value.trim())return closed;
  if(value.trim()==='*')return Object.freeze({all:true,ids:Object.freeze([])});
  const ids=value.split(',').map(id=>id.trim());
  return ids.every(id=>TESTER_ID.test(id))?Object.freeze({all:false,ids:Object.freeze(ids)}):closed;
}
export const intervalsTester=(env,uid)=>{const testers=intervalsTesters(env?.INTERVALS_TESTERS);return testers.all||typeof uid==='string'&&testers.ids.includes(uid);};
// The scope Intervals.icu returns is the granted list, comma separated.
export const grantedScopes=scope=>typeof scope==='string'?scope.split(/[\s,]+/).map(s=>s.trim().toUpperCase()).filter(Boolean):[];
export const note=()=>typeof INTERVALS_GARMIN_NOTE==='string'&&INTERVALS_GARMIN_NOTE?INTERVALS_GARMIN_NOTE:null;
