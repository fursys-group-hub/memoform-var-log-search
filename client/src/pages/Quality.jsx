import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import { isDirty } from '../lib/dirty.js';
import { useDirtyGuard } from '../lib/dirtyGuard.jsx';
import { validateNumber } from '../../../shared/validation.js';
import { todayLocal } from '../lib/date.js';
import { toKstDateString, kstDaysAgoDateString } from '../lib/kstDate.js';
import { qualityStatusLabel, qualityStatusClass } from '../lib/qualityStatus.js';
import { computeProposedVerdict, ISSUE_CHECK_STATES, splitIssueValue, joinIssueValue, isLegacyIssueText } from '../lib/qualityVerdict.js';
import { useIsMobile } from '../lib/useIsMobile.js';
import { useAuth } from '../lib/authContext.jsx';
import { PermissionButton } from '../components/PermissionGate.jsx';

export default function Quality() {
  const { user, can } = useAuth();
  const navigate = useNavigate();
  const guard = useDirtyGuard();
  const isMobile = useIsMobile();
  const [pickerOpen, setPickerOpen] = useState(() => !isMobile);
  const [searchParams, setSearchParams] = useSearchParams();
  const productionId = searchParams.get('production_id') || '';
  const [records, setRecords] = useState([]);
  const [recentRecords, setRecentRecords] = useState([]);
  const [recentLoading, setRecentLoading] = useState(true);
  const [pendingRecords, setPendingRecords] = useState([]); // 기간 무관 - 미검사·진행 중(합불 미판정) 전체
  const [pendingLoading, setPendingLoading] = useState(true);
  const [items, setItems] = useState([]);
  const [header, setHeader] = useState({ inspected_at: todayLocal(), inspector: user.name, note: '' });
  const [values, setValues] = useState({});
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pickerFilter, setPickerFilter] = useState({ product_type: '', lot: '', from: '', to: '' });
  const [verdictReason, setVerdictReason] = useState(''); // 판정안과 다르게(또는 판정안이 없는데) 직접 판정할 때의 사유
  const [negativeAcknowledged, setNegativeAcknowledged] = useState(false); // 음수 확인 - 값이 바뀌면 아래 effect가 다시 false로 되돌린다
  const [pendingNegativeConfirm, setPendingNegativeConfirm] = useState(null); // 저장 확인 대기 중인 andNext 값
  const [pendingSwitch, setPendingSwitch] = useState(null); // 전환하려는 대상 id (변경사항 확인 대기중)
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  // 상세 화면에서 [품질검사 입력]으로 들어온 경우 저장/취소 후 그 상세 화면으로 돌아간다.
  const returnTo = searchParams.get('return_to') === 'records' && productionId ? `/records/${productionId}` : null;
  const loadRequestRef = useRef(0);
  const initialRef = useRef(null);
  const [hasExistingResult, setHasExistingResult] = useState(false); // 서버와 동일 기준: 기존 검사결과 존재 여부로 [기록]/[수정] 권한을 구분한다.
  const requiredQualityAction = hasExistingResult ? 'edit' : 'create';

  useEffect(() => {
    // 'production' 열람 권한이 없어도 검사 대상을 고를 수 있어야 하므로, 생산기록 전체 조회가 아니라
    // 'quality' 열람 권한만으로 쓸 수 있는 최소 정보 전용 엔드포인트를 쓴다.
    api.get('/quality/candidates?limit=200').then(setRecords).catch(() => {});
    api.get('/quality/items').then(setItems).catch(() => {});
    loadPending();
    loadRecent();
  }, []);

  // 기본 화면(검사 대기): 기간과 무관하게 미검사·진행 중(합불 미판정) 전체를 최신 등록순으로 - 등록이
  // 오래됐다는 이유로 숨기지 않는다(오래 쌓인 검사 대기 건도 반드시 보여야 함).
  function loadPending() {
    setPendingLoading(true);
    api.get('/quality/candidates?order=created&status=pending&limit=500').then(setPendingRecords).catch(() => {}).finally(() => setPendingLoading(false));
  }
  // '완료 포함 전체 보기' 토글용 - 최근 7일간 등록된 발포기록(상태 무관)을 최신 등록순으로.
  function loadRecent() {
    setRecentLoading(true);
    api.get('/quality/candidates?order=created&limit=300').then(setRecentRecords).catch(() => {}).finally(() => setRecentLoading(false));
  }

  useEffect(() => {
    if (!productionId) { setValues({}); setLoading(false); initialRef.current = null; setHasExistingResult(false); return; }
    const requestId = ++loadRequestRef.current;
    setSaved(false);
    setLoading(true);
    api.get(`/quality/${productionId}`).then((results) => {
      if (requestId !== loadRequestRef.current) return; // 더 최신 선택이 있으면 이 응답은 버린다
      const v = {};
      for (const r of results) v[r.item_key] = r.value_number ?? r.value_text ?? '';
      const h = results[0]
        ? { inspected_at: results[0].inspected_at || '', inspector: results[0].inspector || '', note: results[0].note || '' }
        : { inspected_at: todayLocal(), inspector: user.name, note: '' };
      setValues(v);
      setHeader(h);
      setVerdictReason('');
      initialRef.current = { values: v, header: h };
      setHasExistingResult(results.length > 0);
      setLoading(false);
    }).catch((e) => { if (requestId === loadRequestRef.current) { setError(e.message); setLoading(false); } });
  }, [productionId]);

  function doSwitch(id) {
    loadRequestRef.current += 1; // 진행 중이던 이전 선택의 응답을 무효화
    setSearchParams(id ? { production_id: id } : {});
    setValues({});
    setVerdictReason('');
  }

  function selectProduction(id) {
    if (isDirty(initialRef.current, { values, header })) { setPendingSwitch(id); return; }
    doSwitch(id);
  }

  function requestLeave() {
    if (isDirty(initialRef.current, { values, header })) { setConfirmLeave(true); return; }
    navigate(returnTo);
  }

  // 기존 저장(PUT)과 동일한 방식 - 빈 결과로 덮어써 검사 이력을 지운다(별도 삭제 API를 두지 않는다).
  async function deleteAllResults() {
    setConfirmDeleteAll(false);
    setSaving(true);
    try {
      await api.put(`/quality/${productionId}`, { inspected_at: null, inspector: null, note: null, results: {} });
      const emptyHeader = { inspected_at: todayLocal(), inspector: user.name, note: '' };
      setValues({});
      setHeader(emptyHeader);
      initialRef.current = { values: {}, header: emptyHeader };
      setHasExistingResult(false); // 삭제 후 다음 저장은 다시 최초 저장([기록])으로 취급한다.
      guard.setDirty(false);
      setSaved(true);
      setError('');
      refreshLists(); // 검사결과 삭제도 미검사/진행중 집계에 영향을 주므로 목록을 함께 갱신한다.
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    guard.setDirty(isDirty(initialRef.current, { values, header }));
  }, [values, header]);
  useEffect(() => () => guard.setDirty(false), []); // 화면을 떠나면 해제
  // 모바일에서 생산기록을 고르고 나면 검사 입력이 먼저 보이도록 선택 영역을 접는다(PC는 항상 그대로 펼쳐둔다).
  // 사용자가 직접 펼친 뒤에는(요약을 다시 탭) 다른 입력으로 리렌더돼도 되돌리지 않는다.
  useEffect(() => { if (isMobile && productionId) setPickerOpen(false); }, [productionId, isMobile]);

  const currentRecord = records.find((r) => String(r.id) === String(productionId));
  const productType = currentRecord?.product_type || '';
  const [specs, setSpecs] = useState([]);
  useEffect(() => {
    if (!productType) { setSpecs([]); return; }
    api.get(`/settings/quality-specs?product_type=${encodeURIComponent(productType)}`).then(setSpecs).catch(() => setSpecs([]));
  }, [productType]);

  const valueErrors = useMemo(() => {
    const errs = {};
    for (const item of items) {
      if (item.data_type !== 'number') continue;
      const raw = values[item.key];
      const n = Number(raw);
      // 음수는 여기서 바로 막지 않는다 - 저장 시 별도 확인창(음수가 있습니다. 저장하시겠습니까?)을 거쳐
      // 허용한다. 최소값 미달이 아닌 다른 범위 위반(최대값 초과 등)은 그대로 막는다.
      const min = raw !== '' && Number.isFinite(n) && n < 0 ? null : item.min_value;
      const err = validateNumber(raw, { min, max: item.max_value, label: item.label });
      if (err) errs[item.key] = err;
    }
    return errs;
  }, [items, values]);

  // 제품 승인 규격(quality_product_specs)으로 합불 판정안을 계산한다. 필수 항목(밀도·경도·외관) 값이
  // 비어있으면(외관은 '미확인') '미완료'로 보고 자동 합격을 제안하지 않는다. 값이 입력되어 있는데
  // 승인 규격만 없으면 미완료로 막지 않고, 범위 판정은 참고로만 안내한다(입력값으로 합격을 줄 수 있음).
  const proposedVerdict = useMemo(() => computeProposedVerdict({ items, values, productType, specs }), [items, values, productType, specs]);
  const negativeItemKeys = proposedVerdict.negativeItems || [];
  // 값을 변경하면(어느 항목이든) 이전 저장 확인은 무효화하고 다시 검증한다.
  useEffect(() => { setNegativeAcknowledged(false); }, [values]);
  const manualVerdict = values.pass_fail || '';
  // 필수 검사가 미완료인데 '합격'을 직접 고르는 것은 사유로도 우회할 수 없다(완전 차단).
  const blocksPassWhenIncomplete = manualVerdict === '합격' && !proposedVerdict.complete;
  // 검사가 완료된 상태에서 판정안과 다르게 판정하면 사유를 남겨야 한다.
  const needsVerdictReason = (manualVerdict === '합격' || manualVerdict === '불합격') && proposedVerdict.complete && proposedVerdict.verdict !== manualVerdict;

  // 검사상태(미검사/미판정/합격/불합격)가 목록에 바로 반영되도록 저장 후 다시 불러온다.
  function refreshLists() {
    api.get('/quality/candidates?limit=200').then(setRecords).catch(() => {});
    loadPending();
    loadRecent();
  }

  // '저장 후 다음 기록 작성'을 누르면 지금 보이는 목록(검색 결과 또는 기본 목록) 중 아직 검사하지 않은
  // 다음 건을 바로 연다. 없으면 목록으로 돌아간다.
  function findNextUnchecked(excludeId) {
    const pool = filtersActive ? searchResults : recentListRows;
    return pool.find((r) => String(r.id) !== String(excludeId) && !r.quality_result_count);
  }

  async function save(andNext) {
    if (!can('quality', requiredQualityAction)) return; // 저장 버튼이 사라져도, 어떤 경로로든 호출되면 한 번 더 막는다.
    if (loading) return;
    if (Object.keys(valueErrors).length > 0) { setError('입력값을 확인하세요.'); return; }
    if (blocksPassWhenIncomplete) {
      setError(`필수 검사(밀도·경도·외관)가 모두 완료되어야 합격으로 저장할 수 있습니다 — ${proposedVerdict.reasons.join(', ')}`);
      return;
    }
    if (needsVerdictReason && !verdictReason.trim()) {
      setError(
        proposedVerdict.verdict == null
          ? '필수 검사값이 없거나 규격이 등록되지 않아 자동 판정을 제안할 수 없습니다. 직접 판정한 사유를 입력하세요.'
          : '자동 판정안과 다르게 판정했습니다. 사유를 입력하세요.'
      );
      return;
    }
    if (negativeItemKeys.length > 0 && !negativeAcknowledged) {
      setPendingNegativeConfirm({ andNext: !!andNext });
      return;
    }
    await proceedSave(andNext);
  }

  // 수정: 저장을 취소하고 첫 음수 입력칸으로 이동한다(테두리는 renderItemField에서 항상 표시).
  function editNegativeInstead() {
    setPendingNegativeConfirm(null);
    const key = negativeItemKeys[0];
    requestAnimationFrame(() => {
      const el = document.getElementById(`qi-${key}`);
      if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); }
    });
  }

  // 저장: 음수값을 그대로 저장한다(서버에도 명시적 확인을 전달).
  function confirmNegativeProceed() {
    const andNext = pendingNegativeConfirm?.andNext;
    setPendingNegativeConfirm(null);
    setNegativeAcknowledged(true);
    proceedSave(andNext);
  }

  async function proceedSave(andNext) {
    const finalNote = needsVerdictReason ? `${header.note ? `${header.note} | ` : ''}[판정 사유] ${verdictReason.trim()}` : header.note;
    setSaving(true);
    try {
      await api.put(`/quality/${productionId}`, { ...header, note: finalNote, results: values, confirm_negative: negativeItemKeys.length > 0 });
      setError('');
      initialRef.current = { values, header: { ...header, note: finalNote } };
      guard.setDirty(false);
      refreshLists();
      if (returnTo && !andNext) { navigate(returnTo); return; }
      if (andNext) {
        const next = findNextUnchecked(productionId);
        if (next) {
          const reusedHeader = { inspected_at: header.inspected_at, inspector: header.inspector, note: '' };
          setValues({});
          setHeader(reusedHeader);
          setVerdictReason('');
          initialRef.current = { values: {}, header: reusedHeader };
          doSwitch(next.id);
          setSaved(true);
          return;
        }
      }
      // 저장(또는 다음 미검사건이 없을 때의 '저장 후 다음 기록 작성') 모두 새로고침한 것처럼 입력화면을 닫고
      // 목록으로 돌아간다. '다음 기록 작성'일 때만 검사일·검사자는 이어서 쓰도록 재사용한다.
      const reusedHeader = andNext
        ? { inspected_at: header.inspected_at, inspector: header.inspector, note: '' }
        : { inspected_at: todayLocal(), inspector: '', note: '' };
      setValues({});
      setHeader(reusedHeader);
      setVerdictReason('');
      initialRef.current = { values: {}, header: reusedHeader };
      doSwitch('');
      setSaved(true);
    } catch (e) {
      setError(e.message);
      setSaved(false);
    } finally {
      setSaving(false);
    }
  }

  const hasFail = Object.values(values).includes('불합격');
  const hasAnyResult = Object.values(values).some((v) => v !== '' && v !== null && v !== undefined);

  const productTypes = useMemo(() => [...new Set(records.map((r) => r.product_type).filter(Boolean))], [records]);

  const filtersActive = !!(pickerFilter.product_type || pickerFilter.lot || pickerFilter.from || pickerFilter.to);
  function resetFilters() { setPickerFilter({ product_type: '', lot: '', from: '', to: '' }); }

  // 검색/기간 조건은 서버에 그대로 보내 조회한다(발포일 기준, 최근 200건으로 잘라낸 목록을 다시 거르지 않음) -
  // 그래야 적용한 기간·조건이 실제 결과에 정확히 반영된다(안내 문구와 조회 기준이 어긋나지 않음).
  const [searchResults, setSearchResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  useEffect(() => {
    if (!filtersActive) { setSearchResults([]); return; }
    setSearchLoading(true);
    const params = new URLSearchParams();
    if (pickerFilter.product_type) params.set('product_type', pickerFilter.product_type);
    if (pickerFilter.lot) params.set('q', pickerFilter.lot);
    if (pickerFilter.from) params.set('from', pickerFilter.from);
    if (pickerFilter.to) params.set('to', pickerFilter.to);
    params.set('limit', '500');
    api.get(`/quality/candidates?${params.toString()}`).then(setSearchResults).catch(() => {}).finally(() => setSearchLoading(false));
  }, [filtersActive, pickerFilter.product_type, pickerFilter.lot, pickerFilter.from, pickerFilter.to]);
  // 검색/기간 필터가 없을 때의 기본 화면: 기본은 '검사 대기'(미검사·진행 중) 전체를 기간 제한 없이 보여준다
  // (등록이 오래됐다고 안내 문구를 맞추려고 숨기지 않음). 완료(합격/불합격)까지 포함한 전체를 보려면 토글로
  // 전환하는데, 그 경우에는 최근 7일간 '등록'된(발포일이 아닌 created_at 기준) 기록만 최신 등록순으로 보여준다
  // (전체 이력을 다 보여주면 범위가 너무 커지므로, 상태와 무관한 '전체 보기'만 기간을 둔다).
  const [showCompleted, setShowCompleted] = useState(false);
  const recentCutoff = useMemo(() => kstDaysAgoDateString(6), []);
  const recentListRows = useMemo(
    () => (showCompleted ? recentRecords.filter((r) => toKstDateString(r.created_at) >= recentCutoff) : pendingRecords),
    [showCompleted, recentRecords, recentCutoff, pendingRecords]
  );
  const recentListLoading = showCompleted ? recentLoading : pendingLoading;
  // 항목 하나의 입력 UI - 필수(밀도·경도·외관)/추가 검사 양쪽에서 똑같이 쓴다.
  function renderItemField(item) {
    return (
      <div className="field" key={item.key}>
        <label htmlFor={`qi-${item.key}`}>{item.label}{item.unit ? ` (${item.unit})` : ''}</label>
        {item.data_type === 'pass_fail' ? (
          <>
            <div className="pf-group" role="group" aria-label={item.label} id={`qi-${item.key}`}>
              {[['합격', 'ok'], ['불합격', 'fail'], ['', 'unjudged']].map(([val, cls]) => {
                const selected = (values[item.key] ?? '') === val;
                return (
                  <button
                    key={val || 'unjudged'}
                    type="button"
                    className={`pf-btn ${cls}${selected ? ' selected' : ''}`}
                    aria-pressed={selected}
                    onClick={() => setValues((v) => ({ ...v, [item.key]: val }))}
                  >
                    {selected && <span aria-hidden="true">✓ </span>}{val || '미판정'}
                  </button>
                );
              })}
            </div>
            <div className="hint-text" style={{ margin: '4px 0 0' }}>
              {!proposedVerdict.complete
                ? `판정안: 검사 미완료 — ${proposedVerdict.reasons.join(', ')}`
                : `판정안: ${proposedVerdict.verdict}${proposedVerdict.reasons.length ? ` (${proposedVerdict.reasons.join(', ')})` : ''}`}
            </div>
            {blocksPassWhenIncomplete && (
              <div className="error-text" style={{ margin: '4px 0 0' }}>필수 검사가 완료되어야 합격으로 저장할 수 있습니다(사유로 우회할 수 없습니다).</div>
            )}
            {needsVerdictReason && (
              <div className="field" style={{ marginTop: 6 }}>
                <label htmlFor="q-verdict-reason" style={{ color: 'var(--danger)' }}>판정 변경 사유 (필수)</label>
                <input id="q-verdict-reason" value={verdictReason} onChange={(e) => setVerdictReason(e.target.value)} style={{ borderColor: 'var(--danger)' }} />
              </div>
            )}
          </>
        ) : item.data_type === 'issue_check' ? (() => {
          const { state: rawState, detail } = splitIssueValue(values[item.key] ?? '');
          const legacy = isLegacyIssueText(rawState);
          const state = legacy ? rawState : (rawState || '미확인'); // 초기값은 '미확인'(저장되기 전까지는 표시만)
          return (
            <>
              {legacy && <div className="hint-text" style={{ marginBottom: 4 }}>기존 입력값(자유 텍스트): {state} — 아래에서 선택하면 교체됩니다.</div>}
              <div className="pf-group" role="group" aria-label={item.label} id={`qi-${item.key}`}>
                {ISSUE_CHECK_STATES.map((val) => {
                  const cls = val === '이상 없음' ? 'ok' : val === '이상 있음' ? 'fail' : 'unjudged';
                  const selected = !legacy && state === val;
                  return (
                    <button
                      key={val} type="button" className={`pf-btn ${cls}${selected ? ' selected' : ''}`} aria-pressed={selected}
                      onClick={() => setValues((v) => ({ ...v, [item.key]: joinIssueValue(val, val === '이상 있음' ? detail : '') }))}
                    >
                      {selected && <span aria-hidden="true">✓ </span>}{val}
                    </button>
                  );
                })}
              </div>
              {!legacy && state === '이상 있음' && (
                <input
                  placeholder="이상 내용 상세" value={detail} style={{ marginTop: 6 }}
                  onChange={(e) => setValues((v) => ({ ...v, [item.key]: joinIssueValue('이상 있음', e.target.value) }))}
                />
              )}
            </>
          );
        })() : (
          <input
            id={`qi-${item.key}`}
            type={item.data_type === 'number' ? 'number' : 'text'}
            step="any"
            value={values[item.key] ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, [item.key]: e.target.value }))}
            style={valueErrors[item.key] || negativeItemKeys.includes(item.key) ? { borderColor: 'var(--danger)' } : undefined}
          />
        )}
        {valueErrors[item.key] && <div className="error-text" style={{ marginTop: 2 }}>{valueErrors[item.key]}</div>}
        {!valueErrors[item.key] && negativeItemKeys.includes(item.key) && (
          <div className="error-text" style={{ marginTop: 2 }}>음수입니다. 저장 시 확인이 필요합니다.</div>
        )}
      </div>
    );
  }

  const requiredItems = items.filter((i) => i.is_required);
  // 합불판정(및 판정안·변경 사유)은 '추가 검사'에 숨기지 않고 필수 항목 바로 아래에 항상 표시한다.
  const passFailItem = items.find((i) => i.data_type === 'pass_fail');
  const optionalItems = items.filter((i) => !i.is_required && i.data_type !== 'pass_fail');

  const listColumns = [
    { key: 'specimen_no', label: '시편번호', render: (r) => r.specimen_no || (r.lot ? `LOT ${r.lot}` : '-') },
    { key: 'product_type', label: '제품' },
    { key: 'production_date', label: '발포일' },
    { key: 'status', label: '검사 상태', render: (r) => <span className={`badge ${qualityStatusClass(r)}`}>{qualityStatusLabel(r)}</span> },
  ];

  return (
    <div>
      <div className="page-header">
        <h1>품질검사</h1>
        <p>생산건별 품질검사 결과를 기록하세요.</p>
      </div>
      {error && <div className="error-text">{error}</div>}
      {saved && !error && <p className="hint-text" style={{ color: 'var(--ok)' }}>저장되었습니다.</p>}

      <details className="card detail-section" open={pickerOpen} onToggle={(e) => setPickerOpen(e.target.open)}>
        <summary className="section-title detail-summary" style={{ marginTop: 0 }}>
          검사 대상 선택{currentRecord && ` - ${currentRecord.production_date} · 시편 ${currentRecord.specimen_no || currentRecord.lot || '-'}`}
        </summary>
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
        {filtersActive && (
          <div className="toolbar" style={{ marginBottom: 4 }}>
            <span className="hint-text" style={{ margin: 0 }}>
              적용 기간: {pickerFilter.from || '처음'} ~ {pickerFilter.to || '오늘'} (발포일 기준)
              {pickerFilter.product_type && ` · 제품: ${pickerFilter.product_type}`}
              {pickerFilter.lot && ` · 검색어: ${pickerFilter.lot}`}
            </span>
            <span className="spacer" />
            <button className="btn-ghost" onClick={resetFilters}>조건 초기화</button>
          </div>
        )}
        {!filtersActive && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 6 }}>
            <label style={{ margin: 0 }}>{showCompleted ? '최근 7일 전체 (최신 등록순)' : '검사 대기 · 미검사/진행 중 (전체, 최신 등록순)'}</label>
            <button className="btn-ghost" style={{ padding: '2px 8px', fontSize: 12 }} onClick={() => setShowCompleted((v) => !v)}>
              {showCompleted ? '미검사·진행 중만 보기' : '완료(합격·불합격) 포함 최근 7일 보기'}
            </button>
          </div>
        )}
        {filtersActive && <label>검색 결과</label>}
        {filtersActive ? (
          searchLoading ? (
            <p className="empty">불러오는 중…</p>
          ) : (
            <ResponsiveTable
              columns={listColumns} rows={searchResults} rowKey={(r) => r.id} onRowClick={(r) => selectProduction(r.id)}
              emptyText="조건에 맞는 발포기록이 없습니다."
            />
          )
        ) : recentListLoading ? (
          <p className="empty">불러오는 중…</p>
        ) : (
          <ResponsiveTable
            columns={listColumns} rows={recentListRows} rowKey={(r) => r.id} onRowClick={(r) => selectProduction(r.id)}
            emptyText={showCompleted ? '최근 7일간 등록된 발포기록이 없습니다.' : '검사 대기 중인 발포기록이 없습니다.'}
          />
        )}
      </details>

      {productionId && loading && (
        <div className="card"><p className="empty">불러오는 중…</p></div>
      )}

      {!productionId && !loading && records.length === 0 && (
        <div className="card"><p className="empty">생산기록이 없습니다. 먼저 [생산기록] 화면에서 기록을 등록하세요.</p></div>
      )}

      {productionId && !loading && (
        <div className="card">
          {currentRecord && <p style={{ marginTop: 0, color: 'var(--text-muted)', fontSize: 13 }}>
            {currentRecord.production_date} / {currentRecord.recipe_name || '-'} / 시편 {currentRecord.specimen_no || currentRecord.lot || '-'}
          </p>}
          <div className="grid grid-2">
            <div className="field">
              <label htmlFor="q-inspected-at">검사일</label>
              <input id="q-inspected-at" type="date" value={header.inspected_at} onChange={(e) => setHeader((h) => ({ ...h, inspected_at: e.target.value }))} />
            </div>
            <div className="field">
              <label htmlFor="q-inspector">검사자</label>
              <input id="q-inspector" value={header.inspector} readOnly disabled style={{ color: 'var(--text-muted)' }} />
            </div>
          </div>

          <div className="hint-text" style={{ color: proposedVerdict.complete ? 'var(--ok)' : 'var(--danger)', fontWeight: 600 }}>
            {proposedVerdict.complete ? '필수 검사(밀도·경도·외관) 완료' : `검사 미완료 — ${proposedVerdict.reasons.join(', ')}`}
          </div>
          <div className="grid grid-2">
            {requiredItems.map((item) => renderItemField(item))}
          </div>
          {passFailItem && renderItemField(passFailItem)}

          <details className="field-details">
            <summary>추가 검사 ({optionalItems.length}개, 비어 있어도 검사 완료 가능)</summary>
            <div className="grid grid-2">
              {optionalItems.map((item) => renderItemField(item))}
            </div>
          </details>

          <div className="field">
            <label htmlFor="q-note">비고</label>
            <textarea id="q-note" rows={2} value={header.note} onChange={(e) => setHeader((h) => ({ ...h, note: e.target.value }))} />
          </div>

          {/* .page-actions는 화면 하단에 고정(sticky)되므로 반드시 이 카드의 마지막 요소여야 한다 -
              뒤에 다른 버튼을 더 두면 스크롤 시 고정된 막대 뒤로 가려 서로 겹친다(실제 버그로 확인되어 수정). */}
          {(hasAnyResult || hasFail) && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
              {hasFail && (
                <button className="btn-danger" onClick={() => navigate(`/search?tab=defects&production_id=${productionId}&prefill=1`)}>
                  불량 대응 기록 작성
                </button>
              )}
              {hasAnyResult && (
                <PermissionButton pageKey="quality" action="delete" className="btn-danger" onClick={() => setConfirmDeleteAll(true)} disabled={saving}>검사결과 전체 삭제</PermissionButton>
              )}
            </div>
          )}
          {!can('quality', requiredQualityAction) && isDirty(initialRef.current, { values, header }) && (
            <p className="hint-text" style={{ color: 'var(--danger)' }}>
              편집 중 권한이 회수되어 더 이상 저장할 수 없습니다. 입력한 내용은 지워지지 않았으니 필요하면 복사해 두세요.
            </p>
          )}
          <div className="page-actions">
            <PermissionButton pageKey="quality" action={requiredQualityAction} onClick={() => save(false)} disabled={saving}>{saving ? '저장 중…' : '저장'}</PermissionButton>
            {can('quality', requiredQualityAction) && <button className="btn-ghost" onClick={() => save(true)} disabled={saving}>저장 후 다음 기록 작성</button>}
            {returnTo && <button className="btn-ghost" onClick={requestLeave} disabled={saving}>취소</button>}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingNegativeConfirm !== null}
        title="음수 입력 확인"
        message="음수가 있습니다. 저장하시겠습니까?"
        continueLabel="수정" discardLabel="저장"
        onContinue={editNegativeInstead}
        onDiscard={confirmNegativeProceed}
      />
      <ConfirmDialog
        open={pendingSwitch !== null}
        title="작성 중인 내용이 있습니다"
        message="변경한 내용이 저장되지 않았습니다. 다른 생산기록을 선택하면 내용이 사라집니다."
        continueLabel="계속 작성"
        discardLabel="선택 변경"
        onContinue={() => setPendingSwitch(null)}
        onDiscard={() => { const id = pendingSwitch; setPendingSwitch(null); doSwitch(id); }}
      />
      <ConfirmDialog
        open={confirmLeave}
        title="작성 중인 내용이 있습니다"
        message="변경한 내용이 저장되지 않았습니다. 상세 화면으로 돌아가면 내용이 사라집니다."
        continueLabel="계속 작성"
        discardLabel="돌아가기"
        onContinue={() => setConfirmLeave(false)}
        onDiscard={() => { setConfirmLeave(false); navigate(returnTo); }}
      />
      <ConfirmDialog
        open={confirmDeleteAll}
        title="품질검사 결과 삭제"
        message={
          currentRecord
            ? `${currentRecord.production_date} · ${currentRecord.recipe_name || '-'} · 시편 ${currentRecord.specimen_no || currentRecord.lot || '-'}의 품질검사 결과를 모두 삭제합니다. 되돌릴 수 없습니다. 삭제 권한이 없다면 담당자에게 요청하세요.`
            : '품질검사 결과를 모두 삭제합니다. 되돌릴 수 없습니다. 삭제 권한이 없다면 담당자에게 요청하세요.'
        }
        continueLabel="취소"
        discardLabel="삭제"
        onContinue={() => setConfirmDeleteAll(false)}
        onDiscard={deleteAllResults}
      />
    </div>
  );
}
