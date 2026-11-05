import { Hono } from 'hono';
import { validateField, validateNumber } from '../../../shared/validation.js';
import { PRODUCT_KEYS as BOARD_PRODUCT_KEYS, SEASONS as BOARD_SEASONS } from './blendBoard.js';
import { decodePlusCode } from '../../lib/plusCode.js';
import { requireAuth, requirePermission, logAudit } from '../../lib/auth.js';

const app = new Hono();
// 조회(GET)는 생산기록·품질검사·불량대응·유사검색·배합계산 등 일반 작업 화면이 카탈로그(변수 정의,
// 승인 규격, 발포 사이즈 등)를 읽는 데도 쓰이므로 로그인만 되어 있으면 막지 않는다(그 값 자체는 배합값·
// 비밀번호처럼 민감하지 않다). 등록·수정·삭제는 각 하위 자원마다 해당 settings.* 권한을 따로 요구한다
// (탭별로 수정 권한을 따로 둔다는 요청사항).
app.use('*', requireAuth());

function validateMinMax(min_value, max_value) {
  return (
    validateNumber(min_value, { label: '최소값' }) ||
    validateNumber(max_value, { label: '최대값' }) ||
    (min_value !== null && max_value !== null && Number(min_value) > Number(max_value) ? '최소값이 최대값보다 클 수 없습니다.' : null)
  );
}

// [발포 사이즈·보정 설정] - 치수(가로/세로)·보정계수는 양수만 허용한다. 기본 배합(목표 총량)은 K/KK 공통이지만
// 높이 보정은 K·KK 바닥 면적이 달라 치수·보정계수를 각각 따로 관리한다.
const FOAM_SIZES = ['S', 'SS', 'Q', 'K', 'KK'];
function validatePositive(value, label) {
  const error = validateNumber(value, { required: true, label });
  if (error) return error;
  if (Number(value) <= 0) return `${label}은(는) 0보다 큰 값이어야 합니다.`;
  return null;
}

app.get('/similarity', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM similarity_settings ORDER BY sort_order').all();
  return c.json(results);
});

app.post('/similarity', requirePermission('settings.similarity', 'create'), async (c) => {
  const db = c.env.DB;
  const body = await c.req.json();
  const variable_key = String(body.variable_key || '').trim();
  const label = String(body.label || '').trim();
  const { unit = null, weight = 1, min_value = null, max_value = null } = body;
  if (!variable_key || !label) return c.json({ error: '키와 변수명을 입력하세요(공백만 입력할 수 없습니다).' }, 400);
  const error = validateField('similarity_settings.weight', weight) || validateMinMax(min_value, max_value);
  if (error) return c.json({ error }, 400);
  const existing = await db.prepare('SELECT id FROM similarity_settings WHERE variable_key = ?').bind(variable_key).first();
  if (existing) return c.json({ error: `이미 사용 중인 키입니다: ${variable_key}` }, 400);
  const { results } = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM similarity_settings').all();
  const sortOrder = results[0]?.n || 1;
  const result = await db
    .prepare('INSERT INTO similarity_settings (variable_key, label, unit, weight, min_value, max_value, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(variable_key, label, unit, weight, min_value, max_value, sortOrder)
    .run();
  const id = result.meta.last_row_id;
  await logAudit(db, { user: c.get('user'), targetType: 'settings.similarity', targetId: id, actionType: 'create', after: { variable_key, label, weight } }).run();
  return c.json({ id }, 201);
});

app.put('/similarity/:id', requirePermission('settings.similarity', 'edit'), async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const { label, unit = null, weight, is_enabled, min_value = null, max_value = null } = await c.req.json();
  const error = validateField('similarity_settings.weight', weight) || validateMinMax(min_value, max_value);
  if (error) return c.json({ error }, 400);
  const before = await db.prepare('SELECT label, weight, is_enabled, min_value, max_value FROM similarity_settings WHERE id = ?').bind(id).first();
  await db.batch([
    db.prepare('UPDATE similarity_settings SET label=?, unit=?, weight=?, is_enabled=?, min_value=?, max_value=? WHERE id=?').bind(label, unit, weight, is_enabled ? 1 : 0, min_value, max_value, id),
    logAudit(db, { user: c.get('user'), targetType: 'settings.similarity', targetId: id, actionType: 'update', before, after: { label, weight, is_enabled: !!is_enabled, min_value, max_value } }),
  ]);
  return c.json({ ok: true });
});

