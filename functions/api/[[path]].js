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

export const onRequest = handle(app);
