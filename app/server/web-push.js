// RFC 8291 and RFC 8292. Worker WebCrypto only; no Node or third-party code.
const utf8=value=>new TextEncoder().encode(value);
export const concat=(...parts)=>{const result=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){result.set(p,at);at+=p.length;}return result;};
export const base64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
export function decode64(value) {
  if(typeof value!=='string'||!value||value.length>6000||!/^[A-Za-z0-9_-]+$/.test(value))throw new Error('Invalid base64url.');
  const bytes=Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),ch=>ch.charCodeAt(0));
  if(base64url(bytes)!==value)throw new Error('Non-canonical base64url.');
  return bytes;
}
export function privateJwk(publicKey,privateKey) {
  const p=decode64(publicKey),d=decode64(privateKey);
  if(p.length!==65||p[0]!==4||d.length!==32)throw new Error('Invalid P-256 key.');
  return {kty:'EC',crv:'P-256',x:base64url(p.slice(1,33)),y:base64url(p.slice(33)),d:base64url(d),ext:true};
}
async function hmac(key,data) {
  const k=await crypto.subtle.importKey('raw',key,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC',k,data));
}
export async function pushKeyMaterial(subscription,{salt,keyPair}={}) {
  const receiver=decode64(subscription.p256dh),auth=decode64(subscription.auth);
  if(receiver.length!==65||receiver[0]!==4||auth.length!==16)throw new Error('Invalid subscription keys.');
  const ua=await crypto.subtle.importKey('raw',receiver,{name:'ECDH',namedCurve:'P-256'},false,[]);
  const pair=keyPair??await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const sender=new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey));
  const nonceSalt=salt??crypto.getRandomValues(new Uint8Array(16));
  if(nonceSalt.length!==16)throw new Error('Invalid salt.');
  const secret=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:ua},pair.privateKey,256));
  const prkKey=await hmac(auth,secret),keyInfo=concat(utf8('WebPush: info\0'),receiver,sender);
  const ikm=await hmac(prkKey,concat(keyInfo,new Uint8Array([1]))),prk=await hmac(nonceSalt,ikm);
  const cek=(await hmac(prk,utf8('Content-Encoding: aes128gcm\0\x01'))).slice(0,16);
  const nonce=(await hmac(prk,utf8('Content-Encoding: nonce\0\x01'))).slice(0,12);
  return {salt:nonceSalt,sender,secret,prkKey,keyInfo,ikm,prk,cek,nonce};
}
export async function encryptPush(subscription,payload,options) {
  const bytes=typeof payload==='string'?utf8(payload):payload;
  if(!(bytes instanceof Uint8Array)||bytes.length>3993)throw new Error('Push payload too large.');
  const m=await pushKeyMaterial(subscription,options),header=new Uint8Array(86);
  header.set(m.salt);new DataView(header.buffer).setUint32(16,4096);header[20]=65;header.set(m.sender,21);
  const key=await crypto.subtle.importKey('raw',m.cek,'AES-GCM',false,['encrypt']);
  const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:m.nonce,tagLength:128},key,concat(bytes,new Uint8Array([2]))));
  return concat(header,ciphertext);
}
// Explicit known push services prevent an authenticated subscription endpoint
// from turning the scheduled sender into an arbitrary URL fetcher.
export function pushEndpoint(value) {
  const u=new URL(value),host=u.hostname;
  const allowed=host==='fcm.googleapis.com'||host==='updates.push.services.mozilla.com'||host.endsWith('.push.services.mozilla.com')||host==='web.push.apple.com'||host.endsWith('.notify.windows.com');
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!allowed||value.length>2048)throw new Error('Unsupported push service.');
  return u;
}
// Settings names another device by the push service host alone, with the same
// host rules as pushEndpoint. Only this code reaches the browser, never the
// endpoint (a capability URL) or its keys; public/lib/reminders.js has the labels.
export function pushServiceKind(endpoint) {
  let host='';try{host=new URL(endpoint).hostname;}catch{return 'other';}
  if(host==='fcm.googleapis.com')return 'google';
  if(host==='updates.push.services.mozilla.com'||host.endsWith('.push.services.mozilla.com'))return 'mozilla';
  if(host==='web.push.apple.com')return 'apple';
  if(host.endsWith('.notify.windows.com'))return 'microsoft';
  return 'other';
}
export async function validateSubscription(body) {
  if(!body||typeof body!=='object'||Object.keys(body).some(k=>!['endpoint','keys','expirationTime'].includes(k))||!body.keys||Object.keys(body.keys).some(k=>!['p256dh','auth'].includes(k)))throw new Error('Invalid push subscription.');
  pushEndpoint(body.endpoint);const p=decode64(body.keys.p256dh),a=decode64(body.keys.auth);
  if(p.length!==65||p[0]!==4||a.length!==16)throw new Error('Invalid push keys.');
  await crypto.subtle.importKey('raw',p,{name:'ECDH',namedCurve:'P-256'},false,[]);
  return {endpoint:body.endpoint,p256dh:body.keys.p256dh,auth:body.keys.auth};
}
export async function signVapidAuthorization(endpoint,env,now) {
  const url=pushEndpoint(endpoint),subject=env.VAPID_SUBJECT;
  if(typeof subject!=='string'||!/^mailto:[^\s@]+@[^\s@]+$|^https:\/\//.test(subject))throw new Error('VAPID contact is not configured.');
  const head=base64url(utf8(JSON.stringify({typ:'JWT',alg:'ES256'})));
  const body=base64url(utf8(JSON.stringify({aud:url.origin,exp:Math.floor(now/1000)+3600,sub:subject})));
  const key=await crypto.subtle.importKey('jwk',privateJwk(env.VAPID_PUBLIC_KEY,env.VAPID_PRIVATE_KEY),{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  const signature=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,utf8(head+'.'+body));
  return `vapid t=${head}.${body}.${base64url(signature)}, k=${env.VAPID_PUBLIC_KEY}`;
}
export const VAPID_CACHE_MS=50*60*1000;
// Isolate-local only. Share in-flight signing too, so a concurrent burst signs
// once per service origin. Key/contact changes and backward clocks invalidate.
export function createVapidCache(sign=signVapidAuthorization) {
  const cache=new Map();
  return async(endpoint,env,now=Date.now())=>{
    const origin=pushEndpoint(endpoint).origin,identity=JSON.stringify([env.VAPID_PUBLIC_KEY,env.VAPID_PRIVATE_KEY,env.VAPID_SUBJECT]);
    const prior=cache.get(origin);
    if(prior&&prior.identity===identity&&now>=prior.created&&now<prior.created+VAPID_CACHE_MS)return prior.value;
    cache.delete(origin);
    if(cache.size>=16)cache.delete(cache.keys().next().value);
    const entry={identity,created:now,value:sign(origin,env,now)};cache.set(origin,entry);
    try{return await entry.value;}catch(error){if(cache.get(origin)===entry)cache.delete(origin);throw error;}
  };
}
export const vapidAuthorization=createVapidCache();
export async function sendPush(env,subscription,payload,{now=Date.now(),ttl=900,fetcher=fetch}={}) {
  const endpoint=pushEndpoint(subscription.endpoint).href;
  const [body,authorization]=await Promise.all([encryptPush(subscription,JSON.stringify(payload)),vapidAuthorization(endpoint,env,now)]);
  const response=await fetcher(endpoint,{method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000),
    headers:{Authorization:authorization,'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:String(Math.max(0,Math.min(900,Math.floor(ttl))))},body});
  if([404,410].includes(response.status))return 'expired';
  return response.status>=200&&response.status<300&&!response.redirected?'sent':'unknown';
}
