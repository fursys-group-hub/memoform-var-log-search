import { Hono } from 'hono';
import { createDb } from '../lib/pgdb.js';
import recipesRoutes from './routes/recipes.js';
import materialsRoutes from './routes/materials.js';
import productionRoutes from './routes/production.js';
import qualityRoutes from './routes/quality.js';
import searchRoutes from './routes/search.js';
import settingsRoutes from './routes/settings.js';
import dashboardRoutes from './routes/dashboard.js';
import defectsRoutes from './routes/defects.js';
import blendDownloadsRoutes from './routes/blendDownloads.js';
import blendBoardRoutes from './routes/blendBoard.js';
import blendCorrectionsRoutes from './routes/blendCorrections.js';
import weatherRoutes from './routes/weather.js';
import authRoutes from './routes/auth.js';
import usersRoutes from './routes/users.js';
import auditLogRoutes from './routes/auditLog.js';
import permissionRequestsRoutes from './routes/permissionRequests.js';
import businessHoursRequestsRoutes from './routes/businessHoursRequests.js';
import securityRoutes from './routes/security.js';
import noticesRoutes from './routes/notices.js';

const app = new Hono().basePath('/api');

app.route('/auth', authRoutes);

app.route('/recipes', recipesRoutes);
app.route('/materials', materialsRoutes);
app.route('/production', productionRoutes);
app.route('/quality', qualityRoutes);
app.route('/search', searchRoutes);
app.route('/settings', settingsRoutes);
app.route('/dashboard', dashboardRoutes);
app.route('/defects', defectsRoutes);
app.route('/blend-downloads', blendDownloadsRoutes);
app.route('/blend-board', blendBoardRoutes);
app.route('/blend-corrections', blendCorrectionsRoutes);
app.route('/weather', weatherRoutes);
app.route('/users', usersRoutes);
app.route('/audit-log', auditLogRoutes);
app.route('/permission-requests', permissionRequestsRoutes);
app.route('/business-hours-requests', businessHoursRequestsRoutes);
app.route('/security', securityRoutes);
app.route('/notices', noticesRoutes);

// 요청마다 Supabase(Postgres) 연결을 하나 만들어 env.DB 로 넘기고, 응답 후 닫는다.
// (연결은 첫 쿼리 때 열리므로 DB를 안 쓰는 요청은 연결을 잡지 않는다.)
export const onRequest = async (ctx) => {
  const db = createDb(ctx.env.DATABASE_URL);
  try {
    return await app.fetch(ctx.request, { ...ctx.env, DB: db, eventContext: ctx }, {
      waitUntil: ctx.waitUntil.bind(ctx),
      passThroughOnException: ctx.passThroughOnException?.bind(ctx) ?? (() => {}),
    });
  } finally {
    ctx.waitUntil(db.close());
  }
};
