-- 설정 화면 비밀번호를 앱 안에서 바꿀 수 있는 4자리 PIN으로 관리한다(단일 행).
-- 이 테이블에 행이 없으면(아직 한 번도 설정 안 함) 로그인은 SETTINGS_PASSWORD 환경변수로 대신 확인한다(부트스트랩).
CREATE TABLE IF NOT EXISTS settings_auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pin_hash TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
