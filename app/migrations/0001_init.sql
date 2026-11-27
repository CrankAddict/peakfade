PRAGMA foreign_keys = ON;
CREATE TABLE users (
  user_id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE settings (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  timezone TEXT NOT NULL DEFAULT 'UTC', time_format TEXT NOT NULL DEFAULT '24' CHECK(time_format IN ('24','12')),
  reminder_email INTEGER NOT NULL DEFAULT 0 CHECK(reminder_email IN (0,1)), reminder_lead_minutes INTEGER NOT NULL DEFAULT 60 CHECK(reminder_lead_minutes >= 0)
);
-- Global reference rows are the only tables without user_id.
CREATE TABLE substances (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, half_life REAL NOT NULL CHECK(half_life > 0),
  tmax REAL NOT NULL CHECK(tmax > 0 AND tmax < half_life / 0.6931471805599453),
  bioavailability REAL NOT NULL CHECK(bioavailability > 0 AND bioavailability <= 1), source TEXT NOT NULL, source_url TEXT NOT NULL, warning TEXT NOT NULL DEFAULT ''
);
INSERT INTO substances VALUES
('semaglutide','Semaglutide',168,48,0.89,'Ozempic US PI FDA 209637s025 (2025), section 12.3; Wegovy US PI. Peak 1-3 days; use 48 h.','https://www.accessdata.fda.gov/drugsatfda_docs/label/2025/209637s025lbl.pdf',''),
('tirzepatide','Tirzepatide',120,24,0.8,'Mounjaro US PI section 12.3; Zepbound US PI median peak 24 h (8-72 h). Half-life about 5 days; Zepbound 5-6 days.','https://pi.lilly.com/us/mounjaro-uspi.pdf',''),
('retatrutide','Retatrutide',144,24,1,'Urva S et al. Lancet 2022;400:1869-81. PMID 36354040. Half-life approximately 6 days.','https://pubmed.ncbi.nlm.nih.gov/36354040/','Investigational. Peak 24 h and F 100% are unverified assumptions.');
CREATE TABLE brands (id TEXT PRIMARY KEY, substance_id TEXT NOT NULL REFERENCES substances(id), name TEXT NOT NULL, strengths TEXT NOT NULL, UNIQUE(id,substance_id));
INSERT INTO brands VALUES
('ozempic','semaglutide','Ozempic','[0.25,0.5,1,2]'),('wegovy','semaglutide','Wegovy','[0.25,0.5,1,1.7,2.4,7.2]'),
('mounjaro','tirzepatide','Mounjaro','[2.5,5,7.5,10,12.5,15]'),('zepbound','tirzepatide','Zepbound','[2.5,5,7.5,10,12.5,15]'),
('semaglutide','semaglutide','Semaglutide','[0.25,0.5,1,1.7,2,2.4]'),('tirzepatide','tirzepatide','Tirzepatide','[2.5,5,7.5,10,12.5,15]'),('retatrutide','retatrutide','Retatrutide','[1,2,4,8,12]');
CREATE TABLE pk_overrides (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, substance_id TEXT NOT NULL REFERENCES substances(id),
  half_life REAL NOT NULL CHECK(half_life > 0), tmax REAL NOT NULL CHECK(tmax > 0 AND tmax < half_life / 0.6931471805599453),
  bioavailability REAL NOT NULL CHECK(bioavailability > 0 AND bioavailability <= 1), PRIMARY KEY(user_id,substance_id)
);
CREATE TABLE custom_medications (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL, name TEXT NOT NULL,
  half_life REAL NOT NULL CHECK(half_life > 0), tmax REAL NOT NULL CHECK(tmax > 0 AND tmax < half_life / 0.6931471805599453),
  bioavailability REAL NOT NULL DEFAULT 1 CHECK(bioavailability > 0 AND bioavailability <= 1), PRIMARY KEY(user_id,id)
);
CREATE TABLE sites (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL, name TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position >= 0), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), PRIMARY KEY(user_id,id)
);
CREATE TABLE jabs (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL,
  occurred_at TEXT NOT NULL, substance_id TEXT REFERENCES substances(id), brand_id TEXT, custom_id TEXT,
  dose REAL NOT NULL CHECK(dose > 0), site_id TEXT NOT NULL, pain TEXT CHECK(pain IN ('No pain','Mild','Moderate','Distressing','Severe','Unbearable')),
  notes TEXT NOT NULL DEFAULT '' CHECK(length(notes) <= 500), source TEXT NOT NULL DEFAULT 'manual',
  PRIMARY KEY(user_id,id), CHECK((substance_id IS NOT NULL) != (custom_id IS NOT NULL)),
  FOREIGN KEY(brand_id,substance_id) REFERENCES brands(id,substance_id),
  FOREIGN KEY(user_id,custom_id) REFERENCES custom_medications(user_id,id), FOREIGN KEY(user_id,site_id) REFERENCES sites(user_id,id)
);
CREATE INDEX jabs_user_time ON jabs(user_id,occurred_at);
CREATE TABLE plans (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL, substance_id TEXT REFERENCES substances(id), custom_id TEXT,
  rule TEXT NOT NULL CHECK(rule IN ('interval','weekdays','single')), interval_days INTEGER CHECK(interval_days > 0),
  local_time TEXT NOT NULL, timezone TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT,
  dose REAL NOT NULL CHECK(dose > 0), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), replaces_id TEXT,
  PRIMARY KEY(user_id,id), CHECK((substance_id IS NOT NULL) != (custom_id IS NOT NULL)),
  CHECK(rule != 'interval' OR interval_days IS NOT NULL),
  FOREIGN KEY(user_id,custom_id) REFERENCES custom_medications(user_id,id), FOREIGN KEY(user_id,replaces_id) REFERENCES plans(user_id,id)
);
CREATE TABLE plan_weekdays (
  user_id TEXT NOT NULL, plan_id TEXT NOT NULL, weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6), local_time TEXT NOT NULL,
  PRIMARY KEY(user_id,plan_id,weekday), FOREIGN KEY(user_id,plan_id) REFERENCES plans(user_id,id) ON DELETE CASCADE
);
CREATE TABLE plan_steps (
  user_id TEXT NOT NULL, plan_id TEXT NOT NULL, from_date TEXT NOT NULL, dose REAL NOT NULL CHECK(dose > 0),
  PRIMARY KEY(user_id,plan_id,from_date), FOREIGN KEY(user_id,plan_id) REFERENCES plans(user_id,id) ON DELETE CASCADE
);
CREATE TABLE planned_jabs (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL, plan_id TEXT,
  original_at TEXT NOT NULL, scheduled_at TEXT NOT NULL, substance_id TEXT REFERENCES substances(id), custom_id TEXT,
  dose REAL NOT NULL CHECK(dose > 0), status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','skipped','done','replaced')), logged_jab_id TEXT,
  PRIMARY KEY(user_id,id), UNIQUE(user_id,plan_id,original_at), CHECK((substance_id IS NOT NULL) != (custom_id IS NOT NULL)),
  FOREIGN KEY(user_id,plan_id) REFERENCES plans(user_id,id), FOREIGN KEY(user_id,custom_id) REFERENCES custom_medications(user_id,id),
  FOREIGN KEY(user_id,logged_jab_id) REFERENCES jabs(user_id,id)
);
CREATE TABLE weights (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL, occurred_at TEXT NOT NULL,
  kg REAL NOT NULL CHECK(kg > 0), source TEXT NOT NULL DEFAULT 'manual', source_id TEXT, notes TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(user_id,id), UNIQUE(user_id,source,source_id)
);
CREATE TABLE side_effects (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL, occurred_at TEXT NOT NULL,
  type TEXT NOT NULL, severity INTEGER NOT NULL CHECK(severity BETWEEN 1 AND 5), notes TEXT NOT NULL DEFAULT '' CHECK(length(notes) <= 500),
  PRIMARY KEY(user_id,id)
);
