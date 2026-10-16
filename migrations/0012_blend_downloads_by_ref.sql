-- 블럭 배합 계산 다운로드 기록을 레시피 기준까지 포함하도록 확장하고(기존엔 생산기록 전용),
-- 제품별 검색·날짜순 조회를 위해 product_type/base_name을 함께 저장한다. (기존 행 0건 확인 후 재생성)
DROP TABLE IF EXISTS block_blend_downloads;

CREATE TABLE block_blend_downloads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref_type TEXT NOT NULL, -- 'recipe' | 'production'
  ref_id INTEGER NOT NULL,
  product_type TEXT,
  base_name TEXT,
  downloaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sizes_json TEXT,
  results_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_block_blend_downloads_product ON block_blend_downloads(product_type);
CREATE INDEX IF NOT EXISTS idx_block_blend_downloads_ref ON block_blend_downloads(ref_type, ref_id);
