-- 개인 로그인 · 사용자별 권한 · 변경 로그. 기존 공용 PIN(settings_auth)은 이 전환과 함께 더 이상
-- 코드에서 쓰지 않는다(테이블 자체는 남겨 둬도 무해하므로 그대로 둔다).
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  is_super_admin INTEGER NOT NULL DEFAULT 0,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS user_permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_key TEXT NOT NULL,
  can_view INTEGER NOT NULL DEFAULT 0,
  can_create INTEGER NOT NULL DEFAULT 0,
  can_edit INTEGER NOT NULL DEFAULT 0,
  can_delete INTEGER NOT NULL DEFAULT 0,
  can_purge INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, page_key)
);
CREATE INDEX IF NOT EXISTS idx_user_permissions_user ON user_permissions(user_id);

-- 서명만 된 무상태 토큰이 아니라 실제 행으로 둔다 - 비활성화·권한 회수가 이미 발급된 세션에도
-- 즉시 반영되려면(요청마다 DB를 다시 봐야 함) 토큰 안에 권한을 박아 넣는 방식은 쓸 수 없다.
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- user_id는 FK를 걸지 않는다 - 계정이 최종 삭제돼도 로그 행은 그대로 남아야 하므로, 작업 당시
-- 아이디·이름·소속을 스냅샷 컬럼에 그대로 보존한다.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  username_snapshot TEXT,
  name_snapshot TEXT,
  department_snapshot TEXT,
  action_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  target_type TEXT NOT NULL,
  target_id TEXT,
  action_type TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_log(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_log(action_at);
