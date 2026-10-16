// Production/QuickEntry 공용 계산 - 실제 원료 합계와 Polyol/MDI/액비 중복 입력 방지용.
import { POLYOL_ROLES, MDI_ROLES } from '../../../shared/foamRoles.js';
export { POLYOL_ROLES, MDI_ROLES };
export const ROLE_SUGGESTIONS = ['Base Polyol', 'Polyol', 'MDI', '첨가제', '촉매', '기타'];
export const MISMATCH_TOLERANCE = 0.01;

// 역할이 명시적으로 지정된 원료 행만 합산한다. 원료명으로 역할을 추정하지 않는다.
export function sumByRole(materials, roles) {
  const rows = (materials || []).filter((m) => roles.includes(m.role) && m.amount !== '' && !Number.isNaN(Number(m.amount)));
  if (rows.length === 0) return null;
  return rows.reduce((s, m) => s + Number(m.amount), 0);
}

// 액비 표시는 앱 전체(상세·입력·미리보기·계산·PNG)에서 'POL 100 : MDI x'로 통일한다.
// x = MDI 중량 ÷ POL 중량 × 100. POL이 0 이하거나 값이 없으면 '계산 불가'와 이유를 보여준다.
function roundRatio(n) {
  return Math.round(n * 10000) / 10000;
}
// x = MDI/POL*100 값만 필요할 때(예: 두 기록 비교) - 계산할 수 없으면 null.
export function computeLiquidRatioValue(polyol, mdi) {
  if (polyol == null || mdi == null) return null;
  const pol = Number(polyol);
  const m = Number(mdi);
  if (!Number.isFinite(pol) || !Number.isFinite(m) || !(pol > 0)) return null;
  return roundRatio((m / pol) * 100);
}
export function computeLiquidRatioDisplay(polyol, mdi) {
  if (polyol == null || mdi == null) return '계산 불가 (POL/MDI 값 없음)';
  const pol = Number(polyol);
  if (!Number.isFinite(pol) || !Number.isFinite(Number(mdi))) return '계산 불가 (POL/MDI 값 없음)';
  if (!(pol > 0)) return '계산 불가 (POL이 0 이하)';
  return `POL 100 : MDI ${computeLiquidRatioValue(polyol, mdi)}`;
}

export function polyolMdiMismatch(materials, variables) {
  const polyolFromRoles = sumByRole(materials, POLYOL_ROLES);
  const mdiFromRoles = sumByRole(materials, MDI_ROLES);
  const polyolManual = variables?.polyol_kg !== '' && variables?.polyol_kg != null ? Number(variables.polyol_kg) : null;
  const mdiManual = variables?.mdi_kg !== '' && variables?.mdi_kg != null ? Number(variables.mdi_kg) : null;
  const polyolMismatch = polyolFromRoles != null && polyolManual != null && Math.abs(polyolFromRoles - polyolManual) > MISMATCH_TOLERANCE;
  const mdiMismatch = mdiFromRoles != null && mdiManual != null && Math.abs(mdiFromRoles - mdiManual) > MISMATCH_TOLERANCE;
  return {
    polyolFromRoles, mdiFromRoles, polyolManual, mdiManual,
    polyolMismatch, mdiMismatch, hasMismatch: polyolMismatch || mdiMismatch,
    liquidRatioDisplay: computeLiquidRatioDisplay(polyolFromRoles ?? polyolManual, mdiFromRoles ?? mdiManual),
  };
}
