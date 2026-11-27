-- Checkpoint B. Additive only; existing rows and migrations are unchanged.
CREATE TABLE api_subject_state (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  epoch TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
  position INTEGER NOT NULL DEFAULT 0 CHECK(position>=0)
);
CREATE TABLE api_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  event_id TEXT NOT NULL UNIQUE,
  occurred_at INTEGER NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('upsert','deleted','invalidate','reset')),
  entity_kind TEXT NOT NULL,
  entity_id TEXT,
  data_json TEXT CHECK(data_json IS NULL OR (json_valid(data_json) AND length(data_json)<=16384)),
  invalidate_json TEXT NOT NULL CHECK(json_valid(invalidate_json)),
  visibility TEXT NOT NULL CHECK(visibility IN ('owner','shared'))
);
CREATE INDEX api_changes_subject ON api_changes(user_id,seq);
CREATE INDEX api_changes_shared ON api_changes(user_id,visibility,seq);
CREATE INDEX api_changes_expiry ON api_changes(occurred_at,seq);
-- Stable keysets, including date-only records. No table rewrite or backfill.
CREATE INDEX api_jabs_page ON jabs(user_id,occurred_at,id);
CREATE INDEX api_weights_page ON weights(user_id,occurred_at,id);
CREATE INDEX api_weights_date_key ON weights(user_id,entry_date,id) WHERE date_only=1;
CREATE INDEX api_weights_timed_key ON weights(user_id,occurred_at,id) WHERE date_only=0;
CREATE INDEX api_effects_page ON side_effects(user_id,occurred_at,id);
CREATE INDEX api_check_ins_key ON check_ins(user_id,local_date||'|'||COALESCE(occurred_at,''),id);
CREATE INDEX api_supplies_key ON vials(user_id,id);
CREATE INDEX api_sites_key ON sites(user_id,id);
CREATE INDEX api_effect_types_key ON effect_types(user_id,id);
CREATE INDEX api_invites_export ON coach_invites(owner_id,id);
CREATE INDEX api_coaches_export ON coach_links(owner_id,id);
CREATE INDEX api_following_export ON coach_links(coach_id,id);
CREATE INDEX api_grants_export ON api_grants(actor_id,id);

-- Relationship cleanup can be initiated by the other person or by account
-- retention. These value-free owner invalidations also join that transaction.
CREATE TRIGGER api_invite_cleanup AFTER DELETE ON coach_invites BEGIN
  INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility)
    SELECT OLD.owner_id,lower(hex(randomblob(16))),CAST(unixepoch('subsec')*1000 AS INTEGER),'invalidate','coaching','["coaching"]','owner'
    WHERE EXISTS(SELECT 1 FROM users WHERE user_id=OLD.owner_id);
  INSERT INTO api_subject_state(user_id,epoch,revision,position)
    SELECT OLD.owner_id,'initial',1,last_insert_rowid() WHERE EXISTS(SELECT 1 FROM users WHERE user_id=OLD.owner_id)
    ON CONFLICT(user_id) DO UPDATE SET revision=revision+1,position=excluded.position;
END;
CREATE TRIGGER api_link_cleanup AFTER DELETE ON coach_links BEGIN
  INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility)
    SELECT OLD.owner_id,lower(hex(randomblob(16))),CAST(unixepoch('subsec')*1000 AS INTEGER),'invalidate','coaching','["coaching","api_access"]','owner'
    WHERE EXISTS(SELECT 1 FROM users WHERE user_id=OLD.owner_id);
  INSERT INTO api_subject_state(user_id,epoch,revision,position)
    SELECT OLD.owner_id,'initial',1,last_insert_rowid() WHERE EXISTS(SELECT 1 FROM users WHERE user_id=OLD.owner_id)
    ON CONFLICT(user_id) DO UPDATE SET revision=revision+1,position=excluded.position;
  INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility)
    SELECT OLD.coach_id,lower(hex(randomblob(16))),CAST(unixepoch('subsec')*1000 AS INTEGER),'invalidate','coaching','["coaching","api_access"]','owner'
    WHERE EXISTS(SELECT 1 FROM users WHERE user_id=OLD.coach_id);
  INSERT INTO api_subject_state(user_id,epoch,revision,position)
    SELECT OLD.coach_id,'initial',1,last_insert_rowid() WHERE EXISTS(SELECT 1 FROM users WHERE user_id=OLD.coach_id)
    ON CONFLICT(user_id) DO UPDATE SET revision=revision+1,position=excluded.position;
END;
CREATE TRIGGER api_deleted_actor_export AFTER UPDATE OF actor_id ON coach_change_events
WHEN OLD.actor_id IS NOT NULL AND NEW.actor_id IS NULL BEGIN
  INSERT INTO api_changes(user_id,event_id,occurred_at,action,entity_kind,invalidate_json,visibility)
    VALUES(NEW.user_id,lower(hex(randomblob(16))),CAST(unixepoch('subsec')*1000 AS INTEGER),'invalidate','coaching','["coaching"]','owner');
  INSERT INTO api_subject_state(user_id,epoch,revision,position) VALUES(NEW.user_id,'initial',1,last_insert_rowid())
    ON CONFLICT(user_id) DO UPDATE SET revision=revision+1,position=excluded.position;
END;
