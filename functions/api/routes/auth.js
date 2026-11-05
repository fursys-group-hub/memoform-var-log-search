import { Hono } from 'hono';
import {
  hashPassword, verifyPassword, createSession, revokeSession, requireAuth, logAudit,
  getActiveTempPermissions, randomUnusablePasswordHash, MAX_FAILED_ATTEMPTS,
} from '../../lib/auth.js';
import { isWithinAllowedHours } from '../../lib/businessHours.js';
import { sendAdminEmail } from '../../lib/email.js';
import { PAGE_KEYS } from '../../../shared/permissions.js';

const app = new Hono();

// 로그인 화면(비인증 상태)에서 보여줄 공개 메시지 - 인증이 필요 없다(로그인하기 전에 보여줘야 하므로).
// 끄져 있거나 내용이 없으면 항상 message: null만 돌려준다(설정 화면 전용 조회는 settings.js에 따로 있음).
app.get('/login-message', async (c) => {
  const row = await c.env.DB.prepare('SELECT message, enabled FROM login_message_settings WHERE id = 1').first();
  if (!row || !row.enabled || !row.message) return c.json({ message: null });
  return c.json({ message: row.message });
});

function publicUser(u) {
  return {
    id: u.id, username: u.username, name: u.name, department: u.department, email: u.email || '',
    is_super_admin: !!u.is_super_admin, must_change_password: !!u.must_change_password,
  };
}

const EMPTY_PERMS = { view: false, create: false, edit: false, delete: false, purge: false };

async function permissionMap(db, user) {
  if (user.is_super_admin) {
    return Object.fromEntries(PAGE_KEYS.map((p) => [p.key, { view: true, create: true, edit: true, delete: true, purge: true }]));
  }
  // 근무시간 외(승인된 시간외 예외도 없음)면 상시·임시 권한을 조회할 것도 없이 전부 회수된 상태로 보여준다 -
  // 화면이 '할 수 있는 것처럼' 보였다가 클릭 시점에만 막히는 어긋남을 막는다.
  if (!(await isWithinAllowedHours(db, user.id))) {
    return Object.fromEntries(PAGE_KEYS.map((p) => [p.key, { ...EMPTY_PERMS }]));
  }
  const { results } = await db.prepare('SELECT * FROM user_permissions WHERE user_id = ?').bind(user.id).all();
  const byKey = Object.fromEntries(results.map((r) => [r.page_key, { view: !!r.can_view, create: !!r.can_create, edit: !!r.can_edit, delete: !!r.can_delete, purge: !!r.can_purge }]));
  // 활성 임시 권한을 상시 권한 위에 얹는다(만료되면 다음 /auth/me 조회부터 자동으로 빠진다).
  for (const t of await getActiveTempPermissions(db, user.id)) {
    if (!byKey[t.page_key]) byKey[t.page_key] = { ...EMPTY_PERMS };
    byKey[t.page_key][t.action] = true;
  }
  return Object.fromEntries(PAGE_KEYS.map((p) => [p.key, byKey[p.key] || { ...EMPTY_PERMS }]));
}

async function withinBusinessHoursFlag(db, user) {
  return user.is_super_admin ? true : isWithinAllowedHours(db, user.id);
}

async function logLogin(db, { userId = null, usernameAttempted, eventType, ip, userAgent }) {
  await db
    .prepare('INSERT INTO login_log (user_id, username_attempted, event_type, ip, user_agent) VALUES (?, ?, ?, ?, ?)')
    .bind(userId, usernameAttempted, eventType, ip || null, userAgent || null)
    .run();
}

