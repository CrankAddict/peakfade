-- Checkpoint A only. Additive; no seeds, old-row changes or public routes.
CREATE TABLE coach_api_permissions (
  link_id TEXT PRIMARY KEY REFERENCES coach_links(id) ON DELETE CASCADE,
  allow_api INTEGER NOT NULL DEFAULT 0 CHECK(allow_api IN (0,1)),
  updated_at INTEGER NOT NULL
);
CREATE TABLE api_grants (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'key' CHECK(kind='key'),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
  can_read INTEGER NOT NULL DEFAULT 0 CHECK(can_read IN (0,1)),
  can_write INTEGER NOT NULL DEFAULT 0 CHECK(can_write IN (0,1)),
  can_delete INTEGER NOT NULL DEFAULT 0 CHECK(can_delete IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER,
  last_used_at INTEGER,
  CHECK(expires_at IS NULL OR expires_at>created_at)
);
CREATE INDEX api_grants_actor ON api_grants(actor_id,created_at,id);
CREATE TABLE api_grant_subjects (
  grant_id TEXT NOT NULL REFERENCES api_grants(id) ON DELETE CASCADE,
  context TEXT NOT NULL,
  coach_link_id TEXT REFERENCES coach_links(id) ON DELETE CASCADE,
  PRIMARY KEY(grant_id,context),
  CHECK((context='self' AND coach_link_id IS NULL) OR
    (coach_link_id IS NOT NULL AND context='coach:' || coach_link_id))
);
CREATE INDEX api_subjects_link ON api_grant_subjects(coach_link_id,grant_id);
CREATE TABLE api_key_secrets (
  grant_id TEXT PRIMARY KEY REFERENCES api_grants(id) ON DELETE CASCADE,
  public_id TEXT NOT NULL UNIQUE,
  key_hash TEXT NOT NULL UNIQUE CHECK(length(key_hash)=64),
  display_suffix TEXT NOT NULL CHECK(length(display_suffix)=6)
);
CREATE TABLE api_rate_accounts (
  actor_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  minute_start INTEGER NOT NULL,
  hour_start INTEGER NOT NULL,
  day_start INTEGER NOT NULL,
  day_reset_at INTEGER NOT NULL CHECK(day_reset_at>day_start),
  day_timezone TEXT NOT NULL,
  zone_transition INTEGER NOT NULL DEFAULT 0 CHECK(zone_transition IN (0,1)),
  minute_count INTEGER NOT NULL DEFAULT 0 CHECK(minute_count BETWEEN 0 AND 100),
  hour_count INTEGER NOT NULL DEFAULT 0 CHECK(hour_count BETWEEN 0 AND 1000),
  day_count INTEGER NOT NULL DEFAULT 0 CHECK(day_count BETWEEN 0 AND 2000),
  last_request_nonce TEXT,
  last_admitted INTEGER NOT NULL DEFAULT 0 CHECK(last_admitted IN (0,1)),
  last_limited_at INTEGER,
  last_limited_grant TEXT REFERENCES api_grants(id) ON DELETE SET NULL,
  limiting_windows INTEGER NOT NULL DEFAULT 0 CHECK(limiting_windows BETWEEN 0 AND 7)
);
CREATE TABLE api_usage_daily (
  grant_id TEXT NOT NULL REFERENCES api_grants(id) ON DELETE CASCADE,
  day_start INTEGER NOT NULL,
  day_reset_at INTEGER NOT NULL CHECK(day_reset_at>day_start),
  day_timezone TEXT NOT NULL,
  attempted INTEGER NOT NULL DEFAULT 0 CHECK(attempted>=0),
  admitted INTEGER NOT NULL DEFAULT 0 CHECK(admitted>=0 AND admitted<=attempted),
  limited INTEGER NOT NULL DEFAULT 0 CHECK(limited>=0 AND limited<=attempted),
  PRIMARY KEY(grant_id,day_start),
  CHECK(admitted+limited=attempted)
);
CREATE INDEX api_usage_expiry ON api_usage_daily(day_reset_at,grant_id,day_start);
CREATE TABLE api_access_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  link_id TEXT,
  grant_id TEXT,
  label TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('created','rights_changed','removed','recovery_revoked','coach_permission','coach_removed')),
  before_json TEXT CHECK(before_json IS NULL OR json_valid(before_json)),
  after_json TEXT CHECK(after_json IS NULL OR json_valid(after_json)),
  occurred_at INTEGER NOT NULL
);
CREATE INDEX api_access_events_owner ON api_access_events(user_id,occurred_at,id);
CREATE INDEX api_access_events_link ON api_access_events(link_id,user_id);
