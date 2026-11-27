-- Intervals.icu 1 (177b). Additive only: four new tables and their indexes.
-- No old row changes, no rebuilds, no backfill. Unused while INTERVALS_ENABLED=false.
-- Imported values live in daily_metric_values (source_id 'intervals' and 'intervals-sdnn').
CREATE TABLE intervals_connections (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  athlete_id TEXT UNIQUE CHECK(athlete_id IS NULL OR length(athlete_id) BETWEEN 1 AND 64),
  status TEXT NOT NULL CHECK(status IN ('active','needs_reconnect','disconnecting','disconnected')),
  scope TEXT NOT NULL DEFAULT '' CHECK(length(scope)<=400),
  reconnect_reason TEXT CHECK(reconnect_reason IS NULL OR reconnect_reason IN ('token','scope')),
  consent_at INTEGER NOT NULL,
  consent_policy_version TEXT NOT NULL,
  consent_terms_version TEXT NOT NULL,
  connected_at INTEGER NOT NULL,
  disconnected_at INTEGER,
  disconnected_by TEXT CHECK(disconnected_by IN ('user','intervals','delete_entries','account_deletion')),
  import_from TEXT NOT NULL,
  import_floor TEXT,
  imported_at INTEGER,
  last_sync_at INTEGER,
  last_received_at INTEGER,
  next_sync_at INTEGER,
  sync_lease_until INTEGER,
  sync_failures INTEGER NOT NULL DEFAULT 0 CHECK(sync_failures>=0),
  -- Intervals.icu 4 (193a, before 0031 is applied anywhere): days a webhook marked for a re-read.
  -- marked_at is the latest mark (NULL: nothing marked); marked_from is the earliest day a
  -- payload named (NULL: the last 3 days). A pull clears both only for marks made before it started.
  marked_from TEXT CHECK(marked_from IS NULL OR length(marked_from)=10),
  marked_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  updated_at INTEGER NOT NULL
);
CREATE INDEX intervals_connections_due ON intervals_connections(status,next_sync_at,user_id);
-- The access token, AES-256-GCM with the key version in key_id. Intervals.icu has no refresh tokens.
CREATE TABLE intervals_tokens (
  user_id TEXT PRIMARY KEY REFERENCES intervals_connections(user_id) ON DELETE CASCADE,
  key_id TEXT NOT NULL,
  access_ct TEXT NOT NULL,
  access_iv TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1 CHECK(token_version>0),
  created_at INTEGER NOT NULL
);
CREATE TABLE intervals_oauth_requests (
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
CREATE INDEX intervals_oauth_requests_expiry ON intervals_oauth_requests(expires_at,id);
CREATE INDEX intervals_oauth_requests_user ON intervals_oauth_requests(user_id);
-- No Peakfade user ID: survives account deletion so the token can still be revoked at Intervals.icu.
CREATE TABLE intervals_revocations (
  id TEXT PRIMARY KEY,
  athlete_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  access_ct TEXT NOT NULL,
  access_iv TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('user','unusable','delete_entries','account_deletion','inactive_account')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
  next_attempt_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX intervals_revocations_due ON intervals_revocations(next_attempt_at,id);
