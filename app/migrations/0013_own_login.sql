-- Login data only. Existing tables and rows are unchanged.
CREATE TABLE login_codes (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  code_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  claim TEXT
);
CREATE INDEX login_codes_expiry ON login_codes(expires_at);
CREATE TABLE login_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX login_sessions_user ON login_sessions(user_id);
CREATE INDEX login_sessions_expiry ON login_sessions(expires_at);
CREATE TABLE login_limits (
  bucket TEXT NOT NULL,
  subject TEXT NOT NULL,
  email TEXT COLLATE NOCASE,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(bucket,subject)
);
CREATE INDEX login_limits_email ON login_limits(email);
CREATE INDEX login_limits_expiry ON login_limits(expires_at);
CREATE TABLE login_turnstile (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX login_turnstile_email ON login_turnstile(email);
CREATE INDEX login_turnstile_expiry ON login_turnstile(expires_at);
