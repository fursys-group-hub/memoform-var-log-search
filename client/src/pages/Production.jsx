import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { isDirty } from '../lib/dirty.js';
import { sumByUnit, validateAmount, formatKg, fixedWeightUnit, isNonMassUnit, WEIGHT_STEP, toggleSign } from '../lib/units.js';
import { polyolMdiMismatch, computeLiquidRatioValue, sumByRole, POLYOL_ROLES, MDI_ROLES } from '../lib/foam.js';
import { computeRawTotalsDetailed } from '../lib/bom.js';
import { recalcFromTotalRatio, referenceTotals, scaleReference } from '../lib/blend.js';
import { validateNumber } from '../../../shared/validation.js';
import { todayLocal, daysAgoLocal, nowLocalTimeString } from '../lib/date.js';
import { formatKstDisplay } from '../lib/kstDate.js';
import { markSearchInactive } from '../lib/searchContext.js';
import { useAuth } from '../lib/authContext.jsx';
import { PermissionButton } from '../components/PermissionGate.jsx';
import { setCaptureContext } from '../lib/captureWatch.js';
import { RecordDetailView } from './RecordDetail.jsx';
import { diffMaterials, diffVariables, subComponentsChanged, changedComponentKeys, materialChangeKey, hasBaseline } from '../lib/baselineDiff.js';
import { useIsMobile } from '../lib/useIsMobile.js';

// 원료 합계로 일관되게 계산하는 변수(Polyol/MDI/액비) - 기본은 역할 지정 원료 합계를 그대로 쓰고,
// 직접 입력은 '예외 수정'에서만 허용한다(중복 입력으로 생기는 불일치를 막기 위함. 검색·배합계산도 이 값을 그대로 쓴다).
const COMPUTED_VAR_KEYS = ['polyol_kg', 'mdi_kg', 'liquid_ratio'];
// 원료온도는 MDI온도·POL온도로 대체되어 신규 생산 입력에서 더 이상 받지 않는다(중복 입력 제거).
// 과거에 이미 저장된 값은 이력 상세에서 그대로 보존되며, 이 화면에서는 입력란·검증 대상에서만 뺀다.
const HIDDEN_VAR_KEYS = ['material_temp_c'];
// 실내온도·습도(room_temp_c/humidity_pct)는 '현장 측정값'(외부 날씨 참고값/현장 입력 전환) 입력란과 같은 측정값이다 -
// 같은 값을 두 군데 입력하지 않도록 생산조건 목록에는 별도로 보여주지 않고, 현장 측정값 입력란의 값을 그대로 저장한다.
const MERGED_OUTDOOR_VAR_KEYS = ['room_temp_c', 'humidity_pct'];

const emptyRow = () => ({ material_id: '', name: '', amount: '', unit: 'kg', role: '' });
const emptyBomRow = () => ({ material_id: '', name: '', amount: '', unit: 'kg' });
// planPending: 레시피/확정 계산에서 가져온 '계획값'이 아직 실제 투입량으로 확인/수정되지 않은 상태.
// true인 동안은 저장을 막는다 - [계획대로 투입 확인]을 누르거나 투입량을 직접 고치면 풀린다.
const emptyForm = {
  production_date: todayLocal(), production_time: nowLocalTimeString(), product_type: '', recipe_id: '', size: '', lot: '', specimen_no: '', worker: '', note: '',
  variables: {}, materials: [emptyRow()], subOverrides: {}, baseline: null, varOverrides: {}, planPending: false, calcSourceLabel: null,
  outdoor_temp_c: '', outdoor_humidity_pct: '', outdoor_temp_source: null, outdoor_humidity_source: null, weather_meta: null,
};
// 서버의 [{ material_id, components }] 형태를 화면에서 다루기 쉬운 { [material_id]: components } 맵으로.
function subOverridesToMap(list) {
  return Object.fromEntries((list || []).map((o) => [o.material_id, o.components || []]));
}

function toFormMaterials(list) {
  return (list || []).map((m) => ({ material_id: m.material_id, name: m.material_name, amount: m.amount, unit: fixedWeightUnit(m.unit), role: m.role || '' }));
}

// 'YYYY-MM-DD' -> 'YYMMDD'. 발포일과 시편번호(YYMMDD_순번)의 날짜 부분이 일치하는지 화면에서만 비교한다.
function toYymmdd(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
  return m ? m[1].slice(2) + m[2] + m[3] : null;
}

