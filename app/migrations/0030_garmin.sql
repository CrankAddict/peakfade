-- Garmin 1b. Additive only: new tables, indexes and two api_grants columns.
-- No old row changes, no rebuilds, no backfill. Unused while GARMIN_ENABLED=false.
CREATE TABLE garmin_connections (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  garmin_user_id TEXT UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('active','paused','needs_reconnect','disconnecting','disconnected')),
  permissions_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(permissions_json)),
  consent_at INTEGER NOT NULL,
  consent_policy_version TEXT NOT NULL,
  consent_terms_version TEXT NOT NULL,
  connected_at INTEGER NOT NULL,
  disconnected_at INTEGER,
  disconnected_by TEXT CHECK(disconnected_by IN ('user','garmin','account_deletion')),
  last_received_at INTEGER,
  cycle_received_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  updated_at INTEGER NOT NULL
);
CREATE TABLE garmin_tokens (
  user_id TEXT PRIMARY KEY REFERENCES garmin_connections(user_id) ON DELETE CASCADE,
  key_id TEXT NOT NULL,
  access_ct TEXT NOT NULL,
  access_iv TEXT NOT NULL,
  access_expires_at INTEGER NOT NULL,
  refresh_ct TEXT NOT NULL,
  refresh_iv TEXT NOT NULL,
  refresh_expires_at INTEGER NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1 CHECK(token_version>0),
  refresh_lease_until INTEGER
);
CREATE INDEX garmin_tokens_refresh ON garmin_tokens(refresh_expires_at,user_id);
CREATE TABLE garmin_oauth_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,
  state_hash TEXT NOT NULL UNIQUE CHECK(length(state_hash)=64),
  key_id TEXT NOT NULL,
  verifier_ct TEXT NOT NULL,
  verifier_iv TEXT NOT NULL,
  consent_at INTEGER NOT NULL,
  policy_version TEXT NOT NULL,
  terms_version TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX garmin_oauth_requests_expiry ON garmin_oauth_requests(expires_at,id);
CREATE INDEX garmin_oauth_requests_user ON garmin_oauth_requests(user_id);
CREATE TABLE garmin_pending (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  summary_type TEXT NOT NULL CHECK(length(summary_type) BETWEEN 1 AND 40),
  summary_id TEXT NOT NULL CHECK(length(summary_id) BETWEEN 1 AND 200),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  payload_hash TEXT NOT NULL CHECK(length(payload_hash)=64),
  received_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
  next_attempt_at INTEGER NOT NULL,
  UNIQUE(user_id,summary_type,summary_id,payload_hash)
);
CREATE INDEX garmin_pending_due ON garmin_pending(next_attempt_at,user_id);
CREATE INDEX garmin_pending_user ON garmin_pending(user_id,received_at);
CREATE TABLE garmin_summaries (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  summary_type TEXT NOT NULL,
  summary_id TEXT NOT NULL,
  metric TEXT NOT NULL CHECK(metric IN ('weight','sleep_hours','hrv','resting_hr')),
  local_date TEXT NOT NULL,
  start_time INTEGER,
  value REAL NOT NULL,
  observed_at TEXT,
  validation TEXT,
  received_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,summary_type,summary_id,metric)
);
CREATE INDEX garmin_summaries_day ON garmin_summaries(user_id,metric,local_date);
CREATE INDEX garmin_summaries_age ON garmin_summaries(received_at);
CREATE TABLE cycle_records (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  source_id TEXT NOT NULL DEFAULT 'garmin' CHECK(source_id='garmin'),
  period_start_date TEXT NOT NULL,
  period_length_days INTEGER CHECK(period_length_days BETWEEN 1 AND 30),
  cycle_length_days INTEGER CHECK(cycle_length_days BETWEEN 1 AND 365),
  provider_event_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,id),
  UNIQUE(user_id,source_id,period_start_date)
);
CREATE TABLE cycle_days (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  local_date TEXT NOT NULL,
  source_id TEXT NOT NULL DEFAULT 'garmin' CHECK(source_id='garmin'),
  cycle_id TEXT,
  day_in_cycle INTEGER CHECK(day_in_cycle BETWEEN 1 AND 400),
  phase_type TEXT CHECK(phase_type IS NULL OR length(phase_type) BETWEEN 1 AND 40),
  predicted_cycle INTEGER NOT NULL DEFAULT 0 CHECK(predicted_cycle IN (0,1)),
  provider_event_id TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,source_id,local_date)
);
CREATE INDEX cycle_days_cycle ON cycle_days(user_id,cycle_id);
CREATE TABLE pregnancy_records (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL DEFAULT 'garmin' CHECK(source_id='garmin'),
  phase_type TEXT CHECK(phase_type IS NULL OR length(phase_type) BETWEEN 1 AND 40),
  due_date TEXT,
  provider_event_id TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,source_id)
);
-- No Peakfade user ID: survives account deletion so the connection can be ended at Garmin.
CREATE TABLE garmin_deregistrations (
  id TEXT PRIMARY KEY,
  garmin_user_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  refresh_ct TEXT NOT NULL,
  refresh_iv TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('user','account_deletion','inactive_account')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
  next_attempt_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX garmin_deregistrations_due ON garmin_deregistrations(next_attempt_at,id);
-- Aggregate counters only: no user or Garmin IDs.
CREATE TABLE garmin_push_stats (
  day TEXT NOT NULL,
  summary_type TEXT NOT NULL,
  counter TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0 CHECK(count>=0),
  PRIMARY KEY(day,summary_type,counter)
);
ALTER TABLE api_grants ADD COLUMN share_garmin INTEGER NOT NULL DEFAULT 0 CHECK(share_garmin IN (0,1));
ALTER TABLE api_grants ADD COLUMN share_garmin_at INTEGER;
