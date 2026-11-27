// Garmin connection, round 1 (health data and Women's Health cycle data).
// The single switch: false means no Garmin routes (404), no Settings section,
// no maintenance work, and unchanged app, REST, MCP and preview output.
export const GARMIN_ENABLED=true;

export const GARMIN_SOURCE_ID='garmin';
export const GARMIN_LABEL='Garmin';
// Marks Garmin rows in api_health_audit without a table rebuild: the audit
// actor stays 'api_key' with no grant, and history shows "via Garmin".
export const GARMIN_AUDIT_REF='provider:garmin';
export const DERIVED_TEXT='Insights derived in part from Garmin device-sourced data';

export const GARMIN_LIMITS=Object.freeze({
  maxConnections:1000,            // Garmin Starter cap; Coach can lower it with GARMIN_MAX_CONNECTIONS.
  pushMaxBytes:4*1024*1024,       // GARMIN_PUSH_MAX_BYTES can lower or raise it.
  maxSummariesPerPush:5000,
  requestMs:10*60000,             // OAuth request (state and verifier) lifetime.
  pendingMaxAgeMs:7*86400000,     // A delivery is processed or dropped within 7 days.
  summaryMaxAgeMs:35*86400000,    // Working copies for later corrections.
  outboxMs:7*86400000,            // Deregistration retries after deletion or a failed DELETE.
  refreshSkewMs:600000,           // Refresh when an access token expires within 10 minutes.
  keepAliveMs:30*86400000,        // Keep a refresh token alive when it has under 30 days left.
  leaseMs:60000,                  // One refresher, or one processing run per user, at a time.
  processUsersPerRun:100,         // Users processed per delivery (up to 6 D1 calls each).
  batchRows:100,                  // Rows per processing batch and per retention statement.
  insertChunk:100,                // Statements per receiver D1 batch.
  maintenanceBudget:10,           // Subrequests per scheduled maintenance run.
  keepAlivePerRun:3,
  statsDays:90,
  // First permission check of a new connection: one short retry in the callback,
  // then maintenance rechecks this long after connecting (1, 5, 15 min, 1, 6, 24 h).
  permissionRetryMs:1000,
  permissionRetryTimeoutMs:3000,
  permissionRecheckMs:Object.freeze([60000,300000,900000,3600000,21600000,86400000]),
  // garmin_pending.next_attempt_at of a summary held while permissions are unconfirmed: never due.
  heldMarker:8640000000000000,
});

// permissions_json is Garmin's permission list, or {"unconfirmed":{"attempts":n,"next_check_at":ms}}
// while no check or push has confirmed it yet (status stays 'paused': no migration).
export function permissionState(json){
  let value;try{value=JSON.parse(json??'[]');}catch{value=[];}
  if(Array.isArray(value))return {permissions:value,unconfirmed:null};
  const u=value&&typeof value==='object'&&value.unconfirmed&&typeof value.unconfirmed==='object'?value.unconfirmed:{};
  return {permissions:[],unconfirmed:{attempts:Number.isSafeInteger(u.attempts)?u.attempts:0,next_check_at:Number(u.next_check_at)||0}};
}

const int=(value,fallback,min,max)=>{const n=Number(value);return Number.isSafeInteger(n)&&n>=min&&n<=max?n:fallback;};
// Secrets and private vars (names only in docs). Missing secrets fail closed.
export function garminConfig(env={}){
  return {
    clientId:typeof env.GARMIN_CLIENT_ID==='string'&&env.GARMIN_CLIENT_ID?env.GARMIN_CLIENT_ID:null,
    clientSecret:typeof env.GARMIN_CLIENT_SECRET==='string'&&env.GARMIN_CLIENT_SECRET?env.GARMIN_CLIENT_SECRET:null,
    tokenKey:typeof env.GARMIN_TOKEN_KEY==='string'&&env.GARMIN_TOKEN_KEY?env.GARMIN_TOKEN_KEY:null,
    tokenKeyId:typeof env.GARMIN_TOKEN_KEY_ID==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(env.GARMIN_TOKEN_KEY_ID)?env.GARMIN_TOKEN_KEY_ID:null,
    previousKey:typeof env.GARMIN_TOKEN_KEY_PREVIOUS==='string'&&env.GARMIN_TOKEN_KEY_PREVIOUS?env.GARMIN_TOKEN_KEY_PREVIOUS:null,
    previousKeyId:typeof env.GARMIN_TOKEN_KEY_PREVIOUS_ID==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(env.GARMIN_TOKEN_KEY_PREVIOUS_ID)?env.GARMIN_TOKEN_KEY_PREVIOUS_ID:null,
    ipRanges:typeof env.GARMIN_PUSH_IP_RANGES==='string'?env.GARMIN_PUSH_IP_RANGES:'',
    maxConnections:int(env.GARMIN_MAX_CONNECTIONS,GARMIN_LIMITS.maxConnections,0,GARMIN_LIMITS.maxConnections),
    pushMaxBytes:int(env.GARMIN_PUSH_MAX_BYTES,GARMIN_LIMITS.pushMaxBytes,1024,32*1024*1024),
  };
}
// REST/MCP: Garmin data only for the person's own key or AI connection with its
// "Share Garmin data" switch on and Read; never for coach contexts; hidden while off.
export function garminAccess({enabled,context,grant}){
  const garminShared=enabled===true&&context==='self'&&grant?.share_garmin===1&&!!grant?.can_read;
  return {garminShared,hideGarmin:!garminShared,garminNote:enabled===true&&context==='self'&&!garminShared&&!!grant?.can_read};
}
export const tokensConfigured=config=>!!(config.clientId&&config.clientSecret&&config.tokenKey&&config.tokenKeyId);
