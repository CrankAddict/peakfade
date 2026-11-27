-- Additive only. The matching Worker records activation after this migration;
-- migration time and historical timestamps never start the deletion clock.
ALTER TABLE users ADD COLUMN last_active_at INTEGER;
ALTER TABLE users ADD COLUMN inactive_after INTEGER;
ALTER TABLE users ADD COLUMN retention_check_at INTEGER;
CREATE INDEX users_retention_due ON users(retention_check_at,user_id);
CREATE TABLE retention_release (
  id INTEGER PRIMARY KEY CHECK(id=1),
  activated_at INTEGER
);
INSERT INTO retention_release(id) VALUES(1);
CREATE TABLE account_retention (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  cycle_id TEXT NOT NULL,
  deletion_at INTEGER NOT NULL,
  stage INTEGER NOT NULL CHECK(stage IN (30,7,0)),
  lease TEXT,
  lease_until INTEGER
);
CREATE TABLE account_retention_mail (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  stage INTEGER NOT NULL CHECK(stage IN (30,7)),
  recipient TEXT NOT NULL CHECK(recipient IN ('primary','backup')),
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','claimed','sent','failed','unknown')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3),
  claim TEXT,
  attempted_at INTEGER,
  retry_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id,stage,recipient)
);
-- Activity and cancellation are one transaction, including recovery links.
CREATE TRIGGER account_retention_activity AFTER UPDATE OF last_active_at ON users
WHEN NEW.last_active_at IS NOT OLD.last_active_at
BEGIN
  DELETE FROM account_retention_mail WHERE user_id=NEW.user_id;
  DELETE FROM account_retention WHERE user_id=NEW.user_id;
END;
