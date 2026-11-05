import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { isDirty } from '../lib/dirty.js';
import { sumByUnit, validateAmount, formatKg, fixedWeightUnit, isNonMassUnit, WEIGHT_STEP } from '../lib/units.js';
import { scaleComponents, computeRawTotals } from '../lib/bom.js';
import { groupOfMaterial, deriveFromMaterials, recalcFromTotalRatio, extractRatioCandidate } from '../lib/blend.js';
import { changedComponentKeys } from '../lib/baselineDiff.js';
import { validateField } from '../../../shared/validation.js';
import { buildRecipeName } from '../../../shared/recipeName.js';
import { useAuth } from '../lib/authContext.jsx';
import { PermissionButton } from '../components/PermissionGate.jsx';
import { setCaptureContext } from '../lib/captureWatch.js';

const emptyForm = {
  name: '', product_type: '', category: '', target_density: '', target_hardness: '', version_label: '', note: '',
  total_weight_kg: '', liquid_ratio_mdi: '', materials: [], subOverrides: {},
  size_target_s: '', size_target_ss: '', size_target_q: '', size_target_k_kk: '',
};
// 사이즈별 목표 총 원료량(POL+MDI, kg) 입력칸 - [블럭 배합 계산]에서 레시피 선택 시 자동으로 채워진다.
const SIZE_TARGET_FIELDS = [
  { key: 'size_target_s', label: 'S' },
  { key: 'size_target_ss', label: 'SS' },
  { key: 'size_target_q', label: 'Q' },
  { key: 'size_target_k_kk', label: 'K/KK' },
];
// 서버의 [{ material_id, components }] 형태를 화면에서 다루기 쉬운 { [material_id]: components } 맵으로.
function subOverridesToMap(list) {
  return Object.fromEntries((list || []).map((o) => [o.material_id, o.components || []]));
}
const emptyRow = () => ({ material_id: '', name: '', amount: '', unit: 'kg', role: '', calc_group: '' });
const emptyBomRow = () => ({ material_id: '', name: '', amount: '', unit: 'kg' });

