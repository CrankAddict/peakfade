-- Checkpoint C: additive receipt, audit and deleted-value retention schema.
CREATE TABLE api_write_receipts (
  grant_id TEXT NOT NULL REFERENCES api_grants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  request_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  context TEXT NOT NULL,
  authority TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  outcome_json TEXT CHECK(outcome_json IS NULL OR json_valid(outcome_json)),
  PRIMARY KEY(grant_id,user_id,request_key)
);
CREATE INDEX api_receipts_expiry ON api_write_receipts(expires_at);
CREATE INDEX api_receipts_subject ON api_write_receipts(user_id);
-- Exists only inside the mutation batch; never committed as a pending claim.
CREATE TABLE api_write_context (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  label TEXT NOT NULL CHECK(length(label)<=60),
  link_ref TEXT,
  occurred_at INTEGER NOT NULL,
  action TEXT
);
CREATE TABLE api_health_audit (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  actor_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  actor_kind TEXT NOT NULL CHECK(actor_kind IN ('api_key','deleted_actor')),
  actor_label TEXT,
  grant_id TEXT,
  link_ref TEXT,
  occurred_at INTEGER NOT NULL,
  action TEXT NOT NULL,
  entity_kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT CHECK(before_json IS NULL OR (json_valid(before_json) AND length(before_json)<=16384)),
  after_json TEXT CHECK(after_json IS NULL OR (json_valid(after_json) AND length(after_json)<=16384)),
  visibility TEXT NOT NULL CHECK(visibility IN ('owner','shared')),
  deleted_values_expire_at INTEGER,
  audit_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id,id)
);
CREATE INDEX api_health_history ON api_health_audit(user_id,occurred_at,id);
CREATE INDEX api_health_entity ON api_health_audit(user_id,entity_kind,entity_id);
CREATE INDEX api_health_request ON api_health_audit(user_id,request_id);
CREATE INDEX api_health_actor ON api_health_audit(actor_id);
CREATE TRIGGER api_audit_actor_scrub AFTER UPDATE OF actor_id ON api_health_audit
WHEN OLD.actor_id IS NOT NULL AND NEW.actor_id IS NULL BEGIN
  INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility)
    VALUES(NEW.user_id,lower(hex(randomblob(16))),CAST(unixepoch('subsec')*1000 AS INTEGER),'invalidate','history','["history"]','owner');
  INSERT INTO api_subject_state(user_id,epoch,revision,position) VALUES(NEW.user_id,'initial',1,last_insert_rowid())
    ON CONFLICT(user_id) DO UPDATE SET revision=revision+1,position=excluded.position;
END;
CREATE TRIGGER api_coach_change_notice AFTER INSERT ON api_health_audit
WHEN NEW.link_ref IS NOT NULL AND NEW.entity_kind IN ('plans','occurrences')
  AND EXISTS(SELECT 1 FROM reminder_preferences WHERE user_id=NEW.user_id AND coach_changes=1) BEGIN
  INSERT OR IGNORE INTO reminder_events(user_id,id,kind,occurred_at) VALUES(NEW.user_id,'coach:'||NEW.request_id,'coach',NEW.occurred_at);
END;
CREATE INDEX api_health_expiry ON api_health_audit(deleted_values_expire_at)
  WHERE deleted_values_expire_at IS NOT NULL AND (before_json IS NOT NULL OR after_json IS NOT NULL);
ALTER TABLE coach_change_events ADD COLUMN deleted_values_expire_at INTEGER;
ALTER TABLE coach_change_events ADD COLUMN audit_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE api_changes ADD COLUMN deleted_values_expire_at INTEGER;
-- Preserve insertion order for equal-clock edits across both audit stores.
-- The enclosing D1 transaction serializes this indexed maximum allocation.
UPDATE coach_change_events SET audit_order=rowid;
CREATE INDEX api_health_order ON api_health_audit(audit_order);
CREATE INDEX coach_changes_order ON coach_change_events(audit_order);
CREATE TRIGGER api_health_ordered AFTER INSERT ON api_health_audit BEGIN
  UPDATE api_health_audit SET audit_order=1+MAX(COALESCE((SELECT MAX(audit_order) FROM api_health_audit),0),COALESCE((SELECT MAX(audit_order) FROM coach_change_events),0)) WHERE rowid=NEW.rowid;
END;
CREATE TRIGGER coach_changes_ordered AFTER INSERT ON coach_change_events BEGIN
  UPDATE coach_change_events SET audit_order=1+MAX(COALESCE((SELECT MAX(audit_order) FROM api_health_audit),0),COALESCE((SELECT MAX(audit_order) FROM coach_change_events),0)) WHERE rowid=NEW.rowid;
END;
CREATE INDEX coach_changes_entity ON coach_change_events(user_id,entity_kind,entity_id);
CREATE INDEX coach_changes_expiry ON coach_change_events(deleted_values_expire_at)
  WHERE deleted_values_expire_at IS NOT NULL AND (before_json IS NOT NULL OR after_json IS NOT NULL);
CREATE INDEX api_changes_entity ON api_changes(user_id,entity_kind,entity_id);
CREATE INDEX api_changes_values_expiry ON api_changes(deleted_values_expire_at)
  WHERE deleted_values_expire_at IS NOT NULL AND data_json IS NOT NULL;

-- Existing edits keep only changed fields too. SQLite evaluates both SET
-- expressions against the original row, including nested JSON values.
UPDATE coach_change_events SET
  before_json=(SELECT json_group_object(a.key,CASE WHEN a.type IN ('array','object') THEN json(a.value) WHEN a.type IN ('true','false') THEN json(a.type) ELSE a.value END)
    FROM json_each(before_json) a LEFT JOIN json_each(after_json) b ON b.key=a.key
    WHERE b.key IS NULL OR a.value IS NOT b.value OR a.type<>b.type),
  after_json=(SELECT json_group_object(a.key,CASE WHEN a.type IN ('array','object') THEN json(a.value) WHEN a.type IN ('true','false') THEN json(a.type) ELSE a.value END)
    FROM json_each(after_json) a LEFT JOIN json_each(before_json) b ON b.key=a.key
    WHERE b.key IS NULL OR a.value IS NOT b.value OR a.type<>b.type)
  WHERE json_type(before_json)='object' AND json_type(after_json)='object';