export default function Production() {
  const { user, can } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const [weatherOpen, setWeatherOpen] = useState(() => !isMobile); // 날씨·참고정보 - 모바일은 기본 접기, PC는 항상 펼침
  const [records, setRecords] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [recipesError, setRecipesError] = useState(''); // 레시피 선택 목록을 못 불러온 사유(권한 부족 등) - 빈 목록으로만 보이지 않게 안내한다.
  const [materials, setMaterials] = useState([]);
  const [varDefs, setVarDefs] = useState([]);
  const [editing, setEditing] = useState(null);
  // 새 기록은 '기록' 권한, 기존 기록 수정은 '수정' 권한 - 지금 열려 있는 폼이 어느 쪽인지에 맞춰 검사한다.
  const canActOnProduction = editing?.id ? can('production', 'edit') : can('production', 'create');
  // 편집 중에 권한이 회수되면 true - 입력은 지우지 않고(복사할 수 있게) 저장 버튼만 숨긴다.
  const [revokedMidEdit, setRevokedMidEdit] = useState(false);
  const hadPermAtOpenRef = useRef(true);
  useEffect(() => {
    if (editing && hadPermAtOpenRef.current && !canActOnProduction) setRevokedMidEdit(true);
  }, [canActOnProduction, editing]);
  const [revisions, setRevisions] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [filters, setFilters] = useState({ from: '', to: '', product_type: '', q: '' });
  const [period, setPeriod] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [blockedDelete, setBlockedDelete] = useState(null); // 연결된 품질검사/불량대응 때문에 삭제가 막힌 경우 안내
  const [listLoading, setListLoading] = useState(true);
  const [confirmReplaceMaterials, setConfirmReplaceMaterials] = useState(false);
  const [pendingRecipeId, setPendingRecipeId] = useState(null);
  const [bomByMaterialId, setBomByMaterialId] = useState({}); // 원료 하위 항목 기준값 캐시
  const [recipeSubOverrides, setRecipeSubOverrides] = useState({}); // 선택한 레시피의 하위 항목 수정값
  const [bomDraft, setBomDraft] = useState(null); // { materialId, materialName, rows, isOverride }
  const [bomError, setBomError] = useState('');
  const [bomSaving, setBomSaving] = useState(false);
  // 액비 변경하기 - 총량은 그대로 두고 액비(POL 100:MDI R)만 바꿔 POL·MDI 그룹별 원료를 비례 재분배한다.
  const [ratioChange, setRatioChange] = useState(null); // { totalKg, originalRatio, originalPolKg, originalMdiKg, newRatio, error }
  const [confirmRatioOverwrite, setConfirmRatioOverwrite] = useState(false);
  const [detailId, setDetailId] = useState(null); // 목록에서 행 클릭 또는 저장 직후 상세보기 팝업(기존 상세 화면 내용 재사용)
  const [dashboardStats, setDashboardStats] = useState(null); // 대시보드·생산기록 통합 화면 상단 요약 카드
  const editRequestRef = useRef(0);
  const initialRef = useRef(null);
  const modalRef = useRef(null);
  const planPendingCardRef = useRef(null);
  const [planWarnActive, setPlanWarnActive] = useState(false); // 저장 시도했는데 투입 미확인(planPending) 상태였음 - 버튼 영역에 경고 표시
  const [requiredFieldsAttempted, setRequiredFieldsAttempted] = useState(false); // 제품구분·기록자·원료 필수값 누락으로 저장이 막혔음
  // 외부 날씨 참고값 - 발포 날짜·시각이 '바뀔 때만' 다시 조회한다(기록을 열기만 했을 때는 조회하지 않음).
  // 늦게 도착한 응답이 그 사이 더 최신 조회·수동 수정을 덮어쓰지 않도록 요청 순번으로 막는다.
  const weatherRequestRef = useRef(0);
  const lastWeatherKeyRef = useRef(null); // 마지막으로 조회(또는 '조회 안 함'으로 확정)한 날짜|시각
  const weatherDebounceRef = useRef(null); // 입력 중 반복 호출을 줄이기 위한 디바운스 타이머(최종 변경은 반드시 실행됨)
  const [weatherState, setWeatherState] = useState({ loading: false, pending: false, error: '', available: null, message: '' });
  const [confirmWeatherReapply, setConfirmWeatherReapply] = useState(false);

  function load() {
    setListLoading(true);
    const params = new URLSearchParams();
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    if (filters.product_type) params.set('product_type', filters.product_type);
    if (filters.q) params.set('q', filters.q);
    api.get(`/production?${params.toString()}`).then(setRecords).catch((e) => setError(e.message)).finally(() => setListLoading(false));
  }

  function applyPeriod(p) {
    setPeriod(p);
    if (p === '') { setFilters((f) => ({ ...f, from: '', to: '' })); return; }
    const toStr = todayLocal();
    let fromStr = toStr;
    if (p === '7d') fromStr = daysAgoLocal(7);
    if (p === '30d') fromStr = daysAgoLocal(30);
    setFilters((f) => ({ ...f, from: fromStr, to: toStr }));
  }

  // 성공한 저장/수정/삭제 뒤에만 다시 불러온다(실패한 요청은 집계에 영향 없음) - 항상 서버 값을 그대로
  // 덮어써서 조회하므로, 중복 호출돼도 두 번 늘거나 줄지 않는다(로컬에서 +1/-1 하지 않음).
  function loadDashboard() {
    api.get(`/dashboard?today=${todayLocal()}`).then(setDashboardStats).catch(() => {});
  }

  useEffect(() => { load(); }, [filters]);
  useEffect(() => {
    api.get('/recipes').then(setRecipes).catch((e) => setRecipesError(e.message));
    api.get('/settings/similarity').then(setVarDefs).catch(() => {});
    api.get('/materials?order=recent').then(setMaterials).catch(() => {});
    loadDashboard(); // 대시보드·생산기록 통합 화면 상단 요약
  }, []);

  // 검색 상세보기 등 다른 화면에서 ?open=ID 로 들어오면 해당 기록을 바로 연다.
  useEffect(() => {
    const openId = searchParams.get('open');
    if (!openId) return;
    openEdit({ id: openId });
    setSearchParams((p) => { p.delete('open'); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // [블럭 배합 계산]에서 '계산 확정' 후 [이 사이즈로 생산 시작]을 누르면 ?fromCalc=확정ID&size=사이즈 로 들어온다.
  useEffect(() => {
    const calcId = searchParams.get('fromCalc');
    const size = searchParams.get('size');
    if (!calcId || !size) return;
    startFromConfirmedCalc(calcId, size);
    setSearchParams((p) => { p.delete('fromCalc'); p.delete('size'); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // [배합표] 상세 팝업의 '테스트 발포 기록' - router state로 { product_key, season, recipe_id, totalKg }를 받아
  // 레시피의 시험용 기준 배합(블럭 사이즈 배합이 아님)을 테스트 총량으로 환산해 계획값을 채운다.
  useEffect(() => {
    const testStart = location.state?.testStart;
    if (!testStart) return;
    startFromTestStart(testStart);
    navigate(location.pathname, { replace: true, state: {} }); // 새로고침해도 다시 시작하지 않도록 비운다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const materialByName = useMemo(() => {
    const map = {};
    for (const m of materials) map[m.name.toLowerCase()] = m;
    return map;
  }, [materials]);

  // 원료의 하위 항목 기준값을 필요할 때 가져와 캐시한다(설정 화면에서 관리하는 값).
  function ensureBom(materialId) {
    if (!materialId || materialId in bomByMaterialId) return;
    api.get(`/materials/${materialId}`).then((detail) => {
      setBomByMaterialId((m) => ({ ...m, [materialId]: detail.components || [] }));
    }).catch(() => {});
  }

  // 레시피를 선택하면 그 레시피에서 바꾼 하위 항목 수정값도 함께 불러온다(없으면 빈 맵).
  async function loadRecipeSubOverrides(recipeId) {
    if (!recipeId) { setRecipeSubOverrides({}); return; }
    try {
      const detail = await api.get(`/recipes/${recipeId}`);
      setRecipeSubOverrides(subOverridesToMap(detail.sub_overrides));
    } catch {
      setRecipeSubOverrides({});
    }
  }

  // 이 생산기록에 실제로 적용되는 하위 구성 - 이 기록에서 바꾼 값 > 레시피에서 바꾼 값 > 기준값 순으로 적용.
  function effectiveBom(materialId) {
    const overrides = editing?.subOverrides || {};
    if (materialId in overrides) return overrides[materialId];
    if (materialId in recipeSubOverrides) return recipeSubOverrides[materialId];
    return bomByMaterialId[materialId];
  }

  function openBomEditor(materialId, materialName) {
    if (!canActOnProduction) return; // 저장할 수 없는 상태(열람 전용·권한 회수)에서는 하위 편집도 막는다.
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

  // 하위 항목은 이미 등록된 원료만 참조하며, 이 생산기록에만 반영된다(저장할 때 함께 저장).
  async function saveBomDraft() {
    if (!canActOnProduction) return;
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
    const nextComponents = rows.map((r) => ({ id: `${bomDraft.materialId}-${r.material_id}`, component_material_id: r.material_id, component_name: r.name, amount: Number(r.amount), unit: r.unit || 'kg' }));
    setEditing((e) => ({ ...e, subOverrides: { ...(e.subOverrides || {}), [bomDraft.materialId]: nextComponents } }));
    setBomDraft(null);
    setBomSaving(false);
  }

  // 레시피/이전 발포기록을 불러온 시점의 값을 비교 기준(baseline)으로 캡처한다. 하위 구성은 그 시점에
  // 실제 적용되던 값을 통째로 저장해, 이후 원본 레시피·원료 기준값이 바뀌어도 이 기록의 비교 기준은 그대로 유지된다.
  // ownSubMap(해당 생산기록 자체의 수정값)이 있으면 그걸, 없으면 recipeSubMap(레시피 수정값), 없으면 원료 기준값 순.
  async function captureBaseline(materialRows, variablesSnapshot, recipeSubMap, ownSubMap) {
    const named = materialRows.filter((m) => m.name.trim());
    const subComponents = {};
    for (const m of named) {
      if (!m.material_id) continue;
      let comps;
      if (ownSubMap && m.material_id in ownSubMap) comps = ownSubMap[m.material_id];
      else if (recipeSubMap && m.material_id in recipeSubMap) comps = recipeSubMap[m.material_id];
      else {
        comps = bomByMaterialId[m.material_id];
        if (comps === undefined) {
          try {
            const detail = await api.get(`/materials/${m.material_id}`);
            comps = detail.components || [];
            setBomByMaterialId((bm) => ({ ...bm, [m.material_id]: comps }));
          } catch {
            comps = [];
          }
        }
      }
      if (comps && comps.length > 0) {
        subComponents[m.material_id] = comps.map((c) => ({ component_material_id: c.component_material_id, component_name: c.component_name, amount: c.amount, unit: c.unit }));
      }
    }
    return {
      materials: named.map((m) => ({ material_id: m.material_id || null, name: m.name, amount: m.amount, unit: m.unit, role: m.role || '' })),
      subComponents,
      variables: { ...(variablesSnapshot || {}) },
    };
  }

  const effectiveBomMap = useMemo(
    () => ({ ...bomByMaterialId, ...recipeSubOverrides, ...(editing?.subOverrides || {}) }),
    [bomByMaterialId, recipeSubOverrides, editing?.subOverrides]
  );

  const recentProductTypes = useMemo(() => [...new Set(records.map((r) => r.product_type).filter(Boolean))], [records]);
  const recentSizes = useMemo(() => [...new Set(records.map((r) => r.size).filter(Boolean))], [records]);
  function openNew(prefill) {
    editRequestRef.current += 1;
    hadPermAtOpenRef.current = can('production', 'create');
    setRevokedMidEdit(false);
    // 기록자는 로그인한 사용자 이름으로 고정된다(서버도 요청 값과 무관하게 user.name을 그대로 쓴다).
    const base = { ...emptyForm, worker: user.name };
    const form = prefill ? { ...base, ...prefill, materials: prefill.materials || [emptyRow()] } : { ...base, materials: [emptyRow()] };
    initialRef.current = form;
    setEditing(form);
    setLoadingEdit(false);
    setRequiredFieldsAttempted(false);
    loadRecipeSubOverrides(form.recipe_id);
    form.materials.forEach((m) => ensureBom(m.material_id));
    // 신규 기록은 지금 날짜·시각 기준으로 바로 한 번 조회한다(ref를 비워 아래 변경감지 effect가 새로 돈다).
    lastWeatherKeyRef.current = null;
    if (weatherDebounceRef.current) { clearTimeout(weatherDebounceRef.current); weatherDebounceRef.current = null; }
    weatherRequestRef.current += 1; // 이전 기록에서 아직 응답 중이던 조회가 있다면 이 시점부터는 전부 무효로 처리한다
    setWeatherState({ loading: false, pending: false, error: '', available: null, message: '' });
  }

  // [블럭 배합 계산]에서 확정한 계산으로 생산기록을 시작한다 - 제품·레시피와 그 사이즈의 목표중량에 맞춘
  // 원료 배합(기존 레시피 비율·액비 유지)을 계획값으로 채운다. 기준 레시피는 배너로 명확히 표시한다.
  async function startFromConfirmedCalc(calcId, sizeKey) {
    openNew();
    try {
      const calc = await api.get(`/blend-downloads/${calcId}`);
      // 저장된 결과 행은 label만 가진다. 공통 K/KK 행은 'K/KK'(sizeKey 'K_KK')이고, K·KK 보정이 있으면
      // 'K 보정'/'KK 보정' 행이 따로 있다(sizeKey 'K'/'KK'). 통합 전(아주 오래된) 저장본은 'K'·'KK'로
      // 분리돼 있을 수 있어 그 라벨 그대로도 매칭한다.
      const row = (calc.results || []).find((r) =>
        r.label === sizeKey
        || (sizeKey === 'K_KK' && r.label === 'K/KK')
        || (sizeKey === 'K' && r.label === 'K 보정')
        || (sizeKey === 'KK' && r.label === 'KK 보정')
      );
      if (!row || row.polKg == null) { setError('확정된 계산에서 해당 사이즈의 결과를 찾을 수 없습니다.'); return; }
      let refMaterials;
      let recipeId = null;
      let recipeName = null;
      if (calc.ref_type === 'recipe') {
        const recipe = await api.get(`/recipes/${calc.ref_id}`);
        refMaterials = toFormMaterials(recipe.materials);
        recipeId = calc.ref_id;
        recipeName = recipe.name;
      } else {
        const prod = await api.get(`/production/${calc.ref_id}`);
        refMaterials = toFormMaterials(prod.materials);
        recipeId = prod.recipe_id || null;
        recipeName = prod.recipe_name || prod.recipe_name_snapshot || null;
      }
      const ratio = computeLiquidRatioValue(row.polKg, row.mdiKg) ?? 0;
      const recalc = recalcFromTotalRatio(refMaterials, row.polKg + row.mdiKg, ratio);
      const materials = (recalc.error ? refMaterials : refMaterials.map((m, idx) => {
        const hit = recalc.results.find((rr) => rr.idx === idx);
        return hit ? { ...m, amount: hit.amount } : m;
      })).concat([emptyRow()]);
      const baseline = await captureBaseline(materials, {}, {}, null);
      setEditing((e) => ({
        ...e,
        product_type: calc.product_type || e.product_type,
        recipe_id: recipeId ? String(recipeId) : e.recipe_id,
        materials,
        baseline,
        varOverrides: {},
        planPending: true, // 계획값이 채워졌다 - 실제 투입량 확인/수정이 있어야 저장할 수 있다.
        calcSourceLabel: `기준 레시피: ${recipeName || '(레시피 정보 없음)'} · 사이즈 ${row.label} · 계획 목표중량 POL ${row.polKg}kg / MDI ${row.mdiKg}kg (확정 #${calc.id}, ${calc.downloaded_at})`,
      }));
      if (recipeId) loadRecipeSubOverrides(recipeId);
      materials.forEach((m) => ensureBom(m.material_id));
    } catch (e) {
      setError(e.message);
    }
  }

  // [배합표] 상세 팝업의 '테스트 발포 기록' - 블럭 사이즈 배합(S/SS/Q/K·KK 목표중량)이 아니라 레시피의 시험용
  // 기준 배합 전체를 테스트 총 원료량(kg)으로 환산해 계획값을 채운다. 메인 등록된 블럭 배합·원본 레시피는 건드리지 않는다.
  async function startFromTestStart({ product_key, season, recipe_id, totalKg }) {
    openNew();
    try {
      const recipe = await api.get(`/recipes/${recipe_id}`);
      const refMaterials = toFormMaterials(recipe.materials);
      const totals = referenceTotals(refMaterials);
      if (totals?.error) { setError(totals.error); return; }
      const ratio = computeLiquidRatioValue(totals.polKg, totals.mdiKg) ?? 0;
      const recalc = recalcFromTotalRatio(refMaterials, totalKg, ratio);
      const materials = (recalc.error ? refMaterials : refMaterials.map((m, idx) => {
        const hit = recalc.results.find((rr) => rr.idx === idx);
        return hit ? { ...m, amount: hit.amount } : m;
      })).concat([emptyRow()]);
      const baseline = await captureBaseline(materials, {}, {}, null);
      const scaled = scaleReference(totals, totalKg);
      setEditing((e) => ({
        ...e,
        product_type: recipe.product_type || product_key || e.product_type,
        recipe_id: String(recipe_id),
        materials,
        baseline,
        varOverrides: {},
        planPending: true, // 계획값이 채워졌다 - 실제 투입량 확인/수정이 있어야 저장할 수 있다.
        note: `[배합표 테스트 발포] 제품 ${product_key} · 계절 ${season} · 레시피 ${recipe.name}`,
        calcSourceLabel: `배합표 테스트 발포 - ${product_key} · ${season} · 레시피 ${recipe.name} · 테스트 총량 ${totalKg}kg (POL ${scaled?.polKg ?? '-'}kg / MDI ${scaled?.mdiKg ?? '-'}kg)`,
      }));
      loadRecipeSubOverrides(recipe_id);
      materials.forEach((m) => ensureBom(m.material_id));
    } catch (e) {
      setError(e.message);
    }
  }

  async function applyRecipeMaterials(recipeId) {
    const recipe = await api.get(`/recipes/${recipeId}`);
    const materials = toFormMaterials(recipe.materials).concat([emptyRow()]);
    const baseline = await captureBaseline(materials, {}, subOverridesToMap(recipe.sub_overrides), null);
    // 레시피에서 불러온 배합은 계획값이다 - 저장 전에 실제 투입량 확인/수정이 필요하다.
    setEditing((e) => ({ ...e, materials, baseline, planPending: true }));
    materials.forEach((m) => ensureBom(m.material_id));
  }

  // 레시피를 고르면 즉시 원료 구성을 반영한다 - 이미 입력한 원료가 있으면(작성값을 덮어쓰게 되므로) 먼저 확인한다.
  function loadRecipeMaterials(recipeId) {
    const rid = recipeId ?? editing.recipe_id;
    if (!rid) return;
    const hasContent = editing.materials.some((m) => m.name.trim());
    if (hasContent) { setPendingRecipeId(rid); setConfirmReplaceMaterials(true); return; }
    applyRecipeMaterials(rid);
  }

  async function onRecipeChange(recipeId) {
    updateField('recipe_id', recipeId);
    loadRecipeSubOverrides(recipeId);
    if (!recipeId) return;
    loadRecipeMaterials(recipeId); // 선택 즉시 자동 반영(작성값이 있으면 위에서 확인 후 교체).
    if (editing.product_type) return; // 제품구분이 비어있을 때만 채운다(기존 입력 유지)
    const recipe = await api.get(`/recipes/${recipeId}`);
    if (recipe.product_type) updateField('product_type', recipe.product_type);
  }

  async function openEdit(row) {
    // 수정 권한이 없으면(주소 직접 입력·?open= 딥링크 등 어떤 경로로 호출돼도) 수정 폼을 절대 열지 않고
    // 상세보기(읽기 전용) 팝업으로 대신 보여준다 - 버튼을 숨기는 것과 별개로 이 함수 자체를 막아야 한다.
    if (!can('production', 'edit')) { setDetailId(row.id); return; }
    hadPermAtOpenRef.current = true;
    setRevokedMidEdit(false);
    const requestId = ++editRequestRef.current;
    setLoadingEdit(true);
    setEditing(null);
    const detail = await api.get(`/production/${row.id}`);
    if (requestId !== editRequestRef.current) return; // 더 최신 선택이 이미 진행 중이면 이 응답은 버린다
    setCaptureContext(detail.recipe_name_snapshot || detail.specimen_no || null);
    const variables = {};
    for (const v of detail.variables) variables[v.variable_key] = v.value_number ?? v.value_text ?? '';
    // 현장 측정값(외부온도·습도)과 생산조건의 실내온도·습도는 같은 값이다 - outdoor_temp_c/pct가 있으면 그 값을
    // 기준으로 쓰고(없으면 과거(병합 전) 기록처럼 생산조건에만 저장돼 있던 값을 그대로 가져온다), room_temp_c·
    // humidity_pct도 항상 거기 맞춰 둬서 다음 저장 때 두 값이 어긋나 있지 않게 한다.
    const resolvedOutdoorTemp = detail.outdoor_temp_c != null
      ? String(detail.outdoor_temp_c)
      : (variables.room_temp_c !== '' && variables.room_temp_c != null ? String(variables.room_temp_c) : '');
    const resolvedOutdoorTempSource = detail.outdoor_temp_source || (resolvedOutdoorTemp !== '' ? 'manual' : null);
    const resolvedOutdoorHum = detail.outdoor_humidity_pct != null
      ? String(detail.outdoor_humidity_pct)
      : (variables.humidity_pct !== '' && variables.humidity_pct != null ? String(variables.humidity_pct) : '');
    const resolvedOutdoorHumSource = detail.outdoor_humidity_source || (resolvedOutdoorHum !== '' ? 'manual' : null);
    variables.room_temp_c = resolvedOutdoorTemp;
    variables.humidity_pct = resolvedOutdoorHum;
    // Polyol/MDI/액비는 기본적으로 역할 지정 원료 합계를 그대로 쓴다. 저장된 값이 그 계산값과 다르면
    // (과거에 직접 입력한 값이 보존되어 있는 경우) '예외 수정'으로 표시해 조용히 덮어쓰지 않는다.
    const polFromRoles = sumByRole(detail.materials, POLYOL_ROLES);
    const mdiFromRoles = sumByRole(detail.materials, MDI_ROLES);
    const computedByKey = { polyol_kg: polFromRoles, mdi_kg: mdiFromRoles, liquid_ratio: computeLiquidRatioValue(polFromRoles, mdiFromRoles) };
    const varOverrides = {};
    for (const key of COMPUTED_VAR_KEYS) {
      const stored = variables[key];
      if (stored === '' || stored == null) continue;
      const comp = computedByKey[key];
      const matches = comp != null && Math.abs(Number(stored) - comp) < 1e-6;
      if (!matches) varOverrides[key] = true;
    }
    const form = {
      id: detail.id,
      production_date: detail.production_date,
      product_type: detail.product_type || '',
      recipe_id: detail.recipe_id || '',
      size: detail.size || '',
      lot: detail.lot || '',
      specimen_no: detail.specimen_no || '',
      worker: detail.worker || '',
      note: detail.note || '',
      variables,
      varOverrides,
      materials: toFormMaterials(detail.materials).concat([emptyRow()]),
      subOverrides: subOverridesToMap(detail.sub_overrides),
      baseline: detail.baseline_snapshot || null, // 불러오기 기준이 없으면(과거 기록 등) null - 변경값을 추측하지 않는다.
      planPending: false,
      calcSourceLabel: null,
      production_time: detail.production_time || '',
      outdoor_temp_c: resolvedOutdoorTemp,
      outdoor_humidity_pct: resolvedOutdoorHum,
      outdoor_temp_source: resolvedOutdoorTempSource,
      outdoor_humidity_source: resolvedOutdoorHumSource,
      weather_meta: detail.weather_meta || null,
    };
    initialRef.current = form;
    // 기존 기록을 열기만 했을 때는 다시 조회하지 않는다 - 지금 값(날짜|시각)을 '이미 조회/확정됨'으로 표시해 둔다.
    lastWeatherKeyRef.current = `${form.production_date || ''}|${form.production_time || ''}`;
    if (weatherDebounceRef.current) { clearTimeout(weatherDebounceRef.current); weatherDebounceRef.current = null; }
    weatherRequestRef.current += 1; // 이전 기록에서 아직 응답 중이던 조회가 있다면 이 시점부터는 전부 무효로 처리한다
    setWeatherState({ loading: false, pending: false, error: '', available: null, message: '' });
    setEditing(form);
    setLoadingEdit(false);
    setRequiredFieldsAttempted(false);
    loadRecipeSubOverrides(form.recipe_id);
    form.materials.forEach((m) => ensureBom(m.material_id));
  }

  async function openRevisions(row) {
    const list = await api.get(`/production/${row.id}/revisions`);
    setRevisions({ id: row.id, list });
  }

  // 취소(바로 닫기/확인 후 닫기 모두) - 입력 오류 메시지·빨간 테두리 상태(필수값 누락, 투입 미확인 경고)도
  // 함께 초기화한다. 다음에 새로 열 때(openNew/openEdit) 이전 기록의 오류가 남아 보이지 않도록 한다.
  function discardEditing() {
    setEditing(null);
    setError('');
    setRequiredFieldsAttempted(false);
    setPlanWarnActive(false);
  }

  function requestClose() {
    if (isDirty(initialRef.current, editing)) { setConfirmClose(true); return; }
    discardEditing();
  }

  function updateField(k, v) { setEditing((e) => ({ ...e, [k]: v })); }
  function updateVar(key, v) { setEditing((e) => ({ ...e, variables: { ...e.variables, [key]: v } })); }

  function updateMaterial(idx, k, v) {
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
      // 투입량을 직접 고치면(실제값 입력) 계획값 확인 대기 상태를 푼다(원료명만 고치는 것으로는 풀리지 않음).
      return { ...e, materials: rows, planPending: k === 'amount' ? false : e.planPending };
    });
  }
  function removeMaterialRow(idx) {
    setEditing((e) => {
      const rows = e.materials.filter((_, i) => i !== idx);
      return { ...e, materials: rows.length ? rows : [emptyRow()], planPending: false };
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
  const totalLines = useMemo(() => {
    if (!editing) return [];
    return sumByUnit(editing.materials.filter((m, idx) => m.name.trim() && m.amount !== '' && !amountErrors[idx]));
  }, [editing, amountErrors]);

  const { rows: rawTotals, errors: rawTotalErrors } = useMemo(() => {
    if (!editing) return { rows: [], errors: [] };
    return computeRawTotalsDetailed(editing.materials.filter((m, idx) => m.name.trim() && m.amount !== '' && !amountErrors[idx]), effectiveBomMap);
  }, [editing, amountErrors, effectiveBomMap]);

  const varErrors = useMemo(() => {
    if (!editing) return {};
    const errs = {};
    for (const v of varDefs) {
      if (HIDDEN_VAR_KEYS.includes(v.variable_key) || MERGED_OUTDOOR_VAR_KEYS.includes(v.variable_key)) continue;
      const err = validateNumber(editing.variables[v.variable_key], { min: v.min_value, max: v.max_value, label: v.label });
      if (err) errs[v.variable_key] = err;
    }
    return errs;
  }, [editing, varDefs]);

  // 빈 생산기록 저장 방지 - 원료명과 투입량(0보다 큼)이 있는 행이 1개 이상 있어야 한다.
  const hasValidMaterialRow = useMemo(
    () => (editing?.materials || []).some((m) => m.name.trim() && m.amount !== '' && Number.isFinite(Number(m.amount)) && Number(m.amount) > 0),
    [editing?.materials]
  );

  const { polyolFromRoles, mdiFromRoles, liquidRatioDisplay } = useMemo(
    () => polyolMdiMismatch(editing?.materials, editing?.variables),
    [editing]
  );
  const liquidRatioFromRoles = useMemo(() => computeLiquidRatioValue(polyolFromRoles, mdiFromRoles), [polyolFromRoles, mdiFromRoles]);
  const computedVarByKey = { polyol_kg: polyolFromRoles, mdi_kg: mdiFromRoles, liquid_ratio: liquidRatioFromRoles };

  function toggleVarOverride(key) {
    setEditing((e) => {
      const next = { ...(e.varOverrides || {}) };
      if (next[key]) delete next[key];
      else next[key] = true;
      return { ...e, varOverrides: next };
    });
  }

  // ---------- 외부 날씨 참고값(온도·습도) 자동 입력 ----------
  // force가 없으면 '현장 입력'으로 바뀐 항목은 건드리지 않는다(장소·시각 변경 시 자동값만 갱신).
  // requestedDate/requestedTime은 '이 응답이 나갔을 때 조회하려던 날짜·시각'이다 - 응답이 도착한 시점에
  // 발포 날짜·시각이 이미 또 바뀌어 있으면(디바운스 대기 중 재변경 등) 적용하지 않고 버린다.
  function applyAutoWeather(res, { force, requestedDate, requestedTime } = {}) {
    setEditing((e) => {
      if (!e) return e;
      if (requestedDate != null && (e.production_date !== requestedDate || (e.production_time || '') !== (requestedTime || ''))) {
        return e; // 더 이상 유효하지 않은 응답 - 최신 날짜·시각에 대한 조회는 별도로 진행된다.
      }
      const tempLocked = e.outdoor_temp_source === 'manual' && !force;
      const humLocked = e.outdoor_humidity_source === 'manual' && !force;
      const nextTemp = tempLocked ? e.outdoor_temp_c : String(res.temperature_c);
      const nextHum = humLocked ? e.outdoor_humidity_pct : String(res.humidity_pct);
      return {
        ...e,
        outdoor_temp_c: nextTemp,
        outdoor_temp_source: tempLocked ? e.outdoor_temp_source : 'auto_weather',
        outdoor_humidity_pct: nextHum,
        outdoor_humidity_source: humLocked ? e.outdoor_humidity_source : 'auto_weather',
        // 생산조건의 실내온도·습도는 현장 측정값 입력란과 같은 값이다 - 같이 갱신해 중복 입력란을 두지 않는다.
        variables: { ...e.variables, room_temp_c: nextTemp, humidity_pct: nextHum },
        weather_meta: {
          provider: res.provider, data_kind: res.data_kind, observed_at: res.observed_at, queried_for: res.queried_for,
          auto_temp_c: res.temperature_c, auto_humidity_pct: res.humidity_pct,
          requested_date: requestedDate ?? e.production_date, requested_time: requestedTime ?? e.production_time,
        },
      };
    });
  }

  // 조회 실패/데이터 없음 시 - 그 사이 또 바뀌지 않았을 때만, '현장 입력'이 아닌 자동값 항목을 비운다.
  // 오래된(이전 날짜·시각) 자동값을 새 발포 시각의 값으로 오인해 그대로 남기지 않기 위함이다.
  function clearStaleAutoWeather(requestedDate, requestedTime) {
    setEditing((e) => {
      if (!e) return e;
      if (e.production_date !== requestedDate || (e.production_time || '') !== (requestedTime || '')) return e;
      const next = { ...e, weather_meta: null, variables: { ...e.variables } };
      if (e.outdoor_temp_source !== 'manual') { next.outdoor_temp_c = ''; next.outdoor_temp_source = null; next.variables.room_temp_c = ''; }
      if (e.outdoor_humidity_source !== 'manual') { next.outdoor_humidity_pct = ''; next.outdoor_humidity_source = null; next.variables.humidity_pct = ''; }
      return next;
    });
  }

  async function fetchWeatherFor(date, time) {
    if (!date) { setWeatherState({ loading: false, pending: false, error: '', available: null, message: '' }); return; }
    const reqId = ++weatherRequestRef.current;
    setWeatherState((w) => ({ ...w, loading: true, pending: true, error: '' }));
    try {
      const params = new URLSearchParams({ date });
      if (time) params.set('time', time);
      const res = await api.get(`/weather/lookup?${params.toString()}`);
      if (reqId !== weatherRequestRef.current) return; // 그 사이 더 최신 조회가 시작됐으면 이 응답은 버린다(역전 방지)
      setWeatherState({ loading: false, pending: false, error: '', ...res });
      if (res.available) applyAutoWeather(res, { requestedDate: date, requestedTime: time });
      else clearStaleAutoWeather(date, time);
    } catch (e) {
      if (reqId !== weatherRequestRef.current) return;
      setWeatherState({ loading: false, pending: false, error: e.message, available: false, message: e.message });
      clearStaleAutoWeather(date, time);
    }
  }

  // 발포 날짜·시각이 바뀔 때만 다시 조회한다 - 기록을 열기만 했을 때는(openNew/openEdit가 기준 키를
  // 미리 맞춰 둠) 조회하지 않는다. 입력 중 반복 호출은 디바운스로 줄이되, 대기 중임은 즉시 표시한다
  // ('이전 시각의 값 · 갱신 중' 배너 - 실제 조회는 500ms 뒤 최종 값으로만 한 번 나간다).
  useEffect(() => {
    if (!editing) return;
    const key = `${editing.production_date || ''}|${editing.production_time || ''}`;
    if (lastWeatherKeyRef.current === key) return;
    lastWeatherKeyRef.current = key;
    if (weatherDebounceRef.current) clearTimeout(weatherDebounceRef.current);
    const date = editing.production_date;
    const time = editing.production_time;
    if (!date) {
      weatherDebounceRef.current = null;
      setWeatherState({ loading: false, pending: false, error: '', available: null, message: '' });
      return;
    }
    setWeatherState((w) => ({ ...w, pending: true }));
    weatherDebounceRef.current = setTimeout(() => {
      weatherDebounceRef.current = null;
      fetchWeatherFor(date, time);
    }, 500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.production_date, editing?.production_time]);

  function updateOutdoorValue(field, sourceField, value) {
    const varKey = field === 'outdoor_temp_c' ? 'room_temp_c' : 'humidity_pct';
    setEditing((e) => ({ ...e, [field]: value, [sourceField]: 'manual', variables: { ...e.variables, [varKey]: value } }));
  }

  // '현장 입력'으로 바뀐 뒤에도 원래 자동값은 weather_meta에 보존돼 있다 - 다시 적용은 그 값을 복원한다.
  function reapplyWeather() {
    const meta = editing?.weather_meta;
    if (!meta || meta.auto_temp_c == null || meta.auto_humidity_pct == null) return;
    applyAutoWeather({
      temperature_c: meta.auto_temp_c, humidity_pct: meta.auto_humidity_pct,
      provider: meta.provider, data_kind: meta.data_kind, observed_at: meta.observed_at, queried_for: meta.queried_for,
    }, { force: true, requestedDate: editing.production_date, requestedTime: editing.production_time });
    setConfirmWeatherReapply(false);
  }

  // 기준(레시피/이전 발포기록) 대비 변경값 강조 - 불러오기 기준이 없으면(editing.baseline === null) 추측하지 않는다.
  const baselineActive = hasBaseline(editing?.baseline);
  const materialDiff = useMemo(
    () => (baselineActive ? diffMaterials(editing.baseline.materials, editing.materials) : { changedKeys: new Set(), addedKeys: new Set(), added: [], removed: [] }),
    [baselineActive, editing?.baseline, editing?.materials]
  );
  const variableDiff = useMemo(
    () => (baselineActive ? diffVariables(editing.baseline.variables, editing.variables) : new Set()),
    [baselineActive, editing?.baseline, editing?.variables]
  );

  // 원자재 환산 총계의 붉은 변경 표시 - 사용자가 '하위 항목 편집'에서 직접 고친 항목에만 적용한다.
  // 비교는 환산 전 하위 구성의 원료명·입력량(definition)을 기존 기준값과 비교해서만 판별하고(기존
  // changedComponentKeys 재사용), 비례 환산·총량·액비 변경으로 계산값만 달라진 원료는 포함하지 않는다
  // (환산된 최종 중량 차이로는 판별하지 않음). 불러오기 기준이 없으면(baselineActive=false) 추측하지 않는다.
  const rawTotalsDefChangedByParent = useMemo(() => {
    const map = {};
    if (!baselineActive || !editing) return map;
    for (const m of editing.materials) {
      if (!m.material_id || !effectiveBomMap[m.material_id]?.length) continue;
      // 이 기록에서 직접 고친(own override) 원료만 비교한다 - 레시피·원료 기본값이 그 뒤 바뀌어도
      // (재조회 시점 기준 값과 비교하면) 직접 수정이 아닌 차이까지 붉게 표시되므로 비교 대상에서 뺀다.
      if (!(m.material_id in (editing.subOverrides || {}))) continue;
      map[m.material_id] = changedComponentKeys(editing.baseline.subComponents?.[m.material_id], effectiveBomMap[m.material_id]);
    }
    return map;
  }, [baselineActive, editing?.materials, editing?.baseline, editing?.subOverrides, effectiveBomMap]);

  // 발포일을 바꿔서 날짜와 시편번호(YYMMDD_순번)의 날짜 부분이 달라지면 안내만 하고, 번호는 자동으로 바꾸지 않는다.
  // (과거 형식의 식별자(YYMMDD_순번이 아닌)는 날짜와 애초에 연결된 적이 없으므로 비교하지 않는다)
  const specimenDateMismatch = useMemo(() => {
    if (!editing?.id || !editing.specimen_no) return false;
    const m = /^(\d{6})_\d+$/.exec(editing.specimen_no);
    if (!m) return false;
    const expected = toYymmdd(editing.production_date);
    return expected != null && m[1] !== expected;
  }, [editing?.id, editing?.specimen_no, editing?.production_date]);

  function focusFirstError() {
    requestAnimationFrame(() => {
      const el = modalRef.current?.querySelector('[data-invalid="true"]');
      if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); }
    });
  }

  function confirmPlanAsActual() {
    setEditing((e) => ({ ...e, planPending: false }));
  }

  // 투입 미확인 경고는 조건이 충족되면(계획대로 확인/실제량 직접 수정/액비 변경 뒤 재확인 등 어떤 경로로든
  // planPending이 풀리면) 자동으로 해제된다.
  useEffect(() => {
    if (!editing?.planPending) setPlanWarnActive(false);
  }, [editing?.planPending]);

  // 액비 변경하기 - 지금 입력된 원료(역할 기준)로 현재 총량·액비·POL·MDI를 구해 팝업에 보여준다.
  // 매번 '지금' 상태에서 새로 구하므로, 반복 변경해도 이전 변경분 위에 또 쌓이지 않는다(중복 가산 없음).
  function openRatioChange() {
    if (polyolFromRoles == null || mdiFromRoles == null) {
      setError('POL·MDI 역할의 원료가 모두 있어야 액비를 변경할 수 있습니다.');
      return;
    }
    if (!(polyolFromRoles > 0)) {
      setError('POL 투입량이 0이어서 액비를 계산할 수 없습니다.');
      return;
    }
    setRatioChange({
      totalKg: String(polyolFromRoles + mdiFromRoles),
      originalTotalKg: polyolFromRoles + mdiFromRoles,
      originalRatio: liquidRatioFromRoles,
      originalPolKg: polyolFromRoles,
      originalMdiKg: mdiFromRoles,
      newRatio: String(liquidRatioFromRoles),
    });
  }

  function doApplyRatioChange() {
    const recalc = recalcFromTotalRatio(editing.materials, Number(ratioChange.totalKg), Number(ratioChange.newRatio));
    if (recalc.error) return; // 버튼이 막혀 있어야 하지만 방어적으로 한 번 더 확인
    setEditing((e) => ({
      ...e,
      materials: e.materials.map((m, idx) => {
        const hit = recalc.results.find((r) => r.idx === idx);
        return hit ? { ...m, amount: hit.amount } : m;
      }),
      // 액비 변경은 사용자가 직접 지정한 값을 바로 반영한 결과다 - 레시피/계획을 불러온 것과 달리 다시
      // '계획대로 투입 확인'을 거치지 않아도 그대로 저장할 수 있어야 한다.
      planPending: false,
    }));
    setRatioChange(null);
    setConfirmRatioOverwrite(false);
  }

  function applyRatioChange() {
    if (!editing.planPending) { setConfirmRatioOverwrite(true); return; } // 이미 확인된 실제 투입값을 덮어쓰게 됨
    doApplyRatioChange();
  }

  const ratioTotalError = ratioChange
    ? (validateNumber(ratioChange.totalKg, { required: true, min: 0.000001, label: '원료 총량' }) || (Number(ratioChange.totalKg) > 0 ? null : '원료 총량은 0보다 큰 값이어야 합니다.'))
    : null;
  const ratioInputError = ratioChange
    ? (validateNumber(ratioChange.newRatio, { required: true, min: 0.000001, label: '액비' }) || (Number(ratioChange.newRatio) > 0 ? null : '액비는 0보다 큰 값이어야 합니다.'))
    : null;
  const ratioPreview = ratioChange && !ratioTotalError && !ratioInputError
    ? recalcFromTotalRatio(editing.materials, Number(ratioChange.totalKg), Number(ratioChange.newRatio))
    : null;

  async function save() {
    if (!canActOnProduction) return; // 저장 버튼이 사라져도, 어떤 경로로든 호출되면 한 번 더 막는다.
    if (!editing.production_date) { setError('생산일자를 입력하세요.'); focusFirstError(); return; }
    const productTypeMissing = !editing.product_type || !editing.product_type.trim();
    if (productTypeMissing || !hasValidMaterialRow) {
      setRequiredFieldsAttempted(true);
      setError(
        productTypeMissing ? '제품구분을 입력하세요.'
          : '원료명과 투입량(0보다 큼)이 있는 원료를 1행 이상 입력하세요.'
      );
      focusFirstError();
      return;
    }
    if (editing.planPending) {
      setError('계획대로 투입을 확인하거나, 실제 투입량으로 수정한 뒤 저장하세요.');
      setPlanWarnActive(true);
      requestAnimationFrame(() => {
        planPendingCardRef.current?.scrollIntoView({ block: 'center' });
        planPendingCardRef.current?.querySelector('button')?.focus();
      });
      return;
    }
    if (Object.keys(amountErrors).length > 0) { setError('투입량 값을 확인하세요.'); focusFirstError(); return; }
    if (Object.keys(varErrors).length > 0) { setError('생산 변수 값을 확인하세요.'); focusFirstError(); return; }
    const outdoorTempErr = validateNumber(editing.outdoor_temp_c, { min: -50, max: 150, label: '외부 기온' });
    const outdoorHumErr = validateNumber(editing.outdoor_humidity_pct, { min: 0, max: 100, label: '외부 습도' });
    if (outdoorTempErr || outdoorHumErr) { setError(outdoorTempErr || outdoorHumErr); return; }
    if (weatherState.pending || weatherState.loading) { setError('외부 날씨 조회가 끝난 뒤 저장하세요(이전 시각의 값이 오인 저장되지 않도록 합니다).'); return; }
    // 발포 날짜·시각이 바뀐 뒤에도 자동값의 조회 시점이 그대로 남아있지 않은지(오래된 값 오인 저장) 확인한다.
    const weatherStale = (src) => src === 'auto_weather' && editing.weather_meta && (
      editing.weather_meta.requested_date !== editing.production_date
      || (editing.weather_meta.requested_time || '') !== (editing.production_time || '')
    );
    if (weatherStale(editing.outdoor_temp_source) || weatherStale(editing.outdoor_humidity_source)) {
      setError('외부 날씨 참고값이 현재 발포 날짜·시각과 일치하지 않습니다. 다시 조회한 뒤 저장하세요.');
      return;
    }
    // Polyol/MDI/액비는 '예외 수정'으로 직접 입력을 켜둔 항목만 입력값을 쓰고, 나머지는 역할 지정 원료 합계로
    // 일관되게 계산해 저장한다(검색·배합계산이 보는 값과 항상 같아지도록) - 계산할 수 없으면 추측해서 남기지 않는다.
    const finalVariables = { ...editing.variables };
    for (const key of COMPUTED_VAR_KEYS) {
      if (editing.varOverrides?.[key]) continue;
      if (computedVarByKey[key] != null) finalVariables[key] = computedVarByKey[key];
      else delete finalVariables[key];
    }
    const payload = {
      ...editing,
      variables: finalVariables,
      materials: editing.materials
        .filter((m) => m.name.trim() && m.amount !== '')
        .map((m) => ({ material_id: m.material_id || undefined, material_name: m.name.trim(), amount: Number(m.amount), unit: m.unit || 'kg', role: m.role || undefined })),
      sub_overrides: Object.entries(editing.subOverrides || {}).map(([material_id, components]) => ({
        material_id: Number(material_id),
        components: components.map((c) => ({ material_id: c.component_material_id, amount: c.amount, unit: c.unit || 'kg' })),
      })),
      baseline_snapshot: editing.baseline || null, // 레시피/이전 발포기록을 불러온 시점의 값(비교 기준) - 저장해 두면 원본이 바뀌어도 변하지 않는다.
      production_time: editing.production_time || null,
      outdoor_temp_c: editing.outdoor_temp_c === '' ? null : Number(editing.outdoor_temp_c),
      outdoor_humidity_pct: editing.outdoor_humidity_pct === '' ? null : Number(editing.outdoor_humidity_pct),
      outdoor_temp_source: editing.outdoor_temp_c === '' ? null : editing.outdoor_temp_source,
      outdoor_humidity_source: editing.outdoor_humidity_pct === '' ? null : editing.outdoor_humidity_source,
    };
    delete payload.subOverrides;
    delete payload.baseline;
    delete payload.varOverrides;
    delete payload.planPending;
    delete payload.calcSourceLabel;
    setSaving(true);
    try {
      if (editing.id) {
        await api.put(`/production/${editing.id}`, payload);
        setError('');
        setEditing(null);
      } else {
        // 시편번호는 서버가 발포일 기준으로 발급한다(요청에 보내지 않음) - 저장 성공 후 완료한 기록을 보여준다.
        const res = await api.post('/production', payload);
        setError('');
        setEditing(null);
        markSearchInactive();
        setDetailId(res.id);
      }
      load();
      loadDashboard();
      api.get('/materials?order=recent').then(setMaterials).catch(() => {});
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  function requestRemove(row) { setConfirmDelete(row); }

  async function doRemove() {
    const row = confirmDelete;
    setConfirmDelete(null);
    try {
      await api.del(`/production/${row.id}`);
      load();
      loadDashboard();
      return;
    } catch (e) {
      if (String(e.message) !== 'has_references') { setError(e.message); return; }
    }
    const impact = await api.get(`/production/${row.id}/impact`);
    setBlockedDelete({ row, impact });
  }

  const columns = [
    { key: 'production_date', label: '발포일' },
    { key: 'product_type', label: '제품구분' },
    { key: 'recipe_name', label: '레시피' },
    { key: 'specimen_no', label: '시편번호', render: (r) => r.specimen_no || (r.lot ? `LOT ${r.lot}` : '-') },
    { key: 'size', label: '사이즈(과거)' },
    { key: 'worker', label: '기록자' },
    { key: 'actions', label: '', render: (r) => (
      <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-start' }} onClick={(e) => e.stopPropagation()}>
        <button className="btn-ghost" onClick={() => navigate(`/quality?production_id=${r.id}`)}>품질검사</button>
        <button className="btn-ghost" onClick={() => { markSearchInactive(); navigate(`/search?fromProduction=${r.id}`); }}>유사 기록 찾기</button>
        <details style={{ display: 'inline-block' }}>
          <summary className="btn-ghost" style={{ display: 'inline-block', cursor: 'pointer' }}>더보기</summary>
          <div style={{ display: 'flex', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
            <PermissionButton pageKey="production" action="edit" className="btn-ghost" onClick={() => openEdit(r)}>수정</PermissionButton>
            <button className="btn-ghost" onClick={() => openRevisions(r)}>이력</button>
            <PermissionButton pageKey="production" action="delete" className="btn-danger" onClick={() => requestRemove(r)}>삭제</PermissionButton>
          </div>
        </details>
      </span>
    ) },
  ];

  return (
    <div>
      <div className="page-header">
        <h1>대시보드·생산기록</h1>
        <p>생산 시 실제 배합 및 변수를 기록하고, 전체 현황을 한눈에 확인하세요.</p>
      </div>
      <div className="card">
        <div style={{ fontWeight: 700, fontSize: 15 }}>생산 시작</div>
        <div className="hint-text" style={{ margin: '2px 0 10px' }}>레시피와 목표 중량으로 배합을 계산하고 생산을 시작하세요.</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn-primary" onClick={() => navigate('/blend-calc')}>배합 계산하고 생산 시작</button>
          <PermissionButton pageKey="production" action="create" className="btn-ghost" onClick={() => openNew()}>바로 생산기록 작성</PermissionButton>
        </div>
      </div>
      {dashboardStats && (
        <div className="grid grid-3">
          <div className="card stat" style={{ cursor: 'pointer' }} onClick={() => applyPeriod('today')}>
            <span className="value">{dashboardStats.production_today}</span>
            <span className="label">오늘 생산</span>
          </div>
          <div className="card stat" style={{ cursor: 'pointer' }} onClick={() => navigate('/quality')}>
            <span className="value">{dashboardStats.uninspected_count}</span>
            <span className="label">미검사</span>
          </div>
          <div className="card stat" style={{ cursor: 'pointer' }} onClick={() => navigate('/search?tab=defects')}>
            <span className="value">{dashboardStats.action_pending_count}</span>
            <span className="label">조치 대기</span>
          </div>
        </div>
      )}
      {dashboardStats && (
        <details className="field-details">
          <summary>전체 통계</summary>
          <div className="grid grid-3">
            <div className="card stat">
              <span className="value">{dashboardStats.recipe_count}</span>
              <span className="label">등록된 레시피</span>
            </div>
            <div className="card stat">
              <span className="value">{dashboardStats.production_this_month}</span>
              <span className="label">이번 달 생산기록</span>
            </div>
            <div className="card stat">
              <span className="value">{dashboardStats.quality_checks_this_month}</span>
              <span className="label">이번 달 품질검사</span>
            </div>
          </div>
        </details>
      )}
      {error && <div className="error-text">{error}</div>}
      <div className="toolbar">
        <input type="date" aria-label="시작일" value={filters.from} onChange={(e) => { setPeriod(''); setFilters((f) => ({ ...f, from: e.target.value })); }} />
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>~</span>
        <input type="date" aria-label="종료일" value={filters.to} onChange={(e) => { setPeriod(''); setFilters((f) => ({ ...f, to: e.target.value })); }} />
        <input placeholder="제품구분" value={filters.product_type} onChange={(e) => setFilters((f) => ({ ...f, product_type: e.target.value }))} />
        <input placeholder="시편번호/LOT" value={filters.q} onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))} />
        <span className="spacer" />
        <PermissionButton id="production-new-btn" pageKey="production" action="create" onClick={() => openNew()}>+ 생산기록 등록</PermissionButton>
      </div>
      <div className="chip-row">
        {[['', '전체'], ['today', '오늘'], ['7d', '최근 7일'], ['30d', '최근 30일']].map(([val, label]) => (
          <span key={val} className={`chip${period === val ? ' active' : ''}`} onClick={() => applyPeriod(val)}>{label}</span>
        ))}
      </div>
      <div className="card">
        {listLoading ? <p className="empty">불러오는 중…</p> : (
          <ResponsiveTable
            columns={columns} rows={records} rowKey={(r) => r.id} onRowClick={(r) => { markSearchInactive(); setDetailId(r.id); }}
            emptyText="아직 생산기록이 없습니다. 위 [+ 생산기록 등록] 버튼으로 첫 기록을 시작하세요."
          />
        )}
      </div>

      {loadingEdit && !editing && (
        <div className="modal-backdrop"><div className="modal"><p className="empty">불러오는 중…</p></div></div>
      )}

      {editing && (
        <div className="modal-backdrop" onClick={requestClose}>
          <div className="modal" ref={modalRef} onClick={(e) => e.stopPropagation()}>
            <h2>{editing.id ? '생산기록 수정' : '생산기록 등록'}</h2>
            {revokedMidEdit && (
              <p className="hint-text" style={{ color: 'var(--danger)', marginTop: -6 }}>
                편집 중 권한이 회수되어 더 이상 저장할 수 없습니다. 입력한 내용은 지워지지 않았으니 필요하면 복사해 두세요.
              </p>
            )}

            <div className="section-title">기본정보</div>
            {isMobile && (
              <p className="hint-text mobile-only" style={{ marginTop: -4 }}>
                시편번호: {editing.specimen_no || (editing.id ? '-' : '저장 시 자동 발급')}
                {specimenDateMismatch && <span className="error-text" style={{ display: 'inline', marginLeft: 6 }}>발포일이 시편번호 날짜와 다릅니다(번호는 바뀌지 않음)</span>}
              </p>
            )}
            <div className="grid grid-2 fields-compact">
              <div className="field">
                <label htmlFor="pd-date">발포일 <span style={{ color: 'var(--danger)' }}>*</span></label>
                <input id="pd-date" type="date" value={editing.production_date} onChange={(e) => updateField('production_date', e.target.value)} data-invalid={!editing.production_date || undefined} />
              </div>
              <div className="field">
                <label htmlFor="pd-time">발포 시각 (외부 날씨 참고값 조회 기준)</label>
                <input id="pd-time" type="time" value={editing.production_time || ''} onChange={(e) => updateField('production_time', e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="pd-product">제품구분</label>
                <input
                  id="pd-product" list="pd-product-options" value={editing.product_type} onChange={(e) => updateField('product_type', e.target.value)}
                  style={requiredFieldsAttempted && !editing.product_type.trim() ? { borderColor: 'var(--danger)' } : undefined}
                  data-invalid={requiredFieldsAttempted && !editing.product_type.trim() ? true : undefined}
                />
                <datalist id="pd-product-options">{recentProductTypes.map((p) => <option key={p} value={p} />)}</datalist>
                {requiredFieldsAttempted && !editing.product_type.trim() && <div className="error-text" style={{ marginTop: 2 }}>제품구분을 입력하세요.</div>}
              </div>
              <div className="field">
                <label htmlFor="pd-recipe">레시피</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <select id="pd-recipe" value={editing.recipe_id} onChange={(e) => onRecipeChange(e.target.value)}>
                    <option value="">선택 안 함</option>
                    {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                  <button type="button" className="btn-ghost" onClick={() => loadRecipeMaterials(editing.recipe_id)} disabled={!editing.recipe_id} title="레시피를 고르면 자동으로 반영되며, 필요하면 여기서 다시 불러올 수 있습니다">구성 다시 불러오기</button>
                </div>
                {recipesError && <p className="hint-text" style={{ color: 'var(--danger)' }}>레시피 선택 목록을 불러오지 못했습니다: {recipesError}</p>}
              </div>
              {editing.size && (
                <div className="field">
                  <label htmlFor="pd-size">사이즈 (과거 값, 신규 시편에는 없는 항목)</label>
                  <input id="pd-size" list="pd-size-options" value={editing.size} onChange={(e) => updateField('size', e.target.value)} />
                  <datalist id="pd-size-options">{recentSizes.map((s) => <option key={s} value={s} />)}</datalist>
                </div>
              )}
              {!isMobile && (
                <div className="field">
                  <label htmlFor="pd-specimen">시편번호</label>
                  <input id="pd-specimen" value={editing.specimen_no || (editing.id ? '' : '저장 시 자동 발급')} readOnly disabled style={{ color: 'var(--text-muted)' }} />
                  {specimenDateMismatch && (
                    <div className="error-text" style={{ marginTop: 2 }}>
                      발포일이 시편번호({editing.specimen_no})의 날짜와 다릅니다. 시편번호는 바뀌지 않습니다.
                    </div>
                  )}
                </div>
              )}
              <div className="field">
                <label htmlFor="pd-worker">기록자</label>
                <input id="pd-worker" value={editing.worker} readOnly disabled style={{ color: 'var(--text-muted)' }} />
              </div>
            </div>

            <div className="section-title">실제 투입 원료</div>
            {requiredFieldsAttempted && !hasValidMaterialRow && (
              <div className="error-text" style={{ marginTop: -4 }}>원료명과 투입량(0보다 큼)이 있는 원료를 1행 이상 입력하세요.</div>
            )}
            {editing.calcSourceLabel && (
              <p className="hint-text" style={{ color: 'var(--primary-dark)', fontWeight: 600 }}>{editing.calcSourceLabel}</p>
            )}
            {editing.planPending && (
              <div ref={planPendingCardRef} className="card" style={{ borderColor: planWarnActive ? 'var(--danger)' : 'var(--primary)', marginBottom: 12 }}>
                <p className="hint-text" style={{ marginTop: 0, color: planWarnActive ? 'var(--danger)' : 'var(--primary-dark)' }}>
                  레시피/확정 계산에서 가져온 계획 배합입니다. 계획대로 투입했다면 확인하세요. 변경 시 액비 조정 또는 실제량 수정을 진행하세요.
                  확인하거나 수정해야 저장할 수 있습니다.
                </p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn-primary" onClick={confirmPlanAsActual} style={planWarnActive ? { border: '2px solid var(--danger)' } : undefined}>계획대로 투입 확인</button>
                  <button id="production-ratio-btn" type="button" className="btn-ghost" onClick={openRatioChange} style={planWarnActive ? { border: '2px solid var(--danger)' } : undefined}>액비 변경하기</button>
                </div>
              </div>
            )}
            {!editing.planPending && (
              <div style={{ marginBottom: 12 }}>
                <button id="production-ratio-btn" type="button" className="btn-ghost" onClick={openRatioChange}>액비 변경하기</button>
              </div>
            )}
            <label>원료 선택 또는 직접입력 / 투입량(kg 고정, 0.0001kg 단위)</label>
            <datalist id="pm-material-options">
              {materials.map((m) => <option key={m.id} value={m.name} />)}
            </datalist>
            {editing.materials.map((m, idx) => {
              const key = m.name.trim() ? materialChangeKey(m) : null;
              const isChanged = !!key && materialDiff.changedKeys.has(key);
              const isAdded = !!key && materialDiff.addedKeys.has(key);
              const baselineRow = isChanged ? editing.baseline.materials.find((bm) => materialChangeKey(bm) === key) : null;
              // 이 기록에서 '하위 항목 편집'으로 직접 고친 원료만 변경으로 표시한다(editing.subOverrides에 own
              // override가 있는지로 판별) - 레시피·원료 기본값과의 차이는 직접 수정이 아니므로 비교하지 않는다.
              const hasOwnOverride = m.material_id && m.material_id in (editing.subOverrides || {});
              const bomChanged = baselineActive && hasOwnOverride && subComponentsChanged(editing.baseline.subComponents?.[m.material_id], effectiveBomMap[m.material_id]);
              return (
              <div key={idx}>
                <div className="material-row">
                  <input list="pm-material-options" placeholder="원료명" aria-label={`원료명 ${idx + 1}`} value={m.name} onChange={(e) => updateMaterial(idx, 'name', e.target.value)} />
                  <input
                    type="number" step={WEIGHT_STEP} placeholder="투입량" aria-label={`투입량 ${idx + 1}`} value={m.amount}
                    onChange={(e) => updateMaterial(idx, 'amount', e.target.value)}
                    style={amountErrors[idx] ? { borderColor: 'var(--danger)' } : isChanged ? { color: 'var(--danger)', fontWeight: 700, borderColor: 'var(--danger)' } : undefined}
                    data-invalid={amountErrors[idx] ? true : undefined}
                  />
                  {isNonMassUnit(m.unit) ? (
                    <span style={{ fontSize: 12, color: 'var(--danger)', minWidth: 70 }} title="질량 단위가 아니어서 kg로 표시/계산할 수 없습니다">{m.unit} ⚠</span>
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--text-muted)', minWidth: 30 }}>kg</span>
                  )}
                  {isChanged && <span className="badge badge-changed">변경</span>}
                  {isAdded && <span className="badge badge-changed">추가</span>}
                  <button className="btn-danger" onClick={() => removeMaterialRow(idx)}>x</button>
                </div>
                {isChanged && baselineRow && (
                  <div className="diff-changed" style={{ fontSize: 12, marginTop: -4, marginBottom: 4 }}>
                    기준값 {formatKg(baselineRow.amount)} → 기록값 {formatKg(m.amount)}
                  </div>
                )}
                {amountErrors[idx] && <div className="error-text" style={{ marginTop: -4 }}>{amountErrors[idx]}</div>}
                {m.material_id && (
                  <div style={{ margin: '-4px 0 8px 2px' }}>
                    <button className="btn-ghost" style={{ padding: '2px 8px', fontSize: 12 }} onClick={() => openBomEditor(m.material_id, m.name)}>
                      하위 항목 {effectiveBomMap[m.material_id]?.length > 0 ? '편집' : '만들기'}
                    </button>
                    {m.material_id in (editing.subOverrides || {}) && <span className="badge" style={{ marginLeft: 6 }}>이 기록에서 수정됨</span>}
                    {bomChanged && <span className="diff-changed" style={{ marginLeft: 6 }}>하위 구성 변경</span>}
                  </div>
                )}
              </div>
              );
            })}
            {materialDiff.removed.length > 0 && (
              <div className="diff-removed-box">
                <strong style={{ color: 'var(--danger)' }}>삭제된 원료 (기준 대비)</strong>
                {materialDiff.removed.map((m, i) => (
                  <div key={i} className="detail-kv-row">
                    <span className="k">{m.name || m.material_name}</span>
                    <span>{formatKg(m.amount)}</span>
                  </div>
                ))}
              </div>
            )}
            <p className="hint-text">목록에 없는 원료명을 입력하면 저장 시 원료 목록에 자동으로 등록됩니다.</p>
            <details className="field-details">
              <summary>원료 순서 변경</summary>
              <p className="hint-text">원료 역할은 [설정 &gt; 원료 관리]에서만 지정합니다.</p>
              {editing.materials.filter((m) => m.name.trim()).map((m) => {
                const idx = editing.materials.indexOf(m);
                return (
                  <div className="material-row" key={idx}>
                    <span style={{ flex: 1, fontSize: 13 }}>{m.name}</span>
                    <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>{m.role || '역할 미설정'}</span>
                    <button className="btn-ghost" onClick={() => moveMaterialRow(idx, -1)} disabled={idx === 0}>↑</button>
                    <button className="btn-ghost" onClick={() => moveMaterialRow(idx, 1)} disabled={idx === editing.materials.length - 1}>↓</button>
                  </div>
                );
              })}
            </details>
            <div style={{ textAlign: 'right', fontSize: 13, color: Object.keys(amountErrors).length ? 'var(--danger)' : 'var(--text-muted)', marginBottom: 12 }}>
              {Object.keys(amountErrors).length ? '총량: 입력값 확인 필요 (오류 있는 원료 제외)' : `총량: ${totalLines.length ? totalLines.join(' + ') : '0'}`}
            </div>

            {editing.materials.some((m) => m.material_id && effectiveBomMap[m.material_id]?.length > 0) && (
              <div className="card" style={{ marginBottom: 12 }}>
                <div className="section-title" style={{ marginTop: 0, fontSize: 13 }}>원자재 환산 총계 (하위 구성 반영)</div>
                <p className="hint-text" style={{ marginTop: -4 }}>
                  하위 구성이 등록된 원료는 그 하위 원료로 풀어서 합산한 값입니다. 질량·부피 단위는 통일해서 합산하며, 같은 원자재가
                  여러 원료에서 나오면 실제 환산량은 더하고 괄호의 기준 kg는 출처별로 따로 보여줍니다(기준값끼리는 합산하지 않음).
                </p>
                {rawTotalErrors.map((msg, i) => <div className="error-text" key={i}>{msg}</div>)}
                {rawTotals.map((t) => {
                  const multiSource = t.sources.length > 1 || t.sources.some((s) => s.baseAmount != null);
                  // 직접 수정(하위 항목 편집에서 이 원료명·입력량을 바꿈) 여부만 본다 - 비례 환산·총량·액비 변경으로
                  // 계산값만 달라진 출처는 여기서 바뀌지 않는다(기본색 유지).
                  const defChangedFor = (s) => baselineActive && !!s.parentMaterialId && rawTotalsDefChangedByParent[s.parentMaterialId]?.has(String(s.componentMaterialId));
                  const rowChanged = t.sources.some(defChangedFor);
                  return (
                    <div key={`${t.name}__${t.unit || ''}`} style={{ marginBottom: multiSource ? 8 : 2 }}>
                      <div className="detail-kv-row">
                        <span className={rowChanged ? 'k diff-changed' : 'k'}>{t.name}</span>
                        <span className={rowChanged ? 'diff-changed' : undefined}>{isNonMassUnit(t.unit) ? `${t.amount} ${t.unit}` : formatKg(t.amount)}</span>
                      </div>
                      {multiSource && t.sources.map((s, i) => {
                        const changed = defChangedFor(s);
                        return (
                          <div key={i} style={{ fontSize: 12, color: changed ? 'var(--danger)' : 'var(--text-muted)', paddingLeft: 10 }}>
                            {s.parentName}분 {isNonMassUnit(s.scaledUnit) ? `${s.scaledAmount} ${s.scaledUnit}` : formatKg(s.scaledAmount)}
                            {s.baseAmount != null && (
                              <>
                                {' '}(기준 {isNonMassUnit(s.baseUnit) ? `${s.baseAmount} ${s.baseUnit}` : formatKg(s.baseAmount)}
                                {changed && <span className="badge badge-changed" style={{ marginLeft: 4 }}>직접 수정</span>})
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}

            <details className="detail-section" open={weatherOpen} onToggle={(e) => setWeatherOpen(e.target.open)}>
            <summary className="section-title detail-summary" style={{ marginTop: 0 }}>날씨·참고정보</summary>
            <div className="section-title" style={{ marginTop: 0 }}>외부 날씨 참고값</div>
            <p className="hint-text" style={{ marginTop: -4 }}>
              설정된 장소·발포 날짜·시각 기준으로 외부에서 자동 조회한 참고값입니다. 현장 실측값이 아니며, 공급자가 제공하는 시간 단위(1시간 간격)로 가장 가까운 자료를 보여줄 뿐 발포 시각과 정확히 일치한다고 볼 수 없습니다.
            </p>
            {weatherState.pending && (
              editing.weather_meta
                ? <p className="hint-text" style={{ color: '#b8860b' }}>이전 시각의 값 · 갱신 중</p>
                : <p className="empty">외부 날씨 조회 중…</p>
            )}
            {!weatherState.pending && weatherState.available === false && (
              <p className="hint-text" style={{ color: 'var(--danger)' }}>{weatherState.message || '외부 날씨를 조회할 수 없습니다.'} 아래 현장 값을 직접 입력하거나 날짜·시각을 다시 확인한 뒤 재조회하세요.</p>
            )}
            <div className="grid grid-2">
              <div className="field">
                <label htmlFor="pd-outdoor-temp-ref">외부 기온 참고값 (°C)</label>
                <input id="pd-outdoor-temp-ref" type="number" value={editing.weather_meta?.auto_temp_c ?? ''} disabled placeholder="-" />
              </div>
              <div className="field">
                <label htmlFor="pd-outdoor-hum-ref">외부 습도 참고값 (%)</label>
                <input id="pd-outdoor-hum-ref" type="number" value={editing.weather_meta?.auto_humidity_pct ?? ''} disabled placeholder="-" />
              </div>
            </div>
            {editing.weather_meta && (
              <p className="hint-text" style={{ marginTop: -4 }}>
                데이터 기준 시각 {editing.weather_meta.observed_at ? formatKstDisplay(editing.weather_meta.observed_at) : '-'}
                {' '}· {editing.weather_meta.provider}({editing.weather_meta.data_kind === 'forecast' ? '예보' : '모델(재분석) · 관측값 아님'})
              </p>
            )}

            <div className="section-title">현장 측정값</div>
            <p className="hint-text" style={{ marginTop: -4 }}>
              현장 온습도계로 실제 측정한 값을 입력하세요(생산조건의 실내온도·습도와 같은 값이라 여기 한 곳에만 입력합니다). 직접 입력하지 않은 항목은 위 외부 참고값이 자동으로 채워지며({'"'}외부 참고값{'"'} 배지로 표시), 실제 현장 측정값이 아닙니다.
            </p>
            <div className="grid grid-2">
              <div className="field">
                <label htmlFor="pd-outdoor-temp">현장 실내온도 (°C){editing.outdoor_temp_source === 'manual' && <span className="badge" style={{ marginLeft: 6 }}>현장 입력</span>}{editing.outdoor_temp_source === 'auto_weather' && <span className="badge" style={{ marginLeft: 6, background: '#eef5ff' }}>외부 참고값</span>}</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  {/* type="number"는 '-' 하나만 있는 중간 입력값을 브라우저가 받아들이지 않아(빈칸으로
                      지워버림) 부호만 먼저 누르는 조작이 안 보였다 - text+inputMode로 바꿔 그대로 보이게 한다. */}
                  <input
                    id="pd-outdoor-temp" type="text" inputMode="decimal" value={editing.outdoor_temp_c} style={{ flex: 1 }}
                    onChange={(e) => updateOutdoorValue('outdoor_temp_c', 'outdoor_temp_source', e.target.value)}
                  />
                  <button
                    type="button" className="btn-ghost" style={{ flexShrink: 0 }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => updateOutdoorValue('outdoor_temp_c', 'outdoor_temp_source', toggleSign(editing.outdoor_temp_c))}
                    title="부호 바꾸기(일부 모바일은 숫자판에 '-' 키가 없어 버튼으로 바꿉니다)"
                  >
                    ±
                  </button>
                </div>
              </div>
              <div className="field">
                <label htmlFor="pd-outdoor-hum">현장 실내습도 (%){editing.outdoor_humidity_source === 'manual' && <span className="badge" style={{ marginLeft: 6 }}>현장 입력</span>}{editing.outdoor_humidity_source === 'auto_weather' && <span className="badge" style={{ marginLeft: 6, background: '#eef5ff' }}>외부 참고값</span>}</label>
                <input
                  id="pd-outdoor-hum" type="number" step="any" value={editing.outdoor_humidity_pct}
                  onChange={(e) => updateOutdoorValue('outdoor_humidity_pct', 'outdoor_humidity_source', e.target.value)}
                />
              </div>
            </div>
            {(editing.outdoor_temp_source === 'manual' || editing.outdoor_humidity_source === 'manual') && editing.weather_meta && (
              <p className="hint-text" style={{ marginTop: -4 }}>
                현장 입력으로 전환된 항목이 있습니다. 다시 적용하면 현재 입력값을 위 외부 참고값으로 교체합니다.
                <button type="button" className="btn-ghost" style={{ marginLeft: 8, padding: '2px 8px', fontSize: 12 }} onClick={() => setConfirmWeatherReapply(true)}>날씨값 다시 적용</button>
              </p>
            )}
            </details>

            <div className="section-title">생산조건</div>
            <div className="grid grid-2">
              {varDefs.filter((v) => !COMPUTED_VAR_KEYS.includes(v.variable_key) && !HIDDEN_VAR_KEYS.includes(v.variable_key) && !MERGED_OUTDOOR_VAR_KEYS.includes(v.variable_key)).map((v) => {
                const varChanged = variableDiff.has(v.variable_key);
                return (
                  <div className="field" key={v.variable_key}>
                    <label htmlFor={`pv-${v.variable_key}`} className={varChanged ? 'diff-changed-primary' : undefined}>
                      {v.label}{v.unit ? ` (${v.unit})` : ''}{varChanged && <span className="badge badge-changed-primary" style={{ marginLeft: 6 }}>변경</span>}
                    </label>
                    <input
                      id={`pv-${v.variable_key}`} type="number" step="any" value={editing.variables[v.variable_key] ?? ''}
                      onChange={(e) => updateVar(v.variable_key, e.target.value)}
                      style={varErrors[v.variable_key] ? { borderColor: 'var(--danger)' } : varChanged ? { color: 'var(--primary-dark)', fontWeight: 700, borderColor: 'var(--primary)' } : undefined}
                      data-invalid={varErrors[v.variable_key] ? true : undefined}
                    />
                    {varChanged && <div className="diff-changed-primary" style={{ fontSize: 12 }}>기준값 {editing.baseline.variables[v.variable_key]} → 기록값 {editing.variables[v.variable_key] ?? '미입력'}</div>}
                    {varErrors[v.variable_key] && <div className="error-text" style={{ marginTop: 2 }}>{varErrors[v.variable_key]}</div>}
                  </div>
                );
              })}
            </div>

            {/* Polyol/MDI/액비 - 원료 행 역할(Polyol/MDI) 지정 합계로 자동 계산해 일관되게 저장한다(검색·배합계산도
                이 값을 그대로 쓴다). 직접 입력은 중복으로 어긋날 수 있어 기본 화면에 두지 않고 '예외 수정'에서만 허용한다. */}
            <p className="hint-text">
              Polyol {polyolFromRoles != null ? `${polyolFromRoles} kg` : '미계산(Polyol 역할 원료 없음)'}
              {' · '}MDI {mdiFromRoles != null ? `${mdiFromRoles} kg` : '미계산(MDI 역할 원료 없음)'}
              {' · '}액비 {liquidRatioDisplay} — 원료 행의 역할로 자동 계산됩니다. 액비를 바꾸려면 위 [액비 변경하기]를 쓰세요.
            </p>
            <details className="field-details">
              <summary>Polyol·MDI 예외 수정 (직접 입력, 특별한 경우에만 사용)</summary>
              <p className="hint-text">켜면 위 자동 계산값 대신 직접 입력한 값이 저장됩니다. 끄면 다시 원료 합계로 계산된 값을 씁니다.</p>
              <div className="grid grid-2">
                {varDefs.filter((v) => COMPUTED_VAR_KEYS.includes(v.variable_key) && v.variable_key !== 'liquid_ratio').map((v) => {
                  const overridden = !!editing.varOverrides?.[v.variable_key];
                  return (
                    <div className="field" key={v.variable_key}>
                      <label htmlFor={`pv-${v.variable_key}`} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <input type="checkbox" checked={overridden} onChange={() => toggleVarOverride(v.variable_key)} style={{ width: 'auto' }} />
                        {v.label}{v.unit ? ` (${v.unit})` : ''} 직접 입력
                      </label>
                      <input
                        id={`pv-${v.variable_key}`} type="number" step="any"
                        value={overridden ? (editing.variables[v.variable_key] ?? '') : (computedVarByKey[v.variable_key] ?? '')}
                        onChange={(e) => updateVar(v.variable_key, e.target.value)}
                        disabled={!overridden}
                        style={varErrors[v.variable_key] ? { borderColor: 'var(--danger)' } : undefined}
                        data-invalid={varErrors[v.variable_key] ? true : undefined}
                      />
                      {varErrors[v.variable_key] && <div className="error-text" style={{ marginTop: 2 }}>{varErrors[v.variable_key]}</div>}
                    </div>
                  );
                })}
              </div>
            </details>

            <div className="section-title">메모</div>
            <div className="field">
              <label htmlFor="pd-note">특이사항</label>
              <textarea id="pd-note" rows={2} value={editing.note} onChange={(e) => updateField('note', e.target.value)} />
            </div>

            <div className="modal-actions sticky">
              {planWarnActive && (
                <span className="hint-text" style={{ color: 'var(--danger)', marginRight: 'auto', alignSelf: 'center' }}>
                  투입 미확인 - 위 안내에서 확인하거나 수정하세요
                </span>
              )}
              <button className="btn-ghost" onClick={requestClose} disabled={saving}>{canActOnProduction ? '취소' : '닫기'}</button>
              {canActOnProduction && <button className="btn-primary" onClick={save} disabled={saving}>{saving ? '기록 중…' : '기록하기'}</button>}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmClose}
        title="작성 중인 내용이 있습니다"
        message="변경한 내용이 저장되지 않았습니다. 계속 작성하시겠습니까?"
        onContinue={() => setConfirmClose(false)}
        onDiscard={() => { setConfirmClose(false); discardEditing(); }}
      />
      <ConfirmDialog
        open={confirmReplaceMaterials}
        title="원료 구성 교체"
        message="현재 입력한 원료 구성을 레시피 구성으로 교체할까요? 입력한 내용은 사라집니다."
        continueLabel="교체"
        discardLabel="취소"
        onContinue={() => { setConfirmReplaceMaterials(false); applyRecipeMaterials(pendingRecipeId); setPendingRecipeId(null); }}
        onDiscard={() => { setConfirmReplaceMaterials(false); setPendingRecipeId(null); }}
      />
      <ConfirmDialog
        open={!!confirmDelete}
        title="생산기록 삭제"
        message={confirmDelete ? `${confirmDelete.production_date} · ${confirmDelete.product_type || '-'} · 시편 ${confirmDelete.specimen_no || confirmDelete.lot || '-'} 기록을 삭제할까요? 품질검사·불량대응이 연결된 기록은 삭제되지 않고 안내만 표시됩니다. 이 작업은 되돌릴 수 없습니다.` : ''}
        continueLabel="취소" discardLabel="삭제"
        onContinue={() => setConfirmDelete(null)}
        onDiscard={doRemove}
      />
      <ConfirmDialog
        open={confirmRatioOverwrite}
        title="실제 투입값 덮어쓰기"
        message="이미 확인된 실제 투입값이 있습니다. 액비를 변경하면 그 값을 덮어씁니다. 계속할까요?"
        continueLabel="계속" discardLabel="취소"
        onContinue={doApplyRatioChange}
        onDiscard={() => setConfirmRatioOverwrite(false)}
      />
      <ConfirmDialog
        open={confirmWeatherReapply}
        title="현장 입력값을 외부 날씨 참고값으로 교체"
        message="현장에서 직접 입력한 값을 원래 조회된 외부 날씨 참고값으로 되돌립니다. 계속할까요?"
        continueLabel="계속" discardLabel="취소"
        onContinue={reapplyWeather}
        onDiscard={() => setConfirmWeatherReapply(false)}
      />

      {ratioChange && (
        <div className="modal-backdrop" onClick={() => setRatioChange(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
            <h2>액비 변경</h2>
            <p className="hint-text" style={{ marginTop: 0 }}>
              원료 총량(kg)과 액비(POL 100 : MDI R)를 바꿔 POL·MDI 계획량을 다시 나눕니다. 각 POL·MDI 그룹 안의 원료 비율은 유지됩니다.
            </p>
            <div className="grid grid-2">
              <div className="field">
                <label htmlFor="pd-new-total">새 원료 총량 (kg) - 현재 {formatKg(ratioChange.originalTotalKg)}</label>
                <input
                  id="pd-new-total" type="number" step="any" value={ratioChange.totalKg}
                  onChange={(e) => setRatioChange((r) => ({ ...r, totalKg: e.target.value }))}
                  style={ratioTotalError ? { borderColor: 'var(--danger)' } : undefined}
                />
                {ratioTotalError && <div className="error-text" style={{ marginTop: 2 }}>{ratioTotalError}</div>}
              </div>
              <div className="field">
                <label htmlFor="pd-new-ratio">새 액비 (POL 100 : MDI) - 현재 {ratioChange.originalRatio}</label>
                <input
                  id="pd-new-ratio" type="number" step="any" value={ratioChange.newRatio}
                  onChange={(e) => setRatioChange((r) => ({ ...r, newRatio: e.target.value }))}
                  style={ratioInputError ? { borderColor: 'var(--danger)' } : undefined}
                />
                {ratioInputError && <div className="error-text" style={{ marginTop: 2 }}>{ratioInputError}</div>}
              </div>
            </div>
            {!ratioTotalError && !ratioInputError && ratioPreview?.error && <div className="error-text">{ratioPreview.error}</div>}
            {!ratioTotalError && !ratioInputError && ratioPreview && !ratioPreview.error && (
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead><tr><th></th><th>POL (kg)</th><th>MDI (kg)</th><th>합계 (kg)</th></tr></thead>
                  <tbody>
                    <tr><td>변경 전</td><td>{formatKg(ratioChange.originalPolKg)}</td><td>{formatKg(ratioChange.originalMdiKg)}</td><td>{formatKg(ratioChange.originalTotalKg)}</td></tr>
                    <tr>
                      <td>변경 후</td>
                      <td style={{ fontWeight: 700, color: 'var(--primary-dark)' }}>{formatKg(ratioPreview.polKg)}</td>
                      <td style={{ fontWeight: 700, color: 'var(--primary-dark)' }}>{formatKg(ratioPreview.mdiKg)}</td>
                      <td style={{ fontWeight: 700, color: 'var(--primary-dark)' }}>{formatKg(ratioPreview.polKg + ratioPreview.mdiKg)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setRatioChange(null)}>취소</button>
              <button className="btn-primary" onClick={applyRatioChange} disabled={!!ratioTotalError || !!ratioInputError || !ratioPreview || !!ratioPreview.error}>적용</button>
            </div>
          </div>
        </div>
      )}

      {bomDraft && (
        <div className="modal-backdrop" onClick={() => setBomDraft(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{bomDraft.materialName} 하위 항목</h2>
            <p className="hint-text">
              여기서 바꾼 값은 <b>이 생산기록에만</b> 적용됩니다. 레시피와 다른 생산기록에는 영향을 주지 않습니다.
              기준값은 설정 &gt; 원료 관리에서, 레시피 전체에 적용되는 값은 레시피 화면에서 관리하세요. 저장해야 반영됩니다.
            </p>
            {bomError && <div className="error-text">{bomError}</div>}
            <datalist id="pm-bom-draft-options">
              {materials.filter((mm) => mm.id !== bomDraft.materialId).map((mm) => <option key={mm.id} value={mm.name} />)}
            </datalist>
            {bomDraft.rows.map((r, idx) => (
              <div className="material-row" key={idx}>
                <input list="pm-bom-draft-options" placeholder="하위 원료명" aria-label={`하위 원료명 ${idx + 1}`} value={r.name} onChange={(e) => updateBomDraftRow(idx, 'name', e.target.value)} />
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
                  기준값/레시피 값으로 되돌리기
                </button>
              )}
              <button className="btn-ghost" onClick={() => setBomDraft(null)} disabled={bomSaving}>닫기</button>
              <button className="btn-primary" onClick={saveBomDraft} disabled={bomSaving}>{bomSaving ? '저장 중…' : '저장'}</button>
            </div>
          </div>
        </div>
      )}

      {blockedDelete && (
        <div className="modal-backdrop" onClick={() => setBlockedDelete(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <h2>삭제할 수 없습니다</h2>
            <p style={{ fontSize: 13 }}>
              <strong>{blockedDelete.row.production_date} · {blockedDelete.row.product_type || '-'} · 시편 {blockedDelete.row.specimen_no || blockedDelete.row.lot || '-'}</strong> 기록에
              {' '}품질검사 {blockedDelete.impact.quality_count}건, 불량대응 {blockedDelete.impact.defect_count}건이 연결되어 있어 삭제할 수 없습니다.
            </p>
            {blockedDelete.impact.quality_count > 0 && (
              <p className="hint-text">품질검사를 삭제하려면 연결된 품질검사 화면에서 검사값을 모두 지우고 저장하세요(기존 검사 이력 관리와 같은 방식입니다).</p>
            )}
            {blockedDelete.impact.defect_count > 0 && (
              <p className="hint-text">불량 대응은 [불량 대응] 화면에서 해당 기록을 삭제할 수 있습니다.</p>
            )}
            <p className="hint-text">삭제 권한이 없다면 담당자에게 요청하세요.</p>
            <div className="modal-actions">
              {blockedDelete.impact.quality_count > 0 && (
                <button className="btn-ghost" onClick={() => { const id = blockedDelete.row.id; setBlockedDelete(null); navigate(`/quality?production_id=${id}`); }}>연결된 품질검사로 이동</button>
              )}
              {blockedDelete.impact.defect_count > 0 && (
                <button className="btn-ghost" onClick={() => { const id = blockedDelete.row.id; setBlockedDelete(null); navigate(`/search?tab=defects&production_id=${id}`); }}>연결된 불량대응으로 이동</button>
              )}
              <button className="btn-primary" onClick={() => setBlockedDelete(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}

      {revisions && (
        <div className="modal-backdrop" onClick={() => setRevisions(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>수정 이력 (생산기록 #{revisions.id})</h2>
            {revisions.list.length === 0 && <div className="empty">수정 이력이 없습니다.</div>}
            {revisions.list.map((r) => (
              <div className="card" key={r.id} style={{ marginBottom: 8, fontSize: 12 }}>
                <div style={{ color: 'var(--text-muted)', marginBottom: 4 }}>{r.revised_at} 이전 값</div>
                <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{JSON.stringify(r.snapshot, null, 2)}</pre>
              </div>
            ))}
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setRevisions(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}

      {detailId && (
        <div className="modal-backdrop" onClick={() => setDetailId(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <RecordDetailView
              id={detailId}
              embedded
              onClose={() => setDetailId(null)}
              onEdit={(id) => { setDetailId(null); openEdit({ id }); }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
