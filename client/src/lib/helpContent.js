// 사용법 안내 마스코트의 도움말 데이터 - 질문·키워드·답변·이동 경로를 전부 이 한 파일에서만 관리한다
// (화면/컴포넌트 쪽에는 문구를 두지 않는다 - 새 도움말을 추가/수정할 때 이 파일만 고치면 된다).
//
// 안내 범위: 기록 작성·실제 투입량 변경(생산기록), 품질검사, 불량 검색, 유사검색, 기록 비교,
// 레시피·하위 원료, 블럭 배합 계산, 세부배합비 보정 계산, 권한 신청, 시간외 사용 신청.
//
// 각 항목:
//   id: 고유 키
//   routes: 이 경로에 있을 때 '기본 질문'으로 노출(접두 일치 - RECORD_DETAIL_PREFIX 등 참고)
//   question / keywords: 검색 대상(keywords는 동의어·줄임말 포함)
//   answer: 짧은 설명 한두 문장
//   steps: 최대 3단계
//   linkTo: [이동] 버튼이 갈 경로(없으면 이동 버튼 없음)
//   linkLabel: 이동 버튼 문구(없으면 기본값 사용)
//   targetSelector: [위치 보기]가 스크롤·강조할 CSS 선택자(있으면 linkTo도 함께 지정 - 다른 화면일 때
//     먼저 이동한 뒤 찾아야 하므로). 권한이 없어 그 요소가 화면에 없으면 조용히 실패한다(입력·저장을
//     대신 실행하지 않음 - 찾아서 강조만 한다).
const TOPICS = [
  {
    id: 'production-create',
    routes: ['/production'],
    question: '생산기록은 어떻게 작성하나요?',
    keywords: ['생산기록', '기록 작성', '새 기록', '신규 발포', '발포 기록', '생산 등록'],
    answer: '생산기록 목록 화면에서 새 기록을 열고 날짜·제품구분·레시피를 먼저 정하면, 레시피의 원료 구성이 계획값으로 자동 채워집니다.',
    steps: [
      '[+ 생산기록 등록]으로 새 기록을 엽니다.',
      '날짜·제품구분·레시피를 선택하면 원료 구성이 계획값으로 채워집니다.',
      '실제 투입량을 확인·수정한 뒤 [기록하기]로 저장합니다.',
    ],
    linkTo: '/production',
    linkLabel: '생산기록으로 이동',
    targetSelector: '#production-new-btn',
  },
  {
    id: 'production-change-actual',
    routes: ['/production'],
    question: '레시피대로 불러온 계획값과 실제 투입량이 다르면 어떻게 하나요?',
    keywords: ['실제 투입량', '투입량 수정', '액비 변경', '계획값', '계획대로 투입 확인', 'POL MDI 비율'],
    answer: '레시피나 확정 계산을 불러오면 계획값으로 채워집니다. 그대로 투입했으면 [계획대로 투입 확인]을, 액비(POL:MDI 비율)나 총량이 달라졌으면 [액비 변경하기]로 실제 투입량을 다시 계산합니다.',
    steps: [
      '원료별 투입량 칸을 직접 고치거나,',
      '액비·총량 자체가 바뀌었으면 [액비 변경하기]로 다시 계산하고,',
      '맞으면 [계획대로 투입 확인] 또는 [기록하기]로 저장합니다.',
    ],
    linkTo: '/production',
    linkLabel: '생산기록으로 이동',
    targetSelector: '#production-ratio-btn',
  },
  {
    id: 'quality-record',
    routes: ['/quality'],
    question: '품질검사는 어떻게 기록하나요?',
    keywords: ['품질검사', '검사 기록', '밀도', '경도', '외관', '합격', '불합격', '시편'],
    answer: '시편별로 검사 항목 값을 입력하면 등록된 규격과 비교해 합격/불합격을 자동으로 제안합니다. 밀도·경도·외관이 모두 입력돼야 합격으로 저장할 수 있습니다.',
    steps: [
      '검사할 기록을 목록에서 선택합니다.',
      '항목별 측정값을 입력하면 합격/불합격이 자동 제안됩니다.',
      '필요하면 직접 판정을 고르고 사유를 입력한 뒤 저장합니다.',
    ],
    linkTo: '/quality',
    linkLabel: '품질검사로 이동',
    targetSelector: '#q-inspected-at',
  },
  {
    id: 'similarity-search',
    routes: ['/search'],
    question: '비슷한 조건의 과거 기록은 어떻게 찾나요?',
    keywords: ['유사검색', '비슷한 기록', '유사 조건', '과거 기록 검색'],
    answer: '[유사검색] 탭에서 제품·원료·조건을 입력하면, [설정 > 검색 중요도 설정]에 등록된 가중치에 따라 비슷한 과거 생산기록을 찾아 보여줍니다.',
    steps: [
      '[유사검색] 탭을 엽니다(기본 탭).',
      '제품구분·시편번호 등 검색 조건을 입력합니다.',
      '[검색]을 눌러 유사도 순으로 정렬된 결과를 확인합니다.',
    ],
    linkTo: '/search?tab=search',
    linkLabel: '유사검색으로 이동',
    targetSelector: '#s-specimen',
  },
  {
    id: 'defects-search',
    routes: ['/search'],
    question: '불량 사례는 어떻게 검색하고 기록하나요?',
    keywords: ['불량 검색', '불량 대응', '불량유형', '시편번호 검색', '불량 기록'],
    answer: '[유사검색·불량 대응] 화면의 [불량 대응] 탭에서 제품·시편번호·불량유형·내용으로 과거 사례를 검색하고, 새 불량 대응 기록도 등록할 수 있습니다.',
    steps: [
      '[불량 대응] 탭을 엽니다.',
      '제품구분·불량유형 또는 키워드로 조건을 입력합니다.',
      '[검색]으로 과거 기록을 찾거나, 새 불량 대응 기록을 작성해 저장합니다.',
    ],
    linkTo: '/search?tab=defects',
    linkLabel: '불량 대응으로 이동',
    targetSelector: '#defects-search-btn',
  },
  {
    id: 'compare-records',
    routes: ['/compare'],
    question: '두 발포기록을 어떻게 비교하나요?',
    keywords: ['기록 비교', '발포기록 비교', 'A B 비교', '차이 비교'],
    answer: '두 발포기록(A·B)을 골라 나란히 비교합니다. 조회만 하며 원본 기록은 바뀌지 않습니다.',
    steps: [
      '[A 기록 선택하기]/[B 기록 선택하기]로 비교할 두 기록을 고릅니다.',
      '항목별 값과 차이(B−A)가 표로 나타납니다.',
      "'차이 있는 항목만' 필터로 달라진 부분만 볼 수 있습니다.",
    ],
    linkTo: '/compare',
    linkLabel: '발포기록 비교로 이동',
    targetSelector: '#compare-picker',
  },
  {
    id: 'recipes-manage',
    routes: ['/recipes'],
    question: '새 레시피는 어떻게 등록/수정하나요?',
    keywords: ['레시피', '새 레시피', '레시피 수정', '레시피 등록', '원료 구성'],
    answer: '레시피는 제품별 기준 배합입니다. [+ 새 레시피]로 만들거나 기존 레시피를 열어 원료 구성·목표 밀도/경도를 수정할 수 있습니다.',
    steps: [
      '[+ 새 레시피]를 누르거나 목록에서 레시피를 선택합니다.',
      '제품구분·원료명·투입량을 입력합니다.',
      '저장하면 생산기록·블럭 배합 계산 등에서 이 레시피를 기준으로 쓸 수 있습니다.',
    ],
    linkTo: '/recipes',
    linkLabel: '레시피로 이동',
    targetSelector: '#recipes-new-btn',
  },
  {
    id: 'recipes-sub-materials',
    routes: ['/recipes'],
    question: '원료의 하위 구성(BOM)은 어떻게 설정하나요?',
    keywords: ['하위 원료', 'BOM', '하위 구성', '원자재 환산'],
    answer: '원료 하나가 여러 하위 원료로 구성될 때, 레시피 상세에서 하위 구성을 등록하면 원자재 환산 총계에 자동으로 풀어서 합산됩니다.',
    steps: [
      '레시피 상세를 열고 하위 구성이 필요한 원료 행을 찾습니다.',
      '하위 원료명과 투입량을 입력합니다.',
      '저장하면 원자재 환산 총계에 자동 반영됩니다.',
    ],
    linkTo: '/recipes',
    linkLabel: '레시피로 이동',
  },
  {
    id: 'blend-calc',
    routes: ['/blend-calc'],
    question: '블럭 배합 계산은 어떻게 하나요?',
    keywords: ['블럭 배합 계산', 'POL MDI 계산', '사이즈별 목표 총량', '계산 확정', '높이 보정'],
    answer: '레시피나 시험발포 기록을 기준으로 사이즈별 목표 총량을 입력하면 POL/MDI 투입량을 자동 계산합니다. [계산 확정]을 눌러야 PNG 저장과 배합표 등록이 가능합니다.',
    steps: [
      '기준(레시피 또는 시험발포 기록)을 선택합니다.',
      '사이즈별 목표 총량을 입력합니다(필요하면 [높이 보정하기]로 보정).',
      '[계산 확정]을 눌러 저장하고, 필요하면 배합표 위치에 배치합니다.',
    ],
    linkTo: '/blend-calc',
    linkLabel: '블럭 배합 계산으로 이동',
    targetSelector: '#bc-recipe',
  },
  {
    id: 'blend-correction',
    routes: ['/blend-correction'],
    question: '오투입된 배합은 어떻게 보정하나요?',
    keywords: ['보정 계산', '오투입', '세부배합비', '추가 투입량', '잘못 넣은 원료'],
    answer: '레시피를 고르고 실제로 잘못 넣은 원료와 초과 투입량을 입력하면, 원래 배합비를 맞추기 위한 나머지 원료의 추가 투입량을 계산해 줍니다. 원본 레시피는 바뀌지 않습니다.',
    steps: [
      '① 투입 전 배합량 계산 / ② 오투입 보정(이미 투입함) 중 상황에 맞는 모드를 고릅니다.',
      '레시피와 실제 투입량(또는 초과분)을 입력합니다.',
      '계산된 추가 투입량을 확인하고 필요하면 [추가 투입량 복사]를 씁니다.',
    ],
    linkTo: '/blend-correction',
    linkLabel: '세부배합비 보정 계산으로 이동',
    targetSelector: '#blend-correction-mode',
  },
  {
    id: 'permissions-request',
    routes: ['/permissions'],
    question: '권한이 없다고 나오면 어떻게 하나요?',
    keywords: ['권한 신청', '권한 없음', '권한 요청', '접근 권한', '권한 신청하기'],
    answer: "권한이 없는 화면·버튼에는 저장/수정 버튼 대신 [권한 신청하기]가 표시됩니다. 누르면 최종관리자에게 신청이 가고, 승인되면 바로 그 화면에서 쓸 수 있습니다.",
    steps: [
      '막힌 화면/버튼의 [권한 신청하기]를 누릅니다.',
      '필요하면 신청 사유를 적고 보냅니다.',
      "[권한 > 사용자·권한 관리]에서 최종관리자가 승인하면 새로고침 없이도 곧 반영됩니다.",
    ],
    linkTo: '/permissions',
    linkLabel: '권한으로 이동',
  },
  {
    id: 'after-hours-request',
    routes: ['/permissions'],
    question: '근무시간 외에는 왜 막히고, 어떻게 신청하나요?',
    keywords: ['시간외', '근무시간', '08:30', '17:30', '시간외 사용 신청', '권한 회수'],
    answer: '근무시간(08:30~17:30) 외에는 최종관리자를 제외한 모든 권한이 자동으로 회수됩니다. [권한] 화면의 [시간외 사용 신청] 탭에서 날짜·시간·사유를 적어 신청하면, 승인된 시간대에만 원래 권한이 그대로 돌아옵니다.',
    steps: [
      '[권한] 화면에서 [시간외 사용 신청] 탭을 엽니다.',
      '사용할 날짜·시작~종료 시각·사유를 입력해 신청합니다.',
      '최종관리자가 승인하면 그 시간대에 한해 자동으로 권한이 적용됩니다.',
    ],
    linkTo: '/permissions',
    linkLabel: '권한으로 이동',
  },
  {
    id: 'temp-permissions',
    routes: ['/permissions'],
    question: '임시 권한은 무엇인가요?',
    keywords: ['임시 권한', '기한부 권한', '권한 만료'],
    answer: "최종관리자가 특정 화면의 권한을 정해진 기한 동안만 부여할 수 있습니다. 기한이 지나면 자동으로 사라지며, [권한] 화면 상단 '내 임시 권한'에서 남은 시간을 볼 수 있습니다.",
    steps: [],
    linkTo: '/permissions',
    linkLabel: '권한으로 이동',
  },
];

