import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { isDirty } from '../lib/dirty.js';
import { todayLocal } from '../lib/date.js';
import { markSearchInactive } from '../lib/searchContext.js';
import { useAuth } from '../lib/authContext.jsx';
import { PermissionButton, PermissionRequestModal } from '../components/PermissionGate.jsx';
import { setCaptureContext } from '../lib/captureWatch.js';

const emptyFilters = { product_type: '', from: '', to: '', defect_type_id: '', status: '', material: '', variable_key: '', value_scope: 'production', variable_value: '', q: '' };

const STATUS_OPTIONS = [
  { value: 'in_progress', label: '진행 중' },
  { value: 'confirmed', label: '효과 확인' },
  { value: 'unresolved', label: '미해결' },
];
const statusLabel = (v) => STATUS_OPTIONS.find((s) => s.value === v)?.label || v;

const emptyForm = {
  occurred_at: todayLocal(), product_type: '', production_id: '', defect_type_id: '', after_production_id: '',
  description: '', condition_note: '', cause: '', action_taken: '', result_after: '', status: 'in_progress', author: '', note: '',
  variable_changes: [{ display: '', before_value: '', after_value: '' }],
};

// 한글 이름 입력 후 목록에 없으면 내부 키를 자동 제안한다(공백->밑줄). 불량유형 키 생성과 동일한 방식.
function suggestKey(label) {
  return label.trim().replace(/\s+/g, '_');
}

