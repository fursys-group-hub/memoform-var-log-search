-- 빠른 시편 기록: 시편번호(LOT와 별개 개념, 기존 LOT 값은 그대로 보존)와
-- '기준대로 발포' 확정 여부를 생산기록에 추가한다.
ALTER TABLE production_records ADD COLUMN specimen_no TEXT;
ALTER TABLE production_records ADD COLUMN baseline_confirmed INTEGER;
CREATE INDEX IF NOT EXISTS idx_production_specimen ON production_records(specimen_no);