export default function Recipes() {
  const { can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [recipes, setRecipes] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  // 새 레시피는 '기록' 권한, 기존 레시피 수정은 '수정' 권한 - 둘을 혼동하면 기록 권한만 있는 계정이
  // 새 레시피를 열자마자 '읽기 전용'으로 잠겨 버린다(실제로는 저장할 수 있어야 함).
  const canActOnRecipe = editing?.id ? can('recipes', 'edit') : can('recipes', 'create');
  // 편집 중(저장 가능한 상태로 열었음)에 권한이 회수되면 true - '처음부터 열람 전용'과 달리 입력은
  // 그대로 두고(복사할 수 있게) 저장 버튼만 숨긴다. hadPermAtOpenRef는 열 때의 권한을 기억해 둔다.
  const [revokedMidEdit, setRevokedMidEdit] = useState(false);
  const hadPermAtOpenRef = useRef(true);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [listLoading, setListLoading] = useState(true);
  const [bomByMaterialId, setBomByMaterialId] = useState({}); // 원료의 하위 구성(BOM) 캐시 - 레시피 화면 환산 표시용
  const [bomDraft, setBomDraft] = useState(null); // { materialId, materialName, rows } - 레시피 화면에서 하위 항목을 만들/고칠 때
  const [bomError, setBomError] = useState('');
  const [bomSaving, setBomSaving] = useState(false);
  const [ratioCandidate, setRatioCandidate] = useState(null); // 메모에서 찾은 액비 후보(처음 불러올 때만 표시, [적용] 전엔 배합을 바꾸지 않음)
  const [blendError, setBlendError] = useState(''); // 총량/액비 재계산 미리보기 오류
  const [blendPreview, setBlendPreview] = useState(null); // { results, polKg, mdiKg } - [재계산 적용] 전까지는 미리보기만
  const editRequestRef = useRef(0);
  const initialRef = useRef(null);

  // 열었을 때는 저장 가능했는데(hadPermAtOpenRef) 그 사이 권한이 회수되면 한 번만 revokedMidEdit를 켠다.
  useEffect(() => {
    if (editing && hadPermAtOpenRef.current && !canActOnRecipe) setRevokedMidEdit(true);
  }, [canActOnRecipe, editing]);

  function load() {
    setListLoading(true);
    api.get(`/recipes${q ? `?q=${encodeURIComponent(q)}` : ''}`).then(setRecipes).catch((e) => setError(e.message)).finally(() => setListLoading(false));
  }
  function loadMaterials() {
    api.get('/materials?order=recent').then(setMaterials).catch(() => {});
  }

  useEffect(() => { load(); }, [q]);
  useEffect(loadMaterials, []);

  // 설정(원료 관리) 등 다른 화면에서 ?open=ID 로 들어오면 해당 레시피를 바로 연다.
  useEffect(() => {
    const openId = searchParams.get('open');
    if (!openId) return;
    openEdit({ id: openId });
    setSearchParams((p) => { p.delete('open'); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const materialByName = useMemo(() => {
    const map = {};
    for (const m of materials) map[m.name.toLowerCase()] = m;
    return map;
  }, [materials]);

  // 원료의 하위 항목 '기준값'(설정 화면에서 관리)을 필요할 때마다 가져와 캐시한다.
  // 레시피에서 바꾸는 값은 이 기준값을 덮어쓰는 레시피 전용 값(subOverrides)이라 다른 레시피에는 영향이 없다.
  function ensureBom(materialId) {
    if (!materialId || materialId in bomByMaterialId) return;
    api.get(`/materials/${materialId}`).then((detail) => {
      setBomByMaterialId((m) => ({ ...m, [materialId]: detail.components || [] }));
    }).catch(() => {});
  }

  // 이 레시피에서 실제로 적용되는 하위 구성 - 레시피 전용 수정값이 있으면 그걸, 없으면 기준값을 쓴다.
  function effectiveBom(materialId) {
    const overrides = editing?.subOverrides || {};
    if (materialId in overrides) return overrides[materialId];
    return bomByMaterialId[materialId];
  }

  function openBomEditor(materialId, materialName) {
    // 버튼이 inert로 막혀 있어도, 혹시 다른 경로로 이 함수가 불려도 한 번 더 막는다(수정 권한 없으면 열람 전용).
    if (!canActOnRecipe) return;
    setBomError('');
    const existing = effectiveBom(materialId) || [];
    const rows = existing.map((c) => ({ material_id: c.component_material_id, name: c.component_name, amount: c.amount, unit: fixedWeightUnit(c.unit) }));
    setBomDraft({ materialId, materialName, rows: rows.concat([emptyBomRow()]), isOverride: materialId in (editing?.subOverrides || {}) });
  }

  function updateBomDraftRow(idx, k, v) {
    setBomDraft((bd) => {
      const rows = [...bd.rows];
      const row = { ...rows[idx], [k]: v };
      if (k === 'name') {
        const match = materialByName[v.trim().toLowerCase()];
        row.material_id = match ? match.id : '';
        row.unit = fixedWeightUnit(match?.unit);
      }
      rows[idx] = row;
      const isLast = idx === rows.length - 1;
      if (isLast && v) rows.push(emptyBomRow());
      return { ...bd, rows };
    });
  }

  function removeBomDraftRow(idx) {
    setBomDraft((bd) => {
      const rows = bd.rows.filter((_, i) => i !== idx);
      return { ...bd, rows: rows.length ? rows : [emptyBomRow()] };
    });
  }

  // componentId를 하위 항목으로 추가하면 parentId로 돌아오는 순환(A->B->A, A->B->C->A ...)이 생기는지
  // 확인한다. 이 레시피에서 바꾼 값이 있으면 그걸 우선 보고, 없으면 기준값을 본다(필요하면 그때 가져온다).
  async function wouldCreateCycle(parentId, componentId, draftComps) {
    const overrides = { ...(editing?.subOverrides || {}) };
    if (draftComps) overrides[parentId] = draftComps;
    const visited = new Set([String(componentId)]);
    let frontier = [componentId];
    while (frontier.length) {
      const next = [];
      for (const node of frontier) {
        let comps = node in overrides ? overrides[node] : bomByMaterialId[node];
        if (comps === undefined) {
          try {
            const detail = await api.get(`/materials/${node}`);
            comps = detail.components || [];
            setBomByMaterialId((m) => ({ ...m, [node]: comps }));
          } catch {
            comps = [];
          }
        }
        for (const c of comps || []) {
          const cid = c.component_material_id;
          if (String(cid) === String(parentId)) return true;
          if (!visited.has(String(cid))) { visited.add(String(cid)); next.push(cid); }
        }
      }
      frontier = next;
    }
    return false;
  }

  // 하위 항목은 반드시 '이미 등록된 원료'만 참조한다 - 여기서 처음 보는 이름을 자동 생성하지 않는다.
  // 서버에 바로 저장하지 않고 이 레시피의 편집 상태(subOverrides)에만 반영한다 - 레시피를 저장할 때
  // 함께 저장되며, 다른 레시피나 원료 기준값에는 영향을 주지 않는다.
  async function saveBomDraft() {
    if (!canActOnRecipe) return; // openBomEditor와 동일하게, 열람 전용 계정은 실제로 반영하지 못하게 한 번 더 막는다.
    const rows = bomDraft.rows.filter((r) => r.name.trim() && r.amount !== '');
    const seen = new Set();
    const dupNames = new Set();
    for (const r of rows) {
      if (!r.material_id) { setBomError(`'${r.name}'은(는) 등록된 원료가 아닙니다. 먼저 원료로 추가한 뒤 선택하세요.`); return; }
      if (String(r.material_id) === String(bomDraft.materialId)) { setBomError('원료가 자기 자신을 하위 항목으로 가질 수 없습니다.'); return; }
      const key = String(r.material_id);
      if (seen.has(key)) dupNames.add(r.name); else seen.add(key);
    }
    if (dupNames.size > 0) {
      setBomError(`같은 하위 원료가 여러 행에 중복 입력되었습니다: ${[...dupNames].join(', ')}. 한 행으로 합치거나 나머지 행을 지우세요.`);
      return;
    }
    const draftComps = rows.map((r) => ({ component_material_id: r.material_id, material_id: r.material_id }));
    for (const r of rows) {
      if (await wouldCreateCycle(bomDraft.materialId, r.material_id, draftComps)) {
        setBomError(`'${r.name}'을(를) 하위 항목으로 추가하면 이 원료로 되돌아오는 순환 구성이 됩니다(예: A→B→A). 다른 원료를 선택하세요.`);
        return;
      }
    }
    setBomSaving(true);
    try {
      const nextComponents = rows.map((r) => ({ id: `${bomDraft.materialId}-${r.material_id}`, component_material_id: r.material_id, component_name: r.name, amount: Number(r.amount), unit: r.unit || 'kg' }));
      setEditing((e) => ({ ...e, subOverrides: { ...(e.subOverrides || {}), [bomDraft.materialId]: nextComponents } }));
      setBomDraft(null);
    } catch (e) {
      setBomError(e.message);
    } finally {
      setBomSaving(false);
    }
  }

  function openNew() {
    editRequestRef.current += 1;
    setError('');
    setSaved(false);
    setRatioCandidate(null);
    setBlendError('');
    setBlendPreview(null);
    hadPermAtOpenRef.current = can('recipes', 'create');
    setRevokedMidEdit(false);
    const form = { ...emptyForm, materials: [emptyRow()] };
    initialRef.current = form;
    setEditing(form);
    setLoadingEdit(false);
  }

  function requestClose() {
    if (isDirty(initialRef.current, editing)) { setConfirmClose(true); return; }
    setEditing(null);
  }

  function toFormMaterials(list) {
    return list.map((m) => ({ material_id: m.material_id, name: m.material_name, amount: m.amount, unit: fixedWeightUnit(m.unit), role: m.role || '', calc_group: m.calc_group || '' }));
  }

  // 처음 불러올 때만 메모에서 액비 후보를 찾아 보여준다 - 기존 액비 값이 있으면 덮어쓰지 않으므로 후보를 보이지 않는다.
  function detectRatioCandidate(detail) {
    const hasExisting = detail.liquid_ratio_mdi !== null && detail.liquid_ratio_mdi !== undefined && detail.liquid_ratio_mdi !== '';
    setRatioCandidate(hasExisting ? null : extractRatioCandidate(detail.note));
  }

  async function openEdit(row) {
    const requestId = ++editRequestRef.current;
    setError('');
    setSaved(false);
    setBlendError('');
    setBlendPreview(null);
    hadPermAtOpenRef.current = can('recipes', 'edit');
    setRevokedMidEdit(false);
    setLoadingEdit(true);
    setEditing(null);
    const detail = await api.get(`/recipes/${row.id}`);
    if (requestId !== editRequestRef.current) return;
    setCaptureContext(detail.name);
    const form = {
      id: detail.id,
      name: detail.name,
      product_type: detail.product_type || '',
      category: detail.category || '',
      target_density: detail.target_density ?? '',
      target_hardness: detail.target_hardness ?? '',
      version_label: detail.version_label || '',
      note: detail.note || '',
      total_weight_kg: detail.total_weight_kg ?? '',
      liquid_ratio_mdi: detail.liquid_ratio_mdi ?? '',
      materials: toFormMaterials(detail.materials).concat([emptyRow()]),
      subOverrides: subOverridesToMap(detail.sub_overrides),
      size_target_s: detail.size_target_s ?? '',
      size_target_ss: detail.size_target_ss ?? '',
      size_target_q: detail.size_target_q ?? '',
      size_target_k_kk: detail.size_target_k_kk ?? '',
    };
    initialRef.current = form;
    setEditing(form);
    setLoadingEdit(false);
    detectRatioCandidate(detail);
    form.materials.forEach((m) => ensureBom(m.material_id));
  }

  async function copyRow(row) {
    const requestId = ++editRequestRef.current;
    setError('');
    setSaved(false);
    setBlendError('');
    setBlendPreview(null);
    setLoadingEdit(true);
    setEditing(null);
    const detail = await api.get(`/recipes/${row.id}`);
    if (requestId !== editRequestRef.current) return;
    setLoadingEdit(false);
    const form = {
      name: `${detail.name} (복사)`,
      product_type: detail.product_type || '',
      category: detail.category || '',
      target_density: detail.target_density ?? '',
      target_hardness: detail.target_hardness ?? '',
      version_label: '',
      note: detail.note || '',
      total_weight_kg: detail.total_weight_kg ?? '',
      liquid_ratio_mdi: detail.liquid_ratio_mdi ?? '',
      materials: toFormMaterials(detail.materials).concat([emptyRow()]),
      subOverrides: subOverridesToMap(detail.sub_overrides),
      size_target_s: detail.size_target_s ?? '',
      size_target_ss: detail.size_target_ss ?? '',
      size_target_q: detail.size_target_q ?? '',
      size_target_k_kk: detail.size_target_k_kk ?? '',
    };
    initialRef.current = form;
    setEditing(form);
    detectRatioCandidate(detail);
    form.materials.forEach((m) => ensureBom(m.material_id));
  }

  function updateField(k, v) { setEditing((e) => ({ ...e, [k]: v })); }

  function updateMaterial(idx, k, v) {
    setBlendPreview(null);
    setBlendError('');
    setEditing((e) => {
      const rows = [...e.materials];
      const row = { ...rows[idx], [k]: v };
      if (k === 'name') {
        const match = materialByName[v.trim().toLowerCase()];
        row.material_id = match ? match.id : '';
        row.unit = fixedWeightUnit(match?.unit);
        if (match && !row.role) row.role = match.default_role || '';
        if (match) ensureBom(match.id);
      }
      rows[idx] = row;
      const isLast = idx === rows.length - 1;
      if (isLast && v) rows.push(emptyRow());
      let next = { ...e, materials: rows };
      // 원료량을 직접 수정하면(배합군이 모두 분류돼 계산 가능할 때만) 총량·계산 액비 표시를 갱신한다.
      // 반대 방향(총량/액비 -> 원료량)은 [재계산 적용]을 눌러야만 반영되므로 여기서는 되돌아가지 않는다.
      if (k === 'amount') {
        const derived = deriveFromMaterials(rows);
        if (derived && !derived.error) {
          next = { ...next, total_weight_kg: derived.totalKg, liquid_ratio_mdi: derived.liquidRatioMdi };
        }
      }
      return next;
    });
  }

  function removeMaterialRow(idx) {
    setEditing((e) => {
      const rows = e.materials.filter((_, i) => i !== idx);
      return { ...e, materials: rows.length ? rows : [emptyRow()] };
    });
  }

  function moveMaterialRow(idx, dir) {
    setEditing((e) => {
      const rows = [...e.materials];
      const target = idx + dir;
      if (target < 0 || target >= rows.length) return e;
      [rows[idx], rows[target]] = [rows[target], rows[idx]];
      return { ...e, materials: rows };
    });
  }

  // 총량/액비 입력은 바로 원료량을 바꾸지 않는다 - [재계산 미리보기]를 눌러야 아래 결과를 보여주고,
  // [재계산 적용]을 눌러야 실제 원료량(editing.materials)에 반영된다(반복 갱신 방지).
  function updateTotalRatio(k, v) {
    setBlendPreview(null);
    setBlendError('');
    setEditing((e) => ({ ...e, [k]: v }));
  }

  function previewBlend() {
    const result = recalcFromTotalRatio(editing.materials, editing.total_weight_kg, editing.liquid_ratio_mdi);
    if (result.error) { setBlendError(result.error); setBlendPreview(null); }
    else { setBlendError(''); setBlendPreview(result); }
  }

  // 미리보기 결과를 실제 원료량에 반영한다(저장 전까지는 이 화면 안에서만 유지되고, [저장]을 눌러야 서버에 반영된다).
  function applyBlendPreview() {
    if (!blendPreview) return;
    setEditing((e) => {
      const rows = e.materials.map((m, idx) => {
        const hit = blendPreview.results.find((r) => r.idx === idx);
        return hit ? { ...m, amount: hit.amount } : m;
      });
      return { ...e, materials: rows };
    });
    setBlendPreview(null);
    setBlendError('');
  }

  // 메모에서 찾은 액비 후보를 적용한다 - 총량이 비어있으면 현재 원료 기준으로 역산해 채운 뒤 바로 재계산해 반영한다.
  function applyRatioCandidate() {
    if (ratioCandidate == null) return;
    const derived = deriveFromMaterials(editing.materials);
    const totalKg = editing.total_weight_kg !== '' ? editing.total_weight_kg : derived?.totalKg;
    if (totalKg === '' || totalKg === undefined || totalKg === null) {
      setBlendError('메모의 액비 후보를 적용하려면 원료 총 중량을 먼저 입력하세요.');
      setEditing((e) => ({ ...e, liquid_ratio_mdi: ratioCandidate }));
      setRatioCandidate(null);
      return;
    }
    const result = recalcFromTotalRatio(editing.materials, totalKg, ratioCandidate);
    setRatioCandidate(null);
    if (result.error) {
      setBlendError(result.error);
      setEditing((e) => ({ ...e, total_weight_kg: totalKg, liquid_ratio_mdi: ratioCandidate }));
      return;
    }
    setEditing((e) => {
      const rows = e.materials.map((m, idx) => {
        const hit = result.results.find((r) => r.idx === idx);
        return hit ? { ...m, amount: hit.amount } : m;
      });
      return { ...e, total_weight_kg: totalKg, liquid_ratio_mdi: ratioCandidate, materials: rows };
    });
    setBlendError('');
  }

  const amountErrors = useMemo(() => {
    if (!editing) return {};
    const errs = {};
    editing.materials.forEach((m, idx) => {
      if (!m.name.trim()) return;
      const err = validateAmount(m.amount);
      if (err) errs[idx] = err;
    });
    return errs;
  }, [editing]);

  // 오류가 있는 행(예: 음수)은 총량에서 제외한다 - 저장은 어차피 막히지만, 합계가 잘못된 값을 그대로
  // 보여주면(-1kg가 합산되는 등) 오해를 준다.
  const totalLines = useMemo(() => {
    if (!editing) return [];
    return sumByUnit(editing.materials.filter((m, idx) => m.name.trim() && m.amount !== '' && !amountErrors[idx]));
  }, [editing, amountErrors]);

  // 기준값 위에 이 레시피에서 바꾼 값(subOverrides)을 덮어쓴, 지금 레시피에 실제로 적용되는 하위 구성 맵.
  const effectiveBomMap = useMemo(() => ({ ...bomByMaterialId, ...(editing?.subOverrides || {}) }), [bomByMaterialId, editing?.subOverrides]);

  // 하위 구성이 등록된 원료는 그 하위 원료로 풀어서 합산한 '원자재 환산 총계'.
  const { rows: rawTotals, errors: rawTotalErrors } = useMemo(() => {
    if (!editing) return { rows: [], errors: [] };
    return computeRawTotals(editing.materials.filter((m, idx) => m.name.trim() && m.amount !== '' && !amountErrors[idx]), effectiveBomMap);
  }, [editing, amountErrors, effectiveBomMap]);

  const densityError = editing ? validateField('recipe.target_density', editing.target_density) : null;
  const hardnessError = editing ? validateField('recipe.target_hardness', editing.target_hardness) : null;
  const totalWeightError = editing && editing.total_weight_kg !== '' && editing.total_weight_kg !== null
    ? (Number.isFinite(Number(editing.total_weight_kg)) && Number(editing.total_weight_kg) > 0 ? null : '원료 총 중량은 0보다 큰 값이어야 합니다.')
    : null;
  const ratioError = editing && editing.liquid_ratio_mdi !== '' && editing.liquid_ratio_mdi !== null
    ? (Number.isFinite(Number(editing.liquid_ratio_mdi)) && Number(editing.liquid_ratio_mdi) >= 0 ? null : '액비 값을 올바르게 입력하세요.')
    : null;
  // 사이즈별 목표 총 원료량(POL+MDI, kg) - 미등록(빈칸)은 허용하고, 입력하면 양수만 허용한다.
  const sizeTargetErrors = editing ? Object.fromEntries(SIZE_TARGET_FIELDS.map(({ key, label }) => {
    const v = editing[key];
    if (v === '' || v === null || v === undefined) return [key, null];
    const err = Number.isFinite(Number(v)) && Number(v) > 0 ? null : `${label} 목표 총량은 0보다 큰 값이어야 합니다.`;
    return [key, err];
  }).filter(([, err]) => err)) : {};
  const hasSizeTargetError = Object.keys(sizeTargetErrors).length > 0;

  async function save() {
    if (!canActOnRecipe) return; // 저장 버튼이 사라져도, 어떤 경로로든 호출되면 한 번 더 막는다.
    setError('');
    setSaved(false);
    if (!editing.product_type.trim()) { setError('제품구분을 입력하세요.'); return; }
    if (densityError || hardnessError) { setError('목표 밀도/경도 값을 확인하세요.'); return; }
    if (totalWeightError || ratioError) { setError('원료 총 중량/액비 값을 확인하세요.'); return; }
    if (hasSizeTargetError) { setError('사이즈별 목표 총량 값을 확인하세요.'); return; }
    if (Object.keys(amountErrors).length > 0) { setError('투입량 값을 확인하세요.'); return; }
    const payload = {
      ...editing,
      name: buildRecipeName(editing),
      target_density: editing.target_density === '' ? null : Number(editing.target_density),
      target_hardness: editing.target_hardness === '' ? null : Number(editing.target_hardness),
      total_weight_kg: editing.total_weight_kg === '' ? null : Number(editing.total_weight_kg),
      liquid_ratio_mdi: editing.liquid_ratio_mdi === '' ? null : Number(editing.liquid_ratio_mdi),
      size_target_s: editing.size_target_s === '' ? null : Number(editing.size_target_s),
      size_target_ss: editing.size_target_ss === '' ? null : Number(editing.size_target_ss),
      size_target_q: editing.size_target_q === '' ? null : Number(editing.size_target_q),
      size_target_k_kk: editing.size_target_k_kk === '' ? null : Number(editing.size_target_k_kk),
      materials: editing.materials
        .filter((m) => m.name.trim() && m.amount !== '')
        .map((m) => ({
          material_id: m.material_id || undefined, material_name: m.name.trim(), amount: Number(m.amount),
          unit: m.unit || 'kg', role: m.role || undefined, calc_group: m.calc_group || undefined,
        })),
      sub_overrides: Object.entries(editing.subOverrides || {}).map(([material_id, components]) => ({
        material_id: Number(material_id),
        components: components.map((c) => ({ material_id: c.component_material_id, amount: c.amount, unit: c.unit || 'kg' })),
      })),
    };
    delete payload.subOverrides;
    setSaving(true);
    try {
      if (editing.id) await api.put(`/recipes/${editing.id}`, payload);
      else await api.post('/recipes', payload);
      setEditing(null);
      setError('');
      setSaved(true);
      load();
      loadMaterials();
    } catch (e) {
      setError(e.message);
      setSaved(false);
    } finally {
      setSaving(false);
    }
  }

  async function requestRemove(row) {
    let message = `'${row.name}' 레시피를 비활성화할까요? 사용중지된 레시피는 설정에서 다시 켤 수 있습니다(복구 가능).`;
    try {
      const impact = await api.get(`/recipes/${row.id}/impact`);
      if (impact.production_count > 0) message = `'${row.name}' 레시피를 사용한 생산기록이 ${impact.production_count}건 있습니다. 비활성화해도 과거 기록은 그대로 유지되며, 언제든 다시 켤 수 있습니다. 계속할까요?`;
    } catch {}
    setConfirmDelete({ row, message });
  }

  async function doRemove() {
    const { row } = confirmDelete;
    setConfirmDelete(null);
    await api.del(`/recipes/${row.id}`);
    load();
  }

  const columns = [
    { key: 'name', label: '레시피명' },
    { key: 'product_type', label: '제품구분' },
    { key: 'category', label: '구분' },
    { key: 'target_density', label: '목표밀도' },
    { key: 'target_hardness', label: '목표경도' },
    { key: 'actions', label: '', render: (r) => (
      <span style={{ display: 'flex', gap: 6 }}>
        {can('recipes', 'create') && <button className="btn-ghost" onClick={(e) => { e.stopPropagation(); copyRow(r); }}>복사</button>}
        <PermissionButton pageKey="recipes" action="edit" className="btn-ghost" onClick={(e) => { e.stopPropagation(); openEdit(r); }}>수정</PermissionButton>
        <PermissionButton pageKey="recipes" action="delete" className="btn-danger" onClick={(e) => { e.stopPropagation(); requestRemove(r); }}>삭제</PermissionButton>
      </span>
    ) },
  ];

  return (
    <div>
      <div className="page-header">
        <h1>레시피</h1>
        <p>배합 레시피를 등록하고 관리하세요. 배합량은 대외비이며 앱에서만 조회됩니다.</p>
      </div>
      {error && <div className="error-text">{error}</div>}
      {saved && !error && <p className="hint-text" style={{ color: 'var(--ok)' }}>저장되었습니다.</p>}
      <div className="toolbar">
        <input placeholder="레시피명 검색" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="spacer" />
        <PermissionButton id="recipes-new-btn" pageKey="recipes" action="create" onClick={openNew}>+ 새 레시피</PermissionButton>
      </div>
      <div className="card">
        {listLoading ? <p className="empty">불러오는 중…</p> : (
          <ResponsiveTable
            columns={columns} rows={recipes} rowKey={(r) => r.id} onRowClick={openEdit}
            emptyText="아직 레시피가 없습니다. 위 [+ 새 레시피] 버튼으로 첫 레시피를 등록하세요."
          />
        )}
      </div>

      {loadingEdit && !editing && (
        <div className="modal-backdrop"><div className="modal"><p className="empty">불러오는 중…</p></div></div>
      )}

      {editing && (
        <div className="modal-backdrop" onClick={requestClose}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{!canActOnRecipe ? '레시피 상세' : editing.id ? '레시피 수정' : '새 레시피'}</h2>
            {revokedMidEdit ? (
              <p className="hint-text" style={{ color: 'var(--danger)', marginTop: -6 }}>
                편집 중 권한이 회수되어 더 이상 저장할 수 없습니다. 입력한 내용은 지워지지 않았으니 필요하면 복사해 두세요.
              </p>
            ) : !canActOnRecipe && (
              <p className="hint-text" style={{ color: 'var(--danger)', marginTop: -6 }}>열람 전용입니다 - 수정 권한이 없어 읽기만 가능합니다.</p>
            )}
            {/* pointer-events만으로는 Tab+Enter/Space 같은 키보드 조작으로 내부 버튼(하위 항목 편집 등)이
                그대로 실행될 수 있었다 - inert를 추가해 포커스·키보드 입력까지 이 영역 전체를 막는다.
                단, 편집 중 권한이 회수된 경우(revokedMidEdit)는 입력을 복사할 수 있어야 하므로 잠그지
                않는다(저장 버튼만 사라지고, save()/하위 편집 함수들이 한 번 더 막아 실제 반영은 안 됨). */}
            <div
              style={!canActOnRecipe && !revokedMidEdit ? { pointerEvents: 'none', opacity: 0.85 } : undefined}
              inert={!canActOnRecipe && !revokedMidEdit ? '' : undefined}
            >
            <div className="grid grid-2">
              <div className="field">
                <label>제품구분</label>
                <input value={editing.product_type} onChange={(e) => updateField('product_type', e.target.value)} />
              </div>
              <div className="field">
                <label>구분(여름/겨울/연습용/테스트 등)</label>
                <input list="recipe-category-options" value={editing.category} onChange={(e) => updateField('category', e.target.value)} />
                <datalist id="recipe-category-options">
                  {['여름', '겨울', '연습용', '테스트'].map((c) => <option key={c} value={c} />)}
                </datalist>
              </div>
              <div className="field" style={{ gridColumn: '1 / -1' }}>
                <label>레시피명 (자동: 제품구분_구분_버전)</label>
                <div style={{ fontSize: 14, fontWeight: 600, padding: '8px 2px' }}>{buildRecipeName(editing) || '제품구분을 입력하면 자동으로 만들어집니다'}</div>
              </div>
              <div className="field">
                <label>버전</label>
                <input value={editing.version_label} onChange={(e) => updateField('version_label', e.target.value)} />
              </div>
              <div className="field">
                <label>목표 밀도</label>
                <input type="number" step="any" value={editing.target_density} onChange={(e) => updateField('target_density', e.target.value)} style={densityError ? { borderColor: 'var(--danger)' } : undefined} />
                {densityError && <div className="error-text" style={{ marginTop: 2 }}>{densityError}</div>}
              </div>
              <div className="field">
                <label>목표 경도</label>
                <input type="number" step="any" value={editing.target_hardness} onChange={(e) => updateField('target_hardness', e.target.value)} style={hardnessError ? { borderColor: 'var(--danger)' } : undefined} />
                {hardnessError && <div className="error-text" style={{ marginTop: 2 }}>{hardnessError}</div>}
              </div>
            </div>
            <div className="field">
              <label>메모</label>
              <textarea rows={2} value={editing.note} onChange={(e) => updateField('note', e.target.value)} />
            </div>

            <div className="section-title">사이즈별 목표 총 원료량(POL+MDI, kg)</div>
            <p className="hint-text" style={{ marginTop: -4 }}>
              [블럭 배합 계산]에서 이 레시피를 고르면 자동으로 채워집니다. 미등록(빈칸)인 사이즈는 0으로 계산하지 않고 그대로 빈칸으로 둡니다.
              K·KK는 별도 입력 없이 K/KK 하나로만 관리합니다.
            </p>
            <div className="grid grid-3" style={{ marginBottom: 12 }}>
              {SIZE_TARGET_FIELDS.map(({ key, label }) => (
                <div className="field" key={key}>
                  <label>{label}</label>
                  <input
                    type="number" step="any" value={editing[key]} onChange={(e) => updateField(key, e.target.value)}
                    style={sizeTargetErrors[key] ? { borderColor: 'var(--danger)' } : undefined}
                  />
                  {sizeTargetErrors[key] && <div className="error-text" style={{ marginTop: 2 }}>{sizeTargetErrors[key]}</div>}
                </div>
              ))}
            </div>

            {ratioCandidate != null && (
              <div className="card" style={{ marginBottom: 12, background: 'var(--primary-light, #eef5ff)' }}>
                <span>메모에서 액비 후보를 찾았습니다: POL 100 : MDI {ratioCandidate}</span>
                <button className="btn-primary" style={{ marginLeft: 10, padding: '4px 10px' }} onClick={applyRatioCandidate}>적용</button>
                <button className="btn-ghost" style={{ padding: '4px 10px' }} onClick={() => setRatioCandidate(null)}>무시</button>
              </div>
            )}

            <div className="card" style={{ marginBottom: 12 }}>
              <div className="section-title" style={{ marginTop: 0, fontSize: 13 }}>총량·액비로 배합 변경</div>
              <p className="hint-text" style={{ marginTop: -4 }}>
                원료 총 중량과 액비를 입력하고 [재계산 미리보기]를 누르면 아래 결과를 보여줍니다. [재계산 적용]을 눌러야 원료 투입량에 반영되고,
                각 배합군(POL/MDI) 내부의 원료 비율은 그대로 유지됩니다.
              </p>
              <div className="grid grid-2">
                <div className="field">
                  <label>원료 총 중량(kg)</label>
                  <input type="number" step={WEIGHT_STEP} value={editing.total_weight_kg} onChange={(e) => updateTotalRatio('total_weight_kg', e.target.value)} style={totalWeightError ? { borderColor: 'var(--danger)' } : undefined} />
                  {totalWeightError && <div className="error-text" style={{ marginTop: 2 }}>{totalWeightError}</div>}
                </div>
                <div className="field">
                  <label>액비: POL 100 : MDI</label>
                  <input type="number" step="any" value={editing.liquid_ratio_mdi} onChange={(e) => updateTotalRatio('liquid_ratio_mdi', e.target.value)} style={ratioError ? { borderColor: 'var(--danger)' } : undefined} />
                  {ratioError && <div className="error-text" style={{ marginTop: 2 }}>{ratioError}</div>}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button className="btn-ghost" onClick={previewBlend} disabled={!editing.total_weight_kg || totalWeightError || ratioError}>재계산 미리보기</button>
                <button className="btn-primary" onClick={applyBlendPreview} disabled={!blendPreview}>재계산 적용</button>
              </div>
              {blendError && <div className="error-text" style={{ marginTop: 6 }}>{blendError}</div>}
              {blendPreview && !blendError && (
                <div style={{ marginTop: 8, fontSize: 13 }}>
                  <div>미리보기: POL {formatKg(blendPreview.polKg)} / MDI {formatKg(blendPreview.mdiKg)}</div>
                  {blendPreview.results.map((r) => (
                    <div className="detail-kv-row" key={r.idx}>
                      <span className="k">{editing.materials[r.idx]?.name}</span>
                      <span>{formatKg(editing.materials[r.idx]?.amount)} → {formatKg(r.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <label>배합 구성 (원료 선택 또는 직접입력 / 투입량(kg 고정, 0.0001kg 단위) — 역할은 [설정 &gt; 원료 관리]에서 지정)</label>
            <datalist id="material-options">
              {materials.map((m) => <option key={m.id} value={m.name} />)}
            </datalist>
            {editing.materials.map((m, idx) => (
              <div key={idx}>
                <div className="material-row">
                  <input list="material-options" placeholder="원료명" value={m.name} onChange={(e) => updateMaterial(idx, 'name', e.target.value)} />
                  <input
                    type="number" step={WEIGHT_STEP} placeholder="투입량" value={m.amount}
                    onChange={(e) => updateMaterial(idx, 'amount', e.target.value)}
                    style={amountErrors[idx] ? { borderColor: 'var(--danger)' } : undefined}
                  />
                  {isNonMassUnit(m.unit) ? (
                    <span style={{ fontSize: 12, color: 'var(--danger)', minWidth: 70 }} title="질량 단위가 아니어서 kg로 표시/계산할 수 없습니다">{m.unit} ⚠</span>
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--text-muted)', minWidth: 30 }}>kg</span>
                  )}
                  <span style={{ fontSize: 13, color: 'var(--text-muted)', minWidth: 80, alignSelf: 'center' }}>{m.role || '역할 미설정'}</span>
                  {m.material_id && m.name.trim() && !groupOfMaterial(m) && (
                    <select
                      aria-label={`배합군 선택 ${idx + 1}`}
                      value={m.calc_group || ''}
                      onChange={(e) => updateMaterial(idx, 'calc_group', e.target.value)}
                      style={{ maxWidth: 100 }}
                      title="총량/액비 계산에만 쓰는 이 레시피 전용 배합군 (원료 관리 설정은 바뀌지 않음)"
                    >
                      <option value="">배합군?</option>
                      <option value="pol">POL군</option>
                      <option value="mdi">MDI군</option>
                    </select>
                  )}
                  <button className="btn-ghost" onClick={() => moveMaterialRow(idx, -1)} disabled={idx === 0}>↑</button>
                  <button className="btn-ghost" onClick={() => moveMaterialRow(idx, 1)} disabled={idx === editing.materials.length - 1}>↓</button>
                  <button className="btn-danger" onClick={() => removeMaterialRow(idx)}>x</button>
                </div>
                {amountErrors[idx] && <div className="error-text" style={{ marginTop: -4 }}>{amountErrors[idx]}</div>}
                {m.material_id && (
                  <div style={{ margin: '-4px 0 8px 2px' }}>
                    <button className="btn-ghost" style={{ padding: '2px 8px', fontSize: 12 }} onClick={() => openBomEditor(m.material_id, m.name)}>
                      하위 항목 {effectiveBomMap[m.material_id]?.length > 0 ? '편집' : '만들기'}
                    </button>
                    {m.material_id in (editing.subOverrides || {}) && (
                      <span className="badge" style={{ marginLeft: 6 }}>이 레시피에서 수정됨</span>
                    )}
                    {effectiveBomMap[m.material_id]?.length > 0 && m.amount !== '' && !Number.isNaN(Number(m.amount)) && (() => {
                      const { rows: scaledRows, error: scaleError } = scaleComponents(effectiveBomMap[m.material_id], Number(m.amount), m.unit);
                      // 원료 기준값 대비 이 레시피에서 바꾼 개별 하위 항목만 명칭·중량을 강조한다.
                      const compChangedKeys = changedComponentKeys(bomByMaterialId[m.material_id], effectiveBomMap[m.material_id]);
                      return (
                        <details style={{ display: 'inline-block', marginLeft: 8 }}>
                          <summary style={{ fontSize: 12, color: 'var(--primary-dark)', cursor: 'pointer', display: 'inline' }}>하위 구성 보기 (사용량 비례 환산)</summary>
                          <div style={{ marginTop: 4 }}>
                            {scaleError ? (
                              <div className="error-text">{scaleError}</div>
                            ) : (
                              scaledRows.map((c) => {
                                const compChanged = compChangedKeys.has(String(c.component_material_id ?? c.material_id));
                                const rawDisplay = isNonMassUnit(c.unit) ? `${c.amount} ${c.unit}` : formatKg(c.amount);
                                const calcDisplay = isNonMassUnit(c.scaledUnit) ? `${c.scaledAmount} ${c.scaledUnit}` : formatKg(c.scaledAmount);
                                return (
                                  <div key={c.id} className="detail-kv-row">
                                    <span className={compChanged ? 'k diff-changed' : 'k'}>{c.component_name}</span>
                                    <span className={compChanged ? 'diff-changed' : undefined}>({rawDisplay}) {calcDisplay}</span>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </details>
                      );
                    })()}
                  </div>
                )}
              </div>
            ))}
            <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>목록에 없는 원료명을 입력하면 저장 시 원료 목록에 자동으로 등록됩니다.</p>
            <div style={{ textAlign: 'right', fontSize: 13, color: Object.keys(amountErrors).length ? 'var(--danger)' : 'var(--text-muted)', marginBottom: 12 }}>
              {Object.keys(amountErrors).length ? '총량: 입력값 확인 필요 (오류 있는 원료 제외)' : `총량: ${totalLines.length ? totalLines.join(' + ') : '0'}`}
            </div>

            {editing.materials.some((m) => m.material_id && effectiveBomMap[m.material_id]?.length > 0) && (
              <div className="card" style={{ marginBottom: 12 }}>
                <div className="section-title" style={{ marginTop: 0, fontSize: 13 }}>원자재 환산 총계 (하위 구성 반영)</div>
                <p className="hint-text" style={{ marginTop: -4 }}>하위 구성이 등록된 원료는 그 하위 원료로 풀어서 합산한 값입니다. 질량·부피 단위는 통일해서 합산합니다.</p>
                {rawTotalErrors.map((msg, i) => <div className="error-text" key={i}>{msg}</div>)}
                {rawTotals.map((t) => (
                  <div className="detail-kv-row" key={`${t.name}__${t.unit || ''}`}>
                    <span className="k">{t.name}</span>
                    <span>{isNonMassUnit(t.unit) ? `${t.amount} ${t.unit}` : formatKg(t.amount)}</span>
                  </div>
                ))}
              </div>
            )}
            </div>

            <div className="modal-actions sticky">
              <button className="btn-ghost" onClick={requestClose} disabled={saving}>{canActOnRecipe ? '취소' : '닫기'}</button>
              {canActOnRecipe && <button className="btn-primary" onClick={save} disabled={saving}>{saving ? '저장 중…' : '저장'}</button>}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmClose}
        title="작성 중인 내용이 있습니다"
        message="변경한 내용이 저장되지 않았습니다. 계속 작성하시겠습니까?"
        onContinue={() => setConfirmClose(false)}
        onDiscard={() => { setConfirmClose(false); setEditing(null); }}
      />
      <ConfirmDialog
        open={!!confirmDelete}
        title="레시피 비활성화"
        message={confirmDelete?.message || ''}
        continueLabel="취소" discardLabel="비활성화"
        onContinue={() => setConfirmDelete(null)}
        onDiscard={doRemove}
      />

      {bomDraft && (
        <div className="modal-backdrop" onClick={() => setBomDraft(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{bomDraft.materialName} 하위 항목</h2>
            <p className="hint-text">
              여기서 바꾼 값은 <b>이 레시피에만</b> 적용됩니다. 다른 레시피와 설정의 하위 항목 기준값은 바뀌지 않습니다.
              기준값을 바꾸려면 설정 &gt; 원료 관리의 [하위 기준값]에서 수정하세요. 레시피를 저장해야 반영됩니다.
            </p>
            {bomError && <div className="error-text">{bomError}</div>}
            <datalist id="bom-draft-options">
              {materials.filter((mm) => mm.id !== bomDraft.materialId).map((mm) => <option key={mm.id} value={mm.name} />)}
            </datalist>
            {bomDraft.rows.map((r, idx) => (
              <div className="material-row" key={idx}>
                <input list="bom-draft-options" placeholder="하위 원료명" aria-label={`하위 원료명 ${idx + 1}`} value={r.name} onChange={(e) => updateBomDraftRow(idx, 'name', e.target.value)} />
                <input type="number" step={WEIGHT_STEP} placeholder="투입량" aria-label={`하위 투입량 ${idx + 1}`} value={r.amount} onChange={(e) => updateBomDraftRow(idx, 'amount', e.target.value)} />
                {isNonMassUnit(r.unit) ? (
                  <span style={{ fontSize: 12, color: 'var(--danger)', minWidth: 60 }}>{r.unit} ⚠</span>
                ) : (
                  <span style={{ fontSize: 13, color: 'var(--text-muted)', minWidth: 30 }}>kg</span>
                )}
                <button className="btn-danger" onClick={() => removeBomDraftRow(idx)}>x</button>
              </div>
            ))}
            <div className="modal-actions">
              {bomDraft.isOverride && (
                <button
                  className="btn-ghost"
                  onClick={() => {
                    setEditing((e) => {
                      const next = { ...(e.subOverrides || {}) };
                      delete next[bomDraft.materialId];
                      return { ...e, subOverrides: next };
                    });
                    setBomDraft(null);
                  }}
                >
                  기준값으로 되돌리기
                </button>
              )}
              <button className="btn-ghost" onClick={() => setBomDraft(null)} disabled={bomSaving}>닫기</button>
              <button className="btn-primary" onClick={saveBomDraft} disabled={bomSaving}>{bomSaving ? '저장 중…' : '저장'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
