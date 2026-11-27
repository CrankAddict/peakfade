// AES-256-GCM for Garmin tokens and the PKCE verifier, with a random 12-byte
// IV per value and additional data binding each value to its owner and kind.
export const b64u=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
export function fromB64(text){
  if(typeof text!=='string'||!/^[A-Za-z0-9+/_-]+=*$/.test(text))throw new Error('Invalid base64');
  const plain=text.replaceAll('-','+').replaceAll('_','/').replace(/=+$/,'');
  const binary=atob(plain+'='.repeat((4-plain.length%4)%4));
  return Uint8Array.from(binary,c=>c.charCodeAt(0));
}
export const randomToken=(bytes=32)=>b64u(crypto.getRandomValues(new Uint8Array(bytes)));
export async function sha256b64u(text){return b64u(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))));}
export async function sha256hex(text){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(n=>n.toString(16).padStart(2,'0')).join('');}
// RFC 7636: 43-128 unreserved characters; 32 random bytes give 43.
export async function pkcePair(){const verifier=randomToken(32);return {verifier,challenge:await sha256b64u(verifier)};}

const keys=new Map();
async function aesKey(secret){
  if(!keys.has(secret)){
    const raw=fromB64(secret);if(raw.length!==32)throw new Error('GARMIN_TOKEN_KEY must be 32 bytes');
    keys.set(secret,crypto.subtle.importKey('raw',raw,{name:'AES-GCM'},false,['encrypt','decrypt']));
  }
  return keys.get(secret);
}
const aadBytes=aad=>new TextEncoder().encode(aad);
export async function seal(config,plaintext,aad){
  if(!config.tokenKey||!config.tokenKeyId)throw new Error('Garmin token key missing');
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aadBytes(aad)},await aesKey(config.tokenKey),new TextEncoder().encode(plaintext));
  return {ct:b64u(new Uint8Array(ct)),iv:b64u(iv),key_id:config.tokenKeyId};
}
// Opens with the current key, or the previous one during a rotation.
export async function open(config,{ct,iv,key_id},aad){
  const secret=key_id===config.tokenKeyId?config.tokenKey:key_id===config.previousKeyId?config.previousKey:null;
  if(!secret)throw new Error('Unknown Garmin token key');
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:fromB64(iv),additionalData:aadBytes(aad)},await aesKey(secret),fromB64(ct));
  return new TextDecoder().decode(plain);
}
// Bound to the Garmin user ID and kind, so the deregistration outbox (which
// has no Peakfade user ID) can still open a copied refresh token.
export const tokenAad=(garminUserId,kind)=>`garmin|${garminUserId}|${kind}`;
export const verifierAad=requestId=>`garmin-oauth|${requestId}|verifier`;
