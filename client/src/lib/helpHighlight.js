// 사용법 안내 마스코트의 [위치 보기] - 대상 요소로 스크롤하고 잠깐 강조만 한다(입력·저장은 절대 하지
// 않음). 다른 화면으로 이동해야 하는 경우, 이동 직후에는 아직 요소가 그려지지 않았을 수 있어 이동
// 전에 '찾아야 할 선택자'를 sessionStorage에 남겨 두고 이동한 화면 쪽에서 잠깐 재시도한다.
export const PENDING_HIGHLIGHT_KEY = 'foamnote:help:pending-highlight';

export function scrollToAndHighlight(selector) {
  if (!selector) return false;
  let el;
  try {
    el = document.querySelector(selector);
  } catch {
    return false;
  }
  if (!el) return false;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add('help-highlight');
  setTimeout(() => el.classList.remove('help-highlight'), 2000);
  return true;
}

export function queuePendingHighlight(selector) {
  try {
    sessionStorage.setItem(PENDING_HIGHLIGHT_KEY, selector);
  } catch {
    // 저장소를 못 쓰면 이동 후 강조만 생략된다(이동 자체는 그대로 된다).
  }
}

export function takePendingHighlight() {
  try {
    const selector = sessionStorage.getItem(PENDING_HIGHLIGHT_KEY);
    if (selector) sessionStorage.removeItem(PENDING_HIGHLIGHT_KEY);
    return selector;
  } catch {
    return null;
  }
}
