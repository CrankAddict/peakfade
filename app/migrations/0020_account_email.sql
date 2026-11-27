-- Additive account email controls. Existing emails, IDs and sessions stay intact.
ALTER TABLE users ADD COLUMN email_cooldown_until INTEGER NOT NULL DEFAULT 0;
ALTER TABLE login_sessions ADD COLUMN backup_login INTEGER NOT NULL DEFAULT 0 CHECK(backup_login IN (0,1));
CREATE TABLE account_backup_emails (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  confirmed_at INTEGER NOT NULL
);
-- Cross-table uniqueness also protects concurrent sign-up and Access provisioning.
CREATE TRIGGER account_backup_insert BEFORE INSERT ON account_backup_emails
WHEN EXISTS(SELECT 1 FROM users WHERE email=NEW.email)
BEGIN SELECT RAISE(ABORT,'ACCOUNT_EMAIL_UNAVAILABLE'); END;
CREATE TRIGGER account_backup_update BEFORE UPDATE OF email ON account_backup_emails
WHEN EXISTS(SELECT 1 FROM users WHERE email=NEW.email)
BEGIN SELECT RAISE(ABORT,'ACCOUNT_EMAIL_UNAVAILABLE'); END;
CREATE TRIGGER account_primary_insert BEFORE INSERT ON users
WHEN EXISTS(SELECT 1 FROM account_backup_emails WHERE email=NEW.email)
BEGIN SELECT RAISE(ABORT,'ACCOUNT_EMAIL_UNAVAILABLE'); END;
CREATE TRIGGER account_primary_update BEFORE UPDATE OF email ON users
WHEN EXISTS(SELECT 1 FROM account_backup_emails WHERE email=NEW.email)
BEGIN SELECT RAISE(ABORT,'ACCOUNT_EMAIL_UNAVAILABLE'); END;
CREATE TABLE account_email_codes (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK(purpose IN ('change','backup')),
  email TEXT NOT NULL COLLATE NOCASE,
  base_email TEXT NOT NULL COLLATE NOCASE,
  base_backup TEXT,
  code_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  eligible INTEGER NOT NULL CHECK(eligible IN (0,1)),
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  claim TEXT,
  PRIMARY KEY(user_id,purpose)
);
CREATE TABLE account_email_limits (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  bucket TEXT NOT NULL,
  subject TEXT NOT NULL,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(bucket,subject)
);
CREATE INDEX account_email_limits_user ON account_email_limits(user_id);
CREATE INDEX account_email_limits_expiry ON account_email_limits(expires_at);
CREATE TABLE account_email_undo (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  old_email TEXT NOT NULL COLLATE NOCASE,
  new_email TEXT NOT NULL COLLATE NOCASE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX account_email_undo_user ON account_email_undo(user_id);
CREATE INDEX account_email_undo_expiry ON account_email_undo(expires_at);
CREATE INDEX account_email_undo_address ON account_email_undo(old_email,expires_at);
