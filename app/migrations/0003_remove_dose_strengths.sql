-- Remove obsolete dose suggestions without changing brands, PK or jab history.
ALTER TABLE brands DROP COLUMN strengths;
