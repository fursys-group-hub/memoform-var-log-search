import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, setForbiddenHandler } from '../api/client.js';

const KEY = 'foamnote:session:token';
const AuthContext = createContext(null);

// 근무시간(08:30~17:30 KST) 경계 계산 - epoch ms는 보는 사람의 브라우저 시간대와 무관한 절대값이므로,
// '+9시간 이동 후 UTC getter로 읽기'만으로 KST 벽시계 값을 구할 수 있다(서버 businessHours.js와 동일한 방식).
function kstFieldsFromEpoch(epochMs) {
  const kst = new Date(epochMs + 9 * 3600000);
  return { y: kst.getUTCFullYear(), m: kst.getUTCMonth(), d: kst.getUTCDate(), minutesOfDay: kst.getUTCHours() * 60 + kst.getUTCMinutes() };
}
const BUSINESS_BOUNDARIES = [8 * 60 + 30, 17 * 60 + 30];
function nextBusinessBoundaryEpochMs(nowEpochMs = Date.now()) {
  const { y, m, d, minutesOfDay } = kstFieldsFromEpoch(nowEpochMs);
  const next = BUSINESS_BOUNDARIES.find((b) => b > minutesOfDay);
  const targetDay = next != null ? d : d + 1;
  const targetMin = next != null ? next : BUSINESS_BOUNDARIES[0];
  const asIfUtc = Date.UTC(y, m, targetDay, Math.floor(targetMin / 60), targetMin % 60);
  return asIfUtc - 9 * 3600000;
}

export function getSessionToken() {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
}
export function setSessionToken(token) {
  try { sessionStorage.setItem(KEY, token); } catch { /* 저장소 접근 불가 시 조용히 무시 */ }
}
export function clearSessionToken() {
  try { sessionStorage.removeItem(KEY); } catch { /* 무시 */ }
}

