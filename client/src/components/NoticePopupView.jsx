// 공지 팝업 - 실제 사용자 팝업(NoticePopup.jsx)과 작성 화면의 '팝업 미리보기'가 같은 화면을 쓴다.
// 전역 .modal 규칙은 모바일(≤860px)에서 height:100vh(전체화면)로 강제하는데, 공지 팝업은 요청사항대로
// "내용 높이에 맞춰야" 하므로 인라인 스타일로 그 규칙을 덮어쓴다(인라인이 미디어쿼리보다 항상 우선).
//
// position: 여러 건을 넘겨볼 때만 { index, total, onPrev, onNext }를 넘긴다(1건이면 null - 이동 버튼 숨김).
export default function NoticePopupView({ notice, onDetail, onDismiss, onClose, previewMode = false, position = null }) {
  return (
    <div className="modal-backdrop" onClick={onClose} style={{ zIndex: 60 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420, height: 'auto', maxHeight: '80vh', borderRadius: 'var(--radius)' }}>
        {previewMode && <p className="hint-text" style={{ marginTop: 0, color: 'var(--primary-dark)' }}>미리보기 - 아직 게시되지 않았습니다</p>}
        {position && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <button type="button" className="btn-ghost" style={{ padding: '2px 10px', fontSize: 12 }} onClick={position.onPrev} disabled={position.index === 0}>이전</button>
            <span className="hint-text" style={{ margin: 0 }}>{position.index + 1} / {position.total}</span>
            <button type="button" className="btn-ghost" style={{ padding: '2px 10px', fontSize: 12 }} onClick={position.onNext} disabled={position.index === position.total - 1}>다음</button>
          </div>
        )}
        <h2>{notice.title || '(제목 없음)'}</h2>
        <p style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{notice.popup_summary || '(팝업 요약이 비어 있습니다)'}</p>
        <div className="modal-actions">
          {!previewMode && <button className="btn-ghost" onClick={onClose}>닫기</button>}
          <button className="btn-ghost" onClick={onDismiss}>{previewMode ? '닫기' : '하루 동안 안 보기'}</button>
          {!previewMode && <button className="btn-primary" onClick={onDetail}>자세히 보기</button>}
        </div>
      </div>
    </div>
  );
}
