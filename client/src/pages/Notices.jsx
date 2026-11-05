import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import NoticePopupView from '../components/NoticePopupView.jsx';
import { useAuth } from '../lib/authContext.jsx';
import { formatKstDisplay, kstLocalToUtcIso, utcIsoToKstParts } from '../lib/kstDate.js';

const emptyForm = { title: '', popup_summary: '', body: '', show_popup: false, startDate: '', startTime: '', endDate: '', endTime: '' };

function windowText(n) {
  if (!n.starts_at && !n.ends_at) return '제한 없음';
  return `${n.starts_at ? formatKstDisplay(n.starts_at) : '-'} ~ ${n.ends_at ? formatKstDisplay(n.ends_at) : '-'}`;
}

export default function Notices() {
  const { can, user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [list, setList] = useState([]);
  const [listLoading, setListLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null); // 상세보기(읽기 전용 모달)
  const [editing, setEditing] = useState(null); // 작성/수정 폼
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);

  function load() {
    setListLoading(true);
    api.get('/notices').then(setList).catch((e) => setError(e.message)).finally(() => setListLoading(false));
  }
  useEffect(load, []);

  // 팝업의 '자세히 보기' 등 ?open=ID로 들어오면 해당 공지 상세를 바로 연다.
  useEffect(() => {
    const openId = searchParams.get('open');
    if (!openId) return;
    api.get(`/notices/${openId}`).then(setDetail).catch(() => {});
    setSearchParams((p) => { p.delete('open'); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openCreate() {
    setFormError('');
    setEditing({ ...emptyForm });
  }

  function openEdit(n) {
    setFormError('');
    const s = utcIsoToKstParts(n.starts_at);
    const e = utcIsoToKstParts(n.ends_at);
    setEditing({
      id: n.id, title: n.title, popup_summary: n.popup_summary || '', body: n.body, show_popup: !!n.show_popup,
      startDate: s.date, startTime: s.time, endDate: e.date, endTime: e.time,
    });
  }

  function buildPayload(f) {
    return {
      title: f.title.trim(), popup_summary: f.popup_summary.trim(), body: f.body, show_popup: f.show_popup,
      starts_at: f.startDate ? kstLocalToUtcIso(f.startDate, f.startTime || '00:00') : null,
      ends_at: f.endDate ? kstLocalToUtcIso(f.endDate, f.endTime || '23:59') : null,
    };
  }

  async function save() {
    if (!editing.title.trim()) { setFormError('제목을 입력하세요.'); return; }
    if (!editing.body.trim()) { setFormError('본문을 입력하세요.'); return; }
    if (editing.startDate && editing.endDate && `${editing.endDate}T${editing.endTime || '23:59'}` <= `${editing.startDate}T${editing.startTime || '00:00'}`) {
      setFormError('노출 종료 시각은 시작 시각보다 늦어야 합니다.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const payload = buildPayload(editing);
      if (editing.id) await api.put(`/notices/${editing.id}`, payload);
      else await api.post('/notices', payload);
      setEditing(null);
      load();
    } catch (e) {
      setFormError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function doDelete() {
    const n = confirmDelete;
    setConfirmDelete(null);
    try {
      await api.del(`/notices/${n.id}`);
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function togglePublish(n) {
    try {
      await api.put(`/notices/${n.id}/${n.is_published ? 'unpublish' : 'publish'}`);
      setDetail({ ...n, is_published: !n.is_published });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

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
          <button className="btn-primary" onClick={openCreate}>새 공지 작성</button>
        </div>
      )}
      <div className="card">
        {listLoading ? (
          <p className="empty">불러오는 중…</p>
        ) : (
          <ResponsiveTable columns={columns} rows={list} rowKey={(n) => n.id} onRowClick={(n) => setDetail(n)} emptyText="등록된 공지가 없습니다." />
        )}
      </div>

      {detail && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
            <h2>{detail.title}</h2>
            <p className="hint-text" style={{ marginTop: -4 }}>
              {detail.is_published ? '게시중' : '초안'} · 작성 {formatKstDisplay(detail.created_at)}
              {(detail.starts_at || detail.ends_at) ? ` · 노출 ${windowText(detail)}` : ''}
            </p>
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 14, lineHeight: 1.6 }}>{detail.body}</div>
            <div className="modal-actions" style={{ flexWrap: 'wrap' }}>
              {can('notices', 'edit') && <button className="btn-ghost" onClick={() => { const n = detail; setDetail(null); openEdit(n); }}>수정</button>}
              {user?.is_super_admin && <button className="btn-ghost" onClick={() => togglePublish(detail)}>{detail.is_published ? '게시 중지' : '게시'}</button>}
              {can('notices', 'delete') && <button className="btn-danger" onClick={() => { const n = detail; setDetail(null); setConfirmDelete(n); }}>삭제</button>}
              <button className="btn-primary" onClick={() => setDetail(null)}>닫기</button>
            </div>
          </div>
        </div>
      )}

      {editing && (
        <div className="modal-backdrop" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
            <h2>{editing.id ? '공지 수정' : '새 공지 작성'}</h2>
            {formError && <div className="error-text">{formError}</div>}
            <div className="field"><label htmlFor="nt-title">제목</label><input id="nt-title" value={editing.title} onChange={(e) => setEditing((f) => ({ ...f, title: e.target.value }))} /></div>
            <div className="field"><label htmlFor="nt-summary">팝업 요약 (팝업에만 짧게 표시)</label><input id="nt-summary" value={editing.popup_summary} onChange={(e) => setEditing((f) => ({ ...f, popup_summary: e.target.value }))} /></div>
            <div className="field"><label htmlFor="nt-body">상세 본문</label><textarea id="nt-body" rows={8} value={editing.body} onChange={(e) => setEditing((f) => ({ ...f, body: e.target.value }))} /></div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '8px 0' }}>
              <input type="checkbox" checked={editing.show_popup} onChange={(e) => setEditing((f) => ({ ...f, show_popup: e.target.checked }))} /> 팝업으로 표시
            </label>
            <div className="grid grid-2">
              <div className="field">
                <label>노출 시작(한국시간, 비우면 제한 없음)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input type="date" value={editing.startDate} onChange={(e) => setEditing((f) => ({ ...f, startDate: e.target.value }))} />
                  <input type="time" value={editing.startTime} onChange={(e) => setEditing((f) => ({ ...f, startTime: e.target.value }))} />
                </div>
              </div>
              <div className="field">
                <label>노출 종료(한국시간, 비우면 제한 없음)</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input type="date" value={editing.endDate} onChange={(e) => setEditing((f) => ({ ...f, endDate: e.target.value }))} />
                  <input type="time" value={editing.endTime} onChange={(e) => setEditing((f) => ({ ...f, endTime: e.target.value }))} />
                </div>
              </div>
            </div>
            <div className="modal-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <button className="btn-ghost" onClick={() => setPreviewOpen(true)}>팝업 미리보기</button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn-ghost" onClick={() => setEditing(null)}>취소</button>
                <button className="btn-primary" onClick={save} disabled={saving}>{saving ? '저장 중…' : '저장'}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {previewOpen && editing && (
        <NoticePopupView
          notice={{ title: editing.title, popup_summary: editing.popup_summary }}
          onDetail={() => {}}
          onDismiss={() => setPreviewOpen(false)}
          onClose={() => setPreviewOpen(false)}
          previewMode
        />
      )}

      <ConfirmDialog
        open={!!confirmDelete}
        title="공지 삭제"
        message={`'${confirmDelete?.title || ''}' 공지를 삭제합니다. 되돌릴 수 없습니다.`}
        continueLabel="취소"
        discardLabel="삭제"
        onContinue={() => setConfirmDelete(null)}
        onDiscard={doDelete}
      />
    </div>
  );
}
