import { Hono } from 'hono';
import { hashPassword, requirePermission, requireAuth, logAudit, isValidPageKey, buildTempGrantWrites, validateExpiresAt } from '../../lib/auth.js';
import { PAGE_KEYS, PAGE_KEY_SET, ACTIONS, pageHasPurge } from '../../../shared/permissions.js';

const app = new Hono();
app.use('*', requireAuth());

function publicUser(u) {
  return {
    id: u.id, username: u.username, name: u.name, department: u.department, email: u.email || '',
    is_active: !!u.is_active, is_super_admin: !!u.is_super_admin, must_change_password: !!u.must_change_password,
    is_locked: !!u.is_locked, created_at: u.created_at,
  };
}

function isValidEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

async function permissionsFor(db, userId) {
  const { results } = await db.prepare('SELECT page_key, can_view, can_create, can_edit, can_delete, can_purge FROM user_permissions WHERE user_id = ?').bind(userId).all();
  return results.map((r) => ({ page_key: r.page_key, view: !!r.can_view, create: !!r.can_create, edit: !!r.can_edit, delete: !!r.can_delete, purge: !!r.can_purge }));
}

// 마지막으로 남은 활성 최종 관리자를 비활성화/권한 해제/영구삭제하지 못하게 막는다.
async function otherActiveSuperAdminExists(db, excludeUserId) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_super_admin = 1 AND is_active = 1 AND id != ?').bind(excludeUserId).first();
  return (row?.n || 0) > 0;
}

app.get('/', requirePermission('users', 'view'), async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM users ORDER BY username').all();
  const withPerms = await Promise.all(results.map(async (u) => ({ ...publicUser(u), permissions: await permissionsFor(c.env.DB, u.id) })));
  return c.json(withPerms);
});

app.post('/', requirePermission('users', 'create'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const { username, name, department, email, initial_password } = await c.req.json().catch(() => ({}));
  if (!username || !String(username).trim()) return c.json({ error: '아이디를 입력하세요.' }, 400);
  if (!name || !String(name).trim()) return c.json({ error: '이름을 입력하세요.' }, 400);
  if (!initial_password || String(initial_password).length < 4) return c.json({ error: '초기 비밀번호를 4자 이상 입력하세요.' }, 400);
  const trimmedEmail = String(email || '').trim();
  if (trimmedEmail && !isValidEmail(trimmedEmail)) return c.json({ error: '이메일 형식이 올바르지 않습니다.' }, 400);
  const exists = await db.prepare('SELECT id FROM users WHERE username = ?').bind(username.trim()).first();
  if (exists) return c.json({ error: '이미 사용 중인 아이디입니다.' }, 409);
  const hash = await hashPassword(initial_password);
  const result = await db
    .prepare('INSERT INTO users (username, password_hash, name, department, email, must_change_password) VALUES (?, ?, ?, ?, ?, 1)')
    .bind(username.trim(), hash, name.trim(), (department || '').trim(), trimmedEmail || null)
    .run();
  const id = result.meta.last_row_id;
  await db
    .prepare(
      `INSERT INTO audit_log (user_id, username_snapshot, name_snapshot, department_snapshot, target_type, target_id, action_type, after_json)
       VALUES (?, ?, ?, ?, 'user', ?, 'create', ?)`
    )
    .bind(
      actor.id, actor.username, actor.name, actor.department, String(id),
      JSON.stringify({ username: username.trim(), name: name.trim(), department: (department || '').trim(), email: trimmedEmail })
    )
    .run();
  return c.json({ id }, 201);
});

