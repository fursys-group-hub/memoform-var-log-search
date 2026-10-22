import { useEffect, useState } from 'react';

// 모바일 전용 기본 모양(접기 등)이 필요할 때만 쓴다 - PC 화면은 항상 기존 그대로 두고, 이 값은 켜는 순간의
// 화면 폭만 참고용 기본값으로 쓴다(이미 열고 닫은 섹션은 리렌더로 되돌리지 않도록 호출부에서 직접 state로
// 들고 있어야 한다). 기존 CSS 모바일 분기(client/src/styles.css의 860px)와 같은 기준을 쓴다.
export function useIsMobile(breakpoint = 860) {
  const [isMobile, setIsMobile] = useState(() => (typeof window !== 'undefined' ? window.innerWidth <= breakpoint : false));
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint}px)`);
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [breakpoint]);
  return isMobile;
}
