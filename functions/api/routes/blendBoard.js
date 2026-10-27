import { Hono } from 'hono';
import { requireAuth, requirePermission, logAudit } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());

// 고정 배합판 10칸 - 제품(행) x 계절(열). 이름 문자열로 추정하지 않고 이 목록에 있는 값만 유효한 위치로 받는다.
export const PRODUCT_KEYS = ['엘라스틱', '레코텍', '테롤12', '테롤16', '테롤22'];
export const SEASONS = ['여름', '겨울'];

function parseCalcRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    ref_type: row.ref_type,
    ref_id: row.ref_id,
    product_type: row.product_type,
    base_name: row.base_name,
    downloaded_at: row.downloaded_at,
    worker: row.worker,
    sizes: row.sizes_json ? JSON.parse(row.sizes_json) : null,
    results: row.results_json ? JSON.parse(row.results_json) : null,
    recipe_version_snapshot: row.recipe_version_snapshot ? JSON.parse(row.recipe_version_snapshot) : null,
    target_density: null,
    target_hardness: null,
  };
}

// 확정 계산들에 레시피의 목표 밀도·경도를 "참고"로만 붙인다 - 품질검사 합격범위로 쓰이지 않으며,
// 레시피가 바뀌어도 이 값은 그 시점의 레시피를 다시 조회한 것이라 등록된 배합판 값(POL/MDI)과는 무관하다.
async function attachReferenceTargets(db, calcById) {
  const calcs = Object.values(calcById);
  const recipeIdByCalcId = {};
  for (const calc of calcs) {
    if (calc.ref_type === 'recipe') recipeIdByCalcId[calc.id] = calc.ref_id;
  }
  const prodCalcs = calcs.filter((c) => c.ref_type === 'production');
  if (prodCalcs.length > 0) {
    const prodIds = [...new Set(prodCalcs.map((c) => c.ref_id))];
    const placeholders = prodIds.map(() => '?').join(',');
    const { results: prodRows } = await db.prepare(`SELECT id, recipe_id FROM production_records WHERE id IN (${placeholders})`).bind(...prodIds).all();
    const recipeIdByProdId = Object.fromEntries(prodRows.map((r) => [r.id, r.recipe_id]));
    for (const c of prodCalcs) if (recipeIdByProdId[c.ref_id]) recipeIdByCalcId[c.id] = recipeIdByProdId[c.ref_id];
  }
  const recipeIds = [...new Set(Object.values(recipeIdByCalcId).filter(Boolean))];
  if (recipeIds.length === 0) return;
  const placeholders = recipeIds.map(() => '?').join(',');
  const { results: recipeRows } = await db.prepare(`SELECT id, target_density, target_hardness FROM recipes WHERE id IN (${placeholders})`).bind(...recipeIds).all();
  const recipeById = Object.fromEntries(recipeRows.map((r) => [r.id, r]));
  for (const calc of calcs) {
    const recipe = recipeById[recipeIdByCalcId[calc.id]];
    calc.target_density = recipe?.target_density ?? null;
    calc.target_hardness = recipe?.target_hardness ?? null;
  }
}

// 10칸 전체 - 각 칸의 '현재' 등록(그 칸에서 id가 가장 큰 배치 행)과 연결된 확정 계산 저장본을 함께 준다.
app.get('/', requirePermission('blend_board', 'view'), async (c) => {
  const db = c.env.DB;
  const { results: regs } = await db
    .prepare(
      `SELECT r.* FROM blend_board_registrations r
       WHERE r.id IN (SELECT MAX(id) FROM blend_board_registrations GROUP BY product_key, season)`
    )
    .all();
  const calcIds = [...new Set(regs.map((r) => r.calc_id))];
  let calcById = {};
  if (calcIds.length > 0) {
    const placeholders = calcIds.map(() => '?').join(',');
    const { results: calcRows } = await db.prepare(`SELECT * FROM block_blend_downloads WHERE id IN (${placeholders})`).bind(...calcIds).all();
    calcById = Object.fromEntries(calcRows.map((row) => [row.id, parseCalcRow(row)]));
    await attachReferenceTargets(db, calcById);
  }
  const regBySlot = {};
  for (const r of regs) regBySlot[`${r.product_key}__${r.season}`] = r;

  const slots = [];
  for (const product_key of PRODUCT_KEYS) {
    for (const season of SEASONS) {
      const reg = regBySlot[`${product_key}__${season}`];
      slots.push({
        product_key,
        season,
        registration: reg ? { id: reg.id, calc_id: reg.calc_id, registered_by: reg.registered_by, registered_at: reg.registered_at, calc: calcById[reg.calc_id] || null } : null,
      });
    }
  }
  return c.json({ products: PRODUCT_KEYS, seasons: SEASONS, slots });
});

