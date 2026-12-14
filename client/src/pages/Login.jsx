import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../lib/authContext.jsx';
import mascotLoginImg from '../assets/mascot-login.png';

export default function Login() {
  const navigate = useNavigate();
  const { login, user, refresh } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [loginMessage, setLoginMessage] = useState('');

  // 로그인 전(비인증) 화면에서도 보여야 하므로 인증 없이 호출되는 공개 엔드포인트를 쓴다.
  useEffect(() => { api.get('/auth/login-message').then((r) => setLoginMessage(r.message || '')).catch(() => {}); }, []);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const loggedInUser = await login(username.trim(), password);
      // must_change_password면 아래 FirstLoginForm 분기가 보이도록 여기서는 이동하지 않는다.
      if (!loggedInUser.must_change_password) navigate('/', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (user?.must_change_password) {
    return <FirstLoginForm user={user} onDone={async () => { await refresh(); navigate('/', { replace: true }); }} />;
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', gap: 12 }}>
      <div className="login-mascot-wrap">
        <img src={mascotLoginImg} alt="" aria-hidden="true" className="login-mascot-img" />
        <a href="/viewer" className="login-mascot-bubble">
          계정 없이 뷰어로 둘러보기
        </a>
      </div>
      {loginMessage && (
        <div className="card" style={{ width: 320, background: '#fdeee3', whiteSpace: 'pre-wrap', fontSize: 13 }}>{loginMessage}</div>
      )}
      <form onSubmit={submit} className="card" style={{ width: 320 }}>
        <div className="page-header" style={{ marginBottom: 14 }}>
          <h1>FoamNote 로그인</h1>
        </div>
        {error && <div className="error-text">{error}</div>}
        <div className="field">
          <label htmlFor="login-username">아이디</label>
          <input id="login-username" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
        </div>
        <div className="field">
          <label htmlFor="login-password">비밀번호</label>
          <input id="login-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <button type="submit" className="btn-primary" style={{ width: '100%' }} disabled={loading || !username || !password}>
          {loading ? '로그인 중…' : '로그인'}
        </button>
      </form>
      <a href="/guide/foamnote-guide.html" target="_blank" rel="noreferrer" className="login-guide-link">
        📖 사용설명 보기
      </a>
    </div>
  );
}

// 최초 로그인(초기 비밀번호를 그대로 쓰고 있는 상태) - 비밀번호 변경은 항상 요구하고, 이름·소속이
// 비어 있던 계정(최초 부트스트랩 관리자)만 추가로 입력받는다.
function FirstLoginForm({ user, onDone }) {
  const [name, setName] = useState(user.name || '');
  const [department, setDepartment] = useState(user.department || '');
  const [email, setEmail] = useState(user.email || '');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const needsProfile = !user.name;

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (newPassword.length < 4) { setError('새 비밀번호를 4자 이상 입력하세요.'); return; }
    if (newPassword !== confirm) { setError('새 비밀번호가 서로 다릅니다.'); return; }
    if (needsProfile && !name.trim()) { setError('이름을 입력하세요.'); return; }
    setSaving(true);
    try {
      await api.put('/auth/me/first-login', { name: name.trim(), department: department.trim(), email: email.trim(), new_password: newPassword });
      await onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)' }}>
      <form onSubmit={submit} className="card" style={{ width: 340 }}>
        <div className="page-header" style={{ marginBottom: 14 }}>
          <h1>처음 로그인하셨네요</h1>
          <p>{needsProfile ? '이름·소속을 입력하고 ' : ''}새 비밀번호로 바꿔야 계속 사용할 수 있습니다.</p>
        </div>
        {error && <div className="error-text">{error}</div>}
        {needsProfile && (
          <>
            <div className="field">
              <label htmlFor="fl-name">이름</label>
              <input id="fl-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            </div>
            <div className="field">
              <label htmlFor="fl-dept">소속</label>
              <input id="fl-dept" value={department} onChange={(e) => setDepartment(e.target.value)} />
            </div>
          </>
        )}
        <div className="field">
          <label htmlFor="fl-email">이메일 (선택 - 계정 잠금 등 알림 수신용)</label>
          <input id="fl-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="fl-new">새 비밀번호</label>
          <input id="fl-new" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="fl-confirm">새 비밀번호 확인</label>
          <input id="fl-confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        <button type="submit" className="btn-primary" style={{ width: '100%' }} disabled={saving}>{saving ? '저장 중…' : '변경하고 시작하기'}</button>
      </form>
    </div>
  );
}
