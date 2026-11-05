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
  total_weight_kg REAL,
  liquid_ratio_mdi REAL,
  -- 사이즈별 목표 총 원료량(POL+MDI, kg) - [블럭 배합 계산]에서 레시피 선택 시 자동 입력된다.
  -- 미등록은 NULL(0으로 계산하지 않음). 기존 원료 구성·총량/액비와는 별개의 값이다.
  size_target_s REAL,
  size_target_ss REAL,
  size_target_q REAL,
  size_target_k_kk REAL,
  is_active INTEGER NOT NULL DEFAULT 1,
  deactivated_at TEXT, -- 비활성화(삭제) 시각 - [설정 > 재활성화 리스트]의 비활성 레시피 목록에 표시
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  code TEXT,
  unit TEXT NOT NULL DEFAULT 'kg',
  default_role TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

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

-- 대외비: amount는 사용자가 앱에서 입력한 값만 저장한다.
CREATE TABLE IF NOT EXISTS recipe_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  amount REAL NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0,
  role TEXT,
  unit TEXT,
  calc_group TEXT, -- 역할이 없을 때 이 레시피에서만 POL/MDI 계산용으로 고른 배합군('pol'|'mdi')
  UNIQUE(recipe_id, material_id)
);

-- 블럭 배합 계산(레시피/시험발포 기준 모두)에서 PNG를 다운로드하면 남기는 기록 - 날짜순/제품별로 모아보는 용도.
-- downloaded_at = '계산 확정' 시각(계산 확정 자체가 이 기록을 만든다 - 다운로드는 기록을 새로 만들지 않는다).
CREATE TABLE IF NOT EXISTS block_blend_downloads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref_type TEXT NOT NULL, -- 'recipe' | 'production'
  ref_id INTEGER NOT NULL,
  product_type TEXT,
  base_name TEXT,
  downloaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sizes_json TEXT,
  results_json TEXT,
  worker TEXT,
  recipe_version_snapshot TEXT,
  -- 복원 가능한 삭제(계산 이력) - [설정 > 재활성화 리스트 > 삭제된 계산 이력]에서 사유·일시·작업자와 함께 보여주고 복원할 수 있다.
  deleted_at TEXT,
  delete_reason TEXT,
  deleted_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_block_blend_downloads_product ON block_blend_downloads(product_type);
CREATE INDEX IF NOT EXISTS idx_block_blend_downloads_ref ON block_blend_downloads(ref_type, ref_id);

-- 사이즈별 실제 발포 바닥 치수(cm) - [블럭 배합 계산 > 높이 보정하기]에서 조회하며 계산 코드에 치수를
-- 하드코딩하지 않는다. 설정 화면에서 바꿔도 기존 레시피·발포기록·계산 이력은 그대로 보존된다.
-- 사이즈는 S·SS·Q·K/KK(내부 식별자 K_KK) 네 가지로 통일한다 - K와 KK는 치수·목표총량·POL·MDI를
-- 하나로만 다루고 별도 입력을 두지 않는다. width_cm/depth_cm이 NULL이면 미등록(0으로 계산하지 않음).
-- needs_resolution=1이면 과거 K·KK 값이 서로 달라 자동 병합하지 않은 상태 - 새 기준값을 등록해야 풀린다.
-- 사이즈별 실제 발포 바닥 치수(cm) - 기본 배합(목표 총량·POL·MDI)은 S·SS·Q·K/KK로 통일하지만, 높이
-- 보정은 K·KK의 바닥 면적이 서로 달라(176x215cm vs 190x215cm) 치수·보정계수를 각각 따로 관리한다.
-- 미등록(NULL)은 호출부에서 '치수 미등록'으로 취급하고 0으로 계산하지 않는다.
CREATE TABLE IF NOT EXISTS foam_size_dimensions (
  size TEXT PRIMARY KEY,
  width_cm REAL,
  depth_cm REAL
);
-- 최초 등록값 - 이미 설정이 있으면(재실행 시) 덮어쓰지 않는다.
INSERT OR IGNORE INTO foam_size_dimensions (size, width_cm, depth_cm) VALUES
  ('S', 100, 210),
  ('SS', 120, 210),
  ('Q', 160, 210),
  ('K', 176, 215),
  ('KK', 190, 215);

