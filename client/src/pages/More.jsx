import { Link } from 'react-router-dom';

// 전체 메뉴 순서(App.jsx SIDEBAR_NAV와 동일): 배합표/블럭배합계산/생산기록/품질검사는
// 모바일 하단탭에 이미 있어 여기서는 그 다음 순서(유사검색·불량대응 → 발포기록 비교 → 레시피 → 설정)부터 둔다.
const ITEMS = [
  { to: '/search', label: '유사검색·불량대응', desc: '레시피/조건 유사 검색, 불량 이력 기록·검색' },
  { to: '/compare', label: '발포기록 비교', desc: '두 발포기록을 나란히 비교(원료·조건·품질·불량대응)' },
  { to: '/recipes', label: '레시피', desc: '배합 레시피 등록/관리' },
  { to: '/settings', label: '설정', desc: '원료·품질항목·검색 중요도' },
  { to: '/record', label: '빠른 기록 바로가기', desc: '생산기록/품질검사/불량대응 중 선택해 바로 작성' },
  { to: '/search?tab=defects', label: '불량 대응 바로 기록', desc: '불량 이력 기록/검색으로 바로 이동' },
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
