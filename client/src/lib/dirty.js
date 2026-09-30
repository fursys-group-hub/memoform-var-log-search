// 폼이 최초 로드 상태에서 바뀌었는지 얕게 비교(브라우저 저장소에 쓰지 않는 순수 메모리 비교).
export function isDirty(initial, current) {
  if (!initial || !current) return false;
  return JSON.stringify(initial) !== JSON.stringify(current);
}
