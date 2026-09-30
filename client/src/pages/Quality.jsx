import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { isDirty } from '../lib/dirty.js';
import { useDirtyGuard } from '../lib/dirtyGuard.jsx';
import { validateNumber } from '../../../shared/validation.js';
import { todayLocal } from '../lib/date.js';

export default function Quality() {
  const navigate = useNavigate();
  const guard = useDirtyGuard();
  const [searchParams, setSearchParams] = useSearchParams();
  const productionId = searchParams.get('production_id') || '';
  const [records, setRecords] = useState([]);
  const [items, setItems] = useState([]);
  const [header, setHeader] = useState({ inspected_at: todayLocal(), inspector: '', note: '' });
  const [values, setValues] = useState({});
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pickerFilter, setPickerFilter] = useState({ product_type: '', lot: '', from: '', to: '' });
  const [pendingSwitch, setPendingSwitch] = useState(null); // 전환하려는 대상 id (변경사항 확인 대기중)
  const loadRequestRef = useRef(0);
  const initialRef = useRef(null);

  useEffect(() => {
    api.get('/production?limit=200').then(setRecords).catch(() => {});
    api.get('/quality/items').then(setItems).catch(() => {});
  }, []);

  useEffect(() => {
    if (!productionId) { setValues({}); setLoading(false); initialRef.current = null; return; }
    const requestId = ++loadRequestRef.current;
    setSaved(false);
    setLoading(true);
    api.get(`/quality/${productionId}`).then((results) => {
      if (requestId !== loadRequestRef.current) return; // 더 최신 선택이 있으면 이 응답은 버린다
      const v = {};
      for (const r of results) v[r.item_key] = r.value_number ?? r.value_text ?? '';
      const h = results[0]
        ? { inspected_at: results[0].inspected_at || '', inspector: results[0].inspector || '', note: results[0].note || '' }
        : { inspected_at: todayLocal(), inspector: '', note: '' };
      setValues(v);
      setHeader(h);
      initialRef.current = { values: v, header: h };
      setLoading(false);
    }).catch((e) => { if (requestId === loadRequestRef.current) { setError(e.message); setLoading(false); } });
  }, [productionId]);

  function doSwitch(id) {
    loadRequestRef.current += 1; // 진행 중이던 이전 선택의 응답을 무효화
    setSearchParams(id ? { production_id: id } : {});
    setValues({});
  }

  function selectProduction(id) {
    if (isDirty(initialRef.current, { values, header })) { setPendingSwitch(id); return; }
    doSwitch(id);
  }

  useEffect(() => {
    guard.setDirty(isDirty(initialRef.current, { values, header }));
  }, [values, header]);
  useEffect(() => () => guard.setDirty(false), []); // 화면을 떠나면 해제

  const valueErrors = useMemo(() => {
    const errs = {};
    for (const item of items) {
      if (item.data_type !== 'number') continue;
      const err = validateNumber(values[item.key], { min: item.min_value, max: item.max_value, label: item.label });
      if (err) errs[item.key] = err;
    }
    return errs;
  }, [items, values]);

  async function save(andNext) {
    if (loading) return;
    if (Object.keys(valueErrors).length > 0) { setError('입력값을 확인하세요.'); return; }
    setSaving(true);
    try {
      await api.put(`/quality/${productionId}`, { ...header, results: values });
      setSaved(true);
      setError('');
      initialRef.current = { values, header };
      guard.setDirty(false);
      if (andNext) {
        const reusedHeader = { inspected_at: header.inspected_at, inspector: header.inspector, note: '' };
        setValues({});
        setHeader(reusedHeader);
        initialRef.current = { values: {}, header: reusedHeader };
        doSwitch(''); // 다음 생산기록을 고르도록 선택 초기화(측정값/LOT 관련 항목은 재사용하지 않음)
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  const currentRecord = records.find((r) => String(r.id) === String(productionId));
  const hasFail = Object.values(values).includes('불합격');

  const pickerRecords = useMemo(() => records
    .filter((r) => !pickerFilter.product_type || r.product_type === pickerFilter.product_type)
    .filter((r) => !pickerFilter.lot || `${r.specimen_no || ''} ${r.lot || ''}`.toLowerCase().includes(pickerFilter.lot.toLowerCase()))
    .filter((r) => !pickerFilter.from || r.production_date >= pickerFilter.from)
    .filter((r) => !pickerFilter.to || r.production_date <= pickerFilter.to)
    .slice(0, 100), [records, pickerFilter]);
  const productTypes = useMemo(() => [...new Set(records.map((r) => r.product_type).filter(Boolean))], [records]);

  return (
    <div>
      <div className="page-header">
        <h1>품질검사</h1>
        <p>생산건별 품질검사 결과를 기록하세요.</p>
      </div>
      {error && <div className="error-text">{error}</div>}

      <div className="card">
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
          <label htmlFor="q-production">생산기록 선택</label>
          <select id="q-production" value={productionId} onChange={(e) => selectProduction(e.target.value)}>
            <option value="">선택하세요</option>
            {pickerRecords.map((r) => (
              <option key={r.id} value={r.id}>{r.production_date} · {r.product_type || ''} · {r.recipe_name || ''} · 시편 {r.specimen_no || r.lot || ''}</option>
            ))}
          </select>
        </div>
      </div>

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
              <input id="q-inspector" value={header.inspector} onChange={(e) => setHeader((h) => ({ ...h, inspector: e.target.value }))} />
            </div>
          </div>

          <div className="grid grid-2">
            {items.map((item) => (
              <div className="field" key={item.key}>
                <label htmlFor={`qi-${item.key}`}>{item.label}{item.unit ? ` (${item.unit})` : ''}</label>
                {item.data_type === 'pass_fail' ? (
                  <select id={`qi-${item.key}`} value={values[item.key] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [item.key]: e.target.value }))}>
                    <option value="">미판정</option>
                    <option value="합격">합격</option>
                    <option value="불합격">불합격</option>
                  </select>
                ) : (
                  <input
                    id={`qi-${item.key}`}
                    type={item.data_type === 'number' ? 'number' : 'text'}
                    step="any"
                    value={values[item.key] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [item.key]: e.target.value }))}
                    style={valueErrors[item.key] ? { borderColor: 'var(--danger)' } : undefined}
                  />
                )}
                {valueErrors[item.key] && <div className="error-text" style={{ marginTop: 2 }}>{valueErrors[item.key]}</div>}
              </div>
            ))}
          </div>

          <div className="field">
            <label htmlFor="q-note">비고</label>
            <textarea id="q-note" rows={2} value={header.note} onChange={(e) => setHeader((h) => ({ ...h, note: e.target.value }))} />
          </div>

          <div className="page-actions">
            <button className="btn-primary" onClick={() => save(false)} disabled={saving}>{saving ? '저장 중…' : '저장'}</button>
            <button className="btn-ghost" onClick={() => save(true)} disabled={saving}>저장 후 다음 기록 작성</button>
            {saved && !saving && <span style={{ color: 'var(--ok)', fontSize: 13, alignSelf: 'center' }}>저장되었습니다.</span>}
            {hasFail && (
              <button className="btn-danger" onClick={() => navigate(`/defects?production_id=${productionId}&prefill=1`)}>
                불량 대응 기록 작성
              </button>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingSwitch !== null}
        title="작성 중인 내용이 있습니다"
        message="변경한 내용이 저장되지 않았습니다. 다른 생산기록을 선택하면 내용이 사라집니다."
        continueLabel="계속 작성"
        discardLabel="선택 변경"
        onContinue={() => setPendingSwitch(null)}
        onDiscard={() => { const id = pendingSwitch; setPendingSwitch(null); doSwitch(id); }}
      />
    </div>
  );
}
