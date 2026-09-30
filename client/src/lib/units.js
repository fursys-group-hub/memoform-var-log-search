// 환산 가능한 단위(질량/부피)는 기준 단위로 합산하고, 그 외 단위는 문자열별로 별도 합계.
const MASS = { g: 0.001, kg: 1, t: 1000 };
const VOLUME = { ml: 0.001, l: 1, L: 1 };

function normalizeUnit(u) {
  return String(u || '').trim();
}

function groupOf(unit) {
  const key = normalizeUnit(unit);
  if (key in MASS) return { group: 'mass', factor: MASS[key], base: 'kg' };
  const lower = key.toLowerCase();
  if (lower in VOLUME) return { group: 'volume', factor: VOLUME[lower], base: 'L' };
  return null;
}

// rows: [{ amount, unit }] -> [{ label: '1.01 kg' }, { label: '5 개' }, ...]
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
  return Object.values(totals).map((t) => `${round(t.sum)} ${t.base}`);
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}

export function validateAmount(amount) {
  if (amount === '' || amount === null || amount === undefined) return null;
  const n = Number(amount);
  if (Number.isNaN(n)) return '숫자를 입력하세요.';
  if (n < 0) return '0 이상이어야 합니다.';
  return null;
}
