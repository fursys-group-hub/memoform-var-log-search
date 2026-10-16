-- 초보 작업자용 작업 흐름 개선:
-- 1) 품질검사 항목에 '필수' 플래그 추가 - 필수 항목이 누락되거나 규격(min/max)이 등록되지 않은 채로는
--    자동 합격 판정을 하지 않는다(화면에서 판정안으로만 보여주고 최종 판정은 검사자가 한다).
-- 2) 외관/수축/기포/찢어짐/이물질은 자유 텍스트 대신 '미확인/이상 없음/이상 있음' 중 선택하는 항목으로 전환.
--    (기존에 입력된 자유 텍스트 값은 그대로 보존되며, 화면에서 그 값을 그대로 보여준다 - 지우지 않음)
-- 3) 블럭 배합 계산 '계산 확정' 기록에 작업자·기준 레시피 버전 스냅샷을 함께 보존.
ALTER TABLE quality_items ADD COLUMN is_required INTEGER NOT NULL DEFAULT 0;
UPDATE quality_items SET data_type = 'issue_check' WHERE key IN ('appearance', 'shrinkage', 'bubble', 'tearing', 'foreign_matter');
-- 기본값: 이미 허용범위(min/max)가 등록되어 있던 수치 항목을 '필수'로 지정한다(관리자가 설정 화면에서 바꿀 수 있음).
UPDATE quality_items SET is_required = 1 WHERE key IN ('density', 'hardness', 'sag_factor', 'tensile', 'tear', 'elongation');

ALTER TABLE block_blend_downloads ADD COLUMN worker TEXT;
ALTER TABLE block_blend_downloads ADD COLUMN recipe_version_snapshot TEXT;
