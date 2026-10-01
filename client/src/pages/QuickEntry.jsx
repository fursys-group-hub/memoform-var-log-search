import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { isDirty } from '../lib/dirty.js';
import { useDirtyGuard } from '../lib/dirtyGuard.jsx';
import { sumByUnit, validateAmount } from '../lib/units.js';
import { ROLE_SUGGESTIONS, polyolMdiMismatch } from '../lib/foam.js';
import { validateNumber } from '../../../shared/validation.js';
import { todayLocal, daysAgoLocal } from '../lib/date.js';

// 현장 측정값: 이전 값을 자동으로 들고 오지 않는다(항상 미측정=빈값으로 시작).
const ALWAYS_BLANK_KEYS = ['room_temp_c', 'humidity_pct', 'mdi_temp_c', 'pol_temp_c'];
const emptyRow = () => ({ material_id: '', name: '', amount: '', unit: '', role: '' });
const today = todayLocal;

function emptyForm() {
  return {
    production_date: today(), product_type: '', recipe_id: '', specimen_no: '', worker: '', note: '',
    variables: {}, materials: [], baseline_confirmed: null,
  };
}

function toFormMaterials(list) {
  return (list || []).map((m) => ({ material_id: m.material_id, name: m.material_name, amount: m.amount, unit: m.unit || '', role: m.role || '' }));
}

