import { database } from './d1.mjs';
import { createApp } from '../server/worker.js';
export const NOW=Date.parse('2030-03-14T12:00:00Z');
export const LINK='11111111-1111-4111-8111-111111111111';
export const PLAN={medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'10:00',timezone:'UTC',start_date:'2030-03-20',dose:.8};
export function noteFixture(t){
  const DB=database();t?.after(()=>DB.close());let at=NOW;
  for(const uid of ['owner','coach','watch','other']){
    DB.sqlite.prepare('INSERT INTO users(user_id,email,last_active_at) VALUES(?,?,?)').run(uid,uid+'@example.test',NOW);
    DB.sqlite.prepare("INSERT INTO settings(user_id,timezone,setup_completed_at) VALUES(?,'UTC','2030-03-01')").run(uid);
  }
  const addLink=(id=LINK,coach='coach',can_plan=1)=>DB.sqlite.prepare('INSERT INTO coach_links(id,owner_id,coach_id,shared_name,private_label,can_plan,picker_code,actor_ref,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id,'owner',coach,'Person','Anna (private)',can_plan,coach==='watch'?'W123':'C123',coach==='watch'?'W123':'C123',at);
  addLink();addLink('22222222-2222-4222-8222-222222222222','watch',0);
  const app=createApp({authenticate:async r=>({email:r.headers.get('Test-Actor')+'@example.test',verified:true}),now:()=>at});
  const call=async(path,method='GET',body,{actor='coach',self=false,link=actor==='watch'?'22222222-2222-4222-8222-222222222222':LINK,revision,version=1,requestId=crypto.randomUUID()}={})=>{
    revision??=DB.sqlite.prepare("SELECT revision FROM coach_subject_versions WHERE user_id='owner'").get()?.revision??0;
    const shared=!self&&['coach','watch'].includes(actor);
    return app.fetch(new Request('https://peakfade.test/api/'+path,{method,headers:{'Test-Actor':actor,'Content-Type':'application/json',...(shared?{'X-Peakfade-Context':'coach:'+link,'X-Peakfade-Request':requestId,'X-Peakfade-Link-Version':String(version),'X-Peakfade-Revision':String(revision)}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})}),{DB});
  };
  return {DB,call,addLink,set:v=>at=v,rows:table=>DB.sqlite.prepare(`SELECT * FROM ${table}`).all()};
}
export async function okay(response,status=200){const value=await response.json();if(response.status!==status)throw Error(`${response.status}: ${JSON.stringify(value)}`);return value;}