// 유사검색·불량 대응 통합 화면(SearchDefects.jsx)의 '불량 대응' 탭으로 쓰인다.
export function DefectsView() {
  const { user, can, hasPendingRequest } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [types, setTypes] = useState([]);
  const [varDefs, setVarDefs] = useState([]);
  const [varKeys, setVarKeys] = useState([]);
  const [records, setRecords] = useState([]);
  const [results, setResults] = useState([]);
  const [filters, setFilters] = useState({ ...emptyFilters });
  const [editing, setEditing] = useState(null);
  // 새 기록은 '기록' 권한, 기존 기록 수정은 '수정' 권한.
  const canActOnDefect = editing?.id ? can('defects', 'edit') : can('defects', 'create');
  // 편집 중에 권한이 회수되면 true - 입력은 지우지 않고(복사할 수 있게) 저장 버튼만 숨긴다.
  const [revokedMidEdit, setRevokedMidEdit] = useState(false);
  const hadPermAtOpenRef = useRef(true);
  useEffect(() => {
    if (editing && hadPermAtOpenRef.current && !canActOnDefect) setRevokedMidEdit(true);
  }, [canActOnDefect, editing]);
  const [detail, setDetail] = useState(null);
  const [newTypeLabel, setNewTypeLabel] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [resultsLoading, setResultsLoading] = useState(true);
  const [typeAttempted, setTypeAttempted] = useState(false); // 불량유형 미선택으로 저장이 막혔음
  const initialRef = useRef(null);
  // 품질검사 불합격에서 자동으로 넘어왔지만 [기록] 권한이 없는 경우 - 작성창을 열지 않고 신청을 안내한다.
  const [deepLinkDenied, setDeepLinkDenied] = useState(false);
  const [deepLinkRequestOpen, setDeepLinkRequestOpen] = useState(false);

  function resetFilters() { setFilters({ ...emptyFilters }); }

  function loadTypes() { api.get('/defects/types').then(setTypes).catch(() => {}); }
  function search() {
    setResultsLoading(true);
    const sendFilters = { ...filters, variable_key: labelToKey[filters.variable_key.trim()] || filters.variable_key.trim() };
    const params = new URLSearchParams(Object.fromEntries(Object.entries(sendFilters).filter(([, v]) => v)));
    api.get(`/defects?${params.toString()}`).then(setResults).catch((e) => setError(e.message)).finally(() => setResultsLoading(false));
  }

  useEffect(() => { loadTypes(); search(); }, []);
  useEffect(() => {
    api.get('/production?limit=200').then(setRecords).catch(() => {});
    api.get('/settings/similarity').then(setVarDefs).catch(() => {});
    api.get('/defects/variable-keys').then(setVarKeys).catch(() => {});
  }, []);

  useEffect(() => {
    const prodId = searchParams.get('production_id');
    if (!prodId || searchParams.get('prefill') !== '1') return;
    (async () => {
      // 이 기록에 이미 불량 대응이 있으면(다시 눌러도 중복 생성하지 않도록) 새 기록 대신 그 수정화면을 연다.
      const existing = await api.get(`/defects?production_id=${prodId}`).catch(() => []);
      if (existing.length > 0) {
        await openEdit(existing[0]);
        return;
      }
      // 새로 기록할 내용이므로 [기록] 권한이 있어야 한다 - 없으면 작성창을 열지 않고 신청을 안내한다.
      if (!can('defects', 'create')) { setDeepLinkDenied(true); return; }
      const production = await api.get(`/production/${prodId}`).catch(() => null);
      const quality = await api.get(`/quality/${prodId}`).catch(() => []);
      const specs = production?.product_type
        ? await api.get(`/settings/quality-specs?product_type=${encodeURIComponent(production.product_type)}`).catch(() => [])
        : [];
      const freshTypes = await api.get('/defects/types').catch(() => []);
      // 수축·기포·찢어짐·이물질·외관 등 '이상 있음'으로 체크된 항목과, 승인 규격을 벗어난 수치 항목을
      // 실제 검사결과에서 그대로 가져와 구체적으로 반영한다 - 여러 개면 모두 나열한다.
      const defectLines = [];
      for (const q of quality) {
        if (q.data_type === 'issue_check') {
          const raw = q.value_text || '';
          const idx = raw.indexOf('::');
          const state = idx === -1 ? raw : raw.slice(0, idx);
          const detail = idx === -1 ? '' : raw.slice(idx + 2);
          if (state === '이상 있음') defectLines.push(`${q.item_label}: 이상 있음${detail ? ` (${detail})` : ''}`);
        } else if (q.data_type === 'number' && q.value_number != null) {
          const spec = specs.find((s) => s.item_key === q.item_key);
          const v = q.value_number;
          if (spec && ((spec.min_value != null && v < spec.min_value) || (spec.max_value != null && v > spec.max_value))) {
            defectLines.push(`${q.item_label} ${v}${q.unit || ''} (승인 규격 ${spec.min_value ?? '-'}~${spec.max_value ?? '-'} 벗어남)`);
          }
        }
      }
      const hasOverallFail = quality.some((q) => q.data_type === 'pass_fail' && q.value_text === '불합격');
      const description = defectLines.length > 0 ? defectLines.join('\n') : (hasOverallFail ? '품질검사 불합격' : '');
      // 불량유형 자동 매칭 - 구체화된 항목명으로 시작하는 불량유형이 있으면 선택해 둔다(여러 개면 첫 일치만).
      const matchedType = freshTypes.find((t) => defectLines.some((line) => line.startsWith(t.label)));
      const form = {
        ...emptyForm,
        author: user.name,
        product_type: production?.product_type || '',
        production_id: prodId,
        defect_type_id: matchedType ? String(matchedType.id) : '',
        description,
      };
      hadPermAtOpenRef.current = can('defects', 'create');
      setRevokedMidEdit(false);
      initialRef.current = form;
      setEditing(form);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const varLabelByKey = Object.fromEntries(varDefs.map((v) => [v.variable_key, v.label]));
  const labelToKey = Object.fromEntries(varKeys.map((k) => [varLabelByKey[k] || k, k]));

  // 상세 화면에서 [불량 대응 작성]으로 들어온 경우 저장/취소 후 그 상세 화면으로 돌아간다.
  const returnTo = searchParams.get('return_to') === 'records' && searchParams.get('production_id')
    ? `/records/${searchParams.get('production_id')}`
    : null;

  function openNew() {
    hadPermAtOpenRef.current = can('defects', 'create');
    setRevokedMidEdit(false);
    const form = { ...emptyForm, author: user.name };
    initialRef.current = form;
    setEditing(form);
    setTypeAttempted(false);
  }

  function closeEditing() {
    if (returnTo) { navigate(returnTo); return; }
    setEditing(null);
  }

  function requestClose() {
    if (isDirty(initialRef.current, editing)) { setConfirmClose(true); return; }
    closeEditing();
  }

  async function openEdit(row) {
    const d = await api.get(`/defects/${row.id}`);
    setCaptureContext(d.product_type ? `불량대응 - ${d.product_type}` : null);
    const form = {
      id: d.id,
      occurred_at: d.occurred_at,
      product_type: d.product_type || '',
      production_id: d.production_id || '',
      defect_type_id: d.defect_type_id || '',
      after_production_id: d.after_production_id || '',
      description: d.description || '',
      condition_note: d.condition_note || '',
      cause: d.cause || '',
      action_taken: d.action_taken || '',
      result_after: d.result_after || '',
      status: d.status || 'in_progress',
      author: d.author || '',
      note: d.note || '',
      variable_changes: d.variable_changes.length
        ? d.variable_changes.map((v) => ({ display: varLabelByKey[v.variable_key] || v.variable_key, before_value: v.before_value || '', after_value: v.after_value || '' }))
        : [{ display: '', before_value: '', after_value: '' }],
    };
    hadPermAtOpenRef.current = can('defects', 'edit');
    setRevokedMidEdit(false);
    initialRef.current = form;
    setEditing(form);
    setTypeAttempted(false);
  }

  async function openDetail(row) {
    const d = await api.get(`/defects/${row.id}`);
    setDetail(d);
  }

  function updateField(k, v) { setEditing((e) => ({ ...e, [k]: v })); }
  function updateChange(idx, k, v) {
    setEditing((e) => {
      const rows = [...e.variable_changes];
      rows[idx] = { ...rows[idx], [k]: v };
      return { ...e, variable_changes: rows };
    });
  }
  function addChangeRow() { setEditing((e) => ({ ...e, variable_changes: [...e.variable_changes, { display: '', before_value: '', after_value: '' }] })); }
  function removeChangeRow(idx) { setEditing((e) => ({ ...e, variable_changes: e.variable_changes.filter((_, i) => i !== idx) })); }

  async function addType() {
    if (!newTypeLabel.trim()) return;
    const key = newTypeLabel.trim().toLowerCase().replace(/\s+/g, '_');
    await api.post('/settings/defect-types', { key, label: newTypeLabel.trim() });
    setNewTypeLabel('');
    loadTypes();
  }

  async function save() {
    if (!canActOnDefect) return; // 저장 버튼이 사라져도, 어떤 경로로든 호출되면 한 번 더 막는다.
    if (!editing.occurred_at) { setError('발생일을 입력하세요.'); return; }
    if (!editing.defect_type_id) {
      setTypeAttempted(true);
      setError('불량유형을 선택하세요.');
      return;
    }
    const payload = {
      ...editing,
      variable_changes: editing.variable_changes
        .filter((c) => c.display.trim())
        .map((c) => ({ variable_key: labelToKey[c.display.trim()] || suggestKey(c.display), before_value: c.before_value, after_value: c.after_value })),
    };
    setSaving(true);
    try {
      if (editing.id) await api.put(`/defects/${editing.id}`, payload);
      else await api.post('/defects', payload);
      closeEditing();
      if (!returnTo) search();
      api.get('/defects/variable-keys').then(setVarKeys).catch(() => {});
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  async function doRemove() {
    const row = confirmDelete;
    setConfirmDelete(null);
    await api.del(`/defects/${row.id}`);
    search();
  }

  const columns = [
    { key: 'occurred_at', label: '발생일' },
    { key: 'product_type', label: '제품' },
    { key: 'defect_type_label', label: '불량유형' },
    { key: 'description', label: '불량 내용' },
    { key: 'action_taken', label: '조치 내용' },
    { key: 'status', label: '조치상태', render: (r) => statusLabel(r.status) },
    { key: 'actions', label: '', render: (r) => (
      <span style={{ display: 'flex', gap: 6 }}>
        <PermissionButton pageKey="defects" action="edit" className="btn-ghost" onClick={(e) => { e.stopPropagation(); openEdit(r); }}>수정</PermissionButton>
        <PermissionButton pageKey="defects" action="delete" className="btn-danger" onClick={(e) => { e.stopPropagation(); setConfirmDelete(r); }}>삭제</PermissionButton>
      </span>
    ) },
  ];

  return (
    <div>
      {error && <div className="error-text">{error}</div>}

      <div className="card">
        <div className="grid grid-3">
          <div className="field"><label>제품</label><input value={filters.product_type} onChange={(e) => setFilters((f) => ({ ...f, product_type: e.target.value }))} /></div>
          <div className="field"><label>불량유형</label>
            <select value={filters.defect_type_id} onChange={(e) => setFilters((f) => ({ ...f, defect_type_id: e.target.value }))}>
              <option value="">전체</option>
              {types.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </div>
          <div className="field"><label>원료</label><input value={filters.material} onChange={(e) => setFilters((f) => ({ ...f, material: e.target.value }))} /></div>
          <div className="field"><label>조치상태</label>
            <select value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
              <option value="">전체</option>
              {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
          <div className="field"><label>기간</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input type="date" aria-label="시작일" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />
              <span style={{ alignSelf: 'center', fontSize: 12, color: 'var(--text-muted)' }}>~</span>
              <input type="date" aria-label="종료일" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />
            </div>
          </div>
          <div className="field"><label>변수(한글 이름, 직접 입력한 변경 변수 포함)</label>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input list="all-var-keys" placeholder="변수 이름" value={filters.variable_key} onChange={(e) => setFilters((f) => ({ ...f, variable_key: e.target.value }))} />
              <datalist id="all-var-keys">
                {varKeys.map((k) => <option key={k} value={varLabelByKey[k] || k} />)}
              </datalist>
              <select value={filters.value_scope} onChange={(e) => setFilters((f) => ({ ...f, value_scope: e.target.value }))}>
                <option value="production">생산조건 값</option>
                <option value="change_before">대응 변경 전 값</option>
                <option value="change_after">대응 변경 후 값</option>
              </select>
              <input placeholder="값(비우면 변수 존재 여부만)" value={filters.variable_value} onChange={(e) => setFilters((f) => ({ ...f, variable_value: e.target.value }))} />
            </div>
          </div>
          <div className="field"><label>조치/결과 검색</label><input value={filters.q} onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))} /></div>
        </div>
        <button id="defects-search-btn" className="btn-primary" onClick={search}>검색</button>
        <button className="btn-ghost" style={{ marginLeft: 8 }} onClick={resetFilters}>조건 초기화</button>
        <PermissionButton pageKey="defects" action="create" className="btn-ghost" style={{ marginLeft: 8 }} onClick={openNew}>+ 새 기록</PermissionButton>
      </div>

      <div className="card">
        {resultsLoading ? <p className="empty">불러오는 중…</p> : (
          <ResponsiveTable
            columns={columns} rows={results} rowKey={(r) => r.id} onRowClick={openDetail}
            emptyText="조건에 맞는 불량 대응 기록이 없습니다. [+ 새 기록] 버튼으로 등록하거나 조건을 줄여보세요."
          />
        )}
      </div>

      {editing && (
        <div className="modal-backdrop" onClick={requestClose}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{editing.id ? '불량 대응 수정' : '새 불량 대응 기록'}</h2>
            {revokedMidEdit && (
              <p className="hint-text" style={{ color: 'var(--danger)', marginTop: -6 }}>
                편집 중 권한이 회수되어 더 이상 저장할 수 없습니다. 입력한 내용은 지워지지 않았으니 필요하면 복사해 두세요.
              </p>
            )}
            <div className="grid grid-2">
              <div className="field"><label>발생일</label><input type="date" value={editing.occurred_at} onChange={(e) => updateField('occurred_at', e.target.value)} /></div>
              <div className="field"><label>제품</label><input value={editing.product_type} onChange={(e) => updateField('product_type', e.target.value)} /></div>
              <div className="field">
                <label>불량유형 (필수)</label>
                <select
                  value={editing.defect_type_id} onChange={(e) => updateField('defect_type_id', e.target.value)}
                  style={typeAttempted && !editing.defect_type_id ? { borderColor: 'var(--danger)' } : undefined}
                >
                  <option value="">선택</option>
                  {types.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
                {typeAttempted && !editing.defect_type_id && <div className="error-text" style={{ marginTop: 2 }}>불량유형을 선택하세요.</div>}
              </div>
              <div className="field" style={{ gridColumn: '1 / -1' }}>
                <label>생산기록 연결 (선택 시 당시 레시피/생산조건을 참조합니다)</label>
                <select value={editing.production_id} onChange={(e) => updateField('production_id', e.target.value)}>
                  <option value="">연결 안 함</option>
                  {records.map((r) => <option key={r.id} value={r.id}>{r.production_date} · {r.product_type || ''} · {r.recipe_name || ''} · 시편 {r.specimen_no || r.lot || ''}</option>)}
                </select>
              </div>
            </div>

            {/* 최초 입력은 불량 확인·조치 내용·담당자 중심으로 둔다 - 원인 추정·추가 변수·비고는 아래 상세로 접는다. */}
            <div className="field"><label>불량 내용</label><textarea rows={2} value={editing.description} onChange={(e) => updateField('description', e.target.value)} /></div>
            <div className="field"><label>대응/조치 내용</label><textarea rows={2} value={editing.action_taken} onChange={(e) => updateField('action_taken', e.target.value)} /></div>
            <div className="grid grid-2">
              <div className="field">
                <label>조치상태</label>
                <select value={editing.status} onChange={(e) => updateField('status', e.target.value)}>
                  {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </div>
              <div className="field"><label>작성자</label><input value={editing.author} readOnly disabled style={{ color: 'var(--text-muted)' }} /></div>
            </div>

            <details className="field-details">
              <summary>상세 입력 (원인 추정·변경 변수·조치 효과 등, 선택)</summary>
              <div className="field">
                <label>새 불량유형 추가</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input value={newTypeLabel} onChange={(e) => setNewTypeLabel(e.target.value)} />
                  <button className="btn-ghost" onClick={addType}>추가</button>
                </div>
              </div>
              {!editing.production_id && (
                <div className="field">
                  <label>당시 주요 생산조건 (생산기록 미연결 시 직접 기록)</label>
                  <textarea rows={2} value={editing.condition_note} onChange={(e) => updateField('condition_note', e.target.value)} />
                </div>
              )}
              <div className="field"><label>원인 추정</label><textarea rows={2} value={editing.cause} onChange={(e) => updateField('cause', e.target.value)} /></div>

              <label>변경한 변수 (변경 전 / 후) - 한글 이름으로 선택하세요</label>
              <datalist id="defect-var-options">
                {varKeys.map((k) => <option key={k} value={varLabelByKey[k] || k} />)}
              </datalist>
              {editing.variable_changes.map((c, idx) => {
                const trimmed = c.display.trim();
                const isNew = trimmed && !labelToKey[trimmed];
                return (
                  <div key={idx}>
                    <div className="material-row">
                      <input list="defect-var-options" placeholder="변수 이름(한글)" aria-label={`변경 변수명 ${idx + 1}`} value={c.display} onChange={(e) => updateChange(idx, 'display', e.target.value)} />
                      <input placeholder="변경 전" aria-label={`변경 전 값 ${idx + 1}`} value={c.before_value} onChange={(e) => updateChange(idx, 'before_value', e.target.value)} />
                      <input placeholder="변경 후" aria-label={`변경 후 값 ${idx + 1}`} value={c.after_value} onChange={(e) => updateChange(idx, 'after_value', e.target.value)} />
                      <button className="btn-danger" onClick={() => removeChangeRow(idx)}>x</button>
                    </div>
                    {isNew && <div className="hint-text" style={{ marginTop: -4 }}>목록에 없는 이름입니다 - 저장 시 새 변수로 자동 등록됩니다 (내부 키: {suggestKey(trimmed)}).</div>}
                  </div>
                );
              })}
              <button className="btn-ghost" onClick={addChangeRow}>+ 변수 추가</button>
              <p className="hint-text">변수 이름은 한글로 선택/입력하고, 영문 key는 내부 식별자로만 자동 연결됩니다.</p>

              <div className="field" style={{ gridColumn: '1 / -1' }}>
                <label>조치 후 시편 연결 (선택, 상세 화면에서 조치 전후 비교에 사용됩니다)</label>
                <select value={editing.after_production_id} onChange={(e) => updateField('after_production_id', e.target.value)}>
                  <option value="">연결 안 함</option>
                  {records.map((r) => <option key={r.id} value={r.id}>{r.production_date} · {r.product_type || ''} · {r.recipe_name || ''} · 시편 {r.specimen_no || r.lot || ''}</option>)}
                </select>
              </div>
              <p className="hint-text">조치 효과는 여기 텍스트보다, 연결한 조치 후 시편의 품질검사 결과와 담당자 확인으로 판단하세요(상세 화면에서 전후 비교 제공). 조건만 바꾼 것만으로 효과가 확인된 것으로 처리하지 않습니다.</p>
              <div className="field" style={{ marginTop: 12 }}><label>조치 후 결과(참고용 메모)</label><textarea rows={2} value={editing.result_after} onChange={(e) => updateField('result_after', e.target.value)} /></div>
              <div className="field"><label>비고</label><input value={editing.note} onChange={(e) => updateField('note', e.target.value)} /></div>
            </details>

            <div className="modal-actions sticky">
              <button className="btn-ghost" onClick={requestClose} disabled={saving}>{canActOnDefect ? '취소' : '닫기'}</button>
              {canActOnDefect && <button className="btn-primary" onClick={save} disabled={saving}>{saving ? '저장 중…' : '저장'}</button>}
            </div>
          </div>
        </div>
      )}

      {deepLinkDenied && (
        <div className="modal-backdrop" onClick={() => { setDeepLinkDenied(false); if (returnTo) navigate(returnTo); }}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380 }}>
            <h2 style={{ color: 'var(--danger)' }}>권한이 없습니다</h2>
            <p style={{ fontSize: 14 }}>품질검사 불합격에 대한 불량 대응을 기록할 권한이 없어 작성창을 열 수 없습니다. 최종관리자에게 권한을 신청하세요.</p>
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => { setDeepLinkDenied(false); if (returnTo) navigate(returnTo); }}>닫기</button>
              <button
                className="btn-primary"
                onClick={() => !hasPendingRequest('defects', 'create') && setDeepLinkRequestOpen(true)}
                disabled={hasPendingRequest('defects', 'create')}
              >
                {hasPendingRequest('defects', 'create') ? '신청됨 (승인 대기중)' : '권한 신청하기'}
              </button>
            </div>
          </div>
        </div>
      )}
      {deepLinkRequestOpen && (
        <PermissionRequestModal
          pageKey="defects" action="create"
          onClose={() => { setDeepLinkRequestOpen(false); setDeepLinkDenied(false); if (returnTo) navigate(returnTo); }}
        />
      )}

      <ConfirmDialog
        open={confirmClose}
        title="작성 중인 내용이 있습니다"
        message="변경한 내용이 저장되지 않았습니다. 계속 작성하시겠습니까?"
        onContinue={() => setConfirmClose(false)}
        onDiscard={() => { setConfirmClose(false); closeEditing(); }}
      />
      <ConfirmDialog
        open={!!confirmDelete}
        title="불량 대응 기록 삭제"
        message="이 기록을 삭제할까요? 이 작업은 되돌릴 수 없습니다."
        continueLabel="취소" discardLabel="삭제"
        onContinue={() => setConfirmDelete(null)}
        onDiscard={doRemove}
      />

      {detail && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{detail.occurred_at} · {detail.defect_type_label || '-'} · {statusLabel(detail.status)}</h2>

            <label>불량 내용</label>
            <p style={{ fontSize: 13 }}>{detail.description || '-'}</p>

            <label>당시 배합 / 생산조건</label>
            <div className="card" style={{ marginBottom: 12 }}>
              {detail.production ? (
                <>
                  <div style={{ fontSize: 13 }}>{detail.production.production_date} · {detail.production.recipe_name || '-'} · {detail.production.size || '-'} · 시편 {detail.production.specimen_no || (detail.production.lot ? `LOT ${detail.production.lot}` : '-')}</div>
                  {!can('production', 'view') && (
                    <p className="hint-text" style={{ marginTop: 4 }}>생산기록 열람 권한이 없어 최소 정보만 표시됩니다.</p>
                  )}
                  {detail.production.recipe_materials?.length > 0 && (
                    <table style={{ marginTop: 8 }}>
                      <thead><tr><th>원료</th><th>투입량</th><th>역할</th></tr></thead>
                      <tbody>
                        {detail.production.recipe_materials.map((m, i) => (
                          <tr key={i}><td>{m.material_name}</td><td>{m.amount} {m.unit}</td><td>{m.role || ''}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {detail.production.variables?.map((v) => (
                    <div key={v.variable_key} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '3px 0' }}>
                      <span>{varLabelByKey[v.variable_key] || v.variable_key}</span><span>{v.value_number ?? v.value_text}</span>
                    </div>
                  ))}
                </>
              ) : <span className="empty">{detail.condition_note || '기록된 조건 없음'}</span>}
            </div>

            <label>원인 추정</label>
            <p style={{ fontSize: 13 }}>{detail.cause || '-'}</p>

            <label>조치 내용</label>
            <p style={{ fontSize: 13 }}>{detail.action_taken || '-'}</p>

            <label>변경 변수 (변경 전 → 후)</label>
            <div className="card" style={{ marginBottom: 12 }}>
              {detail.variable_changes.length === 0 && <span className="empty">없음</span>}
              {detail.variable_changes.map((c, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '3px 0' }}>
                  <span>{varLabelByKey[c.variable_key] || c.variable_key}</span><span>{c.before_value} → {c.after_value}</span>
                </div>
              ))}
            </div>

            <label>조치 후 결과</label>
            <p style={{ fontSize: 13 }}>{detail.result_after || '-'}</p>

            <div className="modal-actions">
              {detail.production_id && (
                can('production', 'view') ? (
                  <button className="btn-ghost" onClick={() => { markSearchInactive(); navigate(`/records/${detail.production_id}`); }}>연결 시편 상세로 이동</button>
                ) : (
                  <PermissionButton pageKey="production" action="view" className="btn-ghost" onClick={() => {}}>연결 시편 상세로 이동</PermissionButton>
                )
              )}
              <button className="btn-ghost" onClick={() => setDetail(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
