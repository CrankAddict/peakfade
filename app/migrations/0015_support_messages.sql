-- Add correspondence only. Existing tables, rows and triggers stay intact.
CREATE TABLE support_messages (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  topic TEXT NOT NULL CHECK(topic IN ('feature','bug','privacy','general')),
  message TEXT NOT NULL CHECK(length(message) BETWEEN 10 AND 4000),
  app_details TEXT CHECK(app_details IS NULL OR json_valid(app_details)),
  email_state TEXT NOT NULL DEFAULT 'pending' CHECK(email_state IN ('pending','sending','sent','failed')),
  emailed_at INTEGER,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
  last_attempt_at INTEGER,
  PRIMARY KEY(user_id,id)
);
CREATE INDEX support_messages_created ON support_messages(user_id,created_at);
