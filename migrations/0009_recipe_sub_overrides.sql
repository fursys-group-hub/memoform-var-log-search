-- 레시피별 하위 항목 수정값(기준값 위에 덮어쓰는 레시피 전용 값). 다른 레시피·원료 기준값에는 영향을 주지 않는다.
-- component_material_id가 NULL인 행은 '이 레시피에서는 하위 항목을 모두 비움'을 표시하는 표식이다.
CREATE TABLE IF NOT EXISTS recipe_sub_components (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  parent_material_id INTEGER NOT NULL REFERENCES materials(id),
  component_material_id INTEGER REFERENCES materials(id),
  amount REAL NOT NULL DEFAULT 0,
  unit TEXT,
  seq INTEGER NOT NULL DEFAULT 0,
  UNIQUE(recipe_id, parent_material_id, component_material_id)
);
CREATE INDEX IF NOT EXISTS idx_recipe_sub_recipe ON recipe_sub_components(recipe_id);
