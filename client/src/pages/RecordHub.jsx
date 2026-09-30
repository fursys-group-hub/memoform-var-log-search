import { Link } from 'react-router-dom';

const ITEMS = [
  { to: '/quick', label: '발포 시편 기록', desc: '제품 선택 → 기준대로/변경사항 → 측정값 → 저장' },
  { to: '/quality', label: '품질검사', desc: '기록된 시편의 품질검사 입력' },
  { to: '/defects', label: '불량 대응', desc: '불량 발생·조치 기록' },
];

export default function RecordHub() {
  return (
    <div>
      <div className="page-header">
        <h1>기록</h1>
        <p>어떤 기록을 작성할까요?</p>
      </div>
      <div className="card">
        {ITEMS.map((item) => (
          <Link key={item.to} to={item.to} style={{ display: 'block', padding: '16px 4px', borderBottom: '1px solid var(--border)', textDecoration: 'none', color: 'var(--text)' }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{item.label}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{item.desc}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
