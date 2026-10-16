import { validateNumber, validateWeightAmount } from '../../shared/validation.js';

// 원료 행(레시피/생산기록 공용): material_id(기존) 또는 material_name(직접입력, 신규 원료 즉시 생성)을 받는다.
export async function resolveMaterialId(db, m) {
  if (m.material_id) return Number(m.material_id);
  const name = String(m.material_name || '').trim();
  if (!name) return null;
  const existing = await db.prepare('SELECT id FROM materials WHERE name = ?').bind(name).first();
  if (existing) return existing.id;
  const created = await db.prepare('INSERT INTO materials (name, unit) VALUES (?, ?)').bind(name, m.unit || 'kg').run();
  return created.meta.last_row_id;
}

// 사전 검증(DB 접근 없음) - 레코드 생성 전에 먼저 호출해 부분 저장을 방지한다.
export function validateMaterialLines(materials) {
  for (const m of materials || []) {
    if (m.amount === '' || m.amount === null || m.amount === undefined) continue;
    const err = validateWeightAmount(m.amount, { label: `${m.material_name || m.material_id || '원료'} 투입량` });
    if (err) return err;
  }
  return null;
}

// 원료의 역할은 기록마다 다시 입력하지 않도록, 처음 저장될 때(기본 역할이 비어있을 때만)
// 원료 카탈로그에 기본값으로 저장해 둔다 - 이후 같은 원료를 쓰면 화면에서 자동으로 채워진다.
async function rememberDefaultRole(db, materialId, role) {
  if (!role) return;
  const existing = await db.prepare('SELECT default_role FROM materials WHERE id = ?').bind(materialId).first();
  if (existing && !existing.default_role) {
    await db.prepare('UPDATE materials SET default_role = ? WHERE id = ?').bind(role, materialId).run();
  }
}

// 원료 중량은 kg로 고정한다 - 질량 단위(g/t)로 들어오면 kg로 환산해 저장하고(이전 클라이언트/외부 호출 대비 방어),
// 질량이 아닌 단위(부피/개수 등)는 임의로 바꾸지 않고 그대로 둔다.
export function normalizeWeightUnit(amount, unit) {
  if (unit === 'g') return { amount: Number(amount) / 1000, unit: 'kg' };
  if (unit === 't') return { amount: Number(amount) * 1000, unit: 'kg' };
  return { amount: Number(amount), unit: unit || 'kg' };
}

