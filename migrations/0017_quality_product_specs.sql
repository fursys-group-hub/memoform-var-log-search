-- 밀도·경도는 '입력 허용범위'(quality_items.min/max - 오입력 방지용)와 '제품 승인 규격'을 분리한다.
-- 승인 규격이 등록되지 않은 제품·항목은 자동 합격 판정을 내지 않는다(판정은 항상 검사자가 최종 확인).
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

-- 필수 항목은 밀도·경도·외관만으로 한정한다(나머지는 '추가 검사' - 비어 있어도 검사 완료 가능).
UPDATE quality_items SET is_required = 0 WHERE key IN ('sag_factor', 'tensile', 'tear', 'elongation');
UPDATE quality_items SET is_required = 1 WHERE key IN ('density', 'hardness', 'appearance');
