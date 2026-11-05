import { Link } from 'react-router-dom';
import { SIDEBAR_NAV, BOTTOM_NAV } from '../lib/nav.js';

// 더보기 목록은 PC 사이드바와 같은 메뉴 정의(SIDEBAR_NAV)에서, 이미 하단탭에 있는 항목만 빼고 그대로 뽑아
// 쓴다 - 명칭·순서가 두 화면에서 따로 관리되다 어긋나는 일을 막는다. 설명 문구만 이 화면 전용으로 둔다.
const DESCRIPTIONS = {
  '/blend-correction': '레시피 기준 배합을 목표 총투입량/오투입 보정으로 다시 계산',
  '/search': '레시피/조건 유사 검색, 불량 이력 기록·검색',
  '/compare': '두 발포기록을 나란히 비교(원료·조건·품질·불량대응)',
  '/recipes': '배합 레시피 등록/관리',
  '/notices': '운영 공지 확인/작성',
  '/settings': '원료·품질항목·검색 중요도',
  '/permissions': '계정·권한, 변경 기록, 보안 로그',
};
const BOTTOM_PATHS = new Set(BOTTOM_NAV.map((b) => b.to));
const MENU_ITEMS = SIDEBAR_NAV.filter((item) => !BOTTOM_PATHS.has(item.to));

// 메뉴 본문과는 별개로, 자주 쓰는 화면으로 바로 가는 바로가기(메뉴 항목이 아님)는 아래쪽에 따로 둔다.
const SHORTCUTS = [
  { to: '/record', label: '빠른 기록 바로가기', desc: '생산기록/품질검사/불량대응 중 선택해 바로 작성' },
  { to: '/search?tab=defects', label: '불량 대응 바로 기록', desc: '불량 이력 기록/검색으로 바로 이동' },
];

function MoreLink({ to, label, desc }) {
  return (
    <Link to={to} style={{ display: 'block', padding: '14px 4px', borderBottom: '1px solid var(--border)', textDecoration: 'none', color: 'var(--text)', minHeight: 44 }}>
      <div style={{ fontWeight: 600, fontSize: 14 }}>{label}</div>
      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{desc}</div>
    </Link>
  );
}

export default function More() {
  return (
    <div>
      <div className="page-header">
        <h1>더보기</h1>
      </div>
      <div className="card">
        {MENU_ITEMS.map((item) => <MoreLink key={item.to} to={item.to} label={item.label} desc={DESCRIPTIONS[item.to] || ''} />)}
      </div>
      <div className="section-title">바로가기</div>
      <div className="card">
        {SHORTCUTS.map((item) => <MoreLink key={item.to} to={item.to} label={item.label} desc={item.desc} />)}
      </div>
    </div>
  );
}
