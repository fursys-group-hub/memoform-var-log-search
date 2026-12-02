import { Hono } from 'hono';
import {
  buildMaterialLineInserts, validateMaterialLines,
  loadSubOverrides, validateSubOverrides, buildSubOverrideInserts, materialIdSet,
} from '../../lib/materials.js';
import { validateNumber } from '../../../shared/validation.js';
import { requireAuth, requirePermission, logAudit } from '../../lib/auth.js';
import { diffMaterialRows } from '../../lib/auditDiff.js';

const app = new Hono();
app.use('*', requireAuth());

app.get('/', requirePermission('production', 'view'), async (c) => {
  const from = c.req.query('from');
  const to = c.req.query('to');
  const productType = c.req.query('product_type');
  const recipeId = c.req.query('recipe_id');
  const specimenNo = c.req.query('specimen_no');
  const q = c.req.query('q'); // 시편번호/LOT 부분검색
  const status = c.req.query('status'); // 'pending'이면 미검사·진행중(아직 합불 판정 전)만 - 등록일이 오래됐어도 숨기지 않는다.
  const limit = Math.min(Number(c.req.query('limit')) || 100, 500);
  // order=created면 등록일(created_at) 기준 최신순 - 품질검사 초기 목록처럼 '언제 등록됐는지'가 중요한 화면용.
  // 기본(미지정)은 기존과 동일하게 발포일(production_date) 기준 - 혼동하지 않도록 둘을 분리해 둔다.
  const orderByCreated = c.req.query('order') === 'created';
  const conditions = [];
  const params = [];
  if (from) { conditions.push('p.production_date >= ?'); params.push(from); }
  if (to) { conditions.push('p.production_date <= ?'); params.push(to); }
  if (productType) { conditions.push('p.product_type = ?'); params.push(productType); }
  if (recipeId) { conditions.push('p.recipe_id = ?'); params.push(recipeId); }
  if (specimenNo) { conditions.push('p.specimen_no = ?'); params.push(specimenNo); } // 정확일치: 중복 확인용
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
    `SELECT p.*, r.name AS recipe_name,
       (SELECT COUNT(*) FROM quality_results qr WHERE qr.production_id = p.id) AS quality_result_count,
       (SELECT qr.value_text FROM quality_results qr JOIN quality_items qi ON qi.id = qr.quality_item_id
          WHERE qr.production_id = p.id AND qi.key = 'pass_fail' AND qr.value_text IS NOT NULL AND qr.value_text != '' LIMIT 1) AS quality_pass_fail
     FROM production_records p LEFT JOIN recipes r ON r.id = p.recipe_id
     ${where} ${orderClause} LIMIT ?`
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

app.get('/:id', requirePermission('production', 'view'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const record = await db
    .prepare(`SELECT p.*, r.name AS recipe_name FROM production_records p LEFT JOIN recipes r ON r.id = p.recipe_id WHERE p.id = ?`)
    .bind(id)
    .first();
  if (!record) return c.json({ error: 'not_found' }, 404);
  const { results: variables } = await db
    .prepare('SELECT variable_key, value_number, value_text FROM production_variables WHERE production_id = ? ORDER BY variable_key')
    .bind(id)
    .all();
  const materials = await loadMaterials(db, id);
  const sub_overrides = await loadSubOverrides(db, 'production_sub_components', 'production_id', id);
  const { results: blendRows } = await db
    .prepare("SELECT id, downloaded_at, sizes_json FROM block_blend_downloads WHERE ref_type = 'production' AND ref_id = ? ORDER BY downloaded_at DESC")
    .bind(id)
    .all();
  const blend_downloads = blendRows.map((r) => ({ id: r.id, downloaded_at: r.downloaded_at, sizes: r.sizes_json ? JSON.parse(r.sizes_json) : null }));
  // 레시피/이전 발포기록을 불러온 시점의 값(비교 기준) - 변경 강조 표시용. 저장된 적 없으면 null(추측하지 않음).
  let baseline_snapshot = null;
  if (record.baseline_snapshot_json) {
    try { baseline_snapshot = JSON.parse(record.baseline_snapshot_json); } catch { baseline_snapshot = null; }
  }
  let weather_meta = null;
  if (record.weather_meta_json) {
    try { weather_meta = JSON.parse(record.weather_meta_json); } catch { weather_meta = null; }
  }
  return c.json({ ...record, variables, materials, sub_overrides, blend_downloads, baseline_snapshot, weather_meta });
});

app.get('/:id/revisions', requirePermission('production', 'view'), async (c) => {
  const id = c.req.param('id');
  const { results } = await c.env.DB
    .prepare('SELECT id, revised_at, snapshot_json FROM production_record_revisions WHERE production_id = ? ORDER BY revised_at DESC')
    .bind(id)
    .all();
  return c.json(results.map((r) => ({ id: r.id, revised_at: r.revised_at, snapshot: JSON.parse(r.snapshot_json) })));
});

function validateHeader(body) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.production_date || '')) return '생산일자 형식이 올바르지 않습니다.';
  if (!String(body.product_type || '').trim()) return '제품구분을 입력하세요.';
  // 기록자는 더 이상 클라이언트 입력을 받지 않는다(로그인한 사용자 이름을 서버가 그대로 쓴다).
  // 클라이언트는 이름·투입량이 있는 행만 보낸다 - 여기서는 그 중 투입량이 0보다 큰 행이 1개 이상인지만 확인한다.
  const materials = body.materials || [];
  const hasValidMaterial = materials.some((m) => {
    const n = Number(m.amount);
    return m.amount !== '' && m.amount != null && Number.isFinite(n) && n > 0;
  });
  if (!hasValidMaterial) return '원료명과 투입량(0보다 큼)이 있는 원료를 1행 이상 입력하세요.';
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

