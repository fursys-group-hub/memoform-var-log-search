// 공지사항 - 목록/상세는 'notices' 열람 권한, 작성은 '기록', 수정은 '수정', 삭제는 '삭제' 권한을 쓴다.
// 게시/게시중지(is_published)만은 최종관리자 전용(permissionRequests.js의 requireSuperAdmin과 같은
// 방식) - 내용 작성·수정 권한이 있어도 직접 게시를 켤 수 없다(요청사항: "팝업 게시·중지는 최종관리자만").
import { Hono } from 'hono';
import { requireAuth, requirePermission, hasPermission, logAudit } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());

function publicNotice(n) {
  return {
    id: n.id, title: n.title, popup_summary: n.popup_summary, body: n.body, show_popup: !!n.show_popup,
    starts_at: n.starts_at, ends_at: n.ends_at, is_published: !!n.is_published,
    created_at: n.created_at, updated_at: n.updated_at,
  };
}

function requireSuperAdmin(c) {
  return c.get('user').is_super_admin ? null : c.json({ error: '최종관리자만 게시·게시중지할 수 있습니다.' }, 403);
}

// 임시 권한 만료 시각과 같은 형식(ISO, 'Z' 고정)을 쓴다 - 서버에는 항상 UTC로 저장하고, 화면에서만
// 한국시간으로 입력·표시한다(요청사항: "노출 시작·종료 시각(KST)").
function validateWindow(starts_at, ends_at) {
  const isoRe = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
  if (starts_at && !isoRe.test(starts_at)) return '노출 시작 시각 형식이 올바르지 않습니다.';
  if (ends_at && !isoRe.test(ends_at)) return '노출 종료 시각 형식이 올바르지 않습니다.';
  if (starts_at && ends_at && ends_at <= starts_at) return '노출 종료 시각은 시작 시각보다 늦어야 합니다.';
  return null;
}

// 목록 - 수정 권한이 있으면(관리 목적) 초안까지 전부, 없으면 게시된 것만. 게시 기간이 끝나도 게시
// 상태가 유지되는 한 계속 보인다(요청사항: "팝업 기간이 끝나도 공지 본문은 목록에 남깁니다").
app.get('/', requirePermission('notices', 'view'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const canManage = await hasPermission(db, user, 'notices', 'edit');
  const where = canManage ? '' : 'WHERE is_published = 1';
  const { results } = await db.prepare(`SELECT * FROM notices ${where} ORDER BY created_at DESC`).all();
  return c.json(results.map(publicNotice));
});

// 리터럴 경로(/popup)는 반드시 '/:id'보다 먼저 등록해야 한다 - Hono는 등록 순서대로 매칭하므로,
// '/:id'가 먼저면 'popup'이 id 값으로 잡혀 이 라우트에 절대 도달하지 못한다(recipes.js의
// '/inactive-list' 등 기존 파일들도 같은 이유로 전부 '/:id'보다 앞에 둔다).
// 로그인 후 팝업으로 띄울 공지 전체(최신순) - 게시 중 + 팝업 표시 + 노출기간 내 + 내가 아직 '하루 동안
// 안 보기'로 숨기지 않은 것 전부. 화면에서 1/2 표시와 [이전][다음]으로 여러 건을 넘겨볼 수 있다.
app.get('/popup', requirePermission('notices', 'view'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const now = new Date().toISOString();
  const { results } = await db
    .prepare(
      `SELECT n.* FROM notices n
       WHERE n.is_published = 1 AND n.show_popup = 1
         AND (n.starts_at IS NULL OR n.starts_at <= ?)
         AND (n.ends_at IS NULL OR n.ends_at >= ?)
         AND NOT EXISTS (
           SELECT 1 FROM notice_dismissals d WHERE d.user_id = ? AND d.notice_id = n.id AND d.dismissed_until > ?
         )
       ORDER BY n.starts_at DESC, n.created_at DESC`
    )
    .bind(now, now, user.id, now)
    .all();
  return c.json(results.map(publicNotice));
});

app.get('/:id', requirePermission('notices', 'view'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const id = c.req.param('id');
  const n = await db.prepare('SELECT * FROM notices WHERE id = ?').bind(id).first();
  if (!n) return c.json({ error: 'not_found' }, 404);
  const canManage = await hasPermission(db, user, 'notices', 'edit');
  if (!n.is_published && !canManage) return c.json({ error: 'not_found' }, 404); // 초안은 수정 권한자에게만 보인다
  return c.json(publicNotice(n));
});

