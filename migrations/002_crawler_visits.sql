CREATE TABLE IF NOT EXISTS crawler_visits (
  id BIGSERIAL PRIMARY KEY,
  bot_name TEXT NOT NULL,
  path TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notified_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS crawler_visits_bot_name_idx ON crawler_visits(bot_name);
CREATE INDEX IF NOT EXISTS crawler_visits_notified_at_idx ON crawler_visits(notified_at) WHERE notified_at IS NULL;
