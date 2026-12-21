import { apiFail } from './api-errors.js';
import { COMBINATION_ENABLED } from './combination.js';
export const PAGE_LIFETIME=15*60*1000;
export const FEED_LIFETIME=30*86400000;
export const PROJECTION_VERSION=1;
// dose-api-1 (Glemway/CagriSema step 8, PLAN section 4): records gain dose_basis and components with the switch on, so
// cursors made then carry projection 2. Cursors made while it is off keep 1, so nothing changes at deploy; when the
// switch is turned on, every older cursor is refused once with 410 cursor_expired and resync_required (Daniel's P6).
// Should it be turned off again, a projection-2 cursor gets the same resync signal; any other foreign projection
// stays 400 cursor_scope, as before.
export const COMBINATION_PROJECTION_VERSION=2;
export const projectionVersion=(combinationEnabled=COMBINATION_ENABLED)=>combinationEnabled?COMBINATION_PROJECTION_VERSION:PROJECTION_VERSION;
const encoder=new TextEncoder(),decoder=new TextDecoder();
const b64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
function bytes(value){if(!/^[A-Za-z0-9_-]+$/.test(value))throw Error();return Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));}
// Separate encryption/signing keys from one operator-provisioned high-entropy
// binding. Never cache authority; this cache contains crypto keys only.
let cachedSecret,cachedKeys;
async function keys(secret){
  if(typeof secret!=='string'||encoder.encode(secret).length<32)apiFail(503,'cursor_secret_unavailable');
  if(secret===cachedSecret)return cachedKeys;
  const derive=async label=>crypto.subtle.digest('SHA-256',encoder.encode(`peakfade-v1-${label}\0${secret}`));
  const value=await Promise.all([
    crypto.subtle.importKey('raw',await derive('encrypt'),'AES-GCM',false,['encrypt','decrypt']),
    crypto.subtle.importKey('raw',await derive('sign'),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']),
  ]);
  cachedSecret=secret;cachedKeys=value;return value;
}
export async function cursorCodec(secret){
  const [encryption,signing]=await keys(secret);
  return {
    async seal(payload){
      // Fixed component tuples keep a 100-person roster below request-target
      // limits. The encrypted representation has no client decoding contract.
      if(payload.type==='changes-all')payload={...payload,components:payload.components.map(c=>[c.context,c.epoch,c.link_version,c.permission_version,c.position,c.checked_at,c.refresh_at,c.schedule_at,c.schedule_revision])};
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('pf-v1')},encryption,encoder.encode(JSON.stringify(payload)));
      const value=`1.${b64(iv)}.${b64(encrypted)}`;
      return `${value}.${b64(await crypto.subtle.sign('HMAC',signing,encoder.encode(value)))}`;
    },
    async open(token){
      try{
        if(typeof token!=='string'||token.length>32768)throw Error();
        const parts=token.split('.');if(parts.length!==4||parts[0]!=='1')throw Error();
        const value=parts.slice(0,3).join('.');
        if(!await crypto.subtle.verify('HMAC',signing,bytes(parts[3]),encoder.encode(value)))throw Error();
        const iv=bytes(parts[1]);if(iv.length!==12)throw Error();
        const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:encoder.encode('pf-v1')},encryption,bytes(parts[2]));
        const result=JSON.parse(decoder.decode(plain));if(!result||typeof result!=='object'||Array.isArray(result))throw Error();
        if(result.type==='changes-all')result.components=result.components.map(([context,epoch,link_version,permission_version,position,checked_at,refresh_at,schedule_at,schedule_revision])=>({context,epoch,link_version,permission_version,position,checked_at,refresh_at,schedule_at,schedule_revision}));
        return result;
      }catch{apiFail(400,'invalid_cursor');}
    },
  };
}
export function bindCursor(payload,{credential,type,at,allowVersionChange=false,combinationEnabled=COMBINATION_ENABLED}){
  if(payload.type!==type||payload.grant!==credential.grant.id)apiFail(400,'cursor_scope');
  // A cursor of the other switch position is expired, the documented resync signal. Any other projection: as before.
  if(payload.projection!==projectionVersion(combinationEnabled)){
    if(combinationEnabled||payload.projection===COMBINATION_PROJECTION_VERSION)apiFail(410,'cursor_expired',{resync_required:true});
    apiFail(400,'cursor_scope');
  }
  if(!Number.isFinite(payload.expires)||payload.expires<=at)apiFail(410,'cursor_expired',{resync_required:true});
  if(!allowVersionChange&&payload.version!==credential.grant.version)apiFail(409,'context_set_changed');
  return payload;
}
export function cursorBase(credential,type,at,lifetime,combinationEnabled=COMBINATION_ENABLED){return {type,grant:credential.grant.id,version:credential.grant.version,projection:projectionVersion(combinationEnabled),expires:at+lifetime};}
