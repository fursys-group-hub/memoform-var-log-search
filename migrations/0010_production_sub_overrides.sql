-- 생산기록(빠른 시편 기록 포함)별 하위 항목 수정값. 레시피 기준값/수정값 위에 이 생산기록에서만 바꾼 값을 둔다.
-- component_material_id가 NULL인 행은 '이 생산기록에서는 하위 항목을 모두 비움'을 표시하는 표식이다.
CREATE TABLE IF NOT EXISTS production_sub_components (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  production_id INTEGER NOT NULL REFERENCES production_records(id) ON DELETE CASCADE,
  parent_material_id INTEGER NOT NULL REFERENCES materials(id),
  component_material_id INTEGER REFERENCES materials(id),
  amount REAL NOT NULL DEFAULT 0,
  unit TEXT,
  seq INTEGER NOT NULL DEFAULT 0,
  UNIQUE(production_id, parent_material_id, component_material_id)
);
CREATE INDEX IF NOT EXISTS idx_production_sub_production ON production_sub_components(production_id);