app.post('/', requirePermission('notices', 'create'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const { title, popup_summary, body, show_popup, starts_at, ends_at } = await c.req.json().catch(() => ({}));
  if (!title || !String(title).trim()) return c.json({ error: '제목을 입력하세요.' }, 400);
  if (!body || !String(body).trim()) return c.json({ error: '본문을 입력하세요.' }, 400);
  const windowErr = validateWindow(starts_at, ends_at);
  if (windowErr) return c.json({ error: windowErr }, 400);
  // 새 공지는 항상 초안(is_published=0)으로 시작한다 - 게시는 최종관리자가 별도로 /publish를 호출해야 한다.
  const result = await db
    .prepare('INSERT INTO notices (title, popup_summary, body, show_popup, starts_at, ends_at, is_published, created_by) VALUES (?, ?, ?, ?, ?, ?, 0, ?)')
    .bind(title.trim(), popup_summary ? String(popup_summary).trim() : null, body, show_popup ? 1 : 0, starts_at || null, ends_at || null, actor.id)
    .run();
  const id = result.meta.last_row_id;
  await logAudit(db, {
    user: actor, targetType: 'notice', targetId: id, actionType: 'create',
    after: { title: title.trim(), show_popup: !!show_popup, starts_at: starts_at || null, ends_at: ends_at || null },
  }).run();
  return c.json({ id }, 201);
});

app.put('/:id', requirePermission('notices', 'edit'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const before = await db.prepare('SELECT * FROM notices WHERE id = ?').bind(id).first();
  if (!before) return c.json({ error: 'not_found' }, 404);
  const { title, popup_summary, body, show_popup, starts_at, ends_at } = await c.req.json().catch(() => ({}));
  if (!title || !String(title).trim()) return c.json({ error: '제목을 입력하세요.' }, 400);
  if (!body || !String(body).trim()) return c.json({ error: '본문을 입력하세요.' }, 400);
  const windowErr = validateWindow(starts_at, ends_at);
  if (windowErr) return c.json({ error: windowErr }, 400);
  await db.batch([
    db
      .prepare(
        `UPDATE notices SET title=?, popup_summary=?, body=?, show_popup=?, starts_at=?, ends_at=?,
          updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`
      )
      .bind(title.trim(), popup_summary ? String(popup_summary).trim() : null, body, show_popup ? 1 : 0, starts_at || null, ends_at || null, id),
    logAudit(db, {
      user: actor, targetType: 'notice', targetId: id, actionType: 'update',
      before: { title: before.title, show_popup: !!before.show_popup, starts_at: before.starts_at, ends_at: before.ends_at },
      after: { title: title.trim(), show_popup: !!show_popup, starts_at: starts_at || null, ends_at: ends_at || null },
    }),
  ]);
  return c.json({ ok: true });
});

app.delete('/:id', requirePermission('notices', 'delete'), async (c) => {
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const existing = await db.prepare('SELECT title FROM notices WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  await db.batch([
    db.prepare('DELETE FROM notices WHERE id = ?').bind(id),
    logAudit(db, { user: actor, targetType: 'notice', targetId: id, actionType: 'delete', before: { title: existing.title } }),
  ]);
  return c.json({ ok: true });
});

app.put('/:id/publish', async (c) => {
  const denied = requireSuperAdmin(c);
  if (denied) return denied;
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const existing = await db.prepare('SELECT title, is_published FROM notices WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  await db.batch([
    db.prepare("UPDATE notices SET is_published=1, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(id),
    logAudit(db, {
      user: actor, targetType: 'notice', targetId: id, actionType: 'update',
      before: { is_published: !!existing.is_published }, after: { is_published: true }, detail: `공지 게시 (${existing.title})`,
    }),
  ]);
  return c.json({ ok: true });
});

app.put('/:id/unpublish', async (c) => {
  const denied = requireSuperAdmin(c);
  if (denied) return denied;
  const db = c.env.DB;
  const actor = c.get('user');
  const id = c.req.param('id');
  const existing = await db.prepare('SELECT title, is_published FROM notices WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'not_found' }, 404);
  await db.batch([
    db.prepare("UPDATE notices SET is_published=0, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").bind(id),
    logAudit(db, {
      user: actor, targetType: 'notice', targetId: id, actionType: 'update',
      before: { is_published: !!existing.is_published }, after: { is_published: false }, detail: `공지 게시중지 (${existing.title})`,
    }),
  ]);
  return c.json({ ok: true });
});

// '하루 동안 안 보기' - 서버에 저장해 같은 계정의 PC·모바일 모두에 적용한다. 열람 권한은 필요하지만
// 그 외엔 누구나(본인 것만) 기록할 수 있다.
app.post('/:id/dismiss', requirePermission('notices', 'view'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const id = c.req.param('id');
  const notice = await db.prepare('SELECT id FROM notices WHERE id = ?').bind(id).first();
  if (!notice) return c.json({ error: 'not_found' }, 404);
  const until = new Date(Date.now() + 24 * 3600000).toISOString();
  await db
    .prepare(
      `INSERT INTO notice_dismissals (user_id, notice_id, dismissed_until) VALUES (?, ?, ?)
       ON CONFLICT(user_id, notice_id) DO UPDATE SET dismissed_until = excluded.dismissed_until`
    )
    .bind(user.id, id, until)
    .run();
  return c.json({ ok: true });
});

export default app;
