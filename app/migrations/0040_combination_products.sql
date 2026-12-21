-- Glemway/CagriSema step 2 (CP3): the combination products' catalog rows. Inserts and one new table only:
-- no existing row changes, so nothing is backfilled. Apply once through the D1 migration manager after
-- 0039; no client BEGIN/COMMIT. Deploy the Worker that hides these rows first (server/combination.js,
-- COMBINATION_ENABLED); the scratch D1 rehearsal and the order are in DEPLOY.md.
--
-- One product, two catalog entries with one composition (Daniel 63715): "CagriSema" (drug name) and
-- "Glemway" (brand). Each brand row stores semaglutide, its first component, as its substance (the
-- anchor). Doses, plans and planned doses therefore keep exactly one substance_id or custom_id, and doses
-- keep FOREIGN KEY(brand_id,substance_id) REFERENCES brands(id,substance_id), with no table rebuilt.
-- brand_components lists every component in label order, each at the full recorded dose: a dose of 1.7
-- is 1.7 mg of each.
INSERT INTO substances(id,name,half_life,tmax,bioavailability,source,source_url,warning,route) VALUES
('cagrilintide','Cagrilintide',168,48,0.82,'Glemway PI 12.3 (Dec 2026, ref. 5923872): cagrilintide half-life about 1 week, peak 1–3 days, F 82%. Model uses 168 h, 48 h and F 82%. Checked 18 Dec 2026.','https://www.novo-pi.com/glemway.pdf','','Injection');
INSERT INTO brands(id,substance_id,name,route) VALUES
('cagrisema','semaglutide','CagriSema','Injection'),
('glemway','semaglutide','Glemway','Injection');
CREATE TABLE brand_components (
  brand_id TEXT NOT NULL REFERENCES brands(id),
  substance_id TEXT NOT NULL REFERENCES substances(id),
  position INTEGER NOT NULL CHECK(position >= 1),
  PRIMARY KEY(brand_id,substance_id), UNIQUE(brand_id,position)
);
INSERT INTO brand_components(brand_id,substance_id,position) VALUES
('cagrisema','semaglutide',1),('cagrisema','cagrilintide',2),
('glemway','semaglutide',1),('glemway','cagrilintide',2);

-- Refuse to run unless both products are anchored as expected: each brand row stores semaglutide,
-- every combination's first component is the substance its brand row stores, positions run 1..n with
-- at least two components, every component has a level model, and every reference in the database
-- resolves. A failed CHECK names its column and aborts the migration; nothing above is kept.
CREATE TABLE combination_products_check (
  wrong_anchor INTEGER NOT NULL CHECK(wrong_anchor=0),
  unanchored INTEGER NOT NULL CHECK(unanchored=0),
  broken_order INTEGER NOT NULL CHECK(broken_order=0),
  without_model INTEGER NOT NULL CHECK(without_model=0),
  foreign_key_errors INTEGER NOT NULL CHECK(foreign_key_errors=0)
);
INSERT INTO combination_products_check SELECT
  2-(SELECT count(*) FROM brands WHERE id IN ('cagrisema','glemway') AND substance_id='semaglutide'),
  (SELECT count(*) FROM brands b WHERE b.id IN (SELECT brand_id FROM brand_components)
    AND NOT EXISTS(SELECT 1 FROM brand_components c WHERE c.brand_id=b.id AND c.position=1 AND c.substance_id=b.substance_id)),
  (SELECT count(*) FROM (SELECT brand_id FROM brand_components GROUP BY brand_id HAVING count(*)<2 OR max(position)<>count(*))),
  (SELECT count(*) FROM brand_components c JOIN substances s ON s.id=c.substance_id
    WHERE NOT (s.half_life>0 AND s.tmax>0 AND s.bioavailability>0)),
  (SELECT count(*) FROM pragma_foreign_key_check);
DROP TABLE combination_products_check;
