CREATE TABLE IF NOT EXISTS login_message_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  message TEXT,
  enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
