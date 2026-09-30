import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';

export default function Quality() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const productionId = searchParams.get('production_id') || '';
  const [records, setRecords] = useState([]);
  const [items, setItems] = useState([]);
  const [header, setHeader] = useState({ inspected_at: new Date().toISOString().slice(0, 10), inspector: '', note: '' });
  const [values, setValues] = useState({});
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.get('/production?limit=200').then(setRecords).catch(() => {});
    api.get('/quality/items').then(setItems).catch(() => {});
  }, []);

  useEffect(() => {
    if (!productionId) return;
    setSaved(false);
    api.get(`/quality/${productionId}`).then((results) => {
      const v = {};
      for (const r of results) v[r.item_key] = r.value_number ?? r.value_text ?? '';
      setValues(v);
      if (results[0]) setHeader({ inspected_at: results[0].inspected_at || '', inspector: results[0].inspector || '', note: results[0].note || '' });
    }).catch((e) => setError(e.message));
  }, [productionId]);

  function selectProduction(id) {
    setSearchParams(id ? { production_id: id } : {});
    setValues({});
  }

  async function save() {
    try {
      await api.put(`/quality/${productionId}`, { ...header, results: values });
      setSaved(true);
      setError('');
    } catch (e) {
      setError(e.message);
    }
  }

  const currentRecord = records.find((r) => String(r.id) === String(productionId));
  const hasFail = Object.values(values).includes('불합격');

  return (
    <div>
      <div className="page-header">
        <h1>품질검사</h1>
        <p>생산건별 품질검사 결과를 기록하세요.</p>
      </div>
      {error && <div className="error-text">{error}</div>}

      <div className="card">
        <div className="field">
          <label>생산기록 선택</label>
          <select value={productionId} onChange={(e) => selectProduction(e.target.value)}>
            <option value="">선택하세요</option>
            {records.map((r) => (
              <option key={r.id} value={r.id}>{r.production_date} · {r.product_type || ''} · {r.recipe_name || ''} · {r.lot || ''}</option>
            ))}
          </select>
        </div>
      </div>

      {productionId && (
        <div className="card">
          {currentRecord && <p style={{ marginTop: 0, color: 'var(--text-muted)', fontSize: 13 }}>
            {currentRecord.production_date} / {currentRecord.recipe_name || '-'} / {currentRecord.size || '-'} / LOT {currentRecord.lot || '-'}
          </p>}
          <div className="grid grid-2">
            <div className="field">
              <label>검사일</label>
              <input type="date" value={header.inspected_at} onChange={(e) => setHeader((h) => ({ ...h, inspected_at: e.target.value }))} />
            </div>
            <div className="field">
              <label>검사자</label>
              <input value={header.inspector} onChange={(e) => setHeader((h) => ({ ...h, inspector: e.target.value }))} />
            </div>
          </div>

          <div className="grid grid-2">
            {items.map((item) => (
              <div className="field" key={item.key}>
                <label>{item.label}{item.unit ? ` (${item.unit})` : ''}</label>
                {item.data_type === 'pass_fail' ? (
                  <select value={values[item.key] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [item.key]: e.target.value }))}>
                    <option value="">미판정</option>
                    <option value="합격">합격</option>
                    <option value="불합격">불합격</option>
                  </select>
                ) : (
                  <input
                    type={item.data_type === 'number' ? 'number' : 'text'}
                    step="any"
                    value={values[item.key] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [item.key]: e.target.value }))}
                  />
                )}
              </div>
            ))}
          </div>

          <div className="field">
            <label>비고</label>
            <textarea rows={2} value={header.note} onChange={(e) => setHeader((h) => ({ ...h, note: e.target.value }))} />
          </div>

          <div className="modal-actions" style={{ justifyContent: 'flex-start' }}>
            <button className="btn-primary" onClick={save}>저장</button>
            {saved && <span style={{ color: 'var(--ok)', fontSize: 13, alignSelf: 'center' }}>저장되었습니다.</span>}
            {hasFail && (
              <button className="btn-danger" onClick={() => navigate(`/defects?production_id=${productionId}&prefill=1`)}>
                불량 대응 기록 작성
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
