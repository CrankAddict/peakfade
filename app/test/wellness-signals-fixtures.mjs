// Wellness signals 1: deterministic SQL seed shared by the signal API/MCP tests.
// Plain SQL only, so the same seed also drives a baseline tree for comparison.
const ZONE='Europe/Copenhagen',WAVE={hrv:[0,2,-2,1,-1,3,-3],resting_hr:[0,1,-1,0,1,-1,0],sleep_hours:[0,0.2,-0.1,0.1,-0.2,0.15,-0.05]};
const special={'2026-11-14':{hrv:40,resting_hr:63},'2026-11-15':{hrv:33,resting_hr:66,sleep_hours:6.4},'2026-11-16':{sleep_hours:4.7}};
const shift=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
// On top of writeFixture: one rMSSD source with 40 days, weekly semaglutide
// 0.5 mg (2 and 9 Nov) before the fixture's 1 mg dose on 16 Nov, and a daily custom tablet.
export function seedSignals(db,{uid='owner',type='RMSSD',label='Ring',last='2026-11-16'}={}){
  const sql=db.sqlite,source=type==='RMSSD'?'key:ring':'key:watch';
  sql.prepare("INSERT INTO metric_sources(user_id,id,kind,label,hrv_type,created_at) VALUES(?,?,'api_key',?,?,?)").run(uid,source,label,type,Date.parse('2026-10-01T00:00:00Z'));
  const value=sql.prepare(`INSERT INTO daily_metric_values(user_id,id,source_id,metric,local_date,timezone,value,unit,original_value,original_unit,hrv_type,scale_max,source_label,source_kind,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL,?,'api_key',?,?)`);
  for(let i=0,day=shift(last,-39);day<=last;i++,day=shift(day,1))for(const [metric,base,unit] of [['sleep_hours',7.3,'h'],['hrv',type==='RMSSD'?50:56,'ms'],['resting_hr',58,'bpm']]){
    const v=special[day]?.[metric]??Math.round((base+WAVE[metric][i%7])*100)/100;
    value.run(uid,`${source}-${day}-${metric}`,source,metric,day,ZONE,v,unit,v,unit,metric==='hrv'?type:null,label,1,1);
  }
  const dose=sql.prepare('INSERT INTO jabs(user_id,id,occurred_at,substance_id,brand_id,custom_id,dose,site_id,timezone) VALUES(?,?,?,?,?,?,?,?,?)');
  for(const day of ['2026-11-02','2026-11-09'])dose.run(uid,'weekly-'+day,day+'T08:00:00.000Z','semaglutide','ozempic',null,0.5,'site',ZONE);
  for(let day='2026-11-01';day<='2026-11-16';day=shift(day,1))dose.run(uid,'tablet-'+day,day+'T06:00:00.000Z',null,null,'custom',2,null,ZONE);
}
// Remove only the fields this round adds, leaving every earlier field in place.
export function withoutSignals(value){
  if(Array.isArray(value))return value.map(withoutSignals);
  if(!value||typeof value!=='object')return value;
  if(value.dose_unit==='mg'||value.dose_unit===null){const {dose_unit,...rest}=value;value=rest;}
  if(typeof value.unit_locked==='boolean'){const {unit_locked,...rest}=value;value=rest;}
  if(value.level_amount_iu===0){const {level_amount_iu,...rest}=value;value=rest;}
  // These unpriced historical supplies predate the two owner-only record fields.
  if(Object.hasOwn(value,'tablets_per_pack') && value.price===null && value.currency===null){
    const {price,currency,...supply}=value;value=supply;
  }
  if(Object.hasOwn(value,'start_rule')){
    const {start_rule,start_date,baseline_weigh_in_date,...facts}=value;
    value=facts;
  }
  // dose-options-1 (484): no waiting dose requires a site; an injection says it takes one.
  if(value.site_required===false&&Object.hasOwn(value,'takes_site')){const {takes_site,...dose}=value;value={...dose,site_required:takes_site};}
  if(Object.hasOwn(value,'weight_change_start')){
    const {weight_change_start,...settings}=value;value=settings;
  }
  return Object.fromEntries(Object.entries(value).filter(([key])=>!['signals','signal_metadata','instructions'].includes(key)).map(([key,item])=>[key,key==='answer_version'?'sealed':withoutSignals(item)]));
}
