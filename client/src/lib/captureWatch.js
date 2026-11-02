// 캡쳐 시도 추적(최선 노력) - PrintScreen 키 입력, 인쇄 시도, 화면 이탈만 감지한다. 브라우저 구조상
// OS 레벨 캡쳐(스니핑 도구 등)·휴대폰 촬영은 어떤 웹사이트도 감지할 수 없다 - 이건 "완전 차단"이 아니라
// "추적·억제"용이다. 리스너는 App.jsx에서 로그인 후 단 한 번만 등록한다(페이지별로 다시 등록하지 않음).
import { api } from '../api/client.js';

let currentContextLabel = '';
export function setCaptureContext(label) {
  currentContextLabel = label || '';
}

let lastHiddenReportAt = 0;
const HIDDEN_DEBOUNCE_MS = 5000; // 탭 전환을 반복해도 5초 안에는 한 번만 기록(로그 폭주 방지)

function report(eventType) {
  api
    .post('/security/capture-log', {
      event_type: eventType,
      page_path: window.location.pathname,
      context_label: currentContextLabel || null,
    })
    .catch(() => {}); // 기록 실패가 화면 사용을 막지 않는다(조용히 무시)
}

let started = false;
export function startCaptureWatch() {
  if (started) return; // 중복 등록 방지(StrictMode 등으로 두 번 호출돼도 리스너는 한 번만)
  started = true;

  // PrintScreen keyup - 많은 브라우저/OS 조합(특히 Windows의 PrintScreen)은 이 이벤트 자체가 전혀
  // 발생하지 않는다(OS가 먼저 가로챔). 발생하는 환경에서만 잡히는 보조 신호일 뿐이다.
  document.addEventListener('keyup', (e) => {
    if (e.key === 'PrintScreen') report('printscreen');
  });

  // 인쇄 시도(Ctrl+P, 브라우저 인쇄 메뉴) - beforeprint는 신뢰도 높게 발생한다.
  window.addEventListener('beforeprint', () => report('print'));

  // 화면 이탈(탭 전환·창 최소화 등) - 매 전환마다 기록하면 노이즈가 심해 디바운스한다.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    const now = Date.now();
    if (now - lastHiddenReportAt < HIDDEN_DEBOUNCE_MS) return;
    lastHiddenReportAt = now;
    report('visibility_hidden');
  });
}
