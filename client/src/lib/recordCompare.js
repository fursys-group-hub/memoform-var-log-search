import { groupOf, formatKg } from './units.js';

// [발포기록 비교] 공용 비교 로직 - 단위를 통일한 뒤 B-A를 계산한다. 빈칸과 0을 구분하고, 단위를 서로
// 환산할 수 없으면 이유를 돌려준다. 중량은 기존 0.0001kg 정밀도 기준(절반인 0.00005 미만 차이는 동일)을 쓴다.
const WEIGHT_EPS = 0.00005;

function isEmpty(v) {
  return v === '' || v === null || v === undefined;
}

// aAmount/bAmount + 단위를 비교한다. 반환: { kind: 'same'|'up'|'down'|'a_only'|'b_only'|'incomparable', diff?, base? }
export function compareAmount(aAmount, aUnit, bAmount, bUnit) {
  const aEmpty = isEmpty(aAmount);
  const bEmpty = isEmpty(bAmount);
  if (aEmpty && bEmpty) return { kind: 'same' };
  if (aEmpty !== bEmpty) return { kind: aEmpty ? 'b_only' : 'a_only' };
  const ag = groupOf(aUnit);
  const bg = groupOf(bUnit);
  if (!ag || !bg || ag.group !== bg.group) {
    return { kind: 'incomparable', reason: '단위를 서로 환산할 수 없어 비교하지 못했습니다.' };
  }
  const an = Number(aAmount) * ag.factor;
  const bn = Number(bAmount) * bg.factor;
  const diff = bn - an;
  if (Math.abs(diff) <= WEIGHT_EPS) return { kind: 'same' };
  return { kind: diff > 0 ? 'up' : 'down', diff, base: ag.group === 'mass' ? 'kg' : 'L' };
}

// 단위 없는 숫자(액비 값 등) 비교. decimals는 '동일' 판정에 쓸 반올림 자리수.
export function compareNumber(aVal, bVal, decimals = 4) {
  const aEmpty = isEmpty(aVal);
  const bEmpty = isEmpty(bVal);
  if (aEmpty && bEmpty) return { kind: 'same' };
  if (aEmpty !== bEmpty) return { kind: aEmpty ? 'b_only' : 'a_only' };
  const an = Number(aVal);
  const bn = Number(bVal);
  if (!Number.isFinite(an) || !Number.isFinite(bn)) return { kind: 'incomparable', reason: '숫자가 아니어서 비교하지 못했습니다.' };
  const f = 10 ** decimals;
  const diff = Math.round((bn - an) * f) / f;
  if (diff === 0) return { kind: 'same' };
  return { kind: diff > 0 ? 'up' : 'down', diff };
}

// 텍스트·판정값 비교: 동일/다름/A에만 있음/B에만 있음.
export function compareText(aVal, bVal) {
  const aEmpty = isEmpty(aVal);
  const bEmpty = isEmpty(bVal);
  if (aEmpty && bEmpty) return { kind: 'same' };
  if (aEmpty !== bEmpty) return { kind: aEmpty ? 'b_only' : 'a_only' };
  return { kind: String(aVal) === String(bVal) ? 'same' : 'diff' };
}

// 둘 다 숫자로 보이면 수치 비교(증감 표시), 아니면 텍스트 비교(동일/다름).
export function compareValue(aVal, bVal) {
  const aEmpty = isEmpty(aVal);
  const bEmpty = isEmpty(bVal);
  if (aEmpty && bEmpty) return { kind: 'same' };
  if (aEmpty !== bEmpty) return { kind: aEmpty ? 'b_only' : 'a_only' };
  const an = Number(aVal);
  const bn = Number(bVal);
  if (Number.isFinite(an) && Number.isFinite(bn)) return compareNumber(aVal, bVal);
  return compareText(aVal, bVal);
}

export { isEmpty };

// a/b 리스트를 key로 매칭해 합집합을 만든다. a의 순서를 우선하고 b에만 있는 항목은 뒤에 붙인다(누락 방지).
export function unionByKey(aList, bList, keyFn) {
  const aMap = new Map((aList || []).map((x) => [keyFn(x), x]));
  const bMap = new Map((bList || []).map((x) => [keyFn(x), x]));
  const keys = [...aMap.keys(), ...[...bMap.keys()].filter((k) => !aMap.has(k))];
  return keys.map((key) => ({ key, a: aMap.get(key) ?? null, b: bMap.get(key) ?? null }));
}

