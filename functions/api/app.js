// /api 라우트 묶음과 "요청마다 DB 연결을 붙여 실행"하는 공통 처리.
// - 사내 서버(Node, server/index.mjs)와 예전 Cloudflare Pages Functions([[path]].js)가 함께 쓴다.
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

export const app = new Hono().basePath('/api');

// 상태 점검용(DB를 건드리지 않음) - 컨테이너 HEALTHCHECK 가 부른다.
app.get('/health', (c) => c.json({ ok: true }));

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

// 요청 하나를 처리한다: Supabase(Postgres) 연결을 하나 만들어 env.DB 로 넘기고, 응답 후 닫는다.
// (연결은 첫 쿼리 때 열리므로 DB를 안 쓰는 요청은 연결을 잡지 않는다.)
// dbOptions: pgdb.createDb 의 옵션 (실행 환경별 TLS 방식)
export async function handleApi(request, env, { waitUntil, dbOptions } = {}) {
  const db = createDb(env.DATABASE_URL, dbOptions);
  const pending = [];
  const wait = waitUntil || ((p) => pending.push(p));
  try {
    return await app.fetch(request, { ...env, DB: db }, { waitUntil: wait, passThroughOnException() {} });
  } finally {
    const closing = db.close();
    if (waitUntil) waitUntil(closing);
    else pending.push(closing);
  }
}
