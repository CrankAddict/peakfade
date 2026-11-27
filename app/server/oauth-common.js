import { hash } from './own-login.js';
import { stmt } from './api-access-db.js';
export const ISSUER='https://api.peakfade.com';
export const APP_ORIGIN='https://app.peakfade.com';
export const RESOURCE=ISSUER+'/mcp';
export const METADATA=ISSUER+'/.well-known/oauth-protected-resource/mcp';
export const SCOPES=Object.freeze(['peakfade:read','peakfade:write','peakfade:delete']);
export const BITS=Object.freeze(['can_read','can_write','can_delete']);
export const DAY=86400000,ACCESS_MS=15*60000,IDLE_MS=90*DAY,FAMILY_MS=365*DAY;
export class OAuthError extends Error {constructor(code,status=400){super(code);this.code=code;this.status=status;}}
export const oauthFail=(code,status=400)=>{throw new OAuthError(code,status);};
export const oauthJSON=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers:{
  'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Pragma':'no-cache',
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',...headers}});
export const primary=env=>env.DB?.withSession?env.DB.withSession('first-primary'):env.DB;
export function exactHost(request,origin){const u=new URL(request.url);return u.origin===origin&&u.protocol==='https:'&&!u.port&&(!request.headers.has('Host')||request.headers.get('Host')===u.host);}
export function contentType(request,type){if(!new RegExp('^'+type+'(?:;\\s*charset=utf-8)?$','i').test(request.headers.get('Content-Type')??''))oauthFail('invalid_request',415);}
export async function boundedText(message,max){
  const declared=message.headers.get('Content-Length');
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max))oauthFail('invalid_request',413);
  if(!message.body)return '';
  const reader=message.body.getReader(),chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){void reader.cancel().catch(()=>{});oauthFail('invalid_request',413);}chunks.push(value);}}
  finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{oauthFail('invalid_request');}
}
export function paramsFields(params,allowed,multiple=[],ignoreUnknown=false){
  for(const k of params.keys()){
    if(!allowed.includes(k)){if(ignoreUnknown)continue;oauthFail('invalid_request');}
    if(!multiple.includes(k)&&params.getAll(k).length!==1)oauthFail('invalid_request');
  }
}
export async function formBody(request,allowed,multiple=[],ignoreUnknown=false){contentType(request,'application/x-www-form-urlencoded');const raw=await boundedText(request,16384);
  if(/%(?![0-9a-f]{2})/i.test(raw))oauthFail('invalid_request');const p=new URLSearchParams(raw);paramsFields(p,allowed,multiple,ignoreUnknown);return p;}
export function consentScopes(raw){const requested=new Set((raw??'').split(' ').filter(Boolean)),rights=SCOPES.filter(s=>requested.has(s));
  return [...(rights.length?rights:SCOPES),...(requested.has('offline_access')?['offline_access']:[])];}
export const connectionScope=c=>[...SCOPES.filter((_,i)=>c[['ceiling_read','ceiling_write','ceiling_delete'][i]]),...(c.offline_access?['offline_access']:[])].join(' ');
export async function pkce(verifier){const hex=await hash(verifier);return btoa(String.fromCharCode(...hex.match(/../g).map(v=>parseInt(v,16)))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');}
// Same trusted CF-Connecting-IP and atomic bounded counters as own sign-in.
// Collisions share a conservative quota: 60/minute/bucket, 600/minute overall.
export async function ingress(db,request,at){
  const ip=request.headers.get('CF-Connecting-IP');if(!ip||ip.length>64||!/^[a-f0-9:.]+$/i.test(ip))oauthFail('temporarily_unavailable',503);
  const bucket=1+parseInt((await hash('peakfade-oauth-ingress:'+ip)).slice(0,2),16);
  const result=await db.batch([[0,600],[bucket,60]].map(([b,max])=>stmt(db,`INSERT INTO api_oauth_ingress(bucket,count,reset_at) VALUES(?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN reset_at<=? THEN 1 ELSE MIN(count+1,?) END,
    reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END RETURNING count,reset_at`,b,at+60000,at,max+1,at)));
  if(result[0].results[0].count>600||result[1].results[0].count>60)oauthFail('slow_down',429);
}
export function authRedirect(row,values){const url=new URL(row.redirect_uri);for(const [k,v] of Object.entries({...values,iss:ISSUER,...(row.state===null||row.state===undefined?{}:{state:row.state})}))url.searchParams.set(k,v);
  return new Response(null,{status:303,headers:{Location:url.href,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});}
