-- Preserve both legacy tables verbatim. Their update times are metadata, never
-- observation times. One copied check-in represents the union of owned dates.
CREATE TABLE check_ins (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  occurred_at TEXT,
  timezone TEXT NOT NULL,
  local_date TEXT NOT NULL,
  feeling TEXT CHECK(feeling IN ('Good','OK','Poor') OR feeling IS NULL),
  hunger TEXT CHECK(hunger IN ('none','some','strong') OR hunger IS NULL),
  cravings TEXT CHECK(cravings IN ('none','some','strong') OR cravings IS NULL),
  readiness TEXT CHECK(readiness IN ('low','ok','high') OR readiness IS NULL),
  time_not_set INTEGER NOT NULL CHECK(time_not_set IN (0,1)),
  first_saved_at TEXT,
  quick INTEGER NOT NULL DEFAULT 0 CHECK(quick IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id,id),
  CHECK(feeling IS NOT NULL OR hunger IS NOT NULL OR cravings IS NOT NULL OR readiness IS NOT NULL),
  CHECK((time_not_set=1 AND occurred_at IS NULL) OR (time_not_set=0 AND occurred_at IS NOT NULL)),
  CHECK(quick=0 OR (time_not_set=0 AND first_saved_at IS NOT NULL))
);
CREATE INDEX check_ins_time ON check_ins(user_id,occurred_at,local_date);
INSERT INTO check_ins(user_id,id,occurred_at,timezone,local_date,feeling,hunger,cravings,readiness,time_not_set,first_saved_at,quick,created_at,updated_at)
SELECT d.user_id,'legacy:'||d.local_date,NULL,coalesce(f.timezone,a.timezone),d.local_date,
       f.feeling,a.hunger,a.cravings,NULL,1,NULL,0,
       min(coalesce(f.updated_at,a.updated_at),coalesce(a.updated_at,f.updated_at)),
       max(coalesce(f.updated_at,a.updated_at),coalesce(a.updated_at,f.updated_at))
FROM (SELECT user_id,local_date FROM feelings UNION SELECT user_id,local_date FROM daily_appetite) d
LEFT JOIN feelings f ON f.user_id=d.user_id AND f.local_date=d.local_date
LEFT JOIN daily_appetite a ON a.user_id=d.user_id AND a.local_date=d.local_date;

-- Value-free save receipts survive individual deletion, so retrying an
-- acknowledged or uncertain save cannot recreate a deleted check-in.
CREATE TABLE check_in_saves (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  check_in_id TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0 CHECK(completed IN (0,1)),
  deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
  created_at TEXT NOT NULL,
  PRIMARY KEY(user_id,id)
);
