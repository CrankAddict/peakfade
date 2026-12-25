import { database,fixtureConsent } from './d1.mjs';
import { readFileSync } from 'node:fs';
import { inactiveAfter,DAY_MS } from '../server/activity.js';
export const NOW=Date.parse('2030-03-14T12:00:00Z');
// Runtime fixtures represent accounts already used today; historical migration
// tests still start at 0017 and apply only the migration they are inspecting.
export function currentRetention(DB) {
  DB.sqlite.exec(readFileSync(new URL('../migrations/0021_inactive_accounts.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0022_api_access.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0023_api_reads.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0024_api_writes.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0025_daily_metrics.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0026_api_oauth.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0027_oauth_registration.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0028_coach_notes.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0029_account_consent.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0030_garmin.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0034_weight_change_start.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0035_supply_price.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0036_dose_units.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0037_oauth_open.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0039_language.sql',import.meta.url),'utf8'));
  DB.sqlite.exec(readFileSync(new URL('../migrations/0042_kept_doses.sql',import.meta.url),'utf8'));
  fixtureConsent(DB.sqlite);
  DB.sqlite.prepare('UPDATE users SET last_active_at=?,inactive_after=?,retention_check_at=?').run(NOW,inactiveAfter(NOW),inactiveAfter(NOW)-30*DAY_MS);
}
export const rows=(db,table)=>db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all().map(row=>({...row}));
export const snapshot=db=>Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({name})=>[name,rows(db,name)]));
export const insert=(db,table,values)=>db.prepare(`INSERT INTO ${table}(${Object.keys(values)}) VALUES(${Object.keys(values).map(()=>'?')})`).run(...Object.values(values));
export function populated0017(t) {
  const DB=database({coaching:false,keptDoses:false});t.after(()=>DB.close());const db=DB.sqlite;
  const insert=(table,values)=>db.prepare(`INSERT INTO ${table}(${Object.keys(values)}) VALUES(${Object.keys(values).map(()=>'?')})`).run(...Object.values(values));
  for(const uid of ['a','b']){
    const email=uid+'@example.test';insert('users',{user_id:uid,email});
    insert('settings',{user_id:uid,timezone:'Europe/Copenhagen',theme:'dark',setup_completed_at:'2030-03-01',height_cm:175,goal_weight_kg:75});
    insert('sites',{user_id:uid,id:'s',name:'Retained site',position:1,active:0});
    insert('custom_medications',{user_id:uid,id:'c',name:'My medicine',route:'Injection',half_life:30,tmax:3,bioavailability:.7});
    insert('pk_overrides',{user_id:uid,substance_id:'semaglutide',half_life:160,tmax:40,bioavailability:.88});
    for(const [id,type,brand,custom] of [['pen','Pen','ozempic',null],['vial','Vial',null,'c'],['pack','Pack','rybelsus',null]]){
      insert('vials',{user_id:uid,id,type,name:'Retained '+type,brand_id:brand,custom_id:custom,total_mg:20,total_ml:type==='Pack'?null:2,tablets_per_pack:type==='Pack'?10:null,mg_per_tablet:type==='Pack'?2:null,active:0,first_used_override:'2030-03-01'});
      insert('jabs',{user_id:uid,id,occurred_at:'2030-03-13T09:00:42.123Z',substance_id:brand?(type==='Pack'?'semaglutide-oral':'semaglutide'):null,brand_id:brand,custom_id:custom,dose:.8,site_id:type==='Pack'?null:'s',notes:'Kept exactly',vial_id:id,timezone:'Europe/Copenhagen'});
    }
    insert('vials',{user_id:uid,id:'other',type:'Other',name:'Needles',pieces:100});
    insert('jab_supply_uses',{user_id:uid,jab_id:'pen',supply_id:'other'});
    insert('plans',{user_id:uid,id:'plan',substance_id:'semaglutide',brand_id:'ozempic',rule:'interval',interval_days:7,local_time:'10:00',timezone:'UTC',start_date:'2030-03-13',dose:.8});
    insert('plan_jab_details',{user_id:uid,plan_id:'plan',site_id:'s',notes:'Kept plan notes'});
    insert('plan_steps',{user_id:uid,plan_id:'plan',from_date:'2030-03-20',dose:.9});
    insert('plan_weekdays',{user_id:uid,plan_id:'plan',weekday:3,local_time:'10:00'});
    insert('plan_dates',{user_id:uid,plan_id:'plan',local_date:'2030-03-13'});
    insert('occurrence_overrides',{user_id:uid,plan_id:'plan',original_date:'2030-03-13',status:'done',logged_jab_id:'pen'});
    insert('planned_jabs',{user_id:uid,id:'legacy',plan_id:'plan',original_at:'2030-03-13T09:00:42.123Z',scheduled_at:'2030-03-13T09:00:42.123Z',substance_id:'semaglutide',dose:.8,status:'done',logged_jab_id:'pen'});
    insert('phase_text_overrides',{user_id:uid,substance_key:'c',phase:'Low',now_text:'Saved Now',watch_text:'Saved Watch',tip_text:'Saved Tip'});
    insert('effect_types',{user_id:uid,id:'e',name:'Saved effect',builtin:0,active:0});
    insert('side_effects',{user_id:uid,id:'e',occurred_at:'2030-03-13T09:00:00Z',type:'Saved effect',effect_id:'e',severity:1});
    insert('weights',{user_id:uid,id:'w',occurred_at:'2030-03-13T09:00:00Z',kg:85});
    insert('feelings',{user_id:uid,local_date:'2030-03-13',feeling:'OK',timezone:'UTC',updated_at:'2030-03-13T09:00:00Z'});
    insert('login_sessions',{user_id:uid,token_hash:uid,expires_at:NOW+86400000});
    insert('login_codes',{email,code_id:uid,code_hash:uid,expires_at:NOW+600000});
    insert('login_limits',{email,bucket:'request',subject:uid,count:2,expires_at:NOW+600000});
    insert('login_turnstile',{email,token_hash:uid,expires_at:NOW+600000});
  }
  for(const uid of ['a','b']){
    insert('support_messages',{user_id:uid,id:'support',created_at:NOW,topic:'bug',message:'Private support for '+uid,email_state:'sent',attempt_count:1,copy_state:'sent'});
    insert('daily_appetite',{user_id:uid,local_date:'2030-03-13',hunger:'some',cravings:null,timezone:'UTC',updated_at:'2030-03-13T09:00:00Z'});
    insert('check_ins',{user_id:uid,id:'checkin',occurred_at:'2030-03-13T09:00:00Z',local_date:'2030-03-13',timezone:'UTC',feeling:'OK',hunger:'some',cravings:'none',readiness:'high',time_not_set:0,first_saved_at:'2030-03-13T09:00:00Z',quick:1,created_at:'2030-03-13T09:00:00Z',updated_at:'2030-03-13T09:00:00Z'});
    insert('check_in_saves',{user_id:uid,id:'receipt',fingerprint:'PRIVATE-CHECKIN-RECEIPT',check_in_id:'checkin',completed:1,created_at:'2030-03-13T09:00:00Z'});
  }
  return DB;
}
