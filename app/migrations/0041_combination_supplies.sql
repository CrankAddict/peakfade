-- Glemway/CagriSema step 10 (dose-pens-1): pens of a combination product. Apply after 0040 and after the Worker of this
-- step (DEPLOY.md). Additive: two nullable columns that every existing row keeps NULL, and recreated triggers whose rules
-- are unchanged for every other product. A CagriSema or Glemway supply is a Pen with whole pens (1 to 100) and a strength
-- per pen (mg of each ingredient); its totals are pens x strength per ingredient and pens x 0.75 mL (PI section 3). One
-- logged injection uses one pen of the same strength. A CagriSema-logged and a Glemway-logged pen are one product (the
-- same rows in brand_components); a pen of one substance never matches a combination, and the reverse.
ALTER TABLE vials ADD COLUMN pens INTEGER;
ALTER TABLE vials ADD COLUMN mg_per_pen REAL;

CREATE TRIGGER combination_pens_insert BEFORE INSERT ON vials BEGIN
  SELECT CASE WHEN CASE WHEN NEW.brand_id IN (SELECT brand_id FROM brand_components)
    THEN NOT (NEW.type='Pen' AND typeof(NEW.pens)='integer' AND NEW.pens BETWEEN 1 AND 100 AND typeof(NEW.mg_per_pen) IN ('integer','real')
      AND NEW.mg_per_pen>0 AND NEW.total_mg=NEW.pens*NEW.mg_per_pen AND NEW.total_ml=NEW.pens*0.75)
    ELSE NOT (NEW.pens IS NULL AND NEW.mg_per_pen IS NULL) END THEN RAISE(ABORT,'Combination pens need whole pens and a strength per pen') END;
END;
CREATE TRIGGER combination_pens_update BEFORE UPDATE ON vials BEGIN
  SELECT CASE WHEN CASE WHEN NEW.brand_id IN (SELECT brand_id FROM brand_components)
    THEN NOT (NEW.type='Pen' AND typeof(NEW.pens)='integer' AND NEW.pens BETWEEN 1 AND 100 AND typeof(NEW.mg_per_pen) IN ('integer','real')
      AND NEW.mg_per_pen>0 AND NEW.total_mg=NEW.pens*NEW.mg_per_pen AND NEW.total_ml=NEW.pens*0.75)
    ELSE NOT (NEW.pens IS NULL AND NEW.mg_per_pen IS NULL) END THEN RAISE(ABORT,'Combination pens need whole pens and a strength per pen') END;
END;

-- 0014's dose-to-supply checks, with one product for every entry of one composition, and a combination pen's own rules:
-- the dose's amount is the pen's strength, and no pen is used twice.
DROP TRIGGER vial_jab_insert;
DROP TRIGGER vial_jab_update;
DROP TRIGGER vial_history_update;
CREATE TRIGGER vial_jab_insert BEFORE INSERT ON jabs WHEN NEW.vial_id IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM vials v WHERE v.user_id=NEW.user_id AND v.id=NEW.vial_id AND v.type!='Other' AND v.custom_id IS NEW.custom_id
    AND (v.brand_id IS NEW.brand_id OR (v.brand_id IN (SELECT brand_id FROM brand_components) AND NEW.brand_id IN (SELECT brand_id FROM brand_components)
      AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=v.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=NEW.brand_id)
      AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=NEW.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=v.brand_id))))
    THEN RAISE(ABORT,'Vial ownership or medication mismatch') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM vials WHERE user_id=NEW.user_id AND id=NEW.vial_id AND pens IS NOT NULL AND NEW.dose IS NOT mg_per_pen)
    THEN RAISE(ABORT,'Pen strength mismatch') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM vials WHERE user_id=NEW.user_id AND id=NEW.vial_id AND pens IS NOT NULL
    AND (SELECT count(*) FROM jabs WHERE user_id=NEW.user_id AND vial_id=NEW.vial_id)>=pens) THEN RAISE(ABORT,'Every pen is used') END;