-- Backfill deadlines, never extend an earlier deadline. Ending a plan keeps
-- its records and is deliberately excluded from physical-value deletion.
UPDATE coach_change_events AS e SET deleted_values_expire_at=(
  SELECT MIN(d.occurred_at)+2592000000 FROM coach_change_events d
  WHERE d.user_id=e.user_id AND d.entity_kind=e.entity_kind AND d.entity_id=e.entity_id
    AND d.entity_kind='custom_medication' AND d.action='deleted'
) WHERE e.entity_kind='custom_medication';
CREATE TRIGGER api_legacy_deleted_values AFTER INSERT ON coach_change_events
WHEN NEW.entity_kind='custom_medication' AND NEW.action='deleted' BEGIN
  UPDATE coach_change_events SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,NEW.occurred_at+2592000000),NEW.occurred_at+2592000000)
    WHERE user_id=NEW.user_id AND entity_kind=NEW.entity_kind AND entity_id=NEW.entity_id;
END;

CREATE TRIGGER api_audit_jabs_insert AFTER INSERT ON jabs BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'doses',NEW.id,NULL,json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'substance_id',NEW.substance_id,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'dose',NEW.dose,'site_id',NEW.site_id,'pain',NEW.pain,'notes',NEW.notes,'vial_id',NEW.vial_id,'timezone',NEW.timezone),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_jabs_update AFTER UPDATE ON jabs WHEN OLD.id IS NOT NEW.id OR OLD.occurred_at IS NOT NEW.occurred_at OR OLD.substance_id IS NOT NEW.substance_id OR OLD.brand_id IS NOT NEW.brand_id OR OLD.custom_id IS NOT NEW.custom_id OR OLD.dose IS NOT NEW.dose OR OLD.site_id IS NOT NEW.site_id OR OLD.pain IS NOT NEW.pain OR OLD.notes IS NOT NEW.notes OR OLD.vial_id IS NOT NEW.vial_id OR OLD.timezone IS NOT NEW.timezone BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'doses',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'substance_id',OLD.substance_id,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'dose',OLD.dose,'site_id',OLD.site_id,'pain',OLD.pain,'notes',OLD.notes,'vial_id',OLD.vial_id,'timezone',OLD.timezone)) a JOIN json_each(json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'substance_id',NEW.substance_id,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'dose',NEW.dose,'site_id',NEW.site_id,'pain',NEW.pain,'notes',NEW.notes,'vial_id',NEW.vial_id,'timezone',NEW.timezone)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'substance_id',NEW.substance_id,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'dose',NEW.dose,'site_id',NEW.site_id,'pain',NEW.pain,'notes',NEW.notes,'vial_id',NEW.vial_id,'timezone',NEW.timezone)) a JOIN json_each(json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'substance_id',OLD.substance_id,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'dose',OLD.dose,'site_id',OLD.site_id,'pain',OLD.pain,'notes',OLD.notes,'vial_id',OLD.vial_id,'timezone',OLD.timezone)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_jabs_delete AFTER DELETE ON jabs BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'doses',OLD.id,json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'substance_id',OLD.substance_id,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'dose',OLD.dose,'site_id',OLD.site_id,'pain',OLD.pain,'notes',OLD.notes,'vial_id',OLD.vial_id,'timezone',OLD.timezone),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='doses' AND entity_id=OLD.id;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='doses' AND entity_id=OLD.id AND data_json IS NOT NULL;
END;

CREATE TRIGGER api_audit_weights_insert AFTER INSERT ON weights BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'weights',NEW.id,NULL,json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'kg',NEW.kg,'notes',NEW.notes,'date_only',NEW.date_only,'entry_date',NEW.entry_date,'entry_timezone',NEW.entry_timezone,'timezone',NEW.timezone),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_weights_update AFTER UPDATE ON weights WHEN OLD.id IS NOT NEW.id OR OLD.occurred_at IS NOT NEW.occurred_at OR OLD.kg IS NOT NEW.kg OR OLD.notes IS NOT NEW.notes OR OLD.date_only IS NOT NEW.date_only OR OLD.entry_date IS NOT NEW.entry_date OR OLD.entry_timezone IS NOT NEW.entry_timezone OR OLD.timezone IS NOT NEW.timezone BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'weights',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'kg',OLD.kg,'notes',OLD.notes,'date_only',OLD.date_only,'entry_date',OLD.entry_date,'entry_timezone',OLD.entry_timezone,'timezone',OLD.timezone)) a JOIN json_each(json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'kg',NEW.kg,'notes',NEW.notes,'date_only',NEW.date_only,'entry_date',NEW.entry_date,'entry_timezone',NEW.entry_timezone,'timezone',NEW.timezone)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'kg',NEW.kg,'notes',NEW.notes,'date_only',NEW.date_only,'entry_date',NEW.entry_date,'entry_timezone',NEW.entry_timezone,'timezone',NEW.timezone)) a JOIN json_each(json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'kg',OLD.kg,'notes',OLD.notes,'date_only',OLD.date_only,'entry_date',OLD.entry_date,'entry_timezone',OLD.entry_timezone,'timezone',OLD.timezone)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_weights_delete AFTER DELETE ON weights BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'weights',OLD.id,json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'kg',OLD.kg,'notes',OLD.notes,'date_only',OLD.date_only,'entry_date',OLD.entry_date,'entry_timezone',OLD.entry_timezone,'timezone',OLD.timezone),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='weights' AND entity_id=OLD.id;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='weights' AND entity_id=OLD.id AND data_json IS NOT NULL;
END;

