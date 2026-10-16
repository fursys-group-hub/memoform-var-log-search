// 블럭 배합 계산 이력·PNG 생성일시 표시 공용 - 저장된 시각(UTC)은 그대로 두고 화면에 보여줄 때만
// 한국시간(KST, UTC+9)으로 변환해 'YYYY_MM_DD(요일) HH:mm:ss' 형식(24시간제, 초 단위)으로 만든다.
const WEEKDAYS = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

function pad(n) {
  return String(n).padStart(2, '0');
}

function toKstParts(input) {
  const date = input instanceof Date ? input : new Date(input);
  const utcMs = date.getTime() + date.getTimezoneOffset() * 60000;
  const kst = new Date(utcMs + 9 * 3600000);
  return {
    year: kst.getFullYear(), month: kst.getMonth() + 1, day: kst.getDate(),
    hours: kst.getHours(), minutes: kst.getMinutes(), seconds: kst.getSeconds(),
    weekday: WEEKDAYS[kst.getDay()],
  };
}

// 예: 2026_10_08(목요일) 14:05:09
export function formatKstDisplay(input = new Date()) {
  const p = toKstParts(input);
  return `${p.year}_${pad(p.month)}_${pad(p.day)}(${p.weekday}) ${pad(p.hours)}:${pad(p.minutes)}:${pad(p.seconds)}`;
}

// 한국시간 기준 날짜만('YYYY-MM-DD') - 등록일(created_at)과 발포일(production_date)을 혼동하지 않도록
// 항상 이 함수로 날짜 경계를 계산한다.
export function toKstDateString(input = new Date()) {
  const p = toKstParts(input);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

// 한국시간 기준 '오늘'로부터 n일 전 날짜('YYYY-MM-DD'). n=0이면 오늘.
export function kstDaysAgoDateString(n, from = new Date()) {
  const date = from instanceof Date ? from : new Date(from);
  const utcMs = date.getTime() + date.getTimezoneOffset() * 60000;
  const kst = new Date(utcMs + 9 * 3600000);
  kst.setDate(kst.getDate() - n);
  return `${kst.getFullYear()}-${pad(kst.getMonth() + 1)}-${pad(kst.getDate())}`;
}
