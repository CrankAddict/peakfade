-- Additive only: existing accounts must explicitly agree, with no backfill.
CREATE TABLE account_consent (
 user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
 policy_version TEXT NOT NULL,
 terms_version TEXT NOT NULL,
 accepted_at TEXT NOT NULL
);
-- Minimal duplicate-prevention keys survive the deletion of delivery details.
-- A planned occurrence can be moved far into the future with the same key.
CREATE TABLE reminder_delivery_keys (
 user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
 event_key TEXT NOT NULL,
 target TEXT NOT NULL,
 PRIMARY KEY(user_id,event_key,target)
);
CREATE INDEX reminder_deliveries_retention ON reminder_deliveries(expires_at,user_id,event_key,target) WHERE state<>'pending';