CREATE TRIGGER api_audit_side_effects_insert AFTER INSERT ON side_effects BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'side-effects',NEW.id,NULL,json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'type',NEW.type,'severity',NEW.severity,'notes',NEW.notes,'effect_id',NEW.effect_id,'timezone',NEW.timezone),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_side_effects_update AFTER UPDATE ON side_effects WHEN OLD.id IS NOT NEW.id OR OLD.occurred_at IS NOT NEW.occurred_at OR OLD.type IS NOT NEW.type OR OLD.severity IS NOT NEW.severity OR OLD.notes IS NOT NEW.notes OR OLD.effect_id IS NOT NEW.effect_id OR OLD.timezone IS NOT NEW.timezone BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'side-effects',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'type',OLD.type,'severity',OLD.severity,'notes',OLD.notes,'effect_id',OLD.effect_id,'timezone',OLD.timezone)) a JOIN json_each(json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'type',NEW.type,'severity',NEW.severity,'notes',NEW.notes,'effect_id',NEW.effect_id,'timezone',NEW.timezone)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'type',NEW.type,'severity',NEW.severity,'notes',NEW.notes,'effect_id',NEW.effect_id,'timezone',NEW.timezone)) a JOIN json_each(json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'type',OLD.type,'severity',OLD.severity,'notes',OLD.notes,'effect_id',OLD.effect_id,'timezone',OLD.timezone)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_side_effects_delete AFTER DELETE ON side_effects BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'side-effects',OLD.id,json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'type',OLD.type,'severity',OLD.severity,'notes',OLD.notes,'effect_id',OLD.effect_id,'timezone',OLD.timezone),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='side-effects' AND entity_id=OLD.id;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='side-effects' AND entity_id=OLD.id AND data_json IS NOT NULL;
END;

CREATE TRIGGER api_audit_check_ins_insert AFTER INSERT ON check_ins BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'check-ins',NEW.id,NULL,json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'timezone',NEW.timezone,'local_date',NEW.local_date,'feeling',NEW.feeling,'hunger',NEW.hunger,'cravings',NEW.cravings,'readiness',NEW.readiness,'time_not_set',NEW.time_not_set),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_check_ins_update AFTER UPDATE ON check_ins WHEN OLD.id IS NOT NEW.id OR OLD.occurred_at IS NOT NEW.occurred_at OR OLD.timezone IS NOT NEW.timezone OR OLD.local_date IS NOT NEW.local_date OR OLD.feeling IS NOT NEW.feeling OR OLD.hunger IS NOT NEW.hunger OR OLD.cravings IS NOT NEW.cravings OR OLD.readiness IS NOT NEW.readiness OR OLD.time_not_set IS NOT NEW.time_not_set BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'check-ins',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'timezone',OLD.timezone,'local_date',OLD.local_date,'feeling',OLD.feeling,'hunger',OLD.hunger,'cravings',OLD.cravings,'readiness',OLD.readiness,'time_not_set',OLD.time_not_set)) a JOIN json_each(json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'timezone',NEW.timezone,'local_date',NEW.local_date,'feeling',NEW.feeling,'hunger',NEW.hunger,'cravings',NEW.cravings,'readiness',NEW.readiness,'time_not_set',NEW.time_not_set)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'occurred_at',NEW.occurred_at,'timezone',NEW.timezone,'local_date',NEW.local_date,'feeling',NEW.feeling,'hunger',NEW.hunger,'cravings',NEW.cravings,'readiness',NEW.readiness,'time_not_set',NEW.time_not_set)) a JOIN json_each(json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'timezone',OLD.timezone,'local_date',OLD.local_date,'feeling',OLD.feeling,'hunger',OLD.hunger,'cravings',OLD.cravings,'readiness',OLD.readiness,'time_not_set',OLD.time_not_set)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_check_ins_delete AFTER DELETE ON check_ins BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'check-ins',OLD.id,json_object('id',OLD.id,'occurred_at',OLD.occurred_at,'timezone',OLD.timezone,'local_date',OLD.local_date,'feeling',OLD.feeling,'hunger',OLD.hunger,'cravings',OLD.cravings,'readiness',OLD.readiness,'time_not_set',OLD.time_not_set),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='check-ins' AND entity_id=OLD.id;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='check-ins' AND entity_id=OLD.id AND data_json IS NOT NULL;
END;

