-- Additive only. Apply after 0018; no changes to existing rows or tables.
-- Supersedes unused settings.reminder_email/reminder_lead_minutes.
CREATE TABLE reminder_preferences (
 user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
 enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 channel TEXT NOT NULL DEFAULT 'push' CHECK(channel IN ('push','email','both')),
 lead_minutes INTEGER NOT NULL DEFAULT 0 CHECK(lead_minutes IN (0,15,60)),
 again INTEGER NOT NULL DEFAULT 0 CHECK(again IN (0,1)),
 text_index INTEGER NOT NULL DEFAULT 0 CHECK(text_index BETWEEN 0 AND 2),
 full_details INTEGER NOT NULL DEFAULT 0 CHECK(full_details IN (0,1)),
 coach_changes INTEGER NOT NULL DEFAULT 0 CHECK(coach_changes IN (0,1)),
 supply_low INTEGER NOT NULL DEFAULT 0 CHECK(supply_low IN (0,1)),
 enabled_at INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE reminder_plan_settings (
 user_id TEXT NOT NULL, plan_id TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 PRIMARY KEY(user_id,plan_id),
 FOREIGN KEY(user_id,plan_id) REFERENCES plans(user_id,id) ON DELETE CASCADE
);
INSERT INTO reminder_plan_settings(user_id,plan_id) SELECT user_id,id FROM plans;
CREATE TABLE push_subscriptions (
 user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
 id TEXT NOT NULL, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
 session_hash TEXT, created_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,id)
);
CREATE INDEX push_subscriptions_session ON push_subscriptions(session_hash);
CREATE TABLE reminder_schedule (
 user_id TEXT NOT NULL, plan_id TEXT NOT NULL, next_at INTEGER NOT NULL DEFAULT 0,
 version INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(user_id,plan_id),
 FOREIGN KEY(user_id,plan_id) REFERENCES plans(user_id,id) ON DELETE CASCADE
);
CREATE INDEX reminder_schedule_due ON reminder_schedule(next_at,user_id,plan_id);
CREATE TABLE reminder_events (
 user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
 id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('coach','supply')),
 supply_id TEXT, occurred_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,id)
);
CREATE INDEX reminder_events_due ON reminder_events(occurred_at,user_id,id);
CREATE TABLE reminder_deliveries (
 user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
 event_key TEXT NOT NULL, target TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('reminder','again','coach','supply')),
 plan_id TEXT, original_date TEXT, scheduled_at INTEGER, supply_id TEXT,
 due_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','claimed','sent','unknown','expired','capped','cancelled')),
 claimed_at INTEGER, delivery_day TEXT, claim_token TEXT,
 PRIMARY KEY(user_id,event_key,target)
);
CREATE INDEX reminder_deliveries_due ON reminder_deliveries(due_at,user_id,event_key,target) WHERE state='pending';
CREATE INDEX reminder_deliveries_email_due ON reminder_deliveries(due_at,user_id,event_key,target) WHERE state='pending' AND target='email';
CREATE INDEX reminder_deliveries_push_due ON reminder_deliveries(due_at,user_id,event_key,target) WHERE state='pending' AND target<>'email';
CREATE INDEX reminder_deliveries_expiry ON reminder_deliveries(expires_at) WHERE state='pending';
CREATE UNIQUE INDEX reminder_coach_delivery_day ON reminder_deliveries(user_id,target,delivery_day) WHERE kind='coach' AND claimed_at IS NOT NULL;
CREATE TABLE reminder_email_days (
 user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
 day TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0 CHECK(count BETWEEN 0 AND 10),
 PRIMARY KEY(user_id,day)
);
CREATE TABLE reminder_supply_starts (
 user_id TEXT NOT NULL, supply_id TEXT NOT NULL,
 PRIMARY KEY(user_id,supply_id),
 FOREIGN KEY(user_id,supply_id) REFERENCES vials(user_id,id) ON DELETE CASCADE
);
-- Existing started supplies never produce historical first-use alerts.
INSERT INTO reminder_supply_starts SELECT v.user_id,v.id FROM vials v
 WHERE v.first_used_override IS NOT NULL OR EXISTS(SELECT 1 FROM jabs j WHERE j.user_id=v.user_id AND j.vial_id=v.id)
 OR EXISTS(SELECT 1 FROM jab_supply_uses u WHERE u.user_id=v.user_id AND u.supply_id=v.id);
