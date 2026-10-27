import { Hono } from 'hono';
import { requireAuth, requirePermission, logAudit } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());

// [블럭 배합 계산] 페이지의 '계산 확정'이 남기는 기록(레시피/시험발포 기준 모두) - 이 저장이 곧 확정이며,
// PNG 다운로드는 이 기록을 다시 만들지 않고 이미 확정된 기록을 그대로 내려받기만 한다.
// 날짜순/제품별로 모아 보기 위해 저장 시점의 제품구분·기준명·작업자·기준 레시피 버전도 함께 남긴다
// (이후 원본 레시피가 바뀌거나 삭제돼도 이 확정 기록은 그대로 보존된다).
app.post('/', requirePermission('blend_calc', 'create'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const { ref_type, ref_id, product_type = null, base_name = null, sizes = null, results = null, recipe_version_snapshot = null } = await c.req.json();
  const worker = actor.name; // 작업자는 로그인한 사용자 이름을 서버가 그대로 쓴다(요청 본문 값은 무시).
  if (ref_type !== 'recipe' && ref_type !== 'production') return c.json({ error: '기준 종류(ref_type)가 올바르지 않습니다.' }, 400);
  if (!ref_id) return c.json({ error: '기준(ref_id)이 필요합니다.' }, 400);
  const result = await db
    .prepare('INSERT INTO block_blend_downloads (ref_type, ref_id, product_type, base_name, sizes_json, results_json, worker, recipe_version_snapshot) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(
      ref_type, Number(ref_id), product_type, base_name,
      sizes ? JSON.stringify(sizes) : null, results ? JSON.stringify(results) : null,
      worker, recipe_version_snapshot ? JSON.stringify(recipe_version_snapshot) : null
    )
    .run();
  const id = result.meta.last_row_id;
  await logAudit(db, { user: actor, targetType: 'blend_download', targetId: id, actionType: 'create', after: { ref_type, ref_id, base_name } }).run();
  return c.json({ id, ok: true }, 201);
});

// 블럭 배합 계산 기록 모아보기 - 제품구분으로 검색, 날짜순 정렬. 삭제(복원 가능)된 기록은 기본 목록에서 뺀다.
app.get('/', requirePermission('blend_calc', 'view'), async (c) => {
  const db = c.env.DB;
  const productType = c.req.query('product_type');
  const from = c.req.query('from');
  const to = c.req.query('to');
  const order = c.req.query('order') === 'asc' ? 'ASC' : 'DESC'; // 기본 최신순
  const conditions = ['deleted_at IS NULL'];
  const params = [];
  if (productType) { conditions.push('product_type = ?'); params.push(productType); }
  if (from) { conditions.push('downloaded_at >= ?'); params.push(from); }
  if (to) { conditions.push('downloaded_at <= ?'); params.push(`${to}T23:59:59.999Z`); }
  const where = `WHERE ${conditions.join(' AND ')}`;
  const { results } = await db
    .prepare(`SELECT * FROM block_blend_downloads ${where} ORDER BY downloaded_at ${order} LIMIT 500`)
    .bind(...params)
    .all();
  return c.json(
    results.map((r) => ({
      ...r, sizes: r.sizes_json ? JSON.parse(r.sizes_json) : null, results: r.results_json ? JSON.parse(r.results_json) : null,
      recipe_version_snapshot: r.recipe_version_snapshot ? JSON.parse(r.recipe_version_snapshot) : null,
    }))
  );
});

// [설정 > 재활성화 리스트 > 삭제된 계산 이력] - 복원 가능한 삭제만 모아 보여준다.
app.get('/deleted', requirePermission('blend_calc', 'view'), async (c) => {
  const { results } = await c.env.DB
    .prepare('SELECT * FROM block_blend_downloads WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 500')
    .all();
  return c.json(
    results.map((r) => ({
      ...r, sizes: r.sizes_json ? JSON.parse(r.sizes_json) : null, results: r.results_json ? JSON.parse(r.results_json) : null,
      recipe_version_snapshot: r.recipe_version_snapshot ? JSON.parse(r.recipe_version_snapshot) : null,
    }))
  );
});

