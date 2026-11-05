// 공지사항 목록 - 상세는 /notices/:id(일반 게시글 페이지, NoticeDetail.jsx)로 이동해서 본다.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import NoticeEditor from '../components/NoticeEditor.jsx';
import { useAuth } from '../lib/authContext.jsx';
import { formatKstDisplay } from '../lib/kstDate.js';

function windowText(n) {
  if (!n.starts_at && !n.ends_at) return '제한 없음';
  return `${n.starts_at ? formatKstDisplay(n.starts_at) : '-'} ~ ${n.ends_at ? formatKstDisplay(n.ends_at) : '-'}`;
}

export default function Notices() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [list, setList] = useState([]);
  const [listLoading, setListLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  function load() {
    setListLoading(true);
    api.get('/notices').then(setList).catch((e) => setError(e.message)).finally(() => setListLoading(false));
  }
  useEffect(load, []);

  const columns = [
    { key: 'title', label: '제목' },
    { key: 'status', label: '상태', render: (n) => <span className={`badge ${n.is_published ? 'badge-ok' : ''}`}>{n.is_published ? '게시중' : '초안'}</span> },
    { key: 'popup', label: '팝업', render: (n) => (n.show_popup ? 'O' : '-') },
    { key: 'window', label: '노출 기간', render: (n) => windowText(n) },
    { key: 'created_at', label: '작성일', render: (n) => formatKstDisplay(n.created_at) },
  ];

  return (
    <div>
      <div className="page-header">
        <h1>공지사항</h1>
        <p>운영 안내·공지를 등록하고, 필요하면 로그인 시 팝업으로 띄웁니다.</p>
      </div>
      {error && <div className="error-text">{error}</div>}
      {can('notices', 'create') && (
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <button className="btn-primary" onClick={() => setCreating(true)}>새 공지 작성</button>
        </div>
      )}
      <div className="card">
        {listLoading ? (
          <p className="empty">불러오는 중…</p>
        ) : (
          <ResponsiveTable columns={columns} rows={list} rowKey={(n) => n.id} onRowClick={(n) => navigate(`/notices/${n.id}`)} emptyText="등록된 공지가 없습니다." />
        )}
      </div>

      {creating && <NoticeEditor initial={null} onSaved={load} onClose={() => setCreating(false)} />}
    </div>
  );
}
