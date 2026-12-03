import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { PAGE_KEYS, ACTIONS } from '../../../shared/permissions.js';
import { useAuth } from '../lib/authContext.jsx';
import { PermissionButton } from '../components/PermissionGate.jsx';
import { formatKstDisplay, kstLocalToUtcIso, formatRemaining, toKstDateString } from '../lib/kstDate.js';
import { downloadCsv } from '../lib/csvExport.js';

// '설정'(원료·품질·발포 등 업무 데이터 기준값)과는 분리된 화면 - 계정·권한·변경 이력·보안 로그처럼
// "누가 무엇을 할 수 있는지, 무엇을 했는지"를 다루는 탭만 모아 둔다.
const TABS = [
  { key: 'users', label: '사용자·권한 관리', perm: 'users' },
  { key: 'audit_log', label: '변경 기록', perm: 'audit_log' },
  { key: 'security_log', label: '보안 로그', perm: null, superAdminOnly: true },
  { key: 'after_hours', label: '시간외 사용 신청', perm: null },
  { key: 'password', label: '비밀번호 변경', perm: null },
];

export default function Permissions() {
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
        <h1>권한</h1>
        <p>계정·권한, 변경 기록, 보안 로그, 시간외 사용 신청을 관리합니다.</p>
      </div>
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
  // 계정 생성 직후 '초기 권한 설정' 흐름 전용 상태 - 초기 비밀번호는 이 흐름에서만, 메모리에만 들고
  // 있다가 모달을 닫으면(나중에 설정/닫기) 함께 지운다. 서버에 다시 보내거나 로그에 남기지 않는다.
  const [newAccount, setNewAccount] = useState(null); // { id, username, name, department, is_super_admin, is_active, initial_password }
  const [noticeText, setNoticeText] = useState(''); // 권한 저장 완료 후 생성되는 로그인 안내문
  const [noticeCopied, setNoticeCopied] = useState(false);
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
      const { id } = await api.post('/users', form);
      // 생성 API는 is_super_admin을 받지 않으므로(그 필드는 계정 수정에서만 바꿀 수 있다) 새 계정은
      // 항상 일반 계정·활성 상태로 만들어진다 - 안내문 생성 시 그대로 사용한다.
      setNewAccount({
        id, username: form.username.trim(), name: form.name.trim(), department: form.department.trim(),
        is_super_admin: false, is_active: true, initial_password: form.initial_password,
      });
      setPermDraft(Object.fromEntries(PAGE_KEYS.map((p) => [p.key, { view: false, create: false, edit: false, delete: false, purge: false }])));
      setPermError('');
      setNoticeText('');
      setPermUser({ id, username: form.username.trim() });
      setForm({ username: '', name: '', department: '', email: '', initial_password: '' });
      setError('');
      load();
    } catch (e) { setError(e.message); } finally { setCreating(false); }
  }

  // 권한 모달을 완전히 닫는다 - 새 계정 흐름이었다면 초기 비밀번호를 포함한 상태를 전부 비운다.
  function closePermModal() {
    setPermUser(null);
    setNewAccount(null);
    setNoticeText('');
    setNoticeCopied(false);
    setPermError('');
  }

  // 실제로 저장된 권한(permDraft)을 바탕으로 로그인 안내문을 만든다 - 최종관리자는 페이지별 나열 대신
  // '전체 페이지 관리 권한'으로, 권한이 없으면 '부여된 페이지 권한 없음'으로 표시한다.
  function buildLoginNotice(account, draft) {
    const permLines = account.is_super_admin
      ? ['전체 페이지 관리 권한']
      : PAGE_KEYS
          .map((p) => {
            const row = draft[p.key];
            const actions = ACTIONS.filter((a) => (a !== 'purge' || p.hasPurge) && row?.[a]);
            return actions.length ? `- ${p.label} — ${actions.map((a) => ACTION_LABELS[a]).join(', ')}` : null;
          })
          .filter(Boolean);
    const permBlock = permLines.length === 0 ? '부여된 페이지 권한 없음' : (account.is_super_admin ? permLines[0] : permLines.join('\n'));
    return [
      'https://ai-hub.fursys.com/appstore/337',
      'AI HUB에서 FoamNote 검색', '',
      `ID : ${account.username}`, `P.W : ${account.initial_password}`, '',
      '폼노트 접속 링크와 로그인 정보를 공유드립니다.', '최초 로그인 시 비밀번호를 변경해 주세요.', '',
      `계정 유형 : ${account.is_super_admin ? '최종관리자' : '일반 계정'}`,
      `계정 상태 : ${account.is_active ? '활성' : '비활성'}`, '',
      '현재 권한', permBlock,
    ].join('\n');
  }

  async function copyNotice() {
    try {
      await navigator.clipboard.writeText(noticeText);
      setNoticeCopied(true);
      setTimeout(() => setNoticeCopied(false), 2000);
    } catch { setPermError('복사에 실패했습니다. 안내문을 직접 선택해 복사하세요.'); }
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
    setNewAccount(null);
    setNoticeText('');
    setNoticeCopied(false);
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

  // 열람·기록·수정·삭제 열 머리글의 '전체 선택' - 그 열이 모든 페이지에서 이미 켜져 있으면 전체 해제,
  // 아니면 전체 선택한다(최종 삭제는 민감한 권한이라 일괄 선택 대상에서 뺀다 - 개별 체크만 가능).
  function toggleAllForAction(action) {
    const allOn = PAGE_KEYS.every((p) => !!permDraft[p.key]?.[action]);
    const next = !allOn;
    setPermDraft((d) => {
      const copy = { ...d };
      for (const p of PAGE_KEYS) {
        const row = { ...copy[p.key], [action]: next };
        if (next && action !== 'view') row.view = true; // 하위 권한에는 열람 필요
        copy[p.key] = row;
      }
      return copy;
    });
  }

  async function savePermissions() {
    setPermSaving(true);
    setPermError('');
    try {
      const permissions = PAGE_KEYS.map((p) => ({ page_key: p.key, ...permDraft[p.key] }));
      await api.put(`/users/${permUser.id}/permissions`, { permissions });
      // 새 계정 흐름이면 모달을 닫지 않고 방금 저장된 권한으로 로그인 안내문을 보여준다. 실패하면
      // catch로 빠져 permUser/newAccount가 그대로 남아 있으므로 같은 계정에서 저장을 다시 시도할 수 있다.
      if (newAccount) setNoticeText(buildLoginNotice(newAccount, permDraft));
      else setPermUser(null);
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
        <div className="modal-backdrop" onClick={closePermModal}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640 }}>
            <h2>'{permUser.username}' {newAccount ? '초기 권한 설정' : '권한'}</h2>
            {permError && <div className="error-text">{permError}</div>}
            {noticeText ? (
              <>
                <p className="hint-text">권한 저장이 완료되었습니다. 아래 안내문을 복사해 전달하세요.</p>
                <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', background: '#f5f5f5', padding: 12, borderRadius: 8, fontSize: 13, fontFamily: 'inherit' }}>{noticeText}</pre>
                <div className="modal-actions">
                  <button className="btn-ghost" onClick={closePermModal}>닫기</button>
                  <button className="btn-primary" onClick={copyNotice}>{noticeCopied ? '복사됨' : '안내문 복사'}</button>
                </div>
              </>
            ) : (
              <>
                {newAccount && <p className="hint-text" style={{ marginTop: -4 }}>'{newAccount.username}' 계정이 생성되었습니다. 지금 권한을 설정하거나, 나중에 [권한] 목록에서 설정할 수 있습니다.</p>}
                <div className="desktop-only-table">
                  <table>
                    <thead>
                      <tr>
                        <th>페이지</th>
                        {['view', 'create', 'edit', 'delete'].map((action) => (
                          <th key={action}>
                            <label className="perm-select-all" title="이 열 전체 선택/해제">
                              <span>{ACTION_LABELS[action]}</span>
                              <input
                                type="checkbox"
                                checked={PAGE_KEYS.every((p) => !!permDraft[p.key]?.[action])}
                                onChange={() => toggleAllForAction(action)}
                              />
                            </label>
                          </th>
                        ))}
                        <th>최종 삭제</th>
                      </tr>
                    </thead>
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
                <p className="hint-text">기록·수정·삭제·최종 삭제 중 하나라도 켜면 열람이 자동으로 함께 켜집니다. 열람·기록·수정·삭제 열 머리글의 체크박스로 그 권한을 모든 페이지에 한 번에 선택/해제할 수 있습니다(최종 삭제는 개별 선택만 가능).</p>
                <div className="modal-actions">
                  <button className="btn-ghost" onClick={closePermModal} disabled={permSaving}>{newAccount ? '나중에 설정' : '취소'}</button>
                  <button className="btn-primary" onClick={savePermissions} disabled={permSaving}>{permSaving ? '저장 중…' : '저장'}</button>
                </div>
              </>
            )}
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
