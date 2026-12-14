// 뷰어(데모) 모드 전용 가짜 데이터 - 실제 회사 배합/생산 수치를 절대 포함하지 않는다.
// 모듈을 불러올 때 한 번만 만들어지고(새로고침하면 항상 이 값으로 되돌아감), 어떤 쓰기 요청도
// 이 객체를 실제로 바꾸지 않는다(demoMock.js가 쓰기 요청을 전부 가로채 성공한 것처럼만 응답한다).
import { PAGE_KEYS } from '../../../shared/permissions.js';

export const DEMO_PRODUCT_KEYS = ['엘라스틱', '레코텍', '테롤12', '테롤16', '테롤22'];
export const DEMO_SEASONS = ['여름', '겨울'];

function emptyPermission() {
  return { view: true, create: false, edit: false, delete: false, purge: false };
}

export function buildDemoPermissions() {
  return Object.fromEntries(PAGE_KEYS.map((p) => [p.key, emptyPermission()]));
}

export const DEMO_USER = {
  id: 1,
  username: 'demo',
  name: '데모 관리자',
  department: '안성 생산팀(데모)',
  email: '',
  is_super_admin: true,
  must_change_password: false,
};

function buildMaterials() {
  const names = [
    { name: '데모_Base Polyol', role: 'Base Polyol' },
    { name: '데모_보조 Polyol', role: 'Polyol' },
    { name: '데모_MDI', role: 'MDI' },
    { name: '데모_가교제', role: null },
    { name: '데모_정포제', role: null },
    { name: '데모_촉매A', role: null },
    { name: '데모_촉매B', role: null },
    { name: '데모_발포제', role: null },
    { name: '데모_착색제', role: null },
    { name: '데모_첨가제', role: null },
  ];
  return names.map((n, i) => ({
    id: i + 1,
    name: n.name,
    code: `DEMO-MAT-${String(i + 1).padStart(3, '0')}`,
    unit: 'kg',
    is_active: 1,
    default_role: n.role,
    last_used_at: `2026-11-${String(10 + i).padStart(2, '0')}T09:00:00.000Z`,
  }));
}

function materialLine(material, seq, amount, calcGroup = null) {
  return {
    id: seq, material_id: material.id, material_name: material.name,
    unit: material.unit, amount, seq, role: material.default_role, calc_group: calcGroup,
  };
}

// 데모용 의사난수(실제 배합값이 아니다) - 레시피마다 자연스러운 편차를 주기 위한 용도일 뿐,
// 실제 회사 배합비와는 무관하다. 같은 (seed, base)는 항상 같은 값을 내므로 빌드마다 바뀌지 않는다.
function jitter(seed, base, spread = 0.12) {
  const n = Math.sin(seed * 12.9898 + base * 78.233) * 43758.5453;
  const frac = n - Math.floor(n);
  const factor = 1 + (frac - 0.5) * 2 * spread;
  return Math.round(base * factor * 100) / 100;
}

