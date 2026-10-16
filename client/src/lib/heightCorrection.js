import { toFiniteNumber } from '../../../shared/validation.js';

// [블럭 배합 계산 > 높이 보정하기] - 사이즈별 바닥 치수(cm)·밀도(kg/m3)·높이 보정(cm)으로
// 이론 중량 변화를 구하고, 등록된 보정계수(없으면 1='이론 추정값')를 곱해 보정 총 중량을 계산한다.
// 중간 계산은 반올림하지 않고, 최종 표시/적용값만 0.0001kg 단위로 반올림한다(기존 blend.js 관례와 동일).

const WEIGHT_DIGITS = 4;
function round(n, digits = WEIGHT_DIGITS) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

// widthCm/depthCm: 설정(foam_size_dimensions)에 등록된 사이즈 치수. densityKgM3: 밀도.
// heightCm: 높이 보정값(음수=낮추기, 양수=높이기). baseWeightKg: 보정 전 현재 원료 총 중량(목표 중량).
// factor: 등록된 보정계수(없으면 호출부에서 1을 넘긴다 - '이론 추정값' 여부는 호출부가 별도로 안내).
export function computeHeightCorrection({ widthCm, depthCm, densityKgM3, heightCm, baseWeightKg, factor = 1 }) {
  if (!(widthCm > 0) || !(depthCm > 0)) {
    return { error: '이 사이즈의 바닥 치수가 설정되어 있지 않습니다. [설정 > 발포 사이즈·보정 설정]에서 먼저 등록하세요.' };
  }
  const density = toFiniteNumber(densityKgM3);
  if (density === undefined) return { error: '밀도(D)가 올바른 숫자가 아닙니다.' };
  if (!(density > 0)) return { error: '밀도(D)는 0보다 큰 값을 입력하세요.' };
  const height = toFiniteNumber(heightCm);
  if (height === undefined || height === null) return { error: '높이 보정 값을 올바르게 입력하세요.' };
  const base = toFiniteNumber(baseWeightKg);
  if (base === undefined) return { error: '목표 중량이 올바른 숫자가 아닙니다.' };
  if (!(base > 0)) return { error: '이 사이즈의 목표 중량(현재 원료 총 중량)을 먼저 입력하세요.' };

  const theoreticalChangeKg = (density * widthCm * depthCm * height) / 1_000_000;
  const correctionKg = theoreticalChangeKg * factor;
  const correctedTotalKg = base + correctionKg;
  if (!(correctedTotalKg > 0)) {
    return { error: '보정 후 원료 총 중량이 0 이하가 되어 적용할 수 없습니다.' };
  }
  return {
    theoreticalChangeKg,
    correctionKg,
    correctedTotalKg,
    roundedCorrectionKg: round(correctionKg),
    roundedCorrectedTotalKg: round(correctedTotalKg),
  };
}
