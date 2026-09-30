import { Hono } from 'hono';

const app = new Hono();

app.get('/', async (c) => {
  const from = c.req.query('from');
  const to = c.req.query('to');
  const productType = c.req.query('product_type');
  const recipeId = c.req.query('recipe_id');
  const limit = Math.min(Number(c.req.query('limit')) || 100, 500);
  const conditions = [];
  const params = [];
  if (from) { conditions.push('p.production_date >= ?'); params.push(from); }
  if (to) { conditions.push('p.production_date <= ?'); params.push(to); }
  if (productType) { conditions.push('p.product_type = ?'); params.push(productType); }
  if (recipeId) { conditions.push('p.recipe_id = ?'); params.push(recipeId); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT p.*, r.name AS recipe_name
     FROM production_records p LEFT JOIN recipes r ON r.id = p.recipe_id
     ${where} ORDER BY p.production_date DESC, p.id DESC LIMIT ?`
  ).bind(...params, limit).all();
  return c.json(results);
});

app.get('/:id', async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const record = await db
    .prepare(`SELECT p.*, r.name AS recipe_name FROM production_records p LEFT JOIN recipes r ON r.id = p.recipe_id WHERE p.id = ?`)
    .bind(id)
    .first();
  if (!record) return c.json({ error: 'not_found' }, 404);
  const { results: variables } = await db
    .prepare('SELECT variable_key, value_number, value_text FROM production_variables WHERE production_id = ?')
    .bind(id)
    .all();
  return c.json({ ...record, variables });
});

function validateHeader(body) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.production_date || '')) return '생산일자 형식이 올바르지 않습니다.';
  return null;
}

async function writeVariables(db, productionId, variables) {
  const entries = Object.entries(variables || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined);
  if (entries.length === 0) return;
  await db.batch(
    entries.map(([key, val]) => {
      const num = Number(val);
      const isNum = val !== '' && !Number.isNaN(num);
      return db
        .prepare('INSERT INTO production_variables (production_id, variable_key, value_number, value_text) VALUES (?, ?, ?, ?)')
        .bind(productionId, key, isNum ? num : null, isNum ? null : String(val));
    })
  );
}

app.post('/', async (c) => {
  const body = await c.req.json();
  const error = validateHeader(body);
  if (error) return c.json({ error }, 400);
  const { production_date, product_type = null, recipe_id = null, size = null, lot = null, worker = null, note = null, variables = {} } = body;
  const db = c.env.DB;

  let recipeNameSnapshot = null;
  if (recipe_id) {
    const r = await db.prepare('SELECT name FROM recipes WHERE id = ?').bind(recipe_id).first();
    recipeNameSnapshot = r ? r.name : null;
  }

  const result = await db
    .prepare(
      `INSERT INTO production_records (production_date, product_type, recipe_id, recipe_name_snapshot, size, lot, worker, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(production_date, product_type, recipe_id, recipeNameSnapshot, size, lot, worker, note)
    .run();
  const id = result.meta.last_row_id;
  await writeVariables(db, id, variables);
  return c.json({ id }, 201);
});

app.put('/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const error = validateHeader(body);
  if (error) return c.json({ error }, 400);
  const { production_date, product_type = null, recipe_id = null, size = null, lot = null, worker = null, note = null, variables = {} } = body;
  const db = c.env.DB;
  const existing = await db.prepare('SELECT id FROM production_records WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);

  let recipeNameSnapshot = null;
  if (recipe_id) {
    const r = await db.prepare('SELECT name FROM recipes WHERE id = ?').bind(recipe_id).first();
    recipeNameSnapshot = r ? r.name : null;
  }

  await db.batch([
    db
      .prepare(
        `UPDATE production_records SET production_date=?, product_type=?, recipe_id=?, recipe_name_snapshot=?,
          size=?, lot=?, worker=?, note=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`
      )
      .bind(production_date, product_type, recipe_id, recipeNameSnapshot, size, lot, worker, note, id),
    db.prepare('DELETE FROM production_variables WHERE production_id = ?').bind(id),
  ]);
  await writeVariables(db, id, variables);
  return c.json({ ok: true });
});

app.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  await db.batch([
    db.prepare('DELETE FROM quality_results WHERE production_id = ?').bind(id),
    db.prepare('DELETE FROM production_variables WHERE production_id = ?').bind(id),
    db.prepare('DELETE FROM production_records WHERE id = ?').bind(id),
  ]);
  return c.json({ ok: true });
});

export default app;
