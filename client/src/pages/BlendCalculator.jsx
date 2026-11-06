import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { BOARD_PRODUCTS, BOARD_SEASONS } from '../lib/blendBoard.js';
import { referenceTotals, scaleReference } from '../lib/blend.js';
import { computeHeightCorrection } from '../lib/heightCorrection.js';
import { drawBlendResultPng, downloadCanvasPng } from '../lib/pngExport.js';
import { formatKg, WEIGHT_STEP, toggleSign } from '../lib/units.js';
import { formatKstDisplay } from '../lib/kstDate.js';
import { computeLiquidRatioDisplay } from '../lib/foam.js';
import { useAuth } from '../lib/authContext.jsx';
import { PermissionButton } from '../components/PermissionGate.jsx';
import { validateWeightAmount } from '../../../shared/validation.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { setCaptureContext } from '../lib/captureWatch.js';

// 기본 배합(목표 총량·POL·MDI)은 S·SS·Q·K/KK(내부 식별자 K_KK) 네 가지로 통일한다 - K·KK는 입력·계산·저장을
// 하나로만 다룬다. 다만 높이 보정은 K·KK의 바닥 면적이 서로 달라(176x215cm vs 190x215cm) 아래 HC_SIZE_OPTIONS처럼
// K·KK를 각각 선택해 공통 K/KK 총량에서 따로 계산한다(보정 결과만 분리, 기본 배합은 그대로 공통 유지).
const SIZE_ROWS = [
  { key: 'S', label: 'S' },
  { key: 'SS', label: 'SS' },
  { key: 'Q', label: 'Q' },
  { key: 'K_KK', label: 'K/KK' },
];
const SIZE_TARGET_FIELD = { S: 'size_target_s', SS: 'size_target_ss', Q: 'size_target_q', K_KK: 'size_target_k_kk' };
// 높이 보정 전용 사이즈 선택지 - K·KK를 따로 보여준다(설정의 치수·보정계수도 K·KK 각각 등록되어 있다).
const HC_SIZE_OPTIONS = [
  { key: 'S', label: 'S' },
  { key: 'SS', label: 'SS' },
  { key: 'Q', label: 'Q' },
  { key: 'K', label: 'K' },
  { key: 'KK', label: 'KK' },
];

// '배합 계산 기록 모아보기'의 한 행이 지금 메인 배합표의 현재 등록(그 칸의 최신 배치)과 연결돼 있는지
// 보여주는 체크 - 클릭해도 이동·편집 등 동작은 없다(상위 행 클릭으로 번지지 않게 막기만 한다). 마우스
// 호버 또는 키보드 포커스로 안내를 띄우며, 모바일은 탭하면 버튼이 포커스를 받아 같은 방식으로 뜬다.
function BoardLinkCheck({ locations }) {
  if (!locations || locations.length === 0) return null;
  return (
    <button
      type="button"
      className="board-link-check"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}
      aria-label={`메인 배합표 등록 완료 · ${locations.map((l) => `${l.product_key}행 ${l.season}열`).join(', ')}`}
    >
      ✓
      <span className="board-link-tip" role="tooltip">
        <strong>메인 배합표 등록 완료</strong>
        {locations.map((l) => (
          <div key={`${l.product_key}-${l.season}`}>{l.product_key}행 · {l.season}열</div>
        ))}
      </span>
    </button>
  );
}