app.put('/:id', requirePermission('users', 'edit'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const before = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!before) return c.json({ error: 'not_found' }, 404);
  const { name, department, email, is_active, is_super_admin } = await c.req.json().catch(() => ({}));
  if (email != null && email !== '' && !isValidEmail(String(email).trim())) return c.json({ error: '이메일 형식이 올바르지 않습니다.' }, 400);
  const nextActive = is_active != null ? !!is_active : !!before.is_active;
  const nextSuperAdmin = is_super_admin != null ? !!is_super_admin : !!before.is_super_admin;
  const nextEmail = email != null ? String(email).trim() : before.email;
  const losingSuperAdminOrActive = (before.is_super_admin && !nextSuperAdmin) || (before.is_active && !nextActive && before.is_super_admin);
  if (losingSuperAdminOrActive && !(await otherActiveSuperAdminExists(db, before.id))) {
    return c.json({ error: '마지막으로 남은 최종 관리자는 비활성화하거나 관리자 권한을 해제할 수 없습니다.' }, 400);
  }
  await db.batch([
    db
      .prepare("UPDATE users SET name = COALESCE(?, name), department = COALESCE(?, department), email = ?, is_active = ?, is_super_admin = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .bind(name ?? null, department ?? null, nextEmail || null, nextActive ? 1 : 0, nextSuperAdmin ? 1 : 0, id),
    logAudit(db, {
      user: actor, targetType: 'user', targetId: id, actionType: 'update',
      before: { name: before.name, department: before.department, email: before.email, is_active: !!before.is_active, is_super_admin: !!before.is_super_admin },
      after: { name: name ?? before.name, department: department ?? before.department, email: nextEmail, is_active: nextActive, is_super_admin: nextSuperAdmin },
    }),
  ]);
  return c.json({ ok: true });
});

