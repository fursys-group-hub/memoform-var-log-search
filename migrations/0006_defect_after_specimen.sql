-- 불량 대응에 '조치 후 시편' 연결을 선택적으로 추가한다(상세 화면의 조치 전후 비교용).
-- 메모 텍스트로 시편번호를 추정하지 않고, 이 명시적 FK로만 전후 관계를 확정한다.
ALTER TABLE defect_responses ADD COLUMN after_production_id INTEGER REFERENCES production_records(id);
CREATE INDEX IF NOT EXISTS idx_defect_after_production ON defect_responses(after_production_id);