// 로그인 사용자 정보·페이지별 권한을 앱 전체에 제공한다. 버튼 숨김은 여기 can()으로 판단하되,
// 실제 차단은 항상 서버(각 라우트의 requirePermission)가 한다 - 여기 값은 UX 편의용일 뿐이다.
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [permissions, setPermissions] = useState({});
  const [loading, setLoading] = useState(true);
  const [myRequests, setMyRequests] = useState([]); // 대기 중인 내 권한 신청 - 버튼을 '신청됨'으로 표시하는 데 쓴다
  const [tempPermissions, setTempPermissions] = useState([]); // 내 활성 임시 권한(만료 시각 포함) - '내 임시 권한' 표시용
  const [withinBusinessHours, setWithinBusinessHours] = useState(true); // 서버가 내려주는 값 그대로(최종관리자는 항상 true)
  const expiryTimerRef = useRef(null);
  const businessHoursTimerRef = useRef(null);

  const refreshRequests = useCallback(async () => {
    try { setMyRequests(await api.get('/permission-requests/mine')); } catch { /* 로그인 전이거나 실패하면 빈 목록 유지 */ }
  }, []);

  const refresh = useCallback(async () => {
    let token = getSessionToken();
    // 뷰어(데모) 빌드는 로그인 화면 없이 바로 들어간다 - 토큰이 없으면 가짜 토큰을 하나 만들어 둔다
    // (demoMock.js는 어떤 토큰이 와도 항상 로그인된 것으로 응답하므로 이것만으로 충분하다).
    if (!token && import.meta.env.VITE_DEMO_MODE === 'true') {
      token = 'demo-auto-token';
      setSessionToken(token);
    }
    if (!token) { setUser(null); setPermissions({}); setMyRequests([]); setTempPermissions([]); setWithinBusinessHours(true); setLoading(false); return; }
    try {
      const res = await api.get('/auth/me');
      setUser(res.user);
      setPermissions(res.permissions || {});
      setTempPermissions(res.temp_permissions || []);
      setWithinBusinessHours(res.within_business_hours !== false);
      refreshRequests();
    } catch {
      clearSessionToken();
      setUser(null);
      setPermissions({});
      setMyRequests([]);
      setTempPermissions([]);
      setWithinBusinessHours(true);
    } finally {
      setLoading(false);
    }
  }, [refreshRequests]);

  useEffect(() => { refresh(); }, [refresh]);
  // 어딘가에서 403을 받으면(다른 곳에서 방금 권한이 회수됐을 수 있음) 권한을 다시 불러온다 -
  // 화면들은 이미 can()을 그때그때 다시 읽으므로, 이 refresh만으로 저장 버튼 등이 저절로 사라진다.
  useEffect(() => { setForbiddenHandler(refresh); return () => setForbiddenHandler(null); }, [refresh]);
  // 임시 권한은 아무 요청도 없이 시간만 지나도 만료될 수 있다(403을 받을 계기가 없음) - 가장 빨리
  // 만료되는 항목 시각에 맞춰 능동적으로 다시 조회한다. 실제 차단은 항상 서버가 요청마다 하므로, 이
  // 타이머는 화면 표시(열람 중단·저장 버튼 숨김)를 늦지 않게 갱신하기 위한 보조 수단일 뿐이다.
  useEffect(() => {
    if (expiryTimerRef.current) { clearTimeout(expiryTimerRef.current); expiryTimerRef.current = null; }
    if (!tempPermissions.length) return undefined;
    const nextExpiryMs = Math.min(...tempPermissions.map((t) => new Date(t.expires_at).getTime()));
    const delay = Math.min(Math.max(1000, nextExpiryMs - Date.now() + 500), 24 * 60 * 60 * 1000); // 최대 1일 단위로 재확인
    expiryTimerRef.current = setTimeout(refresh, delay);
    return () => { if (expiryTimerRef.current) clearTimeout(expiryTimerRef.current); };
  }, [tempPermissions, refresh]);

  // 근무시간 경계(08:30/17:30 KST)에 맞춰 능동적으로 다시 조회한다 - 아무것도 클릭하지 않아도 경계를
  // 지나는 순간 화면이 '권한 회수됨'/'다시 가능함'으로 자연스럽게 바뀌도록 한다. 실제 차단·허용은
  // 항상 서버가 매 요청마다 다시 계산하므로, 이 타이머는 화면 갱신 시점을 당기는 보조 수단일 뿐이다.
  useEffect(() => {
    if (businessHoursTimerRef.current) { clearTimeout(businessHoursTimerRef.current); businessHoursTimerRef.current = null; }
    if (!user || user.is_super_admin) return undefined;
    const delay = Math.min(Math.max(1000, nextBusinessBoundaryEpochMs() - Date.now() + 500), 24 * 60 * 60 * 1000);
    businessHoursTimerRef.current = setTimeout(refresh, delay);
    return () => { if (businessHoursTimerRef.current) clearTimeout(businessHoursTimerRef.current); };
  }, [user, withinBusinessHours, refresh]);

  async function login(username, password) {
    const res = await api.post('/auth/login', { username, password });
    setSessionToken(res.token);
    setUser(res.user);
    setPermissions(res.permissions || {});
    setTempPermissions(res.temp_permissions || []);
    setWithinBusinessHours(res.within_business_hours !== false);
    refreshRequests();
    return res.user;
  }

  async function logout() {
    try { await api.post('/auth/logout', {}); } catch { /* 토큰이 이미 무효해도 로컬은 정리한다 */ }
    clearSessionToken();
    setUser(null);
    setPermissions({});
    setMyRequests([]);
    setTempPermissions([]);
    setWithinBusinessHours(true);
  }

  function can(pageKey, action) {
    return !!permissions[pageKey]?.[action];
  }

  function hasPendingRequest(pageKey, action) {
    return myRequests.some((r) => r.page_key === pageKey && r.action === action);
  }

  // 이미 그 권한이 있거나 이미 대기 중이면 서버가 중복 생성 없이 그대로 처리한다.
  async function requestPermission(pageKey, action, note) {
    const res = await api.post('/permission-requests', { page_key: pageKey, action, note });
    await refreshRequests();
    return res;
  }

  return (
    <AuthContext.Provider value={{ user, permissions, loading, login, logout, can, refresh, myRequests, hasPendingRequest, requestPermission, tempPermissions, withinBusinessHours }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
