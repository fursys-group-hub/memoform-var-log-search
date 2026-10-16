-- 시편번호(YYMMDD_순번)를 발포일 기준으로 서버가 발급하기 위한 날짜별 카운터.
-- 삭제된 생산기록이 있어도 이 카운터는 줄어들지 않는다(번호 재사용 방지).
CREATE TABLE IF NOT EXISTS specimen_no_counters (
  production_date TEXT PRIMARY KEY,
  next_seq INTEGER NOT NULL DEFAULT 1
);

-- 원료온도는 신규 생산 입력·검색조건에서 제거한다(MDI/POL 온도로 대체) - 과거 데이터는 보존하고
-- 검색 중요도 설정에서만 비활성(사용 안 함)으로 바꾼다(필요하면 설정 화면에서 다시 켤 수 있음).
UPDATE similarity_settings SET is_enabled = 0 WHERE variable_key = 'material_temp_c';
