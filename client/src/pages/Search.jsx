import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import { validateNumber } from '../../../shared/validation.js';
import { todayLocal, daysAgoLocal } from '../lib/date.js';
import { toKstDateString, kstDaysAgoDateString } from '../lib/kstDate.js';
import { qualityStatusLabel, qualityStatusClass } from '../lib/qualityStatus.js';
import { loadSearchContext, saveSearchContext, markSearchInactive } from '../lib/searchContext.js';
import { sumByRole, POLYOL_ROLES, MDI_ROLES, computeLiquidRatioValue } from '../lib/foam.js';
import { useAuth } from '../lib/authContext.jsx';

const today = todayLocal;

// 검색어와 일치하는 부분만 <mark>로 강조한다 - term이 없으면 그대로 돌려준다.
function highlightMatch(text, term) {
  if (!text) return text;
  if (!term) return text;
  const idx = text.toLowerCase().indexOf(term.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark>{text.slice(idx, idx + term.length)}</mark>
      {text.slice(idx + term.length)}
    </>
  );
}

// 상세보기 등 다른 화면에 갔다 돌아왔을 때 조건·결과·스크롤 위치를 복원하기 위한 모듈 메모리 캐시.
// 같은 탭 안의 SPA 이동(새로고침 없음)에서는 이 변수만으로 충분히 빠르게 복원된다.
// 새로고침/브라우저 뒤로가기로 모듈이 다시 로드되는 경우를 위해, 조건·필터 등 민감하지 않은 값만
// sessionStorage에도 저장해 두고 모듈 로드 시점에 이걸로 초기값을 채운다(탭을 닫으면 비워짐).
// 결과 목록 자체(레시피명·생산변수 등)는 저장소에 담지 않고, 복원 시 같은 조건으로 재검색한다.
const persisted = loadSearchContext();
let pageCache = persisted ? { ...persisted, results: null, comparedKeys: [], mode: 'similarity', zeroWeight: false } : null;

