import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { isDirty } from '../lib/dirty.js';
import { sumByUnit, validateAmount } from '../lib/units.js';
import { validateField } from '../../../shared/validation.js';

const ROLE_SUGGESTIONS = ['Base Polyol', 'Polyol', 'MDI', '첨가제', '촉매', '기타'];
const emptyForm = { name: '', product_type: '', category: '', target_density: '', target_hardness: '', version_label: '', note: '', materials: [] };
const emptyRow = () => ({ material_id: '', name: '', amount: '', unit: '', role: '' });

export default function Recipes() {
  const [recipes, setRecipes] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [listLoading, setListLoading] = useState(true);
  const editRequestRef = useRef(0);
  const initialRef = useRef(null);

  function load() {
    setListLoading(true);
    api.get(`/recipes${q ? `?q=${encodeURIComponent(q)}` : ''}`).then(setRecipes).catch((e) => setError(e.message)).finally(() => setListLoading(false));
  }
  function loadMaterials() {
    api.get('/materials?order=recent').then(setMaterials).catch(() => {});
  }

  useEffect(() => { load(); }, [q]);
  useEffect(loadMaterials, []);

  const materialByName = useMemo(() => {
    const map = {};
    for (const m of materials) map[m.name.toLowerCase()] = m;
    return map;
  }, [materials]);

  function openNew() {
    editRequestRef.current += 1;
    const form = { ...emptyForm, materials: [emptyRow()] };
    initialRef.current = form;
    setEditing(form);
    setLoadingEdit(false);
  }

  function requestClose() {
    if (isDirty(initialRef.current, editing)) { setConfirmClose(true); return; }
    setEditing(null);
  }

  function toFormMaterials(list) {
    return list.map((m) => ({ material_id: m.material_id, name: m.material_name, amount: m.amount, unit: m.unit || '', role: m.role || '' }));
  }

  async function openEdit(row) {
    const requestId = ++editRequestRef.current;
    setLoadingEdit(true);
    setEditing(null);
    const detail = await api.get(`/recipes/${row.id}`);
    if (requestId !== editRequestRef.current) return;
    const form = {
      id: detail.id,
      name: detail.name,
      product_type: detail.product_type || '',
      category: detail.category || '',
      target_density: detail.target_density ?? '',
      target_hardness: detail.target_hardness ?? '',
      version_label: detail.version_label || '',
      note: detail.note || '',
      materials: toFormMaterials(detail.materials).concat([emptyRow()]),
    };
    initialRef.current = form;
    setEditing(form);
    setLoadingEdit(false);
  }

  async function copyRow(row) {
    const requestId = ++editRequestRef.current;
    setLoadingEdit(true);
    setEditing(null);
    const detail = await api.get(`/recipes/${row.id}`);
    if (requestId !== editRequestRef.current) return;
    setLoadingEdit(false);
    const form = {
      name: `${detail.name} (복사)`,
      product_type: detail.product_type || '',
      category: detail.category || '',
      target_density: detail.target_density ?? '',
      target_hardness: detail.target_hardness ?? '',
      version_label: '',
      note: detail.note || '',
      materials: toFormMaterials(detail.materials).concat([emptyRow()]),
    };
    initialRef.current = form;
    setEditing(form);
  }

  function updateField(k, v) { setEditing((e) => ({ ...e, [k]: v })); }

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

  // 오류가 있는 행(예: 음수)은 총량에서 제외한다 - 저장은 어차피 막히지만, 합계가 잘못된 값을 그대로
  // 보여주면(-1kg가 합산되는 등) 오해를 준다.
  const totalLines = useMemo(() => {
    if (!editing) return [];
    return sumByUnit(editing.materials.filter((m, idx) => m.name.trim() && m.amount !== '' && !amountErrors[idx]));
  }, [editing, amountErrors]);

  const densityError = editing ? validateField('recipe.target_density', editing.target_density) : null;
  const hardnessError = editing ? validateField('recipe.target_hardness', editing.target_hardness) : null;

  async function save() {
    if (!editing.name.trim()) { setError('레시피명을 입력하세요.'); return; }
    if (densityError || hardnessError) { setError('목표 밀도/경도 값을 확인하세요.'); return; }
    if (Object.keys(amountErrors).length > 0) { setError('투입량 값을 확인하세요.'); return; }
    const payload = {
      ...editing,
      target_density: editing.target_density === '' ? null : Number(editing.target_density),
      target_hardness: editing.target_hardness === '' ? null : Number(editing.target_hardness),
      materials: editing.materials
        .filter((m) => m.name.trim() && m.amount !== '')
        .map((m) => ({ material_id: m.material_id || undefined, material_name: m.name.trim(), amount: Number(m.amount), unit: m.unit || undefined, role: m.role || undefined })),
    };
    setSaving(true);
    try {
      if (editing.id) await api.put(`/recipes/${editing.id}`, payload);
      else await api.post('/recipes', payload);
      setEditing(null);
      load();
      loadMaterials();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function requestRemove(row) {
    let message = `'${row.name}' 레시피를 비활성화할까요? 사용중지된 레시피는 설정에서 다시 켤 수 있습니다(복구 가능).`;
    try {
      const impact = await api.get(`/recipes/${row.id}/impact`);
      if (impact.production_count > 0) message = `'${row.name}' 레시피를 사용한 생산기록이 ${impact.production_count}건 있습니다. 비활성화해도 과거 기록은 그대로 유지되며, 언제든 다시 켤 수 있습니다. 계속할까요?`;
    } catch {}
    setConfirmDelete({ row, message });
  }

  async function doRemove() {
    const { row } = confirmDelete;
    setConfirmDelete(null);
    await api.del(`/recipes/${row.id}`);
    load();
  }

  const columns = [
    { key: 'name', label: '레시피명' },
    { key: 'product_type', label: '제품구분' },
    { key: 'category', label: '구분' },
    { key: 'target_density', label: '목표밀도' },
    { key: 'target_hardness', label: '목표경도' },
    { key: 'actions', label: '', render: (r) => (
      <span style={{ display: 'flex', gap: 6 }}>
        <button className="btn-ghost" onClick={(e) => { e.stopPropagation(); copyRow(r); }}>복사</button>
        <button className="btn-ghost" onClick={(e) => { e.stopPropagation(); openEdit(r); }}>수정</button>
        <button className="btn-danger" onClick={(e) => { e.stopPropagation(); requestRemove(r); }}>삭제</button>
      </span>
    ) },
  ];

  return (
    <div>
      <div className="page-header">
        <h1>레시피</h1>
        <p>배합 레시피를 등록하고 관리하세요. 배합량은 대외비이며 앱에서만 조회됩니다.</p>
      </div>
      {error && <div className="error-text">{error}</div>}
      <div className="toolbar">
        <input placeholder="레시피명 검색" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="spacer" />
        <button className="btn-primary" onClick={openNew}>+ 새 레시피</button>
      </div>
      <div className="card">
        {listLoading ? <p className="empty">불러오는 중…</p> : (
          <ResponsiveTable
            columns={columns} rows={recipes} rowKey={(r) => r.id} onRowClick={openEdit}
            emptyText="아직 레시피가 없습니다. 위 [+ 새 레시피] 버튼으로 첫 레시피를 등록하세요."
          />
        )}
      </div>

      {loadingEdit && !editing && (
        <div className="modal-backdrop"><div className="modal"><p className="empty">불러오는 중…</p></div></div>
      )}

      {editing && (
        <div className="modal-backdrop" onClick={requestClose}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{editing.id ? '레시피 수정' : '새 레시피'}</h2>
            <div className="grid grid-2">
              <div className="field">
                <label>레시피명</label>
                <input value={editing.name} onChange={(e) => updateField('name', e.target.value)} />
              </div>
              <div className="field">
                <label>제품구분</label>
                <input value={editing.product_type} onChange={(e) => updateField('product_type', e.target.value)} />
              </div>
              <div className="field">
                <label>구분(여름철/겨울철/연습용 등)</label>
                <input value={editing.category} onChange={(e) => updateField('category', e.target.value)} />
              </div>
              <div className="field">
                <label>버전</label>
                <input value={editing.version_label} onChange={(e) => updateField('version_label', e.target.value)} />
              </div>
              <div className="field">
                <label>목표 밀도</label>
                <input type="number" step="any" value={editing.target_density} onChange={(e) => updateField('target_density', e.target.value)} style={densityError ? { borderColor: 'var(--danger)' } : undefined} />
                {densityError && <div className="error-text" style={{ marginTop: 2 }}>{densityError}</div>}
              </div>
              <div className="field">
                <label>목표 경도</label>
                <input type="number" step="any" value={editing.target_hardness} onChange={(e) => updateField('target_hardness', e.target.value)} style={hardnessError ? { borderColor: 'var(--danger)' } : undefined} />
                {hardnessError && <div className="error-text" style={{ marginTop: 2 }}>{hardnessError}</div>}
              </div>
            </div>
            <div className="field">
              <label>메모</label>
              <textarea rows={2} value={editing.note} onChange={(e) => updateField('note', e.target.value)} />
            </div>

            <label>배합 구성 (원료 선택 또는 직접입력 / 투입량 / 단위 / 역할)</label>
            <datalist id="material-options">
              {materials.map((m) => <option key={m.id} value={m.name} />)}
            </datalist>
            <datalist id="role-options">
              {ROLE_SUGGESTIONS.map((r) => <option key={r} value={r} />)}
            </datalist>
            {editing.materials.map((m, idx) => (
              <div key={idx}>
                <div className="material-row">
                  <input list="material-options" placeholder="원료명" value={m.name} onChange={(e) => updateMaterial(idx, 'name', e.target.value)} />
                  <input
                    type="number" step="any" placeholder="투입량" value={m.amount}
                    onChange={(e) => updateMaterial(idx, 'amount', e.target.value)}
                    style={amountErrors[idx] ? { borderColor: 'var(--danger)' } : undefined}
                  />
                  <input placeholder="단위" style={{ maxWidth: 70 }} value={m.unit} onChange={(e) => updateMaterial(idx, 'unit', e.target.value)} />
                  <input list="role-options" placeholder="역할(선택)" value={m.role} onChange={(e) => updateMaterial(idx, 'role', e.target.value)} />
                  <button className="btn-ghost" onClick={() => moveMaterialRow(idx, -1)} disabled={idx === 0}>↑</button>
                  <button className="btn-ghost" onClick={() => moveMaterialRow(idx, 1)} disabled={idx === editing.materials.length - 1}>↓</button>
                  <button className="btn-danger" onClick={() => removeMaterialRow(idx)}>x</button>
                </div>
                {amountErrors[idx] && <div className="error-text" style={{ marginTop: -4 }}>{amountErrors[idx]}</div>}
              </div>
            ))}
            <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>목록에 없는 원료명을 입력하면 저장 시 원료 목록에 자동으로 등록됩니다.</p>
            <div style={{ textAlign: 'right', fontSize: 13, color: Object.keys(amountErrors).length ? 'var(--danger)' : 'var(--text-muted)', marginBottom: 12 }}>
              {Object.keys(amountErrors).length ? '총량: 입력값 확인 필요 (오류 있는 원료 제외)' : `총량: ${totalLines.length ? totalLines.join(' + ') : '0'}`}
            </div>

            <div className="modal-actions sticky">
              <button className="btn-ghost" onClick={requestClose} disabled={saving}>취소</button>
              <button className="btn-primary" onClick={save} disabled={saving}>{saving ? '저장 중…' : '저장'}</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmClose}
        title="작성 중인 내용이 있습니다"
        message="변경한 내용이 저장되지 않았습니다. 계속 작성하시겠습니까?"
        onContinue={() => setConfirmClose(false)}
        onDiscard={() => { setConfirmClose(false); setEditing(null); }}
      />
      <ConfirmDialog
        open={!!confirmDelete}
        title="레시피 비활성화"
        message={confirmDelete?.message || ''}
        continueLabel="취소" discardLabel="비활성화"
        onContinue={() => setConfirmDelete(null)}
        onDiscard={doRemove}
      />
    </div>
  );
}
