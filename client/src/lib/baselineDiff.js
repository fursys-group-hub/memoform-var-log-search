import { groupOf } from './units.js';

// 레시피/이전 발포기록을 불러온 시점의 값(baseline)과 현재 입력값(또는 저장된 기록값)을 비교해
// 변경 여부를 판정하는 공용 로직 - 작성·수정 화면과 상세 열람 화면에서 함께 쓴다.
// 단위가 같은 차원(질량 또는 부피)이면 공통 기준으로 환산해 비교하고, 표시 반올림 차이(0.0001kg 미만)는
// 변경으로 보지 않는다. 그 외(다른 차원·단위 불명 등)는 숫자를 그대로 비교한다.
const WEIGHT_EPS = 0.00005; // 0.0001kg 표시 반올림 경계의 절반

function toComparable(amount, unit) {
  if (amount === '' || amount === null || amount === undefined) return null;
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  const g = groupOf(unit);
  return g ? n * g.factor : null;
}

// 두 투입량이 '다른 값'인지 - 환산 가능하면 환산 후 작은 반올림 차이는 무시, 아니면 문자열 비교.
export function amountChanged(aAmount, aUnit, bAmount, bUnit) {
  const aEmpty = aAmount === '' || aAmount === null || aAmount === undefined;
  const bEmpty = bAmount === '' || bAmount === null || bAmount === undefined;
  if (aEmpty && bEmpty) return false;
  if (aEmpty !== bEmpty) return true;
  const an = toComparable(aAmount, aUnit);
  const bn = toComparable(bAmount, bUnit);
  if (an != null && bn != null) return Math.abs(an - bn) > WEIGHT_EPS;
  return String(aAmount) !== String(bAmount);
}

function materialKey(m) {
  return m.material_id != null && m.material_id !== '' ? `id:${m.material_id}` : `name:${String(m.name || m.material_name || '').trim().toLowerCase()}`;
}

// baselineMaterials/currentMaterials: [{ material_id, name|material_name, amount, unit, role }]
// 반환: { changedKeys: Set, addedKeys: Set, added: [name...], removed: [{name, amount, unit}...] }
export function diffMaterials(baselineMaterials, currentMaterials) {
  const baseByKey = new Map((baselineMaterials || []).map((m) => [materialKey(m), m]));
  const curList = (currentMaterials || []).filter((m) => (m.name ?? m.material_name ?? '').toString().trim());
  const curByKey = new Map(curList.map((m) => [materialKey(m), m]));
  const changedKeys = new Set();
  const addedKeys = new Set();
  const added = [];
  for (const cur of curList) {
    const key = materialKey(cur);
    const base = baseByKey.get(key);
    const curName = cur.name ?? cur.material_name;
    if (!base) { addedKeys.add(key); added.push(curName); continue; }
    if (amountChanged(cur.amount, cur.unit, base.amount, base.unit) || (cur.role || '') !== (base.role || '')) {
      changedKeys.add(key);
    }
  }
  const removed = [...baseByKey.entries()].filter(([key]) => !curByKey.has(key)).map(([, m]) => m);
  return { changedKeys, addedKeys, added, removed };
}

// baselineMaterials가 없으면(이 기록은 불러오기 기준이 없음) 비교하지 않는다 - 빈 결과를 돌려 추측하지 않는다.
export function hasBaseline(baseline) {
  return !!baseline && Array.isArray(baseline.materials);
}

export function materialChangeKey(m) {
  return materialKey(m);
}

// baselineVars/currentVars: { [key]: value }. 반환: 변경된 variable_key의 Set.
// 기준값이 원래 미입력이었던 항목은 비교하지 않는다(새로 입력한 값을 '변경'으로 추측하지 않음, '기준값 미입력' 표시 안 함).
export function diffVariables(baselineVars, currentVars) {
  const changed = new Set();
  const base = baselineVars || {};
  const cur = currentVars || {};
  for (const key of new Set([...Object.keys(base), ...Object.keys(cur)])) {
    const bv = base[key];
    const cv = cur[key];
    const bEmpty = bv === '' || bv === null || bv === undefined;
    if (bEmpty) continue;
    const cEmpty = cv === '' || cv === null || cv === undefined;
    if (cEmpty) { changed.add(key); continue; } // 기준값은 있었는데 지금 비어있으면 변경(값이 제거됨)
    const bn = Number(bv);
    const cn = Number(cv);
    if (Number.isFinite(bn) && Number.isFinite(cn)) {
      if (Math.abs(bn - cn) > 1e-9) changed.add(key);
    } else if (String(bv) !== String(cv)) {
      changed.add(key);
    }
  }
  return changed;
}

// 원료 하나의 하위 구성(BOM)이 baseline과 다른지 - component_material_id 기준, 투입량은 amountChanged로 비교.
export function subComponentsChanged(baselineComps, currentComps) {
  const baseByKey = new Map((baselineComps || []).map((c) => [String(c.component_material_id ?? c.material_id), c]));
  const curList = currentComps || [];
  const curByKey = new Map(curList.map((c) => [String(c.component_material_id ?? c.material_id), c]));
  for (const cur of curList) {
    const key = String(cur.component_material_id ?? cur.material_id);
    const base = baseByKey.get(key);
    if (!base) return true;
    if (amountChanged(cur.amount, cur.unit, base.amount, base.unit)) return true;
  }
  return [...baseByKey.keys()].some((k) => !curByKey.has(k));
}

// 하위 구성 중 어느 개별 항목(원료)이 기준(레시피/원료 하위 구성 정의)과 다른지 - 그 항목의 명칭·투입량만
// 강조 표시할 때 쓴다. 기준에 없던(새로 추가된) 항목도 변경으로 본다.
export function changedComponentKeys(baselineComps, currentComps) {
  const baseByKey = new Map((baselineComps || []).map((c) => [String(c.component_material_id ?? c.material_id), c]));
  const changed = new Set();
  for (const cur of currentComps || []) {
    const key = String(cur.component_material_id ?? cur.material_id);
    const base = baseByKey.get(key);
    if (!base || amountChanged(cur.amount, cur.unit, base.amount, base.unit)) changed.add(key);
  }
  return changed;
}
