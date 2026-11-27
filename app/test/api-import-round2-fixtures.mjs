import { NOW } from './api-write-fixtures.mjs';
export function seedDailyHistory(db,{days=365,uid='owner',sources=1,audit=true}={}){
  const sql=db.sqlite,metrics=[['weight',81,'kg',null,null],['sleep_hours',7.25,'h',null,null],['hrv',42,'ms','SDNN',null],['resting_hr',58,'bpm',null,null]];
  const source=sql.prepare("INSERT INTO metric_sources(user_id,id,kind,label,hrv_type,created_at) VALUES(?,?,'api_key',?,'SDNN',?)");
  const value=sql.prepare(`INSERT INTO daily_metric_values(user_id,id,source_id,metric,local_date,timezone,value,unit,original_value,original_unit,hrv_type,scale_max,source_label,source_kind,created_at,updated_at)
    VALUES(?,?,?,?,?,'Europe/Copenhagen',?,?,?,?,?,?,?,'api_key',?,?)`);
  sql.exec('BEGIN');
  for(let s=0;s<sources;s++){
    const sid='source-'+s,label=s?'Device '+(s+1):'Morning Shortcut';source.run(uid,sid,label,NOW);
    for(let i=0;i<days;i++){const date=new Date(NOW-i*86400000).toISOString().slice(0,10);
      for(const [metric,n,unit,type,scale] of metrics)value.run(uid,sid+'-'+i+'-'+metric,sid,metric,date,n,unit,n,unit,type,scale,label,NOW,NOW);
    }
  }
  if(audit)sql.prepare(`INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,occurred_at,action,entity_kind,entity_id,after_json,visibility)
    SELECT user_id,'audit-'||id,'fixture-import',user_id,'api_key',source_label,updated_at,'created','metric-values',id,
      json_object('source_id',source_id,'metric',metric,'local_date',local_date,'value',value,'unit',unit,'hrv_type',hrv_type,'scale_max',scale_max),'owner'
    FROM daily_metric_values WHERE user_id=?`).run(uid);
  sql.exec('COMMIT');
}
