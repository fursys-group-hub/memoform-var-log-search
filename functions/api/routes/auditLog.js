import { Hono } from 'hono';
import { requireAuth, requirePermission } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());
app.use('*', requirePermission('audit_log', 'view'));

// 변경 기록 조회 - 사용자/기간/대상 종류/작업 종류로 검색한다. 로그는 이 화면에서 수정·삭제할 수 없다
// (관리 API 자체가 조회만 제공한다).
app.get('/', async (c) => {
  const db = c.env.DB;
  const userId = c.req.query('user_id');
  const from = c.req.query('from');
  const to = c.req.query('to');
  const targetType = c.req.query('target_type');
  const actionType = c.req.query('action_type');
  const conditions = [];
  const params = [];
  if (userId) { conditions.push('user_id = ?'); params.push(userId); }
  if (from) { conditions.push('action_at >= ?'); params.push(from); }
  if (to) { conditions.push('action_at <= ?'); params.push(`${to}T23:59:59.999Z`); }
  if (targetType) { conditions.push('target_type = ?'); params.push(targetType); }
  if (actionType) { conditions.push('action_type = ?'); params.push(actionType); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { results } = await db.prepare(`SELECT * FROM audit_log ${where} ORDER BY action_at DESC LIMIT 500`).bind(...params).all();
  return c.json(results);
});

app.get('/:id', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM audit_log WHERE id = ?').bind(c.req.param('id')).first();
  if (!row) return c.json({ error: 'not_found' }, 404);
  return c.json(row);
});

export default app;
