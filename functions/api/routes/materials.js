import { Hono } from 'hono';

const app = new Hono();

app.get('/', async (c) => {
  const includeInactive = c.req.query('include_inactive') === '1';
  const where = includeInactive ? '' : 'WHERE is_active = 1';
  const { results } = await c.env.DB.prepare(`SELECT * FROM materials ${where} ORDER BY name`).all();
  return c.json(results);
});

app.post('/', async (c) => {
  const { name, code = null, unit = 'kg' } = await c.req.json();
  if (!name || !String(name).trim()) return c.json({ error: '원료명을 입력하세요.' }, 400);
  const result = await c.env.DB
    .prepare('INSERT INTO materials (name, code, unit) VALUES (?, ?, ?)')
    .bind(name, code, unit)
    .run();
  return c.json({ id: result.meta.last_row_id }, 201);
});

app.put('/:id', async (c) => {
  const id = c.req.param('id');
  const { name, code = null, unit = 'kg', is_active = 1 } = await c.req.json();
  if (!name || !String(name).trim()) return c.json({ error: '원료명을 입력하세요.' }, 400);
  await c.env.DB
    .prepare('UPDATE materials SET name=?, code=?, unit=?, is_active=? WHERE id=?')
    .bind(name, code, unit, is_active ? 1 : 0, id)
    .run();
  return c.json({ ok: true });
});

app.delete('/:id', async (c) => {
  const id = c.req.param('id');
  await c.env.DB.prepare('UPDATE materials SET is_active = 0 WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

export default app;