app.get('/quality-items', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM quality_items ORDER BY sort_order').all();
  return c.json(results);
});

app.post('/quality-items', requirePermission('settings.quality_items', 'create'), async (c) => {
  const db = c.env.DB;
  const body = await c.req.json();
  const key = String(body.key || '').trim();
  const label = String(body.label || '').trim();
  const { unit = null, data_type = 'number', min_value = null, max_value = null } = body;
  if (!key || !label) return c.json({ error: '키와 항목명을 입력하세요(공백만 입력할 수 없습니다).' }, 400);
  const error = validateMinMax(min_value, max_value);
  if (error) return c.json({ error }, 400);
  const existing = await db.prepare('SELECT id FROM quality_items WHERE key = ?').bind(key).first();
  if (existing) return c.json({ error: `이미 사용 중인 키입니다: ${key}` }, 400);
  const { results } = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM quality_items').all();
  const sortOrder = results[0]?.n || 1;
  const result = await db
    .prepare('INSERT INTO quality_items (key, label, unit, data_type, sort_order, min_value, max_value) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(key, label, unit, data_type, sortOrder, min_value, max_value)
    .run();
  const id = result.meta.last_row_id;
  await logAudit(db, { user: c.get('user'), targetType: 'settings.quality_items', targetId: id, actionType: 'create', after: { key, label, data_type } }).run();
  return c.json({ id }, 201);
});

app.put('/quality-items/:id', requirePermission('settings.quality_items', 'edit'), async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const body = await c.req.json();
  const { label, unit = null, data_type, is_active, min_value = null, max_value = null } = body;
  const error = validateMinMax(min_value, max_value);
  if (error) return c.json({ error }, 400);
  // is_required를 보내지 않은 요청(예: 이 필드를 모르는 이전 화면)은 기존 값을 그대로 둔다(0으로 되돌리지 않음).
  const isRequired = body.is_required === undefined ? null : (body.is_required ? 1 : 0);
  const before = await db.prepare('SELECT label, data_type, is_active, min_value, max_value, is_required FROM quality_items WHERE id = ?').bind(id).first();
  await db.batch([
    db
      .prepare('UPDATE quality_items SET label=?, unit=?, data_type=?, is_active=?, min_value=?, max_value=?, is_required=COALESCE(?, is_required) WHERE id=?')
      .bind(label, unit, data_type, is_active ? 1 : 0, min_value, max_value, isRequired, id),
    logAudit(db, { user: c.get('user'), targetType: 'settings.quality_items', targetId: id, actionType: 'update', before, after: { label, data_type, is_active: !!is_active, min_value, max_value } }),
  ]);
  return c.json({ ok: true });
});

