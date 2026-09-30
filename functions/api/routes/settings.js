import { Hono } from 'hono';
import { validateField, validateNumber } from '../../../shared/validation.js';

const app = new Hono();

function validateMinMax(min_value, max_value) {
  return (
    validateNumber(min_value, { label: '최소값' }) ||
    validateNumber(max_value, { label: '최대값' }) ||
    (min_value !== null && max_value !== null && Number(min_value) > Number(max_value) ? '최소값이 최대값보다 클 수 없습니다.' : null)
  );
}

app.get('/similarity', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM similarity_settings ORDER BY sort_order').all();
  return c.json(results);
});

app.post('/similarity', async (c) => {
  const body = await c.req.json();
  const variable_key = String(body.variable_key || '').trim();
  const label = String(body.label || '').trim();
  const { unit = null, weight = 1, min_value = null, max_value = null } = body;
  if (!variable_key || !label) return c.json({ error: '키와 변수명을 입력하세요(공백만 입력할 수 없습니다).' }, 400);
  const error = validateField('similarity_settings.weight', weight) || validateMinMax(min_value, max_value);
  if (error) return c.json({ error }, 400);
  const existing = await c.env.DB.prepare('SELECT id FROM similarity_settings WHERE variable_key = ?').bind(variable_key).first();
  if (existing) return c.json({ error: `이미 사용 중인 키입니다: ${variable_key}` }, 400);
  const { results } = await c.env.DB.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM similarity_settings').all();
  const sortOrder = results[0]?.n || 1;
  const result = await c.env.DB
    .prepare('INSERT INTO similarity_settings (variable_key, label, unit, weight, min_value, max_value, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(variable_key, label, unit, weight, min_value, max_value, sortOrder)
    .run();
  return c.json({ id: result.meta.last_row_id }, 201);
});

app.put('/similarity/:id', async (c) => {
  const id = c.req.param('id');
  const { label, unit = null, weight, is_enabled, min_value = null, max_value = null } = await c.req.json();
  const error = validateField('similarity_settings.weight', weight) || validateMinMax(min_value, max_value);
  if (error) return c.json({ error }, 400);
  await c.env.DB
    .prepare('UPDATE similarity_settings SET label=?, unit=?, weight=?, is_enabled=?, min_value=?, max_value=? WHERE id=?')
    .bind(label, unit, weight, is_enabled ? 1 : 0, min_value, max_value, id)
    .run();
  return c.json({ ok: true });
});

app.get('/quality-items', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM quality_items ORDER BY sort_order').all();
  return c.json(results);
});

app.post('/quality-items', async (c) => {
  const body = await c.req.json();
  const key = String(body.key || '').trim();
  const label = String(body.label || '').trim();
  const { unit = null, data_type = 'number', min_value = null, max_value = null } = body;
  if (!key || !label) return c.json({ error: '키와 항목명을 입력하세요(공백만 입력할 수 없습니다).' }, 400);
  const error = validateMinMax(min_value, max_value);
  if (error) return c.json({ error }, 400);
  const existing = await c.env.DB.prepare('SELECT id FROM quality_items WHERE key = ?').bind(key).first();
  if (existing) return c.json({ error: `이미 사용 중인 키입니다: ${key}` }, 400);
  const { results } = await c.env.DB.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM quality_items').all();
  const sortOrder = results[0]?.n || 1;
  const result = await c.env.DB
    .prepare('INSERT INTO quality_items (key, label, unit, data_type, sort_order, min_value, max_value) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(key, label, unit, data_type, sortOrder, min_value, max_value)
    .run();
  return c.json({ id: result.meta.last_row_id }, 201);
});

app.put('/quality-items/:id', async (c) => {
  const id = c.req.param('id');
  const { label, unit = null, data_type, is_active, min_value = null, max_value = null } = await c.req.json();
  const error = validateMinMax(min_value, max_value);
  if (error) return c.json({ error }, 400);
  await c.env.DB
    .prepare('UPDATE quality_items SET label=?, unit=?, data_type=?, is_active=?, min_value=?, max_value=? WHERE id=?')
    .bind(label, unit, data_type, is_active ? 1 : 0, min_value, max_value, id)
    .run();
  return c.json({ ok: true });
});

app.get('/defect-types', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM defect_types ORDER BY sort_order').all();
  return c.json(results);
});

app.post('/defect-types', async (c) => {
  const body = await c.req.json();
  const key = String(body.key || '').trim();
  const label = String(body.label || '').trim();
  if (!key || !label) return c.json({ error: '키와 이름을 입력하세요(공백만 입력할 수 없습니다).' }, 400);
  const existing = await c.env.DB.prepare('SELECT id FROM defect_types WHERE key = ?').bind(key).first();
  if (existing) return c.json({ error: `이미 사용 중인 키입니다: ${key}` }, 400);
  const { results } = await c.env.DB.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM defect_types').all();
  const sortOrder = results[0]?.n || 1;
  const result = await c.env.DB
    .prepare('INSERT INTO defect_types (key, label, sort_order) VALUES (?, ?, ?)')
    .bind(key, label, sortOrder)
    .run();
  return c.json({ id: result.meta.last_row_id }, 201);
});

app.put('/defect-types/:id', async (c) => {
  const id = c.req.param('id');
  const { label, is_active } = await c.req.json();
  await c.env.DB.prepare('UPDATE defect_types SET label=?, is_active=? WHERE id=?').bind(label, is_active ? 1 : 0, id).run();
  return c.json({ ok: true });
});

export default app;
