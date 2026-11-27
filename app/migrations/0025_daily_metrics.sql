-- Checkpoint D. Sources survive key revocation and entry erasure.
CREATE TABLE metric_sources (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('manual','api_key','provider')),
  label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 60),
  grant_id TEXT REFERENCES api_grants(id) ON DELETE SET NULL,
  hrv_type TEXT CHECK(hrv_type IN ('SDNN','RMSSD')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,id),
  UNIQUE(user_id,grant_id)
);
CREATE INDEX metric_sources_grant ON metric_sources(grant_id);
CREATE TABLE daily_metric_values (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  metric TEXT NOT NULL CHECK(metric IN ('weight','sleep_hours','hrv','resting_hr','sleep_score')),
  local_date TEXT NOT NULL,
  timezone TEXT NOT NULL,
  observed_at TEXT,
  value REAL NOT NULL,
  unit TEXT NOT NULL,
  original_value REAL NOT NULL,
  original_unit TEXT NOT NULL,
  hrv_type TEXT CHECK(hrv_type IN ('SDNN','RMSSD')),
  scale_max REAL,
  source_label TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('manual','api_key','provider')),
  manual_override INTEGER NOT NULL DEFAULT 0 CHECK(manual_override IN (0,1)),
  provider_revision TEXT,
  provider_event_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,id),
  UNIQUE(user_id,source_id,metric,local_date),
  FOREIGN KEY(user_id,source_id) REFERENCES metric_sources(user_id,id),
  CHECK((metric='hrv' AND hrv_type IS NOT NULL AND unit='ms') OR (metric<>'hrv' AND hrv_type IS NULL)),
  CHECK((metric='sleep_score' AND scale_max>0 AND value>=0 AND value<=scale_max AND unit='score') OR (metric<>'sleep_score' AND scale_max IS NULL)),
  CHECK(manual_override=0 OR source_kind='manual')
);
CREATE INDEX daily_metrics_date ON daily_metric_values(user_id,local_date,id);
CREATE INDEX daily_metrics_metric ON daily_metric_values(user_id,metric,local_date,id);
-- One real observation cannot silently be copied onto a second source day.
CREATE UNIQUE INDEX daily_metrics_observed ON daily_metric_values(user_id,source_id,metric,observed_at) WHERE observed_at IS NOT NULL;
CREATE TABLE metric_preferences (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  metric TEXT NOT NULL CHECK(metric IN ('weight','sleep_hours','hrv','resting_hr','sleep_score')),
  source_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,metric),
  FOREIGN KEY(user_id,source_id) REFERENCES metric_sources(user_id,id)
);
-- Every historical copy, including earlier imports, expires after deletion.
-- Bulk/account erasure removes history immediately in the enclosing batch.
CREATE TRIGGER daily_metrics_deleted AFTER DELETE ON daily_metric_values BEGIN
  UPDATE api_health_audit SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,
    COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),
    COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000)
    WHERE user_id=OLD.user_id AND entity_kind IN ('metrics','metric-values') AND entity_id=OLD.id;
  UPDATE api_changes SET deleted_values_expire_at=MIN(COALESCE(deleted_values_expire_at,
    COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000),
    COALESCE((SELECT occurred_at FROM api_write_context WHERE user_id=OLD.user_id),CAST(unixepoch('subsec')*1000 AS INTEGER))+2592000000)
    WHERE user_id=OLD.user_id AND entity_kind='metrics' AND entity_id=OLD.id AND data_json IS NOT NULL;
END;
