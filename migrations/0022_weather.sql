-- 설정된 장소·발포 시각 기반 온습도 자동 입력. 좌표는 관리자 설정 조회에서만 노출하고, 날씨 조회 결과·
-- 생산기록·로그·캐시 키에는 절대 평문으로 남기지 않는다. 미설정 상태(행 없음)로 시작한다.

ALTER TABLE production_records ADD COLUMN production_time TEXT;
ALTER TABLE production_records ADD COLUMN outdoor_temp_c REAL;
ALTER TABLE production_records ADD COLUMN outdoor_humidity_pct REAL;
ALTER TABLE production_records ADD COLUMN outdoor_temp_source TEXT;
ALTER TABLE production_records ADD COLUMN outdoor_humidity_source TEXT;
ALTER TABLE production_records ADD COLUMN weather_meta_json TEXT;

CREATE TABLE IF NOT EXISTS weather_location_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT,
  input_type TEXT NOT NULL DEFAULT 'latlon',
  plus_code TEXT,
  latitude REAL,
  longitude REAL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Seoul',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS weather_cache (
  cache_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  data_kind TEXT,
  observed_at TEXT,
  temperature_c REAL,
  humidity_pct REAL,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