// 삭제(복원 가능) - 사유를 반드시 입력해야 한다. 원본 계산값(results_json 등)은 그대로 두고 플래그만 남긴다.
app.put('/:id/archive', requirePermission('blend_calc', 'delete'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const actor = c.get('user');
  const { reason } = await c.req.json().catch(() => ({}));
  if (!String(reason || '').trim()) return c.json({ error: '삭제 사유를 입력하세요.' }, 400);
  const existing = await db.prepare('SELECT id, base_name FROM block_blend_downloads WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  await db.batch([
    db.prepare("UPDATE block_blend_downloads SET deleted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), delete_reason=?, deleted_by=? WHERE id=?").bind(String(reason).trim(), actor.name, id),
    logAudit(db, { user: actor, targetType: 'blend_download', targetId: id, actionType: 'delete', detail: `${existing.base_name || ''} - ${reason.trim()}` }),
  ]);
  return c.json({ ok: true });
});

app.put('/:id/restore', requirePermission('blend_calc', 'edit'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const existing = await db.prepare('SELECT id, base_name FROM block_blend_downloads WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  await db.batch([
    db.prepare('UPDATE block_blend_downloads SET deleted_at=NULL, delete_reason=NULL, deleted_by=NULL WHERE id=?').bind(id),
    logAudit(db, { user: c.get('user'), targetType: 'blend_download', targetId: id, actionType: 'restore', detail: existing.base_name }),
  ]);
  return c.json({ ok: true });
});

// 특정 레시피/생산기록(상세) 화면에서 그 기준으로 내려받은 기록만 보여줄 때 쓴다.
app.get('/by-ref', requirePermission('blend_calc', 'view'), async (c) => {
  const db = c.env.DB;
  const refType = c.req.query('ref_type');
  const refId = c.req.query('ref_id');
  if (!refType || !refId) return c.json([]);
  const { results } = await db
    .prepare('SELECT id, downloaded_at, sizes_json FROM block_blend_downloads WHERE ref_type = ? AND ref_id = ? ORDER BY downloaded_at DESC')
    .bind(refType, Number(refId))
    .all();
  return c.json(results.map((r) => ({ id: r.id, downloaded_at: r.downloaded_at, sizes: r.sizes_json ? JSON.parse(r.sizes_json) : null })));
});

// 과거 확정 기록 1건 조회 - 그 저장본 그대로 다시 PNG를 내려받을 때 쓴다(현재 화면 입력과 무관).
app.get('/:id', requirePermission('blend_calc', 'view'), async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare('SELECT * FROM block_blend_downloads WHERE id = ?').bind(id).first();
  if (!row) return c.json({ error: 'not_found' }, 404);
  return c.json({
    ...row, sizes: row.sizes_json ? JSON.parse(row.sizes_json) : null, results: row.results_json ? JSON.parse(row.results_json) : null,
    recipe_version_snapshot: row.recipe_version_snapshot ? JSON.parse(row.recipe_version_snapshot) : null,
  });
});

// 최종 삭제(되돌릴 수 없음) - [설정 > 재활성화 리스트 > 삭제된 계산 이력]에서만 쓴다. 먼저 삭제(복원 가능)
// 상태여야 한다 - 기본 목록에 있는(아직 삭제하지 않은) 계산 이력을 바로 영구 삭제하지 못하게 막는다.
app.delete('/:id', requirePermission('blend_calc', 'purge'), async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const existing = await db.prepare('SELECT id, base_name, deleted_at FROM block_blend_downloads WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  if (!existing.deleted_at) return c.json({ error: '최종 삭제는 먼저 삭제(복원 가능)한 계산 이력만 가능합니다.' }, 400);
  await db.batch([
    db.prepare('DELETE FROM block_blend_downloads WHERE id = ?').bind(id),
    logAudit(db, { user: c.get('user'), targetType: 'blend_download', targetId: id, actionType: 'purge', before: { base_name: existing.base_name } }),
  ]);
  return c.json({ ok: true });
});

export default app;
