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

// [세부배합비 보정 계산] 전용 - 레시피의 원료별(하위 항목이 아니라 상위 투입 원료 기준) 기준량·실제량·추가량을
// 계산한다. 반올림은 결과를 만든 뒤 호출부(화면 표시)에서만 한다 - 여기서는 끝까지 원래 수치로 계산한다.
//
// materials: [{ material_id, name, amount, unit, role }] (기준 배합, 활성 행만).
// targetTotalKg: 목표 총투입량(kg, 선택) - 없으면 기준 배합 그대로(배율 1)에서 시작한다.
// actualsByKey: { [키]: 실제 투입량(kg) } - keyOf(m)으로 만든 키. 입력된 원료만 들어있다.
// keyOf: 원료 한 행을 고유 키로 바꾸는 함수(기본은 material_id, 없으면 이름).
//
// 보정 원리: 이미 투입한 원료는 덜어낼 수 없으므로, '그 원료/기준 비율'이 가장 큰(가장 많이 오투입된) 값을
// 새 배합 배율(k)로 쓴다. 목표 총투입량도 같이 입력했는데 오투입 때문에 k가 그보다 커지면, 추가 투입만으로는
// 원래 목표 총량을 맞출 수 없다는 뜻이라 warning으로 알린다(배율은 오투입 쪽을 우선해 실제로 계산 가능한 값으로 둠).
export function computeBlendCorrection(materials, { targetTotalKg, actualsByKey, keyOf } = {}) {
  const keyFn = keyOf || ((m) => (m.material_id != null && m.material_id !== '' ? `id:${m.material_id}` : `name:${m.name}`));
  const rows = (materials || []).filter(
    (m) => m.name?.trim() && m.amount !== '' && m.amount !== null && m.amount !== undefined && !Number.isNaN(Number(m.amount))
  );
  if (rows.length === 0) return { error: '원료가 없습니다. 레시피를 선택하세요.' };

  const entries = rows.map((m) => ({ m, key: keyFn(m), kg: toKg(m.amount, m.unit) }));
  const unconvertible = entries.filter((e) => e.kg == null);
  if (unconvertible.length > 0) {
    return { error: `질량 단위(g/kg 등)로 환산할 수 없는 원료가 있어 계산하지 못했습니다: ${unconvertible.map((e) => e.m.name).join(', ')}` };
  }
  const baselineTotalKg = entries.reduce((s, e) => s + e.kg, 0);
  if (!(baselineTotalKg > 0)) return { error: '기준 총 중량이 0이어서 계산할 수 없습니다.' };

  let kTarget = null;
  if (targetTotalKg !== '' && targetTotalKg != null) {
    const t = Number(targetTotalKg);
    if (!Number.isFinite(t) || t <= 0) return { error: '목표 총투입량을 올바르게 입력하세요(0보다 큰 값).' };
    kTarget = t / baselineTotalKg;
  }

  let kMisdose = null;
  const actuals = actualsByKey || {};
  for (const e of entries) {
    const raw = actuals[e.key];
    if (raw === '' || raw === null || raw === undefined) continue;
    const a = Number(raw);
    if (!Number.isFinite(a) || a < 0) return { error: `${e.m.name}의 실제 투입량을 올바르게 입력하세요(0 이상).` };
    if (e.kg <= 0) continue; // 기준량이 0인 원료는 비율을 정할 수 없어 배율 산정에는 쓰지 않는다
    const ratio = a / e.kg;
    if (kMisdose == null || ratio > kMisdose) kMisdose = ratio;
  }

  let k = kTarget ?? kMisdose ?? 1;
  let warning = null;
  if (kTarget != null && kMisdose != null && kMisdose > kTarget + 1e-9) {
    k = kMisdose;
    warning = `오투입된 원료 때문에 목표 총투입량(${round(Number(targetTotalKg))}kg)보다 총량이 늘어납니다. 추가 투입만으로는 처음 목표한 총량을 맞출 수 없어, 늘어난 총량(약 ${round(baselineTotalKg * k)}kg) 기준으로 계산했습니다.`;
  }

  const resultRows = entries.map((e) => {
    const targetKg = e.kg * k;
    const raw = actuals[e.key];
    const actualKg = raw === '' || raw === null || raw === undefined ? null : Number(raw);
    const additionalKg = Math.max(0, targetKg - (actualKg ?? 0));
    return {
      key: e.key, material_id: e.m.material_id ?? null, name: e.m.name, role: e.m.role || null,
      baselineKg: e.kg, targetKg, actualKg, additionalKg,
    };
  });

  return { k, warning, baselineTotalKg, targetTotalKg: baselineTotalKg * k, rows: resultRows };
}

