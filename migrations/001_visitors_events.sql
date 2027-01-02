BEGIN;

DROP TABLE IF EXISTS visits;

CREATE TABLE IF NOT EXISTS visitors (
  id UUID PRIMARY KEY,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  country TEXT,
  city TEXT
);

CREATE TABLE IF NOT EXISTS events (
  id BIGSERIAL PRIMARY KEY,
  visitor_id UUID NOT NULL REFERENCES visitors(id),
  type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  country TEXT,
  city TEXT,
  is_bot BOOLEAN NOT NULL DEFAULT false,
  bot_verdict TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notified_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS events_visitor_id_idx ON events(visitor_id);
CREATE INDEX IF NOT EXISTS events_created_at_idx ON events(created_at);
CREATE INDEX IF NOT EXISTS events_notified_at_idx ON events(notified_at) WHERE notified_at IS NULL;

COMMIT;
