// 뷰어(데모) 모드 - 실제 서버 대신 가짜 데이터를 돌려준다. client.js가 VITE_DEMO_MODE일 때만
// 이 모듈로 요청을 넘긴다(일반 빌드에서는 이 파일이 아예 쓰이지 않는다).
import { seedDemoData, buildDemoPermissions, DEMO_USER } from './demoData.js';

const db = seedDemoData();
let demoToken = null;

function alertBlocked(message = '뷰어(데모) 모드에서는 입력·수정·삭제를 할 수 없습니다. 조회만 가능합니다.') {
  try { window.alert(message); } catch { /* 브라우저 환경이 아니면 무시 */ }
}

function splitPath(path) {
  const qIdx = path.indexOf('?');
  return qIdx === -1 ? [path, ''] : [path.slice(0, qIdx), path.slice(qIdx + 1)];
}

function parseBody(options) {
  if (!options || options.body == null) return {};
  try { return JSON.parse(options.body); } catch { return {}; }
}

function compile(pattern) {
  const paramNames = [];
  const re = new RegExp(
    '^' + pattern.replace(/:[a-zA-Z0-9_]+/g, (m) => { paramNames.push(m.slice(1)); return '([^/]+)'; }) + '$'
  );
  return { re, paramNames };
}

const ROUTES = []; // { method, compiled, handler }
function on(method, pattern, handler) {
  ROUTES.push({ method, compiled: compile(pattern), handler });
}

function meResponse() {
  return {
    user: DEMO_USER,
    permissions: buildDemoPermissions(),
    temp_permissions: [],
    within_business_hours: true,
  };
}

// ---- 조회(GET) ----

on('GET', '/auth/login-message', () => ({ message: db.loginMessage }));
on('GET', '/auth/me', () => meResponse());

on('GET', '/permission-requests/mine', () => []);
on('GET', '/permission-requests/pending', () => db.permissionRequestsPending);
on('GET', '/business-hours-requests/mine', () => []);
on('GET', '/business-hours-requests/pending', () => db.businessHoursPending);
on('GET', '/security/notifications', () => db.adminNotifications);
on('GET', '/security/login-log', () => []);
on('GET', '/security/download-log', () => []);
on('GET', '/security/capture-log', () => []);

function matchesQuery(value, needle) {
  return String(value ?? '').toLowerCase().includes(String(needle).toLowerCase());
}

on('GET', '/recipes', (params, query) => {
  const q = query.get('q');
  const productType = query.get('product_type');
  const includeInactive = query.get('include_inactive') === '1';
  return db.recipes
    .filter((r) => (includeInactive ? true : r.is_active))
    .filter((r) => !q || matchesQuery(r.name, q))
    .filter((r) => !productType || r.product_type === productType)
    .map(({ materials, sub_overrides, ...rest }) => rest);
});

on('GET', '/recipes/inactive-list', () => db.recipes
  .filter((r) => !r.is_active)
  .map((r) => ({ id: r.id, name: r.name, product_type: r.product_type, deactivated_at: r.deactivated_at, updated_at: r.updated_at, production_count: db.productions.filter((p) => p.recipe_id === r.id).length })));

on('GET', '/recipes/:id/impact', (params) => ({ production_count: db.productions.filter((p) => String(p.recipe_id) === String(params.id)).length }));

on('GET', '/recipes/:id', (params) => {
  const recipe = db.recipes.find((r) => String(r.id) === String(params.id));
  if (!recipe) return { __status: 404, error: 'not_found' };
  return recipe;
});

on('GET', '/materials', (params, query) => {
  const includeInactive = query.get('include_inactive') === '1';
  const order = query.get('order');
  let list = db.materials.filter((m) => (includeInactive ? true : m.is_active));
  if (order === 'recent') list = [...list].sort((a, b) => (b.last_used_at || '').localeCompare(a.last_used_at || ''));
  return list;
});

on('GET', '/materials/:id/impact', () => ({ recipes: [], productions: [], parentMaterials: [] }));

on('GET', '/materials/:id', (params) => {
  const material = db.materials.find((m) => String(m.id) === String(params.id));
  if (!material) return { __status: 404, error: 'not_found' };
  return { ...material, components: [] };
});

