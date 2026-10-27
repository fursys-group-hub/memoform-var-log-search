import { Hono } from 'hono';
import { localToUtc, lookupWeather } from '../../lib/weather.js';
import { requireAuth } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());

// 생산기록 화면에서 발포 날짜·시각 기준으로 외부 날씨 참고값을 조회한다 - 응답에 좌표를 절대 포함하지 않는다.
// 위치가 설정되지 않았으면 자동 조회 없이 수동 입력을 안내한다(추정하지 않음).
app.get('/lookup', async (c) => {
  const date = c.req.query('date');
  const time = c.req.query('time');
  if (!date) return c.json({ available: false, reason: 'missing_datetime', message: '발포 날짜를 먼저 입력하세요.' });

  const loc = await c.env.DB.prepare('SELECT * FROM weather_location_settings WHERE id = 1').first();
  if (!loc || loc.latitude == null || loc.longitude == null) {
    return c.json({ available: false, reason: 'location_not_set', message: '온습도 조회 장소가 설정되어 있지 않습니다. 설정에서 먼저 등록하거나 직접 입력하세요.' });
  }

  const targetUtc = localToUtc(date, time, loc.timezone || 'Asia/Seoul');
  const result = await lookupWeather(c.env.DB, loc.latitude, loc.longitude, targetUtc);
  if (result.error) return c.json({ available: false, reason: 'fetch_failed', message: result.error });

  return c.json({
    available: true,
    temperature_c: result.temperature_c,
    humidity_pct: result.humidity_pct,
    provider: result.provider,
    data_kind: result.data_kind, // 'model' | 'forecast' - 관측값이 아님을 명시
    observed_at: result.observed_at, // 공급자 데이터 기준 시각(UTC)
    queried_for: targetUtc.toISOString(), // 요청한 현지 시각이 가리키는 UTC 절대 시각(비교/표시용)
  });
});

export default app;
