import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { validateField, validateNumber } from '../../../shared/validation.js';
import { PAGE_KEYS, ACTIONS } from '../../../shared/permissions.js';
import { ROLE_SUGGESTIONS } from '../lib/foam.js';
import { fixedWeightUnit, isNonMassUnit, WEIGHT_STEP } from '../lib/units.js';
import { BOARD_PRODUCTS, BOARD_SEASONS } from '../lib/blendBoard.js';
import { useAuth } from '../lib/authContext.jsx';
import { PermissionButton } from '../components/PermissionGate.jsx';
import { formatKg } from '../lib/units.js';
import { formatKstDisplay, kstLocalToUtcIso, formatRemaining, toKstDateString } from '../lib/kstDate.js';
import { downloadCsv } from '../lib/csvExport.js';

// 원료 수정 시 '사용 중인 기록' 목록(변경을 보류하고 보여줄 때)을 설정 탭 전환·페이지 이동 후
// 돌아와도 유지하기 위한 모듈 스코프 캐시(새로고침하면 비워짐 - 그 정도는 요구되지 않았다).
let materialImpactCache = null;

// perm: 이 탭을 보려면 필요한 열람 권한(없으면 로그인만 되어 있으면 항상 노출). 실제 차단은
// 각 API가 서버에서 하므로, 여기 필터는 '쓸 수 없는 메뉴를 안 보여주는' UX용일 뿐이다.
const TABS = [
  { key: 'materials', label: '원료 관리', perm: 'materials' },
  { key: 'quality', label: '품질검사 항목', perm: 'settings.quality_items' },
  { key: 'quality-specs', label: '제품별 품질 규격', perm: 'settings.quality_specs' },
  { key: 'similarity', label: '검색 중요도 설정', perm: 'settings.similarity' },
  { key: 'defects', label: '불량유형 관리', perm: 'settings.defect_types' },
  { key: 'foam-size', label: '발포 사이즈·보정 설정', perm: 'settings.foam_size' },
  { key: 'board-mapping', label: '배합표 기본 위치', perm: 'settings.board_mapping' },
  { key: 'weather-location', label: '온습도 조회 장소', perm: 'settings.weather_location' },
  { key: 'login-message', label: '로그인 화면 메시지', perm: 'settings.login_message' },
  { key: 'reactivate', label: '재활성화 리스트', perm: 'recipes' },
  { key: 'users', label: '사용자·권한 관리', perm: 'users' },
  { key: 'audit_log', label: '변경 기록', perm: 'audit_log' },
  { key: 'security_log', label: '보안 로그', perm: null, superAdminOnly: true },
  { key: 'after_hours', label: '시간외 사용 신청', perm: null },
  { key: 'password', label: '비밀번호 변경', perm: null },
];

// [발포 사이즈·보정 설정] - 치수(가로/세로)·보정계수는 양수만 허용한다(서버와 동일한 규칙).
function validatePositive(value, label) {
  const error = validateNumber(value, { required: true, label });
  if (error) return error;
  if (Number(value) <= 0) return `${label}은(는) 0보다 큰 값이어야 합니다.`;
  return null;
}

