// 사용법 안내 마스코트 - 우측 하단 캐릭터를 누르면 현재 화면의 기본 질문 3~5개(또는 검색 결과)를
// 보여주고, 답변은 짧은 설명 + 최대 3단계 + [위치 보기]/[이동] 버튼으로만 구성한다. 입력·저장을
// 대신 실행하지 않고, 권한이 없는 화면으로 이동하면 그 화면의 기존 RequireView/PermissionButton이
// 그대로 '권한 신청하기'를 보여준다(여기서 권한을 별도로 검사하지 않음 - 기존 흐름을 그대로 탄다).
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getDefaultTopicsForPath, searchTopics } from '../lib/helpContent.js';
import { queuePendingHighlight, scrollToAndHighlight, takePendingHighlight } from '../lib/helpHighlight.js';

const HIDDEN_KEY = 'foamnote:help:hidden';

function loadHidden() {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}
function saveHidden(v) {
  try {
    localStorage.setItem(HIDDEN_KEY, v ? '1' : '0');
  } catch {
    // 저장소를 못 쓰면 숨김이 기억되지 않을 뿐 화면 동작에는 지장 없다.
  }
}

export default function HelpMascot() {
  const location = useLocation();
  const navigate = useNavigate();
  const [hidden, setHidden] = useState(loadHidden);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState(null);

  // 화면을 옮기면 답변 보기·검색어를 초기화한다 - 다른 화면의 답변이 열린 채로 남지 않게.
  useEffect(() => {
    setTopic(null);
    setQuery('');
  }, [location.pathname]);

  // [위치 보기]로 다른 화면(또는 같은 화면의 다른 탭 - 쿼리스트링만 바뀌는 경우도 포함)에 이동해 온
  // 경우 - 데이터 로딩·탭 전환으로 요소가 늦게 그려질 수 있어 잠깐 재시도한다.
  useEffect(() => {
    const selector = takePendingHighlight();
    if (!selector) return;
    let cancelled = false;
    let attempts = 0;
    const tick = () => {
      if (cancelled) return;
      if (scrollToAndHighlight(selector)) return;
      attempts += 1;
      if (attempts < 10) setTimeout(tick, 150);
    };
    tick();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search]);

  const defaultTopics = useMemo(() => getDefaultTopicsForPath(location.pathname), [location.pathname]);
  const results = query.trim() ? searchTopics(query) : defaultTopics;

  function goLocate(t) {
    // 경로뿐 아니라 쿼리스트링까지 완전히 같아야 '지금 그대로' 강조한다 - 예: [불량 대응]은 같은
    // /search 경로라도 ?tab=defects로 쿼리가 바뀌어야 그 탭이 열리므로 이동이 필요하다.
    const target = t.linkTo || `${location.pathname}${location.search}`;
    const current = `${location.pathname}${location.search}`;
    if (target === current) {
      scrollToAndHighlight(t.targetSelector);
      return;
    }
    queuePendingHighlight(t.targetSelector);
    navigate(target);
    setOpen(false);
  }

  function goPage(t) {
    navigate(t.linkTo);
    setOpen(false);
  }

  function hide() {
    setHidden(true);
    saveHidden(true);
    setOpen(false);
  }

  if (hidden) {
    return (
      <button
        type="button"
        className="help-mascot-restore"
        onClick={() => {
          setHidden(false);
          saveHidden(false);
        }}
        title="도움말 마스코트 다시 켜기"
        aria-label="도움말 마스코트 다시 켜기"
      >
        ?
      </button>
    );
  }

  return (
    <>
      <button type="button" className="help-mascot-fab" onClick={() => setOpen((o) => !o)} aria-label="도움말 열기" title="사용법 도움말">
        <MascotSvg />
      </button>

      {open && (
        <div className="help-panel" role="dialog" aria-label="사용법 도움말">
          <div className="help-panel-header">
            <strong>무엇을 도와드릴까요?</strong>
            <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>닫기</button>
          </div>

          {!topic ? (
            <>
              <input
                className="help-search-input"
                placeholder="예: 액비 변경, 불량 검색, 시간외 신청…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="도움말 검색"
              />
              <div className="help-topic-list">
                {results.length === 0 ? (
                  <p className="empty">일치하는 도움말이 없습니다. 다른 단어로 찾아보세요.</p>
                ) : (
                  results.map((t) => (
                    <button key={t.id} type="button" className="help-topic-item" onClick={() => setTopic(t)}>
                      {t.question}
                    </button>
                  ))
                )}
              </div>
            </>
          ) : (
            <div className="help-answer">
              <button type="button" className="btn-ghost" onClick={() => setTopic(null)}>← 목록으로</button>
              <h3>{topic.question}</h3>
              <p>{topic.answer}</p>
              {topic.steps?.length > 0 && (
                <ol>
                  {topic.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              )}
              <div className="help-answer-actions">
                {topic.targetSelector ? (
                  <button type="button" className="btn-primary" onClick={() => goLocate(topic)}>위치 보기</button>
                ) : topic.linkTo ? (
                  <button type="button" className="btn-primary" onClick={() => goPage(topic)}>{topic.linkLabel || '이동'}</button>
                ) : null}
              </div>
            </div>
          )}

          <div className="help-panel-footer">
            <button type="button" className="btn-ghost" onClick={hide}>마스코트 숨기기</button>
          </div>
        </div>
      )}
    </>
  );
}

// 참고 캐릭터 이미지(폼 블록 + 안전모 + 조끼)를 가벼운 단색 SVG로 단순화했다 - 아이콘 크기에서는
// 세부 장식(클립보드 등)이 잘 안 보이므로 뺐다.
function MascotSvg() {
  return (
    <svg viewBox="0 0 100 120" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <ellipse cx="33" cy="108" rx="10" ry="7" fill="#F3DFAE" />
      <ellipse cx="67" cy="108" rx="10" ry="7" fill="#F3DFAE" />
      <ellipse cx="13" cy="76" rx="9" ry="11" fill="#F6E7C2" />
      <ellipse cx="88" cy="68" rx="9" ry="11" fill="#F6E7C2" transform="rotate(-20 88 68)" />
      <rect x="14" y="40" width="72" height="66" rx="22" fill="#F8EACB" />
      <rect x="26" y="54" width="15" height="42" rx="6" fill="var(--primary, #7c6ff0)" />
      <rect x="59" y="54" width="15" height="42" rx="6" fill="var(--primary, #7c6ff0)" />
      <rect x="26" y="71" width="15" height="6" fill="#ffffff" opacity="0.85" />
      <rect x="59" y="71" width="15" height="6" fill="#ffffff" opacity="0.85" />
      <path d="M22 42 Q22 8 50 8 Q78 8 78 42 Z" fill="var(--primary-dark, #6355e0)" />
      <rect x="16" y="38" width="68" height="10" rx="5" fill="var(--primary, #7c6ff0)" />
      <ellipse cx="31" cy="73" rx="6" ry="4" fill="#F6B6A0" opacity="0.8" />
      <ellipse cx="69" cy="73" rx="6" ry="4" fill="#F6B6A0" opacity="0.8" />
      <circle cx="38" cy="64" r="4" fill="#2b2320" />
      <circle cx="62" cy="64" r="4" fill="#2b2320" />
      <circle cx="39.3" cy="62.6" r="1.1" fill="#fff" />
      <circle cx="63.3" cy="62.6" r="1.1" fill="#fff" />
      <path d="M43 74 Q50 80 57 74" stroke="#5a4632" strokeWidth="2.6" fill="none" strokeLinecap="round" />
    </svg>
  );
}
