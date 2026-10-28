-- 임시 권한: 페이지+작업 단위로 만료 시각을 두고, 상시 권한(user_permissions)과는 별도로 관리한다.
-- 만료돼도 상시 권한에는 영향이 없다. 한 사용자+페이지+작업당 한 행만 두고(UNIQUE), 재부여·연장은
-- 그 행을 갱신한다 - 변경 이력은 audit_log에 남기고 이 표는 '현재 상태'만 보존한다.
CREATE TABLE IF NOT EXISTS temp_permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_key TEXT NOT NULL,
  action TEXT NOT NULL,
  granted_by INTEGER,
  granted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by INTEGER,
  UNIQUE(user_id, page_key, action)
);
CREATE INDEX IF NOT EXISTS idx_temp_permissions_user ON temp_permissions(user_id);
CREATE INDEX IF NOT EXISTS idx_temp_permissions_expires ON temp_permissions(expires_at);