function filterProductions(query) {
  const from = query.get('from');
  const to = query.get('to');
  const productType = query.get('product_type');
  const recipeId = query.get('recipe_id');
  const specimenNo = query.get('specimen_no');
  const q = query.get('q');
  const status = query.get('status');
  const limit = Math.min(Number(query.get('limit')) || 100, 500);
  const orderByCreated = query.get('order') === 'created';
  let list = db.productions.filter((p) => {
    if (from && p.production_date < from) return false;
    if (to && p.production_date > to) return false;
    if (productType && p.product_type !== productType) return false;
    if (recipeId && String(p.recipe_id) !== String(recipeId)) return false;
    if (specimenNo && p.specimen_no !== specimenNo) return false;
    if (q && !matchesQuery(p.specimen_no, q) && !matchesQuery(p.lot, q)) return false;
    if (status === 'pending' && p.quality_result_count > 0) return false;
    return true;
  });
  list = [...list].sort((a, b) => (orderByCreated ? b.created_at.localeCompare(a.created_at) : b.production_date.localeCompare(a.production_date)));
  return list.slice(0, limit);
}

on('GET', '/production', (params, query) => filterProductions(query).map(({ variables, materials, ...rest }) => rest));

on('GET', '/production/:id/revisions', () => []);
on('GET', '/production/:id/impact', (params) => ({
  quality_count: (db.qualityResultsByProduction[params.id] || []).length,
  defect_count: db.defects.filter((d) => String(d.production_id) === String(params.id)).length,
}));

on('GET', '/production/:id', (params) => {
  const record = db.productions.find((p) => String(p.id) === String(params.id));
  if (!record) return { __status: 404, error: 'not_found' };
  const variables = Object.entries(record.variables || {}).map(([variable_key, v]) => ({
    variable_key, value_number: typeof v === 'number' ? v : null, value_text: typeof v === 'number' ? null : String(v),
  }));
  return { ...record, variables, blend_downloads: [], baseline_snapshot: null, weather_meta: null };
});

on('GET', '/quality/items', () => db.qualityItems.filter((i) => i.is_active));
on('GET', '/quality/candidates', (params, query) => filterProductions(query).map((p) => ({
  id: p.id, production_date: p.production_date, product_type: p.product_type, specimen_no: p.specimen_no, lot: p.lot,
  recipe_name: p.recipe_name, quality_result_count: p.quality_result_count, quality_pass_fail: p.quality_pass_fail,
})));
on('GET', '/quality/:productionId', (params) => db.qualityResultsByProduction[params.productionId] || []);

on('GET', '/defects/types', () => db.defectTypes.filter((t) => t.is_active));
on('GET', '/defects/variable-keys', () => db.similaritySettings.map((s) => s.variable_key).sort());
on('GET', '/defects/:id', (params) => {
  const record = db.defects.find((d) => String(d.id) === String(params.id));
  if (!record) return { __status: 404, error: 'not_found' };
  const production = db.productions.find((p) => p.id === record.production_id) || null;
  return { ...record, production };
});
on('GET', '/defects', (params, query) => {
  const productionId = query.get('production_id');
  const productType = query.get('product_type');
  const status = query.get('status');
  const q = query.get('q');
  return db.defects.filter((d) => {
    if (productionId && String(d.production_id) !== String(productionId)) return false;
    if (productType && d.product_type !== productType) return false;
    if (status && d.status !== status) return false;
    if (q && !matchesQuery(d.description, q) && !matchesQuery(d.cause, q) && !matchesQuery(d.action_taken, q) && !matchesQuery(d.result_after, q)) return false;
    return true;
  });
});