-- 과거(한때 K_KK로 통합을 시도했던 시점)의 치수 이력 보존용 - 지금은 조회하지 않지만 참고용으로 남긴다.
CREATE TABLE IF NOT EXISTS foam_size_dimensions_legacy (
  size TEXT PRIMARY KEY,
  width_cm REAL NOT NULL,
  depth_cm REAL NOT NULL,
  archived_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- 제품·사이즈별 높이 보정계수(실측, 선택 등록) - K·KK도 각각 따로 등록한다. 등록이 없으면 호출부에서
-- 1(이론 추정값)을 적용한다.
CREATE TABLE IF NOT EXISTS foam_size_corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_type TEXT NOT NULL,
  size TEXT NOT NULL,
  factor REAL NOT NULL,
  measured_at TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(product_type, size)
);
CREATE INDEX IF NOT EXISTS idx_foam_size_corrections_product ON foam_size_corrections(product_type);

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
  baseline_snapshot_json TEXT, -- 레시피/이전 발포기록을 불러온 시점의 값(비교 기준) - 변경 강조 표시용, 원본이 바뀌어도 고정
  production_time TEXT, -- 발포 시각(HH:MM, 선택) - 외부 날씨 참고값 조회 기준. 신규 기록은 현재 시각 기본, 과거 기록은 직접 지정.
  -- 외부 날씨 참고값(설정된 장소·위 발포 시각 기준) - 좌표는 저장하지 않는다. 항목별로 자동/현장 출처를 따로 두고,
  -- 수정해도 원래 자동값은 weather_meta_json에 그대로 보존한다(재조회 시 비교·복원용).
  outdoor_temp_c REAL,
  outdoor_humidity_pct REAL,
  outdoor_temp_source TEXT, -- 'auto_weather' | 'manual'
  outdoor_humidity_source TEXT,
  weather_meta_json TEXT, -- { provider, data_kind, observed_at, queried_for, auto_temp_c, auto_humidity_pct }
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_production_date ON production_records(production_date);
CREATE INDEX IF NOT EXISTS idx_production_specimen ON production_records(specimen_no);

-- 온습도 조회 장소(관리자 설정, 단일 행) - 정확한 좌표는 이 설정 조회(관리자 화면)에서만 그대로 노출하고,
-- 날씨 조회 결과·생산기록·로그·오류 메시지에는 절대 포함하지 않는다. 이전 값의 별도 이력은 두지 않는다
-- (덮어쓰기만 함). 미설정 상태(행 없음)로 시작 - 실제 위치를 코드/배포물/기본값에 넣지 않는다.
CREATE TABLE IF NOT EXISTS weather_location_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT,
  input_type TEXT NOT NULL DEFAULT 'latlon', -- 'plus_code' | 'latlon'
  plus_code TEXT,
  latitude REAL,
  longitude REAL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Seoul',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- 같은 장소·시간대 조회 결과 캐시 - 캐시 키는 좌표+시간을 해시한 값이라 평문 좌표가 남지 않는다.
