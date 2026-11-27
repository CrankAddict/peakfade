-- Apply once after 0013 through the D1 migration manager, without client BEGIN/COMMIT.
-- Rehearse on scratch D1 and retain a verified restore point first (DEPLOY.md).
PRAGMA defer_foreign_keys = ON;
DROP TRIGGER vial_jab_insert;
DROP TRIGGER vial_jab_update;
DROP TRIGGER vial_history_update;
DROP TRIGGER vial_history_delete;

CREATE TABLE vials_next (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('Vial','Pen','Pack','Other')), name TEXT NOT NULL DEFAULT '' CHECK(length(name)<=80),
  brand_id TEXT REFERENCES brands(id), custom_id TEXT,
  total_mg REAL, total_ml REAL,
  first_used_override TEXT, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  tablets_per_pack INTEGER, mg_per_tablet REAL, pieces INTEGER,
  PRIMARY KEY(user_id,id),
  FOREIGN KEY(user_id,custom_id) REFERENCES custom_medications(user_id,id),
  CHECK((type='Other' AND length(trim(name))>0 AND brand_id IS NULL AND custom_id IS NULL AND
    total_mg IS NULL AND total_ml IS NULL AND tablets_per_pack IS NULL AND mg_per_tablet IS NULL AND
    pieces IS NOT NULL AND typeof(pieces)='integer' AND pieces BETWEEN 0 AND 100000) OR
    (type IN ('Vial','Pen','Pack') AND pieces IS NULL AND
     (brand_id IS NOT NULL)!=(custom_id IS NOT NULL) AND
     total_mg IS NOT NULL AND total_mg>0 AND total_mg<=100000 AND
     ((type='Pack' AND total_ml IS NULL AND tablets_per_pack IS NOT NULL AND
       typeof(tablets_per_pack)='integer' AND tablets_per_pack BETWEEN 1 AND 100000 AND
       mg_per_tablet IS NOT NULL AND mg_per_tablet>0 AND total_mg=tablets_per_pack*mg_per_tablet) OR
      (type IN ('Vial','Pen') AND total_ml IS NOT NULL AND total_ml>0 AND total_ml<=1000 AND
       tablets_per_pack IS NULL AND mg_per_tablet IS NULL))))
);
INSERT INTO vials_next(user_id,id,type,name,brand_id,custom_id,total_mg,total_ml,first_used_override,active,tablets_per_pack,mg_per_tablet)
  SELECT user_id,id,type,name,brand_id,custom_id,total_mg,total_ml,first_used_override,active,tablets_per_pack,mg_per_tablet FROM vials;
DROP TABLE vials;
ALTER TABLE vials_next RENAME TO vials;

-- The 0012 medicine checks retain their meaning; Other cannot be a medicine link.
CREATE TRIGGER vial_jab_insert BEFORE INSERT ON jabs WHEN NEW.vial_id IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM vials WHERE user_id=NEW.user_id AND id=NEW.vial_id AND type!='Other' AND brand_id IS NEW.brand_id AND custom_id IS NEW.custom_id) THEN RAISE(ABORT,'Vial ownership or medication mismatch') END;
END;
CREATE TRIGGER vial_jab_update BEFORE UPDATE ON jabs WHEN NEW.vial_id IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM vials WHERE user_id=NEW.user_id AND id=NEW.vial_id AND type!='Other' AND brand_id IS NEW.brand_id AND custom_id IS NEW.custom_id) THEN RAISE(ABORT,'Vial ownership or medication mismatch') END;
END;
CREATE TRIGGER vial_history_update BEFORE UPDATE ON vials BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM jabs WHERE user_id=OLD.user_id AND vial_id=OLD.id AND (user_id IS NOT NEW.user_id OR vial_id IS NOT NEW.id OR brand_id IS NOT NEW.brand_id OR custom_id IS NOT NEW.custom_id)) THEN RAISE(ABORT,'Vial is used in history') END;
END;
CREATE TRIGGER vial_history_delete BEFORE DELETE ON vials BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM jabs WHERE user_id=OLD.user_id AND vial_id=OLD.id) THEN RAISE(ABORT,'Vial is used in history') END;
END;

CREATE TABLE jab_supply_uses (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  jab_id TEXT NOT NULL, supply_id TEXT NOT NULL,
  PRIMARY KEY(user_id,jab_id,supply_id),
  FOREIGN KEY(user_id,jab_id) REFERENCES jabs(user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(user_id,supply_id) REFERENCES vials(user_id,id)
);
CREATE INDEX jab_supply_uses_supply ON jab_supply_uses(user_id,supply_id);
CREATE TRIGGER other_use_insert BEFORE INSERT ON jab_supply_uses BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM vials WHERE user_id=NEW.user_id AND id=NEW.supply_id AND type='Other' AND active=1) THEN RAISE(ABORT,'Choose an active Other supply') END;
END;
CREATE TRIGGER other_use_update BEFORE UPDATE ON jab_supply_uses BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM vials WHERE user_id=NEW.user_id AND id=NEW.supply_id AND type='Other' AND
    (active=1 OR (NEW.user_id=OLD.user_id AND NEW.jab_id=OLD.jab_id AND NEW.supply_id=OLD.supply_id))) THEN RAISE(ABORT,'Choose an active Other supply') END;
END;
CREATE TRIGGER other_history_update BEFORE UPDATE ON vials BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM jab_supply_uses WHERE user_id=OLD.user_id AND supply_id=OLD.id) AND
    (NEW.user_id!=OLD.user_id OR NEW.id!=OLD.id OR NEW.type!='Other') THEN RAISE(ABORT,'Other supply is used in history') END;
END;
CREATE TRIGGER other_history_delete BEFORE DELETE ON vials BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM jab_supply_uses WHERE user_id=OLD.user_id AND supply_id=OLD.id) THEN RAISE(ABORT,'Other supply is used in history') END;
END;

CREATE TABLE supplies_other_fk_check (violations INTEGER NOT NULL CHECK(violations=0));
INSERT INTO supplies_other_fk_check SELECT count(*) FROM pragma_foreign_key_check;
DROP TABLE supplies_other_fk_check;
PRAGMA defer_foreign_keys = OFF;