// 현재 화면과 무관하게 항상 노출할 공용 질문(권한 문제는 어느 화면에서나 겪을 수 있다) - 페이지 전용
// 질문이 적을 때(3개 미만) 채워 넣는 용도로도 같이 쓴다.
const UNIVERSAL_IDS = ['permissions-request', 'after-hours-request'];

// 소속 범위가 없는 화면(배합표 메인·설정·공지사항 등)에서 보여줄 대표 질문 - 8개 영역을 한 번씩 훑는다.
const OVERVIEW_IDS = ['production-create', 'quality-record', 'blend-calc', 'compare-records', 'recipes-manage'];

const TOPIC_BY_ID = Object.fromEntries(TOPICS.map((t) => [t.id, t]));

// '/records/123'은 생산기록 상세이므로 생산기록 질문과 같은 범위로 다룬다.
function normalizedRoutesForPath(pathname) {
  if (pathname.startsWith('/records/')) return ['/production'];
  return [pathname];
}

function uniqueById(list) {
  const seen = new Set();
  const out = [];
  for (const t of list) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out;
}

export function getDefaultTopicsForPath(pathname) {
  const routes = normalizedRoutesForPath(pathname);
  const pageSpecific = TOPICS.filter((t) => t.routes.some((r) => routes.includes(r)));
  const universal = UNIVERSAL_IDS.map((id) => TOPIC_BY_ID[id]).filter(Boolean);
  const merged = uniqueById([...pageSpecific, ...universal]);
  if (merged.length >= 3) return merged.slice(0, 5);
  const overview = OVERVIEW_IDS.map((id) => TOPIC_BY_ID[id]).filter(Boolean);
  return uniqueById([...merged, ...overview]).slice(0, 5);
}

// 키워드(동의어 포함) 우선, 없으면 질문/답변 본문도 함께 본다. 결과가 없으면 빈 배열(안내 문구는
// 화면 쪽에서 띄운다 - 여기서는 검색 로직만 담당).
export function searchTopics(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const scored = [];
  for (const t of TOPICS) {
    const keywordHit = t.keywords.some((k) => k.toLowerCase().includes(q) || q.includes(k.toLowerCase()));
    const questionHit = t.question.toLowerCase().includes(q);
    const answerHit = t.answer.toLowerCase().includes(q);
    if (!keywordHit && !questionHit && !answerHit) continue;
    const score = (keywordHit ? 3 : 0) + (questionHit ? 2 : 0) + (answerHit ? 1 : 0);
    scored.push({ t, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.t);
}
