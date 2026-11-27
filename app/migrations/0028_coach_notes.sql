-- Additive, app-only note storage. No existing rows or columns are rewritten.
CREATE TABLE coach_notes (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL,
  original_date TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 200),
  event_id TEXT NOT NULL,
  PRIMARY KEY(user_id,plan_id,original_date),
  FOREIGN KEY(user_id,plan_id) REFERENCES plans(user_id,id) ON DELETE CASCADE
);
ALTER TABLE coach_change_events ADD COLUMN note_changed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE coach_change_events ADD COLUMN note_before TEXT;
ALTER TABLE coach_change_events ADD COLUMN note_after TEXT;
ALTER TABLE coach_change_events ADD COLUMN note_values_expire_at INTEGER;
CREATE INDEX coach_note_values_expiry ON coach_change_events(note_values_expire_at)
  WHERE note_values_expire_at IS NOT NULL AND (note_before IS NOT NULL OR note_after IS NOT NULL);
