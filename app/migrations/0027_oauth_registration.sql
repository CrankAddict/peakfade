-- Extend the E1 registry in place. Existing parents and children stay intact.
-- api_oauth_origins is the platform record; its origin remains the stable key.
ALTER TABLE api_oauth_origins ADD COLUMN allow_cimd INTEGER NOT NULL DEFAULT 1 CHECK(allow_cimd IN (0,1));
ALTER TABLE api_oauth_origins ADD COLUMN allow_dcr INTEGER NOT NULL DEFAULT 0 CHECK(allow_dcr IN (0,1));
CREATE TABLE api_oauth_cimd_origins (
  origin TEXT PRIMARY KEY,
  platform_origin TEXT NOT NULL REFERENCES api_oauth_origins(origin) ON DELETE CASCADE
);
INSERT INTO api_oauth_cimd_origins(origin,platform_origin)
  SELECT origin,origin FROM api_oauth_origins;
INSERT INTO api_oauth_origins(origin,label,enabled,allow_cimd,allow_dcr) VALUES
  ('https://mistral.ai','Mistral',1,0,1),
  ('https://grok.com','Grok',1,1,1),
  ('https://gemini.google.com','Gemini',0,0,1);
INSERT INTO api_oauth_cimd_origins(origin,platform_origin) VALUES('https://grok.com','https://grok.com');
-- No new platform has a pinned redirect until independently reviewed.
CREATE TABLE api_oauth_registrations (
  client_id TEXT PRIMARY KEY,
  origin TEXT NOT NULL REFERENCES api_oauth_origins(origin) ON DELETE CASCADE,
  auth_method TEXT NOT NULL CHECK(auth_method IN ('none','client_secret_basic','client_secret_post')),
  secret_hash TEXT,
  redirects_json TEXT NOT NULL CHECK(json_valid(redirects_json)),
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  CHECK((auth_method='none' AND secret_hash IS NULL) OR (auth_method<>'none' AND secret_hash IS NOT NULL AND length(secret_hash)=64))
);
CREATE INDEX api_oauth_registrations_platform ON api_oauth_registrations(origin,expires_at);
CREATE INDEX api_oauth_registrations_expiry ON api_oauth_registrations(expires_at,client_id);
CREATE TABLE api_oauth_refused (
  id INTEGER PRIMARY KEY,
  occurred_at INTEGER NOT NULL,
  redirect_uris_json TEXT NOT NULL CHECK(json_valid(redirect_uris_json)),
  client_host TEXT,
  client_name TEXT,
  software_id TEXT
);
CREATE INDEX api_oauth_refused_time ON api_oauth_refused(occurred_at,id);