END;
CREATE TRIGGER vial_jab_update BEFORE UPDATE ON jabs WHEN NEW.vial_id IS NOT NULL BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM vials v WHERE v.user_id=NEW.user_id AND v.id=NEW.vial_id AND v.type!='Other' AND v.custom_id IS NEW.custom_id
    AND (v.brand_id IS NEW.brand_id OR (v.brand_id IN (SELECT brand_id FROM brand_components) AND NEW.brand_id IN (SELECT brand_id FROM brand_components)
      AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=v.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=NEW.brand_id)
      AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=NEW.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=v.brand_id))))
    THEN RAISE(ABORT,'Vial ownership or medication mismatch') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM vials WHERE user_id=NEW.user_id AND id=NEW.vial_id AND pens IS NOT NULL AND NEW.dose IS NOT mg_per_pen)
    THEN RAISE(ABORT,'Pen strength mismatch') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM vials WHERE user_id=NEW.user_id AND id=NEW.vial_id AND pens IS NOT NULL
    AND (SELECT count(*) FROM jabs WHERE user_id=NEW.user_id AND vial_id=NEW.vial_id AND id IS NOT OLD.id)>=pens) THEN RAISE(ABORT,'Every pen is used') END;
END;
CREATE TRIGGER vial_history_update BEFORE UPDATE ON vials BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM jabs j WHERE j.user_id=OLD.user_id AND j.vial_id=OLD.id AND (j.user_id IS NOT NEW.user_id OR j.vial_id IS NOT NEW.id OR j.custom_id IS NOT NEW.custom_id
    OR NOT (j.brand_id IS NEW.brand_id OR (j.brand_id IN (SELECT brand_id FROM brand_components) AND NEW.brand_id IN (SELECT brand_id FROM brand_components)
      AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=j.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=NEW.brand_id)
      AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=NEW.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=j.brand_id)))))
    THEN RAISE(ABORT,'Vial is used in history') END;
  SELECT CASE WHEN NEW.pens IS NOT NULL AND EXISTS(SELECT 1 FROM jabs WHERE user_id=OLD.user_id AND vial_id=OLD.id AND dose IS NOT NEW.mg_per_pen)
    THEN RAISE(ABORT,'Pen strength mismatch') END;
  SELECT CASE WHEN NEW.pens IS NOT NULL AND (SELECT count(*) FROM jabs WHERE user_id=OLD.user_id AND vial_id=OLD.id)>NEW.pens
    THEN RAISE(ABORT,'Every pen is used') END;
END;

