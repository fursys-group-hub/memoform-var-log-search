// 클라이언트/서버 공용 숫자 검증. 항목별 범위는 호출자가 DB 카탈로그(quality_items,
// similarity_settings)의 min_value/max_value를 넘겨준다 - 여기서 항목별 범위를 하드코딩하지 않는다.

export function toFiniteNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined; // undefined = 숫자 아님(파싱 실패), null = 빈 값
}

// required=false면 빈 값은 통과(0과 구분). min/max는 null이면 그 방향 제한 없음.
export function validateNumber(value, { required = false, min = null, max = null, label = '값' } = {}) {
  const n = toFiniteNumber(value);
  if (n === null) return required ? `${label}을(를) 입력하세요.` : null;
  if (n === undefined) return `${label}은(는) 유효한 숫자가 아닙니다.`;
  if (min !== null && min !== undefined && n < min) return `${label}은(는) ${min} 이상이어야 합니다.`;
  if (max !== null && max !== undefined && n > max) return `${label}은(는) ${max} 이하여야 합니다.`;
  return null;
}

// 원료 중량(kg) 입력 정밀도 - 0.1g에 해당하는 0.0001kg 단위까지만 허용한다. 더 정밀한 값은 조용히
// 반올림하지 않고 0.0001kg 단위로 입력하도록 안내한다(클라이언트 입력칸의 step과 동일한 값).
export const WEIGHT_STEP = 0.0001;
const WEIGHT_DIGITS = 4;

export function validateWeightAmount(value, { required = false, label = '투입량' } = {}) {
  const err = validateNumber(value, { required, min: 0, label });
  if (err) return err;
  const n = toFiniteNumber(value);
  if (n === null) return null; // 빈 값(필수 아님)
  const scaled = n * 10 ** WEIGHT_DIGITS;
  if (Math.abs(scaled - Math.round(scaled)) > 1e-6) {
    return `${label}은(는) 0.0001kg 단위로 입력하세요(소수 4자리까지).`;
  }
  return null;
}

// 고정 필드(카탈로그가 아닌 컬럼) 스펙 - 레시피 목표치, 검색 중요도(내부 필드명은 weight 유지) 등
// 항목 수가 늘지 않는 값만. label은 사용자 화면/오류 문구에 그대로 노출된다.
export const FIELD_SPECS = {
  'recipe.target_density': { min: 0, label: '목표 밀도' },
  'recipe.target_hardness': { min: 0, label: '목표 경도' },
  'similarity_settings.weight': { min: 0, required: true, label: '중요도' },
};

export function validateField(specKey, value) {
  return validateNumber(value, FIELD_SPECS[specKey]);
}
