import { stmt } from './api-access-db.js';
import { boundedText,oauthFail } from './oauth-common.js';
import { dynamicId,registeredClient,recordRefused } from './oauth-registration.js';
import { UNVERIFIED,safeRedirect,openRedirect,openHost,redirectMatches,redirectIdentity,registryStatement,readRegistry,pinOwners } from './oauth-redirects.js';
export const CIMD_LIMITS=Object.freeze({bytes:16384,timeout_ms:3000,cache_ms:300000,entries:64});
export function clientURL(value){let u;try{u=new URL(value);}catch{oauthFail('invalid_client');}
  if(typeof value!=='string'||value.length>2048||u.href!==value||u.protocol!=='https:'||u.port||u.username||u.password||u.hash||u.search||u.pathname==='/')oauthFail('invalid_client');return u;}
export async function registryClient(db,id,redirect,at=Date.now(),diagnostic=null,held=false){
  if(dynamicId(id))return registeredClient(db,id,redirect,at,held);
  const url=clientURL(id),[rows,mapped]=await db.batch([registryStatement(db,[redirect]),stmt(db,`SELECT m.platform_origin,
    (o.allow_paths=1 OR EXISTS(SELECT 1 FROM api_oauth_clients c WHERE c.origin=o.origin AND c.client_id=?)) AS listed
    FROM api_oauth_cimd_origins m JOIN api_oauth_origins o ON o.origin=m.platform_origin WHERE m.origin=?`,id,url.origin)]);
  const registry=readRegistry(rows),own=mapped.results[0],open=registry.find(o=>o.origin===UNVERIFIED),client={client_id:id,redirect_uri:redirect};
  // A pinned callback is only for its own platform's client documents.
  const platform=pinOwners(registry,redirect).find(o=>o.origin===own?.platform_origin);
  if(platform?.enabled&&platform.allow_cimd&&own.listed&&safeRedirect(redirect))return {...client,origin:platform.origin,label:platform.label,host:url.host,unverified:false};
  if(!open?.enabled||!open.allow_cimd||!openHost(registry,url.hostname)||!openRedirect(registry,redirect,held)){
    if(diagnostic)await recordRefused(db,{redirects:[redirect],host:url.host,...diagnostic},at);
    oauthFail('invalid_client');
  }
  // Anyone may name a client document, so the redirect is what people see.
  const {label,host}=redirectIdentity(redirect);return {...client,origin:UNVERIFIED,label,host,unverified:true};
}
// For a connection or request the person already has. One approved as verified never
// continues as an unverified app; an unverified one continues after its callback is pinned.
export async function heldClient(db,held,at){
  const client=await registryClient(db,held.client_id,held.redirect_uri,at,null,!!held.unverified);
  if(client.unverified&&!held.unverified)oauthFail('invalid_client');
  return client;
}
export function createClientResolver({fetcher=(...args)=>fetch(...args),now=Date.now,timeout_ms=CIMD_LIMITS.timeout_ms}={}){
  const cache=new Map();
  return async function resolveClient(db,id,redirect,{beforeOpenFetch}={}){
    // Registry is read on every use, including cache hits. Revoked trust is live.
    const at=now(),old=cache.get(id),client=await registryClient(db,id,redirect,at,
      old&&old.expires>at?{client_name:old.client_name,software_id:old.software_id}:{});
    if(dynamicId(id))return client;
    const unlisted=async({redirects,client_name,software_id})=>{
      if(redirects.some(r=>redirectMatches(r,redirect)))return false;
      if(client.unverified)await recordRefused(db,{redirects:[redirect],host:new URL(id).host,client_name,software_id},at);
      return true;
    };
    if(old&&old.expires>at){if(await unlisted(old))oauthFail('invalid_client');return client;}
    // Anyone can host a client document: fetch one that is not a platform's only for a signed-in person.
    if(client.unverified)await beforeOpenFetch?.();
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
        !Array.isArray(document.redirect_uris)||!document.redirect_uris.length||document.redirect_uris.length>32||document.redirect_uris.some(r=>typeof r!=='string'||r.length>2048)||await unlisted({...document,redirects:document.redirect_uris}))throw Error('Invalid CIMD');
      const cc=response.headers.get('Cache-Control')??'',age=Number(response.headers.get('Age')??0),seconds=/\bmax-age=(\d+)\b/i.exec(cc)?.[1];
      let ttl=/\b(no-store|no-cache|private)\b/i.test(cc)?0:Math.min(CIMD_LIMITS.cache_ms,seconds===undefined?60000:Math.max(0,Number(seconds)-(Number.isFinite(age)?age:0))*1000);
      if(response.headers.has('Expires')&&seconds===undefined){const expires=Date.parse(response.headers.get('Expires'));ttl=Number.isFinite(expires)?Math.min(ttl,Math.max(0,expires-at)):0;}
      if(ttl>0){if(cache.size>=CIMD_LIMITS.entries)cache.delete(cache.keys().next().value);cache.set(id,{redirects:document.redirect_uris,client_name:document.client_name,software_id:document.software_id,expires:at+ttl});}
      return client;
    }catch{oauthFail('invalid_client');}finally{clearTimeout(timer);controller.abort();}
  };
}