CREATE TRIGGER api_audit_vials_insert AFTER INSERT ON vials BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'supplies',NEW.id,NULL,json_object('id',NEW.id,'type',NEW.type,'name',NEW.name,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'total_mg',NEW.total_mg,'total_ml',NEW.total_ml,'first_used_override',NEW.first_used_override,'active',NEW.active,'tablets_per_pack',NEW.tablets_per_pack,'mg_per_tablet',NEW.mg_per_tablet,'pieces',NEW.pieces),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_vials_update AFTER UPDATE ON vials WHEN OLD.id IS NOT NEW.id OR OLD.type IS NOT NEW.type OR OLD.name IS NOT NEW.name OR OLD.brand_id IS NOT NEW.brand_id OR OLD.custom_id IS NOT NEW.custom_id OR OLD.total_mg IS NOT NEW.total_mg OR OLD.total_ml IS NOT NEW.total_ml OR OLD.first_used_override IS NOT NEW.first_used_override OR OLD.active IS NOT NEW.active OR OLD.tablets_per_pack IS NOT NEW.tablets_per_pack OR OLD.mg_per_tablet IS NOT NEW.mg_per_tablet OR OLD.pieces IS NOT NEW.pieces BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'supplies',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'type',OLD.type,'name',OLD.name,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'total_mg',OLD.total_mg,'total_ml',OLD.total_ml,'first_used_override',OLD.first_used_override,'active',OLD.active,'tablets_per_pack',OLD.tablets_per_pack,'mg_per_tablet',OLD.mg_per_tablet,'pieces',OLD.pieces)) a JOIN json_each(json_object('id',NEW.id,'type',NEW.type,'name',NEW.name,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'total_mg',NEW.total_mg,'total_ml',NEW.total_ml,'first_used_override',NEW.first_used_override,'active',NEW.active,'tablets_per_pack',NEW.tablets_per_pack,'mg_per_tablet',NEW.mg_per_tablet,'pieces',NEW.pieces)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'type',NEW.type,'name',NEW.name,'brand_id',NEW.brand_id,'custom_id',NEW.custom_id,'total_mg',NEW.total_mg,'total_ml',NEW.total_ml,'first_used_override',NEW.first_used_override,'active',NEW.active,'tablets_per_pack',NEW.tablets_per_pack,'mg_per_tablet',NEW.mg_per_tablet,'pieces',NEW.pieces)) a JOIN json_each(json_object('id',OLD.id,'type',OLD.type,'name',OLD.name,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'total_mg',OLD.total_mg,'total_ml',OLD.total_ml,'first_used_override',OLD.first_used_override,'active',OLD.active,'tablets_per_pack',OLD.tablets_per_pack,'mg_per_tablet',OLD.mg_per_tablet,'pieces',OLD.pieces)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_vials_delete AFTER DELETE ON vials BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'supplies',OLD.id,json_object('id',OLD.id,'type',OLD.type,'name',OLD.name,'brand_id',OLD.brand_id,'custom_id',OLD.custom_id,'total_mg',OLD.total_mg,'total_ml',OLD.total_ml,'first_used_override',OLD.first_used_override,'active',OLD.active,'tablets_per_pack',OLD.tablets_per_pack,'mg_per_tablet',OLD.mg_per_tablet,'pieces',OLD.pieces),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='supplies' AND entity_id=OLD.id;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='supplies' AND entity_id=OLD.id AND data_json IS NOT NULL;
END;

CREATE TRIGGER api_audit_sites_insert AFTER INSERT ON sites BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'sites',NEW.id,NULL,json_object('id',NEW.id,'name',NEW.name,'position',NEW.position,'active',NEW.active),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_sites_update AFTER UPDATE ON sites WHEN OLD.id IS NOT NEW.id OR OLD.name IS NOT NEW.name OR OLD.position IS NOT NEW.position OR OLD.active IS NOT NEW.active BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'sites',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'name',OLD.name,'position',OLD.position,'active',OLD.active)) a JOIN json_each(json_object('id',NEW.id,'name',NEW.name,'position',NEW.position,'active',NEW.active)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'name',NEW.name,'position',NEW.position,'active',NEW.active)) a JOIN json_each(json_object('id',OLD.id,'name',OLD.name,'position',OLD.position,'active',OLD.active)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_sites_delete AFTER DELETE ON sites BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'sites',OLD.id,json_object('id',OLD.id,'name',OLD.name,'position',OLD.position,'active',OLD.active),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;

CREATE TRIGGER api_audit_effect_types_insert AFTER INSERT ON effect_types BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'effects',NEW.id,NULL,json_object('id',NEW.id,'name',NEW.name,'active',NEW.active,'builtin',NEW.builtin),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_effect_types_update AFTER UPDATE ON effect_types WHEN OLD.id IS NOT NEW.id OR OLD.name IS NOT NEW.name OR OLD.active IS NOT NEW.active OR OLD.builtin IS NOT NEW.builtin BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'effects',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'name',OLD.name,'active',OLD.active,'builtin',OLD.builtin)) a JOIN json_each(json_object('id',NEW.id,'name',NEW.name,'active',NEW.active,'builtin',NEW.builtin)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'name',NEW.name,'active',NEW.active,'builtin',NEW.builtin)) a JOIN json_each(json_object('id',OLD.id,'name',OLD.name,'active',OLD.active,'builtin',OLD.builtin)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_effect_types_delete AFTER DELETE ON effect_types BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'effects',OLD.id,json_object('id',OLD.id,'name',OLD.name,'active',OLD.active,'builtin',OLD.builtin),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;

CREATE TRIGGER api_audit_custom_medications_insert AFTER INSERT ON custom_medications BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'medications',NEW.id,NULL,json_object('id',NEW.id,'name',NEW.name,'half_life',NEW.half_life,'tmax',NEW.tmax,'bioavailability',NEW.bioavailability,'route',NEW.route),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_custom_medications_update AFTER UPDATE ON custom_medications WHEN OLD.id IS NOT NEW.id OR OLD.name IS NOT NEW.name OR OLD.half_life IS NOT NEW.half_life OR OLD.tmax IS NOT NEW.tmax OR OLD.bioavailability IS NOT NEW.bioavailability OR OLD.route IS NOT NEW.route BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'medications',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'name',OLD.name,'half_life',OLD.half_life,'tmax',OLD.tmax,'bioavailability',OLD.bioavailability,'route',OLD.route)) a JOIN json_each(json_object('id',NEW.id,'name',NEW.name,'half_life',NEW.half_life,'tmax',NEW.tmax,'bioavailability',NEW.bioavailability,'route',NEW.route)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'name',NEW.name,'half_life',NEW.half_life,'tmax',NEW.tmax,'bioavailability',NEW.bioavailability,'route',NEW.route)) a JOIN json_each(json_object('id',OLD.id,'name',OLD.name,'half_life',OLD.half_life,'tmax',OLD.tmax,'bioavailability',OLD.bioavailability,'route',OLD.route)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_custom_medications_delete AFTER DELETE ON custom_medications BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'medications',OLD.id,json_object('id',OLD.id,'name',OLD.name,'half_life',OLD.half_life,'tmax',OLD.tmax,'bioavailability',OLD.bioavailability,'route',OLD.route),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='medications' AND entity_id=OLD.id;
  UPDATE coach_change_events SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='custom_medication' AND entity_id=OLD.id;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='medications' AND entity_id=OLD.id AND data_json IS NOT NULL;
END;

CREATE TRIGGER api_audit_pk_overrides_insert AFTER INSERT ON pk_overrides BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'medication-model',NEW.substance_id,NULL,json_object('substance_id',NEW.substance_id,'half_life',NEW.half_life,'tmax',NEW.tmax,'bioavailability',NEW.bioavailability),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_pk_overrides_update AFTER UPDATE ON pk_overrides WHEN OLD.substance_id IS NOT NEW.substance_id OR OLD.half_life IS NOT NEW.half_life OR OLD.tmax IS NOT NEW.tmax OR OLD.bioavailability IS NOT NEW.bioavailability BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'medication-model',NEW.substance_id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('substance_id',OLD.substance_id,'half_life',OLD.half_life,'tmax',OLD.tmax,'bioavailability',OLD.bioavailability)) a JOIN json_each(json_object('substance_id',NEW.substance_id,'half_life',NEW.half_life,'tmax',NEW.tmax,'bioavailability',NEW.bioavailability)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('substance_id',NEW.substance_id,'half_life',NEW.half_life,'tmax',NEW.tmax,'bioavailability',NEW.bioavailability)) a JOIN json_each(json_object('substance_id',OLD.substance_id,'half_life',OLD.half_life,'tmax',OLD.tmax,'bioavailability',OLD.bioavailability)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_pk_overrides_delete AFTER DELETE ON pk_overrides BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'medication-model',OLD.substance_id,json_object('substance_id',OLD.substance_id,'half_life',OLD.half_life,'tmax',OLD.tmax,'bioavailability',OLD.bioavailability),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='medication-model' AND entity_id=OLD.substance_id;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='medication-model' AND entity_id=OLD.substance_id AND data_json IS NOT NULL;
END;

CREATE TRIGGER api_audit_plans_insert AFTER INSERT ON plans BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'plans',NEW.id,NULL,json_object('id',NEW.id,'substance_id',NEW.substance_id,'custom_id',NEW.custom_id,'brand_id',NEW.brand_id,'rule',NEW.rule,'interval_days',NEW.interval_days,'local_time',NEW.local_time,'timezone',NEW.timezone,'start_date',NEW.start_date,'end_date',NEW.end_date,'dose',NEW.dose,'active',NEW.active,'replaces_id',NEW.replaces_id,'max_count',NEW.max_count,'fold',NEW.fold,'valid_from_at',NEW.valid_from_at,'valid_until_at',NEW.valid_until_at),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_plans_update AFTER UPDATE ON plans WHEN OLD.id IS NOT NEW.id OR OLD.substance_id IS NOT NEW.substance_id OR OLD.custom_id IS NOT NEW.custom_id OR OLD.brand_id IS NOT NEW.brand_id OR OLD.rule IS NOT NEW.rule OR OLD.interval_days IS NOT NEW.interval_days OR OLD.local_time IS NOT NEW.local_time OR OLD.timezone IS NOT NEW.timezone OR OLD.start_date IS NOT NEW.start_date OR OLD.end_date IS NOT NEW.end_date OR OLD.dose IS NOT NEW.dose OR OLD.active IS NOT NEW.active OR OLD.replaces_id IS NOT NEW.replaces_id OR OLD.max_count IS NOT NEW.max_count OR OLD.fold IS NOT NEW.fold OR OLD.valid_from_at IS NOT NEW.valid_from_at OR OLD.valid_until_at IS NOT NEW.valid_until_at BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'plans',NEW.id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',OLD.id,'substance_id',OLD.substance_id,'custom_id',OLD.custom_id,'brand_id',OLD.brand_id,'rule',OLD.rule,'interval_days',OLD.interval_days,'local_time',OLD.local_time,'timezone',OLD.timezone,'start_date',OLD.start_date,'end_date',OLD.end_date,'dose',OLD.dose,'active',OLD.active,'replaces_id',OLD.replaces_id,'max_count',OLD.max_count,'fold',OLD.fold,'valid_from_at',OLD.valid_from_at,'valid_until_at',OLD.valid_until_at)) a JOIN json_each(json_object('id',NEW.id,'substance_id',NEW.substance_id,'custom_id',NEW.custom_id,'brand_id',NEW.brand_id,'rule',NEW.rule,'interval_days',NEW.interval_days,'local_time',NEW.local_time,'timezone',NEW.timezone,'start_date',NEW.start_date,'end_date',NEW.end_date,'dose',NEW.dose,'active',NEW.active,'replaces_id',NEW.replaces_id,'max_count',NEW.max_count,'fold',NEW.fold,'valid_from_at',NEW.valid_from_at,'valid_until_at',NEW.valid_until_at)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('id',NEW.id,'substance_id',NEW.substance_id,'custom_id',NEW.custom_id,'brand_id',NEW.brand_id,'rule',NEW.rule,'interval_days',NEW.interval_days,'local_time',NEW.local_time,'timezone',NEW.timezone,'start_date',NEW.start_date,'end_date',NEW.end_date,'dose',NEW.dose,'active',NEW.active,'replaces_id',NEW.replaces_id,'max_count',NEW.max_count,'fold',NEW.fold,'valid_from_at',NEW.valid_from_at,'valid_until_at',NEW.valid_until_at)) a JOIN json_each(json_object('id',OLD.id,'substance_id',OLD.substance_id,'custom_id',OLD.custom_id,'brand_id',OLD.brand_id,'rule',OLD.rule,'interval_days',OLD.interval_days,'local_time',OLD.local_time,'timezone',OLD.timezone,'start_date',OLD.start_date,'end_date',OLD.end_date,'dose',OLD.dose,'active',OLD.active,'replaces_id',OLD.replaces_id,'max_count',OLD.max_count,'fold',OLD.fold,'valid_from_at',OLD.valid_from_at,'valid_until_at',OLD.valid_until_at)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_plans_delete AFTER DELETE ON plans BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'plans',OLD.id,json_object('id',OLD.id,'substance_id',OLD.substance_id,'custom_id',OLD.custom_id,'brand_id',OLD.brand_id,'rule',OLD.rule,'interval_days',OLD.interval_days,'local_time',OLD.local_time,'timezone',OLD.timezone,'start_date',OLD.start_date,'end_date',OLD.end_date,'dose',OLD.dose,'active',OLD.active,'replaces_id',OLD.replaces_id,'max_count',OLD.max_count,'fold',OLD.fold,'valid_from_at',OLD.valid_from_at,'valid_until_at',OLD.valid_until_at),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;

CREATE TRIGGER api_audit_plan_weekdays_insert AFTER INSERT ON plan_weekdays BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'plans',NEW.plan_id,NULL,json_object('plan_id',NEW.plan_id,'weekday',NEW.weekday,'local_time',NEW.local_time),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_plan_weekdays_update AFTER UPDATE ON plan_weekdays WHEN OLD.plan_id IS NOT NEW.plan_id OR OLD.weekday IS NOT NEW.weekday OR OLD.local_time IS NOT NEW.local_time BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'plans',NEW.plan_id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',OLD.plan_id,'weekday',OLD.weekday,'local_time',OLD.local_time)) a JOIN json_each(json_object('plan_id',NEW.plan_id,'weekday',NEW.weekday,'local_time',NEW.local_time)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',NEW.plan_id,'weekday',NEW.weekday,'local_time',NEW.local_time)) a JOIN json_each(json_object('plan_id',OLD.plan_id,'weekday',OLD.weekday,'local_time',OLD.local_time)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_plan_weekdays_delete AFTER DELETE ON plan_weekdays BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'plans',OLD.plan_id,json_object('plan_id',OLD.plan_id,'weekday',OLD.weekday,'local_time',OLD.local_time),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;

CREATE TRIGGER api_audit_plan_dates_insert AFTER INSERT ON plan_dates BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'plans',NEW.plan_id,NULL,json_object('plan_id',NEW.plan_id,'local_date',NEW.local_date),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_plan_dates_update AFTER UPDATE ON plan_dates WHEN OLD.plan_id IS NOT NEW.plan_id OR OLD.local_date IS NOT NEW.local_date BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'plans',NEW.plan_id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',OLD.plan_id,'local_date',OLD.local_date)) a JOIN json_each(json_object('plan_id',NEW.plan_id,'local_date',NEW.local_date)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',NEW.plan_id,'local_date',NEW.local_date)) a JOIN json_each(json_object('plan_id',OLD.plan_id,'local_date',OLD.local_date)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_plan_dates_delete AFTER DELETE ON plan_dates BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'plans',OLD.plan_id,json_object('plan_id',OLD.plan_id,'local_date',OLD.local_date),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;

CREATE TRIGGER api_audit_plan_steps_insert AFTER INSERT ON plan_steps BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'plans',NEW.plan_id,NULL,json_object('plan_id',NEW.plan_id,'from_date',NEW.from_date,'dose',NEW.dose),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_plan_steps_update AFTER UPDATE ON plan_steps WHEN OLD.plan_id IS NOT NEW.plan_id OR OLD.from_date IS NOT NEW.from_date OR OLD.dose IS NOT NEW.dose BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'plans',NEW.plan_id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',OLD.plan_id,'from_date',OLD.from_date,'dose',OLD.dose)) a JOIN json_each(json_object('plan_id',NEW.plan_id,'from_date',NEW.from_date,'dose',NEW.dose)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',NEW.plan_id,'from_date',NEW.from_date,'dose',NEW.dose)) a JOIN json_each(json_object('plan_id',OLD.plan_id,'from_date',OLD.from_date,'dose',OLD.dose)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_plan_steps_delete AFTER DELETE ON plan_steps BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'plans',OLD.plan_id,json_object('plan_id',OLD.plan_id,'from_date',OLD.from_date,'dose',OLD.dose),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;

CREATE TRIGGER api_audit_plan_jab_details_insert AFTER INSERT ON plan_jab_details BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'plans',NEW.plan_id,NULL,json_object('plan_id',NEW.plan_id,'site_id',NEW.site_id,'notes',NEW.notes),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_plan_jab_details_update AFTER UPDATE ON plan_jab_details WHEN OLD.plan_id IS NOT NEW.plan_id OR OLD.site_id IS NOT NEW.site_id OR OLD.notes IS NOT NEW.notes BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'plans',NEW.plan_id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',OLD.plan_id,'site_id',OLD.site_id,'notes',OLD.notes)) a JOIN json_each(json_object('plan_id',NEW.plan_id,'site_id',NEW.site_id,'notes',NEW.notes)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',NEW.plan_id,'site_id',NEW.site_id,'notes',NEW.notes)) a JOIN json_each(json_object('plan_id',OLD.plan_id,'site_id',OLD.site_id,'notes',OLD.notes)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_plan_jab_details_delete AFTER DELETE ON plan_jab_details BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'plans',OLD.plan_id,json_object('plan_id',OLD.plan_id,'site_id',OLD.site_id,'notes',OLD.notes),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;

CREATE TRIGGER api_audit_occurrence_overrides_insert AFTER INSERT ON occurrence_overrides BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'occurrences',NEW.plan_id||':'||NEW.original_date,NULL,json_object('plan_id',NEW.plan_id,'original_date',NEW.original_date,'scheduled_at',NEW.scheduled_at,'status',NEW.status,'logged_jab_id',NEW.logged_jab_id),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_occurrence_overrides_update AFTER UPDATE ON occurrence_overrides WHEN OLD.plan_id IS NOT NEW.plan_id OR OLD.original_date IS NOT NEW.original_date OR OLD.scheduled_at IS NOT NEW.scheduled_at OR OLD.status IS NOT NEW.status OR OLD.logged_jab_id IS NOT NEW.logged_jab_id BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'occurrences',NEW.plan_id||':'||NEW.original_date,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',OLD.plan_id,'original_date',OLD.original_date,'scheduled_at',OLD.scheduled_at,'status',OLD.status,'logged_jab_id',OLD.logged_jab_id)) a JOIN json_each(json_object('plan_id',NEW.plan_id,'original_date',NEW.original_date,'scheduled_at',NEW.scheduled_at,'status',NEW.status,'logged_jab_id',NEW.logged_jab_id)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',NEW.plan_id,'original_date',NEW.original_date,'scheduled_at',NEW.scheduled_at,'status',NEW.status,'logged_jab_id',NEW.logged_jab_id)) a JOIN json_each(json_object('plan_id',OLD.plan_id,'original_date',OLD.original_date,'scheduled_at',OLD.scheduled_at,'status',OLD.status,'logged_jab_id',OLD.logged_jab_id)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_occurrence_overrides_delete AFTER DELETE ON occurrence_overrides BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'occurrences',OLD.plan_id||':'||OLD.original_date,json_object('plan_id',OLD.plan_id,'original_date',OLD.original_date,'scheduled_at',OLD.scheduled_at,'status',OLD.status,'logged_jab_id',OLD.logged_jab_id),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;

CREATE TRIGGER api_audit_phase_text_overrides_insert AFTER INSERT ON phase_text_overrides BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'phase-texts',NEW.substance_key||':'||NEW.phase,NULL,json_object('substance_key',NEW.substance_key,'phase',NEW.phase,'now_text',NEW.now_text,'watch_text',NEW.watch_text,'tip_text',NEW.tip_text),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_phase_text_overrides_update AFTER UPDATE ON phase_text_overrides WHEN OLD.substance_key IS NOT NEW.substance_key OR OLD.phase IS NOT NEW.phase OR OLD.now_text IS NOT NEW.now_text OR OLD.watch_text IS NOT NEW.watch_text OR OLD.tip_text IS NOT NEW.tip_text BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'phase-texts',NEW.substance_key||':'||NEW.phase,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('substance_key',OLD.substance_key,'phase',OLD.phase,'now_text',OLD.now_text,'watch_text',OLD.watch_text,'tip_text',OLD.tip_text)) a JOIN json_each(json_object('substance_key',NEW.substance_key,'phase',NEW.phase,'now_text',NEW.now_text,'watch_text',NEW.watch_text,'tip_text',NEW.tip_text)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('substance_key',NEW.substance_key,'phase',NEW.phase,'now_text',NEW.now_text,'watch_text',NEW.watch_text,'tip_text',NEW.tip_text)) a JOIN json_each(json_object('substance_key',OLD.substance_key,'phase',OLD.phase,'now_text',OLD.now_text,'watch_text',OLD.watch_text,'tip_text',OLD.tip_text)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_phase_text_overrides_delete AFTER DELETE ON phase_text_overrides BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'phase-texts',OLD.substance_key||':'||OLD.phase,json_object('substance_key',OLD.substance_key,'phase',OLD.phase,'now_text',OLD.now_text,'watch_text',OLD.watch_text,'tip_text',OLD.tip_text),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='phase-texts' AND entity_id=OLD.substance_key||':'||OLD.phase;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000) WHERE user_id=OLD.user_id AND entity_kind='phase-texts' AND entity_id=OLD.substance_key||':'||OLD.phase AND data_json IS NOT NULL;
END;

