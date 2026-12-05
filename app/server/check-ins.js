import { HttpError } from './auth.js';
import { feedBatch,feedStatements } from './api-feed.js';
import { CHECK_IN_ROWS, CHECK_IN_WINDOW } from '../public/lib/check-ins.js';
import { localDate, validDate, wallInstant } from '../public/lib/planner.js';
import { entryZone } from './entry-zone.js';
import { instant } from './logs-api.js';
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
// Round 4 part 2b: each refusal keeps its English and gains a stable code, which the app says from its catalog.
const fail=(status,message,code)=>{throw new HttpError(status,message,code);};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8'}});
const keys=CHECK_IN_ROWS.map(row=>row.key);
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
async function fingerprint(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(n=>n.toString(16).padStart(2,'0')).join('');}

export async function checkInsApi({request,db,uid,id,body,now}) {
  const method=request.method;
  if(method==='GET'){
    if(!id)return json((await stmt(db,'SELECT * FROM check_ins WHERE user_id=? ORDER BY local_date DESC,occurred_at DESC,id',uid).all()).results);
    const row=await stmt(db,'SELECT * FROM check_ins WHERE user_id=? AND id=?',uid,id).first();
    return row?json(row):fail(404,'Check-in not found.','check_in_not_found');
  }
  if(method==='DELETE'&&id){await feedBatch(db,uid,[stmt(db,'DELETE FROM check_ins WHERE user_id=? AND id=?',uid,id)],{kind:'check-ins',id,at:now(),action:'deleted'});return json({id,deleted:true});}
  if(!(method==='POST'&&!id||method==='PUT'&&id))fail(405,'Method not allowed.','method_not_allowed');
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!['request_id','mode','occurred_at','timezone','date',...keys].includes(key))||!uuid(body.request_id))fail(400,'Use a valid check-in save reference and fields.','check_in_reference');
  const quick=method==='POST'&&body.mode==='quick';
  if(body.mode!==(quick?'quick':'manual'))fail(400,'Choose a check-in save mode.','check_in_mode');
  const supplied=keys.filter(key=>Object.hasOwn(body,key));
  if(!supplied.length||supplied.some(key=>body[key]!==null&&!CHECK_IN_ROWS.find(row=>row.key===key).values.includes(body[key])))fail(400,'Choose valid check-in values.','check_in_values');
  if(quick&&['occurred_at','timezone','date'].some(key=>Object.hasOwn(body,key)))fail(400,'Quick check-ins record the current time automatically.','check_in_quick_time');
  const canonical=JSON.stringify([method,id??null,...['mode','occurred_at','timezone','date',...keys].map(key=>[key,Object.hasOwn(body,key),body[key]??null])]);
  const digest=await fingerprint(canonical),receipt=await stmt(db,'SELECT * FROM check_in_saves WHERE user_id=? AND id=?',uid,body.request_id).first();
  const result=row=>json({id:row.check_in_id,deleted:!!row.deleted});
  if(receipt){if(receipt.fingerprint!==digest)fail(409,'This save reference was already used.','save_reference_used');return result(receipt);}
  const clock=now(),stamp=new Date(clock).toISOString(),settings=await stmt(db,'SELECT timezone FROM settings WHERE user_id=?',uid).first();
  const old=id?await stmt(db,'SELECT * FROM check_ins WHERE user_id=? AND id=?',uid,id).first():null;
  if(id&&!old)fail(404,'Check-in not found.','check_in_not_found');
  const zone=quick?settings.timezone:entryZone(body.timezone,old?.timezone??settings.timezone);
  const date=quick?localDate(clock,zone):body.date;
  if(!validDate(date)||date>localDate(clock,zone)||wallInstant(date,'12:00',zone)==null)fail(400,'Choose a valid date at or before today.','check_in_date');
  const untimed=!quick&&body.occurred_at===null;
  if(untimed&&!old?.time_not_set)fail(400,'Choose a time. Only copied check-ins can keep Time not set.','check_in_time');
  const at=quick?stamp:untimed?null:instant(body.occurred_at,clock);
  if(at&&localDate(Date.parse(at),zone)!==date)fail(400,'Date and time must refer to the same local day.','same_local_day');
  if(!quick&&keys.some(key=>!Object.hasOwn(body,key)))fail(400,'Include all four optional values when editing.','check_in_all_values');
  if(!quick&&keys.every(key=>body[key]===null))fail(400,'Choose at least one value, or delete the check-in.','check_in_one_value');
  const target=id??crypto.randomUUID(),requestId=body.request_id;
  const pending='SELECT check_in_id FROM check_in_saves WHERE user_id=? AND id=? AND completed=0';
  const resolved=keys.map(key=>`CASE WHEN ? THEN ? ELSE (SELECT ${key} FROM check_ins WHERE user_id=? AND id=(${pending})) END`);
  const params=keys.flatMap(key=>[Number(Object.hasOwn(body,key)),body[key]??null,uid,uid,requestId]);
  // Choosing the active quick row, merging independent taps and saving its
  // receipt happen in one transaction, including simultaneous tabs.
  const statements=[stmt(db,`INSERT INTO check_in_saves(user_id,id,fingerprint,check_in_id,created_at)
    VALUES(?,?,?,${quick?`coalesce((SELECT id FROM check_ins WHERE user_id=? AND quick=1 AND time_not_set=0 AND first_saved_at>=? AND first_saved_at<=? ORDER BY first_saved_at DESC,id DESC LIMIT 1),?)`:'?'},?) ON CONFLICT(user_id,id) DO NOTHING`,
    uid,requestId,digest,...(quick?[uid,new Date(clock-CHECK_IN_WINDOW).toISOString(),stamp,target]:[target]),stamp)];
  if(id)statements.push(stmt(db,`SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM check_in_saves WHERE user_id=? AND id=? AND completed=0) OR EXISTS(SELECT 1 FROM check_ins WHERE user_id=? AND id=?) THEN 1 ELSE abs(-9223372036854775808) END`,uid,requestId,uid,id));
  statements.push(stmt(db,`WITH next(feeling,hunger,cravings,readiness) AS (SELECT ${resolved.join(',')})
    INSERT INTO check_ins(user_id,id,occurred_at,timezone,local_date,feeling,hunger,cravings,readiness,time_not_set,first_saved_at,quick,created_at,updated_at)
    SELECT ?,(${pending}),?,?,?,feeling,hunger,cravings,readiness,?,?,?,?,? FROM next
    WHERE EXISTS(${pending}) AND (feeling IS NOT NULL OR hunger IS NOT NULL OR cravings IS NOT NULL OR readiness IS NOT NULL)
    ON CONFLICT(user_id,id) DO UPDATE SET occurred_at=excluded.occurred_at,timezone=excluded.timezone,local_date=excluded.local_date,
    feeling=excluded.feeling,hunger=excluded.hunger,cravings=excluded.cravings,readiness=excluded.readiness,time_not_set=excluded.time_not_set,quick=excluded.quick,updated_at=excluded.updated_at`,
    ...params,uid,uid,requestId,at,zone,date,Number(untimed),stamp,Number(quick),stamp,stamp,uid,requestId));
  if(quick)statements.push(stmt(db,`DELETE FROM check_ins WHERE user_id=? AND id=(${pending}) AND ${keys.map(key=>`(CASE WHEN ? THEN ? ELSE ${key} END) IS NULL`).join(' AND ')}`,uid,uid,requestId,...keys.flatMap(key=>[Number(Object.hasOwn(body,key)),body[key]??null])));
  const feedId='(SELECT check_in_id FROM check_in_saves WHERE user_id=? AND id=?)';
  // The unfinished receipt prevents duplicate events from concurrent retries.
  for(const deleted of [false,true])statements.push(...feedStatements(db,uid,{kind:'check-ins',at:clock,action:deleted?'deleted':'upsert',idSQL:feedId,idArgs:[uid,requestId],
    condition:`EXISTS(${pending}) AND ${deleted?'NOT ':''}EXISTS(SELECT 1 FROM check_ins WHERE user_id=? AND id=${feedId})`,conditionArgs:[uid,requestId,uid,uid,requestId]}));
  statements.push(stmt(db,`UPDATE check_in_saves SET completed=1,deleted=NOT EXISTS(SELECT 1 FROM check_ins WHERE user_id=? AND id=check_in_saves.check_in_id) WHERE user_id=? AND id=? AND completed=0`,uid,uid,requestId));
  try{await db.batch(statements);}catch(error){if(String(error).includes('integer overflow'))fail(409,'This check-in changed. Reload before editing.','check_in_changed');throw error;}
  const saved=await stmt(db,'SELECT * FROM check_in_saves WHERE user_id=? AND id=?',uid,requestId).first();
  if(saved.fingerprint!==digest)fail(409,'This save reference was already used.','save_reference_used');
  return result(saved);
}
