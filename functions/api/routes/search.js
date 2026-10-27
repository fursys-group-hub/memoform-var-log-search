import { Hono } from 'hono';
import { validateNumber } from '../../../shared/validation.js';
import { POLYOL_ROLES, MDI_ROLES } from '../../../shared/foamRoles.js';
import { requireAuth, requirePermission } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());

// 생산기록 자체의 Polyol/MDI/액비 값이 없을 때(원료를 기록하지 않은 경우 등) 연결된 레시피의 역할 지정
// 원료로 계산해 유사검색 비교에 '참고'로 활용한다 - 이 기록의 실제 투입량이 아니라 레시피 기준 추정값이므로
// 결과에 어느 변수가 이렇게 채워졌는지(estimated_keys) 그대로 알려주고, 레시피 자체도 없거나 역할 정보가
// 부족하면 보충하지 않는다(추정하지 않음).
function sumByRole(materials, roles) {
  const rows = (materials || []).filter((m) => roles.includes(m.role) && m.amount != null && Number.isFinite(Number(m.amount)));
  if (rows.length === 0) return null;
  return rows.reduce((s, m) => s + Number(m.amount), 0);
}
function liquidRatioFrom(pol, mdi) {
  if (pol == null || mdi == null || !(pol > 0)) return null;
  return Math.round((mdi / pol) * 100 * 10000) / 10000;
}
const RECIPE_FALLBACK_KEYS = ['polyol_kg', 'mdi_kg', 'liquid_ratio'];

// 불량 검색 - 품질검사의 '이상 있음' 항목(수축/기포 등)과 연결된 불량 대응의 불량유형·불량 내용에서 찾는다.
// exact(선택창, 정확 일치)와 q(자유입력, 부분일치)를 각각 생산기록 id 집합으로 구해 둘 다 있으면 교집합만
// 돌려준다(두 조건 모두 만족). 항목명으로만 거를 때는 '이상 있음' 상태인 것만 포함하고('이상 없음'/'미확인'
// 제외), 항목 활성/비활성과 무관하게 과거 기록도 찾을 수 있도록 is_active로 거르지 않는다.
async function findDefectProductionIds(db, { exact, q }) {
  const sets = [];
  if (exact) {
    const { results } = await db
      .prepare(
        `SELECT qr.production_id AS id FROM quality_results qr
           JOIN quality_items qi ON qi.id = qr.quality_item_id
           WHERE qi.data_type = 'issue_check' AND qi.label = ? AND qr.value_text LIKE '이상 있음%'
         UNION
         SELECT d.production_id AS id FROM defect_responses d
           JOIN defect_types dt ON dt.id = d.defect_type_id
           WHERE dt.label = ? AND d.production_id IS NOT NULL`
      )
      .bind(exact, exact)
      .all();
    sets.push(new Set(results.map((r) => r.id)));
  }
  if (q) {
    const like = `%${q}%`;
    const { results } = await db
      .prepare(
        `SELECT qr.production_id AS id FROM quality_results qr
           JOIN quality_items qi ON qi.id = qr.quality_item_id
           WHERE (qi.data_type = 'issue_check' AND qi.label LIKE ? AND qr.value_text LIKE '이상 있음%')
              OR (qi.data_type = 'issue_check' AND qr.value_text LIKE ?)
              OR qr.note LIKE ?
         UNION
         SELECT d.production_id AS id FROM defect_responses d
           LEFT JOIN defect_types dt ON dt.id = d.defect_type_id
           WHERE d.production_id IS NOT NULL AND ((dt.label LIKE ?) OR (d.description LIKE ?))`
      )
      .bind(like, like, like, like, like)
      .all();
    sets.push(new Set(results.map((r) => r.id)));
  }
  if (sets.length === 0) return null; // 불량 조건을 걸지 않음
  return [...sets[0]].filter((id) => sets.every((s) => s.has(id)));
}

