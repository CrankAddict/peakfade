import { stmt } from './api-access-db.js';
import { DEVICE_APP } from '../public/lib/oauth-consent.js';
// The registry row that stands for every unverified app (migration 0037).
export const UNVERIFIED='unverified:';
const OWN_DOMAIN='peakfade.com',LABEL=60;
const LOOPBACK=['127.0.0.1','[::1]','localhost'];
// Reverse-domain schemes only (RFC 8252 7.1 and 8.4). Operating systems use some for themselves.
const REVERSE_DOMAIN=/^(?!(?:apple|microsoft|windows|android)\.)[a-z]{2,63}(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+:$/;
const NEVER=['javascript:','vbscript:','data:','blob:','file:','about:','http:','https:','ws:','wss:','ftp:'];
const within=(host,domain)=>host===domain||host.endsWith('.'+domain);
const parse=value=>{if(typeof value!=='string'||value.length>2048||/[\s*\\#]/.test(value))return null;try{return new URL(value);}catch{return null;}};
export const publicHost=host=>host.includes('.')&&!/^[\d.]+$/.test(host)&&!host.includes(':')&&
  !/(?:^|\.)(?:localhost|local|internal|invalid)$/.test(host)&&!host.endsWith('.');
export function safeRedirect(value){
  const u=parse(value);
  return !!u&&u.href===value&&u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash&&publicHost(u.hostname);
}
// RFC 8252 7.3. An empty path is the same request as "/".
export function loopbackRedirect(value){
  const u=parse(value);
  return u&&u.protocol==='http:'&&LOOPBACK.includes(u.hostname)&&!u.username&&!u.password&&
    (u.href===value||u.pathname==='/'&&!u.search&&u.href===value+'/')?u:null;
}
export function privateUseRedirect(value,allowed=[]){
  const u=parse(value);
  return !!u&&u.href===value&&!NEVER.includes(u.protocol)&&value[u.protocol.length]==='/'&&!u.username&&!u.password&&!u.port&&
    (REVERSE_DOMAIN.test(u.protocol)||allowed.includes(value));
}
// Exact, except that a loopback redirect may use any port when the person signs in.
export function redirectMatches(registered,requested){
  if(registered===requested)return true;
  const a=loopbackRedirect(registered),b=loopbackRedirect(requested);if(!a||!b)return false;
  a.port='';b.port='';return a.href===b.href;
}
// The registry is small and operator-managed; every use reads it live.
export const registryStatement=(db,redirects)=>stmt(db,`SELECT o.origin,o.label,o.enabled,o.allow_cimd,o.allow_dcr,
  (SELECT json_group_array(r.redirect_uri) FROM api_oauth_redirects r WHERE r.origin=o.origin
    AND r.redirect_uri IN (SELECT value FROM json_each(?))) AS pins FROM api_oauth_origins o`,JSON.stringify(redirects));
export const readRegistry=result=>result.results.map(row=>({...row,pins:JSON.parse(row.pins)}));
export const pinOwners=(registry,redirect)=>registry.filter(o=>o.origin!==UNVERIFIED&&o.pins.includes(redirect));
const hostOf=origin=>{try{return new URL(origin).hostname;}catch{return origin;}};
// A disabled registry row refuses its whole host, so it also serves as a block list.
export const openHost=(registry,host)=>publicHost(host)&&!within(host,OWN_DOMAIN)&&
  !registry.some(o=>!o.enabled&&o.origin!==UNVERIFIED&&within(host,hostOf(o.origin)));
// Whether an unverified app may use this redirect. Pinned callbacks belong to their
// platform; a connection held from before the pin keeps working while it is enabled.
export function openRedirect(registry,redirect,held=false){
  const open=registry.find(o=>o.origin===UNVERIFIED);
  if(!open||pinOwners(registry,redirect).some(o=>!held||!o.enabled))return false;
  return safeRedirect(redirect)?openHost(registry,new URL(redirect).hostname):!!loopbackRedirect(redirect)||privateUseRedirect(redirect,open.pins);
}
// What people see: the real redirect host, or an app on this device. Never an asserted name.
// A long host keeps its end, which is the part its owner controls.
export function redirectIdentity(redirect){
  const u=new URL(redirect);
  if(u.protocol==='https:')return {label:u.host.length>LABEL?'…'+u.host.slice(1-LABEL):u.host,host:u.host,address:u.host,device:false};
  const loopback=u.protocol==='http:';
  return {label:DEVICE_APP,host:loopback?u.hostname:u.protocol,address:loopback?u.origin:u.protocol+(redirect.startsWith(u.protocol+'//')?'//':'')+u.host,device:true};
}
// CSP sources cannot name an IPv6 address or a private-use host, so those use their scheme.
export function formSource(redirect){
  const u=new URL(redirect);
  return ['https:','http:'].includes(u.protocol)&&u.hostname!=='[::1]'?u.origin:u.protocol;
}
