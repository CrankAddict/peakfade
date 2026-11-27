-- Apply once through the D1 migration manager after 0011; no client BEGIN/COMMIT.
-- Mandatory scratch D1 rehearsal and assertion fallback are in DEPLOY.md.
-- Keep foreign keys enabled; defer checks while replacing parent tables.
PRAGMA defer_foreign_keys = ON;

ALTER TABLE substances ADD COLUMN route TEXT NOT NULL DEFAULT 'Injection' CHECK(route IN ('Injection','By mouth'));
ALTER TABLE brands ADD COLUMN route TEXT NOT NULL DEFAULT 'Injection' CHECK(route IN ('Injection','By mouth'));
INSERT INTO substances(id,name,half_life,tmax,bioavailability,source,source_url,warning,route) VALUES
('semaglutide-oral','Oral semaglutide',168,1,0.015,'Wegovy tablets US PI 12.3, DailyMed, published 30 Jun 2026: half-life about 1 week, peak 1 h, F about 1–2%. Rybelsus/Ozempic tablets US PI 12.3, published 19 Aug 2026: 1.5/4/9 mg tablets, peak about 1 h, F about 1–2%. Model uses 168 h, 1 h and F 1.5%. Checked 12 Nov 2026. US labels verified; EMA PDFs unavailable (HTTP 429), no EU verification.','https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=ee06186f-2aa3-4990-a760-757579d8f77b','A pill''s level estimate is less certain, because how much is absorbed varies from dose to dose.','By mouth'),
('semaglutide-oral-3-7-14','Oral semaglutide (3/7/14 mg tablets)',168,1,0.007,'Rybelsus/Ozempic tablets US PI 12.3, DailyMed, published 19 Aug 2026: half-life about 1 week, peak about 1 h, F about 0.4–1% for 3/7/14 mg tablets. Similar exposure to 1.5/4/9 mg tablets requires separate F. Model uses 168 h, 1 h and F 0.7%. Checked 12 Nov 2026. US label verified; EMA PDFs unavailable (HTTP 429), no EU verification.','https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=27f15fac-7d98-4114-a2ec-92494a91da98','A pill''s level estimate is less certain, because how much is absorbed varies from dose to dose.','By mouth'),
('orforglipron','Orforglipron',39,6,0.77,'Foundayo US PI 12.3, DailyMed, published 13 Aug 2026: elimination half-life about 29–49 h, peak 4–8 h, geometric mean absolute F 77% at 0.8 mg. Model uses 39 h, 6 h and F 77%. Checked 12 Nov 2026. US label verified; no EU verification.','https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=8ac446c5-feba-474f-a103-23facb9b5c62','A pill''s level estimate is less certain, because how much is absorbed varies from dose to dose.','By mouth');
INSERT INTO brands(id,substance_id,name,route) VALUES
('semaglutide-oral','semaglutide-oral','Oral semaglutide','By mouth'),
('orforglipron','orforglipron','Orforglipron','By mouth'),
('wegovy-tablet','semaglutide-oral','Wegovy tablet','By mouth'),
('rybelsus','semaglutide-oral','Rybelsus 1.5/4/9 mg','By mouth'),
('rybelsus-3-7-14','semaglutide-oral-3-7-14','Rybelsus 3/7/14 mg','By mouth'),
('foundayo','orforglipron','Foundayo','By mouth');

CREATE TABLE custom_medications_next (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL, name TEXT NOT NULL,
  half_life REAL, tmax REAL, bioavailability REAL,
  route TEXT NOT NULL DEFAULT 'Injection' CHECK(route IN ('Injection','By mouth')),
  PRIMARY KEY(user_id,id),
  CHECK((half_life IS NULL AND tmax IS NULL AND bioavailability IS NULL) OR
    (half_life IS NOT NULL AND tmax IS NOT NULL AND bioavailability IS NOT NULL AND
     half_life>0 AND tmax>0 AND tmax<half_life/0.6931471805599453 AND bioavailability>0 AND bioavailability<=1))
);
INSERT INTO custom_medications_next(user_id,id,name,half_life,tmax,bioavailability)
  SELECT user_id,id,name,half_life,tmax,bioavailability FROM custom_medications;