// 검색 결과 표시용 - 매칭된 불량 항목/불량유형과 짧은 내용·출처를 돌려준다(최종 후보 id만 조회).
async function attachDefectMatches(db, ids, { exact, q }) {
  const matches = {};
  if (ids.length === 0 || (!exact && !q)) return matches;
  const idPlaceholders = ids.map(() => '?').join(',');

  const qConds = [];
  const qParams = [];
  if (exact) { qConds.push("(qi.label = ? AND qr.value_text LIKE '이상 있음%')"); qParams.push(exact); }
  if (q) {
    const like = `%${q}%`;
    qConds.push("(qi.label LIKE ? AND qr.value_text LIKE '이상 있음%')"); qParams.push(like);
    qConds.push('qr.value_text LIKE ?'); qParams.push(like);
    qConds.push('qr.note LIKE ?'); qParams.push(like);
  }
  const { results: qRows } = await db
    .prepare(
      `SELECT qr.production_id, qi.label, qr.value_text, qr.note FROM quality_results qr
         JOIN quality_items qi ON qi.id = qr.quality_item_id
         WHERE qr.production_id IN (${idPlaceholders}) AND qi.data_type = 'issue_check' AND (${qConds.join(' OR ')})`
    )
    .bind(...ids, ...qParams)
    .all();
  for (const r of qRows) {
    const idx = r.value_text ? r.value_text.indexOf('::') : -1;
    const detail = idx > -1 ? r.value_text.slice(idx + 2) : null;
    (matches[r.production_id] ||= []).push({ source: 'quality', label: r.label, detail, note: r.note || null });
  }

  const dConds = [];
  const dParams = [];
  if (exact) { dConds.push('dt.label = ?'); dParams.push(exact); }
  if (q) { const like = `%${q}%`; dConds.push('dt.label LIKE ?'); dParams.push(like); dConds.push('d.description LIKE ?'); dParams.push(like); }
  const { results: dRows } = await db
    .prepare(
      `SELECT d.production_id, dt.label, d.description FROM defect_responses d
         LEFT JOIN defect_types dt ON dt.id = d.defect_type_id
         WHERE d.production_id IN (${idPlaceholders}) AND (${dConds.join(' OR ')})`
    )
    .bind(...ids, ...dParams)
    .all();
  for (const r of dRows) {
    (matches[r.production_id] ||= []).push({ source: 'defect', label: r.label || '(유형 미지정)', detail: r.description || null });
  }
  return matches;
}