CREATE TABLE IF NOT EXISTS weather_cache (
  cache_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  data_kind TEXT, -- 'model' | 'forecast' (관측값이라고 표현하지 않음)
  observed_at TEXT, -- 공급자가 제공한 데이터 기준 시각(UTC)
  temperature_c REAL,
  humidity_pct REAL,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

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
-- data_type: 'number' | 'text' | 'pass_fail' | 'issue_check'('미확인'/'이상 없음'/'이상 있음' 중 선택, 이상
-- 있음일 때만 상세 입력). is_required=1이면 그 값이 없거나(min/max) 규격이 등록되지 않은 경우
-- 화면에서 자동 합격 '판정안'을 제시하지 않는다(최종 판정은 검사자가 한다).
CREATE TABLE IF NOT EXISTS quality_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  unit TEXT,
  data_type TEXT NOT NULL DEFAULT 'number',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  min_value REAL,
  max_value REAL,
  is_required INTEGER NOT NULL DEFAULT 0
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
-- 필수 항목은 밀도·경도·외관 세 가지만 둔다(나머지는 '추가 검사' - 비어 있어도 검사 완료 가능).
-- is_required=1 항목은 값이 없으면(외관은 '미확인') 자동 합격 판정안을 내지 않는다. 값이 있는데 승인
-- 규격만 없으면 막지 않고, 범위 판정은 참고로만 안내한다(검사자가 값으로 직접 판정).
-- 밀도·경도의 합격 규격은 quality_items.min/max(입력 허용범위, 오입력 방지용)가 아니라
-- quality_product_specs(제품별 승인 규격)로 따로 둔다.
INSERT OR IGNORE INTO quality_items (key, label, unit, data_type, sort_order, min_value, max_value, is_required) VALUES
  ('density', '밀도', 'kg/m3', 'number', 1, 0, NULL, 1),
  ('hardness', '경도', NULL, 'number', 2, 0, NULL, 1),
  ('sag_factor', 'Sag Factor', NULL, 'number', 3, 0, 20, 0),
  ('tensile', '인장', NULL, 'number', 4, 0, NULL, 0),
  ('tear', '인열', NULL, 'number', 5, 0, NULL, 0),
  ('elongation', '연신율', '%', 'number', 6, 0, NULL, 0),
  ('appearance', '외관', NULL, 'issue_check', 7, NULL, NULL, 1),
  ('shrinkage', '수축', NULL, 'issue_check', 8, NULL, NULL, 0),
  ('bubble', '기포', NULL, 'issue_check', 9, NULL, NULL, 0),
  ('tearing', '찢어짐', NULL, 'issue_check', 10, NULL, NULL, 0),
  ('foreign_matter', '이물질', NULL, 'issue_check', 11, NULL, NULL, 0),
  ('pass_fail', '합불판정', NULL, 'pass_fail', 12, NULL, NULL, 0);

-- 제품(product_type)·항목별 승인 규격(합격 범위) - 밀도·경도 등에서 '입력 허용범위'와 분리된 실제 판정 기준.
-- 등록되지 않은 제품·항목은 범위로 자동 판정하지 못하지만, 값이 입력되어 있으면 검사자가 그 값으로 합격을 줄 수 있다.
CREATE TABLE IF NOT EXISTS quality_product_specs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_type TEXT NOT NULL,
  item_key TEXT NOT NULL,
  min_value REAL,
  max_value REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(product_type, item_key)
);
CREATE INDEX IF NOT EXISTS idx_quality_product_specs_product ON quality_product_specs(product_type);

INSERT OR IGNORE INTO similarity_settings (variable_key, label, unit, weight, sort_order, min_value, max_value) VALUES
  ('polyol_kg', 'Polyol', 'kg', 1, 1, 0, NULL),
  ('mdi_kg', 'MDI', 'kg', 1, 2, 0, NULL),
  ('liquid_ratio', '액비', NULL, 1, 3, 0, NULL),
  ('room_temp_c', '실내온도', 'C', 1, 5, -50, 150),
  ('humidity_pct', '습도', '%', 1, 6, 0, 100),
  ('rise_height_mm', '발포높이', 'mm', 1, 7, 0, NULL),
  ('mdi_temp_c', 'MDI온도', 'C', 1, 9, -50, 150),
  ('pol_temp_c', 'POL온도', 'C', 1, 10, -50, 150);
-- 원료온도는 신규 생산 입력·검색조건에서 제거한다(MDI/POL 온도로 대체) - 과거 데이터·항목 자체는 보존하고
-- 기본값만 비활성(사용 안 함)으로 둔다(설정 화면에서 다시 켤 수 있음).
INSERT OR IGNORE INTO similarity_settings (variable_key, label, unit, weight, sort_order, min_value, max_value, is_enabled) VALUES
  ('material_temp_c', '원료온도', 'C', 1, 4, -50, 150, 0);