export default function QuickEntry() {
  const navigate = useNavigate();
  const guard = useDirtyGuard();
  const [form, setForm] = useState(emptyForm);
  const [mode, setMode] = useState('idle'); // idle(레시피 미확정) | baseline | modify
  const [recipeCandidates, setRecipeCandidates] = useState(null); // null=미조회, []=없음, [..]=후보
  const [recipeNotice, setRecipeNotice] = useState('');
  const [recipeDetail, setRecipeDetail] = useState(null);
  const [materials, setMaterials] = useState([]);
  const [varDefs, setVarDefs] = useState([]);
  const [recentProducts, setRecentProducts] = useState([]);
  const [recentWorkers, setRecentWorkers] = useState([]);
  const [showDetail, setShowDetail] = useState(false);
  const [showCopy, setShowCopy] = useState(false);
  const [copyFilter, setCopyFilter] = useState({ product_type: '', period: '', q: '' });
  const [copyResults, setCopyResults] = useState([]);
  const [specimenDuplicate, setSpecimenDuplicate] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [justSaved, setJustSaved] = useState('');
  // snapshot()과 같은 모양({form, mode, materials})으로 맞춰야 한다 - 모양이 다르면
  // 아무것도 입력하지 않아도 항상 "변경됨"으로 판정돼 이동할 때마다 불필요한 확인창이 떴다.
  const initialRef = useRef(JSON.stringify({ form: emptyForm(), mode: 'idle', materials: [] }));
  const rootRef = useRef(null);

  useEffect(() => {
    api.get('/settings/similarity').then(setVarDefs).catch(() => {});
    api.get('/recipes').then((rs) => setRecentProducts([...new Set(rs.map((r) => r.product_type).filter(Boolean))])).catch(() => {});
    api.get('/production?limit=200').then((rs) => setRecentWorkers([...new Set(rs.map((r) => r.worker).filter(Boolean))])).catch(() => {});
  }, []);

  function snapshot() { return JSON.stringify({ form, mode, materials }); }
  function isFormDirty() { return isDirty(initialRef.current, snapshot()); }

  useEffect(() => { guard.setDirty(isFormDirty()); }, [form, mode, materials]);
  useEffect(() => () => guard.setDirty(false), []); // 화면을 떠나면 해제

  function resetAll(reused) {
    const base = emptyForm();
    const next = reused ? { ...base, ...reused } : base;
    setForm(next);
    setMaterials(reused?.materials || []);
    setMode('idle');
    setRecipeCandidates(null);
    setRecipeDetail(null);
    setRecipeNotice('');
    setSpecimenDuplicate(false);
    setError('');
    initialRef.current = JSON.stringify({ form: next, mode: 'idle', materials: reused?.materials || [] });
  }

  function requestLeave(after) {
    if (isFormDirty()) { pendingAfterRef.current = after; setConfirmClose(true); return; }
    after();
  }
  const pendingAfterRef = useRef(() => {});

  async function lookupRecipes(productType) {
    if (!productType.trim()) { setRecipeCandidates(null); return; }
    const matches = await api.get(`/recipes?product_type=${encodeURIComponent(productType)}`);
    setRecipeCandidates(matches);
    if (matches.length === 0) {
      setRecipeNotice('이 제품에 등록된 레시피가 없습니다. 레시피를 먼저 등록하거나 [상세 입력]에서 원료를 직접 구성하세요.');
      setRecipeDetail(null);
    } else if (matches.length === 1) {
      setRecipeNotice('');
      await selectRecipe(matches[0].id);
    } else {
      setRecipeNotice(`레시피 후보가 ${matches.length}개입니다. 아래에서 선택하세요.`);
      setRecipeDetail(null);
    }
  }

  async function selectRecipe(id) {
    const detail = await api.get(`/recipes/${id}`);
    setForm((f) => ({ ...f, recipe_id: id }));
    setRecipeDetail(detail);
    setMode('idle');
  }

  function confirmBaseline() {
    setMaterials(toFormMaterials(recipeDetail.materials));
    setForm((f) => ({ ...f, baseline_confirmed: true }));
    setMode('baseline');
  }
  function startModify() {
    setMaterials(toFormMaterials(recipeDetail.materials).concat([emptyRow()]));
    setForm((f) => ({ ...f, baseline_confirmed: false }));
    setMode('modify');
  }
  function startWithoutRecipe() {
    setMaterials([emptyRow()]);
    setForm((f) => ({ ...f, baseline_confirmed: false }));
    setMode('modify');
  }

  function updateField(k, v) { setForm((f) => ({ ...f, [k]: v })); }
  function updateVar(key, v) { setForm((f) => ({ ...f, variables: { ...f.variables, [key]: v } })); }

  function updateMaterial(idx, k, v) {
    setMaterials((rows0) => {
      const rows = [...rows0];
      rows[idx] = { ...rows[idx], [k]: v };
      const isLast = idx === rows.length - 1;
      if (isLast && v) rows.push(emptyRow());
      return rows;
    });
  }
  function removeMaterialRow(idx) { setMaterials((rows) => { const r = rows.filter((_, i) => i !== idx); return r.length ? r : [emptyRow()]; }); }
  function moveMaterialRow(idx, dir) {
    setMaterials((rows0) => {
      const rows = [...rows0];
      const target = idx + dir;
      if (target < 0 || target >= rows.length) return rows0;
      [rows[idx], rows[target]] = [rows[target], rows[idx]];
      return rows;
    });
  }

  function reloadRecipeMaterials() {
    const hasContent = materials.some((m) => m.name.trim());
    if (hasContent) { setConfirmReplace(true); return; }
    applyRecipeReload();
  }
  function applyRecipeReload() {
    setMaterials(toFormMaterials(recipeDetail.materials).concat([emptyRow()]));
    setMode('modify');
  }

  async function checkSpecimenDuplicate(value) {
    if (!value.trim()) { setSpecimenDuplicate(false); return; }
    const matches = await api.get(`/production?specimen_no=${encodeURIComponent(value.trim())}&limit=5`);
    setSpecimenDuplicate(matches.some((m) => String(m.id) !== String(form.id || '')));
  }

  async function runCopySearch() {
    const params = new URLSearchParams();
    if (copyFilter.product_type) params.set('product_type', copyFilter.product_type);
    if (copyFilter.q) params.set('q', copyFilter.q);
    if (copyFilter.period === 'today') params.set('from', today());
    if (copyFilter.period === '7d') params.set('from', daysAgoLocal(7));
    if (copyFilter.period === '30d') params.set('from', daysAgoLocal(30));
    params.set('limit', '30');
    const rs = await api.get(`/production?${params.toString()}`);
    setCopyResults(rs);
  }

  async function copyFromSpecimen(id) {
    const detail = await api.get(`/production/${id}`);
    setForm((f) => ({ ...f, product_type: detail.product_type || '', recipe_id: detail.recipe_id || '', baseline_confirmed: false }));
    setMaterials(toFormMaterials(detail.materials).concat([emptyRow()]));
    setMode('modify');
    setShowCopy(false);
    if (detail.recipe_id) { const r = await api.get(`/recipes/${detail.recipe_id}`); setRecipeDetail(r); }
  }

  const amountErrors = useMemo(() => {
    const errs = {};
    materials.forEach((m, idx) => { if (!m.name.trim()) return; const err = validateAmount(m.amount); if (err) errs[idx] = err; });
    return errs;
  }, [materials]);
  const totalLines = useMemo(
    () => sumByUnit(materials.filter((m, idx) => m.name.trim() && m.amount !== '' && !amountErrors[idx])),
    [materials, amountErrors]
  );
  const varErrors = useMemo(() => {
    const errs = {};
    for (const v of varDefs) { const err = validateNumber(form.variables[v.variable_key], { min: v.min_value, max: v.max_value, label: v.label }); if (err) errs[v.variable_key] = err; }
    return errs;
  }, [form.variables, varDefs]);
  const mismatch = useMemo(() => polyolMdiMismatch(materials, form.variables), [materials, form.variables]);
  const mismatchReason = form.variables.material_variable_mismatch_note || '';

  function focusFirstError() {
    requestAnimationFrame(() => {
      const el = rootRef.current?.querySelector('[data-invalid="true"]');
      if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); }
    });
  }

  async function save(andNext) {
    if (!form.production_date) { setError('발포일을 입력하세요.'); focusFirstError(); return; }
    if (!form.product_type.trim()) { setError('제품을 입력하세요.'); focusFirstError(); return; }
    if (!form.specimen_no.trim()) { setError('시편번호를 입력하세요.'); focusFirstError(); return; }
    if (specimenDuplicate) { setError('이미 사용 중인 시편번호입니다. 다른 번호를 입력하세요.'); focusFirstError(); return; }
    if (mode === 'idle') { setError('[기준대로 발포] 또는 [변경사항 입력]을 선택하세요.'); return; }
    if (Object.keys(amountErrors).length > 0) { setError('투입량 값을 확인하세요.'); focusFirstError(); return; }
    if (Object.keys(varErrors).length > 0) { setError('측정값을 확인하세요.'); focusFirstError(); return; }
    if (mismatch.hasMismatch && !mismatchReason.trim()) { setError('원료 합계와 입력값이 달라 변경 사유를 입력해야 합니다.'); focusFirstError(); return; }

    const payload = {
      production_date: form.production_date,
      product_type: form.product_type,
      recipe_id: form.recipe_id || null,
      specimen_no: form.specimen_no,
      worker: form.worker || null,
      note: form.note || null,
      baseline_confirmed: form.baseline_confirmed,
      variables: form.variables,
      materials: materials.filter((m) => m.name.trim() && m.amount !== '').map((m) => ({ material_id: m.material_id || undefined, material_name: m.name.trim(), amount: Number(m.amount), unit: m.unit || undefined, role: m.role || undefined })),
    };
    setSaving(true);
    try {
      await api.post('/production', payload);
      setError('');
      if (andNext) {
        // 다음 시편: 제품/레시피/원료구성은 재사용, 시편번호·측정값·특이사항은 초기화.
        const reused = { production_date: form.production_date, product_type: form.product_type, recipe_id: form.recipe_id, worker: form.worker, materials };
        resetAll(reused);
        if (form.recipe_id) setRecipeDetail(recipeDetail);
        setJustSaved('저장되었습니다. 이어서 다음 시편을 기록하세요.');
      } else {
        resetAll();
        setJustSaved('저장되었습니다.');
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div ref={rootRef}>
      <div className="page-header">
        <h1>발포 시편 기록</h1>
        <p>제품 선택 → 기준대로 발포/변경사항 입력 → 측정값·시편번호 → 저장</p>
      </div>
      {error && <div className="error-text">{error}</div>}
      {justSaved && <p className="hint-text" style={{ color: 'var(--ok)' }}>{justSaved}</p>}

      <div className="card">
        <button className="btn-ghost" onClick={() => setShowCopy((s) => !s)}>{showCopy ? '이전 시편 복사 닫기' : '이전 시편에서 복사'}</button>
        {showCopy && (
          <div style={{ marginTop: 10 }}>
            <div className="grid grid-3">
              <select value={copyFilter.product_type} onChange={(e) => setCopyFilter((f) => ({ ...f, product_type: e.target.value }))}>
                <option value="">제품 전체</option>
                {recentProducts.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <select value={copyFilter.period} onChange={(e) => setCopyFilter((f) => ({ ...f, period: e.target.value }))}>
                <option value="">전체 기간</option>
                <option value="today">오늘</option>
                <option value="7d">최근 7일</option>
                <option value="30d">최근 30일</option>
              </select>
              <input placeholder="시편번호/LOT 검색" value={copyFilter.q} onChange={(e) => setCopyFilter((f) => ({ ...f, q: e.target.value }))} />
            </div>
            <button className="btn-primary" onClick={runCopySearch} style={{ marginTop: 6 }}>검색</button>
            <p className="hint-text">복사됨: 제품·레시피·원료구성. 복사 안 됨: 시편번호·발포일·측정값·기록자.</p>
            {copyResults.map((r) => (
              <div className="mat-card" key={r.id} onClick={() => copyFromSpecimen(r.id)} style={{ cursor: 'pointer' }}>
                <div style={{ fontSize: 13 }}>{r.production_date} · {r.product_type || '-'} · {r.recipe_name || '-'} · {r.specimen_no || r.lot || '-'}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="section-title" style={{ marginTop: 0 }}>기본정보</div>
        <div className="field">
          <label htmlFor="qe-product">제품 <span style={{ color: 'var(--danger)' }}>*</span></label>
          <input
            id="qe-product" list="qe-product-options" value={form.product_type}
            onChange={(e) => updateField('product_type', e.target.value)}
            onBlur={(e) => lookupRecipes(e.target.value)}
            data-invalid={!form.product_type.trim() || undefined}
          />
          <datalist id="qe-product-options">{recentProducts.map((p) => <option key={p} value={p} />)}</datalist>
        </div>

        {recipeNotice && <p className="hint-text">{recipeNotice}</p>}
        {recipeCandidates && recipeCandidates.length > 1 && (
          <div className="field">
            <label htmlFor="qe-recipe">레시피 선택</label>
            <select id="qe-recipe" value={form.recipe_id} onChange={(e) => selectRecipe(e.target.value)}>
              <option value="">선택하세요</option>
              {recipeCandidates.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        )}

        {recipeDetail && mode === 'idle' && (
          <div className="card" style={{ background: '#fafaff' }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{recipeDetail.name} <span className="plan-badge">예정값</span></div>
            {recipeDetail.materials.map((m) => (
              <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '2px 0' }}>
                <span>{m.material_name}{m.role ? ` (${m.role})` : ''}</span><span>{m.amount} {m.unit}</span>
              </div>
            ))}
            <div className="hint-text">총량: {sumByUnit(recipeDetail.materials.map((m) => ({ amount: m.amount, unit: m.unit }))).join(' + ') || '0'}</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              <button className="btn-primary" onClick={confirmBaseline}>기준대로 발포</button>
              <button className="btn-ghost" onClick={startModify}>변경사항 입력</button>
            </div>
          </div>
        )}
        {!recipeDetail && recipeCandidates?.length === 0 && mode === 'idle' && (
          <button className="btn-ghost" onClick={startWithoutRecipe}>레시피 없이 원료 직접 입력</button>
        )}

        {mode !== 'idle' && (
          <>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
              <span className={mode === 'baseline' ? 'confirmed-badge' : 'plan-badge'}>{mode === 'baseline' ? '기준대로 확정' : '변경사항 입력 중'}</span>
              {recipeDetail && <button className="btn-ghost" onClick={reloadRecipeMaterials} style={{ fontSize: 12 }}>레시피 구성 다시 불러오기</button>}
            </div>

            <div className="grid grid-2">
              <div className="field">
                <label htmlFor="qe-date">발포일 <span style={{ color: 'var(--danger)' }}>*</span></label>
                <input id="qe-date" type="date" value={form.production_date} onChange={(e) => updateField('production_date', e.target.value)} data-invalid={!form.production_date || undefined} />
              </div>
              <div className="field">
                <label htmlFor="qe-specimen">시편번호 <span style={{ color: 'var(--danger)' }}>*</span></label>
                <input
                  id="qe-specimen" value={form.specimen_no}
                  onChange={(e) => { updateField('specimen_no', e.target.value); setSpecimenDuplicate(false); }}
                  onBlur={(e) => checkSpecimenDuplicate(e.target.value)}
                  data-invalid={(!form.specimen_no.trim() || specimenDuplicate) || undefined}
                  style={specimenDuplicate ? { borderColor: 'var(--danger)' } : undefined}
                />
                {specimenDuplicate && <div className="error-text" style={{ marginTop: 2 }}>이미 사용 중인 시편번호입니다.</div>}
              </div>
              <div className="field">
                <label htmlFor="qe-worker">기록자</label>
                <input id="qe-worker" list="qe-worker-options" value={form.worker} onChange={(e) => updateField('worker', e.target.value)} />
                <datalist id="qe-worker-options">{recentWorkers.map((w) => <option key={w} value={w} />)}</datalist>
              </div>
            </div>

            <div className="section-title">원료 {mode === 'baseline' ? '(예정값 → 실제값으로 확정됨)' : '(변경할 원료만 수정)'}</div>
            <datalist id="qe-role-options">{ROLE_SUGGESTIONS.map((r) => <option key={r} value={r} />)}</datalist>
            {materials.map((m, idx) => (
              <div className="mat-card" key={idx}>
                <div className="mat-card-main">
                  <input data-role="name" placeholder="원료명" aria-label={`원료명 ${idx + 1}`} value={m.name}
                    onChange={(e) => updateMaterial(idx, 'name', e.target.value)} disabled={mode === 'baseline'} />
                  <input data-role="amount" type="number" inputMode="decimal" step="any" placeholder="투입량" aria-label={`투입량 ${idx + 1}`} value={m.amount}
                    onChange={(e) => updateMaterial(idx, 'amount', e.target.value)} disabled={mode === 'baseline'}
                    style={amountErrors[idx] ? { borderColor: 'var(--danger)' } : undefined} data-invalid={amountErrors[idx] ? true : undefined} />
                  <input data-role="unit" placeholder="단위" aria-label={`단위 ${idx + 1}`} value={m.unit}
                    onChange={(e) => updateMaterial(idx, 'unit', e.target.value)} disabled={mode === 'baseline'} />
                </div>
                {amountErrors[idx] && <div className="error-text">{amountErrors[idx]}</div>}
                {mode !== 'baseline' && (
                  <div className="mat-card-actions">
                    <button className="btn-ghost" onClick={() => moveMaterialRow(idx, -1)} disabled={idx === 0}>↑</button>
                    <button className="btn-ghost" onClick={() => moveMaterialRow(idx, 1)} disabled={idx === materials.length - 1}>↓</button>
                    <button className="btn-danger" onClick={() => removeMaterialRow(idx)}>삭제</button>
                  </div>
                )}
              </div>
            ))}
            <div className="hint-text" style={{ textAlign: 'right', color: Object.keys(amountErrors).length ? 'var(--danger)' : undefined }}>
              {Object.keys(amountErrors).length ? '총량: 입력값 확인 필요 (오류 있는 원료 제외)' : `총량: ${totalLines.length ? totalLines.join(' + ') : '0'}`}
            </div>

            <button className="btn-ghost" onClick={() => setShowDetail((s) => !s)}>{showDetail ? '상세 입력 닫기' : '상세 입력 (역할·추가 변수)'}</button>

            {showDetail && (
              <div style={{ marginTop: 10 }}>
                <label>원료 역할 (선택)</label>
                {materials.filter((m) => m.name.trim()).map((m) => {
                  const idx = materials.indexOf(m);
                  return (
                    <div className="material-row" key={idx}>
                      <span style={{ flex: 1, fontSize: 13 }}>{m.name}</span>
                      <input list="qe-role-options" placeholder="역할" aria-label={`${m.name} 역할`} value={m.role} onChange={(e) => updateMaterial(idx, 'role', e.target.value)} />
                    </div>
                  );
                })}
                <label style={{ marginTop: 10, display: 'block' }}>추가 생산변수</label>
                <div className="grid grid-2">
                  {varDefs.filter((v) => !ALWAYS_BLANK_KEYS.includes(v.variable_key)).map((v) => (
                    <div className="field" key={v.variable_key}>
                      <label htmlFor={`qe-v-${v.variable_key}`}>{v.label}{v.unit ? ` (${v.unit})` : ''}</label>
                      <input id={`qe-v-${v.variable_key}`} type="number" inputMode="decimal" step="any" value={form.variables[v.variable_key] ?? ''} onChange={(e) => updateVar(v.variable_key, e.target.value)}
                        style={varErrors[v.variable_key] ? { borderColor: 'var(--danger)' } : undefined} data-invalid={varErrors[v.variable_key] ? true : undefined} />
                      {varErrors[v.variable_key] && <div className="error-text">{varErrors[v.variable_key]}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="section-title">이번 측정값 (미측정은 빈칸으로 두세요)</div>
            <div className="grid grid-2">
              {varDefs.filter((v) => ALWAYS_BLANK_KEYS.includes(v.variable_key)).map((v) => {
                const isComputedHint = v.variable_key === 'polyol_kg' ? mismatch.polyolFromRoles : v.variable_key === 'mdi_kg' ? mismatch.mdiFromRoles : null;
                return (
                  <div className="field" key={v.variable_key}>
                    <label htmlFor={`qe-m-${v.variable_key}`}>{v.label}{v.unit ? ` (${v.unit})` : ''}</label>
                    <input id={`qe-m-${v.variable_key}`} type="number" inputMode="decimal" step="any" placeholder="미측정" value={form.variables[v.variable_key] ?? ''} onChange={(e) => updateVar(v.variable_key, e.target.value)}
                      style={varErrors[v.variable_key] ? { borderColor: 'var(--danger)' } : undefined} data-invalid={varErrors[v.variable_key] ? true : undefined} />
                    {isComputedHint != null && <div className="hint-text">원료 합계 계산값(참고): {isComputedHint}</div>}
                    {varErrors[v.variable_key] && <div className="error-text">{varErrors[v.variable_key]}</div>}
                  </div>
                );
              })}
            </div>
            <p className="hint-text">액비(계산값, Polyol:MDI): {mismatch.liquidRatioDisplay}</p>
            {mismatch.hasMismatch && (
              <div className="card" style={{ borderColor: 'var(--danger)' }}>
                <p style={{ margin: '0 0 8px', fontSize: 13, color: 'var(--danger)' }}>원료 합계와 입력한 Polyol/MDI 값이 다릅니다. 사유를 입력하세요.</p>
                <input aria-label="변경 사유" value={mismatchReason} onChange={(e) => updateVar('material_variable_mismatch_note', e.target.value)} placeholder="변경 사유" data-invalid={!mismatchReason.trim() || undefined} />
              </div>
            )}

            <div className="field">
              <label htmlFor="qe-note">특이사항 (선택)</label>
              <textarea id="qe-note" rows={2} value={form.note} onChange={(e) => updateField('note', e.target.value)} />
            </div>
          </>
        )}
      </div>

      {mode !== 'idle' && (
        <div className="page-actions">
          <button className="btn-ghost" onClick={() => requestLeave(() => resetAll())} disabled={saving}>취소</button>
          <button className="btn-primary" onClick={() => save(false)} disabled={saving}>{saving ? '저장 중…' : '저장'}</button>
          <button className="btn-ghost" onClick={() => save(true)} disabled={saving}>저장 후 다음 시편</button>
        </div>
      )}

      <ConfirmDialog
        open={confirmReplace}
        title="원료 구성 교체"
        message="현재 입력한 원료 구성을 레시피 구성으로 교체할까요? 입력한 내용은 사라집니다."
        continueLabel="교체" discardLabel="취소"
        onContinue={() => { setConfirmReplace(false); applyRecipeReload(); }}
        onDiscard={() => setConfirmReplace(false)}
      />
      <ConfirmDialog
        open={confirmClose}
        title="작성 중인 내용이 있습니다"
        message="변경한 내용이 저장되지 않았습니다. 계속 작성하시겠습니까?"
        onContinue={() => setConfirmClose(false)}
        onDiscard={() => { setConfirmClose(false); pendingAfterRef.current(); }}
      />
    </div>
  );
}
