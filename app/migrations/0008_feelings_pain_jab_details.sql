CREATE TABLE feelings (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  local_date TEXT NOT NULL, feeling TEXT NOT NULL CHECK(feeling IN ('Good','OK','Poor')),
  timezone TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id,local_date)
);
-- Keep the jabs table and all referencing keys/triggers in place. Only the
-- pain column's constraint and the three requested legacy labels change.
ALTER TABLE jabs ADD COLUMN pain_next TEXT CHECK(pain_next IN ('None','Mild','Moderate','Severe'));
UPDATE jabs SET pain_next=CASE pain WHEN 'No pain' THEN 'None' WHEN 'Distressing' THEN 'Severe' WHEN 'Unbearable' THEN 'Severe' ELSE pain END;
ALTER TABLE jabs DROP COLUMN pain;
ALTER TABLE jabs RENAME COLUMN pain_next TO pain;
CREATE TABLE plan_jab_details (
  user_id TEXT NOT NULL, plan_id TEXT NOT NULL, site_id TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '' CHECK(length(notes)<=500),
  PRIMARY KEY(user_id,plan_id),
  FOREIGN KEY(user_id,plan_id) REFERENCES plans(user_id,id) ON DELETE CASCADE,
  FOREIGN KEY(user_id,site_id) REFERENCES sites(user_id,id)
);