// 검색 전 '최근 7일 등록된 발포기록' 기본 화면용 - 'production' 열람 권한 없이 'search' 열람 권한만으로
// 쓸 수 있다. quality/candidates와 동일하게, 시편을 식별하는 최소 정보 + 검사상태만 돌려준다.
app.get('/recent', requirePermission('search', 'view'), async (c) => {
  const limit = Math.min(Number(c.req.query('limit')) || 300, 500);
  const orderByCreated = c.req.query('order') === 'created';
  const orderClause = orderByCreated ? 'ORDER BY p.created_at DESC, p.id DESC' : 'ORDER BY p.production_date DESC, p.id DESC';
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.production_date, p.created_at, p.product_type, p.specimen_no, p.lot,
       (SELECT COUNT(*) FROM quality_results qr WHERE qr.production_id = p.id) AS quality_result_count,
       (SELECT qr.value_text FROM quality_results qr JOIN quality_items qi ON qi.id = qr.quality_item_id
          WHERE qr.production_id = p.id AND qi.key = 'pass_fail' AND qr.value_text IS NOT NULL AND qr.value_text != '' LIMIT 1) AS quality_pass_fail
     FROM production_records p ${orderClause} LIMIT ?`
  ).bind(limit).all();
  return c.json(results);
});

// AI/ML 미사용: 변수별 차이(정규화) x 가중치로 유사도 점수를 계산한다.
// rawScore = sum(weight_i * similarity_i) / sum(matched weight_i)  (양쪽 다 값이 있는 변수만)
// coverage = sum(matched weight_i) / sum(요청한 모든 변수의 weight_i)  -- 누락값이 많은 기록이
//   일부 변수만 우연히 완전 일치해 전체보다 부당하게 앞서지 않도록 가중치 기준 커버리지로 보정한다.
// score = rawScore * coverage
app.post('/similarity', requirePermission('search', 'view'), async (c) => {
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

  // 불량 항목(선택)·불량 내용(자유입력) 조건 - 둘 다 있으면 교집합(두 조건 모두 만족)만 후보로 남긴다.
  const defectExact = String(filters.defect_item || '').trim() || null;
  const defectQ = String(filters.defect_q || '').trim() || null;
  const defectIds = await findDefectProductionIds(db, { exact: defectExact, q: defectQ });
  if (defectIds && defectIds.length === 0) {
    return c.json({ results: [], compared_keys: targetKeys, mode: targetKeys.length ? 'similarity' : 'list' });
  }

  const whereParts = [];
  const params = [];
  if (filters.from) { whereParts.push('p.production_date >= ?'); params.push(filters.from); }
  if (filters.to) { whereParts.push('p.production_date <= ?'); params.push(filters.to); }
  if (filters.product_type) { whereParts.push('p.product_type = ?'); params.push(filters.product_type); }
  if (filters.recipe_id) { whereParts.push('p.recipe_id = ?'); params.push(filters.recipe_id); }
  if (filters.q) { whereParts.push('(p.specimen_no LIKE ? OR p.lot LIKE ?)'); params.push(`%${filters.q}%`, `%${filters.q}%`); }
  if (defectIds) { whereParts.push(`p.id IN (${defectIds.map(() => '?').join(',')})`); params.push(...defectIds); }
  const where = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

  const { results: candidates } = await db
    .prepare(
      `SELECT p.id, p.production_date, p.product_type, p.recipe_id, p.recipe_name_snapshot, p.size, p.lot, p.specimen_no, p.worker, p.note, p.baseline_snapshot_json
       FROM production_records p ${where} ORDER BY p.production_date DESC LIMIT 2000`
    )
    .bind(...params)
    .all();
  if (candidates.length === 0) return c.json({ results: [], compared_keys: targetKeys, mode: targetKeys.length ? 'similarity' : 'list' });

  const ids = candidates.map((r) => r.id);
  const idPlaceholders = ids.map(() => '?').join(',');
  const { results: passFail } = await attachPassFail(db, ids, idPlaceholders);

  // 결과에 일치한 불량 항목·내용·출처를 짧게 붙인다(최종으로 보여줄 개수만 조회).
  async function withDefectMatch(rows) {
    const matchMap = await attachDefectMatches(db, rows.map((r) => r.id), { exact: defectExact, q: defectQ });
    return rows.map((r) => ({ ...r, defect_match: matchMap[r.id] || [] }));
  }

  // 수치 조건이 없으면(제품/레시피/기간 필터만) 점수 없이 목록만 반환한다.
  if (targetKeys.length === 0) {
    const baseResults = candidates.slice(0, limit).map(({ baseline_snapshot_json, ...cand }) => ({ ...cand, score: null, matched_count: 0, matched_keys: [], estimated: [], basis: 'actual', pass_fail: passFail[cand.id] || null }));
    return c.json({ results: await withDefectMatch(baseResults), compared_keys: [], mode: 'list' });
  }

  // 요청한 변수의 가중치 합이 0이면 순위를 매길 수 없다 - 명확히 알리고 목록만 반환한다.
  if (weightTotalAll === 0) {
    const baseResults = candidates.slice(0, limit).map(({ baseline_snapshot_json, ...cand }) => ({ ...cand, score: null, matched_count: 0, matched_keys: [], estimated: [], basis: 'actual', pass_fail: passFail[cand.id] || null }));
    return c.json({ results: await withDefectMatch(baseResults), compared_keys: targetKeys.map((k) => labelByKey[k] || k), mode: 'list', zero_weight: true });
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

  // Polyol/MDI/액비를 조건으로 건 경우, 기록 자체에 값이 없으면 '참고값'으로만 보충한다(실제 투입량이
  // 아님을 결과에 그대로 알려준다 - estimatedByProduction). 우선순위: ①이 기록을 작성할 당시 저장된
  // 레시피 스냅샷(baseline_snapshot_json) ②그것도 없으면 지금의 레시피(현재값, '현재 레시피 기준'으로 구분 표시).
  // 레시피 자체가 없거나 역할 지정 원료가 없으면 보충하지 않는다(추정 금지).
  const fallbackKeysRequested = targetKeys.filter((k) => RECIPE_FALLBACK_KEYS.includes(k));
  const estimatedByProduction = {}; // production_id -> { [key]: 'snapshot' | 'recipe_current' }
  if (fallbackKeysRequested.length > 0) {
    // ① 당시 레시피 스냅샷 - production_records.baseline_snapshot_json.materials(역할 보존됨).
    for (const cand of candidates) {
      if (!fallbackKeysRequested.some((k) => varsByProduction[cand.id]?.[k] == null)) continue;
      if (!cand.baseline_snapshot_json) continue;
      let snapshot;
      try { snapshot = JSON.parse(cand.baseline_snapshot_json); } catch { continue; }
      const pol = sumByRole(snapshot?.materials, POLYOL_ROLES);
      const mdi = sumByRole(snapshot?.materials, MDI_ROLES);
      const calc = { polyol_kg: pol, mdi_kg: mdi, liquid_ratio: liquidRatioFrom(pol, mdi) };
      for (const key of fallbackKeysRequested) {
        if (varsByProduction[cand.id]?.[key] != null) continue;
        if (calc[key] == null) continue;
        (varsByProduction[cand.id] ||= {})[key] = calc[key];
        (estimatedByProduction[cand.id] ||= {})[key] = 'snapshot';
      }
    }
    // ② 스냅샷도 없으면 지금의 레시피(현재 원료 구성) - '당시 실제 배합'이 아니라 참고용임을 명시해야 한다.
    const needRecipeIds = [...new Set(
      candidates
        .filter((c) => c.recipe_id && fallbackKeysRequested.some((k) => varsByProduction[c.id]?.[k] == null))
        .map((c) => c.recipe_id)
    )];
    if (needRecipeIds.length > 0) {
      const ridPlaceholders = needRecipeIds.map(() => '?').join(',');
      const { results: recipeMats } = await db
        .prepare(`SELECT recipe_id, role, amount FROM recipe_materials WHERE recipe_id IN (${ridPlaceholders})`)
        .bind(...needRecipeIds)
        .all();
      const matsByRecipe = {};
      for (const m of recipeMats) (matsByRecipe[m.recipe_id] ||= []).push(m);
      const recipeCalcByRecipeId = {};
      for (const rid of needRecipeIds) {
        const pol = sumByRole(matsByRecipe[rid], POLYOL_ROLES);
        const mdi = sumByRole(matsByRecipe[rid], MDI_ROLES);
        recipeCalcByRecipeId[rid] = { polyol_kg: pol, mdi_kg: mdi, liquid_ratio: liquidRatioFrom(pol, mdi) };
      }
      for (const cand of candidates) {
        const calc = cand.recipe_id && recipeCalcByRecipeId[cand.recipe_id];
        if (!calc) continue;
        for (const key of fallbackKeysRequested) {
          if (varsByProduction[cand.id]?.[key] != null) continue; // 기록 자체 값·스냅샷이 있으면 그걸 우선한다
          if (calc[key] == null) continue; // 레시피로도 계산할 수 없으면 보충하지 않는다
          (varsByProduction[cand.id] ||= {})[key] = calc[key];
          (estimatedByProduction[cand.id] ||= {})[key] = 'recipe_current';
        }
      }
    }
  }

  const scored = candidates
    .map((cand) => {
      const { baseline_snapshot_json, ...candOut } = cand; // 원본 스냅샷 원문은 결과에 내보내지 않는다.
      const values = varsByProduction[cand.id] || {};
      let weightedSum = 0;
      let weightMatched = 0;
      const matchedKeys = [];
      const estimated = [];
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
        const src = estimatedByProduction[cand.id]?.[key];
        if (src) estimated.push({ key, label: labelByKey[key] || key, source: src });
      }
      let score = null;
      if (weightMatched > 0) {
        const rawScore = weightedSum / weightMatched;
        const coverage = weightMatched / weightTotalAll;
        score = rawScore * coverage;
      }
      return {
        ...candOut, score, matched_count: matchedKeys.length, matched_keys: matchedKeys,
        estimated, basis: estimated.length > 0 ? 'recipe_reference' : 'actual', pass_fail: passFail[cand.id] || null,
      };
    })
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.matched_count - a.matched_count)
    .slice(0, limit);

  return c.json({ results: await withDefectMatch(scored), compared_keys: targetKeys.map((k) => labelByKey[k] || k), mode: 'similarity' });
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
