import { NavLink, Route, Routes } from 'react-router-dom';
import Dashboard from './pages/Dashboard.jsx';
import Recipes from './pages/Recipes.jsx';
import Production from './pages/Production.jsx';
import Quality from './pages/Quality.jsx';
import Search from './pages/Search.jsx';
import Defects from './pages/Defects.jsx';
import Settings from './pages/Settings.jsx';
import QuickEntry from './pages/QuickEntry.jsx';
import RecordHub from './pages/RecordHub.jsx';
import More from './pages/More.jsx';

const SIDEBAR_NAV = [
  { to: '/', label: '대시보드', end: true },
  { to: '/quick', label: '빠른 기록' },
  { to: '/production', label: '생산기록(상세)' },
  { to: '/quality', label: '품질검사' },
  { to: '/search', label: '유사검색' },
  { to: '/defects', label: '불량 대응' },
  { to: '/recipes', label: '레시피' },
  { to: '/settings', label: '설정' },
];

const BOTTOM_NAV = [
  { to: '/', label: '홈', end: true, icon: '🏠' },
  { to: '/record', label: '기록', icon: '📝' },
  { to: '/search', label: '검색', icon: '🔍' },
  { to: '/more', label: '더보기', icon: '⋯' },
];

export default function App() {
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
            <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="content">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/recipes" element={<Recipes />} />
          <Route path="/production" element={<Production />} />
          <Route path="/quality" element={<Quality />} />
          <Route path="/search" element={<Search />} />
          <Route path="/defects" element={<Defects />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/quick" element={<QuickEntry />} />
          <Route path="/record" element={<RecordHub />} />
          <Route path="/more" element={<More />} />
        </Routes>
      </main>
      <nav className="bottom-nav">
        {BOTTOM_NAV.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `bottom-nav-link${isActive ? ' active' : ''}`}>
            <span className="bottom-nav-icon" aria-hidden="true">{item.icon}</span>
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
