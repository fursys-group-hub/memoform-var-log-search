// 개인 로그인 · 세션 · 비밀번호 해시 · 페이지별 권한 검사 공용 라이브러리.
// 과거 공용 PIN(X-Settings-Token, settings_auth 테이블)은 이 전환과 함께 완전히 대체되었다 -
// 이 파일은 그 경로를 더 이상 제공하지 않으므로 기존 PIN으로는 어떤 요청도 통과할 수 없다.
import { PAGE_KEY_SET } from '../../shared/permissions.js';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12시간 - 기존 설정 토큰 TTL 관례 유지
const PBKDF2_ITERATIONS = 100000;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000; // 15분

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function fromHex(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return bytes;
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
}

// 비밀번호 해시 - PBKDF2-SHA256(Web Crypto, Cloudflare Workers 런타임 내장이라 외부 라이브러리 불필요).
// 저장 형식: "반복횟수:salt(hex):hash(hex)" - 반복 횟수를 나중에 올려도 기존 저장값을 그대로 검증할 수 있다.
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_ITERATIONS}:${toHex(salt)}:${toHex(hash)}`;
}

// 바이트 단위 XOR 누적 비교 - 앞에서부터 다르면 바로 끝내지 않아 비교 시간으로 값을 추측하기 어렵게 한다.
function timingSafeEqualHex(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [iterStr, saltHex, hashHex] = stored.split(':');
  const iterations = Number(iterStr);
  if (!Number.isFinite(iterations) || !saltHex || !hashHex) return false;
  const hash = await pbkdf2(password, fromHex(saltHex), iterations);
  return timingSafeEqualHex(toHex(hash), hashHex);
}

function randomToken() {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

export async function createSession(db, userId) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').bind(token, userId, expiresAt).run();
  return token;
}

export async function revokeSession(db, token) {
  if (!token) return;
  await db.prepare("UPDATE sessions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(token).run();
}

// 세션 + 사용자(활성 상태)를 함께 조회한다 - 비활성화·세션 만료·세션 취소 중 하나라도 걸리면 null.
// 매 요청마다 DB를 다시 확인하므로, 권한 회수·계정 비활성화가 이미 발급된 세션에도 다음 요청부터
// 바로 반영된다(토큰 안에 권한을 박아 넣는 방식이 아니라서 별도 무효화 로직이 필요 없다).
export async function getSessionUser(db, token) {
  if (!token) return null;
  const row = await db
    .prepare(
      `SELECT u.id, u.username, u.name, u.department, u.is_active, u.is_super_admin, u.must_change_password
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND s.revoked_at IS NULL AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')`
    )
    .bind(token)
    .first();
  if (!row || !row.is_active) return null;
  return row;
}

export function requireAuth() {
  return async (c, next) => {
    const token = c.req.header('X-Session-Token');
    const user = await getSessionUser(c.env.DB, token);
    if (!user) return c.json({ error: '로그인이 필요합니다.' }, 401);
    c.set('user', user);
    await next();
  };
}

// pageKey+action 권한이 있는지 true/false로 돌려준다 - 미들웨어가 아니라 핸들러 중간에서 한 번 더
// 확인해야 하는 경우(예: 품질검사의 '결과 전체 삭제'는 저장과 같은 PUT 엔드포인트를 쓰지만 삭제 권한을
// 따로 요구해야 함)에 쓴다. 최종 관리자는 항상 true.
export async function hasPermission(db, user, pageKey, action) {
  if (!user) return false;
  if (user.is_super_admin) return true;
  const row = await db.prepare('SELECT can_view, can_create, can_edit, can_delete, can_purge FROM user_permissions WHERE user_id = ? AND page_key = ?').bind(user.id, pageKey).first();
  const hasView = !!row?.can_view;
  return action === 'view' ? hasView : hasView && !!row?.[`can_${action}`];
}

// pageKey+action 권한 검사 - requireAuth()가 먼저 실행되어 c.set('user', ...)가 돼 있어야 한다.
// view가 아닌 action은 열람 권한도 함께 요구한다(열람 없이 쓰기 권한만 있는 조합은 만들지 않는다).
export function requirePermission(pageKey, action) {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) return c.json({ error: '로그인이 필요합니다.' }, 401);
    if (!(await hasPermission(c.env.DB, user, pageKey, action))) return c.json({ error: '이 작업을 수행할 권한이 없습니다.' }, 403);
    await next();
  };
}

export function isValidPageKey(key) {
  return PAGE_KEY_SET.has(key);
}

// 저장 데이터 변경 + 감사 로그 기록이 함께 성공/실패하도록, 호출부가 기존 db.batch([...]) 배열에
// 그대로 넣을 수 있는(아직 .run()하지 않은) prepared statement를 돌려준다.
export function logAudit(db, { user, targetType, targetId, actionType, before = null, after = null, detail = null }) {
  return db
    .prepare(
      `INSERT INTO audit_log (user_id, username_snapshot, name_snapshot, department_snapshot, target_type, target_id, action_type, before_json, after_json, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      user?.id ?? null, user?.username ?? null, user?.name ?? null, user?.department ?? null,
      targetType, targetId != null ? String(targetId) : null, actionType,
      before != null ? JSON.stringify(before) : null, after != null ? JSON.stringify(after) : null, detail ?? null
    );
}
