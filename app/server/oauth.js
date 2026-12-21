import { API_REQUEST_CORE_ENABLED,admitCredentialRequest,admitKeyRequest } from './api-core.js';
import { lookupAccess,parseAccess } from './oauth-credential.js';
import { mcpCredentialType,lookupMcpCredential } from './mcp-credential.js';
import { createClientResolver } from './oauth-clients.js';
import { authorizeConsent } from './oauth-consent.js';
import { exchangeCode,refreshTokens,revokeToken } from './oauth-tokens.js';
import { cleanupOAuth } from './oauth-lifecycle.js';
import { registerClient,authenticateClient,cleanupRegistrations,CLIENT_AUTH_METHODS } from './oauth-registration.js';
import { authorizeApiOperation,API_OPERATIONS,resolveRights } from './api-policy.js';
import { credentialGuard } from './api-keys.js';
import { usageBody,usageHeaders } from './api-usage.js';
import { handleMcp,anonymousToolList } from './mcp.js';
import { ISSUER,APP_ORIGIN,RESOURCE,METADATA,SCOPES,OAuthError,oauthFail,oauthJSON,primary,exactHost,ingress,formBody } from './oauth-common.js';
import { logUnexpected } from './error-log.js';
import { COMBINATION_ENABLED } from './combination.js';
export const RESOURCE_METADATA=Object.freeze({resource:RESOURCE,authorization_servers:[ISSUER],scopes_supported:SCOPES,bearer_methods_supported:['header']});
export const SERVER_METADATA=Object.freeze({issuer:ISSUER,authorization_endpoint:APP_ORIGIN+'/connect/authorize',token_endpoint:ISSUER+'/oauth/token',revocation_endpoint:ISSUER+'/oauth/revoke',registration_endpoint:ISSUER+'/oauth/register',
  response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:CLIENT_AUTH_METHODS,revocation_endpoint_auth_methods_supported:CLIENT_AUTH_METHODS,
  client_id_metadata_document_supported:true,authorization_response_iss_parameter_supported:true,scopes_supported:[...SCOPES,'offline_access']});
