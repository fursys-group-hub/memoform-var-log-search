-- 원료 자체가 하위 배합(BOM)을 가질 수 있게 한다(1단계) - 예: A Pol = 1 Base Pol + 2 Base Pol + 가교제 + H2O.
-- 레시피 화면에서 상위 사용량에 비례해 하위 구성을 환산해 보여주는 용도이며, 생산기록 소모량 계산에는 쓰지 않는다.
CREATE TABLE IF NOT EXISTS material_components (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  component_material_id INTEGER NOT NULL REFERENCES materials(id),
  amount REAL NOT NULL,
  unit TEXT,
  seq INTEGER NOT NULL DEFAULT 0,
  UNIQUE(parent_material_id, component_material_id)
);
CREATE INDEX IF NOT EXISTS idx_material_components_parent ON material_components(parent_material_id);
