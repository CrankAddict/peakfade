-- early-dose-1: the answer "No, keep the planned dose" to "Did you take it early?". Additive: one new table and its index;
-- no existing table, row or trigger changes, and the Worker before this one (dose-enable-1) never reads it.
-- A row says that this logged dose, at the time it had then (jab_at), was not this planned dose: the plan revision that
-- held it and its original date. A dose given another time is asked about again. Deleting the dose, the plan or the
-- account removes the row with it, also under the older Worker. expires_at (ms) is a week after the planned time; the
-- every-minute cleanup then removes the row (server/audit-retention.js).
CREATE TABLE kept_doses (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  jab_id TEXT NOT NULL,
  jab_at TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  original_date TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,jab_id,plan_id,original_date),
  FOREIGN KEY(user_id,jab_id) REFERENCES jabs(user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(user_id,plan_id) REFERENCES plans(user_id,id) ON DELETE CASCADE
);
CREATE INDEX kept_doses_expiry ON kept_doses(expires_at);
