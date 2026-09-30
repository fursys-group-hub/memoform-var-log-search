import { useEffect, useState } from 'react';
import { api } from '../api/client.js';

const TABS = [
  { key: 'materials', label: '원료 관리' },
  { key: 'quality', label: '품질검사 항목' },
  { key: 'similarity', label: '유사검색 가중치' },
  { key: 'defects', label: '불량유형 관리' },
];

export default function Settings() {
  const [tab, setTab] = useState('materials');
  return (
    <div>
      <div className="page-header">
        <h1>설정</h1>
        <p>원료, 품질검사 항목, 유사검색 가중치를 관리합니다.</p>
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
  const [form, setForm] = useState({ key: '', label: '', unit: '', data_type: 'number' });
  const [error, setError] = useState('');

  function load() { api.get('/settings/quality-items').then(setList).catch((e) => setError(e.message)); }
  useEffect(load, []);

  async function add() {
    if (!form.key.trim() || !form.label.trim()) return;
    try {
      await api.post('/settings/quality-items', form);
      setForm({ key: '', label: '', unit: '', data_type: 'number' });
      load();
    } catch (e) { setError(e.message); }
  }

  async function toggleActive(item) {
    await api.put(`/settings/quality-items/${item.id}`, { label: item.label, unit: item.unit, data_type: item.data_type, is_active: item.is_active ? 0 : 1 });
    load();
  }

  return (
    <div className="card">
      {error && <div className="error-text">{error}</div>}
      <div className="grid grid-3">
        <div className="field"><label>키 (영문)</label><input value={form.key} onChange={(e) => setForm((f) => ({ ...f, key: e.target.value }))} /></div>
        <div className="field"><label>항목명</label><input value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} /></div>
        <div className="field"><label>단위</label><input value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} /></div>
      </div>
      <div className="field" style={{ maxWidth: 200 }}>
        <label>유형</label>
        <select value={form.data_type} onChange={(e) => setForm((f) => ({ ...f, data_type: e.target.value }))}>
          <option value="number">숫자</option>
          <option value="text">텍스트</option>
          <option value="pass_fail">합불</option>
        </select>
      </div>
      <button className="btn-primary" onClick={add}>추가</button>

      <table style={{ marginTop: 16 }}>
        <thead><tr><th>항목명</th><th>단위</th><th>유형</th><th>상태</th><th></th></tr></thead>
        <tbody>
          {list.map((i) => (
            <tr key={i.id}>
              <td>{i.label}</td><td>{i.unit}</td><td>{i.data_type}</td>
              <td><span className={`badge ${i.is_active ? 'badge-ok' : ''}`}>{i.is_active ? '사용' : '중지'}</span></td>
              <td><button className="btn-ghost" onClick={() => toggleActive(i)}>{i.is_active ? '중지' : '재사용'}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SimilarityPanel() {
  const [list, setList] = useState([]);
  const [form, setForm] = useState({ variable_key: '', label: '', unit: '', weight: 1 });
  const [error, setError] = useState('');

  function load() { api.get('/settings/similarity').then(setList).catch((e) => setError(e.message)); }
  useEffect(load, []);

  async function updateRow(row, patch) {
    const next = { ...row, ...patch };
    await api.put(`/settings/similarity/${row.id}`, { label: next.label, unit: next.unit, weight: Number(next.weight), is_enabled: next.is_enabled });
    load();
  }

  async function add() {
    if (!form.variable_key.trim() || !form.label.trim()) return;
    try {
      await api.post('/settings/similarity', { ...form, weight: Number(form.weight) });
      setForm({ variable_key: '', label: '', unit: '', weight: 1 });
      load();
    } catch (e) { setError(e.message); }
  }

  return (
    <div className="card">
      {error && <div className="error-text">{error}</div>}
      <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>가중치가 높을수록 유사검색 점수에서 해당 변수의 영향이 커집니다.</p>
      <table>
        <thead><tr><th>변수명</th><th>단위</th><th>가중치</th><th>사용</th></tr></thead>
        <tbody>
          {list.map((s) => (
            <tr key={s.id}>
              <td>{s.label}</td>
              <td>{s.unit}</td>
              <td style={{ width: 100 }}><input type="number" step="0.1" defaultValue={s.weight} onBlur={(e) => updateRow(s, { weight: e.target.value })} /></td>
              <td><input type="checkbox" checked={!!s.is_enabled} onChange={(e) => updateRow(s, { is_enabled: e.target.checked })} /></td>
            </tr>
          ))}
        </tbody>
      </table>

      <label style={{ marginTop: 16, display: 'block' }}>새 변수 추가</label>
      <div className="grid grid-3">
        <div className="field"><label>키 (영문)</label><input value={form.variable_key} onChange={(e) => setForm((f) => ({ ...f, variable_key: e.target.value }))} /></div>
        <div className="field"><label>변수명</label><input value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} /></div>
        <div className="field"><label>단위</label><input value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} /></div>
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
