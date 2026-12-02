// 설정된 장소·발포 시각 기준 외부 날씨 참고값(온도·습도) 조회 - Open-Meteo(무료, API 키 불필요)를 쓴다.
// 좌표는 호출에만 쓰고 캐시 키·응답·로그 어디에도 평문으로 남기지 않는다. 날씨 제공자에게는 좌표가 전달된다
// (설정 화면에 안내). 관측값이 아니라 모델(재분석)/예보 기반 참고값이라는 점을 data_kind로 명시한다.

const PROVIDER = 'open-meteo';

// IANA 시간대 이름 기준으로 특정 시각(UTC 절대 시점)의 오프셋(분)을 구한다 - DST가 있는 시간대도 정확히 처리된다.
function tzOffsetMinutes(instant, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts = Object.fromEntries(dtf.formatToParts(instant).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) === 24 ? 0 : Number(parts.hour), Number(parts.minute), Number(parts.second));
  return (asUtc - instant.getTime()) / 60000;
}

// dateStr 'YYYY-MM-DD', timeStr 'HH:MM'(현지 벽시계 시각) -> 그 시간대 기준 UTC Date.
export function localToUtc(dateStr, timeStr, timeZone) {
  const naive = new Date(`${dateStr}T${(timeStr || '12:00')}:00Z`);
  const offset = tzOffsetMinutes(naive, timeZone || 'UTC');
  return new Date(naive.getTime() - offset * 60000);
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 캐시 키 - 좌표+시(hour) 단위를 해시해서 쓴다(평문 좌표를 저장하지 않음).
async function cacheKeyFor(latitude, longitude, hourUtcIso) {
  return sha256Hex(`${latitude.toFixed(4)}|${longitude.toFixed(4)}|${hourUtcIso}`);
}

function pickHourlyIndex(hourlyTimes, targetUtc) {
  if (!hourlyTimes || hourlyTimes.length === 0) return -1;
  const targetMs = targetUtc.getTime();
  let bestIdx = -1;
  let bestDiff = Infinity;
  hourlyTimes.forEach((t, i) => {
    const diff = Math.abs(new Date(`${t}:00Z`).getTime() - targetMs);
    if (diff < bestDiff) { bestDiff = diff; bestIdx = i; }
  });
  // 3시간 넘게 차이나면(공급자가 그 시간대 자료를 안 준 경우) 신뢰할 수 없다고 본다.
  return bestDiff <= 3 * 3600 * 1000 ? bestIdx : -1;
}

async function callOpenMeteo(latitude, longitude, targetUtc) {
  const now = new Date();
  const diffDays = (targetUtc.getTime() - now.getTime()) / 86400000;
  const dateStr = targetUtc.toISOString().slice(0, 10);
  let url;
  let dataKind;
  if (diffDays >= -92 && diffDays <= 16) {
    url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
      `&hourly=temperature_2m,relative_humidity_2m&past_days=92&forecast_days=16&timezone=UTC`;
    dataKind = diffDays > 0.1 ? 'forecast' : 'model';
  } else {
    url = `https://archive-api.open-meteo.com/v1/archive?latitude=${latitude}&longitude=${longitude}` +
      `&start_date=${dateStr}&end_date=${dateStr}&hourly=temperature_2m,relative_humidity_2m&timezone=UTC`;
    dataKind = 'model';
  }
  const res = await fetch(url);
  if (!res.ok) return { error: '날씨 조회에 실패했습니다(제공자 응답 오류).' };
  const body = await res.json();
  const times = body?.hourly?.time;
  const idx = pickHourlyIndex(times, targetUtc);
  if (idx < 0) return { error: '이 시각에 해당하는 날씨 자료가 없습니다(미지원 과거 시각이거나 자료 누락).' };
  const temperature_c = body.hourly.temperature_2m?.[idx];
  const humidity_pct = body.hourly.relative_humidity_2m?.[idx];
  if (temperature_c == null || humidity_pct == null) return { error: '이 시각의 온도 또는 습도 자료가 누락되었습니다.' };
  return { temperature_c, humidity_pct, provider: PROVIDER, data_kind: dataKind, observed_at: `${times[idx]}:00Z` };
}

// db: c.env.DB. latitude/longitude: 설정된 장소 좌표(호출부에서만 다룬다). targetUtc: 조회할 UTC 절대 시각.
// 반환: { temperature_c, humidity_pct, provider, data_kind, observed_at } 또는 { error }. 좌표는 포함하지 않는다.
export async function lookupWeather(db, latitude, longitude, targetUtc) {
  const hourUtcIso = new Date(Math.round(targetUtc.getTime() / 3600000) * 3600000).toISOString().slice(0, 13);
  const cacheKey = await cacheKeyFor(latitude, longitude, hourUtcIso);
  const cached = await db.prepare('SELECT * FROM weather_cache WHERE cache_key = ?').bind(cacheKey).first();
  if (cached) {
    return { temperature_c: cached.temperature_c, humidity_pct: cached.humidity_pct, provider: cached.provider, data_kind: cached.data_kind, observed_at: cached.observed_at };
  }
  const result = await callOpenMeteo(latitude, longitude, targetUtc).catch(() => ({ error: '날씨 조회 중 오류가 발생했습니다.' }));
  if (result.error) return result;
  await db.prepare(
    `INSERT INTO weather_cache (cache_key, provider, data_kind, observed_at, temperature_c, humidity_pct) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (cache_key) DO UPDATE SET provider = excluded.provider, data_kind = excluded.data_kind,
       observed_at = excluded.observed_at, temperature_c = excluded.temperature_c, humidity_pct = excluded.humidity_pct,
       fetched_at = now_iso()`
  ).bind(cacheKey, result.provider, result.data_kind, result.observed_at, result.temperature_c, result.humidity_pct).run();
  return result;
}
