// 로그인 후(Shell 마운트 시 1번) 노출 기간에 해당하는 공지 전체를 서버에서 받아 최신순으로 넘겨볼 수
// 있는 팝업으로 띄운다('하루 동안 안 보기'는 서버에 기록되므로 같은 계정의 PC·모바일 모두에 공통
// 적용된다). 공지 열람 권한이 없으면 조회 자체를 하지 않는다.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../lib/authContext.jsx';
import NoticePopupView from './NoticePopupView.jsx';

export default function NoticePopup() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [notices, setNotices] = useState([]);
  const [index, setIndex] = useState(0);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    if (!can('notices', 'view')) return;
    api.get('/notices/popup').then((list) => setNotices(Array.isArray(list) ? list : [])).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (closed || notices.length === 0) return null;
  const current = notices[Math.min(index, notices.length - 1)];

  // 현재 공지만 '하루 동안 안 보기' 처리하고 목록에서 뺀다 - 같은 자리(index)에 다음 공지가 자연스럽게
  // 온다. 더 남은 공지가 없으면 notices가 빈 배열이 되어 위 조건에서 팝업이 자동으로 닫힌다.
  async function dismiss() {
    const dismissedId = current.id;
    try { await api.post(`/notices/${dismissedId}/dismiss`); } catch { /* 기록 실패해도 화면은 다음으로 넘어간다 */ }
    setNotices((list) => {
      const next = list.filter((n) => n.id !== dismissedId);
      setIndex((i) => Math.min(i, Math.max(0, next.length - 1)));
      return next;
    });
  }

  function openDetail() {
    setClosed(true);
    navigate(`/notices/${current.id}`);
  }

  const position = notices.length > 1
    ? { index, total: notices.length, onPrev: () => setIndex((i) => Math.max(0, i - 1)), onNext: () => setIndex((i) => Math.min(notices.length - 1, i + 1)) }
    : null;

  return (
    <NoticePopupView notice={current} onDetail={openDetail} onDismiss={dismiss} onClose={() => setClosed(true)} position={position} />
  );
}
