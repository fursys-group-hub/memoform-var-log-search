import { groupOf } from './units.js';

// 원료의 하위 구성(BOM, 1단계)을 상위에서 사용한 양에 비례해 환산한다.
// 예: 하위 구성 정의 총량이 100g(70+15+5+10)인데 상위에서 A Pol을 50g만 쓰면 절반으로 환산한다.
// 질량(g/kg/t 등)은 표시도 kg로 통일(소수 4자리=0.0001kg)하고, 부피(ml/l)는 ml로 통일한다.
function round(n) {
  return Math.round(n * 10000) / 10000;
}

const DISPLAY = { mass: { unit: 'kg', fromBase: 1 }, volume: { unit: 'ml', fromBase: 1000 } };

function toBase(amount, unit) {
  const g = groupOf(unit);
  if (!g) return null;
  return { value: Number(amount) * g.factor, dim: g.group };
}

// components: [{ component_name, amount, unit, ... }], usedAmount/usedUnit: 상위 레시피 행에서 쓴 양.
// 반환: { rows: [...{ scaledAmount, scaledUnit }], error }. 단위를 환산할 수 없으면 rows는 비우고 error로 이유를 알린다.
export function scaleComponents(components, usedAmount, usedUnit) {
  const list = components || [];
  const used = Number(usedAmount);
  if (list.length === 0 || !Number.isFinite(used)) return { rows: [], error: null };

  const usedBase = toBase(used, usedUnit);
  const baseEntries = list.map((c) => ({ c, base: toBase(c.amount, c.unit) }));
  const unconvertible = !usedBase || baseEntries.some((e) => !e.base || e.base.dim !== usedBase.dim);
  if (unconvertible) {
    return { rows: [], error: '하위 구성과 사용량의 단위를 서로 환산할 수 없어 비율을 계산하지 못했습니다. (질량 또는 부피 등 같은 종류의 단위로 입력하세요)' };
  }

  const total = baseEntries.reduce((s, e) => s + e.base.value, 0);
  if (!total) return { rows: [], error: null };
  const ratio = usedBase.value / total;
  const display = DISPLAY[usedBase.dim];
  const rows = baseEntries.map(({ c, base }) => ({
    ...c,
    scaledAmount: round(base.value * ratio * display.fromBase),
    scaledUnit: display.unit,
  }));
  return { rows, error: null };
}

// computeRawTotals와 같은 합산이지만, 원자재별로 '어느 상위 원료에서 얼마나 왔는지'(출처)와 그 출처의
// 하위 구성 기준량(비율 정의값, 환산 전)도 함께 돌려준다 - 기준 kg를 출처별로 보여주기 위함(합산하지 않음).
// 반환: { rows: [{ name, unit, amount, sources: [{ parentName, parentMaterialId, componentMaterialId, scaledAmount, scaledUnit, baseAmount, baseUnit }] }], errors }
export function computeRawTotalsDetailed(materialRows, bomByMaterialId) {
  const totals = {};
  const errors = [];

  function add(name, amount, unit, source) {
    const key = `${name}__${unit}`;
    totals[key] ||= { name, unit, amount: 0, sources: [] };
    totals[key].amount = round(totals[key].amount + Number(amount));
    totals[key].sources.push({ ...source, scaledAmount: round(Number(amount)), scaledUnit: unit });
  }

  for (const m of materialRows || []) {
    if (!m.name?.trim() || m.amount === '' || m.amount === null || m.amount === undefined) continue;
    const amount = Number(m.amount);
    if (Number.isNaN(amount)) continue;
    const bom = m.material_id ? bomByMaterialId?.[m.material_id] : null;
    if (bom && bom.length > 0) {
      const { rows, error } = scaleComponents(bom, amount, m.unit);
      if (error) { errors.push(`${m.name}: ${error}`); continue; }
      for (const c of rows) {
        add(c.component_name, c.scaledAmount, c.scaledUnit, {
          parentName: m.name, parentMaterialId: m.material_id, componentMaterialId: c.component_material_id ?? c.material_id ?? null,
          baseAmount: c.amount, baseUnit: c.unit,
        });
      }
    } else {
      add(m.name, amount, m.unit, { parentName: m.name, parentMaterialId: m.material_id, componentMaterialId: null, baseAmount: null, baseUnit: null });
    }
  }
  return { rows: Object.values(totals), errors };
}

// 레시피의 원료 행들을 펼쳐서(하위 구성이 있으면 그걸로 대체) 최종 원자재 기준으로 합산한다.
// 같은 원료명이 여러 곳(직접 사용 + 다른 원료의 하위 구성)에서 나와도, 단위가 같은 차원이면 하나로 합산한다.
// bomByMaterialId: { [material_id]: components[] }
// 반환: { rows: [{ name, unit, amount }], errors: [단위를 환산하지 못해 제외된 항목 설명] }
export function computeRawTotals(materialRows, bomByMaterialId) {
  const totals = {}; // name -> { name, mass: kg합, volume: L합, other: { [unit]: 합 } }
  const errors = [];

  function add(name, amount, unit) {
    totals[name] ||= { name, mass: 0, volume: 0, other: {} };
    const base = toBase(amount, unit);
    if (base?.dim === 'mass') totals[name].mass += base.value;
    else if (base?.dim === 'volume') totals[name].volume += base.value;
    else {
      const key = unit || '';
      totals[name].other[key] = (totals[name].other[key] || 0) + Number(amount);
    }
  }

  for (const m of materialRows || []) {
    if (!m.name?.trim() || m.amount === '' || m.amount === null || m.amount === undefined) continue;
    const amount = Number(m.amount);
    if (Number.isNaN(amount)) continue;
    const bom = m.material_id ? bomByMaterialId?.[m.material_id] : null;
    if (bom && bom.length > 0) {
      const { rows, error } = scaleComponents(bom, amount, m.unit);
      if (error) { errors.push(`${m.name}: ${error}`); continue; }
      for (const c of rows) add(c.component_name, c.scaledAmount, c.scaledUnit);
    } else {
      add(m.name, amount, m.unit);
    }
  }

  const rows = [];
  for (const t of Object.values(totals)) {
    if (t.mass) rows.push({ name: t.name, amount: round(t.mass), unit: 'kg' });
    if (t.volume) rows.push({ name: t.name, amount: round(t.volume * 1000), unit: 'ml' });
    for (const [unit, amt] of Object.entries(t.other)) {
      if (amt) rows.push({ name: t.name, amount: round(amt), unit });
    }
  }
  return { rows, errors };
}
