// 전체 메뉴 순서(사이드바/모바일 하단탭/더보기 모두 이 순서를 기준으로 한다):
// 배합표 → 블럭 배합 계산 → 세부배합비 보정 계산 → 생산기록 → 품질검사 → 유사검색·불량대응 → 발포기록 비교 → 레시피 → 공지사항 → 설정 → 권한
// App.jsx(사이드바/하단탭)와 More.jsx(더보기 목록)가 같은 배열을 그대로 써서, 두 화면의 메뉴 명칭·순서가
// 서로 다른 곳에서 각자 관리되다 어긋나는 일이 없게 한다.
export const SIDEBAR_NAV = [
  { to: '/', label: '배합표', end: true },
  { to: '/blend-calc', label: '블럭 배합 계산' },
  { to: '/blend-correction', label: '세부배합비 보정 계산' },
  { to: '/production', label: '생산기록' },
  { to: '/quality', label: '품질검사' },
  { to: '/search', label: '유사검색·불량대응' },
  { to: '/compare', label: '발포기록 비교' },
  { to: '/recipes', label: '레시피' },
  { to: '/notices', label: '공지사항' },
  { to: '/settings', label: '설정' },
  { to: '/permissions', label: '권한' },
];

// 모바일 하단탭에는 전체가 들어가지 않아 위 순서의 앞 4개만 아이콘으로 두고 나머지는 '더보기'에 그 순서대로 둔다.
export const BOTTOM_NAV = [
  { to: '/', label: '배합표', end: true, icon: '🧪' },
  { to: '/blend-calc', label: '블럭 배합 계산', icon: '🧮' },
  { to: '/production', label: '생산기록', icon: '📋' },
  { to: '/quality', label: '품질검사', icon: '🔬' },
  { to: '/more', label: '더보기', icon: '⋯' },
];
