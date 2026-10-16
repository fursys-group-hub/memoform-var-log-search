// 설정 화면 로그인 토큰 보관 - 탭을 닫으면 사라진다(sessionStorage). 토큰 자체는 서버가 서명한
// 만료시간 문자열이라 여기 저장해도 비밀번호가 노출되지는 않는다.
const KEY = 'foamnote:settings:token';

export function getSettingsToken() {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
}

export function setSettingsToken(token) {
  try { sessionStorage.setItem(KEY, token); } catch {}
}

export function clearSettingsToken() {
  try { sessionStorage.removeItem(KEY); } catch {}
}
