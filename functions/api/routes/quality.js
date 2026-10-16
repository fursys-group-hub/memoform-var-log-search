import { Hono } from 'hono';
import { validateNumber } from '../../../shared/validation.js';

const app = new Hono();

app.get('/items', async (c) => {
  const { results } = await c.env.DB
    .prepare('SELECT * FROM quality_items WHERE is_active = 1 ORDER BY sort_order')
    .all();
  return c.json(results);
});

app.get('/:productionId', async (c) => {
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

app.put('/:productionId', async (c) => {
  const productionId = c.req.param('productionId');
  const db = c.env.DB;
  const production = await db.prepare('SELECT id FROM production_records WHERE id = ?').bind(productionId).first();
  if (!production) return c.json({ error: 'not_found' }, 404);

  const body = await c.req.json();
  const { inspected_at = null, inspector = null, note = null, results = {} } = body;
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
  await db.batch(writes);
  return c.json({ ok: true });
});

export default app;
