-- Add entry zones without changing any saved instant or existing column.
ALTER TABLE jabs ADD COLUMN timezone TEXT;
ALTER TABLE weights ADD COLUMN timezone TEXT;
ALTER TABLE side_effects ADD COLUMN timezone TEXT;
UPDATE jabs SET timezone = (SELECT timezone FROM settings WHERE settings.user_id = jabs.user_id);
UPDATE weights SET timezone = (SELECT timezone FROM settings WHERE settings.user_id = weights.user_id);
UPDATE side_effects SET timezone = (SELECT timezone FROM settings WHERE settings.user_id = side_effects.user_id);

-- Existing accounts have already started using the app. Only future accounts
-- receive NULL and see first-time setup. This is migration time, not signup time.
ALTER TABLE settings ADD COLUMN setup_completed_at TEXT;
UPDATE settings SET setup_completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
