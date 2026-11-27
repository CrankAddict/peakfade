-- Preserve saved overrides while allowing four 120-character Tip lines.
CREATE TABLE phase_text_overrides_v3 (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  substance_key TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('Rising','Peak','Falling','Low')),
  now_text TEXT NOT NULL CHECK(length(now_text) <= 120),
  watch_text TEXT NOT NULL CHECK(length(watch_text) <= 123),
  tip_text TEXT NOT NULL CHECK(length(tip_text) <= 483),
  PRIMARY KEY(user_id,substance_key,phase)
);
INSERT INTO phase_text_overrides_v3 SELECT * FROM phase_text_overrides;
DROP TABLE phase_text_overrides;
ALTER TABLE phase_text_overrides_v3 RENAME TO phase_text_overrides;
