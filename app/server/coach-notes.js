import { HttpError } from './auth.js';
import { check, historyProjection } from './change-history.js';

const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
export function noteText(value){
  if(typeof value!=='string')throw new HttpError(400,'Use plain text for the coach note.','note_plain');
  const text=value.trim();
  if([...text].length>200||/[\x00-\x1f\x7f\u2028\u2029]/u.test(text))throw new HttpError(400,'Use one line of up to 200 characters for the coach note.','note_line');
  return text;
}
export async function prepareNote(db,uid,planId,date,value,coach){
  const text=noteText(value);
  if(text&&!coach)throw new HttpError(403,'Only a planning coach can write a coach note. You can remove it.','note_coach_only');
  const before=await stmt(db,'SELECT text,event_id FROM coach_notes WHERE user_id=? AND plan_id=? AND original_date=?',uid,planId,date).first();
  return {planId,date,text,before};
}
// Keep note text outside the existing plan/read/export models used by REST and MCP.
// Identity comes from the same audit row as every other coach change, including
// anonymization after coach-account deletion and private labels for the owner.
export function coachNotesStatement(db,scope){
  return stmt(db,`SELECT n.plan_id,n.original_date,n.text,e.id,e.actor_id,e.actor_kind,e.actor_label,e.actor_ref,e.occurred_at
    FROM coach_notes n JOIN coach_change_events e ON e.user_id=n.user_id AND e.id=n.event_id
    WHERE n.user_id=${scope.subject} ORDER BY n.plan_id,n.original_date`,...scope.args);
}
export function coachNotesProjection(rows,viewer){
  return historyProjection(rows,rows.length,viewer).events.map(({plan_id,original_date,text,occurred_at,attribution,actor})=>({plan_id,original_date,text,occurred_at,attribution,actor}));
}
export function noteStatements(db,uid,eventId,note,at){
  const {planId,date,text,before}=note,kind=date?'occurrence':'plan',id=date?`${planId}:${date}`:planId;
  return {
    guard:check(db,before?'EXISTS(SELECT 1 FROM coach_notes WHERE user_id=? AND plan_id=? AND original_date=? AND event_id=?)':'NOT EXISTS(SELECT 1 FROM coach_notes WHERE user_id=? AND plan_id=? AND original_date=?)',[uid,planId,date,...(before?[before.event_id]:[])]),
    statements:[
      ...(before?[stmt(db,`UPDATE coach_change_events SET note_values_expire_at=MIN(COALESCE(note_values_expire_at,?),?)
        WHERE user_id=? AND entity_kind=? AND entity_id=? AND note_changed=1`,at+30*86400000,at+30*86400000,uid,kind,id)]:[]),
      text?stmt(db,`INSERT INTO coach_notes(user_id,plan_id,original_date,text,event_id) VALUES(?,?,?,?,?)
        ON CONFLICT(user_id,plan_id,original_date) DO UPDATE SET text=excluded.text,event_id=excluded.event_id`,uid,planId,date,text,eventId):
        stmt(db,'DELETE FROM coach_notes WHERE user_id=? AND plan_id=? AND original_date=?',uid,planId,date),
    ],
  };
}