export default function BlendCalculator() {
  const { user, can } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [refType, setRefType] = useState('recipe'); // 'recipe' | 'production'
  const [recipes, setRecipes] = useState([]);
  const [recipeQ, setRecipeQ] = useState('');
  const [productions, setProductions] = useState([]);
  const [pickerFilter, setPickerFilter] = useState({ product_type: '', lot: '', from: '', to: '' });
  const [selectedId, setSelectedId] = useState('');
  const [refDetail, setRefDetail] = useState(null);
  const [loadingRef, setLoadingRef] = useState(false);
  const [error, setError] = useState('');
  const [targets, setTargets] = useState({ S: '', SS: '', Q: '', K_KK: '' });
  const worker = user.name; // 작업자는 로그인한 사용자 이름으로 고정된다(서버도 요청 값과 무관하게 user.name을 그대로 쓴다).
  const [downloading, setDownloading] = useState(false);
  const [downloadNote, setDownloadNote] = useState('');

  // ---------- 확정 후: 다운로드 선택 → 메인 배합판 등록 흐름 (모아보기의 과거 확정 기록에서도 재사용) ----------
  const [postConfirmStep, setPostConfirmStep] = useState(''); // '' | 'download' | 'register'
  const [registerSource, setRegisterSource] = useState(null); // { id, base_name, results } - 지금 등록 대상(새 확정 또는 모아보기의 과거 기록)
  const [boardSuggestion, setBoardSuggestion] = useState(null); // { product_key, season } | { product_key:null, season:null, reason }
  const [boardSlots, setBoardSlots] = useState([]);
  const [registerMode, setRegisterMode] = useState('choose'); // 'choose' | 'manual-pick' | 'confirm'
  const [manualSlot, setManualSlot] = useState(null); // { product_key, season }
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState('');
  const [registerDone, setRegisterDone] = useState(false);

  // 기존 계산 저장본을 기준으로 '새 계산'을 시작한다(배합판의 '이 배합으로 계산') - 원본은 건드리지 않는다.
  useEffect(() => {
    const fromCalcId = searchParams.get('fromCalcId');
    if (!fromCalcId) return;
    const sizeKey = searchParams.get('size');
    api.get(`/blend-downloads/${fromCalcId}`).then((calc) => {
      if (!calc || calc.error) return;
      setRefType(calc.ref_type);
      setSelectedId(String(calc.ref_id));
      if (!sizeKey) return;
      // sizeKey가 K·KK(보정 결과)면 공통 K/KK 입력칸에 그 보정된 총량을 채운다(K_KK 자체는 S/SS/Q처럼
      // sizes에 그대로 저장돼 있고, K·KK 보정값은 results 행에서 POL+MDI를 합산해 구한다).
      const wantsCorrectedVariant = sizeKey === 'K' || sizeKey === 'KK';
      let value = wantsCorrectedVariant ? null : calc.sizes?.[sizeKey];
      if (value == null) {
        const row = (calc.results || []).find((r) =>
          (sizeKey === 'K' && r.label === 'K 보정')
          || (sizeKey === 'KK' && r.label === 'KK 보정')
          || (sizeKey === 'K_KK' && (r.label === 'K/KK' || r.label === 'K' || r.label === 'KK'))
          || r.label === sizeKey
        );
        if (row && row.polKg != null && row.mdiKg != null) value = row.polKg + row.mdiKg;
      }
      const targetField = wantsCorrectedVariant ? 'K_KK' : sizeKey;
      if (value != null) setTargets((t) => ({ ...t, [targetField]: String(value) }));
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // [배합표] 상세 팝업의 '블럭 배합 계산'에서 들어온 경우 - 그 위치의 기준 레시피를 자동 선택한다
  // (선택되면 아래 레시피 선택 시 사이즈별 목표 총량 자동 적용 로직이 그대로 이어서 처리한다).
  // 자동 연결에 실패했을 때는 recipeNotFound=1만 붙어 있고, 임의로 레시피를 추정하지 않는다.
  useEffect(() => {
    const recipeId = searchParams.get('recipeId');
    const notFound = searchParams.get('recipeNotFound');
    if (!recipeId && !notFound) return;
    if (recipeId) {
      setRefType('recipe');
      setSelectedId(recipeId);
    } else if (notFound) {
      setError('이 위치에서 자동으로 연결할 레시피를 찾지 못했습니다. 레시피를 선택하세요.');
    }
    setSearchParams((p) => { p.delete('recipeId'); p.delete('recipeNotFound'); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- 계산 확정 ----------
  // '계산 확정'(저장)이 성공해야 다운로드할 수 있다. 확정 이후 입력(기준·목표중량·보정)이 하나라도
  // 바뀌면 지금 입력은 더 이상 확정된 결과와 같지 않으므로(= 미확정 상태) 다시 확정해야 다운로드할 수 있다 -
  // confirmedSignature를 따로 저장해 두고 매 렌더마다 지금 입력의 서명과 비교해서 판단한다(별도 '변경됨' 플래그 불필요).
  const [confirming, setConfirming] = useState(false);
  const confirmingRef = useRef(false); // 중복 클릭/동시 요청 방지용 - setState는 비동기라 즉시 막지 못해 ref로 동기 차단한다.
  const [confirmedId, setConfirmedId] = useState(null);
  const [confirmedSignature, setConfirmedSignature] = useState(null);
  const [confirmNote, setConfirmNote] = useState('');

  // 배합 계산 기록 모아보기(날짜순, 제품별 검색) - 다운로드할 때마다 여기 다시 쌓인다.
  const [logFilter, setLogFilter] = useState({ product_type: '', from: '', to: '' });
  const [logOrder, setLogOrder] = useState('desc');
  const [logRows, setLogRows] = useState([]);
  const [confirmDeleteCalc, setConfirmDeleteCalc] = useState(null); // 삭제할 계산 이력 행 - 사유 입력 대기 중
  const [deleteCalcReason, setDeleteCalcReason] = useState('');
  const [logLoading, setLogLoading] = useState(false);

  // [높이 보정하기] - 설정에 등록된 사이즈 치수·제품별 보정계수를 조회해 쓴다(계산 코드에 치수 하드코딩 금지).
  const [foamSizes, setFoamSizes] = useState([]);
  const [corrections, setCorrections] = useState([]);
  const [showHeightPanel, setShowHeightPanel] = useState(false);
  const [hcCollapsed, setHcCollapsed] = useState(false);
  const [hcSize, setHcSize] = useState('S');
  const [hcDensity, setHcDensity] = useState('');
  const [hcHeight, setHcHeight] = useState('');
  const [pos, setPos] = useState({ x: null, y: 120 }); // x=null이면 CSS 기본 위치(모바일 하단 패널 포함)
  // 같은 사이즈를 반복 보정해도 누적되지 않도록, 보정 전(최초) 목표중량을 사이즈별로 기억해 둔다.
  // 목표중량을 직접 수정하면(아래 onChange) 그 사이즈의 기준을 지워서 다음 보정은 새로 입력한 값부터 다시 시작한다.
  const [correctionBase, setCorrectionBase] = useState({});
  const [correctionMeta, setCorrectionMeta] = useState({}); // size -> 마지막 적용에 쓴 치수·계수(이력 보존용)
  // K/KK는 공통 기준 총량을 덮어쓰지 않고, K 보정·KK 보정 결과를 따로 보관한다(둘 다 없으면 보정 없음 = 공통 K/KK 한 행).
  const [kkCorrections, setKkCorrections] = useState({ K: null, KK: null });

  // 계산 이력으로 새 계산 시작 - 당시 기준(레시피/시험발포)·사이즈별 목표 총량을 그대로 입력값으로 채운다.
  // 레시피·원료·하위 구성·액비는 ref_type+ref_id를 그대로 선택하는 것만으로 아래 기존 로직이 항상 그 기준을
  // 다시 조회해 현재 값으로 채우므로(스냅샷이 아니라 실시간 조회), 여기서 따로 복원할 필요가 없다.
  // 원본 이력(logRows의 그 행)은 전혀 수정하지 않고, [계산 확정]을 눌러야만 새 이력으로 저장된다(여기서는 저장 안 함).
  const [pendingHistoryLoad, setPendingHistoryLoad] = useState(null); // 덮어쓰기 확인 대기 중인 이력 행

  function hasUnsavedWork() {
    return !!selectedId || Object.values(targets).some((v) => String(v).trim() !== '');
  }

  function loadFromHistory(row) {
    if (hasUnsavedWork()) { setPendingHistoryLoad(row); return; }
    applyHistoryLoad(row);
  }

  function applyHistoryLoad(row) {
    // 레시피의 '등록된 기본값 자동 적용' 로직이 이 불러오기 직후 끼어들어 확인창을 또 띄우지 않도록,
    // 이 레시피는 이미 처리한 것으로 표시해 둔다(요청에 "별도 불러오기 확인 단계는 추가하지 않는다"고 명시됨).
    lastAppliedRecipeIdRef.current = String(row.ref_id);
    setRefType(row.ref_type);
    setSelectedId(String(row.ref_id));
    const sizes = row.sizes || {};
    setTargets({
      S: sizes.S != null ? String(sizes.S) : '',
      SS: sizes.SS != null ? String(sizes.SS) : '',
      Q: sizes.Q != null ? String(sizes.Q) : '',
      K_KK: sizes.K_KK != null ? String(sizes.K_KK) : '',
    });
    // 높이 보정은 이력에 입력값으로 남아있지 않으므로(결과에만 반영됨) 새로 시작한다 - 임의로 값을 채우지 않는다.
    setCorrectionBase({});
    setCorrectionMeta({});
    setKkCorrections({ K: null, KK: null });
    clearConfirmation();
    setError('');
    setDownloadNote('');
    setPendingHistoryLoad(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function loadLog() {
    setLogLoading(true);
    const params = new URLSearchParams();
    if (logFilter.product_type) params.set('product_type', logFilter.product_type);
    if (logFilter.from) params.set('from', logFilter.from);
    if (logFilter.to) params.set('to', logFilter.to);
    params.set('order', logOrder);
    api.get(`/blend-downloads?${params.toString()}`).then(setLogRows).catch(() => {}).finally(() => setLogLoading(false));
  }

  // 삭제(복원 가능) - 사유를 반드시 입력해야 한다. [설정 > 재활성화 리스트 > 삭제된 계산 이력]에서 복원할 수 있다.
  async function archiveCalcRow() {
    if (!deleteCalcReason.trim()) return;
    try {
      await api.put(`/blend-downloads/${confirmDeleteCalc.id}/archive`, { reason: deleteCalcReason.trim() });
      setConfirmDeleteCalc(null);
      setDeleteCalcReason('');
      loadLog();
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(loadLog, [logFilter, logOrder]);

  useEffect(() => {
    api.get(`/recipes${recipeQ ? `?q=${encodeURIComponent(recipeQ)}` : ''}`).then(setRecipes).catch((e) => setError(e.message));
  }, [recipeQ]);
  useEffect(() => {
    api.get('/production?limit=200').then(setProductions).catch(() => {});
  }, []);

  // '모아보기' 목록의 메인 배합표 연결 체크용 - 10칸 전체의 현재 등록 상태를 가져온다. 권한이 없으면
  // 조용히 건너뛴다(체크가 안 보일 뿐 목록 자체는 그대로 쓸 수 있어야 한다).
  function loadBoardStatus() {
    api.get('/blend-board').then((res) => setBoardSlots(res.slots || [])).catch(() => {});
  }
  useEffect(loadBoardStatus, []);

  // calc_id(=이 모아보기 행의 id) -> 지금 그 calc를 가리키는 칸 목록. 교체(새 등록)로 다른 칸이 현재값이
  // 되면 자연히 여기서도 사라진다(별도 상태값을 저장하지 않고 /blend-board 응답만으로 매번 다시 계산).
  const boardStatusByCalcId = useMemo(() => {
    const map = {};
    for (const slot of boardSlots) {
      const reg = slot.registration;
      if (!reg) continue;
      (map[reg.calc_id] ||= []).push({ product_key: slot.product_key, season: slot.season });
    }
    return map;
  }, [boardSlots]);
  useEffect(() => {
    api.get('/settings/foam-sizes').then(setFoamSizes).catch(() => {});
    api.get('/settings/foam-correction').then(setCorrections).catch(() => {});
  }, []);

  const productTypes = useMemo(() => [...new Set(productions.map((r) => r.product_type).filter(Boolean))], [productions]);
  const logProductTypes = useMemo(
    () => [...new Set([...recipes.map((r) => r.product_type), ...productions.map((r) => r.product_type), ...logRows.map((r) => r.product_type)].filter(Boolean))],
    [recipes, productions, logRows]
  );
  const pickerRecords = useMemo(() => productions
    .filter((r) => !pickerFilter.product_type || r.product_type === pickerFilter.product_type)
    .filter((r) => !pickerFilter.lot || `${r.specimen_no || ''} ${r.lot || ''}`.toLowerCase().includes(pickerFilter.lot.toLowerCase()))
    .filter((r) => !pickerFilter.from || r.production_date >= pickerFilter.from)
    .filter((r) => !pickerFilter.to || r.production_date <= pickerFilter.to)
    .slice(0, 100), [productions, pickerFilter]);

  function clearConfirmation() {
    setConfirmedId(null);
    setConfirmedSignature(null);
    setConfirmNote('');
  }

  // ---------- 레시피 사이즈별 목표 총량 자동 적용 ----------
  const lastAppliedRecipeIdRef = useRef(null); // 어떤 레시피까지 적용/판단했는지(같은 레시피 재조회 시 중복 적용 방지)
  const lastAppliedDefaultsRef = useRef(null); // 마지막으로 자동 적용한 기본값(이후 수동으로 바뀌었는지 판단 기준)
  const [pendingRecipeDefaults, setPendingRecipeDefaults] = useState(null); // { recipeId, recipeName, defaults } - 덮어쓰기 확인 대기 중

  function recipeSizeDefaults(recipe) {
    return Object.fromEntries(SIZE_ROWS.map((row) => {
      const v = recipe?.[SIZE_TARGET_FIELD[row.key]];
      return [row.key, v != null ? String(v) : ''];
    }));
  }

  function resetRecipeDefaultsTracking() {
    lastAppliedRecipeIdRef.current = null;
    lastAppliedDefaultsRef.current = null;
    setPendingRecipeDefaults(null);
  }

  function applyPendingRecipeDefaults() {
    if (!pendingRecipeDefaults) return;
    setTargets(pendingRecipeDefaults.defaults);
    lastAppliedRecipeIdRef.current = pendingRecipeDefaults.recipeId;
    lastAppliedDefaultsRef.current = pendingRecipeDefaults.defaults;
    setPendingRecipeDefaults(null);
    setConfirmNote('');
    setDownloadNote('');
  }

  function keepManualTargets() {
    if (!pendingRecipeDefaults) return;
    lastAppliedRecipeIdRef.current = pendingRecipeDefaults.recipeId;
    setPendingRecipeDefaults(null);
  }

  function switchType(next) {
    setRefType(next);
    setSelectedId('');
    setRefDetail(null);
    setError('');
    setDownloadNote('');
    clearConfirmation();
    resetRecipeDefaultsTracking();
  }

  useEffect(() => {
    if (!selectedId) { setRefDetail(null); return; }
    setLoadingRef(true);
    setError('');
    setDownloadNote('');
    clearConfirmation();
    const path = refType === 'recipe' ? `/recipes/${selectedId}` : `/production/${selectedId}`;
    api.get(path).then((d) => { setRefDetail(d); setCaptureContext(d?.name || d?.recipe_name || null); }).catch((e) => setError(e.message)).finally(() => setLoadingRef(false));
  }, [refType, selectedId]);

  // 레시피 선택 시 등록된 사이즈별 목표 총량을 자동으로 채운다 - 시험발포 기록 기준에는 적용하지 않는다.
  // 지금 입력값이 비어있거나 마지막으로 자동 적용한 기본값과 같으면(=수동 수정 없음) 바로 교체하고,
  // 사용자가 직접 고친 값이 있으면 덮어쓰기 전에 확인을 받는다.
  useEffect(() => {
    if (refType !== 'recipe' || !refDetail) return;
    if (lastAppliedRecipeIdRef.current === selectedId) return;
    const defaults = recipeSizeDefaults(refDetail);
    const noManualChange = Object.values(targets).every((v) => String(v).trim() === '') || JSON.stringify(targets) === JSON.stringify(lastAppliedDefaultsRef.current);
    if (noManualChange) {
      setTargets(defaults);
      lastAppliedRecipeIdRef.current = selectedId;
      lastAppliedDefaultsRef.current = defaults;
    } else {
      setPendingRecipeDefaults({ recipeId: selectedId, recipeName: refDetail.name, defaults });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refType, refDetail, selectedId]);

  // 시험발포는 해당 기록의 실제 투입량을 쓴다(레시피의 '계획된' 투입량이 아님).
  const refMaterials = useMemo(() => (refDetail?.materials || []).map((m) => ({
    name: m.material_name, amount: m.amount, unit: m.unit, role: m.role, calc_group: m.calc_group,
  })), [refDetail]);

  const refTotals = useMemo(() => {
    if (!refDetail) return null;
    return referenceTotals(refMaterials);
  }, [refDetail, refMaterials]);

  // 공통 K/KK 기준 총량이나 기준(레시피/시험발포)이 바뀌면 K·KK 보정 결과는 더 이상 유효하지 않다 - 무효화하고
  // 다시 계산하도록 요구한다(재보정은 늘 이 공통 기준에서 새로 시작해 중복 가산을 막는다).
  useEffect(() => {
    setKkCorrections({ K: null, KK: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets.K_KK, refTotals]);

  const baseName = refDetail
    ? (refType === 'recipe' ? refDetail.name : `${refDetail.production_date || ''} ${refDetail.specimen_no || refDetail.lot || ''} (${refDetail.recipe_name || '레시피 미지정'})`)
    : '';

  function targetError(v) {
    if (v === '') return null;
    const err = validateWeightAmount(v, { label: '목표 중량' });
    if (err) return err;
    if (Number(v) <= 0) return '목표 중량은 0보다 큰 값이어야 합니다.';
    return null;
  }

  function updateTarget(key, v) {
    setTargets((t) => ({ ...t, [key]: v }));
    // 목표중량을 직접 고치면 지금까지의 높이 보정 기준은 더 이상 유효하지 않다 - 다음 보정은 이 값부터 새로 시작한다.
    setCorrectionBase((b) => { if (!(key in b)) return b; const n = { ...b }; delete n[key]; return n; });
    setCorrectionMeta((m) => { if (!(key in m)) return m; const n = { ...m }; delete n[key]; return n; });
    // 입력이 바뀌면 미확정 상태가 된다 - 이전 확정/다운로드 성공 안내는 지금 상태와 맞지 않으므로 지운다.
    setConfirmNote('');
    setDownloadNote('');
  }

  const rows = useMemo(() => SIZE_ROWS.map((row) => {
    const raw = targets[row.key];
    const err = targetError(raw);
    if (!refTotals || refTotals.error || err || raw === '') {
      return { ...row, polKg: null, mdiKg: null, error: err };
    }
    const scaled = scaleReference(refTotals, raw);
    return { ...row, polKg: scaled?.polKg ?? null, mdiKg: scaled?.mdiKg ?? null, error: scaled ? null : '계산 불가' };
  }), [targets, refTotals]);

  // K 보정·KK 보정이 있으면 공통 K/KK 행에 덧붙여 따로 보여준다(공통 행은 그대로 두고 덮어쓰지 않음).
  // 보정이 전혀 없으면 공통 K/KK 한 행만 남는다.
  const kkCorrectionRows = useMemo(() => {
    const list = [];
    if (kkCorrections.K) list.push({ key: 'K', label: 'K 보정', polKg: kkCorrections.K.polKg, mdiKg: kkCorrections.K.mdiKg, error: null });
    if (kkCorrections.KK) list.push({ key: 'KK', label: 'KK 보정', polKg: kkCorrections.KK.polKg, mdiKg: kkCorrections.KK.mdiKg, error: null });
    return list;
  }, [kkCorrections]);
  // 화면/PNG 표시용 - 기본 S·SS·Q·K/KK 행 + (있으면) K 보정/KK 보정 행.
  const displayRows = useMemo(() => [...rows, ...kkCorrectionRows], [rows, kkCorrectionRows]);

  // 일부 사이즈만 입력해도 '계산 확정'을 허용한다: 입력한(빈칸이 아닌) 행 중 하나라도 오류가 있으면 차단하고,
  // 전부 빈칸이면 차단한다. 나머지 빈칸 행은 '—'로만 표시하고 0이나 다른 행의 값으로 채우지 않는다.
  // (이름은 canDownload지만 실제로는 '확정 가능 여부' - 다운로드 자체는 확정 후에만 가능하다. 아래 isConfirmedCurrent 참고)
  const enteredRows = rows.filter((r) => String(targets[r.key]).trim() !== '');
  const hasBlockingError = enteredRows.some((r) => r.error || r.polKg == null);
  const canDownload = !!refTotals && !refTotals.error && enteredRows.length > 0 && !hasBlockingError;

  // ---------- 높이 보정하기 ----------
  const foamSizeByKey = useMemo(() => Object.fromEntries(foamSizes.map((s) => [s.size, s])), [foamSizes]);
  function getFactorInfo(productType, size) {
    const row = corrections.find((c) => c.product_type === productType && c.size === size);
    return row ? { factor: row.factor, source: 'registered', measured_at: row.measured_at, note: row.note } : { factor: 1, source: 'default' };
  }
  const isKkSize = hcSize === 'K' || hcSize === 'KK';
  const hcDims = foamSizeByKey[hcSize];
  const hcFactorInfo = getFactorInfo(refDetail?.product_type || '', hcSize);
  // 기준(레시피 또는 레시피 연결된 생산기록)을 새로 고르면 그 레시피의 목표밀도를 우선 불러와 채운다 -
  // 이후에는 사용자가 직접 수정할 수 있고(덮어쓰지 않음), 다른 기준을 고르면 그 기준값으로 다시 채운다.
  const lastHcDensityAppliedRef = useRef(null);
  useEffect(() => {
    if (!selectedId || !refDetail) return;
    // selectedId가 바뀐 뒤에도 refDetail은 새 조회가 끝나기 전까지 이전 기준의 값을 그대로 들고 있다 -
    // 응답이 지금 선택과 실제로 일치할 때까지는(id가 같아질 때까지) 적용하지 않고 기다린다.
    if (String(refDetail.id) !== String(selectedId)) return;
    const key = `${refType}:${selectedId}`;
    if (lastHcDensityAppliedRef.current === key) return;
    lastHcDensityAppliedRef.current = key;
    const recipeDensity = refType === 'recipe'
      ? refDetail.target_density
      : recipes.find((r) => r.id === refDetail.recipe_id)?.target_density;
    setHcDensity(recipeDensity != null ? String(recipeDensity) : '');
  }, [refType, selectedId, refDetail, recipes]);
  // K·KK는 공통 K/KK 기준 총량에서 항상 새로 계산한다(보정 결과로 기준을 덮어쓰지 않으므로 재보정해도 중복 가산되지 않음).
  const hcBaseWeight = isKkSize ? targets.K_KK : (correctionBase[hcSize] ?? targets[hcSize]);
  const hcPreview = useMemo(() => computeHeightCorrection({
    widthCm: hcDims?.width_cm, depthCm: hcDims?.depth_cm, densityKgM3: hcDensity, heightCm: hcHeight,
    baseWeightKg: hcBaseWeight, factor: hcFactorInfo.factor,
  }), [hcDims, hcDensity, hcHeight, hcBaseWeight, hcFactorInfo.factor]);

  function applyHeightCorrection() {
    if (hcPreview.error) return;
    const size = hcSize;
    const meta = {
      width_cm: hcDims.width_cm, depth_cm: hcDims.depth_cm, density_kgm3: Number(hcDensity), height_cm: Number(hcHeight),
      factor: hcFactorInfo.factor, factor_source: hcFactorInfo.source,
      base_weight_kg: hcBaseWeight, correction_kg: hcPreview.roundedCorrectionKg, corrected_total_kg: hcPreview.roundedCorrectedTotalKg,
    };
    if (isKkSize) {
      const scaled = scaleReference(refTotals, hcPreview.roundedCorrectedTotalKg);
      setKkCorrections((p) => ({ ...p, [size]: { ...meta, polKg: scaled?.polKg ?? null, mdiKg: scaled?.mdiKg ?? null } }));
    } else {
      setCorrectionBase((b) => (size in b ? b : { ...b, [size]: Number(targets[size]) }));
      setCorrectionMeta((m) => ({ ...m, [size]: meta }));
      setTargets((t) => ({ ...t, [size]: String(hcPreview.roundedCorrectedTotalKg) }));
    }
    // 입력이 바뀌면 미확정 상태가 된다 - 이전 확정/다운로드 성공 안내는 지금 상태와 맞지 않으므로 지운다.
    setConfirmNote('');
    setDownloadNote('');
  }

  function onPanelDragStart(e) {
    if (window.innerWidth <= 860) return; // 모바일은 하단 패널로 고정, 드래그 없음
    const startX = e.clientX;
    const startY = e.clientY;
    const origin = { x: pos.x ?? e.currentTarget.closest('.height-correction-popup').getBoundingClientRect().left, y: pos.y };
    function onMove(ev) {
      setPos({ x: Math.max(0, origin.x + (ev.clientX - startX)), y: Math.max(0, origin.y + (ev.clientY - startY)) });
    }
    function onUp() {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  const allRowsReady = canDownload;

  // 확정 결과(POL/MDI, 사용한 치수·계수)를 PNG/저장에 함께 쓴다. K 보정/KK 보정 행은 kkCorrections에서,
  // 나머지(S/SS/Q, 공통 K/KK)는 correctionMeta에서 가져온다(겹치지 않는 키라 그대로 합쳐도 안전).
  const resultRows = useMemo(() => displayRows.map((r) => ({
    label: r.label, polKg: r.polKg, mdiKg: r.mdiKg,
    correction: kkCorrections[r.key] || correctionMeta[r.key] || null,
  })), [displayRows, correctionMeta, kkCorrections]);

  // 지금 입력(기준·목표중량·보정)을 요약한 서명 - 확정 시점의 서명과 같을 때만 "확정된 결과 그대로"로 간주한다.
  // (중간에 아무것도 안 바꿨는데 '확정'을 또 누르는 경우를 막는 데도 같은 서명을 쓴다 = 중복 확정 방지)
  function inputSignature() {
    return JSON.stringify({ refType, selectedId, targets, correctionMeta, kkCorrections });
  }
  const isConfirmedCurrent = canDownload && confirmedId != null && confirmedSignature === inputSignature();

  async function confirmCalculation() {
    if (!canDownload || confirmingRef.current) return; // ref는 즉시 반영되어 더블클릭·연타를 확실히 막는다(state는 비동기).
    if (isConfirmedCurrent) { setConfirmNote('이미 확정된 계산입니다. 입력을 바꾸지 않으면 다시 확정할 필요가 없습니다.'); return; }
    confirmingRef.current = true;
    setConfirming(true);
    setConfirmNote('');
    setError('');
    try {
      const recipeVersionSnapshot = refType === 'recipe'
        ? { type: 'recipe', id: Number(selectedId), name: refDetail?.name || null, version_label: refDetail?.version_label || null }
        : { type: 'production', id: Number(selectedId), production_date: refDetail?.production_date || null, recipe_id: refDetail?.recipe_id || null, recipe_name: refDetail?.recipe_name || refDetail?.recipe_name_snapshot || null };
      const sig = inputSignature();
      const res = await api.post('/blend-downloads', {
        ref_type: refType, ref_id: selectedId, product_type: refDetail?.product_type || null, base_name: baseName,
        sizes: Object.fromEntries(SIZE_ROWS.map((r) => [r.key, targets[r.key]])), results: resultRows,
        recipe_version_snapshot: recipeVersionSnapshot,
      });
      setConfirmedId(res.id);
      setConfirmedSignature(sig);
      setConfirmNote('계산이 확정되었습니다. 이제 PNG를 다운로드하거나 생산기록을 시작할 수 있습니다.');
      loadLog();
      setPostConfirmStep('download');
    } catch (e) {
      // 저장 실패 시 이전 확정 상태를 그대로 둔다(= 다운로드 차단 유지, 성공을 거짓으로 알리지 않음).
      setError(e.message);
      setConfirmNote('');
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
    }
  }

  async function handleDownload() {
    if (!isConfirmedCurrent) return false; // 확정 전/변경 후(미확정)에는 다운로드할 수 없다.
    setDownloading(true);
    setDownloadNote('');
    try {
      const canvas = drawBlendResultPng(baseName, resultRows);
      const filename = `블럭배합계산_${baseName.replace(/[^\w가-힣-]+/g, '_')}.png`;
      await downloadCanvasPng(canvas, filename);
      api.post('/security/download-log', { filename, target_label: baseName, download_type: 'blend_calc_png' }).catch(() => {});
      setDownloadNote('다운로드했습니다. (다운로드는 새 확정 기록을 만들지 않습니다 - 확정 시점의 기록 그대로입니다)');
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setDownloading(false);
    }
  }

  // ---------- 확정 후 흐름: 1) 다운로드 선택 2) 메인 배합판 등록 ----------
  async function downloadThenAdvance() {
    const ok = await handleDownload();
    if (ok) openRegisterStep({ id: confirmedId, base_name: baseName, results: resultRows });
    // 실패 시 같은 단계에 머물러 재시도/건너뛰기를 보여준다.
  }

  // source: { id, base_name, results } - 방금 확정한 계산 또는 '모아보기'의 과거 확정 기록(둘 다 메인 등록 대상이 될 수 있다).
  async function openRegisterStep(source) {
    setRegisterSource(source);
    setPostConfirmStep('register');
    setRegisterError('');
    setRegisterDone(false);
    setManualSlot(null);
    try {
      const [sug, board] = await Promise.all([
        api.get(`/blend-board/suggest?calc_id=${source.id}`),
        api.get('/blend-board'),
      ]);
      setBoardSuggestion(sug);
      setBoardSlots(board.slots || []);
      setRegisterMode(sug?.product_key ? 'choose' : 'manual-pick');
    } catch (e) {
      setRegisterError(e.message);
    }
  }

  // '배합 계산 기록 모아보기'의 과거 확정 기록을 메인 배합판에 등록한다 - 지금 화면 입력과 무관하게 그 저장본 그대로를 쓴다.
  function openRegisterForLogRow(row) {
    openRegisterStep({ id: row.id, base_name: row.base_name, results: row.results || [] });
  }

  function slotInfo(product_key, season) {
    return boardSlots.find((s) => s.product_key === product_key && s.season === season) || null;
  }

  function pickManualSlot(product_key, season) {
    setManualSlot({ product_key, season });
    setRegisterMode('confirm');
  }

  function useSuggestedSlot() {
    if (!boardSuggestion?.product_key) return;
    setManualSlot({ product_key: boardSuggestion.product_key, season: boardSuggestion.season });
    setRegisterMode('confirm');
  }

  async function confirmRegister() {
    if (!manualSlot || registering) return;
    setRegistering(true);
    setRegisterError('');
    try {
      const current = slotInfo(manualSlot.product_key, manualSlot.season);
      await api.post('/blend-board/register', {
        product_key: manualSlot.product_key, season: manualSlot.season, calc_id: registerSource.id,
        expected_current_id: current?.registration?.id ?? null,
      });
      setRegisterDone(true);
      loadBoardStatus(); // 교체 직후 모아보기의 연결 체크를 바로 갱신한다(이전 칸의 계산은 체크가 사라짐).
    } catch (e) {
      setRegisterError(e.message); // 충돌(409) 포함 - 기존 메인 배합은 그대로 유지된다.
    } finally {
      setRegistering(false);
    }
  }

  function closePostConfirm() {
    setPostConfirmStep('');
    setRegisterSource(null);
    setRegisterMode('choose');
    setManualSlot(null);
    setRegisterError('');
    setRegisterDone(false);
  }

  // 확정 후 입력을 다시 바꿔 미확정 상태가 되면(= isConfirmedCurrent가 false로 바뀌면) 등록 흐름을 닫는다 -
  // 재확정 전 새 값으로 다운로드·등록이 이어지지 않도록 막는다. 등록 대상이 '방금 확정한 계산'일 때만 해당하고,
  // 모아보기의 과거 기록을 등록하는 중이면(registerSource.id !== confirmedId) 지금 입력 상태와 무관하므로 닫지 않는다.
  useEffect(() => {
    if (postConfirmStep && registerSource?.id === confirmedId && !isConfirmedCurrent) closePostConfirm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConfirmedCurrent]);

  // 과거 확정 기록(모아보기 목록의 한 행)을 그 저장본 그대로 다시 PNG로 내려받는다 - 지금 화면 입력과 무관.
  async function downloadFromLogRow(row) {
    try {
      const canvas = drawBlendResultPng(row.base_name, row.results || []);
      const filename = `블럭배합계산_${(row.base_name || '기록').replace(/[^\w가-힣-]+/g, '_')}_확정본.png`;
      await downloadCanvasPng(canvas, filename);
      api.post('/security/download-log', { filename, target_label: row.base_name, download_type: 'blend_calc_png' }).catch(() => {});
    } catch (e) {
      setError(e.message);
    }
  }

  // 확정된 계산에서 바로 생산기록을 시작한다 - 제품·레시피와 그 사이즈의 목표중량(계획값)을 생산 화면에 넘긴다.
  function startProductionFromSize(sizeKey) {
    if (!isConfirmedCurrent) return;
    navigate(`/production?fromCalc=${confirmedId}&size=${encodeURIComponent(sizeKey)}`);
  }

  return (
    <div>
      <div className="page-header">
        <h1>블럭 배합 계산</h1>
        <p>기준 레시피 또는 시험발포 기록을 골라 S·SS·Q·K/KK 블럭 크기별 목표 중량에 맞춘 POL·MDI 투입량을 계산합니다. 레시피를 고르면 등록된 사이즈별 목표 총량이 자동으로 채워집니다.</p>
      </div>
      {error && <div className="error-text">{error}</div>}

      <div className="card">
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <button className={`btn-ghost${refType === 'recipe' ? ' active' : ''}`} onClick={() => switchType('recipe')} disabled={refType === 'recipe'}>레시피 기준</button>
          <button className={`btn-ghost${refType === 'production' ? ' active' : ''}`} onClick={() => switchType('production')} disabled={refType === 'production'}>시험발포 기록 기준</button>
          <button className={`btn-ghost${showHeightPanel ? ' active' : ''}`} onClick={() => setShowHeightPanel((v) => !v)}>높이 보정하기</button>
        </div>

        {refType === 'recipe' ? (
          <div className="field">
            <label htmlFor="bc-recipe">레시피 선택</label>
            <input placeholder="레시피명 검색" value={recipeQ} onChange={(e) => setRecipeQ(e.target.value)} style={{ marginBottom: 6 }} />
            <select id="bc-recipe" value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
              <option value="">선택하세요</option>
              {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        ) : (
          <>
            <div className="grid grid-3" style={{ marginBottom: 4 }}>
              <select value={pickerFilter.product_type} onChange={(e) => setPickerFilter((f) => ({ ...f, product_type: e.target.value }))}>
                <option value="">제품 전체</option>
                {productTypes.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <input placeholder="시편번호/LOT 검색" value={pickerFilter.lot} onChange={(e) => setPickerFilter((f) => ({ ...f, lot: e.target.value }))} />
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="date" aria-label="시작일" value={pickerFilter.from} onChange={(e) => setPickerFilter((f) => ({ ...f, from: e.target.value }))} />
                <input type="date" aria-label="종료일" value={pickerFilter.to} onChange={(e) => setPickerFilter((f) => ({ ...f, to: e.target.value }))} />
              </div>
            </div>
            <div className="field">
              <label htmlFor="bc-production">시험발포 기록 선택</label>
              <select id="bc-production" value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
                <option value="">선택하세요</option>
                {pickerRecords.map((r) => (
                  <option key={r.id} value={r.id}>{r.production_date} · {r.product_type || ''} · {r.recipe_name || ''} · 시편 {r.specimen_no || r.lot || ''}</option>
                ))}
              </select>
            </div>
          </>
        )}
      </div>

      {loadingRef && <p className="empty">불러오는 중…</p>}

      {refDetail && !loadingRef && (
        <div className="card">
          <div className="section-title" style={{ marginTop: 0 }}>기준: {baseName}</div>
          {refTotals?.error ? (
            <div className="error-text">{refTotals.error}</div>
          ) : (
            <p className="hint-text">기준 총 중량 {formatKg(refTotals.totalKg)} (POL {formatKg(refTotals.polKg)} / MDI {formatKg(refTotals.mdiKg)}) · 액비 {computeLiquidRatioDisplay(refTotals.polKg, refTotals.mdiKg)}</p>
          )}

          {!refTotals?.error && (
            <>
              <div className="grid grid-2" style={{ marginBottom: 12 }}>
                {SIZE_ROWS.map((row) => {
                  const err = targetError(targets[row.key]);
                  return (
                    <div className="field" key={row.key}>
                      <label>{row.label} 원료 총 중량(kg)</label>
                      <input
                        type="number" step={WEIGHT_STEP} value={targets[row.key]}
                        onChange={(e) => updateTarget(row.key, e.target.value)}
                        style={err ? { borderColor: 'var(--danger)' } : undefined}
                      />
                      {err && <div className="error-text" style={{ marginTop: 2 }}>{err}</div>}
                    </div>
                  );
                })}
                <div className="field">
                  <label>작업자</label>
                  <input value={worker} readOnly disabled style={{ color: 'var(--text-muted)' }} />
                </div>
              </div>

              <div className="desktop-table">
                <table>
                  <thead><tr><th>구분</th><th>POL kg</th><th>MDI kg</th></tr></thead>
                  <tbody>
                    {displayRows.map((r) => (
                      <tr key={r.key}>
                        <td>{r.label}</td>
                        <td>{r.polKg != null ? formatKg(r.polKg) : '—'}</td>
                        <td>{r.mdiKg != null ? formatKg(r.mdiKg) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mobile-cards">
                {displayRows.map((r) => (
                  <div className="mobile-card" key={r.key}>
                    <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>{r.label}</div>
                    <div className="row"><span className="k">POL</span><span>{r.polKg != null ? formatKg(r.polKg) : '—'}</span></div>
                    <div className="row"><span className="k">MDI</span><span>{r.mdiKg != null ? formatKg(r.mdiKg) : '—'}</span></div>
                  </div>
                ))}
              </div>

              <div className="modal-actions" style={{ justifyContent: 'flex-start', marginTop: 12, flexWrap: 'wrap' }}>
                <PermissionButton id="blend-calc-confirm-btn" pageKey="blend_calc" action="create" onClick={confirmCalculation} disabled={!allRowsReady || confirming}>
                  {confirming ? '확정 중…' : isConfirmedCurrent ? '확정됨 ✓' : '계산 확정'}
                </PermissionButton>
                <button className="btn-ghost" onClick={handleDownload} disabled={!isConfirmedCurrent || downloading} title={isConfirmedCurrent ? '' : '먼저 계산을 확정해야 다운로드할 수 있습니다.'}>
                  {downloading ? '생성 중…' : 'PNG 다운로드'}
                </button>
              </div>
              {!allRowsReady && <p className="hint-text">사이즈 중 하나 이상 목표 중량을 올바르게 입력하면 확정할 수 있습니다. (입력한 사이즈에 0·음수·숫자 오류가 있으면 차단됩니다)</p>}
              {allRowsReady && !isConfirmedCurrent && confirmedId != null && <p className="hint-text" style={{ color: 'var(--danger)' }}>확정 후 입력이 바뀌어 미확정 상태입니다. 다운로드하려면 다시 [계산 확정]을 누르세요.</p>}
              {allRowsReady && !isConfirmedCurrent && confirmedId == null && <p className="hint-text">[계산 확정]을 눌러 저장해야 PNG를 다운로드하거나 생산기록을 시작할 수 있습니다.</p>}
              {confirmNote && <p className="hint-text" style={{ color: 'var(--ok)' }}>{confirmNote}</p>}
              {downloadNote && <p className="hint-text" style={{ color: 'var(--ok)' }}>{downloadNote}</p>}

              {isConfirmedCurrent && (
                <div style={{ marginTop: 8 }}>
                  <label>확정된 계산에서 생산기록 시작</label>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {displayRows.filter((r) => r.polKg != null).map((r) => (
                      <button key={r.key} className="btn-ghost" onClick={() => startProductionFromSize(r.key)}>
                        {r.label} 사이즈로 생산 시작
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {showHeightPanel && (
        <div
          className="height-correction-popup card"
          style={pos.x != null ? { left: pos.x, top: pos.y } : undefined}
        >
          <div className="height-correction-header" onMouseDown={onPanelDragStart}>
            <strong>높이 보정하기</strong>
            <span style={{ display: 'flex', gap: 4 }}>
              <button className="btn-ghost" style={{ padding: '2px 8px', fontSize: 12 }} onClick={() => setHcCollapsed((v) => !v)}>{hcCollapsed ? '펼치기' : '접기'}</button>
              <button className="btn-ghost" style={{ padding: '2px 8px', fontSize: 12 }} onClick={() => setShowHeightPanel(false)}>닫기</button>
            </span>
          </div>
          {!hcCollapsed && (
            <div className="height-correction-body">
              <div className="field">
                <label>사이즈</label>
                <select value={hcSize} onChange={(e) => setHcSize(e.target.value)}>
                  {HC_SIZE_OPTIONS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                </select>
              </div>
              {isKkSize && (
                <p className="hint-text" style={{ marginTop: -4 }}>
                  공통 K/KK 목표 총량({targets.K_KK ? formatKg(Number(targets.K_KK)) : '미입력'}) 기준으로 {hcSize} 바닥 면적만큼 따로 보정합니다. 공통 값·반대쪽({hcSize === 'K' ? 'KK' : 'K'}) 보정은 그대로 둡니다.
                  {kkCorrections[hcSize] && <><br />이미 {hcSize} 보정이 적용되어 있습니다 - 다시 적용하면 공통 기준에서 새로 계산합니다(중복 가산 없음).</>}
                </p>
              )}
              <p className="hint-text" style={{ marginTop: -4 }}>
                {hcDims?.width_cm > 0 && hcDims?.depth_cm > 0 ? `치수: 가로 ${hcDims.width_cm}cm × 세로 ${hcDims.depth_cm}cm` : '치수 미등록 - 설정에서 먼저 등록하세요.'}
                <br />
                {hcFactorInfo.source === 'registered'
                  ? `보정계수 ${hcFactorInfo.factor}${hcFactorInfo.measured_at ? ` (측정일 ${hcFactorInfo.measured_at})` : ''}`
                  : '보정계수 미등록 - 1 적용(이론 추정값)'}
              </p>
              <div className="field"><label>밀도 D (kg/m³)</label><input type="number" step="any" value={hcDensity} onChange={(e) => setHcDensity(e.target.value)} /></div>
              <div className="field">
                <label>높이 보정 (cm, 음수=낮추기 / 양수=높이기)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  {/* type="number"는 '-' 하나만 있는 중간 입력값을 브라우저가 받아들이지 않아(빈칸으로
                      지워버림) 부호만 먼저 누르는 조작이 안 보였다 - text+inputMode로 바꿔 그대로 보이게 한다. */}
                  <input type="text" inputMode="decimal" value={hcHeight} onChange={(e) => setHcHeight(e.target.value)} style={{ flex: 1 }} />
                  <button
                    type="button" className="btn-ghost" style={{ flexShrink: 0 }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setHcHeight((v) => toggleSign(v))}
                    title="부호 바꾸기(일부 모바일은 숫자판에 '-' 키가 없어 버튼으로 바꿉니다)"
                  >
                    ±
                  </button>
                </div>
              </div>
              {hcPreview.error ? (
                <div className="error-text">{hcPreview.error}</div>
              ) : (
                <p className="hint-text">
                  현재 총량 {formatKg(hcBaseWeight)} → 보정량 {hcPreview.correctionKg >= 0 ? '+' : ''}{formatKg(hcPreview.roundedCorrectionKg)} → 보정 총량 {formatKg(hcPreview.roundedCorrectedTotalKg)}
                  {hcFactorInfo.source === 'default' && <><br />계수 미등록 상태의 결과는 원료량에 대한 이론 추정값입니다.</>}
                </p>
              )}
              <button className="btn-primary" onClick={applyHeightCorrection} disabled={!!hcPreview.error}>계산에 적용</button>
              <p className="hint-text">
                {isKkSize
                  ? `적용을 눌러야 ${hcSize} 보정 결과(${hcSize === 'K' ? 'K 보정' : 'KK 보정'} 행)로 반영됩니다. 공통 K/KK 목표 총량·다른 사이즈·원본 기록은 바뀌지 않습니다.`
                  : `적용을 눌러야 위 ${hcSize} 목표 중량에 반영됩니다. 다른 사이즈·원본 기록은 바뀌지 않습니다.`}
              </p>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={!!pendingRecipeDefaults}
        title="다른 레시피의 목표 총량으로 교체할까요?"
        message={`'${pendingRecipeDefaults?.recipeName || ''}' 레시피에 등록된 사이즈별 목표 총량으로 교체합니다. 지금 입력한 값은 사라집니다.`}
        continueLabel="직접 입력한 값 유지"
        discardLabel="새 기본값으로 교체"
        onContinue={keepManualTargets}
        onDiscard={applyPendingRecipeDefaults}
      />

      <ConfirmDialog
        open={!!pendingHistoryLoad}
        title="작성 중인 내용이 있습니다"
        message="지금 입력한 내용이 사라지고 선택한 이력의 값으로 바뀝니다. 계속할까요?"
        continueLabel="취소"
        discardLabel="이 이력으로 불러오기"
        onContinue={() => setPendingHistoryLoad(null)}
        onDiscard={() => applyHistoryLoad(pendingHistoryLoad)}
      />

      {postConfirmStep === 'download' && (
        <div className="modal-backdrop" style={{ zIndex: 60 }}>
          <div className="modal" style={{ maxWidth: 420 }}>
            <h2>이미지를 다운로드하시겠습니까?</h2>
            {error && <p className="error-text">{error}</p>}
            <p style={{ fontSize: 13 }}>확정된 계산 결과를 PNG로 저장할 수 있습니다. 다운로드하지 않아도 다음 단계(메인 배합판 등록)로 진행할 수 있습니다.</p>
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => openRegisterStep({ id: confirmedId, base_name: baseName, results: resultRows })}>건너뛰기</button>
              <button className="btn-primary" onClick={downloadThenAdvance} disabled={downloading}>{downloading ? '생성 중…' : '다운로드'}</button>
            </div>
          </div>
        </div>
      )}

      {postConfirmStep === 'register' && (
        <div className="modal-backdrop" style={{ zIndex: 60 }}>
          <div className="modal" style={{ maxWidth: 560 }}>
            <h2>메인 배합판 등록</h2>
            {registerDone ? (
              <>
                <p style={{ fontSize: 13, color: 'var(--ok)' }}>
                  {BOARD_PRODUCTS.includes(manualSlot?.product_key) ? `${manualSlot.product_key} · ${manualSlot.season}` : ''} 위치에 등록했습니다. (기존 기록은 이력으로 보존되어 되돌릴 수 있습니다)
                </p>
                <div className="modal-actions"><button className="btn-primary" onClick={closePostConfirm}>완료</button></div>
              </>
            ) : (
              <>
                {registerError && <p className="error-text">{registerError}</p>}
                {registerMode === 'choose' && (
                  <>
                    {boardSuggestion?.product_key ? (
                      <p style={{ fontSize: 13 }}>
                        기본 위치: <strong>{boardSuggestion.product_key} · {boardSuggestion.season}</strong><br />
                        현재 등록: {slotInfo(boardSuggestion.product_key, boardSuggestion.season)?.registration?.calc?.base_name || '미등록'}<br />
                        새 등록: {registerSource?.base_name}
                      </p>
                    ) : (
                      <p style={{ fontSize: 13 }}>{boardSuggestion?.reason || '기본 위치를 판별할 수 없습니다.'} 위치를 직접 선택하세요.</p>
                    )}
                    <div className="modal-actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
                      {boardSuggestion?.product_key && <button className="btn-primary" onClick={useSuggestedSlot}>기본 위치에 배치</button>}
                      <button className="btn-ghost" onClick={() => setRegisterMode('manual-pick')}>위치 지정 후 배치</button>
                      <button className="btn-ghost" onClick={closePostConfirm}>등록하지 않고 완료</button>
                    </div>
                  </>
                )}

                {registerMode === 'manual-pick' && (
                  <>
                    <p style={{ fontSize: 13 }}>등록할 칸을 선택하세요.</p>
                    <div style={{ overflowX: 'auto' }}>
                      <table>
                        <thead><tr><th>제품</th>{BOARD_SEASONS.map((s) => <th key={s}>{s}</th>)}</tr></thead>
                        <tbody>
                          {BOARD_PRODUCTS.map((p) => (
                            <tr key={p}>
                              <td>{p}</td>
                              {BOARD_SEASONS.map((s) => {
                                const info = slotInfo(p, s);
                                return (
                                  <td key={s}>
                                    <button className="btn-ghost" style={{ fontSize: 12, padding: '4px 6px' }} onClick={() => pickManualSlot(p, s)}>
                                      {info?.registration ? (info.registration.calc?.base_name || '등록됨') : '미등록'}
                                    </button>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="modal-actions"><button className="btn-ghost" onClick={closePostConfirm}>등록하지 않고 완료</button></div>
                  </>
                )}

                {registerMode === 'confirm' && manualSlot && (
                  <>
                    {boardSuggestion?.product_key && (manualSlot.product_key !== boardSuggestion.product_key || manualSlot.season !== boardSuggestion.season) && (
                      <p className="error-text">제안된 기본 위치({boardSuggestion.product_key} · {boardSuggestion.season})와 다른 위치입니다. 계속하시겠습니까?</p>
                    )}
                    <p style={{ fontSize: 13 }}>
                      위치: <strong>{manualSlot.product_key} · {manualSlot.season}</strong><br />
                      현재 등록: {slotInfo(manualSlot.product_key, manualSlot.season)?.registration?.calc?.base_name || '미등록'}<br />
                      새 등록: {registerSource?.base_name}
                    </p>
                    <div style={{ overflowX: 'auto' }}>
                      <table>
                        <thead><tr><th>구분</th><th>POL kg</th><th>MDI kg</th></tr></thead>
                        <tbody>
                          {(registerSource?.results || []).map((r) => (
                            <tr key={r.label}>
                              <td>{r.label}</td>
                              <td>{r.polKg != null ? formatKg(r.polKg) : '미입력'}</td>
                              <td>{r.mdiKg != null ? formatKg(r.mdiKg) : '미입력'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="modal-actions">
                      <button className="btn-ghost" onClick={() => setRegisterMode('manual-pick')}>다시 선택</button>
                      <button className="btn-primary" onClick={confirmRegister} disabled={registering}>{registering ? '등록 중…' : '이 위치에 배치'}</button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <div className="card">
        <div className="section-title" style={{ marginTop: 0 }}>배합 계산 기록 모아보기</div>
        <p className="hint-text" style={{ marginTop: -4 }}>[계산 확정]을 누를 때마다 쌓이는 기록입니다(레시피·시험발포 기준 모두 포함, 다운로드는 새 기록을 만들지 않습니다). 날짜순으로 정렬되며 제품으로 검색할 수 있습니다. 각 행의 [PNG 다운로드]로 그 저장본을 그대로 다시 받을 수 있습니다.</p>
        <div className="grid grid-3" style={{ marginBottom: 8 }}>
          <select value={logFilter.product_type} onChange={(e) => setLogFilter((f) => ({ ...f, product_type: e.target.value }))}>
            <option value="">제품 전체</option>
            {logProductTypes.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <div style={{ display: 'flex', gap: 6 }}>
            <input type="date" aria-label="시작일" value={logFilter.from} onChange={(e) => setLogFilter((f) => ({ ...f, from: e.target.value }))} />
            <input type="date" aria-label="종료일" value={logFilter.to} onChange={(e) => setLogFilter((f) => ({ ...f, to: e.target.value }))} />
          </div>
          <select value={logOrder} onChange={(e) => setLogOrder(e.target.value)}>
            <option value="desc">최신 날짜 먼저</option>
            <option value="asc">오래된 날짜 먼저</option>
          </select>
        </div>
        {logLoading ? (
          <p className="empty">불러오는 중…</p>
        ) : logRows.length === 0 ? (
          <p className="empty">아직 다운로드한 배합 계산 기록이 없습니다.</p>
        ) : (
          <>
            <div className="desktop-table">
              <table>
                <thead><tr><th>확정 일시</th><th>메인 연결</th><th>기준</th><th>제품</th><th>기준명</th><th>작업자</th><th>POL/MDI(kg)</th><th></th></tr></thead>
                <tbody>
                  {logRows.map((row) => (
                    <tr key={row.id}>
                      <td>{formatKstDisplay(row.downloaded_at)}</td>
                      <td style={{ textAlign: 'center' }}><BoardLinkCheck locations={boardStatusByCalcId[row.id]} /></td>
                      <td>{row.ref_type === 'recipe' ? '레시피' : '시험발포'}</td>
                      <td>{row.product_type || '-'}</td>
                      <td>{row.base_name || '-'}</td>
                      <td>{row.worker || '-'}</td>
                      <td>
                        {(row.results || []).length === 0 ? '-' : row.results.map((r) => (
                          <div key={r.label}>{r.label}: POL {r.polKg != null ? formatKg(r.polKg) : '—'} / MDI {r.mdiKg != null ? formatKg(r.mdiKg) : '—'}</div>
                        ))}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          <button className="btn-ghost" onClick={() => loadFromHistory(row)}>이 조건으로 새 계산</button>
                          <button className="btn-ghost" onClick={() => downloadFromLogRow(row)}>PNG 다운로드</button>
                          {can('blend_board', 'create') && <button className="btn-ghost" onClick={() => openRegisterForLogRow(row)} disabled={(row.results || []).every((r) => r.polKg == null)}>메인 배합판에 등록</button>}
                          <PermissionButton pageKey="blend_calc" action="delete" className="btn-danger" onClick={() => { setConfirmDeleteCalc(row); setDeleteCalcReason(''); }}>삭제</PermissionButton>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-cards">
              {logRows.map((row) => (
                <div className="mobile-card" key={row.id}>
                  <div style={{ fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
                    {formatKstDisplay(row.downloaded_at)}
                    <BoardLinkCheck locations={boardStatusByCalcId[row.id]} />
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', margin: '2px 0 6px', wordBreak: 'break-word' }}>
                    {row.ref_type === 'recipe' ? '레시피' : '시험발포'} · {row.product_type || '-'} · {row.base_name || '-'} · 작업자 {row.worker || '-'}
                  </div>
                  {(row.results || []).map((r) => (
                    <div className="row" key={r.label}>
                      <span className="k">{r.label}</span>
                      <span>POL {r.polKg != null ? formatKg(r.polKg) : '—'} / MDI {r.mdiKg != null ? formatKg(r.mdiKg) : '—'}</span>
                    </div>
                  ))}
                  <div className="mat-card-actions">
                    <button className="btn-ghost" onClick={() => loadFromHistory(row)}>이 조건으로 새 계산</button>
                    <button className="btn-ghost" onClick={() => downloadFromLogRow(row)}>PNG 다운로드</button>
                    {can('blend_board', 'create') && <button className="btn-ghost" onClick={() => openRegisterForLogRow(row)} disabled={(row.results || []).every((r) => r.polKg == null)}>메인 배합판에 등록</button>}
                    <PermissionButton pageKey="blend_calc" action="delete" className="btn-danger" onClick={() => { setConfirmDeleteCalc(row); setDeleteCalcReason(''); }}>삭제</PermissionButton>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {confirmDeleteCalc && (
        <div className="modal-backdrop" onClick={() => setConfirmDeleteCalc(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <h2>계산 이력 삭제</h2>
            <p style={{ fontSize: 13 }}>
              {formatKstDisplay(confirmDeleteCalc.downloaded_at)} · {confirmDeleteCalc.product_type || '-'} · {confirmDeleteCalc.base_name || '-'}
            </p>
            <p className="hint-text" style={{ marginTop: -4 }}>
              기본 목록에서만 제거되며, [설정 &gt; 재활성화 리스트 &gt; 삭제된 계산 이력]에서 상세 조회·복원할 수 있습니다. 원본 계산값은 유지됩니다.
            </p>
            <div className="field">
              <label htmlFor="calc-delete-reason">삭제 사유 (필수)</label>
              <input id="calc-delete-reason" value={deleteCalcReason} onChange={(e) => setDeleteCalcReason(e.target.value)} autoFocus />
            </div>
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setConfirmDeleteCalc(null)}>취소</button>
              <button className="btn-danger" onClick={archiveCalcRow} disabled={!deleteCalcReason.trim()}>삭제</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