export const OAUTH_PATHS=Object.freeze(['/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp','/.well-known/oauth-authorization-server','/oauth/token','/oauth/revoke','/oauth/register','/mcp','/connect/authorize']);
const challenge=(error=null,scopes=[])=>`Bearer resource_metadata="${METADATA}"${error?`, error="${error}"`:''}${scopes.length?`, scope="${scopes.join(' ')}"`:''}`;
const conflicts=request=>['Cookie','X-API-Key','Proxy-Authorization','X-Peakfade-Context','Cf-Access-Jwt-Assertion','Cf-Access-Client-Id','Cf-Access-Client-Secret'].some(h=>request.headers.has(h));
// E2 passes its server-classified A-D operation, never client-supplied rights.
// Returns current live authority; a later read/write must recheck it in the
// same data batch/transaction using credentialGuard and the subject guards.
export async function resolveMcpAuthority(db,credential,operation,context,at){
  const current=await lookupMcpCredential(db,credential,at);
  if(!current)return {allowed:false,status:401,scopes:[]};
  const result=await authorizeApiOperation(db,current,operation,context,at);
  return {...result,credential:current,attribution:current.grant.attribution??'via '+current.grant.name,
    scopes:operation.bit==='any'?SCOPES:SCOPES.filter(s=>s==='peakfade:'+operation.bit)};
}
import { stmt } from './api-access-db.js';
export async function admitMcpRequest({db,request,now=Date.now}){
  const at=now(),kind=mcpCredentialType(request),raw=kind==='oauth'?parseAccess(request):null;
  const admission=kind==='key'?await admitKeyRequest({db,request,now:()=>at}):
    await admitCredentialRequest({db,request,now:()=>at,lookup:time=>lookupAccess(db,raw,time)});
  if(kind==='key'&&admission.status===401)return {...admission,body:{...admission.body,error:'invalid_token'}};
  if(admission.status!==200)return admission;
  const credential=admission.credential;
  try{
    const results=await db.batch([credentialGuard(db,credential,at),stmt(db,`SELECT a.context,l.coach_id,l.can_plan,COALESCE(p.allow_api,0) AS allow_api,
      CASE WHEN a.context='self' THEN g.actor_id ELSE l.owner_id END AS subject_id
      FROM api_grant_subjects a JOIN api_grants g ON g.id=a.grant_id
      ${credential.type==='oauth'?'JOIN api_oauth_people ceiling ON ceiling.grant_id=a.grant_id AND ceiling.context=a.context':''}
      LEFT JOIN coach_links l ON l.id=a.coach_link_id LEFT JOIN coach_api_permissions p ON p.link_id=l.id
      JOIN users u ON u.user_id=CASE WHEN a.context='self' THEN g.actor_id ELSE l.owner_id END
      WHERE a.grant_id=? ORDER BY a.context LIMIT 101`,credential.grant.id)]);
    const contexts=results[1].results.filter(row=>resolveRights(credential.grant,API_OPERATIONS.R0,{selected:true,link:row.context==='self'?null:row}));
    if(!contexts.length)return {...admission,status:403,body:{...admission.body,error:'insufficient_scope'},scopes:SCOPES};
    return {...admission,authority:{credential,contexts,attribution:credential.grant.attribution??'via '+credential.grant.name}};
  }catch(error){
    logUnexpected(error,{request,where:'mcp_admission'});
    const current=await lookupMcpCredential(db,credential,at);
    return {...admission,status:current?503:401,body:{...admission.body,error:current?'authorization_unavailable':'invalid_token'}};
  }
}
export function createOAuth({enabled=API_REQUEST_CORE_ENABLED,now=Date.now,fetcher,clientResolver,mutate,garminEnabled=false,combinationEnabled=COMBINATION_ENABLED}={}){
  const resolveClient=clientResolver??createClientResolver({fetcher,now});
  return async function oauth(request,env){
    const at=now(),url=new URL(request.url),isMcp=url.pathname==='/mcp';let admission=null;
    const response=(body,status=200,headers={})=>oauthJSON({...body,...(isMcp?{usage:admission?.body.usage??usageBody(null)}:{})},status,{...(isMcp?admission?.headers??usageHeaders(null,at):{}),...headers});
    try{
      const consent=url.pathname==='/connect/authorize';
      if(!enabled||!OAUTH_PATHS.includes(url.pathname)||!exactHost(request,consent?APP_ORIGIN:ISSUER)||consent&&env.AUTH_MODE!=='own')oauthFail('not_found',404);
      if(url.href.length>8192)oauthFail('invalid_request',413);
      if(!consent&&url.search)oauthFail('invalid_request');
      const db=primary(env);if(!db)oauthFail('temporarily_unavailable',503);
      if(consent){await ingress(db,request,at);return authorizeConsent({request,env,db,at,resolveClient,garminEnabled});}
      if(url.pathname.startsWith('/.well-known/')){
        if(request.method!=='GET')oauthFail('invalid_request',405);
        await ingress(db,request,at);
        return oauthJSON(url.pathname.endsWith('oauth-authorization-server')?SERVER_METADATA:RESOURCE_METADATA,200,{'Cache-Control':'public, max-age=300',Pragma:''});
      }
      if(isMcp){
        if(request.headers.has('Origin')&&request.headers.get('Origin')!==ISSUER)oauthFail('invalid_origin',403);
        const raw=mcpCredentialType(request),supplied=request.headers.has('Authorization'),conflicting=conflicts(request);
        if(conflicting||!raw){
          await ingress(db,request,at);
          const listed=!supplied&&!conflicting&&request.method==='POST'?await anonymousToolList({request,at,garminEnabled,combinationEnabled}):null;
          return listed??response({error:'invalid_token'},401,{'WWW-Authenticate':challenge(supplied?'invalid_token':null)});
        }
        admission=await admitMcpRequest({db,request,now:()=>at});
        if([429,503].includes(admission.status)&&request.method==='POST')return handleMcp({request,env,db,admission,at,mutate,resolveAuthority:resolveMcpAuthority,garminEnabled,combinationEnabled});
        if(admission.status!==200){if(admission.status===401)await ingress(db,request,at);
          return response(admission.body,admission.status,admission.status===401?{'WWW-Authenticate':challenge('invalid_token')}:admission.status===403?{'WWW-Authenticate':challenge('insufficient_scope',admission.scopes)}:{});}
        if(request.method!=='POST')return response({error:'method_not_allowed'},405,{Allow:'POST'});
        return handleMcp({request,env,db,admission,at,mutate,resolveAuthority:resolveMcpAuthority,garminEnabled,combinationEnabled});
      }
      if(request.method!=='POST')oauthFail('invalid_request',405);
      await ingress(db,request,at);
      if(conflicts(request))oauthFail('invalid_client',401);
      if(request.headers.has('Origin')&&request.headers.get('Origin')!==ISSUER)oauthFail('invalid_origin',403);
      if(url.pathname==='/oauth/register'){
        if(request.headers.has('Authorization'))oauthFail('invalid_client',401);
        await cleanupRegistrations(db,at);return response(await registerClient(db,request,at),201);
      }
      await cleanupOAuth(db,at);
      if(url.pathname==='/oauth/revoke'){const p=await formBody(request,['token','token_type_hint','client_id','client_secret'],[],true);await authenticateClient(db,request,p,at);return response(await revokeToken(db,p,at));}
      const p=await formBody(request,['grant_type','code','code_verifier','client_id','client_secret','redirect_uri','resource','refresh_token','scope'],[],true);
      await authenticateClient(db,request,p,at);
      if(p.get('grant_type')==='authorization_code')return response(await exchangeCode(db,p,at));
      if(p.get('grant_type')==='refresh_token')return response(await refreshTokens(db,p,at));
      oauthFail('unsupported_grant_type');
    }catch(error){if(!(error instanceof OAuthError))logUnexpected(error,{request,where:'oauth'});
      const known=error instanceof OAuthError?error:new OAuthError('temporarily_unavailable',503);
      return response({error:known.code,...(known.description?{error_description:known.description}:{})},known.status,known.status===429?{'Retry-After':String(known.retry)}:known.status===401&&request.headers.has('Authorization')?{'WWW-Authenticate':'Basic realm="Peakfade"'}:{});}
  };
}
