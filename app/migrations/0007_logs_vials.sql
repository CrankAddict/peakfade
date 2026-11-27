ALTER TABLE settings ADD COLUMN weight_unit TEXT NOT NULL DEFAULT 'kg' CHECK(weight_unit IN ('kg','lb'));
ALTER TABLE weights ADD COLUMN date_only INTEGER NOT NULL DEFAULT 0 CHECK(date_only IN (0,1));
ALTER TABLE weights ADD COLUMN entry_date TEXT;
ALTER TABLE weights ADD COLUMN entry_timezone TEXT;
CREATE TABLE effect_types (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  builtin INTEGER NOT NULL DEFAULT 0 CHECK(builtin IN (0,1)), PRIMARY KEY(user_id,id)
);
ALTER TABLE side_effects ADD COLUMN effect_id TEXT;
CREATE TRIGGER effect_owner_insert BEFORE INSERT ON side_effects WHEN NEW.effect_id IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM effect_types WHERE user_id=NEW.user_id AND id=NEW.effect_id) THEN RAISE(ABORT,'Effect ownership mismatch') END;
END;
CREATE TRIGGER effect_owner_update BEFORE UPDATE ON side_effects WHEN NEW.effect_id IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM effect_types WHERE user_id=NEW.user_id AND id=NEW.effect_id) THEN RAISE(ABORT,'Effect ownership mismatch') END;
END;
CREATE TABLE vials (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE, id TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('Vial','Pen')), name TEXT NOT NULL DEFAULT '' CHECK(length(name)<=80),
  brand_id TEXT REFERENCES brands(id), custom_id TEXT,
  total_mg REAL NOT NULL CHECK(total_mg>0 AND total_mg<=100000),
  total_ml REAL NOT NULL CHECK(total_ml>0 AND total_ml<=1000),
  first_used_override TEXT, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  PRIMARY KEY(user_id,id), CHECK((brand_id IS NOT NULL)!=(custom_id IS NOT NULL)),
  FOREIGN KEY(user_id,custom_id) REFERENCES custom_medications(user_id,id)
);
ALTER TABLE jabs ADD COLUMN vial_id TEXT;
-- ALTER TABLE cannot add a composite FK. These triggers enforce the same
-- ownership and medication relationship for existing and newly inserted jabs.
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
CREATE TRIGGER effect_history_delete BEFORE DELETE ON effect_types BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM side_effects WHERE user_id=OLD.user_id AND effect_id=OLD.id) THEN RAISE(ABORT,'Effect is used in history') END;
END;
CREATE INDEX weights_user_time ON weights(user_id,occurred_at);
CREATE INDEX effects_user_time ON side_effects(user_id,occurred_at);
CREATE INDEX jabs_user_vial ON jabs(user_id,vial_id);
