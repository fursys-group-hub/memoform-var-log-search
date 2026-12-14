// 요청 바디를 직렬화한다. 실수로 이벤트·DOM 객체 등 순환참조가 있는 값을 넘기면
// JSON.stringify가 터지는데, 그 기술적 오류 문구를 화면에 그대로 보여주지 않고
// 콘솔에 자세히 남긴 뒤 사용자에게는 이해할 수 있는 안내만 던진다.
// 403(권한 없음) 응답이 오면 화면이 들고 있는 권한 정보가 오래된 것일 수 있다(다른 곳에서 방금
// 권한이 회수됨 등). authContext가 로그인 시 자신의 refresh()를 등록해 두면, 여기서 그걸 불러
// can()이 최신 권한을 반영하게 한다 - client.js는 React를 모르므로 직접 import하지 않고 이 콜백만 쓴다.
let onForbidden = null;
export function setForbiddenHandler(fn) { onForbidden = fn; }

function safeStringify(data) {
  if (data === undefined) return undefined;
  try {
    return JSON.stringify(data);
  } catch (e) {
    console.error('요청 데이터를 직렬화할 수 없습니다(순환 참조 등 내부 오류):', e, data);
    throw new Error('요청을 처리할 수 없습니다. 입력값을 확인하고 다시 시도해주세요.');
  }
}

// 뷰어(데모) 빌드(VITE_DEMO_MODE=true)에서는 실제 서버를 전혀 호출하지 않고 가짜 데이터로만
// 응답한다 - 이 분기를 타지 않는 일반 빌드는 기존 동작과 완전히 동일하다.
async function request(path, options = {}) {
  if (import.meta.env.VITE_DEMO_MODE === 'true') {
    const { demoRequest } = await import('./demoMock.js');
    return demoRequest(path, options);
  }
  let res;
  const headers = { 'Content-Type': 'application/json' };
  try {
    const token = sessionStorage.getItem('foamnote:session:token');
    if (token) headers['X-Session-Token'] = token;
  } catch {}
  try {
    // 저장/삭제 직후 같은 URL로 다시 조회해도 브라우저가 캐시된 이전 응답을 그대로 돌려주지 않도록
    // 항상 네트워크에서 새로 받아온다(목록이 바뀐 뒤에도 안 바뀐 것처럼 보이는 문제 방지).
    res = await fetch(`/api${path}`, {
      ...options,
      headers,
      cache: 'no-store',
    });
  } catch (e) {
    console.error(`네트워크 요청 실패 (${path}):`, e);
    throw new Error('서버에 연결할 수 없습니다. 네트워크 상태를 확인하고 다시 시도해주세요.');
  }
  if (!res.ok) {
    let message = `요청 실패 (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {}
    // 로그인 자체 요청은 401이 '비밀번호 오류'를 뜻하므로 여기서 세션을 지우거나 리다이렉트하지 않는다.
    if (res.status === 401 && path !== '/auth/login') {
      try { sessionStorage.removeItem('foamnote:session:token'); } catch {}
      if (!window.location.pathname.startsWith('/login')) window.location.assign('/login');
    }
    if (res.status === 403) onForbidden?.();
    throw new Error(message);
  }
  if (res.status === 204) return null;
  return res.json();
}

export const api = {
  get: (path) => request(path),
  post: (path, data) => request(path, { method: 'POST', body: safeStringify(data) }),
  put: (path, data) => request(path, { method: 'PUT', body: safeStringify(data) }),
  del: (path) => request(path, { method: 'DELETE' }),
};