CREATE INDEX reminder_jabs_supply ON jabs(user_id,vial_id);
CREATE TRIGGER reminder_new_plan AFTER INSERT ON plans BEGIN
 INSERT INTO reminder_plan_settings(user_id,plan_id,enabled) VALUES(NEW.user_id,NEW.id,
 COALESCE((SELECT enabled FROM reminder_plan_settings WHERE user_id=NEW.user_id AND plan_id=NEW.replaces_id),1));
 INSERT INTO reminder_schedule(user_id,plan_id) SELECT NEW.user_id,NEW.id
 WHERE EXISTS(SELECT 1 FROM reminder_preferences WHERE user_id=NEW.user_id AND enabled=1);
END;
CREATE TRIGGER reminder_invalidate_plans_update AFTER UPDATE ON plans BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_invalidate_plan_weekdays_insert AFTER INSERT ON plan_weekdays BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_invalidate_plan_weekdays_update AFTER UPDATE ON plan_weekdays BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_invalidate_plan_weekdays_delete AFTER DELETE ON plan_weekdays BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=OLD.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=OLD.user_id;
END;
CREATE TRIGGER reminder_invalidate_plan_dates_insert AFTER INSERT ON plan_dates BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_invalidate_plan_dates_update AFTER UPDATE ON plan_dates BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_invalidate_plan_dates_delete AFTER DELETE ON plan_dates BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=OLD.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=OLD.user_id;
END;
CREATE TRIGGER reminder_invalidate_plan_steps_insert AFTER INSERT ON plan_steps BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_invalidate_plan_steps_update AFTER UPDATE ON plan_steps BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_invalidate_plan_steps_delete AFTER DELETE ON plan_steps BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=OLD.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=OLD.user_id;
END;
CREATE TRIGGER reminder_invalidate_occurrence_overrides_insert AFTER INSERT ON occurrence_overrides BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_invalidate_occurrence_overrides_update AFTER UPDATE ON occurrence_overrides BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_invalidate_occurrence_overrides_delete AFTER DELETE ON occurrence_overrides BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=OLD.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=OLD.user_id;
END;
CREATE TRIGGER reminder_invalidate_planned_jabs_insert AFTER INSERT ON planned_jabs BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_invalidate_planned_jabs_update AFTER UPDATE ON planned_jabs BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_invalidate_planned_jabs_delete AFTER DELETE ON planned_jabs BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=OLD.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=OLD.user_id;
END;
CREATE TRIGGER reminder_plan_switch AFTER UPDATE ON reminder_plan_settings BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending' AND kind IN ('reminder','again');
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_prefs_changed AFTER UPDATE ON reminder_preferences BEGIN
 DELETE FROM reminder_deliveries WHERE user_id=NEW.user_id AND state='pending';
 DELETE FROM reminder_schedule WHERE user_id=NEW.user_id;
 INSERT INTO reminder_schedule(user_id,plan_id) SELECT user_id,id FROM plans WHERE user_id=NEW.user_id AND NEW.enabled=1;
END;
CREATE TRIGGER reminder_prefs_created AFTER INSERT ON reminder_preferences BEGIN
 INSERT INTO reminder_schedule(user_id,plan_id) SELECT user_id,id FROM plans WHERE user_id=NEW.user_id AND NEW.enabled=1;
END;
CREATE TRIGGER reminder_device_added AFTER INSERT ON push_subscriptions BEGIN
 UPDATE reminder_schedule SET next_at=0,version=version+1 WHERE user_id=NEW.user_id;
END;
CREATE TRIGGER reminder_coach_change AFTER INSERT ON coach_change_events
 WHEN NEW.actor_kind='coach'
 AND ((NEW.entity_kind='plan' AND NEW.action IN ('created','edited','ended')) OR (NEW.entity_kind='occurrence' AND NEW.action IN ('moved','skipped','reset')))
 AND EXISTS(SELECT 1 FROM reminder_preferences WHERE user_id=NEW.user_id AND coach_changes=1)
 BEGIN
 INSERT OR IGNORE INTO reminder_events(user_id,id,kind,occurred_at) VALUES(NEW.user_id,'coach:'||NEW.id,'coach',NEW.occurred_at);
END;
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
        (v.brand_id IS NOT NULL AND (SELECT substance_id FROM brands WHERE id=v.brand_id)=(SELECT substance_id FROM brands WHERE id=other.brand_id)))))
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
        (v.brand_id IS NOT NULL AND (SELECT substance_id FROM brands WHERE id=v.brand_id)=(SELECT substance_id FROM brands WHERE id=other.brand_id)))))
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
        (v.brand_id IS NOT NULL AND (SELECT substance_id FROM brands WHERE id=v.brand_id)=(SELECT substance_id FROM brands WHERE id=other.brand_id)))))
 );
 INSERT OR IGNORE INTO reminder_supply_starts(user_id,supply_id) VALUES(NEW.user_id,NEW.supply_id);
END;
