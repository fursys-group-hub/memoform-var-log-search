import { Hono } from 'hono';
import { handle } from 'hono/cloudflare-pages';
import recipesRoutes from './routes/recipes.js';
import materialsRoutes from './routes/materials.js';
import productionRoutes from './routes/production.js';
import qualityRoutes from './routes/quality.js';
import searchRoutes from './routes/search.js';
import settingsRoutes from './routes/settings.js';
import dashboardRoutes from './routes/dashboard.js';
import defectsRoutes from './routes/defects.js';

const app = new Hono().basePath('/api');

app.route('/recipes', recipesRoutes);
app.route('/materials', materialsRoutes);
app.route('/production', productionRoutes);
app.route('/quality', qualityRoutes);
app.route('/search', searchRoutes);
app.route('/settings', settingsRoutes);
app.route('/dashboard', dashboardRoutes);
app.route('/defects', defectsRoutes);

export const onRequest = handle(app);
