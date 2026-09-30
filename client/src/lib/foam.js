// Production/QuickEntry 공용 계산 - 실제 원료 합계와 Polyol/MDI/액비 중복 입력 방지용.
export const ROLE_SUGGESTIONS = ['Base Polyol', 'Polyol', 'MDI', '첨가제', '촉매', '기타'];
export const POLYOL_ROLES = ['Base Polyol', 'Polyol'];
export const MDI_ROLES = ['MDI'];
export const MISMATCH_TOLERANCE = 0.01;

// 역할이 명시적으로 지정된 원료 행만 합산한다. 원료명으로 역할을 추정하지 않는다.
export function sumByRole(materials, roles) {
  const rows = (materials || []).filter((m) => roles.includes(m.role) && m.amount !== '' && !Number.isNaN(Number(m.amount)));
  if (rows.length === 0) return null;
  return rows.reduce((s, m) => s + Number(m.amount), 0);
}

// 액비 = Polyol 합계 / MDI 합계 (원료 행 기준, 없으면 수동 입력값 사용). 분모 0은 계산 불가로 표시.
export function computeLiquidRatioDisplay(polyol, mdi) {
  if (polyol == null || mdi == null) return '계산 불가 (Polyol/MDI 값 없음)';
  if (mdi === 0) return '계산 불가 (MDI가 0)';
  return `${polyol} : ${mdi} = ${(polyol / mdi).toFixed(3)}`;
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