export default function Settings() {
  const { can, tempPermissions, user } = useAuth();
  const visibleTabs = TABS.filter((t) => (!t.perm || can(t.perm, 'view')) && (!t.superAdminOnly || user?.is_super_admin));
  const [tab, setTab] = useState(() => visibleTabs[0]?.key || 'password');

  useEffect(() => {
    if (!visibleTabs.some((t) => t.key === tab)) setTab(visibleTabs[0]?.key || 'password');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleTabs.map((t) => t.key).join(',')]);

  return (
    <div>
      <div className="page-header">
        <h1>설정</h1>
        <p>원료, 품질검사 항목, 검색 중요도를 관리합니다.</p>
      </div>
      <p className="hint-text" style={{ background: '#fdeee3', padding: '8px 12px', borderRadius: 8 }}>
        관리자용 설정 화면입니다. 여기서 바꾼 값은 저장 즉시 모든 기록·검색 화면에 반영됩니다 — 현장 기록 작업과는 별도로 관리하세요.
      </p>
      {tempPermissions.length > 0 && (
        <div className="card">
          <div className="section-title" style={{ marginTop: 0 }}>내 임시 권한</div>
          <p className="hint-text" style={{ marginTop: -4 }}>기한이 지나면 자동으로 해당 권한이 사라집니다.</p>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
            {tempPermissions.map((t) => (
              <li key={`${t.page_key}.${t.action}`}>
                {pageLabel(t.page_key)} · {ACTION_LABELS[t.action] || t.action} - {formatKstDisplay(t.expires_at)}까지 ({formatRemaining(t.expires_at)})
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="toolbar">
        {visibleTabs.map((t) => (
          <button key={t.key} className={tab === t.key ? 'btn-primary' : 'btn-ghost'} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>
      {tab === 'materials' && <MaterialsPanel can={can} />}
      {tab === 'quality' && <QualityItemsPanel can={can} />}
      {tab === 'similarity' && <SimilarityPanel can={can} />}
      {tab === 'defects' && <DefectTypesPanel can={can} />}
      {tab === 'foam-size' && <FoamSizePanel can={can} />}
      {tab === 'quality-specs' && <QualitySpecsPanel can={can} />}
      {tab === 'board-mapping' && <RecipeBoardMappingPanel can={can} />}
      {tab === 'weather-location' && <WeatherLocationPanel can={can} />}
      {tab === 'login-message' && <LoginMessagePanel can={can} />}
      {tab === 'reactivate' && <ReactivatePanel can={can} />}
      {tab === 'users' && <UsersPanel />}
      {tab === 'audit_log' && <AuditLogPanel />}
      {tab === 'security_log' && <SecurityLogPanel />}
      {tab === 'after_hours' && <AfterHoursPanel />}
      {tab === 'password' && <PasswordPanel />}
    </div>
  );
}

// 본인 비밀번호 변경 - 로그인 계정 본인만 바꿀 수 있고, 현재 비밀번호 확인이 필요하다.
function PasswordPanel() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  async function changePassword(e) {
    e.preventDefault();
    setError('');
    setSaved(false);
    if (newPassword.length < 4) { setError('새 비밀번호를 4자 이상 입력하세요.'); return; }
    if (newPassword !== confirmPassword) { setError('새 비밀번호가 서로 일치하지 않습니다.'); return; }
    setSaving(true);
    try {
      await api.put('/auth/me/password', { current_password: currentPassword, new_password: newPassword });
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card" style={{ maxWidth: 360 }}>
      <div className="section-title" style={{ marginTop: 0 }}>비밀번호 변경</div>
      <p className="hint-text" style={{ marginTop: -4 }}>로그인 비밀번호를 바꿉니다.</p>
      {error && <div className="error-text">{error}</div>}
      {saved && !error && <p className="hint-text" style={{ color: 'var(--ok)' }}>비밀번호가 변경되었습니다.</p>}
      <form onSubmit={changePassword}>
        <div className="field">
          <label htmlFor="pw-current">현재 비밀번호</label>
          <input id="pw-current" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="off" />
        </div>
        <div className="field">
          <label htmlFor="pw-new">새 비밀번호</label>
          <input id="pw-new" type="password" autoComplete="off" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="pw-confirm">새 비밀번호 확인</label>
          <input id="pw-confirm" type="password" autoComplete="off" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
        </div>
        <button className="btn-primary" type="submit" disabled={saving || !currentPassword || !newPassword || !confirmPassword}>
          {saving ? '변경 중…' : '비밀번호 변경'}
        </button>
      </form>
    </div>
  );
}

// 비활성 레시피(재활성화/최종 삭제)와 삭제된 계산 이력(복원)을 모아 관리한다 - 레시피/계산 확정 기록의
// 정상 목록에는 보이지 않는 항목을 여기서만 다룬다.
function ReactivatePanel({ can }) {
  const [recipes, setRecipes] = useState([]);
  const [recipesError, setRecipesError] = useState('');
  const [deletedCalcs, setDeletedCalcs] = useState([]);
  const [calcError, setCalcError] = useState('');
  const [confirmPurge, setConfirmPurge] = useState(null); // { id, name, production_count }
  const [confirmCalcPurge, setConfirmCalcPurge] = useState(null); // 최종 삭제할 계산 이력 행
  const [calcDetail, setCalcDetail] = useState(null);
  const [error, setError] = useState('');

  function loadRecipes() { api.get('/recipes/inactive-list').then(setRecipes).catch((e) => setRecipesError(e.message)); }
  function loadDeletedCalcs() { api.get('/blend-downloads/deleted').then(setDeletedCalcs).catch((e) => setCalcError(e.message)); }
  useEffect(() => { loadRecipes(); loadDeletedCalcs(); }, []);

  async function reactivateRecipe(r) {
    setError('');
    try { await api.put(`/recipes/${r.id}/reactivate`); loadRecipes(); } catch (e) { setError(e.message); }
  }
  async function purgeRecipe() {
    const r = confirmPurge;
    setConfirmPurge(null);
    try { await api.del(`/recipes/${r.id}/purge`); loadRecipes(); } catch (e) { setError(e.message); }
  }
  async function restoreCalc(row) {
    setError('');
    try { await api.put(`/blend-downloads/${row.id}/restore`); loadDeletedCalcs(); } catch (e) { setError(e.message); }
  }
  async function purgeCalc() {
    const row = confirmCalcPurge;
    setConfirmCalcPurge(null);
    try { await api.del(`/blend-downloads/${row.id}`); loadDeletedCalcs(); } catch (e) { setError(e.message); }
  }

  return (
    <div>
      {error && <div className="error-text">{error}</div>}

      <div className="card">
        <div className="section-title" style={{ marginTop: 0 }}>비활성 레시피</div>
        {recipesError && <div className="error-text">{recipesError}</div>}
        {recipes.length === 0 ? <p className="empty">비활성화된 레시피가 없습니다.</p> : (
          <table>
            <thead><tr><th>명칭</th><th>비활성화 일시</th><th>연결된 생산기록</th><th></th></tr></thead>
            <tbody>
              {recipes.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{r.deactivated_at || r.updated_at ? formatKstDisplay(r.deactivated_at || r.updated_at) : '-'}</td>
                  <td>{r.production_count}건</td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {can('recipes', 'edit') && <button className="btn-ghost" onClick={() => reactivateRecipe(r)}>재활성화</button>}
                      <PermissionButton pageKey="recipes" action="purge" className="btn-danger" onClick={() => setConfirmPurge(r)}>최종 삭제</PermissionButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <div className="section-title" style={{ marginTop: 0 }}>삭제된 계산 이력</div>
        <p className="hint-text" style={{ marginTop: -4 }}>복원 가능한 삭제입니다. 원본 계산값은 그대로 보존됩니다.</p>
        {calcError && <div className="error-text">{calcError}</div>}
        {deletedCalcs.length === 0 ? <p className="empty">삭제된 계산 이력이 없습니다.</p> : (
          <table>
            <thead><tr><th>확정 일시</th><th>제품</th><th>기준명</th><th>삭제 일시</th><th>삭제 사유</th><th>작업자</th><th></th></tr></thead>
            <tbody>
              {deletedCalcs.map((row) => (
                <tr key={row.id}>
                  <td>{formatKstDisplay(row.downloaded_at)}</td>
                  <td>{row.product_type || '-'}</td>
                  <td>{row.base_name || '-'}</td>
                  <td>{formatKstDisplay(row.deleted_at)}</td>
                  <td>{row.delete_reason || '-'}</td>
                  <td>{row.deleted_by || '-'}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button className="btn-ghost" onClick={() => setCalcDetail(row)}>상세</button>
                      {can('blend_calc', 'edit') && <button className="btn-primary" onClick={() => restoreCalc(row)}>복원</button>}
                      <PermissionButton pageKey="blend_calc" action="purge" className="btn-danger" onClick={() => setConfirmCalcPurge(row)}>최종 삭제</PermissionButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <ConfirmDialog
        open={!!confirmPurge}
        title="레시피 최종 삭제"
        message={confirmPurge ? `'${confirmPurge.name}'을(를) 완전히 삭제합니다. 연결된 생산기록 ${confirmPurge.production_count}건의 배합·조건·품질 데이터와 당시 레시피 이름은 그대로 보존되며, 이 레시피 자체는 되돌릴 수 없이 삭제됩니다. 계속할까요?` : ''}
        continueLabel="취소" discardLabel="최종 삭제"
        onContinue={() => setConfirmPurge(null)}
        onDiscard={purgeRecipe}
      />
      <ConfirmDialog
        open={!!confirmCalcPurge}
        title="계산 이력 최종 삭제"
        message={confirmCalcPurge ? `${formatKstDisplay(confirmCalcPurge.downloaded_at)} · ${confirmCalcPurge.product_type || '-'} · ${confirmCalcPurge.base_name || '-'} 계산 이력을 완전히 삭제합니다. 복원할 수 없습니다. 계속할까요?` : ''}
        continueLabel="취소" discardLabel="최종 삭제"
        onContinue={() => setConfirmCalcPurge(null)}
        onDiscard={purgeCalc}
      />

      {calcDetail && (
        <div className="modal-backdrop" onClick={() => setCalcDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>계산 이력 상세</h2>
            <p style={{ fontSize: 13 }}>
              {formatKstDisplay(calcDetail.downloaded_at)} · {calcDetail.ref_type === 'recipe' ? '레시피' : '시험발포'} · {calcDetail.product_type || '-'} · {calcDetail.base_name || '-'} · 작업자 {calcDetail.worker || '-'}
            </p>
            <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>삭제: {formatKstDisplay(calcDetail.deleted_at)} · 사유: {calcDetail.delete_reason || '-'} · 작업자: {calcDetail.deleted_by || '-'}</p>
            {(calcDetail.results || []).length === 0 ? <p className="empty">저장된 계산 결과가 없습니다.</p> : (
              <table>
                <thead><tr><th>구분</th><th>POL kg</th><th>MDI kg</th></tr></thead>
                <tbody>
                  {calcDetail.results.map((r) => (
                    <tr key={r.label}><td>{r.label}</td><td>{r.polKg != null ? formatKg(r.polKg) : '-'}</td><td>{r.mdiKg != null ? formatKg(r.mdiKg) : '-'}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setCalcDetail(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MaterialsPanel({ can }) {
  const navigate = useNavigate();
  const [list, setList] = useState([]);
  const [form, setForm] = useState({ name: '', code: '', unit: 'kg', default_role: '' });
  const [draft, setDraft] = useState({}); // id -> default_role 편집 초안(적용 전까지 서버로 안 보냄)
  const [status, setStatus] = useState({});
  const [error, setError] = useState('');
  const [confirmTarget, setConfirmTarget] = useState(null);
  const [editingMaterial, setEditingMaterial] = useState(null); // { id, name, code, unit }
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [pendingBulkConfirm, setPendingBulkConfirm] = useState(null); // { id, originalName, payload, original, impact }
  const [impactView, setImpactView] = useState(() => materialImpactCache); // 모듈 캐시에서 복원
  const [baselineEditing, setBaselineEditing] = useState(null); // { material, rows } - 하위 항목 기준값
  const [baselineError, setBaselineError] = useState('');
  const [baselineSaving, setBaselineSaving] = useState(false);

  function load() {
    api.get('/materials?include_inactive=1').then((rows) => {
      setList(rows);
      setDraft(Object.fromEntries(rows.map((m) => [m.id, m.default_role || ''])));
    }).catch((e) => setError(e.message));
  }
  useEffect(load, []);

  async function add() {
    if (!form.name.trim()) return;
    try {
      await api.post('/materials', form);
      setForm({ name: '', code: '', unit: 'kg', default_role: '' });
      load();
    } catch (e) { setError(e.message); }
  }

  // 원료의 역할은 여기(설정)에서만 지정한다 - 생산기록/레시피 화면은 이 값을 읽기 전용으로 표시만 한다.
  async function applyRole(m) {
    setStatus((s) => ({ ...s, [m.id]: 'saving' }));
    try {
      await api.put(`/materials/${m.id}`, { name: m.name, code: m.code, unit: m.unit, is_active: m.is_active, default_role: draft[m.id] || null });
      setStatus((s) => ({ ...s, [m.id]: 'saved' }));
      load();
    } catch (e) {
      setStatus((s) => ({ ...s, [m.id]: 'error' }));
      setError(e.message);
    }
  }

  async function toggleActive(m) {
    await api.put(`/materials/${m.id}`, { name: m.name, code: m.code, unit: m.unit, is_active: m.is_active ? 0 : 1, default_role: m.default_role });
    load();
  }

  function openEditMaterial(m) {
    setEditError('');
    setEditingMaterial({ id: m.id, name: m.name, code: m.code || '', unit: m.unit });
  }

  async function saveMaterialEdit(id, payload, original) {
    await api.put(`/materials/${id}`, { ...payload, is_active: original.is_active, default_role: original.default_role });
    setEditingMaterial(null);
    setPendingBulkConfirm(null);
    load();
  }

  // 원료명 등은 어디서나 material_id로 실시간 조회하므로, 수정하면 이미 저장된 레시피·생산기록
  // 표시에도 즉시 반영된다 - 그래서 수정 전에 사용 현황을 확인하고, 사용 중이면 반드시 확인을 받는다.
  async function submitMaterialEdit() {
    const name = editingMaterial.name.trim();
    if (!name) { setEditError('원료명을 입력하세요.'); return; }
    const original = list.find((m) => m.id === editingMaterial.id);
    const payload = { name, code: editingMaterial.code || null, unit: editingMaterial.unit || 'kg' };
    const changed = !original || original.name !== payload.name || (original.code || '') !== (payload.code || '') || original.unit !== payload.unit;
    if (!changed) { setEditingMaterial(null); return; }
    setEditSaving(true);
    try {
      const impact = await api.get(`/materials/${editingMaterial.id}/impact`);
      const used = impact.recipes.length > 0 || impact.productions.length > 0 || impact.parentMaterials.length > 0;
      if (used) {
        setPendingBulkConfirm({ id: editingMaterial.id, originalName: original.name, payload, original, impact });
        return;
      }
      await saveMaterialEdit(editingMaterial.id, payload, original);
    } catch (e) {
      setEditError(e.message);
    } finally {
      setEditSaving(false);
    }
  }

  async function confirmBulkChange() {
    const { id, payload, original } = pendingBulkConfirm;
    setEditSaving(true);
    try {
      await saveMaterialEdit(id, payload, original);
    } catch (e) {
      setEditError(e.message);
    } finally {
      setEditSaving(false);
    }
  }

  // '일괄 변경'을 원하지 않으면: 수정은 취소하고, 대신 지금 쓰이고 있는 곳의 목록을 보여준다.
  // 이 목록은 설정 탭을 옮기거나 레시피·기록 화면에 갔다가 돌아와도 그대로 남아있어야 한다.
  function declineBulkChange() {
    const { originalName, impact } = pendingBulkConfirm;
    setPendingBulkConfirm(null);
    setEditingMaterial(null);
    setEditSaving(false);
    const view = { materialName: originalName, recipes: impact.recipes, productions: impact.productions, parentMaterials: impact.parentMaterials };
    materialImpactCache = view;
    setImpactView(view);
  }

  function closeImpactView() {
    materialImpactCache = null;
    setImpactView(null);
  }

  // 하위 항목 '기준값'(모든 레시피의 기본값). 여기서 바꾸면 레시피에서 따로 수정하지 않은 레시피에 반영된다.
  async function openBaseline(m) {
    setBaselineError('');
    const detail = await api.get(`/materials/${m.id}`);
    const rows = (detail.components || []).map((c) => ({ material_id: c.component_material_id, name: c.component_name, amount: c.amount, unit: fixedWeightUnit(c.unit) }));
    setBaselineEditing({ material: m, rows: rows.concat([{ material_id: '', name: '', amount: '', unit: 'kg' }]) });
  }

  function updateBaselineRow(idx, k, v) {
    setBaselineEditing((be) => {
      const rows = [...be.rows];
      const row = { ...rows[idx], [k]: v };
      if (k === 'name') {
        const match = list.find((x) => x.name.toLowerCase() === v.trim().toLowerCase());
        row.material_id = match ? match.id : '';
        row.unit = fixedWeightUnit(match?.unit);
      }
      rows[idx] = row;
      if (idx === rows.length - 1 && v) rows.push({ material_id: '', name: '', amount: '', unit: 'kg' });
      return { ...be, rows };
    });
  }

  function removeBaselineRow(idx) {
    setBaselineEditing((be) => {
      const rows = be.rows.filter((_, i) => i !== idx);
      return { ...be, rows: rows.length ? rows : [{ material_id: '', name: '', amount: '', unit: 'kg' }] };
    });
  }

  async function saveBaseline() {
    const rows = baselineEditing.rows.filter((r) => r.name.trim() && r.amount !== '');
    if (rows.some((r) => !r.material_id)) {
      const bad = rows.find((r) => !r.material_id);
      setBaselineError(`'${bad.name}'은(는) 등록된 원료가 아닙니다. 먼저 원료로 추가한 뒤 선택하세요.`);
      return;
    }
    setBaselineSaving(true);
    try {
      await api.put(`/materials/${baselineEditing.material.id}/components`, {
        components: rows.map((r) => ({ material_id: r.material_id, amount: Number(r.amount), unit: r.unit || 'kg' })),
      });
      setBaselineEditing(null);
    } catch (e) {
      setBaselineError(e.message);
    } finally {
      setBaselineSaving(false);
    }
  }

  async function doRemove() {
    const m = confirmTarget;
    setConfirmTarget(null);
    const res = await api.del(`/materials/${m.id}`);
    load();
    if (res.mode === 'deactivated') alert('이 원료는 레시피/생산기록에서 사용 중이라 삭제 대신 사용중지 처리했습니다. (사용 기록은 그대로 보존됩니다)');
  }

  const statusText = (id) => status[id] === 'error' ? '저장 실패' : status[id] === 'saving' ? '저장 중…' : status[id] === 'saved' ? '저장됨' : '';

  return (
    <div className="card">
      {error && <div className="error-text">{error}</div>}
      <p className="hint-text">원료 역할(Polyol/MDI 등)은 이 화면에서만 지정합니다. 생산기록·레시피 화면에는 여기서 저장한 값이 자동으로 표시되며, 거기서는 수정할 수 없습니다.</p>

      {impactView && (
        <div className="card" style={{ marginBottom: 16, borderColor: 'var(--primary)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div className="section-title" style={{ marginTop: 0 }}>'{impactView.materialName}' 수정을 취소했습니다 - 사용 중인 기록</div>
            <button className="btn-ghost" onClick={closeImpactView}>목록 닫기</button>
          </div>
          <p className="hint-text">원료 정보는 변경하지 않았습니다. 아래 레시피·생산기록에서 이 원료가 사용되고 있습니다. 눌러서 바로 확인·수정할 수 있습니다.</p>
          {impactView.recipes.length === 0 && impactView.productions.length === 0 && impactView.parentMaterials.length === 0 && (
            <p className="empty">사용 중인 기록이 없습니다.</p>
          )}
          {impactView.recipes.length > 0 && (
            <>
              <label>레시피 ({impactView.recipes.length}건)</label>
              {impactView.recipes.map((r) => (
                <div key={r.id} className="mat-card" style={{ cursor: 'pointer' }} onClick={() => navigate(`/recipes?open=${r.id}`)}>{r.name}</div>
              ))}
            </>
          )}
          {impactView.productions.length > 0 && (
            <>
              <label>생산기록 ({impactView.productions.length}건)</label>
              {impactView.productions.map((p) => (
                <div
                  key={p.id} className="mat-card" style={{ cursor: 'pointer' }}
                  onClick={() => navigate(`/records/${p.id}`, { state: { from: 'material-impact' } })}
                >
                  {p.production_date} · {p.product_type || '-'} · 시편 {p.specimen_no || p.lot || '-'}
                </div>
              ))}
            </>
          )}
          {impactView.parentMaterials.length > 0 && (
            <>
              <label>다른 원료의 하위 항목으로 쓰임 ({impactView.parentMaterials.length}건)</label>
              {impactView.parentMaterials.map((pm) => (
                <div key={pm.id} className="mat-card">{pm.name} — 레시피 화면에서 해당 원료의 [하위 항목]으로 조정하세요.</div>
              ))}
            </>
          )}
        </div>
      )}

      <datalist id="material-role-options">{ROLE_SUGGESTIONS.map((r) => <option key={r} value={r} />)}</datalist>
      <div className="grid grid-3">
        <div className="field"><label>원료명</label><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
        <div className="field"><label>코드</label><input value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} /></div>
        <div className="field"><label>단위</label><input value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} /></div>
        <div className="field"><label>역할</label><input list="material-role-options" value={form.default_role} onChange={(e) => setForm((f) => ({ ...f, default_role: e.target.value }))} /></div>
      </div>
      {can('materials', 'create') && <button className="btn-primary" onClick={add}>추가</button>}

      <div className="desktop-only-table">
        <table style={{ marginTop: 16 }}>
          <thead><tr><th>원료명</th><th>코드</th><th>단위</th><th>역할</th><th>상태</th><th></th></tr></thead>
          <tbody>
            {list.map((m) => (
              <tr key={m.id}>
                <td>{m.name}</td><td>{m.code}</td><td>{m.unit}</td>
                <td>
                  <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <input list="material-role-options" disabled={!can('materials', 'edit')} style={{ width: 100 }} value={draft[m.id] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [m.id]: e.target.value }))} />
                    {can('materials', 'edit') && <button className="btn-ghost" style={{ padding: '4px 8px', fontSize: 12 }} onClick={() => applyRole(m)}>적용</button>}
                    <span style={{ fontSize: 11, color: status[m.id] === 'error' ? 'var(--danger)' : 'var(--text-muted)' }}>{statusText(m.id)}</span>
                  </span>
                </td>
                <td><span className={`badge ${m.is_active ? 'badge-ok' : ''}`}>{m.is_active ? '사용' : '중지'}</span></td>
                <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {can('materials', 'edit') && <button className="btn-ghost" onClick={() => openEditMaterial(m)}>수정</button>}
                  {can('materials', 'edit') && <button className="btn-ghost" onClick={() => openBaseline(m)}>하위 기준값</button>}
                  {can('materials', 'edit') && <button className="btn-ghost" onClick={() => toggleActive(m)}>{m.is_active ? '중지' : '재사용'}</button>}
                  <PermissionButton pageKey="materials" action="delete" className="btn-danger" onClick={() => setConfirmTarget(m)}>삭제</PermissionButton>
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
            <div className="setting-card-row">
              <span>역할</span>
              <input list="material-role-options" disabled={!can('materials', 'edit')} style={{ width: 110 }} value={draft[m.id] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [m.id]: e.target.value }))} />
            </div>
            {status[m.id] && <div className="hint-text" style={{ color: status[m.id] === 'error' ? 'var(--danger)' : undefined }}>{statusText(m.id)}</div>}
            <div className="mat-card-actions">
              {can('materials', 'edit') && <button className="btn-ghost" onClick={() => applyRole(m)}>역할 적용</button>}
              {can('materials', 'edit') && <button className="btn-ghost" onClick={() => openEditMaterial(m)}>수정</button>}
              {can('materials', 'edit') && <button className="btn-ghost" onClick={() => toggleActive(m)}>{m.is_active ? '중지' : '재사용'}</button>}
              <PermissionButton pageKey="materials" action="delete" className="btn-danger" onClick={() => setConfirmTarget(m)}>삭제</PermissionButton>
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

      {editingMaterial && (
        <div className="modal-backdrop" onClick={() => setEditingMaterial(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <h2>원료 수정</h2>
            {editError && <div className="error-text">{editError}</div>}
            <div className="field"><label>원료명</label><input value={editingMaterial.name} onChange={(e) => setEditingMaterial((m) => ({ ...m, name: e.target.value }))} /></div>
            <div className="field"><label>코드</label><input value={editingMaterial.code} onChange={(e) => setEditingMaterial((m) => ({ ...m, code: e.target.value }))} /></div>
            <div className="field"><label>단위</label><input value={editingMaterial.unit} onChange={(e) => setEditingMaterial((m) => ({ ...m, unit: e.target.value }))} /></div>
            <p className="hint-text">레시피·생산기록에서 사용 중이면, 저장 전에 일괄 반영할지 확인합니다.</p>
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setEditingMaterial(null)} disabled={editSaving}>취소</button>
              <button className="btn-primary" onClick={submitMaterialEdit} disabled={editSaving}>{editSaving ? '확인 중…' : '저장'}</button>
            </div>
          </div>
        </div>
      )}

      {baselineEditing && (
        <div className="modal-backdrop" onClick={() => setBaselineEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>'{baselineEditing.material.name}' 하위 항목 기준값</h2>
            <p className="hint-text">
              여기서 바꾸면 기준값이 바뀌어, 레시피에서 따로 수정하지 않은 레시피에 반영됩니다. 레시피에서 바꾼 값은 그 레시피에만 남습니다.
              하위 원료는 이미 등록된 원료만 선택할 수 있습니다.
            </p>
            {baselineError && <div className="error-text">{baselineError}</div>}
            <datalist id="baseline-material-options">
              {list.filter((x) => x.id !== baselineEditing.material.id).map((x) => <option key={x.id} value={x.name} />)}
            </datalist>
            {baselineEditing.rows.map((r, idx) => (
              <div className="material-row" key={idx}>
                <input list="baseline-material-options" placeholder="하위 원료명" aria-label={`하위 원료명 ${idx + 1}`} value={r.name} onChange={(e) => updateBaselineRow(idx, 'name', e.target.value)} />
                <input type="number" step={WEIGHT_STEP} placeholder="투입량" aria-label={`하위 투입량 ${idx + 1}`} value={r.amount} onChange={(e) => updateBaselineRow(idx, 'amount', e.target.value)} />
                {isNonMassUnit(r.unit) ? (
                  <span style={{ fontSize: 12, color: 'var(--danger)', minWidth: 60 }}>{r.unit} ⚠</span>
                ) : (
                  <span style={{ fontSize: 13, color: 'var(--text-muted)', minWidth: 30 }}>kg</span>
                )}
                <button className="btn-danger" onClick={() => removeBaselineRow(idx)}>x</button>
              </div>
            ))}
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setBaselineEditing(null)} disabled={baselineSaving}>닫기</button>
              <button className="btn-primary" onClick={saveBaseline} disabled={baselineSaving}>{baselineSaving ? '저장 중…' : '저장'}</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!pendingBulkConfirm}
        title="원료 정보 변경 확인"
        message={
          pendingBulkConfirm
            ? `'${pendingBulkConfirm.originalName}' 원료는 레시피 ${pendingBulkConfirm.impact.recipes.length}건, 생산기록 ${pendingBulkConfirm.impact.productions.length}건에서 사용 중입니다. 지금 수정하면 해당 레시피·생산기록에도 즉시 반영됩니다(과거 기록의 표시 내용이 함께 바뀝니다). 일괄 변경하시겠습니까? '변경하지 않음'을 선택하면 수정하지 않고 사용 중인 레시피·생산기록 목록을 보여드립니다.`
            : ''
        }
        continueLabel="변경하지 않음"
        discardLabel="일괄 변경"
        onContinue={declineBulkChange}
        onDiscard={confirmBulkChange}
      />
    </div>
  );
}

function QualityItemsPanel({ can }) {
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
    await api.put(`/settings/quality-items/${item.id}`, { label: item.label, unit: item.unit, data_type: item.data_type, is_active: item.is_active ? 0 : 1, min_value: item.min_value, max_value: item.max_value, is_required: item.is_required });
    load();
  }

  // '필수' 항목은 값이 비어있으면 품질검사 화면에서 자동 합격 판정안을 내지 않는다(미완료 처리).
  // 값이 있는데 승인 규격만 없으면 막지 않고, 범위 판정은 참고로만 안내한다.
  async function toggleRequired(item) {
    await api.put(`/settings/quality-items/${item.id}`, { label: item.label, unit: item.unit, data_type: item.data_type, is_active: item.is_active, min_value: item.min_value, max_value: item.max_value, is_required: item.is_required ? 0 : 1 });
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
            <option value="issue_check">이상유무(미확인/이상없음/이상있음)</option>
          </select>
        </div>
      </div>
      {can('settings.quality_items', 'create') && <button className="btn-primary" onClick={add}>추가</button>}
      <p className="hint-text">'필수'로 지정한 숫자 항목은 값이 비어있거나 허용범위(규격)가 없으면 품질검사 화면에서 합격 판정안을 자동으로 제안하지 않습니다(검사자가 직접 판정).</p>

      <div className="desktop-only-table">
        <table style={{ marginTop: 16 }}>
          <thead><tr><th>항목명</th><th>단위</th><th>유형</th><th>허용범위</th><th>필수</th><th>사용</th><th>상태</th></tr></thead>
          <tbody>
            {list.map((i) => (
              <tr key={i.id}>
                <td>{i.label}</td><td>{i.unit}</td><td>{i.data_type}</td>
                <td>
                  {i.data_type === 'number' ? (
                    <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                      <input type="number" step="any" disabled={!can('settings.quality_items', 'edit')} style={{ width: 70 }} value={draft[i.id]?.min_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [i.id]: { ...d[i.id], min_value: e.target.value } }))} />
                      ~
                      <input type="number" step="any" disabled={!can('settings.quality_items', 'edit')} style={{ width: 70 }} value={draft[i.id]?.max_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [i.id]: { ...d[i.id], max_value: e.target.value } }))} />
                      {can('settings.quality_items', 'edit') && <button className="btn-ghost" style={{ padding: '4px 8px', fontSize: 12 }} onClick={() => applyRange(i)}>적용</button>}
                    </span>
                  ) : ''}
                </td>
                <td>{i.data_type === 'number' && <input type="checkbox" disabled={!can('settings.quality_items', 'edit')} checked={!!i.is_required} onChange={() => toggleRequired(i)} />}</td>
                <td><span className={`badge ${i.is_active ? 'badge-ok' : ''}`}>{i.is_active ? '사용' : '중지'}</span></td>
                <td style={{ fontSize: 12, color: status[i.id] === 'error' ? 'var(--danger)' : 'var(--text-muted)' }}>
                  {statusText(i.id)}
                  {can('settings.quality_items', 'edit') && <button className="btn-ghost" style={{ marginLeft: 6, padding: '4px 8px', fontSize: 12 }} onClick={() => toggleActive(i)}>{i.is_active ? '중지' : '재사용'}</button>}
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
              <>
                <div className="setting-card-row">
                  <span>허용범위</span>
                  <span style={{ display: 'flex', gap: 4 }}>
                    <input type="number" step="any" disabled={!can('settings.quality_items', 'edit')} style={{ width: 70 }} value={draft[i.id]?.min_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [i.id]: { ...d[i.id], min_value: e.target.value } }))} />
                    ~
                    <input type="number" step="any" disabled={!can('settings.quality_items', 'edit')} style={{ width: 70 }} value={draft[i.id]?.max_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [i.id]: { ...d[i.id], max_value: e.target.value } }))} />
                  </span>
                </div>
                <div className="setting-card-row">
                  <span>필수</span>
                  <input type="checkbox" disabled={!can('settings.quality_items', 'edit')} checked={!!i.is_required} onChange={() => toggleRequired(i)} />
                </div>
              </>
            )}
            {status[i.id] && <div className="hint-text" style={{ color: status[i.id] === 'error' ? 'var(--danger)' : undefined }}>{statusText(i.id)}</div>}
            <div className="mat-card-actions">
              {i.data_type === 'number' && can('settings.quality_items', 'edit') && <button className="btn-ghost" onClick={() => applyRange(i)}>적용</button>}
              {can('settings.quality_items', 'edit') && <button className="btn-ghost" onClick={() => toggleActive(i)}>{i.is_active ? '중지' : '재사용'}</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SimilarityPanel({ can }) {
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
                  <input type="number" step="0.1" disabled={!can('settings.similarity', 'edit')} value={draft[s.id]?.weight ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], weight: e.target.value } }))} />
                </td>
                <td>
                  <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <input type="number" step="any" disabled={!can('settings.similarity', 'edit')} style={{ width: 70 }} value={draft[s.id]?.min_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], min_value: e.target.value } }))} />
                    ~
                    <input type="number" step="any" disabled={!can('settings.similarity', 'edit')} style={{ width: 70 }} value={draft[s.id]?.max_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], max_value: e.target.value } }))} />
                    {can('settings.similarity', 'edit') && <button className="btn-ghost" style={{ padding: '4px 8px', fontSize: 12 }} onClick={() => applyRow(s)}>적용</button>}
                  </span>
                </td>
                <td><input type="checkbox" disabled={!can('settings.similarity', 'edit')} checked={!!s.is_enabled} onChange={() => toggleEnabled(s)} /></td>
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
                <input type="checkbox" disabled={!can('settings.similarity', 'edit')} checked={!!s.is_enabled} onChange={() => toggleEnabled(s)} /> 사용
              </label>
            </div>
            <div className="setting-card-row">
              <span>중요도</span>
              <input type="number" step="0.1" disabled={!can('settings.similarity', 'edit')} style={{ width: 70 }} value={draft[s.id]?.weight ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], weight: e.target.value } }))} />
            </div>
            <div className="setting-card-row">
              <span>허용범위</span>
              <span style={{ display: 'flex', gap: 4 }}>
                <input type="number" step="any" disabled={!can('settings.similarity', 'edit')} style={{ width: 64 }} value={draft[s.id]?.min_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], min_value: e.target.value } }))} />
                ~
                <input type="number" step="any" disabled={!can('settings.similarity', 'edit')} style={{ width: 64 }} value={draft[s.id]?.max_value ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.id]: { ...d[s.id], max_value: e.target.value } }))} />
              </span>
            </div>
            {status[s.id] && <div className="hint-text" style={{ color: status[s.id] === 'error' ? 'var(--danger)' : undefined }}>{statusText(s.id)}</div>}
            <div className="mat-card-actions">
              {can('settings.similarity', 'edit') && <button className="btn-ghost" onClick={() => applyRow(s)}>적용</button>}
            </div>
          </div>
        ))}
      </div>

      {can('settings.similarity', 'create') && (
        <>
          <label style={{ marginTop: 16, display: 'block' }}>새 변수 추가</label>
          <div className="grid grid-3">
            <div className="field"><label>키 (영문, 내부 식별자)</label><input value={form.variable_key} onChange={(e) => setForm((f) => ({ ...f, variable_key: e.target.value }))} placeholder="예: mold_pressure" /></div>
            <div className="field"><label>변수명</label><input value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} /></div>
            <div className="field"><label>단위</label><input value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} /></div>
            <div className="field"><label>최소값</label><input type="number" step="any" value={form.min_value} onChange={(e) => setForm((f) => ({ ...f, min_value: e.target.value }))} /></div>
            <div className="field"><label>최대값</label><input type="number" step="any" value={form.max_value} onChange={(e) => setForm((f) => ({ ...f, max_value: e.target.value }))} /></div>
          </div>
          <button className="btn-primary" onClick={add}>추가</button>
        </>
      )}
    </div>
  );
}

