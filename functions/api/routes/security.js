// 보안 로그(로그인 기록·다운로드 기록·캡쳐 시도 기록·관리자 알림) - 조회는 전부 최종관리자 전용(페이지
// 권한으로 위임하지 않는다, permissionRequests.js의 requireSuperAdmin과 같은 방식). 기록 생성(POST)만
// 로그인한 누구나 - 본인이 한 다운로드/캡쳐 이벤트를 스스로 신고하는 구조이고, user/ip/시각은 서버가 채운다.
import { Hono } from 'hono';
import { requireAuth } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());

function requireSuperAdmin(c) {
  return c.get('user').is_super_admin ? null : c.json({ error: '최종관리자만 조회할 수 있습니다.' }, 403);
}

function dateRangeConditions(c, column) {
  const from = c.req.query('from');
  const to = c.req.query('to');
  const userId = c.req.query('user_id');
  const conditions = [];
  const params = [];
  if (from) { conditions.push(`${column} >= ?`); params.push(from); }
  if (to) { conditions.push(`${column} <= ?`); params.push(`${to}T23:59:59.999Z`); }
  if (userId) { conditions.push('user_id = ?'); params.push(userId); }
  return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', params };
}

app.post('/download-log', async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const ip = c.req.header('CF-Connecting-IP') || null;
  const { filename, target_label, download_type } = await c.req.json().catch(() => ({}));
  if (!filename || !download_type) return c.json({ error: 'filename/download_type이 필요합니다.' }, 400);
  await db
    .prepare('INSERT INTO download_log (user_id, username_snapshot, filename, target_label, download_type, ip) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(user.id, user.username, String(filename), target_label ? String(target_label) : null, String(download_type), ip)
    .run();
  return c.json({ ok: true }, 201);
});

app.post('/capture-log', async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const ip = c.req.header('CF-Connecting-IP') || null;
  const { event_type, page_path, context_label } = await c.req.json().catch(() => ({}));
  if (!['printscreen', 'print', 'visibility_hidden'].includes(event_type)) return c.json({ error: '알 수 없는 event_type입니다.' }, 400);
  await db
    .prepare('INSERT INTO capture_log (user_id, username_snapshot, event_type, page_path, context_label, ip) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(user.id, user.username, event_type, page_path ? String(page_path) : null, context_label ? String(context_label) : null, ip)
    .run();
  return c.json({ ok: true }, 201);
});

app.get('/login-log', async (c) => {
  const denied = requireSuperAdmin(c);
  if (denied) return denied;
  const { where, params } = dateRangeConditions(c, 'occurred_at');
  const { results } = await c.env.DB.prepare(`SELECT * FROM login_log ${where} ORDER BY occurred_at DESC LIMIT 500`).bind(...params).all();
  return c.json(results);
});

app.get('/download-log', async (c) => {
  const denied = requireSuperAdmin(c);
  if (denied) return denied;
  const { where, params } = dateRangeConditions(c, 'occurred_at');
  const { results } = await c.env.DB.prepare(`SELECT * FROM download_log ${where} ORDER BY occurred_at DESC LIMIT 500`).bind(...params).all();
  return c.json(results);
});

app.get('/capture-log', async (c) => {
  const denied = requireSuperAdmin(c);
  if (denied) return denied;
  const { where, params } = dateRangeConditions(c, 'occurred_at');
  const { results } = await c.env.DB.prepare(`SELECT * FROM capture_log ${where} ORDER BY occurred_at DESC LIMIT 500`).bind(...params).all();
  return c.json(results);
});

app.get('/notifications', async (c) => {
  const denied = requireSuperAdmin(c);
  if (denied) return denied;
  const { results } = await c.env.DB.prepare('SELECT * FROM admin_notifications ORDER BY created_at DESC LIMIT 200').all();
  return c.json(results);
});

app.put('/notifications/:id/read', async (c) => {
  const denied = requireSuperAdmin(c);
  if (denied) return denied;
  await c.env.DB
    .prepare("UPDATE admin_notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND read_at IS NULL")
    .bind(c.req.param('id'))
    .run();
  return c.json({ ok: true });
});

export default app;
