import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import './styles.css';

// 숫자 입력칸에 포커스가 있는 상태에서 마우스 휠을 돌리면 브라우저 기본 동작으로 값이 바뀐다 -
// 포커스가 number 입력칸일 때는 휠이 오면 바로 포커스를 빼서 값이 바뀌지 않게 하고, 페이지는 그대로 스크롤되게 한다.
window.__FOAMNOTE_BUILD__ = '2026-10-22-reupload'; // CDN에 걸린 이전 번들 캐시를 피하려고 해시를 새로 만드는 용도

window.addEventListener('wheel', () => {
  const el = document.activeElement;
  if (el && el.tagName === 'INPUT' && el.type === 'number') el.blur();
}, { passive: true });

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter basename={import.meta.env.VITE_DEMO_MODE === 'true' ? '/viewer' : '/'}>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