// 제품별 승인 품질규격(합격 범위) - quality_items.min/max(입력 허용범위)와 분리된 실제 판정 기준.
// 등록되지 않은 제품·항목은 화면에서 자동 합격 판정을 내지 않는다.
app.get('/quality-specs', async (c) => {
  const productType = c.req.query('product_type');
  const itemKey = c.req.query('item_key');
  const conditions = [];
  const params = [];
  if (productType) { conditions.push('product_type = ?'); params.push(productType); }
  if (itemKey) { conditions.push('item_key = ?'); params.push(itemKey); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(`SELECT * FROM quality_product_specs ${where} ORDER BY product_type, item_key`).bind(...params).all();
  return c.json(results);
});

app.post('/quality-specs', requirePermission('settings.quality_specs', 'edit'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const body = await c.req.json();
  const product_type = String(body.product_type || '').trim();
  const item_key = String(body.item_key || '').trim();
  const { min_value = null, max_value = null } = body;
  if (!product_type) return c.json({ error: '제품구분을 입력하세요.' }, 400);
  if (!item_key) return c.json({ error: '검사 항목을 선택하세요.' }, 400);
  const error = validateMinMax(min_value, max_value) || (min_value == null && max_value == null ? '최소값·최대값 중 하나는 입력하세요.' : null);
  if (error) return c.json({ error }, 400);
  const existing = await db.prepare('SELECT * FROM quality_product_specs WHERE product_type = ? AND item_key = ?').bind(product_type, item_key).first();
  if (existing) {
    await db.batch([
      db.prepare("UPDATE quality_product_specs SET min_value=?, max_value=?, updated_at=(strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE id=?").bind(min_value, max_value, existing.id),
      logAudit(db, { user: actor, targetType: 'settings.quality_specs', targetId: existing.id, actionType: 'update', before: { min_value: existing.min_value, max_value: existing.max_value }, after: { min_value, max_value } }),
    ]);
    return c.json({ id: existing.id, ok: true });
  }
  const result = await db
    .prepare('INSERT INTO quality_product_specs (product_type, item_key, min_value, max_value) VALUES (?, ?, ?, ?)')
    .bind(product_type, item_key, min_value, max_value)
    .run();
  const id = result.meta.last_row_id;
  await logAudit(db, { user: actor, targetType: 'settings.quality_specs', targetId: id, actionType: 'create', after: { product_type, item_key, min_value, max_value } }).run();
  return c.json({ id }, 201);
});

app.delete('/quality-specs/:id', requirePermission('settings.quality_specs', 'delete'), async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const existing = await db.prepare('SELECT product_type, item_key FROM quality_product_specs WHERE id = ?').bind(id).first();
  await db.batch([
    db.prepare('DELETE FROM quality_product_specs WHERE id = ?').bind(id),
    logAudit(db, { user: c.get('user'), targetType: 'settings.quality_specs', targetId: id, actionType: 'delete', before: existing }),
  ]);
  return c.json({ ok: true });
});

app.get('/defect-types', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM defect_types ORDER BY sort_order').all();
  return c.json(results);
});

app.post('/defect-types', requirePermission('settings.defect_types', 'create'), async (c) => {
  const db = c.env.DB;
  const body = await c.req.json();
  const key = String(body.key || '').trim();
  const label = String(body.label || '').trim();
  if (!key || !label) return c.json({ error: '키와 이름을 입력하세요(공백만 입력할 수 없습니다).' }, 400);
  const existing = await db.prepare('SELECT id FROM defect_types WHERE key = ?').bind(key).first();
  if (existing) return c.json({ error: `이미 사용 중인 키입니다: ${key}` }, 400);
  const { results } = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM defect_types').all();
  const sortOrder = results[0]?.n || 1;
  const result = await db
    .prepare('INSERT INTO defect_types (key, label, sort_order) VALUES (?, ?, ?)')
    .bind(key, label, sortOrder)
    .run();
  const id = result.meta.last_row_id;
  await logAudit(db, { user: c.get('user'), targetType: 'settings.defect_types', targetId: id, actionType: 'create', after: { key, label } }).run();
  return c.json({ id }, 201);
});

app.put('/defect-types/:id', requirePermission('settings.defect_types', 'edit'), async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const { label, is_active } = await c.req.json();
  const before = await db.prepare('SELECT label, is_active FROM defect_types WHERE id = ?').bind(id).first();
  await db.batch([
    db.prepare('UPDATE defect_types SET label=?, is_active=? WHERE id=?').bind(label, is_active ? 1 : 0, id),
    logAudit(db, { user: c.get('user'), targetType: 'settings.defect_types', targetId: id, actionType: 'update', before, after: { label, is_active: !!is_active } }),
  ]);
  return c.json({ ok: true });
});

