export const REMINDER_LOG_DAYS=90;
export const REMINDER_LOG_CLEANUP_ROWS=100;
export const REMINDER_LOG_CLEANUP_BUDGET=1;
export async function cleanupReminderLog(db,at) {
  const cutoff=at-REMINDER_LOG_DAYS*86400000;
  // Expiry is later than the send window. A recent claim also keeps its daily
  // coach guard. Pending work is never selected, including an old backlog.
  const expired=`SELECT rowid FROM reminder_deliveries INDEXED BY reminder_deliveries_retention
    WHERE state<>'pending' AND expires_at<? AND (claimed_at IS NULL OR claimed_at<?)
    ORDER BY expires_at,user_id,event_key,target LIMIT ?`;
  const args=[cutoff,cutoff,REMINDER_LOG_CLEANUP_ROWS];
  // One atomic, bounded batch: save only keys that can recur after a plan move
  // before discarding delivery details. Coach days cannot recur after 90 days;
  // supply first-use markers live independently in reminder_supply_starts.
  const result=await db.batch([
    db.prepare(`INSERT OR IGNORE INTO reminder_delivery_keys(user_id,event_key,target)
      SELECT user_id,event_key,target FROM reminder_deliveries WHERE rowid IN (${expired}) AND kind IN ('reminder','again')`).bind(...args),
    db.prepare(`DELETE FROM reminder_deliveries WHERE rowid IN (${expired})`).bind(...args),
  ]);
  return {deleted:result[1].meta.changes,budget_used:REMINDER_LOG_CLEANUP_BUDGET};
}
