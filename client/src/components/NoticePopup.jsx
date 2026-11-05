// 로그인 후(Shell 마운트 시 1번) 노출 기간에 해당하는 공지 중 최신 1건을 서버에서 받아 팝업으로
// 띄운다. '하루 동안 안 보기'는 서버에 기록되므로 같은 계정의 PC·모바일 모두에 공통 적용된다
// (요청사항). 공지 열람 권한이 없으면 조회 자체를 하지 않는다.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../lib/authContext.jsx';
import NoticePopupView from './NoticePopupView.jsx';

export default function NoticePopup() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [notice, setNotice] = useState(null);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    if (!can('notices', 'view')) return;
    api.get('/notices/popup').then((n) => { if (n) setNotice(n); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!notice || closed) return null;

  async function dismiss() {
    try { await api.post(`/notices/${notice.id}/dismiss`); } catch { /* 기록 실패해도 화면은 닫는다 */ }
    setClosed(true);
  }

  function openDetail() {
    setClosed(true);
    navigate(`/notices?open=${notice.id}`);
  }

  return <NoticePopupView notice={notice} onDetail={openDetail} onDismiss={dismiss} onClose={() => setClosed(true)} />;
}
