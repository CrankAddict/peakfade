// AI output 1: the 19 Nov real-client month in plain SQL (Europe/Copenhagen),
// on top of writeFixture. Three tirzepatide doses, ten weights with a gap from
// 2 to 9 Nov, five check-ins and no other records, read on 19 Nov.
export const MONTH_NOW=Date.parse('2026-11-19T20:00:00Z');
export const MONTH={from:'2026-11-01',to:'2026-11-19'};
export const MONTH_DOSES=['2026-11-04','2026-11-11','2026-11-18'];
export const MONTH_WEIGHTS=['2026-11-01','2026-11-10','2026-11-11','2026-11-12','2026-11-13','2026-11-14','2026-11-15','2026-11-16','2026-11-17','2026-11-18'];
export const MONTH_CHECK_INS=['2026-11-03','2026-11-07','2026-11-12','2026-11-16','2026-11-19'];
// Remove only the fields AI output 1 adds to a compact reply's data (counts,
// chart_guide, estimate_metadata.meaning and .terms); every other byte stays.
export function withoutAiOutput(normal){
  if(!normal?.data||typeof normal.data!=='object'||Array.isArray(normal.data))return normal;
  const {counts,chart_guide,...data}=normal.data;
  if(data.estimate_metadata){const {meaning,terms,...rest}=data.estimate_metadata;data.estimate_metadata=rest;}
  return {...normal,data};
}
export function seedMonth(db,{uid='owner'}={}){
  const sql=db.sqlite;
  for(const table of ['jabs','weights','check_ins','side_effects','plans'])sql.prepare(`DELETE FROM ${table} WHERE user_id=?`).run(uid);
  const dose=sql.prepare("INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,timezone) VALUES(?,?,?,'tirzepatide','mounjaro',?,'site','Europe/Copenhagen')");
  MONTH_DOSES.forEach((day,i)=>dose.run(uid,'dose-'+day,day+'T07:30:00.000Z',i<2?2.5:5));
  const weight=sql.prepare("INSERT INTO weights(user_id,id,occurred_at,kg,timezone) VALUES(?,?,?,?,'Europe/Copenhagen')");
  MONTH_WEIGHTS.forEach((day,i)=>weight.run(uid,'weight-'+day,day+'T06:45:00.000Z',Math.round((92.4-i*0.3)*10)/10));
  const checkIn=sql.prepare("INSERT INTO check_ins(user_id,id,occurred_at,timezone,local_date,feeling,hunger,time_not_set,created_at,updated_at) VALUES(?,?,?,'Europe/Copenhagen',?,?,?,0,?,?)");
  MONTH_CHECK_INS.forEach((day,i)=>{const at=day+'T19:00:00.000Z';checkIn.run(uid,'check-in-'+day,at,day,['Good','OK','Good','Poor','OK'][i],['none','some','none','strong','some'][i],at,at);});
}