-- 0035's audit images with the two columns. A full image (created, deleted) names them only when they are set, so every
-- other product's history reads as before; a change image already names only what changed.
DROP TRIGGER api_audit_vials_insert;
DROP TRIGGER api_audit_vials_update;
DROP TRIGGER api_audit_vials_delete;
CREATE TRIGGER api_audit_vials_insert AFTER INSERT ON vials BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'supplies',NEW.id,NULL,CASE WHEN NEW.pens IS NULL AND NEW.mg_per_pen IS NULL
        THEN json_object('id',NEW.id,'type',NEW.type,'name',NEW.name,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'total_mg',NEW.total_mg,'total_ml',NEW.total_ml,'first_used_override',NEW.first_used_override,'active',NEW.active,'tablets_per_pack',NEW.tablets_per_pack,'mg_per_tablet',NEW.mg_per_tablet,'pieces',NEW.pieces,'price',NEW.price,'currency',NEW.currency)
        ELSE json_object('id',NEW.id,'type',NEW.type,'name',NEW.name,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'total_mg',NEW.total_mg,'total_ml',NEW.total_ml,'first_used_override',NEW.first_used_override,'active',NEW.active,'tablets_per_pack',NEW.tablets_per_pack,'mg_per_tablet',NEW.mg_per_tablet,'pieces',NEW.pieces,'price',NEW.price,'currency',NEW.currency,'pens',NEW.pens,'mg_per_pen',NEW.mg_per_pen) END,'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_vials_update AFTER UPDATE ON vials WHEN OLD.id IS NOT NEW.id OR OLD.type IS NOT NEW.type OR OLD.name IS NOT NEW.name OR OLD.brand_id IS NOT NEW.brand_id OR OLD.custom_id IS NOT NEW.custom_id OR OLD.total_mg IS NOT NEW.total_mg OR OLD.total_ml IS NOT NEW.total_ml OR OLD.first_used_override IS NOT NEW.first_used_override OR OLD.active IS NOT NEW.active OR OLD.tablets_per_pack IS NOT NEW.tablets_per_pack OR OLD.mg_per_tablet IS NOT NEW.mg_per_tablet OR OLD.pieces IS NOT NEW.pieces OR OLD.price IS NOT NEW.price OR OLD.currency IS NOT NEW.currency OR OLD.pens IS NOT NEW.pens OR OLD.mg_per_pen IS NOT NEW.mg_per_pen BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'supplies',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'type',OLD.type,'name',OLD.name,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'total_mg',OLD.total_mg,'total_ml',OLD.total_ml,'first_used_override',OLD.first_used_override,'active',OLD.active,'tablets_per_pack',OLD.tablets_per_pack,'mg_per_tablet',OLD.mg_per_tablet,'pieces',OLD.pieces,'price',OLD.price,'currency',OLD.currency,'pens',OLD.pens,'mg_per_pen',OLD.mg_per_pen)) a JOIN json_each(json_object('id',NEW.id,'type',NEW.type,'name',NEW.name,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'total_mg',NEW.total_mg,'total_ml',NEW.total_ml,'first_used_override',NEW.first_used_override,'active',NEW.active,'tablets_per_pack',NEW.tablets_per_pack,'mg_per_tablet',NEW.mg_per_tablet,'pieces',NEW.pieces,'price',NEW.price,'currency',NEW.currency,'pens',NEW.pens,'mg_per_pen',NEW.mg_per_pen)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'type',NEW.type,'name',NEW.name,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'total_mg',NEW.total_mg,'total_ml',NEW.total_ml,'first_used_override',NEW.first_used_override,'active',NEW.active,'tablets_per_pack',NEW.tablets_per_pack,'mg_per_tablet',NEW.mg_per_tablet,'pieces',NEW.pieces,'price',NEW.price,'currency',NEW.currency,'pens',NEW.pens,'mg_per_pen',NEW.mg_per_pen)) a JOIN json_each(json_object('id',OLD.id,'type',OLD.type,'name',OLD.name,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'total_mg',OLD.total_mg,'total_ml',OLD.total_ml,'first_used_override',OLD.first_used_override,'active',OLD.active,'tablets_per_pack',OLD.tablets_per_pack,'mg_per_tablet',OLD.mg_per_tablet,'pieces',OLD.pieces,'price',OLD.price,'currency',OLD.currency,'pens',OLD.pens,'mg_per_pen',OLD.mg_per_pen)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),CASE WHEN OLD.id IS NOT NEW.id OR OLD.type IS NOT NEW.type OR OLD.name IS NOT NEW.name OR OLD.brand_id IS NOT NEW.brand_id OR OLD.custom_id IS NOT NEW.custom_id OR OLD.total_mg IS NOT NEW.total_mg OR OLD.total_ml IS NOT NEW.total_ml OR OLD.first_used_override IS NOT NEW.first_used_override OR OLD.active IS NOT NEW.active OR OLD.tablets_per_pack IS NOT NEW.tablets_per_pack OR OLD.mg_per_tablet IS NOT NEW.mg_per_tablet OR OLD.pieces IS NOT NEW.pieces OR OLD.pens IS NOT NEW.pens OR OLD.mg_per_pen IS NOT NEW.mg_per_pen THEN 'shared' ELSE 'owner' END
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_vials_delete AFTER DELETE ON vials BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'supplies',OLD.id,CASE WHEN OLD.pens IS NULL AND OLD.mg_per_pen IS NULL
        THEN json_object('id',OLD.id,'type',OLD.type,'name',OLD.name,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'total_mg',OLD.total_mg,'total_ml',OLD.total_ml,'first_used_override',OLD.first_used_override,'active',OLD.active,'tablets_per_pack',OLD.tablets_per_pack,'mg_per_tablet',OLD.mg_per_tablet,'pieces',OLD.pieces,'price',OLD.price,'currency',OLD.currency)
        ELSE json_object('id',OLD.id,'type',OLD.type,'name',OLD.name,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'total_mg',OLD.total_mg,'total_ml',OLD.total_ml,'first_used_override',OLD.first_used_override,'active',OLD.active,'tablets_per_pack',OLD.tablets_per_pack,'mg_per_tablet',OLD.mg_per_tablet,'pieces',OLD.pieces,'price',OLD.price,'currency',OLD.currency,'pens',OLD.pens,'mg_per_pen',OLD.mg_per_pen) END,NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='supplies' AND entity_id=OLD.id;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='supplies' AND entity_id=OLD.id AND data_json IS NOT NULL;
