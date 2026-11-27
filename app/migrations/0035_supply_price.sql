-- Keep exact two-place decimal text. Existing rows acquire NULL for all three columns.
ALTER TABLE vials ADD COLUMN price TEXT;
ALTER TABLE vials ADD COLUMN currency TEXT CHECK (
  (price IS NULL AND currency IS NULL) OR
  (type IN ('Vial','Pen','Pack') AND price IS NOT NULL AND currency IS NOT NULL
   AND length(trim(currency)) BETWEEN 1 AND 8 AND price NOT GLOB '*[^0-9.]*'
   AND instr(price,'.') = length(price)-2 AND instr(price,'.') > 1
   AND substr(price,-2) GLOB '[0-9][0-9]' AND CAST(price AS REAL) > 0)
);
ALTER TABLE vials ADD COLUMN price_order INTEGER;
CREATE INDEX vials_price_order ON vials(user_id,price_order) WHERE price_order IS NOT NULL;
-- Serialize preference order in the same write transaction, even for rapid edits.
CREATE TRIGGER vials_first_price AFTER INSERT ON vials WHEN NEW.price IS NOT NULL BEGIN
  UPDATE vials SET price_order=1+COALESCE((SELECT MAX(price_order) FROM vials WHERE user_id=NEW.user_id),0)
    WHERE user_id=NEW.user_id AND id=NEW.id;
END;
CREATE TRIGGER vials_changed_price AFTER UPDATE OF price,currency ON vials
WHEN OLD.price IS NOT NEW.price OR OLD.currency IS NOT NEW.currency BEGIN
  UPDATE vials SET price_order=CASE WHEN NEW.price IS NOT NULL THEN
    1+COALESCE((SELECT MAX(price_order) FROM vials WHERE user_id=NEW.user_id),0) END
    WHERE user_id=NEW.user_id AND id=NEW.id;
END;

DROP TRIGGER api_audit_vials_insert;
DROP TRIGGER api_audit_vials_update;
DROP TRIGGER api_audit_vials_delete;
CREATE TRIGGER api_audit_vials_insert AFTER INSERT ON vials BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'supplies',NEW.id,NULL,json_object('id',NEW.id,'type',NEW.type,'name',NEW.name,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'total_mg',NEW.total_mg,'total_ml',NEW.total_ml,'first_used_override',NEW.first_used_override,'active',NEW.active,'tablets_per_pack',NEW.tablets_per_pack,'mg_per_tablet',NEW.mg_per_tablet,'pieces',NEW.pieces,'price',NEW.price,'currency',NEW.currency),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_vials_update AFTER UPDATE ON vials WHEN OLD.id IS NOT NEW.id OR OLD.type IS NOT NEW.type OR OLD.name IS NOT NEW.name OR OLD.brand_id IS NOT NEW.brand_id OR OLD.custom_id IS NOT NEW.custom_id OR OLD.total_mg IS NOT NEW.total_mg OR OLD.total_ml IS NOT NEW.total_ml OR OLD.first_used_override IS NOT NEW.first_used_override OR OLD.active IS NOT NEW.active OR OLD.tablets_per_pack IS NOT NEW.tablets_per_pack OR OLD.mg_per_tablet IS NOT NEW.mg_per_tablet OR OLD.pieces IS NOT NEW.pieces OR OLD.price IS NOT NEW.price OR OLD.currency IS NOT NEW.currency BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'supplies',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'type',OLD.type,'name',OLD.name,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'total_mg',OLD.total_mg,'total_ml',OLD.total_ml,'first_used_override',OLD.first_used_override,'active',OLD.active,'tablets_per_pack',OLD.tablets_per_pack,'mg_per_tablet',OLD.mg_per_tablet,'pieces',OLD.pieces,'price',OLD.price,'currency',OLD.currency)) a JOIN json_each(json_object('id',NEW.id,'type',NEW.type,'name',NEW.name,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'total_mg',NEW.total_mg,'total_ml',NEW.total_ml,'first_used_override',NEW.first_used_override,'active',NEW.active,'tablets_per_pack',NEW.tablets_per_pack,'mg_per_tablet',NEW.mg_per_tablet,'pieces',NEW.pieces,'price',NEW.price,'currency',NEW.currency)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'type',NEW.type,'name',NEW.name,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'total_mg',NEW.total_mg,'total_ml',NEW.total_ml,'first_used_override',NEW.first_used_override,'active',NEW.active,'tablets_per_pack',NEW.tablets_per_pack,'mg_per_tablet',NEW.mg_per_tablet,'pieces',NEW.pieces,'price',NEW.price,'currency',NEW.currency)) a JOIN json_each(json_object('id',OLD.id,'type',OLD.type,'name',OLD.name,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'total_mg',OLD.total_mg,'total_ml',OLD.total_ml,'first_used_override',OLD.first_used_override,'active',OLD.active,'tablets_per_pack',OLD.tablets_per_pack,'mg_per_tablet',OLD.mg_per_tablet,'pieces',OLD.pieces,'price',OLD.price,'currency',OLD.currency)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),CASE WHEN OLD.id IS NOT NEW.id OR OLD.type IS NOT NEW.type OR OLD.name IS NOT NEW.name OR OLD.brand_id IS NOT NEW.brand_id OR OLD.custom_id IS NOT NEW.custom_id OR OLD.total_mg IS NOT NEW.total_mg OR OLD.total_ml IS NOT NEW.total_ml OR OLD.first_used_override IS NOT NEW.first_used_override OR OLD.active IS NOT NEW.active OR OLD.tablets_per_pack IS NOT NEW.tablets_per_pack OR OLD.mg_per_tablet IS NOT NEW.mg_per_tablet OR OLD.pieces IS NOT NEW.pieces THEN 'shared' ELSE 'owner' END
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_vials_delete AFTER DELETE ON vials BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'supplies',OLD.id,json_object('id',OLD.id,'type',OLD.type,'name',OLD.name,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'total_mg',OLD.total_mg,'total_ml',OLD.total_ml,'first_used_override',OLD.first_used_override,'active',OLD.active,'tablets_per_pack',OLD.tablets_per_pack,'mg_per_tablet',OLD.mg_per_tablet,'pieces',OLD.pieces,'price',OLD.price,'currency',OLD.currency),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='supplies' AND entity_id=OLD.id;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='supplies' AND entity_id=OLD.id AND data_json IS NOT NULL;
END;
