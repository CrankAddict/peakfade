-- Existing medicines retain their amounts and default to milligrams.
ALTER TABLE custom_medications ADD COLUMN dose_unit TEXT CHECK (dose_unit IN ('mg','IU'));

CREATE TRIGGER medicine_unit_in_use BEFORE UPDATE OF dose_unit ON custom_medications
WHEN COALESCE(OLD.dose_unit,'mg') <> COALESCE(NEW.dose_unit,'mg') AND (
  EXISTS(SELECT 1 FROM jabs WHERE user_id=OLD.user_id AND custom_id=OLD.id) OR
  EXISTS(SELECT 1 FROM plans WHERE user_id=OLD.user_id AND custom_id=OLD.id) OR
  EXISTS(SELECT 1 FROM planned_jabs WHERE user_id=OLD.user_id AND custom_id=OLD.id) OR
  EXISTS(SELECT 1 FROM vials WHERE user_id=OLD.user_id AND custom_id=OLD.id)
) BEGIN
  SELECT RAISE(ABORT,'Dose unit is locked by doses, plans or supplies.');
END;

CREATE TRIGGER iu_supply_insert BEFORE INSERT ON vials
WHEN NEW.type='Pack' AND EXISTS(SELECT 1 FROM custom_medications WHERE user_id=NEW.user_id AND id=NEW.custom_id AND dose_unit='IU') BEGIN
  SELECT RAISE(ABORT,'Choose a vial or pen for an IU medicine.');
END;
CREATE TRIGGER iu_supply_update BEFORE UPDATE OF custom_id,type ON vials
WHEN NEW.type='Pack' AND EXISTS(SELECT 1 FROM custom_medications WHERE user_id=NEW.user_id AND id=NEW.custom_id AND dose_unit='IU') BEGIN
  SELECT RAISE(ABORT,'Choose a vial or pen for an IU medicine.');
END;

-- Capture units with historical amounts, including changed-only images.
CREATE TRIGGER audit_iu_amounts AFTER INSERT ON api_health_audit
WHEN NEW.entity_kind IN ('doses','plans','supplies') BEGIN
  UPDATE api_health_audit
  SET before_json=CASE WHEN NEW.entity_kind='supplies'
    THEN json_remove(json_set(before_json,'$.dose_unit','IU','$.total_iu',json_extract(before_json,'$.total_mg')),'$.total_mg')
    ELSE json_set(before_json,'$.dose_unit','IU') END
  WHERE user_id=NEW.user_id AND id=NEW.id
    AND (json_type(before_json,'$.dose') IN ('integer','real') OR json_type(before_json,'$.total_mg') IN ('integer','real'))
    AND EXISTS(SELECT 1 FROM custom_medications m WHERE m.user_id=NEW.user_id AND m.dose_unit='IU'
      AND m.id=CASE WHEN json_type(before_json,'$.custom_id') IS NOT NULL THEN json_extract(before_json,'$.custom_id')
        WHEN NEW.entity_kind='doses' THEN (SELECT custom_id FROM jabs WHERE user_id=NEW.user_id AND id=NEW.entity_id)
        WHEN NEW.entity_kind='supplies' THEN (SELECT custom_id FROM vials WHERE user_id=NEW.user_id AND id=NEW.entity_id)
        ELSE (SELECT custom_id FROM plans WHERE user_id=NEW.user_id AND id=NEW.entity_id) END);
  UPDATE api_health_audit
  SET after_json=CASE WHEN NEW.entity_kind='supplies'
    THEN json_remove(json_set(after_json,'$.dose_unit','IU','$.total_iu',json_extract(after_json,'$.total_mg')),'$.total_mg')
    ELSE json_set(after_json,'$.dose_unit','IU') END
  WHERE user_id=NEW.user_id AND id=NEW.id
    AND (json_type(after_json,'$.dose') IN ('integer','real') OR json_type(after_json,'$.total_mg') IN ('integer','real'))
    AND EXISTS(SELECT 1 FROM custom_medications m WHERE m.user_id=NEW.user_id AND m.dose_unit='IU'
      AND m.id=CASE WHEN json_type(after_json,'$.custom_id') IS NOT NULL THEN json_extract(after_json,'$.custom_id')
        WHEN NEW.entity_kind='doses' THEN (SELECT custom_id FROM jabs WHERE user_id=NEW.user_id AND id=NEW.entity_id)
        WHEN NEW.entity_kind='supplies' THEN (SELECT custom_id FROM vials WHERE user_id=NEW.user_id AND id=NEW.entity_id)
        ELSE (SELECT custom_id FROM plans WHERE user_id=NEW.user_id AND id=NEW.entity_id) END);
END;

DROP TRIGGER api_audit_custom_medications_insert;
DROP TRIGGER api_audit_custom_medications_update;
DROP TRIGGER api_audit_custom_medications_delete;
CREATE TRIGGER api_audit_custom_medications_insert AFTER INSERT ON custom_medications BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'medications',NEW.id,NULL,json_object('id',NEW.id,'name',NEW.name,'half_life',NEW.half_life,'tmax',NEW.tmax,'bioavailability',NEW.bioavailability,'route',NEW.route,'dose_unit',NEW.dose_unit),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_custom_medications_update AFTER UPDATE ON custom_medications WHEN OLD.id IS NOT NEW.id OR OLD.name IS NOT NEW.name OR OLD.half_life IS NOT NEW.half_life OR OLD.tmax IS NOT NEW.tmax OR OLD.bioavailability IS NOT NEW.bioavailability OR OLD.route IS NOT NEW.route OR OLD.dose_unit IS NOT NEW.dose_unit BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'medications',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'name',OLD.name,'half_life',OLD.half_life,'tmax',OLD.tmax,'bioavailability',OLD.bioavailability,'route',OLD.route,'dose_unit',OLD.dose_unit)) a JOIN json_each(json_object('id',NEW.id,'name',NEW.name,'half_life',NEW.half_life,'tmax',NEW.tmax,'bioavailability',NEW.bioavailability,'route',NEW.route,'dose_unit',NEW.dose_unit)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'name',NEW.name,'half_life',NEW.half_life,'tmax',NEW.tmax,'bioavailability',NEW.bioavailability,'route',NEW.route,'dose_unit',NEW.dose_unit)) a JOIN json_each(json_object('id',OLD.id,'name',OLD.name,'half_life',OLD.half_life,'tmax',OLD.tmax,'bioavailability',OLD.bioavailability,'route',OLD.route,'dose_unit',OLD.dose_unit)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_custom_medications_delete AFTER DELETE ON custom_medications BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'medications',OLD.id,json_object('id',OLD.id,'name',OLD.name,'half_life',OLD.half_life,'tmax',OLD.tmax,'bioavailability',OLD.bioavailability,'route',OLD.route,'dose_unit',OLD.dose_unit),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='medications' AND entity_id=OLD.id;
  UPDATE coach_change_events SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='custom_medication' AND entity_id=OLD.id;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='medications' AND entity_id=OLD.id AND data_json IS NOT NULL;
END;