END;

-- 0019's supply reminders: a spare is an unused supply of the same product. Two brands of one substance stay one product
-- (Wegovy and Ozempic); a combination matches only a brand of the same composition (CagriSema and Glemway), never a pen
-- of one of its substances, and the reverse.
DROP TRIGGER reminder_supply_jab;
DROP TRIGGER reminder_supply_jab_edit;
DROP TRIGGER reminder_supply_other;
CREATE TRIGGER reminder_supply_jab AFTER INSERT ON jabs
 WHEN NEW.vial_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM reminder_supply_starts WHERE user_id=NEW.user_id AND supply_id=NEW.vial_id)
 BEGIN
 INSERT OR IGNORE INTO reminder_events(user_id,id,kind,supply_id,occurred_at)
 SELECT v.user_id,'supply:'||v.id,'supply',v.id,CAST(strftime('%s','now') AS INTEGER)*1000
 FROM vials v WHERE v.user_id=NEW.user_id AND v.id=NEW.vial_id AND v.active=1
 AND v.first_used_override IS NULL
 AND EXISTS(SELECT 1 FROM reminder_preferences WHERE user_id=v.user_id AND supply_low=1)
 AND NOT EXISTS(
   SELECT 1 FROM vials other WHERE other.user_id=v.user_id AND other.id<>v.id AND other.active=1
   AND other.first_used_override IS NULL
   AND NOT EXISTS(SELECT 1 FROM reminder_supply_starts s WHERE s.user_id=other.user_id AND s.supply_id=other.id)
   AND NOT EXISTS(SELECT 1 FROM jabs j WHERE j.user_id=other.user_id AND j.vial_id=other.id)
   AND NOT EXISTS(SELECT 1 FROM jab_supply_uses u WHERE u.user_id=other.user_id AND u.supply_id=other.id)
   AND ((v.type='Other' AND other.type='Other' AND lower(trim(v.name))=lower(trim(other.name)))
     OR (v.type<>'Other' AND other.type<>'Other' AND
       ((v.custom_id IS NOT NULL AND v.custom_id=other.custom_id) OR
        (v.brand_id IS NOT NULL AND (SELECT substance_id FROM brands WHERE id=v.brand_id)=(SELECT substance_id FROM brands WHERE id=other.brand_id)
         AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=v.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=other.brand_id)
         AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=other.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=v.brand_id)))))
 );
 INSERT OR IGNORE INTO reminder_supply_starts(user_id,supply_id) VALUES(NEW.user_id,NEW.vial_id);
