import { Hono } from 'hono';
import { requireAuth, requirePermission } from '../../lib/auth.js';

const app = new Hono();
app.use('*', requireAuth());

app.get('/', requirePermission('production', 'view'), async (c) => {
  const db = c.env.DB;
  const monthPrefix = new Date().toISOString().slice(0, 7); // YYYY-MM
  // 홈 화면의 '오늘' 기준은 작업자가 보는 화면의 날짜(클라이언트 로컬)를 그대로 쓴다 - 서버가 임의로
  // 시간대를 추정하지 않는다(?today= 없으면 UTC 날짜로 대체 표시).
  const today = c.req.query('today') || new Date().toISOString().slice(0, 10);

  const [recipeCount, productionThisMonth, qualityThisMonth, recent, productionToday, uninspected, actionPending] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n FROM recipes WHERE is_active = 1').first(),
    db.prepare("SELECT COUNT(*) AS n FROM production_records WHERE production_date LIKE ? || '%'").bind(monthPrefix).first(),
    db
      .prepare("SELECT COUNT(DISTINCT production_id) AS n FROM quality_results WHERE inspected_at LIKE ? || '%'")
      .bind(monthPrefix)
      .first(),
    db
      .prepare(
        `SELECT p.id, p.production_date, p.product_type, p.size, r.name AS recipe_name
         FROM production_records p LEFT JOIN recipes r ON r.id = p.recipe_id
         ORDER BY p.production_date DESC, p.id DESC LIMIT 5`
      )
      .all(),
    db.prepare('SELECT COUNT(*) AS n FROM production_records WHERE production_date = ?').bind(today).first(),
    db.prepare('SELECT COUNT(*) AS n FROM production_records p WHERE NOT EXISTS (SELECT 1 FROM quality_results qr WHERE qr.production_id = p.id)').first(),
    db.prepare("SELECT COUNT(*) AS n FROM defect_responses WHERE status IN ('in_progress', 'unresolved')").first(),
  ]);

  return c.json({
    recipe_count: recipeCount?.n || 0,
    production_this_month: productionThisMonth?.n || 0,
    quality_checks_this_month: qualityThisMonth?.n || 0,
    recent: recent.results,
    production_today: productionToday?.n || 0,
    uninspected_count: uninspected?.n || 0,
    action_pending_count: actionPending?.n || 0,
  });
});

export default app;
