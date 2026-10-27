// 원료 행(레시피/생산기록) 또는 하위 구성 행을 id 기준으로 비교해 추가·변경·삭제 요약 문자열을
// 만든다 - 감사 로그의 detail 필드에 쓴다("원료 행·하위 구성의 추가·변경·삭제 내용" 요구사항).
// 정밀한 구조적 diff가 아니라 사람이 읽을 요약이면 충분하므로 간단한 Map 비교로 둔다.
export function diffMaterialRows(beforeRows, afterRows, keyField = 'material_id') {
  const before = new Map((beforeRows || []).filter((r) => r[keyField] != null).map((r) => [String(r[keyField]), r]));
  const after = new Map((afterRows || []).filter((r) => r[keyField] != null).map((r) => [String(r[keyField]), r]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [id, row] of after) {
    const name = row.material_name || row.name || id;
    if (!before.has(id)) { added.push(name); continue; }
    const b = before.get(id);
    if (Number(b.amount) !== Number(row.amount) || (b.unit || '') !== (row.unit || '') || (b.role || '') !== (row.role || '')) {
      changed.push(`${name}: ${b.amount ?? '-'}${b.unit || ''} → ${row.amount ?? '-'}${row.unit || ''}`);
    }
  }
  for (const [id, row] of before) {
    if (!after.has(id)) removed.push(row.material_name || row.name || id);
  }
  const parts = [];
  if (added.length) parts.push(`추가: ${added.join(', ')}`);
  if (changed.length) parts.push(`변경: ${changed.join(', ')}`);
  if (removed.length) parts.push(`삭제: ${removed.join(', ')}`);
  return parts.length ? parts.join(' / ') : null;
}
