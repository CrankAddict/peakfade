import { oauthFixture } from './oauth-fixtures.mjs';
import { writeFixture,intent,SECRET,NOW } from './api-write-fixtures.mjs';
import { mutateRecord } from '../server/worker.js';
import { lookupAccess } from '../server/oauth-credential.js';
import { subjectScope } from '../server/api-read-auth.js';
import { writeVersion } from '../server/api-writes.js';
import { cursorCodec } from '../server/api-cursors.js';
export { intent,NOW };
export const modernMeta={'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{},'io.modelcontextprotocol/clientInfo':{name:'Offline test',version:'1'}};
export async function mcpFixture(t,options={}){
  const f=await oauthFixture(t,{base:writeFixture(t,options),mutate:mutateRecord,...options});
  const rpc=(access,method,params={},options={})=>{
    const modern=options.modern??false,body={jsonrpc:'2.0',...(options.notification?{}:{id:options.id??1}),method,params:{...params,...(modern?{_meta:modernMeta}:{})}};
    return f.mcp(access,{body:JSON.stringify(body),headers:{Accept:'application/json, text/event-stream',...(modern?{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':method,...(method==='tools/call'?{'Mcp-Name':params.name}:{})}:{}),...options.headers}});
  };
  const tool=(access,name,args={},options={})=>rpc(access,'tools/call',{name,arguments:args},options);
  const version=async(access,context='self')=>{
    const credential=await lookupAccess(f.db,access,f.now()),metadata=await subjectScope(f.db,credential,context).metadata.first();
    return writeVersion(await cursorCodec(SECRET),credential,metadata,f.now());
  };
  return {...f,rpc,tool,mcpVersion:version};
}
export function mappedWrite(testCase,version,key){
  const [resource,kind,id]=testCase.path.split('/'),base={idempotency_key:key,expected_version:version};
  if(resource==='waiting-doses')return ['answer_waiting_dose',{...base,id:kind,answer:testCase.body}];
  if(testCase.method==='DELETE'||resource==='archives')return ['delete_item',{...base,type:resource==='archives'?'archive':'record',kind,id,...(testCase.body?.phase?{phase:testCase.body.phase}:{})}];
  if(resource==='records')return ['save_record',{...base,type:kind,action:testCase.method==='PUT'?'update':'create',...(id?{id}:{}),record:testCase.body}];
  return ['save_record',{...base,type:({'dose-actions':'dose_action',occurrences:'occurrence','plan-reminders':'plan_reminder'})[resource]??resource,...(kind?{id:kind}:{}),record:testCase.body}];
}
