-- Round 4 part 3: the language saved on the account (42a), and the language a consent was shown in.
-- Additive only: two columns, no table rebuilt and no row rewritten.
-- An existing account reads 'en' (the column default), so it stays English until the person chooses.
-- The Worker creates a new account with NULL (nothing chosen yet), so the app follows this device, then the browser.
-- The Worker accepts only the languages the app ships; a CHECK here would need a table rebuild for each new language.
ALTER TABLE settings ADD COLUMN language TEXT DEFAULT 'en';
-- An older consent reads NULL: it was accepted before the language was recorded, when the app spoke English only.
ALTER TABLE account_consent ADD COLUMN language TEXT;