// 사이즈별 실제 발포 바닥 치수(cm) - [블럭 배합 계산 > 높이 보정하기]에서 조회한다(계산 코드에 치수 하드코딩 금지).
app.get('/foam-sizes', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT * FROM foam_size_dimensions ORDER BY size').all();
  return c.json(results);
});

app.put('/foam-sizes/:size', requirePermission('settings.foam_size', 'edit'), async (c) => {
  const db = c.env.DB;
  const size = c.req.param('size');
  if (!FOAM_SIZES.includes(size)) return c.json({ error: '알 수 없는 사이즈입니다.' }, 400);
  const { width_cm, depth_cm } = await c.req.json();
  const error = validatePositive(width_cm, '가로') || validatePositive(depth_cm, '세로');
  if (error) return c.json({ error }, 400);
  const before = await db.prepare('SELECT width_cm, depth_cm FROM foam_size_dimensions WHERE size = ?').bind(size).first();
  await db.batch([
    db.prepare('UPDATE foam_size_dimensions SET width_cm=?, depth_cm=? WHERE size=?').bind(Number(width_cm), Number(depth_cm), size),
    logAudit(db, { user: c.get('user'), targetType: 'settings.foam_size', targetId: size, actionType: 'update', before, after: { width_cm: Number(width_cm), depth_cm: Number(depth_cm) } }),
  ]);
  return c.json({ ok: true });
});

// 제품·사이즈별 높이 보정계수(실측, 선택 등록) - 등록이 없으면 호출부에서 1(이론 추정값)을 적용한다.
app.get('/foam-correction', async (c) => {
  const productType = c.req.query('product_type');
  const size = c.req.query('size');
  const conditions = [];
  const params = [];
  if (productType) { conditions.push('product_type = ?'); params.push(productType); }
  if (size) { conditions.push('size = ?'); params.push(size); }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(`SELECT * FROM foam_size_corrections ${where} ORDER BY product_type, size`).bind(...params).all();
  return c.json(results);
});

app.post('/foam-correction', requirePermission('settings.foam_size', 'edit'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const body = await c.req.json();
  const product_type = String(body.product_type || '').trim();
  const size = String(body.size || '').trim();
  const { factor, measured_at = null, note = null } = body;
  if (!product_type) return c.json({ error: '제품구분을 입력하세요.' }, 400);
  if (!FOAM_SIZES.includes(size)) return c.json({ error: '알 수 없는 사이즈입니다.' }, 400);
  const error = validatePositive(factor, '보정계수');
  if (error) return c.json({ error }, 400);
  const existing = await db.prepare('SELECT * FROM foam_size_corrections WHERE product_type = ? AND size = ?').bind(product_type, size).first();
  if (existing) {
    await db.batch([
      db.prepare("UPDATE foam_size_corrections SET factor=?, measured_at=?, note=?, updated_at=(strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE id=?").bind(Number(factor), measured_at, note, existing.id),
      logAudit(db, { user: actor, targetType: 'settings.foam_size', targetId: existing.id, actionType: 'update', before: { factor: existing.factor }, after: { factor: Number(factor) } }),
    ]);
    return c.json({ id: existing.id, ok: true });
  }
  const result = await db
    .prepare('INSERT INTO foam_size_corrections (product_type, size, factor, measured_at, note) VALUES (?, ?, ?, ?, ?)')
    .bind(product_type, size, Number(factor), measured_at, note)
    .run();
  const id = result.meta.last_row_id;
  await logAudit(db, { user: actor, targetType: 'settings.foam_size', targetId: id, actionType: 'create', after: { product_type, size, factor: Number(factor) } }).run();
  return c.json({ id }, 201);
});

