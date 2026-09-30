import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

export default function Search() {
  const [varDefs, setVarDefs] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [conditions, setConditions] = useState({});
  const [filters, setFilters] = useState({ from: '', to: '', product_type: '', recipe_id: '' });
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);

  useEffect(() => {
    api.get('/settings/similarity').then(setVarDefs).catch(() => {});
    api.get('/recipes').then(setRecipes).catch(() => {});
  }, []);

  async function runSearch() {
    setError('');
    setDetail(null);
    try {
      const cleanConditions = Object.fromEntries(Object.entries(conditions).filter(([, v]) => v !== '' && v != null));
      const cleanFilters = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== '' && v != null));
      const data = await api.post('/search/similarity', { conditions: cleanConditions, filters: cleanFilters, limit: 20 });
      setResults(data.results);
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

  return (
    <div>
      <div className="page-header">
        <h1>유사검색</h1>
        <p>입력한 조건과 유사한 과거 생산기록을 가중치 기반으로 정렬합니다. (AI 미사용)</p>
      </div>
      {error && <div className="error-text">{error}</div>}

      <div className="card">
        <label>검색 조건 (값을 입력한 변수만 비교합니다)</label>
        <div className="grid grid-3">
          {varDefs.map((v) => (
            <div className="field" key={v.variable_key}>
              <label>{v.label}{v.unit ? ` (${v.unit})` : ''} · 가중치 {v.weight}</label>
              <input type="number" step="any" value={conditions[v.variable_key] ?? ''} onChange={(e) => setConditions((c) => ({ ...c, [v.variable_key]: e.target.value }))} />
            </div>
          ))}
        </div>

        <label>추가 필터</label>
        <div className="grid grid-3">
          <div className="field">
            <label>제품구분</label>
            <input value={filters.product_type} onChange={(e) => setFilters((f) => ({ ...f, product_type: e.target.value }))} />
          </div>
          <div className="field">
            <label>레시피</label>
            <select value={filters.recipe_id} onChange={(e) => setFilters((f) => ({ ...f, recipe_id: e.target.value }))}>
              <option value="">전체</option>
              {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>기간</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input type="date" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />
              <input type="date" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />
            </div>
          </div>
        </div>
        <button className="btn-primary" onClick={runSearch}>유사 조건 검색</button>
      </div>

      {results && (
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: 15 }}>검색 결과 {results.length}건</h2>
          {results.length === 0 && <div className="empty">일치하는 기록이 없습니다.</div>}
          {results.map((r) => (
            <div className="result-item" key={r.id} onClick={() => openDetail(r)}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{r.production_date} · {r.product_type || '-'} · {r.recipe_name_snapshot || '-'} · {r.size || '-'} · LOT {r.lot || '-'}</span>
                <span className="result-score">{(r.score * 100).toFixed(1)}%</span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>비교 변수 {r.matched_count}개</div>
            </div>
          ))}
        </div>
      )}

      {detail && !detail.loading && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>생산기록 상세 · {detail.production.production_date}</h2>

            <label>레시피</label>
            <div className="card" style={{ marginBottom: 12 }}>
              {detail.recipe ? (
                <>
                  <div>{detail.recipe.name} ({detail.recipe.product_type || '-'})</div>
                  <table style={{ marginTop: 8 }}>
                    <thead><tr><th>원료</th><th>배합량</th></tr></thead>
                    <tbody>
                      {detail.recipe.materials.map((m) => (
                        <tr key={m.id}><td>{m.material_name}</td><td>{m.amount} {m.unit}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </>
              ) : <span className="empty">연결된 레시피 없음</span>}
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
              <button className="btn-ghost" onClick={() => setDetail(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
