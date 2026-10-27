import { createContext, useCallback, useContext, useEffect, useState } from 'react';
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

  const refreshRequests = useCallback(async () => {
    try { setMyRequests(await api.get('/permission-requests/mine')); } catch { /* 로그인 전이거나 실패하면 빈 목록 유지 */ }
  }, []);

  const refresh = useCallback(async () => {
    const token = getSessionToken();
    if (!token) { setUser(null); setPermissions({}); setMyRequests([]); setLoading(false); return; }
    try {
      const res = await api.get('/auth/me');
      setUser(res.user);
      setPermissions(res.permissions || {});
      refreshRequests();
    } catch {
      clearSessionToken();
      setUser(null);
      setPermissions({});
      setMyRequests([]);
    } finally {
      setLoading(false);
    }
  }, [refreshRequests]);

  useEffect(() => { refresh(); }, [refresh]);
  // 어딘가에서 403을 받으면(다른 곳에서 방금 권한이 회수됐을 수 있음) 권한을 다시 불러온다 -
  // 화면들은 이미 can()을 그때그때 다시 읽으므로, 이 refresh만으로 저장 버튼 등이 저절로 사라진다.
  useEffect(() => { setForbiddenHandler(refresh); return () => setForbiddenHandler(null); }, [refresh]);

  async function login(username, password) {
    const res = await api.post('/auth/login', { username, password });
    setSessionToken(res.token);
    setUser(res.user);
    setPermissions(res.permissions || {});
    refreshRequests();
    return res.user;
  }

  async function logout() {
    try { await api.post('/auth/logout', {}); } catch { /* 토큰이 이미 무효해도 로컬은 정리한다 */ }
    clearSessionToken();
    setUser(null);
    setPermissions({});
    setMyRequests([]);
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
    <AuthContext.Provider value={{ user, permissions, loading, login, logout, can, refresh, myRequests, hasPendingRequest, requestPermission }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
