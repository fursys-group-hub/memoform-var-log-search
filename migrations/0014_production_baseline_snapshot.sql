-- 레시피/이전 발포기록을 불러온 시점의 값(비교 기준)을 기록에 함께 보존한다.
-- 원본 레시피가 나중에 바뀌어도 이 기록의 변경 강조 표시는 저장 시점 기준 그대로 유지된다.
ALTER TABLE production_records ADD COLUMN baseline_snapshot_json TEXT;
