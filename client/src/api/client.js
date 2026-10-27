// 요청 바디를 직렬화한다. 실수로 이벤트·DOM 객체 등 순환참조가 있는 값을 넘기면
// JSON.stringify가 터지는데, 그 기술적 오류 문구를 화면에 그대로 보여주지 않고
// 콘솔에 자세히 남긴 뒤 사용자에게는 이해할 수 있는 안내만 던진다.
function safeStringify(data) {
  if (data === undefined) return undefined;
  try {
    return JSON.stringify(data);
  } catch (e) {
    console.error('요청 데이터를 직렬화할 수 없습니다(순환 참조 등 내부 오류):', e, data);
    throw new Error('요청을 처리할 수 없습니다. 입력값을 확인하고 다시 시도해주세요.');
  }
}

async function request(path, options = {}) {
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
