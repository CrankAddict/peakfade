export const unitLockSQL = ['jabs','plans','planned_jabs','vials'].map(table =>
  `EXISTS(SELECT 1 FROM ${table} used WHERE used.user_id=custom_medications.user_id AND used.custom_id=custom_medications.id)`).join(' OR ');

// Resolve units in the same SQLite snapshot as each returned amount.
export function unitGuards(db,user,id,unit) {
  if(!id)return [];
  return [db.prepare(`SELECT CASE WHEN EXISTS(
    SELECT 1 FROM custom_medications WHERE user_id=? AND id=? AND COALESCE(dose_unit,'mg')=?
  ) THEN 1 ELSE json('DOSE_UNIT_CHANGED') END`).bind(user,id,unit)];
}
export function unitSQL(table) {
  if(table==='plan_steps')return `COALESCE((SELECT m.dose_unit FROM plans p JOIN custom_medications m
    ON m.user_id=p.user_id AND m.id=p.custom_id WHERE p.user_id=plan_steps.user_id AND p.id=plan_steps.plan_id),'mg')`;
  if (!['jabs','plans','planned_jabs','vials'].includes(table)) return '';
  const unit=`COALESCE((SELECT m.dose_unit FROM custom_medications m WHERE m.user_id=${table}.user_id AND m.id=${table}.custom_id),'mg')`;
  return table==='vials' ? `CASE WHEN vials.type<>'Other' THEN ${unit} END` : unit;
}
export function unitColumn(table) {
  const expression=unitSQL(table);
  return expression ? ', '+expression+' AS dose_unit' : '';
}
// SQLite retains the predecessor's total_mg column. Expose an explicitly
// unit-specific total to callers, including consumers of paged JSON exports.
export function presentAmount(row) {
  if (row?.dose_unit!=='IU' || !Object.hasOwn(row,'total_mg')) return row;
  const {total_mg,...rest}=row;
  return {...rest,total_iu:total_mg};
}
