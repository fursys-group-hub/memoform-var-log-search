import { Hono } from 'hono';

const app = new Hono();

// AI/ML 미사용: 변수별 차이(정규화) x 가중치로 유사도 점수를 계산한다.
// score = sum(weight_i * similarity_i) / sum(weight_i)   (양쪽 다 값이 있는 변수만 사용)
// similarity_i = max(0, 1 - |cand - target| / (|target| 또는 1))
app.post('/similarity', async (c) => {
  const db = c.env.DB;
  const body = await c.req.json();
  const conditions = body.conditions || {};
  const filters = body.filters || {};
  const limit = Math.min(Number(body.limit) || 20, 100);

  const { results: settings } = await db
    .prepare('SELECT variable_key, weight FROM similarity_settings WHERE is_enabled = 1')
    .all();
  const weightByKey = Object.fromEntries(settings.map((s) => [s.variable_key, s.weight]));

  const targetKeys = Object.keys(conditions).filter(
    (k) => weightByKey[k] != null && conditions[k] !== '' && conditions[k] !== null && !Number.isNaN(Number(conditions[k]))
  );
  if (targetKeys.length === 0) return c.json({ results: [], compared_keys: [] });

  const whereParts = [];
  const params = [];
  if (filters.from) { whereParts.push('p.production_date >= ?'); params.push(filters.from); }
  if (filters.to) { whereParts.push('p.production_date <= ?'); params.push(filters.to); }
  if (filters.product_type) { whereParts.push('p.product_type = ?'); params.push(filters.product_type); }
  if (filters.recipe_id) { whereParts.push('p.recipe_id = ?'); params.push(filters.recipe_id); }
  const where = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

  const { results: candidates } = await db
    .prepare(
      `SELECT p.id, p.production_date, p.product_type, p.recipe_id, p.recipe_name_snapshot, p.size, p.lot, p.worker, p.note
       FROM production_records p ${where} ORDER BY p.production_date DESC LIMIT 2000`
    )
    .bind(...params)
    .all();
  if (candidates.length === 0) return c.json({ results: [], compared_keys: targetKeys });

  const ids = candidates.map((r) => r.id);
  const idPlaceholders = ids.map(() => '?').join(',');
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
      let weightTotal = 0;
      let matchedCount = 0;
      for (const key of targetKeys) {
        if (values[key] == null) continue;
        const target = Number(conditions[key]);
        const diff = Math.abs(values[key] - target);
        const scale = Math.abs(target) > 0 ? Math.abs(target) : 1;
        const sim = Math.max(0, 1 - diff / scale);
        const w = weightByKey[key] || 0;
        weightedSum += sim * w;
        weightTotal += w;
        matchedCount += 1;
      }
      const score = weightTotal > 0 ? weightedSum / weightTotal : 0;
      return { ...cand, score, matched_count: matchedCount };
    })
    .filter((r) => r.matched_count > 0)
    .sort((a, b) => b.score - a.score || b.matched_count - a.matched_count)
    .slice(0, limit);

  return c.json({ results: scored, compared_keys: targetKeys });
});

export default app;