app.delete('/foam-correction/:id', requirePermission('settings.foam_size', 'delete'), async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const existing = await db.prepare('SELECT product_type, size, factor FROM foam_size_corrections WHERE id = ?').bind(id).first();
  await db.batch([
    db.prepare('DELETE FROM foam_size_corrections WHERE id = ?').bind(id),
    logAudit(db, { user: c.get('user'), targetType: 'settings.foam_size', targetId: id, actionType: 'delete', before: existing }),
  ]);
  return c.json({ ok: true });
});

// [고정 배합판] 레시피 -> 기본 위치(제품·계절) 매핑 - 이름 문자열로 추정하지 않고 여기 등록된 것만 기본값으로 제안한다.
app.get('/recipe-board-mapping', async (c) => {
  const { results } = await c.env.DB
    .prepare('SELECT m.*, r.name AS recipe_name FROM recipe_board_mapping m JOIN recipes r ON r.id = m.recipe_id ORDER BY m.product_key, m.season')
    .all();
  return c.json(results);
});

app.post('/recipe-board-mapping', requirePermission('settings.board_mapping', 'edit'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const { recipe_id, product_key, season } = await c.req.json();
  if (!recipe_id) return c.json({ error: '레시피를 선택하세요.' }, 400);
  if (!BOARD_PRODUCT_KEYS.includes(product_key)) return c.json({ error: '제품(배합판 행)을 선택하세요.' }, 400);
  if (!BOARD_SEASONS.includes(season)) return c.json({ error: '계절(여름/겨울)을 선택하세요.' }, 400);
  const existing = await db.prepare('SELECT id, product_key, season FROM recipe_board_mapping WHERE recipe_id = ?').bind(recipe_id).first();
  if (existing) {
    await db.batch([
      db.prepare('UPDATE recipe_board_mapping SET product_key=?, season=? WHERE id=?').bind(product_key, season, existing.id),
      logAudit(db, { user: actor, targetType: 'settings.board_mapping', targetId: existing.id, actionType: 'update', before: { product_key: existing.product_key, season: existing.season }, after: { product_key, season } }),
    ]);
    return c.json({ id: existing.id, ok: true });
  }
  const result = await db.prepare('INSERT INTO recipe_board_mapping (recipe_id, product_key, season) VALUES (?, ?, ?)').bind(recipe_id, product_key, season).run();
  const id = result.meta.last_row_id;
  await logAudit(db, { user: actor, targetType: 'settings.board_mapping', targetId: id, actionType: 'create', after: { recipe_id, product_key, season } }).run();
  return c.json({ id }, 201);
});

app.delete('/recipe-board-mapping/:id', requirePermission('settings.board_mapping', 'delete'), async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const existing = await db.prepare('SELECT recipe_id, product_key, season FROM recipe_board_mapping WHERE id = ?').bind(id).first();
  await db.batch([
    db.prepare('DELETE FROM recipe_board_mapping WHERE id = ?').bind(id),
    logAudit(db, { user: c.get('user'), targetType: 'settings.board_mapping', targetId: id, actionType: 'delete', before: existing }),
  ]);
  return c.json({ ok: true });
});

// [온습도 조회 장소] - 관리자 설정 화면에서만 좌표를 그대로 돌려준다(이 앱의 다른 어떤 API도 좌표를 포함하지
// 않는다). 이전 값의 별도 이력은 두지 않고(덮어쓰기만), 미설정이면 configured:false만 알려준다.
app.get('/weather-location', requirePermission('settings.weather_location', 'view'), async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM weather_location_settings WHERE id = 1').first();
  if (!row) return c.json({ configured: false });
  return c.json({
    configured: row.latitude != null && row.longitude != null,
    name: row.name, input_type: row.input_type, plus_code: row.plus_code,
    latitude: row.latitude, longitude: row.longitude, timezone: row.timezone,
  });
});

