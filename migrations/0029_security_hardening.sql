ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS login_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  username_attempted TEXT NOT NULL,
  event_type TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_login_log_time ON login_log(occurred_at);
CREATE INDEX IF NOT EXISTS idx_login_log_user ON login_log(user_id);

CREATE TABLE IF NOT EXISTS business_hours_exceptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at TEXT,
  resolved_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_bhe_user ON business_hours_exceptions(user_id);
CREATE INDEX IF NOT EXISTS idx_bhe_status ON business_hours_exceptions(status, requested_date);

CREATE TABLE IF NOT EXISTS download_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  username_snapshot TEXT,
  filename TEXT NOT NULL,
  target_label TEXT,
  download_type TEXT NOT NULL,
  ip TEXT,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_download_log_time ON download_log(occurred_at);

CREATE TABLE IF NOT EXISTS capture_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  username_snapshot TEXT,
  event_type TEXT NOT NULL,
  page_path TEXT,
  context_label TEXT,
  ip TEXT,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_capture_log_time ON capture_log(occurred_at);

CREATE TABLE IF NOT EXISTS admin_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  target_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  read_at TEXT,
  email_sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_notif_unread ON admin_notifications(read_at);
