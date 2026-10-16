import { groupOf } from './units.js';
import { POLYOL_ROLES, MDI_ROLES } from './foam.js';

// 레시피 총량/액비 재계산, [블럭 배합 계산] 페이지 공용 - 기존 units.js(단위 환산)만 재사용하고
// 원료 투입량(amount)·단위(unit)는 레시피/생산기록에 이미 쓰이는 형태({ name, amount, unit, role, calc_group })를 그대로 받는다.

const WEIGHT_DIGITS = 4; // 0.0001kg(0.1g) 단위로 통일 - 최종 투입량/결과 표시에만 적용하고 중간값은 그대로 계산한다.

function round(n, digits = WEIGHT_DIGITS) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

// entries: [{ ref, raw }], roundedTotal: 이 그룹이 합산돼야 하는 반올림된 목표값(kg).
// 각 항목을 반올림하되 마지막 항목에 잔여 오차를 몰아줘서, 반올림한 금액들의 합이 roundedTotal과 정확히 일치하게 한다.
function distributeRounded(entries, roundedTotal) {
  let running = 0;
  return entries.map((e, i) => {
    if (i === entries.length - 1) return { ...e, amount: round(roundedTotal - running) };
    const amt = round(e.raw);
    running += amt;
    return { ...e, amount: amt };
  });
}

function activeRows(materials) {
  return (materials || []).filter(
    (m) => m.name?.trim() && m.amount !== '' && m.amount !== null && m.amount !== undefined && !Number.isNaN(Number(m.amount))
  );
}

// 원료 한 행의 배합군(POL/MDI)을 정한다. calc_group(이 레시피에서 고른 계산용 배합군)이 있으면 그걸 우선하고,
// 없으면 [설정 > 원료 관리]의 역할(role)로 판단한다. 둘 다 없으면 미분류(null).
export function groupOfMaterial(m) {
  if (m.calc_group === 'pol' || m.calc_group === 'mdi') return m.calc_group;
  if (POLYOL_ROLES.includes(m.role)) return 'pol';
  if (MDI_ROLES.includes(m.role)) return 'mdi';
  return null;
}

// materials: 전체 행(빈 행 포함) - 이름·투입량이 있는 행만 걸러서 분류한다.
export function classify(materials) {
  const pol = [];
  const mdi = [];
  const unclassified = [];
  for (const m of activeRows(materials)) {
    const g = groupOfMaterial(m);
    if (g === 'pol') pol.push(m);
    else if (g === 'mdi') mdi.push(m);
    else unclassified.push(m);
  }
  return { pol, mdi, unclassified };
}

function toKg(amount, unit) {
  const g = groupOf(unit);
  if (!g || g.group !== 'mass') return null;
  return Number(amount) * g.factor;
}

// 배합군 전체를 질량(kg) 기준으로 합산한다. 질량으로 환산할 수 없는 단위가 하나라도 있으면 null.
function groupKg(group) {
  let sum = 0;
  for (const m of group) {
    const kg = toKg(m.amount, m.unit);
    if (kg == null) return null;
    sum += kg;
  }
  return sum;
}

function unclassifiedMessage(unclassified) {
  const names = [...new Set(unclassified.map((m) => m.name))];
  return `배합군(POL/MDI)이 정해지지 않은 원료가 있어 계산할 수 없습니다: ${names.join(', ')}`;
}

// 현재 원료 투입량을 기준으로 총 중량·액비(POL 100 : MDI N)를 역산한다.
// 원료가 아직 없으면 null(오류 아님), 분류/단위 문제가 있으면 { error }.
export function deriveFromMaterials(materials) {
  const { pol, mdi, unclassified } = classify(materials);
  if (pol.length === 0 && mdi.length === 0 && unclassified.length === 0) return null;
  if (unclassified.length > 0) return { error: unclassifiedMessage(unclassified) };
  if (pol.length === 0 || mdi.length === 0) return { error: 'POL·MDI 배합군이 모두 있어야 총량·액비를 계산할 수 있습니다.' };
  const polKg = groupKg(pol);
  const mdiKg = groupKg(mdi);
  if (polKg == null || mdiKg == null) return { error: '질량 단위(g/kg 등)로 환산할 수 없는 원료가 있어 계산하지 못했습니다.' };
  if (polKg <= 0) return { error: 'POL 배합군의 투입량이 0이어서 액비를 계산할 수 없습니다.' };
  return { totalKg: round(polKg + mdiKg), liquidRatioMdi: round((mdiKg / polKg) * 100), polKg: round(polKg), mdiKg: round(mdiKg) };
}

