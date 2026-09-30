import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import { sumByUnit, validateAmount } from '../lib/units.js';
import { validateNumber } from '../../../shared/validation.js';

const ROLE_SUGGESTIONS = ['Base Polyol', 'Polyol', 'MDI', '첨가제', '촉매', '기타'];
const POLYOL_ROLES = ['Base Polyol', 'Polyol'];
const MDI_ROLES = ['MDI'];
const MISMATCH_TOLERANCE = 0.01;
const emptyRow = () => ({ material_id: '', name: '', amount: '', unit: '', role: '' });
const emptyForm = { production_date: new Date().toISOString().slice(0, 10), product_type: '', recipe_id: '', size: '', lot: '', worker: '', note: '', variables: {}, materials: [emptyRow()] };

function toFormMaterials(list) {
  return (list || []).map((m) => ({ material_id: m.material_id, name: m.material_name, amount: m.amount, unit: m.unit || '', role: m.role || '' }));
}

export default function Production() {
  const navigate = useNavigate();
  const [records, setRecords] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [varDefs, setVarDefs] = useState([]);
  const [editing, setEditing] = useState(null);
  const [revisions, setRevisions] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [filters, setFilters] = useState({ from: '', to: '', product_type: '' });
  const editRequestRef = useRef(0);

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
    api.get('/materials?order=recent').then(setMaterials).catch(() => {});
  }, []);

  const materialByName = useMemo(() => {
    const map = {};
    for (const m of materials) map[m.name.toLowerCase()] = m;
    return map;
  }, [materials]);

  function openNew() { editRequestRef.current += 1; setEditing({ ...emptyForm, materials: [emptyRow()] }); setLoadingEdit(false); }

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
      materials: toFormMaterials(detail.materials).concat([emptyRow()]),
    }));
  }

  async function loadRecipeMaterials() {
    if (!editing.recipe_id) return;
    const recipe = await api.get(`/recipes/${editing.recipe_id}`);
    setEditing((e) => ({ ...e, materials: toFormMaterials(recipe.materials).concat([emptyRow()]) }));
  }

  async function openEdit(row) {
    const requestId = ++editRequestRef.current;
    setLoadingEdit(true);
    setEditing(null);
    const detail = await api.get(`/production/${row.id}`);
    if (requestId !== editRequestRef.current) return; // 더 최신 선택이 이미 진행 중이면 이 응답은 버린다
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
      materials: toFormMaterials(detail.materials).concat([emptyRow()]),
    });
    setLoadingEdit(false);
  }

  async function openRevisions(row) {
    const list = await api.get(`/production/${row.id}/revisions`);
    setRevisions({ id: row.id, list });
  }

  function updateField(k, v) { setEditing((e) => ({ ...e, [k]: v })); }
  function updateVar(key, v) { setEditing((e) => ({ ...e, variables: { ...e.variables, [key]: v } })); }

  function updateMaterial(idx, k, v) {
    setEditing((e) => {
      const rows = [...e.materials];
      const row = { ...rows[idx], [k]: v };
      if (k === 'name') {
        const match = materialByName[v.trim().toLowerCase()];
        row.material_id = match ? match.id : '';
        if (match && !row.unit) row.unit = match.unit;
      }
      rows[idx] = row;
      const isLast = idx === rows.length - 1;
      if (isLast && v) rows.push(emptyRow());
      return { ...e, materials: rows };
    });
  }
  function removeMaterialRow(idx) {
    setEditing((e) => {
      const rows = e.materials.filter((_, i) => i !== idx);
      return { ...e, materials: rows.length ? rows : [emptyRow()] };
    });
  }
  function moveMaterialRow(idx, dir) {
    setEditing((e) => {
      const rows = [...e.materials];
      const target = idx + dir;
      if (target < 0 || target >= rows.length) return e;
      [rows[idx], rows[target]] = [rows[target], rows[idx]];
      return { ...e, materials: rows };
    });
  }

  const totalLines = useMemo(() => {
    if (!editing) return [];
    return sumByUnit(editing.materials.filter((m) => m.name.trim() && m.amount !== ''));
  }, [editing]);
  const amountErrors = useMemo(() => {
    if (!editing) return {};
    const errs = {};
    editing.materials.forEach((m, idx) => {
      if (!m.name.trim()) return;
      const err = validateAmount(m.amount);
      if (err) errs[idx] = err;
    });
    return errs;
  }, [editing]);

  const varErrors = useMemo(() => {
    if (!editing) return {};
    const errs = {};
    for (const v of varDefs) {
      const err = validateNumber(editing.variables[v.variable_key], { min: v.min_value, max: v.max_value, label: v.label });
      if (err) errs[v.variable_key] = err;
    }
    return errs;
  }, [editing, varDefs]);

  // 역할이 명시적으로 'Polyol'/'Base Polyol' 또는 'MDI'로 지정된 원료 행만 합산한다. 원료명으로 역할을 추정하지 않는다.
  function sumByRole(roles) {
    if (!editing) return null;
    const rows = editing.materials.filter((m) => roles.includes(m.role) && m.amount !== '' && !Number.isNaN(Number(m.amount)));
    if (rows.length === 0) return null;
    return rows.reduce((s, m) => s + Number(m.amount), 0);
  }
  const polyolFromRoles = useMemo(() => sumByRole(POLYOL_ROLES), [editing]);
  const mdiFromRoles = useMemo(() => sumByRole(MDI_ROLES), [editing]);

  const polyolManual = editing?.variables.polyol_kg !== '' && editing?.variables.polyol_kg != null ? Number(editing.variables.polyol_kg) : null;
  const mdiManual = editing?.variables.mdi_kg !== '' && editing?.variables.mdi_kg != null ? Number(editing.variables.mdi_kg) : null;
  const polyolMismatch = polyolFromRoles != null && polyolManual != null && Math.abs(polyolFromRoles - polyolManual) > MISMATCH_TOLERANCE;
  const mdiMismatch = mdiFromRoles != null && mdiManual != null && Math.abs(mdiFromRoles - mdiManual) > MISMATCH_TOLERANCE;
  const hasMismatch = polyolMismatch || mdiMismatch;
  const mismatchReason = editing?.variables.material_variable_mismatch_note || '';

  // 액비 = Polyol 합계 / MDI 합계 (원료 행 기준, 없으면 수동 입력값 사용). 분모 0은 계산 불가로 표시.
  const liquidRatioPolyol = polyolFromRoles ?? polyolManual;
  const liquidRatioMdi = mdiFromRoles ?? mdiManual;
  let liquidRatioDisplay = '계산 불가 (Polyol/MDI 값 없음)';
  if (liquidRatioPolyol != null && liquidRatioMdi != null) {
    liquidRatioDisplay = liquidRatioMdi === 0 ? '계산 불가 (MDI가 0)' : `${liquidRatioPolyol} : ${liquidRatioMdi} = ${(liquidRatioPolyol / liquidRatioMdi).toFixed(3)}`;
  }

  async function save() {
    if (!editing.production_date) { setError('생산일자를 입력하세요.'); return; }
    if (Object.keys(amountErrors).length > 0) { setError('투입량 값을 확인하세요.'); return; }
    if (Object.keys(varErrors).length > 0) { setError('생산 변수 값을 확인하세요.'); return; }
    if (hasMismatch && !mismatchReason.trim()) { setError('원료 합계와 입력값이 달라 변경 사유를 입력해야 합니다.'); return; }
    const payload = {
      ...editing,
      materials: editing.materials
        .filter((m) => m.name.trim() && m.amount !== '')
        .map((m) => ({ material_id: m.material_id || undefined, material_name: m.name.trim(), amount: Number(m.amount), unit: m.unit || undefined, role: m.role || undefined })),
    };
    setSaving(true);
    try {
      if (editing.id) await api.put(`/production/${editing.id}`, payload);
      else await api.post('/production', payload);
      setEditing(null);
      load();
      api.get('/materials?order=recent').then(setMaterials).catch(() => {});
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove(id) {
    try {
      await api.del(`/production/${id}`);
      load();
      return;
    } catch (e) {
      if (String(e.message) !== 'has_references') { setError(e.message); return; }
    }
    const impact = await api.get(`/production/${id}/impact`);
    alert(`품질검사 ${impact.quality_count}건, 불량대응 ${impact.defect_count}건이 이 기록에 연결되어 있어 삭제할 수 없습니다. 먼저 연결된 기록을 정리해주세요.`);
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
        <button className="btn-ghost" onClick={(e) => { e.stopPropagation(); openRevisions(r); }}>이력</button>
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

      {loadingEdit && !editing && (
        <div className="modal-backdrop"><div className="modal"><p className="empty">불러오는 중…</p></div></div>
      )}

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{editing.id ? '생산기록 수정' : '생산기록 등록'}</h2>
            {!editing.id && (
              <div className="field">
                <label>이전 생산기록 복사 (제품구분/레시피/사이즈/변수/원료 불러오기)</label>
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
                <label>생산일 <span style={{ color: 'var(--danger)' }}>*</span></label>
                <input type="date" value={editing.production_date} onChange={(e) => updateField('production_date', e.target.value)} />
              </div>
              <div className="field">
                <label>제품구분</label>
                <input value={editing.product_type} onChange={(e) => updateField('product_type', e.target.value)} />
              </div>
              <div className="field">
                <label>레시피</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <select value={editing.recipe_id} onChange={(e) => updateField('recipe_id', e.target.value)}>
                    <option value="">선택 안 함</option>
                    {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                  <button type="button" className="btn-ghost" onClick={loadRecipeMaterials} disabled={!editing.recipe_id}>구성 불러오기</button>
                </div>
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

            <label>실제 투입 원료 (원료 선택 또는 직접입력 / 투입량 / 단위 / 역할)</label>
            <datalist id="pm-material-options">
              {materials.map((m) => <option key={m.id} value={m.name} />)}
            </datalist>
            <datalist id="pm-role-options">
              {ROLE_SUGGESTIONS.map((r) => <option key={r} value={r} />)}
            </datalist>
            {editing.materials.map((m, idx) => (
              <div key={idx}>
                <div className="material-row">
                  <input list="pm-material-options" placeholder="원료명" value={m.name} onChange={(e) => updateMaterial(idx, 'name', e.target.value)} />
                  <input
                    type="number" step="any" placeholder="투입량" value={m.amount}
                    onChange={(e) => updateMaterial(idx, 'amount', e.target.value)}
                    style={amountErrors[idx] ? { borderColor: 'var(--danger)' } : undefined}
                  />
                  <input placeholder="단위" style={{ maxWidth: 70 }} value={m.unit} onChange={(e) => updateMaterial(idx, 'unit', e.target.value)} />
                  <input list="pm-role-options" placeholder="역할(선택)" value={m.role} onChange={(e) => updateMaterial(idx, 'role', e.target.value)} />
                  <button className="btn-ghost" onClick={() => moveMaterialRow(idx, -1)} disabled={idx === 0}>↑</button>
                  <button className="btn-ghost" onClick={() => moveMaterialRow(idx, 1)} disabled={idx === editing.materials.length - 1}>↓</button>
                  <button className="btn-danger" onClick={() => removeMaterialRow(idx)}>x</button>
                </div>
                {amountErrors[idx] && <div className="error-text" style={{ marginTop: -4 }}>{amountErrors[idx]}</div>}
              </div>
            ))}
            <div style={{ textAlign: 'right', fontSize: 13, color: 'var(--text-muted)', marginBottom: 12 }}>
              총량: {totalLines.length ? totalLines.join(' + ') : '0'}
            </div>

            <label>생산 변수</label>
            <div className="grid grid-2">
              {varDefs.map((v) => (
                <div className="field" key={v.variable_key}>
                  <label>{v.label}{v.unit ? ` (${v.unit})` : ''}</label>
                  <input
                    type="number" step="any" value={editing.variables[v.variable_key] ?? ''}
                    onChange={(e) => updateVar(v.variable_key, e.target.value)}
                    style={varErrors[v.variable_key] ? { borderColor: 'var(--danger)' } : undefined}
                  />
                  {varErrors[v.variable_key] && <div className="error-text" style={{ marginTop: 2 }}>{varErrors[v.variable_key]}</div>}
                </div>
              ))}
            </div>

            <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              액비(Polyol : MDI, 원료 행에 역할을 'Polyol'/'MDI'로 지정하면 그 합계를 우선 사용): {liquidRatioDisplay}
            </p>
            {hasMismatch && (
              <div className="card" style={{ borderColor: 'var(--danger)', marginBottom: 12 }}>
                <p style={{ margin: '0 0 8px', fontSize: 13, color: 'var(--danger)' }}>
                  역할 지정 원료 합계{polyolMismatch ? ` (Polyol ${polyolFromRoles})` : ''}{mdiMismatch ? ` (MDI ${mdiFromRoles})` : ''}
                  와 입력한 생산변수 값{polyolMismatch ? ` (Polyol ${polyolManual})` : ''}{mdiMismatch ? ` (MDI ${mdiManual})` : ''}이 다릅니다. 사유를 입력하세요.
                </p>
                <input value={mismatchReason} onChange={(e) => updateVar('material_variable_mismatch_note', e.target.value)} placeholder="변경 사유 (예: 스케일 손실, 반올림)" />
              </div>
            )}

            <div className="field">
              <label>특이사항</label>
              <textarea rows={2} value={editing.note} onChange={(e) => updateField('note', e.target.value)} />
            </div>

            <div className="modal-actions sticky">
              <button className="btn-ghost" onClick={() => setEditing(null)} disabled={saving}>취소</button>
              <button className="btn-primary" onClick={save} disabled={saving}>{saving ? '저장 중…' : '저장'}</button>
            </div>
          </div>
        </div>
      )}

      {revisions && (
        <div className="modal-backdrop" onClick={() => setRevisions(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>수정 이력 (생산기록 #{revisions.id})</h2>
            {revisions.list.length === 0 && <div className="empty">수정 이력이 없습니다.</div>}
            {revisions.list.map((r) => (
              <div className="card" key={r.id} style={{ marginBottom: 8, fontSize: 12 }}>
                <div style={{ color: 'var(--text-muted)', marginBottom: 4 }}>{r.revised_at} 이전 값</div>
                <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{JSON.stringify(r.snapshot, null, 2)}</pre>
              </div>
            ))}
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setRevisions(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
