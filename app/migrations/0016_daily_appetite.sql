-- Daily ratings are independent of timed logs. No existing values are rewritten.
CREATE TABLE daily_appetite (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  local_date TEXT NOT NULL,
  hunger TEXT CHECK(hunger IN ('none','some','strong') OR hunger IS NULL),
  cravings TEXT CHECK(cravings IN ('none','some','strong') OR cravings IS NULL),
  timezone TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id,local_date),
  CHECK(hunger IS NOT NULL OR cravings IS NOT NULL)
);

-- NULL leaves historical messages untouched. Claim once before the copy attempt.
ALTER TABLE support_messages ADD COLUMN copy_state TEXT
  CHECK(copy_state IN ('attempted','sent','failed') OR copy_state IS NULL);
