// FoamNote 사내 서버(Node) 진입점 - 사내 AI Hub(Coolify) 컨테이너에서 실행된다.
//  - /api/*  : functions/api/app.js 의 라우트 (Supabase Postgres, Node 공유 연결 풀)
//  - 그 외   : client/dist 정적 파일, 없는 경로는 index.html (React 라우터가 처리)
// 환경변수: PORT(기본 3000), DATABASE_URL(필수), INITIAL_ADMIN_PASSWORD, RESEND_API_KEY(선택)
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { handleApi } from '../functions/api/app.js';
import { closeNodePools } from '../functions/lib/pgdb.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'client', 'dist');
const PORT = Number(process.env.PORT) || 3000;

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL 환경변수가 없습니다.');
  process.exit(1);
}

const indexHtml = readFileSync(path.join(DIST, 'index.html'), 'utf8');
const server = new Hono();

server.all('/api/*', (c) => handleApi(c.req.raw, process.env));

// 해시가 붙은 빌드 파일은 오래 캐시, index.html 은 항상 새로
server.use('/assets/*', async (c, next) => {
  await next();
  if (c.res.status === 200) c.header('Cache-Control', 'public, max-age=31536000, immutable');
});
server.use('/*', serveStatic({ root: path.relative(process.cwd(), DIST) || '.' }));
server.get('/assets/*', (c) => c.notFound()); // 없는 빌드 파일은 index.html 대신 404
server.get('*', (c) => {
  c.header('Cache-Control', 'no-cache');
  return c.html(indexHtml);
});

// 컨테이너 HEALTHCHECK(127.0.0.1)와 외부 프록시 모두 받도록 IPv4/IPv6 둘 다 듣는다.
const httpServer = serve({ fetch: server.fetch, port: PORT, hostname: '::' }, (info) => {
  console.log(`FoamNote server listening on ${info.port}`);
});

async function shutdown(signal) {
  console.log(`${signal} 받음 - 종료합니다.`);
  httpServer.close();
  await closeNodePools();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