on('GET', '/settings/similarity', () => db.similaritySettings);
on('GET', '/settings/quality-items', () => db.qualityItems);
on('GET', '/settings/quality-specs', (params, query) => {
  const productType = query.get('product_type');
  const itemKey = query.get('item_key');
  return db.qualitySpecs.filter((s) => (!productType || s.product_type === productType) && (!itemKey || s.item_key === itemKey));
});
on('GET', '/settings/defect-types', () => db.defectTypes);
on('GET', '/settings/foam-sizes', () => db.foamSizes);
on('GET', '/settings/foam-correction', (params, query) => {
  const productType = query.get('product_type');
  const size = query.get('size');
  return db.foamCorrections.filter((c) => (!productType || c.product_type === productType) && (!size || c.size === size));
});
on('GET', '/settings/recipe-board-mapping', () => db.boardMapping);
on('GET', '/settings/weather-location', () => ({ configured: false }));
on('GET', '/settings/login-message', () => ({ message: db.loginMessage, enabled: true }));

on('GET', '/blend-board/history', (params, query) => {
  const productKey = query.get('product_key');
  const season = query.get('season');
  return db.blendBoardRegistrations
    .filter((r) => r.product_key === productKey && r.season === season)
    .map((r) => ({ id: r.id, calc_id: r.calc_id, registered_by: r.registered_by, registered_at: r.registered_at, calc: db.blendDownloads.find((c) => c.id === r.calc_id) || null }));
});
on('GET', '/blend-board/suggest', () => ({ product_key: null, season: null, reason: '데모 모드에서는 위치를 자동으로 제안하지 않습니다.' }));
on('GET', '/blend-board', () => {
  const regBySlot = {};
  for (const r of db.blendBoardRegistrations) regBySlot[`${r.product_key}__${r.season}`] = r;
  const slots = [];
  const products = [...new Set(db.blendBoardRegistrations.map((r) => r.product_key))];
  const seasons = [...new Set(db.blendBoardRegistrations.map((r) => r.season))];
  for (const product_key of products) {
    for (const season of seasons) {
      const reg = regBySlot[`${product_key}__${season}`];
      const calc = reg ? db.blendDownloads.find((c) => c.id === reg.calc_id) : null;
      const sizes = calc?.sizes_json ? JSON.parse(calc.sizes_json) : null;
      slots.push({
        product_key, season,
        registration: reg ? { id: reg.id, calc_id: reg.calc_id, registered_by: reg.registered_by, registered_at: reg.registered_at, calc: calc ? { ...calc, sizes, results: calc.results_json ? JSON.parse(calc.results_json) : null } : null } : null,
      });
    }
  }
  return { products, seasons, slots };
});

on('GET', '/blend-downloads/deleted', () => []);
on('GET', '/blend-downloads/by-ref', () => []);
on('GET', '/blend-downloads/:id', (params) => {
  const row = db.blendDownloads.find((d) => String(d.id) === String(params.id));
  if (!row) return { __status: 404, error: 'not_found' };
  return { ...row, sizes: row.sizes_json ? JSON.parse(row.sizes_json) : null, results: row.results_json ? JSON.parse(row.results_json) : null };
});
on('GET', '/blend-downloads', (params, query) => {
  const productType = query.get('product_type');
  return db.blendDownloads
    .filter((d) => !d.deleted_at)
    .filter((d) => !productType || d.product_type === productType)
    .map((row) => ({ ...row, sizes: row.sizes_json ? JSON.parse(row.sizes_json) : null, results: row.results_json ? JSON.parse(row.results_json) : null }));
});

on('GET', '/blend-corrections', () => []);
on('GET', '/blend-corrections/:id', () => ({ __status: 404, error: 'not_found' }));

on('GET', '/dashboard', () => {
  const recent = [...db.productions]
    .sort((a, b) => b.production_date.localeCompare(a.production_date))
    .slice(0, 5)
    .map((p) => ({ id: p.id, production_date: p.production_date, product_type: p.product_type, size: p.size, recipe_name: p.recipe_name }));
  return {
    recipe_count: db.recipes.filter((r) => r.is_active).length,
    production_this_month: db.productions.length,
    quality_checks_this_month: Object.keys(db.qualityResultsByProduction).length,
    recent,
    production_today: 0,
    uninspected_count: db.productions.filter((p) => p.quality_result_count === 0).length,
    action_pending_count: db.defects.filter((d) => d.status === 'in_progress').length,
  };
});

on('GET', '/weather/lookup', () => ({ available: false, reason: 'location_not_set', message: '데모 모드에서는 온습도 조회 위치가 설정되어 있지 않습니다.' }));

