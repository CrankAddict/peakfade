import { fixture,NOW,SECRET } from './api-read-fixtures.mjs';
import { lookupKey } from '../server/api-keys.js';
import { subjectScope } from '../server/api-read-auth.js';
import { cursorCodec } from '../server/api-cursors.js';
import { writeVersion } from '../server/api-writes.js';
export { NOW,SECRET };
export const planned={medication_id:'ozempic',rule:'interval',interval_days:7,local_time:'09:00',timezone:'Europe/Copenhagen',start_date:'2026-11-16',dose:1};
export const dose={occurred_at:'2026-11-16T08:00:00.000Z',timezone:'Europe/Copenhagen',medication_id:'ozempic',dose:1,site_id:'site',notes:'PRIVATE_DOSE'};
export const weight={date:'2026-11-16',kg:81.4,notes:'PRIVATE_WEIGHT'};
export const checkIn={mode:'manual',occurred_at:'2026-11-16T08:00:00.000Z',timezone:'Europe/Copenhagen',date:'2026-11-16',feeling:'OK',hunger:null,cravings:null,readiness:null};
export const supply={type:'Other',name:'PRIVATE_SUPPLY',pieces:12};
export const phase={phase:'Rising',now_text:'Saved text',watch_text:'Saved watch',tip_text:'Saved tip'};
export const intent=(at=NOW)=>new Date(at).toISOString()+':'+crypto.randomUUID();
export function writeFixture(t,options={}){
  const f=fixture(t,options),sql=f.db.sqlite;
  sql.exec(`INSERT INTO sites(user_id,id,name,position) VALUES('owner','site','PRIVATE_SITE',0);
    INSERT INTO effect_types(user_id,id,name,builtin) VALUES('owner','effect','PRIVATE_EFFECT',0);
    INSERT INTO custom_medications(user_id,id,name,route) VALUES('owner','custom','PRIVATE_MED','By mouth');
    INSERT INTO weights(user_id,id,occurred_at,kg,notes) VALUES('owner','weight','2026-11-16T08:00:00.000Z',81,'OLD_WEIGHT');
    INSERT INTO side_effects(user_id,id,occurred_at,type,effect_id,severity,notes) VALUES('owner','side-effect','2026-11-16T08:00:00.000Z','PRIVATE_EFFECT','effect',1,'PRIVATE_SYMPTOM');
    INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,notes) VALUES('owner','dose','2026-11-16T08:00:00.000Z','semaglutide','ozempic',1,'site','OLD_DOSE');
    INSERT INTO vials(user_id,id,type,name,pieces) VALUES('owner','supply','Other','PRIVATE_SUPPLY',12);
    INSERT INTO vials(user_id,id,type,name,brand_id,total_mg,total_ml) VALUES('owner','vial','Vial','PRIVATE_VIAL','ozempic',10,2);
    INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES('owner','plan','semaglutide','ozempic','interval',7,'09:00','Europe/Copenhagen','2026-11-16',1);
    INSERT INTO check_ins(user_id,id,occurred_at,timezone,local_date,feeling,time_not_set,created_at,updated_at) VALUES('owner','check-in','2026-11-16T08:00:00.000Z','Europe/Copenhagen','2026-11-16','OK',0,'2026-11-16T08:00:00.000Z','2026-11-16T08:00:00.000Z');
    INSERT INTO pk_overrides(user_id,substance_id,half_life,tmax,bioavailability) VALUES('owner','semaglutide',168,48,0.89);
    INSERT INTO phase_text_overrides VALUES('owner','semaglutide','Rising','OLD_TEXT','OLD_WATCH','OLD_TIP');`);
  const version=async(key,context='self')=>{
    const credential=await lookupKey(f.db,key,f.now()),scope=subjectScope(f.db,credential,context),metadata=await scope.metadata.first();
    return writeVersion(await cursorCodec(SECRET),credential,metadata,f.now());
  };
  const save=async(key,path,body,{method='POST',id=intent(f.now()),token,context='self'}={})=>f.call('/v1/subjects/'+encodeURIComponent(context)+'/'+path,key,{method,headers:{'Content-Type':'application/json','Idempotency-Key':id,...(token?{'If-Match':token}:{})},body:JSON.stringify(body??{})});
  return {...f,version,save};
}
export const WRITE_CASES=[
  ...[['doses',dose],['weights',weight],['side-effects',{occurred_at:dose.occurred_at,effect_id:'effect',severity:2}],['check-ins',checkIn],['supplies',supply],['sites',{name:'New site'}],['effects',{name:'New effect'}],['medications',{name:'New medicine',route:'By mouth'}],['plans',planned]].map(([kind,body])=>({name:'W1 create '+kind,path:'records/'+kind,body,bit:'write'})),
  ...[['doses','dose',{...dose,dose:2}],['weights','weight',weight],['side-effects','side-effect',{occurred_at:dose.occurred_at,effect_id:'effect',severity:2}],['check-ins','check-in',{...checkIn,feeling:'Good'}],['supplies','supply',{...supply,pieces:11}],['sites','site',{name:'Edited site',position:1}],['effects','effect',{name:'Edited effect'}],['medications','custom',{name:'Edited medicine',route:'By mouth'}],['medications','semaglutide',{halfLife:170,tmax:48,F:0.89}],['plans','plan',{plan:planned,from_date:'2026-11-17'}],['phase-texts','semaglutide',phase]].map(([kind,id,body])=>({name:'W1 edit '+kind+' '+id,path:'records/'+kind+'/'+id,body,method:'PUT',bit:'write'})),
  {name:'W1 end plan',path:'records/plans/plan',body:{action:'end'},method:'PUT',bit:'write'},
  {name:'W1 mark supply empty',path:'records/supplies/supply',body:{...supply,active:0},method:'PUT',bit:'write'},
  {name:'W2 settings',path:'settings',body:{timezone:'Europe/Copenhagen',time_format:'12'},method:'PUT',bit:'write'},
  {name:'W3 reminders',path:'reminders',body:{enabled:1},method:'PUT',bit:'write'},
  {name:'W3 plan reminder',path:'plan-reminders/plan',body:{enabled:0},method:'PUT',bit:'write'},
  {name:'W4 log',path:'dose-actions',body:{action:'log',jab:dose},bit:'write'},
  {name:'W4 plan',path:'dose-actions',body:{action:'plan',jab:{...dose,occurred_at:'2026-11-18T08:00:00.000Z'}},bit:'write'},
  {name:'W4 log and plan',path:'dose-actions',body:{action:'log_and_plan',jab:dose,repeat_days:7},bit:'write'},
  {name:'W4 link supplies',path:'dose-actions',body:{action:'link_supplies',vial_id:'vial',jab_ids:['dose']},bit:'write'},
  ...['move','skip','reset','link','log'].map(action=>({name:'W5 '+action,path:'occurrences/plan:2026-11-16/actions',body:{action,...(action==='move'?{date:'2026-11-17',time:'10:00'}:action==='link'?{jab_id:'dose',scheduled_at:dose.occurred_at}:action==='log'?{jab:dose}:{})},bit:'write'})),
  {name:'W5 unlink',path:'occurrences/plan:2026-11-16/actions',body:{action:'unlink',jab_id:'dose',scheduled_at:dose.occurred_at},bit:'write',setup:f=>f.db.sqlite.exec("INSERT INTO occurrence_overrides(user_id,plan_id,original_date,status,logged_jab_id) VALUES('owner','plan','2026-11-16','done','dose')")},
  {name:'W6 taken',path:'waiting-doses/plan:2026-11-16/answer',body:{answer:'taken',site_id:'site',confirm_new:true},bit:'write'},
  {name:'W6 existing taken',path:'waiting-doses/plan:2026-11-16/answer',body:{answer:'taken',existing_dose_id:'dose'},bit:'write'},
  {name:'W6 not taken',path:'waiting-doses/plan:2026-11-16/answer',body:{answer:'not_taken'},bit:'write'},
  ...[['doses','dose'],['weights','weight'],['side-effects','side-effect'],['check-ins','check-in'],['supplies','supply'],['sites','site'],['effects','effect'],['medications','custom'],['plans','plan'],['phase-texts','semaglutide']].map(([kind,id])=>({name:'D1 '+kind,path:'records/'+kind+'/'+id,body:kind==='phase-texts'?{phase:'Rising'}:{},method:'DELETE',bit:'delete'})),
  ...[['sites','site'],['effects','effect'],['medication-model','semaglutide'],['phase-text','semaglutide']].map(([kind,id])=>({name:'D3 '+kind,path:'archives/'+kind+'/'+id,body:kind==='phase-text'?{phase:'Rising'}:{},bit:'delete'})),
  {name:'D through empty check-in',path:'records/check-ins/check-in',body:{...checkIn,feeling:null},method:'PUT',bit:'delete'},
];