// 총 중량·액비로 각 원료의 새 투입량을 계산한다(배합군 내부 비율은 유지).
// 반환: { error } 또는 { results: [{ idx, amount }], polKg, mdiKg } - idx는 materials 배열에서의 원래 위치.
export function recalcFromTotalRatio(materials, totalKg, liquidRatioMdi) {
  const { pol, mdi, unclassified } = classify(materials);
  if (unclassified.length > 0) return { error: unclassifiedMessage(unclassified) };
  if (pol.length === 0 || mdi.length === 0) return { error: 'POL·MDI 배합군이 모두 있어야 계산할 수 있습니다.' };
  const total = Number(totalKg);
  const ratio = Number(liquidRatioMdi);
  if (!Number.isFinite(total) || total <= 0) return { error: '원료 총 중량은 0보다 큰 값이어야 합니다.' };
  if (!Number.isFinite(ratio) || ratio < 0) return { error: '액비 값을 올바르게 입력하세요.' };
  const polTargetKg = (total * 100) / (100 + ratio);
  const mdiTargetKg = total - polTargetKg;
  const polCurrentKg = groupKg(pol);
  const mdiCurrentKg = groupKg(mdi);
  if (polCurrentKg == null || mdiCurrentKg == null) return { error: '질량 단위(g/kg 등)로 환산할 수 없는 원료가 있어 계산하지 못했습니다.' };
  if (polCurrentKg <= 0 || mdiCurrentKg <= 0) {
    return { error: '배합군 내부 비율을 알 수 없습니다(해당 배합군의 현재 투입량이 0). 각 배합군에 비율의 기준이 될 원료 투입량을 먼저 입력하세요.' };
  }
  const polScale = polTargetKg / polCurrentKg;
  const mdiScale = mdiTargetKg / mdiCurrentKg;

  // 총량을 먼저 반올림하고 MDI 목표는 '총량-POL'의 잔여로 계산해, 반올림 후에도 POL+MDI 합이 원료 총 중량과 정확히 같게 한다.
  const roundedTotal = round(total);
  const roundedPolTarget = round(polTargetKg);
  const roundedMdiTarget = round(roundedTotal - roundedPolTarget);

  const polDist = distributeRounded(pol.map((m) => ({ ref: m, raw: Number(m.amount) * polScale })), roundedPolTarget);
  const mdiDist = distributeRounded(mdi.map((m) => ({ ref: m, raw: Number(m.amount) * mdiScale })), roundedMdiTarget);
  const amountByRef = new Map([...polDist, ...mdiDist].map((e) => [e.ref, e.amount]));
  const results = materials.map((m, idx) => (amountByRef.has(m) ? { idx, amount: amountByRef.get(m) } : null)).filter(Boolean);
  return { results, polKg: roundedPolTarget, mdiKg: roundedMdiTarget };
}

// 메모에서 '100:숫자' / '100 : 숫자' 형식만 액비 후보로 추출한다. 후보가 여럿(서로 다른 값)이면 추측하지 않고 null.
export function extractRatioCandidate(note) {
  if (!note) return null;
  const matches = [...String(note).matchAll(/100\s*:\s*(\d+(?:\.\d+)?)/g)].map((mm) => Number(mm[1]));
  const distinct = [...new Set(matches)];
  if (distinct.length !== 1) return null;
  return distinct[0];
}

// [블럭 배합 계산] 페이지용 - 기준(레시피/시험발포)의 POL·MDI 총량(kg)을 구한다. 하위 구성은 펼치지 않는다
// (상위 원료 투입량에 이미 포함된 값이라 다시 더하면 중복 합산이 된다).
export function referenceTotals(materials) {
  const { pol, mdi, unclassified } = classify(materials);
  if (unclassified.length > 0) return { error: unclassifiedMessage(unclassified) };
  if (pol.length === 0 || mdi.length === 0) return { error: 'POL·MDI 배합군이 모두 있어야 계산할 수 있습니다.' };
  const polKg = groupKg(pol);
  const mdiKg = groupKg(mdi);
  if (polKg == null || mdiKg == null) return { error: '질량 단위(g/kg 등)로 환산할 수 없는 원료가 있어 계산하지 못했습니다.' };
  const totalKg = polKg + mdiKg;
  if (totalKg <= 0) return { error: '기준 총 중량이 0이어서 계산할 수 없습니다.' };
  return { polKg, mdiKg, totalKg };
}

// ref: referenceTotals()의 성공 결과. targetKg: 목표 원료 총 중량(kg). 목표/기준 총량의 비율을 그대로 곱한다.
// MDI는 '목표-POL'의 잔여로 계산해 반올림 후에도 POL+MDI 합이 목표 중량과 정확히 같게 한다.
export function scaleReference(ref, targetKg) {
  const target = Number(targetKg);
  if (!Number.isFinite(target) || target <= 0) return null;
  const factor = target / ref.totalKg;
  const roundedTarget = round(target);
  const roundedPol = round(ref.polKg * factor);
  return { polKg: roundedPol, mdiKg: round(roundedTarget - roundedPol) };
}

