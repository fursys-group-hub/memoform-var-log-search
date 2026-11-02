// 근무시간(08:30~17:30 KST) 외 사용 신청 - requireAuth()만 걸고 requirePermission은 쓰지 않는다.
// 근무시간이 아니라서 모든 권한이 회수된 사용자도 이 신청/조회만큼은 항상 할 수 있어야 하기 때문이다
// (그렇지 않으면 정작 시간외 사용이 필요한 순간에 신청 자체를 못 하는 모순이 생긴다).
import { Hono } from 'hono';
import { requireAuth, logAudit } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());

function publicRequest(r) {
  return {
    id: r.id, user_id: r.user_id, requested_date: r.requested_date, start_time: r.start_time, end_time: r.end_time,
    reason: r.reason, status: r.status, requested_at: r.requested_at, resolved_at: r.resolved_at, resolved_by: r.resolved_by,
    username: r.username, name: r.name, department: r.department,
  };
}

function requireSuperAdmin(c) {
  return c.get('user').is_super_admin ? null : c.json({ error: '최종관리자만 처리할 수 있습니다.' }, 403);
}

function isValidDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
}
function isValidTime(s) {
  return /^\d{2}:\d{2}$/.test(String(s || ''));
}
function timeToMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

app.post('/', async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const { requested_date, start_time, end_time, reason } = await c.req.json().catch(() => ({}));
  if (!isValidDate(requested_date)) return c.json({ error: '날짜 형식이 올바르지 않습니다.' }, 400);
  if (!isValidTime(start_time) || !isValidTime(end_time)) return c.json({ error: '시간 형식이 올바르지 않습니다(HH:MM).' }, 400);
  if (timeToMinutes(end_time) <= timeToMinutes(start_time)) return c.json({ error: '종료 시각은 시작 시각보다 늦어야 합니다.' }, 400);
  if (!reason || !String(reason).trim()) return c.json({ error: '사유를 입력하세요.' }, 400);
  // 한국시간 기준 '오늘' 이전 날짜는 신청할 수 없다(과거 시간외 사용을 사후에 승인받는 경로를 막는다).
  const kstToday = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  if (requested_date < kstToday) return c.json({ error: '과거 날짜는 신청할 수 없습니다.' }, 400);
  const result = await db
    .prepare('INSERT INTO business_hours_exceptions (user_id, requested_date, start_time, end_time, reason) VALUES (?, ?, ?, ?, ?)')
    .bind(user.id, requested_date, start_time, end_time, String(reason).trim())
    .run();
  return c.json({ id: result.meta.last_row_id }, 201);
});

app.get('/mine', async (c) => {
  const { results } = await c.env.DB
    .prepare('SELECT * FROM business_hours_exceptions WHERE user_id = ? ORDER BY requested_at DESC LIMIT 100')
    .bind(c.get('user').id)
    .all();
  return c.json(results.map(publicRequest));
});

app.get('/pending', async (c) => {
  const denied = requireSuperAdmin(c);
  if (denied) return denied;
  const { results } = await c.env.DB
    .prepare(
      `SELECT r.*, u.username, u.name, u.department FROM business_hours_exceptions r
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
  const reqRow = await db.prepare("SELECT * FROM business_hours_exceptions WHERE id = ? AND status = 'pending'").bind(id).first();
  if (!reqRow) return c.json({ error: 'not_found' }, 404);
  await db.batch([
    db
      .prepare("UPDATE business_hours_exceptions SET status='approved', resolved_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), resolved_by=? WHERE id=?")
      .bind(actor.id, id),
    logAudit(db, {
      user: actor, targetType: 'business_hours_exception', targetId: reqRow.user_id, actionType: 'update',
      before: { status: 'pending' },
      after: { status: 'approved', requested_date: reqRow.requested_date, start_time: reqRow.start_time, end_time: reqRow.end_time },
      detail: `시간외 사용 신청 승인 (${reqRow.requested_date} ${reqRow.start_time}~${reqRow.end_time})`,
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
  const reqRow = await db.prepare("SELECT * FROM business_hours_exceptions WHERE id = ? AND status = 'pending'").bind(id).first();
  if (!reqRow) return c.json({ error: 'not_found' }, 404);
  await db.batch([
    db
      .prepare("UPDATE business_hours_exceptions SET status='rejected', resolved_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), resolved_by=? WHERE id=?")
      .bind(actor.id, id),
    logAudit(db, {
      user: actor, targetType: 'business_hours_exception', targetId: reqRow.user_id, actionType: 'update',
      before: { status: 'pending' }, after: { status: 'rejected' },
      detail: `시간외 사용 신청 반려 (${reqRow.requested_date} ${reqRow.start_time}~${reqRow.end_time})`,
    }),
  ]);
  return c.json({ ok: true });
});

export default app;
