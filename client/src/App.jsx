import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import Recipes from './pages/Recipes.jsx';
import BlendCalculator from './pages/BlendCalculator.jsx';
import BlendBoard from './pages/BlendBoard.jsx';
import BlendCorrection from './pages/BlendCorrection.jsx';
import Production from './pages/Production.jsx';
import Quality from './pages/Quality.jsx';
import SearchDefects from './pages/SearchDefects.jsx';
import Settings from './pages/Settings.jsx';
import RecordHub from './pages/RecordHub.jsx';
import RecordDetail from './pages/RecordDetail.jsx';
import CompareRecords from './pages/CompareRecords.jsx';
import More from './pages/More.jsx';
import ConfirmDialog from './components/ConfirmDialog.jsx';
import { DirtyGuardProvider, useDirtyGuard } from './lib/dirtyGuard.jsx';

// 전체 메뉴 순서(사이드바/모바일 하단탭/더보기 모두 이 순서를 기준으로 한다):
// 배합표 → 블럭 배합 계산 → 세부배합비 보정 계산 → 생산기록 → 품질검사 → 유사검색·불량대응 → 발포기록 비교 → 레시피 → 설정
const SIDEBAR_NAV = [
  { to: '/', label: '배합표', end: true },
  { to: '/blend-calc', label: '블럭 배합 계산' },
  { to: '/blend-correction', label: '세부배합비 보정 계산' },
  { to: '/production', label: '생산기록' },
  { to: '/quality', label: '품질검사' },
  { to: '/search', label: '유사검색·불량대응' },
  { to: '/compare', label: '발포기록 비교' },
  { to: '/recipes', label: '레시피' },
  { to: '/settings', label: '설정' },
];

// 모바일 하단탭에는 전체가 들어가지 않아 위 순서의 앞 4개만 아이콘으로 두고 나머지는 '더보기'에 그 순서대로 둔다.
const BOTTOM_NAV = [
  { to: '/', label: '배합표', end: true, icon: '🧪' },
  { to: '/blend-calc', label: '계산', icon: '🧮' },
  { to: '/production', label: '생산기록', icon: '📋' },
  { to: '/quality', label: '품질검사', icon: '🔬' },
  { to: '/more', label: '더보기', icon: '⋯' },
];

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
  return (
    <div className="app-shell">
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
      </aside>
      <main className="content">
        <Routes>
          <Route path="/" element={<BlendBoard />} />
          <Route path="/recipes" element={<Recipes />} />
          <Route path="/blend-calc" element={<BlendCalculator />} />
          <Route path="/blend-correction" element={<BlendCorrection />} />
          <Route path="/production" element={<Production />} />
          <Route path="/quality" element={<Quality />} />
          <Route path="/search" element={<SearchDefects />} />
          <Route path="/defects" element={<DefectsRedirect />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/record" element={<RecordHub />} />
          <Route path="/records/:id" element={<RecordDetail />} />
          <Route path="/compare" element={<CompareRecords />} />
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

export default function App() {
  return (
    <DirtyGuardProvider>
      <Shell />
    </DirtyGuardProvider>
  );
}