END;
CREATE TRIGGER reminder_supply_jab_edit AFTER UPDATE OF vial_id ON jabs
 WHEN NEW.vial_id IS NOT NULL AND NEW.vial_id IS NOT OLD.vial_id
 AND NOT EXISTS(SELECT 1 FROM reminder_supply_starts WHERE user_id=NEW.user_id AND supply_id=NEW.vial_id)
 BEGIN
 INSERT OR IGNORE INTO reminder_events(user_id,id,kind,supply_id,occurred_at)
 SELECT v.user_id,'supply:'||v.id,'supply',v.id,CAST(strftime('%s','now') AS INTEGER)*1000
 FROM vials v WHERE v.user_id=NEW.user_id AND v.id=NEW.vial_id AND v.active=1
 AND v.first_used_override IS NULL
 AND EXISTS(SELECT 1 FROM reminder_preferences WHERE user_id=v.user_id AND supply_low=1)
 AND NOT EXISTS(
   SELECT 1 FROM vials other WHERE other.user_id=v.user_id AND other.id<>v.id AND other.active=1
   AND other.first_used_override IS NULL
   AND NOT EXISTS(SELECT 1 FROM reminder_supply_starts s WHERE s.user_id=other.user_id AND s.supply_id=other.id)
   AND NOT EXISTS(SELECT 1 FROM jabs j WHERE j.user_id=other.user_id AND j.vial_id=other.id)
   AND NOT EXISTS(SELECT 1 FROM jab_supply_uses u WHERE u.user_id=other.user_id AND u.supply_id=other.id)
   AND ((v.type='Other' AND other.type='Other' AND lower(trim(v.name))=lower(trim(other.name)))
     OR (v.type<>'Other' AND other.type<>'Other' AND
       ((v.custom_id IS NOT NULL AND v.custom_id=other.custom_id) OR
        (v.brand_id IS NOT NULL AND (SELECT substance_id FROM brands WHERE id=v.brand_id)=(SELECT substance_id FROM brands WHERE id=other.brand_id)
         AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=v.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=other.brand_id)
         AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=other.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=v.brand_id)))))
 );
 INSERT OR IGNORE INTO reminder_supply_starts(user_id,supply_id) VALUES(NEW.user_id,NEW.vial_id);
END;
CREATE TRIGGER reminder_supply_other AFTER INSERT ON jab_supply_uses
 WHEN NEW.supply_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM reminder_supply_starts WHERE user_id=NEW.user_id AND supply_id=NEW.supply_id)
 BEGIN
 INSERT OR IGNORE INTO reminder_events(user_id,id,kind,supply_id,occurred_at)
 SELECT v.user_id,'supply:'||v.id,'supply',v.id,CAST(strftime('%s','now') AS INTEGER)*1000
 FROM vials v WHERE v.user_id=NEW.user_id AND v.id=NEW.supply_id AND v.active=1
 AND v.first_used_override IS NULL
 AND EXISTS(SELECT 1 FROM reminder_preferences WHERE user_id=v.user_id AND supply_low=1)
 AND NOT EXISTS(
   SELECT 1 FROM vials other WHERE other.user_id=v.user_id AND other.id<>v.id AND other.active=1
   AND other.first_used_override IS NULL
   AND NOT EXISTS(SELECT 1 FROM reminder_supply_starts s WHERE s.user_id=other.user_id AND s.supply_id=other.id)
   AND NOT EXISTS(SELECT 1 FROM jabs j WHERE j.user_id=other.user_id AND j.vial_id=other.id)
   AND NOT EXISTS(SELECT 1 FROM jab_supply_uses u WHERE u.user_id=other.user_id AND u.supply_id=other.id)
   AND ((v.type='Other' AND other.type='Other' AND lower(trim(v.name))=lower(trim(other.name)))
     OR (v.type<>'Other' AND other.type<>'Other' AND
       ((v.custom_id IS NOT NULL AND v.custom_id=other.custom_id) OR
        (v.brand_id IS NOT NULL AND (SELECT substance_id FROM brands WHERE id=v.brand_id)=(SELECT substance_id FROM brands WHERE id=other.brand_id)
         AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=v.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=other.brand_id)
         AND NOT EXISTS(SELECT substance_id,position FROM brand_components WHERE brand_id=other.brand_id EXCEPT SELECT substance_id,position FROM brand_components WHERE brand_id=v.brand_id)))))
 );
 INSERT OR IGNORE INTO reminder_supply_starts(user_id,supply_id) VALUES(NEW.user_id,NEW.supply_id);
END;
