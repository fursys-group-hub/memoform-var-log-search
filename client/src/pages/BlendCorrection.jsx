import { Fragment, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { computeBlendCorrection, computeMisdoseCorrection } from '../lib/blend.js';
import { scaleComponents } from '../lib/bom.js';
import { formatKg, formatKgAuto, groupOf, validateAmount } from '../lib/units.js';
import { MDI_ROLES } from '../lib/foam.js';
import { useAuth } from '../lib/authContext.jsx';
import { PermissionButton } from '../components/PermissionGate.jsx';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';

const MAX_BOM_DEPTH = 8; // 순환 구성은 저장 시점에 이미 막혀 있어 정상적으로는 도달하지 않는 안전장치일 뿐이다.

function formatSignedKgAuto(kg) {
  if (kg === null || kg === undefined || !Number.isFinite(Number(kg))) return '-';
  const s = formatKgAuto(Math.abs(kg));
  if (s === '-') return s;
  return Number(kg) < 0 ? `-${s}` : `+${s}`;
}
function formatSignedPercent(pct) {
  if (!Number.isFinite(pct)) return '-';
  const v = Math.round(pct * 10000) / 10000;
  return `${v > 0 ? '+' : ''}${v}%`;
}
function toKg(amount, unit) {
  const g = groupOf(unit);
  if (!g || g.group !== 'mass') return null;
  return Number(amount) * g.factor;
}
// '하위 구성 원본' 표시 전용 - 저장된 단위가 g/t 등이어도 그 단위 그대로 보여주지 않고 kg로 환산해서 보여준다
// (과거 g/kg 혼용 데이터가 남아 있을 수 있어, 단위 글자만 'kg'로 바꾸지 않고 값도 함께 환산한다).
function formatOriginalKg(amount, unit) {
  if (amount == null) return '';
  const kg = toKg(amount, unit);
  return kg != null ? formatKg(kg) : `${amount} ${unit}`;
}
// 하위 항목이 상위 원료를 거쳐 왔으면 '원료명 (상위 하위)'로, 아니면 그냥 원료명으로 보여준다.
function pathLabel(row) {
  if (!row.path || row.path.length <= 1) return row.name;
  return `${row.name} (${row.path[0]} 하위)`;
}

// [세부배합비 보정 계산] - 저장된 레시피를 두 단계로 다룬다.
// 1) 투입 전 배합량 계산: 목표 총투입량에 맞춰 상위 원료 투입량만 환산(기존 기능 그대로).
// 2) 오투입 보정: 위 1)의 '이번 작업 기준 투입량'을 기준으로, 상위 원료를 통째로 또는 하위 구성까지
//    펼쳐 개별로 실제 투입량을 입력받아 나머지(또는 전체)의 추가 투입량을 다시 계산한다.
// 레시피/원료 테이블은 전혀 수정하지 않고 읽기만 하며, 계산 결과만 선택적으로 생산기록에 연결해 저장한다.
export default function BlendCorrection() {
  const { user, can } = useAuth();
  const [recipes, setRecipes] = useState([]);
  const [selectedRecipeId, setSelectedRecipeId] = useState('');
  const [recipeDetail, setRecipeDetail] = useState(null);
  const [loadingRecipe, setLoadingRecipe] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [bomByMaterialId, setBomByMaterialId] = useState({}); // 모든 깊이의 원료 id -> 유효 하위 구성(레시피 수정값 우선)

  const [targetTotal, setTargetTotal] = useState(''); // '이번 작업 기준 투입량'으로 환산할 목표 총투입량(선택, 두 단계 공용)
  const [mode, setMode] = useState('pre'); // 'pre' 투입 전 배합량 계산 | 'misdose' 오투입 보정

  // 오투입 보정 전용
  const [splitSet, setSplitSet] = useState(new Set()); // 하위 개별 투입으로 펼칠 상위 원료 id
  const [bomSourceOverride, setBomSourceOverride] = useState({}); // material_id -> 'bomTotal'(하위 구성 원본 합계 사용)
  const [scope, setScope] = useState('all'); // 'all' 전체 레시피 | 'subOnly' 하위 혼합 배합군만
  const [misdoseActuals, setMisdoseActuals] = useState({}); // key -> 실제 투입량(문자열, 명시적으로 입력한 것만)
  const [assumeRestBaseline, setAssumeRestBaseline] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState(null); // { materialId, name, toSplit, affectedKeys }
  const [copyNote, setCopyNote] = useState('');

  // 간단 모드(기본 화면) - 이미 섞어 버린 1개 원료의 초과 투입량만 입력해 나머지 추가량을 바로 본다.
  const [simpleBaseTotalInput, setSimpleBaseTotalInput] = useState(''); // '기준 혼합량' 수동 수정(선택)
  const [simpleSelectedKey, setSimpleSelectedKey] = useState(''); // 잘못 넣은 원료
  const [simpleExcess, setSimpleExcess] = useState(''); // 기준보다 더 넣은 양(kg)
  const [simpleCopyNote, setSimpleCopyNote] = useState('');

  const [productions, setProductions] = useState([]);
  const [productionQuery, setProductionQuery] = useState('');
  const [selectedProductionId, setSelectedProductionId] = useState('');
  const worker = user.name; // 작업자는 로그인한 사용자 이름으로 고정된다(서버도 요청 값과 무관하게 user.name을 그대로 쓴다).
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.get('/recipes').then(setRecipes).catch(() => {});
    api.get('/production?limit=300').then(setProductions).catch(() => {});
  }, []);

  useEffect(() => {
    setSimpleBaseTotalInput('');
    setSimpleSelectedKey('');
    setSimpleExcess('');
    setSimpleCopyNote('');
    setTargetTotal('');
    setMode('pre');
    setSplitSet(new Set());
    setBomSourceOverride({});
    setScope('all');
    setMisdoseActuals({});
    setAssumeRestBaseline(false);
    setPendingSwitch(null);
    setCopyNote('');
    setSaved(false);
    setSaveError('');
    setSelectedProductionId('');
    if (!selectedRecipeId) { setRecipeDetail(null); setBomByMaterialId({}); return; }
    setLoadingRecipe(true);
    setLoadError('');
    api.get(`/recipes/${selectedRecipeId}`).then(async (detail) => {
      setRecipeDetail(detail);
      // 레시피 수정값(sub_overrides, 상위 원료 한정)을 우선 쓰고, 없는 원료는 깊이 상관없이 기본 하위 구성을
      // /materials/:id로 내려가며 모두 가져온다(중첩 구성 재귀 전개를 위해 BFS로 전체 트리를 미리 캐시).
      const overrideMap = Object.fromEntries((detail.sub_overrides || []).map((o) => [o.material_id, o.components]));
      const cache = {};
      const seen = new Set();
      const queue = [...new Set((detail.materials || []).map((m) => m.material_id))].filter((id) => id != null);
      while (queue.length) {
        const id = queue.shift();
        if (seen.has(id)) continue;
        seen.add(id);
        let comps;
        if (id in overrideMap) comps = overrideMap[id];
        else comps = await api.get(`/materials/${id}`).then((d) => d.components || []).catch(() => []);
        cache[id] = comps;
        for (const c of comps) {
          const cid = c.component_material_id;
          if (cid != null && !seen.has(cid)) queue.push(cid);
        }
      }
      setBomByMaterialId(cache);
    }).catch((e) => setLoadError(e.message)).finally(() => setLoadingRecipe(false));
  }, [selectedRecipeId]);

  useEffect(() => { if (splitSet.size === 0 && scope === 'subOnly') setScope('all'); }, [splitSet, scope]);

  function effectiveBom(materialId) {
    if (materialId == null) return [];
    return bomByMaterialId[materialId] || [];
  }
  function bomOriginalTotalKg(materialId) {
    const bom = effectiveBom(materialId);
    if (bom.length === 0) return null;
    let sum = 0;
    for (const c of bom) {
      const kg = toKg(c.amount, c.unit);
      if (kg == null) return null;
      sum += kg;
    }
    return sum;
  }

  const keyOf = (m) => (m.material_id != null ? `id:${m.material_id}` : `name:${m.name}`);
  // unit은 비어있을 때만 'kg'로 간주하고, 그 외(g/kg/t 등)는 원래 단위를 그대로 둔다 - toKg()가 단위별
  // 환산 비율로 kg를 계산하므로, 여기서 단위 글자만 'kg'로 바꾸면(값은 그대로 두고) 과거 g 단위 데이터가
  // 1000배 틀리게 계산된다(fixedWeightUnit은 '이미 kg로 환산된 값의 단위 표시'용이라 이 용도에는 맞지 않음).
  const baseMaterials = useMemo(
    () => (recipeDetail?.materials || []).map((m) => ({
      material_id: m.material_id, name: m.material_name, amount: m.amount, unit: m.unit || 'kg', role: m.role,
    })),
    [recipeDetail]
  );

  // 1단계: 투입 전 배합량 계산(기존 기능) - 목표 총투입량으로 상위 원료 투입량을 환산한다.
  const preCalc = useMemo(() => {
    if (!recipeDetail) return null;
    return computeBlendCorrection(baseMaterials, { targetTotalKg: targetTotal, actualsByKey: {}, keyOf });
  }, [baseMaterials, targetTotal, recipeDetail]);
  const kPre = preCalc && !preCalc.error ? preCalc.k : 1;

  // 상위 원료별 '이번 작업 기준 투입량'(kg) - 목표 총투입량 환산을 적용하고, 선택했다면 하위 구성 원본 합계를 쓴다.
  const topAmounts = useMemo(() => {
    const out = {};
    for (const m of baseMaterials) {
      const key = keyOf(m);
      const recipeKg = toKg(m.amount, m.unit);
      if (recipeKg == null) { out[key] = null; continue; }
      if (m.material_id != null && bomSourceOverride[m.material_id] === 'bomTotal') {
        const bt = bomOriginalTotalKg(m.material_id);
        out[key] = (bt != null ? bt : recipeKg) * kPre;
      } else {
        out[key] = recipeKg * kPre;
      }
    }
    return out;
  }, [baseMaterials, kPre, bomSourceOverride, bomByMaterialId]);

  // 상위 원료 하나를 '통째로'(leaf 1개) 또는 '하위 개별 투입'(재귀 전개)로 보정 대상 leaf 목록으로 바꾼다.
  function expandLeaf(materialId, name, amountKg, role, topId, topName, path, depth, originalAmount, originalUnit) {
    const base = { materialId, name, baselineKg: amountKg, role, topId, topName, path, originalAmount: originalAmount ?? null, originalUnit: originalUnit ?? null };
    if (depth > MAX_BOM_DEPTH || amountKg == null) return [{ ...base, key: path.join(' > ') }];
    const bom = effectiveBom(materialId);
    if (bom.length === 0) return [{ ...base, key: path.join(' > ') }];
    const { rows, error } = scaleComponents(bom, amountKg, 'kg');
    if (error) return [{ ...base, key: path.join(' > '), unconvertible: true }];
    const out = [];
    for (const c of rows) {
      const nextPath = [...path, c.component_name];
      if (c.scaledUnit !== 'kg') {
        out.push({
          materialId: c.component_material_id, name: c.component_name, baselineKg: null, role, topId, topName,
          path: nextPath, key: nextPath.join(' > '), unconvertible: true, originalAmount: c.amount, originalUnit: c.unit,
        });
        continue;
      }
      out.push(...expandLeaf(c.component_material_id, c.component_name, c.scaledAmount, role, topId, topName, nextPath, depth + 1, c.amount, c.unit));
    }
    return out;
  }

  // 간단 모드 - MDI를 제외한 모든 원료를 '하위 구성(실제 혼합 배합) 원본 합계' 기준으로 펼친다.
  // 상위 투입량(1.5kg 시험발포량 등)으로 계산하지 않고, 하위 구성이 있으면 그 원본 합계를 그대로 쓴다.
  const simpleLeaves = useMemo(() => {
    if (!recipeDetail) return [];
    const out = [];
    for (const m of baseMaterials) {
      if (MDI_ROLES.includes(m.role)) continue;
      const recipeKg = toKg(m.amount, m.unit);
      if (m.material_id != null && effectiveBom(m.material_id).length > 0) {
        const bomTotal = bomOriginalTotalKg(m.material_id);
        out.push(...expandLeaf(m.material_id, m.name, bomTotal != null ? bomTotal : recipeKg, m.role, m.material_id, m.name, [m.name], 0, null, null));
      } else {
        out.push({ key: keyOf(m), materialId: m.material_id, name: m.name, baselineKg: recipeKg, role: m.role, topId: m.material_id, topName: m.name, path: [m.name], originalAmount: null, originalUnit: null });
      }
    }
    return out;
  }, [baseMaterials, bomByMaterialId, recipeDetail]);

  const simpleRawTotalKg = useMemo(() => simpleLeaves.reduce((s, n) => s + (n.baselineKg || 0), 0), [simpleLeaves]);

  // 기준 혼합량을 직접 수정하면(선택) 그 비율로 모든 leaf의 기준량을 함께 환산한다.
  const simpleScale = useMemo(() => {
    if (simpleBaseTotalInput === '') return 1;
    const t = Number(simpleBaseTotalInput);
    if (!Number.isFinite(t) || t <= 0 || !(simpleRawTotalKg > 0)) return null;
    return t / simpleRawTotalKg;
  }, [simpleBaseTotalInput, simpleRawTotalKg]);

  const simpleScaledLeaves = useMemo(
    () => (simpleScale == null ? simpleLeaves : simpleLeaves.map((n) => ({ ...n, baselineKg: n.baselineKg != null ? n.baselineKg * simpleScale : null }))),
    [simpleLeaves, simpleScale]
  );
  const simpleBaselineTotalKg = useMemo(() => simpleScaledLeaves.reduce((s, n) => s + (n.baselineKg || 0), 0), [simpleScaledLeaves]);
  const simpleSelectedLeaf = useMemo(() => simpleScaledLeaves.find((n) => n.key === simpleSelectedKey) || null, [simpleScaledLeaves, simpleSelectedKey]);

  // 선택한 원료만 '기준량+초과투입량'으로, 나머지는 전부 기준량대로 투입 완료한 것으로 간주한다.
  const simpleActualsByKey = useMemo(() => {
    if (!simpleSelectedLeaf) return null;
    const excess = Number(simpleExcess) || 0;
    const out = {};
    for (const n of simpleScaledLeaves) out[n.key] = n.key === simpleSelectedKey ? simpleSelectedLeaf.baselineKg + excess : n.baselineKg;
    return out;
  }, [simpleScaledLeaves, simpleSelectedKey, simpleSelectedLeaf, simpleExcess]);

  const simpleCalc = useMemo(() => {
    if (!recipeDetail || !(simpleRawTotalKg > 0)) return null;
    if (simpleScale === null) return { error: '기준 혼합량을 0보다 큰 값으로 입력하세요.' };
    const unconvertible = simpleScaledLeaves.filter((n) => n.unconvertible || n.baselineKg == null);
    if (unconvertible.length > 0) return { error: `질량 단위(g/kg 등)로 환산할 수 없는 항목이 있어 계산할 수 없습니다: ${unconvertible.map((n) => n.name).join(', ')}` };
    if (!simpleSelectedKey || simpleExcess === '' || simpleExcess === null) return null; // 선택/입력 전 - 안내만 하고 에러로 띄우지 않는다
    // '기준보다 더 넣은 양'은 사용자가 직접 입력하는 값이므로 0.0001kg 정밀도 검증을 그대로 유지한다.
    // (기준량 자체는 하위 구성 환산 등 자동 계산값이라 반올림 없이 그대로 쓰고, 여기서 따로 검사하지 않는다)
    const excessErr = validateAmount(simpleExcess);
    if (excessErr) return { error: excessErr };
    return computeMisdoseCorrection(simpleScaledLeaves, simpleActualsByKey);
  }, [recipeDetail, simpleRawTotalKg, simpleScale, simpleScaledLeaves, simpleSelectedKey, simpleExcess, simpleActualsByKey]);

  function resetSimple() {
    setSimpleSelectedKey('');
    setSimpleExcess('');
    setSimpleBaseTotalInput('');
    setSimpleCopyNote('');
  }
  async function copySimple() {
    if (!simpleCalc || simpleCalc.error) return;
    const lines = simpleCalc.rows.map((r) => `${pathLabel(r)}: ${r.additionalKg > 1e-6 ? formatKgAuto(r.additionalKg) : '추가 없음'}`);
    try { await navigator.clipboard.writeText(lines.join('\n')); setSimpleCopyNote('복사되었습니다.'); }
    catch { setSimpleCopyNote('복사에 실패했습니다. 브라우저 권한을 확인하세요.'); }
  }

  // 2단계: 오투입 보정 대상 leaf 전체(전체 레시피 기준, 범위 필터는 아래에서 따로 적용).
  const misdoseLeaves = useMemo(() => {
    if (!recipeDetail) return [];
    const out = [];
    for (const m of baseMaterials) {
      const key = keyOf(m);
      const amt = topAmounts[key];
      if (m.material_id != null && splitSet.has(m.material_id)) {
        out.push(...expandLeaf(m.material_id, m.name, amt, m.role, m.material_id, m.name, [m.name], 0, null, null).map((n) => ({ ...n, fromSplit: true })));
      } else {
        out.push({ key, materialId: m.material_id, name: m.name, baselineKg: amt, role: m.role, topId: m.material_id, topName: m.name, path: [m.name], originalAmount: null, originalUnit: null, fromSplit: false });
      }
    }
    return out;
  }, [baseMaterials, topAmounts, splitSet, bomByMaterialId]);

  const scopedLeaves = useMemo(
    () => (scope === 'subOnly' ? misdoseLeaves.filter((n) => n.fromSplit) : misdoseLeaves),
    [misdoseLeaves, scope]
  );
  const scopedBaselineTotalKg = useMemo(
    () => scopedLeaves.reduce((s, n) => s + (n.baselineKg || 0), 0),
    [scopedLeaves]
  );

  const misdoseActualsByKey = useMemo(() => {
    const out = {};
    for (const n of scopedLeaves) {
      const raw = misdoseActuals[n.key];
      if (raw !== undefined && raw !== null && raw !== '') out[n.key] = raw;
      else if (assumeRestBaseline && n.baselineKg != null) out[n.key] = n.baselineKg;
    }
    return out;
  }, [scopedLeaves, misdoseActuals, assumeRestBaseline]);

  const misdoseCalc = useMemo(() => {
    if (!recipeDetail || mode !== 'misdose') return null;
    if (scopedLeaves.length === 0) return { error: '보정 범위에 원료가 없습니다. 하위 개별 투입으로 전환할 원료를 선택하거나 범위를 "전체 레시피"로 바꾸세요.' };
    const unconvertible = scopedLeaves.filter((n) => n.unconvertible || n.baselineKg == null);
    if (unconvertible.length > 0) {
      return { error: `질량 단위(g/kg 등)로 환산할 수 없는 항목이 있어 계산할 수 없습니다: ${unconvertible.map((n) => n.name).join(', ')}` };
    }
    // 사용자가 직접 입력한 실제 투입량만 0.0001kg 정밀도를 검사한다('나머지는 기준량대로' 등 자동 계산값은 그대로 둔다).
    for (const n of scopedLeaves) {
      const raw = misdoseActuals[n.key];
      if (raw === undefined || raw === null || raw === '') continue;
      const err = validateAmount(raw);
      if (err) return { error: `${n.name}: ${err}` };
    }
    return computeMisdoseCorrection(scopedLeaves, misdoseActualsByKey);
  }, [scopedLeaves, misdoseActualsByKey, misdoseActuals, recipeDetail, mode]);

  function leavesForMaterial(materialId) {
    return misdoseLeaves.filter((n) => n.topId === materialId);
  }
  function applySplitSwitch(materialId, toSplit, affectedKeys) {
    setSplitSet((s) => { const next = new Set(s); if (toSplit) next.add(materialId); else next.delete(materialId); return next; });
    setMisdoseActuals((a) => { const next = { ...a }; for (const k of affectedKeys) delete next[k]; return next; });
    setSaved(false);
  }
  function requestToggleSplit(materialId, name) {
    const toSplit = !splitSet.has(materialId);
    const affectedKeys = leavesForMaterial(materialId).map((n) => n.key);
    const hasInput = affectedKeys.some((k) => misdoseActuals[k] !== undefined && misdoseActuals[k] !== '');
    if (hasInput) setPendingSwitch({ materialId, name, toSplit, affectedKeys });
    else applySplitSwitch(materialId, toSplit, affectedKeys);
  }

  function setMisdoseActual(key, value) { setMisdoseActuals((a) => ({ ...a, [key]: value })); setSaved(false); }
  function setMisdoseActualFromDelta(key, baselineKg, deltaStr) {
    if (deltaStr === '' || baselineKg == null) return;
    const d = Number(deltaStr);
    if (!Number.isFinite(d)) return;
    // 기준량 자체가 자동 환산값이라 소수점이 길 수 있어, 합산값만 0.0001kg로 맞춰 정밀도 검증을 통과하게 한다.
    setMisdoseActual(key, String(Math.round((baselineKg + d) * 10000) / 10000));
  }
  function resetMisdoseInputs() {
    setMisdoseActuals({});
    setAssumeRestBaseline(false);
    setSaved(false);
    setSaveError('');
    setCopyNote('');
  }

  const additionalTotalKg = useMemo(() => (preCalc && !preCalc.error ? preCalc.rows.reduce((s, r) => s + r.additionalKg, 0) : 0), [preCalc]);

  async function copyPreAdditional() {
    if (!preCalc || preCalc.error) return;
    const lines = preCalc.rows.map((r) => `${r.name}: ${formatKgAuto(r.additionalKg)}`);
    lines.push(`합계: ${formatKgAuto(additionalTotalKg)}`);
    try { await navigator.clipboard.writeText(lines.join('\n')); setCopyNote('복사되었습니다.'); }
    catch { setCopyNote('복사에 실패했습니다. 브라우저 권한을 확인하세요.'); }
  }
  async function copyMisdoseAdditional() {
    if (!misdoseCalc || misdoseCalc.error) return;
    const lines = misdoseCalc.rows.map((r) => `${pathLabel(r)}: ${r.additionalKg > 1e-6 ? formatKgAuto(r.additionalKg) : '추가 없음'}`);
    lines.push(`합계: ${formatKgAuto(misdoseCalc.additionalTotalKg)}`);
    try { await navigator.clipboard.writeText(lines.join('\n')); setCopyNote('복사되었습니다.'); }
    catch { setCopyNote('복사에 실패했습니다. 브라우저 권한을 확인하세요.'); }
  }

  async function saveCorrection() {
    const calc = mode === 'pre' ? preCalc : misdoseCalc;
    if (!calc || calc.error) return;
    if (!selectedProductionId) { setSaveError('연결할 생산기록을 선택하세요.'); return; }
    setSaving(true);
    setSaveError('');
    try {
      const rows = mode === 'pre'
        ? calc.rows
        : {
            mode: 'misdose',
            scope,
            k: calc.k,
            limitingName: calc.limitingName,
            baselineTotalKg: calc.baselineTotalKg,
            actualTotalKg: calc.actualTotalKg,
            correctedTotalKg: calc.correctedTotalKg,
            additionalTotalKg: calc.additionalTotalKg,
            items: calc.rows.map((r) => ({
              key: r.key, material_id: r.materialId, name: r.name, path: r.path, role: r.role,
              baselineKg: r.baselineKg, actualKg: r.actualKg, targetKg: r.targetKg, additionalKg: r.additionalKg,
              originalAmount: r.originalAmount, originalUnit: r.originalUnit,
            })),
          };
      await api.post('/blend-corrections', {
        production_id: Number(selectedProductionId),
        recipe_id: recipeDetail?.id ?? null,
        recipe_name_snapshot: recipeDetail?.name ?? null,
        target_total_kg: targetTotal !== '' ? Number(targetTotal) : null,
        rows,
        warning: mode === 'misdose' && scope === 'subOnly' ? '하위 혼합 배합군만 보정(MDI 등 나머지 배합군은 변경하지 않음)' : (calc.warning || null),
      });
      setSaved(true);
    } catch (e) {
      setSaveError(e.message);
    } finally {
      setSaving(false);
    }
  }

  const filteredProductions = productionQuery
    ? productions.filter((p) => `${p.specimen_no || ''} ${p.lot || ''} ${p.product_type || ''} ${p.recipe_name || ''}`.toLowerCase().includes(productionQuery.toLowerCase()))
    : productions;

  const splittableMaterials = baseMaterials.filter((m) => m.material_id != null && effectiveBom(m.material_id).length > 0);

  return (
    <div>
      <div className="page-header no-print">
        <h1>세부배합비 보정 계산</h1>
        <p>레시피를 고르고, 잘못 넣은 원료와 초과 투입량만 입력하면 나머지 원료의 추가 투입량을 바로 보여줍니다. 원본 레시피는 바뀌지 않습니다.</p>
      </div>

      <div className="card no-print">
        <div className="field">
          <label htmlFor="bc-recipe">레시피</label>
          <select id="bc-recipe" value={selectedRecipeId} onChange={(e) => setSelectedRecipeId(e.target.value)}>
            <option value="">선택</option>
            {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
        {loadError && <div className="error-text">{loadError}</div>}
      </div>

      {loadingRecipe && <div className="card no-print"><p className="empty">불러오는 중…</p></div>}

      {recipeDetail && !loadingRecipe && (
        <>
          {!(simpleRawTotalKg > 0) && (
            <div className="card no-print">
              <p className="error-text">이 레시피는 기준 혼합량을 확인할 수 없습니다(저장된 투입량·하위 구성이 없거나 0입니다). 레시피를 확인하거나 아래 [상세 기능]을 열어 직접 계산하세요.</p>
            </div>
          )}

          {simpleRawTotalKg > 0 && (
            <>
              <div className="card no-print">
                <div className="field">
                  <label htmlFor="bc-simple-total">기준 혼합량 (kg)</label>
                  <input
                    id="bc-simple-total" type="number" step="any" value={simpleBaseTotalInput}
                    onChange={(e) => setSimpleBaseTotalInput(e.target.value)}
                    placeholder={String(Math.round(simpleRawTotalKg * 10000) / 10000)}
                  />
                </div>
                <p className="hint-text" style={{ marginTop: -4 }}>레시피의 하위 구성(실제 혼합 배합) 기준으로 자동 계산한 값입니다. 실제 혼합량과 다르면 직접 수정하세요.</p>
                {simpleScale === null && <p className="error-text" style={{ marginTop: 0 }}>기준 혼합량을 0보다 큰 값으로 입력하세요.</p>}
              </div>

              <div className="card no-print">
                <div className="field">
                  <label htmlFor="bc-simple-material">잘못 넣은 원료</label>
                  <select id="bc-simple-material" value={simpleSelectedKey} onChange={(e) => { setSimpleSelectedKey(e.target.value); setSimpleExcess(''); }}>
                    <option value="">선택</option>
                    {simpleScaledLeaves.map((n) => <option key={n.key} value={n.key} disabled={n.unconvertible}>{pathLabel(n)}</option>)}
                  </select>
                </div>
              </div>

              {simpleSelectedKey && (
                <div className="card no-print">
                  <div className="field">
                    <label htmlFor="bc-simple-excess">기준보다 더 넣은 양 (kg)</label>
                    <input id="bc-simple-excess" type="number" step="any" value={simpleExcess} onChange={(e) => setSimpleExcess(e.target.value)} />
                  </div>
                  <p className="hint-text" style={{ marginTop: -4 }}>실제 총투입량이 아니라 추가로 잘못 넣은 양입니다. 예: 400g → 0.4kg. 나머지 원료는 이미 기준량대로 투입한 상태로 계산합니다.</p>
                </div>
              )}

              {simpleCalc?.error && <div className="card no-print"><p className="error-text">{simpleCalc.error}</p></div>}

              {simpleCalc && !simpleCalc.error && (
                <>
                  <div className="card no-print">
                    <div className="section-title" style={{ marginTop: 0 }}>추가로 넣을 원료</div>
                    <table>
                      <thead><tr><th>원료명</th><th>추가로 넣을 양(kg)</th></tr></thead>
                      <tbody>
                        {simpleCalc.rows.map((r) => (
                          <tr key={r.key}><td>{pathLabel(r)}</td><td style={{ fontWeight: r.additionalKg > 1e-6 ? 700 : 400 }}>{r.additionalKg > 1e-6 ? formatKgAuto(r.additionalKg) : '추가 없음'}</td></tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="hint-text">위 원료를 추가하면 원래 배합비로 맞춰집니다. 보정 후 총량 {formatKgAuto(simpleCalc.correctedTotalKg)} (줄이는 계산이 아니라 더하는 계산입니다)</p>
                    <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                      <button type="button" className="btn-ghost" onClick={copySimple}>복사</button>
                      <button type="button" className="btn-ghost" onClick={() => window.print()}>인쇄</button>
                      <button type="button" className="btn-ghost" onClick={resetSimple}>초기화</button>
                      {simpleCopyNote && <span className="hint-text" style={{ margin: 0 }}>{simpleCopyNote}</span>}
                    </div>
                  </div>
                  <div className="print-only">
                    <h2>추가로 넣을 원료 - {recipeDetail.name}</h2>
                    <p>
                      기준 혼합량 {formatKgAuto(simpleBaselineTotalKg)} · 잘못 넣은 원료: {simpleSelectedLeaf ? pathLabel(simpleSelectedLeaf) : '-'} · 생성일시 {new Date().toLocaleString('ko-KR')} · 대외비
                    </p>
                    <table>
                      <thead><tr><th>원료명</th><th>추가로 넣을 양(kg)</th></tr></thead>
                      <tbody>
                        {simpleCalc.rows.map((r) => <tr key={r.key}><td>{pathLabel(r)}</td><td>{r.additionalKg > 1e-6 ? formatKgAuto(r.additionalKg) : '추가 없음'}</td></tr>)}
                      </tbody>
                    </table>
                    <p>위 원료를 추가하면 원래 배합비로 맞춰집니다. 보정 후 총량 {formatKgAuto(simpleCalc.correctedTotalKg)}</p>
                  </div>
                </>
              )}
            </>
          )}

          <details className="field-details no-print" style={{ marginTop: 18 }}>
            <summary>상세 기능 (실제량 전체 입력·다중 오투입·MDI 포함 계산·기록 저장)</summary>
          <div className="card">
            <div className="field">
              <label htmlFor="bc-target">목표 총투입량 (kg, 선택)</label>
              <input
                id="bc-target" type="number" step="any" value={targetTotal}
                onChange={(e) => { setTargetTotal(e.target.value); setSaved(false); }}
                placeholder={preCalc && !preCalc.error ? `기준 총량 ${formatKgAuto(preCalc.baselineTotalKg)}` : ''}
              />
            </div>
            <p className="hint-text" style={{ marginTop: -4 }}>
              비워두면 레시피에 저장된 투입량 그대로를 '이번 작업 기준 투입량'으로 씁니다. 입력하면 아래 두 단계 모두 이 비율로 환산된 값을 기준으로 계산합니다.
            </p>
          </div>

          <div className="card no-print" id="blend-correction-mode">
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className={`btn-ghost${mode === 'pre' ? ' active' : ''}`} onClick={() => setMode('pre')}>① 투입 전 배합량 계산</button>
              <button type="button" className={`btn-ghost${mode === 'misdose' ? ' active' : ''}`} onClick={() => setMode('misdose')}>② 오투입 보정(이미 투입함)</button>
            </div>
          </div>

          {mode === 'pre' && (
            <>
              {preCalc?.error && <div className="card no-print"><p className="error-text">{preCalc.error}</p></div>}
              {preCalc && !preCalc.error && (
                <>
                  <div className="card no-print">
                    <div className="section-title" style={{ marginTop: 0 }}>원료별 기준 투입량(이번 작업)</div>
                    <table>
                      <thead><tr><th>원료명</th><th>레시피 투입량</th><th>이번 작업 기준 투입량</th><th>추가량</th></tr></thead>
                      <tbody>
                        {preCalc.rows.map((r) => {
                          const bom = effectiveBom(r.material_id);
                          return (
                            <Fragment key={r.key}>
                              <tr>
                                <td>{r.name}</td>
                                <td>{formatKgAuto(r.baselineKg)}</td>
                                <td>{formatKgAuto(r.targetKg)}</td>
                                <td style={{ fontWeight: 700 }}>{formatKgAuto(r.additionalKg)}</td>
                              </tr>
                              {bom.length > 0 && (
                                <tr>
                                  <td colSpan={4} style={{ paddingTop: 0 }}>
                                    <details className="field-details">
                                      <summary>하위 구성 보기 (이번 작업 기준 {formatKgAuto(r.targetKg)} 기준으로 환산)</summary>
                                      {(() => {
                                        const { rows: scaled, error: scaleError } = scaleComponents(bom, r.targetKg, 'kg');
                                        if (scaleError) return <div className="error-text" style={{ fontSize: 12 }}>{scaleError}</div>;
                                        return scaled.map((c) => (
                                          <div className="detail-kv-row" key={c.component_material_id}>
                                            <span className="k">{c.component_name} <span style={{ color: 'var(--text-muted)' }}>(원본 {formatOriginalKg(c.amount, c.unit)})</span></span>
                                            <span>{c.scaledUnit === 'kg' ? formatKgAuto(c.scaledAmount) : `${c.scaledAmount} ${c.scaledUnit}`}</span>
                                          </div>
                                        ));
                                      })()}
                                    </details>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                        <tr style={{ fontWeight: 700 }}><td colSpan={3} style={{ textAlign: 'right' }}>합계</td><td>{formatKgAuto(additionalTotalKg)}</td></tr>
                      </tbody>
                    </table>
                    <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                      <button type="button" className="btn-ghost" onClick={copyPreAdditional}>추가 투입량 복사</button>
                      <button type="button" className="btn-ghost" onClick={() => window.print()}>추가 투입량 인쇄</button>
                      {copyNote && <span className="hint-text" style={{ margin: 0 }}>{copyNote}</span>}
                    </div>
                  </div>
                  <div className="print-only">
                    <h2>추가 투입량 - {recipeDetail.name} (투입 전 배합량 계산)</h2>
                    <p>생성일시 {new Date().toLocaleString('ko-KR')} · 대외비</p>
                    <table>
                      <thead><tr><th>원료명</th><th>추가량</th></tr></thead>
                      <tbody>
                        {preCalc.rows.map((r) => <tr key={r.key}><td>{r.name}</td><td>{r.additionalKg > 1e-6 ? formatKgAuto(r.additionalKg) : '추가 없음'}</td></tr>)}
                        <tr style={{ fontWeight: 700 }}><td>합계</td><td>{formatKgAuto(additionalTotalKg)}</td></tr>
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}

          {mode === 'misdose' && (
            <>
              {splittableMaterials.length > 0 && (
                <div className="card no-print">
                  <div className="section-title" style={{ marginTop: 0 }}>하위 원료 개별 투입 전환</div>
                  <p className="hint-text" style={{ marginTop: -4 }}>혼합물을 통째로 투입했다면 그대로 두고, 그 하위 원료(예: YV220·H₂O)를 각각 따로 투입/보정하려면 '하위 개별 투입'으로 바꾸세요. 같은 원료에 상위·하위 실제량을 동시에 입력할 수 없습니다.</p>
                  {splittableMaterials.map((m) => {
                    const isSplit = splitSet.has(m.material_id);
                    return (
                      <div key={m.material_id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
                        <span style={{ minWidth: 160 }}>{m.name}</span>
                        <button type="button" className={`btn-ghost${!isSplit ? ' active' : ''}`} onClick={() => requestToggleSplit(m.material_id, m.name)} disabled={!isSplit}>통째로 투입</button>
                        <button type="button" className={`btn-ghost${isSplit ? ' active' : ''}`} onClick={() => requestToggleSplit(m.material_id, m.name)} disabled={isSplit}>하위 개별 투입</button>
                        {isSplit && (
                          <label style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                            <input
                              type="checkbox" checked={bomSourceOverride[m.material_id] === 'bomTotal'}
                              onChange={(e) => setBomSourceOverride((b) => ({ ...b, [m.material_id]: e.target.checked ? 'bomTotal' : undefined }))}
                            />
                            하위 구성 원본 합계로 작업량 불러오기
                          </label>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="card no-print">
                <div className="section-title" style={{ marginTop: 0 }}>보정 범위</div>
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                  <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input type="radio" name="bc-scope" checked={scope === 'all'} onChange={() => setScope('all')} />전체 레시피 보정(MDI 포함, 단순 비례 참고)
                  </label>
                  <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input type="radio" name="bc-scope" checked={scope === 'subOnly'} disabled={splitSet.size === 0} onChange={() => setScope('subOnly')} />
                    하위 혼합 배합군만 보정(MDI·다른 배합군은 변경 안 함)
                  </label>
                </div>
                {splitSet.size === 0 && <p className="hint-text" style={{ marginBottom: 0 }}>하위 혼합 배합군만 보정하려면 위에서 먼저 '하위 개별 투입'으로 전환할 원료를 선택하세요.</p>}
                <p className="hint-text" style={{ marginBottom: 0 }}>선택한 범위의 기준 총량(이번 작업): <strong>{formatKgAuto(scopedBaselineTotalKg)}</strong>{targetTotal !== '' && ' (목표 총투입량 환산 적용됨)'}</p>
              </div>

              <div className="card no-print">
                <div className="section-title" style={{ marginTop: 0 }}>실제 투입량 입력</div>
                <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 10 }}>
                  <input type="checkbox" checked={assumeRestBaseline} onChange={(e) => { setAssumeRestBaseline(e.target.checked); setSaved(false); }} />
                  나머지 원료는 기준량대로 투입 완료(미입력 원료의 실제량을 기준량으로 간주)
                </label>
                <ResponsiveTable
                  columns={[
                    { key: 'name', label: '원료명', render: (r) => (
                        <span>{pathLabel(r)}{MDI_ROLES.includes(r.role) && <span className="badge" style={{ marginLeft: 6 }} title="단순 비례 계산값입니다. 실제 사용 전 배합(액비) 기준으로 별도 검증하세요.">MDI 참고</span>}</span>
                      ) },
                    { key: 'baselineKg', label: '기준 투입량', render: (r) => (
                        <span>{formatKgAuto(r.baselineKg)}{r.originalAmount != null && <div className="hint-text" style={{ margin: 0 }}>원본 {formatOriginalKg(r.originalAmount, r.originalUnit)}</div>}</span>
                      ) },
                    { key: 'actualKg', label: '실제 투입량', render: (r) => {
                        const assumed = assumeRestBaseline && (misdoseActuals[r.key] === undefined || misdoseActuals[r.key] === '');
                        return (
                          <span style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                            <input
                              type="number" step="any" style={{ width: 90 }}
                              value={misdoseActuals[r.key] ?? ''}
                              placeholder={assumed ? String(r.baselineKg) : '미입력'}
                              onChange={(e) => setMisdoseActual(r.key, e.target.value)}
                            />
                            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>kg</span>
                            <input
                              type="number" step="any" style={{ width: 70 }} placeholder="+추가량"
                              onChange={(e) => setMisdoseActualFromDelta(r.key, r.baselineKg, e.target.value)}
                            />
                            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>kg</span>
                          </span>
                        );
                      } },
                  ]}
                  rows={scopedLeaves}
                  rowKey={(r) => r.key}
                />
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button type="button" className="btn-ghost" onClick={resetMisdoseInputs}>계산 초기화</button>
                </div>
              </div>

              {misdoseCalc?.error && <div className="card no-print"><p className="error-text">{misdoseCalc.error}</p></div>}

              {misdoseCalc && !misdoseCalc.error && (
                <>
                  <div className="card no-print">
                    <div className="section-title" style={{ marginTop: 0 }}>오투입 보정 결과</div>
                    <div className="detail-kv-row"><span className="k">보정 기준 원료</span><span>{misdoseCalc.limitingName || '-'}</span></div>
                    <div className="detail-kv-row"><span className="k">보정 배수</span><span>×{Math.round(misdoseCalc.k * 10000) / 10000} ({formatSignedPercent((misdoseCalc.k - 1) * 100)})</span></div>
                    <div className="detail-kv-row"><span className="k">기존 총량</span><span>{formatKgAuto(misdoseCalc.baselineTotalKg)}</span></div>
                    <div className="detail-kv-row"><span className="k">실제 총량</span><span>{formatKgAuto(misdoseCalc.actualTotalKg)}</span></div>
                    <div className="detail-kv-row"><span className="k">추가량 합계</span><span style={{ fontWeight: 700 }}>{formatKgAuto(misdoseCalc.additionalTotalKg)}</span></div>
                    <div className="detail-kv-row"><span className="k">보정 후 총량</span><span>{formatKgAuto(misdoseCalc.correctedTotalKg)}</span></div>
                  </div>

                  <div className="card no-print">
                    <ResponsiveTable
                      columns={[
                        { key: 'name', label: '원료명', render: (r) => (<span>{pathLabel(r)}{MDI_ROLES.includes(r.role) && <span className="badge" style={{ marginLeft: 6 }}>MDI 참고</span>}</span>) },
                        { key: 'baselineKg', label: '기준 투입량', render: (r) => formatKgAuto(r.baselineKg) },
                        { key: 'actualKg', label: '실제 투입량', render: (r) => formatKgAuto(r.actualKg) },
                        { key: 'excessKg', label: '초과·부족량', render: (r) => formatSignedKgAuto(r.excessKg) },
                        { key: 'additionalKg', label: '추가 투입량', render: (r) => <strong>{formatKgAuto(r.additionalKg)}</strong> },
                        { key: 'targetKg', label: '보정 후 총량', render: (r) => formatKgAuto(r.targetKg) },
                      ]}
                      rows={misdoseCalc.rows}
                      rowKey={(r) => r.key}
                    />
                    <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                      <button type="button" className="btn-ghost" onClick={copyMisdoseAdditional}>추가 투입량 복사</button>
                      <button type="button" className="btn-ghost" onClick={() => window.print()}>추가 투입량 인쇄</button>
                      {copyNote && <span className="hint-text" style={{ margin: 0 }}>{copyNote}</span>}
                    </div>
                  </div>

                  <div className="print-only">
                    <h2>추가 투입량 - {recipeDetail.name} (오투입 보정)</h2>
                    <p>
                      보정 범위: {scope === 'subOnly' ? '하위 혼합 배합군만' : '전체 레시피(MDI 포함)'} · 생성일시 {new Date().toLocaleString('ko-KR')} · 대외비
                    </p>
                    <table>
                      <thead><tr><th>원료명</th><th>추가량</th></tr></thead>
                      <tbody>
                        {misdoseCalc.rows.map((r) => <tr key={r.key}><td>{pathLabel(r)}</td><td>{r.additionalKg > 1e-6 ? formatKgAuto(r.additionalKg) : '추가 없음'}</td></tr>)}
                        <tr style={{ fontWeight: 700 }}><td>합계</td><td>{formatKgAuto(misdoseCalc.additionalTotalKg)}</td></tr>
                      </tbody>
                    </table>
                    <p style={{ fontSize: 12 }}>주의: 배합 비율을 기준으로 계산한 결과입니다. 실제 발포 전 MDI 반응비 및 공정 조건을 별도 검토해야 합니다.</p>
                  </div>
                </>
              )}
            </>
          )}

          <div className="card no-print">
            <div className="section-title" style={{ marginTop: 0 }}>생산기록에 연결해 저장</div>
            <p className="hint-text" style={{ marginTop: -4 }}>지금 보고 있는 계산 결과만 생산기록에 연결해 보존합니다. 원본 레시피는 바뀌지 않습니다.</p>
            {saveError && <div className="error-text">{saveError}</div>}
            {saved && !saveError && <p className="hint-text" style={{ color: 'var(--ok)' }}>저장되었습니다.</p>}
            <div className="grid grid-2">
              <div className="field">
                <label htmlFor="bc-production-q">생산기록 검색 (시편번호/LOT/제품)</label>
                <input id="bc-production-q" value={productionQuery} onChange={(e) => setProductionQuery(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bc-production">연결할 생산기록</label>
                <select id="bc-production" value={selectedProductionId} onChange={(e) => { setSelectedProductionId(e.target.value); setSaved(false); }}>
                  <option value="">선택</option>
                  {filteredProductions.slice(0, 200).map((p) => (
                    <option key={p.id} value={p.id}>{p.production_date} · {p.product_type || ''} · {p.recipe_name || ''} · 시편 {p.specimen_no || p.lot || ''}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="bc-worker">작업자</label>
                <input id="bc-worker" value={worker} readOnly disabled style={{ color: 'var(--text-muted)' }} />
              </div>
            </div>
            <PermissionButton
              pageKey="blend_correction" action="create" onClick={saveCorrection}
              disabled={saving || (mode === 'pre' ? !preCalc || !!preCalc.error : !misdoseCalc || !!misdoseCalc.error)}
            >
              {saving ? '저장 중…' : '계산 결과 저장'}
            </PermissionButton>
          </div>
          </details>
        </>
      )}

      <ConfirmDialog
        open={!!pendingSwitch}
        title="입력값이 초기화됩니다"
        message={`'${pendingSwitch?.name || ''}'의 투입 방식을 바꾸면 이 원료에 입력해 둔 실제 투입량이 초기화됩니다. 계속할까요?`}
        continueLabel="취소"
        discardLabel="전환하고 초기화"
        onContinue={() => setPendingSwitch(null)}
        onDiscard={() => { if (pendingSwitch) applySplitSwitch(pendingSwitch.materialId, pendingSwitch.toSplit, pendingSwitch.affectedKeys); setPendingSwitch(null); }}
      />
    </div>
  );
}
