import { Hono } from 'hono';
import { validateNumber } from '../../../shared/validation.js';

const app = new Hono();

// AI/ML 미사용: 변수별 차이(정규화) x 가중치로 유사도 점수를 계산한다.
// rawScore = sum(weight_i * similarity_i) / sum(matched weight_i)  (양쪽 다 값이 있는 변수만)
// coverage = sum(matched weight_i) / sum(요청한 모든 변수의 weight_i)  -- 누락값이 많은 기록이
//   일부 변수만 우연히 완전 일치해 전체보다 부당하게 앞서지 않도록 가중치 기준 커버리지로 보정한다.
// score = rawScore * coverage
app.post('/similarity', async (c) => {
  const db = c.env.DB;
  const body = await c.req.json();
  const conditions = body.conditions || {};
  const filters = body.filters || {};
  const limit = Math.min(Number(body.limit) || 20, 100);

  const { results: settings } = await db
    .prepare('SELECT variable_key, label, weight, min_value, max_value FROM similarity_settings WHERE is_enabled = 1')
    .all();
  const defByKey = Object.fromEntries(settings.map((s) => [s.variable_key, s]));

  // 값이 입력된(빈 문자열이 아닌) 변수만 비교 대상으로 한다. 0은 유효한 값으로 취급한다.
  const targetKeys = Object.keys(conditions).filter(
    (k) => defByKey[k] != null && conditions[k] !== '' && conditions[k] !== null && !Number.isNaN(Number(conditions[k]))
  );

  for (const key of targetKeys) {
    const def = defByKey[key];
    const err = validateNumber(conditions[key], { min: def.min_value, max: def.max_value, label: def.label });
    if (err) return c.json({ error: `검색 조건 - ${err}` }, 400);
  }

  const weightByKey = Object.fromEntries(settings.map((s) => [s.variable_key, s.weight]));
  const labelByKey = Object.fromEntries(settings.map((s) => [s.variable_key, s.label]));
  const weightTotalAll = targetKeys.reduce((sum, k) => sum + (weightByKey[k] || 0), 0);

  const whereParts = [];
  const params = [];
  if (filters.from) { whereParts.push('p.production_date >= ?'); params.push(filters.from); }
  if (filters.to) { whereParts.push('p.production_date <= ?'); params.push(filters.to); }
  if (filters.product_type) { whereParts.push('p.product_type = ?'); params.push(filters.product_type); }
  if (filters.recipe_id) { whereParts.push('p.recipe_id = ?'); params.push(filters.recipe_id); }
  if (filters.q) { whereParts.push('(p.specimen_no LIKE ? OR p.lot LIKE ?)'); params.push(`%${filters.q}%`, `%${filters.q}%`); }
  const where = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

  const { results: candidates } = await db
    .prepare(
      `SELECT p.id, p.production_date, p.product_type, p.recipe_id, p.recipe_name_snapshot, p.size, p.lot, p.specimen_no, p.worker, p.note
       FROM production_records p ${where} ORDER BY p.production_date DESC LIMIT 2000`
    )
    .bind(...params)
    .all();
  if (candidates.length === 0) return c.json({ results: [], compared_keys: targetKeys, mode: targetKeys.length ? 'similarity' : 'list' });

  const ids = candidates.map((r) => r.id);
  const idPlaceholders = ids.map(() => '?').join(',');
  const { results: passFail } = await attachPassFail(db, ids, idPlaceholders);

  // 수치 조건이 없으면(제품/레시피/기간 필터만) 점수 없이 목록만 반환한다.
  if (targetKeys.length === 0) {
    return c.json({
      results: candidates.slice(0, limit).map((cand) => ({ ...cand, score: null, matched_count: 0, matched_keys: [], pass_fail: passFail[cand.id] || null })),
      compared_keys: [],
      mode: 'list',
    });
  }

  // 요청한 변수의 가중치 합이 0이면 순위를 매길 수 없다 - 명확히 알리고 목록만 반환한다.
  if (weightTotalAll === 0) {
    return c.json({
      results: candidates.slice(0, limit).map((cand) => ({ ...cand, score: null, matched_count: 0, matched_keys: [], pass_fail: passFail[cand.id] || null })),
      compared_keys: targetKeys.map((k) => labelByKey[k] || k),
      mode: 'list',
      zero_weight: true,
    });
  }

  const keyPlaceholders = targetKeys.map(() => '?').join(',');
  const { results: vars } = await db
    .prepare(
      `SELECT production_id, variable_key, value_number FROM production_variables
       WHERE production_id IN (${idPlaceholders}) AND variable_key IN (${keyPlaceholders}) AND value_number IS NOT NULL`
    )
    .bind(...ids, ...targetKeys)
    .all();

  const varsByProduction = {};
  for (const v of vars) {
    (varsByProduction[v.production_id] ||= {})[v.variable_key] = v.value_number;
  }

  const scored = candidates
    .map((cand) => {
      const values = varsByProduction[cand.id] || {};
      let weightedSum = 0;
      let weightMatched = 0;
      const matchedKeys = [];
      for (const key of targetKeys) {
        if (values[key] == null) continue;
        const target = Number(conditions[key]);
        const diff = Math.abs(values[key] - target);
        const scale = Math.abs(target) > 0 ? Math.abs(target) : 1;
        const sim = Math.max(0, 1 - diff / scale);
        const w = weightByKey[key] || 0;
        weightedSum += sim * w;
        weightMatched += w;
        matchedKeys.push(labelByKey[key] || key);
      }
      let score = null;
      if (weightMatched > 0) {
        const rawScore = weightedSum / weightMatched;
        const coverage = weightMatched / weightTotalAll;
        score = rawScore * coverage;
      }
      return { ...cand, score, matched_count: matchedKeys.length, matched_keys: matchedKeys, pass_fail: passFail[cand.id] || null };
    })
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.matched_count - a.matched_count)
    .slice(0, limit);

  return c.json({ results: scored, compared_keys: targetKeys.map((k) => labelByKey[k] || k), mode: 'similarity' });
});

async function attachPassFail(db, ids, idPlaceholders) {
  const { results } = await db
    .prepare(
      `SELECT qr.production_id, qr.value_text FROM quality_results qr
       JOIN quality_items qi ON qi.id = qr.quality_item_id
       WHERE qi.key = 'pass_fail' AND qr.production_id IN (${idPlaceholders})`
    )
    .bind(...ids)
    .all();
  return { results: Object.fromEntries(results.map((r) => [r.production_id, r.value_text])) };
}

export default app;
