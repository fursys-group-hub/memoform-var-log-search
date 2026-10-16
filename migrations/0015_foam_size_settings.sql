-- [설정 > 발포 사이즈·보정 설정] + [블럭 배합 계산 > 높이 보정하기]용 테이블.
-- 이미 설정이 있으면(재실행 시) 덮어쓰지 않는다(INSERT OR IGNORE).
CREATE TABLE IF NOT EXISTS foam_size_dimensions (
  size TEXT PRIMARY KEY,
  width_cm REAL NOT NULL,
  depth_cm REAL NOT NULL
);
INSERT OR IGNORE INTO foam_size_dimensions (size, width_cm, depth_cm) VALUES
  ('S', 100, 210),
  ('SS', 120, 210),
  ('Q', 160, 210),
  ('K', 176, 215),
  ('KK', 190, 215);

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