on('GET', '/users', () => db.users);
on('GET', '/users/:id/temp-permissions', () => []);

on('GET', '/audit-log/:id', (params) => {
  const row = db.auditLog.find((a) => String(a.id) === String(params.id));
  return row || { __status: 404, error: 'not_found' };
});
on('GET', '/audit-log', (params, query) => {
  const userId = query.get('user_id');
  const targetType = query.get('target_type');
  const actionType = query.get('action_type');
  return db.auditLog.filter((a) => (!userId || String(a.user_id) === String(userId)) && (!targetType || a.target_type === targetType) && (!actionType || a.action_type === actionType));
});

on('GET', '/notices/popup', () => db.notices.filter((n) => n.is_published && n.show_popup));
on('GET', '/notices/:id', (params) => {
  const n = db.notices.find((x) => String(x.id) === String(params.id));
  if (!n || !n.is_published) return { __status: 404, error: 'not_found' };
  return n;
});
on('GET', '/notices', () => db.notices.filter((n) => n.is_published));

on('GET', '/search/recent', (params, query) => filterProductions(query).map((p) => ({
  id: p.id, production_date: p.production_date, created_at: p.created_at, product_type: p.product_type,
  specimen_no: p.specimen_no, lot: p.lot, quality_result_count: p.quality_result_count, quality_pass_fail: p.quality_pass_fail,
})));

// ---- 쓰기(POST/PUT/DELETE) ----

on('POST', '/auth/login', (params, query, body) => {
  demoToken = `demo-token-${Date.now()}`;
  return {
    token: demoToken, user: DEMO_USER, permissions: buildDemoPermissions(),
    temp_permissions: [], within_business_hours: true,
  };
});
on('POST', '/auth/logout', () => ({ ok: true }));
on('POST', '/notices/:id/dismiss', () => ({ ok: true }));
on('POST', '/security/download-log', () => ({ ok: true }));
on('POST', '/security/capture-log', () => ({ ok: true }));
on('POST', '/permission-requests', () => ({ id: 'demo', already_pending: false }));
on('PUT', '/security/notifications/:id/read', () => ({ ok: true }));
on('PUT', '/permission-requests/:id/approve', () => ({ ok: true }));
on('PUT', '/permission-requests/:id/reject', () => ({ ok: true }));
on('PUT', '/business-hours-requests/:id/approve', () => ({ ok: true }));
on('PUT', '/business-hours-requests/:id/reject', () => ({ ok: true }));
on('POST', '/business-hours-requests', () => ({ id: 'demo' }));

