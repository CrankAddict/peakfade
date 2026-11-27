import assert from 'node:assert/strict';
import { mcpFixture } from './mcp-fixtures.mjs';
import { VERIFIER } from './oauth-fixtures.mjs';
export const PLATFORMS={Mistral:'https://mistral.ai',Grok:'https://grok.com',Gemini:'https://gemini.google.com'};
// Deliberately synthetic: these callbacks are not production return addresses.
export const callback=label=>'https://'+label.toLowerCase()+'.example.test/oauth/callback';
export async function registrationFixture(t,options={}){
  const f=await mcpFixture(t,options);
  const pin=(label,redirect=callback(label))=>f.db.sqlite.prepare('INSERT INTO api_oauth_redirects(origin,redirect_uri) VALUES(?,?)').run(PLATFORMS[label],redirect);
  const register=(metadata={},options={})=>f.send('/oauth/register',{method:'POST',body:JSON.stringify({redirect_uris:[callback('Mistral')],client_name:'Self asserted impostor',software_id:'fixture-app',...metadata}),headers:{'Content-Type':'application/json'},...options});
  const auth=(registration,values={})=>{
    const body=new URLSearchParams({client_id:registration.client_id,...values}),headers={'Content-Type':'application/x-www-form-urlencoded'};
    if(registration.token_endpoint_auth_method==='client_secret_post')body.set('client_secret',registration.client_secret);
    if(registration.token_endpoint_auth_method==='client_secret_basic'){body.delete('client_id');headers.Authorization='Basic '+btoa(encodeURIComponent(registration.client_id)+':'+encodeURIComponent(registration.client_secret));}
    return {method:'POST',body,headers};
  };
  const exchange=(registration,code,extra={})=>f.send('/oauth/token',auth(registration,{grant_type:'authorization_code',code,redirect_uri:registration.redirect_uris[0],code_verifier:VERIFIER,...extra}));
  const refresh=(registration,refresh_token)=>f.send('/oauth/token',auth(registration,{grant_type:'refresh_token',refresh_token}));
  const connect=async(registration,options={})=>{
    const c=await f.consent({...options,query:{client_id:registration.client_id,redirect_uri:registration.redirect_uris[0],...options.query}}),r=await exchange(registration,c.code);
    assert.equal(r.status,200,r.text);return {...c,...r.body};
  };
  return {...f,pin,register,auth,dcrExchange:exchange,dcrRefresh:refresh,dcrConnect:connect};
}
