import { api } from '../api/client.js';

// 생산기록 상세(원료·생산조건·품질검사·불량대응·연결 레시피·원료 하위 구성 기준값)를 한 번에 불러온다 -
// 상세 열람(RecordDetail.jsx)과 발포기록 비교(CompareRecords.jsx)가 공용으로 쓴다.
export async function loadFullRecord(id) {
  const production = await api.get(`/production/${id}`);
  const [quality, defectSummaries, varDefs, recipe] = await Promise.all([
    api.get(`/quality/${id}`).catch(() => []),
    api.get(`/defects?production_id=${id}`).catch(() => []),
    api.get('/settings/similarity').catch(() => []),
    production.recipe_id ? api.get(`/recipes/${production.recipe_id}`).catch(() => null) : Promise.resolve(null),
  ]);
  // 원료 하위 항목(기준값) - 실제 투입 원료 전체의 현재 기준값을 캐시해 둔다.
  const materialIds = [...new Set((production.materials || []).map((m) => m.material_id).filter(Boolean))];
  const bomEntries = await Promise.all(
    materialIds.map((mid) => api.get(`/materials/${mid}`).then((d) => [mid, d.components || []]).catch(() => [mid, []]))
  );
  const materialBomCache = Object.fromEntries(bomEntries);
  // 목록 조회는 variable_changes를 포함하지 않으므로, 연결된 각 불량 대응을 상세 조회로 다시 가져온다.
  const defects = await Promise.all(defectSummaries.map((d) => api.get(`/defects/${d.id}`).catch(() => d)));
  return { production, quality, defects, varDefs, recipe, materialBomCache };
}

// 이 기록에서 한 원료에 실제로 적용되는 하위 구성 - 이 기록의 수정값 > 레시피의 수정값 > 원료 기준값 순으로
// 적용한다(작성 화면과 동일한 우선순위). source로 어느 단계에서 가져왔는지 알려준다('record'/'recipe'/'material_baseline') -
// 'material_baseline'이면 기록에 고정된 값이 아니라 현재 설정(원료 관리)을 참고한 것이므로 화면에서 출처를 표시해야 한다.
export function effectiveSubComponents(record, materialId) {
  const ownMap = Object.fromEntries((record.production.sub_overrides || []).map((o) => [o.material_id, o.components || []]));
  const recipeMap = Object.fromEntries((record.recipe?.sub_overrides || []).map((o) => [o.material_id, o.components || []]));
  if (materialId in ownMap) return { components: ownMap[materialId], source: 'record' };
  if (materialId in recipeMap) return { components: recipeMap[materialId], source: 'recipe' };
  return { components: record.materialBomCache?.[materialId] || [], source: 'material_baseline' };
}