on('POST', '/search/similarity', (params, query, body) => {
  const conditions = body.conditions || {};
  const filters = body.filters || {};
  const targetKeys = Object.keys(conditions).filter((k) => conditions[k] !== '' && conditions[k] != null && !Number.isNaN(Number(conditions[k])));
  let candidates = db.productions.filter((p) => {
    if (filters.from && p.production_date < filters.from) return false;
    if (filters.to && p.production_date > filters.to) return false;
    if (filters.product_type && p.product_type !== filters.product_type) return false;
    if (filters.recipe_id && String(p.recipe_id) !== String(filters.recipe_id)) return false;
    if (filters.q && !matchesQuery(p.specimen_no, filters.q) && !matchesQuery(p.lot, filters.q)) return false;
    return true;
  });
  const labelByKey = Object.fromEntries(db.similaritySettings.map((s) => [s.variable_key, s.label]));
  const weightByKey = Object.fromEntries(db.similaritySettings.map((s) => [s.variable_key, s.weight]));
  if (targetKeys.length === 0) {
    const results = candidates.slice(0, 20).map((p) => ({
      id: p.id, production_date: p.production_date, product_type: p.product_type, recipe_id: p.recipe_id, recipe_name_snapshot: p.recipe_name_snapshot,
      size: p.size, lot: p.lot, specimen_no: p.specimen_no, worker: p.worker, note: p.note,
      score: null, matched_count: 0, matched_keys: [], estimated: [], basis: 'actual', pass_fail: p.quality_pass_fail, defect_match: [],
    }));
    return { results, compared_keys: [], mode: 'list' };
  }
  const weightTotal = targetKeys.reduce((s, k) => s + (weightByKey[k] || 0), 0) || 1;
  const scored = candidates.map((p) => {
    let weightedSum = 0; let weightMatched = 0; const matchedKeys = [];
    for (const key of targetKeys) {
      const val = p.variables?.[key];
      if (val == null) continue;
      const target = Number(conditions[key]);
      const diff = Math.abs(val - target);
      const scale = Math.abs(target) > 0 ? Math.abs(target) : 1;
      const sim = Math.max(0, 1 - diff / scale);
      const w = weightByKey[key] || 0;
      weightedSum += sim * w; weightMatched += w; matchedKeys.push(labelByKey[key] || key);
    }
    const score = weightMatched > 0 ? (weightedSum / weightMatched) * (weightMatched / weightTotal) : null;
    return {
      id: p.id, production_date: p.production_date, product_type: p.product_type, recipe_id: p.recipe_id, recipe_name_snapshot: p.recipe_name_snapshot,
      size: p.size, lot: p.lot, specimen_no: p.specimen_no, worker: p.worker, note: p.note,
      score, matched_count: matchedKeys.length, matched_keys: matchedKeys, estimated: [], basis: 'actual', pass_fail: p.quality_pass_fail, defect_match: [],
    };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).slice(0, 20);
  return { results: scored, compared_keys: targetKeys.map((k) => labelByKey[k] || k), mode: 'similarity' };
});

// 이 쓰기 요청들은 '콘텐츠를 바꾸는' 동작이 아니라 조용히 성공해도 되는 보조 동작이므로
// 차단 안내(alert)를 띄우지 않는다 - 로그아웃, 팝업 '하루 동안 안 보기', 다운로드/캡쳐 텔레메트리,
// 권한·시간외 사용 신청(버튼 자체가 이미 '권한 없음'을 의미하므로 중복 안내 불필요), 로그인.
const SILENT_WRITE_PATTERNS = [
  /^\/auth\/login$/, /^\/auth\/logout$/,
  /^\/notices\/[^/]+\/dismiss$/,
  /^\/security\/download-log$/, /^\/security\/capture-log$/,
  /^\/permission-requests$/, /^\/permission-requests\/[^/]+\/(approve|reject)$/,
  /^\/business-hours-requests$/, /^\/business-hours-requests\/[^/]+\/(approve|reject)$/,
  /^\/security\/notifications\/[^/]+\/read$/,
];
// 검색은 쓰기(POST)지만 실제로는 조회 동작이라 차단하지 않는다(데모에서도 실제로 동작해야 함).
const READ_LIKE_POST_PATTERNS = [/^\/search\/similarity$/];

function isSilentWrite(pathname) {
  return SILENT_WRITE_PATTERNS.some((re) => re.test(pathname));
}
function isReadLikePost(pathname) {
  return READ_LIKE_POST_PATTERNS.some((re) => re.test(pathname));
}

function findRoute(method, pathname) {
  for (const r of ROUTES) {
    if (r.method !== method) continue;
    const m = pathname.match(r.compiled.re);
    if (!m) continue;
    const params = {};
    r.compiled.paramNames.forEach((name, i) => { params[name] = decodeURIComponent(m[i + 1]); });
    return { handler: r.handler, params };
  }
  return null;
}

export async function demoRequest(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const [pathname, search] = splitPath(path);
  const query = new URLSearchParams(search);
  const body = parseBody(options);

  const found = findRoute(method, pathname);
  let result;
  if (found) {
    result = found.handler(found.params, query, body);
    if (method !== 'GET' && !isSilentWrite(pathname) && !isReadLikePost(pathname)) {
      alertBlocked();
    }
  } else if (method === 'GET') {
    result = [];
  } else {
    alertBlocked();
    result = { ok: true, id: 'demo' };
  }

  if (result && typeof result === 'object' && result.__status) {
    const { __status, ...rest } = result;
    const err = new Error(rest.error || `요청 실패 (${__status})`);
    throw err;
  }
  return result;
}
