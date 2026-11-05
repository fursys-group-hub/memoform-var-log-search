import { useState } from 'react';
import { useAuth } from '../lib/authContext.jsx';
import { PAGE_KEYS } from '../../../shared/permissions.js';

const ACTION_LABELS = { view: '열람', create: '기록', edit: '수정', delete: '삭제', purge: '최종삭제' };

function pageLabel(pageKey) {
  return PAGE_KEYS.find((p) => p.key === pageKey)?.label || pageKey;
}

// 권한이 없을 때 뜨는 공용 팝업 - "권한이 없습니다"를 크게 부각하고, 신청만 할 수 있게 한다.
export function PermissionRequestModal({ pageKey, action, onClose }) {
  const { requestPermission } = useAuth();
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setSending(true);
    setError('');
    try {
      await requestPermission(pageKey, action, note.trim() || null);
      setSent(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380 }}>
        <h2 style={{ color: 'var(--danger)' }}>권한이 없습니다</h2>
        {!sent ? (
          <>
            <p style={{ fontSize: 14 }}>
              <strong>{pageLabel(pageKey)}</strong> 페이지의 <strong>{ACTION_LABELS[action] || action}</strong> 권한이 없습니다.
              최종관리자에게 권한 신청을 보낼 수 있습니다.
            </p>
            {error && <div className="error-text">{error}</div>}
            <div className="field">
              <label>신청 사유(선택)</label>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 생산기록 수정이 필요합니다" />
            </div>
            <div className="modal-actions">
              <button className="btn-ghost" onClick={onClose} disabled={sending}>닫기</button>
              <button className="btn-primary" onClick={submit} disabled={sending}>{sending ? '신청 중…' : '권한 신청하기'}</button>
            </div>
          </>
        ) : (
          <>
            <p style={{ fontSize: 14 }}>신청을 보냈습니다. 최종관리자가 승인하면 바로 사용할 수 있습니다.</p>
            <div className="modal-actions">
              <button className="btn-primary" onClick={onClose}>확인</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// 저장/등록 등 주요 동작 버튼을 대신한다 - 권한이 있으면 평소처럼 그 버튼을, 없으면 같은 자리에
// '권한 신청하기'(또는 이미 대기 중이면 '신청됨') 버튼을 보여준다.
export function PermissionButton({ pageKey, action, onClick, className = 'btn-primary', disabled, style, id, children }) {
  const { can, hasPendingRequest } = useAuth();
  const [open, setOpen] = useState(false);
  if (can(pageKey, action)) {
    return <button id={id} className={className} onClick={onClick} disabled={disabled} style={style}>{children}</button>;
  }
  const pending = hasPendingRequest(pageKey, action);
  return (
    <>
      <button
        id={id}
        className="btn-ghost"
        onClick={(e) => { e.stopPropagation(); if (!pending) setOpen(true); }}
        disabled={pending}
        style={style}
        title={pending ? '최종관리자 승인을 기다리는 중입니다.' : '권한이 없습니다 - 눌러서 신청하세요.'}
      >
        {pending ? '신청됨 (승인 대기중)' : '권한 신청하기'}
      </button>
      {open && <PermissionRequestModal pageKey={pageKey} action={action} onClose={() => setOpen(false)} />}
    </>
  );
}

// 페이지 전체 진입을 막는다 - 열람 권한이 없으면 실제 페이지 컴포넌트를 마운트하지 않고
// 이 안내 화면만 보여준다(버튼만 숨기는 게 아니라 그 화면 자체에 들어가지 못하게 함).
export function RequireView({ pageKey, children }) {
  const { loading, can, hasPendingRequest } = useAuth();
  const [open, setOpen] = useState(false);
  if (loading) return null;
  if (can(pageKey, 'view')) return children;
  const pending = hasPendingRequest(pageKey, 'view');
  return (
    <div>
      <div className="page-header">
        <h1>접근 권한이 없습니다</h1>
      </div>
      <div className="card" style={{ textAlign: 'center', padding: '40px 20px' }}>
        <p style={{ fontSize: 16, fontWeight: 700, color: 'var(--danger)', marginBottom: 8 }}>
          '{pageLabel(pageKey)}' 페이지를 열람할 권한이 없습니다.
        </p>
        <p className="hint-text">최종관리자에게 권한을 신청하세요.</p>
        <button className="btn-primary" style={{ marginTop: 12 }} onClick={() => !pending && setOpen(true)} disabled={pending}>
          {pending ? '신청됨 (승인 대기중)' : '권한 신청하기'}
        </button>
      </div>
      {open && <PermissionRequestModal pageKey={pageKey} action="view" onClose={() => setOpen(false)} />}
    </div>
  );
}
