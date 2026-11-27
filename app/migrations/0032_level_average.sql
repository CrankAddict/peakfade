ALTER TABLE settings ADD COLUMN level_average TEXT NOT NULL DEFAULT 'off'
  CHECK (level_average IN ('off', 'on'));