// [세부배합비 보정 계산 > 오투입 보정] 전용 - 이미 투입을 끝낸(또는 일부 투입한) 상태의 보정.
// computeBlendCorrection과 달리, 실제 투입량이 입력되지 않은 원료를 '0으로 간주'하지 않고 아예 계산을
// 거부한다(미입력과 0 투입을 구분). 호출부가 '나머지는 기준량대로 투입 완료'를 선택하면 그만큼을
// actualsByKey에 기준량 그대로 채워서 넘기면 된다 - 이 함수는 '모든 실제량이 확인됨'만 가정한다.
//
// nodes: [{ key, name, baselineKg, role, ... }] - 이미 필요한 범위(전체/하위 배합군만)로 걸러서 넘긴다.
//   같은 키가 중복되면 안 된다(동일 원료가 여러 경로에 있으면 호출부가 경로별로 다른 key를 부여해야 함).
// actualsByKey: { [key]: 실제 투입량(kg, 문자열/숫자) } - nodes의 모든 키가 들어있어야 한다.
//
// 보정 원리(요청 4번 계산식): k = max(1, 각 실제/기준 비율의 최댓값). 기준량이 0인데 실제로 투입한
// 원료가 있으면 비례식으로 복구할 수 없으므로 에러로 안내한다(비율 계산에서 임의로 빼지 않음).
export function computeMisdoseCorrection(nodes, actualsByKey) {
  const list = nodes || [];
  if (list.length === 0) return { error: '보정할 원료가 없습니다. 레시피를 선택하고 보정 범위를 지정하세요.' };

  const seenKeys = new Set();
  for (const n of list) {
    if (seenKeys.has(n.key)) return { error: `원료 키가 중복되었습니다(${n.name}). 내부 오류입니다.` };
    seenKeys.add(n.key);
  }

  const actuals = actualsByKey || {};
  const missing = list.filter((n) => actuals[n.key] === undefined || actuals[n.key] === null || actuals[n.key] === '');
  if (missing.length > 0) {
    return { error: `다음 원료의 실제 투입량을 확인하세요(미입력): ${missing.map((n) => n.name).join(', ')}`, missingKeys: missing.map((n) => n.key) };
  }

  const parsed = [];
  for (const n of list) {
    const a = Number(actuals[n.key]);
    if (!Number.isFinite(a) || a < 0) return { error: `${n.name}의 실제 투입량을 올바르게 입력하세요(0 이상).` };
    if (Math.abs(a - round(a)) > 1e-9) return { error: `${n.name}의 실제 투입량은 0.0001kg 단위로 입력하세요.` };
    if (!(n.baselineKg > 0) && a > 0) {
      return { error: `${n.name}은 이번 작업의 기준 투입량이 0이어서 비례식으로 보정할 수 없습니다. 레시피/하위 구성을 확인하세요.` };
    }
    parsed.push({ ...n, actualKg: a });
  }

  let k = 1;
  let limitingKey = null;
  for (const n of parsed) {
    if (n.baselineKg > 0) {
      const ratio = n.actualKg / n.baselineKg;
      if (ratio > k) { k = ratio; limitingKey = n.key; }
    }
  }

  const rows = parsed.map((n) => {
    const targetKg = n.baselineKg * k;
    const additionalKg = targetKg - n.actualKg;
    return { ...n, targetKg, additionalKg, excessKg: n.actualKg - n.baselineKg };
  });

  const negative = rows.filter((r) => r.additionalKg < -1e-9);
  if (negative.length > 0) {
    return { error: `추가 투입량이 음수로 계산된 원료가 있습니다(${negative.map((r) => r.name).join(', ')}). 입력값을 다시 확인하세요.` };
  }

  const baselineTotalKg = rows.reduce((s, r) => s + r.baselineKg, 0);
  const actualTotalKg = rows.reduce((s, r) => s + r.actualKg, 0);
  const correctedTotalKg = rows.reduce((s, r) => s + r.targetKg, 0);
  const additionalTotalKg = rows.reduce((s, r) => s + r.additionalKg, 0);
  const limitingRow = rows.find((r) => r.key === limitingKey) || null;

  return { k, limitingName: limitingRow?.name || null, baselineTotalKg, actualTotalKg, correctedTotalKg, additionalTotalKg, rows };
}

