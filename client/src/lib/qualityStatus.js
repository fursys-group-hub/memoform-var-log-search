// 생산기록 목록(품질검사 초기 목록, 유사검색 초기 목록 등)에서 검사 상태 배지를 공용으로 표시한다.
// 서버 GET /production 응답의 quality_result_count/quality_pass_fail 필드를 사용한다.
export function qualityStatusLabel(r) {
  if (!r.quality_result_count) return '미검사';
  if (r.quality_pass_fail === '합격') return '합격';
  if (r.quality_pass_fail === '불합격') return '불합격';
  return '진행 중'; // 측정값은 입력됐지만 최종 합불판정은 아직 없음(검사자 확인 전) - 미완료 기록
}

export function qualityStatusClass(r) {
  const s = qualityStatusLabel(r);
  return s === '합격' ? 'badge-ok' : s === '불합격' ? 'badge-warn' : 'badge';
}
