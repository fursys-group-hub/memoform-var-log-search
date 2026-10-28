import { Hono } from 'hono';
import { hashPassword, verifyPassword, createSession, revokeSession, requireAuth, logAudit, getActiveTempPermissions, MAX_FAILED_ATTEMPTS, LOCKOUT_MS } from '../../lib/auth.js';
import { PAGE_KEYS } from '../../../shared/permissions.js';

const app = new Hono();

function publicUser(u) {
  return { id: u.id, username: u.username, name: u.name, department: u.department, is_super_admin: !!u.is_super_admin, must_change_password: !!u.must_change_password };
}

async function permissionMap(db, user) {
  if (user.is_super_admin) {
    return Object.fromEntries(PAGE_KEYS.map((p) => [p.key, { view: true, create: true, edit: true, delete: true, purge: true }]));
  }
  const { results } = await db.prepare('SELECT * FROM user_permissions WHERE user_id = ?').bind(user.id).all();
  const byKey = Object.fromEntries(results.map((r) => [r.page_key, { view: !!r.can_view, create: !!r.can_create, edit: !!r.can_edit, delete: !!r.can_delete, purge: !!r.can_purge }]));
  // 활성 임시 권한을 상시 권한 위에 얹는다(만료되면 다음 /auth/me 조회부터 자동으로 빠진다).
  for (const t of await getActiveTempPermissions(db, user.id)) {
    if (!byKey[t.page_key]) byKey[t.page_key] = { view: false, create: false, edit: false, delete: false, purge: false };
    byKey[t.page_key][t.action] = true;
  }
  return Object.fromEntries(PAGE_KEYS.map((p) => [p.key, byKey[p.key] || { view: false, create: false, edit: false, delete: false, purge: false }]));
}

// 로그인 - 아이디·비밀번호는 요청 본문으로만 받고 응답·로그에 그대로 남기지 않는다.
// 계정이 하나도 없는 '최초 상태'에서 username이 iloom이면, 배포 환경에만 있는 INITIAL_ADMIN_PASSWORD
// 시크릿과 평문 비교해 그 자리에서 최종 관리자 계정을 만든다(이미 계정이 있으면 이 경로는 절대 타지
// 않으므로 재배포해도 비밀번호가 초기화되지 않는다). 그 외에는 항상 DB에 저장된 해시로만 검증한다.
app.post('/login', async (c) => {
  const db = c.env.DB;
  const { username, password } = await c.req.json().catch(() => ({}));
  if (!username || !password) return c.json({ error: '아이디와 비밀번호를 입력하세요.' }, 400);

  const { count } = await db.prepare('SELECT COUNT(*) AS count FROM users').first();
  if (count === 0) {
    if (username !== 'iloom' || !c.env.INITIAL_ADMIN_PASSWORD || password !== c.env.INITIAL_ADMIN_PASSWORD) {
      return c.json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' }, 401);
    }
    const hash = await hashPassword(password);
    const result = await db
      .prepare('INSERT INTO users (username, password_hash, is_super_admin, must_change_password) VALUES (?, ?, 1, 1)')
      .bind('iloom', hash)
      .run();
    const user = { id: result.meta.last_row_id, username: 'iloom', name: '', department: '', is_active: 1, is_super_admin: 1, must_change_password: 1 };
    const token = await createSession(db, user.id);
    return c.json({ token, user: publicUser(user), permissions: await permissionMap(db, user), temp_permissions: [] });
  }

  const row = await db.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
  if (!row || !row.is_active) return c.json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' }, 401);
  if (row.locked_until && row.locked_until > new Date().toISOString()) {
    return c.json({ error: '로그인 시도가 너무 많아 잠시 후 다시 시도하세요.' }, 423);
  }
  const ok = await verifyPassword(password, row.password_hash);
  if (!ok) {
    const attempts = (row.failed_attempts || 0) + 1;
    const lockedUntil = attempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCKOUT_MS).toISOString() : null;
    await db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?').bind(attempts, lockedUntil, row.id).run();
    return c.json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' }, 401);
  }
  await db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?').bind(row.id).run();
  const token = await createSession(db, row.id);
  const tempPermissions = row.is_super_admin ? [] : await getActiveTempPermissions(db, row.id);
  return c.json({ token, user: publicUser(row), permissions: await permissionMap(db, row), temp_permissions: tempPermissions });
});

app.post('/logout', requireAuth(), async (c) => {
  await revokeSession(c.env.DB, c.req.header('X-Session-Token'));
  return c.json({ ok: true });
});

app.get('/me', requireAuth(), async (c) => {
  const user = c.get('user');
  const tempPermissions = user.is_super_admin ? [] : await getActiveTempPermissions(c.env.DB, user.id);
  return c.json({ user: publicUser(user), permissions: await permissionMap(c.env.DB, user), temp_permissions: tempPermissions });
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
  const { name, department, new_password } = await c.req.json().catch(() => ({}));
  if (!new_password || String(new_password).length < 4) return c.json({ error: '새 비밀번호를 4자 이상 입력하세요.' }, 400);
  if (!user.name && !String(name || '').trim()) return c.json({ error: '이름을 입력하세요.' }, 400);
  const hash = await hashPassword(new_password);
  await db.batch([
    db
      .prepare("UPDATE users SET password_hash = ?, name = COALESCE(NULLIF(?, ''), name), department = COALESCE(NULLIF(?, ''), department), must_change_password = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .bind(hash, String(name || '').trim(), String(department || '').trim(), user.id),
    logAudit(db, { user, targetType: 'user', targetId: user.id, actionType: 'password_change', detail: '최초 로그인 - 비밀번호/프로필 설정' }),
  ]);
  return c.json({ ok: true });
});

export default app;
