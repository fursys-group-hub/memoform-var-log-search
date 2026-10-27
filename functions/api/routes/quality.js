import { Hono } from 'hono';
import { validateNumber } from '../../../shared/validation.js';
import { requireAuth, requirePermission, hasPermission, logAudit } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());

app.get('/items', requirePermission('quality', 'view'), async (c) => {
  const { results } = await c.env.DB
    .prepare('SELECT * FROM quality_items WHERE is_active = 1 ORDER BY sort_order')
    .all();
  return c.json(results);
});

app.get('/:productionId', requirePermission('quality', 'view'), async (c) => {
  const productionId = c.req.param('productionId');
  const { results } = await c.env.DB
    .prepare(
      `SELECT qr.*, qi.key AS item_key, qi.label AS item_label, qi.unit, qi.data_type
       FROM quality_results qr JOIN quality_items qi ON qi.id = qr.quality_item_id
       WHERE qr.production_id = ? ORDER BY qi.sort_order`
    )
    .bind(productionId)
    .all();
  return c.json(results);
});

app.put('/:productionId', requirePermission('quality', 'edit'), async (c) => {
  const productionId = c.req.param('productionId');
  const db = c.env.DB;
  const actor = c.get('user');
  const production = await db.prepare('SELECT id FROM production_records WHERE id = ?').bind(productionId).first();
  if (!production) return c.json({ error: 'not_found' }, 404);
  const { results: beforeResults } = await db
    .prepare('SELECT qi.key AS item_key, qr.value_number, qr.value_text FROM quality_results qr JOIN quality_items qi ON qi.id = qr.quality_item_id WHERE qr.production_id = ?')
    .bind(productionId)
    .all();

  const body = await c.req.json();
  const { inspected_at = null, note = null, results = {} } = body;
  const inspector = actor.name; // 검사자는 로그인한 사용자 이름을 서버가 그대로 쓴다(요청 본문 값은 무시).

  // 화면의 '검사결과 전체 삭제'는 이 저장 API를 빈 결과로 호출하는 방식이라, 저장(edit)과는 별도로
  // 삭제 권한을 추가로 요구한다(기존 결과가 있었는데 전부 비워서 보내는 경우만 '삭제'로 본다).
  if (beforeResults.length > 0 && Object.keys(results).length === 0) {
    if (!(await hasPermission(db, actor, 'quality', 'delete'))) return c.json({ error: '검사결과를 삭제할 권한이 없습니다.' }, 403);
  }
  const { results: items } = await db.prepare('SELECT id, key, label, data_type, min_value, max_value FROM quality_items WHERE is_active = 1').all();
  const itemByKey = Object.fromEntries(items.map((i) => [i.key, i]));

  const entries = Object.entries(results).filter(([, v]) => v !== '' && v !== null && v !== undefined);
  // 음수는 여기서 최소값 미달로 바로 막지 않는다 - 명시적 확인(confirm_negative)을 거쳐 허용한다.
  // 최소값 미달이 아닌 다른 범위 위반(최대값 초과 등)은 그대로 막는다.
  for (const [key, val] of entries) {
    const item = itemByKey[key];
    if (!item || item.data_type !== 'number') continue;
    const n = Number(val);
    const isNegative = Number.isFinite(n) && n < 0;
    const err = validateNumber(val, { min: isNegative ? null : item.min_value, max: item.max_value, label: item.label });
    if (err) return c.json({ error: err }, 400);
  }
  const hasNegative = entries.some(([key, val]) => {
    const item = itemByKey[key];
    return item && item.data_type === 'number' && Number.isFinite(Number(val)) && Number(val) < 0;
  });
  if (hasNegative && !body.confirm_negative) {
    return c.json({ error: '음수 입력값이 있습니다. 확인 후 다시 저장하세요.' }, 400);
  }

  const writes = [db.prepare('DELETE FROM quality_results WHERE production_id = ?').bind(productionId)];
  for (const [key, val] of entries) {
    const item = itemByKey[key];
    if (!item) continue;
    const isNumType = item.data_type === 'number';
    const num = Number(val);
    const useNumber = isNumType && val !== '' && !Number.isNaN(num);
    writes.push(
      db
        .prepare(
          `INSERT INTO quality_results (production_id, quality_item_id, value_number, value_text, inspected_at, inspector, note)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(productionId, item.id, useNumber ? num : null, useNumber ? null : String(val), inspected_at, inspector, note)
    );
  }
  writes.push(logAudit(db, {
    user: actor, targetType: 'quality_result', targetId: productionId,
    actionType: beforeResults.length > 0 && Object.keys(results).length === 0 ? 'delete' : 'update',
    before: { results: beforeResults }, after: { results },
  }));
  await db.batch(writes);
  return c.json({ ok: true });
});

export default app;
