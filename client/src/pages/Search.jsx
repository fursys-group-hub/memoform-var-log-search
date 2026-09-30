import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { validateNumber } from '../../../shared/validation.js';
import { todayLocal, daysAgoLocal } from '../lib/date.js';

const today = todayLocal;

// 상세보기 등 다른 화면에 갔다 돌아왔을 때 조건·결과·스크롤 위치를 복원하기 위한 모듈 메모리 캐시.
// 브라우저 저장소(localStorage 등)는 쓰지 않는다 - 탭을 새로고침하면 그냥 비워진다.
let pageCache = null;

export default function Search() {
  const navigate = useNavigate();
  const [varDefs, setVarDefs] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [conditions, setConditions] = useState(() => pageCache?.conditions || {});
  const [filters, setFilters] = useState(() => pageCache?.filters || { from: '', to: '', product_type: '', recipe_id: '', q: '' });
  const [period, setPeriod] = useState(() => pageCache?.period || '');
  const [showDetailFilters, setShowDetailFilters] = useState(() => pageCache?.showDetailFilters || false);
  const [results, setResults] = useState(() => pageCache?.results ?? null);
  const [mode, setMode] = useState(() => pageCache?.mode || 'similarity');
  const [comparedKeys, setComparedKeys] = useState(() => pageCache?.comparedKeys || []);
  const [zeroWeight, setZeroWeight] = useState(() => pageCache?.zeroWeight || false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);

  useEffect(() => {
    api.get('/settings/similarity').then(setVarDefs).catch(() => {});
    api.get('/recipes').then(setRecipes).catch(() => {});
  }, []);

  useEffect(() => {
    pageCache = { conditions, filters, period, showDetailFilters, results, mode, comparedKeys, zeroWeight };
  }, [conditions, filters, period, showDetailFilters, results, mode, comparedKeys, zeroWeight]);

  // 목록 복원 뒤 스크롤 위치도 한 번 복원한다(결과 렌더 이후 높이가 확정돼야 하므로 다음 틱에).
  useEffect(() => {
    if (pageCache?.scrollY) {
      const y = pageCache.scrollY;
      requestAnimationFrame(() => window.scrollTo(0, y));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function goTo(path) {
    pageCache = { ...pageCache, scrollY: window.scrollY };
    navigate(path);
  }

  const enabledVars = varDefs.filter((v) => v.is_enabled);
  const disabledVars = varDefs.filter((v) => !v.is_enabled);

  function resetSearch() {
    setConditions({});
    setFilters({ from: '', to: '', product_type: '', recipe_id: '', q: '' });
    setPeriod('');
    setResults(null);
    setError('');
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

  const appliedSummary = useMemo(() => {
    const parts = [];
    for (const v of enabledVars) {
      if (conditions[v.variable_key] !== '' && conditions[v.variable_key] != null) parts.push(`${v.label}=${conditions[v.variable_key]}`);
    }
    if (filters.product_type) parts.push(`제품=${filters.product_type}`);
    if (filters.q) parts.push(`시편번호=${filters.q}`);
    if (filters.recipe_id) parts.push(`레시피=${recipes.find((r) => String(r.id) === String(filters.recipe_id))?.name || filters.recipe_id}`);
    if (filters.from || filters.to) parts.push(`기간=${filters.from || '…'}~${filters.to || '…'}`);
    return parts.join(', ');
  }, [conditions, filters, enabledVars, recipes]);

  const conditionErrors = useMemo(() => {
    const errs = {};
    for (const v of enabledVars) {
      const err = validateNumber(conditions[v.variable_key], { min: v.min_value, max: v.max_value, label: v.label });
      if (err) errs[v.variable_key] = err;
    }
    return errs;
  }, [conditions, varDefs]);

  async function runSearch() {
    setError('');
    setDetail(null);
    if (Object.keys(conditionErrors).length > 0) { setError('검색 조건 값을 확인하세요.'); return; }
    try {
      const cleanConditions = Object.fromEntries(Object.entries(conditions).filter(([, v]) => v !== '' && v != null));
      const cleanFilters = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== '' && v != null));
      const data = await api.post('/search/similarity', { conditions: cleanConditions, filters: cleanFilters, limit: 20 });
      setResults(data.results);
      setMode(data.mode);
      setComparedKeys(data.compared_keys || []);
      setZeroWeight(!!data.zero_weight);
    } catch (e) {
      setError(e.message);
    }
  }

  async function openDetail(record) {
    setDetail({ loading: true, id: record.id });
    const [production, quality] = await Promise.all([
      api.get(`/production/${record.id}`),
      api.get(`/quality/${record.id}`),
    ]);
    let recipe = null;
    if (production.recipe_id) {
      recipe = await api.get(`/recipes/${production.recipe_id}`).catch(() => null);
    }
    const varLabel = Object.fromEntries(varDefs.map((v) => [v.variable_key, v]));
    setDetail({ id: record.id, production, quality, recipe, varLabel });
  }

  const usedMaterials = detail && (detail.production.materials?.length > 0 ? detail.production.materials : detail.recipe?.materials);
  const usedMaterialsLabel = detail && detail.production.materials?.length > 0 ? '실제 투입 원료' : '레시피 구성(계획)';

  return (
    <div>
      <div className="page-header">
        <h1>검색</h1>
        <p>유사조건 검색은 검색 중요도 기반으로 정렬합니다. (AI 미사용)</p>
      </div>
      {error && <div className="error-text">{error}</div>}

      <div className="toolbar">
        <Link to="/production" className="btn-ghost" style={{ textDecoration: 'none' }}>시편 기록</Link>
        <span className="btn-primary" style={{ cursor: 'default' }}>유사조건</span>
        <Link to="/defects" className="btn-ghost" style={{ textDecoration: 'none' }}>불량 대응</Link>
      </div>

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
          <button className="btn-primary" onClick={runSearch}>검색</button>
          <button className="btn-ghost" onClick={resetSearch}>조건 초기화</button>
          {appliedSummary && <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>적용된 조건: {appliedSummary}</span>}
        </div>
      </div>

      {results && (
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: 15 }}>검색 결과 {results.length}건 {mode === 'list' && !zeroWeight && '(조건 없음 · 목록 조회)'}</h2>
          {mode === 'similarity' && <p style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: -6 }}>점수는 조건의 유사성을 나타내는 값이며 품질 합격 확률은 아닙니다.</p>}
          {zeroWeight && <p style={{ fontSize: 13, color: 'var(--danger)' }}>선택한 변수의 중요도가 모두 0이라 유사도 순위를 계산할 수 없어 목록만 표시합니다.</p>}
          {results.length === 0 && <div className="empty">일치하는 기록이 없습니다. 조건을 줄이거나 [조건 초기화] 후 다시 검색해보세요.</div>}
          {results.map((r) => (
            <div className="result-item" key={r.id} onClick={() => openDetail(r)}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>
                  {r.production_date} · {r.product_type || '-'} · 시편 {r.specimen_no || r.lot || '-'}
                  {r.pass_fail && <span className={`badge ${r.pass_fail === '합격' ? 'badge-ok' : 'badge-warn'}`} style={{ marginLeft: 6 }}>{r.pass_fail}</span>}
                </span>
                {r.score != null && <span className="result-score">{(r.score * 100).toFixed(1)}%</span>}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {r.matched_count > 0
                  ? `비교 변수(${r.matched_count}/${comparedKeys.length}): ${r.matched_keys.join(', ')}`
                  : comparedKeys.length > 0 ? '이 기록엔 비교 대상 변수 값이 없어 유사도를 계산하지 못했습니다.' : ''}
              </div>
            </div>
          ))}
        </div>
      )}

      {detail && !detail.loading && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>생산기록 상세 · {detail.production.production_date}</h2>

            <label>{usedMaterialsLabel}</label>
            <div className="card" style={{ marginBottom: 12 }}>
              {usedMaterials?.length > 0 ? (
                <table>
                  <thead><tr><th>원료</th><th>투입량</th><th>역할</th></tr></thead>
                  <tbody>
                    {usedMaterials.map((m, i) => (
                      <tr key={m.id ?? i}><td>{m.material_name}</td><td>{m.amount} {m.unit}</td><td>{m.role || ''}</td></tr>
                    ))}
                  </tbody>
                </table>
              ) : <span className="empty">기록된 원료 구성 없음</span>}
            </div>

            <label>생산변수</label>
            <div className="card" style={{ marginBottom: 12 }}>
              {detail.production.variables.length === 0 && <span className="empty">기록된 변수 없음</span>}
              {detail.production.variables.map((v) => (
                <div className="row" key={v.variable_key} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '3px 0' }}>
                  <span>{detail.varLabel[v.variable_key]?.label || v.variable_key}</span>
                  <span>{v.value_number ?? v.value_text} {detail.varLabel[v.variable_key]?.unit || ''}</span>
                </div>
              ))}
            </div>

            <label>품질결과</label>
            <div className="card" style={{ marginBottom: 12 }}>
              {detail.quality.length === 0 && <span className="empty">기록된 품질결과 없음</span>}
              {detail.quality.map((q) => (
                <div className="row" key={q.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '3px 0' }}>
                  <span>{q.item_label}</span>
                  <span>{q.value_number ?? q.value_text} {q.unit || ''}</span>
                </div>
              ))}
            </div>

            <label>특이사항</label>
            <p style={{ fontSize: 13 }}>{detail.production.note || '없음'}</p>

            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => goTo(`/production?open=${detail.id}`)}>생산기록 상세로 이동</button>
              <button className="btn-ghost" onClick={() => goTo(`/quality?production_id=${detail.id}`)}>품질검사로 이동</button>
              <button className="btn-ghost" onClick={() => goTo(`/defects?production_id=${detail.id}&prefill=1`)}>불량 대응 기록으로 이동</button>
              <button className="btn-ghost" onClick={() => setDetail(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
