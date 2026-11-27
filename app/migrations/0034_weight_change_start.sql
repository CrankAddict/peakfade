-- NULL selects the first logged dose. A saved date has the same bounds as the app.
ALTER TABLE settings ADD COLUMN weight_change_start TEXT
  CHECK (weight_change_start IS NULL OR weight_change_start = 'first_weigh_in' OR
    (weight_change_start BETWEEN '1900-01-01' AND '2199-12-31'
     AND weight_change_start GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
     AND date(weight_change_start, '+0 days') IS weight_change_start));

-- Keep the owner-only 0024 audit projection and record the changed field on updates.
DROP TRIGGER api_audit_settings_insert;
DROP TRIGGER api_audit_settings_update;
DROP TRIGGER api_audit_settings_delete;

CREATE TRIGGER api_audit_settings_insert AFTER INSERT ON settings BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'settings','settings',NULL,json_object('timezone',NEW.timezone,'time_format',NEW.time_format,'theme',NEW.theme,'weight_unit',NEW.weight_unit,'height_cm',NEW.height_cm,'goal_weight_kg',NEW.goal_weight_kg,'weight_change_start',NEW.weight_change_start),'owner'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_settings_update AFTER UPDATE ON settings WHEN OLD.timezone IS NOT NEW.timezone OR OLD.time_format IS NOT NEW.time_format OR OLD.theme IS NOT NEW.theme OR OLD.weight_unit IS NOT NEW.weight_unit OR OLD.height_cm IS NOT NEW.height_cm OR OLD.goal_weight_kg IS NOT NEW.goal_weight_kg OR OLD.weight_change_start IS NOT NEW.weight_change_start BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'settings','settings',(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('timezone',OLD.timezone,'time_format',OLD.time_format,'theme',OLD.theme,'weight_unit',OLD.weight_unit,'height_cm',OLD.height_cm,'goal_weight_kg',OLD.goal_weight_kg,'weight_change_start',OLD.weight_change_start)) a JOIN json_each(json_object('timezone',NEW.timezone,'time_format',NEW.time_format,'theme',NEW.theme,'weight_unit',NEW.weight_unit,'height_cm',NEW.height_cm,'goal_weight_kg',NEW.goal_weight_kg,'weight_change_start',NEW.weight_change_start)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('timezone',NEW.timezone,'time_format',NEW.time_format,'theme',NEW.theme,'weight_unit',NEW.weight_unit,'height_cm',NEW.height_cm,'goal_weight_kg',NEW.goal_weight_kg,'weight_change_start',NEW.weight_change_start)) a JOIN json_each(json_object('timezone',OLD.timezone,'time_format',OLD.time_format,'theme',OLD.theme,'weight_unit',OLD.weight_unit,'height_cm',OLD.height_cm,'goal_weight_kg',OLD.goal_weight_kg,'weight_change_start',OLD.weight_change_start)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'owner'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_settings_delete AFTER DELETE ON settings BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'settings','settings',json_object('timezone',OLD.timezone,'time_format',OLD.time_format,'theme',OLD.theme,'weight_unit',OLD.weight_unit,'height_cm',OLD.height_cm,'goal_weight_kg',OLD.goal_weight_kg,'weight_change_start',OLD.weight_change_start),NULL,'owner'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;
