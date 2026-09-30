-- 생산기록 실제 투입 원료(레시피와 별개, 자유 입력) + 조치상태 + 수정 이력 스냅샷
-- 실제 배합값 없음

CREATE TABLE IF NOT EXISTS production_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  production_id INTEGER NOT NULL REFERENCES production_records(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  amount REAL NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  role TEXT,
  unit TEXT,
  UNIQUE(production_id, material_id)
);

ALTER TABLE defect_responses ADD COLUMN status TEXT NOT NULL DEFAULT 'in_progress';

CREATE TABLE IF NOT EXISTS production_record_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  production_id INTEGER NOT NULL REFERENCES production_records(id) ON DELETE CASCADE,
  revised_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  snapshot_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_revisions_production ON production_record_revisions(production_id);