// 한 칸의 배치 이력(되돌리기 목록용) - 최신순.
app.get('/history', requirePermission('blend_board', 'view'), async (c) => {
  const db = c.env.DB;
  const product_key = c.req.query('product_key');
  const season = c.req.query('season');
  if (!PRODUCT_KEYS.includes(product_key) || !SEASONS.includes(season)) return c.json({ error: '위치(제품/계절)가 올바르지 않습니다.' }, 400);
  const { results: regs } = await db
    .prepare('SELECT * FROM blend_board_registrations WHERE product_key = ? AND season = ? ORDER BY id DESC LIMIT 50')
    .bind(product_key, season)
    .all();
  const calcIds = [...new Set(regs.map((r) => r.calc_id))];
  let calcById = {};
  if (calcIds.length > 0) {
    const placeholders = calcIds.map(() => '?').join(',');
    const { results: calcRows } = await db.prepare(`SELECT * FROM block_blend_downloads WHERE id IN (${placeholders})`).bind(...calcIds).all();
    calcById = Object.fromEntries(calcRows.map((row) => [row.id, parseCalcRow(row)]));
    await attachReferenceTargets(db, calcById);
  }
  return c.json(regs.map((r) => ({ id: r.id, calc_id: r.calc_id, registered_by: r.registered_by, registered_at: r.registered_at, calc: calcById[r.calc_id] || null })));
});

// 확정 계산 ID로 기본 위치(제품·계절)를 제안한다 - recipe_board_mapping에 명시된 것만 제안하고,
// 없으면 추정하지 않고 null을 돌려준다(호출부가 수동 선택을 요구하게 한다).
app.get('/suggest', requirePermission('blend_board', 'view'), async (c) => {
  const db = c.env.DB;
  const calcId = c.req.query('calc_id');
  const calc = await db.prepare('SELECT * FROM block_blend_downloads WHERE id = ?').bind(calcId).first();
  if (!calc) return c.json({ error: 'not_found' }, 404);
  let recipeId = null;
  if (calc.ref_type === 'recipe') recipeId = calc.ref_id;
  else if (calc.ref_type === 'production') {
    const prod = await db.prepare('SELECT recipe_id FROM production_records WHERE id = ?').bind(calc.ref_id).first();
    recipeId = prod?.recipe_id || null;
  }
  if (!recipeId) return c.json({ product_key: null, season: null, reason: '확정 계산의 기준에 연결된 레시피가 없습니다.' });
  const mapping = await db.prepare('SELECT * FROM recipe_board_mapping WHERE recipe_id = ?').bind(recipeId).first();
  if (!mapping) return c.json({ product_key: null, season: null, reason: '이 레시피의 배합판 기본 위치가 등록되어 있지 않습니다.' });
  return c.json({ product_key: mapping.product_key, season: mapping.season });
});

// 한 칸에 확정 계산을 등록(배치)한다 - 동시 갱신 보호: expected_current_id가 그 칸의 실제 현재값과
// 다르면(다른 사용자가 먼저 바꿨으면) 409로 막고 현재값을 함께 돌려준다(조용히 덮어쓰지 않음).
app.post('/register', requirePermission('blend_board', 'create'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const body = await c.req.json();
  const { product_key, season, calc_id, expected_current_id = null } = body;
  const registered_by = actor.name; // 등록자는 로그인한 사용자 이름을 서버가 그대로 쓴다(요청 본문 값은 무시).
  if (!PRODUCT_KEYS.includes(product_key) || !SEASONS.includes(season)) return c.json({ error: '위치(제품/계절)가 올바르지 않습니다.' }, 400);
  const calc = await db.prepare('SELECT id FROM block_blend_downloads WHERE id = ?').bind(calc_id).first();
  if (!calc) return c.json({ error: '확정된 계산 기록을 찾을 수 없습니다.' }, 400);

  const current = await db
    .prepare('SELECT * FROM blend_board_registrations WHERE product_key = ? AND season = ? ORDER BY id DESC LIMIT 1')
    .bind(product_key, season)
    .first();
  const currentId = current?.id ?? null;
  if (String(expected_current_id ?? '') !== String(currentId ?? '')) {
    return c.json({
      error: '다른 사용자가 먼저 이 위치를 바꿨습니다. 최신 값을 확인한 뒤 다시 시도하세요.',
      conflict: true,
      current: current ? { id: current.id, calc_id: current.calc_id, registered_by: current.registered_by, registered_at: current.registered_at } : null,
    }, 409);
  }

  const result = await db.batch([
    db.prepare('INSERT INTO blend_board_registrations (product_key, season, calc_id, registered_by) VALUES (?, ?, ?, ?)').bind(product_key, season, calc_id, registered_by),
    logAudit(db, {
      user: actor, targetType: 'blend_board', targetId: `${product_key}__${season}`, actionType: 'create',
      before: current ? { calc_id: current.calc_id } : null, after: { calc_id },
    }),
  ]);
  return c.json({ id: result[0].meta.last_row_id, ok: true }, 201);
});

export default app;
