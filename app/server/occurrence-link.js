import { HttpError } from './auth.js';
import { feedBatch } from './api-feed.js';
import { occurrence, validDate, withLinkedHistory } from '../public/lib/planner.js';
import { isUpcoming, linkableJab } from '../public/lib/due.js';

// early-dose-1: an answer "No" is kept until a week after the planned time, so a dose moved a little later is not asked about again.
export const KEPT_MS=7*86400000;

// One statement reads every input to matching. The same ordered snapshot is
// asserted inside the write transaction, so matching cannot use mixed reads or
// stale neighbours. No persistent snapshot, token, trigger or migration.
// due-match-1 (404a item 1): active is read too, so a dose a replaced revision
// keeps past its end (391a, movedPastEnd) is a slot here as it is in the app.
const tables=[
  ['plans','id,substance_id,brand_id,custom_id,rule,interval_days,local_time,timezone,start_date,end_date,dose,max_count,fold,replaces_id,valid_from_at,valid_until_at,active','id'],
  ['plan_weekdays','plan_id,weekday','plan_id,weekday'],
  ['plan_dates','plan_id,local_date','plan_id,local_date'],
  ['plan_steps','plan_id,from_date,dose','plan_id,from_date'],
  ['occurrence_overrides','plan_id,original_date,scheduled_at,status,logged_jab_id','plan_id,original_date'],
  ['jabs','id,brand_id,custom_id,occurred_at','id'],
  ['planned_jabs','id,logged_jab_id','id'],
];
const snapshotSQL=`SELECT json_object(${tables.map(([table,columns,order])=>`'${table}',json((SELECT json_group_array(json_object(${columns.split(',').map(c=>`'${c}',${c}`).join(',')})) FROM (SELECT ${columns} FROM ${table} WHERE user_id=? ORDER BY ${order})))`).join(',')})`;
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
const changed=()=>{throw new HttpError(409,'Plan changed. Reload before saving.','plan_changed_saving');};
export async function occurrenceLink({db,uid,id,body,now}) {
  if(Object.keys(body).some(k=>!['action','jab_id','scheduled_at'].includes(k))||typeof body.jab_id!=='string'||!body.jab_id.length||body.jab_id.length>100||typeof body.scheduled_at!=='string')throw new HttpError(400,'Choose an existing dose and planned time.','choose_dose_and_time');
  const args=tables.map(()=>uid),row=await stmt(db,`${snapshotSQL} AS snapshot`,...args).first();
  const raw=JSON.parse(row.snapshot),overrides=raw.occurrence_overrides;
  const plans=withLinkedHistory(raw.plans.map(p=>({...p,medication_id:p.brand_id??p.custom_id??p.substance_id,
    weekdays:raw.plan_weekdays.filter(w=>w.plan_id===p.id).map(w=>w.weekday),
    dates:raw.plan_dates.filter(d=>d.plan_id===p.id).map(d=>d.local_date),
    steps:raw.plan_steps.filter(s=>s.plan_id===p.id)})),overrides);
  const key=/^([^:]{1,100}):(\d{4}-\d{2}-\d{2})$/.exec(id??''),plan=key&&plans.find(p=>p.id===key[1]);
  if(!plan||!validDate(key[2]))throw new HttpError(404,'Occurrence not found.','occurrence_not_found');
  const o=occurrence(plan,key[2],overrides),jab=raw.jabs.find(j=>j.id===body.jab_id);
  if(!jab)throw new HttpError(404,'Dose not found.','dose_not_found');
  if(!o||o.scheduled_at!==body.scheduled_at)changed();
  const existing=overrides.find(v=>v.plan_id===plan.id&&v.original_date===o.original_date);
  if(body.action!=='unlink'){
    // early-dose-1: a slot may be linked before its planned time, under the same matching rule. Keep is the answer "No,
    // keep the planned dose" to that same match, so only before the planned time.
    if(body.action==='keep'&&!isUpcoming(o,now())||linkableJab({plans,occurrence_overrides:overrides,jabs:raw.jabs,legacy_jab_links:raw.planned_jabs},o,now())?.id!==jab.id)changed();
  }else{
    if(o.status!=='done'||o.logged_jab_id!==jab.id)changed();
    const restored=occurrence(plan,key[2],overrides.map(v=>v===existing?{...v,status:'planned',logged_jab_id:null}:v));
    if(!restored||restored.scheduled_at!==o.scheduled_at)changed();
  }
  const scheduled=existing?.scheduled_at??null;
  const writes=body.action==='keep'?[
    // The answer is a row of its own (0042): the plan, the dose, its supplies and its reminders stay as they are.
    stmt(db,'INSERT INTO kept_doses(user_id,jab_id,jab_at,plan_id,original_date,expires_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,jab_id,plan_id,original_date) DO UPDATE SET jab_at=excluded.jab_at,expires_at=excluded.expires_at',uid,jab.id,jab.occurred_at,plan.id,o.original_date,o.at+KEPT_MS),
  ]:body.action==='link'?[
    stmt(db,"INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) VALUES(?,?,?,?,'done',?) ON CONFLICT(user_id,plan_id,original_date) DO UPDATE SET status='done',logged_jab_id=excluded.logged_jab_id",uid,plan.id,o.original_date,scheduled,jab.id),
  ]:[
    // The old double-log trigger intentionally forbids UPDATE of a live link.
    // Replace only this override in the guarded transaction; never touch jabs.
    stmt(db,'DELETE FROM occurrence_overrides WHERE user_id=? AND plan_id=? AND original_date=?',uid,plan.id,o.original_date),
    stmt(db,"INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) VALUES(?,?,?,?,'planned',NULL)",uid,plan.id,o.original_date,scheduled),
  ];
  try{
    await feedBatch(db,uid,[stmt(db,`SELECT CASE WHEN (${snapshotSQL})=? THEN 1 ELSE abs(-9223372036854775808) END AS eligible`,...args,row.snapshot),...writes],{kind:'occurrences',id,at:now(),invalidate:body.action==='keep'?['waiting_doses']:['occurrences','waiting_doses','plans']});
  }catch(error){if(/integer overflow|already linked|UNIQUE|FOREIGN KEY/i.test(error.message))changed();throw error;}
  return {occurrence_id:o.id,logged_jab_id:body.action==='link'?jab.id:null,occurred_at:jab.occurred_at};
}