function buildRecipes(materials) {
  const byName = Object.fromEntries(materials.map((m) => [m.name, m]));
  // 아래 사이즈 목표값은 전부 가상의 예시 수치다(실제 생산 규격과 무관).
  const base = [
    { product_type: '엘라스틱', target_density: 45, target_hardness: 180, s: 58.0, ss: 70.0, q: 95.0, kk: 101.0 },
    { product_type: '레코텍', target_density: 50, target_hardness: 210, s: 60.5, ss: 73.0, q: 98.0, kk: 104.0 },
    { product_type: '테롤12', target_density: 38, target_hardness: 140, s: 52.0, ss: 63.0, q: 86.0, kk: 93.0 },
    { product_type: '테롤16', target_density: 40, target_hardness: 150, s: 53.5, ss: 64.5, q: 87.5, kk: 94.5 },
    { product_type: '테롤22', target_density: 42, target_hardness: 160, s: 55.0, ss: 66.0, q: 89.0, kk: 96.0 },
  ];
  return base.map((b, i) => {
    const id = 101 + i;
    // 가교제·정포제·촉매·발포제 등 보조 원료는 실제 배합에서도 통상 폴리올(POL) 쪽 배합군에
    // 함께 투입되므로 calc_group을 'pol'로 둔다(이게 빠져 있으면 '배합군이 정해지지 않아
    // 계산할 수 없다'는 오류가 난다) - 수치는 전부 가상이며 레시피마다 약간씩 다르게 흔들어 둔다.
    const materialsList = [
      materialLine(byName['데모_Base Polyol'], 1, jitter(i, 50 + i, 0.05), 'pol'),
      materialLine(byName['데모_보조 Polyol'], 2, jitter(i + 10, 10 + i, 0.1), 'pol'),
      materialLine(byName['데모_MDI'], 3, jitter(i + 20, 32 + i, 0.05), 'mdi'),
      materialLine(byName['데모_가교제'], 4, jitter(i + 30, 1.2), 'pol'),
      materialLine(byName['데모_정포제'], 5, jitter(i + 40, 0.8), 'pol'),
      materialLine(byName['데모_촉매A'], 6, jitter(i + 50, 0.3), 'pol'),
      materialLine(byName['데모_촉매B'], 7, jitter(i + 60, 0.2), 'pol'),
      materialLine(byName['데모_발포제'], 8, jitter(i + 70, 2.5), 'pol'),
    ];
    return {
      id, name: `데모_${b.product_type}_표준-2026`, product_type: b.product_type, category: null,
      target_density: b.target_density, target_hardness: b.target_hardness, version_label: 'v1', note: '데모용 샘플 레시피입니다.',
      total_weight_kg: 100, liquid_ratio_mdi: 32,
      size_target_s: b.s, size_target_ss: b.ss, size_target_q: b.q, size_target_k_kk: b.kk,
      is_active: 1, deactivated_at: null, created_at: '2026-01-05T00:00:00.000Z', updated_at: '2026-11-20T00:00:00.000Z',
      materials: materialsList, sub_overrides: [],
    };
  });
}

function buildInactiveRecipe(materials) {
  const byName = Object.fromEntries(materials.map((m) => [m.name, m]));
  return {
    id: 199, name: '데모_단종레시피_구버전', product_type: '엘라스틱', category: null,
    target_density: 44, target_hardness: 175, version_label: 'v0', note: '예시로 비활성화해 둔 레시피입니다.',
    total_weight_kg: 100, liquid_ratio_mdi: 31,
    size_target_s: 56, size_target_ss: 68, size_target_q: 92, size_target_k_kk: 99,
    is_active: 0, deactivated_at: '2026-06-01T00:00:00.000Z', created_at: '2025-01-01T00:00:00.000Z', updated_at: '2026-06-01T00:00:00.000Z',
    materials: [materialLine(byName['데모_Base Polyol'], 1, 49, 'pol'), materialLine(byName['데모_MDI'], 2, 31, 'mdi')],
    sub_overrides: [],
  };
}

const SIZES = ['S', 'SS', 'Q', 'K,KK'];

function buildProductions(recipes) {
  const records = [];
  let id = 201;
  const dates = ['2026-11-02', '2026-11-05', '2026-11-09', '2026-11-12', '2026-11-16', '2026-11-19', '2026-11-23', '2026-11-27'];
  dates.forEach((date, i) => {
    const recipe = recipes[i % recipes.length];
    const yymmdd = date.slice(2, 4) + date.slice(5, 7) + date.slice(8, 10);
    const size = SIZES[i % SIZES.length];
    records.push({
      id: id++,
      production_date: date,
      product_type: recipe.product_type,
      recipe_id: recipe.id,
      recipe_name_snapshot: recipe.name,
      size,
      lot: `DEMO-${yymmdd}`,
      specimen_no: `${yymmdd}_1`,
      baseline_confirmed: 1,
      worker: '데모_작업자',
      note: '데모 조회용 샘플 기록입니다.',
      baseline_snapshot_json: null,
      production_time: '09:30',
      outdoor_temp_c: 12 + i,
      outdoor_humidity_pct: 40 + i,
      outdoor_temp_source: 'manual',
      outdoor_humidity_source: 'manual',
      weather_meta_json: null,
      created_at: `${date}T09:00:00.000Z`,
      updated_at: `${date}T09:00:00.000Z`,
      variables: {
        cream_time_sec: 8 + (i % 3),
        gel_time_sec: 60 + i * 2,
        rise_time_sec: 95 + i * 2,
        core_temp_c: 150 + i,
        density: recipe.target_density - 1 + (i % 3),
        hardness: recipe.target_hardness - 5 + (i % 5),
        polyol_kg: 60 + i,
        mdi_kg: 32 + (i % 4),
        liquid_ratio: 31 + (i % 3),
      },
      materials: recipe.materials.map((m, idx) => ({ ...m, id: idx + 1 })),
      recipe_name: recipe.name,
      quality_result_count: i % 3 === 0 ? 0 : 6,
      quality_pass_fail: i % 4 === 3 ? '불합격' : (i % 3 === 0 ? null : '합격'),
    });
  });
  return records;
}

