// Cloudflare Pages Functions 진입점 (예전 배포 방식 - 사내 서버 이전 후에는 server/index.mjs 를 쓴다).
// Workers 는 Supabase 자체 CA 인증서를 못 믿어서 pgTlsSocket.js(JS TLS)로 연결한다.
// 주의: Supabase 접속 허용 IP 목록에 Cloudflare IP가 없어 운영에서는 연결이 거부된다.
import { handleApi } from './app.js';
import { workersTransport } from '../lib/pgTlsSocket.js';

export const onRequest = (ctx) =>
  handleApi(ctx.request, ctx.env, {
    waitUntil: ctx.waitUntil.bind(ctx),
    dbOptions: { transport: workersTransport },
  });
