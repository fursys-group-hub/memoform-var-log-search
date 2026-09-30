import { Link } from 'react-router-dom';

const ITEMS = [
  { to: '/recipes', label: '레시피', desc: '배합 레시피 등록/관리' },
  { to: '/production', label: '생산기록(상세)', desc: '전체 항목·수정 이력·이전 기록' },
  { to: '/defects', label: '불량 대응', desc: '불량 이력 기록/검색' },
  { to: '/settings', label: '설정', desc: '원료·품질항목·검색 중요도' },
];

export default function More() {
  return (
    <div>
      <div className="page-header">
        <h1>더보기</h1>
      </div>
      <div className="card">
        {ITEMS.map((item) => (
          <Link key={item.to} to={item.to} style={{ display: 'block', padding: '14px 4px', borderBottom: '1px solid var(--border)', textDecoration: 'none', color: 'var(--text)' }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{item.label}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{item.desc}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