DROP TABLE custom_medications;
ALTER TABLE custom_medications_next RENAME TO custom_medications;

-- Temporarily remove triggers whose SQL references tables being rebuilt.
DROP TRIGGER unlink_deleted_jab;
DROP TRIGGER prevent_double_log;
DROP TRIGGER vial_jab_insert;
DROP TRIGGER vial_jab_update;
DROP TRIGGER vial_history_update;
DROP TRIGGER vial_history_delete;
CREATE TABLE jabs_next (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL,
  occurred_at TEXT NOT NULL, substance_id TEXT REFERENCES substances(id), brand_id TEXT, custom_id TEXT,
  dose REAL NOT NULL CHECK(dose>0), site_id TEXT,
  notes TEXT NOT NULL DEFAULT '' CHECK(length(notes)<=500), source TEXT NOT NULL DEFAULT 'manual',
  vial_id TEXT, pain TEXT CHECK(pain IN ('None','Mild','Moderate','Severe')), timezone TEXT,
  PRIMARY KEY(user_id,id), CHECK((substance_id IS NOT NULL)!=(custom_id IS NOT NULL)),
  FOREIGN KEY(brand_id,substance_id) REFERENCES brands(id,substance_id),
  FOREIGN KEY(user_id,custom_id) REFERENCES custom_medications(user_id,id),
  FOREIGN KEY(user_id,site_id) REFERENCES sites(user_id,id)
);
INSERT INTO jabs_next SELECT user_id,id,occurred_at,substance_id,brand_id,custom_id,dose,site_id,notes,source,vial_id,pain,timezone FROM jabs;
DROP TABLE jabs;
ALTER TABLE jabs_next RENAME TO jabs;
CREATE INDEX jabs_user_time ON jabs(user_id,occurred_at);
CREATE INDEX jabs_user_vial ON jabs(user_id,vial_id);

CREATE TABLE vials_next (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('Vial','Pen','Pack')), name TEXT NOT NULL DEFAULT '' CHECK(length(name)<=80),
  brand_id TEXT REFERENCES brands(id), custom_id TEXT,
  total_mg REAL NOT NULL CHECK(total_mg>0 AND total_mg<=100000), total_ml REAL,
  first_used_override TEXT, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  tablets_per_pack INTEGER, mg_per_tablet REAL,
  PRIMARY KEY(user_id,id), CHECK((brand_id IS NOT NULL)!=(custom_id IS NOT NULL)),
  FOREIGN KEY(user_id,custom_id) REFERENCES custom_medications(user_id,id),
  CHECK((type='Pack' AND total_ml IS NULL AND tablets_per_pack IS NOT NULL AND
    typeof(tablets_per_pack)='integer' AND tablets_per_pack BETWEEN 1 AND 100000 AND
    mg_per_tablet IS NOT NULL AND mg_per_tablet>0 AND total_mg=tablets_per_pack*mg_per_tablet) OR
    (type IN ('Vial','Pen') AND total_ml IS NOT NULL AND total_ml>0 AND total_ml<=1000 AND
     tablets_per_pack IS NULL AND mg_per_tablet IS NULL))
);
INSERT INTO vials_next(user_id,id,type,name,brand_id,custom_id,total_mg,total_ml,first_used_override,active)
  SELECT user_id,id,type,name,brand_id,custom_id,total_mg,total_ml,first_used_override,active FROM vials;
DROP TABLE vials;
ALTER TABLE vials_next RENAME TO vials;

