import { Hono } from 'hono';
import {
  buildMaterialLineInserts, validateMaterialLines,
  loadSubOverrides, validateSubOverrides, buildSubOverrideInserts, materialIdSet,
} from '../../lib/materials.js';
import { validateField, validateNumber, validateWeightAmount } from '../../../shared/validation.js';
import { buildRecipeName } from '../../../shared/recipeName.js';
import { requireAuth, requirePermission, hasPermission, logAudit } from '../../lib/auth.js';
import { diffMaterialRows } from '../../lib/auditDiff.js';

const app = new Hono();
app.use('*', requireAuth());

// 생산기록·배합 계산 화면은 레시피 [열람] 권한이 없어도 레시피 선택·구성 불러오기·계산을 쓸 수 있어야
// 한다 - 'production' 또는 'blend_calc' 열람 권한만 있으면 아래 두 조회(GET /, GET /:id)를 제한된
// 컬럼으로 허용한다. 레시피 관리(이름 외 메모·총중량·액비 등)나 수정 권한을 자동으로 주지는 않는다.
async function canViewRecipesLimited(db, user) {
  return (await hasPermission(db, user, 'production', 'view')) || (await hasPermission(db, user, 'blend_calc', 'view'));
}
// 선택 목록·계산에 실제로 쓰이는 최소 컬럼만(Production.jsx/BlendCalculator.jsx 참고).
const RECIPE_LIMITED_COLUMNS = 'id, name, product_type, target_density, version_label, size_target_s, size_target_ss, size_target_q, size_target_k_kk, is_active';

app.get('/', async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const fullView = await hasPermission(db, user, 'recipes', 'view');
  if (!fullView && !(await canViewRecipesLimited(db, user))) {
    return c.json({ error: '이 작업을 수행할 권한이 없습니다.' }, 403);
  }
  const q = c.req.query('q');
  const productType = c.req.query('product_type');
  const includeInactive = fullView && c.req.query('include_inactive') === '1';
  const conditions = [];
  const params = [];
  if (!includeInactive) conditions.push('is_active = 1');
  if (q) { conditions.push('name LIKE ?'); params.push(`%${q}%`); }
  if (productType) { conditions.push('product_type = ?'); params.push(productType); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { results } = await db.prepare(
    `SELECT ${fullView ? '*' : RECIPE_LIMITED_COLUMNS} FROM recipes ${where} ORDER BY updated_at DESC`
  ).bind(...params).all();
  return c.json(results);
});

// [설정 > 재활성화 리스트 > 비활성 레시피] - 명칭·비활성화 일시·연결된 생산기록 수를 함께 보여준다.
app.get('/inactive-list', requirePermission('recipes', 'view'), async (c) => {
  const { results } = await c.env.DB
    .prepare(
      `SELECT r.id, r.name, r.product_type, r.deactivated_at, r.updated_at,
         (SELECT COUNT(*) FROM production_records WHERE recipe_id = r.id) AS production_count
       FROM recipes r WHERE r.is_active = 0 ORDER BY COALESCE(r.deactivated_at, r.updated_at) DESC`
    )
    .all();
  return c.json(results);
});

app.put('/:id/reactivate', requirePermission('recipes', 'edit'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const existing = await db.prepare('SELECT id, name FROM recipes WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  await db.batch([
    db.prepare("UPDATE recipes SET is_active = 1, deactivated_at = NULL, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(id),
    logAudit(db, { user: c.get('user'), targetType: 'recipe', targetId: id, actionType: 'restore', detail: existing.name }),
  ]);
  return c.json({ ok: true });
});