// 유사검색·불량 대응 통합 화면(SearchDefects.jsx)의 '유사검색' 탭으로 쓰인다.
export function SearchView() {
  const { can } = useAuth();
  const canViewProduction = can('production', 'view');
  const [summaryRow, setSummaryRow] = useState(null); // 생산기록 열람 권한이 없을 때 - 상세로 이동 대신 보여줄 요약
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [varDefs, setVarDefs] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [qualityItems, setQualityItems] = useState([]); // 불량 항목 선택지 구성용(이상 여부 기록 항목)
  const [defectTypes, setDefectTypes] = useState([]); // 불량 항목 선택지 구성용(불량유형)
  const [conditions, setConditions] = useState(() => pageCache?.conditions || {});
  const [filters, setFilters] = useState(() => pageCache?.filters || { from: '', to: '', product_type: '', recipe_id: '', q: '', defect_item: '', defect_q: '' });
  // 지금 편집 중인 값(conditions/filters)과 '마지막으로 성공한 검색'에 실제로 쓰인 값을 분리해 둔다.
  // 분리하지 않으면, 검색이 실패(검증 오류 등)해 이전 결과가 그대로 남아있는 상태에서도
  // 화면에는 방금 수정한(아직 적용되지 않은) 조건이 "적용된 조건"으로 잘못 표시된다.
  const [appliedConditions, setAppliedConditions] = useState(() => pageCache?.appliedConditions || {});
  const [appliedFilters, setAppliedFilters] = useState(() => pageCache?.appliedFilters || { from: '', to: '', product_type: '', recipe_id: '', q: '', defect_item: '', defect_q: '' });
  const [period, setPeriod] = useState(() => pageCache?.period || '');
  const [showDetailFilters, setShowDetailFilters] = useState(() => pageCache?.showDetailFilters || false);
  const [results, setResults] = useState(() => pageCache?.results ?? null);
  const [mode, setMode] = useState(() => pageCache?.mode || 'similarity');
  const [comparedKeys, setComparedKeys] = useState(() => pageCache?.comparedKeys || []);
  const [zeroWeight, setZeroWeight] = useState(() => pageCache?.zeroWeight || false);
  // 생산기록에서 [유사 기록 찾기]로 들어온 경우 그 기록의 id - 검색 결과에서 상세로 들어가 [비교에 추가]를
  // 누르면 이 기록과 자동으로 매칭해 발포기록 비교로 넘어갈 수 있게 전달한다.
  const [originId, setOriginId] = useState(() => pageCache?.originId || null);
  const [error, setError] = useState('');
  const [searching, setSearching] = useState(false);
  const [recentRecords, setRecentRecords] = useState([]);
  const [recentLoading, setRecentLoading] = useState(true);
  const scrollRestoredRef = useRef(false);

  useEffect(() => {
    api.get('/settings/similarity').then(setVarDefs).catch(() => {});
    api.get('/recipes').then(setRecipes).catch(() => {});
    // 불량 항목 선택지 - 품질검사의 이상 여부 기록 항목(issue_check)과 불량유형에서 가져온다(사용 중인 것만).
    api.get('/quality/items').then(setQualityItems).catch(() => {});
    api.get('/defects/types').then(setDefectTypes).catch(() => {});
    // 검색 전 기본 화면: 품질검사와 동일하게 최근 7일간 '등록'된 발포기록을 최신 등록순으로 보여준다.
    // 'production' 열람 권한이 없어도 쓸 수 있도록, 생산기록 전체가 아니라 'search' 열람 권한만으로
    // 쓸 수 있는 최소 정보 전용 엔드포인트를 쓴다.
    setRecentLoading(true);
    api.get('/search/recent?order=created&limit=300').then(setRecentRecords).catch(() => {}).finally(() => setRecentLoading(false));
  }, []);

  // 불량 항목 선택지 - 품질검사 이상여부 항목 + 불량유형을 합치고, 같은 이름은 한 번만 보여준다.
  const defectOptions = useMemo(() => {
    const seen = new Set();
    const opts = [];
    for (const i of qualityItems.filter((q) => q.data_type === 'issue_check')) {
      if (seen.has(i.label)) continue;
      seen.add(i.label);
      opts.push(i.label);
    }
    for (const t of defectTypes) {
      if (seen.has(t.label)) continue;
      seen.add(t.label);
      opts.push(t.label);
    }
    return opts;
  }, [qualityItems, defectTypes]);

  const recentCutoff = useMemo(() => kstDaysAgoDateString(6), []);
  const recentListRows = useMemo(
    () => recentRecords.filter((r) => toKstDateString(r.created_at) >= recentCutoff),
    [recentRecords, recentCutoff]
  );
  const recentListColumns = [
    { key: 'specimen_no', label: '시편번호', render: (r) => r.specimen_no || (r.lot ? `LOT ${r.lot}` : '-') },
    { key: 'product_type', label: '제품' },
    { key: 'production_date', label: '발포일' },
    { key: 'status', label: '검사 상태', render: (r) => <span className={`badge ${qualityStatusClass(r)}`}>{qualityStatusLabel(r)}</span> },
  ];
  function goToRecent(id) {
    // 'production' 열람 권한이 없으면 상세 화면 자체에 못 들어가므로, 이미 가진 최소 정보로 만든
    // 요약 팝업만 보여준다(생산기록 전체 조회로 이어지는 이동은 하지 않음).
    if (!canViewProduction) { setSummaryRow(recentListRows.find((r) => r.id === id) || null); return; }
    markSearchInactive(); // 검색 결과가 아니라 최근 목록에서 들어왔으므로, 상세화면 뒤로가기는 '기록 목록으로'가 되게 한다.
    navigate(`/records/${id}`);
  }

  useEffect(() => {
    // results가 바뀔 때마다 resultIds도 pageCache에 반드시 같이 반영해야 한다 - 여기서 빠지면
    // goTo()가 읽는 pageCache.resultIds가 항상 묵은(undefined) 값이 되어 상세 화면에 순서가 전달되지 않는다.
    const resultIds = results ? results.map((r) => r.id) : pageCache?.resultIds || null;
    pageCache = { ...pageCache, conditions, filters, appliedConditions, appliedFilters, period, showDetailFilters, results, mode, comparedKeys, zeroWeight, resultIds, originId };
    saveSearchContext({ conditions, filters, period, showDetailFilters, scrollY: pageCache.scrollY, active: true, resultIds, originId });
  }, [conditions, filters, appliedConditions, appliedFilters, period, showDetailFilters, results, mode, comparedKeys, zeroWeight, originId]);

  // 새로고침 등으로 결과가 비워진 채 복원된 경우, 같은 조건으로 한 번만 자동 재검색한다.
  useEffect(() => {
    if (results === null && (Object.keys(conditions).length > 0 || Object.values(filters).some(Boolean))) {
      runSearch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 결과가 (재검색을 포함해) 실제로 렌더된 뒤에 스크롤 위치를 한 번 복원한다.
  useEffect(() => {
    if (scrollRestoredRef.current) return;
    const y = pageCache?.scrollY;
    if (y == null || results === null) return;
    scrollRestoredRef.current = true;
    requestAnimationFrame(() => window.scrollTo(0, y));
  }, [results]);

  function goTo(path) {
    // pageCache가 아니라 현재 컴포넌트 state(results)에서 바로 계산한다 - effect 반영 시점에
    // 기대지 않고 클릭 시점의 실제 결과 순서를 그대로 전달하기 위함이다.
    const resultIds = results ? results.map((r) => r.id) : pageCache?.resultIds || null;
    pageCache = { ...pageCache, scrollY: window.scrollY, resultIds, originId };
    saveSearchContext({ conditions, filters, period, showDetailFilters, scrollY: window.scrollY, active: true, resultIds, originId });
    navigate(path);
  }

  const enabledVars = varDefs.filter((v) => v.is_enabled);
  const disabledVars = varDefs.filter((v) => !v.is_enabled);

  function resetSearch() {
    pageCache = { ...pageCache, resultIds: null, scrollY: undefined, originId: null };
    setConditions({});
    setFilters({ from: '', to: '', product_type: '', recipe_id: '', q: '', defect_item: '', defect_q: '' });
    setAppliedConditions({});
    setAppliedFilters({ from: '', to: '', product_type: '', recipe_id: '', q: '', defect_item: '', defect_q: '' });
    setPeriod('');
    setResults(null);
    setError('');
    setOriginId(null);
  }

  function applyPeriod(p) {
    setPeriod(p);
    if (p === '') { setFilters((f) => ({ ...f, from: '', to: '' })); return; }
    const toStr = today();
    let fromStr = toStr;
    if (p === '7d') fromStr = daysAgoLocal(7);
    if (p === '30d') fromStr = daysAgoLocal(30);
    setFilters((f) => ({ ...f, from: fromStr, to: toStr }));
  }

  // 마지막으로 성공한 검색 조건만 '적용된 조건'으로 보여준다(지금 편집 중인 값이 아니다).
  const appliedSummary = useMemo(() => {
    const parts = [];
    for (const v of enabledVars) {
      if (appliedConditions[v.variable_key] !== '' && appliedConditions[v.variable_key] != null) parts.push(`${v.label}=${appliedConditions[v.variable_key]}`);
    }
    if (appliedFilters.product_type) parts.push(`제품=${appliedFilters.product_type}`);
    if (appliedFilters.q) parts.push(`시편번호=${appliedFilters.q}`);
    if (appliedFilters.recipe_id) parts.push(`레시피=${recipes.find((r) => String(r.id) === String(appliedFilters.recipe_id))?.name || appliedFilters.recipe_id}`);
    if (appliedFilters.from || appliedFilters.to) parts.push(`기간=${appliedFilters.from || '…'}~${appliedFilters.to || '…'}`);
    if (appliedFilters.defect_item) parts.push(`불량 항목=${appliedFilters.defect_item}`);
    if (appliedFilters.defect_q) parts.push(`불량 내용="${appliedFilters.defect_q}"`);
    return parts.join(', ');
  }, [appliedConditions, appliedFilters, enabledVars, recipes]);

  // 유사조건(수치) 없이 목록만 보여줄 때 - 기본 필터가 하나라도 적용됐으면 '조건 없음'이 아니라 '필터 적용'으로 표시한다.
  const hasAppliedFilters = useMemo(() => Object.values(appliedFilters).some((v) => v !== '' && v != null), [appliedFilters]);

  // 지금 편집 중인 조건이 마지막으로 성공한 검색과 달라졌는데도 결과는 그대로 남아있는 상태 -
  // 이때는 "적용된 조건"에 아직 적용되지 않은 값을 보여주면 결과와 어긋나 보이므로 대신 안내만 한다.
  // appliedFilters.defect_q는 공백을 제거한 값이므로, 끝에 공백만 더 입력한 상태를 '조건이 바뀜'으로 오인하지
  // 않도록 같은 방식(trim)으로 맞춰서 비교한다.
  const conditionsStale = results !== null
    && (JSON.stringify(conditions) !== JSON.stringify(appliedConditions)
      || JSON.stringify({ ...filters, defect_q: (filters.defect_q || '').trim() }) !== JSON.stringify(appliedFilters));

  const conditionErrors = useMemo(() => {
    const errs = {};
    for (const v of enabledVars) {
      const err = validateNumber(conditions[v.variable_key], { min: v.min_value, max: v.max_value, label: v.label });
      if (err) errs[v.variable_key] = err;
    }
    return errs;
  }, [conditions, varDefs]);

  // overrideConditions/overrideFilters를 주면 그 값으로 바로 검색한다(예: 생산기록에서 '유사 기록 찾기'로
  // 들어와 conditions state 반영을 기다리지 않고 즉시 검색해야 하는 경우). 없으면 지금 입력된 state를 쓴다.
  async function runSearch(overrideConditions, overrideFilters) {
    setError('');
    const useConditions = overrideConditions || conditions;
    // 검색어 앞뒤 공백은 제거한 값으로 통일한다 - 검색·강조·적용된 조건 표시가 항상 같은 값을 쓰도록
    // 여기서 한 번만 다듬고, 이후 appliedFilters에 그대로 남겨 강조·표시에 재사용한다.
    const rawFilters = overrideFilters || filters;
    const useFilters = { ...rawFilters, defect_q: (rawFilters.defect_q || '').trim() };
    const errs = {};
    for (const v of enabledVars) {
      const err = validateNumber(useConditions[v.variable_key], { min: v.min_value, max: v.max_value, label: v.label });
      if (err) errs[v.variable_key] = err;
    }
    if (Object.keys(errs).length > 0) { setError('검색 조건 값을 확인하세요. 입력한 값 옆의 안내를 참고하세요.'); return; }
    setSearching(true);
    try {
      const cleanConditions = Object.fromEntries(Object.entries(useConditions).filter(([, v]) => v !== '' && v != null));
      const cleanFilters = Object.fromEntries(Object.entries(useFilters).filter(([, v]) => v !== '' && v != null));
      const data = await api.post('/search/similarity', { conditions: cleanConditions, filters: cleanFilters, limit: 20 });
      setResults(data.results);
      setMode(data.mode);
      setComparedKeys(data.compared_keys || []);
      setZeroWeight(!!data.zero_weight);
      // 이번에 실제로 서버에 보내 성공한 값만 '적용된 조건'으로 남긴다.
      setAppliedConditions(useConditions);
      setAppliedFilters(useFilters);
    } catch (e) {
      setError(`검색을 처리하지 못했습니다: ${e.message} — 조건을 줄이거나 잠시 후 다시 시도하세요.`);
    } finally {
      setSearching(false);
    }
  }

  // 생산기록 상세의 [유사 기록 찾기]에서 ?fromProduction=ID 로 들어오면 그 기록의 원료·생산조건을 조건으로 채운다.
  // Polyol/MDI/액비는 저장된 값이 아니라 역할 지정 원료 합계로 다시 계산해 넣는다(실제 투입량과 항상 일치하도록).
  useEffect(() => {
    const fromProd = searchParams.get('fromProduction');
    if (!fromProd || varDefs.length === 0) return;
    (async () => {
      try {
        const detail = await api.get(`/production/${fromProd}`);
        const vals = {};
        for (const v of detail.variables) if (v.value_number != null) vals[v.variable_key] = v.value_number;
        const pol = sumByRole(detail.materials, POLYOL_ROLES);
        const mdi = sumByRole(detail.materials, MDI_ROLES);
        if (pol != null) vals.polyol_kg = pol;
        if (mdi != null) vals.mdi_kg = mdi;
        const ratio = computeLiquidRatioValue(pol, mdi);
        if (ratio != null) vals.liquid_ratio = ratio;
        // 이전 검색에 남아있던 시편번호·기간·레시피 등 필터는 모두 지우고, 선택한 기록의 조건만 반영한다
        // (화면 조건과 실제 검색 조건이 어긋나지 않도록).
        const nextFilters = { from: '', to: '', product_type: detail.product_type || '', recipe_id: '', q: '', defect_item: '', defect_q: '' };
        setConditions(vals);
        setFilters(nextFilters);
        setShowDetailFilters(true);
        setOriginId(Number(fromProd));
        await runSearch(vals, nextFilters);
      } catch (e) {
        setError(e.message);
      }
    })();
    setSearchParams((p) => { p.delete('fromProduction'); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [varDefs]);

  return (
    <div>
      <p className="hint-text" style={{ marginTop: 0 }}>유사조건 검색은 검색 중요도 기반으로 정렬합니다. (AI 미사용)</p>
      {error && <div className="error-text">{error}</div>}

      <div className="card">
        <label>기본 필터</label>
        <div className="grid grid-3">
          <div className="field">
            <label htmlFor="s-product">제품</label>
            <input id="s-product" value={filters.product_type} onChange={(e) => setFilters((f) => ({ ...f, product_type: e.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="s-specimen">시편번호</label>
            <input id="s-specimen" placeholder="시편번호/LOT" value={filters.q} onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))} />
          </div>
          <div className="field">
            <label>기간</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input type="date" aria-label="시작일" placeholder="시작일" value={filters.from} onChange={(e) => { setPeriod(''); setFilters((f) => ({ ...f, from: e.target.value })); }} />
              <span style={{ alignSelf: 'center', fontSize: 12, color: 'var(--text-muted)' }}>~</span>
              <input type="date" aria-label="종료일" placeholder="종료일" value={filters.to} onChange={(e) => { setPeriod(''); setFilters((f) => ({ ...f, to: e.target.value })); }} />
            </div>
          </div>
        </div>
        <div className="grid grid-2" style={{ marginTop: 10 }}>
          <div className="field">
            <label htmlFor="s-defect-item">불량 항목</label>
            <select id="s-defect-item" value={filters.defect_item} onChange={(e) => setFilters((f) => ({ ...f, defect_item: e.target.value }))}>
              <option value="">전체</option>
              {defectOptions.map((label) => <option key={label} value={label}>{label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="s-defect-q">불량 내용 검색</label>
            <input
              id="s-defect-q" placeholder="상세 내용·비고·불량 대응 내용에서 검색"
              value={filters.defect_q} onChange={(e) => setFilters((f) => ({ ...f, defect_q: e.target.value }))}
            />
          </div>
        </div>
        <div className="chip-row">
          {[['', '전체'], ['today', '오늘'], ['7d', '최근 7일'], ['30d', '최근 30일']].map(([val, label]) => (
            <span key={val} className={`chip${period === val ? ' active' : ''}`} onClick={() => applyPeriod(val)}>{label}</span>
          ))}
        </div>

        <button className="btn-ghost" onClick={() => setShowDetailFilters((s) => !s)}>{showDetailFilters ? '상세 조건 닫기' : '상세 조건 (원료·레시피·생산변수·중요도)'}</button>
        {showDetailFilters && (
          <div style={{ marginTop: 10 }}>
            <label>유사조건 (값을 입력한 변수만 비교합니다. 비워두면 기본 필터로만 목록을 조회합니다.)</label>
            <div className="grid grid-3">
              {enabledVars.map((v) => (
                <div className="field" key={v.variable_key}>
                  <label>{v.label}{v.unit ? ` (${v.unit})` : ''} · 중요도 {v.weight}</label>
                  <input
                    type="number" inputMode="decimal" step="any" value={conditions[v.variable_key] ?? ''}
                    onChange={(e) => setConditions((c) => ({ ...c, [v.variable_key]: e.target.value }))}
                    style={conditionErrors[v.variable_key] ? { borderColor: 'var(--danger)' } : undefined}
                  />
                  {conditionErrors[v.variable_key] && <div className="error-text" style={{ marginTop: 2 }}>{conditionErrors[v.variable_key]}</div>}
                </div>
              ))}
            </div>
            {disabledVars.length > 0 && (
              <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                비활성 변수(설정에서 사용 안 함으로 지정되어 검색 비교에서 제외됨): {disabledVars.map((v) => v.label).join(', ')}
              </p>
            )}
            <div className="field">
              <label htmlFor="s-recipe">레시피</label>
              <select id="s-recipe" value={filters.recipe_id} onChange={(e) => setFilters((f) => ({ ...f, recipe_id: e.target.value }))}>
                <option value="">전체</option>
                {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
          <button className="btn-primary" onClick={() => runSearch()} disabled={searching}>{searching ? '검색 중…' : '검색'}</button>
          <button className="btn-ghost" onClick={resetSearch}>조건 초기화</button>
          {conditionsStale ? (
            <span style={{ fontSize: 12, color: 'var(--danger)' }}>조건이 변경되었습니다. 다시 검색하세요.</span>
          ) : (
            appliedSummary && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>적용된 조건: {appliedSummary}</span>
          )}
        </div>
      </div>

      {results === null && (
        <div className="card">
          <label>최근 7일 등록된 발포기록 (최신 등록순)</label>
          {recentLoading ? (
            <p className="empty">불러오는 중…</p>
          ) : (
            <ResponsiveTable
              columns={recentListColumns} rows={recentListRows} rowKey={(r) => r.id} onRowClick={(r) => goToRecent(r.id)}
              emptyText="최근 7일간 등록된 발포기록이 없습니다. 위 조건으로 검색해보세요."
            />
          )}
        </div>
      )}

      {results && (
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: 15 }}>검색 결과 {results.length}건 {mode === 'list' && !zeroWeight && (hasAppliedFilters ? '(필터 적용)' : '(조건 없음 · 목록 조회)')}</h2>
          {mode === 'similarity' && <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: -6 }}>점수는 조건의 유사성을 나타내는 값이며 품질 합격 확률은 아닙니다.</p>}
          {zeroWeight && <p style={{ fontSize: 13, color: 'var(--danger)' }}>선택한 변수의 중요도가 모두 0이라 유사도 순위를 계산할 수 없어 목록만 표시합니다.</p>}
          {results.length === 0 && <div className="empty">일치하는 기록이 없습니다. 조건을 줄이거나 [조건 초기화] 후 다시 검색해보세요.</div>}
          {results.map((r) => (
            <div className="result-item" key={r.id} onClick={() => (canViewProduction ? goTo(`/records/${r.id}`) : setSummaryRow(r))}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>
                  {r.production_date} · {r.product_type || '-'} · 시편 {r.specimen_no || r.lot || '-'}
                  {r.pass_fail && <span className={`badge ${r.pass_fail === '합격' ? 'badge-ok' : 'badge-warn'}`} style={{ marginLeft: 6 }}>{r.pass_fail}</span>}
                  {r.matched_count > 0 && (
                    <span className={`badge ${r.basis === 'recipe_reference' ? 'badge-warn' : 'badge-ok'}`} style={{ marginLeft: 6 }}>
                      {r.basis === 'recipe_reference' ? '레시피 참고 포함' : '실제 기록 기준'}
                    </span>
                  )}
                </span>
                {r.score != null && (
                  <span className="result-score" title="조건이 비슷한 정도를 나타내는 점수이며, 합격 확률이 아닙니다">
                    유사도 점수 {r.score.toFixed(2)} {r.basis === 'recipe_reference' ? '(참고값 포함 - 실제 기록만 비교한 점수와 같은 근거 아님)' : '(실제 기록 기준)'}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {r.matched_count > 0
                  ? `비교 변수(${r.matched_count}/${comparedKeys.length}): ${r.matched_keys.join(', ')}`
                  : comparedKeys.length > 0 ? '이 기록엔 비교 대상 변수 값이 없어 유사도를 계산하지 못했습니다(원료·역할 정보 부족 - 추정하지 않음).' : ''}
              </div>
              {r.estimated?.length > 0 && (
                <div style={{ fontSize: 11, color: 'var(--text-muted)', fontStyle: 'italic' }}>
                  {r.estimated.map((e) => `${e.label}(${e.source === 'snapshot' ? '당시 레시피 스냅샷' : '현재 레시피 기준'} 참고값)`).join(', ')}
                  {' '}— 이 기록에 직접 입력된 값이 없어 레시피 구성으로 계산한 참고값입니다. 실제 투입량이 아닙니다.
                </div>
              )}
              {r.defect_match?.length > 0 && (
                <div style={{ fontSize: 12, marginTop: 2 }}>
                  {r.defect_match.map((m, i) => (
                    <span key={i} className="badge" style={{ marginRight: 6, background: m.source === 'quality' ? '#eef5ff' : '#fff2ea' }}>
                      {m.source === 'quality' ? '품질검사' : '불량 대응'} · {highlightMatch(m.label, appliedFilters.defect_item || appliedFilters.defect_q)}
                      {(m.detail || m.note) && <> — {highlightMatch(m.detail || m.note, appliedFilters.defect_q)}</>}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {summaryRow && (
        <div className="modal-backdrop" onClick={() => setSummaryRow(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <h2>검색 결과 요약</h2>
            <p className="hint-text">생산기록 열람 권한이 없어 상세 화면 대신, 검색 결과에 이미 나온 정보만 모아 보여줍니다.</p>
            <div className="detail-kv-row"><span className="k">발포일</span><span>{summaryRow.production_date}</span></div>
            <div className="detail-kv-row"><span className="k">제품구분</span><span>{summaryRow.product_type || '-'}</span></div>
            <div className="detail-kv-row"><span className="k">시편번호</span><span>{summaryRow.specimen_no || (summaryRow.lot ? `LOT ${summaryRow.lot}` : '-')}</span></div>
            {summaryRow.recipe_name_snapshot && <div className="detail-kv-row"><span className="k">레시피</span><span>{summaryRow.recipe_name_snapshot}</span></div>}
            {(summaryRow.pass_fail || summaryRow.quality_pass_fail) && (
              <div className="detail-kv-row"><span className="k">검사 결과</span><span>{summaryRow.pass_fail || summaryRow.quality_pass_fail}</span></div>
            )}
            {summaryRow.matched_keys?.length > 0 && (
              <div className="detail-kv-row"><span className="k">비교 변수</span><span>{summaryRow.matched_keys.join(', ')}</span></div>
            )}
            {summaryRow.score != null && (
              <div className="detail-kv-row"><span className="k">유사도 점수</span><span>{summaryRow.score.toFixed(2)}{summaryRow.basis === 'recipe_reference' ? ' (참고값 포함)' : ''}</span></div>
            )}
            {summaryRow.defect_match?.length > 0 && (
              <div className="detail-kv-row">
                <span className="k">불량 대응</span>
                <span>{summaryRow.defect_match.map((m) => m.label).join(', ')}</span>
              </div>
            )}
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setSummaryRow(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
