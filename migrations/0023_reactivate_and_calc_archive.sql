-- 레시피 재활성화 리스트(비활성화 일시 추적) + 블럭 배합 계산 이력의 복원 가능한 삭제(사유·일시·작업자).
-- 기존 값은 바꾸지 않고 컬럼만 추가한다.

ALTER TABLE recipes ADD COLUMN deactivated_at TEXT;

ALTER TABLE block_blend_downloads ADD COLUMN deleted_at TEXT;
ALTER TABLE block_blend_downloads ADD COLUMN delete_reason TEXT;
ALTER TABLE block_blend_downloads ADD COLUMN deleted_by TEXT;
