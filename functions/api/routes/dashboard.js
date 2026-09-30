import { Hono } from 'hono';

const app = new Hono();

app.get('/', async (c) => {
  const db = c.env.DB;
  const monthPrefix = new Date().toISOString().slice(0, 7); // YYYY-MM

  const [recipeCount, productionThisMonth, qualityThisMonth, recent] = await Promise.all([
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
  ]);

  return c.json({
    recipe_count: recipeCount?.n || 0,
    production_this_month: productionThisMonth?.n || 0,
    quality_checks_this_month: qualityThisMonth?.n || 0,
    recent: recent.results,
  });
});

export default app;
