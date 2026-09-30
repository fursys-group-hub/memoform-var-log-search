-- 원료 행에 역할/단위 오버라이드 추가, 불량 대응 이력 테이블 추가
-- 실제 배합값 없음 (데이터는 앱에서 사용자가 입력)

ALTER TABLE recipe_materials ADD COLUMN role TEXT;
ALTER TABLE recipe_materials ADD COLUMN unit TEXT;

CREATE TABLE IF NOT EXISTS defect_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO defect_types (key, label, sort_order) VALUES
  ('shrinkage', '수축', 1),
  ('hardness_high', '경도 상한', 2),
  ('hardness_low', '경도 하한', 3),
  ('other', '기타', 4);

CREATE TABLE IF NOT EXISTS defect_responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at TEXT NOT NULL,
  product_type TEXT,
  production_id INTEGER REFERENCES production_records(id),
  defect_type_id INTEGER REFERENCES defect_types(id),
  description TEXT,
  condition_note TEXT,
  cause TEXT,
  action_taken TEXT,
  result_after TEXT,
  author TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_defect_occurred ON defect_responses(occurred_at);

CREATE TABLE IF NOT EXISTS defect_variable_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  defect_id INTEGER NOT NULL REFERENCES defect_responses(id) ON DELETE CASCADE,
  variable_key TEXT NOT NULL,
  before_value TEXT,
  after_value TEXT
);
