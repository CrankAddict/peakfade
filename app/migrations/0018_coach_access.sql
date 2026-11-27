-- Offline coach candidate. Existing tables, triggers and rows stay unchanged.
-- The acceptance receipt binds replay to its original link, never a new pair.
CREATE TABLE coach_owner_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  last_shared_name TEXT NOT NULL CHECK(length(last_shared_name) BETWEEN 1 AND 40)
);
CREATE TABLE coach_invites (
  id TEXT PRIMARY KEY,
  create_digest TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  invited_email TEXT NOT NULL COLLATE NOCASE,
  shared_name TEXT NOT NULL CHECK(length(shared_name) BETWEEN 1 AND 40),
  private_label TEXT NOT NULL DEFAULT '' CHECK(length(private_label)<=60),
  can_plan INTEGER NOT NULL DEFAULT 0 CHECK(can_plan IN (0,1)),
  state TEXT NOT NULL CHECK(state IN ('pending','accepted','cancelled','declined','expired')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
  closed_at INTEGER,
  accepted_by TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  accepted_link_id TEXT REFERENCES coach_links(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  email_state TEXT NOT NULL DEFAULT 'pending'
    CHECK(email_state IN ('pending','sending','sent','failed','unknown')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
  last_attempt_at INTEGER,
  emailed_at INTEGER
);
CREATE UNIQUE INDEX coach_invite_pending_pair
  ON coach_invites(owner_id,invited_email) WHERE state='pending';
CREATE INDEX coach_invite_inbox ON coach_invites(invited_email,state,expires_at);
CREATE INDEX coach_invite_owner_time ON coach_invites(owner_id,created_at);
CREATE TABLE coach_links (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  coach_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  shared_name TEXT NOT NULL CHECK(length(shared_name) BETWEEN 1 AND 40),
  private_label TEXT NOT NULL DEFAULT '' CHECK(length(private_label)<=60),
  can_plan INTEGER NOT NULL DEFAULT 0 CHECK(can_plan IN (0,1)),
  picker_code TEXT NOT NULL CHECK(length(picker_code)=4),
  actor_ref TEXT NOT NULL CHECK(length(actor_ref)=4),
  created_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(owner_id,coach_id), UNIQUE(coach_id,picker_code), UNIQUE(owner_id,actor_ref),
  CHECK(owner_id<>coach_id)
);
CREATE INDEX coach_link_owner ON coach_links(owner_id);
CREATE TABLE coach_link_preferences (
  link_id TEXT PRIMARY KEY REFERENCES coach_links(id) ON DELETE CASCADE,
  coach_rename TEXT NOT NULL CHECK(length(coach_rename) BETWEEN 1 AND 40)
);
CREATE TABLE coach_invite_limits (
  bucket TEXT NOT NULL,
  subject TEXT NOT NULL,
  inviter_id TEXT REFERENCES users(user_id) ON DELETE CASCADE,
  recipient_email TEXT COLLATE NOCASE,
  count INTEGER NOT NULL CHECK(count>=0),
  expires_at INTEGER NOT NULL,
  PRIMARY KEY(bucket,subject)
);
CREATE INDEX coach_limit_expiry ON coach_invite_limits(expires_at);
CREATE INDEX coach_limit_email ON coach_invite_limits(recipient_email);
CREATE TABLE coach_subject_versions (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0)
);
CREATE TABLE coach_change_events (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  actor_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  actor_kind TEXT NOT NULL CHECK(actor_kind IN ('owner','coach','deleted_coach')),
  actor_email TEXT,
  actor_label TEXT,
  actor_ref TEXT NOT NULL,
  link_ref TEXT,
  occurred_at INTEGER NOT NULL,
  action TEXT NOT NULL,
  entity_kind TEXT NOT NULL CHECK(entity_kind IN ('plan','occurrence','custom_medication','site','effect')),
  entity_id TEXT NOT NULL,
  before_json TEXT CHECK(before_json IS NULL OR json_valid(before_json)),
  after_json TEXT CHECK(after_json IS NULL OR json_valid(after_json)),
  request_digest TEXT NOT NULL,
  PRIMARY KEY(user_id,id), UNIQUE(user_id,request_id)
);
CREATE INDEX coach_changes_time ON coach_change_events(user_id,occurred_at,id);
CREATE INDEX coach_changes_actor ON coach_change_events(actor_id);
