import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import ResponsiveTable from '../components/ResponsiveTable.jsx';

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/dashboard').then(setData).catch((e) => setError(e.message));
  }, []);

  const columns = [
    { key: 'production_date', label: '생산일' },
    { key: 'product_type', label: '제품구분' },
    { key: 'recipe_name', label: '레시피' },
    { key: 'size', label: '사이즈' },
  ];

  return (
    <div>
      <div className="page-header">
        <h1>대시보드</h1>
        <p>배합 변수와 품질 데이터를 한눈에 확인하세요.</p>
      </div>
      <div className="toolbar">
        <Link to="/quick" className="btn-primary" style={{ textDecoration: 'none', display: 'inline-block' }}>+ 빠른 시편 기록</Link>
      </div>
      {error && <div className="error-text">{error}</div>}
      {data && (
        <>
          <div className="grid grid-3">
            <div className="card stat">
              <span className="value">{data.recipe_count}</span>
              <span className="label">등록된 레시피</span>
            </div>
            <div className="card stat">
              <span className="value">{data.production_this_month}</span>
              <span className="label">이번 달 생산기록</span>
            </div>
            <div className="card stat">
              <span className="value">{data.quality_checks_this_month}</span>
              <span className="label">이번 달 품질검사</span>
            </div>
          </div>
          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: 15 }}>최근 생산기록</h2>
            <ResponsiveTable columns={columns} rows={data.recent} rowKey={(r) => r.id} />
          </div>
        </>
      )}
    </div>
  );
}