// table: 'recipe_materials' | 'production_materials', parentCol: 'recipe_id' | 'production_id'
// validateMaterialLines를 먼저 통과한 뒤에 호출한다.
// calc_group(POL/MDI 계산용 배합군 선택값)은 recipe_materials에만 있는 컬럼이라 table이 그것일 때만 같이 저장한다.
export async function buildMaterialLineInserts(db, table, parentCol, parentId, materials) {
  const inserts = [];
  let seq = 0;
  const includeCalcGroup = table === 'recipe_materials';
  for (const m of materials || []) {
    if (m.amount === '' || m.amount === null || m.amount === undefined) continue;
    const materialId = await resolveMaterialId(db, m);
    if (!materialId) continue;
    await rememberDefaultRole(db, materialId, m.role);
    const { amount, unit } = normalizeWeightUnit(m.amount, m.unit);
    if (includeCalcGroup) {
      inserts.push(
        db
          .prepare(`INSERT INTO ${table} (${parentCol}, material_id, amount, seq, role, unit, calc_group) VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .bind(parentId, materialId, amount, seq++, m.role || null, unit, m.calc_group || null)
      );
    } else {
      inserts.push(
        db
          .prepare(`INSERT INTO ${table} (${parentCol}, material_id, amount, seq, role, unit) VALUES (?, ?, ?, ?, ?, ?)`)
          .bind(parentId, materialId, amount, seq++, m.role || null, unit)
      );
    }
  }
  return inserts;
}

// --- 원료의 하위 항목 '수정값'(기준값 위에 레시피/생산기록 등 소유자별로 덮어쓰는 값) 공용 처리 ---
// table: 'recipe_sub_components' | 'production_sub_components', ownerCol: 'recipe_id' | 'production_id'

export async function loadSubOverrides(db, table, ownerCol, ownerId) {
  const { results } = await db
    .prepare(
      `SELECT t.parent_material_id, t.component_material_id, m.name AS component_name, COALESCE(t.unit, m.unit) AS unit, t.amount
       FROM ${table} t LEFT JOIN materials m ON m.id = t.component_material_id
       WHERE t.${ownerCol} = ? ORDER BY t.parent_material_id, t.seq`
    )
    .bind(ownerId)
    .all();
  const byParent = new Map();
  for (const r of results) {
    if (!byParent.has(r.parent_material_id)) byParent.set(r.parent_material_id, []);
    if (r.component_material_id != null) {
      byParent.get(r.parent_material_id).push({ material_id: r.component_material_id, component_material_id: r.component_material_id, component_name: r.component_name, amount: r.amount, unit: r.unit });
    }
  }
  return [...byParent.entries()].map(([material_id, components]) => ({ material_id, components }));
}

// 하위 항목 그래프에서 startId를 따라가다 targetId로 되돌아오는지 확인한다(간접 순환 포함).
// overrideMap에 없는 원료는 원료 기준값(material_components)을 따라간다.
async function reachesParent(db, overrideMap, startId, targetId) {
  const visited = new Set([String(startId)]);
  let frontier = [startId];
  while (frontier.length) {
    const next = [];
    for (const node of frontier) {
      let edges;
      if (overrideMap.has(String(node))) {
        edges = overrideMap.get(String(node)).map((comp) => comp.material_id);
      } else {
        const { results } = await db.prepare('SELECT component_material_id FROM material_components WHERE parent_material_id = ?').bind(node).all();
        edges = results.map((row) => row.component_material_id);
      }
      for (const cid of edges) {
        if (String(cid) === String(targetId)) return true;
        if (!visited.has(String(cid))) { visited.add(String(cid)); next.push(cid); }
      }
    }
    frontier = next;
  }
  return false;
}

// allowedParentIds(해당 레시피/생산기록에 실제로 있는 원료 id 집합)에 속한 하위 항목 수정값만 검증한다.
export async function validateSubOverrides(db, allowedParentIds, subOverrides) {
  const relevant = (subOverrides || []).filter((o) => allowedParentIds.has(String(o.material_id)));
  for (const o of relevant) {
    const pid = String(o.material_id);
    const seen = new Set();
    for (const comp of o.components || []) {
      if (!comp.material_id) return '하위 원료를 선택하세요.';
      if (String(comp.material_id) === pid) return '원료가 자기 자신을 하위 항목으로 가질 수 없습니다.';
      const amt = Number(comp.amount);
      if (comp.amount === '' || comp.amount === null || comp.amount === undefined || Number.isNaN(amt) || amt <= 0) return '하위 항목의 투입량을 올바르게 입력하세요.';
      const precisionErr = validateWeightAmount(comp.amount, { label: '하위 항목 투입량' });
      if (precisionErr) return precisionErr;
      const key = String(comp.material_id);
      if (seen.has(key)) return '같은 하위 원료를 여러 행에 입력할 수 없습니다. 한 행으로 합치거나 나머지 행을 지우세요.';
      seen.add(key);
    }
  }
  const overrideMap = new Map(relevant.map((o) => [String(o.material_id), o.components || []]));
  for (const [pid, comps] of overrideMap) {
    for (const comp of comps) {
      if (await reachesParent(db, overrideMap, comp.material_id, pid)) {
        return '이 하위 항목을 저장하면 하위 원료를 거쳐 다시 이 원료로 돌아오는 순환 구성이 됩니다. 다른 원료를 선택하세요.';
      }
    }
  }
  return null;
}

export function buildSubOverrideInserts(db, table, ownerCol, ownerId, subOverrides, allowedParentIds) {
  const inserts = [];
  for (const o of (subOverrides || []).filter((x) => allowedParentIds.has(String(x.material_id)))) {
    const comps = o.components || [];
    if (comps.length === 0) {
      inserts.push(
        db.prepare(`INSERT INTO ${table} (${ownerCol}, parent_material_id, component_material_id, amount, unit, seq) VALUES (?, ?, NULL, 0, NULL, 0)`).bind(ownerId, o.material_id)
      );
    } else {
      comps.forEach((comp, seq) => {
        const { amount, unit } = normalizeWeightUnit(comp.amount, comp.unit);
        inserts.push(
          db
            .prepare(`INSERT INTO ${table} (${ownerCol}, parent_material_id, component_material_id, amount, unit, seq) VALUES (?, ?, ?, ?, ?, ?)`)
            .bind(ownerId, o.material_id, comp.material_id, amount, unit, seq)
        );
      });
    }
  }
  return inserts;
}

export function materialIdSet(materials) {
  return new Set((materials || []).filter((m) => m.material_id).map((m) => String(m.material_id)));
}
