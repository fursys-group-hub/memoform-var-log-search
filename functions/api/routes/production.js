import { Hono } from 'hono';
import { buildMaterialLineInserts, validateMaterialLines } from '../../lib/materials.js';
import { validateNumber } from '../../../shared/validation.js';

const app = new Hono();

app.get('/', async (c) => {
  const from = c.req.query('from');
  const to = c.req.query('to');
  const productType = c.req.query('product_type');
  const recipeId = c.req.query('recipe_id');
  const specimenNo = c.req.query('specimen_no');
  const q = c.req.query('q'); // 시편번호/LOT 부분검색
  const limit = Math.min(Number(c.req.query('limit')) || 100, 500);
  const conditions = [];
  const params = [];
  if (from) { conditions.push('p.production_date >= ?'); params.push(from); }
  if (to) { conditions.push('p.production_date <= ?'); params.push(to); }
  if (productType) { conditions.push('p.product_type = ?'); params.push(productType); }
  if (recipeId) { conditions.push('p.recipe_id = ?'); params.push(recipeId); }
  if (specimenNo) { conditions.push('p.specimen_no = ?'); params.push(specimenNo); } // 정확일치: 중복 확인용
  if (q) { conditions.push('(p.specimen_no LIKE ? OR p.lot LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT p.*, r.name AS recipe_name
     FROM production_records p LEFT JOIN recipes r ON r.id = p.recipe_id
     ${where} ORDER BY p.production_date DESC, p.id DESC LIMIT ?`
  ).bind(...params, limit).all();
  return c.json(results);
});

async function loadMaterials(db, id) {
  const { results } = await db
    .prepare(
      `SELECT pm.id, pm.material_id, m.name AS material_name, COALESCE(pm.unit, m.unit) AS unit, pm.amount, pm.seq, pm.role
       FROM production_materials pm JOIN materials m ON m.id = pm.material_id
       WHERE pm.production_id = ? ORDER BY pm.seq`
    )
    .bind(id)
    .all();
  return results;
}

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
  const materials = await loadMaterials(db, id);
  return c.json({ ...record, variables, materials });
});

app.get('/:id/revisions', async (c) => {
  const id = c.req.param('id');
  const { results } = await c.env.DB
    .prepare('SELECT id, revised_at, snapshot_json FROM production_record_revisions WHERE production_id = ? ORDER BY revised_at DESC')
    .bind(id)
    .all();
  return c.json(results.map((r) => ({ id: r.id, revised_at: r.revised_at, snapshot: JSON.parse(r.snapshot_json) })));
});

function validateHeader(body) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.production_date || '')) return '생산일자 형식이 올바르지 않습니다.';
  return null;
}

// 생산변수는 similarity_settings 카탈로그(항목별 min/max)를 기준으로 검증한다.
async function validateVariables(db, variables) {
  const entries = Object.entries(variables || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined);
  if (entries.length === 0) return null;
  const { results: defs } = await db.prepare('SELECT variable_key, label, min_value, max_value FROM similarity_settings').all();
  const byKey = Object.fromEntries(defs.map((d) => [d.variable_key, d]));
  for (const [key, val] of entries) {
    const def = byKey[key];
    if (!def) continue; // 카탈로그에 없는 임의 키(예: 사유 메모)는 검증하지 않는다.
    const err = validateNumber(val, { min: def.min_value, max: def.max_value, label: def.label });
    if (err) return err;
  }
  return null;
}

function writeVariableInserts(db, productionId, variables) {
  const entries = Object.entries(variables || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined);
  return entries.map(([key, val]) => {
    const num = Number(val);
    const isNum = val !== '' && !Number.isNaN(num);
    return db
      .prepare('INSERT INTO production_variables (production_id, variable_key, value_number, value_text) VALUES (?, ?, ?, ?)')
      .bind(productionId, key, isNum ? num : null, isNum ? null : String(val));
  });
}

app.post('/', async (c) => {
  const body = await c.req.json();
  const db = c.env.DB;
  const error = validateHeader(body) || validateMaterialLines(body.materials) || (await validateVariables(db, body.variables));
  if (error) return c.json({ error }, 400);
  const { production_date, product_type = null, recipe_id = null, size = null, lot = null, specimen_no = null, baseline_confirmed = null, worker = null, note = null, variables = {}, materials = [] } = body;

  let recipeNameSnapshot = null;
  if (recipe_id) {
    const r = await db.prepare('SELECT name FROM recipes WHERE id = ?').bind(recipe_id).first();
    recipeNameSnapshot = r ? r.name : null;
  }

  const result = await db
    .prepare(
      `INSERT INTO production_records (production_date, product_type, recipe_id, recipe_name_snapshot, size, lot, specimen_no, baseline_confirmed, worker, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(production_date, product_type, recipe_id, recipeNameSnapshot, size, lot, specimen_no, baseline_confirmed == null ? null : (baseline_confirmed ? 1 : 0), worker, note)
    .run();
  const id = result.meta.last_row_id;
  const materialInserts = await buildMaterialLineInserts(db, 'production_materials', 'production_id', id, materials);
  const writes = [...writeVariableInserts(db, id, variables), ...materialInserts];
  if (writes.length > 0) await db.batch(writes);
  return c.json({ id }, 201);
});

app.put('/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const db = c.env.DB;
  const error = validateHeader(body) || validateMaterialLines(body.materials) || (await validateVariables(db, body.variables));
  if (error) return c.json({ error }, 400);
  const { production_date, product_type = null, recipe_id = null, size = null, lot = null, specimen_no = null, baseline_confirmed = null, worker = null, note = null, variables = {}, materials = [] } = body;
  const existing = await db.prepare('SELECT * FROM production_records WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  const existingVariables = await db.prepare('SELECT variable_key, value_number, value_text FROM production_variables WHERE production_id = ?').bind(id).all();
  const existingMaterials = await loadMaterials(db, id);

  let recipeNameSnapshot = null;
  if (recipe_id) {
    const r = await db.prepare('SELECT name FROM recipes WHERE id = ?').bind(recipe_id).first();
    recipeNameSnapshot = r ? r.name : null;
  }

  const snapshot = JSON.stringify({ ...existing, variables: existingVariables.results, materials: existingMaterials });
  const materialInserts = await buildMaterialLineInserts(db, 'production_materials', 'production_id', id, materials);

  await db.batch([
    db.prepare('INSERT INTO production_record_revisions (production_id, snapshot_json) VALUES (?, ?)').bind(id, snapshot),
    db
      .prepare(
        `UPDATE production_records SET production_date=?, product_type=?, recipe_id=?, recipe_name_snapshot=?,
          size=?, lot=?, specimen_no=?, baseline_confirmed=?, worker=?, note=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`
      )
      .bind(production_date, product_type, recipe_id, recipeNameSnapshot, size, lot, specimen_no, baseline_confirmed == null ? null : (baseline_confirmed ? 1 : 0), worker, note, id),
    db.prepare('DELETE FROM production_variables WHERE production_id = ?').bind(id),
    db.prepare('DELETE FROM production_materials WHERE production_id = ?').bind(id),
    ...writeVariableInserts(db, id, variables),
    ...materialInserts,
  ]);
  return c.json({ ok: true });
});

app.get('/:id/impact', async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const [quality, defects] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n FROM quality_results WHERE production_id = ?').bind(id).first(),
    db.prepare('SELECT COUNT(*) AS n FROM defect_responses WHERE production_id = ?').bind(id).first(),
  ]);
  return c.json({ quality_count: quality?.n || 0, defect_count: defects?.n || 0 });
});

app.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const [quality, defects] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n FROM quality_results WHERE production_id = ?').bind(id).first(),
    db.prepare('SELECT COUNT(*) AS n FROM defect_responses WHERE production_id = ?').bind(id).first(),
  ]);
  if ((quality?.n || 0) > 0 || (defects?.n || 0) > 0) {
    return c.json({ error: 'has_references', quality_count: quality?.n || 0, defect_count: defects?.n || 0 }, 409);
  }
  await db.batch([
    db.prepare('DELETE FROM production_variables WHERE production_id = ?').bind(id),
    db.prepare('DELETE FROM production_materials WHERE production_id = ?').bind(id),
    db.prepare('DELETE FROM production_record_revisions WHERE production_id = ?').bind(id),
    db.prepare('DELETE FROM production_records WHERE id = ?').bind(id),
  ]);
  return c.json({ ok: true });
});

export default app;
