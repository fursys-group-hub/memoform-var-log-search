-- 레시피 총량/액비(배합 재계산)와 [블럭 배합 계산] PNG 다운로드 기록
ALTER TABLE recipes ADD COLUMN total_weight_kg REAL;
ALTER TABLE recipes ADD COLUMN liquid_ratio_mdi REAL;
-- 역할이 없는 원료를 이 레시피에서만 POL/MDI 계산용으로 분류한 값('pol'|'mdi'). 원료 기본 역할(default_role)은 바꾸지 않는다.
ALTER TABLE recipe_materials ADD COLUMN calc_group TEXT;

-- 블럭 배합 계산에서 시험발포(생산)기록을 기준으로 PNG를 다운로드하면 남기는 기록.
CREATE TABLE IF NOT EXISTS block_blend_downloads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  production_id INTEGER NOT NULL REFERENCES production_records(id) ON DELETE CASCADE,
  downloaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sizes_json TEXT
);
