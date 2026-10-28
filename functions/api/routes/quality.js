import { Hono } from 'hono';
import { validateNumber } from '../../../shared/validation.js';
import { requireAuth, requirePermission, hasPermission, logAudit } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());

app.get('/items', requirePermission('quality', 'view'), async (c) => {
  const { results } = await c.env.DB
    .prepare('SELECT * FROM quality_items WHERE is_active = 1 ORDER BY sort_order')
    .all();
  return c.json(results);
});

// 검사 대상 선택용 - 'production' 열람 권한 없이 'quality' 열람 권한만으로 쓸 수 있다. 생산기록의
// 배합·조건·메모 등 민감한 내용은 빼고, 시편을 고르는 데 필요한 최소 정보(날짜·제품·시편번호·검사상태)만
// 돌려준다(GET /production과 같은 필터를 쓰지만 SELECT 컬럼을 의도적으로 제한한다).
app.get('/candidates', requirePermission('quality', 'view'), async (c) => {
  const from = c.req.query('from');
  const to = c.req.query('to');
  const productType = c.req.query('product_type');
  const q = c.req.query('q');
  const status = c.req.query('status');
  const limit = Math.min(Number(c.req.query('limit')) || 100, 500);
  const orderByCreated = c.req.query('order') === 'created';
  const conditions = [];
  const params = [];
  if (from) { conditions.push('p.production_date >= ?'); params.push(from); }
  if (to) { conditions.push('p.production_date <= ?'); params.push(to); }
  if (productType) { conditions.push('p.product_type = ?'); params.push(productType); }
  if (q) { conditions.push('(p.specimen_no LIKE ? OR p.lot LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (status === 'pending') {
    conditions.push(`NOT EXISTS (
      SELECT 1 FROM quality_results qr JOIN quality_items qi ON qi.id = qr.quality_item_id
      WHERE qr.production_id = p.id AND qi.key = 'pass_fail' AND qr.value_text IS NOT NULL AND qr.value_text != ''
    )`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const orderClause = orderByCreated ? 'ORDER BY p.created_at DESC, p.id DESC' : 'ORDER BY p.production_date DESC, p.id DESC';
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.production_date, p.product_type, p.specimen_no, p.lot, r.name AS recipe_name,
       (SELECT COUNT(*) FROM quality_results qr WHERE qr.production_id = p.id) AS quality_result_count,
       (SELECT qr.value_text FROM quality_results qr JOIN quality_items qi ON qi.id = qr.quality_item_id
          WHERE qr.production_id = p.id AND qi.key = 'pass_fail' AND qr.value_text IS NOT NULL AND qr.value_text != '' LIMIT 1) AS quality_pass_fail
     FROM production_records p LEFT JOIN recipes r ON r.id = p.recipe_id
     ${where} ${orderClause} LIMIT ?`
  ).bind(...params, limit).all();
  return c.json(results);
});

app.get('/:productionId', requirePermission('quality', 'view'), async (c) => {
  const productionId = c.req.param('productionId');
  const { results } = await c.env.DB
    .prepare(
      `SELECT qr.*, qi.key AS item_key, qi.label AS item_label, qi.unit, qi.data_type
       FROM quality_results qr JOIN quality_items qi ON qi.id = qr.quality_item_id
       WHERE qr.production_id = ? ORDER BY qi.sort_order`
    )
    .bind(productionId)
    .all();
  return c.json(results);
});

app.put('/:productionId', requirePermission('quality', 'view'), async (c) => {
  const productionId = c.req.param('productionId');
  const db = c.env.DB;
  const actor = c.get('user');
  const production = await db.prepare('SELECT id FROM production_records WHERE id = ?').bind(productionId).first();
  if (!production) return c.json({ error: 'not_found' }, 404);
  const { results: beforeResults } = await db
    .prepare('SELECT qi.key AS item_key, qr.value_number, qr.value_text FROM quality_results qr JOIN quality_items qi ON qi.id = qr.quality_item_id WHERE qr.production_id = ?')
    .bind(productionId)
    .all();

  // 이 시편에 기존 검사결과가 있는지(서버가 직접 판단) 로 최초 저장([기록])과 결과 변경([수정])을 구분한다 -
  // [기록]만 가진 계정이 기존 결과를 덮어쓰지 못하게 한다.
  const requiredAction = beforeResults.length > 0 ? 'edit' : 'create';
  if (!(await hasPermission(db, actor, 'quality', requiredAction))) {
    return c.json({ error: requiredAction === 'create' ? '검사결과를 기록할 권한이 없습니다.' : '검사결과를 수정할 권한이 없습니다.' }, 403);
  }

  const body = await c.req.json();
  const { inspected_at = null, note = null, results = {} } = body;
  const inspector = actor.name; // 검사자는 로그인한 사용자 이름을 서버가 그대로 쓴다(요청 본문 값은 무시).

  // 화면의 '검사결과 전체 삭제'는 이 저장 API를 빈 결과로 호출하는 방식이라, 저장(edit)과는 별도로
  // 삭제 권한을 추가로 요구한다(기존 결과가 있었는데 전부 비워서 보내는 경우만 '삭제'로 본다).
  if (beforeResults.length > 0 && Object.keys(results).length === 0) {
    if (!(await hasPermission(db, actor, 'quality', 'delete'))) return c.json({ error: '검사결과를 삭제할 권한이 없습니다.' }, 403);
  }
  const { results: items } = await db.prepare('SELECT id, key, label, data_type, min_value, max_value FROM quality_items WHERE is_active = 1').all();
  const itemByKey = Object.fromEntries(items.map((i) => [i.key, i]));

  const entries = Object.entries(results).filter(([, v]) => v !== '' && v !== null && v !== undefined);
  // 음수는 여기서 최소값 미달로 바로 막지 않는다 - 명시적 확인(confirm_negative)을 거쳐 허용한다.
  // 최소값 미달이 아닌 다른 범위 위반(최대값 초과 등)은 그대로 막는다.
  for (const [key, val] of entries) {
    const item = itemByKey[key];
    if (!item || item.data_type !== 'number') continue;
    const n = Number(val);
    const isNegative = Number.isFinite(n) && n < 0;
    const err = validateNumber(val, { min: isNegative ? null : item.min_value, max: item.max_value, label: item.label });
    if (err) return c.json({ error: err }, 400);
  }
  const hasNegative = entries.some(([key, val]) => {
    const item = itemByKey[key];
    return item && item.data_type === 'number' && Number.isFinite(Number(val)) && Number(val) < 0;
  });
  if (hasNegative && !body.confirm_negative) {
    return c.json({ error: '음수 입력값이 있습니다. 확인 후 다시 저장하세요.' }, 400);
  }

  const writes = [db.prepare('DELETE FROM quality_results WHERE production_id = ?').bind(productionId)];
  for (const [key, val] of entries) {
    const item = itemByKey[key];
    if (!item) continue;
    const isNumType = item.data_type === 'number';
    const num = Number(val);
    const useNumber = isNumType && val !== '' && !Number.isNaN(num);
    writes.push(
      db
        .prepare(
          `INSERT INTO quality_results (production_id, quality_item_id, value_number, value_text, inspected_at, inspector, note)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(productionId, item.id, useNumber ? num : null, useNumber ? null : String(val), inspected_at, inspector, note)
    );
  }
  writes.push(logAudit(db, {
    user: actor, targetType: 'quality_result', targetId: productionId,
    actionType: beforeResults.length > 0 && Object.keys(results).length === 0 ? 'delete' : 'update',
    before: { results: beforeResults }, after: { results },
  }));
  await db.batch(writes);
  return c.json({ ok: true });
});

export default app;
