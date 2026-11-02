import { useEffect, useState } from 'react';
import { useAuth } from '../lib/authContext.jsx';

function pad(n) {
  return String(n).padStart(2, '0');
}
// 표시용 - 보는 사람 브라우저 시간대와 무관하게 항상 한국시간으로 보여준다(서버 시각을 신뢰 기준으로
// 쓰는 보안 로그와 달리, 이건 화면 위 안내 표시일 뿐이라 클라이언트 시계를 그대로 써도 충분하다).
function kstTimeString(d) {
  const kst = new Date(d.getTime() + 9 * 3600000);
  return `${pad(kst.getUTCHours())}:${pad(kst.getUTCMinutes())}:${pad(kst.getUTCSeconds())}`;
}

// 캡쳐 유출 시 추적용 - 로그인한 사용자의 아이디와 현재 시각(한국시간)을 모든 화면에 반투명 타일로
// 겹쳐 보여준다. 클릭/입력을 막지 않도록 pointer-events:none, 항상 최상단에 떠 있도록 고정 오버레이.
export default function Watermark() {
  const { user } = useAuth();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!user) return null;
  const label = `${user.username} · ${kstTimeString(now)}`;
  const cells = Array.from({ length: 48 }, (_, i) => i); // 8x6 타일 - 화면 크기가 달라도 빈틈없이 덮도록 넉넉히

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed', inset: 0, zIndex: 9999, pointerEvents: 'none', overflow: 'hidden',
        display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gridTemplateRows: 'repeat(8, 1fr)',
      }}
    >
      {cells.map((i) => (
        <div
          key={i}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            transform: 'rotate(-30deg)', color: 'rgba(0,0,0,0.08)', fontSize: 13, fontWeight: 600,
            whiteSpace: 'nowrap', userSelect: 'none',
          }}
        >
          {label}
        </div>
      ))}
    </div>
  );
}
