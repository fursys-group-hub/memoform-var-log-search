import { Hono } from 'hono';
import { issueSettingsToken, verifyLogin, setPin, isValidPin, requireSettingsAuth } from '../../lib/auth.js';

const app = new Hono();

// 설정 화면 로그인 - 비밀번호는 요청 본문으로만 받고 응답·로그에 그대로 남기지 않는다.
// PIN을 한 번도 설정하지 않았으면(부트스트랩) SETTINGS_PASSWORD 환경변수 값으로 로그인할 수 있다.
app.post('/login', async (c) => {
  const secret = c.env.SETTINGS_PASSWORD;
  if (!secret) return c.json({ error: '설정 비밀번호가 서버에 구성되지 않았습니다. 관리자에게 문의하세요.' }, 500);
  const { password } = await c.req.json().catch(() => ({}));
  const ok = await verifyLogin(c.env.DB, secret, password);
  if (!ok) return c.json({ error: '비밀번호가 올바르지 않습니다.' }, 401);
  const token = await issueSettingsToken(secret);
  return c.json({ token });
});

// 비밀번호(4자리 PIN) 변경 - 로그인된 상태에서만 가능하다.
app.put('/pin', requireSettingsAuth(), async (c) => {
  const secret = c.env.SETTINGS_PASSWORD;
  const { pin } = await c.req.json().catch(() => ({}));
  if (!isValidPin(pin)) return c.json({ error: 'PIN은 숫자 4자리로 입력하세요.' }, 400);
  await setPin(c.env.DB, secret, pin);
  return c.json({ ok: true });
});

export default app;
