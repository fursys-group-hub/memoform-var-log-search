import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SearchView } from './Search.jsx';
import { DefectsView } from './Defects.jsx';
import { RequireView } from '../components/PermissionGate.jsx';

// 유사검색 페이지와 불량 대응 페이지를 탭으로 통합한 화면.
// 각 탭은 항상 마운트된 상태로 두고 display로만 전환해야 검색 조건/결과, 작성 중인 불량 대응 폼 등
// 각 탭의 내부 상태가 전환 시에도 유지된다(조건부 렌더링으로 언마운트하면 상태가 사라짐).
export default function SearchDefects() {
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState(searchParams.get('tab') === 'defects' ? 'defects' : 'search');

  // 다른 화면에서 이미 이 화면에 머문 채로(/search?...tab=defects 등) 다시 들어오는 경우를 위해,
  // 쿼리의 tab 값이 바뀌면 그에 맞춰 전환한다(탭 버튼 클릭 자체는 쿼리를 바꾸지 않으므로 영향 없음).
  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'defects' || t === 'search') setTab(t);
  }, [searchParams]);

  return (
    <div>
      <div className="page-header">
        <h1>유사검색·불량 대응</h1>
        <p>비슷한 조건의 과거 기록을 찾거나, 불량 발생과 대응 내용을 기록하고 검색하세요.</p>
      </div>
      <div className="toolbar">
        <button className={tab === 'search' ? 'btn-primary' : 'btn-ghost'} onClick={() => setTab('search')}>유사검색</button>
        <button className={tab === 'defects' ? 'btn-primary' : 'btn-ghost'} onClick={() => setTab('defects')}>불량 대응</button>
      </div>
      <div style={{ display: tab === 'search' ? 'block' : 'none' }}><RequireView pageKey="search"><SearchView /></RequireView></div>
      <div style={{ display: tab === 'defects' ? 'block' : 'none' }}><RequireView pageKey="defects"><DefectsView /></RequireView></div>
    </div>
  );
}
