-- 기본 배합(목표 총량·POL·MDI)은 S·SS·Q·K/KK 공통 하나로 계속 유지한다(레시피 size_target_k_kk 그대로).
-- 다만 높이 보정은 K·KK의 바닥 면적이 서로 달라(176x215cm vs 190x215cm) 설정(치수·보정계수)을 다시
-- K·KK 각각으로 관리한다 - 0020에서 K_KK 하나로 합쳤던 것을 되돌리고, 그때 보존해 둔 과거 값을 그대로 복원한다
-- (임의 평균·선택 없음).

-- 1) foam_size_corrections - K_KK로 병합 시도할 때 쓰던 needs_resolution은 이제 의미가 없다(다시 분리해 관리하므로).
ALTER TABLE foam_size_corrections DROP COLUMN needs_resolution;

-- 2) foam_size_dimensions - K_KK 한 행을 K·KK 두 행으로 되돌린다. 0020에서 foam_size_dimensions_legacy에
--    보존해 둔 과거 값이 있으면 그대로 복원하고, 없으면(이 레시피 K·KK를 아예 써본 적 없는 경우) 미등록(NULL).
CREATE TABLE foam_size_dimensions_new (
  size TEXT PRIMARY KEY,
  width_cm REAL,
  depth_cm REAL
);
INSERT INTO foam_size_dimensions_new (size, width_cm, depth_cm)
SELECT size, width_cm, depth_cm FROM foam_size_dimensions WHERE size IN ('S', 'SS', 'Q');
INSERT INTO foam_size_dimensions_new (size, width_cm, depth_cm)
SELECT size, width_cm, depth_cm FROM foam_size_dimensions_legacy WHERE size IN ('K', 'KK');
INSERT OR IGNORE INTO foam_size_dimensions_new (size, width_cm, depth_cm) VALUES ('K', NULL, NULL), ('KK', NULL, NULL);

DROP TABLE foam_size_dimensions;
ALTER TABLE foam_size_dimensions_new RENAME TO foam_size_dimensions;
