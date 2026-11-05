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

// 임시 권한 만료 시각 직접 지정 입력용 - 사람이 입력한 한국시간 벽시계 값('YYYY-MM-DD', 'HH:MM')을
// 브라우저/OS 시간대와 무관하게 UTC ISO 문자열로 바꾼다(KST = UTC+9, 날짜·시각 입력은 늘 한국시간 기준).
export function kstLocalToUtcIso(dateStr, timeStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = (timeStr || '00:00').split(':').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hh, mm) - 9 * 3600000;
  return new Date(utcMs).toISOString();
}

// kstLocalToUtcIso의 역변환 - 저장된 UTC ISO 값을 날짜·시각 입력칸(각각 'YYYY-MM-DD', 'HH:MM')에
// 다시 채워 넣을 때 쓴다(공지사항 노출 시작·종료 시각 수정 화면 등). 비어 있으면 빈 문자열 둘을 돌려준다.
export function utcIsoToKstParts(iso) {
  if (!iso) return { date: '', time: '' };
  const p = toKstParts(iso);
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hours)}:${pad(p.minutes)}` };
}

// 만료까지 남은 시간을 'N일 N시간 남음' 등으로 - 임시 권한 목록·내 권한 표시용.
export function formatRemaining(expiresAtIso, now = new Date()) {
  const diffMs = new Date(expiresAtIso).getTime() - now.getTime();
  if (diffMs <= 0) return '만료됨';
  const totalMin = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}일 ${hours}시간 남음`;
  if (hours > 0) return `${hours}시간 ${mins}분 남음`;
  return `${mins}분 남음`;
}
