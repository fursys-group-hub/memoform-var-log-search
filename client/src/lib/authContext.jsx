import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api/client.js';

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

  const refresh = useCallback(async () => {
    const token = getSessionToken();
    if (!token) { setUser(null); setPermissions({}); setLoading(false); return; }
    try {
      const res = await api.get('/auth/me');
      setUser(res.user);
      setPermissions(res.permissions || {});
    } catch {
      clearSessionToken();
      setUser(null);
      setPermissions({});
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  async function login(username, password) {
    const res = await api.post('/auth/login', { username, password });
    setSessionToken(res.token);
    setUser(res.user);
    setPermissions(res.permissions || {});
    return res.user;
  }

  async function logout() {
    try { await api.post('/auth/logout', {}); } catch { /* 토큰이 이미 무효해도 로컬은 정리한다 */ }
    clearSessionToken();
    setUser(null);
    setPermissions({});
  }

  function can(pageKey, action) {
    return !!permissions[pageKey]?.[action];
  }

  return (
    <AuthContext.Provider value={{ user, permissions, loading, login, logout, can, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
