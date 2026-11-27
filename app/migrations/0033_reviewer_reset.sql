-- The daily receipt commits with the seed. No existing user is opted in.
CREATE TABLE reviewer_reset (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  local_day TEXT NOT NULL
);
