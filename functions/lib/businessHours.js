// 근무시간(08:30~17:30, 한국시간) 외 권한 자동 회수 - 서버 시각 기준(클라이언트 시각은 신뢰하지 않는다).
// Cloudflare Workers의 Date는 항상 UTC이므로, KST 변환은 분 단위로 더해서 UTC getter로 읽는다
// (client/src/lib/kstDate.js와 같은 방식 - 로컬 타임존 보정이 필요 없는 서버판).
const BUSINESS_START_MIN = 8 * 60 + 30; // 08:30
const BUSINESS_END_MIN = 17 * 60 + 30; // 17:30

function kstMinutesOfDay(now) {
  const kst = new Date(now.getTime() + 9 * 3600000);
  return kst.getUTCHours() * 60 + kst.getUTCMinutes();
}

function kstDateString(now) {
  const kst = new Date(now.getTime() + 9 * 3600000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${kst.getUTCFullYear()}-${pad(kst.getUTCMonth() + 1)}-${pad(kst.getUTCDate())}`;
}

export function isWithinBusinessHours(now = new Date()) {
  const m = kstMinutesOfDay(now);
  return m >= BUSINESS_START_MIN && m <= BUSINESS_END_MIN;
}

function timeToMinutes(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
}

// 오늘(KST) 날짜로 승인된 시간외 사용 신청 중, 지금(KST 시각)이 그 구간에 포함되는 것이 있는지 확인한다.
export async function hasApprovedAfterHoursException(db, userId, now = new Date()) {
  const date = kstDateString(now);
  const minutes = kstMinutesOfDay(now);
  const { results } = await db
    .prepare("SELECT start_time, end_time FROM business_hours_exceptions WHERE user_id = ? AND requested_date = ? AND status = 'approved'")
    .bind(userId, date)
    .all();
  return results.some((r) => minutes >= timeToMinutes(r.start_time) && minutes <= timeToMinutes(r.end_time));
}

export async function isWithinAllowedHours(db, userId, now = new Date()) {
  if (isWithinBusinessHours(now)) return true;
  return hasApprovedAfterHoursException(db, userId, now);
}
