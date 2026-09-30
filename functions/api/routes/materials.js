import { Hono } from 'hono';

const app = new Hono();

app.get('/', async (c) => {
  const includeInactive = c.req.query('include_inactive') === '1';
  const where = includeInactive ? '' : 'WHERE m.is_active = 1';
  const orderByRecent = c.req.query('order') === 'recent';
  const orderClause = orderByRecent
    ? 'ORDER BY last_used_at IS NULL, last_used_at DESC, name'
    : 'ORDER BY name';
  const { results } = await c.env.DB.prepare(
    `SELECT m.*, (SELECT MAX(r.updated_at) FROM recipe_materials rm JOIN recipes r ON r.id = rm.recipe_id WHERE rm.material_id = m.id) AS last_used_at
     FROM materials m ${where} ${orderClause}`
  ).all();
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
