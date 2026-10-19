import { Hono } from 'hono';

const app = new Hono();

// [세부배합비 보정 계산] 결과를 생산기록에 연결해 저장한다. 레시피/원료 테이블은 전혀 건드리지 않는다
// (읽기만 하는 화면에서 넘어온 결과를 그대로 기록할 뿐이다).
app.post('/', async (c) => {
  const db = c.env.DB;
  const body = await c.req.json();
  const { production_id, recipe_id = null, recipe_name_snapshot = null, target_total_kg = null, rows = [], warning = null, worker = null } = body;
  if (!production_id) return c.json({ error: '연결할 생산기록을 선택하세요.' }, 400);
  const production = await db.prepare('SELECT id FROM production_records WHERE id = ?').bind(production_id).first();
  if (!production) return c.json({ error: '선택한 생산기록을 찾을 수 없습니다.' }, 404);
  // rows는 '투입 전 배합량 계산'(배열)과 '오투입 보정'({ mode, scope, k, ..., items: [...] }) 두 형태를 모두 받는다.
  const hasRows = Array.isArray(rows) ? rows.length > 0 : !!(rows && Array.isArray(rows.items) && rows.items.length > 0);
  if (!hasRows) return c.json({ error: '계산 결과가 없습니다.' }, 400);
  const result = await db
    .prepare(
      `INSERT INTO blend_corrections (production_id, recipe_id, recipe_name_snapshot, target_total_kg, rows_json, warning, worker)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(production_id, recipe_id || null, recipe_name_snapshot, target_total_kg, JSON.stringify(rows), warning, worker)
    .run();
  return c.json({ id: result.meta.last_row_id }, 201);
});

// 생산기록 상세 등에서 이 기록에 연결된 보정 계산 이력을 모아 보여줄 때 쓴다.
app.get('/', async (c) => {
  const productionId = c.req.query('production_id');
  if (!productionId) return c.json([]);
  const { results } = await c.env.DB
    .prepare('SELECT * FROM blend_corrections WHERE production_id = ? ORDER BY created_at DESC')
    .bind(productionId)
    .all();
  return c.json(results.map((r) => ({ ...r, rows: JSON.parse(r.rows_json) })));
});

app.get('/:id', async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare('SELECT * FROM blend_corrections WHERE id = ?').bind(id).first();
  if (!row) return c.json({ error: 'not_found' }, 404);
  return c.json({ ...row, rows: JSON.parse(row.rows_json) });
});

export default app;