function buildQualityItems() {
  return [
    { id: 1, key: 'pass_fail', label: '합격여부', unit: null, data_type: 'text', sort_order: 1, min_value: null, max_value: null, is_active: 1, is_required: 1 },
    { id: 2, key: 'density', label: '밀도', unit: 'kg/m³', data_type: 'number', sort_order: 2, min_value: 20, max_value: 80, is_active: 1, is_required: 1 },
    { id: 3, key: 'hardness', label: '경도', unit: 'N', data_type: 'number', sort_order: 3, min_value: 50, max_value: 300, is_active: 1, is_required: 1 },
    { id: 4, key: 'shrinkage', label: '수축', unit: null, data_type: 'issue_check', sort_order: 4, min_value: null, max_value: null, is_active: 1, is_required: 0 },
    { id: 5, key: 'air_bubble', label: '기포', unit: null, data_type: 'issue_check', sort_order: 5, min_value: null, max_value: null, is_active: 1, is_required: 0 },
  ];
}

function buildQualityResults(productions, qualityItems) {
  const byProd = {};
  const byKey = Object.fromEntries(qualityItems.map((q) => [q.key, q]));
  let id = 1;
  for (const p of productions) {
    if (p.quality_result_count === 0) continue;
    const rows = [];
    const item1 = byKey.pass_fail;
    rows.push({ id: id++, production_id: p.id, quality_item_id: item1.id, item_key: item1.key, item_label: item1.label, unit: item1.unit, data_type: item1.data_type, value_number: null, value_text: p.quality_pass_fail || '합격', inspected_at: p.production_date, inspector: '데모_검사자', note: null });
    const item2 = byKey.density;
    rows.push({ id: id++, production_id: p.id, quality_item_id: item2.id, item_key: item2.key, item_label: item2.label, unit: item2.unit, data_type: item2.data_type, value_number: p.variables.density, value_text: null, inspected_at: p.production_date, inspector: '데모_검사자', note: null });
    const item3 = byKey.hardness;
    rows.push({ id: id++, production_id: p.id, quality_item_id: item3.id, item_key: item3.key, item_label: item3.label, unit: item3.unit, data_type: item3.data_type, value_number: p.variables.hardness, value_text: null, inspected_at: p.production_date, inspector: '데모_검사자', note: null });
    const item4 = byKey.shrinkage;
    const shrinkIssue = p.quality_pass_fail === '불합격';
    rows.push({ id: id++, production_id: p.id, quality_item_id: item4.id, item_key: item4.key, item_label: item4.label, unit: item4.unit, data_type: item4.data_type, value_number: null, value_text: shrinkIssue ? '이상 있음::가장자리 수축' : '이상 없음', inspected_at: p.production_date, inspector: '데모_검사자', note: null });
    byProd[p.id] = rows;
  }
  return byProd;
}

function buildDefectTypes() {
  return [
    { id: 1, key: 'shrinkage', label: '수축', sort_order: 1, is_active: 1 },
    { id: 2, key: 'air_bubble', label: '기포', sort_order: 2, is_active: 1 },
    { id: 3, key: 'density_fail', label: '밀도불량', sort_order: 3, is_active: 1 },
    { id: 4, key: 'hardness_fail', label: '경도불량', sort_order: 4, is_active: 1 },
    { id: 5, key: 'color_fail', label: '색상불량', sort_order: 5, is_active: 0 },
  ];
}

