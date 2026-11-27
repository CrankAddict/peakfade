-- E1 is additive. api_grants.kind retains its legacy key-only constraint.
-- OAuth is a one-to-one extension, never an api_key_secrets capability.
CREATE TABLE api_oauth_origins (
  origin TEXT PRIMARY KEY,
  label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 60),
  allow_paths INTEGER NOT NULL DEFAULT 1 CHECK(allow_paths IN (0,1)),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1))
);
CREATE TABLE api_oauth_clients (
  client_id TEXT PRIMARY KEY,
  origin TEXT NOT NULL REFERENCES api_oauth_origins(origin) ON DELETE CASCADE
);
CREATE TABLE api_oauth_redirects (
  origin TEXT NOT NULL REFERENCES api_oauth_origins(origin) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  PRIMARY KEY(origin,redirect_uri)
);
INSERT INTO api_oauth_origins(origin,label) VALUES('https://claude.ai','Claude'),('https://chatgpt.com','ChatGPT');
INSERT INTO api_oauth_redirects(origin,redirect_uri) VALUES
  ('https://claude.ai','https://claude.ai/api/mcp/auth_callback'),
  ('https://chatgpt.com','https://chatgpt.com/connector_platform_oauth_redirect');
CREATE TABLE api_oauth_connections (
  grant_id TEXT PRIMARY KEY REFERENCES api_grants(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  client_host TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  ceiling_read INTEGER NOT NULL CHECK(ceiling_read IN (0,1)),
  ceiling_write INTEGER NOT NULL CHECK(ceiling_write IN (0,1)),
  ceiling_delete INTEGER NOT NULL CHECK(ceiling_delete IN (0,1)),
  offline_access INTEGER NOT NULL CHECK(offline_access IN (0,1)),
  CHECK(ceiling_read+ceiling_write+ceiling_delete>0)
);
CREATE TABLE api_oauth_people (
  grant_id TEXT NOT NULL REFERENCES api_oauth_connections(grant_id) ON DELETE CASCADE,
  context TEXT NOT NULL,
  coach_link_id TEXT REFERENCES coach_links(id) ON DELETE CASCADE,
  PRIMARY KEY(grant_id,context),
  CHECK((context='self' AND coach_link_id IS NULL) OR
    (coach_link_id IS NOT NULL AND context='coach:' || coach_link_id))
);
CREATE INDEX api_oauth_people_link ON api_oauth_people(coach_link_id);
CREATE TABLE api_oauth_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,
  csrf_hash TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_label TEXT NOT NULL,
  client_host TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  state TEXT,
  challenge TEXT NOT NULL,
  resource TEXT NOT NULL CHECK(resource='https://api.peakfade.com/mcp'),
  scopes TEXT NOT NULL,
  people_json TEXT NOT NULL CHECK(json_valid(people_json)),
  expires_at INTEGER NOT NULL
);
CREATE INDEX api_oauth_requests_expiry ON api_oauth_requests(expires_at,id);
CREATE INDEX api_oauth_requests_user ON api_oauth_requests(user_id);
CREATE TABLE api_oauth_codes (
  code_hash TEXT PRIMARY KEY CHECK(length(code_hash)=64),
  grant_id TEXT NOT NULL REFERENCES api_oauth_connections(grant_id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  resource TEXT NOT NULL CHECK(resource='https://api.peakfade.com/mcp'),
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX api_oauth_codes_grant ON api_oauth_codes(grant_id);
CREATE INDEX api_oauth_codes_expiry ON api_oauth_codes(expires_at,code_hash);
CREATE TABLE api_oauth_families (
  id TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES api_oauth_connections(grant_id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  idle_expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX api_oauth_families_grant ON api_oauth_families(grant_id);
CREATE INDEX api_oauth_families_expiry ON api_oauth_families(expires_at,id);
CREATE TABLE api_oauth_tokens (
  token_hash TEXT PRIMARY KEY CHECK(length(token_hash)=64),
  family_id TEXT NOT NULL REFERENCES api_oauth_families(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('access','refresh')),
  resource TEXT NOT NULL CHECK(resource='https://api.peakfade.com/mcp'),
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  claim TEXT
);
CREATE INDEX api_oauth_tokens_family ON api_oauth_tokens(family_id);
CREATE INDEX api_oauth_tokens_expiry ON api_oauth_tokens(kind,expires_at,token_hash);
-- Fixed buckets bound storage even under many untrusted source addresses.
CREATE TABLE api_oauth_ingress (
  bucket INTEGER PRIMARY KEY CHECK(bucket BETWEEN 0 AND 256),
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
