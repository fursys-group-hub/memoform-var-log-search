// 작업자는 최초 선택 후 화면에 유지되지만(연속 작업 시 매번 다시 고르지 않도록) 언제든 바꿀 수 있다.
// 브라우저(기기)별 로컬 저장소에만 남으며 서버로 전송되지 않는다.
const KEY = 'foamnote_last_worker';

export function loadLastWorker() {
  try { return localStorage.getItem(KEY) || ''; } catch { return ''; }
}

export function saveLastWorker(v) {
  try { if (v && v.trim()) localStorage.setItem(KEY, v.trim()); } catch { /* 저장소 접근 불가 시 조용히 무시 */ }
}
