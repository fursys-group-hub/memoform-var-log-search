// 로컬 타임존 기준 YYYY-MM-DD. new Date().toISOString()은 UTC라 자정 전후(한국 기준 0~9시)에
// '오늘'이 하루 어긋나는 문제가 있었다 - toLocaleDateString('en-CA')는 로컬 타임존의 날짜를 이 형식으로 준다.
export function todayLocal() {
  return new Date().toLocaleDateString('en-CA');
}

export function daysAgoLocal(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toLocaleDateString('en-CA');
}
