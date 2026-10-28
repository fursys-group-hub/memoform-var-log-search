import { Hono } from 'hono';
import { requireAuth, hasPermission, logAudit, buildTempGrantWrites, validateExpiresAt } from '../../lib/auth.js';
import { PAGE_KEY_SET, ACTIONS } from '../../../shared/permissions.js';

const app = new Hono();
app.use('*', requireAuth());

function publicRequest(r) {
  return {
    id: r.id, user_id: r.user_id, page_key: r.page_key, action: r.action, note: r.note,
    status: r.status, requested_at: r.requested_at, resolved_at: r.resolved_at, resolved_by: r.resolved_by,
    username: r.username, name: r.name, department: r.department,
  };
}

// 본인 명의로만 신청할 수 있다 - 다른 사람 이름으로 대신 신청하는 경로를 만들지 않는다.
// 이미 그 페이지+동작에 대기 중인 신청이 있으면 중복 생성하지 않고 그 신청을 그대로 돌려준다.
app.post('/', async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const { page_key, action, note } = await c.req.json().catch(() => ({}));
  if (!PAGE_KEY_SET.has(page_key)) return c.json({ error: '알 수 없는 페이지입니다.' }, 400);
  if (!ACTIONS.includes(action)) return c.json({ error: '알 수 없는 권한 종류입니다.' }, 400);
  if (await hasPermission(db, user, page_key, action)) return c.json({ error: '이미 이 권한을 가지고 있습니다.' }, 400);
  const existing = await db
    .prepare("SELECT id FROM permission_requests WHERE user_id = ? AND page_key = ? AND action = ? AND status = 'pending'")
    .bind(user.id, page_key, action)
    .first();
  if (existing) return c.json({ id: existing.id, already_pending: true });
  const result = await db
    .prepare('INSERT INTO permission_requests (user_id, page_key, action, note) VALUES (?, ?, ?, ?)')
    .bind(user.id, page_key, action, note || null)
    .run();
  return c.json({ id: result.meta.last_row_id }, 201);
});

// 내 신청 목록(대기 중인 것 위주) - 화면에서 '신청됨' 상태를 표시하는 데 쓴다.
app.get('/mine', async (c) => {
  const { results } = await c.env.DB
    .prepare("SELECT * FROM permission_requests WHERE user_id = ? AND status = 'pending' ORDER BY requested_at DESC")
    .bind(c.get('user').id)
    .all();
  return c.json(results.map(publicRequest));
});

// 아래는 전부 최종관리자만 - 페이지별 권한이 아니라 계정의 최종관리자 여부로 직접 검사한다(요청사항:
// "최종관리자 권한 신청 수락하기"는 일반 관리자가 아니라 최종관리자만 처리).
function requireSuperAdmin(c) {
  return c.get('user').is_super_admin ? null : c.json({ error: '최종관리자만 처리할 수 있습니다.' }, 403);
}

app.get('/pending', async (c) => {
  const denied = requireSuperAdmin(c);
  if (denied) return denied;
  const { results } = await c.env.DB
    .prepare(
      `SELECT r.*, u.username, u.name, u.department FROM permission_requests r
       JOIN users u ON u.id = r.user_id
       WHERE r.status = 'pending' ORDER BY r.requested_at ASC`
    )
    .all();
  return c.json(results.map(publicRequest));
});

app.put('/:id/approve', async (c) => {
  const denied = requireSuperAdmin(c);
  if (denied) return denied;
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const reqRow = await db.prepare("SELECT * FROM permission_requests WHERE id = ? AND status = 'pending'").bind(id).first();
  if (!reqRow) return c.json({ error: 'not_found' }, 404);

  const body = await c.req.json().catch(() => ({}));
  if (body.grant_type === 'temporary') {
    const expiresError = validateExpiresAt(body.expires_at);
    if (expiresError) return c.json({ error: expiresError }, 400);
    const writes = await buildTempGrantWrites(db, {
      actor, userId: reqRow.user_id, pageKey: reqRow.page_key, action: reqRow.action, expiresAt: body.expires_at,
    });
    writes.push(
      db
        .prepare("UPDATE permission_requests SET status='approved', resolved_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), resolved_by=? WHERE id=?")
        .bind(actor.id, id)
    );
    await db.batch(writes);
    return c.json({ ok: true });
  }

  const before = await db
    .prepare('SELECT can_view, can_create, can_edit, can_delete, can_purge FROM user_permissions WHERE user_id = ? AND page_key = ?')
    .bind(reqRow.user_id, reqRow.page_key)
    .first();
  const next = {
    view: reqRow.action === 'view' ? true : !!before?.can_view,
    create: !!before?.can_create, edit: !!before?.can_edit, delete: !!before?.can_delete, purge: !!before?.can_purge,
  };
  next[reqRow.action] = true;
  if (next.create || next.edit || next.delete || next.purge) next.view = true; // 하위 권한에는 열람 필요

  await db.batch([
    db
      .prepare(
        `INSERT INTO user_permissions (user_id, page_key, can_view, can_create, can_edit, can_delete, can_purge)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, page_key) DO UPDATE SET
           can_view=excluded.can_view, can_create=excluded.can_create, can_edit=excluded.can_edit,
           can_delete=excluded.can_delete, can_purge=excluded.can_purge`
      )
      .bind(reqRow.user_id, reqRow.page_key, next.view ? 1 : 0, next.create ? 1 : 0, next.edit ? 1 : 0, next.delete ? 1 : 0, next.purge ? 1 : 0),
    db
      .prepare("UPDATE permission_requests SET status='approved', resolved_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), resolved_by=? WHERE id=?")
      .bind(actor.id, id),
    logAudit(db, {
      user: actor, targetType: 'user', targetId: reqRow.user_id, actionType: 'permission_change',
      before: before ? { page_key: reqRow.page_key, ...before } : { page_key: reqRow.page_key },
      after: { page_key: reqRow.page_key, ...next },
      detail: `권한 신청 수락 (${reqRow.page_key}.${reqRow.action})`,
    }),
  ]);
  return c.json({ ok: true });
});

app.put('/:id/reject', async (c) => {
  const denied = requireSuperAdmin(c);
  if (denied) return denied;
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const reqRow = await db.prepare("SELECT id FROM permission_requests WHERE id = ? AND status = 'pending'").bind(id).first();
  if (!reqRow) return c.json({ error: 'not_found' }, 404);
  await db
    .prepare("UPDATE permission_requests SET status='rejected', resolved_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), resolved_by=? WHERE id=?")
    .bind(actor.id, id)
    .run();
  return c.json({ ok: true });
});

export default app;
