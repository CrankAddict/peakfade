import { HttpError } from './auth.js';
export const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
export const accessGuard=(db,condition,...args)=>stmt(db,`SELECT CASE WHEN (${condition}) THEN 1 ELSE json('API_ACCESS_CONFLICT') END AS ok`,...args);
export async function accessBatch(db,statements) {
  try{return await db.batch(statements);}catch(error){
    // Round 4 part 2b: with its code for the app (Keys); the public API and the approval page keep their own words for it.
    if(/malformed JSON|API_ACCESS_CONFLICT/.test(error.message))throw new HttpError(409,'Access changed. Reload and review it again.','access_changed');
    throw error;
  }
}
export const actorGuard=(db,uid)=>accessGuard(db,'EXISTS(SELECT 1 FROM users WHERE user_id=?)',uid);
export function accessEvent(db,{uid,link=null,grant=null,label,action,before=null,after=null,at}) {
  return stmt(db,'INSERT INTO api_access_events(id,user_id,link_id,grant_id,label,action,before_json,after_json,occurred_at) VALUES(?,?,?,?,?,?,?,?,?)',
    crypto.randomUUID(),uid,link,grant,label,action,before===null?null:JSON.stringify(before),after===null?null:JSON.stringify(after),at);
}
