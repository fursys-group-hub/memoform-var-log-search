// 공지 작성/수정 폼 - 목록 화면("새 공지 작성")과 상세 페이지("수정") 양쪽에서 그대로 재사용한다.
// 미리보기는 두 가지다: [팝업 미리보기](제목·요약이 로그인 팝업에 어떻게 보이는지)와
// [본문 미리보기](마크다운 본문이 상세 페이지와 같은 렌더러로 어떻게 보이는지, 요청사항).
import { useState } from 'react';
import { api } from '../api/client.js';
import NoticePopupView from './NoticePopupView.jsx';
import { kstLocalToUtcIso, utcIsoToKstParts } from '../lib/kstDate.js';
import { renderNoticeMarkdown } from '../lib/noticeMarkdown.js';

function toForm(n) {
  if (!n) return { title: '', popup_summary: '', body: '', show_popup: false, startDate: '', startTime: '', endDate: '', endTime: '' };
  const s = utcIsoToKstParts(n.starts_at);
  const e = utcIsoToKstParts(n.ends_at);
  return {
    id: n.id, title: n.title, popup_summary: n.popup_summary || '', body: n.body, show_popup: !!n.show_popup,
    startDate: s.date, startTime: s.time, endDate: e.date, endTime: e.time,
  };
}

export default function NoticeEditor({ initial, onSaved, onClose }) {
  const [form, setForm] = useState(() => toForm(initial));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [popupPreviewOpen, setPopupPreviewOpen] = useState(false);
  const [bodyPreviewOpen, setBodyPreviewOpen] = useState(false);

  function buildPayload(f) {
    return {
      title: f.title.trim(), popup_summary: f.popup_summary.trim(), body: f.body, show_popup: f.show_popup,
      starts_at: f.startDate ? kstLocalToUtcIso(f.startDate, f.startTime || '00:00') : null,
      ends_at: f.endDate ? kstLocalToUtcIso(f.endDate, f.endTime || '23:59') : null,
    };
  }

  async function save() {
    if (!form.title.trim()) { setFormError('제목을 입력하세요.'); return; }
    if (!form.body.trim()) { setFormError('본문을 입력하세요.'); return; }
    if (form.startDate && form.endDate && `${form.endDate}T${form.endTime || '23:59'}` <= `${form.startDate}T${form.startTime || '00:00'}`) {
      setFormError('노출 종료 시각은 시작 시각보다 늦어야 합니다.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const payload = buildPayload(form);
      if (form.id) await api.put(`/notices/${form.id}`, payload);
      else await api.post('/notices', payload);
      onSaved();
      onClose();
    } catch (e) {
      setFormError(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640 }}>
          <h2>{form.id ? '공지 수정' : '새 공지 작성'}</h2>
          {formError && <div className="error-text">{formError}</div>}
          <div className="field"><label htmlFor="nt-title">제목</label><input id="nt-title" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} /></div>
          <div className="field"><label htmlFor="nt-summary">팝업 요약 (팝업에만 짧게 표시, 일반 텍스트 - 줄바꿈 가능)</label><textarea id="nt-summary" rows={3} value={form.popup_summary} onChange={(e) => setForm((f) => ({ ...f, popup_summary: e.target.value }))} /></div>
          <div className="field">
            <label htmlFor="nt-body">상세 본문 (마크다운 지원 - 제목 #, 굵게 **글자**, 목록 -, 링크 [글자](주소), 표, 이미지 ![설명](https://...))</label>
            <textarea id="nt-body" rows={10} value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} />
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '8px 0' }}>
            <input type="checkbox" checked={form.show_popup} onChange={(e) => setForm((f) => ({ ...f, show_popup: e.target.checked }))} /> 팝업으로 표시
          </label>
          <div className="grid grid-2">
            <div className="field">
              <label>노출 시작(한국시간, 비우면 제한 없음)</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="date" value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
                <input type="time" value={form.startTime} onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))} />
              </div>
            </div>
            <div className="field">
              <label>노출 종료(한국시간, 비우면 제한 없음)</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input type="date" value={form.endDate} onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} />
                <input type="time" value={form.endTime} onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))} />
              </div>
            </div>
          </div>
          <div className="modal-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn-ghost" onClick={() => setPopupPreviewOpen(true)}>팝업 미리보기</button>
              <button className="btn-ghost" onClick={() => setBodyPreviewOpen(true)}>본문 미리보기</button>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn-ghost" onClick={onClose}>취소</button>
              <button className="btn-primary" onClick={save} disabled={saving}>{saving ? '저장 중…' : '저장'}</button>
            </div>
          </div>
        </div>
      </div>

      {popupPreviewOpen && (
        <NoticePopupView
          notice={{ title: form.title, popup_summary: form.popup_summary }}
          onDetail={() => {}}
          onDismiss={() => setPopupPreviewOpen(false)}
          onClose={() => setPopupPreviewOpen(false)}
          previewMode
        />
      )}

      {bodyPreviewOpen && (
        <div className="modal-backdrop" onClick={() => setBodyPreviewOpen(false)} style={{ zIndex: 60 }}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 720 }}>
            <p className="hint-text" style={{ marginTop: 0, color: 'var(--primary-dark)' }}>본문 미리보기 - 상세 페이지와 같은 렌더러입니다</p>
            <h2>{form.title || '(제목 없음)'}</h2>
            <div className="notice-body" dangerouslySetInnerHTML={{ __html: renderNoticeMarkdown(form.body) }} />
            <div className="modal-actions"><button className="btn-primary" onClick={() => setBodyPreviewOpen(false)}>닫기</button></div>
          </div>
        </div>
      )}
    </>
  );
}
