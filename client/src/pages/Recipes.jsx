import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';

const emptyForm = { name: '', product_type: '', category: '', target_density: '', target_hardness: '', version_label: '', note: '', materials: [] };

export default function Recipes() {
  const [recipes, setRecipes] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null); // null = closed, {} = new, object = edit
  const [error, setError] = useState('');

  function load() {
    api.get(`/recipes${q ? `?q=${encodeURIComponent(q)}` : ''}`).then(setRecipes).catch((e) => setError(e.message));
  }

  useEffect(() => { load(); }, [q]);
  useEffect(() => { api.get('/materials').then(setMaterials).catch(() => {}); }, []);

  async function openNew() {
    setEditing({ ...emptyForm });
  }

  async function openEdit(row) {
    const detail = await api.get(`/recipes/${row.id}`);
    setEditing({
      id: detail.id,
      name: detail.name,
      product_type: detail.product_type || '',
      category: detail.category || '',
      target_density: detail.target_density ?? '',
      target_hardness: detail.target_hardness ?? '',
      version_label: detail.version_label || '',
      note: detail.note || '',
      materials: detail.materials.map((m) => ({ material_id: m.material_id, amount: m.amount })),
    });
  }

  function updateField(k, v) { setEditing((e) => ({ ...e, [k]: v })); }
  function updateMaterial(idx, k, v) {
    setEditing((e) => {
      const materials = [...e.materials];
      materials[idx] = { ...materials[idx], [k]: v };
      return { ...e, materials };
    });
  }
  function addMaterialRow() { setEditing((e) => ({ ...e, materials: [...e.materials, { material_id: '', amount: '' }] })); }
  function removeMaterialRow(idx) { setEditing((e) => ({ ...e, materials: e.materials.filter((_, i) => i !== idx) })); }

  async function save() {
    const payload = {
      ...editing,
      target_density: editing.target_density === '' ? null : Number(editing.target_density),
      target_hardness: editing.target_hardness === '' ? null : Number(editing.target_hardness),
      materials: editing.materials.filter((m) => m.material_id && m.amount !== '').map((m) => ({ material_id: Number(m.material_id), amount: Number(m.amount) })),
    };
    try {
      if (editing.id) await api.put(`/recipes/${editing.id}`, payload);
      else await api.post('/recipes', payload);
      setEditing(null);
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function remove(id) {
    if (!confirm('이 레시피를 비활성화할까요?')) return;
    await api.del(`/recipes/${id}`);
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
        <button className="btn-ghost" onClick={(e) => { e.stopPropagation(); openEdit(r); }}>수정</button>
        <button className="btn-danger" onClick={(e) => { e.stopPropagation(); remove(r.id); }}>삭제</button>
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
        <ResponsiveTable columns={columns} rows={recipes} rowKey={(r) => r.id} onRowClick={openEdit} />
      </div>

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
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
                <input type="number" step="any" value={editing.target_density} onChange={(e) => updateField('target_density', e.target.value)} />
              </div>
              <div className="field">
                <label>목표 경도</label>
                <input type="number" step="any" value={editing.target_hardness} onChange={(e) => updateField('target_hardness', e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label>메모</label>
              <textarea rows={2} value={editing.note} onChange={(e) => updateField('note', e.target.value)} />
            </div>

            <label>배합 구성 (원료 / 배합량)</label>
            {editing.materials.map((m, idx) => (
              <div className="material-row" key={idx}>
                <select value={m.material_id} onChange={(e) => updateMaterial(idx, 'material_id', e.target.value)}>
                  <option value="">원료 선택</option>
                  {materials.map((mat) => (
                    <option key={mat.id} value={mat.id}>{mat.name}</option>
                  ))}
                </select>
                <input type="number" step="any" placeholder="배합량" value={m.amount} onChange={(e) => updateMaterial(idx, 'amount', e.target.value)} />
                <button className="btn-danger" onClick={() => removeMaterialRow(idx)}>x</button>
              </div>
            ))}
            <button className="btn-ghost" onClick={addMaterialRow}>+ 원료 추가</button>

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