function DefectTypesPanel({ can }) {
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
      {can('settings.defect_types', 'create') && (
        <div className="field" style={{ maxWidth: 300 }}>
          <label>불량유형명</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input value={label} onChange={(e) => setLabel(e.target.value)} />
            <button className="btn-primary" onClick={add}>추가</button>
          </div>
        </div>
      )}
      <div className="desktop-only-table">
        <table style={{ marginTop: 16 }}>
          <thead><tr><th>불량유형</th><th>상태</th><th></th></tr></thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id}>
                <td>{t.label}</td>
                <td><span className={`badge ${t.is_active ? 'badge-ok' : ''}`}>{t.is_active ? '사용' : '중지'}</span></td>
                <td>{can('settings.defect_types', 'edit') && <button className="btn-ghost" onClick={() => toggleActive(t)}>{t.is_active ? '중지' : '재사용'}</button>}</td>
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
              {can('settings.defect_types', 'edit') && <button className="btn-ghost" onClick={() => toggleActive(t)}>{t.is_active ? '중지' : '재사용'}</button>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function FoamSizePanel({ can }) {
  const [sizes, setSizes] = useState([]);
  const [draft, setDraft] = useState({}); // size -> { width_cm, depth_cm } 편집 초안(적용 전까지 서버로 안 보냄)
  const [status, setStatus] = useState({});
  const [rowError, setRowError] = useState({});
  const [corrections, setCorrections] = useState([]);
  const [corrForm, setCorrForm] = useState({ product_type: '', size: 'S', factor: '', measured_at: '', note: '' });
  const [corrError, setCorrError] = useState('');

  function loadSizes() {
    api.get('/settings/foam-sizes').then((rows) => {
      setSizes(rows);
      setDraft(Object.fromEntries(rows.map((r) => [r.size, { width_cm: r.width_cm ?? '', depth_cm: r.depth_cm ?? '' }])));
    }).catch(() => {});
  }
  function loadCorrections() { api.get('/settings/foam-correction').then(setCorrections).catch(() => {}); }
  useEffect(() => { loadSizes(); loadCorrections(); }, []);

  async function applySize(size) {
    const d = draft[size];
    const err = validatePositive(d.width_cm, '가로') || validatePositive(d.depth_cm, '세로');
    if (err) { setStatus((s) => ({ ...s, [size]: 'error' })); setRowError((s) => ({ ...s, [size]: err })); return; }
    setStatus((s) => ({ ...s, [size]: 'saving' }));
    try {
      await api.put(`/settings/foam-sizes/${size}`, { width_cm: Number(d.width_cm), depth_cm: Number(d.depth_cm) });
      setStatus((s) => ({ ...s, [size]: 'saved' }));
      setRowError((s) => ({ ...s, [size]: '' }));
      loadSizes();
    } catch (e) {
      setStatus((s) => ({ ...s, [size]: 'error' }));
      setRowError((s) => ({ ...s, [size]: e.message }));
    }
  }

  async function addCorrection() {
    const product_type = corrForm.product_type.trim();
    if (!product_type) { setCorrError('제품구분을 입력하세요.'); return; }
    const err = validatePositive(corrForm.factor, '보정계수');
    if (err) { setCorrError(err); return; }
    try {
      await api.post('/settings/foam-correction', {
        product_type, size: corrForm.size, factor: Number(corrForm.factor),
        measured_at: corrForm.measured_at || null, note: corrForm.note || null,
      });
      setCorrForm({ product_type: '', size: 'S', factor: '', measured_at: '', note: '' });
      setCorrError('');
      loadCorrections();
    } catch (e) { setCorrError(e.message); }
  }

  async function removeCorrection(id) {
    await api.del(`/settings/foam-correction/${id}`);
    loadCorrections();
  }

  const statusText = (size) => status[size] === 'error' ? (rowError[size] || '저장 실패') : status[size] === 'saving' ? '저장 중…' : status[size] === 'saved' ? '저장됨' : '';

  return (
    <div className="card">
      <p className="hint-text">
        사이즈별 실제 발포 바닥 치수(cm)입니다. 기본 배합(목표 총량)은 K/KK 공통이지만, 높이 보정은 K·KK의
        바닥 면적이 서로 달라 치수·보정계수를 각각 따로 등록합니다. [블럭 배합 계산 &gt; 높이 보정하기]가 이 설정을
        조회해 계산하며, 치수를 바꿔도 기존 레시피·발포기록·계산 이력은 바뀌지 않습니다.
      </p>
      <div className="desktop-only-table">
        <table>
          <thead><tr><th>사이즈</th><th>가로(cm)</th><th>세로(cm)</th><th>상태</th></tr></thead>
          <tbody>
            {sizes.map((s) => (
              <tr key={s.size}>
                <td>{s.size}</td>
                <td><input type="number" step="any" disabled={!can('settings.foam_size', 'edit')} style={{ width: 80 }} value={draft[s.size]?.width_cm ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.size]: { ...d[s.size], width_cm: e.target.value } }))} /></td>
                <td><input type="number" step="any" disabled={!can('settings.foam_size', 'edit')} style={{ width: 80 }} value={draft[s.size]?.depth_cm ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.size]: { ...d[s.size], depth_cm: e.target.value } }))} /></td>
                <td style={{ fontSize: 12, color: status[s.size] === 'error' ? 'var(--danger)' : 'var(--text-muted)' }}>
                  {statusText(s.size)}
                  {can('settings.foam_size', 'edit') && <button className="btn-ghost" style={{ marginLeft: 6, padding: '4px 8px', fontSize: 12 }} onClick={() => applySize(s.size)}>적용</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="setting-cards">
        {sizes.map((s) => (
          <div className="setting-card" key={s.size}>
            <div className="setting-card-title"><span>{s.size}</span></div>
            <div className="setting-card-row"><span>가로(cm)</span><input type="number" step="any" disabled={!can('settings.foam_size', 'edit')} style={{ width: 80 }} value={draft[s.size]?.width_cm ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.size]: { ...d[s.size], width_cm: e.target.value } }))} /></div>
            <div className="setting-card-row"><span>세로(cm)</span><input type="number" step="any" disabled={!can('settings.foam_size', 'edit')} style={{ width: 80 }} value={draft[s.size]?.depth_cm ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [s.size]: { ...d[s.size], depth_cm: e.target.value } }))} /></div>
            {status[s.size] && <div className="hint-text" style={{ color: status[s.size] === 'error' ? 'var(--danger)' : undefined }}>{statusText(s.size)}</div>}
            {can('settings.foam_size', 'edit') && <div className="mat-card-actions"><button className="btn-ghost" onClick={() => applySize(s.size)}>적용</button></div>}
          </div>
        ))}
      </div>

      <div className="section-title">제품·사이즈별 보정계수</div>
      <p className="hint-text" style={{ marginTop: -4 }}>등록하지 않으면 계수 1(이론 추정값)이 적용됩니다. 측정일·메모는 선택 입력입니다.</p>
      {corrError && <div className="error-text">{corrError}</div>}
      <div className="desktop-only-table">
        <table>
          <thead><tr><th>제품구분</th><th>사이즈</th><th>보정계수</th><th>측정일</th><th>메모</th><th></th></tr></thead>
          <tbody>
            {corrections.map((c) => (
              <tr key={c.id}>
                <td>{c.product_type}</td><td>{c.size}</td><td>{c.factor}</td><td>{c.measured_at || '-'}</td><td>{c.note || '-'}</td>
                <td><PermissionButton pageKey="settings.foam_size" action="delete" className="btn-danger" onClick={() => removeCorrection(c.id)}>삭제</PermissionButton></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="setting-cards">
        {corrections.map((c) => (
          <div className="setting-card" key={c.id}>
            <div className="setting-card-title"><span>{c.product_type} · {c.size}</span></div>
            <div className="setting-card-row"><span>보정계수</span><span>{c.factor}</span></div>
            <div className="setting-card-row"><span>측정일</span><span>{c.measured_at || '-'}</span></div>
            <div className="setting-card-row"><span>메모</span><span>{c.note || '-'}</span></div>
            <div className="mat-card-actions"><PermissionButton pageKey="settings.foam_size" action="delete" className="btn-danger" onClick={() => removeCorrection(c.id)}>삭제</PermissionButton></div>
          </div>
        ))}
      </div>

      {can('settings.foam_size', 'edit') && (
        <>
          <label style={{ marginTop: 16, display: 'block' }}>보정계수 추가/수정 (같은 제품구분·사이즈로 저장하면 덮어씁니다)</label>
          <div className="grid grid-3">
            <div className="field"><label>제품구분</label><input value={corrForm.product_type} onChange={(e) => setCorrForm((f) => ({ ...f, product_type: e.target.value }))} /></div>
            <div className="field">
              <label>사이즈</label>
              <select value={corrForm.size} onChange={(e) => setCorrForm((f) => ({ ...f, size: e.target.value }))}>
                {sizes.map((s) => <option key={s.size} value={s.size}>{s.size}</option>)}
              </select>
            </div>
            <div className="field"><label>보정계수</label><input type="number" step="any" value={corrForm.factor} onChange={(e) => setCorrForm((f) => ({ ...f, factor: e.target.value }))} /></div>
            <div className="field"><label>측정일</label><input type="date" value={corrForm.measured_at} onChange={(e) => setCorrForm((f) => ({ ...f, measured_at: e.target.value }))} /></div>
            <div className="field" style={{ gridColumn: '1 / -1' }}><label>메모</label><input value={corrForm.note} onChange={(e) => setCorrForm((f) => ({ ...f, note: e.target.value }))} /></div>
          </div>
          <button className="btn-primary" onClick={addCorrection}>저장</button>
        </>
      )}
    </div>
  );
}

function QualitySpecsPanel({ can }) {
  const [items, setItems] = useState([]); // 숫자형 품질검사 항목(밀도·경도 등) - 여기서 제품별 규격을 등록할 대상
  const [specs, setSpecs] = useState([]);
  const [form, setForm] = useState({ product_type: '', item_key: 'density', min_value: '', max_value: '' });
  const [error, setError] = useState('');

  function loadItems() { api.get('/settings/quality-items').then((rows) => setItems(rows.filter((r) => r.data_type === 'number'))).catch(() => {}); }
  function loadSpecs() { api.get('/settings/quality-specs').then(setSpecs).catch(() => {}); }
  useEffect(() => { loadItems(); loadSpecs(); }, []);

  const itemLabel = (key) => items.find((i) => i.key === key)?.label || key;

  async function addSpec() {
    const product_type = form.product_type.trim();
    if (!product_type) { setError('제품구분을 입력하세요.'); return; }
    const err = validateNumber(form.min_value, { label: '최소값' }) || validateNumber(form.max_value, { label: '최대값' })
      || (form.min_value === '' && form.max_value === '' ? '최소값·최대값 중 하나는 입력하세요.' : null)
      || (form.min_value !== '' && form.max_value !== '' && Number(form.min_value) > Number(form.max_value) ? '최소값이 최대값보다 클 수 없습니다.' : null);
    if (err) { setError(err); return; }
    try {
      await api.post('/settings/quality-specs', {
        product_type, item_key: form.item_key,
        min_value: form.min_value === '' ? null : Number(form.min_value), max_value: form.max_value === '' ? null : Number(form.max_value),
      });
      setForm({ product_type: '', item_key: 'density', min_value: '', max_value: '' });
      setError('');
      loadSpecs();
    } catch (e) { setError(e.message); }
  }

  async function removeSpec(id) {
    await api.del(`/settings/quality-specs/${id}`);
    loadSpecs();
  }

  return (
    <div className="card">
      <p className="hint-text">
        밀도·경도 등 숫자 검사항목의 '입력 허용범위'(품질검사 항목 설정)와는 별개로, 여기서 등록한 제품별 승인 규격이
        범위 기반 합불 판정에 쓰입니다. 등록되지 않은 제품·항목은 범위로 자동 판정하지 못하지만, 필수 항목에 값만
        입력되어 있으면 검사자가 그 값으로 직접 합격을 줄 수 있습니다(완료 처리).
      </p>
      {error && <div className="error-text">{error}</div>}
      <div className="desktop-only-table">
        <table>
          <thead><tr><th>제품구분</th><th>항목</th><th>승인 규격</th><th></th></tr></thead>
          <tbody>
            {specs.map((s) => (
              <tr key={s.id}>
                <td>{s.product_type}</td><td>{itemLabel(s.item_key)}</td>
                <td>{s.min_value ?? '-'} ~ {s.max_value ?? '-'}</td>
                <td><PermissionButton pageKey="settings.quality_specs" action="delete" className="btn-danger" onClick={() => removeSpec(s.id)}>삭제</PermissionButton></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="setting-cards">
        {specs.map((s) => (
          <div className="setting-card" key={s.id}>
            <div className="setting-card-title"><span>{s.product_type} · {itemLabel(s.item_key)}</span></div>
            <div className="setting-card-row"><span>승인 규격</span><span>{s.min_value ?? '-'} ~ {s.max_value ?? '-'}</span></div>
            <div className="mat-card-actions"><PermissionButton pageKey="settings.quality_specs" action="delete" className="btn-danger" onClick={() => removeSpec(s.id)}>삭제</PermissionButton></div>
          </div>
        ))}
      </div>

      {can('settings.quality_specs', 'edit') && (
        <>
          <label style={{ marginTop: 16, display: 'block' }}>승인 규격 추가/수정 (같은 제품구분·항목으로 저장하면 덮어씁니다)</label>
          <div className="grid grid-3">
            <div className="field"><label>제품구분</label><input value={form.product_type} onChange={(e) => setForm((f) => ({ ...f, product_type: e.target.value }))} /></div>
            <div className="field">
              <label>항목</label>
              <select value={form.item_key} onChange={(e) => setForm((f) => ({ ...f, item_key: e.target.value }))}>
                {items.map((i) => <option key={i.key} value={i.key}>{i.label}</option>)}
              </select>
            </div>
            <div className="field"><label>최소값</label><input type="number" step="any" value={form.min_value} onChange={(e) => setForm((f) => ({ ...f, min_value: e.target.value }))} /></div>
            <div className="field"><label>최대값</label><input type="number" step="any" value={form.max_value} onChange={(e) => setForm((f) => ({ ...f, max_value: e.target.value }))} /></div>
          </div>
          <button className="btn-primary" onClick={addSpec}>저장</button>
        </>
      )}
    </div>
  );
}

// [배합표] 레시피 ↔ 기본 위치(제품/계절) 매핑 - 이름 문자열로 추정하지 않고 여기서 명시적으로 등록한 것만
// [블럭 배합 계산] 확정 후 '기본 위치 제안'에 쓰인다. 레시피 하나는 위치 하나에만 매핑된다(재등록 시 덮어씀).
function RecipeBoardMappingPanel({ can }) {
  const [recipes, setRecipes] = useState([]);
  const [mappings, setMappings] = useState([]);
  const [form, setForm] = useState({ recipe_id: '', product_key: BOARD_PRODUCTS[0], season: BOARD_SEASONS[0] });
  const [error, setError] = useState('');

  function loadRecipes() { api.get('/recipes').then(setRecipes).catch(() => {}); }
  function loadMappings() { api.get('/settings/recipe-board-mapping').then(setMappings).catch(() => {}); }
  useEffect(() => { loadRecipes(); loadMappings(); }, []);

  async function addMapping() {
    if (!form.recipe_id) { setError('레시피를 선택하세요.'); return; }
    try {
      await api.post('/settings/recipe-board-mapping', form);
      setForm((f) => ({ ...f, recipe_id: '' }));
      setError('');
      loadMappings();
    } catch (e) { setError(e.message); }
  }

  async function removeMapping(id) {
    await api.del(`/settings/recipe-board-mapping/${id}`);
    loadMappings();
  }

  return (
    <div className="card">
      <p className="hint-text">
        여기서 등록한 레시피 → 제품·계절 매핑만 [블럭 배합 계산] 확정 후 "기본 위치 제안"에 쓰입니다. 등록되지 않은
        레시피는 이름으로 추정하지 않고 위치를 직접 선택하도록 안내합니다.
      </p>
      {error && <div className="error-text">{error}</div>}
      <div className="desktop-only-table">
        <table>
          <thead><tr><th>레시피</th><th>제품(행)</th><th>계절(열)</th><th></th></tr></thead>
          <tbody>
            {mappings.map((m) => (
              <tr key={m.id}>
                <td>{m.recipe_name}</td><td>{m.product_key}</td><td>{m.season}</td>
                <td><PermissionButton pageKey="settings.board_mapping" action="delete" className="btn-danger" onClick={() => removeMapping(m.id)}>삭제</PermissionButton></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="setting-cards">
        {mappings.map((m) => (
          <div className="setting-card" key={m.id}>
            <div className="setting-card-title"><span>{m.recipe_name}</span></div>
            <div className="setting-card-row"><span>위치</span><span>{m.product_key} · {m.season}</span></div>
            <div className="mat-card-actions"><PermissionButton pageKey="settings.board_mapping" action="delete" className="btn-danger" onClick={() => removeMapping(m.id)}>삭제</PermissionButton></div>
          </div>
        ))}
      </div>

      {can('settings.board_mapping', 'edit') && (
        <>
          <label style={{ marginTop: 16, display: 'block' }}>매핑 추가/수정 (같은 레시피로 다시 저장하면 위치를 덮어씁니다)</label>
          <div className="grid grid-3">
            <div className="field">
              <label>레시피</label>
              <select value={form.recipe_id} onChange={(e) => setForm((f) => ({ ...f, recipe_id: e.target.value }))}>
                <option value="">선택하세요</option>
                {recipes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>제품(행)</label>
              <select value={form.product_key} onChange={(e) => setForm((f) => ({ ...f, product_key: e.target.value }))}>
                {BOARD_PRODUCTS.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div className="field">
              <label>계절(열)</label>
              <select value={form.season} onChange={(e) => setForm((f) => ({ ...f, season: e.target.value }))}>
                {BOARD_SEASONS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
          <button className="btn-primary" onClick={addMapping}>저장</button>
        </>
      )}
    </div>
  );
}

// [온습도 조회 장소] - 관리자 설정 전용. 여기서만 좌표/Plus Code를 그대로 보여준다(다른 화면·API는 좌표를
// 절대 포함하지 않는다). 이전 값의 이력은 따로 두지 않고 저장할 때마다 덮어쓴다.
function WeatherLocationPanel({ can }) {
  const [form, setForm] = useState({ name: '', input_type: 'latlon', plus_code: '', latitude: '', longitude: '', timezone: 'Asia/Seoul' });
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  function load() {
    setLoading(true);
    api.get('/settings/weather-location').then((row) => {
      setConfigured(!!row.configured);
      if (row.configured || row.name || row.plus_code) {
        setForm({
          name: row.name || '', input_type: row.input_type || 'latlon',
          plus_code: row.plus_code || '', latitude: row.latitude ?? '', longitude: row.longitude ?? '',
          timezone: row.timezone || 'Asia/Seoul',
        });
      }
    }).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }
  useEffect(load, []);

  async function save() {
    setError('');
    setSaved(false);
    setSaving(true);
    try {
      await api.put('/settings/weather-location', form);
      setSaved(true);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function unset() {
    setSaving(true);
    try {
      await api.del('/settings/weather-location');
      setForm({ name: '', input_type: 'latlon', plus_code: '', latitude: '', longitude: '', timezone: 'Asia/Seoul' });
      setSaved(false);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="card"><p className="empty">불러오는 중…</p></div>;

  return (
    <div className="card">
      <p className="hint-text">
        여기서 등록한 장소(좌표)를 기준으로 생산기록 화면이 발포 시각의 외부 기온·습도 참고값을 자동으로 조회합니다.
        미설정 상태면 자동 조회 없이 현장에서 직접 입력합니다. 이 설정 화면에서만 정확한 위치가 보이며, 다른 화면·API
        응답·생산기록·로그에는 좌표가 남지 않습니다. <strong>입력한 좌표는 날씨 조회 시 날씨 제공자(Open-Meteo)에게 전달됩니다.</strong>
      </p>
      {!configured && <p className="hint-text" style={{ color: 'var(--danger)' }}>아직 장소가 설정되지 않았습니다. 설정 전까지 생산기록에서는 자동 조회 없이 직접 입력합니다.</p>}
      {error && <div className="error-text">{error}</div>}
      {saved && !error && <p className="hint-text" style={{ color: 'var(--ok)' }}>저장되었습니다.</p>}

      <div className="field"><label>장소명(관리용 메모)</label><input disabled={!can('settings.weather_location', 'edit')} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="예: 공장" /></div>

      <div className="toolbar" style={{ marginBottom: 8 }}>
        <button className={`btn-ghost${form.input_type === 'latlon' ? ' active' : ''}`} onClick={() => setForm((f) => ({ ...f, input_type: 'latlon' }))}>위도·경도로 입력</button>
        <button className={`btn-ghost${form.input_type === 'plus_code' ? ' active' : ''}`} onClick={() => setForm((f) => ({ ...f, input_type: 'plus_code' }))}>Plus Code로 입력</button>
      </div>

      {form.input_type === 'plus_code' ? (
        <div className="field">
          <label>Plus Code (전체 코드, 예: 8Q7XJQ8X+2V)</label>
          <input disabled={!can('settings.weather_location', 'edit')} value={form.plus_code} onChange={(e) => setForm((f) => ({ ...f, plus_code: e.target.value }))} placeholder="축약형(지역 접두부 없는 코드)은 지원하지 않습니다" />
        </div>
      ) : (
        <div className="grid grid-2">
          <div className="field"><label>위도</label><input type="number" step="any" disabled={!can('settings.weather_location', 'edit')} value={form.latitude} onChange={(e) => setForm((f) => ({ ...f, latitude: e.target.value }))} /></div>
          <div className="field"><label>경도</label><input type="number" step="any" disabled={!can('settings.weather_location', 'edit')} value={form.longitude} onChange={(e) => setForm((f) => ({ ...f, longitude: e.target.value }))} /></div>
        </div>
      )}

      <div className="field">
        <label>시간대</label>
        <input disabled={!can('settings.weather_location', 'edit')} value={form.timezone} onChange={(e) => setForm((f) => ({ ...f, timezone: e.target.value }))} placeholder="Asia/Seoul" />
        <p className="hint-text" style={{ marginTop: 2 }}>발포 시각을 이 시간대 기준으로 해석해 날씨를 조회합니다. 기본값 Asia/Seoul.</p>
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        {can('settings.weather_location', 'edit') && <button className="btn-primary" onClick={save} disabled={saving}>{saving ? '저장 중…' : '저장'}</button>}
        {configured && <PermissionButton pageKey="settings.weather_location" action="delete" className="btn-ghost" onClick={unset} disabled={saving}>미설정으로 되돌리기</PermissionButton>}
      </div>
    </div>
  );
}

// [로그인 화면 메시지] - 비인증 상태인 로그인 화면이 직접 조회하는 /auth/login-message(공개)와는
// 별개로, 여기는 관리용 조회/저장(/settings/login-message, 권한 필요)을 쓴다.
function LoginMessagePanel({ can }) {
  const [form, setForm] = useState({ message: '', enabled: false });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  function load() {
    setLoading(true);
    api.get('/settings/login-message').then(setForm).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }
  useEffect(load, []);

  async function save() {
    setError('');
    setSaved(false);
    setSaving(true);
    try {
      await api.put('/settings/login-message', form);
      setSaved(true);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="card"><p className="empty">불러오는 중…</p></div>;

  return (
    <div className="card">
      <p className="hint-text">로그인하기 전 화면에 안내 문구를 보여줍니다(점검 공지, 임시 안내 등). 로그인 여부와 무관하게 누구나 볼 수 있습니다.</p>
      {error && <div className="error-text">{error}</div>}
      {saved && !error && <p className="hint-text" style={{ color: 'var(--ok)' }}>저장되었습니다.</p>}
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '8px 0' }}>
        <input type="checkbox" disabled={!can('settings.login_message', 'edit')} checked={form.enabled} onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))} /> 로그인 화면에 표시
      </label>
      <div className="field">
        <label>메시지</label>
        <textarea rows={4} disabled={!can('settings.login_message', 'edit')} value={form.message} onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))} placeholder="예: 11/10(화) 02:00~03:00 정기 점검으로 접속이 일시 중단됩니다." />
      </div>
      {can('settings.login_message', 'edit') && <button className="btn-primary" onClick={save} disabled={saving}>{saving ? '저장 중…' : '저장'}</button>}
    </div>
  );
}

const ACTION_LABELS = { view: '열람', create: '기록', edit: '수정', delete: '삭제', purge: '최종삭제' };
function pageLabel(pageKey) {
  return PAGE_KEYS.find((p) => p.key === pageKey)?.label || pageKey;
}

const DEFAULT_DURATION = { mode: 'permanent', durationType: 'hours', hours: '24', days: '1', customDate: '', customTime: '' };

// 임시 권한 입력값(위 DEFAULT_DURATION 모양)에서 실제 만료 시각(UTC ISO)을 계산한다. mode가 'permanent'면
// expiresAt은 null(= 상시). 과거 시각·0 이하 기간은 여기서 막는다(서버도 같은 검증을 다시 한다).
function computeExpiresAt(v) {
  if (v.mode !== 'temporary') return { expiresAt: null, error: null };
  if (v.durationType === 'hours') {
    const n = Number(v.hours);
    if (!Number.isFinite(n) || n <= 0) return { expiresAt: null, error: '시간은 0보다 큰 값을 입력하세요.' };
    return { expiresAt: new Date(Date.now() + n * 3600000).toISOString(), error: null };
  }
  if (v.durationType === 'days') {
    const n = Number(v.days);
    if (!Number.isFinite(n) || n <= 0) return { expiresAt: null, error: '일수는 0보다 큰 값을 입력하세요.' };
    return { expiresAt: new Date(Date.now() + n * 86400000).toISOString(), error: null };
  }
  if (!v.customDate || !v.customTime) return { expiresAt: null, error: '종료 날짜와 시각을 입력하세요.' };
  const iso = kstLocalToUtcIso(v.customDate, v.customTime);
  if (iso <= new Date().toISOString()) return { expiresAt: null, error: '종료 시각은 현재보다 이후여야 합니다.' };
  return { expiresAt: iso, error: null };
}

// 상시/임시 선택 + 임시일 때 기한 입력(N시간/N일/종료 날짜·시각 직접 지정, 한국시간 기준) - 권한 신청
// 수락·임시 권한 부여 양쪽에서 재사용한다. showModeToggle=false면 상시 선택지를 숨기고 임시로 고정한다
// (이미 '임시 권한' 전용 입구로 들어온 경우).
function DurationPicker({ value: v, onChange, showModeToggle = true }) {
  function set(patch) { onChange({ ...v, ...patch }); }
  return (
    <div className="field">
      {showModeToggle && (
        <div style={{ display: 'flex', gap: 16, marginBottom: 8 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <input type="radio" name="grant-mode" checked={v.mode === 'permanent'} onChange={() => set({ mode: 'permanent' })} /> 상시
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <input type="radio" name="grant-mode" checked={v.mode === 'temporary'} onChange={() => set({ mode: 'temporary' })} /> 임시
          </label>
        </div>
      )}
      {v.mode === 'temporary' && (
        <div>
          <div style={{ display: 'flex', gap: 16, marginBottom: 8, flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input type="radio" name="duration-type" checked={v.durationType === 'hours'} onChange={() => set({ durationType: 'hours' })} /> N시간
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input type="radio" name="duration-type" checked={v.durationType === 'days'} onChange={() => set({ durationType: 'days' })} /> N일
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input type="radio" name="duration-type" checked={v.durationType === 'custom'} onChange={() => set({ durationType: 'custom' })} /> 종료 시각 직접 지정
            </label>
          </div>
          {v.durationType === 'hours' && (
            <div className="field"><label>시간</label><input type="number" min="1" value={v.hours} onChange={(e) => set({ hours: e.target.value })} /></div>
          )}
          {v.durationType === 'days' && (
            <div className="field"><label>일</label><input type="number" min="1" value={v.days} onChange={(e) => set({ days: e.target.value })} /></div>
          )}
          {v.durationType === 'custom' && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <div className="field"><label>종료 날짜(한국시간)</label><input type="date" value={v.customDate} onChange={(e) => set({ customDate: e.target.value })} /></div>
              <div className="field"><label>종료 시각(한국시간)</label><input type="time" value={v.customTime} onChange={(e) => set({ customTime: e.target.value })} /></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// 최종관리자만 보이는 탭 - 다른 화면에서 '권한 신청하기'로 보낸 대기 요청을 수락/거절한다.
// 수락하면 그 자리에서 user_permissions에 반영되고 감사 로그에도 남는다(서버가 원자적으로 처리).
function PermissionRequestsPanel() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [approveTarget, setApproveTarget] = useState(null);
  const [duration, setDuration] = useState(DEFAULT_DURATION);
  const [approveError, setApproveError] = useState('');
  const [approving, setApproving] = useState(false);

  function load() { api.get('/permission-requests/pending').then(setRows).catch((e) => setError(e.message)); }
  useEffect(load, []);

  function openApprove(row) {
    setApproveError('');
    setDuration(DEFAULT_DURATION);
    setApproveTarget(row);
  }

  async function approve() {
    const { expiresAt, error: durErr } = computeExpiresAt(duration);
    if (duration.mode === 'temporary' && durErr) { setApproveError(durErr); return; }
    setApproving(true);
    setApproveError('');
    try {
      await api.put(
        `/permission-requests/${approveTarget.id}/approve`,
        duration.mode === 'temporary' ? { grant_type: 'temporary', expires_at: expiresAt } : { grant_type: 'permanent' }
      );
      setApproveTarget(null);
      load();
    } catch (e) { setApproveError(e.message); } finally { setApproving(false); }
  }

  async function reject(row) {
    try { await api.put(`/permission-requests/${row.id}/reject`); load(); } catch (e) { setError(e.message); }
  }

  return (
    <div className="card">
      <div className="section-title" style={{ marginTop: 0 }}>권한 신청 관리</div>
      <p className="hint-text" style={{ marginTop: -4 }}>다른 사람이 화면에서 '권한 신청하기'를 누르면 여기 대기 목록에 쌓입니다. 수락하면 즉시 해당 권한이 부여됩니다.</p>
      {error && <div className="error-text">{error}</div>}
      {rows.length === 0 ? <p className="empty">대기 중인 권한 신청이 없습니다.</p> : (
        <>
          <div className="desktop-only-table">
            <table>
              <thead><tr><th>신청자</th><th>페이지</th><th>권한</th><th>신청일시</th><th>사유</th><th></th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name || r.username}{r.department ? ` (${r.department})` : ''}</td>
                    <td>{pageLabel(r.page_key)}</td>
                    <td>{ACTION_LABELS[r.action] || r.action}</td>
                    <td>{formatKstDisplay(r.requested_at)}</td>
                    <td>{r.note || '-'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button className="btn-primary" onClick={() => openApprove(r)}>수락</button>
                        <button className="btn-ghost" onClick={() => reject(r)}>거절</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="setting-cards">
            {rows.map((r) => (
              <div className="setting-card" key={r.id}>
                <div className="setting-card-title"><span>{r.name || r.username} · {pageLabel(r.page_key)} · {ACTION_LABELS[r.action] || r.action}</span></div>
                <div className="setting-card-row"><span>신청일시</span><span>{formatKstDisplay(r.requested_at)}</span></div>
                <div className="setting-card-row"><span>사유</span><span>{r.note || '-'}</span></div>
                <div className="mat-card-actions">
                  <button className="btn-primary" onClick={() => openApprove(r)}>수락</button>
                  <button className="btn-ghost" onClick={() => reject(r)}>거절</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {approveTarget && (
        <div className="modal-backdrop" onClick={() => setApproveTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
            <h2>권한 수락</h2>
            <p style={{ fontSize: 14 }}>
              {approveTarget.name || approveTarget.username}님에게 '{pageLabel(approveTarget.page_key)}' 페이지의 '{ACTION_LABELS[approveTarget.action] || approveTarget.action}' 권한을 부여합니다.
            </p>
            {approveError && <div className="error-text">{approveError}</div>}
            <DurationPicker value={duration} onChange={setDuration} />
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setApproveTarget(null)} disabled={approving}>취소</button>
              <button className="btn-primary" onClick={approve} disabled={approving}>{approving ? '처리 중…' : '수락'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// 최종 관리자만 보이는 탭(TABS의 perm: 'users'가 can('users','view')로 걸러짐) - 계정 생성·수정·권한·
// 비활성화·영구삭제를 모두 다룬다. 서버가 '마지막 활성 최종 관리자'는 비활성화/권한해제/삭제를 막는다.
function UsersPanel() {
  const { can, user } = useAuth();
  const [list, setList] = useState([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ username: '', name: '', department: '', email: '', initial_password: '' });
  const [creating, setCreating] = useState(false);
  const [editingUser, setEditingUser] = useState(null); // { id, name, department, is_active, is_super_admin }
  const [editError, setEditError] = useState('');
  const [resetTarget, setResetTarget] = useState(null); // { id, username }
  const [resetPassword, setResetPassword] = useState('');
  const [resetError, setResetError] = useState('');
  const [permUser, setPermUser] = useState(null); // 권한 수정 중인 사용자
  const [permDraft, setPermDraft] = useState({}); // page_key -> { view, create, edit, delete, purge }
  const [permError, setPermError] = useState('');
  const [permSaving, setPermSaving] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(null);
  const [tempUser, setTempUser] = useState(null); // 임시 권한 관리 중인 사용자
  const [tempRows, setTempRows] = useState([]);
  const [tempForm, setTempForm] = useState({ page_key: PAGE_KEYS[0].key, action: 'view', ...DEFAULT_DURATION, mode: 'temporary' });
  const [tempError, setTempError] = useState('');
  const [tempSaving, setTempSaving] = useState(false);

  function load() { api.get('/users').then(setList).catch((e) => setError(e.message)); }
  useEffect(load, []);

  async function createUser() {
    if (!form.username.trim() || !form.name.trim() || form.initial_password.length < 4) {
      setError('아이디·이름을 입력하고 초기 비밀번호는 4자 이상으로 입력하세요.');
      return;
    }
    setCreating(true);
    try {
      await api.post('/users', form);
      setForm({ username: '', name: '', department: '', email: '', initial_password: '' });
      setError('');
      load();
    } catch (e) { setError(e.message); } finally { setCreating(false); }
  }

  function openEdit(u) {
    setEditError('');
    setEditingUser({ id: u.id, name: u.name, department: u.department, email: u.email || '', is_active: u.is_active, is_super_admin: u.is_super_admin });
  }

  async function saveEdit() {
    try {
      await api.put(`/users/${editingUser.id}`, {
        name: editingUser.name, department: editingUser.department, email: editingUser.email,
        is_active: editingUser.is_active, is_super_admin: editingUser.is_super_admin,
      });
      setEditingUser(null);
      load();
    } catch (e) { setEditError(e.message); }
  }

  async function submitReset() {
    if (resetPassword.length < 4) { setResetError('초기 비밀번호를 4자 이상 입력하세요.'); return; }
    try {
      await api.put(`/users/${resetTarget.id}/reset-password`, { new_password: resetPassword });
      setResetTarget(null); setResetPassword(''); setResetError('');
      load(); // 잠금 해제(is_locked) 등 목록 상태가 바뀌므로 새로고침 없이 바로 반영한다.
    } catch (e) { setResetError(e.message); }
  }

  function openPermissions(u) {
    setPermError('');
    const byKey = Object.fromEntries(u.permissions.map((p) => [p.page_key, p]));
    setPermDraft(Object.fromEntries(PAGE_KEYS.map((p) => [
      p.key, byKey[p.key] || { view: false, create: false, edit: false, delete: false, purge: false },
    ])));
    setPermUser(u);
  }

  function togglePerm(pageKey, action) {
    setPermDraft((d) => {
      const row = { ...d[pageKey], [action]: !d[pageKey][action] };
      if (action !== 'view' && row[action] && !row.view) row.view = true; // 하위 권한에는 열람 필요
      return { ...d, [pageKey]: row };
    });
  }

  async function savePermissions() {
    setPermSaving(true);
    setPermError('');
    try {
      const permissions = PAGE_KEYS.map((p) => ({ page_key: p.key, ...permDraft[p.key] }));
      await api.put(`/users/${permUser.id}/permissions`, { permissions });
      setPermUser(null);
      load();
    } catch (e) { setPermError(e.message); } finally { setPermSaving(false); }
  }

  async function purgeUser() {
    const u = confirmPurge;
    setConfirmPurge(null);
    try { await api.del(`/users/${u.id}`); load(); } catch (e) { setError(e.message); }
  }

  function loadTemp(userId) { api.get(`/users/${userId}/temp-permissions`).then(setTempRows).catch((e) => setTempError(e.message)); }

  function openTemp(u) {
    setTempError('');
    setTempForm({ page_key: PAGE_KEYS[0].key, action: 'view', ...DEFAULT_DURATION, mode: 'temporary' });
    setTempUser(u);
    loadTemp(u.id);
  }

  async function grantTemp() {
    const { expiresAt, error: durErr } = computeExpiresAt(tempForm);
    if (durErr) { setTempError(durErr); return; }
    setTempSaving(true);
    setTempError('');
    try {
      await api.put(`/users/${tempUser.id}/temp-permissions`, { page_key: tempForm.page_key, action: tempForm.action, expires_at: expiresAt });
      loadTemp(tempUser.id);
    } catch (e) { setTempError(e.message); } finally { setTempSaving(false); }
  }

  async function revokeTemp(row) {
    try {
      await api.put(`/users/${tempUser.id}/temp-permissions/revoke`, { page_key: row.page_key, action: row.action });
      loadTemp(tempUser.id);
    } catch (e) { setTempError(e.message); }
  }

  const tempFormPage = PAGE_KEYS.find((p) => p.key === tempForm.page_key);
  const tempActionOptions = ACTIONS.filter((a) => a !== 'purge' || tempFormPage?.hasPurge);
  const STATUS_LABELS = { active: '활성', expired: '만료됨', revoked: '회수됨' };

  return (
    <div>
      {user?.is_super_admin && <PermissionRequestsPanel />}

      {error && <div className="error-text">{error}</div>}

      {can('users', 'create') && (
        <div className="card">
          <div className="section-title" style={{ marginTop: 0 }}>계정 생성</div>
          <p className="hint-text" style={{ marginTop: -4 }}>생성 즉시 '최초 로그인'이 강제되어, 발급한 초기 비밀번호로 처음 들어오면 바로 새 비밀번호로 바꿔야 합니다.</p>
          <div className="grid grid-3">
            <div className="field"><label>아이디</label><input value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} /></div>
            <div className="field"><label>이름</label><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
            <div className="field"><label>소속</label><input value={form.department} onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))} /></div>
            <div className="field"><label>이메일 (선택 - 계정 잠금 등 알림 수신용)</label><input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} /></div>
            <div className="field"><label>초기 비밀번호</label><input type="password" autoComplete="off" value={form.initial_password} onChange={(e) => setForm((f) => ({ ...f, initial_password: e.target.value }))} /></div>
          </div>
          <button className="btn-primary" onClick={createUser} disabled={creating}>{creating ? '생성 중…' : '계정 생성'}</button>
        </div>
      )}

      <div className="card">
        <div className="section-title" style={{ marginTop: 0 }}>계정 목록</div>
        <div className="desktop-only-table">
          <table>
            <thead><tr><th>아이디</th><th>이름</th><th>소속</th><th>상태</th><th>최종관리자</th><th></th></tr></thead>
            <tbody>
              {list.map((u) => (
                <tr key={u.id}>
                  <td>{u.username}</td><td>{u.name || '-'}</td><td>{u.department || '-'}</td>
                  <td>
                    <span className={`badge ${u.is_active ? 'badge-ok' : ''}`}>{u.is_active ? '활성' : '비활성'}</span>
                    {u.is_locked && <span className="badge" style={{ marginLeft: 4, background: 'var(--danger)', color: '#fff' }}>잠김</span>}
                  </td>
                  <td>{u.is_super_admin ? 'O' : '-'}</td>
                  <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button className="btn-ghost" onClick={() => openEdit(u)}>수정</button>
                    <button className="btn-ghost" onClick={() => openPermissions(u)}>권한</button>
                    <button className="btn-ghost" onClick={() => openTemp(u)}>임시 권한</button>
                    <button className={u.is_locked ? 'btn-danger' : 'btn-ghost'} onClick={() => setResetTarget({ id: u.id, username: u.username })}>{u.is_locked ? '임시 비밀번호 발급(잠금 해제)' : '비밀번호 초기화'}</button>
                    <PermissionButton pageKey="users" action="purge" className="btn-danger" onClick={() => setConfirmPurge(u)}>최종 삭제</PermissionButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="setting-cards">
          {list.map((u) => (
            <div className="setting-card" key={u.id}>
              <div className="setting-card-title">
                <span>{u.username} ({u.name || '-'})</span>
                <span className={`badge ${u.is_active ? 'badge-ok' : ''}`}>{u.is_active ? '활성' : '비활성'}</span>
              </div>
              <div className="setting-card-row"><span>소속</span><span>{u.department || '-'}</span></div>
              <div className="setting-card-row"><span>최종관리자</span><span>{u.is_super_admin ? 'O' : '-'}</span></div>
              {u.is_locked && <div className="setting-card-row"><span>잠금</span><span style={{ color: 'var(--danger)' }}>잠김(로그인 실패 5회)</span></div>}
              <div className="mat-card-actions">
                <button className="btn-ghost" onClick={() => openEdit(u)}>수정</button>
                <button className="btn-ghost" onClick={() => openPermissions(u)}>권한</button>
                <button className="btn-ghost" onClick={() => openTemp(u)}>임시 권한</button>
                <button className={u.is_locked ? 'btn-danger' : 'btn-ghost'} onClick={() => setResetTarget({ id: u.id, username: u.username })}>{u.is_locked ? '임시 비밀번호 발급(잠금 해제)' : '비밀번호 초기화'}</button>
                <PermissionButton pageKey="users" action="purge" className="btn-danger" onClick={() => setConfirmPurge(u)}>최종 삭제</PermissionButton>
              </div>
            </div>
          ))}
        </div>
      </div>

      {editingUser && (
        <div className="modal-backdrop" onClick={() => setEditingUser(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <h2>계정 수정</h2>
            {editError && <div className="error-text">{editError}</div>}
            <div className="field"><label>이름</label><input value={editingUser.name} onChange={(e) => setEditingUser((u) => ({ ...u, name: e.target.value }))} /></div>
            <div className="field"><label>소속</label><input value={editingUser.department} onChange={(e) => setEditingUser((u) => ({ ...u, department: e.target.value }))} /></div>
            <div className="field"><label>이메일</label><input type="email" value={editingUser.email} onChange={(e) => setEditingUser((u) => ({ ...u, email: e.target.value }))} /></div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={!!editingUser.is_active} onChange={(e) => setEditingUser((u) => ({ ...u, is_active: e.target.checked }))} /> 활성 계정
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={!!editingUser.is_super_admin} onChange={(e) => setEditingUser((u) => ({ ...u, is_super_admin: e.target.checked }))} /> 최종 관리자
            </label>
            <p className="hint-text">비활성화하면 이 계정의 로그인 세션은 다음 요청부터 즉시 거부됩니다. 마지막으로 남은 활성 최종 관리자는 비활성화하거나 관리자 권한을 해제할 수 없습니다.</p>
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setEditingUser(null)}>취소</button>
              <button className="btn-primary" onClick={saveEdit}>저장</button>
            </div>
          </div>
        </div>
      )}

      {resetTarget && (
        <div className="modal-backdrop" onClick={() => setResetTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 360 }}>
            <h2>'{resetTarget.username}' 비밀번호 초기화</h2>
            {resetError && <div className="error-text">{resetError}</div>}
            <div className="field"><label>새 초기 비밀번호</label><input type="password" autoComplete="off" value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} /></div>
            <p className="hint-text">다음 로그인 시 비밀번호를 다시 바꾸도록 강제됩니다.</p>
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setResetTarget(null)}>취소</button>
              <button className="btn-primary" onClick={submitReset}>초기화</button>
            </div>
          </div>
        </div>
      )}

      {permUser && (
        <div className="modal-backdrop" onClick={() => setPermUser(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640 }}>
            <h2>'{permUser.username}' 권한</h2>
            {permError && <div className="error-text">{permError}</div>}
            <div className="desktop-only-table">
              <table>
                <thead><tr><th>페이지</th><th>열람</th><th>기록</th><th>수정</th><th>삭제</th><th>최종 삭제</th></tr></thead>
                <tbody>
                  {PAGE_KEYS.map((p) => (
                    <tr key={p.key}>
                      <td>{p.label}</td>
                      {['view', 'create', 'edit', 'delete'].map((action) => (
                        <td key={action}><input type="checkbox" checked={!!permDraft[p.key]?.[action]} onChange={() => togglePerm(p.key, action)} /></td>
                      ))}
                      <td>{p.hasPurge ? <input type="checkbox" checked={!!permDraft[p.key]?.purge} onChange={() => togglePerm(p.key, 'purge')} /> : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="hint-text">기록·수정·삭제·최종 삭제 중 하나라도 켜면 열람이 자동으로 함께 켜집니다.</p>
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setPermUser(null)} disabled={permSaving}>취소</button>
              <button className="btn-primary" onClick={savePermissions} disabled={permSaving}>{permSaving ? '저장 중…' : '저장'}</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!confirmPurge}
        title="계정 최종 삭제"
        message={confirmPurge ? `'${confirmPurge.username}'(${confirmPurge.name || '-'}) 계정을 완전히 삭제합니다. 복구할 수 없으며, 이 계정이 남긴 변경 기록은 그대로 보존됩니다. 계속할까요?` : ''}
        continueLabel="취소" discardLabel="최종 삭제"
        onContinue={() => setConfirmPurge(null)}
        onDiscard={purgeUser}
      />

      {tempUser && (
        <div className="modal-backdrop" onClick={() => setTempUser(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
            <h2>'{tempUser.username}' 임시 권한</h2>
            {tempError && <div className="error-text">{tempError}</div>}
            <div className="grid grid-2">
              <div className="field">
                <label>페이지</label>
                <select value={tempForm.page_key} onChange={(e) => setTempForm((f) => ({ ...f, page_key: e.target.value, action: 'view' }))}>
                  {PAGE_KEYS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                </select>
              </div>
              <div className="field">
                <label>권한</label>
                <select value={tempForm.action} onChange={(e) => setTempForm((f) => ({ ...f, action: e.target.value }))}>
                  {tempActionOptions.map((a) => <option key={a} value={a}>{ACTION_LABELS[a]}</option>)}
                </select>
              </div>
            </div>
            <DurationPicker value={tempForm} onChange={setTempForm} showModeToggle={false} />
            <p className="hint-text" style={{ marginTop: -4 }}>기록·수정·삭제·최종 삭제 권한을 부여하는데 열람 권한이 없으면, 같은 기한으로 열람 권한도 함께 임시로 부여됩니다.</p>
            <button className="btn-primary" onClick={grantTemp} disabled={tempSaving}>{tempSaving ? '처리 중…' : '부여 / 연장'}</button>

            <div className="section-title">현재 임시 권한</div>
            {tempRows.length === 0 ? <p className="empty">임시 권한 기록이 없습니다.</p> : (
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead><tr><th>페이지</th><th>권한</th><th>만료 시각(KST)</th><th>상태</th><th></th></tr></thead>
                  <tbody>
                    {tempRows.map((r) => (
                      <tr key={r.id}>
                        <td>{pageLabel(r.page_key)}</td>
                        <td>{ACTION_LABELS[r.action] || r.action}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatKstDisplay(r.expires_at)}{r.status === 'active' ? ` (${formatRemaining(r.expires_at)})` : ''}</td>
                        <td><span className={`badge ${r.status === 'active' ? 'badge-ok' : ''}`}>{STATUS_LABELS[r.status] || r.status}</span></td>
                        <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {r.status === 'active' && (
                            <>
                              <button className="btn-ghost" onClick={() => setTempForm((f) => ({ ...f, page_key: r.page_key, action: r.action }))}>연장</button>
                              <button className="btn-danger" onClick={() => revokeTemp(r)}>즉시 회수</button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setTempUser(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// 변경 기록 상세 - before_json/after_json 원시 JSON을 그대로 보여주면 코드처럼 보여 바로 확인하기
// 어렵다는 피드백에 따라, "항목 / 변경전 / 변경후" 줄 목록으로 바꾼다. 원료 구성·블럭 배합 계산 결과·
// 품질검사 결과·사용자 권한처럼 배열/맵으로 저장되는 필드는 전용 포맷으로, 나머지는 평면 값 비교로 보여준다.
const TARGET_TYPE_TO_PAGE_KEY = {
  recipe: 'recipes', production: 'production', quality_result: 'quality', defect: 'defects',
  material: 'materials', blend_download: 'blend_calc', blend_board: 'blend_board',
  blend_correction: 'blend_correction', user: 'users', notice: 'notices',
};
function targetTypeLabel(targetType) {
  if (targetType === 'business_hours_exception') return '시간외 사용 신청'; // 위임 가능한 페이지 권한이 아니라 page_key가 없음
  return pageLabel(TARGET_TYPE_TO_PAGE_KEY[targetType] || targetType);
}

const ACTION_TYPE_LABELS = {
  create: '등록', update: '수정', delete: '삭제', restore: '복원', purge: '최종삭제',
  password_change: '비밀번호 변경', permission_change: '권한 변경',
  temp_permission_grant: '임시 권한 부여/연장', temp_permission_revoke: '임시 권한 회수',
};
function actionTypeLabel(actionType) { return ACTION_TYPE_LABELS[actionType] || actionType; }

const AUDIT_FIELD_LABELS = {
  name: '이름', product_type: '제품구분', production_date: '생산일자', specimen_no: '시편번호',
  lot: 'LOT', occurred_at: '발생일시', description: '내용', status: '상태', cause: '원인',
  action_taken: '조치', code: '코드', unit: '단위', default_role: '기본 역할', is_active: '사용 여부',
  is_super_admin: '최종관리자', department: '소속', label: '명칭', weight: '가중치',
  min_value: '최소값', max_value: '최대값', is_enabled: '사용', data_type: '값 종류',
  width_cm: '가로(cm)', depth_cm: '세로(cm)', factor: '보정계수', product_key: '제품', season: '계절',
  recipe_id: '레시피', ref_type: '기준 종류', ref_id: '기준 ID', base_name: '기준명',
  version_label: '버전', note: '비고', key: '키', calc_id: '계산 ID',
  page_key: '페이지', action: '작업', expires_at: '만료 시각', revoked: '회수됨',
};
function auditFieldLabel(key) { return AUDIT_FIELD_LABELS[key] || key; }

function auditFieldValue(key, v) {
  if (v === null || v === undefined || v === '') return '(없음)';
  if (typeof v === 'boolean') return v ? '예' : '아니오';
  if (key === 'page_key') return pageLabel(v);
  if (key === 'action') return ACTION_LABELS[v] || v;
  if (key === 'is_active' || key === 'is_enabled') return v ? '사용' : '미사용';
  if (['expires_at', 'revoked_at', 'granted_at', 'occurred_at', 'production_date'].includes(key)) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : formatKstDisplay(v); // 날짜만 있으면 그대로, 시각까지 있으면 한국시간으로
  }
  return String(v);
}

// 원료 행(레시피/생산기록 materials, 원료 하위 구성 components) - "(역할) 원료명 투입량단위" 줄 목록으로.
function auditMaterialRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '(없음)';
  return rows.map((r) => {
    const name = r.material_name || r.name || (r.material_id != null ? `#${r.material_id}` : '-');
    const role = r.role ? `(${r.role}) ` : '';
    const amount = r.amount != null ? `${r.amount}${r.unit || ''}` : '(없음)';
    return `${role}${name} ${amount}`;
  }).join(', ');
}

// 블럭 배합 계산 결과(S/SS/Q/K/KK별 POL·MDI) - "S: POL 42.9 / MDI 19.3" 줄 목록으로.
function auditBlendResults(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '(없음)';
  return rows.map((r) => {
    const parts = [];
    if (r.polKg != null) parts.push(`POL ${r.polKg}`);
    if (r.mdiKg != null) parts.push(`MDI ${r.mdiKg}`);
    return `${r.label}: ${parts.join(' / ') || '-'}`;
  }).join(', ');
}

// 블럭 배합 계산의 사이즈별 목표 총량({S:1.2, SS:1.5,...}) - "S 1.2 / SS 1.5" 줄로.
function auditSizeMap(sizes) {
  if (!sizes || typeof sizes !== 'object') return '(없음)';
  const parts = Object.entries(sizes).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k} ${v}`);
  return parts.length ? parts.join(' / ') : '(없음)';
}

// 품질검사 결과 - before는 저장 로직이 남긴 [{item_key,value_number,value_text}] 배열, after는
// {item_key: 값} 평면 맵으로 서버가 비대칭으로 남긴다 - 둘 다 평면 맵으로 맞춰 같은 항목끼리 비교한다.
function normalizeQualityResults(v) {
  if (!v) return {};
  if (Array.isArray(v)) return Object.fromEntries(v.map((r) => [r.item_key, r.value_number ?? r.value_text ?? '']));
  return v;
}

// 사용자 권한 배열([{page_key, view, create, edit, delete, purge}]) - 페이지별로 켜진 작업만 나열해 비교.
function auditPermissionRow(p) {
  if (!p) return '권한 없음';
  const ons = ['view', 'create', 'edit', 'delete', 'purge'].filter((k) => p[k]).map((k) => ACTION_LABELS[k] || k);
  return ons.length ? ons.join('·') : '권한 없음';
}
function auditPermissionLines(beforeArr, afterArr) {
  const byPage = new Map();
  for (const p of beforeArr || []) byPage.set(p.page_key, { before: p, after: null });
  for (const p of afterArr || []) byPage.set(p.page_key, { ...(byPage.get(p.page_key) || { before: null }), after: p });
  const lines = [];
  for (const [pk, { before, after }] of byPage) {
    const b = auditPermissionRow(before);
    const a = auditPermissionRow(after);
    if (b === a) continue;
    lines.push({ label: pageLabel(pk), before: b, after: a });
  }
  return lines;
}

// 평면 스칼라 객체 비교 - 값이 같은 필드는 생략한다. excludeKeys는 위에서 전용 포맷으로 이미 처리한 키.
function auditScalarDiff(before, after, excludeKeys = []) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const lines = [];
  for (const k of keys) {
    if (excludeKeys.includes(k)) continue;
    const b = before ? before[k] : undefined;
    const a = after ? after[k] : undefined;
    if (JSON.stringify(b ?? null) === JSON.stringify(a ?? null)) continue;
    lines.push({ label: auditFieldLabel(k), before: auditFieldValue(k, b), after: auditFieldValue(k, a) });
  }
  return lines;
}

// before_json/after_json(이미 JSON.parse된 값)을 target_type에 맞춰 "항목/변경전/변경후" 줄 목록으로.
function buildAuditLines(targetType, actionType, beforeObj, afterObj) {
  if (targetType === 'user' && actionType === 'permission_change') return auditPermissionLines(beforeObj, afterObj);
  const lines = [];
  const exclude = [];
  if ((targetType === 'recipe' || targetType === 'production') && (beforeObj?.materials || afterObj?.materials)) {
    exclude.push('materials');
    lines.push({ label: '원료 구성', before: auditMaterialRows(beforeObj?.materials), after: auditMaterialRows(afterObj?.materials) });
  }
  if (targetType === 'material' && (beforeObj?.components || afterObj?.components)) {
    exclude.push('components');
    lines.push({ label: '하위 구성', before: auditMaterialRows(beforeObj?.components), after: auditMaterialRows(afterObj?.components) });
  }
  if (targetType === 'blend_download') {
    if (beforeObj?.results || afterObj?.results) {
      exclude.push('results');
      lines.push({ label: '계산 결과', before: auditBlendResults(beforeObj?.results), after: auditBlendResults(afterObj?.results) });
    }
    if (beforeObj?.sizes || afterObj?.sizes) {
      exclude.push('sizes');
      lines.push({ label: '목표 총량', before: auditSizeMap(beforeObj?.sizes), after: auditSizeMap(afterObj?.sizes) });
    }
  }
  if (targetType === 'quality_result') {
    exclude.push('results');
    const b = normalizeQualityResults(beforeObj?.results);
    const a = normalizeQualityResults(afterObj?.results);
    lines.push(...auditScalarDiff(b, a).map((l) => ({ ...l, label: `검사항목 - ${l.label}` })));
  }
  lines.push(...auditScalarDiff(beforeObj, afterObj, exclude));
  return lines;
}

// 최종 관리자만 보이는 탭 - 조회만 가능하고(수정·삭제 불가), 사용자/기간/대상종류/작업종류로 검색한다.
function AuditLogPanel() {
  const [filters, setFilters] = useState({ user_id: '', from: '', to: '', target_type: '', action_type: '' });
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);

  function load() {
    const params = new URLSearchParams();
    if (filters.user_id) params.set('user_id', filters.user_id);
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    if (filters.target_type) params.set('target_type', filters.target_type);
    if (filters.action_type) params.set('action_type', filters.action_type);
    const qs = params.toString();
    api.get(`/audit-log${qs ? `?${qs}` : ''}`).then(setRows).catch((e) => setError(e.message));
  }
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function openDetail(row) {
    try { setDetail(await api.get(`/audit-log/${row.id}`)); } catch (e) { setError(e.message); }
  }

  function prettyJson(text) {
    if (!text) return '-';
    try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
  }

  // 상세 모달의 before_json/after_json을 파싱해 "항목/변경전/변경후" 줄로 바꾼다 - 저장된 형식이
  // 예상과 달라 파싱에 실패하면(원래 없어야 할 경우) 원시 JSON 그대로 보여주는 쪽으로만 되돌아간다.
  function parseJsonSafe(text) {
    if (!text) return null;
    try { return JSON.parse(text); } catch { return undefined; }
  }
  const detailBefore = detail ? parseJsonSafe(detail.before_json) : null;
  const detailAfter = detail ? parseJsonSafe(detail.after_json) : null;
  const detailParseFailed = detailBefore === undefined || detailAfter === undefined;
  const detailLines = detail && !detailParseFailed ? buildAuditLines(detail.target_type, detail.action_type, detailBefore, detailAfter) : [];

  return (
    <div>
      <div className="card">
        <div className="section-title" style={{ marginTop: 0 }}>변경 기록 검색</div>
        <p className="hint-text" style={{ marginTop: -4 }}>이 화면에서는 로그를 수정·삭제할 수 없습니다(조회 전용). 최대 500건까지 표시됩니다.</p>
        {error && <div className="error-text">{error}</div>}
        <div className="grid grid-3">
          <div className="field"><label>사용자 ID</label><input value={filters.user_id} onChange={(e) => setFilters((f) => ({ ...f, user_id: e.target.value }))} placeholder="숫자(계정 목록의 ID)" /></div>
          <div className="field"><label>시작일</label><input type="date" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} /></div>
          <div className="field"><label>종료일</label><input type="date" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} /></div>
          <div className="field"><label>대상 종류</label><input value={filters.target_type} onChange={(e) => setFilters((f) => ({ ...f, target_type: e.target.value }))} placeholder="예: recipe, production, user" /></div>
          <div className="field"><label>작업 종류</label><input value={filters.action_type} onChange={(e) => setFilters((f) => ({ ...f, action_type: e.target.value }))} placeholder="예: create, update, delete, purge" /></div>
        </div>
        <button className="btn-primary" onClick={load}>검색</button>
      </div>

      <div className="card">
        {rows.length === 0 ? <p className="empty">조건에 맞는 변경 기록이 없습니다.</p> : (
          <>
            <div className="desktop-only-table">
              <table>
                <thead><tr><th>시간</th><th>사용자</th><th>대상</th><th>작업</th><th></th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>{formatKstDisplay(r.action_at)}</td>
                      <td>{r.name_snapshot || r.username_snapshot || '-'}{r.department_snapshot ? ` (${r.department_snapshot})` : ''}</td>
                      <td>{targetTypeLabel(r.target_type)}{r.target_id ? ` #${r.target_id}` : ''}</td>
                      <td>{actionTypeLabel(r.action_type)}</td>
                      <td><button className="btn-ghost" onClick={() => openDetail(r)}>상세</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="setting-cards">
              {rows.map((r) => (
                <div className="setting-card" key={r.id}>
                  <div className="setting-card-title"><span>{targetTypeLabel(r.target_type)}{r.target_id ? ` #${r.target_id}` : ''} · {actionTypeLabel(r.action_type)}</span></div>
                  <div className="setting-card-row"><span>시간</span><span>{formatKstDisplay(r.action_at)}</span></div>
                  <div className="setting-card-row"><span>사용자</span><span>{r.name_snapshot || r.username_snapshot || '-'}</span></div>
                  <div className="mat-card-actions"><button className="btn-ghost" onClick={() => openDetail(r)}>상세</button></div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {detail && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640 }}>
            <h2>'{targetTypeLabel(detail.target_type)}' 페이지 변경 기록</h2>
            <p style={{ fontSize: 13 }}>
              {formatKstDisplay(detail.action_at)} · {detail.name_snapshot || detail.username_snapshot || '-'}{detail.department_snapshot ? ` (${detail.department_snapshot})` : ''}{detail.target_id ? ` · #${detail.target_id}` : ''} · {actionTypeLabel(detail.action_type)}
            </p>
            {detail.detail && <p className="hint-text">{detail.detail}</p>}
            {detailParseFailed ? (
              <div className="grid grid-2">
                <div>
                  <label>변경 전</label>
                  <pre style={{ fontSize: 12, background: 'var(--surface-muted, #f5f5f5)', padding: 8, borderRadius: 6, overflow: 'auto', maxHeight: 300 }}>{prettyJson(detail.before_json)}</pre>
                </div>
                <div>
                  <label>변경 후</label>
                  <pre style={{ fontSize: 12, background: 'var(--surface-muted, #f5f5f5)', padding: 8, borderRadius: 6, overflow: 'auto', maxHeight: 300 }}>{prettyJson(detail.after_json)}</pre>
                </div>
              </div>
            ) : detailLines.length === 0 ? (
              <p className="hint-text">값이 바뀐 항목이 없습니다.</p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead><tr><th>항목</th><th>변경 전</th><th>변경 후</th></tr></thead>
                  <tbody>
                    {detailLines.map((l, idx) => (
                      <tr key={idx}>
                        <td>{l.label}</td>
                        <td style={{ whiteSpace: 'pre-wrap' }}>{l.before}</td>
                        <td style={{ whiteSpace: 'pre-wrap' }}>{l.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="modal-actions">
              <button className="btn-ghost" onClick={() => setDetail(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const LOGIN_EVENT_LABELS = { success: '성공', fail: '실패', locked: '잠금됨(5회 실패)', blocked: '잠긴 계정으로 시도' };
const CAPTURE_EVENT_LABELS = { printscreen: 'PrintScreen 키 입력', print: '인쇄 시도', visibility_hidden: '화면 이탈(탭 전환 등)' };

const SECURITY_LOG_TYPES = [
  {
    key: 'login', label: '로그인 기록', path: '/security/login-log', filename: '로그인기록',
    columns: [
      { key: 'occurred_at', label: '시각', fmt: (v) => formatKstDisplay(v) },
      { key: 'username_attempted', label: '아이디' },
      { key: 'event_type', label: '결과', fmt: (v) => LOGIN_EVENT_LABELS[v] || v },
      { key: 'ip', label: 'IP', fmt: (v) => v || '-' },
      { key: 'user_agent', label: '브라우저', fmt: (v) => v || '-' },
    ],
  },
  {
    key: 'download', label: '다운로드 기록', path: '/security/download-log', filename: '다운로드기록',
    columns: [
      { key: 'occurred_at', label: '시각', fmt: (v) => formatKstDisplay(v) },
      { key: 'username_snapshot', label: '아이디' },
      { key: 'filename', label: '파일명' },
      { key: 'target_label', label: '대상', fmt: (v) => v || '-' },
      { key: 'download_type', label: '종류' },
      { key: 'ip', label: 'IP', fmt: (v) => v || '-' },
    ],
  },
  {
    key: 'capture', label: '캡쳐 시도 기록', path: '/security/capture-log', filename: '캡쳐시도기록',
    columns: [
      { key: 'occurred_at', label: '시각', fmt: (v) => formatKstDisplay(v) },
      { key: 'username_snapshot', label: '아이디' },
      { key: 'event_type', label: '종류', fmt: (v) => CAPTURE_EVENT_LABELS[v] || v },
      { key: 'page_path', label: '화면', fmt: (v) => v || '-' },
      { key: 'context_label', label: '열람 중이던 배합명', fmt: (v) => v || '-' },
      { key: 'ip', label: 'IP', fmt: (v) => v || '-' },
    ],
  },
];

// 최종관리자 전용 - 로그인 기록·다운로드 기록·캡쳐 시도 기록을 한 화면에서 종류별로 전환해 보고,
// CSV(엑셀)로 내보낸다. AuditLogPanel과 같은 조회 전용 구조(수정·삭제 없음).
function SecurityLogPanel() {
  const [logType, setLogType] = useState('login');
  const [filters, setFilters] = useState({ user_id: '', from: '', to: '' });
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [notifications, setNotifications] = useState([]);

  const typeDef = SECURITY_LOG_TYPES.find((t) => t.key === logType);

  function load() {
    const params = new URLSearchParams();
    if (filters.user_id) params.set('user_id', filters.user_id);
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    const qs = params.toString();
    api.get(`${typeDef.path}${qs ? `?${qs}` : ''}`).then(setRows).catch((e) => setError(e.message));
  }
  useEffect(load, [logType]); // eslint-disable-line react-hooks/exhaustive-deps

  function loadNotifications() {
    api.get('/security/notifications').then(setNotifications).catch(() => {});
  }
  useEffect(loadNotifications, []);

  async function markRead(id) {
    try { await api.put(`/security/notifications/${id}/read`); loadNotifications(); } catch { /* 무시 */ }
  }

  function exportCsv() {
    const filename = `${typeDef.filename}_${toKstDateString()}.csv`;
    const csvColumns = typeDef.columns.map((c) => ({ key: c.key, label: c.label }));
    downloadCsv(filename, rows.map((r) => Object.fromEntries(typeDef.columns.map((c) => [c.key, c.fmt ? c.fmt(r[c.key]) : r[c.key]]))), csvColumns);
    api.post('/security/download-log', { filename, target_label: typeDef.label, download_type: 'security_log_csv' }).catch(() => {});
  }

  const unread = notifications.filter((n) => !n.read_at);

  return (
    <div>
      {unread.length > 0 && (
        <div className="card">
          <div className="section-title" style={{ marginTop: 0 }}>관리자 알림 ({unread.length}건 안읽음)</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
            {unread.map((n) => (
              <li key={n.id} style={{ marginBottom: 6 }}>
                <strong>{n.title}</strong> - {n.body}
                <button className="btn-ghost" style={{ marginLeft: 8, fontSize: 11, padding: '2px 6px' }} onClick={() => markRead(n.id)}>읽음</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="card">
        <div className="section-title" style={{ marginTop: 0 }}>보안 로그</div>
        <p className="hint-text" style={{ marginTop: -4 }}>조회 전용입니다. 최대 500건까지 표시됩니다.</p>
        {error && <div className="error-text">{error}</div>}
        <div className="toolbar" style={{ marginBottom: 8 }}>
          {SECURITY_LOG_TYPES.map((t) => (
            <button key={t.key} className={logType === t.key ? 'btn-primary' : 'btn-ghost'} onClick={() => setLogType(t.key)}>{t.label}</button>
          ))}
        </div>
        <div className="grid grid-3">
          <div className="field"><label>사용자 ID</label><input value={filters.user_id} onChange={(e) => setFilters((f) => ({ ...f, user_id: e.target.value }))} placeholder="숫자(계정 목록의 ID)" /></div>
          <div className="field"><label>시작일</label><input type="date" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} /></div>
          <div className="field"><label>종료일</label><input type="date" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} /></div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-primary" onClick={load}>검색</button>
          <button className="btn-ghost" onClick={exportCsv} disabled={rows.length === 0}>CSV(엑셀) 다운로드</button>
        </div>
      </div>
      <div className="card">
        {rows.length === 0 ? <p className="empty">조건에 맞는 기록이 없습니다.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr>{typeDef.columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    {typeDef.columns.map((c) => <td key={c.key}>{c.fmt ? c.fmt(r[c.key]) : (r[c.key] ?? '-')}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// 근무시간(08:30~17:30 KST) 외 사용 신청 - 누구나(권한 없이도) 신청/내 목록 조회 가능. 최종관리자는
// 같은 화면에서 대기 중인 신청을 승인/반려한다.
function AfterHoursPanel() {
  const { user } = useAuth();
  const [form, setForm] = useState({ requested_date: toKstDateString(), start_time: '', end_time: '', reason: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [mine, setMine] = useState([]);
  const [pending, setPending] = useState([]);
  const [pendingError, setPendingError] = useState('');

  function loadMine() { api.get('/business-hours-requests/mine').then(setMine).catch(() => {}); }
  function loadPending() {
    if (!user?.is_super_admin) return;
    api.get('/business-hours-requests/pending').then(setPending).catch((e) => setPendingError(e.message));
  }
  useEffect(() => { loadMine(); loadPending(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit() {
    setError('');
    if (!form.start_time || !form.end_time) { setError('시작·종료 시각을 입력하세요.'); return; }
    if (!form.reason.trim()) { setError('사유를 입력하세요.'); return; }
    setSaving(true);
    try {
      await api.post('/business-hours-requests', form);
      setForm({ requested_date: toKstDateString(), start_time: '', end_time: '', reason: '' });
      loadMine();
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  async function approve(id) {
    try { await api.put(`/business-hours-requests/${id}/approve`); loadPending(); } catch (e) { setPendingError(e.message); }
  }
  async function reject(id) {
    try { await api.put(`/business-hours-requests/${id}/reject`); loadPending(); } catch (e) { setPendingError(e.message); }
  }

  const STATUS_LABELS = { pending: '대기중', approved: '승인됨', rejected: '반려됨' };

  return (
    <div>
      <div className="card">
        <div className="section-title" style={{ marginTop: 0 }}>시간외 사용 신청</div>
        <p className="hint-text" style={{ marginTop: -4 }}>근무시간(08:30~17:30)이 아닐 때 사용이 필요하면 날짜·시간대·사유를 입력해 신청하세요. 최종관리자가 승인하면 그 시간대에만 권한이 허용됩니다.</p>
        {error && <div className="error-text">{error}</div>}
        <div className="grid grid-3">
          <div className="field"><label>날짜</label><input type="date" value={form.requested_date} onChange={(e) => setForm((f) => ({ ...f, requested_date: e.target.value }))} /></div>
          <div className="field"><label>시작 시각</label><input type="time" value={form.start_time} onChange={(e) => setForm((f) => ({ ...f, start_time: e.target.value }))} /></div>
          <div className="field"><label>종료 시각</label><input type="time" value={form.end_time} onChange={(e) => setForm((f) => ({ ...f, end_time: e.target.value }))} /></div>
        </div>
        <div className="field"><label>사유</label><input value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} placeholder="예: 긴급 생산 대응" /></div>
        <button className="btn-primary" onClick={submit} disabled={saving}>{saving ? '신청 중…' : '신청하기'}</button>
      </div>

      <div className="card">
        <div className="section-title" style={{ marginTop: 0 }}>내 신청 목록</div>
        {mine.length === 0 ? <p className="empty">신청한 내역이 없습니다.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead><tr><th>날짜</th><th>시간대</th><th>사유</th><th>상태</th></tr></thead>
              <tbody>
                {mine.map((r) => (
                  <tr key={r.id}>
                    <td>{r.requested_date}</td><td>{r.start_time}~{r.end_time}</td><td>{r.reason}</td>
                    <td>{STATUS_LABELS[r.status] || r.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {user?.is_super_admin && (
        <div className="card">
          <div className="section-title" style={{ marginTop: 0 }}>승인 대기 중 (최종관리자)</div>
          {pendingError && <div className="error-text">{pendingError}</div>}
          {pending.length === 0 ? <p className="empty">대기 중인 신청이 없습니다.</p> : (
            <div style={{ overflowX: 'auto' }}>
              <table>
                <thead><tr><th>신청자</th><th>날짜</th><th>시간대</th><th>사유</th><th></th></tr></thead>
                <tbody>
                  {pending.map((r) => (
                    <tr key={r.id}>
                      <td>{r.name || r.username}{r.department ? ` (${r.department})` : ''}</td>
                      <td>{r.requested_date}</td><td>{r.start_time}~{r.end_time}</td><td>{r.reason}</td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button className="btn-primary" onClick={() => approve(r.id)}>승인</button>
                        <button className="btn-ghost" onClick={() => reject(r.id)}>반려</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