// 최종 삭제 - 비활성 상태인 레시피만 대상으로 한다. 과거 생산기록의 배합·조건·품질 데이터와 당시 레시피
// 이름(recipe_name_snapshot)·비교 기준(baseline_snapshot_json)은 이미 그 기록에 그대로 보존되어 있으므로,
// recipe_id만 NULL로 끊어 연결 오류 없이 레시피 행을 완전히 지운다(원래 적용되던 하위 테이블은 CASCADE로 함께 삭제).
app.delete('/:id/purge', requirePermission('recipes', 'purge'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const existing = await db.prepare('SELECT id, name, is_active FROM recipes WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  if (existing.is_active) return c.json({ error: '최종 삭제는 먼저 비활성화한 레시피만 가능합니다.' }, 400);
  await db.batch([
    db.prepare('UPDATE production_records SET recipe_id = NULL WHERE recipe_id = ?').bind(id),
    db.prepare('DELETE FROM recipes WHERE id = ?').bind(id),
    logAudit(db, { user: c.get('user'), targetType: 'recipe', targetId: id, actionType: 'purge', before: { name: existing.name } }),
  ]);
  return c.json({ ok: true });
});

app.get('/:id', async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const user = c.get('user');
  const fullView = await hasPermission(db, user, 'recipes', 'view');
  if (!fullView && !(await canViewRecipesLimited(db, user))) {
    return c.json({ error: '이 작업을 수행할 권한이 없습니다.' }, 403);
  }
  const recipe = await db.prepare(`SELECT ${fullView ? '*' : RECIPE_LIMITED_COLUMNS} FROM recipes WHERE id = ?`).bind(id).first();
  if (!recipe) return c.json({ error: 'not_found' }, 404);
  // 원료 역할(role)·하위 구성(sub_overrides)도 선택·계산에 필요한 참조 정보이므로 같은 기준(제한 조회
  // 포함)으로 내려준다 - 레시피 관리 권한과 무관하게 이 두 화면의 계산에 그대로 쓰인다.
  const { results: materials } = await db
    .prepare(
      `SELECT rm.id, rm.material_id, m.name AS material_name, COALESCE(rm.unit, m.unit) AS unit, rm.amount, rm.seq, rm.role, rm.calc_group
       FROM recipe_materials rm JOIN materials m ON m.id = rm.material_id
       WHERE rm.recipe_id = ? ORDER BY rm.seq`
    )
    .bind(id)
    .all();
  const sub_overrides = await loadSubOverrides(db, 'recipe_sub_components', 'recipe_id', id);
  return c.json({ ...recipe, materials, sub_overrides });
});

// 사이즈별 목표 총 원료량(POL+MDI, kg) - [블럭 배합 계산]에서 레시피 선택 시 자동 입력된다. S·SS·Q·K/KK
// 네 사이즈만 쓴다(K·KK는 별도 입력을 두지 않고 하나(size_target_k_kk)로만 다룬다). 미등록은 null, 0으로 계산하지 않는다.
const SIZE_TARGET_FIELDS = {
  size_target_s: '사이즈별 목표 총량(S)',
  size_target_ss: '사이즈별 목표 총량(SS)',
  size_target_q: '사이즈별 목표 총량(Q)',
  size_target_k_kk: '사이즈별 목표 총량(K/KK)',
};
function validateSizeTargets(body) {
  for (const [key, label] of Object.entries(SIZE_TARGET_FIELDS)) {
    const v = body[key];
    if (v === '' || v === null || v === undefined) continue;
    const err = validateNumber(v, { min: 0.000001, label }) || validateWeightAmount(v, { label });
    if (err) return err;
  }
  return null;
}

function validateHeader(body) {
  if (!String(body.product_type ?? '').trim()) return '제품구분을 입력하세요.';
  // 총 중량은 비어있을 수 있지만(총량/액비 배합 미사용), 값이 있으면 0보다 크고 0.0001kg 단위여야 한다.
  if (body.total_weight_kg !== '' && body.total_weight_kg !== null && body.total_weight_kg !== undefined) {
    const err = validateNumber(body.total_weight_kg, { min: 0.000001, label: '원료 총 중량' }) || validateWeightAmount(body.total_weight_kg, { label: '원료 총 중량' });
    if (err) return err;
  }
  if (body.liquid_ratio_mdi !== '' && body.liquid_ratio_mdi !== null && body.liquid_ratio_mdi !== undefined) {
    const err = validateNumber(body.liquid_ratio_mdi, { min: 0, label: '액비' });
    if (err) return err;
  }
  return (
    validateField('recipe.target_density', body.target_density) ||
    validateField('recipe.target_hardness', body.target_hardness) ||
    validateSizeTargets(body) ||
    null
  );
}

function sizeTargetValues(body) {
  return Object.keys(SIZE_TARGET_FIELDS).map((key) => (body[key] === '' || body[key] === undefined ? null : body[key]));
}

function buildMaterialInserts(db, recipeId, materials) {
  return buildMaterialLineInserts(db, 'recipe_materials', 'recipe_id', recipeId, materials);
}

