import { database } from './d1.mjs';
import { createApp,mutateRecord } from '../server/worker.js';
import { createApiReader } from '../server/api-reads.js';
import { manageKeys } from '../server/api-keys.js';
import { APP_CAPABILITIES } from '../public/lib/session.js';
export const NOW=Date.parse('2026-11-16T12:00:00Z');
// A fixture secret, deliberately local to tests. Never a deployable binding.
export const SECRET='test-only-cursor-secret-000000000000000000000';
// dose-api-1 (Glemway/CagriSema step 8): combinationEnabled turns the combination switch on for the reader and the app.
export function fixture(t,{combinationEnabled=false}={}){
  const db=database();t?.after(()=>db.close());let at=NOW;
  const batch=db.batch.bind(db);db.batch=async statements=>{try{return await batch(statements);}catch(error){db.lastError=String(error);throw error;}};
  for(const uid of ['owner','coach','other']){
    db.sqlite.prepare('INSERT INTO users(user_id,email) VALUES(?,?)').run(uid,uid+'@example.test');
    db.sqlite.prepare("INSERT INTO settings(user_id,timezone) VALUES(?,'Europe/Copenhagen')").run(uid);
  }
  const api=createApiReader({enabled:true,now:()=>at,mutate:mutateRecord,combinationEnabled}),env={DB:db,API_CURSOR_SECRET:SECRET};
  const app=createApp({authenticate:async()=>({email:'owner@example.test',verified:true}),now:()=>at,combinationEnabled});
  const call=async(path,key,options={})=>{
    const response=await api(new Request('https://api.peakfade.com'+path,{...options,headers:{Authorization:'Bearer '+key,...options.headers}}),env);
    return {status:response.status,body:await response.json(),headers:response.headers};
  };
  const key=async(uid='owner',extra={})=>manageKeys({request:new Request('https://app.peakfade.com/api/access-grants',{method:'POST'}),db,uid,at,
    body:{name:'Test reader',can_read:true,can_write:false,can_delete:false,people:['self'],...extra}});
  // dose-enable-1: the app's own calls say what it can show, as session.js does.
  const mutate=async(path,method,body)=>{
    const response=await app.fetch(new Request('https://app.peakfade.com/api/'+path,{method,headers:{'Content-Type':'application/json','X-Peakfade-Capabilities':APP_CAPABILITIES},...(body?{body:JSON.stringify(body)}:{})}),{DB:db});
    return {status:response.status,body:await response.json()};
  };
  const link=(owner='owner')=>{
    const id=crypto.randomUUID(),code=String(fixture.linkCounter=(fixture.linkCounter??0)+1).padStart(4,'0');db.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id,owner,'coach','Shared person','PRIVATE_NICKNAME',1,code,'WXYZ',at);
    db.sqlite.prepare('INSERT INTO coach_api_permissions VALUES(?,?,?)').run(id,1,at);return id;
  };
  return {db,env,key,call,mutate,link,now:()=>at,set:v=>at=v};
}
