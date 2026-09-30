import { Hono } from 'hono';

const app = new Hono();

app.get('/similarity', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM similarity_settings ORDER BY sort_order').all();
  return c.json(results);
});

app.post('/similarity', async (c) => {
  const { variable_key, label, unit = null, weight = 1 } = await c.req.json();
  if (!variable_key || !label) return c.json({ error: 'variable_key, label은 필수입니다.' }, 400);
  const { results } = await c.env.DB.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM similarity_settings').all();
  const sortOrder = results[0]?.n || 1;
  const result = await c.env.DB
    .prepare('INSERT INTO similarity_settings (variable_key, label, unit, weight, sort_order) VALUES (?, ?, ?, ?, ?)')
    .bind(variable_key, label, unit, weight, sortOrder)
    .run();
  return c.json({ id: result.meta.last_row_id }, 201);
});

app.put('/similarity/:id', async (c) => {
  const id = c.req.param('id');
  const { label, unit = null, weight, is_enabled } = await c.req.json();
  await c.env.DB
    .prepare('UPDATE similarity_settings SET label=?, unit=?, weight=?, is_enabled=? WHERE id=?')
    .bind(label, unit, weight, is_enabled ? 1 : 0, id)
    .run();
  return c.json({ ok: true });
});

app.get('/quality-items', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM quality_items ORDER BY sort_order').all();
  return c.json(results);
});

app.post('/quality-items', async (c) => {
  const { key, label, unit = null, data_type = 'number' } = await c.req.json();
  if (!key || !label) return c.json({ error: 'key, label은 필수입니다.' }, 400);
  const { results } = await c.env.DB.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM quality_items').all();
  const sortOrder = results[0]?.n || 1;
  const result = await c.env.DB
    .prepare('INSERT INTO quality_items (key, label, unit, data_type, sort_order) VALUES (?, ?, ?, ?, ?)')
    .bind(key, label, unit, data_type, sortOrder)
    .run();
  return c.json({ id: result.meta.last_row_id }, 201);
});

app.put('/quality-items/:id', async (c) => {
  const id = c.req.param('id');
  const { label, unit = null, data_type, is_active } = await c.req.json();
  await c.env.DB
    .prepare('UPDATE quality_items SET label=?, unit=?, data_type=?, is_active=? WHERE id=?')
    .bind(label, unit, data_type, is_active ? 1 : 0, id)
    .run();
  return c.json({ ok: true });
});

app.get('/defect-types', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM defect_types ORDER BY sort_order').all();
  return c.json(results);
});

app.post('/defect-types', async (c) => {
  const { key, label } = await c.req.json();
  if (!key || !label) return c.json({ error: 'key, label은 필수입니다.' }, 400);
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
