import { useEffect } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import Login from './pages/Login.jsx';
import Recipes from './pages/Recipes.jsx';
import BlendCalculator from './pages/BlendCalculator.jsx';
import BlendBoard from './pages/BlendBoard.jsx';
import BlendCorrection from './pages/BlendCorrection.jsx';
import Production from './pages/Production.jsx';
import Quality from './pages/Quality.jsx';
import SearchDefects from './pages/SearchDefects.jsx';
import Settings from './pages/Settings.jsx';
import Permissions from './pages/Permissions.jsx';
import RecordHub from './pages/RecordHub.jsx';
import RecordDetail from './pages/RecordDetail.jsx';
import CompareRecords from './pages/CompareRecords.jsx';
import More from './pages/More.jsx';
import Notices from './pages/Notices.jsx';
import NoticeDetail from './pages/NoticeDetail.jsx';
import ConfirmDialog from './components/ConfirmDialog.jsx';
import { RequireView } from './components/PermissionGate.jsx';
import { DirtyGuardProvider, useDirtyGuard } from './lib/dirtyGuard.jsx';
import { AuthProvider, useAuth } from './lib/authContext.jsx';
import { SIDEBAR_NAV, BOTTOM_NAV } from './lib/nav.js';
import { startCaptureWatch } from './lib/captureWatch.js';
import Watermark from './components/Watermark.jsx';
import NoticePopup from './components/NoticePopup.jsx';
import HelpMascot from './components/HelpMascot.jsx';

// 기존 /defects 주소(다른 화면의 "불량 대응 작성" 링크 등)로 들어와도 통합 화면(/search)의
// 불량 대응 탭으로 보낸다. 쿼리스트링은 그대로 옮기고 tab=defects를 추가로 지정한다.
function DefectsRedirect() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set('tab', 'defects');
  return <Navigate to={`/search?${params.toString()}`} replace />;
}

// 미저장 변경이 있는 화면에서 다른 메뉴로 빠져나가려 하면 가로채 확인한다.
function GuardedNavLink({ to, end, className, children }) {
  const navigate = useNavigate();
  const guard = useDirtyGuard();
  return (
    <NavLink
      to={to} end={end} className={className}
      onClick={(e) => { e.preventDefault(); guard.guardedNavigate(to, navigate); }}
    >
      {children}
    </NavLink>
  );
}

function Shell() {
  const guard = useDirtyGuard();
  const { user, logout, withinBusinessHours } = useAuth();
  const navigate = useNavigate();
  useEffect(() => { startCaptureWatch(); }, []);
  async function doLogout() {
    await logout();
    navigate('/login', { replace: true });
  }
  return (
    <div className="app-shell">
      <Watermark />
      <NoticePopup />
      <HelpMascot />
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">FN</span>
          <div>
            <div className="brand-title">FoamNote</div>
            <div className="brand-sub">메모리폼 기록관리</div>
          </div>
        </div>
        <nav className="nav">
          {SIDEBAR_NAV.map((item) => (
            <GuardedNavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              {item.label}
            </GuardedNavLink>
          ))}
        </nav>
        {user && (
          <div style={{ marginTop: 20, paddingTop: 14, borderTop: '1px solid var(--border)', fontSize: 12, color: 'var(--text-muted)' }}>
            <div style={{ marginBottom: 6 }}>{user.name || user.username}{user.department ? ` · ${user.department}` : ''}</div>
            <a href="/guide/foamnote-guide.html" target="_blank" rel="noreferrer" className="btn-ghost" style={{ width: '100%', display: 'block', textAlign: 'center', boxSizing: 'border-box', marginBottom: 6, textDecoration: 'none' }}>📖 사용설명</a>
            <button type="button" className="btn-ghost" style={{ width: '100%' }} onClick={doLogout}>로그아웃</button>
          </div>
        )}
      </aside>
      <main className="content">
        {!withinBusinessHours && !user?.is_super_admin && (
          <p className="hint-text" style={{ background: '#fdeee3', padding: '8px 12px', borderRadius: 8, margin: '0 0 10px' }}>
            현재 근무시간(08:30~17:30)이 아니라 모든 권한이 일시적으로 제한됩니다. 지금 사용이 필요하면 [설정 &gt; 시간외 사용 신청]에서 승인을 요청하세요.
          </p>
        )}
        <Routes>
          <Route path="/" element={<RequireView pageKey="blend_board"><BlendBoard /></RequireView>} />
          <Route path="/recipes" element={<RequireView pageKey="recipes"><Recipes /></RequireView>} />
          <Route path="/blend-calc" element={<RequireView pageKey="blend_calc"><BlendCalculator /></RequireView>} />
          <Route path="/blend-correction" element={<RequireView pageKey="blend_correction"><BlendCorrection /></RequireView>} />
          <Route path="/production" element={<RequireView pageKey="production"><Production /></RequireView>} />
          <Route path="/quality" element={<RequireView pageKey="quality"><Quality /></RequireView>} />
          {/* /search 화면은 유사검색·불량대응 두 섹션을 하나의 탭으로 묶어서 보여주므로, 섹션별 진입 차단은
              SearchDefects.jsx 안에서 각 섹션을 개별적으로 감싼다(둘 중 하나만 권한이 있어도 화면 자체는 들어갈 수 있어야 함). */}
          <Route path="/search" element={<SearchDefects />} />
          <Route path="/defects" element={<DefectsRedirect />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/permissions" element={<Permissions />} />
          <Route path="/notices" element={<RequireView pageKey="notices"><Notices /></RequireView>} />
          <Route path="/notices/:id" element={<RequireView pageKey="notices"><NoticeDetail /></RequireView>} />
          <Route path="/record" element={<RecordHub />} />
          <Route path="/records/:id" element={<RequireView pageKey="production"><RecordDetail /></RequireView>} />
          <Route path="/compare" element={<RequireView pageKey="compare"><CompareRecords /></RequireView>} />
          <Route path="/more" element={<More />} />
        </Routes>
      </main>
      <nav className="bottom-nav">
        {BOTTOM_NAV.map((item) => (
          <GuardedNavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `bottom-nav-link${isActive ? ' active' : ''}`}>
            <span className="bottom-nav-icon" aria-hidden="true">{item.icon}</span>
            <span>{item.label}</span>
          </GuardedNavLink>
        ))}
      </nav>
      <ConfirmDialog
        open={!!guard.pending}
        title="작성 중인 내용이 있습니다"
        message="변경한 내용이 저장되지 않았습니다. 다른 메뉴로 이동하면 내용이 사라집니다."
        continueLabel="계속 작성"
        discardLabel="이동"
        onContinue={guard.cancelLeave}
        onDiscard={guard.confirmLeave}
      />
    </div>
  );
}

// 로그인 안 된 사용자는 /login으로 보낸다(세션 확인이 끝나기 전에는 깜빡이며 리다이렉트하지 않도록
// 잠깐 빈 화면만 보여준다). 로그인 화면 자체는 사이드바·하단탭 없이 따로 둔다.
function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.must_change_password) return <Navigate to="/login" replace />;
  return children;
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          path="/*"
          element={
            <RequireAuth>
              <DirtyGuardProvider>
                <Shell />
              </DirtyGuardProvider>
            </RequireAuth>
          }
        />
      </Routes>
    </AuthProvider>
  );
}
