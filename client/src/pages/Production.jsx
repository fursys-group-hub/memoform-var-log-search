import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';

const emptyForm = { production_date: new Date().toISOString().slice(0, 10), product_type: '', recipe_id: '', size: '', lot: '', worker: '', note: '', variables: {} };

export default function Production() {
  const navigate = useNavigate();
  const [records, setRecords] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [varDefs, setVarDefs] = useState([]);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ from: '', to: '', product_type: '' });

  function load() {
    const params = new URLSearchParams();
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    if (filters.product_type) params.set('product_type', filters.product_type);
    api.get(`/production?${params.toString()}`).then(setRecords).catch((e) => setError(e.message));
  }

  useEffect(() => { load(); }, [filters]);
  useEffect(() => {
    api.get('/recipes').then(setRecipes).catch(() => {});
    api.get('/settings/similarity').then(setVarDefs).catch(() => {});
  }, []);

  function openNew() { setEditing({ ...emptyForm }); }

  async function copyFrom(id) {
    if (!id) return;
    const detail = await api.get(`/production/${id}`);
    const variables = {};
    for (const v of detail.variables) variables[v.variable_key] = v.value_number ?? v.value_text ?? '';
    setEditing((e) => ({
      ...e,
      product_type: detail.product_type || '',
      recipe_id: detail.recipe_id || '',
      size: detail.size || '',
      variables,
    }));
  }

  async function openEdit(row) {
    const detail = await api.get(`/production/${row.id}`);
    const variables = {};
    for (const v of detail.variables) variables[v.variable_key] = v.value_number ?? v.value_text ?? '';
    setEditing({
      id: detail.id,
      production_date: detail.production_date,
      product_type: detail.product_type || '',
      recipe_id: detail.recipe_id || '',
      size: detail.size || '',
      lot: detail.lot || '',
      worker: detail.worker || '',
      note: detail.note || '',
      variables,
    });
  }

  function updateField(k, v) { setEditing((e) => ({ ...e, [k]: v })); }
  function updateVar(key, v) { setEditing((e) => ({ ...e, variables: { ...e.variables, [key]: v } })); }

  async function save() {
    try {
      if (editing.id) await api.put(`/production/${editing.id}`, editing);
      else await api.post('/production', editing);
      setEditing(null);
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function remove(id) {
    if (!confirm('이 생산기록을 삭제할까요? (품질검사 기록도 함께 삭제됩니다)')) return;
    await api.del(`/production/${id}`);
    load();
  }

  const columns = [
    { key: 'production_date', label: '생산일' },
    { key: 'product_type', label: '제품구분' },
    { key: 'recipe_name', label: '레시피' },
    { key: 'size', label: '사이즈' },
    { key: 'lot', label: 'LOT' },
    { key: 'worker', label: '작업자' },
    { key: 'actions', label: '', render: (r) => (
      <span style={{ display: 'flex', gap: 6 }}>
        <button className="btn-ghost" onClick={(e) => { e.stopPropagation(); navigate(`/quality?production_id=${r.id}`); }}>품질검사</button>
        <button className="btn-danger" onClick={(e) => { e.stopPropagation(); remove(r.id); }}>삭제</button>
      </span>
    ) },
  ];

  return (
    <div>
      <div className="page-header">
        <h1>생산기록</h1>
        <p>생산 시 실제 배합 및 변수를 기록하세요.</p>
      </div>
      {error && <div className="error-text">{error}</div>}
      <div className="toolbar">
        <input type="date" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />
        <input type="date" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />
        <input placeholder="제품구분" value={filters.product_type} onChange={(e) => setFilters((f) => ({ ...f, product_type: e.target.value }))} />
        <span className="spacer" />
        <button className="btn-primary" onClick={openNew}>+ 생산기록 등록</button>
      </div>
      <div className="card">
        <ResponsiveTable columns={columns} rows={records} rowKey={(r) => r.id} onRowClick={openEdit} />
      </div>

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{editing.id ? '생산기록 수정' : '생산기록 등록'}</h2>
            {!editing.id && (
              <div className="field">
                <label>이전 생산기록 복사 (제품구분/레시피/사이즈/변수 불러오기)</label>
                <select defaultValue="" onChange={(e) => copyFrom(e.target.value)}>
                  <option value="">선택 안 함</option>
                  {records.slice(0, 30).map((r) => (
                    <option key={r.id} value={r.id}>{r.production_date} · {r.product_type || ''} · {r.recipe_name || ''} · {r.lot || ''}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-2">
              <div className="field">
                <label>생산일</label>
                <input type="date" value={editing.production_date} onChange={(e) => updateField('production_date', e.target.value)} />
              </div>
              <div className="field">
                <label>제품구분</label>
                <input value={editing.product_type} onChange={(e) => updateField('product_type', e.target.value)} />
              </div>
              <div className="field">
                <label>레시피</label>
                <select value={editing.recipe_id} onChange={(e) => updateField('recipe_id', e.target.value)}>
                  <option value="">선택 안 함</option>
                  {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label>사이즈</label>
                <input value={editing.size} onChange={(e) => updateField('size', e.target.value)} />
              </div>
              <div className="field">
                <label>LOT</label>
                <input value={editing.lot} onChange={(e) => updateField('lot', e.target.value)} />
              </div>
              <div className="field">
                <label>작업자</label>
                <input value={editing.worker} onChange={(e) => updateField('worker', e.target.value)} />
              </div>
            </div>

            <label>생산 변수</label>
            <div className="grid grid-2">
              {varDefs.map((v) => (
                <div className="field" key={v.variable_key}>
                  <label>{v.label}{v.unit ? ` (${v.unit})` : ''}</label>
                  <input type="number" step="any" value={editing.variables[v.variable_key] ?? ''} onChange={(e) => updateVar(v.variable_key, e.target.value)} />
                </div>
              ))}
            </div>

            <div className="field">
              <label>특이사항</label>
              <textarea rows={2} value={editing.note} onChange={(e) => updateField('note', e.target.value)} />
            </div>

            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setEditing(null)}>취소</button>
              <button className="btn-primary" onClick={save}>저장</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