// 계정 잠금 - 사이트 내 알림은 항상 남기고, 이메일은 RESEND_API_KEY가 있고 수신할 최종관리자 이메일이
// 등록돼 있을 때만 시도한다(실패해도 로그인 응답에는 영향 없음 - 이미 호출부에서 await만 하고 결과를 쓰지 않음).
async function notifyAdminsOfLockout(db, env, lockedUser) {
  const title = '계정 잠금: 임시 비밀번호 재발급 필요';
  const body = `${lockedUser.name || lockedUser.username}(${lockedUser.username}) 계정이 로그인 5회 실패로 잠겼습니다. [설정 > 사용자·권한 관리]에서 임시 비밀번호를 발급해 주세요.`;
  const notif = await db
    .prepare('INSERT INTO admin_notifications (type, title, body, target_user_id) VALUES (?, ?, ?, ?)')
    .bind('account_locked', title, body, lockedUser.id)
    .run();
  const { results: admins } = await db
    .prepare("SELECT email FROM users WHERE is_super_admin = 1 AND is_active = 1 AND email IS NOT NULL AND email != ''")
    .all();
  const to = admins.map((a) => a.email).filter(Boolean);
  if (to.length === 0) return;
  const sent = await sendAdminEmail(env, { to, subject: title, text: body });
  if (sent) {
    await db
      .prepare("UPDATE admin_notifications SET email_sent_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .bind(notif.meta.last_row_id)
      .run();
  }
}

// 로그인 - 아이디·비밀번호는 요청 본문으로만 받고 응답·로그에 그대로 남기지 않는다.
// 계정이 하나도 없는 '최초 상태'에서 username이 iloom이면, 배포 환경에만 있는 INITIAL_ADMIN_PASSWORD
// 시크릿과 평문 비교해 그 자리에서 최종 관리자 계정을 만든다(이미 계정이 있으면 이 경로는 절대 타지
// 않으므로 재배포해도 비밀번호가 초기화되지 않는다). 그 외에는 항상 DB에 저장된 해시로만 검증한다.
app.post('/login', async (c) => {
  const db = c.env.DB;
  const ip = c.req.header('CF-Connecting-IP') || null;
  const userAgent = c.req.header('User-Agent') || null;
  const { username, password } = await c.req.json().catch(() => ({}));
  if (!username || !password) return c.json({ error: '아이디와 비밀번호를 입력하세요.' }, 400);

  const { count } = await db.prepare('SELECT COUNT(*) AS count FROM users').first();
  if (count === 0) {
    if (username !== 'iloom' || !c.env.INITIAL_ADMIN_PASSWORD || password !== c.env.INITIAL_ADMIN_PASSWORD) {
      await logLogin(db, { usernameAttempted: username, eventType: 'fail', ip, userAgent });
      return c.json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' }, 401);
    }
    const hash = await hashPassword(password);
    const result = await db
      .prepare('INSERT INTO users (username, password_hash, is_super_admin, must_change_password) VALUES (?, ?, 1, 1)')
      .bind('iloom', hash)
      .run();
    const user = { id: result.meta.last_row_id, username: 'iloom', name: '', department: '', email: '', is_active: 1, is_super_admin: 1, must_change_password: 1 };
    const token = await createSession(db, user.id);
    await logLogin(db, { userId: user.id, usernameAttempted: username, eventType: 'success', ip, userAgent });
    return c.json({ token, user: publicUser(user), permissions: await permissionMap(db, user), temp_permissions: [], within_business_hours: true });
  }

  const row = await db.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
  // 존재하지 않는 아이디·비활성 계정·틀린 비밀번호는 전부 같은 문구(아이디 노출 방지) - 로그에는 실제
  // 입력한 아이디 문자열을 그대로 남긴다(사후 조사용, 화면에는 절대 노출하지 않음).
  if (!row || !row.is_active) {
    await logLogin(db, { userId: row?.id ?? null, usernameAttempted: username, eventType: 'fail', ip, userAgent });
    return c.json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' }, 401);
  }
  if (row.is_locked) {
    await logLogin(db, { userId: row.id, usernameAttempted: username, eventType: 'blocked', ip, userAgent });
    return c.json({ error: '계정이 잠겼습니다. 최종관리자에게 문의해 임시 비밀번호를 발급받으세요.' }, 423);
  }
  const ok = await verifyPassword(password, row.password_hash);
  if (!ok) {
    const attempts = (row.failed_attempts || 0) + 1;
    if (attempts >= MAX_FAILED_ATTEMPTS) {
      // 5회 실패 - 영구 잠금 + 기존 비밀번호 무효화(관리자가 reset-password로 새 임시 비밀번호를 줄 때까지 해제 불가).
      const unusableHash = await randomUnusablePasswordHash();
      await db.prepare('UPDATE users SET failed_attempts = ?, is_locked = 1, password_hash = ? WHERE id = ?').bind(attempts, unusableHash, row.id).run();
      await logLogin(db, { userId: row.id, usernameAttempted: username, eventType: 'locked', ip, userAgent });
      await notifyAdminsOfLockout(db, c.env, row);
      return c.json({ error: '계정이 잠겼습니다. 최종관리자에게 문의해 임시 비밀번호를 발급받으세요.' }, 423);
    }
    await db.prepare('UPDATE users SET failed_attempts = ? WHERE id = ?').bind(attempts, row.id).run();
    await logLogin(db, { userId: row.id, usernameAttempted: username, eventType: 'fail', ip, userAgent });
    return c.json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' }, 401);
  }
  await db.prepare('UPDATE users SET failed_attempts = 0 WHERE id = ?').bind(row.id).run();
  const token = await createSession(db, row.id);
  const tempPermissions = row.is_super_admin ? [] : await getActiveTempPermissions(db, row.id);
  await logLogin(db, { userId: row.id, usernameAttempted: username, eventType: 'success', ip, userAgent });
  return c.json({
    token, user: publicUser(row), permissions: await permissionMap(db, row), temp_permissions: tempPermissions,
    within_business_hours: await withinBusinessHoursFlag(db, row),
  });
});

app.post('/logout', requireAuth(), async (c) => {
  await revokeSession(c.env.DB, c.req.header('X-Session-Token'));
  return c.json({ ok: true });
});

app.get('/me', requireAuth(), async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
  const tempPermissions = user.is_super_admin ? [] : await getActiveTempPermissions(db, user.id);
  return c.json({
    user: publicUser(user), permissions: await permissionMap(db, user), temp_permissions: tempPermissions,
    within_business_hours: await withinBusinessHoursFlag(db, user),
  });
});

