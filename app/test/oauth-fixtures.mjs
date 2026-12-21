import assert from 'node:assert/strict';
import { fixture,NOW } from './api-read-fixtures.mjs';
import { createOAuth } from '../server/oauth.js';
import { hash,sessionCookie } from '../server/own-login.js';
import { pkce,RESOURCE,APP_ORIGIN,ISSUER,SCOPES } from '../server/oauth-common.js';
export { NOW };
// A JSON-RPC reply has only jsonrpc, id and result or error; official MCP clients reject any other top-level member.
// Usage is read from the result (structuredContent for tools) or from error.data.
export function rpcUsage(body){
  assert.deepEqual(Object.keys(body).sort(),Object.hasOwn(body,'error')?['error','id','jsonrpc']:['id','jsonrpc','result'],JSON.stringify(body).slice(0,300));
  if(Object.hasOwn(body,'error')){assert.deepEqual(Object.keys(body.error).filter(key=>!['code','message','data'].includes(key)),[]);return body.error.data.usage;}
  return body.result.structuredContent?.usage??body.result.usage;
}
export const CLIENT='https://chatgpt.com/oauth/client.json',REDIRECT='https://chatgpt.com/connector_platform_oauth_redirect';
export const VERIFIER='a'.repeat(43);
export async function oauthFixture(t,options={}){
  const f=options.base??fixture(t),sessions={owner:'1'.repeat(64),coach:'2'.repeat(64),other:'3'.repeat(64)};
  for(const [uid,value] of Object.entries(sessions))f.db.sqlite.prepare('INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(await hash(value),uid,NOW+500*86400000);
  let fetches=0;
  const fetcher=options.fetcher??(async(id,init)=>{fetches++;assert.equal(init.method,'GET');assert.equal(init.redirect,'manual');assert.equal(init.credentials,undefined);assert.equal(init.headers.Authorization,undefined);assert.equal(init.headers.Cookie,undefined);
    return new Response(JSON.stringify({client_id:id,client_name:'Untrusted displayed name',redirect_uris:[id.startsWith('https://claude.ai')?'https://claude.ai/api/mcp/auth_callback':REDIRECT]}),{headers:{'Content-Type':'application/json','Cache-Control':'max-age=300'}});});
  // dose-enable-1: the switch is on in the source now; like its base fixture (api-read-fixtures.mjs), this one is off
  // unless a test turns it on with combinationEnabled.
  const env={...f.env,AUTH_MODE:'own'},router=createOAuth({enabled:true,now:f.now,fetcher,combinationEnabled:false,...options});
  async function send(path,{method='GET',body,uid=null,headers={},origin=ISSUER}={}){
    const response=await router(new Request(origin+path,{method,headers:{'CF-Connecting-IP':'192.0.2.1',...(uid?{Cookie:sessionCookie(sessions[uid])}:{}),...headers},...(body===undefined?{}:{body})}),env);
    const text=await response.text();let data;try{data=JSON.parse(text);}catch{data=text;}return {status:response.status,headers:response.headers,body:data,text};
  }
  const params=async(extra={})=>new URLSearchParams({response_type:'code',client_id:CLIENT,redirect_uri:REDIRECT,resource:RESOURCE,scope:[...SCOPES,'offline_access'].join(' '),state:'test-state',code_challenge:await pkce(VERIFIER),code_challenge_method:'S256',...extra});
  const begin=async(extra={},uid='owner')=>send('/connect/authorize?'+await params(extra),{uid,origin:APP_ORIGIN});
  // A browser's same-origin form POST sends Origin: null when the page's referrer policy is no-referrer (Fetch spec).
  const browserOrigin=page=>page.headers?.get('Referrer-Policy')==='no-referrer'?'null':APP_ORIGIN;
  const submit=async(page,{uid='owner',people=['self'],bits=['can_read'],decision='allow',extra={},headers={}}={})=>{
    const p=new URLSearchParams({request_id:/name="request_id" value="([^"]+)"/.exec(page.text)?.[1]??'',csrf:/name="csrf" value="([^"]+)"/.exec(page.text)?.[1]??'',decision,...extra});
    for(const c of people)p.append('people',c);for(const b of bits)p.set(b,'1');
    return send('/connect/authorize',{method:'POST',origin:APP_ORIGIN,uid,headers:{Origin:browserOrigin(page),'Content-Type':'application/x-www-form-urlencoded',...headers},body:p});
  };
  const token=extra=>send('/oauth/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(extra)});
  const exchange=(code,extra={})=>token({grant_type:'authorization_code',code,client_id:CLIENT,redirect_uri:REDIRECT,resource:RESOURCE,code_verifier:VERIFIER,...extra});
  const consent=async(options={})=>{const page=await begin(options.query,options.uid);assert.equal(page.status,200,page.text);const response=await submit(page,options);assert.equal(response.status,303,response.text);
    const location=new URL(response.headers.get('Location'));assert.ok(location.searchParams.has('code'),location.href);return {page,response,code:location.searchParams.get('code')};};
  const connect=async(options={})=>{const c=await consent(options),r=await exchange(c.code,options.exchange);assert.equal(r.status,200,JSON.stringify(r.body));return {...c,...r.body};};
  const mcp=(access,options={})=>send('/mcp',{method:'POST',body:'{"jsonrpc":"2.0","id":1,"method":"tools/list"}',...options,headers:{'Content-Type':'application/json',...(access?{Authorization:'Bearer '+access}:{}),...options.headers}});
  const refresh=(refresh_token,extra={})=>token({grant_type:'refresh_token',refresh_token,client_id:CLIENT,resource:RESOURCE,...extra});
  const rows=table=>f.db.sqlite.prepare(`SELECT * FROM ${table}`).all().map(r=>({...r}));
  // The operator's switch (DEPLOY.md): back to reviewed platforms only, as before 0037.
  const closeOpen=(column='enabled')=>f.db.sqlite.exec(`UPDATE api_oauth_origins SET ${column}=0 WHERE origin='unverified:'`);
  return {...f,env,closeOpen,send,params,begin,submit,consent,connect,exchange,token,mcp,refresh,rows,sessions,fetches:()=>fetches};
}
