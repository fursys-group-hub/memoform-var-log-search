-- 사이즈를 S·SS·Q·K/KK(내부 식별자 K_KK)로 통일한다. K·KK는 치수·목표총량·POL·MDI를 하나로만 다룬다.

-- 1) 레시피별 사이즈 목표 총 원료량(POL+MDI, kg) - 신규 컬럼, 전부 NULL(미등록)로 시작한다(기존 레시피 호환).
ALTER TABLE recipes ADD COLUMN size_target_s REAL;
ALTER TABLE recipes ADD COLUMN size_target_ss REAL;
ALTER TABLE recipes ADD COLUMN size_target_q REAL;
ALTER TABLE recipes ADD COLUMN size_target_k_kk REAL;

-- 2) foam_size_corrections(보정계수) - 데이터가 없어 단순 컬럼 추가만 한다(병합 대상 행 없음).
ALTER TABLE foam_size_corrections ADD COLUMN needs_resolution INTEGER NOT NULL DEFAULT 0;

-- 3) foam_size_dimensions(치수) - 기존 K·KK 값을 K_KK로 병합한다. 과거 값은 이력 테이블에 그대로 보존하고,
--    두 값이 다르면(이 배포 기준 K=176cm, KK=190cm으로 서로 다름) 임의로 하나를 고르지 않고 NULL +
--    needs_resolution=1로 남겨 설정 화면에서 새 기준값을 직접 입력하도록 한다.
CREATE TABLE IF NOT EXISTS foam_size_dimensions_legacy (
  size TEXT PRIMARY KEY,
  width_cm REAL NOT NULL,
  depth_cm REAL NOT NULL,
  archived_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT OR IGNORE INTO foam_size_dimensions_legacy (size, width_cm, depth_cm)
SELECT size, width_cm, depth_cm FROM foam_size_dimensions WHERE size IN ('K', 'KK');

CREATE TABLE foam_size_dimensions_new (
  size TEXT PRIMARY KEY,
  width_cm REAL,
  depth_cm REAL,
  needs_resolution INTEGER NOT NULL DEFAULT 0,
  pending_note TEXT
);

INSERT INTO foam_size_dimensions_new (size, width_cm, depth_cm, needs_resolution, pending_note)
SELECT size, width_cm, depth_cm, 0, NULL FROM foam_size_dimensions WHERE size IN ('S', 'SS', 'Q');

INSERT INTO foam_size_dimensions_new (size, width_cm, depth_cm, needs_resolution, pending_note)
SELECT
  'K_KK',
  CASE WHEN k.width_cm IS NULL THEN kk.width_cm WHEN kk.width_cm IS NULL THEN k.width_cm
       WHEN k.width_cm = kk.width_cm THEN k.width_cm ELSE NULL END,
  CASE WHEN k.depth_cm IS NULL THEN kk.depth_cm WHEN kk.depth_cm IS NULL THEN k.depth_cm
       WHEN k.depth_cm = kk.depth_cm THEN k.depth_cm ELSE NULL END,
  CASE WHEN (k.width_cm IS NOT NULL AND kk.width_cm IS NOT NULL AND k.width_cm != kk.width_cm)
         OR (k.depth_cm IS NOT NULL AND kk.depth_cm IS NOT NULL AND k.depth_cm != kk.depth_cm)
       THEN 1 ELSE 0 END,
  CASE WHEN (k.width_cm IS NOT NULL AND kk.width_cm IS NOT NULL AND k.width_cm != kk.width_cm)
         OR (k.depth_cm IS NOT NULL AND kk.depth_cm IS NOT NULL AND k.depth_cm != kk.depth_cm)
       THEN '통합값 확인 필요 - 과거 K ' || COALESCE(k.width_cm, '-') || 'x' || COALESCE(k.depth_cm, '-') ||
            'cm / KK ' || COALESCE(kk.width_cm, '-') || 'x' || COALESCE(kk.depth_cm, '-') ||
            'cm (서로 달라 자동 병합하지 않음, 새 기준값을 입력하세요)'
       ELSE NULL END
FROM (SELECT 1 AS x)
LEFT JOIN foam_size_dimensions k ON k.size = 'K'
LEFT JOIN foam_size_dimensions kk ON kk.size = 'KK'
WHERE k.size IS NOT NULL OR kk.size IS NOT NULL;

DROP TABLE foam_size_dimensions;
ALTER TABLE foam_size_dimensions_new RENAME TO foam_size_dimensions;