// 'YYYY-MM-DD' -> 'YYMMDD'. validateHeader가 형식을 이미 보장하므로 여기서는 변환만 한다.
function toYymmdd(dateStr) {
  return dateStr.slice(2, 4) + dateStr.slice(5, 7) + dateStr.slice(8, 10);
}

// 시편번호(YYMMDD_순번)를 발포일 기준으로 서버가 발급한다. 순번은 날짜별 카운터를 단일 원자적
// SQL(INSERT ... ON CONFLICT ... RETURNING)로 증가시켜 가져온다 - 동시 저장·재시도에도 같은 번호가
// 두 번 나가지 않는다. 카운터는 삭제로 줄어들지 않으므로 지운 번호를 다시 쓰지 않는다.
async function assignSpecimenNo(db, productionDate) {
  const yymmdd = toYymmdd(productionDate);
  // 그 날짜로 카운터를 처음 쓰는 경우, 혹시 같은 패턴으로 이미 저장된 번호(과거 데이터 등)가 있으면
  // 그보다 큰 값부터 시작한다(기존 날짜별 번호와 충돌 방지). 카운터가 이미 있으면 그대로 둔다.
  const existingCounter = await db.prepare('SELECT 1 FROM specimen_no_counters WHERE production_date = ?').bind(productionDate).first();
  if (!existingCounter) {
    const maxExisting = await db
      // 순번이 숫자인 번호만 본다(Postgres는 숫자가 아닌 문자열을 INTEGER로 바꾸면 오류가 난다).
      .prepare(`SELECT MAX(CAST(SUBSTR(specimen_no, ${yymmdd.length + 2}) AS INTEGER)) AS n FROM production_records WHERE specimen_no ~ ?`)
      .bind(`^${yymmdd}_[0-9]+$`)
      .first();
    const startSeq = (maxExisting?.n || 0) + 1;
    await db
      .prepare('INSERT INTO specimen_no_counters (production_date, next_seq) VALUES (?, ?) ON CONFLICT(production_date) DO NOTHING')
      .bind(productionDate, startSeq)
      .run();
  }
  const row = await db
    .prepare(
      `INSERT INTO specimen_no_counters (production_date, next_seq) VALUES (?, 2)
       ON CONFLICT(production_date) DO UPDATE SET next_seq = specimen_no_counters.next_seq + 1
       RETURNING next_seq - 1 AS assigned`
    )
    .bind(productionDate)
    .first();
  return `${yymmdd}_${row.assigned}`;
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

app.post('/', requirePermission('production', 'create'), async (c) => {
  const body = await c.req.json();
  const db = c.env.DB;
  const user = c.get('user');
  const error = validateHeader(body) || validateMaterialLines(body.materials) || (await validateVariables(db, body.variables));
  if (error) return c.json({ error }, 400);
  const {
    production_date, product_type = null, recipe_id: recipeIdRaw = null, size = null, lot = null, baseline_confirmed = null, note = null,
    variables = {}, materials = [], sub_overrides = [], baseline_snapshot = null,
    production_time = null, outdoor_temp_c = null, outdoor_humidity_pct = null, outdoor_temp_source = null, outdoor_humidity_source = null, weather_meta = null,
  } = body;
  const worker = user.name; // 기록자는 로그인한 사용자 이름을 서버가 그대로 쓴다(요청 본문 값은 무시).
  const recipe_id = recipeIdRaw === '' ? null : recipeIdRaw;
  const subError = await validateSubOverrides(db, materialIdSet(materials), sub_overrides);
  if (subError) return c.json({ error: subError }, 400);

  // 시편번호는 사용자 입력을 받지 않고 서버가 발포일 기준(YYMMDD_순번)으로 항상 발급한다.
  const specimen_no = await assignSpecimenNo(db, production_date);

  let recipeNameSnapshot = null;
  if (recipe_id) {
    const r = await db.prepare('SELECT name FROM recipes WHERE id = ?').bind(recipe_id).first();
    recipeNameSnapshot = r ? r.name : null;
  }

  const result = await db
    .prepare(
      `INSERT INTO production_records (production_date, product_type, recipe_id, recipe_name_snapshot, size, lot, specimen_no, baseline_confirmed, worker, note, baseline_snapshot_json,
         production_time, outdoor_temp_c, outdoor_humidity_pct, outdoor_temp_source, outdoor_humidity_source, weather_meta_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      production_date, product_type, recipe_id, recipeNameSnapshot, size, lot, specimen_no, baseline_confirmed == null ? null : (baseline_confirmed ? 1 : 0), worker, note, baseline_snapshot ? JSON.stringify(baseline_snapshot) : null,
      production_time, outdoor_temp_c, outdoor_humidity_pct, outdoor_temp_source, outdoor_humidity_source, weather_meta ? JSON.stringify(weather_meta) : null
    )
    .run();
  const id = result.meta.last_row_id;
  const materialInserts = await buildMaterialLineInserts(db, 'production_materials', 'production_id', id, materials);
  const subInserts = buildSubOverrideInserts(db, 'production_sub_components', 'production_id', id, sub_overrides, materialIdSet(materials));
  const writes = [
    ...writeVariableInserts(db, id, variables), ...materialInserts, ...subInserts,
    logAudit(db, { user, targetType: 'production', targetId: id, actionType: 'create', after: { production_date, product_type, specimen_no, materials } }),
  ];
  await db.batch(writes);
  return c.json({ id, specimen_no }, 201);
});

app.put('/:id', requirePermission('production', 'edit'), async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json();
  const db = c.env.DB;
  const actor = c.get('user');
  const error = validateHeader(body) || validateMaterialLines(body.materials) || (await validateVariables(db, body.variables));
  if (error) return c.json({ error }, 400);
  const {
    production_date, product_type = null, recipe_id: recipeIdRaw = null, size = null, lot = null, baseline_confirmed = null, note = null, variables = {}, materials = [], sub_overrides,
    production_time = null, outdoor_temp_c = null, outdoor_humidity_pct = null, outdoor_temp_source = null, outdoor_humidity_source = null, weather_meta = null,
  } = body;
  const recipe_id = recipeIdRaw === '' ? null : recipeIdRaw;
  const existing = await db.prepare('SELECT * FROM production_records WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  const worker = existing.worker; // 기록자(최초 작성자)는 수정해도 바뀌지 않는다 - 누가 고쳤는지는 감사 로그로 남긴다.
  // 시편번호는 수정 중에도 그대로 유지한다(발포일을 바꿔도 과거 식별자를 자동으로 바꾸지 않음) - 클라이언트가
  // 보낸 값은 무시한다.
  const specimen_no = existing.specimen_no;
  // baseline_snapshot을 안 보내면(구버전 클라이언트 등) 기존에 저장된 비교 기준을 그대로 둔다 - 원본 레시피가
  // 나중에 바뀌어도 이 기록의 변경 강조 표시가 달라지지 않도록, 처음 불러올 때의 값을 계속 보존한다.
  const hasBaselineField = Object.prototype.hasOwnProperty.call(body, 'baseline_snapshot');
  const baselineSnapshotJson = hasBaselineField
    ? (body.baseline_snapshot ? JSON.stringify(body.baseline_snapshot) : null)
    : existing.baseline_snapshot_json;
  const existingVariables = await db.prepare('SELECT variable_key, value_number, value_text FROM production_variables WHERE production_id = ? ORDER BY variable_key').bind(id).all();
  const existingMaterials = await loadMaterials(db, id);

  // sub_overrides가 없으면(구버전 클라이언트) 기존 생산기록별 하위 항목 수정값은 건드리지 않는다.
  const replaceSub = Array.isArray(sub_overrides);
  if (replaceSub) {
    const subError = await validateSubOverrides(db, materialIdSet(materials), sub_overrides);
    if (subError) return c.json({ error: subError }, 400);
  }

  let recipeNameSnapshot = null;
  if (recipe_id) {
    const r = await db.prepare('SELECT name FROM recipes WHERE id = ?').bind(recipe_id).first();
    recipeNameSnapshot = r ? r.name : null;
  }

  const snapshot = JSON.stringify({ ...existing, variables: existingVariables.results, materials: existingMaterials });
  const materialInserts = await buildMaterialLineInserts(db, 'production_materials', 'production_id', id, materials);
  const subStatements = replaceSub
    ? [
        db.prepare('DELETE FROM production_sub_components WHERE production_id = ?').bind(id),
        ...buildSubOverrideInserts(db, 'production_sub_components', 'production_id', id, sub_overrides, materialIdSet(materials)),
      ]
    : [];

  await db.batch([
    db.prepare('INSERT INTO production_record_revisions (production_id, snapshot_json) VALUES (?, ?)').bind(id, snapshot),
    db
      .prepare(
        `UPDATE production_records SET production_date=?, product_type=?, recipe_id=?, recipe_name_snapshot=?,
          size=?, lot=?, specimen_no=?, baseline_confirmed=?, worker=?, note=?, baseline_snapshot_json=?,
          production_time=?, outdoor_temp_c=?, outdoor_humidity_pct=?, outdoor_temp_source=?, outdoor_humidity_source=?, weather_meta_json=?,
          updated_at=now_iso() WHERE id=?`
      )
      .bind(
        production_date, product_type, recipe_id, recipeNameSnapshot, size, lot, specimen_no, baseline_confirmed == null ? null : (baseline_confirmed ? 1 : 0), worker, note, baselineSnapshotJson,
        production_time, outdoor_temp_c, outdoor_humidity_pct, outdoor_temp_source, outdoor_humidity_source, weather_meta ? JSON.stringify(weather_meta) : null,
        id
      ),
    db.prepare('DELETE FROM production_variables WHERE production_id = ?').bind(id),
    db.prepare('DELETE FROM production_materials WHERE production_id = ?').bind(id),
    ...writeVariableInserts(db, id, variables),
    ...materialInserts,
    ...subStatements,
    logAudit(db, {
      user: actor, targetType: 'production', targetId: id, actionType: 'update',
      before: { production_date: existing.production_date, product_type: existing.product_type, materials: existingMaterials },
      after: { production_date, product_type, materials },
      detail: diffMaterialRows(existingMaterials, materials),
    }),
  ]);
  return c.json({ ok: true });
});

app.get('/:id/impact', requirePermission('production', 'view'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const [quality, defects] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n FROM quality_results WHERE production_id = ?').bind(id).first(),
    db.prepare('SELECT COUNT(*) AS n FROM defect_responses WHERE production_id = ?').bind(id).first(),
  ]);
  return c.json({ quality_count: quality?.n || 0, defect_count: defects?.n || 0 });
});

app.delete('/:id', requirePermission('production', 'delete'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const [quality, defects, existing] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n FROM quality_results WHERE production_id = ?').bind(id).first(),
    db.prepare('SELECT COUNT(*) AS n FROM defect_responses WHERE production_id = ?').bind(id).first(),
    db.prepare('SELECT production_date, product_type, specimen_no, worker FROM production_records WHERE id = ?').bind(id).first(),
  ]);
  if ((quality?.n || 0) > 0 || (defects?.n || 0) > 0) {
    return c.json({ error: 'has_references', quality_count: quality?.n || 0, defect_count: defects?.n || 0 }, 409);
  }
  await db.batch([
    db.prepare('DELETE FROM production_variables WHERE production_id = ?').bind(id),
    db.prepare('DELETE FROM production_materials WHERE production_id = ?').bind(id),
    db.prepare('DELETE FROM production_record_revisions WHERE production_id = ?').bind(id),
    db.prepare('DELETE FROM production_records WHERE id = ?').bind(id),
    logAudit(db, { user: c.get('user'), targetType: 'production', targetId: id, actionType: 'delete', before: existing }),
  ]);
  return c.json({ ok: true });
});

export default app;
