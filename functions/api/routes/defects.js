import { Hono } from 'hono';
import { requireAuth, requirePermission, hasPermission, logAudit } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());

app.get('/types', requirePermission('defects', 'view'), async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM defect_types WHERE is_active = 1 ORDER BY sort_order').all();
  return c.json(results);
});

app.get('/variable-keys', requirePermission('defects', 'view'), async (c) => {
  const { results } = await c.env.DB
    .prepare(
      `SELECT DISTINCT variable_key FROM (
         SELECT variable_key FROM defect_variable_changes
         UNION SELECT variable_key FROM similarity_settings
       ) ORDER BY variable_key`
    )
    .all();
  return c.json(results.map((r) => r.variable_key));
});

app.get('/', requirePermission('defects', 'view'), async (c) => {
  const { product_type, from, to, defect_type_id, status, material, variable_key, value_scope, variable_value, q, production_id } = c.req.query();
  const conditions = [];
  const params = [];
  if (product_type) { conditions.push('d.product_type = ?'); params.push(product_type); }
  if (production_id) { conditions.push('d.production_id = ?'); params.push(production_id); }
  if (from) { conditions.push('d.occurred_at >= ?'); params.push(from); }
  if (to) { conditions.push('d.occurred_at <= ?'); params.push(to); }
  if (defect_type_id) { conditions.push('d.defect_type_id = ?'); params.push(defect_type_id); }
  if (status) { conditions.push('d.status = ?'); params.push(status); }
  if (q) {
    conditions.push('(d.description LIKE ? OR d.cause LIKE ? OR d.action_taken LIKE ? OR d.result_after LIKE ?)');
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (material) {
    conditions.push(
      `d.production_id IN (
        SELECT pm.production_id FROM production_materials pm JOIN materials m ON m.id = pm.material_id WHERE m.name LIKE ?
        UNION
        SELECT p.id FROM production_records p JOIN recipe_materials rm ON rm.recipe_id = p.recipe_id
        JOIN materials m ON m.id = rm.material_id WHERE m.name LIKE ?
      )`
    );
    params.push(`%${material}%`, `%${material}%`);
  }
  // value_scope: 어느 값을 검색할지 명확히 구분한다.
  //  - production: 생산조건(production_variables)에 기록된 값
  //  - change_before / change_after: 불량 대응에서 변경한 변수의 전/후 값
  // variable_value가 있으면 반드시 그 scope 안에서 값까지 일치해야 하며, 다른 scope는 검색하지 않는다.
  if (variable_key) {
    const scope = value_scope === 'change_before' || value_scope === 'change_after' ? value_scope : 'production';
    const hasValue = variable_value !== undefined && variable_value !== '';
    if (scope === 'production') {
      let sub = 'SELECT production_id FROM production_variables WHERE variable_key = ?';
      const p = [variable_key];
      if (hasValue) {
        const num = Number(variable_value);
        if (!Number.isNaN(num)) { sub += ' AND (value_number = ? OR value_text = ?)'; p.push(num, variable_value); }
        else { sub += ' AND value_text = ?'; p.push(variable_value); }
      }
      conditions.push(`d.production_id IN (${sub})`);
      params.push(...p);
    } else {
      const col = scope === 'change_before' ? 'before_value' : 'after_value';
      let sub = 'SELECT defect_id FROM defect_variable_changes WHERE variable_key = ?';
      const p = [variable_key];
      if (hasValue) { sub += ` AND ${col} = ?`; p.push(String(variable_value)); }
      conditions.push(`d.id IN (${sub})`);
      params.push(...p);
    }
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const { results } = await c.env.DB.prepare(
    `SELECT d.*, dt.label AS defect_type_label, p.production_date, p.recipe_name_snapshot, p.lot
     FROM defect_responses d
     LEFT JOIN defect_types dt ON dt.id = d.defect_type_id
     LEFT JOIN production_records p ON p.id = d.production_id
     ${where} ORDER BY d.occurred_at DESC, d.id DESC LIMIT 200`
  ).bind(...params).all();
  return c.json(results);
});

app.get('/:id', requirePermission('defects', 'view'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const record = await db
    .prepare(
      `SELECT d.*, dt.label AS defect_type_label FROM defect_responses d
       LEFT JOIN defect_types dt ON dt.id = d.defect_type_id WHERE d.id = ?`
    )
    .bind(id)
    .first();
  if (!record) return c.json({ error: 'not_found' }, 404);
  const { results: changes } = await db
    .prepare('SELECT variable_key, before_value, after_value FROM defect_variable_changes WHERE defect_id = ?')
    .bind(id)
    .all();

  let production = null;
  // 생산기록 [열람] 권한이 없으면 시편 선택에 필요한 최소 정보만 내려준다(배합·투입량·생산변수는 제외).
  const canViewProduction = await hasPermission(db, c.get('user'), 'production', 'view');
  if (record.production_id) {
    const cols = canViewProduction
      ? 'p.*'
      : 'p.id, p.production_date, p.product_type, p.size, p.lot, p.specimen_no';
    production = await db
      .prepare(`SELECT ${cols}, r.name AS recipe_name FROM production_records p LEFT JOIN recipes r ON r.id = p.recipe_id WHERE p.id = ?`)
      .bind(record.production_id)
      .first();
    if (production && canViewProduction) {
      const { results: variables } = await db
        .prepare('SELECT variable_key, value_number, value_text FROM production_variables WHERE production_id = ?')
        .bind(record.production_id)
        .all();
      production.variables = variables;
      const { results: actualMaterials } = await db
        .prepare(
          `SELECT m.name AS material_name, COALESCE(pm.unit, m.unit) AS unit, pm.amount, pm.role
           FROM production_materials pm JOIN materials m ON m.id = pm.material_id
           WHERE pm.production_id = ? ORDER BY pm.seq`
        )
        .bind(record.production_id)
        .all();
      if (actualMaterials.length > 0) {
        production.recipe_materials = actualMaterials;
      } else if (production.recipe_id) {
        const { results: materials } = await db
          .prepare(
            `SELECT m.name AS material_name, COALESCE(rm.unit, m.unit) AS unit, rm.amount, rm.role
             FROM recipe_materials rm JOIN materials m ON m.id = rm.material_id
             WHERE rm.recipe_id = ? ORDER BY rm.seq`
          )
          .bind(production.recipe_id)
          .all();
        production.recipe_materials = materials;
      }
    }
  }

  return c.json({ ...record, variable_changes: changes, production });
});

function validateHeader(body) {
  if (!body.occurred_at) return '발생일을 입력하세요.';
  if (!body.defect_type_id) return '불량유형을 선택하세요.';
  return null;
}

async function writeChanges(db, defectId, changes) {
  const list = (changes || []).filter((ch) => ch.variable_key);
  if (list.length === 0) return [];
  return list.map((ch) =>
    db
      .prepare('INSERT INTO defect_variable_changes (defect_id, variable_key, before_value, after_value) VALUES (?, ?, ?, ?)')
      .bind(defectId, ch.variable_key, ch.before_value ?? null, ch.after_value ?? null)
  );
}

app.post('/', requirePermission('defects', 'create'), async (c) => {
  const body = await c.req.json();
  const error = validateHeader(body);
  if (error) return c.json({ error }, 400);
  const actor = c.get('user');
  const {
    occurred_at, product_type = null, production_id: productionIdRaw = null, defect_type_id: defectTypeIdRaw = null,
    after_production_id: afterProductionIdRaw = null,
    description = null, condition_note = null, cause = null, action_taken = null,
    result_after = null, status = 'in_progress', note = null, variable_changes = [],
  } = body;
  const author = actor.name; // 작성자는 로그인한 사용자 이름을 서버가 그대로 쓴다(요청 본문 값은 무시).
  const production_id = productionIdRaw === '' ? null : productionIdRaw;
  const defect_type_id = defectTypeIdRaw === '' ? null : defectTypeIdRaw;
  const after_production_id = afterProductionIdRaw === '' ? null : afterProductionIdRaw;
  const db = c.env.DB;
  const result = await db
    .prepare(
      `INSERT INTO defect_responses
        (occurred_at, product_type, production_id, defect_type_id, after_production_id, description, condition_note, cause, action_taken, result_after, status, author, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(occurred_at, product_type, production_id, defect_type_id, after_production_id, description, condition_note, cause, action_taken, result_after, status, author, note)
    .run();
  const id = result.meta.last_row_id;
  const inserts = await writeChanges(db, id, variable_changes);
  inserts.push(logAudit(db, { user: actor, targetType: 'defect', targetId: id, actionType: 'create', after: { occurred_at, product_type, description, status } }));
  await db.batch(inserts);
  return c.json({ id }, 201);
});

app.put('/:id', requirePermission('defects', 'edit'), async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const error = validateHeader(body);
  if (error) return c.json({ error }, 400);
  const actor = c.get('user');
  const {
    occurred_at, product_type = null, production_id: productionIdRaw = null, defect_type_id: defectTypeIdRaw = null,
    after_production_id: afterProductionIdRaw = null,
    description = null, condition_note = null, cause = null, action_taken = null,
    result_after = null, status = 'in_progress', note = null, variable_changes = [],
  } = body;
  const production_id = productionIdRaw === '' ? null : productionIdRaw;
  const defect_type_id = defectTypeIdRaw === '' ? null : defectTypeIdRaw;
  const after_production_id = afterProductionIdRaw === '' ? null : afterProductionIdRaw;
  const db = c.env.DB;
  const existing = await db.prepare('SELECT * FROM defect_responses WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  const author = existing.author; // 작성자(최초 작성자)는 수정해도 바뀌지 않는다 - 누가 고쳤는지는 감사 로그로 남긴다.

  const inserts = await writeChanges(db, id, variable_changes);
  await db.batch([
    db
      .prepare(
        `UPDATE defect_responses SET occurred_at=?, product_type=?, production_id=?, defect_type_id=?, after_production_id=?, description=?,
          condition_note=?, cause=?, action_taken=?, result_after=?, status=?, author=?, note=?,
          updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`
      )
      .bind(occurred_at, product_type, production_id, defect_type_id, after_production_id, description, condition_note, cause, action_taken, result_after, status, author, note, id),
    db.prepare('DELETE FROM defect_variable_changes WHERE defect_id = ?').bind(id),
    ...inserts,
    logAudit(db, {
      user: actor, targetType: 'defect', targetId: id, actionType: 'update',
      before: { description: existing.description, status: existing.status, cause: existing.cause, action_taken: existing.action_taken },
      after: { description, status, cause, action_taken },
    }),
  ]);
  return c.json({ ok: true });
});

app.delete('/:id', requirePermission('defects', 'delete'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const existing = await db.prepare('SELECT occurred_at, description, status FROM defect_responses WHERE id = ?').bind(id).first();
  await db.batch([
    db.prepare('DELETE FROM defect_variable_changes WHERE defect_id = ?').bind(id),
    db.prepare('DELETE FROM defect_responses WHERE id = ?').bind(id),
    logAudit(db, { user: c.get('user'), targetType: 'defect', targetId: id, actionType: 'delete', before: existing }),
  ]);
  return c.json({ ok: true });
});

export default app;