CREATE TRIGGER api_audit_jab_supply_uses_insert AFTER INSERT ON jab_supply_uses BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'doses',NEW.jab_id,NULL,json_object('jab_id',NEW.jab_id,'supply_id',NEW.supply_id),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_jab_supply_uses_update AFTER UPDATE ON jab_supply_uses WHEN OLD.jab_id IS NOT NEW.jab_id OR OLD.supply_id IS NOT NEW.supply_id BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'doses',NEW.jab_id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('jab_id',OLD.jab_id,'supply_id',OLD.supply_id)) a JOIN json_each(json_object('jab_id',NEW.jab_id,'supply_id',NEW.supply_id)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('jab_id',NEW.jab_id,'supply_id',NEW.supply_id)) a JOIN json_each(json_object('jab_id',OLD.jab_id,'supply_id',OLD.supply_id)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'shared'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_jab_supply_uses_delete AFTER DELETE ON jab_supply_uses BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'doses',OLD.jab_id,json_object('jab_id',OLD.jab_id,'supply_id',OLD.supply_id),NULL,'shared'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;

CREATE TRIGGER api_audit_settings_insert AFTER INSERT ON settings BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'settings','settings',NULL,json_object('timezone',NEW.timezone,'time_format',NEW.time_format,'theme',NEW.theme,'weight_unit',NEW.weight_unit,'height_cm',NEW.height_cm,'goal_weight_kg',NEW.goal_weight_kg),'owner'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_settings_update AFTER UPDATE ON settings WHEN OLD.timezone IS NOT NEW.timezone OR OLD.time_format IS NOT NEW.time_format OR OLD.theme IS NOT NEW.theme OR OLD.weight_unit IS NOT NEW.weight_unit OR OLD.height_cm IS NOT NEW.height_cm OR OLD.goal_weight_kg IS NOT NEW.goal_weight_kg BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'settings','settings',(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('timezone',OLD.timezone,'time_format',OLD.time_format,'theme',OLD.theme,'weight_unit',OLD.weight_unit,'height_cm',OLD.height_cm,'goal_weight_kg',OLD.goal_weight_kg)) a JOIN json_each(json_object('timezone',NEW.timezone,'time_format',NEW.time_format,'theme',NEW.theme,'weight_unit',NEW.weight_unit,'height_cm',NEW.height_cm,'goal_weight_kg',NEW.goal_weight_kg)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('timezone',NEW.timezone,'time_format',NEW.time_format,'theme',NEW.theme,'weight_unit',NEW.weight_unit,'height_cm',NEW.height_cm,'goal_weight_kg',NEW.goal_weight_kg)) a JOIN json_each(json_object('timezone',OLD.timezone,'time_format',OLD.time_format,'theme',OLD.theme,'weight_unit',OLD.weight_unit,'height_cm',OLD.height_cm,'goal_weight_kg',OLD.goal_weight_kg)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'owner'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_settings_delete AFTER DELETE ON settings BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'settings','settings',json_object('timezone',OLD.timezone,'time_format',OLD.time_format,'theme',OLD.theme,'weight_unit',OLD.weight_unit,'height_cm',OLD.height_cm,'goal_weight_kg',OLD.goal_weight_kg),NULL,'owner'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;

CREATE TRIGGER api_audit_reminder_preferences_insert AFTER INSERT ON reminder_preferences BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'reminders','reminders',NULL,json_object('enabled',NEW.enabled,'channel',NEW.channel,'lead_minutes',NEW.lead_minutes,'again',NEW.again,'text_index',NEW.text_index,'full_details',NEW.full_details,'coach_changes',NEW.coach_changes,'supply_low',NEW.supply_low),'owner'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_reminder_preferences_update AFTER UPDATE ON reminder_preferences WHEN OLD.enabled IS NOT NEW.enabled OR OLD.channel IS NOT NEW.channel OR OLD.lead_minutes IS NOT NEW.lead_minutes OR OLD.again IS NOT NEW.again OR OLD.text_index IS NOT NEW.text_index OR OLD.full_details IS NOT NEW.full_details OR OLD.coach_changes IS NOT NEW.coach_changes OR OLD.supply_low IS NOT NEW.supply_low BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'reminders','reminders',(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('enabled',OLD.enabled,'channel',OLD.channel,'lead_minutes',OLD.lead_minutes,'again',OLD.again,'text_index',OLD.text_index,'full_details',OLD.full_details,'coach_changes',OLD.coach_changes,'supply_low',OLD.supply_low)) a JOIN json_each(json_object('enabled',NEW.enabled,'channel',NEW.channel,'lead_minutes',NEW.lead_minutes,'again',NEW.again,'text_index',NEW.text_index,'full_details',NEW.full_details,'coach_changes',NEW.coach_changes,'supply_low',NEW.supply_low)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('enabled',NEW.enabled,'channel',NEW.channel,'lead_minutes',NEW.lead_minutes,'again',NEW.again,'text_index',NEW.text_index,'full_details',NEW.full_details,'coach_changes',NEW.coach_changes,'supply_low',NEW.supply_low)) a JOIN json_each(json_object('enabled',OLD.enabled,'channel',OLD.channel,'lead_minutes',OLD.lead_minutes,'again',OLD.again,'text_index',OLD.text_index,'full_details',OLD.full_details,'coach_changes',OLD.coach_changes,'supply_low',OLD.supply_low)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'owner'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_reminder_preferences_delete AFTER DELETE ON reminder_preferences BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'reminders','reminders',json_object('enabled',OLD.enabled,'channel',OLD.channel,'lead_minutes',OLD.lead_minutes,'again',OLD.again,'text_index',OLD.text_index,'full_details',OLD.full_details,'coach_changes',OLD.coach_changes,'supply_low',OLD.supply_low),NULL,'owner'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;

CREATE TRIGGER api_audit_reminder_plan_settings_insert AFTER INSERT ON reminder_plan_settings BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'created'),'plan-reminders',NEW.plan_id,NULL,json_object('plan_id',NEW.plan_id,'enabled',NEW.enabled),'owner'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_reminder_plan_settings_update AFTER UPDATE ON reminder_plan_settings WHEN OLD.plan_id IS NOT NEW.plan_id OR OLD.enabled IS NOT NEW.enabled BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'edited'),'plan-reminders',NEW.plan_id,(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',OLD.plan_id,'enabled',OLD.enabled)) a JOIN json_each(json_object('plan_id',NEW.plan_id,'enabled',NEW.enabled)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),(SELECT json_group_object(a.key,a.value) FROM json_each(json_object('plan_id',NEW.plan_id,'enabled',NEW.enabled)) a JOIN json_each(json_object('plan_id',OLD.plan_id,'enabled',OLD.enabled)) b ON b.key=a.key WHERE a.value IS NOT b.value OR a.type<>b.type),'owner'
    FROM api_write_context c WHERE c.user_id=NEW.user_id;
END;

CREATE TRIGGER api_audit_reminder_plan_settings_delete AFTER DELETE ON reminder_plan_settings BEGIN
  INSERT INTO api_health_audit(user_id,id,request_id,actor_id,actor_kind,actor_label,grant_id,link_ref,occurred_at,action,entity_kind,entity_id,before_json,after_json,visibility)
    SELECT c.user_id,lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(2)))||'-'||lower(hex(randomblob(6))),c.request_id,c.actor_id,'api_key',c.label,c.grant_id,c.link_ref,c.occurred_at,
      COALESCE(c.action,'deleted'),'plan-reminders',OLD.plan_id,json_object('plan_id',OLD.plan_id,'enabled',OLD.enabled),NULL,'owner'
    FROM api_write_context c WHERE c.user_id=OLD.user_id;
END;
