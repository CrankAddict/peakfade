import { HttpError } from './auth.js';
import { feedStatements } from './api-feed.js';
import { unlinksPlanned } from '../public/lib/jab-flow.js';

// dose-medicine-1: saving Edit dose with another medicine also removes the dose's link to its planned dose, in the same
// transaction, for the app, the API and MCP alike (worker.js, PUT /api/jabs/:id). jab-flow.js says what another medicine
// is: not another name of the same one, such as Mounjaro for Tirzepatide, which keeps the link.
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
// One row: the dose's medicine, its link and the linked plan's medicine. The write asserts the same row, so a link made,
// moved or removed on another device in between is never missed and never written over.
const STATE=`SELECT json_array(COALESCE(j.brand_id,j.custom_id),o.plan_id,o.original_date,o.scheduled_at,COALESCE(p.brand_id,p.custom_id,p.substance_id)) AS state
  FROM jabs j LEFT JOIN occurrence_overrides o ON o.user_id=j.user_id AND o.logged_jab_id=j.id
  LEFT JOIN plans p ON p.user_id=o.user_id AND p.id=o.plan_id WHERE j.user_id=? AND j.id=?`;
const ATTEMPTS=3;
// save(guard, unlink, occurrenceId) writes the dose once, with `guard` before the update and `unlink` after it. Returns
// the id of the planned dose that lost its link, or null. Remove link refuses when the plan was changed or ended after
// the link (occurrence-link.js); this never does, because the person's edit would be lost for it. The planned dose is
// left as when its logged dose is deleted (unlink_deleted_jab): its changed plan has the date again, an ended plan nothing.
export async function saveDoseMedicine({db,uid,id,medication,at,save}) {
  const read=async()=>(await stmt(db,STATE,uid,id).first())?.state;
  let state=await read();
  for(let attempt=1;;attempt++){
    if(state==null)throw new HttpError(404,'Dose not found.','dose_not_found');
    const [from,plan,date,scheduled,planned]=JSON.parse(state);
    const occurrence=plan!=null&&unlinksPlanned({from,to:medication,planned})?`${plan}:${date}`:null;
    try{
      await save(stmt(db,`SELECT CASE WHEN (${STATE}) IS ? THEN 1 ELSE json('DOSE_LINK_CHANGED') END`,uid,id,state),occurrence?[
        // As Remove link writes it: prevent_double_log forbids UPDATE of a live link, and a moved time stays.
        stmt(db,'DELETE FROM occurrence_overrides WHERE user_id=? AND plan_id=? AND original_date=? AND logged_jab_id=?',uid,plan,date,id),
        stmt(db,"INSERT INTO occurrence_overrides(user_id,plan_id,original_date,scheduled_at,status,logged_jab_id) VALUES(?,?,?,?,'planned',NULL)",uid,plan,date,scheduled),
        ...feedStatements(db,uid,{kind:'occurrences',id:occurrence,at,invalidate:['occurrences','waiting_doses','plans']}),
      ]:[],occurrence);
      return occurrence;
    }catch(error){
      if(!/malformed JSON/i.test(error.message))throw error;
      // Nothing was written. Another guard of the save fails alike, so only a changed row is tried again.
      const next=await read();
      if(next===state)throw error;
      if(attempt===ATTEMPTS)throw new HttpError(409,'Plan changed. Reload before saving.','plan_changed_saving');
      state=next;
    }
  }
}
