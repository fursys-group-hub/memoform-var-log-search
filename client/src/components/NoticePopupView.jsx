// 공지 팝업 - 실제 사용자 팝업(NoticePopup.jsx)과 작성 화면의 '팝업 미리보기'가 같은 화면을 쓴다.
// 전역 .modal 규칙은 모바일(≤860px)에서 height:100vh(전체화면)로 강제하는데, 공지 팝업은 요청사항대로
// "내용 높이에 맞춰야" 하므로 인라인 스타일로 그 규칙을 덮어쓴다(인라인이 미디어쿼리보다 항상 우선).
export default function NoticePopupView({ notice, onDetail, onDismiss, onClose, previewMode = false }) {
  return (
    <div className="modal-backdrop" onClick={onClose} style={{ zIndex: 60 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420, height: 'auto', maxHeight: '80vh', borderRadius: 'var(--radius)' }}>
        {previewMode && <p className="hint-text" style={{ marginTop: 0, color: 'var(--primary-dark)' }}>미리보기 - 아직 게시되지 않았습니다</p>}
        <h2>{notice.title || '(제목 없음)'}</h2>
        <p style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{notice.popup_summary || '(팝업 요약이 비어 있습니다)'}</p>
        <div className="modal-actions">
          <button className="btn-ghost" onClick={onDismiss}>{previewMode ? '닫기' : '하루 동안 안 보기'}</button>
          {!previewMode && <button className="btn-primary" onClick={onDetail}>자세히 보기</button>}
        </div>
      </div>
    </div>
  );
}
