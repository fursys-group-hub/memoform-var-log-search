// 품질검사 공용 - 제품 승인 규격(quality_product_specs)으로 합불 '판정안'을 계산한다.
// 최종 판정은 항상 검사자가 한다(이 함수는 제안만 한다).
//
// 필수 항목(is_required=1, 현재는 밀도·경도·외관)은 값이 비어있으면(외관은 '미확인') '미완료'로 보고
// 자동 합격을 제안하지 않는다(사유로도 우회 불가 - 호출부 책임). 값이 입력되어 있는데 제품 승인 규격만
// 등록되어 있지 않은 경우는 '미완료'로 막지 않는다 - 범위 판정은 참고로만 안내하고, 입력값 자체로
// 검사자가 합격을 줄 수 있게 한다(완료 처리). quality_items.min_value/max_value는 '입력 허용범위'
// (오입력 방지)일 뿐 합격 규격이 아니다 - 여기서는 쓰지 않는다.
//
// specs: [{ product_type, item_key, min_value, max_value }] - quality_product_specs 조회 결과.
export function computeProposedVerdict({ items, values, productType, specs }) {
  const findSpec = (itemKey) => (specs || []).find((s) => s.product_type === productType && s.item_key === itemKey);
  const active = (items || []).filter((i) => i.is_active);
  const required = active.filter((i) => i.is_required);
  const optional = active.filter((i) => !i.is_required);

  const reasons = [];
  let complete = true;
  let hasOutOfSpec = false;

  for (const item of required) {
    const raw = values[item.key];
    if (item.data_type === 'issue_check') {
      const { state } = splitIssueValue(raw ?? '');
      const effectiveState = state || '미확인';
      if (effectiveState === '미확인') {
        complete = false;
        reasons.push(`${item.label} 확인이 필요합니다.`);
      } else if (effectiveState === '이상 있음') {
        hasOutOfSpec = true;
        reasons.push(`${item.label}에 이상이 있습니다.`);
      }
      continue;
    }
    // 숫자 항목(현재는 밀도·경도) - 값이 없으면 미완료, 있으면 제품 승인 규격으로만 판정한다.
    if (raw === '' || raw == null) {
      complete = false;
      reasons.push(`${item.label} 값이 입력되지 않았습니다.`);
      continue;
    }
    const spec = findSpec(item.key);
    if (!spec || (spec.min_value == null && spec.max_value == null)) {
      // 규격이 없어도 값이 입력되어 있으면 미완료로 막지 않는다 - 범위로 자동 판정할 수 없다는 점만 안내한다.
      reasons.push(`${item.label}의 제품 승인 규격이 등록되어 있지 않아 범위로는 판정하지 못했습니다(입력값 ${raw}${item.unit || ''}).`);
      continue;
    }
    const v = Number(raw);
    if (Number.isFinite(v) && ((spec.min_value != null && v < spec.min_value) || (spec.max_value != null && v > spec.max_value))) {
      hasOutOfSpec = true;
      reasons.push(`${item.label} ${raw}${item.unit || ''}가 승인 규격(${spec.min_value ?? '-'}~${spec.max_value ?? '-'})을 벗어남`);
    }
  }

  // 추가 검사(필수 아님) - 비어있으면 완료 여부·판정에 영향 없음. 입력했고 규격을 벗어나면(또는 이상 있음) 판정에만 반영.
  for (const item of optional) {
    const raw = values[item.key];
    if (item.data_type === 'issue_check') {
      const { state } = splitIssueValue(raw ?? '');
      if (state === '이상 있음') {
        hasOutOfSpec = true;
        reasons.push(`${item.label}에 이상이 있습니다.`);
      }
      continue;
    }
    if (item.data_type === 'number' && raw !== '' && raw != null) {
      const spec = findSpec(item.key);
      const v = Number(raw);
      if (spec && Number.isFinite(v) && ((spec.min_value != null && v < spec.min_value) || (spec.max_value != null && v > spec.max_value))) {
        hasOutOfSpec = true;
        reasons.push(`${item.label} ${raw}${item.unit || ''}가 규격(${spec.min_value ?? '-'}~${spec.max_value ?? '-'})을 벗어남`);
      }
    }
  }

  // 음수 검사값이 있으면(측정값이 물리적으로 음수일 수 없는 수치 항목) 자동 합격 판정안을 내지 않고
  // '확인 필요'로 표시한다 - 저장 자체를 막지는 않으며(저장 시 별도 확인창을 거친다), 여기서는 판정안만 바꾼다.
  const negativeItems = [];
  for (const item of active) {
    if (item.data_type !== 'number') continue;
    const raw = values[item.key];
    if (raw === '' || raw == null) continue;
    const v = Number(raw);
    if (Number.isFinite(v) && v < 0) negativeItems.push(item.key);
  }
  const hasNegative = negativeItems.length > 0;

  if (hasNegative) return { verdict: '확인 필요', complete, reasons: [...reasons, '음수 입력값이 있어 확인이 필요합니다.'], hasNegative, negativeItems };
  if (!complete) return { verdict: null, complete: false, reasons, hasNegative: false, negativeItems: [] };
  if (hasOutOfSpec) return { verdict: '불합격', complete: true, reasons, hasNegative: false, negativeItems: [] };
  return { verdict: '합격', complete: true, reasons, hasNegative: false, negativeItems: [] };
}

// 외관·수축·기포·찢어짐·이물질 등 '이상 있음'일 때만 상세를 입력하는 항목의 값 직렬화.
// 기존에 자유 텍스트로 입력된 값(세 가지 상태 중 하나가 아님)은 그대로 보존하고 지우지 않는다.
export const ISSUE_CHECK_STATES = ['미확인', '이상 없음', '이상 있음'];

export function splitIssueValue(raw) {
  if (!raw) return { state: '', detail: '' };
  const idx = raw.indexOf('::');
  if (idx === -1) return { state: raw, detail: '' };
  return { state: raw.slice(0, idx), detail: raw.slice(idx + 2) };
}

export function joinIssueValue(state, detail) {
  if (state === '이상 있음' && detail && detail.trim()) return `이상 있음::${detail.trim()}`;
  return state;
}

export function isLegacyIssueText(state) {
  return !!state && !ISSUE_CHECK_STATES.includes(state);
}
