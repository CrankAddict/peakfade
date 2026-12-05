import { HttpError } from './auth.js';
const stmt=(db,sql,...values)=>db.prepare(sql).bind(...values);

// Omitted on an edit means retain history (including older clients/zone edits).
// An explicit array replaces the set. Existing empty items may remain checked.
export async function supplyUseStatements(db,uid,jabId,ids,editing=false) {
  if(ids===undefined)return [];
  if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'||!id||id.length>100)||new Set(ids).size!==ids.length)
    throw new HttpError(400,'Choose each Other supply at most once.','other_supply_once');
  const supplies=(await stmt(db,"SELECT id,active FROM vials WHERE user_id=? AND type='Other'",uid).all()).results;
  const existing=editing?(await stmt(db,'SELECT supply_id FROM jab_supply_uses WHERE user_id=? AND jab_id=?',uid,jabId).all()).results.map(row=>row.supply_id):[];
  if(ids.some(id=>!supplies.some(s=>s.id===id&&(s.active||existing.includes(id)))))
    throw new HttpError(400,'Choose an active Other supply, or keep one already used by this dose.','other_supply_active');
  // Delete only unchecked links: retained empty links never need reinserting.
  // Triggers repeat active/type checks inside the same transaction as the jab.
  return [
    // Reject a changed set instead of silently merging concurrent edits. Each
    // assertion has bounded bindings, independent of the number of supplies.
    ...(editing?[
      stmt(db,'SELECT CASE WHEN (SELECT count(*) FROM jab_supply_uses WHERE user_id=? AND jab_id=?)=? THEN 1 ELSE abs(-9223372036854775808) END',uid,jabId,existing.length),
      ...existing.map(id=>stmt(db,'SELECT CASE WHEN EXISTS(SELECT 1 FROM jab_supply_uses WHERE user_id=? AND jab_id=? AND supply_id=?) THEN 1 ELSE abs(-9223372036854775808) END',uid,jabId,id)),
    ]:[]),
    ...existing.filter(id=>!ids.includes(id)).map(id=>stmt(db,'DELETE FROM jab_supply_uses WHERE user_id=? AND jab_id=? AND supply_id=?',uid,jabId,id)),
    ...ids.filter(id=>!existing.includes(id)).map(id=>stmt(db,'INSERT INTO jab_supply_uses(user_id,jab_id,supply_id) VALUES(?,?,?)',uid,jabId,id)),
  ];
}
export async function saveWithSupplyUses(db,statements) {
  try{return await db.batch(statements);}
  catch(error){
    if(/integer overflow|Choose an active Other supply/i.test(error.message))
      throw new HttpError(409,'Other supplies changed. Reload before saving.','other_supplies_changed');
    throw error;
  }
}
