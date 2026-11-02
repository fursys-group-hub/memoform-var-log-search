// 개인 로그인 · 세션 · 비밀번호 해시 · 페이지별 권한 검사 공용 라이브러리.
// 과거 공용 PIN(X-Settings-Token, settings_auth 테이블)은 이 전환과 함께 완전히 대체되었다 -
// 이 파일은 그 경로를 더 이상 제공하지 않으므로 기존 PIN으로는 어떤 요청도 통과할 수 없다.
import { PAGE_KEY_SET } from '../../shared/permissions.js';
import { isWithinAllowedHours } from './businessHours.js';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12시간 - 기존 설정 토큰 TTL 관례 유지
const PBKDF2_ITERATIONS = 100000;
export const MAX_FAILED_ATTEMPTS = 5; // 5회 실패 시 영구 잠금(관리자가 reset-password로 발급해야 해제) - 자동 해제는 없다.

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

// 계정 영구 잠금 시 '기존 비밀번호 무효화'를 실제로 만족시킨다 - 아무도 알 수 없는 랜덤 문자열을
// 비밀번호로 재해시해서 저장한다(관리자가 reset-password로 새 임시 비밀번호를 줄 때까지 아무 비밀번호로도 로그인 불가).
export async function randomUnusablePasswordHash() {
  return hashPassword(toHex(crypto.getRandomValues(new Uint8Array(32))));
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
      `SELECT u.id, u.username, u.name, u.department, u.email, u.is_active, u.is_super_admin, u.must_change_password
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
// 상시 권한(user_permissions)과 활성 임시 권한(temp_permissions, 만료·회수되지 않은 것)을 둘 다 확인한다 -
// 매 요청마다 여기서 만료 시각을 실시간으로 비교하므로, 별도의 만료 처리 배치 작업이 필요 없다.
export async function hasPermission(db, user, pageKey, action) {
  if (!user) return false;
  if (user.is_super_admin) return true;
  if (!(await isWithinAllowedHours(db, user.id))) return false; // 근무시간(08:30~17:30) 외 + 승인된 시간외 예외 없음 → 전체 권한 회수
  const row = await db.prepare('SELECT can_view, can_create, can_edit, can_delete, can_purge FROM user_permissions WHERE user_id = ? AND page_key = ?').bind(user.id, pageKey).first();
  const { results: temps } = await db
    .prepare('SELECT action FROM temp_permissions WHERE user_id = ? AND page_key = ? AND revoked_at IS NULL AND expires_at > ?')
    .bind(user.id, pageKey, new Date().toISOString())
    .all();
  const tempActions = new Set(temps.map((t) => t.action));
  const hasView = !!row?.can_view || tempActions.has('view');
  return action === 'view' ? hasView : hasView && (!!row?.[`can_${action}`] || tempActions.has(action));
}

// 로그인한 사용자의 현재 활성 임시 권한 목록(만료·회수되지 않은 것) - /auth/me 응답과 '내 임시 권한'
// 화면 표시용. 만료 시각순으로 정렬한다(얼마 안 남은 것이 먼저 보이도록).
export async function getActiveTempPermissions(db, userId) {
  const { results } = await db
    .prepare('SELECT page_key, action, expires_at FROM temp_permissions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY expires_at ASC')
    .bind(userId, new Date().toISOString())
    .all();
  return results;
}

// 만료 시각 문자열 검증 - ISO 형식이면서 현재보다 이후여야 한다(과거 시각·형식 오류는 둘 다 차단).
export function validateExpiresAt(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(iso)) return '만료 시각 형식이 올바르지 않습니다.';
  if (iso <= new Date().toISOString()) return '만료 시각은 현재보다 이후여야 합니다.';
  return null;
}

// 특정 사용자가 특정 페이지에 대해 지금 열람 권한이 있는지(상시 또는 활성 임시 중 하나라도) 확인한다.
// 임시 권한 부여 시 '기록/수정 등에는 열람도 필요' 규칙을 자동으로 같이 채워주기 위해 쓴다.
async function effectiveHasView(db, userId, pageKey) {
  const perm = await db.prepare('SELECT can_view FROM user_permissions WHERE user_id = ? AND page_key = ?').bind(userId, pageKey).first();
  if (perm?.can_view) return true;
  const temp = await db
    .prepare("SELECT 1 FROM temp_permissions WHERE user_id = ? AND page_key = ? AND action = 'view' AND revoked_at IS NULL AND expires_at > ? LIMIT 1")
    .bind(userId, pageKey, new Date().toISOString())
    .first();
  return !!temp;
}

// 임시 권한 부여/연장(재부여 포함) - db.batch([...])에 그대로 넣을 수 있는 prepared statement 배열을
// 돌려준다. action이 view가 아니고 현재 열람 권한(상시·임시 모두)이 없으면, 같은 만료 기한으로 열람
// 권한도 함께 임시로 부여한다(요청사항: "자동으로 함께 부여할 경우 같은 만료 기한을 적용").
export async function buildTempGrantWrites(db, { actor, userId, pageKey, action, expiresAt }) {
  const actionsToGrant = [action];
  if (action !== 'view' && !(await effectiveHasView(db, userId, pageKey))) actionsToGrant.push('view');
  const writes = [];
  for (const a of actionsToGrant) {
    const before = await db
      .prepare('SELECT expires_at, revoked_at FROM temp_permissions WHERE user_id = ? AND page_key = ? AND action = ?')
      .bind(userId, pageKey, a)
      .first();
    writes.push(
      db
        .prepare(
          `INSERT INTO temp_permissions (user_id, page_key, action, granted_by, expires_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(user_id, page_key, action) DO UPDATE SET
             granted_by = excluded.granted_by, granted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
             expires_at = excluded.expires_at, revoked_at = NULL, revoked_by = NULL`
        )
        .bind(userId, pageKey, a, actor.id, expiresAt)
    );
    writes.push(
      logAudit(db, {
        user: actor, targetType: 'user', targetId: userId, actionType: 'temp_permission_grant',
        before: before ? { page_key: pageKey, action: a, expires_at: before.expires_at, revoked_at: before.revoked_at } : { page_key: pageKey, action: a, expires_at: null },
        after: { page_key: pageKey, action: a, expires_at: expiresAt },
        detail: a === action ? null : `${pageKey}.${action} 부여에 필요한 열람 권한이 없어 같은 기한으로 함께 임시 부여함`,
      })
    );
  }
  return writes;
}

// pageKey+action 권한 검사 - requireAuth()가 먼저 실행되어 c.set('user', ...)가 돼 있어야 한다.
// view가 아닌 action은 열람 권한도 함께 요구한다(열람 없이 쓰기 권한만 있는 조합은 만들지 않는다).
export function requirePermission(pageKey, action) {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) return c.json({ error: '로그인이 필요합니다.' }, 401);
    // 근무시간 외 전용 문구로 먼저 막는다(최종관리자는 시간 제한이 없다) - hasPermission도 같은 검사를
    // 다시 하므로(직접 호출되는 보조 검사 경로까지 포함), 여기서 먼저 걸러도 결과는 항상 일치한다.
    if (!user.is_super_admin && !(await isWithinAllowedHours(c.env.DB, user.id))) {
      return c.json({ error: '근무시간(08:30~17:30) 외에는 이용할 수 없습니다. [설정 > 시간외 사용 신청]에서 승인을 요청하세요.', reason: 'after_hours' }, 403);
    }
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
