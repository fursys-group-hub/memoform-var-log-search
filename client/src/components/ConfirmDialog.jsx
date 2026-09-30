// 브라우저 기본 confirm() 대신 쓰는 앱 내부 대화상자. 작성 중 내용 보호 등 짧은 확인에 사용.
export default function ConfirmDialog({ open, title, message, continueLabel = '계속 작성', discardLabel = '작성 취소', onContinue, onDiscard }) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onContinue} style={{ zIndex: 50 }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380 }}>
        {title && <h2>{title}</h2>}
        <p style={{ fontSize: 13 }}>{message}</p>
        <div className="modal-actions">
          <button className="btn-danger" onClick={onDiscard}>{discardLabel}</button>
          <button className="btn-primary" onClick={onContinue}>{continueLabel}</button>
        </div>
      </div>
    </div>
  );
}