function formatMagnitude(v, base) {
  if (base === 'kg') return formatKg(v);
  if (base === 'L') return `${Math.round(v * 10000) / 10000} L`;
  return `${Math.round(v * 10000) / 10000}`;
}

// compareAmount/compareNumber 결과를 화면 표시용 { text, cls }로 바꾼다.
// 색상은 증감의 방향만 나타내며 품질의 좋고 나쁨을 뜻하지 않는다(문자·기호를 함께 표시).
export function formatDiff(result, unitLabel = '') {
  switch (result.kind) {
    case 'same':
      return { text: '동일', cls: 'diff-same' };
    case 'up':
      return { text: `▲ 증가 +${result.base ? formatMagnitude(result.diff, result.base) : `${result.diff}${unitLabel}`}`, cls: 'diff-up' };
    case 'down':
      return { text: `▼ 감소 -${result.base ? formatMagnitude(Math.abs(result.diff), result.base) : `${Math.abs(result.diff)}${unitLabel}`}`, cls: 'diff-down' };
    case 'a_only':
      return { text: 'A에만 있음', cls: 'diff-a-only' };
    case 'b_only':
      return { text: 'B에만 있음', cls: 'diff-b-only' };
    case 'diff':
      return { text: '다름', cls: 'diff-only' };
    default:
      return { text: `비교 불가 (${result.reason || '알 수 없음'})`, cls: 'diff-only' };
  }
}

// 원료 목록 중 질량 단위(g/kg 등)로 환산 가능한 항목만 kg로 합산한다(원료 총 중량 비교용). 하나도 없으면 null.
export function totalMassKg(materials) {
  let sum = 0;
  let any = false;
  for (const m of materials || []) {
    if (isEmpty(m.amount)) continue;
    const g = groupOf(m.unit);
    if (!g || g.group !== 'mass') continue;
    sum += Number(m.amount) * g.factor;
    any = true;
  }
  return any ? sum : null;
}

// 폴리올/MDI 역할의 원료는 각 기록에 그 역할이 정확히 하나씩일 때 이름·식별자가 달라도(제품마다 다른
// 원료를 쓴 경우) 같은 배합군으로 짝짓는다. 모호하면(0개 또는 2개 이상) 추측하지 않고 식별자(materialKey)
// 기준으로만 매칭한다. 그 외 역할은 항상 식별자 매칭. 반환 순서: 폴리올 > MDI > 그 외.
export function pairMaterialsByRole(aMaterials, bMaterials, polyolRoles, mdiRoles) {
  function splitByGroup(materials) {
    const pol = [];
    const mdi = [];
    const other = [];
    for (const m of materials || []) {
      if (polyolRoles.includes(m.role)) pol.push(m);
      else if (mdiRoles.includes(m.role)) mdi.push(m);
      else other.push(m);
    }
    return { pol, mdi, other };
  }
  const aGroups = splitByGroup(aMaterials);
  const bGroups = splitByGroup(bMaterials);
  const entries = [];
  function pushGroupPair(aList, bList, roleLabel) {
    if (aList.length === 1 && bList.length === 1) {
      // 식별자가 이미 같으면(평소의 흔한 경우) 그대로 두고, 이름·식별자가 달라야만 역할로 짝짓는다.
      const sameKey = materialKey(aList[0]) === materialKey(bList[0]);
      entries.push(sameKey
        ? { key: materialKey(aList[0]), a: aList[0], b: bList[0] }
        : { key: `role:${roleLabel}`, a: aList[0], b: bList[0], roleLabel });
    } else {
      entries.push(...unionByKey(aList, bList, materialKey));
    }
  }
  pushGroupPair(aGroups.pol, bGroups.pol, '폴리올');
  pushGroupPair(aGroups.mdi, bGroups.mdi, 'MDI');
  entries.push(...unionByKey(aGroups.other, bGroups.other, materialKey));
  return entries;
}

export function materialKey(m) {
  return m?.material_id != null && m.material_id !== '' ? `id:${m.material_id}` : `name:${String(m?.material_name ?? m?.name ?? '').trim().toLowerCase()}`;
}

// id가 있으면 id로, 없으면(또는 비어있으면) 이름으로 - 하위 항목 중 같은 원료는 항상 같은 행으로 합친다(materialKey와 동일한 규칙).
export function componentKey(c) {
  const id = c?.component_material_id ?? c?.material_id;
  if (id != null && id !== '') return `id:${id}`;
  return `name:${String(c?.component_name ?? c?.name ?? '').trim().toLowerCase()}`;
}
