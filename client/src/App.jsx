import { NavLink, Route, Routes } from 'react-router-dom';
import Dashboard from './pages/Dashboard.jsx';
import Recipes from './pages/Recipes.jsx';
import Production from './pages/Production.jsx';
import Quality from './pages/Quality.jsx';
import Search from './pages/Search.jsx';
import Defects from './pages/Defects.jsx';
import Settings from './pages/Settings.jsx';

const NAV_ITEMS = [
  { to: '/', label: '대시보드', end: true },
  { to: '/recipes', label: '레시피' },
  { to: '/production', label: '생산기록' },
  { to: '/quality', label: '품질검사' },
  { to: '/search', label: '유사검색' },
  { to: '/defects', label: '불량 대응' },
  { to: '/settings', label: '설정' },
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
          {NAV_ITEMS.map((item) => (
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
        </Routes>
      </main>
    </div>
  );
}
