import { validateNumber } from '../../shared/validation.js';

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
    const err = validateNumber(m.amount, { min: 0, label: `${m.material_name || m.material_id || '원료'} 투입량` });
    if (err) return err;
  }
  return null;
}

// table: 'recipe_materials' | 'production_materials', parentCol: 'recipe_id' | 'production_id'
// validateMaterialLines를 먼저 통과한 뒤에 호출한다.
export async function buildMaterialLineInserts(db, table, parentCol, parentId, materials) {
  const inserts = [];
  let seq = 0;
  for (const m of materials || []) {
    if (m.amount === '' || m.amount === null || m.amount === undefined) continue;
    const materialId = await resolveMaterialId(db, m);
    if (!materialId) continue;
    inserts.push(
      db
        .prepare(`INSERT INTO ${table} (${parentCol}, material_id, amount, seq, role, unit) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(parentId, materialId, Number(m.amount), seq++, m.role || null, m.unit || null)
    );
  }
  return inserts;
}
