-- oauth-open-1 (474a). Additive: no rebuild or drop. Apply before the Worker.
-- One registry row stands for every unverified app. Its origin is not a web
-- address, so it can never match a client or a redirect. Its switches close open
-- sign-in (enabled) or one route (allow_dcr, allow_cimd) without a deployment.
INSERT INTO api_oauth_origins(origin,label,allow_paths,enabled,allow_cimd,allow_dcr)
  VALUES('unverified:','Unverified app',1,1,1,1);
-- Private-use redirects without a reverse-domain scheme, allowed one by one and
-- exactly. They stay unverified. This one is Cursor's documented callback.
INSERT INTO api_oauth_redirects(origin,redirect_uri)
  VALUES('unverified:','cursor://anysphere.cursor-mcp/oauth/callback');
-- What the person was shown. Existing connections and requests are verified.
ALTER TABLE api_oauth_connections ADD COLUMN unverified INTEGER NOT NULL DEFAULT 0 CHECK(unverified IN (0,1));
ALTER TABLE api_oauth_requests ADD COLUMN unverified INTEGER NOT NULL DEFAULT 0 CHECK(unverified IN (0,1));
-- Finds registrations that no longer have a connection.
CREATE INDEX api_oauth_connections_client ON api_oauth_connections(client_id);
-- The same fixed buckets as api_oauth_ingress, for unverified registrations per hour.
CREATE TABLE api_oauth_open_ingress (
  bucket INTEGER PRIMARY KEY CHECK(bucket BETWEEN 0 AND 256),
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
