import { Hono } from 'hono';
import { buildMaterialLineInserts, validateMaterialLines } from '../../lib/materials.js';
import { validateField } from '../../../shared/validation.js';

const app = new Hono();

app.get('/', async (c) => {
  const q = c.req.query('q');
  const productType = c.req.query('product_type');
  const includeInactive = c.req.query('include_inactive') === '1';
  const conditions = [];
  const params = [];
  if (!includeInactive) conditions.push('is_active = 1');
  if (q) { conditions.push('name LIKE ?'); params.push(`%${q}%`); }
  if (productType) { conditions.push('product_type = ?'); params.push(productType); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM recipes ${where} ORDER BY updated_at DESC`
  ).bind(...params).all();
  return c.json(results);
});

app.get('/:id', async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const recipe = await db.prepare('SELECT * FROM recipes WHERE id = ?').bind(id).first();
  if (!recipe) return c.json({ error: 'not_found' }, 404);
  const { results: materials } = await db
    .prepare(
      `SELECT rm.id, rm.material_id, m.name AS material_name, COALESCE(rm.unit, m.unit) AS unit, rm.amount, rm.seq, rm.role
       FROM recipe_materials rm JOIN materials m ON m.id = rm.material_id
       WHERE rm.recipe_id = ? ORDER BY rm.seq`
    )
    .bind(id)
    .all();
  return c.json({ ...recipe, materials });
});

function validateHeader(body) {
  if (!body.name || !String(body.name).trim()) return '레시피명을 입력하세요.';
  return (
    validateField('recipe.target_density', body.target_density) ||
    validateField('recipe.target_hardness', body.target_hardness) ||
    null
  );
}

function buildMaterialInserts(db, recipeId, materials) {
  return buildMaterialLineInserts(db, 'recipe_materials', 'recipe_id', recipeId, materials);
}

app.post('/', async (c) => {
  const body = await c.req.json();
  const error = validateHeader(body) || validateMaterialLines(body.materials);
  if (error) return c.json({ error }, 400);
  const { name, product_type = null, category = null, target_density = null, target_hardness = null, version_label = null, note = null, materials = [] } = body;
  const db = c.env.DB;
  const result = await db
    .prepare(
      `INSERT INTO recipes (name, product_type, category, target_density, target_hardness, version_label, note)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(name, product_type, category, target_density, target_hardness, version_label, note)
    .run();
  const id = result.meta.last_row_id;
  const inserts = await buildMaterialInserts(db, id, materials);
  if (inserts.length > 0) await db.batch(inserts);
  return c.json({ id }, 201);
});

app.put('/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const error = validateHeader(body) || validateMaterialLines(body.materials);
  if (error) return c.json({ error }, 400);
  const { name, product_type = null, category = null, target_density = null, target_hardness = null, version_label = null, note = null, materials = [] } = body;
  const db = c.env.DB;
  const existing = await db.prepare('SELECT id FROM recipes WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);

  const inserts = await buildMaterialInserts(db, id, materials);
  await db.batch([
    db
      .prepare(
        `UPDATE recipes SET name=?, product_type=?, category=?, target_density=?, target_hardness=?,
          version_label=?, note=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`
      )
      .bind(name, product_type, category, target_density, target_hardness, version_label, note, id),
    db.prepare('DELETE FROM recipe_materials WHERE recipe_id = ?').bind(id),
    ...inserts,
  ]);
  return c.json({ ok: true });
});

app.get('/:id/impact', async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM production_records WHERE recipe_id = ?').bind(id).first();
  return c.json({ production_count: row?.n || 0 });
});

app.delete('/:id', async (c) => {
  const id = c.req.param('id');
  await c.env.DB.prepare("UPDATE recipes SET is_active = 0, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(id).run();
  return c.json({ ok: true });
});

export default app;