function buildDefects(productions, defectTypes) {
  const byKey = Object.fromEntries(defectTypes.map((d) => [d.key, d]));
  const failing = productions.filter((p) => p.quality_pass_fail === '불합격');
  return failing.map((p, i) => {
    const dt = byKey.shrinkage;
    return {
      id: 301 + i,
      occurred_at: p.production_date,
      product_type: p.product_type,
      production_id: p.id,
      defect_type_id: dt.id,
      defect_type_label: dt.label,
      after_production_id: null,
      description: '데모 샘플 - 가장자리 수축이 관찰되었습니다.',
      condition_note: '실내 온도 다소 낮음(데모 값)',
      cause: '데모 샘플 원인 메모',
      action_taken: '촉매 투입량 조정(데모 값)',
      result_after: '재발포 결과 정상 범위로 개선(데모 값)',
      status: i % 2 === 0 ? 'resolved' : 'in_progress',
      author: '데모_작업자',
      note: null,
      production_date: p.production_date,
      recipe_name_snapshot: p.recipe_name_snapshot,
      lot: p.lot,
      variable_changes: [
        { variable_key: 'gel_time_sec', before_value: String(p.variables.gel_time_sec), after_value: String(p.variables.gel_time_sec - 5) },
      ],
    };
  });
}

function buildSimilaritySettings() {
  return [
    { id: 1, variable_key: 'cream_time_sec', label: '크림타임(초)', unit: '초', weight: 1, min_value: 0, max_value: 60, is_enabled: 1, sort_order: 1 },
    { id: 2, variable_key: 'gel_time_sec', label: '겔타임(초)', unit: '초', weight: 1, min_value: 0, max_value: 300, is_enabled: 1, sort_order: 2 },
    { id: 3, variable_key: 'rise_time_sec', label: '라이즈타임(초)', unit: '초', weight: 1, min_value: 0, max_value: 300, is_enabled: 1, sort_order: 3 },
    { id: 4, variable_key: 'core_temp_c', label: '코어온도(℃)', unit: '℃', weight: 1, min_value: 0, max_value: 250, is_enabled: 1, sort_order: 4 },
    { id: 5, variable_key: 'polyol_kg', label: 'Polyol 투입량(kg)', unit: 'kg', weight: 0.5, min_value: 0, max_value: 500, is_enabled: 1, sort_order: 5 },
    { id: 6, variable_key: 'mdi_kg', label: 'MDI 투입량(kg)', unit: 'kg', weight: 0.5, min_value: 0, max_value: 500, is_enabled: 1, sort_order: 6 },
    { id: 7, variable_key: 'liquid_ratio', label: '액비(%)', unit: '%', weight: 0.5, min_value: 0, max_value: 100, is_enabled: 1, sort_order: 7 },
  ];
}

function buildUsers() {
  return [
    { id: 1, username: 'demo', name: '데모 관리자', department: '안성 생산팀(데모)', email: '', is_active: true, is_super_admin: true, must_change_password: false, is_locked: false, created_at: '2026-01-01T00:00:00.000Z', permissions: PAGE_KEYS.map((p) => ({ page_key: p.key, view: true, create: true, edit: true, delete: true, purge: true })) },
    { id: 2, username: 'demo_prod', name: '데모_생산담당', department: '생산1팀(데모)', email: '', is_active: true, is_super_admin: false, must_change_password: false, is_locked: false, created_at: '2026-02-01T00:00:00.000Z', permissions: [{ page_key: 'production', view: true, create: true, edit: true, delete: false, purge: false }, { page_key: 'quality', view: true, create: true, edit: false, delete: false, purge: false }] },
    { id: 3, username: 'demo_qc', name: '데모_품질담당', department: '품질팀(데모)', email: '', is_active: true, is_super_admin: false, must_change_password: false, is_locked: false, created_at: '2026-02-10T00:00:00.000Z', permissions: [{ page_key: 'quality', view: true, create: true, edit: true, delete: false, purge: false }, { page_key: 'defects', view: true, create: true, edit: true, delete: false, purge: false }] },
    { id: 4, username: 'demo_guest', name: '데모_열람전용', department: '안성 생산팀(데모)', email: '', is_active: true, is_super_admin: false, must_change_password: false, is_locked: false, created_at: '2026-03-01T00:00:00.000Z', permissions: [{ page_key: 'recipes', view: true, create: false, edit: false, delete: false, purge: false }] },
    { id: 5, username: 'demo_locked', name: '데모_잠김계정', department: '생산2팀(데모)', email: '', is_active: true, is_super_admin: false, must_change_password: false, is_locked: true, created_at: '2026-03-15T00:00:00.000Z', permissions: [] },
  ];
}

