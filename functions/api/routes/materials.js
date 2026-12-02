import { Hono } from 'hono';
import { validateWeightAmount } from '../../../shared/validation.js';
import { normalizeWeightUnit } from '../../lib/materials.js';
import { requireAuth, requirePermission, logAudit } from '../../lib/auth.js';
import { diffMaterialRows } from '../../lib/auditDiff.js';

const app = new Hono();
app.use('*', requireAuth());

app.get('/', requirePermission('materials', 'view'), async (c) => {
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

app.get('/:id', requirePermission('materials', 'view'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const material = await db.prepare('SELECT * FROM materials WHERE id = ?').bind(id).first();
  if (!material) return c.json({ error: 'not_found' }, 404);
  const { results: components } = await db
    .prepare(
      `SELECT mc.id, mc.component_material_id, m.name AS component_name, COALESCE(mc.unit, m.unit) AS unit, mc.amount, mc.seq
       FROM material_components mc JOIN materials m ON m.id = mc.component_material_id
       WHERE mc.parent_material_id = ? ORDER BY mc.seq`
    )
    .bind(id)
    .all();
  return c.json({ ...material, components });
});

// componentId를 parentId의 하위 항목으로 추가하면 parentId로 되돌아오는 순환이 생기는지 확인한다
// (A->B->A, A->B->C->A ...). 기존에 저장된 다른 원료들의 하위 구성 그래프를 따라간다.
async function wouldCreateCycle(db, parentId, componentId) {
  const visited = new Set([String(componentId)]);
  let frontier = [componentId];
  while (frontier.length) {
    const next = [];
    for (const node of frontier) {
      const { results } = await db.prepare('SELECT component_material_id FROM material_components WHERE parent_material_id = ?').bind(node).all();
      for (const row of results) {
        const cid = row.component_material_id;
        if (String(cid) === String(parentId)) return true;
        if (!visited.has(String(cid))) { visited.add(String(cid)); next.push(cid); }
      }
    }
    frontier = next;
  }
  return false;
}

// 이 원료를 수정하기 전에, 어디서 쓰이고 있는지(활성 레시피/생산기록/다른 원료의 하위 구성) 보여준다 -
// 수정하면 이름 등이 즉시 반영되므로(모두 material_id로 참조해 실시간으로 조회함), 미리 확인시킨다.
app.get('/:id/impact', requirePermission('materials', 'view'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const [recipes, productions, parentMaterials] = await Promise.all([
    db
      .prepare(
        `SELECT id, name FROM (
           SELECT r.id, r.name FROM recipe_materials rm JOIN recipes r ON r.id = rm.recipe_id
           WHERE rm.material_id = ? AND r.is_active = 1
           UNION
           SELECT r.id, r.name FROM recipe_sub_components rsc JOIN recipes r ON r.id = rsc.recipe_id
           WHERE (rsc.component_material_id = ? OR rsc.parent_material_id = ?) AND r.is_active = 1
         ) ORDER BY name`
      )
      .bind(id, id, id)
      .all(),
    db
      .prepare(
        `SELECT id, production_date, product_type, specimen_no, lot FROM (
           SELECT p.id, p.production_date, p.product_type, p.specimen_no, p.lot
           FROM production_materials pm JOIN production_records p ON p.id = pm.production_id
           WHERE pm.material_id = ?
           UNION
           SELECT p.id, p.production_date, p.product_type, p.specimen_no, p.lot
           FROM production_sub_components psc JOIN production_records p ON p.id = psc.production_id
           WHERE psc.component_material_id = ? OR psc.parent_material_id = ?
         ) ORDER BY production_date DESC, id`
      )
      .bind(id, id, id)
      .all(),
    db
      .prepare(
        `SELECT DISTINCT m.id, m.name FROM material_components mc JOIN materials m ON m.id = mc.parent_material_id
         WHERE mc.component_material_id = ? AND m.is_active = 1 ORDER BY m.name`
      )
      .bind(id)
      .all(),
  ]);
  return c.json({ recipes: recipes.results, productions: productions.results, parentMaterials: parentMaterials.results });
});

// 하위 구성(BOM, 1단계)을 통째로 교체한다 - 레시피 화면의 환산 표시용이며 생산기록 소모량에는 영향을 주지 않는다.
// 아래 검증을 모두 통과해야 실제로 DB를 바꾸므로, 검증 실패 시 기존 구성은 그대로 보존된다.
app.put('/:id/components', requirePermission('materials', 'edit'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const material = await db.prepare('SELECT id, name FROM materials WHERE id = ?').bind(id).first();
  if (!material) return c.json({ error: 'not_found' }, 404);
  const { results: beforeComponents } = await db
    .prepare('SELECT mc.component_material_id, m.name AS component_name, mc.amount, mc.unit FROM material_components mc JOIN materials m ON m.id = mc.component_material_id WHERE mc.parent_material_id = ?')
    .bind(id)
    .all();
  const { components = [] } = await c.req.json();
  const seen = new Set();
  for (const comp of components) {
    if (!comp.material_id) return c.json({ error: '하위 원료를 선택하세요.' }, 400);
    if (String(comp.material_id) === String(id)) return c.json({ error: '원료가 자기 자신을 하위 구성으로 가질 수 없습니다.' }, 400);
    const amt = Number(comp.amount);
    if (comp.amount === '' || comp.amount === null || comp.amount === undefined || Number.isNaN(amt) || amt <= 0) {
      return c.json({ error: '하위 구성의 투입량을 올바르게 입력하세요.' }, 400);
    }
    const precisionErr = validateWeightAmount(comp.amount, { label: '하위 구성 투입량' });
    if (precisionErr) return c.json({ error: precisionErr }, 400);
    const key = String(comp.material_id);
    if (seen.has(key)) return c.json({ error: '같은 하위 원료를 여러 행에 입력할 수 없습니다. 한 행으로 합치거나 나머지 행을 지우세요.' }, 400);
    seen.add(key);
  }
  for (const comp of components) {
    if (await wouldCreateCycle(db, id, comp.material_id)) {
      return c.json({ error: '이 구성을 저장하면 하위 원료를 거쳐 다시 이 원료로 돌아오는 순환 구성이 됩니다(예: A→B→A). 다른 원료를 선택하세요.' }, 400);
    }
  }
  const writes = [db.prepare('DELETE FROM material_components WHERE parent_material_id = ?').bind(id)];
  components.forEach((comp, seq) => {
    const { amount, unit } = normalizeWeightUnit(comp.amount, comp.unit);
    writes.push(
      db
        .prepare('INSERT INTO material_components (parent_material_id, component_material_id, amount, unit, seq) VALUES (?, ?, ?, ?, ?)')
        .bind(id, comp.material_id, amount, unit, seq)
    );
  });
  const normBefore = beforeComponents.map((c2) => ({ material_id: c2.component_material_id, material_name: c2.component_name, amount: c2.amount, unit: c2.unit }));
  const normAfter = components.map((c2) => ({ material_id: c2.material_id, material_name: c2.name, amount: c2.amount, unit: c2.unit }));
  writes.push(logAudit(db, {
    user: c.get('user'), targetType: 'material', targetId: id, actionType: 'update',
    before: { components: beforeComponents }, after: { components }, detail: `${material.name} 하위 구성 - ${diffMaterialRows(normBefore, normAfter) || '변경 없음'}`,
  }));
  await db.batch(writes);
  return c.json({ ok: true });
});

app.post('/', requirePermission('materials', 'create'), async (c) => {
  const { name, code = null, unit = 'kg', default_role = null } = await c.req.json();
  if (!name || !String(name).trim()) return c.json({ error: '원료명을 입력하세요.' }, 400);
  const db = c.env.DB;
  const result = await db
    .prepare('INSERT INTO materials (name, code, unit, default_role) VALUES (?, ?, ?, ?)')
    .bind(name, code, unit, default_role || null)
    .run();
  const id = result.meta.last_row_id;
  await logAudit(db, { user: c.get('user'), targetType: 'material', targetId: id, actionType: 'create', after: { name, code, unit, default_role } }).run();
  return c.json({ id }, 201);
});

app.put('/:id', requirePermission('materials', 'edit'), async (c) => {
  const id = c.req.param('id');
  const { name, code = null, unit = 'kg', is_active = 1, default_role = null } = await c.req.json();
  if (!name || !String(name).trim()) return c.json({ error: '원료명을 입력하세요.' }, 400);
  const db = c.env.DB;
  const before = await db.prepare('SELECT name, code, unit, is_active, default_role FROM materials WHERE id = ?').bind(id).first();
  await db.batch([
    db.prepare('UPDATE materials SET name=?, code=?, unit=?, is_active=?, default_role=? WHERE id=?').bind(name, code, unit, is_active ? 1 : 0, default_role || null, id),
    logAudit(db, { user: c.get('user'), targetType: 'material', targetId: id, actionType: 'update', before, after: { name, code, unit, is_active: !!is_active, default_role } }),
  ]);
  return c.json({ ok: true });
});

app.delete('/:id', requirePermission('materials', 'delete'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  // 레시피 삭제는 실제로는 is_active=0 처리(소프트 삭제)라 recipe_materials 행이 그대로 남는다.
  // 그래서 '사용 중' 판정은 활성 레시피에서의 참조만 본다 - 비활성화된(삭제 처리된) 레시피에만
  // 남아있는 과거 참조 때문에 완전삭제가 막히지 않도록 하기 위함이다. 생산기록은 삭제 시 실제로
  // production_materials까지 함께 지워지므로 그대로 카운트한다.
  const [inActiveRecipes, inProduction, inActiveComponents, inActiveRecipeSubs, inProductionSubs] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n FROM recipe_materials rm JOIN recipes r ON r.id = rm.recipe_id WHERE rm.material_id = ? AND r.is_active = 1').bind(id).first(),
    db.prepare('SELECT COUNT(*) AS n FROM production_materials WHERE material_id = ?').bind(id).first(),
    db.prepare('SELECT COUNT(*) AS n FROM material_components mc JOIN materials m ON m.id = mc.parent_material_id WHERE mc.component_material_id = ? AND m.is_active = 1').bind(id).first(),
    db.prepare('SELECT COUNT(*) AS n FROM recipe_sub_components rsc JOIN recipes r ON r.id = rsc.recipe_id WHERE (rsc.component_material_id = ? OR rsc.parent_material_id = ?) AND r.is_active = 1').bind(id, id).first(),
    db.prepare('SELECT COUNT(*) AS n FROM production_sub_components WHERE component_material_id = ? OR parent_material_id = ?').bind(id, id).first(),
  ]);
  const used = (inActiveRecipes?.n || 0) + (inProduction?.n || 0) + (inActiveComponents?.n || 0) + (inActiveRecipeSubs?.n || 0) + (inProductionSubs?.n || 0) > 0;
  const material = await db.prepare('SELECT name FROM materials WHERE id = ?').bind(id).first();
  if (used) {
    await db.batch([
      db.prepare('UPDATE materials SET is_active = 0 WHERE id = ?').bind(id),
      logAudit(db, { user: c.get('user'), targetType: 'material', targetId: id, actionType: 'delete', before: { name: material?.name } }),
    ]);
    return c.json({ ok: true, mode: 'deactivated' });
  }
  // 활성 레시피/원료에서는 더 이상 쓰이지 않지만, 비활성 레시피에 남아있는 과거 참조가 있으면
  // 외래키 제약 때문에 완전삭제가 실패하므로 함께 정리한다(원료 자신의 하위 구성은 CASCADE로 함께 삭제됨).
  await db.batch([
    db.prepare('DELETE FROM recipe_materials WHERE material_id = ?').bind(id),
    db.prepare('DELETE FROM material_components WHERE component_material_id = ?').bind(id),
    db.prepare('DELETE FROM recipe_sub_components WHERE component_material_id = ? OR parent_material_id = ?').bind(id, id),
    db.prepare('DELETE FROM materials WHERE id = ?').bind(id),
    logAudit(db, { user: c.get('user'), targetType: 'material', targetId: id, actionType: 'purge', before: { name: material?.name } }),
  ]);
  return c.json({ ok: true, mode: 'deleted' });
});

export default app;
