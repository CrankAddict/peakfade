-- Owner decision 132b: change the catalog default, never a user's PK override.
UPDATE substances SET half_life=132,
  source='Mounjaro EU SmPC 5.2: half-life about 5 days, peak 8–72 h, F 80%. Zepbound US PI 12.3: half-life 5–6 days, median peak 24 h. Model uses 132 h (5.5 days) and 24 h. Checked 11 Nov 2026.',
  source_url='https://www.ema.europa.eu/en/documents/product-information/mounjaro-epar-product-information_en.pdf'
WHERE id='tirzepatide';
UPDATE substances SET
  source='Wegovy EU SmPC 5.2: half-life about 1 week, F 89%. Ozempic US PI 12.3: peak 1–3 days. Model uses 168 h and 48 h. Checked 11 Nov 2026.',
  source_url='https://www.ema.europa.eu/en/documents/product-information/wegovy-epar-product-information_en.pdf'
WHERE id='semaglutide';
-- Preserve every saved text byte. The API enforces the new per-line limits;
-- larger totals allow two Watch lines and five Tip lines with separators.
CREATE TABLE phase_text_overrides_v4 (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  substance_key TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('Rising','Peak','Falling','Low')),
  now_text TEXT NOT NULL CHECK(length(now_text)<=120),
  watch_text TEXT NOT NULL CHECK(length(watch_text)<=241),
  tip_text TEXT NOT NULL CHECK(length(tip_text)<=604),
  PRIMARY KEY(user_id,substance_key,phase)
);
INSERT INTO phase_text_overrides_v4 SELECT * FROM phase_text_overrides;
DROP TABLE phase_text_overrides;
ALTER TABLE phase_text_overrides_v4 RENAME TO phase_text_overrides;
