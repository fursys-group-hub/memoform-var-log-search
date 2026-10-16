// 레시피명은 직접 입력하지 않고 '제품구분_구분_버전'으로 자동 생성한다(빈 항목은 건너뜀).
export function buildRecipeName({ product_type, category, version_label } = {}) {
  return [product_type, category, version_label]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
    .join('_');
}
