import { dayBoundary } from '../server/api-days.js';
import { localDate,addDays } from '../public/lib/planner.js';

export function populateDense(sql,uid,now,zone='Europe/Copenhagen'){
  const first=addDays(localDate(now,zone),-729);
  sql.prepare('INSERT INTO sites(user_id,id,name,position) VALUES(?,?,?,1) ON CONFLICT(user_id,id) DO NOTHING').run(uid,'site','Abdomen');
  const weight=sql.prepare('INSERT INTO weights(user_id,id,occurred_at,kg,date_only,entry_date,entry_timezone,timezone) VALUES(?,?,?,?,1,?,?,?)');
  const check=sql.prepare(`INSERT INTO check_ins(user_id,id,occurred_at,local_date,timezone,feeling,hunger,cravings,readiness,time_not_set,quick,first_saved_at,created_at,updated_at)
    VALUES(?,?,?,?,?,'OK','some','none','ok',0,0,?,?,?)`);
  const dose=sql.prepare('INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,dose,site_id,timezone) VALUES(?,?,?,?,?,1,?,?)');
  sql.exec('BEGIN');
  for(let i=0;i<730;i++){
    const day=addDays(first,i),at=new Date(dayBoundary(day,zone)+8*3600000).toISOString();
    weight.run(uid,'w'+String(i).padStart(4,'0'),at,95-i*.01,day,zone,zone);
    check.run(uid,'c'+String(i).padStart(4,'0'),at,day,zone,at,at,at);
    if(i%7===0)for(const [med,brand] of [['semaglutide','ozempic'],['tirzepatide','mounjaro'],['retatrutide','retatrutide']])dose.run(uid,'d'+i+'-'+med,at,med,brand,'site',zone);
  }
  for(const [med,brand] of [['semaglutide','ozempic'],['tirzepatide','mounjaro'],['retatrutide','retatrutide']])
    sql.prepare(`INSERT INTO plans(user_id,id,substance_id,brand_id,rule,interval_days,local_time,timezone,start_date,dose) VALUES(?,?,?,?,'interval',7,'08:00',?,?,1)`).run(uid,'p-'+med,med,brand,zone,first);
  sql.exec('COMMIT');
}

// Instrument native synchronous SQLite calls only. Application JS, D1-shim
// result handling, JSON and crypto remain in the remainder. The native driver
// materializes rows inside all/get, so that inseparable cost is subtracted too.
// This is an estimate, not Cloudflare CPU telemetry or a portable hard limit.
export function sqliteCpuMeter(sqlite){
  let micros=0,calls=0;
  const timed=fn=>(...args)=>{
    const start=process.cpuUsage();
    try{return fn(...args);}finally{const d=process.cpuUsage(start);micros+=d.user+d.system;calls++;}
  };
  const prepare=timed(sqlite.prepare.bind(sqlite));
  sqlite.prepare=query=>{
    const statement=prepare(query);
    for(const name of ['get','all','run','columns'])statement[name]=timed(statement[name].bind(statement));
    return statement;
  };
  sqlite.exec=timed(sqlite.exec.bind(sqlite));
  return {reset(){micros=0;calls=0;},read(){return {sqlite_cpu_ms:micros/1000,sqlite_calls:calls};}};
}
