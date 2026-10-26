import { validateWeightAmount, WEIGHT_STEP } from '../../../shared/validation.js';

// 환산 가능한 단위(질량/부피)는 기준 단위로 합산하고, 그 외 단위는 문자열별로 별도 합계.
const MASS = { g: 0.001, kg: 1, t: 1000 };
const VOLUME = { ml: 0.001, l: 1, L: 1 };
const WEIGHT_DIGITS = 4; // 0.0001kg(0.1g) 단위 - 입력 step, 표시 소수자리와 동일하게 맞춘다.

export { WEIGHT_STEP };

function normalizeUnit(u) {
  return String(u || '').trim();
}

// 질량(g/kg/t)·부피(ml/l/L)만 서로 환산 가능하다고 판단한다. 그 외 단위(개 등)는 null을 반환해
// '환산할 수 없음'을 호출부가 구분할 수 있게 한다.
export function groupOf(unit) {
  const key = normalizeUnit(unit);
  if (key in MASS) return { group: 'mass', factor: MASS[key], base: 'kg' };
  const lower = key.toLowerCase();
  if (lower in VOLUME) return { group: 'volume', factor: VOLUME[lower], base: 'L' };
  return null;
}

function round(n, digits = WEIGHT_DIGITS) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

// 원료 중량은 kg로 고정한다. 기존 값이 질량 단위(g/kg/t)이거나 비어있으면 'kg'로, 질량으로 환산할 수
// 없는 단위(부피/개수 등)는 임의로 바꾸지 않고 그대로 둔다(화면에서 별도 안내용으로 구분).
export function fixedWeightUnit(existingUnit) {
  const g = groupOf(existingUnit);
  if (existingUnit && g && g.group !== 'mass') return existingUnit;
  if (existingUnit && !g) return existingUnit; // 질량/부피 둘 다 아닌 단위(예: 개)도 그대로 둔다
  return 'kg';
}

// 질량으로 환산할 수 없는 단위(부피/개수 등)인지 - true면 kg로 표시/계산하지 않고 별도 안내한다.
export function isNonMassUnit(unit) {
  if (!unit) return false;
  const g = groupOf(unit);
  return !g || g.group !== 'mass';
}

// 0 < n < 0.0001이면 '0.0001kg 미만'으로 안내하고, 그 외에는 kg 값을 소수 4자리까지 보여준다.
export function formatKg(n) {
  if (n === null || n === undefined || n === '') return '';
  const num = Number(n);
  if (!Number.isFinite(num)) return '';
  if (num > 0 && num < WEIGHT_STEP) return `${WEIGHT_STEP}kg 미만`;
  return `${round(num)} kg`;
}

// [세부배합비 보정 계산] 전용 표시 - g로 자동 전환하지 않고 항상 kg로 보여준다(과거 g/kg 혼용으로 계산
// 오류가 났던 전례가 있어 원료 중량은 kg로 통일). 계산은 항상 kg 그대로 두고 표시만 반올림한다.
// null/빈값은 '-'로 표시한다(formatKg와 달리 빈 문자열이 아니라 '-'를 쓰는 점만 다르다).
export function formatKgAuto(kg) {
  if (kg === null || kg === undefined || kg === '') return '-';
  const num = Number(kg);
  if (!Number.isFinite(num)) return '-';
  if (num > 0 && num < WEIGHT_STEP) return `${WEIGHT_STEP}kg 미만`;
  return `${round(num)} kg`;
}

// amount/unit 한 행을 보여줄 때 - 질량 단위(g/kg/t)는 kg로 환산해서 formatKg로, 질량이 아닌 단위는 그대로 보여준다.
// (기존에는 unit이 'g'/'t'여도 amount를 그대로 formatKg에 넘겨 1000배 틀리게 보일 수 있었다 - 과거 데이터에
// 아직 g 단위로 남아있는 행이 있을 수 있어 여기서 반드시 kg로 환산한다.)
export function formatAmount(amount, unit) {
  if (amount === '' || amount === null || amount === undefined) return '';
  if (isNonMassUnit(unit)) return `${amount} ${unit}`;
  const conv = groupOf(unit);
  return formatKg(conv ? Number(amount) * conv.factor : amount);
}

// rows: [{ amount, unit }] -> [{ label: '1.0100 kg' }, { label: '5 개' }, ...]
export function sumByUnit(rows) {
  const totals = {}; // group key ('mass' | 'volume' | literal unit) -> { sum, base }
  for (const r of rows) {
    const amount = Number(r.amount);
    if (!Number.isFinite(amount)) continue;
    const conv = groupOf(r.unit);
    if (conv) {
      const key = conv.group;
      totals[key] ||= { sum: 0, base: conv.base };
      totals[key].sum += amount * conv.factor;
    } else {
      const key = normalizeUnit(r.unit) || '(단위없음)';
      totals[key] ||= { sum: 0, base: key };
      totals[key].sum += amount;
    }
  }
  return Object.values(totals).map((t) => (t.base === 'kg' ? formatKg(t.sum) : `${round(t.sum)} ${t.base}`));
}

export function validateAmount(amount) {
  return validateWeightAmount(amount, { label: '투입량' });
}

// 모바일 기기 중 일부(특히 안드로이드)는 type="number" 입력칸의 숫자 키패드에 '-' 키 자체가 없어
// 음수를 아예 입력할 수 없다 - 음수가 정상 입력값인 칸(높이 보정, 실내온도 등)에 부호 토글 버튼으로 쓴다.
export function toggleSign(value) {
  const s = String(value ?? '').trim();
  if (s === '') return '-';
  return s.startsWith('-') ? s.slice(1) : `-${s}`;
}
