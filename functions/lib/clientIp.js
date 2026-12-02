// 접속자 IP (로그용). Cloudflare는 CF-Connecting-IP, 사내 서버(Coolify 프록시 뒤)는 X-Forwarded-For / X-Real-IP.
export function clientIp(c) {
  const cf = c.req.header('CF-Connecting-IP');
  if (cf) return cf;
  const xff = c.req.header('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim() || null;
  return c.req.header('X-Real-IP') || null;
}