// 관리자가 임시 비밀번호를 발급한다 - 로그인 실패 5회로 영구 잠금된 계정도 이 엔드포인트 하나로
// 잠금 해제(is_locked=0, failed_attempts=0)까지 함께 처리한다(별도 '잠금 해제' 엔드포인트를 만들지 않음).
app.put('/:id/reset-password', requirePermission('users', 'edit'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const { new_password } = await c.req.json().catch(() => ({}));
  if (!new_password || String(new_password).length < 4) return c.json({ error: '초기 비밀번호를 4자 이상 입력하세요.' }, 400);
  const existing = await db.prepare('SELECT id, is_locked FROM users WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  const hash = await hashPassword(new_password);
  await db.batch([
    db
      .prepare("UPDATE users SET password_hash = ?, must_change_password = 1, is_locked = 0, failed_attempts = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .bind(hash, id),
    logAudit(db, {
      user: actor, targetType: 'user', targetId: id, actionType: 'update',
      detail: existing.is_locked ? '관리자가 임시 비밀번호를 발급해 계정 잠금을 해제함' : '관리자가 비밀번호를 초기화함',
    }),
  ]);
  return c.json({ ok: true });
});

// 권한 전체 교체(delete+reinsert) - '하위 권한에는 열람 권한이 필요'를 서버가 강제한다.
app.put('/:id/permissions', requirePermission('users', 'edit'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const target = await db.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
  if (!target) return c.json({ error: 'not_found' }, 404);
  const { permissions } = await c.req.json().catch(() => ({}));
  if (!Array.isArray(permissions)) return c.json({ error: '권한 목록이 올바르지 않습니다.' }, 400);
  for (const p of permissions) {
    if (!isValidPageKey(p.page_key)) return c.json({ error: `알 수 없는 페이지입니다: ${p.page_key}` }, 400);
    const anyWrite = p.create || p.edit || p.delete || p.purge;
    if (anyWrite && !p.view) return c.json({ error: `${p.page_key}: 기록·수정·삭제·최종 삭제 권한에는 열람 권한이 필요합니다.` }, 400);
  }
  const before = await permissionsFor(db, id);
  const writes = [db.prepare('DELETE FROM user_permissions WHERE user_id = ?').bind(id)];
  for (const p of permissions) {
    if (!p.view && !p.create && !p.edit && !p.delete && !p.purge) continue; // 전부 꺼진 행은 저장하지 않는다(기본값과 동일)
    writes.push(
      db
        .prepare('INSERT INTO user_permissions (user_id, page_key, can_view, can_create, can_edit, can_delete, can_purge) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(id, p.page_key, p.view ? 1 : 0, p.create ? 1 : 0, p.edit ? 1 : 0, p.delete ? 1 : 0, p.purge ? 1 : 0)
    );
  }
  writes.push(logAudit(db, { user: actor, targetType: 'user', targetId: id, actionType: 'permission_change', before, after: permissions }));
  await db.batch(writes);
  return c.json({ ok: true });
});

// 특정 계정의 임시 권한 전체(활성·만료·회수 모두) - 상태를 계산해서 같이 내려준다. 이 표는 조합당
// 최신 한 행만 들고 있고(재부여·연장은 그 행을 갱신), 지난 변경 이력은 변경 기록(audit_log)에서 본다.
app.get('/:id/temp-permissions', requirePermission('users', 'view'), async (c) => {
  const id = c.req.param('id');
  const { results } = await c.env.DB
    .prepare('SELECT * FROM temp_permissions WHERE user_id = ? ORDER BY expires_at DESC')
    .bind(id)
    .all();
  const now = new Date().toISOString();
  return c.json(
    results.map((r) => ({
      id: r.id, page_key: r.page_key, action: r.action, granted_at: r.granted_at, expires_at: r.expires_at,
      status: r.revoked_at ? 'revoked' : r.expires_at > now ? 'active' : 'expired',
    }))
  );
});

// 임시 권한 부여/연장 - 같은 사용자+페이지+작업이 이미 있으면 만료 시각만 갱신한다(연장과 같은 동작).
app.put('/:id/temp-permissions', requirePermission('users', 'edit'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const target = await db.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
  if (!target) return c.json({ error: 'not_found' }, 404);
  const { page_key, action, expires_at } = await c.req.json().catch(() => ({}));
  if (!PAGE_KEY_SET.has(page_key)) return c.json({ error: '알 수 없는 페이지입니다.' }, 400);
  if (!ACTIONS.includes(action)) return c.json({ error: '알 수 없는 권한 종류입니다.' }, 400);
  if (action === 'purge' && !pageHasPurge(page_key)) return c.json({ error: '이 페이지에는 최종 삭제 권한이 없습니다.' }, 400);
  const expiresError = validateExpiresAt(expires_at);
  if (expiresError) return c.json({ error: expiresError }, 400);
  const writes = await buildTempGrantWrites(db, { actor, userId: Number(id), pageKey: page_key, action, expiresAt: expires_at });
  await db.batch(writes);
  return c.json({ ok: true });
});

// 즉시 회수 - 행을 지우지 않고 revoked_at만 남겨 이력을 보존한다.
app.put('/:id/temp-permissions/revoke', requirePermission('users', 'edit'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const { page_key, action } = await c.req.json().catch(() => ({}));
  const before = await db
    .prepare('SELECT expires_at, revoked_at FROM temp_permissions WHERE user_id = ? AND page_key = ? AND action = ?')
    .bind(id, page_key, action)
    .first();
  if (!before) return c.json({ error: 'not_found' }, 404);
  if (before.revoked_at) return c.json({ ok: true }); // 이미 회수됨 - 중복 처리라도 성공으로 둔다
  await db.batch([
    db
      .prepare("UPDATE temp_permissions SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), revoked_by = ? WHERE user_id = ? AND page_key = ? AND action = ?")
      .bind(actor.id, id, page_key, action),
    logAudit(db, {
      user: actor, targetType: 'user', targetId: id, actionType: 'temp_permission_revoke',
      before: { page_key, action, expires_at: before.expires_at },
      after: { page_key, action, revoked: true },
    }),
  ]);
  return c.json({ ok: true });
});

// 영구 삭제('최종 삭제' 등급) - 계정이 사라져도 audit_log는 스냅샷 컬럼으로 그대로 남는다.
app.delete('/:id', requirePermission('users', 'purge'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const target = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!target) return c.json({ error: 'not_found' }, 404);
  if (target.is_super_admin && !(await otherActiveSuperAdminExists(db, target.id))) {
    return c.json({ error: '마지막으로 남은 최종 관리자 계정은 삭제할 수 없습니다.' }, 400);
  }
  await db.batch([
    db.prepare('DELETE FROM users WHERE id = ?').bind(id), // user_permissions, sessions는 ON DELETE CASCADE
    logAudit(db, { user: actor, targetType: 'user', targetId: id, actionType: 'purge', before: { username: target.username, name: target.name, department: target.department } }),
  ]);
  return c.json({ ok: true });
});

export default app;
