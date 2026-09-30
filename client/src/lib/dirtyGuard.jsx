import { createContext, useCallback, useContext, useRef, useState } from 'react';

// 여러 화면(품질검사, 빠른 시편 기록 등)에 미저장 변경이 있을 때 사이드바/하단 내비 클릭을
// 가로채 확인창을 띄운다. 폼 자체의 취소·선택 전환 확인은 각 화면이 ConfirmDialog로 따로 처리하고,
// 여기서는 "다른 메뉴로 나가는" 경로만 막는다(뒤로가기/스와이프 제스처는 SPA에서 가로챌 수 없음).
const DirtyGuardContext = createContext(null);

export function DirtyGuardProvider({ children }) {
  const [pending, setPending] = useState(null); // 확인 대기 중인 목적지 경로
  const dirtyRef = useRef(false);

  const setDirty = useCallback((v) => { dirtyRef.current = v; }, []);

  const guardedNavigate = useCallback((to, navigate) => {
    if (dirtyRef.current) { setPending({ to, navigate }); return; }
    navigate(to);
  }, []);

  const confirmLeave = useCallback(() => {
    if (pending) { dirtyRef.current = false; pending.navigate(pending.to); }
    setPending(null);
  }, [pending]);

  const cancelLeave = useCallback(() => setPending(null), []);

  return (
    <DirtyGuardContext.Provider value={{ setDirty, guardedNavigate, pending, confirmLeave, cancelLeave }}>
      {children}
    </DirtyGuardContext.Provider>
  );
}

export function useDirtyGuard() {
  return useContext(DirtyGuardContext);
}
