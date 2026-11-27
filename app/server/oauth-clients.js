import { stmt } from './api-access-db.js';
import { boundedText,oauthFail } from './oauth-common.js';
import { dynamicId,registeredClient,recordRefused,safeRedirect } from './oauth-registration.js';
export const CIMD_LIMITS=Object.freeze({bytes:16384,timeout_ms:3000,cache_ms:300000,entries:64});
export function clientURL(value){let u;try{u=new URL(value);}catch{oauthFail('invalid_client');}
  if(typeof value!=='string'||value.length>2048||u.href!==value||u.protocol!=='https:'||u.port||u.username||u.password||u.hash||u.search||u.pathname==='/')oauthFail('invalid_client');return u;}
export async function registryClient(db,id,redirect,at=Date.now(),diagnostic=null){
  if(dynamicId(id))return registeredClient(db,id,redirect,at);
  const url=clientURL(id),row=await stmt(db,`SELECT o.origin,o.label,
    EXISTS(SELECT 1 FROM api_oauth_redirects r WHERE r.origin=o.origin AND r.redirect_uri=?) AS pinned
    FROM api_oauth_cimd_origins m JOIN api_oauth_origins o ON o.origin=m.platform_origin WHERE m.origin=? AND o.enabled=1 AND o.allow_cimd=1
    AND (o.allow_paths=1 OR EXISTS(SELECT 1 FROM api_oauth_clients c WHERE c.origin=o.origin AND c.client_id=?))
    `,redirect,url.origin,id).first();
  if(!row)oauthFail('invalid_client');
  if(!row.pinned||!safeRedirect(redirect)){
    if(diagnostic)await recordRefused(db,{redirects:[redirect],host:url.host,...diagnostic},at);
    oauthFail('invalid_client');
  }
  return {origin:row.origin,label:row.label,host:url.host,client_id:id,redirect_uri:redirect};
}
export function createClientResolver({fetcher=(...args)=>fetch(...args),now=Date.now,timeout_ms=CIMD_LIMITS.timeout_ms}={}){
  const cache=new Map();
  return async function resolveClient(db,id,redirect){
    // Registry is read on every use, including cache hits. Revoked trust is live.
    const at=now(),old=cache.get(id),client=await registryClient(db,id,redirect,at,
      old&&old.expires>at?{client_name:old.client_name,software_id:old.software_id}:{});
    if(dynamicId(id))return client;
    if(old&&old.expires>at){if(!old.redirects.includes(redirect))oauthFail('invalid_client');return client;}
    cache.delete(id);const controller=new AbortController();let timer;
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('CIMD timeout'));},timeout_ms);});
    try{
      const {document,response}=await Promise.race([deadline,(async()=>{
        // Workers have no browser cookie jar. Supply no credential headers and
        // no browser-only RequestInit options; never forward incoming headers.
        const response=await fetcher(id,{method:'GET',redirect:'manual',signal:controller.signal,headers:{Accept:'application/json'}});
        if(response.status!==200||response.redirected||response.url&&response.url!==id||!/^application\/json(?:;\s*charset=utf-8)?$/i.test(response.headers.get('Content-Type')??''))throw Error('Invalid CIMD');
        return {response,document:JSON.parse(await boundedText(response,CIMD_LIMITS.bytes))};
      })()]);
      if(!document||Array.isArray(document)||document.client_id!==id||typeof document.client_name!=='string'||!document.client_name.trim()||document.client_name.length>200||
        !Array.isArray(document.redirect_uris)||!document.redirect_uris.length||document.redirect_uris.length>32||document.redirect_uris.some(r=>typeof r!=='string'||r.length>2048)||!document.redirect_uris.includes(redirect))throw Error('Invalid CIMD');
      const cc=response.headers.get('Cache-Control')??'',age=Number(response.headers.get('Age')??0),seconds=/\bmax-age=(\d+)\b/i.exec(cc)?.[1];
      let ttl=/\b(no-store|no-cache|private)\b/i.test(cc)?0:Math.min(CIMD_LIMITS.cache_ms,seconds===undefined?60000:Math.max(0,Number(seconds)-(Number.isFinite(age)?age:0))*1000);
      if(response.headers.has('Expires')&&seconds===undefined){const expires=Date.parse(response.headers.get('Expires'));ttl=Number.isFinite(expires)?Math.min(ttl,Math.max(0,expires-at)):0;}
      if(ttl>0){if(cache.size>=CIMD_LIMITS.entries)cache.delete(cache.keys().next().value);cache.set(id,{redirects:document.redirect_uris,client_name:document.client_name,software_id:document.software_id,expires:at+ttl});}
      return client;
    }catch{oauthFail('invalid_client');}finally{clearTimeout(timer);controller.abort();}
  };
}
