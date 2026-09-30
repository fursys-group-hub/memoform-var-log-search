-- 항목별 검증 범위(min/max) 컬럼 추가 + MDI/POL 온도 변수 추가(기존 원료온도는 보존)
ALTER TABLE quality_items ADD COLUMN min_value REAL;
ALTER TABLE quality_items ADD COLUMN max_value REAL;

ALTER TABLE similarity_settings ADD COLUMN min_value REAL;
ALTER TABLE similarity_settings ADD COLUMN max_value REAL;

UPDATE quality_items SET min_value = 0 WHERE key IN ('density','hardness','tensile','tear','elongation');
UPDATE quality_items SET min_value = 0, max_value = 20 WHERE key = 'sag_factor';

UPDATE similarity_settings SET min_value = 0 WHERE variable_key IN ('polyol_kg','mdi_kg','liquid_ratio','rise_height_mm');
UPDATE similarity_settings SET min_value = 0, max_value = 100 WHERE variable_key = 'humidity_pct';
UPDATE similarity_settings SET min_value = -50, max_value = 150 WHERE variable_key = 'material_temp_c';

INSERT OR IGNORE INTO similarity_settings (variable_key, label, unit, weight, min_value, max_value, sort_order) VALUES
  ('mdi_temp_c', 'MDI온도', 'C', 1, -50, 150, 9),
  ('pol_temp_c', 'POL온도', 'C', 1, -50, 150, 10);
