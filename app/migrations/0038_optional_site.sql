-- An injection's site is optional (484). 0012's two triggers required one; a dose by mouth still
-- cannot have one. Only these two triggers are replaced, by the same names. No row changes.
DROP TRIGGER jab_route_insert;
DROP TRIGGER jab_route_update;
CREATE TRIGGER jab_route_insert BEFORE INSERT ON jabs WHEN NEW.site_id IS NOT NULL BEGIN
  SELECT CASE WHEN COALESCE((SELECT route FROM brands WHERE id=NEW.brand_id),(SELECT route FROM custom_medications WHERE user_id=NEW.user_id AND id=NEW.custom_id),(SELECT route FROM substances WHERE id=NEW.substance_id))='By mouth' THEN RAISE(ABORT,'Site does not match medication route') END;
END;
CREATE TRIGGER jab_route_update BEFORE UPDATE ON jabs WHEN NEW.site_id IS NOT NULL BEGIN
  SELECT CASE WHEN COALESCE((SELECT route FROM brands WHERE id=NEW.brand_id),(SELECT route FROM custom_medications WHERE user_id=NEW.user_id AND id=NEW.custom_id),(SELECT route FROM substances WHERE id=NEW.substance_id))='By mouth' THEN RAISE(ABORT,'Site does not match medication route') END;
END;
