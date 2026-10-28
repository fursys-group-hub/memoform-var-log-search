import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, setForbiddenHandler } from '../api/client.js';

const KEY = 'foamnote:session:token';
const AuthContext = createContext(null);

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
  const expiryTimerRef = useRef(null);

  const refreshRequests = useCallback(async () => {
    try { setMyRequests(await api.get('/permission-requests/mine')); } catch { /* 로그인 전이거나 실패하면 빈 목록 유지 */ }
  }, []);

  const refresh = useCallback(async () => {
    const token = getSessionToken();
    if (!token) { setUser(null); setPermissions({}); setMyRequests([]); setTempPermissions([]); setLoading(false); return; }
    try {
      const res = await api.get('/auth/me');
      setUser(res.user);
      setPermissions(res.permissions || {});
      setTempPermissions(res.temp_permissions || []);
      refreshRequests();
    } catch {
      clearSessionToken();
      setUser(null);
      setPermissions({});
      setMyRequests([]);
      setTempPermissions([]);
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

  async function login(username, password) {
    const res = await api.post('/auth/login', { username, password });
    setSessionToken(res.token);
    setUser(res.user);
    setPermissions(res.permissions || {});
    setTempPermissions(res.temp_permissions || []);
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
    <AuthContext.Provider value={{ user, permissions, loading, login, logout, can, refresh, myRequests, hasPendingRequest, requestPermission, tempPermissions }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
