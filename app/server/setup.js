import { HttpError } from './auth.js';
import { feedStatements } from './api-feed.js';
import { validZone } from './entry-zone.js';
import { validateProfile } from '../public/lib/logs.js';
import { localDate } from '../public/lib/planner.js';
export async function completeSetup(db,uid,body,now) {
  const keys=['timezone','time_format','weight_unit','height_cm','goal_weight_kg','current_weight_kg','skip'];
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!keys.includes(k))||typeof body.skip!=='boolean')throw new HttpError(400,'Invalid setup fields.','invalid_setup_fields');
  if(!['24','12'].includes(body.time_format)||!['kg','lb'].includes(body.weight_unit))throw new HttpError(400,'Choose a time format and weight unit.','choose_setup_units');
  const zone=validZone(body.timezone)?body.timezone:'UTC',at=new Date(now).toISOString();
  let profile;
  try{profile=validateProfile({height_cm:body.skip?null:body.height_cm??null,goal_weight_kg:body.skip?null:body.goal_weight_kg??null});}catch(error){throw new HttpError(400,error.message,error.code);}
  const kg=body.skip?null:body.current_weight_kg??null;
  // 95a: the weight field's own sentence in kg (common.amount.weight); the same values pass.
  if(kg!==null&&(typeof kg!=='number'||!Number.isFinite(kg)||kg<20||kg>400))throw new HttpError(400,'Enter a weight from 20 to 400 kg.','setup_weight');
  const stmt=(sql,...args)=>db.prepare(sql).bind(...args);
  // Both statements share one transaction. Repeated saves cannot create a
  // second initial weight or change preferences after setup is completed.
  await db.batch([
    ...feedStatements(db,uid,{kind:'setup',at:now,invalidate:['settings','weights'],condition:'EXISTS(SELECT 1 FROM settings WHERE user_id=? AND setup_completed_at IS NULL)',conditionArgs:[uid]}),
    ...(kg===null?[]:[stmt("INSERT INTO weights(user_id,id,occurred_at,kg,notes,source,date_only,entry_date,entry_timezone,timezone) SELECT ?,?,?,?,'','manual',0,?,?,? FROM settings WHERE user_id=? AND setup_completed_at IS NULL",uid,crypto.randomUUID(),at,kg,localDate(now,zone),zone,zone,uid)]),
    stmt('UPDATE settings SET timezone=?,time_format=?,weight_unit=?,height_cm=?,goal_weight_kg=?,setup_completed_at=? WHERE user_id=? AND setup_completed_at IS NULL',zone,body.time_format,body.weight_unit,profile.height_cm,profile.goal_weight_kg,at,uid),
  ]);
}