-- 시편번호(YYMMDD_순번)를 발포일 기준으로 서버가 발급하기 위한 날짜별 카운터. 삭제된 생산기록이
-- 있어도 줄어들지 않는다(번호 재사용 방지).
CREATE TABLE IF NOT EXISTS specimen_no_counters (
  production_date TEXT PRIMARY KEY,
  next_seq INTEGER NOT NULL DEFAULT 1
);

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
  after_production_id INTEGER REFERENCES production_records(id),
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

-- 레시피별 하위 항목 수정값(기준값 위에 덮어쓰기). component_material_id NULL = 하위 항목 모두 비움 표식.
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

-- 생산기록(빠른 시편 기록 포함)별 하위 항목 수정값. 레시피 기준값/수정값 위에 이 생산기록에서만 바꾼 값을 둔다.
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

-- 고정 배합판(메인 화면) - 제품(엘라스틱/레코텍/테롤12/테롤16/테롤22) x 계절(여름/겨울) 10칸에
-- 확정 계산(block_blend_downloads) 저장본을 등록해 보여준다.
CREATE TABLE IF NOT EXISTS recipe_board_mapping (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL UNIQUE REFERENCES recipes(id) ON DELETE CASCADE,
  product_key TEXT NOT NULL,
  season TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- 배치 이력(추가만 하는 로그) - 한 칸의 '현재' 값은 그 칸에서 id가 가장 큰 행이다. 되돌리기는 과거
-- 행의 calc_id로 새 행을 추가하는 것으로 처리한다(이력을 지우지 않음).
CREATE TABLE IF NOT EXISTS blend_board_registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_key TEXT NOT NULL,
  season TEXT NOT NULL,
  calc_id INTEGER NOT NULL REFERENCES block_blend_downloads(id),
  registered_by TEXT,
  registered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_blend_board_slot ON blend_board_registrations(product_key, season, id);

-- 설정 화면 비밀번호(4자리 PIN) - 앱 안의 [비밀번호 설정]에서 바꿀 수 있다. 행이 없으면(부트스트랩)
-- SETTINGS_PASSWORD 환경변수로 로그인을 대신 확인한다.
CREATE TABLE IF NOT EXISTS settings_auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pin_hash TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- [세부배합비 보정 계산] 결과를 기존 생산기록에 연결해 저장한다 - 원본 레시피는 건드리지 않는다.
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

-- 개인 로그인 · 사용자별 권한 · 변경 로그. 기존 공용 PIN(settings_auth)은 이 전환과 함께 더 이상
-- 코드에서 쓰지 않는다(테이블 자체는 남겨 둬도 무해하므로 그대로 둔다).
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  email TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_super_admin INTEGER NOT NULL DEFAULT 0,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  is_locked INTEGER NOT NULL DEFAULT 0, -- 5회 연속 실패 시 영구 잠금(관리자가 reset-password로만 해제) - locked_until(15분 자동 해제)은 더 이상 쓰지 않는다.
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

-- 권한이 없는 화면/동작에서 "권한 신청하기"를 누르면 생기는 대기 요청. 최종관리자만 수락/거절할 수 있다.
CREATE TABLE IF NOT EXISTS permission_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_key TEXT NOT NULL,
  action TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at TEXT,
  resolved_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_permission_requests_user ON permission_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_permission_requests_status ON permission_requests(status);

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

-- 로그인 성공/실패/영구잠금/잠긴계정으로의시도 - 존재하지 않는 아이디로 실패해도 같은 행 모양으로 남는다
-- (안내 문구를 노출하지 않는 것과 같은 이유로, 로그에서도 계정 존재 여부를 구분하는 컬럼을 따로 안 둔다).
CREATE TABLE IF NOT EXISTS login_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  username_attempted TEXT NOT NULL,
  event_type TEXT NOT NULL, -- 'success' | 'fail' | 'locked' | 'blocked'
  ip TEXT,
  user_agent TEXT,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_login_log_time ON login_log(occurred_at);
CREATE INDEX IF NOT EXISTS idx_login_log_user ON login_log(user_id);

-- 근무시간(08:30~17:30 KST) 외 사용 신청 - 행 자체가 신청/승인/반려 이력이다(별도 이력 테이블 없음).
CREATE TABLE IF NOT EXISTS business_hours_exceptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_date TEXT NOT NULL, -- 'YYYY-MM-DD' (KST)
  start_time TEXT NOT NULL, -- 'HH:MM' (KST)
  end_time TEXT NOT NULL, -- 'HH:MM' (KST)
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at TEXT,
  resolved_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_bhe_user ON business_hours_exceptions(user_id);
CREATE INDEX IF NOT EXISTS idx_bhe_status ON business_hours_exceptions(status, requested_date);

-- 다운로드 기록 - 이 앱에서 실제 다운로드는 [블럭 배합 계산] PNG 저장과 보안 로그 CSV 내보내기뿐이다.
CREATE TABLE IF NOT EXISTS download_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  username_snapshot TEXT,
  filename TEXT NOT NULL,
  target_label TEXT,
  download_type TEXT NOT NULL,
  ip TEXT,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_download_log_time ON download_log(occurred_at);

-- 캡쳐 시도 추적(최선 노력) - PrintScreen 키 입력·인쇄 시도·화면 이탈만 감지한다. OS 레벨 캡쳐·휴대폰
-- 촬영은 어떤 웹사이트도 감지할 수 없다(브라우저 구조적 한계) - 이 표는 "완전 차단"이 아니라 "추적용"이다.
CREATE TABLE IF NOT EXISTS capture_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  username_snapshot TEXT,
  event_type TEXT NOT NULL, -- 'printscreen' | 'print' | 'visibility_hidden'
  page_path TEXT,
  context_label TEXT,
  ip TEXT,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_capture_log_time ON capture_log(occurred_at);

-- 계정 잠금 등 최종관리자 알림 - 사이트 내 알림(read_at)과 메일 발송 시도 여부(email_sent_at)를 함께 남긴다.
CREATE TABLE IF NOT EXISTS admin_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  target_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  read_at TEXT,
  email_sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_notif_unread ON admin_notifications(read_at);

-- 공지사항 - is_published는 최종관리자만 바꿀 수 있는 '게시/게시중지' 상태다(내용 수정과 분리).
-- starts_at/ends_at(둘 다 선택)은 팝업 자동 표시 기간만 제한한다 - 기간이 끝나도 게시 상태면
-- 공지 목록·상세는 계속 보인다(게시중지해야만 목록에서도 사라진다).
CREATE TABLE IF NOT EXISTS notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  popup_summary TEXT,
  body TEXT NOT NULL,
  show_popup INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT,
  ends_at TEXT,
  is_published INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notices_published ON notices(is_published, starts_at, ends_at);

-- 사용자별 '하루 동안 안 보기' - 서버에 저장해 같은 계정의 PC·모바일 모두에 공통 적용한다(기기별
-- localStorage가 아님). 공지당 한 행만 두고(UNIQUE), 다시 누르면 dismissed_until만 갱신한다.
CREATE TABLE IF NOT EXISTS notice_dismissals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notice_id INTEGER NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
  dismissed_until TEXT NOT NULL,
  UNIQUE(user_id, notice_id)
);
CREATE INDEX IF NOT EXISTS idx_notice_dismissals_user ON notice_dismissals(user_id);

-- 로그인 화면 메시지 - weather_location_settings와 같은 '단일 행' 설정 패턴(id는 항상 1).
-- 로그인 전(비인증) 화면에서 보여줘야 하므로 조회(GET /api/auth/login-message)는 인증 없이 공개한다.
CREATE TABLE IF NOT EXISTS login_message_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  message TEXT,
  enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
