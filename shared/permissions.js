// 페이지별 권한 레지스트리 - 프런트(사용자·권한 관리 화면의 체크박스 그리드)와 백엔드
// (requirePermission 미들웨어의 page_key 유효성 검사)가 같은 목록을 쓴다. 여기만 고치면 양쪽에
// 함께 반영된다. hasPurge: true인 페이지만 '최종 삭제' 체크박스를 보여준다(실제 영구삭제 기능이
// 있는 곳만 - materials는 삭제 엔드포인트가 사용중 여부에 따라 서버가 소프트/하드를 알아서
// 판단하므로 '삭제' 권한 하나로 묶는다).
export const PAGE_KEYS = [
  { key: 'recipes', label: '레시피', hasPurge: true },
  { key: 'materials', label: '원료 및 하위 구성', hasPurge: false },
  { key: 'production', label: '생산기록', hasPurge: false },
  { key: 'quality', label: '품질검사', hasPurge: false },
  { key: 'defects', label: '불량대응', hasPurge: false },
  { key: 'search', label: '유사검색', hasPurge: false },
  { key: 'blend_calc', label: '블럭 배합 계산(계산 이력)', hasPurge: true },
  { key: 'blend_board', label: '배합표', hasPurge: false },
  { key: 'blend_correction', label: '세부배합비 보정 계산', hasPurge: false },
  // 생산기록 열람 권한과 분리된 별도 권한이다 - 생산기록만 허용된 계정이 비교 화면까지 자동으로
  // 열리는 버그가 있었다(화면 자체는 /api/production을 그대로 재사용하므로, 비교 화면을 쓰려면
  // 이 권한과 'production' 열람 권한이 둘 다 있어야 한다).
  { key: 'compare', label: '발포기록 비교', hasPurge: false },
  { key: 'settings.quality_items', label: '설정 > 품질검사 항목', hasPurge: false },
  { key: 'settings.quality_specs', label: '설정 > 품질 규격', hasPurge: false },
  { key: 'settings.similarity', label: '설정 > 유사검색 가중치', hasPurge: false },
  { key: 'settings.defect_types', label: '설정 > 불량 유형', hasPurge: false },
  { key: 'settings.foam_size', label: '설정 > 사이즈·보정계수', hasPurge: false },
  { key: 'settings.board_mapping', label: '설정 > 배합표 매핑', hasPurge: false },
  { key: 'settings.weather_location', label: '설정 > 날씨 위치', hasPurge: false },
  // 로그인 화면 메시지는 전용 권한이 없다 - 요청사항대로 로그인한 누구나 조회·수정할 수 있다
  // (functions/api/routes/settings.js의 GET/PUT /login-message 참고).
  // 설정 > 원료 기준 탭은 아래 'materials' 권한을, 설정 > 재활성화 리스트 탭은 'recipes'/'blend_calc' 열람
  // 권한을 그대로 재사용한다(같은 API를 그대로 쓰는 화면이라 별도 권한 키를 두지 않는다).
  { key: 'users', label: '사용자·권한 관리', hasPurge: true },
  { key: 'audit_log', label: '변경 기록', hasPurge: false },
  { key: 'notices', label: '공지사항', hasPurge: false },
];

export const PAGE_KEY_SET = new Set(PAGE_KEYS.map((p) => p.key));
export const ACTIONS = ['view', 'create', 'edit', 'delete', 'purge'];

export function pageHasPurge(pageKey) {
  return PAGE_KEYS.find((p) => p.key === pageKey)?.hasPurge ?? false;
}
