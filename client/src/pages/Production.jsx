import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { isDirty } from '../lib/dirty.js';
import { sumByUnit, validateAmount } from '../lib/units.js';
import { ROLE_SUGGESTIONS, polyolMdiMismatch } from '../lib/foam.js';
import { validateNumber } from '../../../shared/validation.js';
import { todayLocal, daysAgoLocal } from '../lib/date.js';

const emptyRow = () => ({ material_id: '', name: '', amount: '', unit: '', role: '' });
const emptyForm = { production_date: todayLocal(), product_type: '', recipe_id: '', size: '', lot: '', specimen_no: '', worker: '', note: '', variables: {}, materials: [emptyRow()] };

function toFormMaterials(list) {
  return (list || []).map((m) => ({ material_id: m.material_id, name: m.material_name, amount: m.amount, unit: m.unit || '', role: m.role || '' }));
}

export default function Production() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [records, setRecords] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [varDefs, setVarDefs] = useState([]);
  const [editing, setEditing] = useState(null);
  const [revisions, setRevisions] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [filters, setFilters] = useState({ from: '', to: '', product_type: '', q: '' });
  const [period, setPeriod] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [listLoading, setListLoading] = useState(true);
  const [confirmReplaceMaterials, setConfirmReplaceMaterials] = useState(false);
  const [justSaved, setJustSaved] = useState(null); // 저장 직후 재사용할 기본정보
  const [copyFilter, setCopyFilter] = useState({ product_type: '', from: '', to: '' });
  const editRequestRef = useRef(0);
  const initialRef = useRef(null);
  const modalRef = useRef(null);

  function load() {
    setListLoading(true);
    const params = new URLSearchParams();
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    if (filters.product_type) params.set('product_type', filters.product_type);
    if (filters.q) params.set('q', filters.q);
    api.get(`/production?${params.toString()}`).then(setRecords).catch((e) => setError(e.message)).finally(() => setListLoading(false));
  }

  function applyPeriod(p) {
    setPeriod(p);
    if (p === '') { setFilters((f) => ({ ...f, from: '', to: '' })); return; }
    const toStr = todayLocal();
    let fromStr = toStr;
    if (p === '7d') fromStr = daysAgoLocal(7);
    if (p === '30d') fromStr = daysAgoLocal(30);
    setFilters((f) => ({ ...f, from: fromStr, to: toStr }));
  }

  useEffect(() => { load(); }, [filters]);
  useEffect(() => {
    api.get('/recipes').then(setRecipes).catch(() => {});
    api.get('/settings/similarity').then(setVarDefs).catch(() => {});
    api.get('/materials?order=recent').then(setMaterials).catch(() => {});
  }, []);

  // 검색 상세보기 등 다른 화면에서 ?open=ID 로 들어오면 해당 기록을 바로 연다.
  useEffect(() => {
    const openId = searchParams.get('open');
    if (!openId) return;
    openEdit({ id: openId });
    setSearchParams((p) => { p.delete('open'); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const materialByName = useMemo(() => {
    const map = {};
    for (const m of materials) map[m.name.toLowerCase()] = m;
    return map;
  }, [materials]);

  const recentProductTypes = useMemo(() => [...new Set(records.map((r) => r.product_type).filter(Boolean))], [records]);
  const recentSizes = useMemo(() => [...new Set(records.map((r) => r.size).filter(Boolean))], [records]);
  const recentWorkers = useMemo(() => [...new Set(records.map((r) => r.worker).filter(Boolean))], [records]);

  function openNew(prefill) {
    editRequestRef.current += 1;
    const form = prefill ? { ...emptyForm, ...prefill, materials: prefill.materials || [emptyRow()] } : { ...emptyForm, materials: [emptyRow()] };
    initialRef.current = form;
    setEditing(form);
    setLoadingEdit(false);
    setJustSaved(null);
  }

  async function copyFrom(id) {
    if (!id) return;
    const detail = await api.get(`/production/${id}`);
    const variables = {};
    for (const v of detail.variables) variables[v.variable_key] = v.value_number ?? v.value_text ?? '';
    setEditing((e) => ({
      ...e,
      product_type: detail.product_type || '',
      recipe_id: detail.recipe_id || '',
      variables,
      materials: toFormMaterials(detail.materials).concat([emptyRow()]),
    }));
  }

  async function applyRecipeMaterials() {
    const recipe = await api.get(`/recipes/${editing.recipe_id}`);
    setEditing((e) => ({ ...e, materials: toFormMaterials(recipe.materials).concat([emptyRow()]) }));
  }

  function loadRecipeMaterials() {
    if (!editing.recipe_id) return;
    const hasContent = editing.materials.some((m) => m.name.trim());
    if (hasContent) { setConfirmReplaceMaterials(true); return; }
    applyRecipeMaterials();
  }

  async function onRecipeChange(recipeId) {
    updateField('recipe_id', recipeId);
    if (!recipeId || editing.product_type) return; // 제품구분이 비어있을 때만 채운다(기존 입력 유지)
    const recipe = await api.get(`/recipes/${recipeId}`);
    if (recipe.product_type) updateField('product_type', recipe.product_type);
  }

  async function openEdit(row) {
    const requestId = ++editRequestRef.current;
    setLoadingEdit(true);
    setEditing(null);
    setJustSaved(null);
    const detail = await api.get(`/production/${row.id}`);
    if (requestId !== editRequestRef.current) return; // 더 최신 선택이 이미 진행 중이면 이 응답은 버린다
    const variables = {};
    for (const v of detail.variables) variables[v.variable_key] = v.value_number ?? v.value_text ?? '';
    const form = {
      id: detail.id,
      production_date: detail.production_date,
      product_type: detail.product_type || '',
      recipe_id: detail.recipe_id || '',
      size: detail.size || '',
      lot: detail.lot || '',
      specimen_no: detail.specimen_no || '',
      worker: detail.worker || '',
      note: detail.note || '',
      variables,
      materials: toFormMaterials(detail.materials).concat([emptyRow()]),
    };
    initialRef.current = form;
    setEditing(form);
    setLoadingEdit(false);
  }

  async function openRevisions(row) {
    const list = await api.get(`/production/${row.id}/revisions`);
    setRevisions({ id: row.id, list });
  }

  function requestClose() {
    if (isDirty(initialRef.current, editing)) { setConfirmClose(true); return; }
    setEditing(null);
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
  const totalLines = useMemo(() => {
    if (!editing) return [];
    return sumByUnit(editing.materials.filter((m, idx) => m.name.trim() && m.amount !== '' && !amountErrors[idx]));
  }, [editing, amountErrors]);

  const varErrors = useMemo(() => {
    if (!editing) return {};
    const errs = {};
    for (const v of varDefs) {
      const err = validateNumber(editing.variables[v.variable_key], { min: v.min_value, max: v.max_value, label: v.label });
      if (err) errs[v.variable_key] = err;
    }
    return errs;
  }, [editing, varDefs]);

  const { polyolFromRoles, mdiFromRoles, polyolManual, mdiManual, polyolMismatch, mdiMismatch, hasMismatch, liquidRatioDisplay } = useMemo(
    () => polyolMdiMismatch(editing?.materials, editing?.variables),
    [editing]
  );
  const mismatchReason = editing?.variables.material_variable_mismatch_note || '';

  function focusFirstError() {
    requestAnimationFrame(() => {
      const el = modalRef.current?.querySelector('[data-invalid="true"]');
      if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); }
    });
  }

  async function save(andNext) {
    if (!editing.production_date) { setError('생산일자를 입력하세요.'); focusFirstError(); return; }
    if (Object.keys(amountErrors).length > 0) { setError('투입량 값을 확인하세요.'); focusFirstError(); return; }
    if (Object.keys(varErrors).length > 0) { setError('생산 변수 값을 확인하세요.'); focusFirstError(); return; }
    if (hasMismatch && !mismatchReason.trim()) { setError('원료 합계와 입력값이 달라 변경 사유를 입력해야 합니다.'); focusFirstError(); return; }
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
      setError('');
      load();
      api.get('/materials?order=recent').then(setMaterials).catch(() => {});
      if (andNext) {
        // 다음 기록: 제품/레시피/사이즈/원료구성은 재사용, LOT·측정값·비고는 초기화.
        const reused = { production_date: editing.production_date, product_type: editing.product_type, recipe_id: editing.recipe_id, size: editing.size, worker: editing.worker, materials: editing.materials };
        openNew(reused);
        setJustSaved('저장되었습니다. 이어서 다음 기록을 작성하세요.');
      } else {
        setEditing(null);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  function requestRemove(row) { setConfirmDelete(row); }

  async function doRemove() {
    const row = confirmDelete;
    setConfirmDelete(null);
    try {
      await api.del(`/production/${row.id}`);
      load();
      return;
    } catch (e) {
      if (String(e.message) !== 'has_references') { setError(e.message); return; }
    }
    const impact = await api.get(`/production/${row.id}/impact`);
    alert(`품질검사 ${impact.quality_count}건, 불량대응 ${impact.defect_count}건이 이 기록에 연결되어 있어 삭제할 수 없습니다. 먼저 연결된 기록을 정리해주세요. (삭제되지 않았습니다)`);
  }

  const filteredCopyRecords = useMemo(() => {
    return records
      .filter((r) => !copyFilter.product_type || r.product_type === copyFilter.product_type)
      .filter((r) => !copyFilter.from || r.production_date >= copyFilter.from)
      .filter((r) => !copyFilter.to || r.production_date <= copyFilter.to)
      .slice(0, 50);
  }, [records, copyFilter]);

  const columns = [
    { key: 'production_date', label: '발포일' },
    { key: 'product_type', label: '제품구분' },
    { key: 'recipe_name', label: '레시피' },
    { key: 'specimen_no', label: '시편번호', render: (r) => r.specimen_no || (r.lot ? `LOT ${r.lot}` : '-') },
    { key: 'size', label: '사이즈(과거)' },
    { key: 'worker', label: '기록자' },
    { key: 'actions', label: '', render: (r) => (
      <span style={{ display: 'flex', gap: 6 }}>
        <button className="btn-ghost" onClick={(e) => { e.stopPropagation(); navigate(`/quality?production_id=${r.id}`); }}>품질검사</button>
        <button className="btn-ghost" onClick={(e) => { e.stopPropagation(); openRevisions(r); }}>이력</button>
        <button className="btn-danger" onClick={(e) => { e.stopPropagation(); requestRemove(r); }}>삭제</button>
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
        <input type="date" aria-label="시작일" value={filters.from} onChange={(e) => { setPeriod(''); setFilters((f) => ({ ...f, from: e.target.value })); }} />
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>~</span>
        <input type="date" aria-label="종료일" value={filters.to} onChange={(e) => { setPeriod(''); setFilters((f) => ({ ...f, to: e.target.value })); }} />
        <input placeholder="제품구분" value={filters.product_type} onChange={(e) => setFilters((f) => ({ ...f, product_type: e.target.value }))} />
        <input placeholder="시편번호/LOT" value={filters.q} onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))} />
        <span className="spacer" />
        <button className="btn-primary" onClick={() => openNew()}>+ 생산기록 등록</button>
      </div>
      <div className="chip-row">
        {[['', '전체'], ['today', '오늘'], ['7d', '최근 7일'], ['30d', '최근 30일']].map(([val, label]) => (
          <span key={val} className={`chip${period === val ? ' active' : ''}`} onClick={() => applyPeriod(val)}>{label}</span>
        ))}
      </div>
      <div className="card">
        {listLoading ? <p className="empty">불러오는 중…</p> : (
          <ResponsiveTable
            columns={columns} rows={records} rowKey={(r) => r.id} onRowClick={openEdit}
            emptyText="아직 생산기록이 없습니다. 위 [+ 생산기록 등록] 버튼으로 첫 기록을 시작하세요."
          />
        )}
      </div>

      {loadingEdit && !editing && (
        <div className="modal-backdrop"><div className="modal"><p className="empty">불러오는 중…</p></div></div>
      )}

      {editing && (
        <div className="modal-backdrop" onClick={requestClose}>
          <div className="modal" ref={modalRef} onClick={(e) => e.stopPropagation()}>
            <h2>{editing.id ? '생산기록 수정' : '생산기록 등록'}</h2>
            {justSaved && <p className="hint-text" style={{ color: 'var(--ok)' }}>{justSaved}</p>}

            <div className="section-title">기본정보</div>
            {!editing.id && (
              <>
                <label>이전 생산기록 복사</label>
                <div className="grid grid-3" style={{ marginBottom: 4 }}>
                  <select value={copyFilter.product_type} onChange={(e) => setCopyFilter((f) => ({ ...f, product_type: e.target.value }))}>
                    <option value="">제품 전체</option>
                    {recentProductTypes.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                  <input type="date" aria-label="시작일" value={copyFilter.from} onChange={(e) => setCopyFilter((f) => ({ ...f, from: e.target.value }))} />
                  <input type="date" aria-label="종료일" value={copyFilter.to} onChange={(e) => setCopyFilter((f) => ({ ...f, to: e.target.value }))} />
                </div>
                <div className="field">
                  <select defaultValue="" onChange={(e) => copyFrom(e.target.value)}>
                    <option value="">선택 안 함</option>
                    {filteredCopyRecords.map((r) => (
                      <option key={r.id} value={r.id}>{r.production_date} · {r.product_type || ''} · {r.recipe_name || ''} · 시편 {r.specimen_no || r.lot || ''}</option>
                    ))}
                  </select>
                  <p className="hint-text">복사됨: 제품구분·레시피·원료구성·생산변수. 복사 안 됨: 발포일·LOT·시편번호·작업자(직접 입력).</p>
                </div>
              </>
            )}
            <div className="grid grid-2">
              <div className="field">
                <label htmlFor="pd-date">발포일 <span style={{ color: 'var(--danger)' }}>*</span></label>
                <input id="pd-date" type="date" value={editing.production_date} onChange={(e) => updateField('production_date', e.target.value)} data-invalid={!editing.production_date || undefined} />
              </div>
              <div className="field">
                <label htmlFor="pd-product">제품구분</label>
                <input id="pd-product" list="pd-product-options" value={editing.product_type} onChange={(e) => updateField('product_type', e.target.value)} />
                <datalist id="pd-product-options">{recentProductTypes.map((p) => <option key={p} value={p} />)}</datalist>
              </div>
              <div className="field">
                <label htmlFor="pd-recipe">레시피</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <select id="pd-recipe" value={editing.recipe_id} onChange={(e) => onRecipeChange(e.target.value)}>
                    <option value="">선택 안 함</option>
                    {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                  <button type="button" className="btn-ghost" onClick={loadRecipeMaterials} disabled={!editing.recipe_id}>구성 불러오기</button>
                </div>
              </div>
              {editing.size && (
                <div className="field">
                  <label htmlFor="pd-size">사이즈 (과거 값, 신규 시편에는 없는 항목)</label>
                  <input id="pd-size" list="pd-size-options" value={editing.size} onChange={(e) => updateField('size', e.target.value)} />
                  <datalist id="pd-size-options">{recentSizes.map((s) => <option key={s} value={s} />)}</datalist>
                </div>
              )}
              <div className="field">
                <label htmlFor="pd-lot">LOT (실제 생산 LOT)</label>
                <input id="pd-lot" value={editing.lot} onChange={(e) => updateField('lot', e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="pd-specimen">시편번호</label>
                <input id="pd-specimen" value={editing.specimen_no} onChange={(e) => updateField('specimen_no', e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="pd-worker">기록자</label>
                <input id="pd-worker" list="pd-worker-options" value={editing.worker} onChange={(e) => updateField('worker', e.target.value)} />
                <datalist id="pd-worker-options">{recentWorkers.map((w) => <option key={w} value={w} />)}</datalist>
              </div>
            </div>

            <div className="section-title">실제 투입 원료</div>
            <label>원료 선택 또는 직접입력 / 투입량 / 단위</label>
            <datalist id="pm-material-options">
              {materials.map((m) => <option key={m.id} value={m.name} />)}
            </datalist>
            {editing.materials.map((m, idx) => (
              <div key={idx}>
                <div className="material-row">
                  <input list="pm-material-options" placeholder="원료명" aria-label={`원료명 ${idx + 1}`} value={m.name} onChange={(e) => updateMaterial(idx, 'name', e.target.value)} />
                  <input
                    type="number" step="any" placeholder="투입량" aria-label={`투입량 ${idx + 1}`} value={m.amount}
                    onChange={(e) => updateMaterial(idx, 'amount', e.target.value)}
                    style={amountErrors[idx] ? { borderColor: 'var(--danger)' } : undefined}
                    data-invalid={amountErrors[idx] ? true : undefined}
                  />
                  <input placeholder="단위" aria-label={`단위 ${idx + 1}`} style={{ maxWidth: 70 }} value={m.unit} onChange={(e) => updateMaterial(idx, 'unit', e.target.value)} />
                  <button className="btn-danger" onClick={() => removeMaterialRow(idx)}>x</button>
                </div>
                {amountErrors[idx] && <div className="error-text" style={{ marginTop: -4 }}>{amountErrors[idx]}</div>}
              </div>
            ))}
            <p className="hint-text">목록에 없는 원료명을 입력하면 저장 시 원료 목록에 자동으로 등록됩니다.</p>
            <details className="field-details">
              <summary>원료 역할·순서 변경 (자주 쓰지 않는 설정)</summary>
              <datalist id="pm-role-options">
                {ROLE_SUGGESTIONS.map((r) => <option key={r} value={r} />)}
              </datalist>
              {editing.materials.filter((m) => m.name.trim()).map((m) => {
                const idx = editing.materials.indexOf(m);
                return (
                  <div className="material-row" key={idx}>
                    <span style={{ flex: 1, fontSize: 13 }}>{m.name}</span>
                    <input list="pm-role-options" placeholder="역할(선택)" aria-label={`${m.name} 역할`} value={m.role} onChange={(e) => updateMaterial(idx, 'role', e.target.value)} />
                    <button className="btn-ghost" onClick={() => moveMaterialRow(idx, -1)} disabled={idx === 0}>↑</button>
                    <button className="btn-ghost" onClick={() => moveMaterialRow(idx, 1)} disabled={idx === editing.materials.length - 1}>↓</button>
                  </div>
                );
              })}
            </details>
            <div style={{ textAlign: 'right', fontSize: 13, color: Object.keys(amountErrors).length ? 'var(--danger)' : 'var(--text-muted)', marginBottom: 12 }}>
              {Object.keys(amountErrors).length ? '총량: 입력값 확인 필요 (오류 있는 원료 제외)' : `총량: ${totalLines.length ? totalLines.join(' + ') : '0'}`}
            </div>

            <div className="section-title">생산조건</div>
            <div className="grid grid-2">
              {varDefs.map((v) => {
                const isComputedHint = v.variable_key === 'polyol_kg' ? polyolFromRoles : v.variable_key === 'mdi_kg' ? mdiFromRoles : null;
                return (
                  <div className="field" key={v.variable_key}>
                    <label htmlFor={`pv-${v.variable_key}`}>{v.label}{v.unit ? ` (${v.unit})` : ''}</label>
                    <input
                      id={`pv-${v.variable_key}`} type="number" step="any" value={editing.variables[v.variable_key] ?? ''}
                      onChange={(e) => updateVar(v.variable_key, e.target.value)}
                      style={varErrors[v.variable_key] ? { borderColor: 'var(--danger)' } : undefined}
                      data-invalid={varErrors[v.variable_key] ? true : undefined}
                    />
                    {isComputedHint != null && <div className="hint-text" style={{ margin: '2px 0 0' }}>원료 합계로 계산된 값(참고): {isComputedHint}{v.unit ? ` ${v.unit}` : ''} — 직접 입력값이 우선 저장됩니다.</div>}
                    {varErrors[v.variable_key] && <div className="error-text" style={{ marginTop: 2 }}>{varErrors[v.variable_key]}</div>}
                  </div>
                );
              })}
            </div>

            <p className="hint-text">
              액비(Polyol : MDI, 원료 행에 역할을 'Polyol'/'MDI'로 지정하면 그 합계를 계산에 우선 사용 — 계산값): {liquidRatioDisplay}
            </p>
            {hasMismatch && (
              <div className="card" style={{ borderColor: 'var(--danger)', marginBottom: 12 }}>
                <p style={{ margin: '0 0 8px', fontSize: 13, color: 'var(--danger)' }}>
                  역할 지정 원료 합계{polyolMismatch ? ` (Polyol ${polyolFromRoles})` : ''}{mdiMismatch ? ` (MDI ${mdiFromRoles})` : ''}
                  와 입력한 생산변수 값{polyolMismatch ? ` (Polyol ${polyolManual})` : ''}{mdiMismatch ? ` (MDI ${mdiManual})` : ''}이 다릅니다. 사유를 입력하세요.
                </p>
                <input aria-label="변경 사유" value={mismatchReason} onChange={(e) => updateVar('material_variable_mismatch_note', e.target.value)} placeholder="변경 사유 (예: 스케일 손실, 반올림)" data-invalid={!mismatchReason.trim() || undefined} />
              </div>
            )}

            <div className="section-title">메모</div>
            <div className="field">
              <label htmlFor="pd-note">특이사항</label>
              <textarea id="pd-note" rows={2} value={editing.note} onChange={(e) => updateField('note', e.target.value)} />
            </div>

            <div className="modal-actions sticky">
              <button className="btn-ghost" onClick={requestClose} disabled={saving}>취소</button>
              <button className="btn-primary" onClick={() => save(false)} disabled={saving}>{saving ? '저장 중…' : '저장'}</button>
              <button className="btn-ghost" onClick={() => save(true)} disabled={saving}>저장 후 다음 기록 작성</button>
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
        open={confirmReplaceMaterials}
        title="원료 구성 교체"
        message="현재 입력한 원료 구성을 레시피 구성으로 교체할까요? 입력한 내용은 사라집니다."
        continueLabel="교체"
        discardLabel="취소"
        onContinue={() => { setConfirmReplaceMaterials(false); applyRecipeMaterials(); }}
        onDiscard={() => setConfirmReplaceMaterials(false)}
      />
      <ConfirmDialog
        open={!!confirmDelete}
        title="생산기록 삭제"
        message={confirmDelete ? `${confirmDelete.production_date} · ${confirmDelete.product_type || '-'} · 시편 ${confirmDelete.specimen_no || confirmDelete.lot || '-'} 기록을 삭제할까요? 품질검사·불량대응이 연결된 기록은 삭제되지 않고 안내만 표시됩니다. 이 작업은 되돌릴 수 없습니다.` : ''}
        continueLabel="취소" discardLabel="삭제"
        onContinue={() => setConfirmDelete(null)}
        onDiscard={doRemove}
      />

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