app.put('/weather-location', requirePermission('settings.weather_location', 'edit'), async (c) => {
  const db = c.env.DB;
  const body = await c.req.json();
  const name = String(body.name || '').trim() || null;
  const timezone = String(body.timezone || '').trim() || 'Asia/Seoul';
  const inputType = body.input_type === 'plus_code' ? 'plus_code' : 'latlon';
  let latitude; let longitude; let plusCode = null;

  if (inputType === 'plus_code') {
    const decoded = decodePlusCode(body.plus_code);
    if (decoded.error) return c.json({ error: decoded.error }, 400);
    latitude = decoded.latitude; longitude = decoded.longitude; plusCode = String(body.plus_code).trim();
  } else {
    const latErr = validateNumber(body.latitude, { required: true, min: -90, max: 90, label: '위도' });
    const lngErr = validateNumber(body.longitude, { required: true, min: -180, max: 180, label: '경도' });
    if (latErr || lngErr) return c.json({ error: latErr || lngErr }, 400);
    latitude = Number(body.latitude); longitude = Number(body.longitude);
  }

  await db.batch([
    db.prepare(
      `INSERT INTO weather_location_settings (id, name, input_type, plus_code, latitude, longitude, timezone, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, input_type=excluded.input_type, plus_code=excluded.plus_code,
         latitude=excluded.latitude, longitude=excluded.longitude, timezone=excluded.timezone, updated_at=excluded.updated_at`
    ).bind(name, inputType, plusCode, latitude, longitude, timezone),
    // 좌표는 민감하게 다루는 값이라(설정 화면에서만 노출) 감사 로그에는 이름·시간대만 남긴다.
    logAudit(db, { user: c.get('user'), targetType: 'settings.weather_location', targetId: '1', actionType: 'update', detail: `${name || ''} (${timezone})` }),
  ]);
  return c.json({ ok: true });
});

// 미설정 상태로 되돌린다(자동 조회를 끔) - 이전 값의 이력은 두지 않으므로 복구할 수 없다.
app.delete('/weather-location', requirePermission('settings.weather_location', 'delete'), async (c) => {
  const db = c.env.DB;
  await db.batch([
    db.prepare('DELETE FROM weather_location_settings WHERE id = 1'),
    logAudit(db, { user: c.get('user'), targetType: 'settings.weather_location', targetId: '1', actionType: 'delete' }),
  ]);
  return c.json({ ok: true });
});

// [로그인 화면 메시지] - 다른 설정 탭과 동일하게 'settings.login_message' 열람/수정 권한이 있어야
// 조회·저장할 수 있다. 관리 화면 전용 조회(현재 값 그대로, 꺼져 있어도 메시지 내용을 보여줌).
// 로그인 화면 자체가 보는 공개용 조회는 functions/api/routes/auth.js의 GET /login-message
// (인증조차 불필요, 권한 검사 없음)에 따로 있다 - 그 경로는 그대로 둔다.
app.get('/login-message', requirePermission('settings.login_message', 'view'), async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM login_message_settings WHERE id = 1').first();
  return c.json({ message: row?.message || '', enabled: !!row?.enabled });
});

app.put('/login-message', requirePermission('settings.login_message', 'edit'), async (c) => {
  const db = c.env.DB;
  const { message, enabled } = await c.req.json().catch(() => ({}));
  const trimmed = String(message || '').trim();
  await db.batch([
    db
      .prepare(
        `INSERT INTO login_message_settings (id, message, enabled, updated_at) VALUES (1, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         ON CONFLICT(id) DO UPDATE SET message=excluded.message, enabled=excluded.enabled, updated_at=excluded.updated_at`
      )
      .bind(trimmed || null, enabled ? 1 : 0),
    logAudit(db, {
      user: c.get('user'), targetType: 'settings.login_message', targetId: '1', actionType: 'update',
      detail: enabled ? `로그인 메시지 사용: ${trimmed.slice(0, 50)}` : '로그인 메시지 미사용',
    }),
  ]);
  return c.json({ ok: true });
});

export default app;
