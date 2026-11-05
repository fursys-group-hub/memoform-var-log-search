// 공지 상세 - 일반 게시글 페이지(/notices/:id). 목록 모달이 아니라 실제 라우트라 직접 접속·새로고침해도
// 같은 글이 그대로 열린다(요청사항). 열람 권한은 RequireView(App.jsx)에서, 글 존재·게시 여부에 따른
// 접근 제한은 서버(GET /notices/:id, 초안은 수정 권한자에게만)에서 동일하게 적용한다.
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import NoticeEditor from '../components/NoticeEditor.jsx';
import { useAuth } from '../lib/authContext.jsx';
import { formatKstDisplay } from '../lib/kstDate.js';
import { renderNoticeMarkdown } from '../lib/noticeMarkdown.js';

function windowText(n) {
  if (!n.starts_at && !n.ends_at) return '제한 없음';
  return `${n.starts_at ? formatKstDisplay(n.starts_at) : '-'} ~ ${n.ends_at ? formatKstDisplay(n.ends_at) : '-'}`;
}

export default function NoticeDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can, user } = useAuth();
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function load() {
    setLoading(true);
    setError('');
    api.get(`/notices/${id}`).then(setNotice).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [id]);

  async function togglePublish() {
    try {
      await api.put(`/notices/${id}/${notice.is_published ? 'unpublish' : 'publish'}`);
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function doDelete() {
    setConfirmDelete(false);
    try {
      await api.del(`/notices/${id}`);
      navigate('/notices');
    } catch (e) {
      setError(e.message);
    }
  }

  if (loading) return <p className="empty">불러오는 중…</p>;
  if (error) {
    return (
      <div>
        <div className="page-header"><h1>공지사항</h1></div>
        <div className="error-text">{error}</div>
        <button className="btn-ghost" onClick={() => navigate('/notices')}>목록으로</button>
      </div>
    );
  }
  if (!notice) return null;

  return (
    <div>
      <div className="page-header">
        <h1>{notice.title}</h1>
        <p className="hint-text">
          {notice.is_published ? '게시중' : '초안'} · 작성 {formatKstDisplay(notice.created_at)}
          {(notice.starts_at || notice.ends_at) ? ` · 노출 ${windowText(notice)}` : ''}
        </p>
      </div>
      <div className="card">
        <div className="notice-body" dangerouslySetInnerHTML={{ __html: renderNoticeMarkdown(notice.body) }} />
      </div>
      <div className="toolbar" style={{ marginTop: 10, flexWrap: 'wrap' }}>
        <button className="btn-primary" onClick={() => navigate('/notices')}>목록으로</button>
        {can('notices', 'edit') && <button className="btn-ghost" onClick={() => setEditing(true)}>수정</button>}
        {user?.is_super_admin && <button className="btn-ghost" onClick={togglePublish}>{notice.is_published ? '게시 중지' : '게시'}</button>}
        {can('notices', 'delete') && <button className="btn-danger" onClick={() => setConfirmDelete(true)}>삭제</button>}
      </div>

      {editing && <NoticeEditor initial={notice} onSaved={load} onClose={() => setEditing(false)} />}

      <ConfirmDialog
        open={confirmDelete}
        title="공지 삭제"
        message={`'${notice.title}' 공지를 삭제합니다. 되돌릴 수 없습니다.`}
        continueLabel="취소"
        discardLabel="삭제"
        onContinue={() => setConfirmDelete(false)}
        onDiscard={doDelete}
      />
    </div>
  );
}
