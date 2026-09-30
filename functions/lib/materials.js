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

// table: 'recipe_materials' | 'production_materials', parentCol: 'recipe_id' | 'production_id'
export async function buildMaterialLineInserts(db, table, parentCol, parentId, materials) {
  const inserts = [];
  let seq = 0;
  for (const m of materials || []) {
    const materialId = await resolveMaterialId(db, m);
    if (!materialId || m.amount === '' || m.amount === null || m.amount === undefined) continue;
    inserts.push(
      db
        .prepare(`INSERT INTO ${table} (${parentCol}, material_id, amount, seq, role, unit) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(parentId, materialId, Number(m.amount), seq++, m.role || null, m.unit || null)
    );
  }
  return inserts;
}
