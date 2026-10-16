// 설정(관리) 화면 보호 - 로그인 비밀번호(4자리 PIN)는 DB(settings_auth)에 해시로 저장하고 앱의
// [비밀번호 설정]에서 바꿀 수 있다. 토큰 서명키는 별도로 Cloudflare 환경변수(SETTINGS_PASSWORD, secret)를
// 그대로 쓴다 - PIN을 몇 번 바꿔도 서명키 자체는 바뀌지 않는다(로그인 비밀번호와 서명키를 분리).
// settings_auth에 행이 없으면(아직 한 번도 PIN을 설정하지 않음) 로그인은 그 환경변수 값으로 대신 확인한다(부트스트랩).
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12시간
const PIN_PATTERN = /^\d{4}$/;

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(message) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function isValidPin(pin) {
  return typeof pin === 'string' && PIN_PATTERN.test(pin);
}

// 서명키(SETTINGS_PASSWORD)로 PIN을 묶어 해시한다 - DB가 유출돼도 서명키 없이는 PIN을 그대로 못 쓴다.
async function hashPin(signingSecret, pin) {
  return sha256Hex(`${signingSecret}:pin:${pin}`);
}

// 로그인 검증 - DB에 PIN이 설정돼 있으면 그 값과, 없으면(부트스트랩) 환경변수 값과 비교한다.
export async function verifyLogin(db, signingSecret, password) {
  const row = await db.prepare('SELECT pin_hash FROM settings_auth WHERE id = 1').first();
  if (row) {
    if (!isValidPin(password)) return false;
    return (await hashPin(signingSecret, password)) === row.pin_hash;
  }
  return !!signingSecret && password === signingSecret;
}

// PIN 변경/최초 설정 - 4자리 숫자만 허용한다.
export async function setPin(db, signingSecret, pin) {
  if (!isValidPin(pin)) throw new Error('PIN은 숫자 4자리여야 합니다.');
  const hash = await hashPin(signingSecret, pin);
  await db
    .prepare(
      `INSERT INTO settings_auth (id, pin_hash, updated_at) VALUES (1, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT(id) DO UPDATE SET pin_hash=excluded.pin_hash, updated_at=excluded.updated_at`
    )
    .bind(hash)
    .run();
}

export async function issueSettingsToken(secret) {
  const exp = Date.now() + TOKEN_TTL_MS;
  const sig = await hmacHex(secret, String(exp));
  return `${exp}.${sig}`;
}

export async function verifySettingsToken(secret, token) {
  if (!secret || !token || typeof token !== 'string') return false;
  const dot = token.indexOf('.');
  if (dot === -1) return false;
  const expStr = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const expected = await hmacHex(secret, expStr);
  return expected === sig;
}

// 설정 조회·변경·재활성화·복원·최종 삭제 요청을 보호하는 미들웨어 - 라우트 파일에서 개별 라우트/그룹에 붙인다.
export function requireSettingsAuth() {
  return async (c, next) => {
    const secret = c.env.SETTINGS_PASSWORD;
    if (!secret) return c.json({ error: '설정 비밀번호가 서버에 구성되지 않았습니다. 관리자에게 문의하세요.' }, 500);
    const token = c.req.header('X-Settings-Token');
    const ok = await verifySettingsToken(secret, token);
    if (!ok) return c.json({ error: '인증이 필요합니다. 설정 비밀번호로 다시 로그인하세요.' }, 401);
    await next();
  };
}