-- Oral Add jab plans also retain notes, with no site.
CREATE TABLE plan_jab_details_next (
  user_id TEXT NOT NULL, plan_id TEXT NOT NULL, site_id TEXT,
  notes TEXT NOT NULL DEFAULT '' CHECK(length(notes)<=500), PRIMARY KEY(user_id,plan_id),
  FOREIGN KEY(user_id,plan_id) REFERENCES plans(user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(user_id,site_id) REFERENCES sites(user_id,id)
);
INSERT INTO plan_jab_details_next SELECT user_id,plan_id,site_id,notes FROM plan_jab_details;
DROP TABLE plan_jab_details;
ALTER TABLE plan_jab_details_next RENAME TO plan_jab_details;

CREATE TRIGGER unlink_deleted_jab AFTER DELETE ON jabs BEGIN
  UPDATE occurrence_overrides SET status='planned',logged_jab_id=NULL WHERE user_id=OLD.user_id AND logged_jab_id=OLD.id;
END;
CREATE TRIGGER prevent_double_log BEFORE UPDATE ON occurrence_overrides
WHEN OLD.status='done' AND (NEW.logged_jab_id IS NOT NULL OR EXISTS(
  SELECT 1 FROM jabs WHERE user_id=OLD.user_id AND id=OLD.logged_jab_id
)) BEGIN SELECT RAISE(ABORT,'Occurrence already linked'); END;
CREATE TRIGGER vial_jab_insert BEFORE INSERT ON jabs WHEN NEW.vial_id IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM vials WHERE user_id=NEW.user_id AND id=NEW.vial_id AND brand_id IS NEW.brand_id AND custom_id IS NEW.custom_id) THEN RAISE(ABORT,'Vial ownership or medication mismatch') END;
END;
CREATE TRIGGER vial_jab_update BEFORE UPDATE ON jabs WHEN NEW.vial_id IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM vials WHERE user_id=NEW.user_id AND id=NEW.vial_id AND brand_id IS NEW.brand_id AND custom_id IS NEW.custom_id) THEN RAISE(ABORT,'Vial ownership or medication mismatch') END;
END;
CREATE TRIGGER vial_history_update BEFORE UPDATE ON vials BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM jabs WHERE user_id=OLD.user_id AND vial_id=OLD.id AND (user_id IS NOT NEW.user_id OR vial_id IS NOT NEW.id OR brand_id IS NOT NEW.brand_id OR custom_id IS NOT NEW.custom_id)) THEN RAISE(ABORT,'Vial is used in history') END;
END;
CREATE TRIGGER vial_history_delete BEFORE DELETE ON vials BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM jabs WHERE user_id=OLD.user_id AND vial_id=OLD.id) THEN RAISE(ABORT,'Vial is used in history') END;
END;
CREATE TRIGGER jab_route_insert BEFORE INSERT ON jabs BEGIN
  SELECT CASE WHEN (COALESCE((SELECT route FROM brands WHERE id=NEW.brand_id),(SELECT route FROM custom_medications WHERE user_id=NEW.user_id AND id=NEW.custom_id),(SELECT route FROM substances WHERE id=NEW.substance_id))='By mouth') != (NEW.site_id IS NULL) THEN RAISE(ABORT,'Site does not match medication route') END;
END;
CREATE TRIGGER jab_route_update BEFORE UPDATE ON jabs BEGIN
  SELECT CASE WHEN (COALESCE((SELECT route FROM brands WHERE id=NEW.brand_id),(SELECT route FROM custom_medications WHERE user_id=NEW.user_id AND id=NEW.custom_id),(SELECT route FROM substances WHERE id=NEW.substance_id))='By mouth') != (NEW.site_id IS NULL) THEN RAISE(ABORT,'Site does not match medication route') END;
END;
CREATE TRIGGER custom_route_history BEFORE UPDATE OF route ON custom_medications
WHEN NEW.route!=OLD.route BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM jabs WHERE user_id=OLD.user_id AND custom_id=OLD.id) OR EXISTS(SELECT 1 FROM plans WHERE user_id=OLD.user_id AND custom_id=OLD.id) OR EXISTS(SELECT 1 FROM planned_jabs WHERE user_id=OLD.user_id AND custom_id=OLD.id) THEN RAISE(ABORT,'Medication route is used in history or plans') END;
END;

-- Replacing a referenced parent can leave SQLite's deferred counter set even
-- after the new table restores every key. Assert the actual final references
-- before clearing that counter. A violation aborts the migration transaction.
CREATE TABLE oral_usage_fk_check (violations INTEGER NOT NULL CHECK(violations=0));
INSERT INTO oral_usage_fk_check SELECT count(*) FROM pragma_foreign_key_check;
DROP TABLE oral_usage_fk_check;
PRAGMA defer_foreign_keys = OFF;
