import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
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
      <p className="hint-text" style={{ background: '#fdeee3', padding: '8px 12px', borderRadius: 8 }}>
        관리자용 설정 화면입니다. 여기서 바꾼 값은 저장 즉시 모든 기록·검색 화면에 반영됩니다 — 현장 기록 작업과는 별도로 관리하세요.
      </p>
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
  const [confirmTarget, setConfirmTarget] = useState(null);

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

  async function doRemove() {
    const m = confirmTarget;
    setConfirmTarget(null);
    const res = await api.del(`/materials/${m.id}`);
    load();
    if (res.mode === 'deactivated') alert('이 원료는 레시피/생산기록에서 사용 중이라 삭제 대신 사용중지 처리했습니다. (사용 기록은 그대로 보존됩니다)');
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

      <div className="desktop-only-table">
        <table style={{ marginTop: 16 }}>
          <thead><tr><th>원료명</th><th>코드</th><th>단위</th><th>상태</th><th></th></tr></thead>
          <tbody>
            {list.map((m) => (
              <tr key={m.id}>
                <td>{m.name}</td><td>{m.code}</td><td>{m.unit}</td>
                <td><span className={`badge ${m.is_active ? 'badge-ok' : ''}`}>{m.is_active ? '사용' : '중지'}</span></td>
                <td style={{ display: 'flex', gap: 6 }}>
                  <button className="btn-ghost" onClick={() => toggleActive(m)}>{m.is_active ? '중지' : '재사용'}</button>
                  <button className="btn-danger" onClick={() => setConfirmTarget(m)}>삭제</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="setting-cards" style={{ marginTop: 16 }}>
        {list.map((m) => (
          <div className="setting-card" key={m.id}>
            <div className="setting-card-title">
              <span>{m.name}</span>
              <span className={`badge ${m.is_active ? 'badge-ok' : ''}`}>{m.is_active ? '사용' : '중지'}</span>
            </div>
            <div className="setting-card-row"><span>코드</span><span>{m.code || '-'}</span></div>
            <div className="setting-card-row"><span>단위</span><span>{m.unit}</span></div>
            <div className="mat-card-actions">
              <button className="btn-ghost" onClick={() => toggleActive(m)}>{m.is_active ? '중지' : '재사용'}</button>
              <button className="btn-danger" onClick={() => setConfirmTarget(m)}>삭제</button>
            </div>
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={!!confirmTarget}
        title="원료 삭제"
        message={confirmTarget ? `'${confirmTarget.name}' 원료를 삭제할까요? 사용 중인 원료는 삭제 대신 사용중지로 처리되어 복구할 수 있습니다.` : ''}
        continueLabel="취소" discardLabel="삭제"
        onContinue={() => setConfirmTarget(null)}
        onDiscard={doRemove}
      />
    </div>
  );
}

function QualityItemsPanel() {
  const [list, setList] = useState([]);
  const [draft, setDraft] = useState({}); // id -> { min_value, max_value } 편집 초안(적용 전까지 서버로 안 보냄)
  const [status, setStatus] = useState({}); // id -> 'saving'|'saved'|'error'
  const [rowError, setRowError] = useState({});
  const [form, setForm] = useState({ key: '', label: '', unit: '', data_type: 'number', min_value: '', max_value: '' });
  const [error, setError] = useState('');

  function load() {
    api.get('/settings/quality-items').then((rows) => {
      setList(rows);
      setDraft(Object.fromEntries(rows.map((r) => [r.id, { min_value: r.min_value ?? '', max_value: r.max_value ?? '' }])));
    }).catch((e) => setError(e.message));
  }
  useEffect(load, []);

  async function add() {
    const key = form.key.trim();
    const label = form.label.trim();
    if (!key || !label) { setError('키와 항목명을 입력하세요.'); return; }
    const err = validateNumber(form.min_value, { label: '최소값' }) || validateNumber(form.max_value, { label: '최대값' })
      || (form.min_value !== '' && form.max_value !== '' && Number(form.min_value) > Number(form.max_value) ? '최소값이 최대값보다 클 수 없습니다.' : null);
    if (err) { setError(err); return; }
    try {
      await api.post('/settings/quality-items', { ...form, key, label, min_value: form.min_value === '' ? null : Number(form.min_value), max_value: form.max_value === '' ? null : Number(form.max_value) });
      setForm({ key: '', label: '', unit: '', data_type: 'number', min_value: '', max_value: '' });
      setError('');
      load();
    } catch (e) { setError(e.message); }
  }

  // 최소/최대값을 하나의 편집 단위로 묶어 [적용]에서 한 번에 저장한다 - 두 필드를 따로 onBlur로 보내면
  // 연속 편집 시 이전 요청이 나중 요청보다 늦게 도착해 값이 덮어써지는 경쟁이 생겼었다.
  async function applyRange(item) {
    const d = draft[item.id];
    const err = validateNumber(d.min_value, { label: '최소값' }) || validateNumber(d.max_value, { label: '최대값' })
      || (d.min_value !== '' && d.max_value !== '' && Number(d.min_value) > Number(d.max_value) ? '최소값이 최대값보다 클 수 없습니다.' : null);
    if (err) { setStatus((s) => ({ ...s, [item.id]: 'error' })); setRowError((s) => ({ ...s, [item.id]: err })); return; }
    setStatus((s) => ({ ...s, [item.id]: 'saving' }));
    try {
      await api.put(`/settings/quality-items/${item.id}`, {
        label: item.label, unit: item.unit, data_type: item.data_type, is_active: item.is_active,
        min_value: d.min_value === '' ? null : Number(d.min_value), max_value: d.max_value === '' ? null : Number(d.max_value),
      });
      setStatus((s) => ({ ...s, [item.id]: 'saved' }));
      setRowError((s) => ({ ...s, [item.id]: '' }));
      load();
    } catch (e) {
      setStatus((s) => ({ ...s, [item.id]: 'error' }));
      setRowError((s) => ({ ...s, [item.id]: e.message }));
    }
  }

  async function toggleActive(item) {
    await api.put(`/settings/quality-items/${item.id}`, { label: item.label, unit: item.unit, data_type: item.data_type, is_active: item.is_active ? 0 : 1, min_value: item.min_value, max_value: item.max_value });
    load();
  }

  const statusText = (id) => status[id] === 'error' ? (rowError[id] || '저장 실패') : status[id] === 'saving' ? '저장 중…' : status[id] === 'saved' ? '저장됨' : '';

  return (
    <div className="card">
      {error && <div className="error-text">{error}</div>}
      <div className="grid grid-3">
        <div className="field"><label>키 (영문, 내부 식별자)</label><input value={form.key} onChange={(e) => setForm((f) => ({ ...f, key: e.target.value }))} placeholder="예: density" /></div>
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

      <div className="desktop-only-table">
        <table style={{ marginTop: 16 }}>
          <thead><tr><th>항목명</th><th>단위</th><th>유형</th><th>허용범위</th><th>사용</th><th>상태</th></tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id}>
                <td>{i.label}</td><td>{i.unit}</td><td>{i.data_type}</td>
                <td>
                  {i.data_type === 'number' ? (
                    <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                      <input type="number" step="any" style={{ width: 70 }} value={draft[i.id]?.min_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [i.id]: { ...d[i.id], min_value: e.target.value } }))} />
                      ~
                      <input type="number" step="any" style={{ width: 70 }} value={draft[i.id]?.max_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [i.id]: { ...d[i.id], max_value: e.target.value } }))} />
                      <button className="btn-ghost" style={{ padding: '4px 8px', fontSize: 12 }} onClick={() => applyRange(i)}>적용</button>
                    </span>
                  ) : ''}
                </td>
                <td><span className={`badge ${i.is_active ? 'badge-ok' : ''}`}>{i.is_active ? '사용' : '중지'}</span></td>
                <td style={{ fontSize: 12, color: status[i.id] === 'error' ? 'var(--danger)' : 'var(--text-muted)' }}>
                  {statusText(i.id)}
                  <button className="btn-ghost" style={{ marginLeft: 6, padding: '4px 8px', fontSize: 12 }} onClick={() => toggleActive(i)}>{i.is_active ? '중지' : '재사용'}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="setting-cards" style={{ marginTop: 16 }}>
        {list.map((i) => (
          <div className="setting-card" key={i.id}>
            <div className="setting-card-title">
              <span>{i.label} {i.unit ? `(${i.unit})` : ''}</span>
              <span className={`badge ${i.is_active ? 'badge-ok' : ''}`}>{i.is_active ? '사용' : '중지'}</span>
            </div>
            <div className="setting-card-row"><span>유형</span><span>{i.data_type}</span></div>
            {i.data_type === 'number' && (
              <div className="setting-card-row">
                <span>허용범위</span>
                <span style={{ display: 'flex', gap: 4 }}>
                  <input type="number" step="any" style={{ width: 70 }} value={draft[i.id]?.min_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [i.id]: { ...d[i.id], min_value: e.target.value } }))} />
                  ~
                  <input type="number" step="any" style={{ width: 70 }} value={draft[i.id]?.max_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [i.id]: { ...d[i.id], max_value: e.target.value } }))} />
                </span>
              </div>
            )}
            {status[i.id] && <div className="hint-text" style={{ color: status[i.id] === 'error' ? 'var(--danger)' : undefined }}>{statusText(i.id)}</div>}
            <div className="mat-card-actions">
              {i.data_type === 'number' && <button className="btn-ghost" onClick={() => applyRange(i)}>적용</button>}
              <button className="btn-ghost" onClick={() => toggleActive(i)}>{i.is_active ? '중지' : '재사용'}</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SimilarityPanel() {
  const [list, setList] = useState([]);
  const [draft, setDraft] = useState({}); // id -> { weight, min_value, max_value } (적용 전까지 로컬 초안)
  const [status, setStatus] = useState({});
  const [rowError, setRowError] = useState({});
  const [form, setForm] = useState({ variable_key: '', label: '', unit: '', weight: 1, min_value: '', max_value: '' });
  const [error, setError] = useState('');

  function load() {
    api.get('/settings/similarity').then((rows) => {
      setList(rows);
      setDraft(Object.fromEntries(rows.map((r) => [r.id, { weight: r.weight, min_value: r.min_value ?? '', max_value: r.max_value ?? '' }])));
    }).catch((e) => setError(e.message));
  }
  useEffect(load, []);

  // 중요도/최소/최대를 하나의 편집 단위로 묶어 [적용]에서 한 번에 저장한다(연속 편집 시 요청 역전 방지).
  async function applyRow(row) {
    const d = draft[row.id];
    const err = validateField('similarity_settings.weight', d.weight)
      || validateNumber(d.min_value, { label: '최소값' }) || validateNumber(d.max_value, { label: '최대값' })
      || (d.min_value !== '' && d.max_value !== '' && Number(d.min_value) > Number(d.max_value) ? '최소값이 최대값보다 클 수 없습니다.' : null);
    if (err) { setStatus((s) => ({ ...s, [row.id]: 'error' })); setRowError((s) => ({ ...s, [row.id]: err })); return; }
    setStatus((s) => ({ ...s, [row.id]: 'saving' }));
    try {
      await api.put(`/settings/similarity/${row.id}`, {
        label: row.label, unit: row.unit, weight: Number(d.weight), is_enabled: row.is_enabled,
        min_value: d.min_value === '' ? null : Number(d.min_value), max_value: d.max_value === '' ? null : Number(d.max_value),
      });
      setStatus((s) => ({ ...s, [row.id]: 'saved' }));
      setRowError((s) => ({ ...s, [row.id]: '' }));
      load();
    } catch (e) {
      setStatus((s) => ({ ...s, [row.id]: 'error' }));
      setRowError((s) => ({ ...s, [row.id]: e.message }));
    }
  }

  async function toggleEnabled(row) {
    await api.put(`/settings/similarity/${row.id}`, { label: row.label, unit: row.unit, weight: row.weight, is_enabled: !row.is_enabled, min_value: row.min_value, max_value: row.max_value });
    load();
  }

  async function add() {
    const variable_key = form.variable_key.trim();
    const label = form.label.trim();
    if (!variable_key || !label) { setError('키와 변수명을 입력하세요.'); return; }
    const err = validateField('similarity_settings.weight', form.weight) || validateNumber(form.min_value, { label: '최소값' }) || validateNumber(form.max_value, { label: '최대값' })
      || (form.min_value !== '' && form.max_value !== '' && Number(form.min_value) > Number(form.max_value) ? '최소값이 최대값보다 클 수 없습니다.' : null);
    if (err) { setError(err); return; }
    try {
      await api.post('/settings/similarity', { ...form, variable_key, label, weight: Number(form.weight), min_value: form.min_value === '' ? null : Number(form.min_value), max_value: form.max_value === '' ? null : Number(form.max_value) });
      setForm({ variable_key: '', label: '', unit: '', weight: 1, min_value: '', max_value: '' });
      setError('');
      load();
    } catch (e) { setError(e.message); }
  }

  const statusText = (id) => status[id] === 'error' ? (rowError[id] || '저장 실패') : status[id] === 'saving' ? '저장 중…' : status[id] === 'saved' ? '저장됨' : '';

  return (
    <div className="card">
      {error && <div className="error-text">{error}</div>}
      <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
        숫자가 클수록 해당 조건이 비슷한 기록을 우선 표시합니다. 발포값이나 배합은 바뀌지 않습니다.<br />
        0으로 두면 이 조건은 순위 계산에서 제외합니다. 최소/최대값은 저장·검색 입력 검증에 사용됩니다. 값을 바꾼 뒤 [적용]을 눌러야 저장됩니다.
      </p>
      <div className="desktop-only-table">
        <table>
          <thead><tr><th>변수명</th><th>단위</th><th>중요도(0 이상)</th><th>허용범위</th><th>사용</th><th>상태</th></tr></thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id}>
                <td>{s.label}</td>
                <td>{s.unit}</td>
                <td style={{ width: 80 }}>
                  <input type="number" step="0.1" value={draft[s.id]?.weight ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], weight: e.target.value } }))} />
                </td>
                <td>
                  <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <input type="number" step="any" style={{ width: 70 }} value={draft[s.id]?.min_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], min_value: e.target.value } }))} />
                    ~
                    <input type="number" step="any" style={{ width: 70 }} value={draft[s.id]?.max_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], max_value: e.target.value } }))} />
                    <button className="btn-ghost" style={{ padding: '4px 8px', fontSize: 12 }} onClick={() => applyRow(s)}>적용</button>
                  </span>
                </td>
                <td><input type="checkbox" checked={!!s.is_enabled} onChange={() => toggleEnabled(s)} /></td>
                <td style={{ fontSize: 12, color: status[s.id] === 'error' ? 'var(--danger)' : 'var(--text-muted)' }}>{statusText(s.id)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="setting-cards">
        {list.map((s) => (
          <div className="setting-card" key={s.id}>
            <div className="setting-card-title">
              <span>{s.label} {s.unit ? `(${s.unit})` : ''}</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, margin: 0 }}>
                <input type="checkbox" checked={!!s.is_enabled} onChange={() => toggleEnabled(s)} /> 사용
              </label>
            </div>
            <div className="setting-card-row">
              <span>중요도</span>
              <input type="number" step="0.1" style={{ width: 70 }} value={draft[s.id]?.weight ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], weight: e.target.value } }))} />
            </div>
            <div className="setting-card-row">
              <span>허용범위</span>
              <span style={{ display: 'flex', gap: 4 }}>
                <input type="number" step="any" style={{ width: 64 }} value={draft[s.id]?.min_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], min_value: e.target.value } }))} />
                ~
                <input type="number" step="any" style={{ width: 64 }} value={draft[s.id]?.max_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], max_value: e.target.value } }))} />
              </span>
            </div>
            {status[s.id] && <div className="hint-text" style={{ color: status[s.id] === 'error' ? 'var(--danger)' : undefined }}>{statusText(s.id)}</div>}
            <div className="mat-card-actions">
              <button className="btn-ghost" onClick={() => applyRow(s)}>적용</button>
            </div>
          </div>
        ))}
      </div>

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
    const trimmed = label.trim();
    if (!trimmed) { setError('불량유형명을 입력하세요.'); return; }
    const key = trimmed.toLowerCase().replace(/\s+/g, '_');
    try {
      await api.post('/settings/defect-types', { key, label: trimmed });
      setLabel('');
      setError('');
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
      <div className="desktop-only-table">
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
      <div className="setting-cards" style={{ marginTop: 16 }}>
        {list.map((t) => (
          <div className="setting-card" key={t.id}>
            <div className="setting-card-title">
              <span>{t.label}</span>
              <span className={`badge ${t.is_active ? 'badge-ok' : ''}`}>{t.is_active ? '사용' : '중지'}</span>
            </div>
            <div className="mat-card-actions">
              <button className="btn-ghost" onClick={() => toggleActive(t)}>{t.is_active ? '중지' : '재사용'}</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
