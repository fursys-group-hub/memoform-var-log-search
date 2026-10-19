-- [세부배합비 보정 계산] 결과를 기존 생산기록에 연결해 저장한다 - 원본 레시피는 건드리지 않는다
-- (레시피/원료 테이블에는 쓰지 않고 읽기만 한다). rows_json에는 원료명·기준량·실제량·추가량을 그대로 보존한다.
CREATE TABLE IF NOT EXISTS blend_corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  production_id INTEGER NOT NULL REFERENCES production_records(id) ON DELETE CASCADE,
  recipe_id INTEGER REFERENCES recipes(id),
  recipe_name_snapshot TEXT,
  target_total_kg REAL,
  rows_json TEXT NOT NULL,
  warning TEXT,
  worker TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_blend_corrections_production ON blend_corrections(production_id);
