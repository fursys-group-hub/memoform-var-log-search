// [배합표] 모바일 빠른 보기의 마지막 제품·계절 선택을 기기별로 기억한다(서버로 전송되지 않음).
const KEY = 'foamnote_last_blendboard_pick';

export function loadLastBlendBoardPick() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (v && typeof v.product_key === 'string' && typeof v.season === 'string') return v;
  } catch { /* 저장소 접근 불가 시 조용히 무시 */ }
  return null;
}

export function saveLastBlendBoardPick(product_key, season) {
  try { localStorage.setItem(KEY, JSON.stringify({ product_key, season })); } catch { /* 무시 */ }
}
