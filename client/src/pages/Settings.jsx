import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { validateField, validateNumber } from '../../../shared/validation.js';

const TABS = [
  { key: 'materials', label: '원료 관리' },
  { key: 'quality', label: '품질검사 항목' },
  { key: 'similarity', label: '검색 중요도 설정' },
  { key: 'defects', label: '불량유형 관리' },
];

export default function Settings() {
  const [tab, setTab] = useState('materials');
  return (
    <div>
      <div className="page-header">
        <h1>설정</h1>
        <p>원료, 품질검사 항목, 검색 중요도를 관리합니다.</p>
      </div>
      <div className="toolbar">
        {TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'btn-primary' : 'btn-ghost'} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>
      {tab === 'materials' && <MaterialsPanel />}
      {tab === 'quality' && <QualityItemsPanel />}
      {tab === 'similarity' && <SimilarityPanel />}
      {tab === 'defects' && <DefectTypesPanel />}
    </div>
  );
}

function MaterialsPanel() {
  const [list, setList] = useState([]);
  const [form, setForm] = useState({ name: '', code: '', unit: 'kg' });
  const [error, setError] = useState('');

  function load() { api.get('/materials?include_inactive=1').then(setList).catch((e) => setError(e.message)); }
  useEffect(load, []);

  async function add() {
    if (!form.name.trim()) return;
    try {
      await api.post('/materials', form);
      setForm({ name: '', code: '', unit: 'kg' });
      load();
    } catch (e) { setError(e.message); }
  }

  async function toggleActive(m) {
    await api.put(`/materials/${m.id}`, { name: m.name, code: m.code, unit: m.unit, is_active: m.is_active ? 0 : 1 });
    load();
  }

  async function remove(m) {
    if (!confirm(`'${m.name}' 원료를 삭제할까요? (사용 중이면 자동으로 사용중지 처리됩니다)`)) return;
    const res = await api.del(`/materials/${m.id}`);
    load();
    if (res.mode === 'deactivated') alert('이 원료는 레시피/생산기록에서 사용 중이라 삭제 대신 사용중지 처리했습니다.');
  }

  return (
    <div className="card">
      {error && <div className="error-text">{error}</div>}
      <div className="grid grid-3">
        <div className="field"><label>원료명</label><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
        <div className="field"><label>코드</label><input value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} /></div>
        <div className="field"><label>단위</label><input value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} /></div>
      </div>
      <button className="btn-primary" onClick={add}>추가</button>

      <table style={{ marginTop: 16 }}>
        <thead><tr><th>원료명</th><th>코드</th><th>단위</th><th>상태</th><th></th></tr></thead>
        <tbody>
          {list.map((m) => (
            <tr key={m.id}>
              <td>{m.name}</td><td>{m.code}</td><td>{m.unit}</td>
              <td><span className={`badge ${m.is_active ? 'badge-ok' : ''}`}>{m.is_active ? '사용' : '중지'}</span></td>
              <td style={{ display: 'flex', gap: 6 }}>
                <button className="btn-ghost" onClick={() => toggleActive(m)}>{m.is_active ? '중지' : '재사용'}</button>
                <button className="btn-danger" onClick={() => remove(m)}>삭제</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function QualityItemsPanel() {
  const [list, setList] = useState([]);
  const [form, setForm] = useState({ key: '', label: '', unit: '', data_type: 'number', min_value: '', max_value: '' });
  const [error, setError] = useState('');

  function load() { api.get('/settings/quality-items').then(setList).catch((e) => setError(e.message)); }
  useEffect(load, []);

  async function add() {
    if (!form.key.trim() || !form.label.trim()) return;
    const err = validateNumber(form.min_value, { label: '최소값' }) || validateNumber(form.max_value, { label: '최대값' });
    if (err) { setError(err); return; }
    try {
      await api.post('/settings/quality-items', { ...form, min_value: form.min_value === '' ? null : Number(form.min_value), max_value: form.max_value === '' ? null : Number(form.max_value) });
      setForm({ key: '', label: '', unit: '', data_type: 'number', min_value: '', max_value: '' });
      setError('');
      load();
    } catch (e) { setError(e.message); }
  }

  async function updateRow(item, patch) {
    const next = { ...item, ...patch };
    const err = validateNumber(next.min_value, { label: '최소값' }) || validateNumber(next.max_value, { label: '최대값' });
    if (err) { setError(err); return; }
    try {
      await api.put(`/settings/quality-items/${item.id}`, { label: next.label, unit: next.unit, data_type: next.data_type, is_active: next.is_active, min_value: next.min_value === '' ? null : Number(next.min_value), max_value: next.max_value === '' ? null : Number(next.max_value) });
      setError('');
      load();
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="card">
      {error && <div className="error-text">{error}</div>}
      <div className="grid grid-3">
        <div className="field">
          <label>키 (영문, 내부 식별자)</label>
          <input value={form.key} onChange={(e) => setForm((f) => ({ ...f, key: e.target.value }))} placeholder="예: density" />
        </div>
        <div className="field"><label>항목명</label><input value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} /></div>
        <div className="field"><label>단위</label><input value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} /></div>
        <div className="field"><label>최소값</label><input type="number" step="any" value={form.min_value} onChange={(e) => setForm((f) => ({ ...f, min_value: e.target.value }))} /></div>
        <div className="field"><label>최대값</label><input type="number" step="any" value={form.max_value} onChange={(e) => setForm((f) => ({ ...f, max_value: e.target.value }))} /></div>
        <div className="field">
          <label>유형</label>
          <select value={form.data_type} onChange={(e) => setForm((f) => ({ ...f, data_type: e.target.value }))}>
            <option value="number">숫자</option>
            <option value="text">텍스트</option>
            <option value="pass_fail">합불</option>
          </select>
        </div>
      </div>
      <button className="btn-primary" onClick={add}>추가</button>

      <table style={{ marginTop: 16 }}>
        <thead><tr><th>항목명</th><th>단위</th><th>유형</th><th>최소값</th><th>최대값</th><th>상태</th><th></th></tr></thead>
        <tbody>
          {list.map((i) => (
            <tr key={i.id}>
              <td>{i.label}</td><td>{i.unit}</td><td>{i.data_type}</td>
              <td style={{ width: 90 }}>{i.data_type === 'number' ? <input type="number" step="any" defaultValue={i.min_value ?? ''} onBlur={(e) => updateRow(i, { min_value: e.target.value })} /> : ''}</td>
              <td style={{ width: 90 }}>{i.data_type === 'number' ? <input type="number" step="any" defaultValue={i.max_value ?? ''} onBlur={(e) => updateRow(i, { max_value: e.target.value })} /> : ''}</td>
              <td><span className={`badge ${i.is_active ? 'badge-ok' : ''}`}>{i.is_active ? '사용' : '중지'}</span></td>
              <td><button className="btn-ghost" onClick={() => updateRow(i, { is_active: i.is_active ? 0 : 1 })}>{i.is_active ? '중지' : '재사용'}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const ROW_STATUS_LABEL = { saving: '저장 중…', saved: '저장됨', error: '저장 실패' };

function SimilarityPanel() {
  const [list, setList] = useState([]);
  const [localWeight, setLocalWeight] = useState({}); // id -> 입력 중인 문자열 값 (디바운스 저장 전)
  const [rowStatus, setRowStatus] = useState({}); // id -> 'saving' | 'saved' | 'error'
  const [rowError, setRowError] = useState({});
  const [form, setForm] = useState({ variable_key: '', label: '', unit: '', weight: 1, min_value: '', max_value: '' });
  const [error, setError] = useState('');
  const pendingRef = useRef({}); // id -> 최신 입력값(디바운스 타이머가 읽음)
  const timerRef = useRef({});

  function load() { api.get('/settings/similarity').then(setList).catch((e) => setError(e.message)); }
  useEffect(load, []);

  // 디바운스: 같은 행에서 빠르게 값을 바꿔도 마지막 값만 한 번 저장 요청으로 보낸다 -> 이전 요청이 최신값을 덮어쓰는 경쟁을 원천 차단.
  async function commitWeight(row, id) {
    const value = pendingRef.current[id];
    const err = validateField('similarity_settings.weight', value);
    if (err) { setRowStatus((s) => ({ ...s, [id]: 'error' })); setRowError((s) => ({ ...s, [id]: err })); return; }
    setRowStatus((s) => ({ ...s, [id]: 'saving' }));
    try {
      await api.put(`/settings/similarity/${id}`, { label: row.label, unit: row.unit, weight: Number(value), is_enabled: row.is_enabled, min_value: row.min_value, max_value: row.max_value });
      setRowStatus((s) => ({ ...s, [id]: 'saved' }));
      setRowError((s) => ({ ...s, [id]: '' }));
      load();
    } catch (e) {
      setRowStatus((s) => ({ ...s, [id]: 'error' }));
      setRowError((s) => ({ ...s, [id]: e.message }));
    }
  }

  function onWeightChange(row, value) {
    setLocalWeight((w) => ({ ...w, [row.id]: value }));
    pendingRef.current[row.id] = value;
    clearTimeout(timerRef.current[row.id]);
    timerRef.current[row.id] = setTimeout(() => commitWeight(row, row.id), 500);
  }

  async function updateRow(row, patch) {
    const next = { ...row, ...patch };
    const err = validateNumber(next.min_value, { label: '최소값' }) || validateNumber(next.max_value, { label: '최대값' });
    if (err) { setRowStatus((s) => ({ ...s, [row.id]: 'error' })); setRowError((s) => ({ ...s, [row.id]: err })); return; }
    setRowStatus((s) => ({ ...s, [row.id]: 'saving' }));
    try {
      await api.put(`/settings/similarity/${row.id}`, { label: next.label, unit: next.unit, weight: Number(next.weight), is_enabled: next.is_enabled, min_value: next.min_value === '' ? null : Number(next.min_value), max_value: next.max_value === '' ? null : Number(next.max_value) });
      setRowStatus((s) => ({ ...s, [row.id]: 'saved' }));
      setRowError((s) => ({ ...s, [row.id]: '' }));
      load();
    } catch (e) {
      setRowStatus((s) => ({ ...s, [row.id]: 'error' }));
      setRowError((s) => ({ ...s, [row.id]: e.message }));
    }
  }

  async function add() {
    if (!form.variable_key.trim() || !form.label.trim()) return;
    const err = validateField('similarity_settings.weight', form.weight) || validateNumber(form.min_value, { label: '최소값' }) || validateNumber(form.max_value, { label: '최대값' });
    if (err) { setError(err); return; }
    try {
      await api.post('/settings/similarity', { ...form, weight: Number(form.weight), min_value: form.min_value === '' ? null : Number(form.min_value), max_value: form.max_value === '' ? null : Number(form.max_value) });
      setForm({ variable_key: '', label: '', unit: '', weight: 1, min_value: '', max_value: '' });
      setError('');
      load();
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="card">
      {error && <div className="error-text">{error}</div>}
      <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
        숫자가 클수록 해당 조건이 비슷한 기록을 우선 표시합니다. 생산값이나 배합은 바뀌지 않습니다.<br />
        0으로 두면 이 조건은 순위 계산에서 제외합니다. 최소/최대값은 저장·검색 입력 검증에 사용됩니다.
      </p>
      <table>
        <thead><tr><th>변수명</th><th>단위</th><th>중요도(0 이상)</th><th>최소값</th><th>최대값</th><th>사용</th><th>상태</th></tr></thead>
        <tbody>
          {list.map((s) => (
            <tr key={s.id}>
              <td>{s.label}</td>
              <td>{s.unit}</td>
              <td style={{ width: 90 }}>
                <input type="number" step="0.1" value={localWeight[s.id] ?? s.weight} onChange={(e) => onWeightChange(s, e.target.value)} />
              </td>
              <td style={{ width: 90 }}><input type="number" step="any" defaultValue={s.min_value ?? ''} onBlur={(e) => updateRow(s, { min_value: e.target.value })} /></td>
              <td style={{ width: 90 }}><input type="number" step="any" defaultValue={s.max_value ?? ''} onBlur={(e) => updateRow(s, { max_value: e.target.value })} /></td>
              <td><input type="checkbox" checked={!!s.is_enabled} onChange={(e) => updateRow(s, { is_enabled: e.target.checked })} /></td>
              <td style={{ fontSize: 12, color: rowStatus[s.id] === 'error' ? 'var(--danger)' : 'var(--text-muted)' }}>
                {rowStatus[s.id] ? (rowStatus[s.id] === 'error' ? rowError[s.id] || ROW_STATUS_LABEL.error : ROW_STATUS_LABEL[rowStatus[s.id]]) : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <label style={{ marginTop: 16, display: 'block' }}>새 변수 추가</label>
      <div className="grid grid-3">
        <div className="field"><label>키 (영문, 내부 식별자)</label><input value={form.variable_key} onChange={(e) => setForm((f) => ({ ...f, variable_key: e.target.value }))} placeholder="예: mold_pressure" /></div>
        <div className="field"><label>변수명</label><input value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} /></div>
        <div className="field"><label>단위</label><input value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} /></div>
        <div className="field"><label>최소값</label><input type="number" step="any" value={form.min_value} onChange={(e) => setForm((f) => ({ ...f, min_value: e.target.value }))} /></div>
        <div className="field"><label>최대값</label><input type="number" step="any" value={form.max_value} onChange={(e) => setForm((f) => ({ ...f, max_value: e.target.value }))} /></div>
      </div>
      <button className="btn-primary" onClick={add}>추가</button>
    </div>
  );
}

function DefectTypesPanel() {
  const [list, setList] = useState([]);
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');

  function load() { api.get('/settings/defect-types').then(setList).catch((e) => setError(e.message)); }
  useEffect(load, []);

  async function add() {
    if (!label.trim()) return;
    const key = label.trim().toLowerCase().replace(/\s+/g, '_');
    try {
      await api.post('/settings/defect-types', { key, label: label.trim() });
      setLabel('');
      load();
    } catch (e) { setError(e.message); }
  }

  async function toggleActive(t) {
    await api.put(`/settings/defect-types/${t.id}`, { label: t.label, is_active: t.is_active ? 0 : 1 });
    load();
  }

  return (
    <div className="card">
      {error && <div className="error-text">{error}</div>}
      <div className="field" style={{ maxWidth: 300 }}>
        <label>불량유형명</label>
        <div style={{ display: 'flex', gap: 6 }}>
          <input value={label} onChange={(e) => setLabel(e.target.value)} />
          <button className="btn-primary" onClick={add}>추가</button>
        </div>
      </div>
      <table style={{ marginTop: 16 }}>
        <thead><tr><th>불량유형</th><th>상태</th><th></th></tr></thead>
        <tbody>
          {list.map((t) => (
            <tr key={t.id}>
              <td>{t.label}</td>
              <td><span className={`badge ${t.is_active ? 'badge-ok' : ''}`}>{t.is_active ? '사용' : '중지'}</span></td>
              <td><button className="btn-ghost" onClick={() => toggleActive(t)}>{t.is_active ? '중지' : '재사용'}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
