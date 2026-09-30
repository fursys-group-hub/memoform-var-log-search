-- FoamNote schema
-- 주의: 이 파일에는 실제 배합량/액비 값을 절대 포함하지 않는다.
-- materials/recipe_materials는 스키마만 정의하며 데이터는 앱에서 사용자가 직접 입력한다.

CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  product_type TEXT,
  category TEXT,
  target_density REAL,
  target_hardness REAL,
  version_label TEXT,
  note TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  code TEXT,
  unit TEXT NOT NULL DEFAULT 'kg',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- 대외비: amount는 사용자가 앱에서 입력한 값만 저장한다.
CREATE TABLE IF NOT EXISTS recipe_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  amount REAL NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  role TEXT,
  unit TEXT,
  UNIQUE(recipe_id, material_id)
);

-- 생산 시 실제 투입한 원료(레시피와 별개 기록, 자유 입력, 레시피 수정 영향 없음)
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

CREATE TABLE IF NOT EXISTS production_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  production_date TEXT NOT NULL,
  product_type TEXT,
  recipe_id INTEGER REFERENCES recipes(id),
  recipe_name_snapshot TEXT,
  size TEXT,
  lot TEXT,
  specimen_no TEXT,
  baseline_confirmed INTEGER,
  worker TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_production_date ON production_records(production_date);
CREATE INDEX IF NOT EXISTS idx_production_specimen ON production_records(specimen_no);

CREATE TABLE IF NOT EXISTS production_record_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  production_id INTEGER NOT NULL REFERENCES production_records(id) ON DELETE CASCADE,
  revised_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  snapshot_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_revisions_production ON production_record_revisions(production_id);

-- 생산 시 실측 변수 (EAV, 향후 항목 추가 시 마이그레이션 불필요)
CREATE TABLE IF NOT EXISTS production_variables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  production_id INTEGER NOT NULL REFERENCES production_records(id) ON DELETE CASCADE,
  variable_key TEXT NOT NULL,
  value_number REAL,
  value_text TEXT,
  UNIQUE(production_id, variable_key)
);
CREATE INDEX IF NOT EXISTS idx_prodvar_key ON production_variables(variable_key);

-- 품질검사 항목 카탈로그 (확장 가능)
CREATE TABLE IF NOT EXISTS quality_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  unit TEXT,
  data_type TEXT NOT NULL DEFAULT 'number',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  min_value REAL,
  max_value REAL
);

CREATE TABLE IF NOT EXISTS quality_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  production_id INTEGER NOT NULL REFERENCES production_records(id) ON DELETE CASCADE,
  quality_item_id INTEGER NOT NULL REFERENCES quality_items(id),
  value_number REAL,
  value_text TEXT,
  inspected_at TEXT,
  inspector TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(production_id, quality_item_id)
);

-- 유사조건 검색 가중치 + 생산변수 카탈로그(키/라벨/단위) 겸용
CREATE TABLE IF NOT EXISTS similarity_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  variable_key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  unit TEXT,
  weight REAL NOT NULL DEFAULT 1,
  is_enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  min_value REAL,
  max_value REAL
);

-- 초기 시드: 품질항목/변수카탈로그 이름만 (실제 수치 데이터 없음)
INSERT OR IGNORE INTO quality_items (key, label, unit, data_type, sort_order, min_value, max_value) VALUES
  ('density', '밀도', 'kg/m3', 'number', 1, 0, NULL),
  ('hardness', '경도', NULL, 'number', 2, 0, NULL),
  ('sag_factor', 'Sag Factor', NULL, 'number', 3, 0, 20),
  ('tensile', '인장', NULL, 'number', 4, 0, NULL),
  ('tear', '인열', NULL, 'number', 5, 0, NULL),
  ('elongation', '연신율', '%', 'number', 6, 0, NULL),
  ('appearance', '외관', NULL, 'text', 7, NULL, NULL),
  ('shrinkage', '수축', NULL, 'text', 8, NULL, NULL),
  ('bubble', '기포', NULL, 'text', 9, NULL, NULL),
  ('tearing', '찢어짐', NULL, 'text', 10, NULL, NULL),
  ('foreign_matter', '이물질', NULL, 'text', 11, NULL, NULL),
  ('pass_fail', '합불판정', NULL, 'pass_fail', 12, NULL, NULL);

INSERT OR IGNORE INTO similarity_settings (variable_key, label, unit, weight, sort_order, min_value, max_value) VALUES
  ('polyol_kg', 'Polyol', 'kg', 1, 1, 0, NULL),
  ('mdi_kg', 'MDI', 'kg', 1, 2, 0, NULL),
  ('liquid_ratio', '액비', NULL, 1, 3, 0, NULL),
  ('material_temp_c', '원료온도', 'C', 1, 4, -50, 150),
  ('room_temp_c', '실내온도', 'C', 1, 5, -50, 150),
  ('humidity_pct', '습도', '%', 1, 6, 0, 100),
  ('rise_height_mm', '발포높이', 'mm', 1, 7, 0, NULL),
  ('mdi_temp_c', 'MDI온도', 'C', 1, 9, -50, 150),
  ('pol_temp_c', 'POL온도', 'C', 1, 10, -50, 150);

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
  status TEXT NOT NULL DEFAULT 'in_progress',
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
