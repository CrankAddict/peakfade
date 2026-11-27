-- Retain 0001-0003 and all logged history. Plans become immutable revisions.
ALTER TABLE plans ADD COLUMN brand_id TEXT REFERENCES brands(id);
ALTER TABLE plans ADD COLUMN max_count INTEGER CHECK(max_count BETWEEN 1 AND 10000);
ALTER TABLE plans ADD COLUMN fold TEXT NOT NULL DEFAULT 'earlier' CHECK(fold IN ('earlier','later'));
ALTER TABLE plans ADD COLUMN valid_from_at TEXT;
ALTER TABLE plans ADD COLUMN valid_until_at TEXT;
CREATE UNIQUE INDEX plan_one_successor ON plans(user_id,replaces_id) WHERE replaces_id IS NOT NULL;
CREATE TABLE plan_dates (
  user_id TEXT NOT NULL, plan_id TEXT NOT NULL, local_date TEXT NOT NULL,
  PRIMARY KEY(user_id,plan_id,local_date),
  FOREIGN KEY(user_id,plan_id) REFERENCES plans(user_id,id) ON DELETE CASCADE
);
CREATE TABLE occurrence_overrides (
  user_id TEXT NOT NULL, plan_id TEXT NOT NULL, original_date TEXT NOT NULL,
  scheduled_at TEXT, status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','skipped','done')),
  logged_jab_id TEXT, PRIMARY KEY(user_id,plan_id,original_date),
  UNIQUE(user_id,logged_jab_id),
  CHECK((status = 'done') = (logged_jab_id IS NOT NULL)),
  FOREIGN KEY(user_id,plan_id) REFERENCES plans(user_id,id),
  FOREIGN KEY(user_id,logged_jab_id) REFERENCES jabs(user_id,id)
);
CREATE TRIGGER unlink_deleted_jab AFTER DELETE ON jabs BEGIN
  UPDATE occurrence_overrides SET status='planned',logged_jab_id=NULL
    WHERE user_id=OLD.user_id AND logged_jab_id=OLD.id;
END;
CREATE TRIGGER prevent_double_log BEFORE UPDATE ON occurrence_overrides
WHEN OLD.status='done' AND (NEW.logged_jab_id IS NOT NULL OR EXISTS(
  SELECT 1 FROM jabs WHERE user_id=OLD.user_id AND id=OLD.logged_jab_id
)) BEGIN
  SELECT RAISE(ABORT,'Occurrence already linked');
END;
CREATE TABLE phase_text_overrides (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  substance_key TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('Rising','Peak','Falling','Low')),
  now_text TEXT NOT NULL CHECK(length(now_text) <= 120),
  watch_text TEXT NOT NULL CHECK(length(watch_text) <= 120),
  tip_text TEXT NOT NULL CHECK(length(tip_text) <= 120),
  PRIMARY KEY(user_id,substance_key,phase)
);
