-- Optional profile values only. Existing settings and history stay intact.
ALTER TABLE settings ADD COLUMN height_cm REAL
  CHECK(height_cm IS NULL OR (typeof(height_cm) IN ('real','integer') AND height_cm BETWEEN 100 AND 250));
ALTER TABLE settings ADD COLUMN goal_weight_kg REAL
  CHECK(goal_weight_kg IS NULL OR (typeof(goal_weight_kg) IN ('real','integer') AND goal_weight_kg BETWEEN 20 AND 400));