// 본인 비밀번호 변경 - 현재 비밀번호 확인 필수. 감사 로그에는 '변경했다'는 사실만 남기고 값은 남기지 않는다.
app.put('/me/password', requireAuth(), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const { current_password, new_password } = await c.req.json().catch(() => ({}));
  if (!new_password || String(new_password).length < 4) return c.json({ error: '새 비밀번호를 4자 이상 입력하세요.' }, 400);
  const row = await db.prepare('SELECT password_hash FROM users WHERE id = ?').bind(user.id).first();
  if (!(await verifyPassword(current_password || '', row.password_hash))) return c.json({ error: '현재 비밀번호가 올바르지 않습니다.' }, 401);
  const hash = await hashPassword(new_password);
  await db.batch([
    db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(hash, user.id),
    logAudit(db, { user, targetType: 'user', targetId: user.id, actionType: 'password_change', detail: '본인 비밀번호 변경' }),
  ]);
  return c.json({ ok: true });
});

// 최초 로그인(비밀번호를 admin이 발급한 초기값 그대로 쓰고 있는 상태)에서만 허용 - 이름·소속이
// 비어 있던 계정(부트스트랩 iloom)은 같이 채우고, admin이 이미 이름·소속을 입력해 만든 일반 신규
// 계정은 비밀번호만 바꾸면 된다(둘 다 이 한 엔드포인트로 처리).
app.put('/me/first-login', requireAuth(), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  if (!user.must_change_password) return c.json({ error: '이미 비밀번호를 변경한 계정입니다.' }, 400);
  const { name, department, email, new_password } = await c.req.json().catch(() => ({}));
  if (!new_password || String(new_password).length < 4) return c.json({ error: '새 비밀번호를 4자 이상 입력하세요.' }, 400);
  if (!user.name && !String(name || '').trim()) return c.json({ error: '이름을 입력하세요.' }, 400);
  const trimmedEmail = String(email || '').trim();
  if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) return c.json({ error: '이메일 형식이 올바르지 않습니다.' }, 400);
  const hash = await hashPassword(new_password);
  await db.batch([
    db
      .prepare(
        `UPDATE users SET password_hash = ?, name = COALESCE(NULLIF(?, ''), name), department = COALESCE(NULLIF(?, ''), department),
          email = COALESCE(NULLIF(?, ''), email), must_change_password = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`
      )
      .bind(hash, String(name || '').trim(), String(department || '').trim(), trimmedEmail, user.id),
    logAudit(db, { user, targetType: 'user', targetId: user.id, actionType: 'password_change', detail: '최초 로그인 - 비밀번호/프로필 설정' }),
  ]);
  return c.json({ ok: true });
});

// 본인 이메일 자율 수정(선택 입력) - 계정 잠금 알림 등 수신용. 빈 값으로 보내면 비운다.
app.put('/me/email', requireAuth(), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const { email } = await c.req.json().catch(() => ({}));
  const trimmed = String(email || '').trim();
  if (trimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return c.json({ error: '이메일 형식이 올바르지 않습니다.' }, 400);
  await db.prepare("UPDATE users SET email = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(trimmed || null, user.id).run();
  return c.json({ ok: true });
});

export default app;