function buildNotices() {
  return [
    { id: 401, title: '[데모] FoamNote 뷰어 모드 안내', popup_summary: '이 화면은 조회 전용 데모입니다.', body: '이 페이지는 실제 데이터가 아닌 샘플 데이터로 구성된 조회 전용 데모입니다. 입력·수정·삭제는 동작하지 않습니다.', show_popup: true, starts_at: null, ends_at: null, is_published: true, created_at: '2026-11-01T00:00:00.000Z', updated_at: '2026-11-01T00:00:00.000Z' },
    { id: 402, title: '[데모] 공지사항 예시', popup_summary: null, body: '공지사항 본문 예시입니다. 실제 서비스에서는 최종관리자만 게시·게시중지할 수 있습니다.', show_popup: false, starts_at: null, ends_at: null, is_published: true, created_at: '2026-10-20T00:00:00.000Z', updated_at: '2026-10-20T00:00:00.000Z' },
    { id: 403, title: '[데모] 작성중 초안(비공개)', popup_summary: null, body: '게시되지 않은 초안 예시 - 열람 목록에는 보이지 않습니다.', show_popup: false, starts_at: null, ends_at: null, is_published: false, created_at: '2026-11-05T00:00:00.000Z', updated_at: '2026-11-05T00:00:00.000Z' },
  ];
}

function buildAuditLog() {
  return [
    { id: 501, action_at: '2026-11-20T01:00:00.000Z', user_id: 1, username_snapshot: 'demo', name_snapshot: '데모 관리자', department_snapshot: '안성 생산팀(데모)', target_type: 'recipe', target_id: '101', action_type: 'update', before_json: JSON.stringify({ name: '데모_엘라스틱_표준-2025' }), after_json: JSON.stringify({ name: '데모_엘라스틱_표준-2026' }), detail: null },
    { id: 502, action_at: '2026-11-18T05:00:00.000Z', user_id: 2, username_snapshot: 'demo_prod', name_snapshot: '데모_생산담당', department_snapshot: '생산1팀(데모)', target_type: 'production', target_id: '203', action_type: 'create', before_json: null, after_json: JSON.stringify({ production_date: '2026-11-09', product_type: '테롤12' }), detail: null },
    { id: 503, action_at: '2026-11-15T02:00:00.000Z', user_id: 3, username_snapshot: 'demo_qc', name_snapshot: '데모_품질담당', department_snapshot: '품질팀(데모)', target_type: 'quality_result', target_id: '204', action_type: 'update', before_json: null, after_json: null, detail: '데모 샘플 변경 기록' },
  ];
}

function buildBoardMapping(recipes) {
  return recipes.map((r, i) => ({
    id: i + 1, recipe_id: r.id, recipe_name: r.name,
    product_key: DEMO_PRODUCT_KEYS[i % DEMO_PRODUCT_KEYS.length], season: DEMO_SEASONS[i % DEMO_SEASONS.length],
  }));
}

