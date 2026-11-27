export const DAY_MS=86400000;
export const RETENTION_TABLES=Object.freeze(['account_retention_mail','account_retention']);
// Store the first observed use each UTC day. Retain through the END of its
// two-year anniversary day, so later same-day use can never be cut short.
// Apply the year shift BEFORE the end-of-day allowance: February 29 rolls to
// March 1, then the allowance protects even a late-night leap-day action.
export function inactiveAfter(at) {
  const date=new Date(Math.floor(at/DAY_MS)*DAY_MS);
  date.setUTCFullYear(date.getUTCFullYear()+2);
  return +date+DAY_MS;
}
export function activityStatement(db,at,predicate,...args) {
  const after=inactiveAfter(at);
  return db.prepare(`UPDATE users SET last_active_at=?,inactive_after=?,retention_check_at=?
    WHERE (${predicate}) AND (last_active_at IS NULL OR last_active_at<?)`)
    .bind(at,after,after-30*DAY_MS,...args,Math.floor(at/DAY_MS)*DAY_MS);
}
export async function recordActivity(db,uid,at) {
  await activityStatement(db,at,'user_id=?',uid).run();
}