app.post('/', requirePermission('recipes', 'create'), async (c) => {
  const body = await c.req.json();
  const error = validateHeader(body) || validateMaterialLines(body.materials);
  if (error) return c.json({ error }, 400);
  const name = buildRecipeName(body);
  const {
    product_type = null, category = null, target_density = null, target_hardness = null, version_label = null, note = null,
    total_weight_kg = null, liquid_ratio_mdi = null, materials = [], sub_overrides = [],
  } = body;
  const db = c.env.DB;
  const subError = await validateSubOverrides(db, materialIdSet(materials), sub_overrides);
  if (subError) return c.json({ error: subError }, 400);
  const result = await db
    .prepare(
      `INSERT INTO recipes (name, product_type, category, target_density, target_hardness, version_label, note, total_weight_kg, liquid_ratio_mdi,
         size_target_s, size_target_ss, size_target_q, size_target_k_kk)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      name, product_type, category,
      target_density === '' ? null : target_density, target_hardness === '' ? null : target_hardness,
      version_label, note,
      total_weight_kg === '' ? null : total_weight_kg, liquid_ratio_mdi === '' ? null : liquid_ratio_mdi,
      ...sizeTargetValues(body)
    )
    .run();
  const id = result.meta.last_row_id;
  const inserts = await buildMaterialInserts(db, id, materials);
  inserts.push(...buildSubOverrideInserts(db, 'recipe_sub_components', 'recipe_id', id, sub_overrides, materialIdSet(materials)));
  inserts.push(logAudit(db, { user: c.get('user'), targetType: 'recipe', targetId: id, actionType: 'create', after: { name, product_type, materials } }));
  await db.batch(inserts);
  return c.json({ id }, 201);
});

app.put('/:id', requirePermission('recipes', 'edit'), async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const error = validateHeader(body) || validateMaterialLines(body.materials);
  if (error) return c.json({ error }, 400);
  const name = buildRecipeName(body);
  const {
    product_type = null, category = null, target_density = null, target_hardness = null, version_label = null, note = null,
    total_weight_kg = null, liquid_ratio_mdi = null, materials = [], sub_overrides,
  } = body;
  const db = c.env.DB;
  const existing = await db.prepare('SELECT * FROM recipes WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  const { results: beforeMaterials } = await db
    .prepare('SELECT rm.material_id, m.name AS material_name, rm.amount, rm.unit, rm.role FROM recipe_materials rm JOIN materials m ON m.id = rm.material_id WHERE rm.recipe_id = ?')
    .bind(id)
    .all();

  // sub_overrides가 없으면(구버전 클라이언트) 기존 레시피별 수정값은 건드리지 않는다.
  const replaceSub = Array.isArray(sub_overrides);
  if (replaceSub) {
    const subError = await validateSubOverrides(db, materialIdSet(materials), sub_overrides);
    if (subError) return c.json({ error: subError }, 400);
  }
  const inserts = await buildMaterialInserts(db, id, materials);
  const subStatements = replaceSub
    ? [
        db.prepare('DELETE FROM recipe_sub_components WHERE recipe_id = ?').bind(id),
        ...buildSubOverrideInserts(db, 'recipe_sub_components', 'recipe_id', id, sub_overrides, materialIdSet(materials)),
      ]
    : [];
  await db.batch([
    db
      .prepare(
        `UPDATE recipes SET name=?, product_type=?, category=?, target_density=?, target_hardness=?,
          version_label=?, note=?, total_weight_kg=?, liquid_ratio_mdi=?,
          size_target_s=?, size_target_ss=?, size_target_q=?, size_target_k_kk=?,
          updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`
      )
      .bind(
        name, product_type, category,
        target_density === '' ? null : target_density, target_hardness === '' ? null : target_hardness,
        version_label, note,
        total_weight_kg === '' ? null : total_weight_kg, liquid_ratio_mdi === '' ? null : liquid_ratio_mdi,
        ...sizeTargetValues(body),
        id
      ),
    db.prepare('DELETE FROM recipe_materials WHERE recipe_id = ?').bind(id),
    ...inserts,
    ...subStatements,
    logAudit(db, {
      user: c.get('user'), targetType: 'recipe', targetId: id, actionType: 'update',
      before: { name: existing.name, product_type: existing.product_type, materials: beforeMaterials },
      after: { name, product_type, materials },
      detail: diffMaterialRows(beforeMaterials, materials),
    }),
  ]);
  return c.json({ ok: true });
});

app.get('/:id/impact', requirePermission('recipes', 'view'), async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM production_records WHERE recipe_id = ?').bind(id).first();
  return c.json({ production_count: row?.n || 0 });
});

app.delete('/:id', requirePermission('recipes', 'delete'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const existing = await db.prepare('SELECT name FROM recipes WHERE id = ?').bind(id).first();
  await db.batch([
    db
      .prepare("UPDATE recipes SET is_active = 0, deactivated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .bind(id),
    logAudit(db, { user: c.get('user'), targetType: 'recipe', targetId: id, actionType: 'delete', detail: existing?.name || null }),
  ]);
  return c.json({ ok: true });
});

export default app;