function buildBlendDownloads(recipes) {
  return recipes.map((r, i) => {
    const mdiRatio = 0.32; // 데모용 액비(참고 비율) - 실제 값이 아니다
    const results = [
      { label: 'S', polKg: Math.round(r.size_target_s * (1 - mdiRatio) * 10) / 10, mdiKg: Math.round(r.size_target_s * mdiRatio * 10) / 10 },
      { label: 'SS', polKg: Math.round(r.size_target_ss * (1 - mdiRatio) * 10) / 10, mdiKg: Math.round(r.size_target_ss * mdiRatio * 10) / 10 },
      { label: 'Q', polKg: Math.round(r.size_target_q * (1 - mdiRatio) * 10) / 10, mdiKg: Math.round(r.size_target_q * mdiRatio * 10) / 10 },
      { label: 'K,KK', polKg: Math.round(r.size_target_k_kk * (1 - mdiRatio) * 10) / 10, mdiKg: Math.round(r.size_target_k_kk * mdiRatio * 10) / 10 },
    ];
    return {
      id: i + 1, ref_type: 'recipe', ref_id: r.id, product_type: r.product_type, base_name: r.name,
      downloaded_at: `2026-11-${String(10 + i).padStart(2, '0')}T03:00:00.000Z`, worker: '데모_작업자',
      sizes_json: JSON.stringify({ S: r.size_target_s, SS: r.size_target_ss, Q: r.size_target_q, 'K,KK': r.size_target_k_kk }),
      results_json: JSON.stringify(results),
      recipe_version_snapshot: JSON.stringify({ version_label: r.version_label }),
      deleted_at: null, delete_reason: null, deleted_by: null,
    };
  });
}

function buildBlendBoardSlots(blendDownloads) {
  const regs = [];
  let regId = 1;
  for (let i = 0; i < DEMO_PRODUCT_KEYS.length; i++) {
    const calc = blendDownloads[i % blendDownloads.length];
    DEMO_SEASONS.forEach((season) => {
      regs.push({
        id: regId++, product_key: DEMO_PRODUCT_KEYS[i], season,
        calc_id: calc.id, registered_by: '데모_관리자', registered_at: '2026-11-20T00:00:00.000Z',
      });
    });
  }
  return regs;
}

export function seedDemoData() {
  const materials = buildMaterials();
  const recipesActive = buildRecipes(materials);
  const recipeInactive = buildInactiveRecipe(materials);
  const recipes = [...recipesActive, recipeInactive];
  const productions = buildProductions(recipesActive);
  const qualityItems = buildQualityItems();
  const qualityResultsByProduction = buildQualityResults(productions, qualityItems);
  const defectTypes = buildDefectTypes();
  const defects = buildDefects(productions, defectTypes);
  const similaritySettings = buildSimilaritySettings();
  const users = buildUsers();
  const notices = buildNotices();
  const auditLog = buildAuditLog();
  const boardMapping = buildBoardMapping(recipesActive);
  const blendDownloads = buildBlendDownloads(recipesActive);
  const blendBoardRegistrations = buildBlendBoardSlots(blendDownloads);
  const foamSizes = ['S', 'SS', 'Q', 'K', 'KK'].map((size, i) => ({ size, width_cm: 90 + i * 10, depth_cm: 200 }));
  const foamCorrections = DEMO_PRODUCT_KEYS.flatMap((pt) => ['S', 'SS', 'Q', 'K', 'KK'].map((size) => ({ id: `${pt}-${size}`, product_type: pt, size, factor: 1, measured_at: null, note: null, updated_at: '2026-11-01T00:00:00.000Z' })));
  const qualitySpecs = qualityItems.filter((q) => q.data_type === 'number').flatMap((q) => DEMO_PRODUCT_KEYS.map((pt, i) => ({ id: `${q.key}-${pt}`, product_type: pt, item_key: q.key, min_value: q.min_value, max_value: q.max_value, updated_at: '2026-11-01T00:00:00.000Z' })));

  return {
    materials, recipes, productions, qualityItems, qualityResultsByProduction, defectTypes, defects,
    similaritySettings, users, notices, auditLog, boardMapping, blendDownloads, blendBoardRegistrations,
    foamSizes, foamCorrections, qualitySpecs,
    permissionRequestsPending: [],
    businessHoursPending: [],
    adminNotifications: [],
    loginMessage: '데모(뷰어) 모드입니다. 아이디·비밀번호를 아무 값이나 입력하고 로그인하세요. 모든 데이터는 샘플이며 저장되지 않습니다.',
  };
}
