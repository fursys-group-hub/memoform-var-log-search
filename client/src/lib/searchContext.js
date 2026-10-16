// 검색 화면(Search.jsx)의 조건·결과목록(ID만)·스크롤 위치를 새로고침에도 살아남게 보관한다.
// sessionStorage는 탭을 닫으면 비워지고 다른 탭/기기와 공유되지 않는다.
// 대외비 배합값(원료·생산변수 등)은 절대 담지 않는다 - 조건 값과 결과의 id 목록만 저장한다.
const KEY = 'foamnote:search:v1';

export function loadSearchContext() {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveSearchContext(ctx) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(ctx));
  } catch {
    // 저장소를 쓸 수 없어도(시크릿 모드 등) 화면 동작에는 지장이 없어야 한다.
  }
}

// 검색 결과가 아닌 다른 경로(시편 기록 목록, 불량 대응 연결 등)로 상세 화면에 들어온 경우 호출한다.
// 조건·결과 목록(resultIds)은 그대로 두고 '지금 검색에서 보는 중'이라는 표시만 끈다 -
// 그래야 나중에 실제로 검색 결과를 다시 열었을 때 조건/순서가 여전히 복원된다.
export function markSearchInactive() {
  const ctx = loadSearchContext();
  if (!ctx) return;
  saveSearchContext({ ...ctx, active: false });
}
