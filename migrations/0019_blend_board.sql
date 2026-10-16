-- 고정 배합판(메인 화면) - 제품(엘라스틱/레코텍/테롤12/테롤16/테롤22) x 계절(여름/겨울) 10칸에
-- 확정 계산(block_blend_downloads) 저장본을 등록해 보여준다.

-- 레시피 -> 배합판 기본 위치(제품·계절) 명시적 매핑. 이름 문자열로 추정하지 않고 이 표에 있는 것만 '기본 위치'로 제안한다.
CREATE TABLE IF NOT EXISTS recipe_board_mapping (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER NOT NULL UNIQUE REFERENCES recipes(id) ON DELETE CASCADE,
  product_key TEXT NOT NULL,
  season TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- 배치 이력(추가만 하는 로그) - 한 칸(product_key, season)의 '현재' 값은 그 칸에서 id가 가장 큰 행이다.
-- 되돌리기는 과거 행의 calc_id로 새 행을 추가하는 것으로 처리한다(이력을 지우지 않음).
CREATE TABLE IF NOT EXISTS blend_board_registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_key TEXT NOT NULL,
  season TEXT NOT NULL,
  calc_id INTEGER NOT NULL REFERENCES block_blend_downloads(id),
  registered_by TEXT,
  registered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_blend_board_slot ON blend_board_registrations(product_key, season, id);
